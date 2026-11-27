// Plastika online store: shows the products marked "show in store" in the accounting app and sends orders.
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
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
};
let cat = { products: [], stock: {}, rate: 0, settings: {}, store: {} };
let cart = store.get('plastika-cart', {});
const ui = { cat: '', q: '', loading: true, error: false };

const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2200); };
const phone = () => cat.store.phone || cat.settings.phone || '0992246408';
const waNum = p => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('963') ? d : d.startsWith('0') ? '963' + d.slice(1) : d; };
const lira = () => cat.settings.currency2 || 'ل.س';
const usd = () => cat.settings.currency || '$';
const step = () => +cat.settings.roundStep || 10;
// Prices are kept in dollars; customers see lira at today's rate, rounded to the smallest note.
const sypOf = v => (cat.rate ? Math.round(v * cat.rate / step()) * step() : null);
const priceHtml = v => { const s = sypOf(v); return s != null ? `<b class="num">${num(s)} ${esc(lira())}</b><small class="num">${num(v)} ${esc(usd())}</small>` : `<b class="num">${num(v)} ${esc(usd())}</b>`; };
const byId = id => cat.products.find(p => p.id === id);
// Every photo of a product, the main one first.
const photos = p => [...new Set([p.image, ...(Array.isArray(p.images) ? p.images : [])].filter(Boolean))];
const avail = p => (p.track === false ? null : (cat.stock && cat.stock[p.id] > 0));

async function call(path, opts = {}) {
  const r = await fetch(API.url + path, { ...opts, headers: { apikey: API.key, Authorization: 'Bearer ' + API.key, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.status === 204 || r.status === 201 ? null : r.json();
}

async function loadCatalog() {
  ui.loading = true; ui.error = false; render();
  try {
    const c = await call('/rest/v1/rpc/store_catalog', { method: 'POST', body: '{}' });
    cat = { products: c.products || [], stock: c.stock || {}, rate: +c.rate || 0, settings: c.settings || {}, store: c.store || {} };
    showStore();
    // Drop cart items that are no longer for sale.
    Object.keys(cart).forEach(id => { if (!byId(id)) delete cart[id]; });
    store.set('plastika-cart', cart);
    $('#footPhone').textContent = phone();
    $('#footPhone').href = 'https://wa.me/' + waNum(phone());
  } catch (e) { ui.error = true; }
  ui.loading = false; render();
}

function stepper(id, cls = 'step') {
  const q = cart[id] || 0;
  return q ? `<div class="${cls}"><button data-act="inc" data-id="${esc(id)}" aria-label="زيادة">+</button><span class="num">${q}</span><button data-act="dec" data-id="${esc(id)}" aria-label="إنقاص">−</button></div>`
    : `<button class="add" data-act="inc" data-id="${esc(id)}">أضف للسلة</button>`;
}
function pic(p) {
  const u = photos(p)[0];
  return u ? `<img src="${esc(u)}" alt="${esc(p.name)}" loading="lazy">` : `<div class="ph"><img src="icon-192.png" alt=""></div>`;
}
// The texts the partners set from the admin page; the built-in ones stay when nothing is set.
function showStore() {
  const S = cat.store;
  if (S.title) $('#heroTitle').textContent = S.title;
  if (S.subtitle) $('#heroSub').textContent = S.subtitle;
  if (Array.isArray(S.tags) && S.tags.length) $('#heroTags').innerHTML = S.tags.map(t => `<span>${esc(t)}</span>`).join('');
  $('#notice').hidden = !S.notice;
  $('#notice').textContent = S.notice || '';
}
function badge(p) {
  const a = avail(p);
  return (p.featured ? '<span class="badge star">مميز</span>' : '') + (a == null ? '' : a ? '<span class="badge">متوفر</span>' : '<span class="badge order">حسب الطلب</span>');
}

function render() {
  const cats = [...new Set(cat.products.map(p => p.category).filter(Boolean))];
  $('#cats').innerHTML = cats.length > 1 ? ['', ...cats].map(c => `<button class="chip ${ui.cat === c ? 'on' : ''}" data-act="cat" data-c="${esc(c)}" role="tab" aria-selected="${ui.cat === c}">${c ? esc(c) : 'الكل'}</button>`).join('') : '';
  const q = ui.q.trim().toLowerCase();
  const list = cat.products.filter(p => (!ui.cat || p.category === ui.cat) && (!q || (p.name + ' ' + (p.desc || '')).toLowerCase().includes(q)));
  const grid = $('#grid');
  if (ui.loading) grid.innerHTML = Array.from({ length: 8 }, () => '<div class="sk"></div>').join('');
  else if (ui.error) grid.innerHTML = `<div class="state"><p>ما قدرنا نحمّل المنتجات، تأكد من الإنترنت.</p><button class="btn pri" data-act="retry">إعادة المحاولة</button> <a class="btn wa" href="https://wa.me/${waNum(phone())}">راسلنا واتساب</a></div>`;
  else if (!cat.products.length) grid.innerHTML = `<div class="state"><p>المنتجات رح تنزل قريباً. لأي طلب راسلنا واتساب.</p><a class="btn wa" href="https://wa.me/${waNum(phone())}">راسلنا واتساب</a></div>`;
  else if (!list.length) grid.innerHTML = '<div class="state">ما في نتائج</div>';
  else grid.innerHTML = list.map(p => `<article class="card">
    <button class="pic" data-act="view" data-id="${esc(p.id)}" aria-label="تفاصيل ${esc(p.name)}">${pic(p)}${badge(p)}</button>
    <div class="body"><h3>${esc(p.name)}</h3><div class="price">${priceHtml(p.price)}</div><div data-slot="${esc(p.id)}">${stepper(p.id)}</div></div>
  </article>`).join('');
  renderBar();
}

function totals() {
  let u = 0, s = 0, n = 0;
  Object.entries(cart).forEach(([id, q]) => { const p = byId(id); if (!p) return; u += p.price * q; s += (sypOf(p.price) || 0) * q; n += q; });
  return { usd: Math.round(u * 100) / 100, syp: cat.rate ? s : null, count: n };
}
function totalHtml(t) { return t.syp != null ? `${num(t.syp)} ${esc(lira())}` : `${num(t.usd)} ${esc(usd())}`; }
function renderBar() {
  const t = totals();
  $('#bar').hidden = !t.count;
  $('#cartCount').hidden = !t.count;
  $('#cartCount').textContent = t.count;
  $('#barCount').textContent = `${t.count} قطعة`;
  $('#barTotal').innerHTML = `<span class="num">${totalHtml(t)}</span>`;
}

function setQty(id, q) {
  if (q <= 0) delete cart[id]; else cart[id] = Math.min(q, 99);
  store.set('plastika-cart', cart);
  document.querySelectorAll(`[data-slot="${CSS.escape(id)}"]`).forEach(el => (el.innerHTML = stepper(id)));
  renderBar();
  if (dlg.open && dlg.dataset.kind === 'cart') openCart(true);
}

function modal(title, body, kind) {
  dlg.dataset.kind = kind;
  dlg.innerHTML = `<div class="dh"><h2>${title}</h2><button class="x" data-act="close" aria-label="إغلاق">×</button></div><div class="db">${body}</div>`;
  if (!dlg.open) dlg.showModal();
}

function openProduct(id) {
  const p = byId(id);
  if (!p) return;
  const a = avail(p);
  const ph = photos(p);
  modal(esc(p.name), `${ph.length ? `<img class="dimg" id="dimg" src="${esc(ph[0])}" alt="${esc(p.name)}">` : ''}
    ${ph.length > 1 ? `<div class="thumbs">${ph.map((u, i) => `<button class="${i ? '' : 'on'}" data-act="photo" data-u="${esc(u)}" aria-label="صورة ${i + 1}"><img src="${esc(u)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
    <div class="price" style="margin-bottom:8px">${priceHtml(p.price)}</div>
    ${a == null ? '' : `<p class="hint">${a ? 'متوفر وجاهز للتسليم' : 'يُطبع حسب الطلب، منتواصل معك بموعد التسليم'}</p>`}
    ${p.desc ? `<p class="desc">${esc(p.desc)}</p>` : ''}
    <div data-slot="${esc(p.id)}">${stepper(p.id)}</div>`, 'product');
}

function openCart(keepForm) {
  const t = totals(), saved = store.get('plastika-customer', {});
  const prev = keepForm && $('#of') ? Object.fromEntries(new FormData($('#of')).entries()) : null;
  const v = prev || saved;
  if (!t.count) return modal('السلة', '<div class="state" style="padding:30px 0">السلة فاضية</div>', 'cart');
  modal('السلة', `${Object.entries(cart).map(([id, q]) => { const p = byId(id); if (!p) return ''; const s = sypOf(p.price);
    return `<div class="line">${p.image ? `<img src="${esc(p.image)}" alt="">` : '<div class="thumb"></div>'}<div><h3>${esc(p.name)}</h3><small class="num">${s != null ? num(s * q) + ' ' + esc(lira()) : num(p.price * q) + ' ' + esc(usd())}</small></div>${stepper(id)}</div>`; }).join('')}
    <div class="totals"><div class="big"><span>الإجمالي</span><span class="num">${totalHtml(t)}</span></div>${t.syp != null ? `<div class="hint"><span>بالدولار</span><span class="num">${num(t.usd)} ${esc(usd())}</span></div>` : ''}</div>
    <form id="of" novalidate>
      <label class="f">الاسم<input name="name" autocomplete="name" required maxlength="80" value="${esc(v.name || '')}"></label>
      <label class="f">رقم الموبايل<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="20" dir="ltr" placeholder="09xxxxxxxx" value="${esc(v.phone || '')}"></label>
      <label class="f">العنوان (المدينة والمنطقة)<input name="address" autocomplete="street-address" maxlength="300" value="${esc(v.address || '')}"></label>
      <label class="f">ملاحظة (لون، حجم، تفاصيل...)<textarea name="note" maxlength="500">${esc(v.note || '')}</textarea></label>
      <p class="err" id="oerr"></p>
      <button class="btn wa block" id="send">إرسال الطلب على واتساب</button>
      <p class="hint" style="text-align:center">الدفع عند الاستلام · منتواصل معك لتأكيد الطلب</p>
    </form>`, 'cart');
}

async function sendOrder(form) {
  const v = Object.fromEntries(new FormData(form).entries());
  const err = m => { $('#oerr').textContent = m; };
  v.name = (v.name || '').trim(); v.phone = (v.phone || '').replace(/[^\d+]/g, '');
  if (!v.name) return err('اكتب اسمك');
  if (v.phone.replace(/\D/g, '').length < 9) return err('اكتب رقم موبايل صحيح');
  store.set('plastika-customer', { name: v.name, phone: v.phone, address: v.address });
  const items = Object.entries(cart).map(([id, qty]) => { const p = byId(id); return p && { id, name: p.name, qty, price: p.price }; }).filter(Boolean);
  if (!items.length) return err('السلة فاضية');
  const t = totals();
  const btn = $('#send'); btn.disabled = true; btn.textContent = 'جاري الإرسال...';
  try {
    await call('/rest/v1/orders', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ name: v.name, phone: v.phone, address: v.address || null, note: v.note || null, items, total_usd: t.usd, total_syp: t.syp }) });
  } catch (e) { /* the WhatsApp message still carries the whole order */ }
  const lines = items.map(i => { const s = sypOf(i.price); return `• ${i.name} × ${i.qty} = ${s != null ? num(s * i.qty) + ' ' + lira() : num(i.price * i.qty) + ' ' + usd()}`; });
  const msg = [`طلب جديد من متجر ${cat.settings.company || 'بلاستيكة'}`, `الاسم: ${v.name}`, `الموبايل: ${v.phone}`, v.address ? `العنوان: ${v.address}` : '', '', ...lines, '', `الإجمالي: ${totalHtml(t).replace(/<[^>]+>/g, '')}`, v.note ? `ملاحظة: ${v.note}` : ''].filter((x, i, a) => x || (a[i - 1] && a[i - 1] !== '')).join('\n');
  const url = `https://wa.me/${waNum(phone())}?text=${encodeURIComponent(msg)}`;
  cart = {}; store.set('plastika-cart', cart); render();
  modal('تم استلام طلبك', `<div class="done"><div class="ok">✓</div><p>شكراً ${esc(v.name)}! كمّل الإرسال على واتساب ومنتواصل معك لتأكيد الطلب.</p><a class="btn wa block" href="${esc(url)}">فتح واتساب وإرسال الطلب</a></div>`, 'done');
  location.href = url;
}

const A = {
  inc: d => setQty(d.id, (cart[d.id] || 0) + 1),
  dec: d => setQty(d.id, (cart[d.id] || 0) - 1),
  view: d => openProduct(d.id),
  openCart: () => openCart(),
  close: () => dlg.close(),
  cat: d => { ui.cat = d.c; render(); },
  retry: () => loadCatalog(),
  photo: (d, el) => { $('#dimg').src = d.u; el.parentNode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); }
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) A[el.dataset.act](el.dataset, el); });
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'of') sendOrder(e.target); });
$('#q').addEventListener('input', e => { ui.q = e.target.value; render(); });
loadCatalog();
