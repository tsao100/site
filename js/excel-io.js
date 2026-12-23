/* Excel 匯入／匯出邏輯（不碰 DOM，Node 與瀏覽器都能執行；ExcelJS 由呼叫端傳入）。
   匯入：自動找出（多層）標題列與資料起始列、依欄位名稱對應到系統欄位（可手動修改）、
         只把「確定是清單」的工作表當資料、解析成記錄，並與系統現有資料比對出「新增／更新／無變更」。
   匯出：以「原來的 Excel 檔」當範本，把目前資料寫回去（保留工作表、樣式、欄寬、未對應的欄位與公式、日期寫法）。
   版本 2：支援三層標題、分組標籤列、橫向版次欄（A版／B版…）、日期格式學習；對模糊的工作表預設略過。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ExcelIO = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = 2;
  const norm = s => String(s == null ? '' : s).replace(/敍/g, '敘').replace(/臺/g, '台').replace(/介面/g, '界面')
    .replace(/[\s\u3000_\-－—–()（）［］\[\]【】:：/／\\.,，、。;；*＊#＃'"“”‘’]/g, '').toLowerCase();
  const hasCJK = s => /[\u3400-\u9fff]/.test(s);
  // 「項次Item」「ICD編碼 ICD Code」這類中英對照標題：拆成中文段與英文段分別比對
  const tokensOf = text => {
    const set = new Set([norm(text)]);
    String(text == null ? '' : text).replace(/([\u3400-\u9fff]+)/g, ' $1 ').split(/[\s/／()（）:：,，、;；]+/).forEach(t => { const n = norm(t); if (n.length >= 2) set.add(n); });
    set.delete(''); return [...set];
  };

  // ---------- 欄位定義 ----------
  const ICD_ALIASES = {
    category: ['類別', '分類', 'icd類別', 'category'],
    code: ['icd編碼', 'icd編號', '編碼', '編號', 'icdcode', 'icdno', '代碼', 'icd代碼', 'code'],
    item_no: ['項次', '序號', 'itemno', 'item', 'no', '項目編號'],
    leader: ['主導者', '主導', '主導單位', '主導方', 'leader', 'interfaceleader'],
    party: ['從屬者', '從屬', '從屬單位', '從屬方', 'party', '配合單位', 'interfaceparty'],
    revision: ['版次', '版本', 'rev', 'revision'],
    status: ['狀態', 'status', 'icd狀態', '簽署狀態'],
    interface_type: ['界面型態', '界面類型', '型態', 'interfacetype', 'typeofinterface'],
    risk_related: ['與風險/安全相關', '風險安全相關', '風險相關', '是否與風險相關', '是否與安全相關', 'safetyrelated'],
    title: ['icd名稱', '名稱', 'icd標題', '標題', 'title', '界面名稱', 'icdtitle'],
    description: ['名稱敘述/需求', '名稱敘述', 'icd名稱敘述', '需求', '說明', '描述', 'description'],
    requirement_ref: ['機關需求書對應章節', '需求書對應章節', '機關需求書章節', '需求書章節', '機關需求書'],
    er_content: ['er對應章節內容', 'er對應章節', 'er章節內容', 'er內容'],
    related_submittal: ['相關送審文件/編號', '相關送審文件名稱/編號', '相關送審文件', '送審文件'],
    phase: ['階段phase', '階段', 'phase'],
    expected_start: ['預期開始日', '預計開始日', '預期開始日期', '預計開始日期', '預計開始', 'expectedstart'],
    expected_end: ['預期完成日', '預計完成日', '預期完成日期', '預計完成日期', '預計完成', 'expectedend'],
    actual_start: ['實際開始日', '實際開始日期', '實際開始', 'actualstart'],
    signed_date: ['完成簽署日', '簽署日', '簽署日期', '完成簽署日期', '完成簽署', 'actualsigned'],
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
    { k: 'reply_date', l: '回覆日期', t: 'date', a: ['回覆日期', '回覆日', 'replydate', '從屬方回覆日期'] },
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

  function makeKinds(icdFields) {
    const prep = f => ({ k: f.k, l: f.l, t: f.t, display: !!f.display, aliases: Array.from(new Set([f.l].concat(f.a || []).map(norm).filter(Boolean))) });
    return {
      icd: { fields: icdFields.map(f => prep({ k: f.k, l: f.l, t: f.t, a: ICD_ALIASES[f.k] || [] })) },
      rev: { fields: REV_FIELDS.map(prep) },
      corr: { fields: CORR_FIELDS.map(prep) },
    };
  }

  // ---------- 儲存格讀取與轉換 ----------
  const DAY = 86400000, EPOCH_1899 = Date.UTC(1899, 11, 30), MIN_DATE = Date.UTC(1950, 0, 1);
  const pad = n => String(n).padStart(2, '0');
  const ymdUTC = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const validDate = d => d instanceof Date && !isNaN(d);
  function plain(cell) {
    let v = cell ? cell.value : null;
    if (v == null) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'object') {
      if ('result' in v) v = v.result;
      else if (Array.isArray(v.richText)) v = v.richText.map(r => r.text).join('');
      else if ('text' in v) v = v.text;
      else return null;
      if (v && typeof v === 'object' && !(v instanceof Date)) return null;
    }
    return v == null ? null : v;
  }
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  // 回傳 { v: 'YYYY-MM-DD'|null, bad: bool }。1950 年以前（Excel 的 0／1899-12-30，來自公式參照空白格）與 Invalid Date 都視為「空白」。
  function parseDate(v) {
    if (v == null || v === '') return { v: null };
    if (v instanceof Date) return !validDate(v) || v.getTime() < MIN_DATE ? { v: null } : { v: ymdUTC(v) };
    if (typeof v === 'number') { if (v === 0) return { v: null }; if (v > 20000 && v < 80000) return { v: ymdUTC(new Date(Math.round((v - 25569) * DAY))) }; return { v: null, bad: true }; }
    const s = String(v).trim(); if (!s || /^invalid date$/i.test(s)) return { v: null };
    let m = s.match(/^(\d{2,4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*日?(?:[ T].*)?$/);
    if (m) {
      let y = +m[1]; const mo = +m[2], d = +m[3];
      if (y < 200) y += 1911;   // 民國年
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return { v: null, bad: true };
      return y < 1950 ? { v: null } : { v: `${y}-${pad(mo)}-${pad(d)}` };
    }
    m = s.match(/^[A-Za-z]{3},? ([A-Za-z]{3}) (\d{1,2}),? (\d{4})/);   // Wed May 29 2024 00:00:00 GMT+0800 (...)
    if (m && MONTHS[m[1].toLowerCase()]) return +m[3] < 1950 ? { v: null } : { v: `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(+m[2])}` };
    return { v: null, bad: true };
  }
  const STATUSES = ['OPEN', 'IN PROGRESS', 'WAIT SIGN', 'SIGNED', 'FROZEN', 'PENDING'];
  function parseStatus(v) {
    const s = String(v).trim().toUpperCase().replace(/\s+/g, ' ');
    return STATUSES.find(x => x === s || x.replace(' ', '') === s.replace(' ', '')) || null;
  }
  const REPLY = ['已回覆', '未回覆', '逾期回覆', '無版本'];
  // 文字化：Date 若是 1950 年前（數字 0 被套了日期格式）還原成數字；Invalid Date 視為空白
  function textOf(v) {
    if (v == null) return null;
    if (v instanceof Date) { if (!validDate(v)) return null; return v.getTime() < MIN_DATE ? String(Math.round((v.getTime() - EPOCH_1899) / DAY)) : ymdUTC(v); }
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toFixed(6));
    const s = String(v).replace(/\r\n?/g, '\n').trim();
    return s === '' || /^invalid date$/i.test(s) ? null : s;
  }
  const BAD_CODE = /[\u3400-\u9fff\s]/;
  function convert(f, raw, ctx) {
    if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return { v: null };
    if (f.t === 'date') { const r = parseDate(raw); return r.bad ? { v: undefined, warn: `「${f.l}」日期格式無法辨識：${String(raw).slice(0, 20)}` } : { v: r.v }; }
    if (f.t === 'number') {
      const n = raw instanceof Date ? NaN : parseInt(String(raw).replace(/[^\d-]/g, ''), 10);
      return Number.isFinite(n) ? { v: n } : { v: undefined, warn: `「${f.l}」不是數字：${String(raw).slice(0, 20)}` };
    }
    const t = textOf(raw);
    if (t == null) return { v: null };
    if (f.k === 'status') { const s = parseStatus(t); return s ? { v: s } : { v: undefined, warn: `「狀態」無法辨識：${t.slice(0, 20)}（可用：${STATUSES.join('／')}）` }; }
    if (f.k === 'risk_related') { const u = t.toUpperCase(); if (['Y', 'YES', '是', 'TRUE', '1'].includes(u)) return { v: 'Y' }; if (['N', 'NO', '否', 'FALSE', '0'].includes(u)) return { v: 'N' }; return { v: undefined, warn: `「與風險/安全相關」請填 Y 或 N：${t.slice(0, 10)}` }; }
    if (f.k === 'reply_status') { const hit = REPLY.find(x => t.includes(x)); return hit ? { v: hit } : { v: undefined, warn: `「回覆狀態」無法辨識：${t.slice(0, 16)}` }; }
    if (f.k === 'category') {
      if (['ext_led', 'ext_party', 'internal'].includes(t)) return { v: t };
      if (/內部/.test(t)) return { v: 'internal' };
      if (/從屬/.test(t)) return { v: 'ext_party' };
      if (/主導/.test(t)) return { v: 'ext_led' };
      return { v: undefined, warn: `「類別」無法辨識：${t.slice(0, 20)}` };
    }
    if (f.k === 'code' || f.k === 'icd_code') { const c = t.trim(); return BAD_CODE.test(c) || c.length > 40 ? { v: undefined, bad: true, warn: `ICD 編碼格式異常（含中文或空白）：${c.slice(0, 24)}` } : { v: c }; }
    if (f.k === 'revision' && ctx && ctx.kind === 'rev') return { v: t.replace(/版$/, '').trim() };
    return { v: t };
  }
  const looksLikeCode = t => typeof t === 'string' && t.length <= 40 && /^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(t) && (/\d/.test(t) || /-/.test(t));

  // ---------- 標題列／欄位對應 ----------
  const rowTexts = (ws, r) => { const out = []; ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => { const t = textOf(plain(cell)); if (t != null) out.push({ col: c, text: t.replace(/\s+/g, ' ') }); }); return out; };
  const aliasSet = kinds => { const set = new Set(); Object.values(kinds).forEach(k => k.fields.forEach(f => f.aliases.forEach(a => set.add(a)))); return set; };
  const isPartial = (t, a) => t.length >= 3 && ((a.length >= 3 || (hasCJK(a) && a.length >= 2)) && t.includes(a) || (a.length >= 3 && a.includes(t)));
  function rowScore(ws, r, kinds, al, list) {   // 這一列像不像標題列（比對到的欄位名稱數）
    const seen = new Set(), hs = rowTexts(ws, r).filter(h => !seen.has(h.text) && seen.add(h.text));   // 合併儲存格每格都讀到同一段文字，只計一次
    if (hs.length < 3) return 0;
    let m = 0;
    hs.forEach(h => { if (/統計/.test(h.text)) return; const ts = tokensOf(h.text); if (ts.some(t => al.has(t))) m += 2; else if (ts.some(t => list.some(a => isPartial(t, a)))) m += 1; });
    return m;
  }
  /* 標題可能有 2～3 層（含合併儲存格）：回傳 headerFrom..headerRow（連續的標題列） */
  function detectLayout(ws, kinds) {
    const al = aliasSet(kinds), list = [...al], last = Math.min(ws.rowCount, 40), score = {};
    for (let r = 1; r <= last; r++) score[r] = rowScore(ws, r, kinds, al, list);
    let from = 0; for (let r = 1; r <= last; r++) if (score[r] >= 4) { from = r; break; }
    if (!from) { let best = { r: 1, s: 0 }; for (let r = 1; r <= last; r++) if (score[r] > best.s) best = { r, s: score[r] }; from = best.r; }
    let to = from; while (score[to + 1] >= 4) to++;
    return { headerFrom: from, headerRow: to, score: score[from] || 0 };
  }
  const collectHeaders = (ws, from, to) => {   // 每欄把各標題列的文字合併
    const byCol = new Map();
    for (let r = from; r <= to; r++) rowTexts(ws, r).forEach(h => { const e = byCol.get(h.col) || { col: h.col, texts: [] }; if (!e.texts.includes(h.text)) e.texts.push(h.text); byCol.set(h.col, e); });
    return [...byCol.values()].sort((a, b) => a.col - b.col).map(e => Object.assign(e, { text: e.texts.join(' / ') }));
  };
  function mapColumns(headers, kind, kinds, fuzzyOut) {   // fuzzyOut（可省略）：記下「只是近似比對」的欄
    const fields = kinds[kind].fields, cands = [];
    headers.forEach(h => {
      if (h.texts.some(t => /統計/.test(t))) return;   // 統計欄（如「未來三個月預計簽署統計」）不是資料欄
      fields.forEach(f => {
        let score = 0, len = 0;
        h.texts.forEach(text => tokensOf(text).forEach(t => f.aliases.forEach(a => {
          if (a === t) { if (score < 3 || a.length > len) { score = 3; len = Math.max(len, a.length); } }
          else if (score < 3 && isPartial(t, a)) { score = Math.max(score, 1); len = Math.max(len, Math.min(a.length, t.length)); }
        })));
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
  const codeColOf = cfg => { const k = cfg.kind === 'icd' ? 'code' : 'icd_code'; const e = Object.entries(cfg.cols).find(([, kk]) => kk === k); return e ? +e[0] : null; };
  // 資料起始列：標題列之後，第一個「編碼欄是 ICD 編碼樣子」的列（跳過 DCV、RST 這類分組標籤列）
  function findFirstData(ws, cfg) {
    const cc = codeColOf(cfg); if (!cc) return cfg.headerRow + 1;
    const last = Math.min(ws.rowCount, cfg.headerRow + 40);
    for (let r = cfg.headerRow + 1; r <= last; r++) if (looksLikeCode(textOf(plain(ws.getRow(r).getCell(cc))) || '')) return r;
    return cfg.headerRow + 1;
  }
  function countData(ws, cfg) {
    const cc = codeColOf(cfg); if (!cc) return 0; let n = 0;
    for (let r = cfg.firstDataRow; r <= ws.rowCount; r++) if (looksLikeCode(textOf(plain(ws.getRow(r).getCell(cc))) || '')) n++;
    return n;
  }
  // 橫向版次欄：標題列有「A版／B版…」，其下是「發起日期／回覆日期」
  function detectRevCols(headers) {
    const out = [];
    headers.forEach(h => {
      const m = h.texts.map(t => t.match(/^\s*([A-Za-z0-9]{1,3})\s*版\s*$/)).find(Boolean);
      if (!m) return;
      const kind = h.texts.some(t => /回覆|reply/i.test(t)) ? 'reply' : h.texts.some(t => /發起|提送|發文|issued/i.test(t)) ? 'issued' : null;
      if (!kind) return;
      let g = out.find(x => x.rev === m[1].toUpperCase() && x[kind] == null); if (!g) { g = { rev: m[1].toUpperCase() }; out.push(g); }
      g[kind] = h.col;
    });
    return out.filter(g => g.issued || g.reply);
  }
  function fillCfg(ws, cfg, kinds) {   // 依 headerFrom/headerRow/kind 重新計算欄位對應、資料起始列、橫向版次欄
    cfg.headers = collectHeaders(ws, cfg.headerFrom, cfg.headerRow);
    cfg.fuzzy = {}; cfg.cols = cfg.kind === 'skip' ? {} : mapColumns(cfg.headers, cfg.kind, kinds, cfg.fuzzy);
    if (!cfg.dataRowManual) cfg.firstDataRow = cfg.kind === 'skip' ? cfg.headerRow + 1 : findFirstData(ws, cfg);
    cfg.revCols = cfg.kind === 'icd' ? detectRevCols(cfg.headers) : [];
    if (cfg.revWide == null) cfg.revWide = true;
    cfg.nRows = cfg.kind === 'skip' ? 0 : countData(ws, cfg);
    return cfg;
  }
  const SKIP_NAME = /legend|note|矩陣|進度圖|統計|summary|chart|作業狀況|說明/i;
  // 分析整本活頁簿。保守：只把「明確像 ICD 清單／版次紀錄／往來文件」的工作表當資料，其他一律預設略過（可手動改）
  function analyze(wb, kinds) {
    const cfgs = wb.worksheets.map(ws => {
      const lay = detectLayout(ws, kinds);
      const base = { name: ws.name, kind: 'skip', category: 'auto', headerFrom: lay.headerFrom, headerRow: lay.headerRow, firstDataRow: lay.headerRow + 1, reason: '' };
      let best = null;
      for (const k of ['icd', 'rev', 'corr']) {
        const t = Object.assign({}, base, { kind: k }); fillCfg(ws, t, kinds);
        const n = Object.keys(t.cols).length, keys = new Set(Object.values(t.cols));
        const ok = guessKind(t.cols) === k && t.nRows > 0 && (k === 'icd' ? n >= 8 && keys.has('code') && keys.has('title') : k === 'rev' ? n >= 3 : n >= 4);
        if (ok && (!best || n > Object.keys(best.cols).length)) best = t;
      }
      if (!best) { const c = Object.assign({}, base); fillCfg(ws, c, kinds); c.reason = '看起來不是 ICD 清單／版次紀錄／往來文件，預設略過'; return c; }
      if (SKIP_NAME.test(ws.name)) { best.reason = '看起來是說明／報表／統計表，預設略過'; best.suggest = best.kind; best.kind = 'skip'; fillCfg(ws, best, kinds); return best; }
      if (best.kind === 'icd') best.category = guessCategory(ws.name);
      return best;
    });
    // 同類別的 ICD 清單若有多張（例如複製出來的「(2)」），只留最完整的一張
    const groups = {};
    cfgs.filter(c => c.kind === 'icd').forEach(c => { const key = c.category === 'auto' ? '*' : c.category; (groups[key] = groups[key] || []).push(c); });
    Object.values(groups).forEach(list => {
      if (list.length < 2) return;
      const score = c => Object.keys(c.cols).length * 1000 + c.nRows - (/\(\d+\)\s*$|複製|copy/i.test(c.name) ? 100000 : 0);
      list.sort((a, b) => score(b) - score(a));
      list.slice(1).forEach(c => { c.suggest = 'icd'; c.kind = 'skip'; c.reason = `與「${list[0].name}」是同類別，疑似重複的複本，預設略過`; });
    });
    const sheets = wb.worksheets;
    cfgs.forEach((c, i) => { if (c.kind === 'skip') fillCfg(sheets[i], c, kinds); });
    return cfgs;
  }
  function reheader(ws, cfg, kinds) { cfg.reason = ''; return fillCfg(ws, cfg, kinds); }

  // ---------- 讀出記錄 ----------
  function readSheet(ws, cfg, kinds) {
    const fields = Object.fromEntries(kinds[cfg.kind].fields.map(f => [f.k, f]));
    const recs = [], warns = [], errors = [], codeKey = cfg.kind === 'icd' ? 'code' : 'icd_code';
    const revCells = (cfg.kind === 'icd' && cfg.revWide && cfg.revCols) ? cfg.revCols.flatMap(g => [g.issued, g.reply]).filter(Boolean) : [];
    const filled = v => v != null && !(typeof v === 'string' && v.trim() === '') && !(v instanceof Date && (!validDate(v) || v.getTime() < MIN_DATE));
    for (let r = cfg.firstDataRow || cfg.headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r), rec = { _row: r, _sheet: cfg.name }, rowWarns = []; let mapped = 0, badCode = false;
      Object.entries(cfg.cols).forEach(([col, k]) => {
        const f = fields[k]; if (!f || f.display) return;
        const raw = plain(row.getCell(+col)); if (filled(raw)) mapped++;
        const c = convert(f, raw, { kind: cfg.kind });
        if (c.bad) badCode = true;
        if (c.warn) rowWarns.push({ sheet: cfg.name, row: r, msg: c.warn });
        if (c.v !== undefined) rec[k] = c.v;
      });
      revCells.forEach(c => { if (filled(plain(row.getCell(c)))) mapped++; });
      if (!mapped) continue;   // 沒有任何「有對應的欄位」有內容：空列、或只有統計欄數字的合計列
      if (!rec[codeKey]) {
        if (mapped <= 2 && !badCode) continue;   // 分組標籤列（如「DCV」）：不是資料，也不產生警告
        errors.push({ sheet: cfg.name, row: r, msg: badCode ? '編碼格式異常（不是 ICD 編碼），已略過' : '缺少 ICD 編碼，已略過' }); continue;
      }
      warns.push(...rowWarns);
      if (cfg.kind === 'icd' && cfg.revWide && cfg.revCols && cfg.revCols.length) {
        rec._revs = [];
        cfg.revCols.forEach(g => {
          const i = g.issued ? parseDate(plain(row.getCell(g.issued))) : { v: null }, p = g.reply ? parseDate(plain(row.getCell(g.reply))) : { v: null };
          if (i.bad || p.bad) warns.push({ sheet: cfg.name, row: r, msg: `版次 ${g.rev} 的日期格式無法辨識` });
          if (i.v || p.v) rec._revs.push({ revision: g.rev, issued_date: i.v || null, reply_date: p.v || null });
        });
      }
      recs.push(rec);
    }
    return { recs, warns, errors };
  }
  // 橫向版次欄 → 版次紀錄（與「版次紀錄」工作表的記錄同格式）
  function revRecsFromIcd(reads) {
    const out = [];
    reads.forEach(rd => { if (rd.cfg.kind === 'icd') rd.recs.forEach(rec => (rec._revs || []).forEach(v => out.push({ _row: rec._row, _sheet: rd.cfg.name, icd_code: rec.code, ...v }))); });
    return out;
  }

  // ---------- 比對 ----------
  const nz = v => (v == null || v === '' ? null : String(v).replace(/\r\n?/g, '\n').trim() || null);
  const cmpKey = v => { const t = nz(v); return t == null ? null : t.replace(/[\s,，;；]+/g, ''); };   // 比對時忽略換行／逗號寫法的差異（如多選項用換行或逗號分隔）
  const same = (a, b) => cmpKey(a) === cmpKey(b);
  // 先前壞匯入留下的無效值（1950 年以前的日期、NaN-NaN-NaN、Invalid Date）：Excel 對應欄是空白時自動清掉
  const isJunk = v => typeof v === 'string' && (/^(NaN-NaN-NaN|Invalid Date)$/i.test(v.trim()) || /^(18\d\d|19[0-4]\d)-\d\d-\d\d$/.test(v.trim()));
  function categoryOf(rec, cfg, ME) {
    if (rec.category) return rec.category;
    if (cfg.category && cfg.category !== 'auto') return cfg.category;
    if (rec.leader === ME) return 'ext_led';
    if (rec.party === ME) return 'ext_party';
    return 'internal';
  }
  /* existing = 目前專案的 ICD；sheets = [{cfg, recs, errors}]；opts = { ME, clearBlank } */
  function diffIcds(existing, sheets, opts) {
    const byCode = new Map(), byLower = new Map();
    existing.forEach(i => { byCode.set(i.code, i); byLower.set(String(i.code).toLowerCase(), i); });
    const out = { news: [], updates: [], same: 0, errors: [], warnings: [], missing: [] }, seen = new Map(), cats = new Set();
    sheets.forEach(({ cfg, recs, errors }) => {
      if (!cfg.category || cfg.category === 'auto') ['ext_led', 'ext_party', 'internal'].forEach(c => cats.add(c)); else cats.add(cfg.category);
      (errors || []).forEach(e => out.errors.push(e));
      recs.forEach(rec => {
        const code = rec.code;
        if (!code) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: '缺少 ICD 編碼，已略過' }); return; }
        if (seen.has(code)) out.warnings.push({ sheet: rec._sheet, row: rec._row, msg: `ICD 編碼重複（也出現在「${seen.get(code)}」），以後出現者為準` });
        seen.set(code, `${rec._sheet} 第 ${rec._row} 列`);
        const ex = byCode.get(code) || byLower.get(String(code).toLowerCase());
        if (!ex) {
          const row = Object.assign({}, rec); delete row._row; delete row._sheet; delete row._revs;
          row.category = categoryOf(rec, cfg, opts.ME);
          out.news = out.news.filter(n => n.code !== code); out.news.push(Object.assign(row, { _where: `${rec._sheet} 第 ${rec._row} 列` }));
          return;
        }
        const patch = {}, detail = [];
        Object.keys(rec).forEach(k => {
          if (k.startsWith('_') || k === 'code') return;
          const v = rec[k];
          if (v == null) { if (k !== 'category' && ex[k] != null && ex[k] !== '' && (opts.clearBlank || isJunk(ex[k]))) { patch[k] = null; detail.push({ k, old: ex[k], new: null }); } return; }   // 類別是必填欄位，不會被清空；無效值一律清掉
          if (!same(v, ex[k])) { patch[k] = v; detail.push({ k, old: ex[k], new: v }); }
        });
        if (detail.length) out.updates = out.updates.filter(u => u.id !== ex.id).concat([{ id: ex.id, code: ex.code, patch, detail, _where: `${rec._sheet} 第 ${rec._row} 列` }]); else out.same++;
      });
    });
    // 系統有、但這份 Excel 沒有的 ICD（只看 Excel 涵蓋的類別）。是否刪除由使用者決定。
    const seenLower = new Set(Array.from(seen.keys()).map(c => String(c).toLowerCase()));
    out.missing = existing.filter(i => cats.has(i.category) && !seenLower.has(String(i.code).toLowerCase()));
    return out;
  }
  const revNorm = s => String(s == null ? '' : s).replace(/版$/, '').trim();
  function diffRevs(existingRevs, codeToId, sheets, opts) {
    const exMap = new Map(); existingRevs.forEach(r => exMap.set(`${r.icd_id}|${revNorm(r.revision)}`, r));
    const out = { news: [], updates: [], same: 0, errors: [], warnings: [] }, seen = new Set();
    sheets.forEach(({ recs }) => recs.forEach(rec => {
      const id = codeToId(rec.icd_code);
      if (!rec.icd_code || !id) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: `找不到 ICD「${rec.icd_code || ''}」，已略過` }); return; }
      const rv = revNorm(rec.revision); if (!rv) { out.errors.push({ sheet: rec._sheet, row: rec._row, msg: '缺少版次，已略過' }); return; }
      const key = `${id}|${rv}`; if (seen.has(key)) out.warnings.push({ sheet: rec._sheet, row: rec._row, msg: `版次重複：${rec.icd_code} ${rv}` });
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

  // ---------- 匯出：寫回儲存格（保留原檔的日期寫法） ----------
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const utcDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const cloneStyle = st => JSON.parse(JSON.stringify(st || {}));
  const isFormula = v => v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v);
  function copyRowStyle(src, dst, ncols) {
    for (let c = 1; c <= ncols; c++) { const s = src.getCell(c); if (s && s.style) dst.getCell(c).style = cloneStyle(s.style); }
    if (src.height) dst.height = src.height;
  }
  function datePattern(ws, col, from, to) {   // 學習原檔該欄的日期寫法
    const cnt = { date: 0, iso: 0, slash: 0, js: 0 }; let jsSuffix = '';
    for (let r = from; r <= Math.min(to, from + 300); r++) {
      const cell = ws.getRow(r).getCell(col), v = plain(cell); if (v == null || isFormula(cell.value)) continue;
      if (v instanceof Date) { cnt.date++; continue; }
      if (typeof v !== 'string') continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) cnt.iso++;
      else if (/^\d{2,4}\/\d{1,2}\/\d{1,2}$/.test(v.trim())) cnt.slash++;
      else { const m = v.match(/^[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d{4} \d\d:\d\d:\d\d(.*)$/); if (m) { cnt.js++; jsSuffix = m[1]; } }
    }
    const best = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    return best[1] ? { mode: best[0], suffix: jsSuffix } : { mode: 'date', suffix: '' };
  }
  // 這一格原本的寫法（真正的日期、ISO、斜線、民國年、JS 日期字串）；空格或看不出來就用整欄的寫法
  function cellPattern(cell, colPat) {
    const v = plain(cell);
    if (v instanceof Date) return { mode: 'date' };
    if (typeof v === 'string') {
      const t = v.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { mode: 'iso' };
      const m = t.match(/^(\d{2,4})\/\d{1,2}\/\d{1,2}$/); if (m) return { mode: +m[1] < 200 ? 'roc' : 'slash' };
      const j = t.match(/^[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d{4} \d\d:\d\d:\d\d(.*)$/); if (j) return { mode: 'js', suffix: j[1] };
    }
    return colPat || { mode: 'date' };
  }
  function setCell(cell, f, val, pat) {
    if (isFormula(cell.value)) return;   // 公式儲存格不覆蓋
    if (val == null || val === '') { cell.value = null; return; }
    if (f.t === 'date') {
      const mode = pat ? pat.mode : 'date';
      if (mode === 'iso') { cell.value = val; return; }
      if (mode === 'slash') { cell.value = String(val).replace(/-/g, '/'); return; }
      if (mode === 'roc') { const [y, m, d] = val.split('-').map(Number); cell.value = `${y - 1911}/${m}/${d}`; return; }   // 民國年，如 113/11/1
      if (mode === 'js') { const d = utcDate(val); cell.value = `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${pad(d.getUTCDate())} ${d.getUTCFullYear()} 00:00:00${pat.suffix}`; return; }
      cell.value = utcDate(val); if (!cell.numFmt || cell.numFmt === 'General') cell.numFmt = 'yyyy/mm/dd'; return;
    }
    if (f.t === 'number') { cell.value = Number(val); return; }
    cell.value = String(val);
  }
  function extendFilter(ws, lastRow) {
    const af = ws.autoFilter; if (!af) return;
    if (typeof af === 'string') { const m = af.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/); if (m && +m[4] < lastRow) ws.autoFilter = `${m[1]}${m[2]}:${m[3]}${lastRow}`; }
    else if (af.to && af.to.row < lastRow) af.to.row = lastRow;
  }
  /* data = { icds, revs, corr, titleOf, codeOf, revOrder }；cfgSheets = 範本的工作表設定；only = 要寫的工作表名稱（省略＝全部） */
  function fillWorkbook(wb, cfgSheets, kinds, data, only) {
    const summary = [];
    cfgSheets.forEach(cfg => {
      if (cfg.kind === 'skip' || (only && !only.includes(cfg.name))) return;
      const ws = wb.getWorksheet(cfg.name); if (!ws) { summary.push({ name: cfg.name, msg: '範本中找不到這個工作表，已略過' }); return; }
      const fields = Object.fromEntries(kinds[cfg.kind].fields.map(f => [f.k, f]));
      const colOf = k => { const e = Object.entries(cfg.cols).find(([, kk]) => kk === k); return e ? +e[0] : null; };
      const first = cfg.firstDataRow || cfg.headerRow + 1;
      const ncols = Math.max(ws.columnCount, ...Object.keys(cfg.cols).map(Number), ...(cfg.revCols || []).flatMap(g => [g.issued || 0, g.reply || 0]));
      const pats = {}; Object.entries(cfg.cols).forEach(([c, k]) => { if (fields[k] && fields[k].t === 'date') pats[c] = datePattern(ws, +c, first, ws.rowCount); });
      let lastData = first - 1; for (let r = first; r <= ws.rowCount; r++) { let any = false; ws.getRow(r).eachCell({ includeEmpty: false }, cell => { if (plain(cell) != null) any = true; }); if (any) lastData = r; }
      const styleRow = lastData >= first ? ws.getRow(lastData) : (cfg.styleRow ? ws.getRow(cfg.styleRow) : ws.getRow(cfg.headerRow));
      // 系統裡是空的欄位不去清 Excel 既有內容（避免蓋掉只存在於 Excel 的資料）
      // 內容與系統一致就完全不動（保留原儲存格的寫法，例如 Open／113/11/1），只有真的不同才寫入，且依該格原本的寫法寫
      const put = (row, rec) => Object.entries(cfg.cols).forEach(([c, k]) => {
        const f = fields[k]; if (!f || f.display || rec[k] == null || rec[k] === '') return;
        const cell = row.getCell(+c); if (isFormula(cell.value)) return;
        const cur = convert(f, plain(cell), { kind: cfg.kind }); if (cur.v != null && same(cur.v, rec[k])) return;
        setCell(cell, f, rec[k], cellPattern(cell, pats[c]));
      });
      if (cfg.kind === 'icd') {
        let recs = data.icds.filter(i => cfg.category === 'auto' ? true : i.category === cfg.category);
        recs = recs.slice().sort((a, b) => (a.item_no ?? 1e9) - (b.item_no ?? 1e9) || String(a.code).localeCompare(String(b.code)));
        const codeCol = colOf('code'); if (!codeCol) { summary.push({ name: cfg.name, msg: '沒有對應「ICD 編碼」欄，已略過' }); return; }
        const rowOf = new Map();
        for (let r = first; r <= ws.rowCount; r++) { const t = textOf(plain(ws.getRow(r).getCell(codeCol))); if (t) { const key = t.replace(/\s+/g, ' '); if (looksLikeCode(key) && !rowOf.has(key)) rowOf.set(key, r); } }   // 原檔有重複編碼時，寫在第一次出現的那一列
        const revBy = new Map(); (cfg.revCols && cfg.revCols.length ? data.revs : []).forEach(v => revBy.set(`${v.icd_id}|${revNorm(v.revision)}`, v));
        const revPats = {}; (cfg.revCols || []).forEach(g => ['issued', 'reply'].forEach(k => { if (g[k]) revPats[g[k]] = datePattern(ws, g[k], first, ws.rowCount); }));
        const putRev = (row, rec) => (cfg.revCols || []).forEach(g => {
          const v = revBy.get(`${rec.id}|${g.rev}`); if (!v) return;
          const w = (col, val) => { if (!col || !val) return; const cell = row.getCell(col); if (isFormula(cell.value)) return; if (parseDate(plain(cell)).v === val) return; setCell(cell, { t: 'date' }, val, cellPattern(cell, revPats[col])); };
          w(g.issued, v.issued_date); w(g.reply, v.reply_date);
        });
        let upd = 0, add = 0, next = lastData + 1; const present = new Set();
        recs.forEach(rec => {
          const r = rowOf.get(rec.code); present.add(rec.code);
          if (r) { put(ws.getRow(r), rec); putRev(ws.getRow(r), rec); upd++; }
          else { const row = ws.getRow(next++); copyRowStyle(styleRow, row, ncols); put(row, rec); putRev(row, rec); add++; }
        });
        if (add) extendFilter(ws, next - 1);
        const keep = [...rowOf.keys()].filter(c => !present.has(c)).length;
        summary.push({ name: cfg.name, msg: `更新 ${upd} 列、新增 ${add} 列${keep ? `；原檔有 ${keep} 列在系統中找不到（已保留原樣）` : ''}` });
      } else {
        const list = cfg.kind === 'rev'
          ? data.revs.slice().sort((a, b) => String(data.codeOf(a.icd_id)).localeCompare(String(data.codeOf(b.icd_id))) || data.revOrder.indexOf(a.revision) - data.revOrder.indexOf(b.revision))
          : data.corr.slice().sort((a, b) => String(a.logged_date || '').localeCompare(String(b.logged_date || '')) || String(data.codeOf(a.icd_id)).localeCompare(String(data.codeOf(b.icd_id))));
        const oldN = lastData - first + 1;
        list.forEach((rec, i) => {
          const row = ws.getRow(first + i);
          if (i >= oldN) copyRowStyle(styleRow, row, ncols);
          for (let c = 1; c <= ncols; c++) { const cell = row.getCell(c); if (!isFormula(cell.value)) cell.value = null; }
          const full = Object.assign({}, rec, { icd_code: data.codeOf(rec.icd_id), icd_title: data.titleOf(rec.icd_id) });
          Object.entries(cfg.cols).forEach(([c, k]) => { const f = fields[k]; if (f) setCell(row.getCell(+c), f, full[k], pats[c]); });
        });
        if (oldN > list.length) ws.spliceRows(first + list.length, oldN - list.length);
        summary.push({ name: cfg.name, msg: `寫入 ${list.length} 列（取代原有 ${Math.max(0, oldN)} 列）` });
      }
    });
    return summary;
  }

  // ---------- 直接修改 .xlsx 內容（不整本重寫，圖表／公式／格式原封不動） ----------
  const xmlEsc = t => String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const xmlDec = t => String(t).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const attrOf = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"')); return m ? m[1] : null; };
  const colNum = ref => ref.replace(/\d+$/, '').split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
  const colName = n => { let t = ''; while (n > 0) { const m = (n - 1) % 26; t = String.fromCharCode(65 + m) + t; n = Math.floor((n - 1) / 26); } return t; };
  const CELL_RE = /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g, ROW_RE = /<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g;

  async function sheetPaths(zip) {   // 工作表名稱 → zip 內路徑
    const wb = await zip.file('xl/workbook.xml').async('string'), rels = await zip.file('xl/_rels/workbook.xml.rels').async('string'), target = {};
    (rels.match(/<Relationship\b[^>]*>/g) || []).forEach(r => { const t = attrOf(r, 'Target'); if (t) target[attrOf(r, 'Id')] = t.startsWith('/') ? t.slice(1) : 'xl/' + t; });
    const out = {};
    (wb.match(/<sheet\b[^>]*>/g) || []).forEach(sh => { const n = attrOf(sh, 'name'), id = attrOf(sh, 'r:id'); if (n && target[id]) out[xmlDec(n)] = target[id]; });
    return out;
  }
  /* 讀取用：ExcelJS 對「日期格式的文字公式」（如 =IF(..,"結案",TEXT(..))）會把結果轉成無效日期而遺失，從原始 XML 補回 */
  async function openWorkbook(ExcelJS, JSZip, bytes) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(bytes.slice(0));
    const zip = await JSZip.loadAsync(bytes), paths = await sheetPaths(zip);
    for (const ws of wb.worksheets) {
      const f = paths[ws.name] && zip.file(paths[ws.name]); if (!f) continue;
      const xml = await f.async('string');
      (xml.match(CELL_RE) || []).forEach(c => {
        if (!/\st="str"/.test(c.slice(0, c.indexOf('>') + 1))) return;
        const v = c.match(/<v>([\s\S]*?)<\/v>/), ref = attrOf(c, 'r');
        if (v && ref && /<f[\s>\/]/.test(c)) ws.getCell(ref).value = { formula: 'RESTORED', result: xmlDec(v[1]) };
      });
    }
    return { wb, zip, paths };
  }

  const serial = d => (d.getTime() - EPOCH_1899) / DAY;
  // 比較「改前／改後」的 ExcelJS 活頁簿，找出要改的儲存格
  function cellChange(a, b) {
    const x = a.value, y = b.value;
    if (isFormula(x) || isFormula(y)) return null;
    const key = v => v == null ? '' : v instanceof Date ? 'D' + v.getTime() : typeof v === 'object' ? 'O' + JSON.stringify(v) : typeof v + String(v);
    if (key(x) === key(y)) return null;
    if (y == null || y === '') return { type: 'clear' };
    if (y instanceof Date) return { type: 'number', val: serial(y), date: true };
    if (typeof y === 'number') return { type: 'number', val: y };
    return { type: 'string', val: String(y) };
  }
  function patchSheetXml(xml, changes, styleRow) {
    const sd = xml.match(/<sheetData\s*\/>|<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/); if (!sd) return xml;
    const rows = new Map(); (sd[0].match(ROW_RE) || []).forEach(r => { rows.set(+attrOf(r, 'r'), r); });
    const cellsOf = rowXml => { const m = new Map(); (rowXml.match(CELL_RE) || []).forEach(c => m.set(colNum(attrOf(c, 'r')), c)); return m; };
    const styleCells = rows.has(styleRow) ? cellsOf(rows.get(styleRow)) : new Map();
    const openTag = rowXml => rowXml.slice(0, rowXml.indexOf('>') + 1).replace(/\s*\/>$/, '>').replace(/\sspans="[^"]*"/, '');
    let maxRow = 0;
    changes.forEach((cols, r) => {
      let rowXml = rows.get(r), cells, head;
      if (rowXml) { cells = cellsOf(rowXml); head = openTag(rowXml); }
      else {
        cells = new Map(); const src = rows.get(styleRow);
        head = src ? openTag(src).replace(/\sr="\d+"/, ` r="${r}"`) : `<row r="${r}">`;
        styleCells.forEach((c, k) => { const s = attrOf(c, 's'); if (s != null) cells.set(k, `<c r="${colName(k)}${r}" s="${s}"/>`); });   // 新列沿用樣式列的格式
      }
      cols.forEach((ch, k) => {
        const cur = cells.get(k);
        if (cur && /<f[\s>\/]/.test(cur)) return;   // 公式儲存格不動
        let s = cur ? attrOf(cur, 's') : null; if (s == null && styleCells.has(k)) s = attrOf(styleCells.get(k), 's');
        const st = s != null ? ` s="${s}"` : '', ref = colName(k) + r;
        cells.set(k, ch.type === 'clear' ? `<c r="${ref}"${st}/>` : ch.type === 'number' ? `<c r="${ref}"${st}><v>${ch.val}</v></c>` : `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(ch.val)}</t></is></c>`);
      });
      rows.set(r, head + [...cells.keys()].sort((a, b) => a - b).map(k => cells.get(k)).join('') + '</row>');
    });
    [...rows.keys()].forEach(r => { maxRow = Math.max(maxRow, r); });
    const body = [...rows.keys()].sort((a, b) => a - b).map(r => rows.get(r)).join('');
    let out = xml.slice(0, sd.index) + `<sheetData>${body}</sheetData>` + xml.slice(sd.index + sd[0].length);
    const bump = ref => ref.replace(/(:[A-Z]+)(\d+)$/, (m, c, n) => c + Math.max(+n, maxRow));
    out = out.replace(/(<dimension\b[^>]*\sref=")([^"]+)(")/, (m, a, ref, z) => a + bump(ref) + z);
    out = out.replace(/(<autoFilter\b[^>]*\sref=")([^"]+)(")/, (m, a, ref, z) => a + bump(ref) + z);
    return out;
  }
  /* 以原檔為範本產生匯出檔：只改「內容與系統不同」的格子，其他部件完全保留 */
  async function exportTemplate(ExcelJS, JSZip, bytes, cfgSheets, kinds, data, only) {
    const before = await openWorkbook(ExcelJS, JSZip, bytes), after = await openWorkbook(ExcelJS, JSZip, bytes);
    const summary = fillWorkbook(after.wb, cfgSheets, kinds, data, only), zip = after.zip;
    for (const cfg of cfgSheets) {
      if (cfg.kind === 'skip' || (only && !only.includes(cfg.name))) continue;
      const wa = before.wb.getWorksheet(cfg.name), wb = after.wb.getWorksheet(cfg.name), path = after.paths[cfg.name];
      if (!wa || !wb || !path) continue;
      const changes = new Map(), ncols = Math.max(wa.columnCount, wb.columnCount), nrows = Math.max(wa.rowCount, wb.rowCount);
      const from = cfg.firstDataRow || cfg.headerRow + 1;
      let lastData = from - 1;
      for (let r = from; r <= nrows; r++) {
        for (let c = 1; c <= ncols; c++) {
          const ch = cellChange(wa.getRow(r).getCell(c), wb.getRow(r).getCell(c));
          if (ch) { if (!changes.has(r)) changes.set(r, new Map()); changes.get(r).set(c, ch); }
        }
        let any = false; wa.getRow(r).eachCell({ includeEmpty: false }, cell => { if (plain(cell) != null) any = true; }); if (any) lastData = r;
      }
      if (!changes.size) continue;
      const xml = await zip.file(path).async('string');
      zip.file(path, patchSheetXml(xml, changes, lastData >= from ? lastData : from));
    }
    // 開啟時重新計算公式（矩陣表、進度圖）
    let wbx = await zip.file('xl/workbook.xml').async('string');
    wbx = /<calcPr\b/.test(wbx) ? wbx.replace(/<calcPr\b([^>]*?)\/>/, (m, a) => `<calcPr${a.replace(/\sfullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`) : wbx.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
    zip.file('xl/workbook.xml', wbx);
    return { buffer: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), summary };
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
      cfg.push({ name: ws.name, kind, category, headerFrom: 1, headerRow: 1, firstDataRow: 2, cols });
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
  // 儲存到資料庫的設定：只保留需要的欄位
  const slimCfg = c => ({ name: c.name, kind: c.kind, category: c.category, headerFrom: c.headerFrom, headerRow: c.headerRow, firstDataRow: c.firstDataRow, cols: c.cols, revCols: c.revCols || [], revWide: c.revWide !== false, styleRow: c.styleRow });
  return { VERSION, openWorkbook, exportTemplate, same, revNorm, makeKinds, analyze, reheader, readSheet, revRecsFromIcd, diffIcds, diffRevs, diffCorr, fillWorkbook, buildDefault, slimCfg, norm, parseDate, textOf, looksLikeCode, KIND_LABEL, STATUSES };
});
