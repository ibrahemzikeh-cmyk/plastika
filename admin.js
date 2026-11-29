// Store admin: partners sign in and manage what the store shows. Products are the same records the accounting app uses,
// so every change here reaches the app on its next sync, and the other way round.
const API = {
  url: 'https://urrnczuenavufxrqypum.supabase.co',
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVycm5jenVlbmF2dWZ4cnF5cHVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQyNTUyNzksImV4cCI6MjEwOTgzMTI3OX0.ceN997ahd4H78jPULloaWmHr8EVO2kYrWCat160M330'
};
// Local testing only: ?api=<test server> on localhost.
try { const dev = new URLSearchParams(location.search).get('api'); if (dev && location.hostname === 'localhost') { API.url = dev; API.key = 'dev'; } } catch (e) { /* ignore */ }

const $ = (s, r = document) => r.querySelector(s);
const dlg = $('#dlg');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => (+n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const r2 = n => Math.round(((+n || 0) + Number.EPSILON * Math.sign(+n || 0)) * 100) / 100;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); };

// The same lists as the accounting app, so a product edited here opens there unchanged.
const CATS = ['منتج جاهز', 'قطعة', 'تصميم', 'طابعة 3D', 'فيلامنت', 'إكسسوار', 'خدمة طباعة'];
const UNITS = ['قطعة', 'كغ', 'غرام', 'بكرة', 'ساعة', 'متر'];
const STORE_DEFAULTS = { title: 'حوّل أفكارك لواقع', subtitle: 'قطع ومجسمات مطبوعة بالطباعة ثلاثية الأبعاد، طابعات وفيلامنت بجميع الألوان.', tags: ['الدفع عند الاستلام', 'طلب عبر واتساب', 'طباعة حسب الطلب'], notice: '', phone: '' };

// ---------- sign-in ----------
const SESSION = 'plastika-admin';
let s = (() => { try { return JSON.parse(localStorage.getItem(SESSION)) || {}; } catch (e) { return {}; } })();
const keep = () => { try { localStorage.setItem(SESSION, JSON.stringify(s)); } catch (e) { /* private mode */ } };
const signedIn = () => !!s.refresh;

async function auth(body, grant) {
  let r;
  try { r = await fetch(`${API.url}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: API.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch (e) { throw new Error('ما في اتصال بالإنترنت'); }
  if (!r.ok) {
    if (grant === 'password') throw new Error('البريد أو كلمة المرور غلط');
    if (r.status < 500) { s = {}; keep(); render(); throw new Error('انتهت جلسة الدخول، سجّل الدخول من جديد'); }
    throw new Error('الخادم مو عم يرد، جرّب بعد شوي');
  }
  const j = await r.json();
  s = { ...s, access: j.access_token, refresh: j.refresh_token, expires: Date.now() + j.expires_in * 1000 };
  keep();
}
async function token() { if (Date.now() > (s.expires || 0) - 60000) await auth({ refresh_token: s.refresh }, 'refresh_token'); return s.access; }
async function api(path, opts = {}, retried = false) {
  const t = await token();
  let r;
  try { r = await fetch(API.url + path, { ...opts, headers: { apikey: API.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...(opts.headers || {}) } }); }
  catch (e) { throw new Error('ما في اتصال بالإنترنت، ما انحفظ شي'); }
  if (r.status === 401 && !retried) { s.expires = 0; return api(path, opts, true); }
  if (r.status === 401 || r.status === 403) throw new Error('هاد البريد مو مضاف لأعضاء الشركة');
  if (!r.ok) throw new Error('خطأ من الخادم (' + r.status + ')');
  return r.status === 204 || r.status === 201 ? null : r.json();
}

// ---------- data ----------
const ver = {}; // key -> version on the server, so every save is newer than what it replaces
let db = { products: [], rates: [], settings: {}, store: { ...STORE_DEFAULTS }, stock: {} };
let orders = null;
const ui = { tab: 'products', q: '', filter: 'all', ofilter: 'new', loading: false, error: '' };

async function rows(prefix) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const page = await api(`/rest/v1/records?select=key,data,client_updated&key=like.${encodeURIComponent(prefix)}*&order=key.asc&limit=1000&offset=${off}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
async function load() {
  ui.loading = true; ui.error = ''; render();
  try {
    const [ps, rs, one] = await Promise.all([rows('products:'), rows('rates:'), api('/rest/v1/records?select=key,data,client_updated&key=in.(settings:main,store:settings,store:stock)')]);
    [...ps, ...rs, ...one].forEach(r => (ver[r.key] = +r.client_updated));
    const get = k => (one.find(r => r.key === k) || {}).data;
    db = {
      products: ps.map(r => r.data).filter(p => p && !p.deleted),
      rates: rs.map(r => r.data).filter(x => x && !x.deleted && +x.rate > 0),
      settings: get('settings:main') || {},
      store: { ...STORE_DEFAULTS, ...(get('store:settings') || {}) },
      stock: get('store:stock') || {}
    };
  } catch (e) { ui.error = e.message; }
  ui.loading = false; render();
}
// Saves one record; refused when someone saved a newer copy in the meantime.
async function put(key, data) {
  const v = Math.max(Date.now(), (ver[key] || 0) + 1, (+data.updatedAt || 0) + 1);
  const rec = { ...data, updatedAt: v };
  await api('/rest/v1/rpc/push_records', { method: 'POST', body: JSON.stringify({ items: [{ key, data: rec, client_updated: v }] }) });
  const [back] = await api(`/rest/v1/records?select=client_updated&key=eq.${encodeURIComponent(key)}`);
  if (!back || +back.client_updated !== v) throw new Error('في تعديل أحدث من جهاز تاني، حدّث الصفحة وجرّب مرة تانية');
  ver[key] = v;
  return rec;
}
const rate = () => { const t = today(); let f = null; [...db.rates].sort((a, b) => a.date.localeCompare(b.date)).forEach(r => { if (r.date <= t) f = r; }); return f ? +f.rate : db.rates.length ? +db.rates[0].rate : 0; };
const step = () => +db.settings.roundStep || 10;
const lira = () => db.settings.currency2 || 'ل.س';
const usd = () => db.settings.currency || '$';
const toSyp = v => (rate() ? Math.round(v * rate() / step()) * step() : null);
const sypTxt = v => { const x = toSyp(v); return x == null ? '' : `${num(x)} ${lira()}`; };
const photos = p => [...new Set([p.image, ...(Array.isArray(p.images) ? p.images : [])].filter(Boolean))];

// ---------- views ----------
const I = {
  box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/></svg>',
  cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2.2l2.2 11.2a1.5 1.5 0 001.5 1.2h8.6a1.5 1.5 0 001.5-1.1L21 8H6.1"/><circle cx="9.5" cy="20" r="1.2"/><circle cx="17.5" cy="20" r="1.2"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1-2 3.4-.2-.1a1.7 1.7 0 00-2 .4 1.7 1.7 0 00-.6 1.3H11a1.7 1.7 0 00-.6-1.3 1.7 1.7 0 00-2-.4l-.2.1-2-3.4.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1V10a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.9l-.1-.1 2-3.4.2.1a1.7 1.7 0 002-.4A1.7 1.7 0 0011 2h4a1.7 1.7 0 00.6 1.3 1.7 1.7 0 002 .4l.2-.1 2 3.4-.1.1a1.7 1.7 0 00-.3 1.9 1.7 1.7 0 001.5 1v4a1.7 1.7 0 00-1.5 1z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  photo: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
  tag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  ext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 17l-5-5 5-5M5 12h11"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
  money: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/></svg>',
  store: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9l1.5-5h13L20 9M4 9h16v11H4zM4 9a2.7 2.7 0 005.3 0 2.7 2.7 0 005.4 0A2.7 2.7 0 0020 9M10 20v-5h4v5"/></svg>',
  chart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3"/></svg>'
};
const TABS = [['products', 'المنتجات', 'box'], ['orders', 'الطلبات', 'cart'], ['visitors', 'الزوار', 'chart'], ['store', 'إعدادات المتجر', 'gear']];
const newOrders = () => (orders || []).filter(o => o.status === 'new').length;
const brand = `<a class="brand" href="admin.html"><img src="icon-192.png" alt="شعار بلاستيكة" width="40" height="40"><span><b>بلاستيكة</b><small>ADMIN</small></span></a>`;
function render() {
  const inn = signedIn(), n = newOrders();
  const dot = k => (k === 'orders' && n ? `<span class="dot num">${n}</span>` : '');
  $('#side').innerHTML = inn ? `${brand}${TABS.map(([k, t, i]) => `<button class="nav ${ui.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${I[i]}${t}${dot(k)}</button>`).join('')}
    <div class="side-foot"><a class="nav" href="./" target="_blank" rel="noopener">${I.ext}فتح المتجر</a><button class="nav" data-act="logout">${I.out}تسجيل الخروج</button>
    <div class="who"><i>${esc((s.email || '?')[0].toUpperCase())}</i><span class="num">${esc(s.email || '')}</span></div></div>` : '';
  $('#mtop').innerHTML = `${brand}${inn ? `<a class="icon-btn" href="./" target="_blank" rel="noopener" aria-label="فتح المتجر">${I.ext}</a>` : ''}`;
  $('#btab').hidden = !inn;
  $('#btab').innerHTML = TABS.map(([k, t, i]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${I[i]}${t.replace('إعدادات المتجر', 'الإعدادات')}${dot(k)}</button>`).join('');
  $('#view').innerHTML = !inn ? loginView() : ui.loading && !db.products.length ? '<div class="state">جاري التحميل...</div>' : ui.error ? `<div class="state"><p>${esc(ui.error)}</p><button class="btn pri" data-act="reload">إعادة المحاولة</button></div>` : V[ui.tab]();
}

function loginView() {
  return `<div class="login-w"><div class="login"><img src="icon-192.png" alt=""><h1>إدارة المتجر</h1><p class="hint">سجّل الدخول بنفس بريد وكلمة مرور برنامج الحسابات.</p>
  <form id="loginf"><label class="f">البريد الإلكتروني<input name="email" type="email" dir="ltr" autocomplete="username" required></label>
  <label class="f">كلمة المرور<input name="password" type="password" dir="ltr" autocomplete="current-password" required></label>
  <p class="err" id="lerr"></p><button class="btn pri block lg" id="lbtn">تسجيل الدخول</button></form></div></div>`;
}

const FILTERS = { all: () => true, in: p => p.inStore, out: p => !p.inStore, nophoto: p => !photos(p).length, noprice: p => !(+p.retail > 0) };
const V = {
  products() {
    const q = ui.q.trim().toLowerCase(), P = db.products;
    const shown = P.filter(FILTERS.in).length, noPh = P.filter(FILTERS.nophoto).length, noPr = P.filter(FILTERS.noprice).length;
    const list = P.filter(p => (FILTERS[ui.filter] || FILTERS.all)(p) && (!q || (p.name + ' ' + (p.category || '')).toLowerCase().includes(q)))
      .sort((a, b) => (b.inStore ? 1 : 0) - (a.inStore ? 1 : 0) || (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || a.name.localeCompare(b.name, 'ar'));
    const stat = (f, cls, icon, val, label) => `<button class="stat ${cls} ${ui.filter === f ? 'on' : ''}" data-act="filter" data-f="${f}"><span>${icon}</span><div><b class="num">${val}</b><small>${label}</small></div></button>`;
    return `<div class="ph"><div><h1>المنتجات</h1><p>كل اللي بتعدّله هون بيطلع بالمتجر وببرنامج الحسابات.</p></div><button class="btn pri" data-act="edit">${I.plus}منتج جديد</button></div>
    <div class="stats">${stat('in', 'good', I.eye, `${shown}<small> / ${P.length}</small>`, 'ظاهر بالمتجر')}${stat('nophoto', noPh ? 'warn' : '', I.photo, noPh, 'بدها صور')}${stat('noprice', noPr ? 'warn' : '', I.tag, noPr, 'بلا سعر')}
    <button class="stat ${newOrders() ? 'warn' : ''}" data-act="tab" data-t="orders"><span>${I.cart}</span><div><b class="num">${newOrders()}</b><small>طلبات جديدة</small></div></button></div>
    ${rate() ? '' : `<div class="notice">${I.info}<span>ما في سعر صرف، فالأسعار بالمتجر رح تطلع بالدولار. <a data-act="tab" data-t="store">حطه من الإعدادات</a></span></div>`}
    <div class="bar2"><label class="search">${I.search}<input id="aq" type="search" placeholder="ابحث عن منتج..." value="${esc(ui.q)}" aria-label="بحث"></label>
    <div class="seg">${[['all', 'الكل'], ['in', 'ظاهر'], ['out', 'مخفي'], ['nophoto', 'بلا صور'], ['noprice', 'بلا سعر']].map(([k, t]) => `<button class="${ui.filter === k ? 'on' : ''}" data-act="filter" data-f="${k}">${t}</button>`).join('')}</div></div>
    <div class="pgrid">${list.map(p => { const ph = photos(p), st = db.stock[p.id];
      return `<article class="pcard ${p.inStore ? '' : 'off'}">
      <button class="pimg" data-act="edit" data-id="${esc(p.id)}" aria-label="تعديل ${esc(p.name)}">${ph[0] ? `<img src="${esc(ph[0])}" alt="" loading="lazy">` : `<span class="noimg">${I.photo}بلا صورة</span>`}
      <span class="badges"><span>${p.track !== false && st != null ? `<span class="badge ${st > 0 ? '' : 'order'}">المخزون <span class="num">${num(st)}</span></span>` : ''}</span>${p.featured ? '<span class="badge star">مميز</span>' : ''}</span>
      ${ph.length > 1 ? `<span class="cnt">${I.photo}<span class="num">${ph.length}</span></span>` : ''}</button>
      <button class="pbody" data-act="edit" data-id="${esc(p.id)}"><small>${esc(p.category || '')}</small><b>${esc(p.name)}</b>
      <span class="pp num">${+p.retail > 0 ? `${rate() ? esc(sypTxt(+p.retail)) : `${num(p.retail)} ${esc(usd())}`}${rate() ? `<small>${num(p.retail)} ${esc(usd())}</small>` : ''}` : '<span class="tag warn">بلا سعر</span>'}</span></button>
      ${ph.length ? '' : '<div class="warns"><span class="tag warn">بدها صورة</span></div>'}
      <div class="pfoot"><button class="sw ${p.inStore ? 'on' : ''}" data-act="toggle" data-id="${esc(p.id)}" aria-pressed="${!!p.inStore}"><span></span>${p.inStore ? 'ظاهر' : 'مخفي'}</button>
      <button class="editb" data-act="edit" data-id="${esc(p.id)}" aria-label="تعديل">${I.edit}</button></div></article>`; }).join('') || '<div class="state">ما في منتجات هون</div>'}</div>`;
  },

  orders() {
    if (!orders) { loadOrders(); return '<div class="state">جاري تحميل الطلبات...</div>'; }
    const st = { new: ['جديد', 'star'], done: ['تمّ', ''], cancelled: ['ملغي', 'order'] };
    const list = orders.filter(o => ui.ofilter !== 'new' || o.status === 'new');
    return `<div class="ph"><div><h1>الطلبات</h1><p>لتحويل طلب لفاتورة افتحه من «طلبات المتجر» ببرنامج الحسابات.</p></div><button class="btn" data-act="ordersRefresh">تحديث</button></div>
    <div class="bar2"><div class="seg"><button class="${ui.ofilter === 'new' ? 'on' : ''}" data-act="ofilter" data-f="new">الجديدة <span class="num">(${newOrders()})</span></button><button class="${ui.ofilter !== 'new' ? 'on' : ''}" data-act="ofilter" data-f="all">الكل <span class="num">(${orders.length})</span></button></div></div>
    <div class="olist">${list.map(o => { const S = st[o.status] || st.new;
      return `<div class="ocard ${esc(o.status)}"><div class="ohead"><div><b>${esc(o.name)}</b> <span class="badge ${S[1]}">${S[0]}</span></div><span class="tot num">${o.total_syp ? `${num(o.total_syp)} ${esc(lira())}` : `${num(o.total_usd)} ${esc(usd())}`}</span></div>
      <div class="ometa"><span class="num">${esc(o.phone)}</span><span class="num">${esc(new Date(o.created_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}</span>${o.address ? `<span>${esc(o.address)}</span>` : ''}</div>
      <div class="oitems">${(o.items || []).map(i => `<div><span>${esc(i.name)}</span><span class="num">× ${num(i.qty)}</span></div>`).join('')}</div>
      ${o.note ? `<p class="onote">ملاحظة: ${esc(o.note)}</p>` : ''}
      <div class="btns"><a class="btn wa" href="https://wa.me/${waNum(o.phone)}" target="_blank" rel="noopener">واتساب الزبون</a>${o.status === 'new' ? `<button class="btn" data-act="orderStatus" data-s="done" data-id="${esc(o.id)}">تمّ</button><button class="btn danger" data-act="orderStatus" data-s="cancelled" data-id="${esc(o.id)}">إلغاء</button>` : `<button class="btn" data-act="orderStatus" data-s="new" data-id="${esc(o.id)}">إرجاع لجديد</button>`}</div></div>`; }).join('') || `<div class="state">${ui.ofilter === 'new' ? 'ما في طلبات جديدة' : 'ما في طلبات لسا'}</div>`}</div>`;
  },

  visitors() {
    if (!stats) { loadStats(); return '<div class="state">جاري تحميل الإحصائيات...</div>'; }
    const head = `<div class="ph"><div><h1>الزوار</h1><p>مين عم يفوت على المتجر وشو عم يتفرج.</p></div><button class="btn" data-act="statsRefresh">تحديث</button></div>`;
    if (stats.missing) return head + `<div class="notice">${I.info}<span>عدّاد الزوار لسا مو مشغّل. شغّل ملف <b>store-stats.sql</b> مرة وحدة بـSupabase، وبعدين الزوار بيبلّشوا ينعدّوا من أول زيارة.</span></div>`;
    if (stats.error) return head + `<div class="state"><p>${esc(stats.error)}</p><button class="btn pri" data-act="statsRefresh">إعادة المحاولة</button></div>`;
    const S = stats, card = (icon, val, label, cls = '') => `<div class="stat ${cls}"><span>${icon}</span><div><b class="num">${num(val)}</b><small>${label}</small></div></div>`;
    const pname = id => (db.products.find(p => p.id === id) || {}).name || 'منتج محذوف';
    const maxP = Math.max(1, ...S.products.map(x => x.n)), maxR = Math.max(1, ...refsMerged(S.refs).map(x => x.n));
    const bars = (list, label, max) => list.map(x => `<div class="hbar"><span class="hl">${esc(label(x))}</span><span class="ht"><i style="width:${Math.max(4, x.n / max * 100)}%"></i></span><b class="num">${num(x.n)}</b></div>`).join('');
    return head + `<div class="stats">${card(I.eye, S.today, 'زوار اليوم', 'good')}${card(I.users, S.week, 'آخر 7 أيام')}${card(I.users, S.month, 'آخر 30 يوم')}${card(I.box, S.views, 'مشاهدة منتجات (30 يوم)')}</div>
    <div class="panel"><h2>${I.chart}الزوار يوم بيوم</h2><p class="hint">آخر 14 يوم · كل زائر بينعدّ مرة باليوم</p>${dayChart(S.days)}<p class="readout" id="readout">مرّق أو اضغط على أي يوم لتشوف رقمه</p></div>
    <div class="cols"><div class="panel"><h2>${I.box}أكتر المنتجات مشاهدة</h2><p class="hint">آخر 30 يوم</p>${S.products.length ? bars(S.products, x => pname(x.id), maxP) : '<p class="hint">لسا ما حدا فتح منتج</p>'}</div>
    <div class="panel"><h2>${I.ext}من وين إجوا الزوار</h2><p class="hint">آخر 30 يوم</p>${S.refs.length ? bars(refsMerged(S.refs), x => x.name, maxR) : '<p class="hint">لسا ما في زوار</p>'}</div></div>
    <p class="hint">من أول ما انشغّل العداد: <b class="num">${num(S.total)}</b> زائر. ما منحفظ أي معلومة شخصية عن الزوار.</p>`;
  },

  store() {
    const S = db.store, r = rate(), last = [...db.rates].sort((a, b) => b.date.localeCompare(a.date))[0];
    return `<div class="ph"><div><h1>إعدادات المتجر</h1><p>سعر الصرف ونصوص واجهة المتجر.</p></div></div>
    <div class="cols"><div>
    <form id="ratef" class="panel"><h2>${I.money}سعر الصرف</h2><p class="hint">نفس سعر برنامج الحسابات، وبيتحدث هونيك كمان.</p>
    ${last ? `<div class="rate-big"><b class="num">${num(last.rate)}</b><span>${esc(lira())} لكل 1 ${esc(usd())} · <span class="num">${esc(last.date)}</span></span></div>` : ''}
    <div class="row2"><label class="f">سعر اليوم<input name="rate" type="number" lang="en" step="any" inputmode="decimal" value="${r || ''}" dir="ltr"></label><button class="btn pri">حفظ السعر</button></div></form>
    <form id="storef" class="panel"><h2>${I.store}واجهة المتجر</h2><p class="hint">الشي اللي بيشوفه الزبون أول ما يفتح المتجر.</p>
    <label class="f">العنوان الكبير<input name="title" maxlength="80" value="${esc(S.title)}"></label>
    <label class="f">الجملة تحت العنوان<textarea name="subtitle" maxlength="300">${esc(S.subtitle)}</textarea></label>
    <label class="f">الميزات (كل وحدة بسطر، أحسن شي 4)<textarea name="tags" maxlength="400">${esc((S.tags || []).join('\n'))}</textarea></label>
    <label class="f">إعلان بأعلى المتجر (اختياري)<input name="notice" maxlength="160" placeholder="متل: خصم 10% لآخر الشهر" value="${esc(S.notice)}"></label>
    <label class="f">رقم واتساب الطلبات<input name="phone" type="tel" dir="ltr" maxlength="20" placeholder="${esc(db.settings.phone || '0992246408')}" value="${esc(S.phone)}"></label>
    <p class="hint">إذا تركت الرقم فاضي بيستعمل رقم الشركة من برنامج الحسابات.</p>
    <button class="btn pri block">حفظ التغييرات</button></form></div>
    <div class="sticky"><div class="panel"><p class="pv-cap">${I.eye}هيك بتطلع بالمتجر</p><div class="prev" id="prev">${previewHtml(S)}</div></div></div></div>`;
  }
};
function previewHtml(S) {
  const tags = (Array.isArray(S.tags) ? S.tags : String(S.tags || '').split('\n')).map(t => t.trim()).filter(Boolean).slice(0, 4);
  return `${S.notice ? `<div class="pv-notice">${esc(S.notice)}</div>` : ''}<div class="pv-hero"><span class="eyebrow">PLASTIKA · 3D PRINTING</span><h3>${esc(S.title || STORE_DEFAULTS.title)}</h3><p>${esc(S.subtitle || STORE_DEFAULTS.subtitle)}</p><div class="pv-tags">${(tags.length ? tags : STORE_DEFAULTS.tags).map(t => `<span>${esc(t)}</span>`).join('')}</div></div>`;
}
const waNum = p => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('963') ? d : d.startsWith('0') ? '963' + d.slice(1) : d; };

// ---------- product editor ----------
let ed = null; // the product open in the editor: { id, images, uploading }
const opt = (name, title, sub, on) => `<label class="opt"><span><b>${title}</b><small>${sub}</small></span><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span class="sw"><span></span></span></label>`;
function edit(id) {
  const p = id ? db.products.find(x => x.id === id) : null;
  ed = { id: p ? p.id : '', images: p ? photos(p) : [], uploading: 0 };
  const sel = (list, v) => list.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('');
  dlg.innerHTML = `<form id="pf" novalidate><div class="dh"><h2>${p ? 'تعديل منتج' : 'منتج جديد'}</h2><button type="button" class="x" data-act="close" aria-label="إغلاق">×</button></div><div class="db">
  <div class="sec"><h3>${I.info}المعلومات</h3>
  <label class="f">اسم المنتج<input name="name" required maxlength="120" value="${esc(p ? p.name : '')}"></label>
  <div class="g2"><label class="f">التصنيف<select name="category">${sel(CATS, p ? p.category : CATS[0])}</select></label><label class="f">الوحدة<select name="unit">${sel(UNITS, p ? p.unit : UNITS[0])}</select></label></div>
  <label class="f">الوصف بالمتجر (اختياري)<textarea name="storeDesc" maxlength="800" placeholder="الخامة، القياس، الألوان المتوفرة...">${esc(p ? p.storeDesc : '')}</textarea></label></div>
  <div class="sec"><h3>${I.tag}السعر</h3>
  <div class="g3"><label class="f">العملة<select name="cur"><option value="usd">دولار ${esc(usd())}</option>${rate() ? `<option value="syp">ليرة ${esc(lira())}</option>` : ''}</select></label>
  <label class="f">سعر المفرق<input name="retail" type="number" lang="en" step="any" min="0" inputmode="decimal" dir="ltr" value="${p ? r2(p.retail) : ''}"></label>
  <label class="f">سعر الجملة<input name="wholesale" type="number" lang="en" step="any" min="0" inputmode="decimal" dir="ltr" value="${p ? r2(p.wholesale) : ''}"></label></div>
  <p class="pprev" id="pprev"></p></div>
  <div class="sec"><h3>${I.photo}الصور <small class="hint">· أول صورة هي الرئيسية</small></h3>
  <div class="photos" id="photos"></div>
  <label class="drop" id="drop">${I.upload}<b>اضغط لتختار صور</b><span>أو اسحبهن لهون · فيك تختار كذا صورة سوا</span><input type="file" id="pfiles" accept="image/*" multiple hidden></label></div>
  <div class="sec"><h3>${I.eye}الظهور</h3>
  ${opt('inStore', 'يظهر بالمتجر', 'الزباين بيشوفوه وبيقدروا يطلبوه', !p || p.inStore)}
  ${opt('featured', 'منتج مميز', 'بيطلع أول شي وبشريط المميزة', p && p.featured)}
  ${opt('track', 'إلو مخزون', 'ألغيه للطباعة حسب الطلب والخدمات', !p || p.track !== false)}
  ${p ? '' : '<p class="hint">المخزون والتكلفة بتنسجل من برنامج الحسابات (مشتريات أو طباعة/إنتاج).</p>'}</div>
  <p class="err" id="perr"></p></div>
  <div class="df"><button class="btn pri" id="psave">حفظ</button><button type="button" class="btn" data-act="close">إلغاء</button></div></form>`;
  if (!dlg.open) dlg.showModal();
  drawPhotos(); preview();
}
function drawPhotos() {
  $('#photos').innerHTML = ed.images.map((u, i) => `<div class="phi ${i ? '' : 'main'}"><img src="${esc(u)}" alt="">${i === 0 ? '<span class="tag">الرئيسية</span>' : `<button type="button" class="mk" data-act="mainPhoto" data-i="${i}">خليها رئيسية</button>`}<button type="button" class="rm" data-act="rmPhoto" data-i="${i}" aria-label="حذف الصورة">×</button></div>`).join('')
    + Array.from({ length: ed.uploading }, () => '<div class="phi busy">جاري الرفع...</div>').join('');
}
function preview() {
  const f = $('#pf');
  if (!f) return;
  const sy = f.cur.value === 'syp', el = f.retail, v = +el.value || 0;
  if (sy && el.dataset.syp && +el.dataset.syp === v) return ($('#pprev').textContent = `يعني ${num(el.dataset.usd)} ${usd()}`);
  $('#pprev').textContent = !v ? '' : sy ? `يعني ${num(r2(v / rate()))} ${usd()} (السعر بينحفظ بالدولار وبيتحول على سعر الصرف)` : rate() ? `بيطلع بالمتجر ${sypTxt(v)}` : '';
}
// Opens any photo the browser can show; some phones' formats only open through an <img>.
async function decode(file) {
  try { return await createImageBitmap(file); } catch (e) { /* try an <img> below */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    return img;
  } catch (e) { throw new Error(`ما قدرنا نفتح «${file.name}». جرّب صورة JPG أو PNG`); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
// Shrinks a photo to at most 1200px and uploads it to the public product photos.
async function upload(file) {
  const bmp = await decode(file);
  const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
  const k = Math.min(1, 1200 / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); // transparent PNGs get a white background, not black
  ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('ما قدرنا نجهّز الصورة، جرّب صورة أصغر');
  const name = `p-${uid()}.jpg`, t = await token();
  let r;
  // A plain upload (no overwrite): overwriting needs extra permissions the partners' accounts don't have.
  try { r = await fetch(`${API.url}/storage/v1/object/product-images/${name}`, { method: 'POST', headers: { apikey: API.key, Authorization: 'Bearer ' + t, 'Content-Type': 'image/jpeg' }, body: blob }); }
  catch (e) { throw new Error('ما في اتصال، ما انرفعت الصورة'); }
  if (!r.ok) {
    const why = await r.text().catch(() => '');
    if (/row-level security|Unauthorized/i.test(why)) throw new Error('حسابك ما إلو صلاحية يرفع صور، تأكد إنك داخل بنفس بريد برنامج الحسابات');
    if (/bucket not found/i.test(why)) throw new Error('مكان الصور مو مجهز بقاعدة البيانات (store-setup.sql)');
    if (r.status === 413 || /too large|size/i.test(why)) throw new Error('الصورة كبيرة كتير');
    throw new Error(`ما انرفعت الصورة (${r.status}) ${why.slice(0, 120)}`);
  }
  return `${API.url}/storage/v1/object/public/product-images/${name}`;
}
async function addPhotos(files) {
  const job = ed;
  for (const file of files) {
    job.uploading++; drawPhotos();
    try { const u = await upload(file); job.images.push(u); }
    catch (e) { toast(e.message || 'ما انرفعت الصورة'); }
    job.uploading--;
    if (ed === job && $('#photos')) drawPhotos();
  }
}
async function saveProduct(f) {
  const err = m => { $('#perr').textContent = m; $('#perr').scrollIntoView({ block: 'nearest' }); };
  const name = f.name.value.trim(), sy = f.cur.value === 'syp';
  if (!name) return err('اكتب اسم المنتج');
  if (db.products.some(p => p.name === name && p.id !== ed.id)) return err('في منتج تاني بنفس الاسم');
  const conv = el => { const v = +el.value || 0; return !sy ? r2(v) : el.dataset.syp && +el.dataset.syp === v ? +el.dataset.usd : r2(v / rate()); };
  const retail = conv(f.retail), wholesale = conv(f.wholesale);
  if (retail < 0 || wholesale < 0) return err('السعر ما بيصير بالسالب');
  if (f.inStore.checked && !(retail > 0)) return err('حط سعر للمنتج قبل ما تظهّره بالمتجر');
  if (ed.uploading) return err('استنى لتخلص الصور رفع');
  const old = ed.id ? db.products.find(p => p.id === ed.id) : null, now = Date.now();
  const base = old || { id: uid(), createdAt: now, sku: '', cost: 0, stock: 0, minStock: 0 };
  const rec = { ...base, name, category: f.category.value, unit: f.unit.value, retail, wholesale, storeDesc: f.storeDesc.value.trim(),
    inStore: f.inStore.checked, featured: f.featured.checked, track: f.track.checked, images: ed.images, image: ed.images[0] || '' };
  const btn = $('#psave'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
  try {
    const saved = await put('products:' + rec.id, rec);
    if (old) Object.assign(old, saved); else db.products.push(saved);
    dlg.close(); render(); toast('انحفظ المنتج');
  } catch (e) { err(e.message); btn.disabled = false; btn.textContent = 'حفظ'; }
}

// ---------- visitors ----------
let stats = null;
async function loadStats() {
  if (loadStats.busy) return;
  loadStats.busy = true;
  try { stats = await api('/rest/v1/rpc/store_stats', { method: 'POST', body: '{}' }); if (!stats) stats = { error: 'هاد الحساب ما إلو صلاحية يشوف الإحصائيات' }; }
  catch (e) { stats = /404/.test(e.message) ? { missing: true } : { error: e.message }; }
  loadStats.busy = false;
  if (!dlg.open && ui.tab === 'visitors') render();
}
const REFS = [[/instagram/, 'إنستغرام'], [/facebook|fb\./, 'فيسبوك'], [/whatsapp|wa\.me/, 'واتساب'], [/google/, 'جوجل'], [/tiktok/, 'تيك توك'], [/t\.co|twitter|x\.com/, 'تويتر'], [/telegram|t\.me/, 'تلغرام'], [/youtube/, 'يوتيوب']];
// Instagram can arrive both as instagram.com and as ?utm_source=instagram; show it once.
const refsMerged = list => { const m = {}; list.forEach(x => { const n = refName(x.ref); m[n] = (m[n] || 0) + x.n; }); return Object.entries(m).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n); };
const refName = r => (r === 'direct' ? 'فتحوا الرابط مباشرة' : (REFS.find(([re]) => re.test(r)) || [0, r])[1]);
// One series (visitors per day): orange bars, oldest on the right to match right-to-left reading.
function dayChart(days) {
  const W = 700, H = 210, top = 22, bottom = 30, h = H - top - bottom, n = days.length || 1, slot = W / n, bw = Math.min(26, slot - 10);
  const max = Math.max(1, ...days.map(d => d.n)), step = max <= 5 ? 1 : Math.ceil(max / 4);
  const ticks = []; for (let v = 0; v <= max; v += step) ticks.push(v);
  const y = v => top + h - v / Math.max(max, ticks[ticks.length - 1]) * h;
  const MON = ['ك2', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'ت1', 'ت2', 'ك1'];
  return `<svg class="dchart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="عدد الزوار بآخر ${n} يوم">
  ${ticks.map(v => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${W}" y="${y(v) - 4}" class="ax" text-anchor="end">${v}</text>`).join('')}
  ${days.map((d, i) => { const x = W - (i + 1) * slot + (slot - bw) / 2, yy = y(d.n), bh = top + h - yy, r = Math.min(4, bh);
    const [, m, dd] = d.day.split('-'), label = `${+dd} ${MON[+m - 1]}`, today = i === n - 1;
    return `<g class="bar ${today ? 'today' : ''}" data-act="readout" data-t="${esc(label)}: ${d.n} زائر">${d.n ? `<path d="M${x},${top + h} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${top + h} Z"/>` : ''}
    ${d.n && (d.n === max || today) ? `<text x="${x + bw / 2}" y="${yy - 6}" class="val" text-anchor="middle">${d.n}</text>` : ''}
    ${i % 2 === (n - 1) % 2 ? `<text x="${x + bw / 2}" y="${H - 8}" class="ax" text-anchor="middle">${today ? 'اليوم' : +dd}</text>` : ''}
    <rect class="hit" x="${W - (i + 1) * slot}" y="0" width="${slot}" height="${H}"><title>${esc(label)}: ${d.n} زائر</title></rect></g>`; }).join('')}
  <line x1="0" x2="${W}" y1="${top + h}" y2="${top + h}" class="base"/></svg>`;
}

// ---------- orders ----------
async function loadOrders() {
  if (loadOrders.busy) return;
  loadOrders.busy = true;
  try { orders = await api('/rest/v1/orders?select=*&order=created_at.desc&limit=200'); }
  catch (e) { toast(e.message); orders = orders || []; }
  loadOrders.busy = false;
  if (!dlg.open) render();
}

// ---------- actions ----------
const A = {
  tab(d) { ui.tab = d.t; render(); window.scrollTo(0, 0); },
  reload: () => load(),
  filter(d) { ui.filter = ui.filter === d.f && d.f !== 'all' ? 'all' : d.f; render(); },
  ofilter(d) { ui.ofilter = d.f; render(); },
  edit(d) { edit(d.id); },
  close() { dlg.close(); },
  async toggle(d, el) {
    const p = db.products.find(x => x.id === d.id);
    if (!p.inStore && !(+p.retail > 0)) return edit(p.id), toast('حط سعر للمنتج أول');
    el.disabled = true;
    try { Object.assign(p, await put('products:' + p.id, { ...p, inStore: !p.inStore })); toast(p.inStore ? 'صار ظاهر بالمتجر' : 'انخفى من المتجر'); }
    catch (e) { toast(e.message); }
    render();
  },
  mainPhoto(d) { const [u] = ed.images.splice(+d.i, 1); ed.images.unshift(u); drawPhotos(); },
  rmPhoto(d) { if (confirm('حذف هالصورة من المنتج؟')) { ed.images.splice(+d.i, 1); drawPhotos(); } },
  ordersRefresh() { orders = null; render(); },
  statsRefresh() { stats = null; render(); },
  readout(d) { const r = $('#readout'); if (r) r.textContent = d.t; },
  async orderStatus(d) {
    if (d.s === 'cancelled' && !confirm('إلغاء هاد الطلب؟')) return;
    try {
      await api('/rest/v1/orders?id=eq.' + encodeURIComponent(d.id), { method: 'PATCH', body: JSON.stringify({ status: d.s }) });
      const o = orders.find(x => x.id === d.id); if (o) o.status = d.s;
      toast('تحدّث الطلب'); render();
    } catch (e) { toast(e.message); }
  },
  logout() { if (confirm('تسجيل الخروج؟')) { s = {}; keep(); orders = null; render(); } }
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || !A[el.dataset.act]) return;
  if (el.tagName === 'A') e.preventDefault();
  A[el.dataset.act](el.dataset, el);
});
document.addEventListener('input', e => {
  if (e.target.id === 'aq') { ui.q = e.target.value; const pos = e.target.selectionStart; render(); const n = $('#aq'); n.focus(); n.setSelectionRange(pos, pos); }
  if (e.target.form && e.target.form.id === 'pf') preview();
  if (e.target.form && e.target.form.id === 'storef') { const f = e.target.form; $('#prev').innerHTML = previewHtml({ title: f.title.value, subtitle: f.subtitle.value, tags: f.tags.value, notice: f.notice.value }); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'pfiles' && e.target.files.length) { addPhotos([...e.target.files]); e.target.value = ''; }
  if (e.target.name === 'cur') {
    // Switching the currency converts the prices already typed.
    const f = $('#pf'), k = rate(), sy = e.target.value === 'syp';
    // An untouched price keeps its exact dollar value, so rounding to lira never changes it.
    ['retail', 'wholesale'].forEach(n => {
      const el = f[n], v = +el.value;
      if (!v) return;
      if (sy) { el.dataset.usd = v; el.value = el.dataset.syp = Math.round(v * k / step()) * step(); }
      else el.value = el.dataset.syp && +el.dataset.syp === v ? el.dataset.usd : r2(v / k);
    });
    preview();
  }
});
dlg.addEventListener('close', () => { ed = null; });
document.addEventListener('mouseover', e => { const g = e.target.closest && e.target.closest('[data-act="readout"]'); if (g) A.readout(g.dataset); });
// Photos can also be dragged onto the editor from the computer.
['dragover', 'dragleave', 'drop'].forEach(t => dlg.addEventListener(t, e => {
  const d = e.target.closest && e.target.closest('#drop');
  if (!d) return;
  e.preventDefault();
  d.classList.toggle('over', t === 'dragover');
  if (t === 'drop' && ed) addPhotos([...e.dataTransfer.files].filter(f => f.type.startsWith('image/')));
}));
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'pf') return saveProduct(f);
  if (f.id === 'loginf') {
    const btn = $('#lbtn'); btn.disabled = true; $('#lerr').textContent = '';
    try {
      await auth({ email: f.email.value.trim(), password: f.password.value }, 'password');
      s.email = f.email.value.trim(); keep();
      await api('/rest/v1/records?select=key&limit=1'); // a non-member gets refused here
      load(); loadOrders();
    } catch (err) { $('#lerr').textContent = err.message; btn.disabled = false; if (s.refresh && /أعضاء/.test(err.message)) { s = {}; keep(); } }
    return;
  }
  const btn = f.querySelector('button.pri');
  if (btn) btn.disabled = true;
  try {
    if (f.id === 'ratef') {
      const v = +f.rate.value;
      if (!(v > 0)) throw new Error('اكتب سعر الصرف');
      const ex = db.rates.find(r => r.date === today());
      const rec = ex ? { ...ex, rate: v } : { id: uid(), date: today(), rate: v, createdAt: Date.now() };
      const saved = await put('rates:' + rec.id, rec);
      if (ex) Object.assign(ex, saved); else db.rates.push(saved);
      toast('انحفظ سعر الصرف');
    } else if (f.id === 'storef') {
      const tags = f.tags.value.split('\n').map(t => t.trim()).filter(Boolean).slice(0, 8);
      db.store = await put('store:settings', { title: f.title.value.trim(), subtitle: f.subtitle.value.trim(), tags, notice: f.notice.value.trim(), phone: f.phone.value.replace(/[^\d+]/g, ''), updatedAt: ver['store:settings'] || 0 });
      toast('انحفظت إعدادات المتجر');
    }
    render();
  } catch (err) { toast(err.message); if (btn) btn.disabled = false; }
});

render();
if (signedIn()) { load(); loadOrders(); }
setInterval(() => { if (signedIn() && !document.hidden && !dlg.open && ui.tab === 'orders') loadOrders(); }, 60000);
