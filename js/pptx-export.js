/* 將「總覽儀表板」匯出成 PowerPoint。
   版面沿用參考簡報（YT01 界面管理月會）：頁首標誌與藍色標題帶、頁尾公司標誌、右下頁碼、
   「更新至 yyy/m/d」、微軟正黑體、藍色表格（標題列 4472C4、淡藍相間列）。
   圖表是 PowerPoint 原生圖表（在 PowerPoint 內可直接編輯數據），不是圖片。
   build() 不碰 DOM，瀏覽器與 Node 都能執行（方便測試）。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.PptxExport = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULT_FONT = '微軟正黑體';
  const INK = '1B2733', MUTED = '595959', LINE = 'D5DBE2';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mixHex = (h, w, k) => { const p = s => [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)), a = p(h), b = p(w); return a.map((v, i) => Math.round(v * (1 - k) + b[i] * k).toString(16).padStart(2, '0')).join('').toUpperCase(); };

  // ---- 防呆：避免產生 PowerPoint 讀不了的檔案 ----
  // XML 不允許的控制字元（從 Excel 匯入的資料偶爾會夾帶）會讓整個檔案無法開啟，一律移除。
  const clean = x => {
    if (typeof x === 'string') return x.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
    if (Array.isArray(x)) return x.map(clean);
    if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) { const o = {}; Object.keys(x).forEach(k => { o[k] = clean(x[k]); }); return o; }
    return x;
  };
  // 圖片：以內容判斷真正格式，只接受 PNG / JPEG / GIF（webp、bmp、svg 等寫進簡報會讓 PowerPoint 判定檔案損壞）
  function normImage(d) {
    if (typeof d !== 'string') return null;
    const i = d.indexOf('base64,'); if (i < 0) return null;
    const b = d.slice(i + 7);
    const type = b.startsWith('iVBORw0KGgo') ? 'png' : b.startsWith('/9j/') ? 'jpeg' : b.startsWith('R0lGOD') ? 'gif' : null;
    return type ? `image/${type};base64,${b}` : null;
  }
  function sanitizeTemplate(T0, warnings) {
    const T = JSON.parse(JSON.stringify(T0)); let dropped = 0;
    ['cover', 'content'].forEach(k => {
      const part = T[k]; if (!part) return;
      if (part.bg && part.bg.image) { const n = normImage(part.bg.image); if (n) part.bg.image = n; else { dropped++; part.bg = { color: 'FFFFFF' }; } }
      part.objects = (part.objects || []).filter(o => { if (o.t !== 'image') return true; const n = normImage(o.data); if (n) { o.data = n; return true; } dropped++; return false; });
    });
    if (dropped) warnings.push(`版面中有 ${dropped} 張圖片格式不支援（例如 webp、svg），匯出時已略過；請到「簡報版面…」重新上傳該簡報以重新擷取`);
    return T;
  }
  // 匯出後整理（需要 JSZip）：物件編號重編成不重複、移除資料夾項目與指向不存在檔案的內容類型宣告。
  // pptxgenjs 的表格／頁碼物件編號可能與其他物件重複，部分 PowerPoint 版本會因此要求修復或拒絕開啟。
  async function polish(JSZip, buf) {
    const zin = await JSZip.loadAsync(buf), out = new JSZip();
    const names = Object.keys(zin.files).filter(n => !zin.files[n].dir);
    const have = new Set(names);
    const first = '[Content_Types].xml';
    for (const n of [first].concat(names.filter(x => x !== first))) {
      if (!have.has(n)) continue;
      if (n === first) {
        let x = await zin.file(n).async('string');
        x = x.replace(/<Override [^>]*PartName="([^"]+)"[^>]*\/>/g, (m, p) => (have.has(p.replace(/^\//, '')) ? m : ''));
        out.file(n, x, { createFolders: false }); continue;
      }
      if (/^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(n)) {
        let k = 1; const x = (await zin.file(n).async('string')).replace(/<p:cNvPr id="\d+"/g, () => `<p:cNvPr id="${k++}"`);
        out.file(n, x, { createFolders: false }); continue;
      }
      out.file(n, await zin.file(n).async('uint8array'), { createFolders: false, binary: true });
    }
    return out.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  }

  // 內建預設版面：參考簡報（YT01 界面管理月會）的母片。其他專案可上傳自己的 .pptx 擷取版面取代。
  function defaultTemplate(assets) {
    return {
      version: 1, source: '內建（YT01 界面管理月會版面）', slide: { w: 13.333, h: 7.5 }, font: DEFAULT_FONT,
      colors: { head: '4472C4', head2: '2F5597', band1: 'CFD5EA', band2: 'E9EBF5' },
      body: { x: 0.33, y: 0.92, w: 12.66, h: 5.68 },
      update: { x: 10.42, y: 0.31, w: 2.5, h: 0.37, size: 16, bold: true, color: '000000', align: 'right' },
      cover: { bg: { image: assets.cover }, objects: [], dark: false, textColor: '000000' },
      content: {
        bg: { image: assets.content }, objects: [], dark: false,
        title: { x: 1.5, y: 0.07, w: 8.8, h: 0.69, size: 32, bold: true, color: '000000', font: '', align: 'left', valign: 'middle' },
        number: { x: 10.06, y: 6.98, w: 3.0, h: 0.4, size: 12, color: '595959', font: '', align: 'right' },
      },
      notes: [],
    };
  }

  // 圖上用白字標註的色塊要有足夠對比：把過淺的灰換成深一點的灰
  const pc = c => { const h = String(c).replace('#', '').toUpperCase(); return ({ '9CA3AF': '8F98A6', 'D5DBE2': 'BCC3CD' })[h] || h; };
  const rocParts = d => ({ y: d.getFullYear() - 1911, m: d.getMonth() + 1, d: d.getDate() });
  const rocDate = d => { const r = rocParts(d); return `${r.y}/${r.m}/${r.d}`; };
  const ymd = d => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

  /* M = dashModel() 的結果；ctx = { PptxGenJS, project, ME, pieSel, STATUSES, STATUS_COLOR, PIE_MODES, REV_ORDER, assets, template, fn, today }
     template 省略時用內建預設版面（defaultTemplate）。
     include = { stats, category, revision, matrix, share, pies, overdue, soon }：各項是否納入簡報（省略＝全部納入）。 */
  function build(M, ctx) {
    const { PptxGenJS, project, ME, STATUSES, STATUS_COLOR, PIE_MODES, REV_ORDER, assets, fn, today } = ctx;
    const warnings = [];
    const inc = Object.assign({ stats: true, category: true, revision: true, matrix: true, share: true, pies: true, overdue: true, soon: true }, ctx.include || {});
    const T = sanitizeTemplate(ctx.template || defaultTemplate(assets), warnings);
    const FONT = T.font || DEFAULT_FONT;
    const COL = Object.assign({ head: '4472C4', head2: '2F5597', band1: 'CFD5EA', band2: 'E9EBF5' }, T.colors || {});
    const BLUE = COL.head, BAND1 = COL.band1, BAND2 = COL.band2, TOTAL = mixHex(COL.head, 'FFFFFF', 0.6);
    const SW = T.slide.w, SH = T.slide.h;
    const pieSel = Object.keys(PIE_MODES).filter(k => (ctx.pieSel || []).includes(k));
    const upd = rocDate(today), rp = rocParts(today);
    const pres = new PptxGenJS();
    pres.defineLayout({ name: 'TPL', width: SW, height: SH });
    pres.layout = 'TPL';
    pres.title = clean(`${project.code || ''} 界面管理 ICD 作業進度`.trim());
    pres.author = '界面管理系統';
    pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

    // ---- 設計座標 → 範本座標 ----
    // 內容是依 13.333"×7.5" 的「內容區（0.33,0.92,12.66×5.68）」設計；套用到範本時，
    // 內容頁縮放到範本的內容區，封面縮放到整張投影片，字級依比例微調。
    const D = { x: 0.33, y: 0.92, w: 12.66, h: 5.68 }, Bd = T.body || D;
    const gx = Bd.w / D.w, gy = Bd.h / D.h;
    const bodyMap = { x: v => Bd.x + (v - D.x) * gx, y: v => Bd.y + (v - D.y) * gy, w: v => v * gx, h: v => v * gy, f: clamp(Math.min(gx, gy), 0.8, 1.25) };
    const cx = SW / 13.333, cy = SH / 7.5;
    const coverMap = { x: v => v * cx, y: v => v * cy, w: v => v * cx, h: v => v * cy, f: clamp(Math.min(cx, cy), 0.8, 1.25) };
    const FONT_KEYS = ['fontSize', 'titleFontSize', 'legendFontSize', 'dataLabelFontSize', 'catAxisLabelFontSize', 'valAxisLabelFontSize'];
    function wrap(slide, map) {
      const fz = v => Math.round(v * map.f * 2) / 2;
      const geo = o => {
        if (!o) return o;
        const r = Object.assign({}, o);
        if (typeof r.x === 'number') r.x = map.x(r.x);
        if (typeof r.y === 'number') r.y = map.y(r.y);
        if (typeof r.w === 'number') r.w = map.w(r.w);
        if (typeof r.h === 'number') r.h = map.h(r.h);
        if (Array.isArray(r.colW)) r.colW = r.colW.map(map.w);
        if (typeof r.rowH === 'number') r.rowH = map.h(r.rowH); else if (Array.isArray(r.rowH)) r.rowH = r.rowH.map(map.h);
        if (typeof r.rectRadius === 'number') r.rectRadius *= map.f;
        FONT_KEYS.forEach(k => { if (typeof r[k] === 'number') r[k] = fz(r[k]); });
        return r;
      };
      const runs = t => (Array.isArray(t) ? t.map(r => (r && r.options ? Object.assign({}, r, { options: geo(r.options) }) : r)) : t);
      const rows = rs => rs.map(row => row.map(c => (c && c.options && typeof c.options.fontSize === 'number' ? Object.assign({}, c, { options: Object.assign({}, c.options, { fontSize: fz(c.options.fontSize) }) }) : c)));
      return {
        addText: (t, o) => slide.addText(clean(runs(t)), clean(geo(o))), addShape: (k, o) => slide.addShape(k, clean(geo(o))),
        addChart: (k, d, o) => slide.addChart(k, clean(d), clean(geo(o))), addTable: (r, o) => slide.addTable(clean(rows(r)), clean(geo(o))),
      };
    }

    // ---- 版面（layout）：封面、內容頁（背景、圖片、固定文字放進母片；形狀逐頁繪製以保留樣式） ----
    const bgImg = (bg, W, H) => (bg && bg.image ? [{ image: { x: 0, y: 0, w: W, h: H, data: bg.image } }] : []);   // 背景圖當作最底層圖片（pptxgenjs 的 background 圖片一律存成 .png，格式不符時有風險）
    const masterObjs = part => bgImg(part.bg, SW, SH).concat(part.objects.filter(o => o.t === 'image' || o.t === 'text').map(o => (o.t === 'image'
      ? { image: { x: o.x, y: o.y, w: o.w, h: o.h, data: o.data } }
      : { text: { text: o.text, options: { x: o.x, y: o.y, w: o.w, h: o.h, fontFace: o.font || FONT, fontSize: o.size, bold: !!o.bold, color: o.color, align: o.align, valign: o.valign, margin: o.margin } } })));
    const bgOf = bg => ({ color: (bg && !bg.image && bg.color) || 'FFFFFF' });
    const decorate = (slide, part) => part.objects.filter(o => o.t === 'shape').forEach(o => {
      const kind = pres.shapes[o.shape] || pres.shapes.RECTANGLE;
      const base = { x: o.x, y: o.y, w: o.w, h: o.h };
      if (o.rot) base.rotate = o.rot; if (o.flipH) base.flipH = true; if (o.flipV) base.flipV = true;
      const ln = o.line ? { color: o.line.color, width: o.line.pt } : { type: 'none' };
      if (o.shape === 'LINE') slide.addShape(kind, Object.assign(base, { line: ln }));
      else if (o.text) slide.addText(clean(o.text.text), Object.assign(base, { shape: kind, fill: o.fill ? { color: o.fill } : { type: 'none' }, line: ln, fontFace: o.text.font || FONT, fontSize: o.text.size, bold: !!o.text.bold, color: o.text.color, align: o.text.align, valign: o.text.valign, margin: o.text.margin, isTextBox: true }));
      else slide.addShape(kind, Object.assign(base, { fill: o.fill ? { color: o.fill } : { type: 'none' }, line: ln }));
    });
    const CP = T.cover, CT = T.content, TT = CT.title || { x: 0.4, y: 0.1, w: SW - 3.2, h: 0.7, size: 28, bold: true, color: '000000', font: '', align: 'left', valign: 'middle' };
    const UP = Object.assign({ x: SW - 2.95, y: 0.3, w: 2.6, h: 0.37, size: 16, bold: true, color: '000000', align: 'right' }, T.update || {});
    const titleW = UP.x > TT.x && UP.x < TT.x + TT.w ? Math.max(2, UP.x - TT.x - 0.1) : TT.w;   // 標題框不要壓到「更新至」
    pres.defineSlideMaster({ title: 'COVER', background: bgOf(CP.bg), objects: clean(masterObjs(CP)) });
    const contentMaster = {
      title: 'CONTENT',
      background: bgOf(CT.bg),
      objects: [
        ...clean(masterObjs(CT)),
        { placeholder: { options: { name: 'title', type: 'title', x: TT.x, y: TT.y, w: titleW, h: TT.h, fontFace: TT.font || FONT, fontSize: TT.size, bold: !!TT.bold, color: TT.color, align: TT.align, valign: TT.valign, margin: 0 }, text: '' } },
        { text: { text: `更新至 ${upd}`, options: { x: UP.x, y: UP.y, w: UP.w, h: UP.h, fontFace: FONT, fontSize: UP.size, bold: !!UP.bold, color: UP.color, align: UP.align, valign: 'middle', margin: 0 } } },
      ],
    };
    if (CT.number) contentMaster.slideNumber = { x: CT.number.x, y: CT.number.y, w: CT.number.w, h: CT.number.h, fontFace: CT.number.font || FONT, fontSize: CT.number.size, color: CT.number.color, align: CT.number.align };
    pres.defineSlideMaster(contentMaster);

    // 章節（section）延到真的建立第一張投影片時才加入，避免沒有投影片的空章節
    let section = '', pendingSection = '';
    const startSection = t => { pendingSection = t; };
    const ensureSection = () => { if (pendingSection) { pres.addSection({ title: pendingSection }); section = pendingSection; pendingSection = ''; } };
    const content = title => {
      ensureSection();
      const raw = pres.addSlide({ masterName: 'CONTENT', sectionTitle: section });
      decorate(raw, CT);
      raw.addText(clean(title), { placeholder: 'title' });
      return wrap(raw, bodyMap);
    };
    const sub = (s, text) => s.addText(text, { x: 0.33, y: 0.92, w: 11.7, h: 0.5, fontFace: FONT, fontSize: 24, bold: true, color: INK, valign: 'middle', margin: 0, isTextBox: true });

    // ---- 封面 ----
    startSection('封面'); ensureSection();
    const cvRaw = pres.addSlide({ masterName: 'COVER', sectionTitle: section });
    decorate(cvRaw, CP);
    const cv = wrap(cvRaw, coverMap), cvColor = CP.textColor || '000000';
    cv.addText(project.name || project.code || '界面管理系統', { x: 1.2, y: 2.5, w: 10.9, h: 1.2, fontFace: FONT, fontSize: 32, bold: true, color: cvColor, align: 'center', valign: 'middle', isTextBox: true });
    cv.addText([
      { text: '界面管理 ICD 作業進度報告', options: { fontSize: 44, bold: true, breakLine: true } },
      { text: `${rp.y} 年 ${rp.m} 月份`, options: { fontSize: 28, bold: true } },
    ], { x: 1.2, y: 3.8, w: 10.9, h: 1.7, fontFace: FONT, color: cvColor, align: 'center', valign: 'top', isTextBox: true });
    cv.addText(upd, { x: 11.76, y: 6.96, w: 1.33, h: 0.4, fontFace: FONT, fontSize: 14, color: cvColor, align: 'right', valign: 'middle', margin: 0, isTextBox: true });

    // ---- 總覽：狀態統計＋類別分佈＋版次分佈（依勾選項目排版） ----
    if (inc.stats || inc.category || inc.revision) {
      startSection('總覽');
      const s = content('ICD 作業進度 - 總覽');
      const charts = [inc.category && 'category', inc.revision && 'revision'].filter(Boolean);
      if (inc.stats) {
        const big = !charts.length;   // 只勾統計卡時放大
        const numColor = c => (({ '9CA3AF': '6B7280' })[String(c).replace('#', '').toUpperCase()] || String(c).replace('#', '').toUpperCase());
        const cards = [{ l: 'ICD 總數', n: M.all.length, c: '0B5CAB' }]
          .concat(STATUSES.map(st => ({ l: st, n: M.cnt(st), c: numColor(STATUS_COLOR[st]) })))
          .concat({ l: '逾期待處理', n: M.overdue.length, c: 'C62828' });
        const gap = 0.12, cw = (12.66 - gap * (cards.length - 1)) / cards.length;
        cards.forEach((c, k) => {
          s.addText([
            { text: String(c.n), options: { fontSize: big ? 44 : 32, bold: true, color: c.c, breakLine: true } },
            { text: c.l, options: { fontSize: big ? 14 : 12, color: INK } },
          ], { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.08, fill: { color: 'F2F6FB' }, line: { color: LINE, width: 0.75 },
            x: 0.33 + k * (cw + gap), y: big ? 1.7 : 1.0, w: cw, h: big ? 2.4 : 1.25, fontFace: FONT, align: 'center', valign: 'middle', margin: 2, isTextBox: true, objectName: `統計：${c.l}` });
        });
      }
      const cy0 = inc.stats ? 2.45 : 1.0, chH = inc.stats ? 4.1 : 5.55;
      const slot = k => (charts.length === 2 ? (k === 'category' ? { x: 0.33, w: 6.9 } : { x: 7.4, w: 5.59 }) : { x: 0.33, w: 12.66 });
      if (inc.category) {
        const short = n => String(n).replace('外部 ICD · ', '外部·');
        s.addChart(pres.charts.BAR, STATUSES.map((st, k) => ({ name: st, labels: M.catRows.map(r => short(r.name)), values: M.catRows.map(r => r.by[k]) })), {
          x: slot('category').x, y: cy0, w: slot('category').w, h: chH, barDir: 'bar', barGrouping: 'stacked', barGapWidthPct: 45,
          chartColors: STATUSES.map(st => pc(STATUS_COLOR[st])),
          showTitle: true, title: '各類別狀態分佈', titleFontFace: FONT, titleFontSize: 16, titleColor: INK,
          showLegend: true, legendPos: 'b', legendFontFace: FONT, legendFontSize: 11, legendColor: INK,
          showValue: true, dataLabelFormatCode: '[<3]"";#,##0', dataLabelPosition: 'ctr', dataLabelColor: 'FFFFFF', dataLabelFontFace: FONT, dataLabelFontSize: 12, dataLabelFontBold: true,
          catAxisOrientation: 'maxMin', catAxisLabelFontFace: FONT, catAxisLabelFontSize: 12, catAxisLabelColor: INK,
          valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
        });
      }
      if (inc.revision) {
        s.addChart(pres.charts.BAR, [{ name: 'ICD 數量', labels: M.revKeys.map(k => (REV_ORDER.includes(k) ? `${k} 版` : String(k))), values: M.revKeys.map(k => M.revCnt[k]) }], {
          x: slot('revision').x, y: cy0, w: slot('revision').w, h: chH, barDir: 'col', barGapWidthPct: 40, chartColors: ['4472C4'],
          showTitle: true, title: '最新進版版次分佈', titleFontFace: FONT, titleFontSize: 16, titleColor: INK, showLegend: false,
          showValue: true, dataLabelPosition: 'outEnd', dataLabelColor: INK, dataLabelFontFace: FONT, dataLabelFontSize: 12,
          catAxisLabelFontFace: FONT, catAxisLabelFontSize: 12, catAxisLabelColor: INK,
          valAxisLabelFontFace: FONT, valAxisLabelFontSize: 11, valAxisLabelColor: MUTED, valGridLine: { color: 'E5E7EB', size: 0.5 }, catGridLine: { style: 'none' },
        });
      }
    }

    // ---- 外部界面矩陣表 ----
    if (inc.matrix) {
      startSection('界面矩陣');
      const s = content(`ICD 作業進度 - ${ME} 界面矩陣表`);
      sub(s, '界面矩陣表');
      const H = (text, o = {}) => ({ text, options: Object.assign({ bold: true, color: 'FFFFFF', fill: { color: BLUE }, align: 'center', valign: 'middle', fontFace: FONT, fontSize: 13 }, o) });
      const P = M.matrix.length;
      const rows = [
        [H('對口單位', { rowspan: 2 }), H(`${ME} 主導`, { colspan: 5 }), H(`對方主導（${ME} 從屬）`, { colspan: 5, fill: { color: COL.head2 } }), H('合計', { rowspan: 2 })],
        [...['O', 'I', 'S', 'P', 'F'].map(l => H(l)), ...['O', 'I', 'S', 'P', 'F'].map(l => H(l, { fill: { color: COL.head2 } }))],
      ];
      const sums = new Array(11).fill(0);
      M.matrix.forEach((r, k) => {
        const fill = { color: k % 2 ? BAND2 : BAND1 }, vals = [...r.led, ...r.party];
        vals.forEach((v, j) => { sums[j] += v; });
        const total = vals.reduce((a, b) => a + b, 0); sums[10] += total;
        const num = v => ({ text: String(v), options: { align: 'center', valign: 'middle', fill, fontFace: FONT, fontSize: 13, color: v ? INK : '8A96A3' } });
        rows.push([{ text: r.p, options: { bold: true, align: 'left', valign: 'middle', fill, fontFace: FONT, fontSize: 13, color: INK } }, ...vals.map(num), { text: String(total), options: { bold: true, align: 'center', valign: 'middle', fill, fontFace: FONT, fontSize: 13, color: INK } }]);
      });
      const TOT = { bold: true, fill: { color: TOTAL }, align: 'center', valign: 'middle', fontFace: FONT, fontSize: 13, color: INK };
      rows.push([{ text: '合計', options: Object.assign({}, TOT, { align: 'left' }) }, ...sums.map(v => ({ text: String(v), options: Object.assign({}, TOT) }))]);
      const rowH = Math.min(0.34, 4.6 / (P + 3));
      s.addTable(rows, { x: 0.33, y: 1.55, w: 12.66, colW: [2.1, ...new Array(10).fill(0.88), 1.76], rowH, border: { type: 'solid', pt: 1, color: 'FFFFFF' }, objectName: '界面矩陣表' });
      const unset = M.pOrder.reduce((a, p) => a + M.pRows[p].length, 0) - sums[10];   // 狀態未設定者不在矩陣的 O/I/S/P/F 內
      s.addText('O：Open　I：In Progress（含 WAIT SIGN）　S：Signed　P：Pending　F：Frozen' + (unset > 0 ? `　※另有 ${unset} 筆狀態未設定，未列入矩陣` : ''), { x: 0.33, y: 1.55 + rowH * (P + 3) + 0.1, w: 12.66, h: 0.35, fontFace: FONT, fontSize: 12, color: MUTED, margin: 0, isTextBox: true });
    }

    // ---- 各對口單位圓餅圖 ----
    if (inc.share || (inc.pies && pieSel.length)) startSection('對口單位');
    const labelOf = (sl, ttl, withN) => ({ name: ttl || '數量', labels: sl.map(z => (withN ? `${z.label} ${z.n}` : z.label)), values: sl.map(z => z.n) });
    const pie = (s, sl, x, y, w, h, title, o = {}) => {
      const live = sl.filter(z => z.n > 0);
      if (!live.length) { s.addText('無資料', { x, y, w, h, fontFace: FONT, fontSize: 12, color: MUTED, align: 'center', valign: 'middle', isTextBox: true }); return; }
      s.addChart(pres.charts.PIE, [labelOf(live, title, !o.plainLegend)], Object.assign({
        x, y, w, h, chartColors: live.map(z => pc(z.color)),
        showTitle: !!title, title, titleFontFace: FONT, titleFontSize: 12, titleColor: INK,
        showLegend: true, legendPos: 'r', legendFontFace: FONT, legendFontSize: 10, legendColor: INK,
        showPercent: true, showValue: false, showLabel: false, dataLabelFormatCode: '[<0.07]"";0%', dataLabelColor: 'FFFFFF', dataLabelFontFace: FONT, dataLabelFontSize: 10, dataLabelFontBold: true,
        objectName: o.objectName || title,
      }, o));
    };
    if (inc.share) {
      // (1) 各單位 ICD 數量佔比
      const s = content('對口單位 ICD 數量佔比');
      const tot = M.shareSlices.reduce((a, z) => a + z.n, 0);
      sub(s, `外部 ICD 共 ${tot} 筆（主導＋從屬）`);
      pie(s, M.shareSlices, 0.33, 1.5, 6.6, 5.0, '', { plainLegend: true, legendPos: 'r', legendFontSize: 12, dataLabelFontSize: 12, showTitle: false, objectName: '對口單位 ICD 數量佔比' });
      const H = t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: BLUE }, align: 'center', valign: 'middle', fontFace: FONT, fontSize: 14 } });
      const rows = [[H('對口單位'), H('ICD 數'), H('佔比')]];
      M.shareSlices.forEach((z, k) => {
        const fill = { color: k % 2 ? BAND2 : BAND1 }, o = { fill, valign: 'middle', fontFace: FONT, fontSize: 14, color: INK };
        rows.push([{ text: z.label, options: Object.assign({ bold: true }, o) }, { text: String(z.n), options: Object.assign({ align: 'center' }, o) }, { text: `${tot ? (z.n / tot * 100).toFixed(1) : '0.0'}%`, options: Object.assign({ align: 'center' }, o) }]);
      });
      const rh = Math.min(0.4, 4.9 / rows.length);
      s.addTable(rows, { x: 7.3, y: 1.55, w: 5.69, colW: [2.4, 1.6, 1.69], rowH: rh, border: { type: 'solid', pt: 1, color: 'FFFFFF' }, objectName: '對口單位 ICD 數量表' });
    }
    if (inc.pies && pieSel.length) {
      // (2) 每個對口單位：依儀表板勾選的項目並列
      const k = pieSel.length;
      const cols = k === 1 ? 3 : k === 2 ? 2 : 1, rowsN = 2, per = cols * rowsN;
      const gx = 0.33, gy = 0.95, gw = 12.66, gh = 5.65, g = 0.12;
      const tw = (gw - (cols - 1) * g) / cols, th = (gh - (rowsN - 1) * g) / rowsN;
      const pages = chunk(M.pOrder, per);
      pages.forEach((names, pi) => {
        const s = content(`對口單位 ICD 作業進度圖${pages.length > 1 ? ` (${pi + 1}/${pages.length})` : ''}`);
        names.forEach((p, idx) => {
          const cx = gx + (idx % cols) * (tw + g), cy = gy + Math.floor(idx / cols) * (th + g), rows = M.pRows[p];
          s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: cx, y: cy, w: tw, h: th, rectRadius: 0.06, fill: { color: 'FFFFFF' }, line: { color: LINE, width: 0.75 }, objectName: `${p} 外框` });
          s.addText([{ text: p, options: { bold: true, fontSize: 16, color: INK } }, { text: `　${rows.length} 筆`, options: { fontSize: 12, color: MUTED } }],
            { x: cx + 0.12, y: cy + 0.05, w: tw - 0.24, h: 0.32, fontFace: FONT, valign: 'middle', margin: 0, isTextBox: true, objectName: `${p} 標題` });
          const cw = (tw - 0.2) / k;
          pieSel.forEach((m, j) => pie(s, M.tileSlices(rows, m), cx + 0.1 + j * cw, cy + 0.4, cw, th - 0.46, PIE_MODES[m], { objectName: `${p}｜${PIE_MODES[m]}`, legendPos: cw < 2.95 ? 'b' : 'r' }));   // 圖太窄時圖例放下方，避免擠壓圓餅
        });
      });
    }

    // ---- 逾期待處理／90 天內預計完成 ----
    if (inc.overdue || inc.soon) startSection('待辦清單');
    const listSlides = (title, rows, headers, widths, rowFn, emptyText) => {
      if (!rows.length) {
        const s = content(title); sub(s, '共 0 項');
        s.addText(emptyText, { x: 1.2, y: 2.4, w: 10.9, h: 1.6, fontFace: FONT, fontSize: 32, bold: true, color: '000000', align: 'center', valign: 'middle', isTextBox: true });
        return;
      }
      const pages = chunk(rows, 8);
      pages.forEach((part, pi) => {
        const s = content(title);
        sub(s, `共 ${rows.length} 項${pages.length > 1 ? `（${pi + 1}/${pages.length}）` : ''}`);
        const tbl = [headers.map(h => ({ text: h, options: { bold: true, color: 'FFFFFF', fill: { color: BLUE }, align: 'center', valign: 'middle', fontFace: FONT, fontSize: 14 } }))];
        part.forEach((i, k) => {
          const fill = { color: k % 2 ? BAND2 : BAND1 };
          tbl.push(rowFn(i).map((c, j) => ({ text: c.text, options: Object.assign({ fill, valign: 'middle', fontFace: FONT, fontSize: 14, color: INK, align: j === 1 ? 'left' : 'center' }, c.o || {}) })));
        });
        s.addTable(tbl, { x: 0.33, y: 1.55, w: 12.66, colW: widths, rowH: [0.45, ...new Array(part.length).fill(0.55)], border: { type: 'solid', pt: 1, color: 'FFFFFF' }, objectName: title });
      });
    };
    const COLW = [1.9, 5.3, 1.1, 1.6, 1.5, 1.26];
    if (inc.overdue) listSlides('逾期待處理', M.overdue, ['ICD 編碼', '名稱', '對口單位', '狀態', '應回覆日', '逾期'], COLW, i => {
      const d = fn.dueOf(i);
      return [{ text: i.code }, { text: fn.splitTitle(i.title)[0] }, { text: fn.partnerOf(i) }, { text: i.status || '—' },
        { text: d ? d.replace(/-/g, '/') : '—', o: { color: 'C00000' } }, { text: d ? `${fn.daysBetween(today, fn.parseD(d))} 天` : '逾期回覆', o: { color: 'C00000', bold: true } }];
    }, '本次無。');
    if (inc.soon) listSlides('90 天內預計完成', M.soon, ['ICD 編碼', '名稱', '對口單位', '狀態', '預計完成日', '剩餘'], COLW, i => [
      { text: i.code }, { text: fn.splitTitle(i.title)[0] }, { text: fn.partnerOf(i) }, { text: i.status || '—' },
      { text: String(i.expected_end).replace(/-/g, '/') }, { text: `${fn.daysBetween(fn.parseD(i.expected_end), today)} 天` }], '未來 90 天沒有預計完成項目。');

    const fileName = clean(`${project.code || 'ICD'}_界面管理儀表板_${ymd(today).replace(/\//g, '')}.pptx`).replace(/[\\/:*?"<>|]/g, '_');
    return { pres, fileName, warnings };
  }
  return { build, defaultTemplate, polish };
});
