/* 將「總覽儀表板」匯出成 PowerPoint。
   版面沿用參考簡報（YT01 界面管理月會）：頁首標誌與藍色標題帶、頁尾公司標誌、右下頁碼、
   「更新至 yyy/m/d」、微軟正黑體、藍色表格（標題列 4472C4、淡藍相間列）。
   圖表是 PowerPoint 原生圖表（在 PowerPoint 內可直接編輯數據），不是圖片。
   build() 不碰 DOM，瀏覽器與 Node 都能執行（方便測試）。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.PptxExport = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FONT = '微軟正黑體';
  const INK = '1B2733', MUTED = '595959', LINE = 'D5DBE2';
  const BLUE = '4472C4', BAND1 = 'CFD5EA', BAND2 = 'E9EBF5';

  // 圖上用白字標註的色塊要有足夠對比：把過淺的灰換成深一點的灰
  const pc = c => { const h = String(c).replace('#', '').toUpperCase(); return ({ '9CA3AF': '8F98A6', 'D5DBE2': 'BCC3CD' })[h] || h; };
  const rocParts = d => ({ y: d.getFullYear() - 1911, m: d.getMonth() + 1, d: d.getDate() });
  const rocDate = d => { const r = rocParts(d); return `${r.y}/${r.m}/${r.d}`; };
  const ymd = d => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

  /* M = dashModel() 的結果；ctx = { PptxGenJS, project, ME, pieSel, STATUSES, STATUS_COLOR, PIE_MODES, REV_ORDER, assets, fn, today } */
  function build(M, ctx) {
    const { PptxGenJS, project, ME, STATUSES, STATUS_COLOR, PIE_MODES, REV_ORDER, assets, fn, today } = ctx;
    const pieSel = Object.keys(PIE_MODES).filter(k => (ctx.pieSel || []).includes(k));
    const upd = rocDate(today), rp = rocParts(today);
    const pres = new PptxGenJS();
    pres.layout = 'LAYOUT_WIDE';                       // 13.333" × 7.5"，與參考簡報相同
    pres.title = `${project.code || ''} 界面管理 ICD 作業進度`.trim();
    pres.author = '界面管理系統';
    pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

    // ---- 版面（layout）：封面、內容頁 ----
    pres.defineSlideMaster({ title: 'COVER', background: { data: assets.cover }, objects: [] });
    pres.defineSlideMaster({
      title: 'CONTENT',
      background: { data: assets.content },
      objects: [
        { placeholder: { options: { name: 'title', type: 'title', x: 1.5, y: 0.07, w: 8.8, h: 0.69, fontFace: FONT, fontSize: 32, bold: true, color: '000000', align: 'left', valign: 'middle', margin: 0 }, text: '' } },
        { text: { text: `更新至 ${upd}`, options: { x: 10.42, y: 0.31, w: 2.5, h: 0.37, fontFace: FONT, fontSize: 16, bold: true, color: '000000', align: 'right', valign: 'middle', margin: 0 } } },
      ],
      slideNumber: { x: 10.06, y: 6.98, w: 3.0, h: 0.4, fontFace: FONT, fontSize: 12, color: MUTED, align: 'right' },
    });

    let section = '';
    const startSection = t => { section = t; pres.addSection({ title: t }); };
    const content = title => {
      const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: section });
      s.addText(title, { placeholder: 'title' });
      return s;
    };
    const sub = (s, text) => s.addText(text, { x: 0.33, y: 0.92, w: 11.7, h: 0.5, fontFace: FONT, fontSize: 24, bold: true, color: INK, valign: 'middle', margin: 0, isTextBox: true });

    // ---- 封面 ----
    startSection('封面');
    const cv = pres.addSlide({ masterName: 'COVER', sectionTitle: section });
    cv.addText(project.name || project.code || '界面管理系統', { x: 1.2, y: 2.5, w: 10.9, h: 1.2, fontFace: FONT, fontSize: 32, bold: true, color: '000000', align: 'center', valign: 'middle', isTextBox: true });
    cv.addText([
      { text: '界面管理 ICD 作業進度報告', options: { fontSize: 44, bold: true, breakLine: true } },
      { text: `${rp.y} 年 ${rp.m} 月份`, options: { fontSize: 28, bold: true } },
    ], { x: 1.2, y: 3.8, w: 10.9, h: 1.7, fontFace: FONT, color: '000000', align: 'center', valign: 'top', isTextBox: true });
    cv.addText(upd, { x: 11.76, y: 6.96, w: 1.33, h: 0.4, fontFace: FONT, fontSize: 14, color: INK, align: 'right', valign: 'middle', margin: 0, isTextBox: true });

    // ---- 總覽：狀態統計＋類別分佈＋版次分佈 ----
    startSection('總覽');
    {
      const s = content('ICD 作業進度 - 總覽');
      const numColor = c => (({ '9CA3AF': '6B7280' })[String(c).replace('#', '').toUpperCase()] || String(c).replace('#', '').toUpperCase());
      const cards = [{ l: 'ICD 總數', n: M.all.length, c: '0B5CAB' }]
        .concat(STATUSES.map(st => ({ l: st, n: M.cnt(st), c: numColor(STATUS_COLOR[st]) })))
        .concat({ l: '逾期待處理', n: M.overdue.length, c: 'C62828' });
      const gap = 0.12, cw = (12.66 - gap * (cards.length - 1)) / cards.length;
      cards.forEach((c, k) => {
        s.addText([
          { text: String(c.n), options: { fontSize: 32, bold: true, color: c.c, breakLine: true } },
          { text: c.l, options: { fontSize: 12, color: INK } },
        ], { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.08, fill: { color: 'F2F6FB' }, line: { color: LINE, width: 0.75 },
          x: 0.33 + k * (cw + gap), y: 1.0, w: cw, h: 1.25, fontFace: FONT, align: 'center', valign: 'middle', margin: 2, isTextBox: true, objectName: `統計：${c.l}` });
      });

      const short = n => String(n).replace('外部 ICD · ', '外部·');
      s.addChart(pres.charts.BAR, STATUSES.map((st, k) => ({ name: st, labels: M.catRows.map(r => short(r.name)), values: M.catRows.map(r => r.by[k]) })), {
        x: 0.33, y: 2.45, w: 6.9, h: 4.1, barDir: 'bar', barGrouping: 'stacked', barGapWidthPct: 45,
        chartColors: STATUSES.map(st => pc(STATUS_COLOR[st])),
        showTitle: true, title: '各類別狀態分佈', titleFontFace: FONT, titleFontSize: 16, titleColor: INK,
        showLegend: true, legendPos: 'b', legendFontFace: FONT, legendFontSize: 11, legendColor: INK,
        showValue: true, dataLabelFormatCode: '[<3]"";#,##0', dataLabelPosition: 'ctr', dataLabelColor: 'FFFFFF', dataLabelFontFace: FONT, dataLabelFontSize: 12, dataLabelFontBold: true,
        catAxisOrientation: 'maxMin', catAxisLabelFontFace: FONT, catAxisLabelFontSize: 12, catAxisLabelColor: INK,
        valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
      });
      s.addChart(pres.charts.BAR, [{ name: 'ICD 數量', labels: M.revKeys.map(k => (REV_ORDER.includes(k) ? `${k} 版` : String(k))), values: M.revKeys.map(k => M.revCnt[k]) }], {
        x: 7.4, y: 2.45, w: 5.59, h: 4.1, barDir: 'col', barGapWidthPct: 40, chartColors: ['4472C4'],
        showTitle: true, title: '最新進版版次分佈', titleFontFace: FONT, titleFontSize: 16, titleColor: INK, showLegend: false,
        showValue: true, dataLabelPosition: 'outEnd', dataLabelColor: INK, dataLabelFontFace: FONT, dataLabelFontSize: 12,
        catAxisLabelFontFace: FONT, catAxisLabelFontSize: 12, catAxisLabelColor: INK,
        valAxisLabelFontFace: FONT, valAxisLabelFontSize: 11, valAxisLabelColor: MUTED, valGridLine: { color: 'E5E7EB', size: 0.5 }, catGridLine: { style: 'none' },
      });
    }

    // ---- 外部界面矩陣表 ----
    startSection('界面矩陣');
    {
      const s = content(`ICD 作業進度 - ${ME} 界面矩陣表`);
      sub(s, '界面矩陣表');
      const H = (text, o = {}) => ({ text, options: Object.assign({ bold: true, color: 'FFFFFF', fill: { color: BLUE }, align: 'center', valign: 'middle', fontFace: FONT, fontSize: 13 }, o) });
      const P = M.matrix.length;
      const rows = [
        [H('對口單位', { rowspan: 2 }), H(`${ME} 主導`, { colspan: 5 }), H(`對方主導（${ME} 從屬）`, { colspan: 5, fill: { color: '2F5597' } }), H('合計', { rowspan: 2 })],
        [...['O', 'I', 'S', 'P', 'F'].map(l => H(l)), ...['O', 'I', 'S', 'P', 'F'].map(l => H(l, { fill: { color: '2F5597' } }))],
      ];
      const sums = new Array(11).fill(0);
      M.matrix.forEach((r, k) => {
        const fill = { color: k % 2 ? BAND2 : BAND1 }, vals = [...r.led, ...r.party];
        vals.forEach((v, j) => { sums[j] += v; });
        const total = vals.reduce((a, b) => a + b, 0); sums[10] += total;
        const num = v => ({ text: String(v), options: { align: 'center', valign: 'middle', fill, fontFace: FONT, fontSize: 13, color: v ? INK : '8A96A3' } });
        rows.push([{ text: r.p, options: { bold: true, align: 'left', valign: 'middle', fill, fontFace: FONT, fontSize: 13, color: INK } }, ...vals.map(num), { text: String(total), options: { bold: true, align: 'center', valign: 'middle', fill, fontFace: FONT, fontSize: 13, color: INK } }]);
      });
      const T = { bold: true, fill: { color: 'B4C6E7' }, align: 'center', valign: 'middle', fontFace: FONT, fontSize: 13, color: INK };
      rows.push([{ text: '合計', options: Object.assign({}, T, { align: 'left' }) }, ...sums.map(v => ({ text: String(v), options: Object.assign({}, T) }))]);
      const rowH = Math.min(0.34, 4.6 / (P + 3));
      s.addTable(rows, { x: 0.33, y: 1.55, w: 12.66, colW: [2.1, ...new Array(10).fill(0.88), 1.76], rowH, border: { type: 'solid', pt: 1, color: 'FFFFFF' }, objectName: '界面矩陣表' });
      const unset = M.pOrder.reduce((a, p) => a + M.pRows[p].length, 0) - sums[10];   // 狀態未設定者不在矩陣的 O/I/S/P/F 內
      s.addText('O：Open　I：In Progress（含 WAIT SIGN）　S：Signed　P：Pending　F：Frozen' + (unset > 0 ? `　※另有 ${unset} 筆狀態未設定，未列入矩陣` : ''), { x: 0.33, y: 1.55 + rowH * (P + 3) + 0.1, w: 12.66, h: 0.35, fontFace: FONT, fontSize: 12, color: MUTED, margin: 0, isTextBox: true });
    }

    // ---- 各對口單位圓餅圖 ----
    startSection('對口單位');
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
    {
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
    if (pieSel.length) {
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
    startSection('待辦清單');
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
    const W = [1.9, 5.3, 1.1, 1.6, 1.5, 1.26];
    listSlides('逾期待處理', M.overdue, ['ICD 編碼', '名稱', '對口單位', '狀態', '應回覆日', '逾期'], W, i => {
      const d = fn.dueOf(i);
      return [{ text: i.code }, { text: fn.splitTitle(i.title)[0] }, { text: fn.partnerOf(i) }, { text: i.status || '—' },
        { text: d ? d.replace(/-/g, '/') : '—', o: { color: 'C00000' } }, { text: d ? `${fn.daysBetween(today, fn.parseD(d))} 天` : '逾期回覆', o: { color: 'C00000', bold: true } }];
    }, '本次無。');
    listSlides('90 天內預計完成', M.soon, ['ICD 編碼', '名稱', '對口單位', '狀態', '預計完成日', '剩餘'], W, i => [
      { text: i.code }, { text: fn.splitTitle(i.title)[0] }, { text: fn.partnerOf(i) }, { text: i.status || '—' },
      { text: String(i.expected_end).replace(/-/g, '/') }, { text: `${fn.daysBetween(fn.parseD(i.expected_end), today)} 天` }], '未來 90 天沒有預計完成項目。');

    const fileName = `${project.code || 'ICD'}_界面管理儀表板_${ymd(today).replace(/\//g, '')}.pptx`;
    return { pres, fileName };
  }
  return { build };
});
