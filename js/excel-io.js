/* Excel 匯入／匯出邏輯（不碰 DOM，Node 與瀏覽器都能執行；ExcelJS 由呼叫端傳入）。
   匯入：自動找出標題列、依欄位名稱對應到系統欄位（可手動修改）、解析成記錄、與系統現有資料比對出「新增／更新／無變更」。
   匯出：以「原來的 Excel 檔」當範本，把目前資料寫回去——沿用原檔的工作表、欄位順序、樣式、欄寬與未對應的欄位；
         沒有範本時產生標準格式。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ExcelIO = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const norm = s => String(s == null ? '' : s).replace(/[\s\u3000_\-－—–()（）［］\[\]【】:：/／\\.,，、。;；*＊#＃'"“”‘’]/g, '').toLowerCase();
  const hasCJK = s => /[\u3400-\u9fff]/.test(s);

  // ---------- 欄位定義 ----------
  const ICD_ALIASES = {
    category: ['類別', '分類', 'icd類別', 'category'],
    code: ['icd編碼', 'icd編號', '編碼', '編號', 'icdcode', 'icdno', '代碼', 'icd代碼', 'code'],
    item_no: ['項次', '序號', 'itemno', 'item', 'no', '項目編號'],
    leader: ['主導者', '主導', '主導單位', '主導方', 'leader'],
    party: ['從屬者', '從屬', '從屬單位', '從屬方', 'party', '配合單位'],
    revision: ['版次', '版本', 'rev', 'revision'],
    status: ['狀態', 'status', 'icd狀態', '簽署狀態'],
    interface_type: ['界面型態', '介面型態', '界面類型', '介面類型', '型態', 'interfacetype'],
    risk_related: ['與風險/安全相關', '風險安全相關', '風險相關', 'safetyrelated'],
    title: ['icd名稱', '名稱', 'icd標題', '標題', 'title', '界面名稱', '介面名稱'],
    description: ['名稱敘述/需求', '名稱敘述', '需求', '說明', '描述', 'description'],
    requirement_ref: ['機關需求書對應章節', '需求書對應章節', '機關需求書章節', '需求書章節'],
    er_content: ['er對應章節內容', 'er對應章節', 'er章節內容', 'er內容'],
    related_submittal: ['相關送審文件/編號', '相關送審文件', '送審文件'],
    phase: ['階段phase', '階段', 'phase'],
    expected_start: ['預期開始日', '預計開始日', '預期開始日期', '預計開始日期', '預計開始'],
    expected_end: ['預期完成日', '預計完成日', '預期完成日期', '預計完成日期', '預計完成'],
    actual_start: ['實際開始日', '實際開始日期', '實際開始'],
    signed_date: ['完成簽署日', '簽署日', '簽署日期', '完成簽署日期', '完成簽署'],
    latest_revision: ['最新進版版次', '最新版次', '最新進版', '最新版本'],
    latest_revision_date: ['最新進版日期', '最新進版日', '最新版次日期'],
    reply_status: ['回覆狀態', '回覆情形', '回覆情況'],
    expected_reply_date: ['預計回覆日期', '預計回覆日', '應回覆日', '預計回覆'],
    plan_sign_3m: ['未來三個月預計簽署', '未來3個月預計簽署', '三個月預計簽署', '預計簽署'],
    plan_issue_month: ['本月預計進版', '預計進版'],
    pending_start: ['pending預計啟動時間', 'pending啟動時間', '預計啟動時間'],
    correspondence: ['往來文件', '往來文件紀錄'],
    remark: ['備註', 'remark', '附註'],
  };
  const REV_FIELDS = [
    { k: 'icd_code', l: 'ICD 編碼', t: 'text', a: ['icd編碼', 'icd編號', '編碼', '編號', 'icdcode', 'code'] },
    { k: 'revision', l: '版次', t: 'text', a: ['版次', '版本', 'rev', 'revision'] },
    { k: 'issued_date', l: '發起日期', t: 'date', a: ['發起日期', '進版日期', '發文日期', '發起日', '進版日', 'issueddate'] },
    { k: 'reply_date', l: '回覆日期', t: 'date', a: ['回覆日期', '回覆日', 'replydate'] },
    { k: 'note', l: '備註', t: 'text', a: ['備註', '附註', 'note', 'remark'] },
    { k: 'icd_title', l: 'ICD 名稱', t: 'text', a: ['icd名稱', '名稱', 'icd標題', '標題', 'title'], display: true },
  ];
  const CORR_FIELDS = [
    { k: 'icd_code', l: 'ICD 編碼', t: 'text', a: ['icd編碼', 'icd編號', '編碼', '編號', 'icdcode', 'code'] },
    { k: 'logged_date', l: '日期', t: 'date', a: ['日期', '發文日期', '往來日期', '紀錄日期', 'date'] },
    { k: 'icd_title', l: 'ICD 名稱', t: 'text', a: ['icd名稱', '名稱', 'icd標題', '標題', 'title'], display: true },
    { k: 'direction', l: '方向', t: 'text', a: ['方向', '往來方向', '發文方向', 'direction'] },
    { k: 'revision', l: '版次', t: 'text', a: ['版次', '版本', 'rev', 'revision'] },
    { k: 'doc_ref', l: '發文文號', t: 'text', a: ['發文文號', '發文', '來文文號', '文號', '文件編號'] },
    { k: 'remark', l: '備註', t: 'text', a: ['備註', '發文備註', '附註', 'remark'] },
    { k: 'reply_date', l: '回覆日期', t: 'date', a: ['回覆日期', '回覆日', 'replydate'] },
    { k: 'reply_doc_ref', l: '回覆文號', t: 'text', a: ['回覆文號', '回覆文件', '回覆文號/文件'] },
    { k: 'reply_remark', l: '回覆備註', t: 'text', a: ['回覆備註', '回覆說明'] },
  ];
  const KIND_LABEL = { icd: 'ICD 清單', rev: '版次紀錄', corr: '往來文件紀錄', skip: '（略過）' };

  /* icdFields = 網站的 FIELDS（{k,l,t}）；回傳 { icd, rev, corr } 各含 fields: [{k,l,t,aliases:[normalized]}] */
  function makeKinds(icdFields) {
    const prep = f => ({ k: f.k, l: f.l, t: f.t, display: !!f.display, aliases: Array.from(new Set([f.l].concat(f.a || []).map(norm).filter(Boolean))) });
    return {
      icd: { fields: icdFields.map(f => prep({ k: f.k, l: f.l, t: f.t, a: ICD_ALIASES[f.k] || [] })) },
      rev: { fields: REV_FIELDS.map(prep) },
      corr: { fields: CORR_FIELDS.map(prep) },
    };
  }

  // ---------- 儲存格讀取 ----------
  function plain(cell) {
    let v = cell ? cell.value : null;
    if (v == null) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'object') {
      if ('result' in v) v = v.result;
      else if (Array.isArray(v.richText)) v = v.richText.map(r => r.text).join('');
      else if ('text' in v) v = v.text;
      else if ('error' in v) return null;
      else return null;
      if (v && typeof v === 'object' && !(v instanceof Date)) return null;
    }
    return v == null ? null : v;
  }
  const pad = n => String(n).padStart(2, '0');
  const ymdUTC = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  function parseDate(v) {   // 回傳 { v: 'YYYY-MM-DD'|null, bad: bool }
    if (v == null || v === '') return { v: null };
    if (v instanceof Date) return isNaN(v) ? { v: null, bad: true } : { v: ymdUTC(v) };
    if (typeof v === 'number') { if (v > 20000 && v < 80000) return { v: ymdUTC(new Date(Math.round((v - 25569) * 86400000))) }; return { v: null, bad: true }; }
    const s = String(v).trim(); if (!s) return { v: null };
    const m = s.match(/^(\d{2,4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*日?$/);
    if (!m) return { v: null, bad: true };
    let y = +m[1]; const mo = +m[2], d = +m[3];
    if (y < 200) y += 1911;   // 民國年
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return { v: null, bad: true };
    return { v: `${y}-${pad(mo)}-${pad(d)}` };
  }
  const STATUSES = ['OPEN', 'IN PROGRESS', 'WAIT SIGN', 'SIGNED', 'FROZEN', 'PENDING'];
  function parseStatus(v) {
    const s = String(v).trim().toUpperCase().replace(/\s+/g, ' ');
    const hit = STATUSES.find(x => x === s || x.replace(' ', '') === s.replace(' ', ''));
    return hit || null;
  }
  const REPLY = ['已回覆', '未回覆', '逾期回覆', '無版本'];
  function textOf(v) {
    if (v == null) return null;
    if (v instanceof Date) return ymdUTC(v);
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toFixed(6));
    const s = String(v).replace(/\r\n?/g, '\n').trim();
    return s === '' ? null : s;
  }
  // 依欄位型態轉成系統值；回傳 { v, warn }
  function convert(f, raw, ctx) {
    if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return { v: null };
    if (f.t === 'date') { const r = parseDate(raw); return r.bad ? { v: undefined, warn: `「${f.l}」日期格式無法辨識：${String(raw).slice(0, 20)}` } : { v: r.v }; }
    if (f.t === 'number') { const n = parseInt(String(raw).replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? { v: n } : { v: undefined, warn: `「${f.l}」不是數字：${String(raw).slice(0, 20)}` }; }
    const t = textOf(raw);
    if (t == null) return { v: null };
    if (f.k === 'status') { const s = parseStatus(t); return s ? { v: s } : { v: undefined, warn: `「狀態」無法辨識：${t.slice(0, 20)}（可用：${STATUSES.join('／')}）` }; }
    if (f.k === 'risk_related') { const u = t.toUpperCase(); if (['Y', 'YES', '是', 'TRUE', '1'].includes(u)) return { v: 'Y' }; if (['N', 'NO', '否', 'FALSE', '0'].includes(u)) return { v: 'N' }; return { v: undefined, warn: `「與風險/安全相關」請填 Y 或 N：${t.slice(0, 10)}` }; }
    if (f.k === 'reply_status') { const hit = REPLY.find(x => t.includes(x)); return hit ? { v: hit } : { v: t }; }
    if (f.k === 'category') {
      if (['ext_led', 'ext_party', 'internal'].includes(t)) return { v: t };
      if (/內部/.test(t)) return { v: 'internal' };
      if (/從屬/.test(t)) return { v: 'ext_party' };
      if (/主導/.test(t)) return { v: 'ext_led' };
      return { v: undefined, warn: `「類別」無法辨識：${t.slice(0, 20)}` };
    }
    if (f.k === 'code' || f.k === 'icd_code') return { v: t.replace(/\s+/g, ' ') };
    if (f.k === 'revision' && ctx && ctx.kind === 'rev') return { v: t.replace(/版$/, '').trim() };
    return { v: t };
  }

  // ---------- 標題列／欄位對應 ----------
  const rowTexts = (ws, r) => { const out = []; const row = ws.getRow(r); row.eachCell({ includeEmpty: false }, (cell, c) => { const t = textOf(plain(cell)); if (t != null) out.push({ col: c, text: t.replace(/\s+/g, ' ') }); }); return out; };
  const allAliases = kinds => { const set = new Set(); Object.values(kinds).forEach(k => k.fields.forEach(f => f.aliases.forEach(a => set.add(a)))); return set; };
  function detectHeaderRow(ws, kinds) {
    const al = allAliases(kinds); let best = { row: 1, n: 0 };
    const last = Math.min(ws.rowCount, 25);
    for (let r = 1; r <= last; r++) {
      const n = rowTexts(ws, r).filter(h => al.has(norm(h.text))).length;
      if (n > best.n) best = { row: r, n };
    }
    return best;
  }
  // headers: [{col,text}] → { col: fieldKey }
  function mapColumns(headers, kind, kinds, fuzzyOut) {   // fuzzyOut（可省略）：記下「只是近似比對」的欄
    const fields = kinds[kind].fields, cands = [];
    headers.forEach(h => {
      const n = norm(h.text); if (!n) return;
      fields.forEach(f => {
        let score = 0, len = 0;
        f.aliases.forEach(a => {
          if (a === n) { score = Math.max(score, 3); len = Math.max(len, a.length); }
          else if ((a.length >= 3 || (hasCJK(a) && a.length >= 2)) && n.includes(a)) { if (score < 1) { score = 1; len = a.length; } else if (score === 1) len = Math.max(len, a.length); }
          else if (n.length >= 3 && a.includes(n)) { if (score < 1) { score = 1; len = n.length; } }
        });
        if (score) cands.push({ col: h.col, k: f.k, score, len });
      });
    });
    cands.sort((a, b) => b.score - a.score || b.len - a.len || a.col - b.col);
    const cols = {}, used = new Set();
    cands.forEach(c => { if (cols[c.col] == null && !used.has(c.k)) { cols[c.col] = c.k; used.add(c.k); if (fuzzyOut && c.score < 3) fuzzyOut[c.col] = true; } });
    return cols;
  }
  function guessKind(cols) {
    const keys = new Set(Object.values(cols));
    if (keys.has('doc_ref') || keys.has('direction') || keys.has('reply_doc_ref')) return 'corr';
    if (keys.has('icd_code') && keys.has('issued_date')) return 'rev';
    if (keys.has('code') && (keys.has('status') || keys.has('title') || keys.has('leader') || keys.has('party') || keys.has('revision'))) return 'icd';
    if (keys.has('icd_code') && keys.has('revision')) return 'rev';
    return 'skip';
  }
  function guessCategory(name) {
    if (/內部/.test(name)) return 'internal';
    if (/從屬/.test(name)) return 'ext_party';
    if (/主導/.test(name)) return 'ext_led';
    return 'auto';
  }
  function dataRowCount(ws, headerRow) { let n = 0; for (let r = headerRow + 1; r <= ws.rowCount; r++) { if (rowTexts(ws, r).length) n++; } return n; }
  // 分析整本活頁簿：每個工作表的標題列、種類、欄位對應
  function analyze(wb, kinds) {
    return wb.worksheets.map(ws => {
      const hdr = detectHeaderRow(ws, kinds), headers = rowTexts(ws, hdr.row);
      let kind = 'skip', cols = {};
      let fuzzy = {};
      for (const k of ['icd', 'rev', 'corr']) { const fz = {}, c = mapColumns(headers, k, kinds, fz); if (guessKind(c) === k && Object.keys(c).length >= Object.keys(cols).length) { kind = k; cols = c; fuzzy = fz; } }
      return { name: ws.name, kind, category: kind === 'icd' ? guessCategory(ws.name) : 'auto', headerRow: hdr.row, headers, cols, fuzzy, nRows: dataRowCount(ws, hdr.row) };
    });
  }
  function reheader(ws, cfg, kinds) {   // 使用者改了標題列或種類：重新對應
    cfg.headers = rowTexts(ws, cfg.headerRow);
    cfg.fuzzy = {};
    cfg.cols = cfg.kind === 'skip' ? {} : mapColumns(cfg.headers, cfg.kind, kinds, cfg.fuzzy);
    cfg.nRows = dataRowCount(ws, cfg.headerRow);
  }

  // ---------- 讀出記錄 ----------
  function readSheet(ws, cfg, kinds) {
    const fields = Object.fromEntries(kinds[cfg.kind].fields.map(f => [f.k, f]));
    const recs = [], warns = [];
    for (let r = cfg.headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r), rec = { _row: r, _sheet: cfg.name }; let any = false;
      Object.entries(cfg.cols).forEach(([col, k]) => {
        const f = fields[k]; if (!f || f.display) return;
        const raw = plain(row.getCell(+col));
        if (raw != null && !(typeof raw === 'string' && raw.trim() === '')) any = true;
        const c = convert(f, raw, { kind: cfg.kind });
        if (c.warn) warns.push({ sheet: cfg.name, row: r, msg: c.warn });
        if (c.v !== undefined) rec[k] = c.v;
      });
      if (any) recs.push(rec);
    }
    return { recs, warns };
  }

  // ---------- 比對 ----------
  const nz = v => (v == null || v === '' ? null : String(v).replace(/\r\n?/g, '\n').trim() || null);
  const same = (a, b) => nz(a) === nz(b);
  function categoryOf(rec, cfg, ME) {
    if (rec.category) return rec.category;
    if (cfg.category && cfg.category !== 'auto') return cfg.category;
    if (rec.leader === ME) return 'ext_led';
    if (rec.party === ME) return 'ext_party';
    return 'internal';
  }
  /* existing = 目前專案的 ICD；sheets = [{cfg, recs}]；opts = { ME, clearBlank } */
  function diffIcds(existing, sheets, opts) {
    const byCode = new Map(), byLower = new Map();
    existing.forEach(i => { byCode.set(i.code, i); byLower.set(String(i.code).toLowerCase(), i); });
    const out = { news: [], updates: [], same: 0, errors: [], warnings: [] }, seen = new Map();
    sheets.forEach(({ cfg, recs }) => recs.forEach(rec => {
      const code = rec.code;
      if (!code) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: '缺少 ICD 編碼，已略過' }); return; }
      if (seen.has(code)) out.warnings.push({ sheet: rec._sheet, row: rec._row, msg: `ICD 編碼重複（也出現在「${seen.get(code)}」），以後出現者為準` });
      seen.set(code, `${rec._sheet} 第 ${rec._row} 列`);
      const ex = byCode.get(code) || byLower.get(String(code).toLowerCase());
      if (!ex) {
        const row = Object.assign({}, rec); delete row._row; delete row._sheet;
        row.category = categoryOf(rec, cfg, opts.ME);
        out.news = out.news.filter(n => n.code !== code); out.news.push(Object.assign(row, { _where: `${rec._sheet} 第 ${rec._row} 列` }));
        return;
      }
      const patch = {}, detail = [];
      Object.keys(rec).forEach(k => {
        if (k.startsWith('_') || k === 'code') return;
        const v = rec[k];
        if (v == null) { if (opts.clearBlank && k !== 'category' && ex[k] != null && ex[k] !== '') { patch[k] = null; detail.push({ k, old: ex[k], new: null }); } return; }   // 類別是必填欄位，不會被清空
        if (!same(v, ex[k])) { patch[k] = v; detail.push({ k, old: ex[k], new: v }); }
      });
      if (detail.length) out.updates = out.updates.filter(u => u.id !== ex.id).concat([{ id: ex.id, code: ex.code, patch, detail, _where: `${rec._sheet} 第 ${rec._row} 列` }]); else out.same++;
    }));
    return out;
  }
  function revNorm(s) { return String(s == null ? '' : s).replace(/版$/, '').trim(); }
  function diffRevs(existingRevs, codeToId, sheets, opts) {
    const exMap = new Map(); existingRevs.forEach(r => exMap.set(`${r.icd_id}|${revNorm(r.revision)}`, r));
    const out = { news: [], updates: [], same: 0, errors: [], warnings: [] };
    const seen = new Set();
    sheets.forEach(({ recs }) => recs.forEach(rec => {
      const id = codeToId(rec.icd_code);
      if (!rec.icd_code || !id) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: `找不到 ICD「${rec.icd_code || ''}」，已略過` }); return; }
      const rv = revNorm(rec.revision); if (!rv) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: '缺少版次，已略過' }); return; }
      const key = `${id}|${rv}`; if (seen.has(key)) { out.warnings.push({ sheet: rec._sheet, row: rec._row, msg: `版次重複：${rec.icd_code} ${rv}` }); }
      seen.add(key);
      const ex = exMap.get(key), vals = { issued_date: rec.issued_date, reply_date: rec.reply_date, note: rec.note };
      if (!ex) { out.news.push({ icd_id: id, icd_code: rec.icd_code, revision: rv, issued_date: rec.issued_date ?? null, reply_date: rec.reply_date ?? null, note: rec.note ?? null, _where: `${rec._sheet} 第 ${rec._row} 列` }); return; }
      const patch = {}, detail = [];
      Object.keys(vals).forEach(k => { const v = vals[k]; if (v == null) { if (opts.clearBlank && ex[k] != null) { patch[k] = null; detail.push({ k, old: ex[k], new: null }); } return; } if (!same(v, ex[k])) { patch[k] = v; detail.push({ k, old: ex[k], new: v }); } });
      if (detail.length) out.updates.push({ id: ex.id, code: rec.icd_code, label: rv, patch, detail, _where: `${rec._sheet} 第 ${rec._row} 列` }); else out.same++;
    }));
    return out;
  }
  function diffCorr(existingCorr, codeToId, sheets, opts) {
    const keyOf = (id, d, dir, doc) => [id, d || '', dir || '', doc || ''].join('|');
    const exMap = new Map(); existingCorr.forEach(r => exMap.set(keyOf(r.icd_id, r.logged_date, r.direction, r.doc_ref), r));
    const out = { news: [], updates: [], same: 0, errors: [], warnings: [] };
    sheets.forEach(({ recs }) => recs.forEach(rec => {
      const id = codeToId(rec.icd_code);
      if (!rec.icd_code || !id) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: `找不到 ICD「${rec.icd_code || ''}」，已略過` }); return; }
      const ex = exMap.get(keyOf(id, rec.logged_date, rec.direction, rec.doc_ref));
      const vals = { revision: rec.revision, remark: rec.remark, reply_date: rec.reply_date, reply_doc_ref: rec.reply_doc_ref, reply_remark: rec.reply_remark };
      if (!ex) { out.news.push({ icd_id: id, icd_code: rec.icd_code, logged_date: rec.logged_date ?? null, direction: rec.direction ?? null, doc_ref: rec.doc_ref ?? null, revision: rec.revision ?? null, remark: rec.remark ?? null, reply_date: rec.reply_date ?? null, reply_doc_ref: rec.reply_doc_ref ?? null, reply_remark: rec.reply_remark ?? null, _where: `${rec._sheet} 第 ${rec._row} 列` }); return; }
      const patch = {}, detail = [];
      Object.keys(vals).forEach(k => { const v = vals[k]; if (v == null) { if (opts.clearBlank && ex[k] != null) { patch[k] = null; detail.push({ k, old: ex[k], new: null }); } return; } if (!same(v, ex[k])) { patch[k] = v; detail.push({ k, old: ex[k], new: v }); } });
      if (detail.length) out.updates.push({ id: ex.id, code: rec.icd_code, label: rec.logged_date || '', patch, detail, _where: `${rec._sheet} 第 ${rec._row} 列` }); else out.same++;
    }));
    return out;
  }

  // ---------- 匯出：寫回儲存格 ----------
  const utcDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const cloneStyle = st => JSON.parse(JSON.stringify(st || {}));
  function copyRowStyle(src, dst, ncols) {
    for (let c = 1; c <= ncols; c++) { const s = src.getCell(c); if (s && s.style) dst.getCell(c).style = cloneStyle(s.style); }
    if (src.height) dst.height = src.height;
  }
  function dateColMode(ws, col, from, to) {   // 原檔該欄的日期是真正的日期，還是文字
    let dates = 0, texts = 0;
    for (let r = from; r <= Math.min(to, from + 200); r++) { const v = plain(ws.getRow(r).getCell(col)); if (v instanceof Date) dates++; else if (typeof v === 'string' && v.trim()) texts++; }
    return texts > dates ? 'text' : 'date';
  }
  function setCell(cell, f, val, mode) {
    if (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) return;   // 公式儲存格不覆蓋
    if (val == null || val === '') { cell.value = null; return; }
    if (f.t === 'date') {
      if (mode === 'text') { cell.value = String(val).replace(/-/g, '/'); return; }
      cell.value = utcDate(val); if (!cell.numFmt || cell.numFmt === 'General') cell.numFmt = 'yyyy/mm/dd'; return;
    }
    if (f.t === 'number') { cell.value = Number(val); return; }
    cell.value = String(val);
  }
  /* data = { icds, revs, corr, titleOf(icd_id), codeOf(icd_id), revOrder } ；sheets = 要寫的工作表設定；回傳摘要 */
  function fillWorkbook(wb, cfgSheets, kinds, data, only) {
    const summary = [];
    cfgSheets.forEach(cfg => {
      if (cfg.kind === 'skip' || (only && !only.includes(cfg.name))) return;
      const ws = wb.getWorksheet(cfg.name); if (!ws) { summary.push({ name: cfg.name, msg: '範本中找不到這個工作表，已略過' }); return; }
      const fields = Object.fromEntries(kinds[cfg.kind].fields.map(f => [f.k, f]));
      const colOf = k => { const e = Object.entries(cfg.cols).find(([, kk]) => kk === k); return e ? +e[0] : null; };
      const first = cfg.headerRow + 1, ncols = Math.max(ws.columnCount, ...Object.keys(cfg.cols).map(Number));
      const modes = {}; Object.entries(cfg.cols).forEach(([c, k]) => { if (fields[k] && fields[k].t === 'date') modes[c] = dateColMode(ws, +c, first, ws.rowCount); });
      let lastData = first - 1; for (let r = first; r <= ws.rowCount; r++) if (rowTexts(ws, r).length) lastData = r;
      const styleRow = lastData >= first ? ws.getRow(lastData) : (cfg.styleRow ? ws.getRow(cfg.styleRow) : ws.getRow(cfg.headerRow));
      // 系統裡是空的欄位不去清 Excel 既有內容（避免蓋掉只存在於 Excel 的資料）
      const put = (row, rec) => Object.entries(cfg.cols).forEach(([c, k]) => { const f = fields[k]; if (f && !f.display && rec[k] != null && rec[k] !== '') setCell(row.getCell(+c), f, rec[k], modes[c]); });
      if (cfg.kind === 'icd') {
        let recs = data.icds.filter(i => cfg.category === 'auto' ? true : i.category === cfg.category);
        recs = recs.slice().sort((a, b) => (a.item_no ?? 1e9) - (b.item_no ?? 1e9) || String(a.code).localeCompare(String(b.code)));
        const codeCol = colOf('code'); if (!codeCol) { summary.push({ name: cfg.name, msg: '沒有對應「ICD 編碼」欄，已略過' }); return; }
        const rowOf = new Map();
        for (let r = first; r <= ws.rowCount; r++) { const t = textOf(plain(ws.getRow(r).getCell(codeCol))); if (t) { const key = t.replace(/\s+/g, ' '); if (!rowOf.has(key)) rowOf.set(key, r); } }   // 原檔有重複編碼時，寫在第一次出現的那一列
        let upd = 0, add = 0, next = lastData + 1; const present = new Set();
        recs.forEach(rec => {
          const r = rowOf.get(rec.code); present.add(rec.code);
          if (r) { put(ws.getRow(r), rec); upd++; }
          else { const row = ws.getRow(next++); copyRowStyle(styleRow, row, ncols); put(row, rec); add++; }
        });
        const keep = [...rowOf.keys()].filter(c => !present.has(c)).length;
        summary.push({ name: cfg.name, msg: `更新 ${upd} 列、新增 ${add} 列${keep ? `；原檔有 ${keep} 列在系統中找不到（已保留原樣）` : ''}` });
      } else {
        const list = cfg.kind === 'rev'
          ? data.revs.slice().sort((a, b) => String(data.codeOf(a.icd_id)).localeCompare(String(data.codeOf(b.icd_id))) || data.revOrder.indexOf(a.revision) - data.revOrder.indexOf(b.revision))
          : data.corr.slice().sort((a, b) => String(a.logged_date || '').localeCompare(String(b.logged_date || '')) || String(data.codeOf(a.icd_id)).localeCompare(String(data.codeOf(b.icd_id))));
        const oldN = lastData - first + 1;
        const base = oldN > 0 ? ws.getRow(first) : ws.getRow(cfg.headerRow);
        const baseStyle = oldN > 0 ? base : styleRow;
        list.forEach((rec, i) => {
          const row = ws.getRow(first + i);
          if (i >= oldN) copyRowStyle(baseStyle, row, ncols);
          for (let c = 1; c <= ncols; c++) { const cell = row.getCell(c); if (!(cell.value && typeof cell.value === 'object' && 'formula' in cell.value)) cell.value = null; }
          const full = Object.assign({}, rec, { icd_code: data.codeOf(rec.icd_id), icd_title: data.titleOf(rec.icd_id) });
          Object.entries(cfg.cols).forEach(([c, k]) => { const f = fields[k]; if (f) setCell(row.getCell(+c), f, full[k], modes[c]); });
        });
        if (oldN > list.length) ws.spliceRows(first + list.length, oldN - list.length);
        summary.push({ name: cfg.name, msg: `寫入 ${list.length} 列（取代原有 ${Math.max(0, oldN)} 列）` });
      }
    });
    return summary;
  }

  // ---------- 匯出：沒有範本時的標準格式 ----------
  function buildDefault(ExcelJS, kinds, data, catLabels) {
    const wb = new ExcelJS.Workbook(); wb.creator = '界面管理系統'; wb.created = new Date();
    const cfg = [];
    const HEAD = { font: { bold: true, color: { argb: 'FFFFFFFF' }, name: '微軟正黑體' }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } }, alignment: { vertical: 'middle', horizontal: 'center', wrapText: true }, border: { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } };
    const BODY = { font: { name: '微軟正黑體' }, alignment: { vertical: 'top', wrapText: true }, border: { top: { style: 'thin', color: { argb: 'FFBFBFBF' } }, left: { style: 'thin', color: { argb: 'FFBFBFBF' } }, bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } }, right: { style: 'thin', color: { argb: 'FFBFBFBF' } } } };
    const sheet = (name, kind, category, fields) => {
      const ws = wb.addWorksheet(name.replace(/[\\/?*\[\]:]/g, '_').slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
      const cols = {};
      fields.forEach((f, i) => { cols[i + 1] = f.k; const c = ws.getRow(1).getCell(i + 1); c.value = f.l; c.style = JSON.parse(JSON.stringify(HEAD)); ws.getColumn(i + 1).width = f.t === 'area' ? 34 : f.t === 'date' ? 13 : f.k === 'code' || f.k === 'icd_code' ? 20 : f.k === 'title' || f.k === 'doc_ref' ? 30 : 14; });
      ws.getRow(1).height = 30;
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: fields.length } };
      cfg.push({ name: ws.name, kind, category, headerRow: 1, cols });
      fields.forEach((f, i) => { ws.getRow(2).getCell(i + 1).style = JSON.parse(JSON.stringify(BODY)); });   // 第 2 列當作資料列的樣式來源
      cfg[cfg.length - 1].styleRow = 2;
      return ws;
    };
    const icdFields = kinds.icd.fields.filter(f => f.k !== 'category');
    ['ext_led', 'ext_party', 'internal'].forEach(cat => { if (data.icds.some(i => i.category === cat)) sheet(catLabels[cat], 'icd', cat, icdFields); });
    if (data.revs.length) sheet('版次紀錄', 'rev', 'auto', kinds.rev.fields);
    if (data.corr.length) sheet('往來文件紀錄', 'corr', 'auto', kinds.corr.fields);
    if (!wb.worksheets.length) sheet(catLabels.ext_led, 'icd', 'ext_led', icdFields);
    return { wb, cfg };
  }
  return { makeKinds, analyze, reheader, readSheet, diffIcds, diffRevs, diffCorr, fillWorkbook, buildDefault, norm, KIND_LABEL, STATUSES };
});
