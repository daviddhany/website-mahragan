// Shared frontend core: safe templating, API client, UI primitives, formatting.
// All dynamic values go through html`` which escapes by default (XSS safety).

/* ───────────── templating ───────────── */
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
function val(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(val).join('');
  if (v === false || v === null || v === undefined) return '';
  return esc(v);
}
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += val(v) + strings[i + 1]; });
  return raw(out);
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function mount(target, content) {
  const el = typeof target === 'string' ? $(target) : target;
  el.innerHTML = content instanceof Raw ? content.s : esc(content);
  return el;
}

/* ───────────── icons (inline SVG, stroke) ───────────── */
const P = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  store: '<path d="M4 9h16l-1.5-5h-13z"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/>',
  cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.6l2.4 12.2h11.2l2-8.2H6.2"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.6c1.9.7 3.1 2.6 3.5 5.4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.2 4.1-6.5 8-6.5s7 2.3 8 6.5"/>',
  child: '<circle cx="12" cy="6.5" r="3"/><path d="M8 21v-5l-2-4 6-2 6 2-2 4v5"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>', check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  shield: '<path d="M12 3 4.5 6v6c0 4.4 3.2 7.8 7.5 9 4.3-1.2 7.5-4.6 7.5-9V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.3"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  tag: '<path d="M3.5 12.5V4h8.5l8.5 8.5-8.5 8.5z"/><circle cx="8" cy="8.5" r="1.4"/>',
  gauge: '<path d="M4.5 18a8.5 8.5 0 1 1 15 0"/><path d="m12 13 4-4"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M16.5 14.5h1"/>',
  map: '<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
  church: '<path d="M12 2v4M10 4h4"/><path d="M6 21V11l6-4 6 4v10"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  logout: '<path d="M15 4h4v16h-4"/><path d="M10 17 5 12l5-5M5 12h11"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  eye: '<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/>',
  file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>',
  send: '<path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="m21 3-11 10"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
  sparkle: '<path d="M12 3c.8 4.6 2.4 6.2 7 7-4.6.8-6.2 2.4-7 7-.8-4.6-2.4-6.2-7-7 4.6-.8 6.2-2.4 7-7z"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="m12 7 4 3-1.5 4.7h-5L8 10z"/><path d="M12 3v4M21 10.5l-5-.5M18 19l-3.5-4.3M6 19l3.5-4.3M3 10.5l5-.5"/>',
  book: '<path d="M4 5.5C4 4.7 4.7 4 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M20 5.5c0-.8-.7-1.5-1.5-1.5H13v15h5.5c.8 0 1.5.7 1.5 1.5z"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.4-1.2-1.7-1.2-3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.4 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="15" cy="7" r="1.2"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  star: '<path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.3l1.1-6.2L3 9.7l6.2-.9z"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 4v4.5h4.5M12 8v4l3 2"/>',
  inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>'
};
export function icon(name, cls = '') {
  return raw(`<svg class="${esc(cls)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.sparkle}</svg>`);
}

/* ───────────── API ───────────── */
function csrf() {
  const m = document.cookie.match(/(?:^|;\s*)mh_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}
export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data || {}; }
}
export async function api(method, url, body) {
  const opts = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (method !== 'GET') opts.headers['X-CSRF-Token'] = csrf();
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opts); } catch { throw new ApiError('تعذّر الاتصال بالخادم. تحقق من الإنترنت.', 0); }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    if (res.status === 401 && api.onUnauthorized) api.onUnauthorized();
    if (res.status === 403 && ['PASSWORD_CHANGE_REQUIRED', 'MFA_SETUP_REQUIRED', 'EMAIL_REQUIRED'].includes(data.code)) accountGate(data.code);
    throw new ApiError(data.error || 'حدث خطأ غير متوقع', res.status, data);
  }
  return data;
}
api.get = (u) => api('GET', u);
api.post = (u, b) => api('POST', u, b ?? {});
api.put = (u, b) => api('PUT', u, b ?? {});
api.patch = (u, b) => api('PATCH', u, b ?? {});
api.del = (u) => api('DELETE', u);
export const qs = (o) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== '' && v !== undefined && v !== null) p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

let meCache;
export async function getMe(force) {
  if (!meCache || force) meCache = api.get('/api/auth/me').then((r) => r.user);
  return meCache;
}
export async function logout() {
  try { await api.post('/api/auth/logout'); } finally { location.href = '/login'; }
}

/* ───────────── feedback ───────────── */
function toastHost() {
  let h = $('.toast-host');
  if (!h) { h = document.createElement('div'); h.className = 'toast-host'; h.setAttribute('role', 'status'); h.setAttribute('aria-live', 'polite'); document.body.append(h); }
  return h;
}
export function toast(message, type = 'info', ms = 3800) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = html`${icon(type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info')}<span>${message}</span>`.s;
  toastHost().append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, ms);
}
// errors from an account gate (password / 2FA / e-mail) are already shown by the gate dialog itself
const GATE_CODES = ['PASSWORD_CHANGE_REQUIRED', 'MFA_SETUP_REQUIRED', 'EMAIL_REQUIRED'];
export const toastError = (e) => (GATE_CODES.includes(e?.data?.code) ? null : toast(e && e.message ? e.message : 'حدث خطأ', 'error', 5200));

export function modal({ title, body, foot = '', wide = false, onMount, onClose, locked = false }) {
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  if (locked) back.dataset.locked = '1';
  back.innerHTML = html`<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="modal-head"><h3>${title}</h3>${locked ? '' : html`<button class="btn btn-ghost btn-icon" data-close aria-label="إغلاق">${icon('x')}</button>`}</div>
      <div class="modal-body">${body}</div>
      ${foot ? html`<div class="modal-foot">${foot}</div>` : ''}
    </div>`.s;
  const prevFocus = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); if (prevFocus) prevFocus.focus?.(); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape' && !locked) close(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back && !locked) close(); });
  back.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(back);
  const first = back.querySelector('input, select, textarea, button:not([data-close])');
  setTimeout(() => first?.focus(), 30);
  const ctx = { el: back, close, $: (s) => back.querySelector(s) };
  onMount?.(ctx);
  return ctx;
}

/** Confirm dialog, optionally with a required text input (e.g. rejection reason). Resolves value|true or false. */
export function confirmDialog({ title, message = '', confirmText = 'تأكيد', danger = false, input = null }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: html`<p class="muted" style="margin:0 0 ${input ? '14px' : '0'}">${message}</p>
        ${input ? html`<div class="field"><label for="cd-in">${input.label}</label>
          ${input.type === 'number'
            ? html`<input id="cd-in" class="input num" type="number" inputmode="numeric" min="1" step="1" dir="ltr" value="${input.value || ''}" placeholder="${input.placeholder || ''}">`
            : html`<textarea id="cd-in" class="input" rows="3" placeholder="${input.placeholder || ''}"></textarea>`}
          <span class="error-text" id="cd-err"></span></div>` : ''}`,
      foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="cd-ok">${confirmText}</button>`,
      onClose: () => { if (!done) resolve(false); }
    });
    m.$('#cd-ok').addEventListener('click', () => {
      if (input) {
        const v = m.$('#cd-in').value.trim();
        const bad = input.type === 'number' ? !(Number.isInteger(Number(v)) && Number(v) >= 1) : v.length < (input.min || 3);
        if (input.required && bad) { m.$('#cd-err').textContent = input.error || 'هذا الحقل مطلوب'; m.$('#cd-in').classList.add('is-invalid'); return; }
        done = true; m.close(); resolve(v);
      } else { done = true; m.close(); resolve(true); }
    });
  });
}

export async function withLoading(btn, fn) {
  if (!btn || btn.classList.contains('is-loading')) return undefined;
  btn.classList.add('is-loading'); btn.disabled = true;
  try { return await fn(); } finally { btn.classList.remove('is-loading'); btn.disabled = false; }
}

export function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { if (!(v instanceof File)) o[k] = v; });
  form.querySelectorAll('input[type=checkbox][name]').forEach((c) => { o[c.name] = c.checked; });
  return o;
}
export function showFieldErrors(form, errors = {}) {
  form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  form.querySelectorAll('.error-text').forEach((el) => { el.textContent = ''; });
  let first = null;
  Object.entries(errors).forEach(([name, msg]) => {
    const input = form.querySelector(`[name="${name}"]`);
    if (!input) return;
    input.classList.add('is-invalid');
    const err = input.closest('.field')?.querySelector('.error-text');
    if (err) err.textContent = msg;
    first = first || input;
  });
  first?.focus();
}

/* ───────────── formatting ───────────── */
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export const num = (n) => nf.format(Number(n) || 0);
export const money = (n) => html`<span class="nowrap"><span class="num">${num(n)}</span> ج.م</span>`;
export const moneyText = (n) => `${num(n)} ج.م`;
export function date(d, withTime = false) {
  if (!d) return '—';
  return new Date(d).toLocaleString('ar-EG-u-nu-latn', {
    day: 'numeric', month: 'long', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {})
  });
}
export function ago(d) {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'الآن';
  if (s < 3600) return `منذ ${Math.floor(s / 60)} دقيقة`;
  if (s < 86400) return `منذ ${Math.floor(s / 3600)} ساعة`;
  if (s < 86400 * 7) return `منذ ${Math.floor(s / 86400)} يوم`;
  return date(d);
}
export function deadline(d, label = 'آخر موعد') {
  if (!d) return '';
  const days = Math.ceil((new Date(d) - Date.now()) / 86400000);
  if (days < 0) return html`<span class="deadline">${icon('lock')} انتهى ${label === 'آخر موعد' ? 'الموعد' : label}</span>`;
  const soon = days <= 5;
  return html`<span class="deadline ${soon ? 'soon' : ''}">${icon('clock')} ${label}: ${date(d)}${soon ? ` (باقي ${days} يوم)` : ''}</span>`;
}
/** Egyptian numbers are stored as 01xxxxxxxxx and shown as +20 1xxxxxxxxx */
export const intlPhone = (p) => (/^01\d{9}$/.test(p || '') ? `+20 ${p.slice(1)}` : p || '');
export const phone = (p) => html`<span class="num" dir="ltr">${p ? intlPhone(p) : '—'}</span>`;
/** Phone input with a fixed +20 country code: the user types the 10 digits after it. */
export const phoneInput = ({ name = 'phone', id = name, value = '', required = false } = {}) => html`<div class="phone-input" dir="ltr"><span class="cc">+20</span><input class="input num" id="${id}" name="${name}" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="11" placeholder="1012345678" value="${value && /^01\d{9}$/.test(value) ? value.slice(1) : value}" ${required ? 'required' : ''}></div>`;

export const PAY = {
  awaiting_payment: { label: 'في انتظار الدفع', cls: 'warn' },
  pending_verification: { label: 'قيد المراجعة', cls: 'info' },
  confirmed: { label: 'تم تأكيد الدفع', cls: 'success' },
  rejected: { label: 'مرفوض', cls: 'danger' }
};
export const payBadge = (s) => html`<span class="badge ${PAY[s]?.cls || ''}">${PAY[s]?.label || s}</span>`;
export const SUPPORT = {
  waiting: { label: 'في الانتظار', cls: 'warn' }, assigned: { label: 'تم الإسناد', cls: 'info' },
  in_progress: { label: 'جاري المتابعة', cls: 'info' }, waiting_for_user: { label: 'في انتظار الخادم', cls: 'accent' },
  resolved: { label: 'تم الحل', cls: 'success' }, closed: { label: 'مغلقة', cls: '' }
};
export const supportBadge = (s) => html`<span class="badge ${SUPPORT[s]?.cls || ''}">${SUPPORT[s]?.label || s}</span>`;
export const GENDER = { male: 'ذكر', female: 'أنثى' };
export const GENDER_RULE = { male: 'بنين', female: 'بنات' };

/* ───────────── shared visuals ───────────── */
export function cover(a, { title = true } = {}) {
  const color = a.category?.color || a.color || '#0F5257';
  if (a.coverImage) return html`<div class="cover" style="--c:${color}"><img src="${a.coverImage}" alt="" loading="lazy"></div>`;
  return html`<div class="cover is-generated" style="--c:${color}">
    <span class="cover-glyph">${icon(a.category?.icon || 'sparkle')}</span>
    ${title ? html`<span class="cover-title">${a.name}</span>` : ''}</div>`;
}
export function empty(title, text = '', iconName = 'sparkle', action = '') {
  return html`<div class="empty"><div class="empty-art">${icon(iconName)}</div><h3>${title}</h3>${text ? html`<p style="margin:0">${text}</p>` : ''}${action}</div>`;
}
export const loader = () => html`<div class="loader" aria-label="جاري التحميل"></div>`;
export function skeletonCards(n = 6) {
  return html`<div class="activity-grid">${Array.from({ length: n }, () => html`<div class="card" style="overflow:hidden"><div class="skeleton" style="aspect-ratio:16/10;border-radius:0"></div><div style="padding:16px;display:grid;gap:10px"><div class="skeleton" style="height:18px;width:70%"></div><div class="skeleton" style="height:14px"></div><div class="skeleton" style="height:14px;width:50%"></div></div></div>`)}</div>`;
}
export function capacityMeter(t) {
  if (t.capacityMode === 'unlimited') return html`<span class="badge success plain">سعة مفتوحة</span>`;
  const pct = t.capacity ? Math.min(100, Math.round(((t.capacity - (t.remaining ?? 0)) / t.capacity) * 100)) : 100;
  const cls = pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : '';
  return html`<div class="cap-cell"><div class="meter ${cls}"><i style="width:${pct}%"></i></div>
    <span class="tiny muted">${t.remaining > 0 ? html`متبقي <b class="num">${t.remaining}</b> من <span class="num">${t.capacity}</span>` : 'مكتمل العدد'}</span></div>`;
}

/* ───────────── misc ───────────── */
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('تم النسخ', 'success', 1800); } catch { toast('تعذّر النسخ'); }
}
let socketPromise;
export function getSocket() {
  if (!socketPromise) {
    socketPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/js/vendor/socket.io.min.js';
      s.onload = () => resolve(window.io({ transports: ['websocket'] })); // WebSocket only: long-polling cannot work across serverless instances
      s.onerror = reject;
      document.head.append(s);
    });
  }
  return socketPromise;
}
/** Tiny hash router: routes = [[/^#\/orders\/(\w+)$/, handler], ...] */
export function hashRouter(routes, fallback) {
  const run = () => {
    document.querySelectorAll('.modal-backdrop:not([data-locked])').forEach((m) => m.remove()); // never carry dialogs across pages
    const h = location.hash || '#/';
    for (const [rx, fn] of routes) {
      const m = h.match(rx);
      if (m) return fn(...m.slice(1));
    }
    return fallback();
  };
  window.addEventListener('hashchange', run);
  run();
  return run;
}
/** Preview an image file inside a dropzone. */
export function bindDropzone(zone) {
  const input = zone.querySelector('input[type=file]');
  const label = zone.querySelector('[data-file-label]');
  const show = () => {
    const f = input.files[0];
    zone.querySelector('.preview')?.remove();
    if (!f) return;
    if (label) label.textContent = `${f.name} (${(f.size / 1048576).toFixed(2)} ميجا)`;
    if (f.type.startsWith('image/')) {
      const img = document.createElement('img');
      img.className = 'preview'; img.alt = 'معاينة';
      img.src = URL.createObjectURL(f);
      zone.append(img);
    }
  };
  input.addEventListener('change', show);
  ['dragenter', 'dragover'].forEach((e) => zone.addEventListener(e, () => zone.classList.add('is-over')));
  ['dragleave', 'drop'].forEach((e) => zone.addEventListener(e, () => zone.classList.remove('is-over')));
}
export const dropzone = (name, labelText, accept = 'image/*,application/pdf', required = false) => html`
  <div class="dropzone" data-dropzone>
    <input type="file" name="${name}" accept="${accept}" ${required ? 'required' : ''} aria-label="${labelText}">
    <div style="color:var(--nile-600)">${icon('upload')}</div>
    <b data-file-label>${labelText}</b>
    <div class="tiny muted">اسحب الملف هنا أو اضغط للاختيار · JPG / PNG / WEBP / PDF · حتى 5 ميجا</div>
  </div>`;


/* ───────────── account security (server-enforced gates + 2FA) ───────────── */
let gateOpen = false;
/** Shown when the server says a temporary password must be replaced, or staff must enrol in 2FA. Cannot be dismissed. */
export function accountGate(code) {
  if (gateOpen || document.querySelector('.modal-backdrop[data-locked]')) return;
  gateOpen = true;
  if (code === 'MFA_SETUP_REQUIRED') return mfaSetupModal({ forced: true });
  if (code === 'EMAIL_REQUIRED') {
    // servants from before e-mail sign-in: add an e-mail once, then sign in with it from now on
    const em = modal({
      title: 'أضف بريدك الإلكتروني', locked: true,
      body: html`<p class="muted" style="margin-top:0">الدخول على الموقع أصبح بالبريد الإلكتروني وكلمة المرور. أضف بريدك مرة واحدة لتكمل.</p>
        <form id="gate-email" class="stack">
          <div class="field"><label>البريد الإلكتروني</label><input class="input" type="email" name="email" dir="ltr" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="name@gmail.com" required></div>
          <div class="panel-note danger" id="gate-err" hidden></div>
        </form>`,
      foot: html`<button class="btn btn-ghost" id="gate-out">${icon('logout')} خروج</button><button class="btn btn-primary" id="gate-save">حفظ</button>`
    });
    em.$('#gate-out').onclick = () => logout();
    em.$('#gate-save').onclick = (e) => withLoading(e.currentTarget, async () => {
      try {
        await api.patch('/api/auth/me', formData(em.$('#gate-email')));
        toast('تم حفظ البريد الإلكتروني. ادخل به من الآن.', 'success');
        location.reload();
      } catch (err) { em.$('#gate-err').hidden = false; em.$('#gate-err').textContent = err.message; }
    });
    return;
  }
  const m = modal({
    title: 'غيّر كلمة المرور المؤقتة', locked: true,
    body: html`<p class="muted" style="margin-top:0">لحماية حسابك، اختر كلمة مرور جديدة خاصة بك قبل المتابعة.</p>
      <form id="gate-pw" class="stack">
        <div class="field"><label>كلمة المرور المؤقتة</label><input class="input" type="password" name="currentPassword" autocomplete="current-password" required></div>
        <div class="field"><label>كلمة المرور الجديدة</label><input class="input" type="password" name="newPassword" autocomplete="new-password" required><span class="hint">8 أحرف على الأقل، حروف وأرقام</span></div>
        <div class="field"><label>تأكيد كلمة المرور</label><input class="input" type="password" name="confirmPassword" autocomplete="new-password" required></div>
        <div class="panel-note danger" id="gate-err" hidden></div>
      </form>`,
    foot: html`<button class="btn btn-ghost" id="gate-out">${icon('logout')} خروج</button><button class="btn btn-primary" id="gate-save">حفظ كلمة المرور</button>`
  });
  m.$('#gate-out').onclick = () => logout();
  m.$('#gate-save').onclick = (e) => withLoading(e.currentTarget, async () => {
    try {
      await api.post('/api/auth/me/password', formData(m.$('#gate-pw')));
      toast('تم تغيير كلمة المرور', 'success');
      location.reload();
    } catch (err) { m.$('#gate-err').hidden = false; m.$('#gate-err').textContent = err.message; }
  });
}

export async function mfaSetupModal({ forced = false, onDone } = {}) {
  let setup;
  try { setup = await api.post('/api/auth/mfa/setup'); } catch (e) { gateOpen = false; return toastError(e); }
  const grouped = setup.secret.match(/.{1,4}/g).join(' ');
  const m = modal({
    title: 'تفعيل التحقق بخطوتين', locked: forced,
    body: html`${forced ? html`<div class="panel-note warn" style="margin-bottom:14px">${icon('shield')}<span>التحقق بخطوتين إلزامي لحسابات الإدارة.</span></div>` : ''}
      <ol class="stack" style="--gap:10px;padding-inline-start:20px;margin:0">
        <li>ثبّت تطبيق مصادقة على هاتفك (Google Authenticator أو Microsoft Authenticator).</li>
        <li>أضف حساباً جديداً بالمفتاح التالي (أو افتح الرابط من الهاتف):
          <div class="code-pill" style="margin-top:8px;font-size:1rem"><b class="num">${grouped}</b><button type="button" class="btn btn-sm btn-ghost" id="mfa-copy">${icon('copy')}</button></div>
          <div style="margin-top:6px"><a class="small" href="${setup.otpauth}">فتح في تطبيق المصادقة</a></div></li>
        <li>اكتب الرمز المكوّن من 6 أرقام الظاهر في التطبيق.</li>
      </ol>
      <div class="field" style="margin-top:14px"><input class="input num" id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" style="font-size:1.4rem;letter-spacing:.3em;text-align:center"></div>
      <div class="panel-note danger" id="mfa-err" hidden></div>`,
    foot: html`${forced ? html`<button class="btn btn-ghost" id="mfa-out">${icon('logout')} خروج</button>` : html`<button class="btn btn-ghost" data-close>إلغاء</button>`}<button class="btn btn-primary" id="mfa-ok">تفعيل</button>`
  });
  m.$('#mfa-copy').onclick = () => copyText(setup.secret);
  m.$('#mfa-out')?.addEventListener('click', () => logout());
  m.$('#mfa-ok').onclick = (e) => withLoading(e.currentTarget, async () => {
    try {
      await api.post('/api/auth/mfa/enable', { code: m.$('#mfa-code').value });
      toast('تم تفعيل التحقق بخطوتين', 'success');
      if (forced) location.reload(); else { m.close(); onDone?.(); }
    } catch (err) { m.$('#mfa-err').hidden = false; m.$('#mfa-err').textContent = err.message; }
  });
}

/** Staff "my account" dialog: change password + two-factor. */
export async function accountModal() {
  const me = await getMe(true);
  const m = modal({
    title: 'حسابي والأمان',
    body: html`<dl class="kv" style="margin-bottom:16px"><dt>الاسم</dt><dd>${me.fullName}</dd><dt>الدور</dt><dd>${me.roleName}</dd></dl>
      <div class="card card-pad stack" style="--gap:10px">
        <div class="row-between"><b>${icon('shield')} التحقق بخطوتين</b>${me.mfaEnabled ? html`<span class="badge success">مفعّل</span>` : html`<span class="badge warn">غير مفعّل</span>`}</div>
        <p class="small muted" style="margin:0">يطلب رمزاً من تطبيق على هاتفك عند الدخول، فلا يكفي معرفة كلمة المرور لسرقة الحساب.</p>
        ${me.mfaEnabled ? html`<form id="mfa-off" class="form-grid"><input class="input" type="password" name="password" placeholder="كلمة المرور" autocomplete="current-password"><input class="input num" name="code" placeholder="رمز التطبيق" inputmode="numeric" maxlength="6"><button class="btn btn-ghost" type="submit" style="color:var(--danger)">إيقاف التحقق بخطوتين</button></form>`
          : html`<button class="btn btn-primary" id="mfa-on" style="justify-self:start">تفعيل التحقق بخطوتين</button>`}
      </div>
      <form id="acc-pw" class="card card-pad stack" style="--gap:10px;margin-top:14px">
        <b>${icon('key')} تغيير كلمة المرور</b>
        <input class="input" type="password" name="currentPassword" placeholder="كلمة المرور الحالية" autocomplete="current-password" required>
        <input class="input" type="password" name="newPassword" placeholder="كلمة المرور الجديدة" autocomplete="new-password" required>
        <input class="input" type="password" name="confirmPassword" placeholder="تأكيد كلمة المرور" autocomplete="new-password" required>
        <button class="btn" type="submit" style="justify-self:start">حفظ</button>
      </form>`
  });
  m.$('#mfa-on')?.addEventListener('click', () => { m.close(); mfaSetupModal({ onDone: () => accountModal() }); });
  m.$('#mfa-off')?.addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(e.submitter, async () => {
      try { await api.post('/api/auth/mfa/disable', formData(e.target)); toast('تم إيقاف التحقق بخطوتين'); m.close(); accountModal(); } catch (err) { toastError(err); }
    });
  });
  m.$('#acc-pw').addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(e.submitter, async () => {
      try { await api.post('/api/auth/me/password', formData(e.target)); toast('تم تغيير كلمة المرور', 'success'); e.target.reset(); } catch (err) { toastError(err); }
    });
  });
}

/** Call once on boot of every signed-in shell. */
export function enforceAccountGate(me) {
  if (!me) return;
  if (me.mustChangePassword) accountGate('PASSWORD_CHANGE_REQUIRED');
  else if (me.mfaRequired) accountGate('MFA_SETUP_REQUIRED');
  else if (me.emailRequired) accountGate('EMAIL_REQUIRED');
}
