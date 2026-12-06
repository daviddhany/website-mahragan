// Secretary desk: fast one-payment-per-order verification.
import { enforceAccountGate, accountModal } from './core.js';
import { bindPill } from './motion.js';
import { openWalletDesk, canManageWallet } from './wallet-staff.js';
import { html, mount, $, $$, api, qs, icon, getMe, logout, toast, toastError, confirmDialog, withLoading, money, num, date, ago, payBadge, PAY, empty, loader, debounce, getSocket, phone } from './core.js';
import { installRipple } from './celebrate.js';

const state = { status: 'pending_verification', q: '', items: [], current: null, counts: {} };
let me;

async function loadQueue(selectFirst = false) {
  const data = await api.get(`/api/admin/payments${qs({ status: state.status === 'all' ? '' : state.status, q: state.q, limit: 100 })}`);
  state.items = data.items;
  state.counts = data.counts || {};
  renderTabs();
  mount('#queue', state.items.length ? html`${state.items.map((p) => html`
    <div class="queue-item ${String(p._id) === String(state.current) ? 'is-active' : ''}" data-id="${p._id}" tabindex="0" role="button">
      <div class="row-between"><b class="num">${p.order?.orderNumber}</b><span class="amt">${money(p.amount)}</span></div>
      <div class="row-between small"><span>${p.servant?.fullName} <span class="code-tag tiny">${p.servant?.servantCode || ''}</span></span>${state.status === 'all' ? payBadge(p.status) : html`<span class="tiny muted">${ago(p.submittedAt || p.updatedAt)}</span>`}</div>
      <div class="tiny muted">${p.servant?.church?.name || ''}${p.attempts > 1 ? ` · محاولة رقم ${p.attempts}` : ''}</div>
    </div>`)}` : empty(state.status === 'pending_verification' ? 'لا توجد مدفوعات بانتظار المراجعة 🎉' : 'لا توجد نتائج', '', 'check'));
  if (selectFirst) {
    const first = state.items[0];
    if (first) open(first._id); else mount('#review', empty('القائمة فارغة', 'ستظهر إثباتات الدفع الجديدة هنا تلقائياً', 'inbox'));
  }
}

let lastDeskPill = null;
function renderTabs() {
  const c = (k) => (state.counts[k] || {}).n || 0;
  mount('#tabs', html`${[['pending_verification', 'بانتظار المراجعة', c('pending_verification')], ['confirmed', 'مؤكدة'], ['rejected', 'مرفوضة'], ['awaiting_payment', 'لم يُرسل إثبات'], ['all', 'الكل']]
    .map(([k, l, n]) => html`<button class="${state.status === k ? 'is-active' : ''}" data-tab="${k}" role="tab">${l}${n ? html`<span class="n num">${n}</span>` : ''}</button>`)}`);
  const res = bindPill($('#tabs'), { variant: 'fill', selector: 'button.is-active', from: lastDeskPill && lastDeskPill.__st });
  lastDeskPill = res.pill;
}

async function open(id) {
  state.current = id;
  history.replaceState(null, '', `#${id}`);
  $$('.queue-item').forEach((q) => q.classList.toggle('is-active', q.dataset.id === String(id)));
  mount('#review', loader());
  let p;
  try { p = await api.get(`/api/admin/payments/${id}`); } catch (e) { return mount('#review', empty('تعذّر التحميل', e.message, 'alert')); }
  const o = p.order;
  const s = p.servant;
  const pending = p.status === 'pending_verification';
  const isPdf = p.proof?.mime === 'application/pdf';
  const proofUrl = `/api/files/payment/${p._id}`;
  mount('#review', html`
    <div class="row-between">
      <div><h2 style="margin:0">طلب <span class="num">${o.orderNumber}</span></h2><div class="small muted">أُنشئ ${date(o.createdAt, true)}${p.submittedAt ? ` · أُرسل الإثبات ${ago(p.submittedAt)}` : ''}</div></div>
      <div class="row">${payBadge(p.status)}${o.status === 'cancelled' ? html`<span class="badge danger">الطلب ملغي</span>` : ''}</div>
    </div>
    <div class="review-grid">
      <div class="proof-stage">
        ${p.proof ? (isPdf ? html`<iframe src="${proofUrl}" title="إثبات الدفع"></iframe>` : html`<img src="${proofUrl}" alt="إثبات التحويل" id="proof-img">`)
          : html`<div class="empty" style="color:#cbd5d9">${icon('file')}<span>لم يُرفع إثبات بعد</span></div>`}
        ${p.proof ? html`<div class="stage-tools"><a class="btn btn-sm" href="${proofUrl}" target="_blank" rel="noopener">${icon('eye')} فتح في نافذة</a></div>` : ''}
      </div>
      <div class="stack">
        <div class="card card-pad">
          <div class="row-between"><span class="label">المبلغ المطلوب</span><span class="amount-check" style="font-family:var(--font-display);font-size:1.7rem;font-weight:700;color:var(--nile-700)">${money(p.amount)}</span></div>
          <div class="small muted">${o.walletUsed ? `تأكد أن المبلغ في الإيصال = المطلوب بعد خصم ${num(o.walletUsed)} ج.م من محفظة الخادم.` : 'تأكد أن المبلغ في الإيصال = إجمالي الطلب كاملاً (دفعة واحدة لكل العناصر).'}</div>
          ${p.senderName || p.senderReference ? html`<hr class="divider"><dl class="kv"><dt>اسم المحوِّل</dt><dd>${p.senderName || '—'}</dd><dt>مرجع العملية</dt><dd class="num">${p.senderReference || '—'}</dd></dl>` : ''}
        </div>
        <div class="card card-pad"><h3>الخادم</h3>
          <dl class="kv"><dt>الاسم</dt><dd>${s.fullName}</dd><dt>كود الخادم</dt><dd><b class="code-tag">${s.servantCode || '—'}</b></dd><dt>الموبايل</dt><dd>${phone(s.phone)}</dd><dt>الكنيسة</dt><dd>${s.church?.name || '—'}</dd><dt>المنطقة</dt><dd>${s.district?.name || '—'}</dd></dl>
          ${canManageWallet(me) ? html`<button class="btn btn-soft btn-sm" id="open-wallet" style="margin-top:8px">${icon('wallet')} محفظة الخادم / استرداد</button>` : ''}</div>
        <div class="card"><div class="card-head"><h3>تفاصيل الطلب</h3><span class="small muted"><span class="num">${o.items.length}</span> عناصر</span></div>
          <table class="table"><tbody>${o.items.map((i) => html`<tr><td><b>${i.activityName}</b><div class="tiny muted">${i.teamName}</div></td><td class="num">× ${i.quantity}</td><td>${money(i.subtotal)}</td></tr>`)}
          <tr><td colspan="2"><b>الإجمالي</b></td><td><b>${money(o.total)}</b></td></tr>
          ${o.walletUsed ? html`<tr><td colspan="2">${icon('wallet')} مدفوع من المحفظة</td><td>− ${money(o.walletUsed)}</td></tr><tr><td colspan="2"><b>المطلوب بالتحويل</b></td><td><b>${money(p.amount)}</b></td></tr>` : ''}
          ${o.refundedAmount ? html`<tr><td colspan="2">مسترد إلى المحفظة</td><td>${money(o.refundedAmount)}</td></tr>` : ''}</tbody></table></div>
        <div class="card card-pad"><h3>سجل المراجعة</h3>
          <ul class="history-list">${p.history.slice().reverse().map((h, ri) => {
            const idx = p.history.length - 1 - ri;
            return html`<li class="${h.action}"><div><b>${{ created: 'إنشاء الطلب', submitted: 'إرسال إثبات', confirmed: 'تأكيد', rejected: 'رفض', cancelled: 'إلغاء', adjusted: 'تعديل الكمية' }[h.action]}</b>
              <span class="tiny muted">${date(h.at, true)}${h.by ? ` · ${h.by.fullName}` : ''}</span>
              ${h.note ? html`<div class="small">${h.note}</div>` : ''}
              ${h.hasProof ? html`<a class="tiny" href="${proofUrl}?h=${idx}" target="_blank" rel="noopener">${icon('file')} الإثبات المرفوع</a>` : ''}</div></li>`;
          })}</ul></div>
      </div>
    </div>
    ${pending && o.status === 'active' ? html`<div class="decision-bar">
      <span class="small muted">هل الإيصال صحيح ويطابق <b>${money(p.amount)}</b>؟</span><span class="spacer"></span>
      <button class="btn btn-danger btn-lg" id="reject">${icon('x')} رفض مع السبب <span class="kbd">R</span></button>
      <button class="btn btn-success btn-lg" id="confirm">${icon('check')} تأكيد الدفع <span class="kbd">C</span></button>
    </div>` : p.status !== 'pending_verification' && p.reviewedBy ? html`<div class="panel-note ${p.status === 'confirmed' ? 'success' : 'danger'}">${icon(p.status === 'confirmed' ? 'check' : 'x')}<span>${p.status === 'confirmed' ? 'تم التأكيد' : 'تم الرفض'} بواسطة ${p.reviewedBy.fullName} · ${date(p.reviewedAt, true)}${p.rejectionReason ? ` — ${p.rejectionReason}` : ''}</span></div>` : ''}`);
  $('#proof-img')?.addEventListener('click', (e) => e.currentTarget.classList.toggle('zoomed'));
  $('#open-wallet')?.addEventListener('click', () => openWalletDesk({ servantId: s._id }));
  $('#confirm')?.addEventListener('click', () => decide('confirm'));
  $('#reject')?.addEventListener('click', () => decide('reject'));
}

async function decide(kind) {
  const id = state.current;
  const p = state.items.find((x) => String(x._id) === String(id));
  const label = p ? `${p.order?.orderNumber} (${num(p.amount)} ج.م)` : '';
  let reason;
  if (kind === 'confirm') {
    if (!(await confirmDialog({ title: 'تأكيد الدفع؟', message: `سيتم تأكيد دفع الطلب ${label} بالكامل وفتح تسجيل المخدومين لكل عناصره.`, confirmText: 'نعم، تأكيد' }))) return;
  } else {
    reason = await confirmDialog({ title: 'رفض إثبات الدفع', message: `الطلب ${label}. سيظهر السبب للخادم ويمكنه رفع إثبات جديد.`, danger: true, confirmText: 'رفض', input: { label: 'سبب الرفض (إلزامي)', required: true, placeholder: 'مثال: المبلغ المحوّل أقل من إجمالي الطلب', error: 'سبب الرفض مطلوب' } });
    if (!reason) return;
  }
  const btn = $(kind === 'confirm' ? '#confirm' : '#reject');
  await withLoading(btn, async () => {
    try {
      await api.post(`/api/admin/payments/${id}/${kind}`, kind === 'reject' ? { reason } : {});
      toast(kind === 'confirm' ? 'تم تأكيد الدفع ✓' : 'تم رفض الإثبات وإبلاغ الخادم', kind === 'confirm' ? 'success' : 'info');
      const idx = state.items.findIndex((x) => String(x._id) === String(id));
      await loadQueue(false);
      const next = state.status === 'pending_verification' ? state.items[Math.min(idx, state.items.length - 1)] : state.items.find((x) => String(x._id) === String(id));
      if (next) open(next._id); else mount('#review', empty('أنهيت كل المراجعات 🎉', 'ستظهر الإثباتات الجديدة تلقائياً', 'check'));
    } catch (e) { toastError(e); if (e.status === 409) { loadQueue(); open(id); } }
  });
}

installRipple();
(async () => {
  api.onUnauthorized = () => { location.href = '/login?next=/desk'; };
  me = await getMe();
  if (!me) return;
  $('#who').textContent = `${me.fullName} · ${me.roleName}`;
  enforceAccountGate(me);
  $('#hint').innerHTML = html`اختصارات: <span class="kbd">C</span> تأكيد · <span class="kbd">R</span> رفض · <span class="kbd">J</span>/<span class="kbd">K</span> التالي/السابق`.s;
  const isAdmin = me.isStaff && me.permissions.some((p) => p === '*' || p === 'dashboard.view' || p === 'orders.manage');
  mount('#top-links', html`${canManageWallet(me) ? html`<button class="btn btn-sm btn-primary" id="wallet-desk">${icon('wallet')} المحافظ والاسترداد</button>` : ''}${isAdmin ? html`<a class="btn btn-sm" href="/admin">${icon('grid')} لوحة الإدارة</a>` : ''}<button class="btn btn-sm btn-ghost" id="my-account">${icon('shield')} حسابي</button><button class="btn btn-sm btn-ghost" id="logout">${icon('logout')} خروج</button>`);
  $('#logout').addEventListener('click', logout);
  $('#my-account').addEventListener('click', () => accountModal());
  $('#wallet-desk')?.addEventListener('click', () => openWalletDesk());

  $('#tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (!t) return;
    state.status = t.dataset.tab;
    loadQueue(true);
  });
  $('#queue').addEventListener('click', (e) => { const q = e.target.closest('[data-id]'); if (q) open(q.dataset.id); });
  $('#queue').addEventListener('keydown', (e) => { const q = e.target.closest('[data-id]'); if (q && e.key === 'Enter') open(q.dataset.id); });
  $('#q').addEventListener('input', debounce((e) => { state.q = e.target.value.trim(); loadQueue(true); }, 300));
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || document.querySelector('.modal-backdrop') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if ((k === 'c' || k === 'ؤ') && $('#confirm')) { e.preventDefault(); decide('confirm'); }
    if ((k === 'r' || k === 'ق') && $('#reject')) { e.preventDefault(); decide('reject'); }
    if (k === 'j' || k === 'k' || k === 'ت' || k === 'ن') {
      const i = state.items.findIndex((x) => String(x._id) === String(state.current));
      const n = state.items[i + (k === 'j' || k === 'ت' ? 1 : -1)];
      if (n) open(n._id);
    }
  });

  const deep = location.hash.slice(1);
  await loadQueue(!/^[a-f0-9]{24}$/.test(deep));
  if (/^[a-f0-9]{24}$/.test(deep)) open(deep);

  try {
    const socket = await getSocket();
    socket.on('payment:queue', (p) => {
      toast(`إثبات جديد: الطلب ${p.orderNumber}`, 'info');
      if (state.status === 'pending_verification' || state.status === 'all') loadQueue(!state.current);
    });
    socket.on('payment:reviewed', () => loadQueue(false));
  } catch { setInterval(() => loadQueue(false), 30000); }
})();

export { PAY };
