/* 從上傳的 .pptx 擷取「簡報版面」，供匯出 PowerPoint 時套用。
   擷取內容（皆取自簡報的母片／版面，不是投影片內容）：
     背景（單色／圖片）、母片與版面上的圖片（含裁切）、基本形狀與線條、固定文字、
     標題位置與字型、頁碼位置、佈景字型與色彩、投影片尺寸。
   不支援的部分（自訂形狀、漸層細節、EMF/WMF 圖片等）會記在 notes，讓使用者知道哪裡有差異。
   需要瀏覽器環境：DOMParser、canvas（縮圖／裁切）。JSZip 由呼叫端傳入。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.PptxTemplate = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const EMU = 914400, FALLBACK_FONT = '微軟正黑體';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const inch = v => Math.round(v / EMU * 1000) / 1000;
  const kids = (el, n) => (el ? Array.from(el.children).filter(c => c.localName === n) : []);
  const kid = (el, n) => kids(el, n)[0] || null;
  const desc = (el, n) => (el ? Array.from(el.getElementsByTagNameNS('*', n)) : []);
  const attr = (el, n, d) => (el && el.getAttribute(n) != null ? el.getAttribute(n) : d);
  const dirname = p => p.slice(0, p.lastIndexOf('/'));
  const resolve = (base, target) => {
    if (target.startsWith('/')) return target.slice(1);
    const parts = dirname(base).split('/').filter(Boolean);
    target.split('/').forEach(t => { if (t === '..') parts.pop(); else if (t !== '.') parts.push(t); });
    return parts.join('/');
  };

  // ---------- 色彩 ----------
  const hex2 = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  const toRgb = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  const toHex = rgb => rgb.map(hex2).join('').toUpperCase();
  const mix = (h, withHex, wWith) => { const a = toRgb(h), b = toRgb(withHex); return toHex(a.map((v, i) => v * (1 - wWith) + b[i] * wWith)); };
  const lum = h => { const [r, g, b] = toRgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  function rgbToHsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
    if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
    return [h, s, l];
  }
  function hslToRgb([h, s, l]) {
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
  }
  function applyMods(hex, el) {   // lumMod / lumOff / tint / shade（常見的佈景色變化）
    let c = hex;
    Array.from(el.children).forEach(m => {
      const v = parseInt(attr(m, 'val', '100000'), 10) / 100000, n = m.localName;
      if (n === 'lumMod' || n === 'lumOff') {
        const hsl = rgbToHsl(toRgb(c));
        hsl[2] = n === 'lumMod' ? Math.min(1, hsl[2] * v) : Math.min(1, Math.max(0, hsl[2] + v));
        c = toHex(hslToRgb(hsl));
      } else if (n === 'tint') c = mix(c, 'FFFFFF', 1 - v);
      else if (n === 'shade') c = mix(c, '000000', 1 - v);
    });
    return c;
  }

  // ---------- 主函式：開啟簡報、列出版面 ----------
  async function open(JSZip, buffer, tools, fileName) {
    const zip = await JSZip.loadAsync(buffer);
    const text = async p => { const f = zip.file(p); return f ? f.async('string') : null; };
    const xml = async p => { const t = await text(p); return t ? new DOMParser().parseFromString(t, 'application/xml') : null; };
    const bin = async p => { const f = zip.file(p); return f ? f.async('uint8array') : null; };
    const relsOf = async p => {
      const d = await xml(`${dirname(p)}/_rels/${p.slice(p.lastIndexOf('/') + 1)}.rels`), m = {};
      if (d) desc(d, 'Relationship').forEach(r => { if (r.getAttribute('TargetMode') !== 'External') m[r.getAttribute('Id')] = { type: r.getAttribute('Type'), path: resolve(p, r.getAttribute('Target')) }; });
      return m;
    };
    const relOfType = (rels, t) => Object.values(rels).filter(r => r.type.endsWith('/' + t));

    const pres = await xml('ppt/presentation.xml');
    if (!pres) throw new Error('這不是有效的 .pptx 檔（找不到 presentation.xml）');
    const sz = desc(pres, 'sldSz')[0];
    let sizeW = 0, sizeH = 0;
    const W = inch(parseInt(attr(sz, 'cx', '12192000'), 10)), H = inch(parseInt(attr(sz, 'cy', '6858000'), 10));
    sizeW = W; sizeH = H;
    const prels = await relsOf('ppt/presentation.xml');
    const slidePaths = desc(kid(pres.documentElement, 'sldIdLst'), 'sldId').map(s => (prels[s.getAttributeNS(NS_R, 'id')] || {}).path).filter(Boolean);
    const usage = {}, slideLayout = [];
    for (const sp of slidePaths) {
      const lay = relOfType(await relsOf(sp), 'slideLayout')[0];
      slideLayout.push(lay ? lay.path : null);
      if (lay) usage[lay.path] = (usage[lay.path] || 0) + 1;
    }

    // 母片 / 佈景（含快取）
    const masters = {};
    async function master(path) {
      if (masters[path]) return masters[path];
      const doc = await xml(path), rels = await relsOf(path);
      const themePath = (relOfType(rels, 'theme')[0] || {}).path, theme = themePath ? await xml(themePath) : null;
      const colors = {};
      if (theme) {
        const cs = desc(theme, 'clrScheme')[0];
        Array.from(cs ? cs.children : []).forEach(c => { const x = c.firstElementChild; colors[c.localName] = x ? (x.localName === 'sysClr' ? attr(x, 'lastClr', '000000') : attr(x, 'val', '000000')).toUpperCase() : '000000'; });
      }
      const fonts = { major: { ea: '', latin: '' }, minor: { ea: '', latin: '' } };
      if (theme) ['majorFont', 'minorFont'].forEach(k => {
        const f = desc(theme, k)[0];
        fonts[k === 'majorFont' ? 'major' : 'minor'] = { ea: attr(kid(f, 'ea'), 'typeface', ''), latin: attr(kid(f, 'latin'), 'typeface', '') };
      });
      const cm = kid(doc.documentElement, 'clrMap'), clrMap = {};
      if (cm) Array.from(cm.attributes).forEach(a => { clrMap[a.name] = a.value; });
      return (masters[path] = { path, doc, rels, colors, fonts, clrMap });
    }
    const layoutInfo = [];
    for (const mp of relOfType(prels, 'slideMaster').map(r => r.path)) {
      const m = await master(mp);
      for (const lr of relOfType(m.rels, 'slideLayout')) {
        const d = await xml(lr.path), root = d.documentElement;
        layoutInfo.push({ path: lr.path, name: attr(kid(root, 'cSld'), 'name', lr.path.split('/').pop()), type: attr(root, 'type', ''), master: mp, uses: usage[lr.path] || 0 });
      }
    }
    if (!layoutInfo.length) throw new Error('簡報裡找不到任何版面（slideLayout）');

    // 投影片文字實際指定的字型（很多簡報把字型直接設在文字上，佈景字型反而只是預設的 Calibri）
    async function usedFont() {
      const ea = {}, lat = {};
      for (const sp of slidePaths.slice(0, 40)) {
        const d = await xml(sp);
        desc(d, 'rPr').concat(desc(d, 'defRPr')).forEach(r => {
          const e = attr(kid(r, 'ea'), 'typeface', ''), l = attr(kid(r, 'latin'), 'typeface', '');
          if (e && !e.startsWith('+')) ea[e] = (ea[e] || 0) + 1;
          if (l && !l.startsWith('+')) lat[l] = (lat[l] || 0) + 1;
        });
      }
      const top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0];
      const cjk = n => /[\u3000-\u9fff]/.test(n) || /JhengHei|PMingLiU|MingLiU|DFKai|Kai|Ming|Hei|Noto Sans (TC|CJK)|SimSun|SimHei|Microsoft YaHei|PingFang/i.test(n);
      const e = top(ea) && top(ea)[0], l = Object.entries(lat).filter(([n]) => cjk(n)).sort((a, b) => b[1] - a[1])[0];
      return e || (l && l[0]) || '';
    }

    // 預設建議：封面＝第 1 張投影片用的版面；內容＝其餘投影片最常用的版面
    const first = slideLayout[0];
    const cnt = {}; slideLayout.slice(1).forEach(p => { if (p) cnt[p] = (cnt[p] || 0) + 1; });
    const ranked = layoutInfo.filter(l => !['title', 'secHead'].includes(l.type) && l.path !== first).sort((a, b) => (cnt[b.path] || 0) - (cnt[a.path] || 0));
    const bestContent = (ranked.find(l => cnt[l.path]) || ranked.find(l => ['obj', 'titleOnly', 'tx'].includes(l.type)) || ranked[0] || layoutInfo[0]).path;
    const suggest = { cover: first || (layoutInfo.find(l => l.type === 'title') || layoutInfo[0]).path, content: bestContent };

    // ---------- 擷取單一版面 ----------
    async function part(layoutPath, kind, notes, slideOv) {
      const layout = await xml(layoutPath), lrels = await relsOf(layoutPath);
      const mPath = relOfType(lrels, 'slideMaster')[0].path, M = await master(mPath);
      const note = s => { if (!notes.includes(s)) notes.push(s); };

      const colorOf = el => {
        const c = el && Array.from(el.children).find(x => ['srgbClr', 'schemeClr', 'sysClr', 'prstClr'].includes(x.localName));
        if (!c) return null;
        let h = null;
        if (c.localName === 'srgbClr') h = attr(c, 'val', '000000').toUpperCase();
        else if (c.localName === 'sysClr') h = attr(c, 'lastClr', '000000').toUpperCase();
        else if (c.localName === 'prstClr') h = ({ white: 'FFFFFF', black: '000000' })[attr(c, 'val', 'black')] || '000000';
        else {
          const v = attr(c, 'val', '');
          if (v === 'phClr') return null;
          const key = M.clrMap[v] || v;
          h = M.colors[key] || M.colors[v] || null;
        }
        return h ? applyMods(h, c) : null;
      };
      const faceOf = rPr => {   // 只取明確指定的字型名稱；沿用佈景字型的留空（匯出時使用範本字型）
        const pick = el => { const t = attr(el, 'typeface', ''); return t && !t.startsWith('+') ? t : ''; };
        return pick(kid(rPr, 'ea')) || pick(kid(rPr, 'latin')) || '';
      };
      async function imageFrom(blip, rels, o) {
        const rid = blip && blip.getAttributeNS(NS_R, 'embed'); const rel = rid && rels[rid];
        if (!rel) return null;
        const ext = rel.path.split('.').pop().toLowerCase();
        const mime = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' })[ext];
        if (!mime) { note(`略過不支援的圖片格式（.${ext}）`); return null; }
        const bytes = await bin(rel.path); if (!bytes) return null;
        try { const r = await tools.process(bytes, mime, o); if (!r) note('略過過大的向量圖'); return r; } catch (e) { note('有圖片無法解碼，已略過'); return null; }
      }

      // 背景
      async function readBg(doc, rels) {
        const bg = kid(kid(doc.documentElement, 'cSld'), 'bg'); if (!bg) return null;
        const pr = kid(bg, 'bgPr');
        if (pr) {
          const bf = kid(pr, 'blipFill');
          if (bf) { const im = await imageFrom(kid(bf, 'blip'), rels, { maxSide: 1920, analyze: true }); return im ? { image: im.data, avg: im.avg, extent: im.extent } : null; }
          const sf = kid(pr, 'solidFill'); if (sf) { const c = colorOf(sf); return c ? { color: c } : null; }
          const gf = kid(pr, 'gradFill'); if (gf) { const c = colorOf(desc(gf, 'gs')[0]); note('背景漸層以單色近似'); return c ? { color: c } : null; }
          return null;
        }
        const ref = kid(bg, 'bgRef'); const c = ref && colorOf(ref); return c ? { color: c } : null;
      }
      const bg = (slideOv && (await readBg(slideOv.doc, slideOv.rels))) || (await readBg(layout, lrels)) || (await readBg(M.doc, M.rels)) || { color: M.colors.lt1 || 'FFFFFF' };   // 封面：第 1 張投影片自己設的背景優先

      // 形狀
      const SHAPES = { rect: 'RECTANGLE', roundRect: 'ROUNDED_RECTANGLE', ellipse: 'OVAL', parallelogram: 'PARALLELOGRAM', trapezoid: 'TRAPEZOID', triangle: 'ISOSCELES_TRIANGLE', rtTriangle: 'RIGHT_TRIANGLE', line: 'LINE', straightConnector1: 'LINE', snip1Rect: 'RECTANGLE', flowChartProcess: 'RECTANGLE' };
      const readXfrm = (x, map) => {
        if (!x) return null; const off = kid(x, 'off'), ext = kid(x, 'ext'); if (!off || !ext) return null;
        const ox = parseFloat(attr(off, 'x', 0)), oy = parseFloat(attr(off, 'y', 0)), cx = parseFloat(attr(ext, 'cx', 0)), cy = parseFloat(attr(ext, 'cy', 0));
        return { x: inch(map.fx(ox)), y: inch(map.fy(oy)), w: inch(map.sw(cx)), h: inch(map.sh(cy)), rot: Math.round(parseFloat(attr(x, 'rot', 0)) / 60000), flipH: attr(x, 'flipH', '0') === '1', flipV: attr(x, 'flipV', '0') === '1' };
      };
      const fillOf = (spPr, sp) => {
        const kidsN = Array.from(spPr ? spPr.children : []).map(c => c.localName);
        if (kidsN.includes('noFill')) return null;
        const sf = kid(spPr, 'solidFill'); if (sf) return colorOf(sf);
        const gf = kid(spPr, 'gradFill'); if (gf) { note('形狀漸層以單色近似'); return colorOf(desc(gf, 'gs')[0]); }
        if (kid(spPr, 'blipFill')) { note('略過以圖片填滿的形狀'); return null; }
        const pf = kid(spPr, 'pattFill'); if (pf) { note('圖樣填滿以單色近似'); return colorOf(kid(pf, 'fgClr')); }
        const fr = kid(kid(sp, 'style'), 'fillRef'); if (fr && attr(fr, 'idx', '0') !== '0') return colorOf(fr);
        return null;
      };
      const lineOf = (spPr, sp) => {
        const ln = kid(spPr, 'ln');
        if (ln) {
          if (kid(ln, 'noFill')) return null;
          const sf = kid(ln, 'solidFill'); const c = sf ? colorOf(sf) : null;
          if (c) return { color: c, pt: Math.max(0.25, parseFloat(attr(ln, 'w', 12700)) / 12700) };
          if (!sf && !kid(ln, 'gradFill')) { const lr0 = kid(kid(sp, 'style'), 'lnRef'); const c0 = lr0 && colorOf(lr0); return c0 ? { color: c0, pt: Math.max(0.25, parseFloat(attr(ln, 'w', 12700)) / 12700) } : null; }
          return null;
        }
        const lr = kid(kid(sp, 'style'), 'lnRef'); if (lr && attr(lr, 'idx', '0') !== '0') { const c = colorOf(lr); return c ? { color: c, pt: 1 } : null; }
        return null;
      };
      const textOf = sp => {
        const tb = kid(sp, 'txBody'); if (!tb) return null;
        const paras = kids(tb, 'p').map(p => kids(p, 'r').map(r => kid(r, 't') ? kid(r, 't').textContent : '').join('')).filter((t, i, a) => t || a.length > 1);
        const body = paras.join('\n'); if (!body.trim()) return null;
        const p0 = kids(tb, 'p')[0], r0 = kid(p0, 'r'), rPr = r0 && kid(r0, 'rPr');
        const lvl1 = kid(kid(tb, 'lstStyle'), 'lvl1pPr'), def = lvl1 && kid(lvl1, 'defRPr');
        const sz = parseFloat(attr(rPr, 'sz', attr(def, 'sz', '1800'))) / 100;
        const bodyPr = kid(tb, 'bodyPr');
        const fr = kid(kid(sp, 'style'), 'fontRef');
        const color = colorOf(kid(rPr, 'solidFill')) || colorOf(kid(def, 'solidFill')) || (fr && colorOf(fr)) || (M.colors[M.clrMap.tx1] || '000000');
        const algn = attr(kid(p0, 'pPr'), 'algn', attr(lvl1, 'algn', 'l'));
        const anchor = attr(bodyPr, 'anchor', 't');
        const ins = k => Math.round(parseFloat(attr(bodyPr, k, 91440)) / 12700 * 10) / 10;
        return { text: body, size: Math.round(sz * 2) / 2, bold: attr(rPr, 'b', attr(def, 'b', '0')) === '1', color, font: faceOf(rPr || def),
          align: ({ l: 'left', ctr: 'center', r: 'right', just: 'left' })[algn] || 'left', valign: ({ t: 'top', ctr: 'middle', b: 'bottom' })[anchor] || 'top', margin: [ins('lIns'), ins('rIns'), ins('bIns'), ins('tIns')] };
      };

      const objs = [], phs = [];
      async function walk(tree, rels, map, where, onlyPics) {
        for (const el of Array.from(tree.children)) {
          const n = el.localName;
          if (onlyPics && n !== 'pic' && n !== 'grpSp') continue;
          if (n === 'grpSp') {
            const gx = kid(kid(el, 'grpSpPr'), 'xfrm'); const off = kid(gx, 'off'), ext = kid(gx, 'ext'), co = kid(gx, 'chOff'), ce = kid(gx, 'chExt');
            if (!off || !ext || !co || !ce) continue;
            const [ox, oy, cx, cy, qx, qy, qw, qh] = [attr(off, 'x', 0), attr(off, 'y', 0), attr(ext, 'cx', 0), attr(ext, 'cy', 0), attr(co, 'x', 0), attr(co, 'y', 0), attr(ce, 'cx', 1), attr(ce, 'cy', 1)].map(Number);
            const kx = qw ? cx / qw : 1, ky = qh ? cy / qh : 1;
            await walk(el, rels, { fx: x => map.fx(ox + (x - qx) * kx), fy: y => map.fy(oy + (y - qy) * ky), sw: w => map.sw(w * kx), sh: h => map.sh(h * ky) }, where, onlyPics);
          } else if (n === 'sp' || n === 'cxnSp') {
            const ph = kid(kid(kid(el, n === 'sp' ? 'nvSpPr' : 'nvCxnSpPr'), 'nvPr'), 'ph');
            const spPr = kid(el, 'spPr');
            if (ph) { phs.push({ where, type: attr(ph, 'type', 'body'), idx: attr(ph, 'idx', ''), xf: readXfrm(kid(spPr, 'xfrm'), map), sp: el }); continue; }
            const xf = readXfrm(kid(spPr, 'xfrm'), map); if (!xf) continue;
            const prst = kid(spPr, 'prstGeom') ? attr(kid(spPr, 'prstGeom'), 'prst', 'rect') : (kid(spPr, 'custGeom') ? 'custom' : 'rect');
            if (prst === 'custom') { note('略過自訂形狀（freeform）'); continue; }
            if (!SHAPES[prst]) note(`形狀「${prst}」以矩形近似`);
            const isLine = SHAPES[prst] === 'LINE' || n === 'cxnSp';
            const fill = isLine ? null : fillOf(spPr, el), line = lineOf(spPr, el), tx = isLine ? null : textOf(el);
            if (isLine) { if (line) objs.push({ t: 'shape', shape: 'LINE', ...xf, line }); }
            else if (fill || line) objs.push({ t: 'shape', shape: SHAPES[prst] || 'RECTANGLE', ...xf, fill, line, text: tx });
            else if (tx) objs.push({ t: 'text', ...xf, ...tx });
          } else if (n === 'pic') {
            const spPr = kid(el, 'spPr'), xf = readXfrm(kid(spPr, 'xfrm'), map), bf = kid(el, 'blipFill'); if (!xf || !bf) continue;
            const sr = kid(bf, 'srcRect'), f = k => parseFloat(attr(sr, k, 0)) / 100000;
            const crop = sr ? { l: f('l'), t: f('t'), r: f('r'), b: f('b') } : null;
            if (xf.rot) note('圖片旋轉未保留');
            const im = await imageFrom(kid(bf, 'blip'), rels, { crop, maxSide: 1600, aspect: xf.h ? xf.w / xf.h : 0 });
            if (im) objs.push({ t: 'image', data: im.data, x: xf.x, y: xf.y, w: xf.w, h: xf.h, avg: im.avg });
          } else if (n === 'graphicFrame') note('略過表格／圖表／SmartArt 物件');
        }
      }
      const ident = { fx: x => x, fy: y => y, sw: w => w, sh: h => h };
      const showMaster = attr(layout.documentElement, 'showMasterSp', '1') !== '0';
      if (showMaster) await walk(kid(kid(M.doc.documentElement, 'cSld'), 'spTree'), M.rels, ident, 'master');
      await walk(kid(kid(layout.documentElement, 'cSld'), 'spTree'), lrels, ident, 'layout');
      // 封面：第 1 張投影片上的圖片（標誌、滿版封面圖）也屬於封面外觀；滿版圖片當作背景
      if (kind === 'cover' && slideOv) {
        await walk(kid(kid(slideOv.doc.documentElement, 'cSld'), 'spTree'), slideOv.rels, ident, 'slide', true);
        const k = objs.findIndex(o => o.t === 'image' && o.w >= sizeW * 0.9 && o.h >= sizeH * 0.9);
        if (k >= 0) { const o = objs.splice(k, 1)[0]; bg.image = o.data; bg.avg = o.avg; delete bg.color; }
      }
      objs.forEach(o => { delete o.avg; });

      // 佔位框（標題／頁碼）：版面沒設就沿用母片
      const findPh = types => {
        const L = phs.find(p => p.where === 'layout' && types.includes(p.type)), Mp = phs.find(p => p.where === 'master' && types.includes(p.type));
        return { L, M: Mp };
      };
      const phStyle = (ph, masterStyleNode) => {
        const lvl = p => kid(kid(kid(p && p.sp, 'txBody'), 'lstStyle'), 'lvl1pPr');
        const nodes = [lvl(ph.L), lvl(ph.M), masterStyleNode].filter(Boolean);
        const pick = f => { for (const n of nodes) { const v = f(n); if (v != null && v !== '') return v; } return null; };
        const def = n => kid(n, 'defRPr');
        const bodyPr = p => kid(kid(p && p.sp, 'txBody'), 'bodyPr');
        return {
          size: pick(n => (attr(def(n), 'sz', '') ? parseFloat(attr(def(n), 'sz')) / 100 : null)),
          bold: pick(n => (attr(def(n), 'b', '') !== '' ? attr(def(n), 'b') === '1' : null)),
          color: pick(n => colorOf(kid(def(n), 'solidFill'))),
          font: pick(n => faceOf(def(n))),
          algn: pick(n => attr(n, 'algn', '')),
          anchor: attr(bodyPr(ph.L), 'anchor', '') || attr(bodyPr(ph.M), 'anchor', '') || '',
        };
      };
      const txStyles = kid(M.doc.documentElement, 'txStyles');
      const geom = ph => (ph.L && ph.L.xf) || (ph.M && ph.M.xf) || null;
      const tPh = kind === 'cover' ? (() => { const a = findPh(['ctrTitle']); return a.L || a.M ? a : findPh(['title']); })() : findPh(['title']);
      const tXf = geom(tPh);
      const tSt = phStyle(tPh, kid(kid(txStyles, 'titleStyle'), 'lvl1pPr'));
      const title = tXf ? { x: tXf.x, y: tXf.y, w: tXf.w, h: tXf.h, size: tSt.size || 32, bold: tSt.bold != null ? tSt.bold : true, color: tSt.color || (M.colors[M.clrMap.tx1] || '000000'),
        font: tSt.font || '', align: ({ ctr: 'center', r: 'right', l: 'left' })[tSt.algn] || 'left', valign: ({ t: 'top', b: 'bottom', ctr: 'middle' })[tSt.anchor] || 'middle' } : null;

      // 很多簡報的標題位置／字級是在每張投影片上個別調整，版面本身只有預設值：
      // 取使用此版面的投影片中最常見的標題設定，比版面預設值更貼近實際外觀。
      if (kind === 'content' && title) {
        const items = [];
        for (let i = 0; i < slidePaths.length; i++) {
          if (slideLayout[i] !== layoutPath) continue;
          const d = await xml(slidePaths[i]);
          for (const sp of desc(d, 'sp')) {
            const ph = kid(kid(kid(sp, 'nvSpPr'), 'nvPr'), 'ph');
            if (!ph || !['title', 'ctrTitle'].includes(attr(ph, 'type', ''))) continue;
            const xf = readXfrm(kid(kid(sp, 'spPr'), 'xfrm'), ident);
            const r0 = desc(sp, 'rPr')[0];
            items.push(xf ? { ...xf, sz: r0 && attr(r0, 'sz', '') ? parseFloat(attr(r0, 'sz')) / 100 : null, b: r0 && attr(r0, 'b', '') !== '' ? attr(r0, 'b') === '1' : null, color: r0 ? colorOf(kid(r0, 'solidFill')) : null, algn: attr(kid(kid(sp, 'txBody') && kid(kid(sp, 'txBody'), 'p'), 'pPr'), 'algn', '') } : null);
          }
        }
        const have = items.filter(Boolean), groups = {};
        have.forEach(it => { const k = [Math.round(it.x * 20), Math.round(it.y * 20), Math.round(it.h * 20), it.sz || 0].join('|'); (groups[k] = groups[k] || []).push(it); });
        const best = Object.values(groups).sort((a, b) => b.length - a.length)[0];
        if (best && best.length >= Math.max(2, Math.ceil(items.length * 0.4))) {
          const ws = best.map(i => i.w).sort((a, b) => a - b), it = best[0];
          Object.assign(title, { x: it.x, y: it.y, h: it.h, w: ws[Math.floor(ws.length / 2)] });
          if (it.sz) title.size = it.sz;
          if (it.b != null) title.bold = it.b;
          if (it.color) title.color = it.color;
          if (it.algn) title.align = ({ ctr: 'center', r: 'right', l: 'left' })[it.algn] || title.align;
        }
      }

      const nPh = findPh(['sldNum']), nXf = geom(nPh);
      let number = null;
      if (nXf) {
        const st = phStyle(nPh, null);
        const fld = nPh.L ? desc(nPh.L.sp, 'fld')[0] : (nPh.M ? desc(nPh.M.sp, 'fld')[0] : null), fr = fld && kid(fld, 'rPr');
        number = { x: nXf.x, y: nXf.y, w: nXf.w, h: nXf.h, size: (fr && attr(fr, 'sz', '') ? parseFloat(attr(fr, 'sz')) / 100 : st.size) || 12,
          color: (fr && colorOf(kid(fr, 'solidFill'))) || st.color || '595959', font: st.font || '', align: ({ ctr: 'center', l: 'left', r: 'right' })[st.algn] || 'right' };
      }

      const l = bg.color ? lum(bg.color) : (bg.avg ? lum(toHex(bg.avg)) : 1);
      return { bg, objects: objs, title, number, dark: l < 0.42, extent: bg.extent || null };
    }

    // ---------- 依選定的版面組成範本 ----------
    async function build(sel) {
      const notes = [];
      const s1 = slidePaths.length && slideLayout[0] === sel.cover ? { doc: await xml(slidePaths[0]), rels: await relsOf(slidePaths[0]) } : null;
      const cover = await part(sel.cover, 'cover', notes, s1), content = await part(sel.content, 'content', notes);
      const info = layoutInfo.find(x => x.path === sel.content), M = await master(info.master);
      const accent = M.colors.accent1 || '4472C4';
      const font = (await usedFont()) || M.fonts.minor.ea || M.fonts.major.ea || M.fonts.minor.latin || M.fonts.major.latin || FALLBACK_FONT;

      // 內容區域：標題下緣到頁尾物件上緣
      const t = content.title || { x: 0.4, y: 0.1, w: W - 3.2, h: 0.7 };
      const ex = content.extent;   // 背景圖裡的頁首／頁尾（以圖片高度的比例表示）
      const heads = content.objects.filter(o => o.w > W * 0.5 && o.y + o.h < H * 0.25).map(o => o.y + o.h);
      if (ex && ex.top) heads.push(ex.top * H);
      const top = Math.round(Math.min(2.2, Math.max(0.8, t.y + t.h + 0.12, heads.length ? Math.max(...heads) + 0.1 : 0)) * 100) / 100;
      const lowObjs = content.objects.filter(o => o.y > H * 0.82 && o.y < H).map(o => o.y);
      if (ex && ex.bottom < 1) lowObjs.push(ex.bottom * H);
      if (content.number && content.number.y > H * 0.82) lowObjs.push(content.number.y);
      const bottom = Math.round(((lowObjs.length ? Math.min(...lowObjs) : H - 0.3) - 0.08) * 100) / 100;
      const bw = Math.round((W - 0.7) * 100) / 100;
      const tpl = {
        version: 1, source: fileName || '', slide: { w: W, h: H }, font,
        colors: { head: accent, head2: mix(accent, '000000', 0.3), band1: mix(accent, 'FFFFFF', 0.8), band2: mix(accent, 'FFFFFF', 0.9) },
        body: { x: 0.35, y: top, w: bw, h: Math.max(3, Math.round((bottom - top) * 100) / 100) },
        update: { x: Math.round((W - 0.35 - 2.6) * 100) / 100, y: Math.round((t.y + (t.h - 0.37) / 2) * 100) / 100, w: 2.6, h: 0.37, size: 16, bold: true, color: (content.title && content.title.color) || '000000', align: 'right' },
        cover: { bg: cover.bg, objects: cover.objects, dark: cover.dark, textColor: (cover.title && cover.title.color) || (cover.dark ? 'FFFFFF' : '000000') },
        content: { bg: content.bg, objects: content.objects, title: content.title, number: content.number, dark: content.dark },
        notes,
      };
      if (content.dark) notes.push('內容頁背景偏暗：表格與圖表預設為淺色底，建議確認版面');
      return tpl;
    }
    return { W, H, layouts: layoutInfo, suggest, slideCount: slidePaths.length, build };
  }

  // ---------- 瀏覽器的圖片處理（裁切、縮小、取平均色） ----------
  // 簡報只收 PNG / JPEG：其他格式（webp、bmp、gif、svg）一律轉成 PNG（有透明）或 JPEG，
  // 否則匯出的 .pptx 會含有 PowerPoint 無法辨識的檔案而打不開。
  function browserTools() {
    const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
    async function rasterSvg(bytes, o) {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/svg+xml' }));
      try {
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg')); img.src = url; });
        let w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) { w = 800; h = Math.max(1, Math.round(800 / (o.aspect || 2))); }
        const k = Math.min(4, 1200 / Math.max(w, h)), cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        return cv;
      } finally { URL.revokeObjectURL(url); }
    }
    return {
      async process(bytes, mime, o = {}) {
        const src = mime === 'image/svg+xml' ? await rasterSvg(bytes, o) : await createImageBitmap(new Blob([bytes], { type: mime }));
        const c = o.crop || { l: 0, t: 0, r: 0, b: 0 };
        const sx = Math.round(c.l * src.width), sy = Math.round(c.t * src.height);
        const sw = Math.max(1, Math.round(src.width * (1 - c.l - c.r))), sh = Math.max(1, Math.round(src.height * (1 - c.t - c.b)));
        const k = Math.min(1, (o.maxSide || 1600) / Math.max(sw, sh)), dw = Math.max(1, Math.round(sw * k)), dh = Math.max(1, Math.round(sh * k));
        const cv = document.createElement('canvas'); cv.width = dw; cv.height = dh;
        cv.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
        const s = document.createElement('canvas'); s.width = s.height = 16;
        const sg = s.getContext('2d'); sg.drawImage(cv, 0, 0, 16, 16);
        const d = sg.getImageData(0, 0, 16, 16).data; let r = 0, g = 0, b = 0, n = 0, alpha = false;
        for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 250) alpha = true; if (d[i + 3] > 20) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; } }
        const avg = n ? [r / n, g / n, b / n] : null;
        let extent = null;
        if (o.analyze) {   // 找出背景圖頁首（上方）與頁尾（下方）佔用的高度，讓內容避開標誌與色帶
          const aw = 240, ah = Math.max(2, Math.round(240 * dh / dw)), a = document.createElement('canvas'); a.width = aw; a.height = ah;
          const ag = a.getContext('2d'); ag.drawImage(cv, 0, 0, aw, ah);
          const px = ag.getImageData(0, 0, aw, ah).data, frac = [];
          for (let y = 0; y < ah; y++) { let cc = 0; for (let x = 0; x < aw; x++) { const i = (y * aw + x) * 4; if (px[i + 3] > 40 && (px[i] < 238 || px[i + 1] < 238 || px[i + 2] < 238)) cc++; } frac.push(cc / aw); }
          let head = 0; for (let y = 0; y < Math.floor(ah * 0.4); y++) if (frac[y] > 0.04) head = (y + 1) / ah;
          let foot = 1; for (let y = Math.floor(ah * 0.6); y < ah; y++) if (frac[y] > 0.04) { foot = y / ah; break; }
          extent = { top: Math.round(head * 1000) / 1000, bottom: Math.round(foot * 1000) / 1000 };
        }
        // 原檔本來就是 PNG / JPEG、沒裁切、沒縮小、檔案不大：直接沿用，不重新壓縮
        if ((mime === 'image/png' || mime === 'image/jpeg') && !o.crop && k === 1 && bytes.length <= 400000) return { data: `${mime};base64,${b64(bytes)}`, avg, extent };
        const out = alpha ? 'image/png' : 'image/jpeg';
        return { data: cv.toDataURL(out, 0.88).replace(/^data:/, ''), avg, extent };
      },
    };
  }

  return { open, browserTools, mix, lum, FALLBACK_FONT };
});
