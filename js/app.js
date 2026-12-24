/* 界面管理系統 — 前端（純靜態，部署於 GitHub Pages；資料與驗證由 Supabase 負責） */
(() => {
'use strict';

// ---------- 常數 ----------
const STATUSES = ['OPEN', 'IN PROGRESS', 'WAIT SIGN', 'SIGNED', 'FROZEN', 'PENDING'];
const STATUS_COLOR = { 'OPEN': '#64748b', 'IN PROGRESS': '#d97706', 'WAIT SIGN': '#7c3aed', 'SIGNED': '#15803d', 'FROZEN': '#0e7490', 'PENDING': '#9ca3af' };
const CATS = { ext_led: '外部 ICD · 本標主導', ext_party: '外部 ICD · 本標從屬', internal: '內部 ICD' };
const ROLES = { disabled: '停用', viewer: '唯讀', editor: '編輯者', admin: '管理者' };
const REV_ORDER = ['A', 'B', 'C', 'D', 'E', 'F', '0', '0A'];
let ME = 'YT1'; // 本標代碼（隨目前專案的 my_code 變動）
const ACTIVE = s => s === 'OPEN' || s === 'IN PROGRESS' || s === 'WAIT SIGN';

const FIELDS = [
  { k: 'category', l: '類別', t: 'select', opts: () => Object.entries(CATS) },
  { k: 'code', l: 'ICD 編碼', t: 'text', req: true },
  { k: 'item_no', l: '項次', t: 'number' },
  { k: 'leader', l: '主導者', t: 'code' },
  { k: 'party', l: '從屬者', t: 'code' },
  { k: 'revision', l: '版次', t: 'text' },
  { k: 'status', l: '狀態', t: 'select', opts: STATUSES.map(s => [s, s]), blank: true },
  { k: 'interface_type', l: '界面型態', t: 'text' },
  { k: 'risk_related', l: '與風險/安全相關', t: 'select', opts: [['Y', 'Y'], ['N', 'N']], blank: true },
  { k: 'title', l: 'ICD 名稱', t: 'area', full: true },
  { k: 'description', l: '名稱敘述 / 需求', t: 'area', full: true },
  { k: 'requirement_ref', l: '機關需求書對應章節', t: 'area' },
  { k: 'er_content', l: 'ER 對應章節內容', t: 'area' },
  { k: 'related_submittal', l: '相關送審文件 / 編號', t: 'area' },
  { k: 'phase', l: '階段 Phase', t: 'text' },
  { k: 'expected_start', l: '預期開始日', t: 'date' },
  { k: 'expected_end', l: '預期完成日', t: 'date' },
  { k: 'actual_start', l: '實際開始日', t: 'date' },
  { k: 'signed_date', l: '完成簽署日', t: 'date' },
  { k: 'latest_revision', l: '最新進版版次', t: 'text' },
  { k: 'latest_revision_date', l: '最新進版日期', t: 'date' },
  { k: 'reply_status', l: '回覆狀態', t: 'select', opts: ['已回覆', '未回覆', '逾期回覆', '無版本'].map(s => [s, s]), blank: true },
  { k: 'expected_reply_date', l: '預計回覆日期', t: 'date' },
  { k: 'plan_sign_3m', l: '未來三個月預計簽署', t: 'text' },
  { k: 'plan_issue_month', l: '本月預計進版', t: 'text' },
  { k: 'pending_start', l: 'PENDING 預計啟動時間', t: 'text' },
  { k: 'correspondence', l: '往來文件', t: 'area' },
  { k: 'remark', l: '備註', t: 'area', full: true },
];

// ---------- 小工具 ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const show = (id, on = true) => $('#' + id).classList.toggle('hidden', !on);
const parseD = s => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
const daysBetween = (a, b) => Math.round((a - b) / 86400000);
const partnerOf = i => (i.leader === ME ? i.party : i.leader) || '—';
const splitTitle = t => { const [a, ...r] = String(t || '').split('\n'); return [a, r.join(' ').trim()]; };
const statusKey = s => String(s || '').replace(/\s/g, '');
const badge = s => s ? `<span class="badge b-${statusKey(s)}">${esc(s)}</span>` : '<span class="muted">—</span>';
const dueOf = i => i.expected_reply_date || i.expected_end || null;
const isOverdue = i => ACTIVE(i.status) && (i.reply_status === '逾期回覆' || (i.reply_status !== '已回覆' && dueOf(i) && parseD(dueOf(i)) < today));
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 3200);
}
const errMsg = e => (e && (e.message || e.error_description)) || String(e);

// ---------- 狀態 ----------
const S = { sb: null, user: null, profile: null, recovery: false, loadedFor: null,
  all: [], icds: [], revs: [], corr: [], codes: [], projects: [], project: null, filters: {}, sort: {}, pieSel: ['status', 'rev', 'reply'], pieDir: 'row' };
const canEdit = () => ['editor', 'admin'].includes(S.profile?.role);
const isAdmin = () => S.profile?.role === 'admin';

// ---------- 啟動 / 驗證 ----------
function showOnly(view) {
  ['auth-view', 'pending-view', 'recovery-view', 'app'].forEach(id => show(id, id === view));
  if (view !== 'app') { closeDrawer(); closeModal(); }
}

function boot() {
  const cfg = window.APP_CONFIG || {};
  showOnly('auth-view');
  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes('YOUR-PROJECT') || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.startsWith('YOUR-')) {
    setMsg('#auth-msg', '尚未設定 Supabase：請編輯 js/config.js 填入 SUPABASE_URL 與 SUPABASE_ANON_KEY。', 'err');
    $('#auth-submit').disabled = true; return;
  }
  S.sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  S.sb.auth.onAuthStateChange((ev, sess) => {
    // 回呼內不可直接 await supabase 呼叫，改用 setTimeout 避免死鎖
    if (ev === 'PASSWORD_RECOVERY') { S.recovery = true; setTimeout(() => showOnly('recovery-view'), 0); return; }
    if (ev === 'TOKEN_REFRESHED' || ev === 'USER_UPDATED') return;
    setTimeout(() => handleSession(sess), 0);
  });
}

// 信件（註冊確認、重設密碼）連結要導回的網址：優先用 config.js 的 SITE_URL（正式網址），
// 未設定才用目前網址。此網址必須同時列在 Supabase → Authentication → URL Configuration 的 Redirect URLs，否則會被改導回 Site URL（預設 localhost:3000）。
function siteUrl() { return String(window.APP_CONFIG.SITE_URL || '').trim() || (location.origin + location.pathname); }

async function handleSession(sess) {
  if (S.recovery) return;
  if (!sess) { S.user = null; S.profile = null; S.loadedFor = null; S.all = []; S.icds = []; S.revs = []; S.corr = []; S.projects = []; S.project = null; showOnly('auth-view'); return; }
  if (S.loadedFor === sess.user.id) return;
  if (!sess.user.email_confirmed_at) { setMsg('#auth-msg', '信箱尚未驗證：請先至信箱點擊驗證連結，完成後再登入。', 'err'); show('link-resend', true); await S.sb.auth.signOut(); return; }
  S.user = sess.user;
  const { data: p, error } = await S.sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
  if (error || !p) { setMsg('#auth-msg', '讀取使用者資料失敗：' + errMsg(error || '找不到 profile（請確認已執行 schema.sql）'), 'err'); await S.sb.auth.signOut(); return; }
  S.profile = p;
  if (!['viewer', 'editor', 'admin'].includes(p.role)) { $('#pending-email').textContent = p.email; showOnly('pending-view'); return; }
  try { await loadAll(); } catch (e) { setMsg('#auth-msg', '載入資料失敗：' + errMsg(e), 'err'); await S.sb.auth.signOut(); return; }
  S.loadedFor = S.user.id;
  $('#whoami').innerHTML = `${esc(p.email)}<br><span class="tag">${ROLES[p.role]}</span>`;
  show('nav-admin', isAdmin());
  showOnly('app');
  route();
  showReadonlyNotice();
}

// 唯讀帳號：頁面上方提示，並列出管理者信箱方便申請編輯權限
async function showReadonlyNotice() {
  const el = $('#ro-banner');
  if (S.profile.role !== 'viewer') { el.classList.add('hidden'); return; }
  const { data } = await S.sb.rpc('admin_contacts');
  const mails = (data || []).map(c => c.email).filter(Boolean);
  const subject = encodeURIComponent('申請界面管理系統編輯權限'), body = encodeURIComponent(`我的帳號：${S.profile.email}\n申請角色：編輯者`);
  el.innerHTML = `目前是<b>唯讀</b>帳號，可瀏覽所有資料但無法編輯。如需編輯權限，請聯繫管理者${mails.length ? '：' + mails.map(m => `<a href="mailto:${esc(m)}?subject=${subject}&body=${body}">${esc(m)}</a>`).join('、') : ''}；權限調整後請重新整理頁面。`;
  el.classList.remove('hidden');
}

function setMsg(sel, text, cls = '') { const el = $(sel); el.textContent = text; el.className = 'msg ' + cls; }

let authMode = 'login';
function setAuthMode(m) {
  authMode = m;
  $('#auth-title').textContent = { login: '登入', register: '註冊帳號', forgot: '重設密碼' }[m];
  $('#auth-submit').textContent = { login: '登入', register: '註冊', forgot: '寄送重設連結' }[m];
  show('auth-pw-wrap', m !== 'forgot'); $('#auth-pw').required = m !== 'forgot';
  $('#auth-pw').autocomplete = m === 'register' ? 'new-password' : 'current-password';
  $('#link-register').textContent = m === 'register' ? '返回登入' : '註冊帳號';
  show('auth-hint', m === 'register'); show('link-resend', false);
  setMsg('#auth-msg', '');
}

$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault(); if (!S.sb) return;
  const email = $('#auth-email').value.trim(), pw = $('#auth-pw').value;
  const btn = $('#auth-submit'); btn.disabled = true; setMsg('#auth-msg', '處理中…');
  try {
    if (authMode === 'login') {
      const { error } = await S.sb.auth.signInWithPassword({ email, password: pw });
      if (error) throw error; setMsg('#auth-msg', '');
    } else if (authMode === 'register') {
      const { data, error } = await S.sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: siteUrl() } });
      if (error) throw error;
      if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) { setMsg('#auth-msg', '這個信箱已註冊過，請直接登入；若忘記密碼請使用「忘記密碼」。', 'err'); }
      else setMsg('#auth-msg', data.session ? '' : '註冊完成！驗證信已寄到你的信箱，請點擊信中的連結完成驗證，之後即可登入並以唯讀身分使用。如需編輯權限，請聯繫管理者。', 'ok');
    } else {
      const { error } = await S.sb.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() });
      if (error) throw error; setMsg('#auth-msg', '若此信箱已註冊，將收到重設密碼信件。', 'ok');
    }
  } catch (err) {
    const m = errMsg(err);
    const unconfirmed = /not confirmed/i.test(m);
    show('link-resend', unconfirmed);
    setMsg('#auth-msg', /Invalid login/i.test(m) ? '帳號或密碼錯誤' : unconfirmed ? '信箱尚未驗證，請先至信箱點擊驗證連結（沒收到可按下方「重寄驗證信」）' : m, 'err');
  } finally { btn.disabled = false; }
});
$('#link-register').addEventListener('click', e => { e.preventDefault(); setAuthMode(authMode === 'register' ? 'login' : 'register'); });
$('#link-forgot').addEventListener('click', e => { e.preventDefault(); setAuthMode('forgot'); });
$('#link-resend').addEventListener('click', async e => {
  e.preventDefault(); if (!S.sb) return;
  const email = $('#auth-email').value.trim(); if (!email) return setMsg('#auth-msg', '請先輸入電子郵件', 'err');
  const { error } = await S.sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: siteUrl() } });
  setMsg('#auth-msg', error ? errMsg(error) : '驗證信已重新寄出，請至信箱查收（也請檢查垃圾郵件匣）。', error ? 'err' : 'ok');
});
$('#recovery-form').addEventListener('submit', async e => {
  e.preventDefault();
  const { error } = await S.sb.auth.updateUser({ password: $('#recovery-pw').value });
  if (error) return setMsg('#recovery-msg', errMsg(error), 'err');
  S.recovery = false; history.replaceState(null, '', location.pathname);
  const { data } = await S.sb.auth.getSession(); handleSession(data.session);
});
const logout = async () => { await S.sb.auth.signOut(); location.hash = ''; };
$('#btn-logout').addEventListener('click', logout);
$('#pending-logout').addEventListener('click', logout);
$('#pending-recheck').addEventListener('click', async () => {
  const btn = $('#pending-recheck'); btn.disabled = true; setMsg('#pending-msg', '檢查中…');
  const { data } = await S.sb.auth.getSession();
  S.loadedFor = null; await handleSession(data.session);
  if (!$('#pending-view').classList.contains('hidden')) setMsg('#pending-msg', '帳號仍為停用狀態，請聯繫管理者。', 'err');
  btn.disabled = false;
});

// ---------- 資料存取 ----------
async function fetchAll(table, orders) {
  let out = [], from = 0; const step = 1000;
  for (;;) {
    let q = S.sb.from(table).select('*');
    orders.forEach(o => { q = q.order(o, { ascending: true, nullsFirst: false }); });
    const { data, error } = await q.range(from, from + step - 1);
    if (error) throw error;
    out = out.concat(data); if (data.length < step) break; from += step;
  }
  return out;
}
async function loadAll() {
  const [all, revs, corr, codes, projects] = await Promise.all([
    fetchAll('icds', ['category', 'item_no', 'code']), fetchAll('icd_revisions', ['issued_date']),
    fetchAll('icd_correspondence', ['logged_date']), fetchAll('party_codes', ['code']), fetchAll('projects', ['created_at'])]);
  Object.assign(S, { all, revs, corr, codes, projects });
  let saved = null; try { saved = localStorage.getItem('icd_project'); } catch (_) { /* ignore */ }
  S.project = projects.find(p => p.id === saved) || projects[0] || null;
  applyProject();
}
// 依目前專案重新計算顯示資料與標籤
function applyProject() {
  const p = S.project;
  S.icds = p ? S.all.filter(i => i.project_id === p.id) : [];
  ME = p?.my_code || 'YT1';
  CATS.ext_led = `外部 ICD · ${ME} 主導`; CATS.ext_party = `外部 ICD · ${ME} 從屬`;
  const a = $('#nav a[data-cat="ext_led"]'), b = $('#nav a[data-cat="ext_party"]');
  if (a) a.textContent = CATS.ext_led; if (b) b.textContent = CATS.ext_party;
  const sel = $('#project-select');
  if (sel) sel.innerHTML = S.projects.map(x => `<option value="${x.id}" ${p && x.id === p.id ? 'selected' : ''}>${esc(x.code)}｜${esc(x.name)}</option>`).join('') || '<option value="">（尚無專案）</option>';
  $('#brand-sub').textContent = p ? p.code : '';
  $('#btn-proj-new').classList.toggle('hidden', !canEdit());
  $('#btn-proj-edit').classList.toggle('hidden', !canEdit() || !p);
}
const byId = id => S.icds.find(i => i.id === id);
const codesOfProject = () => S.codes.filter(c => c.project_id === S.project?.id);
const revsOf = id => S.revs.filter(r => r.icd_id === id).sort((a, b) => REV_ORDER.indexOf(a.revision) - REV_ORDER.indexOf(b.revision));
const corrOf = id => S.corr.filter(r => r.icd_id === id).sort((a, b) => (b.logged_date || '').localeCompare(a.logged_date || ''));

// ---------- 路由 ----------
const PAGES = { dashboard: '總覽儀表板', icds: '', log: '往來文件紀錄', admin: '使用者管理' };
function route() {
  if (!S.profile || !$('#app') || $('#app').classList.contains('hidden')) return;
  const [, page = 'dashboard', arg] = (location.hash || '#/dashboard').split('/');
  const p = PAGES[page] !== undefined ? page : 'dashboard';
  $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === p && (p !== 'icds' || a.dataset.cat === arg)));
  $('#page-actions').innerHTML = '';
  $('.side').classList.remove('open');
  const view = $('#view');
  if (!S.project && p !== 'admin') { $('#page-title').textContent = '尚無專案'; view.innerHTML = `<div class="card"><p>目前沒有任何專案。</p>${canEdit() ? '<button class="btn primary" id="empty-new">＋ 新增專案</button>' : '<p class="muted">請聯絡編輯者或管理者建立專案。</p>'}</div>`; $('#empty-new')?.addEventListener('click', () => openProjectForm(null)); return; }
  if (p === 'dashboard') {
    $('#page-title').textContent = PAGES.dashboard; viewDashboard(view);
    $('#page-actions').innerHTML = '<button class="btn" id="btn-pptx" title="把目前儀表板內容匯出成 PowerPoint">匯出 PowerPoint</button>';
    $('#btn-pptx').onclick = e => exportDashboardPptx(e.currentTarget);
    if (canEdit()) { $('#page-actions').insertAdjacentHTML('beforeend', ' <button class="btn" id="btn-tpl" title="上傳 .pptx 擷取此專案的簡報版面">簡報版面…</button>'); $('#btn-tpl').onclick = openTemplateDialog; }
  }
  else if (p === 'icds') { const cat = CATS[arg] ? arg : 'ext_led'; $('#page-title').textContent = CATS[cat]; viewList(view, cat); }
  else if (p === 'log') { $('#page-title').textContent = PAGES.log; viewLog(view); }
  else if (p === 'admin') { if (!isAdmin()) { location.hash = '#/dashboard'; return; } $('#page-title').textContent = PAGES.admin; viewAdmin(view); }
  if (S.project && p !== 'admin') { $('#page-actions').insertAdjacentHTML('beforeend', ' <button class="btn" id="btn-xlsx" title="用 Excel 更新資料／匯出成原來格式的 Excel">Excel 匯入／匯出…</button>'); $('#btn-xlsx').onclick = openExcelDialog; }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
$('#btn-menu').addEventListener('click', () => $('.side').classList.toggle('open'));

// ---------- 圓餅圖（純 SVG，不需外部套件） ----------
const PIE_PALETTE = ['#0b5cab', '#d97706', '#15803d', '#7c3aed', '#0e7490', '#c62828', '#b45309', '#4d7c0f', '#be185d', '#475569', '#0369a1', '#a16207'];
function pieSVG(slices, size = 120) {
  const live = slices.filter(x => x.n > 0), tot = live.reduce((a, x) => a + x.n, 0), c = size / 2, r = c - 2;
  const pct = n => (n / tot * 100).toFixed(1).replace(/\.0$/, '');
  let body;
  if (!tot) body = `<circle cx="${c}" cy="${c}" r="${r}" fill="#edf1f5"/>`;
  else if (live.length === 1) body = `<circle cx="${c}" cy="${c}" r="${r}" fill="${live[0].color}"><title>${esc(live[0].label)}: ${live[0].n} (100%)</title></circle>`;
  else {
    let a0 = -Math.PI / 2;
    body = live.map(x => {
      const a1 = a0 + x.n / tot * Math.PI * 2, f = v => v.toFixed(2);
      const d = `M${c} ${c}L${f(c + r * Math.cos(a0))} ${f(c + r * Math.sin(a0))}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${f(c + r * Math.cos(a1))} ${f(c + r * Math.sin(a1))}Z`;
      a0 = a1;
      return `<path d="${d}" fill="${x.color}" stroke="#fff" stroke-width="1.5"><title>${esc(x.label)}: ${x.n} (${pct(x.n)}%)</title></path>`;
    }).join('');
  }
  return `<svg class="pie" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img">${body}</svg>`;
}
function pieLegend(slices) {
  const tot = slices.reduce((a, x) => a + x.n, 0) || 1;
  return `<ul class="pie-legend">${slices.filter(x => x.n > 0).map(x =>
    `<li style="--c:${x.color}"><i></i><span>${esc(x.label)}</span><b>${x.n}</b><span class="p">${(x.n / tot * 100).toFixed(0)}%</span></li>`).join('')}</ul>`;
}

// ---------- 匯出 PowerPoint ----------
// pptxgenjs 只在按下「匯出 PowerPoint」時才從 CDN 載入（固定版本），平常不影響載入速度
const PPTXGEN_URL = 'https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js';
const JSZIP_URL = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
const libLoading = {};
function loadLib(url, globalName, label) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!libLoading[url]) libLoading[url] = new Promise((res, rej) => {
    const el = document.createElement('script');
    el.src = url;
    el.onload = () => (window[globalName] ? res(window[globalName]) : rej(new Error(label + ' 載入後無法使用')));
    el.onerror = () => rej(new Error(`無法載入${label}，請確認網路可連線 cdn.jsdelivr.net`));
    document.head.appendChild(el);
  }).catch(e => { delete libLoading[url]; throw e; });
  return libLoading[url];
}
const loadPptxGen = () => loadLib(PPTXGEN_URL, 'PptxGenJS', 'PowerPoint 產生元件');

// 每個專案各自的簡報版面（由上傳的 .pptx 擷取，存在 project_templates）；沒有就用內建預設版面
S.tpl = {};
async function loadTemplate(projectId, force) {
  if (!force && projectId in S.tpl) return S.tpl[projectId];
  const { data, error } = await S.sb.from('project_templates').select('template').eq('project_id', projectId).maybeSingle();
  if (error) throw error;
  return (S.tpl[projectId] = data ? data.template : null);
}
async function exportDashboardPptx(btn, tplOverride) {
  const include = Object.fromEntries(EXP_ITEMS.map(([k]) => [k, expOn(k)]));
  if (!Object.values(include).some(Boolean)) return toast('請先在儀表板勾選至少一項要納入簡報的內容', true);
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = '產生中…';
  try {
    if (!window.PptxExport || !window.PPTX_ASSETS) throw new Error('匯出模組未載入');
    const PptxGenJS = await loadPptxGen();
    let template = tplOverride || null;
    if (!template) { try { template = await loadTemplate(S.project.id); } catch (e) { template = null; console.warn('讀取簡報版面失敗，改用預設版面：', e); } }
    const { pres, fileName, warnings } = window.PptxExport.build(dashModel(), {
      PptxGenJS, project: S.project, ME, pieSel: S.pieSel, STATUSES, STATUS_COLOR, PIE_MODES, REV_ORDER,
      assets: window.PPTX_ASSETS, template: template || undefined, include, today, fn: { partnerOf, splitTitle, dueOf, parseD, daysBetween },
    });
    let buf = await pres.write({ outputType: 'arraybuffer', compression: true });
    // 匯出後整理檔案結構（物件編號、內容類型宣告），降低 PowerPoint 要求修復或拒絕開啟的機率；整理失敗就用原檔
    try { buf = await window.PptxExport.polish(await loadLib(JSZIP_URL, 'JSZip', '壓縮檔讀取元件'), buf); } catch (e) { console.warn('檔案整理略過：', e); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
    a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`已匯出 ${fileName}` + (warnings && warnings.length ? `（注意：${warnings.join('；')}）` : ''), !!(warnings && warnings.length));
  } catch (e) {
    toast('匯出失敗：' + (e.message || e), true);
  } finally { btn.disabled = false; btn.textContent = label; }
}

// ---------- 簡報版面設定（上傳 .pptx 擷取版面／調整版面） ----------
const TPL_NUM = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
function tplFill(t) {   // 補齊欄位，讓表單一定有值可編輯
  const w = t.slide.w, h = t.slide.h;
  t.colors = Object.assign({ head: '4472C4', head2: '2F5597', band1: 'CFD5EA', band2: 'E9EBF5' }, t.colors || {});
  t.body = t.body || { x: 0.35, y: 1.0, w: +(w - 0.7).toFixed(2), h: +(h - 1.6).toFixed(2) };
  t.update = Object.assign({ x: +(w - 2.95).toFixed(2), y: 0.3, w: 2.6, h: 0.37, size: 16, bold: true, color: '000000', align: 'right' }, t.update || {});
  t.content.title = t.content.title || { x: 0.4, y: 0.1, w: +(w - 3.2).toFixed(2), h: 0.7, size: 28, bold: true, color: '000000', font: '', align: 'left', valign: 'middle' };
  return t;
}
function tplPreview(t, which) {   // 版面縮圖（形狀以近似方式繪出；虛線框＝標題／內容區／頁碼／更新日期的位置）
  const W = t.slide.w, H = t.slide.h, part = t[which], out = [];
  const bg = part.bg || {};
  out.push(bg.image ? `<image href="data:${bg.image}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>` : `<rect width="${W}" height="${H}" fill="#${bg.color || 'FFFFFF'}"/>`);
  (part.objects || []).forEach(o => {
    if (o.t === 'image') out.push(`<image href="data:${o.data}" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" preserveAspectRatio="none"/>`);
    else if (o.t === 'shape') {
      const st = `fill="${o.fill ? '#' + o.fill : 'none'}" stroke="${o.line ? '#' + o.line.color : 'none'}" stroke-width="${o.line ? o.line.pt / 72 : 0}"`;
      if (o.shape === 'LINE') out.push(`<line x1="${o.x}" y1="${o.y}" x2="${o.x + o.w}" y2="${o.y + o.h}" ${st.replace('fill="none"', '')}/>`);
      else if (o.shape === 'OVAL') out.push(`<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" ${st}/>`);
      else out.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${o.shape === 'ROUNDED_RECTANGLE' ? Math.min(o.w, o.h) * 0.15 : 0}" ${st}/>`);
    } else if (o.t === 'text') out.push(`<text x="${o.align === 'right' ? o.x + o.w : o.align === 'center' ? o.x + o.w / 2 : o.x}" y="${o.y + o.h / 2}" font-size="${(o.size || 12) / 72}" fill="#${o.color}" text-anchor="${o.align === 'right' ? 'end' : o.align === 'center' ? 'middle' : 'start'}" dominant-baseline="middle">${esc(String(o.text).split('\n')[0])}</text>`);
  });
  const box = (b, label, color, fs) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="${color}" stroke-width="0.012" stroke-dasharray="0.06 0.04"/>${label ? `<text x="${b.x + 0.06}" y="${b.y + b.h / 2}" font-size="${fs}" fill="${color}" dominant-baseline="middle">${label}</text>` : ''}`;
  if (which === 'content') {
    const tt = t.content.title;
    out.push(`<text x="${tt.align === 'right' ? tt.x + tt.w : tt.align === 'center' ? tt.x + tt.w / 2 : tt.x}" y="${tt.y + tt.h / 2}" font-size="${tt.size / 72}" font-weight="${tt.bold ? 700 : 400}" fill="#${tt.color}" text-anchor="${tt.align === 'right' ? 'end' : tt.align === 'center' ? 'middle' : 'start'}" dominant-baseline="middle">標題文字</text>`);
    out.push(box(tt, '', '#d97706'));
    out.push(`<text x="${t.update.x + t.update.w}" y="${t.update.y + t.update.h / 2}" font-size="${t.update.size / 72}" font-weight="700" fill="#${t.update.color}" text-anchor="end" dominant-baseline="middle">更新至 115/12/2</text>`);
    out.push(box(t.body, '內容區', '#15803d', 0.16));
    if (t.content.number) { const n = t.content.number; out.push(`<text x="${n.x + n.w}" y="${n.y + n.h / 2}" font-size="${n.size / 72}" fill="#${n.color}" text-anchor="end" dominant-baseline="middle">2</text>`); out.push(box(n, '', '#7c3aed')); }
  } else {
    const c = t.cover.textColor || '000000';
    out.push(`<text x="${W / 2}" y="${H * 0.36}" font-size="${0.3 * W / 13.33}" font-weight="700" fill="#${c}" text-anchor="middle">專案名稱</text><text x="${W / 2}" y="${H * 0.5}" font-size="${0.42 * W / 13.33}" font-weight="700" fill="#${c}" text-anchor="middle">界面管理 ICD 作業進度報告</text>`);
  }
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;border:1px solid #d5dbe2;border-radius:6px;background:#fff;display:block" xmlns="http://www.w3.org/2000/svg" font-family="sans-serif">${out.join('')}</svg>`;
}
async function openTemplateDialog() {
  if (!S.project || !canEdit()) return;
  const pid = S.project.id;
  let saved = null, loadErr = '';
  try { saved = await loadTemplate(pid, true); } catch (e) { loadErr = /project_templates|schema cache|does not exist/i.test(e.message || '') ? '資料庫尚未建立簡報版面資料表：請先在 Supabase SQL Editor 執行 supabase/migrate_project_templates.sql。' : errMsg(e); }
  const base = window.PptxExport.defaultTemplate(window.PPTX_ASSETS);
  const st = { tpl: tplFill(JSON.parse(JSON.stringify(saved || base))), pkg: null, sel: null, dirty: false };
  const NUM = [['標題 X', 'content.title.x'], ['標題 Y', 'content.title.y'], ['標題 寬', 'content.title.w'], ['標題 高', 'content.title.h'], ['標題 字級', 'content.title.size'],
    ['內容區 X', 'body.x'], ['內容區 Y', 'body.y'], ['內容區 寬', 'body.w'], ['內容區 高', 'body.h'], ['更新日期 X', 'update.x'], ['更新日期 Y', 'update.y']];
  const COLS = [['表頭色', 'colors.head'], ['第二表頭色', 'colors.head2'], ['表格列色 1', 'colors.band1'], ['表格列色 2', 'colors.band2']];
  const getp = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const setp = (o, path, v) => { const ks = path.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };
  const render = () => {
    const t = st.tpl, num = t.content.number;
    $('#tpl-prev').innerHTML = `<div><div class="muted" style="margin-bottom:4px">封面</div>${tplPreview(t, 'cover')}</div><div><div class="muted" style="margin-bottom:4px">內容頁（虛線：橘＝標題、綠＝內容區、紫＝頁碼）</div>${tplPreview(t, 'content')}</div>`;
    $('#tpl-notes').innerHTML = (t.notes || []).length ? `<div class="muted" style="margin-top:8px">擷取時有差異的地方：</div><ul class="muted" style="margin:4px 0 0 18px">${t.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
    $('#tpl-source').textContent = t.source || '（未命名）';
    $('#tpl-num-show').checked = !!num;
    $$('#tpl-form [data-p]').forEach(i => { const v = getp(t, i.dataset.p); i.value = i.type === 'color' ? '#' + (v || '000000') : (v ?? ''); });
    $$('#tpl-form [data-pn]').forEach(i => { const v = num ? getp(t, i.dataset.pn) : ''; i.value = v ?? ''; i.disabled = !num; });
  };
  const layoutSelect = (id, cur) => `<select id="${id}">${st.pkg.layouts.map(l => `<option value="${esc(l.path)}" ${l.path === cur ? 'selected' : ''}>${esc(l.name)}${l.uses ? `（${l.uses} 張投影片使用）` : ''}</option>`).join('')}</select>`;
  openModal(`<h3 style="margin-bottom:6px">簡報版面 · ${esc(S.project.code)}</h3>
    <p class="muted" style="margin:0 0 12px">每個專案可以有自己的簡報版面。上傳該專案慣用的 .pptx，系統會擷取它的<b>母片版面</b>（背景、標誌與圖片、標題與頁碼位置、字型、色彩）套用在「匯出 PowerPoint」。只在你的瀏覽器內讀取檔案，簡報內容不會上傳；存下來的只有擷取出的版面。</p>
    ${loadErr ? `<div class="msg err" style="display:block">${esc(loadErr)}</div>` : ''}
    <div class="card" style="margin-bottom:12px"><div>目前版面：<b id="tpl-source"></b>${saved ? '' : '　<span class="muted">（尚未為此專案設定，使用內建預設）</span>'}</div>
      <div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label class="btn" style="cursor:pointer">選擇 .pptx 檔案…<input id="tpl-file" type="file" accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation" style="display:none"></label><span id="tpl-file-msg" class="muted"></span></div>
      <div id="tpl-pick" class="form" style="margin-top:10px"></div></div>
    <div id="tpl-prev" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px"></div><div id="tpl-notes"></div>
    <details open style="margin-top:14px"><summary style="cursor:pointer;font-weight:600">調整版面（可直接修改數值，單位：英吋／pt）</summary>
      <div id="tpl-form" style="margin-top:10px">
        <div class="tpl-grid"><label>字型<input data-p="font" type="text" list="tpl-fonts"></label>${COLS.map(([l, p]) => `<label>${l}<input data-p="${p}" type="color"></label>`).join('')}</div>
        <datalist id="tpl-fonts"><option value="微軟正黑體"><option value="標楷體"><option value="新細明體"><option value="Arial"><option value="Calibri"></datalist>
        <div class="tpl-grid" style="margin-top:10px">${NUM.map(([l, p]) => `<label>${l}<input data-p="${p}" type="number" step="0.01"></label>`).join('')}</div>
        <div class="tpl-grid" style="margin-top:10px;align-items:end"><label class="chk" style="padding:6px 10px"><input id="tpl-num-show" type="checkbox">顯示頁碼</label><label>頁碼 X<input data-pn="content.number.x" type="number" step="0.01"></label><label>頁碼 Y<input data-pn="content.number.y" type="number" step="0.01"></label></div>
      </div></details>
    <div id="tpl-msg" class="msg" style="margin-top:10px"></div>
    <div class="form-actions"><button class="btn danger" id="tpl-reset" style="margin-right:auto" ${saved ? '' : 'disabled'}>還原為預設版面</button><button class="btn" id="tpl-try">用此版面試匯出</button><button class="btn" data-act="close-modal">關閉</button><button class="btn primary" id="tpl-save">儲存到此專案</button></div>`);
  render();

  const rebuild = async () => {
    setMsg('#tpl-msg', '擷取版面中…', 'ok');
    try {
      const old = st.tpl;
      st.tpl = tplFill(await st.pkg.build(st.sel)); st.tpl.source = st.fileName; st.dirty = true;
      st.tpl.content.number = st.tpl.content.number || null;
      void old; render(); setMsg('#tpl-msg', '', 'ok');
    } catch (e) { setMsg('#tpl-msg', '擷取失敗：' + (e.message || e), 'err'); }
  };
  $('#tpl-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 80 * 1024 * 1024) return setMsg('#tpl-msg', '檔案過大（上限 80 MB）', 'err');
    $('#tpl-file-msg').textContent = '讀取中…';
    try {
      const JSZip = await loadLib(JSZIP_URL, 'JSZip', '壓縮檔讀取元件');
      st.pkg = await window.PptxTemplate.open(JSZip, await f.arrayBuffer(), window.PptxTemplate.browserTools(), f.name);
      st.fileName = f.name; st.sel = { cover: st.pkg.suggest.cover, content: st.pkg.suggest.content };
      $('#tpl-file-msg').textContent = `${f.name}（${st.pkg.slideCount} 張投影片、${st.pkg.layouts.length} 種版面，${st.pkg.W}×${st.pkg.H} 吋）`;
      $('#tpl-pick').innerHTML = `<label>封面版面${layoutSelect('tpl-cover', st.sel.cover)}</label><label>內容頁版面${layoutSelect('tpl-content', st.sel.content)}</label><div class="full muted">已依這份簡報自動挑選：封面＝第 1 張投影片的版面，內容頁＝其餘投影片最常用的版面。不對的話可在這裡改。</div>`;
      $('#tpl-cover').onchange = ev => { st.sel.cover = ev.target.value; rebuild(); };
      $('#tpl-content').onchange = ev => { st.sel.content = ev.target.value; rebuild(); };
      await rebuild();
    } catch (er) { $('#tpl-file-msg').textContent = ''; setMsg('#tpl-msg', '無法讀取這個檔案：' + (er.message || er), 'err'); }
  };
  $('#tpl-form').addEventListener('input', e => {
    const i = e.target, t = st.tpl; st.dirty = true;
    if (i.dataset.p) setp(t, i.dataset.p, i.type === 'number' ? TPL_NUM(i.value) : i.type === 'color' ? i.value.slice(1).toUpperCase() : i.value);
    else if (i.dataset.pn && t.content.number) setp(t, i.dataset.pn, TPL_NUM(i.value));
    else if (i.id === 'tpl-num-show') { t.content.number = i.checked ? { x: +(t.slide.w - 1.4).toFixed(2), y: +(t.slide.h - 0.5).toFixed(2), w: 1, h: 0.36, size: 12, color: '595959', font: '', align: 'right' } : null; render(); return; }
    $('#tpl-prev').innerHTML = `<div><div class="muted" style="margin-bottom:4px">封面</div>${tplPreview(t, 'cover')}</div><div><div class="muted" style="margin-bottom:4px">內容頁（虛線：橘＝標題、綠＝內容區、紫＝頁碼）</div>${tplPreview(t, 'content')}</div>`;
  });
  $('#tpl-try').onclick = e => exportDashboardPptx(e.currentTarget, JSON.parse(JSON.stringify(st.tpl)));
  $('#tpl-save').onclick = async () => {
    const t = st.tpl, size = JSON.stringify(t).length;
    if (size > 4.5 * 1024 * 1024) return setMsg('#tpl-msg', `版面資料過大（${(size / 1048576).toFixed(1)} MB，上限約 4.5 MB），請改用圖片較少的版面`, 'err');
    const { error } = await S.sb.from('project_templates').upsert({ project_id: pid, template: t, updated_by: S.profile.email, updated_at: new Date().toISOString() });
    if (error) return setMsg('#tpl-msg', '儲存失敗：' + errMsg(error), 'err');
    S.tpl[pid] = JSON.parse(JSON.stringify(t)); closeModal(); toast('簡報版面已儲存，之後匯出會套用這個版面');
  };
  $('#tpl-reset').onclick = async () => {
    if (!confirm('還原為內建預設版面？目前為此專案儲存的版面會被刪除。')) return;
    const { error } = await S.sb.from('project_templates').delete().eq('project_id', pid);
    if (error) return setMsg('#tpl-msg', '還原失敗：' + errMsg(error), 'err');
    S.tpl[pid] = null; closeModal(); toast('已還原為預設版面');
  };
}

// ---------- Excel 匯入／匯出 ----------
// 匯入：上傳原本作業用的 Excel，自動辨識標題列與欄位（可手動改），先預覽「新增／更新／無變更」再套用。
// 匯出：以原來的 Excel 當範本，把目前資料寫回去（保留欄位順序、樣式、欄寬與你自己的欄位）；沒有範本時用標準格式。
const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
let EXCEL_KINDS = null;
const excelKinds = () => (EXCEL_KINDS = EXCEL_KINDS || window.ExcelIO.makeKinds(FIELDS));
const u8ToB64 = u8 => { let t = ''; for (let i = 0; i < u8.length; i += 0x8000) t += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(t); };
const b64ToU8 = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
const colLetter = n => { let t = ''; while (n > 0) { const m = (n - 1) % 26; t = String.fromCharCode(65 + m) + t; n = Math.floor((n - 1) / 26); } return t; };
const todayCompact = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
function downloadBuffer(buf, fileName, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: mime }));
  a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function excelData() {   // 目前專案的資料（匯出用）
  const ids = new Set(S.icds.map(i => i.id)), byId2 = new Map(S.icds.map(i => [i.id, i]));
  return { icds: S.icds, revs: S.revs.filter(r => ids.has(r.icd_id)), corr: S.corr.filter(r => ids.has(r.icd_id)),
    codeOf: id => (byId2.get(id) || {}).code, titleOf: id => (byId2.get(id) || {}).title, revOrder: REV_ORDER };
}
async function reloadKeepProject() {   // 匯入後重新載入資料，停留在同一個專案
  const pid = S.project.id;
  try { localStorage.setItem('icd_project', pid); } catch (_) { /* ignore */ }
  await loadAll(); route();
}
async function runPool(items, n, fn) {   // 有限並行：回傳錯誤清單
  const errs = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const it = items[i++]; try { await fn(it); } catch (e) { errs.push(e); } } }));
  return errs;
}
async function insertChunks(table, rows, size = 100) {
  const errs = [];
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size), keys = [...new Set(chunk.flatMap(r => Object.keys(r)))];
    const { error } = await S.sb.from(table).insert(chunk.map(r => Object.fromEntries(keys.map(k => [k, r[k] ?? null]))));
    if (error) errs.push(error);
  }
  return errs;
}

const newId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const p2 = n => String(n).padStart(2, '0');
const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const loadExcelLibs = async () => [await loadLib(EXCELJS_URL, 'ExcelJS', 'Excel 元件'), await loadLib(JSZIP_URL, 'JSZip', '壓縮檔讀取元件')];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ---------- 清除全部／重新匯入 ----------
const bareRow = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));
function fullSnapshot() {   // 目前專案的完整資料（還原點用）
  const ids = new Set(S.icds.map(i => i.id));
  return { icds: S.icds.map(bareRow), revs: S.revs.filter(r => ids.has(r.icd_id)).map(bareRow), corr: S.corr.filter(r => ids.has(r.icd_id)).map(bareRow) };
}
async function replaceData(pid, data) {   // 資料庫單一交易：清除本專案全部 ICD 後寫入 data，失敗則原資料不變
  const { error } = await S.sb.rpc('replace_project_data', { p_project: pid, p_icds: data.icds, p_revs: data.revs, p_corr: data.corr });
  if (error) throw new Error(/replace_project_data|schema cache|could not find/i.test(error.message || '') ? '資料庫尚未建立清除功能：請先在 Supabase SQL Editor 執行 supabase/migrate_replace_data.sql（資料沒有任何變動）。' : errMsg(error));
}
async function createFullBackup(pid, fileName, after) {   // 沒有還原點就不准清除
  const full = fullSnapshot(), id = newId();
  const { error } = await S.sb.from('import_backups').insert([{ id, project_id: pid, created_by: S.profile.email, file_name: fileName,
    summary: { replace: { before: full.icds.length, after } }, payload: { mode: 'replace', full } }]);
  if (error) throw new Error('無法建立還原點（請確認已執行 supabase/migrate_import_backups.sql），已取消，資料沒有任何變動。' + errMsg(error));
  return id;
}

// 還原：只動「這次匯入」新增／更新過的資料。匯入之後又被手動改過的欄位預設保留現值（不蓋掉後來的修改）。
async function restoreImport(bk, force) {
  const IO = window.ExcelIO, pl = bk.payload || {};
  await reloadKeepProject();
  if (pl.mode === 'replace') {   // 「清除全部」的還原點：整批回到清除前的狀態（先替目前狀態也留一個還原點）
    const out = { reverted: 0, deleted: 0, conflicts: 0, missing: 0, restored: 0, fails: [] };
    await createFullBackup(S.project.id, '（還原前的狀態）', pl.full.icds.length);
    await replaceData(S.project.id, pl.full); out.restored = pl.full.icds.length;
    await S.sb.from('import_backups').update({ restored_at: new Date().toISOString(), restored_by: S.profile.email }).eq('id', bk.id);
    await reloadKeepProject();
    return out;
  }
  const rows = { icds: new Map(S.icds.map(r => [r.id, r])), revs: new Map(S.revs.map(r => [r.id, r])), corr: new Map(S.corr.map(r => [r.id, r])) };
  const tables = { corr: 'icd_correspondence', revs: 'icd_revisions', icds: 'icds' };
  const res = { reverted: 0, deleted: 0, conflicts: 0, missing: 0, restored: 0, fails: [] };
  const gone = ((pl.icds || {}).del || []).filter(x => !rows.icds.has(x.row.id));   // 這次匯入刪掉的 ICD：先建回來
  if (gone.length) {
    let errs = await insertChunks('icds', gone.map(x => x.row)); if (errs.length) res.fails.push(...errs.map(errMsg)); else res.restored = gone.length;
    errs = await insertChunks('icd_revisions', gone.flatMap(x => x.revs || []), 200); res.fails.push(...errs.map(errMsg));
    errs = await insertChunks('icd_correspondence', gone.flatMap(x => x.corr || []), 200); res.fails.push(...errs.map(errMsg));
  }
  for (const g of ['corr', 'revs', 'icds']) {   // 先還原子表，再處理 ICD
    const items = ((pl[g] || {}).upd || []).map(u => {
      const cur = rows[g].get(u.id); if (!cur) { res.missing++; return null; }
      const patch = {}; Object.keys(u.old || {}).forEach(k => { if (force || IO.same(cur[k], (u.new || {})[k])) patch[k] = u.old[k]; else res.conflicts++; });
      return Object.keys(patch).length ? { id: u.id, patch } : null;
    }).filter(Boolean);
    const errs = await runPool(items, 6, async it => { const { error } = await S.sb.from(tables[g]).update(it.patch).eq('id', it.id); if (error) throw error; });
    res.reverted += items.length - errs.length; errs.slice(0, 3).forEach(e => res.fails.push(errMsg(e)));
  }
  for (const g of ['corr', 'revs', 'icds']) {   // 刪除這次匯入新增的資料（刪 ICD 會連帶刪除它的版次與往來文件）
    const ids = ((pl[g] || {}).new || []).filter(id => rows[g].has(id));
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await S.sb.from(tables[g]).delete().in('id', ids.slice(i, i + 100));
      if (error) res.fails.push(errMsg(error)); else res.deleted += Math.min(100, ids.length - i);
    }
  }
  if (!res.fails.length) await S.sb.from('import_backups').update({ restored_at: new Date().toISOString(), restored_by: S.profile.email }).eq('id', bk.id);
  await reloadKeepProject();
  return res;
}

async function openExcelDialog() {
  if (!S.project) return;
  const pid = S.project.id, edit = canEdit(), IO = window.ExcelIO;
  let meta = null, loadErr = '';
  try {
    const { data, error } = await S.sb.from('project_excel_files').select('file_name,mapping,updated_at,updated_by').eq('project_id', pid).maybeSingle();
    if (error) throw error; meta = data;
  } catch (e) { loadErr = /project_excel_files|schema cache|does not exist/i.test(e.message || '') ? '資料庫尚未建立 Excel 範本資料表（supabase/migrate_excel_template.sql）：匯入與標準格式匯出仍可使用，但無法記住原檔當範本。' : errMsg(e); }
  const kinds = excelKinds(), staleTpl = !!meta && (meta.mapping || {}).version !== IO.VERSION;
  const sheetNames = meta ? meta.mapping.sheets.filter(c => c.kind !== 'skip').map(c => [c.name, c.kind]) : [];
  const KL = IO.KIND_LABEL;
  openModal(`<h3 style="margin-bottom:6px">Excel 匯入／匯出 · ${esc(S.project.code)}</h3>
    ${loadErr ? `<div class="msg err" style="display:block">${esc(loadErr)}</div>` : ''}
    <div class="card" style="margin-bottom:14px"><h3>匯出</h3>
      <p class="muted" style="margin:0 0 8px">${meta ? `原檔範本：<b>${esc(meta.file_name)}</b>（${esc((meta.updated_at || '').slice(0, 10))} 設定）。匯出會把目前資料寫回這份檔案：保留工作表、欄位順序、樣式、欄寬、你自己的欄位與公式；<b>內容與系統一致的儲存格完全不動</b>（保留原本的寫法），只寫入有差異的格子；原檔有、系統沒有的列保留原樣；系統是空白的欄位不會清掉 Excel 上已有的內容。` : '尚未設定原檔範本：先用標準格式匯出。要「與原來格式相同」，請在下方匯入你原本的 Excel 並勾選「設為匯出範本」。'}</p>
      ${staleTpl ? `<div class="msg err" style="display:block;margin-bottom:8px">這份範本是舊版程式辨識的結果，可能把說明／報表工作表或標題列判斷錯，匯出時會寫錯地方。請先按「重新辨識範本」（不需要重新上傳）。</div>` : ''}
      ${meta && !staleTpl ? `<div class="pie-checks" id="xl-sheets-sel" style="margin-bottom:8px">${sheetNames.map(([n, k]) => `<label class="chk"><input type="checkbox" data-xsheet="${esc(n)}" checked>${esc(n)}（${KL[k] || ''}）</label>`).join('')}</div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" id="xl-export" ${staleTpl ? 'disabled' : ''}>匯出 Excel</button>${staleTpl && edit ? '<button class="btn" id="xl-reanalyze">重新辨識範本</button>' : ''}${meta && edit ? '<button class="btn danger" id="xl-del-tpl">移除範本</button>' : ''}</div>
      <div id="xl-exp-msg" class="muted" style="margin-top:8px"></div></div>
    ${edit ? `<div class="card"><h3>匯入（用 Excel 更新資料）</h3>
      <p class="muted" style="margin:0 0 8px">選擇原本作業用的 .xlsx（可直接用你更新後的整份檔案）。系統會找出（多層）標題列與資料起始列、依欄位名稱自動對應；只有確定是 ICD 清單的工作表才會匯入，說明、報表、矩陣表、複製出來的重複工作表預設略過。先顯示會新增／更新哪些資料，確認後才寫入，<b>並在寫入前自動建立還原點</b>。以「ICD 編碼」比對既有資料，只更新有變動的欄位；Excel 空白儲存格預設不會清掉系統資料。</p>
      <label class="btn" style="cursor:pointer">選擇 .xlsx 檔案…<input id="xl-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="display:none"></label>
      <span id="xl-file-msg" class="muted" style="margin-left:8px"></span>
      <div id="xl-sheets"></div>
      <div id="xl-opts" class="hidden" style="margin-top:10px">
        <label class="chk" style="margin-right:8px"><input id="xl-clear" type="checkbox">空白儲存格也清空系統內的欄位</label>
        <label class="chk" style="margin-right:8px"><input id="xl-dl" type="checkbox" checked>套用前先下載目前資料的備份 Excel</label>
        <label class="chk"><input id="xl-tpl" type="checkbox" ${meta && !staleTpl ? '' : 'checked'}>設為此專案的匯出範本（之後匯出沿用這個檔案的格式）</label>
        ${isAdmin() ? `<div class="xl-wipe"><label class="chk"><input id="xl-wipe" type="checkbox">清除本專案全部資料後重新匯入</label><label class="chk hidden" id="xl-keepcorr-wrap"><input id="xl-keepcorr" type="checkbox" checked>保留往來文件紀錄（Excel 沒有提供時）</label><p class="muted" style="margin:6px 0 0">系統資料以這份 Excel 為準重建：Excel 沒有的 ICD 會刪除，只存在系統裡的欄位值會消失。執行前一定會建立完整還原點。</p></div>` : ''}
        <div class="form-actions" style="justify-content:flex-start;margin-top:10px"><button class="btn" id="xl-diff">分析差異</button><button class="btn primary" id="xl-apply" disabled>套用匯入</button></div>
      </div>
      <div id="xl-result" style="margin-top:10px"></div>
      ${isAdmin() ? '<div class="xl-clearall"><button class="btn danger" id="xl-clearall">全部清除（不匯入）…</button><span class="muted">刪除本專案全部 ICD、版次紀錄與往來文件，可由下方紀錄還原。</span></div>' : ''}</div>
    <div class="card" style="margin-top:14px"><h3>匯入紀錄與還原</h3>
      <p class="muted" style="margin:0 0 8px">每次匯入前都會建立還原點。匯入結果不對時，按「還原」即可把這次匯入新增的資料刪除、更新過的欄位改回匯入前的值。匯入之後你又手動修改過的欄位會保留現值，不會被蓋掉。</p>
      <div id="xl-backups" class="muted">載入中…</div></div>` : '<p class="muted">匯入需要編輯權限。</p>'}
    <div class="form-actions"><button class="btn" data-act="close-modal">關閉</button></div>`);

  const xmsg = (el, t, cls) => { $(el).textContent = t || ''; $(el).className = 'msg' + (cls ? ' ' + cls : ''); $(el).style.display = t ? 'block' : 'none'; };
  const standardWorkbook = async () => { const ExcelJS = await loadLib(EXCELJS_URL, 'ExcelJS', 'Excel 元件'), data = excelData(), { wb, cfg } = IO.buildDefault(ExcelJS, kinds, data, CATS); IO.fillWorkbook(wb, cfg, kinds, data); return wb; };
  // ---------- 匯出 ----------
  $('#xl-export').onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true; xmsg('#xl-exp-msg', '產生 Excel 中…', 'ok');
    try {
      const [ExcelJS, JSZip] = await loadExcelLibs(), data = excelData();
      let out, sum, base;
      if (meta) {
        const { data: row, error } = await S.sb.from('project_excel_files').select('file_name,data,mapping').eq('project_id', pid).maybeSingle();
        if (error || !row) throw new Error(error ? errMsg(error) : '找不到範本檔');
        const only = $$('#xl-sheets-sel input:checked').map(x => x.dataset.xsheet);
        if (!only.length) throw new Error('請至少勾選一個要匯出的工作表');
        // 直接修改原檔中有差異的儲存格，圖表、公式、格式都原封不動
        const res = await IO.exportTemplate(ExcelJS, JSZip, b64ToU8(row.data).buffer, row.mapping.sheets, kinds, data, only);
        out = res.buffer; sum = res.summary; base = row.file_name.replace(/\.xlsx$/i, '') + '_匯出';
      } else {
        const { wb, cfg } = IO.buildDefault(ExcelJS, kinds, data, CATS);
        sum = IO.fillWorkbook(wb, cfg, kinds, data); out = await wb.xlsx.writeBuffer(); base = `${S.project.code}_ICD清單`;
      }
      downloadBuffer(out, `${base}_${todayCompact()}.xlsx`, XLSX_MIME);
      xmsg('#xl-exp-msg', '已匯出：' + sum.map(x => `${x.name}：${x.msg}`).join('；'), 'ok');
    } catch (er) { xmsg('#xl-exp-msg', '匯出失敗：' + (er.message || er), 'err'); }
    finally { btn.disabled = staleTpl; }
  };
  if ($('#xl-reanalyze')) $('#xl-reanalyze').onclick = async e => {
    e.currentTarget.disabled = true; xmsg('#xl-exp-msg', '重新辨識中…', 'ok');
    try {
      const [ExcelJS, JSZip] = await loadExcelLibs();
      const { data: row, error } = await S.sb.from('project_excel_files').select('data').eq('project_id', pid).maybeSingle(); if (error || !row) throw new Error(error ? errMsg(error) : '找不到範本檔');
      const { wb } = await IO.openWorkbook(ExcelJS, JSZip, b64ToU8(row.data).buffer);
      const mapping = { version: IO.VERSION, sheets: IO.analyze(wb, kinds).map(IO.slimCfg) };
      const { error: er } = await S.sb.from('project_excel_files').update({ mapping, updated_by: S.profile.email, updated_at: new Date().toISOString() }).eq('project_id', pid); if (er) throw er;
      toast('已重新辨識範本：' + mapping.sheets.filter(c => c.kind !== 'skip').map(c => c.name).join('、')); closeModal(); openExcelDialog();
    } catch (er) { xmsg('#xl-exp-msg', '重新辨識失敗：' + (er.message || errMsg(er)), 'err'); }
  };
  if ($('#xl-del-tpl')) $('#xl-del-tpl').onclick = async () => {
    if (!confirm('移除此專案的 Excel 範本？之後匯出會改用標準格式。')) return;
    const { error } = await S.sb.from('project_excel_files').delete().eq('project_id', pid);
    if (error) return xmsg('#xl-exp-msg', '移除失敗：' + errMsg(error), 'err');
    closeModal(); toast('已移除 Excel 範本');
  };
  if (!edit) return;

  // ---------- 匯入紀錄與還原 ----------
  const loadBackups = async () => {
    const box = $('#xl-backups');
    const { data, error } = await S.sb.from('import_backups').select('id,created_at,created_by,file_name,summary,restored_at').eq('project_id', pid).order('created_at', { ascending: false }).limit(15);
    if (error) { box.innerHTML = /import_backups|schema cache|does not exist/i.test(error.message || '') ? '資料庫尚未建立還原點資料表：請在 Supabase SQL Editor 執行 <code>supabase/migrate_import_backups.sql</code>（沒執行時匯入仍可使用，但無法還原）。' : esc(errMsg(error)); return; }
    if (!data.length) { box.textContent = '還沒有匯入紀錄。'; return; }
    box.innerHTML = `<table class="xl-sum" style="width:100%"><thead><tr><th>時間</th><th>檔案</th><th>內容</th><th></th></tr></thead><tbody>${data.map(b => {
      const sm = b.summary || {}, f = x => (x ? `新增 ${x.n || 0}、更新 ${x.u || 0}` : '—');
      return `<tr data-bk="${b.id}"><td>${esc(fmtTime(b.created_at))}<br><span class="muted">${esc(b.created_by || '')}</span></td><td style="text-align:left">${esc(b.file_name || '')}</td><td style="text-align:left;font-size:12px">${sm.replace ? `全部清除：ICD ${sm.replace.before} → ${sm.replace.after}` : `ICD ${f(sm.icds)}${sm.icds && sm.icds.d ? `、刪除 ${sm.icds.d}` : ''}<br>版次 ${f(sm.revs)}；往來文件 ${f(sm.corr)}${sm.failed ? `<br><span class="err-t">${sm.failed} 項失敗</span>` : ''}`}</td><td>${b.restored_at ? `<span class="muted">已還原<br>${esc(fmtTime(b.restored_at))}</span>` : `<button class="btn small" data-restore="${b.id}">還原</button>`} <button class="btn small danger" data-delbk="${b.id}" title="只刪除這筆紀錄，不影響資料">✕</button></td></tr>`;
    }).join('')}</tbody></table>`;
    box._data = data;
  };
  $('#xl-backups').addEventListener('click', async e => {
    const rb = e.target.closest('[data-restore]'), db = e.target.closest('[data-delbk]'), box = $('#xl-backups');
    if (db) { if (!confirm('刪除這筆匯入紀錄？（不會影響目前的資料，但之後就不能用它還原）')) return; await S.sb.from('import_backups').delete().eq('id', db.dataset.delbk); return loadBackups(); }
    if (!rb) return;
    const bk = (box._data || []).find(x => x.id === rb.dataset.restore); if (!bk) return;
    const { data: full, error: pe } = await S.sb.from('import_backups').select('payload').eq('id', bk.id).maybeSingle();
    if (pe || !full) return toast('讀取還原點失敗：' + (pe ? errMsg(pe) : '找不到紀錄'), true);
    bk.payload = full.payload || {};
    if (bk.payload.mode === 'replace') { if (!confirm(`回到 ${fmtTime(bk.created_at)} 清除前的完整狀態？\n\n目前的資料會整批換成當時的 ${bk.payload.full.icds.length} 筆 ICD，這之後的所有修改都會消失（目前狀態也會另存一個還原點）。`)) return; }
    else if (!confirm(`還原這次匯入？\n\n檔案：${bk.file_name || ''}\n時間：${fmtTime(bk.created_at)}\n\n將刪除這次新增的 ICD ${((bk.payload.icds || {}).new || []).length} 筆、版次 ${((bk.payload.revs || {}).new || []).length} 筆、往來文件 ${((bk.payload.corr || {}).new || []).length} 筆，\n並把更新過的欄位改回匯入前的值（ICD ${((bk.payload.icds || {}).upd || []).length} 筆、版次 ${((bk.payload.revs || {}).upd || []).length} 筆、往來文件 ${((bk.payload.corr || {}).upd || []).length} 筆）。\n匯入之後你又手動修改過的欄位會保留現值。${((bk.payload.icds || {}).del || []).length ? `\n這次匯入刪除的 ${bk.payload.icds.del.length} 筆 ICD（含版次與往來文件）會重新建立。` : ''}`)) return;
    rb.disabled = true; $('#xl-result').innerHTML = '<p class="muted">還原中…</p>';
    try {
      const r = await restoreImport(bk, false);
      $('#xl-result').innerHTML = `<div class="msg ${r.fails.length ? 'err' : 'ok'}" style="display:block">還原完成：欄位還原 ${r.reverted} 筆、刪除新增資料 ${r.deleted} 筆${r.restored ? `、重建被刪除的 ICD ${r.restored} 筆` : ''}${r.conflicts ? `；有 ${r.conflicts} 個欄位因為匯入後又被修改過，保留現值` : ''}${r.missing ? `；${r.missing} 筆已不存在` : ''}。${r.fails.length ? '<br>失敗：' + r.fails.map(esc).join('<br>') : ''}</div>`;
      toast(r.fails.length ? '還原完成，但有部分失敗' : '已還原這次匯入', !!r.fails.length);
    } catch (er) { $('#xl-result').innerHTML = `<div class="msg err" style="display:block">還原失敗：${esc(er.message || errMsg(er))}</div>`; }
    loadBackups();
  });
  loadBackups();

  // ---------- 匯入 ----------
  const xs = { wb: null, buf: null, fileName: '', cfgs: [], diff: null };
  const labelOf = (kind, k) => ((kinds[kind].fields.find(f => f.k === k) || {}).l) || k;
  const invalidate = () => { xs.diff = null; $('#xl-apply').disabled = true; $('#xl-result').innerHTML = ''; };
  const needKey = c => (c.kind === 'icd' ? 'code' : 'icd_code');
  const kindSel = c => `<label>內容<select data-xk="kind">${['icd', 'rev', 'corr', 'skip'].map(k => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${IO.KIND_LABEL[k]}</option>`).join('')}</select></label>`;
  const renderSheets = () => {
    $('#xl-sheets').innerHTML = xs.cfgs.map((c, i) => {
      if (c.kind === 'skip') return `<div class="xl-sheet skip" data-i="${i}"><div class="xl-head"><b>${esc(c.name)}</b>${kindSel(c)}<span class="muted">${esc(c.reason || '已略過')}</span></div></div>`;
      const ok = Object.values(c.cols).includes(needKey(c));
      const fieldOpts = kinds[c.kind].fields.map(f => `<option value="${f.k}">${esc(f.l)}${f.display ? '（僅匯出對照用）' : ''}</option>`).join('');
      const maps = `<div class="xl-map">${c.headers.map(h => {
        const cur = c.cols[h.col] || '', fuzzy = c.fuzzy && c.fuzzy[h.col];
        return `<label class="xl-col ${fuzzy ? 'fz' : ''}"><span title="${esc(h.text)}">${colLetter(h.col)}　${esc(h.text.slice(0, 26))}${fuzzy ? ' <i title="只是近似比對，請確認">≈</i>' : ''}</span><select data-xc="${h.col}"><option value="">（不匯入）</option>${fieldOpts.replace(`value="${cur}"`, `value="${cur}" selected`)}</select></label>`;
      }).join('')}</div>${ok ? '' : '<div class="msg err" style="display:block;margin-top:6px">尚未對應「ICD 編碼」欄，這個工作表無法匯入</div>'}`;
      const wide = c.revCols && c.revCols.length ? `<label class="chk" style="margin:6px 0"><input type="checkbox" data-xk="revWide" ${c.revWide ? 'checked' : ''}>同時匯入橫向版次欄（${c.revCols.map(g => g.rev + '版').join('、')}）</label>` : '';
      return `<div class="xl-sheet" data-i="${i}"><div class="xl-head"><b>${esc(c.name)}</b><span class="muted">（${c.nRows} 列資料）</span>${kindSel(c)}
        ${c.kind === 'icd' ? `<label>類別<select data-xk="category"><option value="auto" ${c.category === 'auto' ? 'selected' : ''}>依欄位／主導從屬判斷</option>${Object.entries(CATS).map(([k, v]) => `<option value="${k}" ${c.category === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>` : ''}
        <label>標題列<input data-xk="headerFrom" type="number" min="1" value="${c.headerFrom}" style="width:56px"> 到 <input data-xk="headerRow" type="number" min="1" value="${c.headerRow}" style="width:56px"></label>
        <label>資料起始列<input data-xk="firstDataRow" type="number" min="1" value="${c.firstDataRow}" style="width:62px"></label></div>${wide}${maps}</div>`;
    }).join('');
    $('#xl-opts').classList.toggle('hidden', !xs.cfgs.length);
  };
  $('#xl-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) return xmsg('#xl-file-msg', '請選擇 .xlsx 檔（舊版 .xls 請先在 Excel 另存為 .xlsx）', 'err');
    $('#xl-file-msg').textContent = '讀取中…'; $('#xl-file-msg').className = 'muted';
    try {
      const [ExcelJS, JSZip] = await loadExcelLibs();
      xs.buf = await f.arrayBuffer(); xs.fileName = f.name; xs.wb = (await IO.openWorkbook(ExcelJS, JSZip, xs.buf)).wb;
      xs.cfgs = IO.analyze(xs.wb, kinds); invalidate(); renderSheets();
      const use = xs.cfgs.filter(c => c.kind !== 'skip');
      $('#xl-file-msg').textContent = `${f.name}：${xs.wb.worksheets.length} 個工作表，自動採用 ${use.length} 個（${use.map(c => c.name).join('、') || '無'}），其餘略過。請確認後按「分析差異」`;
    } catch (er) { xmsg('#xl-file-msg', '無法讀取這個檔案：' + (er.message || er), 'err'); }
  };
  $('#xl-sheets').addEventListener('change', e => {
    const box = e.target.closest('.xl-sheet'); if (!box) return;
    const c = xs.cfgs[+box.dataset.i], ws = xs.wb.getWorksheet(c.name), xk = e.target.dataset.xk;
    if (xk === 'kind') { c.kind = e.target.value; c.category = c.kind === 'icd' ? (c.category || 'auto') : 'auto'; c.dataRowManual = false; IO.reheader(ws, c, kinds); }
    else if (xk === 'category') c.category = e.target.value;
    else if (xk === 'headerFrom' || xk === 'headerRow') { c[xk] = Math.max(1, +e.target.value || 1); if (c.headerFrom > c.headerRow) c.headerRow = c.headerFrom; c.dataRowManual = false; IO.reheader(ws, c, kinds); }
    else if (xk === 'firstDataRow') { c.firstDataRow = Math.max(1, +e.target.value || 1); c.dataRowManual = true; IO.reheader(ws, c, kinds); }
    else if (xk === 'revWide') c.revWide = e.target.checked;
    else if (e.target.dataset.xc) {
      const col = e.target.dataset.xc, k = e.target.value;
      Object.keys(c.cols).forEach(x => { if (k && c.cols[x] === k) delete c.cols[x]; });
      if (k) c.cols[col] = k; else delete c.cols[col];
      if (c.fuzzy) delete c.fuzzy[col];
    } else return;
    invalidate(); renderSheets();
  });
  $('#xl-opts').addEventListener('change', () => {
    const w = wiping(), clear = $('#xl-clear'), dl = $('#xl-dl');
    if ($('#xl-keepcorr-wrap')) $('#xl-keepcorr-wrap').classList.toggle('hidden', !w);
    clear.disabled = w; dl.disabled = w; if (w) dl.checked = true;
    $('#xl-apply').textContent = w ? '清除全部並重新匯入' : '套用匯入';
    invalidate();
  });

  const wiping = () => !!($('#xl-wipe') && $('#xl-wipe').checked);
  const computeDiff = () => {
    const wipe = wiping(), exI = wipe ? [] : S.icds;
    const clearBlank = $('#xl-clear').checked, active = xs.cfgs.filter(c => c.kind !== 'skip' && Object.values(c.cols).includes(needKey(c)));
    const reads = active.map(cfg => ({ cfg, ...IO.readSheet(xs.wb.getWorksheet(cfg.name), cfg, kinds) }));
    const icd = IO.diffIcds(exI, reads.filter(r => r.cfg.kind === 'icd'), { ME, clearBlank });
    const ids = new Set(exI.map(i => i.id)), map = new Map(exI.map(i => [String(i.code).toLowerCase(), i.id]));
    icd.news.forEach(n => map.set(String(n.code).toLowerCase(), '(新增)'));
    const toId = c => map.get(String(c || '').trim().toLowerCase());
    const wide = IO.revRecsFromIcd(reads), revSheets = reads.filter(r => r.cfg.kind === 'rev').concat(wide.length ? [{ recs: wide }] : []);
    const rev = IO.diffRevs(S.revs.filter(r => ids.has(r.icd_id)), toId, revSheets, { clearBlank });
    const corr = IO.diffCorr(S.corr.filter(r => ids.has(r.icd_id)), toId, reads.filter(r => r.cfg.kind === 'corr'), { clearBlank });
    const otherErrs = reads.filter(r => r.cfg.kind !== 'icd').flatMap(r => r.errors);
    return { reads, icd, rev, corr, warns: reads.flatMap(r => r.warns), otherErrs };
  };
  const fmtV = v => (v == null || v === '' ? '（空白）' : String(v).replace(/\n/g, ' ').length > 28 ? String(v).replace(/\n/g, ' ').slice(0, 28) + '…' : String(v).replace(/\n/g, ' '));
  const suspicious = d => d.icd.news.filter(n => !IO.looksLikeCode(n.code));
  // 「清除全部後重新匯入」要寫入的完整內容
  const planReplace = () => {
    const d = computeDiff(), keepCorr = $('#xl-keepcorr').checked;
    const old = new Map(S.icds.map(i => [String(i.code).toLowerCase(), i])), used = new Set();
    const icds = d.icd.news.map(n => {   // 同編碼沿用原本的 id（往來文件與異動紀錄才接得上）
      const o = old.get(String(n.code).toLowerCase()), id = o && !used.has(o.id) ? o.id : newId(); used.add(id);
      return bareRow({ ...n, id, updated_by: S.profile.email });
    });
    const idOf = new Map(icds.map(i => [String(i.code).toLowerCase(), i.id])), codeOfOld = new Map(S.icds.map(i => [i.id, String(i.code).toLowerCase()]));
    const hasRevSheet = d.reads.some(r => r.cfg.kind === 'rev'), hasCorrSheet = d.reads.some(r => r.cfg.kind === 'corr');
    const covered = new Set(d.reads.filter(r => r.cfg.kind === 'icd' && r.cfg.revWide && (r.cfg.revCols || []).length).flatMap(r => r.recs.map(x => String(x.code).toLowerCase())));
    const carry = (list, skip) => list.map(x => { const c = codeOfOld.get(x.icd_id); if (!c || !idOf.has(c) || (skip && skip.has(c))) return null; return bareRow({ ...x, icd_id: idOf.get(c) }); }).filter(Boolean);
    const fromFile = list => list.map(x => { const o = bareRow({ ...x, id: newId(), icd_id: idOf.get(String(x.icd_code).toLowerCase()) }); delete o.icd_code; return o; }).filter(x => x.icd_id);
    const revMap = new Map(); fromFile(d.rev.news).forEach(r => revMap.set(`${r.icd_id}|${r.revision}`, r));
    const keptRevs = hasRevSheet ? [] : carry(S.revs, covered);   // Excel 沒有提供版次的 ICD：沿用原本的版次紀錄
    const keptCorr = hasCorrSheet || !keepCorr ? [] : carry(S.corr);
    const revs = [...revMap.values(), ...keptRevs], corr = hasCorrSheet ? fromFile(d.corr.news) : keptCorr;
    const gone = S.icds.filter(i => !idOf.has(String(i.code).toLowerCase()));
    return { d, data: { icds, revs, corr }, gone, keptRevs: keptRevs.length, keptCorr: keptCorr.length };
  };
  const previewReplace = () => {
    const p = planReplace(), now = fullSnapshot(), errs = [p.d.icd, p.d.rev, p.d.corr].flatMap(x => x.errors).concat(p.d.otherErrs);
    const row = (t, a, b) => `<tr><td>${t}</td><td>${a}</td><td>${b}</td></tr>`;
    const byCat = Object.entries(CATS).map(([k, v]) => row(`　${esc(v)}`, now.icds.filter(i => i.category === k).length, p.data.icds.filter(i => i.category === k).length)).join('');
    const lost = Object.keys(CATS).filter(k => now.icds.some(i => i.category === k) && !p.data.icds.some(i => i.category === k));
    $('#xl-result').innerHTML = `<div class="msg err" style="display:block;margin-bottom:8px">將<b>刪除本專案全部資料</b>，再寫入下表「匯入後」的內容。${lost.length ? `<br>注意：「${lost.map(k => esc(CATS[k])).join('、')}」匯入後會是 0 筆（沒有任何工作表提供這個類別）。` : ''}</div>
      <table class="xl-sum"><thead><tr><th></th><th>目前</th><th>匯入後</th></tr></thead><tbody>${row('ICD', now.icds.length, p.data.icds.length)}${byCat}${row('版次紀錄', now.revs.length, p.data.revs.length + (p.keptRevs ? `（其中沿用原有 ${p.keptRevs}）` : ''))}${row('往來文件紀錄', now.corr.length, p.data.corr.length + (p.keptCorr ? `（沿用原有 ${p.keptCorr}）` : ''))}</tbody></table>
      ${p.gone.length ? `<div class="xl-missing"><b>${p.gone.length} 筆 ICD 不在 Excel 裡，清除後不會再建立</b><ul>${p.gone.slice(0, 40).map(x => `<li><b>${esc(x.code)}</b> ${esc(fmtV(x.title))}</li>`).join('')}${p.gone.length > 40 ? '<li>…</li>' : ''}</ul></div>` : ''}
      ${errs.length ? `<details open><summary class="err-t">Excel 中會略過的資料（${errs.length}）</summary><ul>${errs.slice(0, 30).map(x => `<li>${esc(x.sheet)} 第 ${x.row} 列：${esc(x.msg)}</li>`).join('')}</ul></details>` : ''}`;
    $('#xl-apply').disabled = !p.data.icds.length;
    if (!p.data.icds.length) $('#xl-result').insertAdjacentHTML('beforeend', '<p class="err-t">這份檔案沒有讀到任何 ICD，不能用來重新匯入。</p>');
  };
  const typedConfirm = text => (prompt(`${text}\n\n請輸入專案代碼「${S.project.code}」確認：`) || '').trim() === S.project.code;
  const applyReplace = async btn => {
    btn.disabled = true; const prog = t => { $('#xl-result').innerHTML = `<p class="muted">${esc(t)}</p>`; };
    try {
      prog('讀取目前資料…'); await reloadKeepProject();
      const p = planReplace(); if (!p.data.icds.length) throw new Error('沒有讀到任何 ICD，已取消');
      if (!typedConfirm(`即將刪除本專案全部 ${S.icds.length} 筆 ICD，改寫入 Excel 的 ${p.data.icds.length} 筆。`)) { btn.disabled = false; $('#xl-result').innerHTML = '<p class="muted">已取消，資料沒有任何變動。</p>'; return; }
      if (S.icds.length) { prog('下載目前資料的備份…'); downloadBuffer(await (await standardWorkbook()).xlsx.writeBuffer(), `${S.project.code}_清除前備份_${todayCompact()}.xlsx`, XLSX_MIME); }
      prog('建立還原點…'); await createFullBackup(pid, xs.fileName, p.data.icds.length);
      prog('清除並寫入中…'); await replaceData(pid, p.data);
      let note = '';
      if ($('#xl-tpl').checked) { try { await saveTemplate(); note = '；已設為匯出範本'; } catch (er) { note = '；但設定匯出範本失敗：' + (er.message || errMsg(er)); } }
      await reloadKeepProject();
      $('#xl-result').innerHTML = `<div class="msg ok" style="display:block">已清除並重新匯入：ICD ${p.data.icds.length}、版次紀錄 ${p.data.revs.length}、往來文件 ${p.data.corr.length}${esc(note)}。需要回到原本資料時，按下方紀錄的「還原」。</div>`;
      toast('已清除並重新匯入');
    } catch (er) { $('#xl-result').innerHTML = `<div class="msg err" style="display:block">清除重匯失敗：${esc(er.message || errMsg(er))}</div>`; btn.disabled = false; }
    loadBackups();
  };
  if ($('#xl-clearall')) $('#xl-clearall').onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      await reloadKeepProject();
      if (!S.icds.length) toast('目前沒有資料可清除');
      else if (typedConfirm(`即將刪除本專案全部 ${S.icds.length} 筆 ICD，以及所有版次紀錄與往來文件。`)) {
        downloadBuffer(await (await standardWorkbook()).xlsx.writeBuffer(), `${S.project.code}_清除前備份_${todayCompact()}.xlsx`, XLSX_MIME);
        await createFullBackup(pid, '（全部清除）', 0);
        await replaceData(pid, { icds: [], revs: [], corr: [] });
        await reloadKeepProject(); invalidate(); toast('本專案資料已全部清除');
        $('#xl-result').innerHTML = '<div class="msg ok" style="display:block">已全部清除。可接著選擇 Excel 檔匯入，或按下方紀錄的「還原」取回資料。</div>';
      }
    } catch (er) { $('#xl-result').innerHTML = `<div class="msg err" style="display:block">清除失敗：${esc(er.message || errMsg(er))}</div>`; }
    btn.disabled = false; loadBackups();
  };
  const saveTemplate = async () => {
    if (xs.buf.byteLength > 8 * 1024 * 1024) throw new Error('原檔超過 8 MB');
    const mapping = { version: IO.VERSION, sheets: xs.cfgs.map(IO.slimCfg) };
    const { error } = await S.sb.from('project_excel_files').upsert({ project_id: pid, file_name: xs.fileName, data: u8ToB64(new Uint8Array(xs.buf)), mapping, updated_by: S.profile.email, updated_at: new Date().toISOString() });
    if (error) throw error;
  };

  $('#xl-diff').onclick = () => {
    try {
      $('#xl-apply').textContent = wiping() ? '清除全部並重新匯入' : '套用匯入';
      if (wiping()) return previewReplace();
      const d = xs.diff = computeDiff(), n = x => x.news.length + x.updates.length;
      const row = (t, x) => `<tr><td>${t}</td><td>${x.news.length}</td><td>${x.updates.length}</td><td>${x.same}</td></tr>`;
      const errs = [d.icd, d.rev, d.corr].flatMap(x => x.errors).concat(d.otherErrs), warns = d.warns.concat([d.icd, d.rev, d.corr].flatMap(x => x.warnings));
      const upd = d.icd.updates.slice(0, 40).map(u => `<li><b>${esc(u.code)}</b> ${u.detail.map(x => `${esc(labelOf('icd', x.k))}：${esc(fmtV(x.old))} → <b>${esc(fmtV(x.new))}</b>`).join('；')}</li>`).join('');
      const news = d.icd.news.slice(0, 40).map(x => `<li><b>${esc(x.code)}</b> ${esc(fmtV(x.title))}（${esc(CATS[x.category] || x.category)}）</li>`).join('');
      const big = d.icd.news.length > Math.max(10, S.icds.length * 0.1), sus = suspicious(d);
      $('#xl-result').innerHTML = `${big || sus.length ? `<div class="msg err" style="display:block;margin-bottom:8px">${big ? `這次會新增 ${d.icd.news.length} 筆 ICD（系統現有 ${S.icds.length} 筆），數量偏多。` : ''}${sus.length ? `有 ${sus.length} 筆新增的編碼不像 ICD 編碼（例如 ${esc(sus.slice(0, 3).map(x => x.code).join('、'))}）。` : ''}請先確認是否把說明或標題列誤當成資料，必要時調整上方各工作表的「內容」與「標題列／資料起始列」。</div>` : ''}
        <table class="xl-sum"><thead><tr><th></th><th>新增</th><th>更新</th><th>無變更</th></tr></thead><tbody>${row('ICD 清單', d.icd)}${row('版次紀錄', d.rev)}${row('往來文件紀錄', d.corr)}</tbody></table>
        ${errs.length ? `<details open><summary class="err-t">會略過的資料（${errs.length}）</summary><ul>${errs.slice(0, 30).map(x => `<li>${esc(x.sheet)} 第 ${x.row} 列：${esc(x.msg)}</li>`).join('')}${errs.length > 30 ? '<li>…</li>' : ''}</ul></details>` : ''}
        ${warns.length ? `<details><summary>提醒（${warns.length}）</summary><ul>${warns.slice(0, 30).map(x => `<li>${esc(x.sheet)} 第 ${x.row} 列：${esc(x.msg)}</li>`).join('')}${warns.length > 30 ? '<li>…</li>' : ''}</ul></details>` : ''}
        ${d.icd.updates.length ? `<details ${d.icd.updates.length <= 40 ? 'open' : ''}><summary>ICD 更新內容（前 ${Math.min(40, d.icd.updates.length)} 筆）</summary><ul>${upd}</ul></details>` : ''}
        ${d.icd.missing.length ? `<div class="xl-missing"><b>系統裡有 ${d.icd.missing.length} 筆 ICD 不在這份 Excel 裡</b><ul>${d.icd.missing.slice(0, 40).map(x => `<li><b>${esc(x.code)}</b> ${esc(fmtV(x.title))}</li>`).join('')}${d.icd.missing.length > 40 ? '<li>…</li>' : ''}</ul><label class="chk"><input id="xl-del" type="checkbox">刪除這 ${d.icd.missing.length} 筆（以 Excel 為準）</label><p class="muted">預設不刪。只有確定這些是多出來的錯誤資料（例如之前匯入誤判產生的）才勾選；刪除前會存進還原點，可以還原。</p></div>` : ''}
        ${d.icd.news.length ? `<details open><summary>ICD 新增項目（前 ${Math.min(40, d.icd.news.length)} 筆）</summary><ul>${news}</ul></details>` : ''}`;
      $('#xl-apply').disabled = !(n(d.icd) + n(d.rev) + n(d.corr) || d.icd.missing.length || $('#xl-tpl').checked);
      if ($('#xl-del')) $('#xl-del').onchange = e2 => { xs.del = e2.target.checked; };
      xs.del = false;
      if (!(n(d.icd) + n(d.rev) + n(d.corr))) $('#xl-result').insertAdjacentHTML('beforeend', '<p class="muted">沒有需要更新的資料。</p>');
    } catch (er) { xmsg('#xl-file-msg', '分析失敗：' + (er.message || er), 'err'); }
  };
  $('#xl-apply').onclick = async e => {
    if (wiping()) return applyReplace(e.currentTarget);
    const btn = e.currentTarget; btn.disabled = true; const prog = t => { $('#xl-result').innerHTML = `<p class="muted">${esc(t)}</p>`; };
    const delWanted = !!xs.del, fails = [], stat = { icds: { n: 0, u: 0, d: 0 }, revs: { n: 0, u: 0 }, corr: { n: 0, u: 0 } };
    const payload = { icds: { new: [], upd: [] }, revs: { new: [], upd: [] }, corr: { new: [], upd: [] } };
    const addUpd = (g, list) => list.forEach(u => payload[g].upd.push({ id: u.id, code: u.code, label: u.label || '', old: Object.fromEntries(u.detail.map(x => [x.k, x.old ?? null])), new: Object.fromEntries(u.detail.map(x => [x.k, x.new ?? null])) }));
    const bkId = newId();
    try {
      let d = computeDiff();
      const doomed = delWanted ? d.icd.missing : [];
      if (doomed.length && !confirm(`確定要刪除 ${doomed.length} 筆不在這份 Excel 裡的 ICD（含它們的版次與往來文件）嗎？\n匯入前會建立還原點，之後可以還原。`)) { btn.disabled = false; return; }
      if (d.icd.news.length > Math.max(10, S.icds.length * 0.1) && !confirm(`這次會新增 ${d.icd.news.length} 筆 ICD（系統現有 ${S.icds.length} 筆）。\n確定不是誤把說明或標題列當成資料嗎？\n（匯入前會先建立還原點，之後可以還原）`)) { btn.disabled = false; return; }
      if ($('#xl-dl').checked) { prog('下載目前資料的備份…'); downloadBuffer(await (await standardWorkbook()).xlsx.writeBuffer(), `${S.project.code}_匯入前備份_${todayCompact()}.xlsx`, XLSX_MIME); }
      // 1) 還原點（先記下「要新增的 id」與「要更新欄位的舊值」，再寫入）
      d.icd.news.forEach(r => { r.id = newId(); payload.icds.new.push(r.id); }); addUpd('icds', d.icd.updates);
      const bare = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));
      payload.icds.del = doomed.map(i => ({ row: bare(i), revs: S.revs.filter(v => v.icd_id === i.id).map(bare), corr: S.corr.filter(v => v.icd_id === i.id).map(bare) }));
      prog('建立還原點…');
      const { error: be } = await S.sb.from('import_backups').insert([{ id: bkId, project_id: pid, created_by: S.profile.email, file_name: xs.fileName, summary: {}, payload }]);
      if (be && !confirm('無法建立還原點（資料庫尚未建立 import_backups 資料表）。\n如果繼續匯入，出錯時將無法還原。仍要繼續嗎？')) { btn.disabled = false; $('#xl-result').innerHTML = ''; return; }
      const hasBackup = !be;
      // 2) ICD：新增、更新
      prog(`寫入 ICD：新增 ${d.icd.news.length}、更新 ${d.icd.updates.length}…`);
      const newRows = d.icd.news.map(r => { const o = { ...r, project_id: pid, updated_by: S.profile.email }; delete o._where; delete o._row; delete o._sheet; return o; });
      let errs = await insertChunks('icds', newRows); if (errs.length) fails.push(...errs.map(x => 'ICD 新增：' + errMsg(x))); else stat.icds.n = newRows.length;
      errs = await runPool(d.icd.updates, 6, async u => { const { error } = await S.sb.from('icds').update(u.patch).eq('id', u.id); if (error) throw error; });
      if (errs.length) fails.push(...errs.slice(0, 5).map(x => 'ICD 更新：' + errMsg(x))); stat.icds.u = d.icd.updates.length - errs.length;
      for (let i = 0; i < doomed.length; i += 100) {
        const chunk = doomed.slice(i, i + 100).map(x => x.id), { error } = await S.sb.from('icds').delete().in('id', chunk);
        if (error) fails.push('ICD 刪除：' + errMsg(error)); else stat.icds.d += chunk.length;
      }
      // 3) 重新載入後，再處理版次與往來文件（才找得到剛新增的 ICD）
      if (doomed.length || d.rev.news.length + d.rev.updates.length + d.corr.news.length + d.corr.updates.length) {
        prog('重新載入資料…'); await reloadKeepProject(); d = computeDiff();
        const strip = r => { const o = { ...r }; delete o._where; delete o.icd_code; return o; };
        d.rev.news.forEach(r => { r.id = newId(); payload.revs.new.push(r.id); }); addUpd('revs', d.rev.updates);
        d.corr.news.forEach(r => { r.id = newId(); payload.corr.new.push(r.id); }); addUpd('corr', d.corr.updates);
        if (hasBackup) await S.sb.from('import_backups').update({ payload }).eq('id', bkId);
        prog(`寫入版次：新增 ${d.rev.news.length}、更新 ${d.rev.updates.length}；往來文件：新增 ${d.corr.news.length}、更新 ${d.corr.updates.length}…`);
        errs = await insertChunks('icd_revisions', d.rev.news.map(strip), 200); if (errs.length) fails.push(...errs.map(x => '版次新增：' + errMsg(x))); else stat.revs.n = d.rev.news.length;
        errs = await runPool(d.rev.updates, 6, async u => { const { error } = await S.sb.from('icd_revisions').update(u.patch).eq('id', u.id); if (error) throw error; });
        if (errs.length) fails.push(...errs.slice(0, 5).map(x => '版次更新：' + errMsg(x))); stat.revs.u = d.rev.updates.length - errs.length;
        errs = await insertChunks('icd_correspondence', d.corr.news.map(strip), 200); if (errs.length) fails.push(...errs.map(x => '往來文件新增：' + errMsg(x))); else stat.corr.n = d.corr.news.length;
        errs = await runPool(d.corr.updates, 6, async u => { const { error } = await S.sb.from('icd_correspondence').update(u.patch).eq('id', u.id); if (error) throw error; });
        if (errs.length) fails.push(...errs.slice(0, 5).map(x => '往來文件更新：' + errMsg(x))); stat.corr.u = d.corr.updates.length - errs.length;
      }
      if (hasBackup) await S.sb.from('import_backups').update({ summary: { ...stat, failed: fails.length } }).eq('id', bkId);
      // 4) 範本
      let tplNote = '';
      if ($('#xl-tpl').checked) {
        try { await saveTemplate(); tplNote = '；已設為匯出範本'; } catch (er) { fails.push('設定匯出範本：' + (er.message || errMsg(er))); }
      }
      await reloadKeepProject();
      $('#xl-result').innerHTML = `<div class="msg ${fails.length ? 'err' : 'ok'}" style="display:block">匯入完成：ICD 新增 ${stat.icds.n}、更新 ${stat.icds.u}${stat.icds.d ? `、刪除 ${stat.icds.d}` : ''}；版次 新增 ${stat.revs.n}、更新 ${stat.revs.u}；往來文件 新增 ${stat.corr.n}、更新 ${stat.corr.u}${tplNote}。${hasBackup ? '結果不對時，可在下方「匯入紀錄與還原」還原這次匯入。' : ''}${fails.length ? `<br>有 ${fails.length} 項失敗：<br>${fails.slice(0, 8).map(esc).join('<br>')}` : ''}</div>`;
      toast(fails.length ? '匯入完成，但有部分失敗' : 'Excel 匯入完成', !!fails.length);
      loadBackups();
    } catch (er) { $('#xl-result').innerHTML = `<div class="msg err" style="display:block">匯入失敗：${esc(er.message || errMsg(er))}　若已寫入部分資料，可在下方「匯入紀錄與還原」還原。</div>`; btn.disabled = false; loadBackups(); }
  };
}

// ---------- 總覽 ----------
// ---------- 匯出 PowerPoint 的內容勾選 ----------
// 儀表板每個區塊都有「納入簡報」勾選框；匯出 PowerPoint 時只輸出勾選的項目（封面一律包含）。
const EXP_ITEMS = [['stats', '狀態統計'], ['category', '各類別狀態分佈'], ['revision', '最新進版版次分佈'], ['matrix', '外部界面矩陣'],
  ['share', '對口單位數量佔比'], ['pies', '各對口單位圓餅圖'], ['overdue', '逾期待處理'], ['soon', '90 天內預計完成']];
function loadExpSel() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('icd_export_sel') || '{}') || {}; } catch (e) { saved = {}; }
  return Object.fromEntries(EXP_ITEMS.map(([k]) => [k, saved[k] !== false]));   // 沒存過＝全部納入
}
function saveExpSel() { try { localStorage.setItem('icd_export_sel', JSON.stringify(S.expSel)); } catch (e) { /* 無痕模式等：忽略 */ } }
S.expSel = loadExpSel();
const expOn = k => S.expSel[k] !== false;
const expChk = k => `<label class="exp-chk" title="勾選＝匯出 PowerPoint 時納入這個項目"><input type="checkbox" data-exp="${k}" ${expOn(k) ? 'checked' : ''}>納入簡報</label>`;
const expToolbar = () => `<div class="exp-toolbar"><b>匯出 PowerPoint 的內容</b><span class="muted">勾選要納入簡報的項目（封面一律包含）；各區塊右側的「納入簡報」也可個別調整</span><span class="exp-tools"><button type="button" class="btn small" data-exp-all="1">全選</button><button type="button" class="btn small" data-exp-all="0">全不選</button><span id="exp-count" class="muted"></span></span></div>`;

// ---------- 儀表板資料（畫面與 PowerPoint 匯出共用，兩邊數字一定一致） ----------
const MX_COLS = [['O', ['OPEN']], ['I', ['IN PROGRESS', 'WAIT SIGN']], ['S', ['SIGNED']], ['P', ['PENDING']], ['F', ['FROZEN']]];
const PIE_MODES = { status: '狀態', rev: '最新版次', reply: '回覆情形', dir: '主導／從屬' };
const REPLY_COLOR = { '已回覆': '#15803d', '未回覆': '#d97706', '逾期回覆': '#c62828', '無版本': '#9ca3af' };
const NA_COLOR = '#d5dbe2';
function dashModel() {
  const all = S.icds, cnt = s => all.filter(i => i.status === s).length;
  const overdue = all.filter(isOverdue).sort((a, b) => parseD(dueOf(a)) - parseD(dueOf(b)));
  const soon = all.filter(i => ACTIVE(i.status) && i.expected_end && parseD(i.expected_end) >= today && daysBetween(parseD(i.expected_end), today) <= 90)
    .sort((a, b) => a.expected_end.localeCompare(b.expected_end));
  const partners = [...new Set(all.filter(i => i.category !== 'internal').map(partnerOf))].filter(p => p !== '—').sort();
  const matrix = partners.map(p => {
    const a = all.filter(i => i.category === 'ext_led' && i.party === p), b = all.filter(i => i.category === 'ext_party' && i.leader === p);
    const n = (rows, sts) => rows.filter(i => sts.includes(i.status)).length;
    return { p, led: MX_COLS.map(([, sts]) => n(a, sts)), party: MX_COLS.map(([, sts]) => n(b, sts)) };
  });
  const catRows = Object.entries(CATS).map(([c, name]) => { const rows = all.filter(i => i.category === c); return { c, name, n: rows.length, by: STATUSES.map(s => rows.filter(i => i.status === s).length) }; });
  // 各對口單位圓餅圖：(1) 各單位 ICD 數量佔比 (2) 每個單位自己的分佈，可切換依「狀態／主導從屬／版次」
  const pRows = Object.fromEntries(partners.map(p => [p, all.filter(i => i.category !== 'internal' && partnerOf(i) === p)]));
  const pOrder = [...partners].sort((a, b) => pRows[b].length - pRows[a].length || a.localeCompare(b));
  const shareSlices = pOrder.map((p, k) => ({ label: p, n: pRows[p].length, color: PIE_PALETTE[k % PIE_PALETTE.length] }));
  const extAll = all.filter(i => i.category !== 'internal');
  const pri = k => { const x = REV_ORDER.indexOf(k); return x < 0 ? 99 : x; };
  const pRevKeys = [...new Set(extAll.map(i => i.latest_revision).filter(v => v != null && v !== ''))].sort((x, y) => pri(x) - pri(y) || String(x).localeCompare(String(y)));
  const pRevColor = Object.fromEntries(pRevKeys.map((k, n) => [k, PIE_PALETTE[n % PIE_PALETTE.length]]));
  const tileSlices = (rows, mode) => {
    if (mode === 'dir') return [
      { label: `${ME} 主導`, n: rows.filter(i => i.category === 'ext_led').length, color: '#0b5cab' },
      { label: `對方主導（${ME} 從屬）`, n: rows.filter(i => i.category === 'ext_party').length, color: '#be185d' }];
    if (mode === 'rev') {
      const sl = pRevKeys.map(k => ({ label: REV_ORDER.includes(k) ? `${k} 版` : String(k), n: rows.filter(i => i.latest_revision === k).length, color: pRevColor[k] }));
      const none = rows.filter(i => i.latest_revision == null || i.latest_revision === '').length;
      if (none) sl.push({ label: '尚無進版', n: none, color: NA_COLOR });
      return sl;
    }
    if (mode === 'reply') {
      const sl = Object.keys(REPLY_COLOR).map(k => ({ label: k, n: rows.filter(i => i.reply_status === k).length, color: REPLY_COLOR[k] }));
      const none = rows.filter(i => !REPLY_COLOR[i.reply_status]).length;
      if (none) sl.push({ label: '未設定', n: none, color: NA_COLOR });
      return sl;
    }
    const sl = STATUSES.map(s => ({ label: s, n: rows.filter(i => i.status === s).length, color: STATUS_COLOR[s] }));
    const other = rows.filter(i => !STATUSES.includes(i.status)).length;
    if (other) sl.push({ label: '未設定', n: other, color: NA_COLOR });
    return sl;
  };
  const revCnt = {}; all.forEach(i => { if (i.latest_revision != null) revCnt[i.latest_revision] = (revCnt[i.latest_revision] || 0) + 1; });
  const ri = k => { const x = REV_ORDER.indexOf(k); return x < 0 ? 99 : x; };
  const revKeys = Object.keys(revCnt).sort((a, b) => ri(a) - ri(b) || a.localeCompare(b));
  return { all, cnt, overdue, soon, partners, matrix, catRows, pRows, pOrder, shareSlices, tileSlices, revCnt, revKeys };
}

function viewDashboard(el) {
  const { all, cnt, overdue, soon, partners, pRows, pOrder, shareSlices, tileSlices, revCnt, revKeys } = dashModel();

  const stats = [`<div class="card stat" style="--c:#0b5cab"><div class="n">${all.length}</div><div class="l">ICD 總數</div></div>`]
    .concat(STATUSES.map(s => `<div class="card stat" style="--c:${STATUS_COLOR[s]}"><div class="n">${cnt(s)}</div><div class="l">${s}</div></div>`))
    .concat(`<div class="card stat" style="--c:#c62828"><div class="n">${overdue.length}</div><div class="l">逾期待處理</div></div>`).join('');

  const bars = Object.entries(CATS).map(([c, name]) => {
    const rows = all.filter(i => i.category === c), tot = rows.length || 1;
    const seg = STATUSES.map(s => { const n = rows.filter(i => i.status === s).length; return n ? `<i title="${s}: ${n}" style="--c:${STATUS_COLOR[s]};width:${n / tot * 100}%"></i>` : ''; }).join('');
    return `<div class="bar-row"><span>${name.replace('外部 ICD · ', '外部·')}</span><div class="bar">${seg}</div><b>${rows.length}</b></div>`;
  }).join('');
  const legend = STATUSES.map(s => `<span class="badge b-${statusKey(s)}">${s}</span>`).join(' ');

  // 外部界面矩陣（對口單位 × 主導方向 × 狀態）
  const col = MX_COLS;
  const cell = (rows, sts) => { const n = rows.filter(i => sts.includes(i.status)).length; return `<td class="${n ? '' : 'z'}">${n}</td>`; };
  const mxRows = partners.map(p => {
    const a = all.filter(i => i.category === 'ext_led' && i.party === p), b = all.filter(i => i.category === 'ext_party' && i.leader === p);
    return `<tr><td>${esc(p)}</td>${col.map(([, s], k) => cell(a, s).replace('<td', k === 0 ? '<td style="border-left:2px solid #dde3ea"' : '<td')).join('')}${col.map(([, s], k) => cell(b, s).replace('<td', k === 0 ? '<td style="border-left:2px solid #dde3ea"' : '<td')).join('')}<td style="border-left:2px solid #dde3ea"><b>${a.length + b.length}</b></td></tr>`;
  }).join('');
  const mxHead = col.map(([l]) => `<th>${l}</th>`).join('');

  const pieSel = () => Object.keys(PIE_MODES).filter(k => (S.pieSel || []).includes(k));   // 依固定順序
  const stacked = () => S.pieDir === 'col' && pieSel().length >= 2;   // 上下並列僅在同一單位內有 2 個以上圓餅時才有意義
  const pieTiles = () => {
    const sel = pieSel();
    if (!sel.length) return '<p class="muted">請至少勾選一項圓餅圖。</p>';
    const sz = sel.length > 2 ? 96 : 104;
    return pOrder.map(p => {
      const rows = pRows[p];
      return `<div class="pie-card"><h4><span>${esc(p)}</span><span class="muted">${rows.length} 筆</span></h4><div class="pie-multi ${stacked() ? 'stack' : ''}">${sel.map(m => { const sl = tileSlices(rows, m); return `<div class="pie-sub"><div class="pie-cap">${PIE_MODES[m]}</div>${pieSVG(sl, sz)}${pieLegend(sl)}</div>`; }).join('')}</div></div>`;
    }).join('');
  };
  // 每張卡片寬度依勾選數量調整，勾越多越寬（窄螢幕自動換成單欄）
  const pieGridStyle = () => `grid-template-columns:repeat(auto-fill,minmax(min(100%,${stacked() ? 340 : Math.max(1, pieSel().length) * 190}px),1fr))`;
  if (!Array.isArray(S.pieSel)) S.pieSel = ['status', 'rev', 'reply'];
  if (S.pieDir !== 'col') S.pieDir = 'row';
  const piesCard = pOrder.length ? `
      <div class="card" style="grid-column:1/-1"><h3>各對口單位圓餅圖</h3>
        <div class="exp-head" style="margin:0 0 8px"><span>各對口單位 ICD 數量佔比</span>${expChk('share')}</div>
        <div class="pie-share"><div>${pieSVG(shareSlices, 160)}</div><div style="flex:1;min-width:220px"><div class="muted" style="margin-bottom:6px">各對口單位 ICD 數量佔比（外部 ICD，共 ${shareSlices.reduce((a, x) => a + x.n, 0)} 筆）</div>${pieLegend(shareSlices)}</div></div>
        <div class="pie-head"><div class="exp-head" style="margin:0;width:100%"><span>各對口單位圓餅圖</span>${expChk('pies')}</div><span class="muted">各對口單位圓餅圖（外部 ICD，主導＋從屬合計）— 勾選要並列顯示的項目：</span>
          <div class="pie-ctrl"><div class="pie-checks" id="pie-checks">${Object.entries(PIE_MODES).map(([k, l]) => `<label class="chk"><input type="checkbox" data-mode="${k}" ${S.pieSel.includes(k) ? 'checked' : ''}>${l}</label>`).join('')}</div>
          <div class="pie-checks ${pieSel().length < 2 ? 'off' : ''}" id="pie-dir" role="radiogroup" aria-label="單位內圓餅並列方式"><span class="muted">單位內並列方式（2 個以上）：</span>${[['row', '左右並列'], ['col', '上下並列']].map(([k, l]) => `<label class="chk"><input type="radio" name="pie-dir" value="${k}" ${S.pieDir === k ? 'checked' : ''} ${pieSel().length < 2 ? 'disabled' : ''}>${l}</label>`).join('')}</div></div></div>
        <div class="pie-grid" id="pie-grid" style="${pieGridStyle()}">${pieTiles()}</div></div>` : '';

  const revMax = Math.max(1, ...Object.values(revCnt));
  const revBars = revKeys.map(k => `<div class="bar-row"><span>${esc(k)}${REV_ORDER.includes(k) ? ' 版' : ''}</span><div class="bar"><i style="--c:#0b5cab;width:${revCnt[k] / revMax * 100}%"></i></div><b>${revCnt[k]}</b></div>`).join('') || '<p class="muted">尚無資料</p>';

  const list = (rows, dateFn, empty) => rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>編碼</th><th>名稱</th><th>狀態</th><th>日期</th></tr></thead><tbody>${rows.slice(0, 12).map(i =>
    `<tr class="clickable" data-open="${i.id}"><td class="code">${esc(i.code)}</td><td>${esc(splitTitle(i.title)[0])}</td><td>${badge(i.status)}</td><td>${dateFn(i)}</td></tr>`).join('')}</tbody></table></div>${rows.length > 12 ? `<p class="muted">另有 ${rows.length - 12} 筆…</p>` : ''}` : `<p class="muted">${empty}</p>`;

  el.innerHTML = `
    ${expToolbar()}
    <div class="exp-head"><span>狀態統計</span>${expChk('stats')}</div>
    <div class="grid g-cards">${stats}</div>
    <div class="grid g-2" style="margin-top:14px">
      <div class="card"><h3 class="has-chk"><span>各類別狀態分佈</span>${expChk('category')}</h3>${bars}<div style="margin-top:10px">${legend}</div></div>
      <div class="card"><h3 class="has-chk"><span>最新進版版次分佈</span>${expChk('revision')}</h3>${revBars}</div>
      <div class="card" style="grid-column:1/-1"><h3 class="has-chk"><span>外部界面矩陣（O 開啟 · I 進行中 · S 已簽署 · P 待啟動 · F 凍結）</span>${expChk('matrix')}</h3>
        <div class="tbl-wrap"><table class="mx"><thead><tr><th rowspan="2">對口單位</th><th colspan="5" style="border-left:2px solid #dde3ea">${esc(ME)} 主導</th><th colspan="5" style="border-left:2px solid #dde3ea">對方主導（${esc(ME)} 從屬）</th><th rowspan="2" style="border-left:2px solid #dde3ea">合計</th></tr><tr>${mxHead}${mxHead}</tr></thead><tbody>${mxRows}</tbody></table></div></div>${piesCard}
      <div class="card"><h3 class="has-chk"><span>逾期待處理（${overdue.length}）</span>${expChk('overdue')}</h3>${list(overdue, i => { const d = dueOf(i); return d ? `${d}<br><span class="tag warn">逾 ${daysBetween(today, parseD(d))} 天</span>` : '<span class="tag warn">逾期回覆</span>'; }, '目前沒有逾期項目 🎉')}</div>
      <div class="card"><h3 class="has-chk"><span>90 天內預計完成（${soon.length}）</span>${expChk('soon')}</h3>${list(soon, i => `${i.expected_end}<br><span class="tag">剩 ${daysBetween(parseD(i.expected_end), today)} 天</span>`, '未來 90 天沒有預計完成項目')}</div>
    </div>`;
  const redrawPies = () => {
    const multi = pieSel().length >= 2;
    $('#pie-dir').classList.toggle('off', !multi); $$('#pie-dir input').forEach(x => { x.disabled = !multi; });
    $('#pie-grid').style.cssText = pieGridStyle(); $('#pie-grid').innerHTML = pieTiles();
  };
  $('#pie-checks')?.addEventListener('change', () => { S.pieSel = $$('#pie-checks input:checked').map(x => x.dataset.mode); redrawPies(); });
  $('#pie-dir')?.addEventListener('change', e => { if (e.target.name === 'pie-dir') { S.pieDir = e.target.value === 'col' ? 'col' : 'row'; redrawPies(); } });
  // 匯出內容勾選：各區塊的勾選框、全選／全不選、已選項數
  const syncExp = () => {
    const n = EXP_ITEMS.filter(([k]) => expOn(k)).length;
    $('#exp-count').textContent = `已選 ${n}／${EXP_ITEMS.length} 項`;
    $$('input[data-exp]', el).forEach(x => { x.checked = expOn(x.dataset.exp); });
  };
  el.onchange = e => { const x = e.target.closest && e.target.closest('input[data-exp]'); if (!x) return; S.expSel[x.dataset.exp] = x.checked; saveExpSel(); syncExp(); };
  el.onclick = e => { const b = e.target.closest && e.target.closest('[data-exp-all]'); if (!b) return; EXP_ITEMS.forEach(([k]) => { S.expSel[k] = b.dataset.expAll === '1'; }); saveExpSel(); syncExp(); };
  syncExp();
}

// ---------- ICD 列表 ----------
function viewList(el, cat) {
  const f = S.filters[cat] = S.filters[cat] || { q: '', status: '', partner: '', risk: '', overdue: false };
  const sort = S.sort[cat] = S.sort[cat] || { k: 'code', dir: 1 };
  const base = S.icds.filter(i => i.category === cat);
  const partners = [...new Set(base.map(partnerOf))].sort();
  const opt = (arr, cur) => arr.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');

  el.innerHTML = `
    <div class="toolbar">
      <label class="grow">搜尋<input id="f-q" placeholder="編碼 / 名稱 / 內容 / 備註" value="${esc(f.q)}"></label>
      <label class="f">狀態<select id="f-status"><option value="">全部</option>${opt(STATUSES, f.status)}</select></label>
      <label class="f">對口單位<select id="f-partner"><option value="">全部</option>${opt(partners, f.partner)}</select></label>
      <label class="f">風險相關<select id="f-risk"><option value="">全部</option>${opt(['Y', 'N'], f.risk)}</select></label>
      <label class="f" style="flex:0 0 auto;flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="f-over" style="width:auto" ${f.overdue ? 'checked' : ''}>僅看逾期</label>
      <span class="count" id="f-count"></span>
    </div>
    <div class="tbl-wrap"><table><thead><tr id="thead"></tr></thead><tbody id="tbody"></tbody></table></div>`;

  const cols = [['item_no', '#', 'num'], ['code', '編碼'], ['title', '名稱'], ['partner', '對口'], ['revision', '版次', 'num'], ['interface_type', '型態'], ['risk_related', '風險', 'num'], ['status', '狀態'], ['reply_status', '回覆'], ['due', '預計日'], ['latest_revision_date', '最新進版']];
  const sv = (i, k) => k === 'partner' ? partnerOf(i) : k === 'due' ? (dueOf(i) || '') : (i[k] ?? '');
  const draw = () => {
    let rows = base.filter(i => {
      if (f.status && i.status !== f.status) return false;
      if (f.partner && partnerOf(i) !== f.partner) return false;
      if (f.risk && i.risk_related !== f.risk) return false;
      if (f.overdue && !isOverdue(i)) return false;
      if (f.q) { const hay = [i.code, i.title, i.description, i.remark, i.related_submittal, i.requirement_ref].join(' ').toLowerCase(); if (!f.q.toLowerCase().split(/\s+/).every(w => hay.includes(w))) return false; }
      return true;
    });
    rows.sort((a, b) => { const x = sv(a, sort.k), y = sv(b, sort.k); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-Hant', { numeric: true })) * sort.dir; });
    S.listRows = rows;
    $('#f-count').textContent = `${rows.length} / ${base.length} 筆`;
    $('#thead').innerHTML = cols.map(([k, l, c]) => `<th class="sort ${c || ''}" data-k="${k}">${l}${sort.k === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('');
    $('#tbody').innerHTML = rows.map(i => { const [t1, t2] = splitTitle(i.title); return `<tr class="clickable" data-open="${i.id}">
      <td class="num">${i.item_no ?? ''}</td><td class="code">${esc(i.code)}</td>
      <td class="title-cell">${esc(t1)}${t2 ? `<small>${esc(t2)}</small>` : ''}</td><td>${esc(partnerOf(i))}</td><td class="num">${esc(i.revision ?? '')}</td>
      <td>${esc(i.interface_type ?? '')}</td><td class="num">${i.risk_related === 'Y' ? '<span class="tag risk">Y</span>' : esc(i.risk_related ?? '')}</td>
      <td>${badge(i.status)}${isOverdue(i) ? ' <span class="tag warn">逾期</span>' : ''}</td><td>${esc(i.reply_status ?? '')}</td>
      <td>${esc(dueOf(i) ?? '')}</td><td>${esc(i.latest_revision_date ?? '')}${i.latest_revision ? ` <span class="tag">${esc(i.latest_revision)}版</span>` : ''}</td></tr>`; }).join('') || `<tr><td colspan="${cols.length}" class="muted" style="text-align:center;padding:30px">沒有符合條件的 ICD</td></tr>`;
  };
  draw();
  $('#f-q').addEventListener('input', e => { f.q = e.target.value; draw(); });
  $('#f-status').addEventListener('change', e => { f.status = e.target.value; draw(); });
  $('#f-partner').addEventListener('change', e => { f.partner = e.target.value; draw(); });
  $('#f-risk').addEventListener('change', e => { f.risk = e.target.value; draw(); });
  $('#f-over').addEventListener('change', e => { f.overdue = e.target.checked; draw(); });
  $('#thead').addEventListener('click', e => { const th = e.target.closest('th[data-k]'); if (!th) return; const k = th.dataset.k; sort.dir = sort.k === k ? -sort.dir : 1; sort.k = k; draw(); });

  const act = $('#page-actions');
  act.innerHTML = `<button class="btn" id="btn-csv">匯出 CSV</button>${canEdit() ? '<button class="btn primary" id="btn-new">＋ 新增 ICD</button>' : ''}`;
  $('#btn-csv').onclick = () => exportCsv(S.listRows, `ICD_${cat}_${new Date().toISOString().slice(0, 10)}.csv`);
  if (canEdit()) $('#btn-new').onclick = () => openIcdForm(null, cat);
}

function exportCsv(rows, name) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [FIELDS.map(f => q(f.l)).join(',')].concat(rows.map(r => FIELDS.map(f => q(f.k === 'category' ? CATS[r.category] : r[f.k])).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

// ---------- 往來文件列表 ----------
function viewLog(el) {
  const f = S.filters.log = S.filters.log || { q: '' };
  el.innerHTML = `<div class="toolbar"><label class="grow">搜尋<input id="l-q" placeholder="ICD 編碼 / 名稱 / 文號 / 備註" value="${esc(f.q)}"></label><span class="count" id="l-count"></span></div>
  <div class="tbl-wrap"><table><thead><tr><th>日期</th><th>ICD</th><th>方向</th><th>版次</th><th>發文文號</th><th>備註</th><th>回覆日</th><th>回覆文號</th><th>回覆備註</th></tr></thead><tbody id="l-body"></tbody></table></div>`;
  const draw = () => {
    const rows = S.corr.map(c => ({ c, i: byId(c.icd_id) })).filter(x => x.i).filter(({ c, i }) => !f.q || [i.code, i.title, c.doc_ref, c.remark, c.reply_doc_ref, c.reply_remark].join(' ').toLowerCase().includes(f.q.toLowerCase()))
      .sort((a, b) => (b.c.logged_date || '').localeCompare(a.c.logged_date || ''));
    $('#l-count').textContent = `${rows.length} 筆`;
    $('#l-body').innerHTML = rows.map(({ c, i }) => `<tr class="clickable" data-open="${i.id}"><td>${esc(c.logged_date ?? '')}</td><td><span class="code">${esc(i.code)}</span><br><small class="muted">${esc(splitTitle(i.title)[0])}</small></td><td>${esc(c.direction ?? '')}</td><td>${esc(c.revision ?? '')}</td><td>${esc(c.doc_ref ?? '')}</td><td>${esc(c.remark ?? '')}</td><td>${esc(c.reply_date ?? '')}</td><td>${esc(c.reply_doc_ref ?? '')}</td><td>${esc(c.reply_remark ?? '')}</td></tr>`).join('') || '<tr><td colspan="9" class="muted" style="text-align:center;padding:30px">沒有紀錄</td></tr>';
  };
  draw(); $('#l-q').addEventListener('input', e => { f.q = e.target.value; draw(); });
}

// ---------- 使用者管理 ----------
async function viewAdmin(el) {
  el.innerHTML = '<p class="muted">載入中…</p>';
  const { data, error } = await S.sb.from('profiles').select('*').order('created_at');
  if (error) { el.innerHTML = `<p class="msg err">${esc(errMsg(error))}</p>`; return; }
  const roleOpts = cur => Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${v}</option>`).join('');
  const day = p => esc((p.created_at || '').slice(0, 10));
  el.innerHTML = `<p class="muted">新使用者完成 Email 驗證後，預設為「唯讀」，不需核準即可瀏覽所有資料；需要編輯權限的人會來聯繫你，請在此把角色改為「編輯者」。唯讀＝只能瀏覽；編輯者＝可新增/修改；管理者＝可刪除 ICD 並管理使用者；停用＝封鎖該帳號，無法讀取任何資料。角色調整後，對方重新整理頁面即生效。</p>
  <div class="card"><h3>使用者（${data.length}）</h3><div class="tbl-wrap"><table><thead><tr><th>電子郵件</th><th>註冊時間</th><th>角色</th></tr></thead><tbody>${data.map(p => `<tr><td>${esc(p.email)}</td><td>${day(p)}</td><td>
    <select data-uid="${p.id}" ${p.id === S.user.id ? 'disabled title="不可變更自己的角色"' : ''} style="max-width:160px">${roleOpts(p.role)}</select></td></tr>`).join('')}</tbody></table></div></div>`;
  el.onchange = async e => {
    const sel = e.target.closest('select[data-uid]'); if (!sel) return;
    const { error: er } = await S.sb.from('profiles').update({ role: sel.value }).eq('id', sel.dataset.uid);
    if (er) { toast('更新失敗：' + errMsg(er), true); viewAdmin(el); return; }
    toast('角色已更新');
  };
  el.onclick = null;
}

// ---------- 詳細資料 Drawer ----------
function openDrawer(id) {
  const i = byId(id); if (!i) return;
  const revs = revsOf(id), corr = corrOf(id), ed = canEdit();
  const dd = FIELDS.filter(f => !['title', 'category'].includes(f.k) && i[f.k] != null && i[f.k] !== '').map(f => `<dt>${f.l}</dt><dd>${f.k === 'status' ? badge(i.status) : esc(i[f.k])}</dd>`).join('');
  const [t1, t2] = splitTitle(i.title);
  $('#drawer').innerHTML = `
    <div class="head"><div><div class="code muted">${esc(i.code)} · ${esc(CATS[i.category])}</div><h3>${esc(t1)}</h3>${t2 ? `<div class="muted">${esc(t2)}</div>` : ''}<div style="margin-top:6px">${badge(i.status)} ${isOverdue(i) ? '<span class="tag warn">逾期</span>' : ''}</div></div>
      <div style="display:flex;gap:6px;flex-shrink:0">${ed ? '<button class="btn small" data-act="edit">編輯</button>' : ''}${isAdmin() ? '<button class="btn small danger" data-act="del">刪除</button>' : ''}<button class="btn small" data-act="close">✕</button></div></div>
    <dl class="dl">${dd}</dl>
    <div class="sec"><h4>版次紀錄（發起 / 從屬方回覆）${ed ? '<button class="btn small" data-act="add-rev">＋ 新增版次</button>' : ''}</h4>
      ${revs.length ? `<table><thead><tr><th>版次</th><th>發起日期</th><th>回覆日期</th><th>備註</th><th></th></tr></thead><tbody>${revs.map(r => `<tr><td><b>${esc(r.revision)}</b></td><td>${esc(r.issued_date ?? '')}</td><td>${esc(r.reply_date ?? '')}</td><td>${esc(r.note ?? '')}</td><td>${ed ? `<button class="btn small" data-act="edit-rev" data-id="${r.id}">編輯</button> <button class="btn small danger" data-act="del-rev" data-id="${r.id}">✕</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">尚無版次紀錄</p>'}</div>
    <div class="sec"><h4>往來文件${ed ? '<button class="btn small" data-act="add-corr">＋ 新增往來</button>' : ''}</h4>
      ${corr.length ? `<table><thead><tr><th>日期</th><th>版次</th><th>發文</th><th>回覆</th><th></th></tr></thead><tbody>${corr.map(c => `<tr><td>${esc(c.logged_date ?? '')}</td><td>${esc(c.revision ?? '')}</td><td>${esc(c.doc_ref ?? '')}${c.remark ? `<br><small class="muted">${esc(c.remark)}</small>` : ''}</td><td>${esc(c.reply_date ?? '')} ${esc(c.reply_doc_ref ?? '')}${c.reply_remark ? `<br><small class="muted">${esc(c.reply_remark)}</small>` : ''}</td><td>${ed ? `<button class="btn small" data-act="edit-corr" data-id="${c.id}">編輯</button> <button class="btn small danger" data-act="del-corr" data-id="${c.id}">✕</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">尚無往來文件紀錄</p>'}</div>
    <div class="sec"><h4>異動紀錄</h4><ul class="audit" id="audit-list"><li>載入中…</li></ul>
      <p class="muted" style="font-size:12px">最後更新：${esc((i.updated_at || '').replace('T', ' ').slice(0, 16))} ${esc(i.updated_by ?? '')}</p></div>`;
  S.openId = id; show('drawer'); show('drawer-mask');
  loadAudit(id);
}
async function loadAudit(id) {
  const { data, error } = await S.sb.from('icd_audit').select('table_name,action,actor_email,created_at,old_data,new_data').eq('icd_id', id).order('created_at', { ascending: false }).limit(20);
  const ul = $('#audit-list'); if (!ul || S.openId !== id) return;
  if (error) { ul.innerHTML = `<li>${esc(errMsg(error))}</li>`; return; }
  const T = { icds: 'ICD', icd_revisions: '版次', icd_correspondence: '往來' }, A = { INSERT: '新增', UPDATE: '修改', DELETE: '刪除' };
  const diff = r => r.action !== 'UPDATE' ? '' : Object.keys(r.new_data || {}).filter(k => !['updated_at', 'updated_by'].includes(k) && JSON.stringify(r.new_data[k]) !== JSON.stringify(r.old_data?.[k])).join('、');
  ul.innerHTML = data.length ? data.map(r => `<li>${esc(r.created_at.replace('T', ' ').slice(0, 16))} · ${esc(r.actor_email ?? '系統')} ${A[r.action]}${T[r.table_name]}${diff(r) ? `（${esc(diff(r))}）` : ''}</li>`).join('') : '<li>尚無異動紀錄</li>';
}
function closeDrawer() { show('drawer', false); show('drawer-mask', false); S.openId = null; }
$('#drawer-mask').addEventListener('click', closeDrawer);

// ---------- 編輯表單 ----------
function closeModal() { show('modal', false); show('modal-mask', false); }
$('#modal-mask').addEventListener('click', closeModal);
function openModal(html) { $('#modal').innerHTML = html; show('modal'); show('modal-mask'); }
const inputFor = (f, v) => {
  const val = v ?? '', n = `name="${f.k}"`;
  if (f.t === 'area') return `<textarea ${n}>${esc(val)}</textarea>`;
  if (f.t === 'date') return `<input type="date" ${n} value="${esc(val)}">`;
  if (f.t === 'number') return `<input type="number" ${n} value="${esc(val)}">`;
  if (f.t === 'code') return `<input ${n} list="dl-codes" value="${esc(val)}">`;
  if (f.t === 'select') return `<select ${n}>${f.blank ? '<option value=""></option>' : ''}${(typeof f.opts === 'function' ? f.opts() : f.opts).map(([k, l]) => `<option value="${esc(k)}" ${k === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<input ${n} value="${esc(val)}" ${f.req ? 'required' : ''}>`;
};
const readForm = (form, fields) => { const o = {}; fields.forEach(f => { let v = form.elements[f.k]?.value ?? ''; v = v.trim(); o[f.k] = v === '' ? null : (f.t === 'number' ? Number(v) : v); }); return o; };

function openIcdForm(id, cat) {
  const i = id ? byId(id) : { category: cat || 'ext_led', leader: ME, status: 'OPEN' };
  openModal(`<h3 style="margin-bottom:14px">${id ? '編輯 ICD · ' + esc(i.code) : '新增 ICD'}</h3>
    <datalist id="dl-codes">${codesOfProject().map(c => `<option value="${esc(c.code)}">${esc(c.name_zh ?? '')}</option>`).join('')}</datalist>
    <form id="icd-form"><div class="form">${FIELDS.map(f => `<label class="${f.full || f.t === 'area' ? 'full' : ''}">${f.l}${inputFor(f, i[f.k])}</label>`).join('')}</div>
    <div id="form-msg" class="msg err"></div><div class="form-actions"><button type="button" class="btn" data-act="close-modal">取消</button><button class="btn primary" type="submit">儲存</button></div></form>`);
  $('#icd-form').onsubmit = async e => {
    e.preventDefault();
    const payload = readForm(e.target, FIELDS);
    const q = id ? S.sb.from('icds').update(payload).eq('id', id) : S.sb.from('icds').insert({ ...payload, project_id: S.project.id });
    const { data, error } = await q.select().single();
    if (error) return setMsg('#form-msg', error.code === '23505' ? '此專案內 ICD 編碼已存在' : errMsg(error), 'err');
    const idx = S.all.findIndex(x => x.id === data.id); idx >= 0 ? S.all[idx] = data : S.all.push(data); applyProject();
    closeModal(); toast('已儲存'); route(); if (S.openId === data.id || !id) openDrawer(data.id);
  };
}

const REV_F = [{ k: 'revision', l: '版次（A/B/C/D/E/F/0/0A）', t: 'text', req: true }, { k: 'issued_date', l: '發起日期', t: 'date' }, { k: 'reply_date', l: '從屬方回覆日期', t: 'date' }, { k: 'note', l: '備註', t: 'area', full: true }];
const CORR_F = [{ k: 'logged_date', l: '日期', t: 'date' }, { k: 'direction', l: '往來方向（主導-從屬）', t: 'text' }, { k: 'revision', l: '版次', t: 'text' }, { k: 'doc_ref', l: '發文文號 / 連結', t: 'text' }, { k: 'remark', l: '備註', t: 'area', full: true }, { k: 'reply_date', l: '從屬方回覆日期', t: 'date' }, { k: 'reply_doc_ref', l: '回覆文號 / 連結', t: 'text' }, { k: 'reply_remark', l: '回覆備註', t: 'area', full: true }];
const fmtD = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return fmtD(d); };
// 依往來文件建議 ICD 狀態：0/0A 版已回覆＝SIGNED；0/0A 版送出未回覆＝WAIT SIGN；其餘版次（A~F）往來＝IN PROGRESS
function suggestStatus(cur, rev, reply) {
  if (!rev) return cur || '';
  if (['0', '0A'].includes(rev)) return reply ? 'SIGNED' : 'WAIT SIGN';
  return 'IN PROGRESS';
}
// 依全部往來文件重算 ICD 的版次/回覆欄位（newStatus 為空字串＝不變更狀態），並同步版次紀錄
async function syncIcdFromCorr(icdId, newStatus, touched) {
  const i = byId(icdId); if (!i) return;
  if (touched?.revision) { // 同步 icd_revisions
    const ex = S.revs.find(r => r.icd_id === icdId && r.revision === touched.revision);
    const pl = { issued_date: touched.logged_date, reply_date: touched.reply_date };
    const { data, error } = ex ? await S.sb.from('icd_revisions').update(pl).eq('id', ex.id).select().single()
      : await S.sb.from('icd_revisions').insert({ ...pl, icd_id: icdId, revision: touched.revision }).select().single();
    if (error) throw error;
    const k = S.revs.findIndex(r => r.id === data.id); k >= 0 ? S.revs[k] = data : S.revs.push(data);
  }
  let best = null;
  corrOf(icdId).forEach(c => { const k = REV_ORDER.indexOf(c.revision); if (k < 0) return; if (!best || k > best.k || (k === best.k && (c.logged_date || '') > (best.c.logged_date || ''))) best = { k, c }; });
  const patch = {};
  if (best) {
    const c = best.c; patch.revision = c.revision; patch.latest_revision = c.revision; patch.latest_revision_date = c.logged_date;
    patch.expected_reply_date = c.reply_date ? i.expected_reply_date : (c.logged_date ? addDays(c.logged_date, 30) : i.expected_reply_date);
    patch.reply_status = c.reply_date ? '已回覆' : (patch.expected_reply_date && parseD(patch.expected_reply_date) < today ? '逾期回覆' : '未回覆');
    if (newStatus === 'SIGNED' && !i.signed_date) patch.signed_date = c.reply_date || fmtD(today);
  }
  if (newStatus && newStatus !== i.status) patch.status = newStatus;
  if (!Object.keys(patch).length) return;
  const { data, error } = await S.sb.from('icds').update(patch).eq('id', icdId).select().single();
  if (error) throw error;
  const k = S.all.findIndex(x => x.id === icdId); if (k >= 0) S.all[k] = data; applyProject();
}

function openSubForm(kind, icdId, row) {
  const isRev = kind === 'rev', F = isRev ? REV_F : CORR_F, table = isRev ? 'icd_revisions' : 'icd_correspondence', key = isRev ? 'revs' : 'corr';
  const icd = byId(icdId);
  const statusBox = isRev ? '' : `<label class="full">更新 ICD 狀態（目前：${esc(icd.status ?? '—')}）
      <select name="new_status"><option value="">（不變更）</option>${STATUSES.map(s => `<option value="${s}">${s}</option>`).join('')}</select>
      <span class="muted" style="font-weight:400" id="status-hint"></span></label>`;
  openModal(`<h3 style="margin-bottom:14px">${row ? '編輯' : '新增'}${isRev ? '版次紀錄' : '往來文件'} · ${esc(icd.code)}</h3>
    <form id="sub-form"><div class="form">${F.map(f => `<label class="${f.full ? 'full' : ''}">${f.l}${inputFor(f, row?.[f.k])}</label>`).join('')}${statusBox}</div>
    <div id="form-msg" class="msg err"></div><div class="form-actions"><button type="button" class="btn" data-act="close-modal">取消</button><button class="btn primary" type="submit">儲存</button></div></form>`);
  const form = $('#sub-form');
  if (!isRev) {
    const sel = form.elements.new_status; let manual = false;
    const refresh = () => {
      const sug = suggestStatus(icd.status, form.elements.revision.value.trim(), form.elements.reply_date.value);
      $('#status-hint').textContent = sug && sug !== icd.status ? `建議：${sug}（依版次與回覆日判斷）。儲存後也會更新最新版次、回覆狀態與預計回覆日。` : '儲存後會依往來文件更新最新版次、回覆狀態與預計回覆日。';
      if (!manual) sel.value = sug && sug !== icd.status ? sug : '';
    };
    sel.addEventListener('change', () => { manual = true; });
    form.elements.revision.addEventListener('input', refresh); form.elements.reply_date.addEventListener('change', refresh);
    refresh();
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const payload = readForm(form, F);
    const q = row ? S.sb.from(table).update(payload).eq('id', row.id) : S.sb.from(table).insert({ ...payload, icd_id: icdId });
    const { data, error } = await q.select().single();
    if (error) return setMsg('#form-msg', errMsg(error), 'err');
    const idx = S[key].findIndex(x => x.id === data.id); idx >= 0 ? S[key][idx] = data : S[key].push(data);
    try { if (!isRev) await syncIcdFromCorr(icdId, form.elements.new_status.value, data); }
    catch (er) { toast('往來文件已儲存，但同步 ICD 狀態失敗：' + errMsg(er), true); }
    closeModal(); toast('已儲存'); route(); openDrawer(icdId);
  };
}

// ---------- 專案 ----------
function switchProject(id) {
  const p = S.projects.find(x => x.id === id); if (!p) return;
  S.project = p; try { localStorage.setItem('icd_project', id); } catch (_) { /* ignore */ }
  S.filters = {}; S.sort = {}; closeDrawer(); applyProject(); route();
}
function openProjectForm(id) {
  const p = id ? S.projects.find(x => x.id === id) : { code: '', name: '', my_code: '', description: '' };
  openModal(`<h3 style="margin-bottom:14px">${id ? '編輯專案 · ' + esc(p.code) : '新增專案'}</h3>
    <form id="proj-form"><div class="form">
      <label>專案代號<input name="code" required value="${esc(p.code)}" placeholder="例如 YT02"></label>
      <label>本標在 ICD 編碼中的代號<input name="my_code" required value="${esc(p.my_code)}" placeholder="例如 YT2（用來判斷主導/從屬方向）"></label>
      <label class="full">專案名稱<input name="name" required value="${esc(p.name)}"></label>
      <label class="full">說明<textarea name="description">${esc(p.description ?? '')}</textarea></label>
    </div><div id="form-msg" class="msg err"></div>
    <div class="form-actions">${id && isAdmin() ? '<button type="button" class="btn danger" data-act="del-project" style="margin-right:auto">刪除專案</button>' : ''}<button type="button" class="btn" data-act="close-modal">取消</button><button class="btn primary" type="submit">儲存</button></div></form>`);
  $('#proj-form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements, payload = { code: f.code.value.trim(), my_code: f.my_code.value.trim(), name: f.name.value.trim(), description: f.description.value.trim() || null };
    const q = id ? S.sb.from('projects').update(payload).eq('id', id) : S.sb.from('projects').insert({ ...payload, created_by: S.profile.email });
    const { data, error } = await q.select().single();
    if (error) return setMsg('#form-msg', error.code === '23505' ? '專案代號已存在' : errMsg(error), 'err');
    const idx = S.projects.findIndex(x => x.id === data.id); idx >= 0 ? S.projects[idx] = data : S.projects.push(data);
    closeModal(); toast(id ? '專案已更新' : '專案已建立'); switchProject(data.id);
  };
}
$('#project-select').addEventListener('change', e => switchProject(e.target.value));
$('#btn-proj-new').addEventListener('click', () => openProjectForm(null));
$('#btn-proj-edit').addEventListener('click', () => S.project && openProjectForm(S.project.id));

// ---------- 全域事件委派 ----------
document.addEventListener('click', async e => {
  const open = e.target.closest('[data-open]');
  if (open && !e.target.closest('button,a')) return openDrawer(open.dataset.open);
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, id = S.openId, rid = b.dataset.id;
  if (act === 'close') return closeDrawer();
  if (act === 'close-modal') return closeModal();
  if (!canEdit()) return;
  if (act === 'del-project' && isAdmin()) {
    const p = S.project; const typed = prompt(`將刪除專案「${p.code}」及其所有 ICD、版次與往來紀錄，無法復原。\n請輸入專案代號 ${p.code} 以確認：`);
    if (typed !== p.code) return;
    const { error } = await S.sb.from('projects').delete().eq('id', p.id);
    if (error) return toast('刪除失敗：' + errMsg(error), true);
    S.projects = S.projects.filter(x => x.id !== p.id); const delIds = new Set(S.all.filter(i => i.project_id === p.id).map(i => i.id));
    S.all = S.all.filter(i => i.project_id !== p.id); S.revs = S.revs.filter(r => !delIds.has(r.icd_id)); S.corr = S.corr.filter(r => !delIds.has(r.icd_id));
    S.project = S.projects[0] || null; closeModal(); toast('專案已刪除'); applyProject(); route(); return;
  }
  if (act === 'edit') return openIcdForm(id);
  if (act === 'add-rev') return openSubForm('rev', id, null);
  if (act === 'edit-rev') return openSubForm('rev', id, S.revs.find(r => r.id === rid));
  if (act === 'add-corr') return openSubForm('corr', id, null);
  if (act === 'edit-corr') return openSubForm('corr', id, S.corr.find(r => r.id === rid));
  if (act === 'del-rev' || act === 'del-corr') {
    if (!confirm('確定刪除此筆紀錄？')) return;
    const rev = act === 'del-rev', { error } = await S.sb.from(rev ? 'icd_revisions' : 'icd_correspondence').delete().eq('id', rid);
    if (error) return toast('刪除失敗：' + errMsg(error), true);
    S[rev ? 'revs' : 'corr'] = S[rev ? 'revs' : 'corr'].filter(r => r.id !== rid);
    if (!rev) { try { await syncIcdFromCorr(id, '', null); } catch (er) { toast('同步 ICD 失敗：' + errMsg(er), true); } }
    toast('已刪除'); route(); return openDrawer(id);
  }
  if (act === 'del' && isAdmin()) {
    const i = byId(id); if (!confirm(`確定刪除 ${i.code}？其版次與往來紀錄也會一併刪除，且無法復原。`)) return;
    const { error } = await S.sb.from('icds').delete().eq('id', id);
    if (error) return toast('刪除失敗：' + errMsg(error), true);
    S.all = S.all.filter(x => x.id !== id); applyProject(); S.revs = S.revs.filter(r => r.icd_id !== id); S.corr = S.corr.filter(r => r.icd_id !== id);
    closeDrawer(); toast('已刪除'); route();
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); closeDrawer(); } });

boot();
})();
