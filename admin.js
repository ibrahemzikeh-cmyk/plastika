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
const ui = { tab: 'products', q: '', filter: 'all', loading: false, error: '' };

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
const TABS = [['products', 'المنتجات'], ['orders', 'الطلبات'], ['store', 'إعدادات المتجر']];
function render() {
  $('#topBtns').innerHTML = signedIn() ? `<a class="btn" href="./" target="_blank" rel="noopener">فتح المتجر</a>` : '';
  $('#tabs').innerHTML = signedIn() ? TABS.map(([k, t]) => `<button class="tab ${ui.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${t}${k === 'orders' && orders && orders.some(o => o.status === 'new') ? ` <span class="dot num">${orders.filter(o => o.status === 'new').length}</span>` : ''}</button>`).join('') : '';
  $('#view').innerHTML = !signedIn() ? loginView() : ui.loading && !db.products.length ? '<div class="state">جاري التحميل...</div>' : ui.error ? `<div class="state"><p>${esc(ui.error)}</p><button class="btn pri" data-act="reload">إعادة المحاولة</button></div>` : V[ui.tab]();
}

function loginView() {
  return `<form id="loginf" class="panel login"><h1>إدارة المتجر</h1><p class="hint">سجّل الدخول بنفس بريد وكلمة مرور برنامج الحسابات.</p>
  <label class="f">البريد الإلكتروني<input name="email" type="email" dir="ltr" autocomplete="username" required></label>
  <label class="f">كلمة المرور<input name="password" type="password" dir="ltr" autocomplete="current-password" required></label>
  <p class="err" id="lerr"></p><button class="btn pri block" id="lbtn">تسجيل الدخول</button></form>`;
}

const V = {
  products() {
    const q = ui.q.trim().toLowerCase();
    const shown = db.products.filter(p => p.inStore).length;
    const list = db.products
      .filter(p => (ui.filter === 'all' || (ui.filter === 'in') === !!p.inStore) && (!q || (p.name + ' ' + (p.category || '')).toLowerCase().includes(q)))
      .sort((a, b) => (b.inStore ? 1 : 0) - (a.inStore ? 1 : 0) || (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || a.name.localeCompare(b.name, 'ar'));
    return `<div class="head"><div><h1>المنتجات</h1><span class="hint"><span class="num">${shown}</span> ظاهر بالمتجر من أصل <span class="num">${db.products.length}</span></span></div><button class="btn pri" data-act="edit">+ منتج جديد</button></div>
    ${rate() ? '' : '<div class="notice">ما في سعر صرف مسجل، فالأسعار بالمتجر رح تطلع بالدولار. حطه من «إعدادات المتجر».</div>'}
    <div class="filters"><input id="aq" type="search" placeholder="ابحث عن منتج..." value="${esc(ui.q)}" aria-label="بحث">
    <div class="chips">${[['all', 'الكل'], ['in', 'ظاهر بالمتجر'], ['out', 'مخفي']].map(([k, t]) => `<button class="chip ${ui.filter === k ? 'on' : ''}" data-act="filter" data-f="${k}">${t}</button>`).join('')}</div></div>
    <div class="plist">${list.map(p => { const ph = photos(p)[0], st = db.stock[p.id];
      return `<div class="prow ${p.inStore ? '' : 'off'}"><button class="pmain" data-act="edit" data-id="${esc(p.id)}">${ph ? `<img src="${esc(ph)}" alt="" loading="lazy">` : '<span class="noimg">بلا صورة</span>'}
      <span class="pinfo"><b>${esc(p.name)}</b><small>${esc(p.category || '')}${p.track !== false && st != null ? ` · المخزون <span class="num">${num(st)}</span>` : ''}</small>
      <span class="pprice"><span class="num">${num(p.retail)} ${esc(usd())}</span>${rate() ? ` <small class="num">${esc(sypTxt(+p.retail || 0))}</small>` : ''}</span>
      <span class="ptags">${p.featured ? '<span class="tag gold">مميز</span>' : ''}${photos(p).length ? '' : '<span class="tag warn">بدها صورة</span>'}${+p.retail > 0 ? '' : '<span class="tag warn">بلا سعر</span>'}</span></span></button>
      <button class="switch ${p.inStore ? 'on' : ''}" data-act="toggle" data-id="${esc(p.id)}" aria-pressed="${!!p.inStore}" aria-label="${p.inStore ? 'إخفاء من المتجر' : 'إظهار بالمتجر'}"><span></span><small>${p.inStore ? 'ظاهر' : 'مخفي'}</small></button></div>`; }).join('') || '<div class="state">ما في منتجات</div>'}</div>`;
  },

  orders() {
    if (!orders) { loadOrders(); return '<div class="state">جاري تحميل الطلبات...</div>'; }
    const st = { new: ['جديد', 'warn'], done: ['تمّ', ''], cancelled: ['ملغي', ''] };
    const list = [...orders].sort((a, b) => (a.status === 'new' ? 0 : 1) - (b.status === 'new' ? 0 : 1));
    return `<div class="head"><h1>طلبات المتجر</h1><button class="btn" data-act="ordersRefresh">تحديث</button></div>
    <p class="hint">لتحويل طلب لفاتورة افتحه من «طلبات المتجر» ببرنامج الحسابات.</p>
    <div class="plist">${list.map(o => `<div class="panel order"><div class="orow"><div><b>${esc(o.name)}</b> <span class="tag ${(st[o.status] || st.new)[1]}">${(st[o.status] || st.new)[0]}</span>
      <small class="num">${esc(o.phone)} · ${esc(new Date(o.created_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}</small>${o.address ? `<small>${esc(o.address)}</small>` : ''}${o.note ? `<small>ملاحظة: ${esc(o.note)}</small>` : ''}</div>
      <b class="num">${o.total_syp ? `${num(o.total_syp)} ${esc(lira())}` : `${num(o.total_usd)} ${esc(usd())}`}</b></div>
      <small>${(o.items || []).map(i => `${esc(i.name)} × <span class="num">${num(i.qty)}</span>`).join('، ')}</small>
      <div class="btns"><a class="btn wa" href="https://wa.me/${waNum(o.phone)}" target="_blank" rel="noopener">واتساب الزبون</a>${o.status === 'new' ? `<button class="btn" data-act="orderStatus" data-s="done" data-id="${esc(o.id)}">تمّ</button><button class="btn danger" data-act="orderStatus" data-s="cancelled" data-id="${esc(o.id)}">إلغاء</button>` : `<button class="btn" data-act="orderStatus" data-s="new" data-id="${esc(o.id)}">إرجاع لجديد</button>`}</div></div>`).join('') || '<div class="state">ما في طلبات لسا</div>'}</div>`;
  },

  store() {
    const S = db.store, r = rate(), last = [...db.rates].sort((a, b) => b.date.localeCompare(a.date))[0];
    return `<div class="head"><h1>إعدادات المتجر</h1></div>
    <form id="ratef" class="panel"><h2>سعر الصرف</h2><p class="hint">${last ? `آخر سعر: <b class="num">1 ${esc(usd())} = ${num(last.rate)} ${esc(lira())}</b> بتاريخ <span class="num">${esc(last.date)}</span>` : 'ما في سعر مسجل'}. هاد نفس سعر برنامج الحسابات، وبيتحدث هونيك كمان.</p>
    <div class="grid2"><label class="f">سعر 1 ${esc(usd())} بالليرة اليوم<input name="rate" type="number" lang="en" step="any" inputmode="decimal" value="${r || ''}" dir="ltr"></label><button class="btn pri">حفظ السعر</button></div></form>
    <form id="storef" class="panel"><h2>واجهة المتجر</h2>
    <label class="f">العنوان الكبير<input name="title" maxlength="80" value="${esc(S.title)}"></label>
    <label class="f">الجملة تحت العنوان<textarea name="subtitle" maxlength="300">${esc(S.subtitle)}</textarea></label>
    <label class="f">الميزات (كل وحدة بسطر)<textarea name="tags" maxlength="400">${esc((S.tags || []).join('\n'))}</textarea></label>
    <label class="f">إعلان بأعلى المتجر (اختياري، متل «خصم 10% لآخر الشهر»)<input name="notice" maxlength="160" value="${esc(S.notice)}"></label>
    <label class="f">رقم واتساب الطلبات<input name="phone" type="tel" dir="ltr" maxlength="20" placeholder="${esc(db.settings.phone || '0992246408')}" value="${esc(S.phone)}"></label>
    <p class="hint">إذا تركت الرقم فاضي بيستعمل رقم الشركة من برنامج الحسابات.</p>
    <button class="btn pri block">حفظ</button></form>
    <div class="panel"><h2>الحساب</h2><p class="hint">مسجّل الدخول باسم <span class="num">${esc(s.email || '')}</span></p><button class="btn" data-act="logout">تسجيل الخروج</button></div>`;
  }
};
const waNum = p => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('963') ? d : d.startsWith('0') ? '963' + d.slice(1) : d; };

// ---------- product editor ----------
let ed = null; // the product open in the editor: { id, images, uploading }
function edit(id) {
  const p = id ? db.products.find(x => x.id === id) : null;
  ed = { id: p ? p.id : '', images: p ? photos(p) : [], uploading: 0 };
  const opt = (list, v) => list.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('');
  dlg.innerHTML = `<form id="pf" novalidate><div class="dh"><h2>${p ? 'تعديل منتج' : 'منتج جديد'}</h2><button type="button" class="x" data-act="close" aria-label="إغلاق">×</button></div><div class="db">
  <label class="f">اسم المنتج<input name="name" required maxlength="120" value="${esc(p ? p.name : '')}"></label>
  <div class="grid2"><label class="f">التصنيف<select name="category">${opt(CATS, p ? p.category : CATS[0])}</select></label><label class="f">الوحدة<select name="unit">${opt(UNITS, p ? p.unit : UNITS[0])}</select></label></div>
  <div class="grid3"><label class="f">سعر المفرق (بالمتجر)<input name="retail" type="number" lang="en" step="any" min="0" inputmode="decimal" dir="ltr" value="${p ? r2(p.retail) : ''}"></label>
  <label class="f">سعر الجملة<input name="wholesale" type="number" lang="en" step="any" min="0" inputmode="decimal" dir="ltr" value="${p ? r2(p.wholesale) : ''}"></label>
  <label class="f">العملة<select name="cur"><option value="usd">دولار ${esc(usd())}</option>${rate() ? `<option value="syp">ليرة ${esc(lira())}</option>` : ''}</select></label></div>
  <p class="hint" id="pprev"></p>
  <label class="f">الوصف بالمتجر (اختياري)<textarea name="storeDesc" maxlength="800">${esc(p ? p.storeDesc : '')}</textarea></label>
  <div class="photos-h"><b>الصور</b><small class="hint">أول صورة هي اللي بتطلع على بطاقة المنتج</small></div>
  <div class="photos" id="photos"></div>
  <label class="btn block">+ إضافة صور<input type="file" id="pfiles" accept="image/*" multiple hidden></label>
  <label class="check"><input type="checkbox" name="inStore" ${!p || p.inStore ? 'checked' : ''}> يظهر بالمتجر</label>
  <label class="check"><input type="checkbox" name="featured" ${p && p.featured ? 'checked' : ''}> منتج مميز (بيطلع أول شي بالمتجر)</label>
  <label class="check"><input type="checkbox" name="track" ${!p || p.track !== false ? 'checked' : ''}> إلو مخزون (ألغِها للطباعة حسب الطلب والخدمات)</label>
  ${p ? '' : '<p class="hint">المخزون والتكلفة بتنسجل من برنامج الحسابات (مشتريات أو طباعة/إنتاج).</p>'}
  <p class="err" id="perr"></p></div>
  <div class="df"><button class="btn pri" id="psave">حفظ</button><button type="button" class="btn" data-act="close">إلغاء</button></div></form>`;
  if (!dlg.open) dlg.showModal();
  drawPhotos(); preview();
}
function drawPhotos() {
  $('#photos').innerHTML = ed.images.map((u, i) => `<div class="ph-item"><img src="${esc(u)}" alt="">${i === 0 ? '<span class="tag gold">الرئيسية</span>' : `<button type="button" data-act="mainPhoto" data-i="${i}">خليها رئيسية</button>`}<button type="button" class="rm" data-act="rmPhoto" data-i="${i}" aria-label="حذف الصورة">×</button></div>`).join('')
    + Array.from({ length: ed.uploading }, () => '<div class="ph-item busy">جاري الرفع...</div>').join('')
    || '<p class="hint">ما في صور لسا</p>';
}
function preview() {
  const f = $('#pf');
  if (!f) return;
  const sy = f.cur.value === 'syp', el = f.retail, v = +el.value || 0;
  if (sy && el.dataset.syp && +el.dataset.syp === v) return ($('#pprev').textContent = `يعني ${num(el.dataset.usd)} ${usd()}`);
  $('#pprev').textContent = !v ? '' : sy ? `يعني ${num(r2(v / rate()))} ${usd()} (السعر بينحفظ بالدولار وبيتحول على سعر الصرف)` : rate() ? `بيطلع بالمتجر ${sypTxt(v)}` : '';
}
// Shrinks a photo to at most 1200px and uploads it to the public product photos.
async function upload(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
  const name = `p-${uid()}.jpg`, t = await token();
  let r;
  try { r = await fetch(`${API.url}/storage/v1/object/product-images/${name}`, { method: 'POST', headers: { apikey: API.key, Authorization: 'Bearer ' + t, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: blob }); }
  catch (e) { throw new Error('ما في اتصال، ما انرفعت الصورة'); }
  if (!r.ok) throw new Error('ما انرفعت الصورة (' + r.status + ')');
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
  filter(d) { ui.filter = d.f; render(); },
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
