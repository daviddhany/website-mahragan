// Servant app (hash-routed SPA).
import {
  html, mount, $, $$, api, icon, getMe, logout, toast, toastError, modal, confirmDialog, withLoading, formData,
  money, moneyText, num, date, ago, payBadge, PAY, GENDER, GENDER_RULE, cover, empty, loader, deadline, hashRouter,
  uuid, copyText, getSocket, bindDropzone, dropzone, showFieldErrors, phone, phoneInput, enforceAccountGate
} from './core.js';
import { renderMarket, renderActivity } from './market.js';
import { SupportClient } from './support-client.js';
import { bindPill, countUp } from './motion.js';
import { flyToCart, burst, successMark, installRipple } from './celebrate.js';
let tabsPill = null;

const view = $('#view');
let me;
let settings = {};

const NAV = [
  ['#/', 'home', 'الرئيسية'], ['#/market', 'store', 'الأنشطة'], ['#/orders', 'receipt', 'طلباتي'],
  ['#/register', 'child', 'تسجيل المخدومين'], ['#/support', 'chat', 'الدعم']
];

function setActive() {
  const h = location.hash || '#/';
  const key = h === '#/' ? '#/' : `#/${h.split('/')[1]}`;
  const map = { '#/activity': '#/market', '#/children': '#/register', '#/checkout': '#/orders', '#/cart': '#/market', '#/wallet': '#/' };
  const active = map[key] || key;
  $$('#tabs a, #bottom-nav a').forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === active));
  tabsPill?.sync();
  scrollTo({ top: 0 });
}

async function refreshCartCount() {
  try {
    const c = await api.get('/api/me/cart');
    const btn = $('#cart-btn');
    const before = btn.querySelector('.count')?.textContent || '0';
    btn.innerHTML = html`${icon('cart')}${c.count ? html`<span class="count">${c.count}</span>` : ''}`.s;
    if (String(c.count || 0) !== before) btn.querySelector('.count')?.classList.add('fx-bump');
  } catch { /* ignore */ }
}

function pageTitle(title, sub = '', actions = '') {
  return html`<div class="page-title"><div><h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ''}</div>${actions ? html`<div class="row">${actions}</div>` : ''}</div>`;
}

/* ───────────── overview ───────────── */
async function overview() {
  mount(view, loader());
  const o = await api.get('/api/me/overview');
  const pct = o.purchasedSeats ? Math.round((o.registeredSeats / o.purchasedSeats) * 100) : 0;
  const first = me.fullName.split(' ')[0];
  mount(view, html`
    <section class="welcome">
      <p>${new Date().getHours() < 12 ? 'صباح الخير' : 'مساء الخير'}،</p>
      <h1>أهلاً ${first} 👋</h1>
      <p>${settings.festivalName || ''} — كل ما تحتاجه لمخدوميك في مكان واحد.</p>
      ${o.servantCode ? html`<div class="code-chip" title="كود الخادم">${icon('tag')} كودك <b class="num">${o.servantCode}</b>
        <button class="btn btn-sm" data-copy="${o.servantCode}" aria-label="نسخ الكود">${icon('copy')}</button></div>` : ''}
      <div class="row">
        <a class="btn btn-accent" href="#/market">${icon('store')} تصفّح الأنشطة</a>
        <a class="btn" style="--b-bg:rgba(255,255,255,.12);--b-fg:#fff;--b-bd:transparent" href="#/register">${icon('child')} سجّل مخدوميك</a>
      </div>
    </section>
    ${o.churchRetired ? html`<div class="panel-note warn" role="status" style="margin-top:14px">${icon('alert')} كنيستك لم تعد ضمن قائمة كنائس الإيبارشية الرسمية.
      <a href="#/profile"><b>اختر كنيستك من القائمة الجديدة</b></a> وسيصلك كود خادم جديد.</div>` : ''}

    ${o.actionNeeded.length ? html`<div class="card card-pad" style="margin-top:18px;border-color:var(--saffron-200);background:var(--saffron-100)">
      <div class="row-between"><div><b>${icon('alert')} طلبات تحتاج إجراء منك</b><div class="small muted">ادفع أو أعد رفع إثبات الدفع لتفعيل التسجيل</div></div></div>
      <div class="stack" style="--gap:8px;margin-top:12px">${o.actionNeeded.map((a) => html`
        <a class="row-between card" style="padding:12px 16px;text-decoration:none;color:inherit" href="#/orders/${a._id}">
          <span><b class="num">${a.orderNumber}</b> · ${money(a.total)}</span>${payBadge(a.paymentStatus)}</a>`)}</div></div>` : ''}

    <div class="grid grid-4" style="margin-top:18px">
      <div class="card stat"><span class="stat-icon">${icon('receipt')}</span><span class="stat-label">طلبات مؤكدة</span><span class="stat-value num">${o.ordersByStatus.confirmed || 0}</span><span class="stat-foot">${money(o.totalSpent)} مدفوع</span></div>
      <div class="card stat"><span class="stat-icon">${icon('clock')}</span><span class="stat-label">قيد المراجعة</span><span class="stat-value num">${o.ordersByStatus.pending_verification || 0}</span><span class="stat-foot">في انتظار السكرتارية</span></div>
      <div class="card stat"><span class="stat-icon">${icon('child')}</span><span class="stat-label">مخدومين مسجلين</span><span class="stat-value num">${o.registeredSeats}</span><span class="stat-foot">من <span class="num">${o.purchasedSeats}</span> مكان مدفوع</span></div>
      <div class="card stat"><span class="stat-icon">${icon('cart')}</span><span class="stat-label">في السلة</span><span class="stat-value num">${o.cartCount}</span><span class="stat-foot"><a href="#/cart">عرض السلة</a></span></div>
    </div>

    <a class="card wallet-strip" href="#/wallet" style="margin-top:18px">
      <span class="stat-icon">${icon('wallet')}</span>
      <span style="flex:1;min-width:0"><b>محفظتي</b><span class="tiny muted" style="display:block">المبالغ المستردة ورصيدك المضاف — تُستخدم في أي طلب جديد</span></span>
      <b class="price">${money(o.walletBalance || 0)}</b></a>

    ${o.activityCodes.length ? html`<div class="card card-pad" style="margin-top:18px">
      <div class="row-between"><h3 style="margin:0">${icon('tag')} أكوادك في الأنشطة</h3><span class="tiny muted">كود الخادم + كود النشاط</span></div>
      <div class="row" style="margin-top:12px;gap:10px">${o.activityCodes.map((c) => html`<span class="code-pill ${c.paid ? '' : 'is-pending'}" title="${c.paid ? 'مدفوع' : 'بانتظار تأكيد الدفع'}">
        <b class="num">${c.code}</b><span>${c.activity}</span></span>`)}</div></div>` : ''}

    <div class="grid grid-2" style="margin-top:18px">
      <div class="card card-pad">
        <div class="row-between"><h3 style="margin:0">تقدّم التسجيل</h3><a class="small" href="#/register">سجّل الآن</a></div>
        <div class="row" style="margin-top:16px;gap:18px">
          <div class="progress-ring" style="--p:${pct}"><span>${pct}%</span></div>
          <div><b class="num">${o.registeredSeats}</b> مسجّل من <b class="num">${o.purchasedSeats}</b> مكان مدفوع
            <div class="small muted">${o.purchasedSeats - o.registeredSeats > 0 ? `باقي ${o.purchasedSeats - o.registeredSeats} مكان بانتظار أسماء المخدومين` : o.purchasedSeats ? 'أحسنت! سجلت كل الأماكن' : 'لا توجد أماكن مدفوعة بعد'}</div></div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>آخر التسجيلات</h3><a class="small" href="#/children">الكل</a></div>
        ${o.recentRegistrations.length ? html`<div>${o.recentRegistrations.map((r) => html`<div class="row-between" style="padding:10px 20px;border-bottom:1px solid var(--line-2)">
          <span><b>${r.child}</b><div class="tiny muted">${r.activity} · ${r.team}</div></span><span class="tiny muted">${ago(r.at)}</span></div>`)}</div>`
          : empty('لا توجد تسجيلات بعد', 'بعد تأكيد الدفع سجّل مخدوميك من هنا', 'child')}
      </div>
    </div>`);
  view.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
}

/* ───────────── marketplace ───────────── */
function market() {
  mount(view, html`${pageTitle('الأنشطة', settings.marketplaceOpen === false ? 'المتجر مغلق حالياً' : 'اختر النشاط ثم الفريق وعدد المخدومين')}<div id="mk"></div>`);
  renderMarket($('#mk'), { href: (id) => `#/activity/${id}` });
}
function activity(id) {
  renderActivity(view, id, {
    mode: 'servant', backHref: '#/market',
    onAdd: (teamId, quantity, btn) => withLoading(btn, async () => {
      try {
        await api.post('/api/me/cart/items', { teamId, quantity });
        // the button turns into a green check while a dot flies into the cart
        const label = btn.innerHTML;
        btn.classList.add('fx-added'); btn.innerHTML = html`${icon('check')} تمت الإضافة`.s;
        setTimeout(() => { btn.classList.remove('fx-added'); btn.innerHTML = label; }, 1600);
        await flyToCart(btn);
        await refreshCartCount();
        const m = modal({
          title: 'تمت الإضافة إلى السلة',
          body: html`<p style="margin:0">تقدر تكمل التسوق وتضيف فرقاً من أنشطة أخرى، وكلها هتتدفع مرة واحدة.</p>`,
          foot: html`<button class="btn btn-ghost" data-close>متابعة التسوق</button><a class="btn btn-primary" href="#/cart">${icon('cart')} الذهاب للسلة</a>`
        });
        m.el.addEventListener('click', (e) => { if (e.target.closest('a')) m.close(); });
      } catch (e) { toastError(e); }
    })
  });
}

/* ───────────── cart ───────────── */
async function cart() {
  mount(view, loader());
  const c = await api.get('/api/me/cart');
  if (!c.items.length) {
    return mount(view, html`${pageTitle('سلة المشتريات')}<div class="card">${empty('السلة فارغة', 'أضف فرقاً من الأنشطة المختلفة ثم ادفعها مرة واحدة', 'cart', html`<a class="btn btn-primary" href="#/market">تصفّح الأنشطة</a>`)}</div>`);
  }
  const unitWord = (i, n) => (i.unit === 'team' ? (n === 1 ? 'فريق' : 'فرق') : (n === 1 ? 'مخدوم' : 'مخدومين'));
  mount(view, html`${pageTitle('سلة المشتريات', `${c.items.length} عناصر`)}
    <div class="cart-layout">
      <div class="card">${c.items.map((i) => html`
        <div class="cart-item" data-item="${i._id}">
          <div class="cart-thumb">${i.activity ? cover({ ...i.activity, category: { color: i.activity.color } }, { title: false }) : ''}</div>
          <div class="stack" style="--gap:8px;min-width:0">
            <div class="row-between" style="align-items:start"><div><b>${i.activity ? i.activity.name : 'عنصر غير متاح'}</b>
              <div class="small muted">${i.team ? i.team.name : ''} ${i.team ? html`· <span class="badge plain">${GENDER_RULE[i.team.genderRule]}</span>` : ''}</div></div>
              <button class="btn btn-ghost btn-icon btn-sm" data-remove aria-label="حذف">${icon('trash')}</button></div>
            ${i.unit === 'team' ? html`<div class="panel-note small">${icon('users')}<span>تشتري الفريق كاملاً (حتى <b class="num">${i.squadMax}</b> أعضاء للفريق). كل فريق يأخذ كوداً خاصاً بعد تأكيد الدفع.</span></div>` : ''}
            ${i.activity ? deadline(i.activity.purchaseDeadline, 'الشراء حتى') : ''}
            ${i.blockedReason ? html`<div class="panel-note danger small">${i.blockedReason} — احذف العنصر للمتابعة</div>` : ''}
            ${i.warning ? html`<div class="panel-note warn small">${i.warning} — قلّل الكمية</div>` : ''}
            <div class="row-between">
              <div class="stack" style="--gap:4px"><span class="tiny muted">${i.unit === 'team' ? 'عدد الفرق' : 'عدد المخدومين'}</span><div class="qty"><button type="button" data-step="1" aria-label="زيادة">+</button><input type="number" min="1" max="${c.maxQuantityPerItem}" value="${i.quantity}" data-qty aria-label="${i.unit === 'team' ? 'عدد الفرق' : 'عدد المخدومين'}"><button type="button" data-step="-1" aria-label="إنقاص">−</button></div></div>
              <div style="text-align:end"><div class="tiny muted">${money(i.unitPrice)} ${i.unit === 'team' ? 'للفريق' : 'للمخدوم'} × <span class="num">${i.quantity}</span> ${unitWord(i, i.quantity)}</div><b class="price">${money(i.subtotal)}</b></div>
            </div>
          </div>
        </div>`)}</div>
      <aside class="card card-pad">
        <h3>ملخص الطلب</h3>
        ${c.items.filter((i) => i.available).map((i) => html`<div class="summary-line small"><span>${i.activity.name} – ${i.team.name} × <span class="num">${i.quantity}</span> ${unitWord(i, i.quantity)}</span><span>${money(i.subtotal)}</span></div>`)}
        <div class="summary-total"><span>الإجمالي</span><span>${money(c.total)}</span></div>
        ${c.walletBalance > 0 ? html`<div class="panel-note success small" style="margin-top:14px">${icon('wallet')}<span>في محفظتك <b>${money(c.walletBalance)}</b> — تقدر تستخدمها في الخطوة الجاية.</span></div>` : ''}
        <div class="panel-note small" style="margin:14px 0">${icon('wallet')}<span>طلب واحد ودفعة واحدة بانستاباي لكل العناصر. ${c.reservationMode === 'hold_on_checkout' ? 'سيتم حجز الأماكن لك فور إنشاء الطلب.' : ''}</span></div>
        <a class="btn btn-primary btn-lg btn-block ${c.canCheckout ? '' : 'is-disabled'}" href="${c.canCheckout ? '#/checkout' : '#/cart'}" ${c.canCheckout ? '' : 'aria-disabled="true" style="opacity:.5;pointer-events:none"'}>متابعة لإتمام الطلب</a>
        <a class="btn btn-ghost btn-block" href="#/market" style="margin-top:8px">متابعة التسوق</a>
      </aside>
    </div>`);

  const update = async (itemId, quantity) => {
    try { await api.patch(`/api/me/cart/items/${itemId}`, { quantity }); cart(); refreshCartCount(); } catch (e) { toastError(e); cart(); }
  };
  view.querySelectorAll('[data-item]').forEach((row) => {
    const id = row.dataset.item;
    const q = row.querySelector('[data-qty]');
    row.querySelector('[data-remove]').addEventListener('click', async () => {
      try { await api.del(`/api/me/cart/items/${id}`); toast('تم حذف العنصر'); cart(); refreshCartCount(); } catch (e) { toastError(e); }
    });
    row.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => update(id, Math.max(1, Number(q.value) + Number(b.dataset.step)))));
    q.addEventListener('change', () => update(id, Math.max(1, Number(q.value) || 1)));
  });
}

/* ───────────── checkout ───────────── */
async function checkout() {
  mount(view, loader());
  const c = await api.get('/api/me/cart');
  if (!c.items.length) { location.hash = '#/cart'; return; }
  const key = sessionStorage.getItem('checkoutKey') || uuid();
  sessionStorage.setItem('checkoutKey', key);
  mount(view, html`<a class="back-link" href="#/cart">${icon('arrow')} العودة للسلة</a>
    ${pageTitle('مراجعة الطلب وتأكيده', 'راجع العناصر قبل إنشاء الطلب. الأسعار محسوبة من النظام.')}
    <ol class="steps" style="margin-bottom:22px"><li class="done">السلة</li><li class="current">تأكيد الطلب</li><li>الدفع بانستاباي</li><li>مراجعة الدفع</li><li>تسجيل المخدومين</li></ol>
    <div class="cart-layout">
      <div class="card"><div class="table-wrap"><table class="table stack-sm">
        <thead><tr><th>النشاط</th><th>الفريق</th><th>العدد</th><th>سعر المخدوم</th><th>الإجمالي</th></tr></thead>
        <tbody>${c.items.map((i) => html`<tr><td data-label="النشاط"><b>${i.activity?.name}</b></td><td data-label="الفريق">${i.team?.name}</td>
          <td data-label="العدد" class="num">${i.quantity}</td><td data-label="سعر المخدوم">${money(i.unitPrice)}</td><td data-label="الإجمالي"><b>${money(i.subtotal)}</b></td></tr>`)}</tbody>
      </table></div></div>
      <aside class="card card-pad stack">
        <div class="summary-line"><span>إجمالي الطلب</span><span>${money(c.total)}</span></div>
        ${c.walletBalance > 0 ? html`<label class="wallet-use"><input type="checkbox" id="use-wallet" checked>
          <span><b>استخدم رصيد المحفظة</b><span class="tiny muted" style="display:block">رصيدك ${money(c.walletBalance)} · سيُخصم <b id="w-used">${money(Math.min(c.walletBalance, c.total))}</b></span></span></label>` : ''}
        <div class="summary-total" style="border:0;margin:0;padding:0"><span>المطلوب تحويله</span><span id="due">${money(c.total)}</span></div>
        <div class="panel-note small" id="due-note">${icon('info')}<span>بعد التأكيد سيُنشأ <b>طلب واحد</b> يغطي كل العناصر، وتدفعه <b>بتحويل واحد</b>.</span></div>
        ${c.canCheckout ? '' : html`<div class="panel-note danger small">بعض العناصر غير متاحة، عدّل السلة أولاً.</div>`}
        <button class="btn btn-primary btn-lg btn-block" id="place" ${c.canCheckout ? '' : 'disabled'}>تأكيد وإنشاء الطلب</button>
      </aside>
    </div>`);
  const useW = $('#use-wallet');
  const syncDue = () => {
    const used = useW && useW.checked ? Math.min(c.walletBalance, c.total) : 0;
    const due = Math.round((c.total - used) * 100) / 100;
    $('#due').textContent = moneyText(due);
    $('#due-note').innerHTML = (due === 0
      ? html`${icon('check')}<span>رصيد المحفظة يغطي الطلب كاملاً — سيتأكد الطلب فوراً بدون تحويل.</span>`
      : html`${icon('info')}<span>بعد التأكيد سيُنشأ <b>طلب واحد</b> يغطي كل العناصر، وتحوّل <b>${money(due)}</b> بتحويل واحد.</span>`).s;
  };
  useW?.addEventListener('change', syncDue);
  syncDue();
  $('#place').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try {
      const r = await api.post('/api/me/checkout', { checkoutKey: key, useWallet: !!(useW && useW.checked) });
      sessionStorage.removeItem('checkoutKey');
      refreshCartCount();
      await successMark(r.paymentStatus === 'confirmed' ? 'تم الطلب ودفعه من المحفظة' : `تم إنشاء الطلب ${r.orderNumber}`);
      toast(r.paymentStatus === 'confirmed' ? `تم إنشاء الطلب ${r.orderNumber} ودفعه بالكامل من المحفظة 🎉` : `تم إنشاء الطلب ${r.orderNumber}`, 'success');
      refreshCartCount();
      location.hash = `#/orders/${r.orderId}`;
    } catch (err) {
      toastError(err);
      if (err.status === 409 && err.data?.code !== 'CHECKOUT_IN_PROGRESS') sessionStorage.removeItem('checkoutKey');
    }
  }));
}

/* ───────────── orders ───────────── */
async function orders() {
  mount(view, loader());
  const list = await api.get('/api/me/orders');
  mount(view, html`${pageTitle('طلباتي', 'كل طلب له دفعة واحدة تغطي كل عناصره', html`<a class="btn btn-primary" href="#/market">${icon('plus')} طلب جديد</a>`)}
    ${list.length ? html`<div class="grid grid-2">${list.map((o) => html`
      <a class="card order-card" href="#/orders/${o._id}" style="text-decoration:none;color:inherit">
        <div class="row-between"><span class="order-no">${o.orderNumber}</span>${o.status === 'cancelled' ? html`<span class="badge">ملغي</span>` : payBadge(o.paymentStatus)}</div>
        <div class="small muted">${o.items.map((i) => `${i.activityName} – ${i.teamName} × ${i.quantity}`).join(' · ')}</div>
        ${o.paymentStatus === 'rejected' && o.rejectionReason ? html`<div class="panel-note danger small">سبب الرفض: ${o.rejectionReason}</div>` : ''}
        ${o.walletUsed || o.refundedAmount ? html`<div class="tiny muted">${o.walletUsed ? html`${icon('wallet')} ${money(o.walletUsed)} من المحفظة` : ''}${o.walletUsed && o.refundedAmount ? ' · ' : ''}${o.refundedAmount ? html`مسترد ${money(o.refundedAmount)}` : ''}</div>` : ''}
        <div class="row-between"><span class="price">${money(o.total)}</span>
          <span class="small muted">${o.paymentStatus === 'confirmed' ? html`مسجّل <b class="num">${o.registered}</b>/<span class="num">${o.purchased}</span>` : date(o.createdAt)}</span></div>
      </a>`)}</div>` : html`<div class="card">${empty('لا توجد طلبات بعد', 'ابدأ بإضافة أنشطة إلى السلة', 'receipt', html`<a class="btn btn-primary" href="#/market">تصفّح الأنشطة</a>`)}</div>`}`);
}

function orderSteps(o) {
  if (o.status === 'cancelled') return html`<div class="panel-note danger">تم إلغاء هذا الطلب${o.cancelReason ? ` — ${o.cancelReason}` : ''}.</div>`;
  const ps = o.paymentStatus;
  const cls = (i) => {
    const stage = { awaiting_payment: 1, rejected: 1, pending_verification: 2, confirmed: 4 }[ps];
    if (i < stage) return 'done';
    if (i === stage) return ps === 'rejected' && i === 1 ? 'failed' : 'current';
    return '';
  };
  return html`<ol class="steps"><li class="done">إنشاء الطلب</li><li class="${cls(1)}">${ps === 'rejected' ? 'أعد إرسال الإثبات' : 'الدفع بانستاباي'}</li>
    <li class="${cls(2)}">مراجعة السكرتارية</li><li class="${cls(3)}">تأكيد الدفع</li><li class="${ps === 'confirmed' ? 'current' : ''}">تسجيل المخدومين</li></ol>`;
}

async function orderDetail(id) {
  mount(view, loader());
  let d;
  try { d = await api.get(`/api/me/orders/${id}`); } catch (e) { return mount(view, empty('الطلب غير موجود', e.message, 'alert')); }
  const { order: o, payment: p, instapay: ip } = d;
  const canPay = o.status === 'active' && ['awaiting_payment', 'rejected'].includes(o.paymentStatus);
  const due = p ? p.amount : o.total;
  const purchased = o.items.reduce((s, i) => s + i.quantity, 0);
  const registered = o.items.reduce((s, i) => s + i.registeredCount, 0);
  mount(view, html`<a class="back-link" href="#/orders">${icon('arrow')} كل الطلبات</a>
    ${pageTitle(html`طلب <span class="num">${o.orderNumber}</span>`, `أُنشئ ${date(o.createdAt, true)}`, o.status === 'active' ? payBadge(o.paymentStatus) : html`<span class="badge">ملغي</span>`)}
    <div class="card card-pad" style="margin-bottom:18px">${orderSteps(o)}</div>

    ${o.paymentStatus === 'rejected' && p?.rejectionReason ? html`<div class="panel-note danger" style="margin-bottom:18px">${icon('alert')}<div><b>تم رفض إثبات الدفع</b><div>السبب: ${p.rejectionReason}</div><div class="small">ارفع إثباتاً جديداً لنفس الطلب بالأسفل.</div></div></div>` : ''}
    ${o.paymentStatus === 'pending_verification' ? html`<div class="panel-note" style="margin-bottom:18px">${icon('clock')}<div><b>إثبات الدفع قيد المراجعة</b><div class="small">ستصلك النتيجة هنا فور مراجعة السكرتارية.</div></div></div>` : ''}
    ${o.paymentStatus === 'confirmed' ? html`<div class="panel-note success" style="margin-bottom:18px">${icon('check')}<div><b>تم تأكيد الدفع — التسجيل مفتوح لكل عناصر الطلب</b>
      <div class="small">سجّلت <span class="num">${registered}</span> من <span class="num">${purchased}</span> مكان.</div></div><a class="btn btn-success btn-sm" style="margin-inline-start:auto" href="#/register">سجّل المخدومين</a></div>` : ''}

    ${canPay ? html`<div class="pay-panel" style="margin-bottom:18px">
      <div class="instapay-box">
        <span class="label">${o.walletUsed ? `المبلغ المطلوب تحويله (بعد خصم ${moneyText(o.walletUsed)} من المحفظة)` : 'المبلغ المطلوب تحويله (إجمالي الطلب)'}</span>
        <div class="amount-due"><span class="num">${num(due)}</span> <small style="font-size:1rem">ج.م</small></div>
        ${ip.address ? html`<div class="copy-row"><span><span class="tiny" style="color:#e9d5ff">عنوان انستاباي</span><br><b>${ip.address}</b></span><button class="btn btn-sm" data-copy="${ip.address}">${icon('copy')} نسخ</button></div>` : ''}
        ${ip.phone ? html`<div class="copy-row"><span><span class="tiny" style="color:#e9d5ff">رقم المحفظة / الموبايل</span><br><b>${ip.phone}</b></span><button class="btn btn-sm" data-copy="${ip.phone}">${icon('copy')} نسخ</button></div>` : ''}
        ${ip.accountName ? html`<div class="small">باسم: <b>${ip.accountName}</b></div>` : ''}
        <div class="copy-row"><span><span class="tiny" style="color:#e9d5ff">اكتب في ملاحظة التحويل</span><br><b>${o.orderNumber}</b></span><button class="btn btn-sm" data-copy="${o.orderNumber}">${icon('copy')} نسخ</button></div>
        ${ip.qrImage ? html`<img class="qr" src="${ip.qrImage}" alt="رمز QR للدفع">` : ''}
        ${!ip.address && !ip.phone ? html`<div class="small">لم تُضف بيانات الدفع بعد. تواصل مع الدعم.</div>` : ''}
        ${ip.instructions ? html`<div class="small" style="white-space:pre-line;color:#f3e8ff">${ip.instructions}</div>` : ''}
      </div>
      <form class="card card-pad stack" id="proof-form">
        <h3 style="margin:0">${o.paymentStatus === 'rejected' ? 'إرسال إثبات جديد' : 'رفع إثبات التحويل'}</h3>
        <p class="small muted" style="margin:0">إثبات واحد فقط لكل الطلب. حوّل المبلغ المطلوب كاملاً.</p>
        ${dropzone('proof', 'صورة إيصال التحويل', 'image/*,application/pdf', true)}
        <div class="field"><label for="senderName">اسم صاحب الحساب المحوِّل (اختياري)</label><input class="input" id="senderName" name="senderName" maxlength="120"></div>
        <div class="field"><label for="senderReference">رقم العملية / المرجع (اختياري)</label><input class="input" id="senderReference" name="senderReference" dir="ltr" maxlength="120"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${icon('upload')} إرسال الإثبات للمراجعة</button>
      </form>
    </div>` : ''}

    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3>عناصر الطلب</h3><span class="price">${money(o.total)}</span></div>
        ${o.walletUsed || o.refundedAmount ? html`<div class="card-pad stack" style="--gap:6px;padding-block:10px;border-bottom:1px solid var(--line-2)">
          ${o.walletUsed ? html`<div class="summary-line small"><span>${icon('wallet')} مدفوع من المحفظة</span><span>${money(o.walletUsed)}</span></div>
          <div class="summary-line small"><span>${o.status === 'cancelled' ? 'كان مطلوب تحويله' : 'بالتحويل (انستاباي)'}</span><span>${money(due)}</span></div>` : ''}
          ${o.refundedAmount ? html`<div class="summary-line small" style="color:var(--success)"><span>مسترد إلى محفظتك</span><span>${money(o.refundedAmount)}</span></div>` : ''}
        </div>` : ''}
        <div class="table-wrap"><table class="table stack-sm"><thead><tr><th>النشاط / الفريق</th><th>العدد</th><th>السعر</th><th>مسجّل</th></tr></thead>
          <tbody>${o.items.map((i) => html`<tr><td data-label="النشاط"><b>${i.activityName}</b><div class="tiny muted">${i.teamName}</div>${i.participantCode ? html`<span class="code-pill sm"><b class="num">${i.participantCode}</b></span>` : ''}</td>
            <td data-label="العدد" class="num">${i.quantity}</td><td data-label="السعر">${money(i.subtotal)}<div class="tiny muted">${money(i.unitPrice)} للمخدوم</div></td>
            <td data-label="مسجّل"><span class="num">${i.registeredCount}/${i.quantity}</span></td></tr>`)}</tbody></table></div>
      </div>
      <div class="card card-pad">
        <h3>سجل الدفع</h3>
        ${p && p.history.length ? html`<ul class="history-list">${p.history.slice().reverse().map((h) => html`<li class="${h.action}"><div>
          <b>${{ created: 'إنشاء الطلب', submitted: 'إرسال إثبات الدفع', confirmed: 'تأكيد الدفع', rejected: 'رفض الإثبات', cancelled: 'إلغاء', adjusted: 'تعديل الكمية' }[h.action]}</b>
          <div class="tiny muted">${date(h.at, true)}</div>${h.note ? html`<div class="small">${h.note}</div>` : ''}</div></li>`)}</ul>` : empty('لا يوجد سجل', '', 'history')}
        ${p?.hasProof ? html`<a class="btn btn-soft btn-sm" href="/api/files/payment/${p._id}" target="_blank" rel="noopener">${icon('eye')} عرض آخر إثبات مرفوع</a>` : ''}
        ${canPay ? html`<hr class="divider"><button class="btn btn-ghost btn-sm" id="cancel-order" style="color:var(--danger)">${icon('x')} إلغاء الطلب</button>` : ''}
      </div>
    </div>`);

  view.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
  const dz = view.querySelector('[data-dropzone]');
  if (dz) bindDropzone(dz);
  $('#proof-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!fd.get('proof') || !fd.get('proof').size) return toast('اختر صورة الإيصال أولاً', 'error');
    withLoading(e.target.querySelector('[type=submit]'), async () => {
      try { await api('POST', `/api/me/orders/${o._id}/payment-proof`, fd); burst(e.target.querySelector('[type=submit]')); toast('تم إرسال الإثبات، وهو الآن قيد المراجعة', 'success'); orderDetail(id); } catch (err) { toastError(err); }
    });
  });
  $('#cancel-order')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'إلغاء الطلب؟', message: 'سيتم إلغاء الطلب وتحرير الأماكن المحجوزة. لا يمكن التراجع.', confirmText: 'نعم، ألغِ الطلب', danger: true });
    if (!ok) return;
    try { await api.post(`/api/me/orders/${o._id}/cancel`); toast('تم إلغاء الطلب'); orderDetail(id); } catch (e) { toastError(e); }
  });
}

/* ───────────── child registration ───────────── */
async function registerHub() {
  mount(view, loader());
  const [slots, children] = await Promise.all([api.get('/api/me/registration/eligible'), api.get('/api/me/children')]);
  const paid = slots.filter((s) => s.paymentStatus === 'confirmed');
  const locked = slots.filter((s) => s.paymentStatus !== 'confirmed');
  const remaining = paid.reduce((s, x) => s + openPlaces(x), 0);
  mount(view, html`${pageTitle('تسجيل المخدومين', remaining ? `لديك ${remaining} مكان مدفوع بانتظار أسماء المخدومين` : 'سجّل أسماء المخدومين في الأماكن المدفوعة', html`<a class="btn" href="#/children">${icon('users')} مخدوميني</a>`)}
    ${!paid.length && !locked.length ? html`<div class="card">${empty('لا توجد أماكن مشتراة بعد', 'اشترِ أنشطة أولاً، وبعد تأكيد الدفع سجّل المخدومين هنا', 'child', html`<a class="btn btn-primary" href="#/market">تصفّح الأنشطة</a>`)}</div>` : ''}
    ${paid.length ? html`<h3>أماكن مدفوعة</h3><div class="grid grid-3" style="margin-bottom:26px">${paid.map((s, i) => slotCard(s, i))}</div>` : ''}
    ${locked.length ? html`<h3 class="row">${icon('lock')} بانتظار تأكيد الدفع</h3><p class="small muted">يُفتح التسجيل تلقائياً بعد تأكيد السكرتارية لدفع الطلب.</p>
      <div class="grid grid-3">${locked.map((s) => html`<div class="card slot-card is-locked"><div class="row-between"><b>${s.activityName}</b>${payBadge(s.paymentStatus)}</div>
        <div class="small muted">${s.teamName} · <span class="num">${s.quantity}</span> ${s.unit === 'team' ? 'فريق' : 'مكان'} · طلب <a class="num" href="#/orders/${s.orderId}">${s.orderNumber}</a></div></div>`)}</div>` : ''}`);
  view.querySelectorAll('[data-slot]').forEach((b) => b.addEventListener('click', () => registrationForm(paid[Number(b.dataset.slot)], children)));
}

/** Places still open for children: per-child units left, or free places inside the purchased whole teams. */
function openPlaces(s) {
  if (s.unit !== 'team') return s.remaining;
  const max = s.squadSize.max;
  return s.squads.reduce((n, q) => n + Math.max(0, max - q.memberCount), 0) + s.remaining * max;
}

function teamSlotCard(s, i) {
  const max = s.squadSize.max;
  const members = s.squads.reduce((n, q) => n + q.memberCount, 0);
  const open = openPlaces(s);
  return html`<div class="card slot-card">
    <div class="row-between" style="align-items:start"><div><b>${s.activityName}</b><div class="small muted">${s.teamName}</div></div><span class="badge plain">${GENDER_RULE[s.genderRule] || ''}</span></div>
    <div class="small">اشتريت <b class="num">${s.quantity}</b> ${s.quantity === 1 ? 'فريق' : 'فرق'} كاملة · <span class="muted">حتى ${max} أعضاء للفريق</span></div>
    <div class="squad-list">
      ${s.squads.map((q) => html`<div class="squad-chip" title="${q.members.join('، ')}">
          <b class="code-tag">${q.code}</b><span class="tiny muted">${q.memberCount}/${max} أعضاء</span>
          <div class="meter ${q.memberCount >= max ? '' : 'warn'}" style="height:5px"><i style="width:${Math.round((q.memberCount / max) * 100)}%"></i></div></div>`)}
      ${s.remaining > 0 ? html`<div class="tiny muted">${s.remaining} ${s.remaining === 1 ? 'فريق' : 'فرق'} لم يُنشأ بعد — تُنشأ تلقائياً عند توفر مكان.</div>` : ''}
    </div>
    <div class="row-between small"><span>مسجّل <b class="num">${members}</b> مخدوم</span><span class="muted">طلب <span class="num">${s.orderNumber}</span></span></div>
    ${deadline(s.registrationDeadline, 'التسجيل حتى')}
    ${s.requiresBirthCertificate ? html`<span class="tiny muted">${icon('file')} يتطلب شهادة ميلاد</span>` : ''}
    ${s.eligible && open > 0 && s.squads.length ? html`<button class="btn btn-primary btn-block" data-slot="${i}">${icon('plus')} إضافة مخدوم لفريق (${open} مكان متاح)</button>`
      : html`<div class="panel-note ${open === 0 ? 'success' : 'warn'} small">${open === 0 ? 'كل الفرق مكتملة العدد' : s.blockedReason || 'بانتظار إنشاء الفرق'}</div>`}
  </div>`;
}

function slotCard(s, i) {
  if (s.unit === 'team') return teamSlotCard(s, i);
  const pct = s.quantity ? Math.round((s.registered / s.quantity) * 100) : 0;
  return html`<div class="card slot-card">
    <div class="row-between" style="align-items:start"><div><b>${s.activityName}</b><div class="small muted">${s.teamName}</div></div><span class="badge plain">${GENDER_RULE[s.genderRule]}</span></div>
    ${s.participantCode ? html`<span class="code-pill sm" title="كودك في هذا النشاط"><b class="num">${s.participantCode}</b></span>` : ''}
    <div class="meter ${pct >= 100 ? '' : 'warn'}"><i style="width:${pct}%"></i></div>
    <div class="row-between small"><span>مسجّل <b class="num">${s.registered}</b> من <span class="num">${s.quantity}</span></span><span class="muted">طلب <span class="num">${s.orderNumber}</span></span></div>
    ${deadline(s.registrationDeadline, 'التسجيل حتى')}
    ${s.requiresBirthCertificate ? html`<span class="tiny muted">${icon('file')} يتطلب شهادة ميلاد</span>` : ''}
    ${s.participation === 'team' ? html`<div class="squad-list">
      <div class="row-between small"><b>${icon('users')} فرقك (حتى ${s.squadSize.max} أعضاء للفريق)</b></div>
      ${s.squads.length ? s.squads.map((q) => html`<div class="squad-chip" title="${q.members.join('، ')}">
          <b class="code-tag">${q.code}</b><span class="tiny muted">${q.memberCount}/${s.squadSize.max} أعضاء</span>
          <div class="meter ${q.memberCount >= s.squadSize.max ? '' : 'warn'}" style="height:5px"><i style="width:${Math.round((q.memberCount / s.squadSize.max) * 100)}%"></i></div></div>`)
        : html`<div class="tiny muted">لم تُنشئ فرقاً بعد — سيُنشأ الفريق الأول عند تسجيل أول مخدوم.</div>`}
    </div>` : ''}
    ${s.eligible ? html`<button class="btn btn-primary btn-block" data-slot="${i}">${icon('plus')} تسجيل مخدوم (${s.remaining} متبقي)</button>`
      : html`<div class="panel-note ${s.remaining === 0 ? 'success' : 'warn'} small">${s.remaining === 0 ? 'اكتمل تسجيل هذا العنصر' : s.blockedReason}</div>`}
    ${s.teamFull && s.eligible ? html`<div class="panel-note warn small">الفريق ممتلئ حالياً، قد يتعذّر التسجيل.</div>` : ''}
  </div>`;
}

/** Team picker options: existing teams of this division (full ones disabled) + "new team". */
function squadOptions(slot) {
  const max = slot.squadSize.max;
  const open = slot.squads.filter((q) => q.memberCount < max);
  return html`${slot.squads.map((q) => html`<option value="${q._id}" ${q.memberCount >= max ? 'disabled' : ''} ${open[0] && open[0]._id === q._id ? 'selected' : ''}>${q.code} — ${q.memberCount}/${max} أعضاء${q.memberCount >= max ? ' (مكتمل)' : ''}</option>`)}
    ${slot.unit === 'team' ? '' : html`<option value="__new" ${open.length ? '' : 'selected'}>➕ فريق جديد</option>`}`;
}

function registrationForm(slot, children) {
  // boys and girls are separate: the division (and the servant) decide the gender
  const fixedGender = slot.genderRule || me.gender;
  const eligibleChildren = children.filter((c) => c.gender === fixedGender);
  const extraFields = (slot.childFields || []).map((f) => html`<div class="field"><label>${f.label}${f.required ? ' *' : ''}</label>
    ${f.type === 'select' ? html`<select class="input" name="extra_${f.key}" ${f.required ? 'required' : ''}><option value="">اختر</option>${f.options.map((o) => html`<option>${o}</option>`)}</select>`
      : html`<input class="input" name="extra_${f.key}" type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" ${f.required ? 'required' : ''}>`}</div>`);
  const m = modal({
    title: `تسجيل مخدوم · ${slot.activityName}`,
    wide: true,
    body: html`<form id="child-form" class="stack" novalidate>
      <div class="panel-note small">${icon('info')}<span>${slot.teamName} · متبقي <b class="num">${openPlaces(slot)}</b> مكان · الخادم: <b>${me.fullName}</b></span></div>
      ${eligibleChildren.length ? html`<div class="field"><label>اختر مخدوماً مسجلاً من قبل (اختياري)</label>
        <select class="input" name="childId"><option value="">— مخدوم جديد —</option>${eligibleChildren.map((c) => html`<option value="${c._id}">${c.fullName}</option>`)}</select></div>` : ''}
      <div id="new-child" class="form-grid">
        <div class="field span-all"><label for="c-name">اسم المخدوم ثلاثي (بالعربي) *</label><input class="input" id="c-name" name="fullName" required placeholder="مثال: يوسف مينا جرجس"><span class="hint">ثلاثة أسماء فقط: اسمه واسم الأب واسم الجد</span><span class="error-text"></span></div>
        <div class="field"><span class="label">النوع *</span>
          <input type="hidden" name="gender" value="${fixedGender}"><div><span class="badge plain">${fixedGender === 'male' ? 'ولد (بنين)' : 'بنت (بنات)'}</span></div></div>
        <div class="field"><label for="c-phone">رقم الموبايل ${settings.childPhoneRequired ? '*' : '(اختياري)'}</label>${phoneInput({ id: 'c-phone' })}</div>
      </div>
      ${slot.participation === 'team' || slot.unit === 'team' ? html`<div class="field"><label for="c-squad">الفريق *</label>
        <select class="input" id="c-squad" name="squadId" required>${squadOptions(slot)}</select>
        <span class="hint">كل فريق له كود خاص (كود الكنيسة + كود النشاط + رقم الفريق). الحد الأقصى ${slot.squadSize.max} أعضاء.</span></div>` : ''}
      ${extraFields.length ? html`<div class="form-grid">${extraFields}</div>` : ''}
      ${slot.requiresBirthCertificate ? html`<div class="field"><span class="label">شهادة الميلاد * <span class="tiny muted">(مطلوبة لأنشطة الرياضة · تُحفظ بشكل خاص ولا تظهر إلا للإدارة)</span></span>${dropzone('birthCertificate', 'ارفع صورة شهادة الميلاد', 'image/*,application/pdf', true)}</div>` : ''}
      <div class="panel-note danger" id="cf-err" hidden></div>
    </form>`,
    foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="cf-submit">${icon('check')} تسجيل</button><button class="btn btn-soft" id="cf-submit-more">تسجيل وإضافة آخر</button>`
  });
  const form = m.$('#child-form');
  const dz = form.querySelector('[data-dropzone]');
  if (dz) bindDropzone(dz);
  const sel = form.querySelector('[name=childId]');
  sel?.addEventListener('change', () => { m.$('#new-child').hidden = !!sel.value; });
  const squadSel = form.querySelector('[name=squadId]');
  // "فريق جديد" creates the next team code on the server, then selects it
  const ensureSquad = async () => {
    if (!squadSel || squadSel.value !== '__new') return;
    const q = await api.post('/api/me/squads', { orderId: slot.orderId, itemId: slot.itemId });
    if (!slot.squads.some((x) => String(x._id) === String(q._id))) slot.squads.push({ ...q, members: [] });
    squadSel.innerHTML = squadOptions(slot).s;
    squadSel.value = q._id;
    toast(`تم إنشاء الفريق ${q.code}`, 'success');
  };
  squadSel?.addEventListener('change', () => ensureSquad().catch(toastError));
  const submit = (again) => (e) => withLoading(e.currentTarget, async () => {
    m.$('#cf-err').hidden = true;
    try { await ensureSquad(); } catch (err) { m.$('#cf-err').hidden = false; m.$('#cf-err').textContent = err.message; return; }
    const fd = new FormData(form);
    fd.append('orderId', slot.orderId);
    fd.append('itemId', slot.itemId);
    if (fd.get('birthCertificate') && !fd.get('birthCertificate').size) fd.delete('birthCertificate');
    try {
      await api('POST', '/api/me/registrations', fd);
      toast('تم تسجيل المخدوم بنجاح', 'success');
      if (slot.unit !== 'team') { slot.remaining -= 1; slot.registered += 1; }
      if (squadSel) {
        const q = slot.squads.find((x) => String(x._id) === squadSel.value);
        if (q) q.memberCount += 1;
        const keep = squadSel.value;
        squadSel.innerHTML = squadOptions(slot).s;
        squadSel.value = slot.squads.find((x) => String(x._id) === keep && x.memberCount < slot.squadSize.max) ? keep : squadSel.options[0].value;
      }
      if (again && openPlaces(slot) > 0) {
        form.reset(); if (dz) dz.querySelector('.preview')?.remove();
        m.$('#new-child').hidden = false;
        m.$('.panel-note b.num').textContent = openPlaces(slot);
        form.querySelector('[name=gender]').value = fixedGender;
        form.querySelector('[name=fullName]').focus();
      } else { m.close(); registerHub(); }
    } catch (err) {
      m.$('#cf-err').hidden = false;
      m.$('#cf-err').textContent = err.message;
    }
  });
  m.$('#cf-submit').addEventListener('click', submit(false));
  m.$('#cf-submit-more').addEventListener('click', submit(true));
}

async function myChildren() {
  mount(view, loader());
  const regs = await api.get('/api/me/registrations');
  const active = regs.filter((r) => r.status === 'registered');
  mount(view, html`<a class="back-link" href="#/register">${icon('arrow')} تسجيل المخدومين</a>
    ${pageTitle('مخدوميني المسجلين', `${active.length} تسجيل نشط`)}
    <div class="card">${active.length ? html`<div class="table-wrap"><table class="table stack-sm">
      <thead><tr><th>المخدوم</th><th>النشاط</th><th>الفئة</th><th>الكود</th><th>الطلب</th><th>المستندات</th><th></th></tr></thead>
      <tbody>${active.map((r) => html`<tr><td data-label="المخدوم"><b>${r.child?.fullName}</b><div class="tiny muted">${GENDER[r.child?.gender]} ${r.child?.phone ? html`· ${phone(r.child.phone)}` : ''}</div></td>
        <td data-label="النشاط">${r.activity?.name}</td><td data-label="الفريق">${r.team?.name}</td><td data-label="الكود"><b class="code-tag">${r.squadCode || r.participantCode || '—'}</b>${r.squadCode ? html`<div class="tiny muted">فريق</div>` : ''}</td><td data-label="الطلب" class="num">${r.order?.orderNumber}</td>
        <td data-label="المستندات">${r.hasBirthCertificate ? html`<a class="small" href="/api/files/birth-certificate/${r._id}" target="_blank" rel="noopener">${icon('file')} شهادة الميلاد</a>` : html`<span class="tiny muted">—</span>`}</td>
        <td class="actions">${r.editable ? html`<button class="btn btn-ghost btn-sm" data-edit="${r._id}">${icon('edit')} تعديل</button><button class="btn btn-ghost btn-sm" data-cancel="${r._id}" style="color:var(--danger)">إلغاء</button>` : html`<span class="badge plain">${icon('lock')} مغلق</span>`}</td></tr>`)}</tbody>
    </table></div>` : empty('لا يوجد مخدومين مسجلين', 'سجّل مخدوميك في الأماكن المدفوعة', 'child', html`<a class="btn btn-primary" href="#/register">تسجيل المخدومين</a>`)}</div>`);
  view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editRegistration(regs.find((r) => r._id === b.dataset.edit))));
  view.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'إلغاء التسجيل؟', message: 'سيعود المكان إلى رصيد الطلب ويمكنك تسجيل مخدوم آخر فيه.', confirmText: 'إلغاء التسجيل', danger: true });
    if (!ok) return;
    try { await api.del(`/api/me/registrations/${b.dataset.cancel}`); toast('تم إلغاء التسجيل'); myChildren(); } catch (e) { toastError(e); }
  }));
}

function editRegistration(r) {
  const fields = (r.activity?.childFields || []).map((f) => html`<div class="field"><label>${f.label}</label>
    ${f.type === 'select' ? html`<select class="input" name="extra_${f.key}"><option value="">—</option>${f.options.map((o) => html`<option ${r.extra?.[f.key] === o ? 'selected' : ''}>${o}</option>`)}</select>`
      : html`<input class="input" name="extra_${f.key}" value="${r.extra?.[f.key] || ''}">`}</div>`);
  const m = modal({
    title: 'تعديل بيانات المخدوم',
    body: html`<form id="edit-form" class="stack">
      <div class="field"><label>الاسم ثلاثي</label><input class="input" name="fullName" value="${r.child?.fullName || ''}" required></div>
      <div class="field"><label>رقم الموبايل</label>${phoneInput({ value: r.child?.phone || '' })}</div>
      ${fields}
      <div class="field"><span class="label">استبدال شهادة الميلاد (اختياري)</span>${dropzone('birthCertificate', 'اختر ملفاً جديداً')}</div>
    </form>`,
    foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="save">حفظ</button>`
  });
  bindDropzone(m.$('[data-dropzone]'));
  m.$('#save').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    const fd = new FormData(m.$('#edit-form'));
    if (!fd.get('birthCertificate')?.size) fd.delete('birthCertificate');
    try { await api('PATCH', `/api/me/registrations/${r._id}`, fd); toast('تم الحفظ', 'success'); m.close(); myChildren(); } catch (err) { toastError(err); }
  }));
}

/* ───────────── support (full page) ───────────── */
function supportPage() {
  mount(view, html`${pageTitle('الدعم المباشر', `فريق خدمة الخدام متاح ${settings.supportHours || ''}`)}
    <div class="card" style="height:min(680px,calc(100vh - 230px));overflow:hidden" id="support-page"></div>`);
  new SupportClient($('#support-page'), { onUnread: setUnread });
}

/* ───────────── wallet ───────────── */
const WALLET_KIND = { refund: 'استرداد', credit: 'إضافة رصيد', purchase: 'دفع طلب', return: 'إرجاع رصيد' };
async function walletPage() {
  mount(view, loader());
  const w = await api.get('/api/me/wallet');
  mount(view, html`${pageTitle('محفظتي', 'المبالغ المستردة والرصيد المضاف من السكرتارية — استخدمها في أي طلب جديد')}
    <div class="wallet-hero card card-pad">
      <span class="tiny">الرصيد المتاح</span>
      <div class="amount-due"><span class="num">${num(w.balance)}</span> <small style="font-size:1rem">ج.م</small></div>
      <div class="small">عند إتمام أي طلب اختر «استخدم رصيد المحفظة» ليُخصم من المبلغ المطلوب تحويله.</div>
      <a class="btn btn-accent" href="#/market" style="align-self:start">${icon('store')} تصفّح الأنشطة</a>
    </div>
    <div class="card" style="margin-top:18px">
      <div class="card-head"><h3>حركات المحفظة</h3></div>
      ${w.transactions.length ? html`<div>${w.transactions.map((t) => html`<div class="wallet-tx">
        <span class="wallet-tx-icon ${t.amount > 0 ? 'in' : 'out'}">${icon(t.amount > 0 ? 'plus' : 'receipt')}</span>
        <span style="flex:1;min-width:0"><b>${WALLET_KIND[t.kind] || t.kind}</b>
          <span class="tiny muted" style="display:block">${t.note || ''}${t.order ? html` · <a href="#/orders/${t.order._id}" class="num">${t.order.orderNumber}</a>` : ''}</span>
          <span class="tiny muted">${date(t.createdAt, true)}</span></span>
        <span style="text-align:end"><b class="num" style="color:${t.amount > 0 ? 'var(--success)' : 'var(--danger)'}" dir="ltr">${t.amount > 0 ? '+' : '−'}${num(Math.abs(t.amount))}</b>
          <span class="tiny muted" style="display:block">الرصيد ${num(t.balanceAfter)}</span></span></div>`)}</div>`
        : empty('لا توجد حركات بعد', 'عند استرداد أي مبلغ أو إضافة رصيد لك سيظهر هنا', 'wallet')}
    </div>`);
}

/* ───────────── profile ───────────── */
async function profile() {
  mount(view, html`${pageTitle('الملف الشخصي')}
    <div class="grid grid-2">
      <form class="card card-pad stack" id="pf">
        <h3>بياناتي</h3>
        <div class="field"><label>الاسم ثلاثي</label><input class="input" name="fullName" value="${me.fullName}" required></div>
        <div class="field"><label>الصف الذي تخدمه</label><input class="input" value="${{ 1: 'أولى إعدادي', 2: 'ثانية إعدادي', 3: 'ثالثة إعدادي' }[me.grade] || '—'}" disabled><span class="hint">لتغيير الصف تواصل مع إدارة المهرجان</span></div>
        <div class="field"><label>كود الخادم</label><input class="input num" value="${me.servantCode || '—'}" dir="ltr" disabled><span class="hint">القطاع + الكنيسة - الصف + (M خادم / F خادمة) - رقمك، مثال E01-1M-01</span></div>
        <a class="btn btn-soft btn-block" href="#/wallet">${icon('wallet')} محفظتي والمبالغ المستردة</a>
        <div class="field"><label>البريد الإلكتروني (للدخول)</label><input class="input" type="email" name="email" value="${me.email || ''}" dir="ltr" autocomplete="email" required></div>
        <div class="field"><label>رقم الموبايل</label>${phoneInput({ value: me.phone, required: true })}</div>
        <div class="field"><label>المنطقة</label><select class="input" id="pf-d"></select></div>
        <div class="field"><label>الكنيسة</label><select class="input" name="church" id="pf-c" required></select></div>
        <button class="btn btn-primary" type="submit">حفظ البيانات</button>
      </form>
      <form class="card card-pad stack" id="pw">
        <h3>تغيير كلمة المرور</h3>
        <div class="field"><label>كلمة المرور الحالية</label><input class="input" type="password" name="currentPassword" autocomplete="current-password" required></div>
        <div class="field"><label>كلمة المرور الجديدة</label><input class="input" type="password" name="newPassword" autocomplete="new-password" required></div>
        <div class="field"><label>تأكيد كلمة المرور</label><input class="input" type="password" name="confirmPassword" autocomplete="new-password" required></div>
        <button class="btn btn-primary" type="submit">تغيير كلمة المرور</button>
        <hr class="divider"><button type="button" class="btn btn-ghost" id="logout" style="color:var(--danger)">${icon('logout')} تسجيل الخروج</button>
      </form>
    </div>`);
  const districts = await api.get('/api/public/districts');
  const dSel = $('#pf-d'); const cSel = $('#pf-c');
  dSel.innerHTML = districts.map((d) => html`<option value="${d._id}" ${String(d._id) === String(me.district) ? 'selected' : ''}>${d.name}</option>`.s).join('');
  const loadChurches = async () => {
    const cs = await api.get(`/api/public/districts/${dSel.value}/churches`);
    const listed = cs.some((c) => String(c._id) === String(me.church));
    cSel.innerHTML = (listed ? '' : '<option value="" selected disabled>— اختر كنيستك —</option>') + cs.map((c) => {
      const mine = String(c._id) === String(me.church);
      const full = !mine && (me.grade ? !(c.free && c.free[me.gender] || []).includes(me.grade) : c.full && c.full[me.gender]);
      return html`<option value="${c._id}" ${mine ? 'selected' : ''} ${full ? 'disabled' : ''}>${c.name}${full ? ' — صفك مكتمل فيها' : ''}</option>`.s;
    }).join('');
  };
  dSel.addEventListener('change', loadChurches);
  loadChurches();
  $('#pf').addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(e.submitter, async () => {
      try { await api.patch('/api/auth/me', formData(e.target)); me = await getMe(true); toast('تم الحفظ', 'success'); } catch (err) { toastError(err); }
    });
  });
  $('#pw').addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(e.submitter, async () => {
      try { await api.post('/api/auth/me/password', formData(e.target)); e.target.reset(); toast('تم تغيير كلمة المرور', 'success'); } catch (err) { toastError(err); }
    });
  });
  $('#logout').addEventListener('click', logout);
}

/* ───────────── floating support widget ───────────── */
let panelClient = null;
function setUnread(n) {
  $('#support-fab').innerHTML = html`${icon('chat')}${n ? html`<span class="dot">${n}</span>` : ''}`.s;
}
function toggleSupportPanel() {
  const host = $('#support-panel-host');
  if (host.firstChild) { host.innerHTML = ''; panelClient = null; return; }
  host.innerHTML = html`<section class="support-panel" aria-label="الدعم المباشر">
    <header><img src="/img/mark.svg" width="30" height="30" alt=""><div style="flex:1"><b>الدعم المباشر</b><div class="tiny" style="color:var(--nile-200)">${settings.supportHours || ''}</div></div>
    <button class="btn btn-icon btn-sm" id="sp-close" aria-label="إغلاق">${icon('x')}</button></header>
    <div class="sp-body" id="sp-body"></div></section>`.s;
  $('#sp-close').addEventListener('click', toggleSupportPanel);
  panelClient = new SupportClient($('#sp-body'), { compact: true, onUnread: setUnread });
}

/* ───────────── boot ───────────── */
installRipple();
(async () => {
  api.onUnauthorized = () => { location.href = `/login?next=${encodeURIComponent('/app' + location.hash)}`; };
  [me, settings] = await Promise.all([getMe(), api.get('/api/public/settings').catch(() => ({}))]);
  if (!me) { api.onUnauthorized(); return; }
  window.__me = me;
  enforceAccountGate(me);
  $('#hello').textContent = `أهلاً ${me.fullName.split(' ')[0]}`;
  mount('#tabs', html`${NAV.map(([h, i, l]) => html`<a href="${h}">${icon(i)} ${l}</a>`)}`);
  mount('#bottom-nav', html`${NAV.map(([h, i, l]) => html`<a href="${h}">${icon(i)}<span>${l.split(' ')[0]}</span></a>`)}`);
  tabsPill = bindPill($('#tabs'), { variant: 'fill', selector: 'a.is-active' });
  new MutationObserver(() => countUp(view)).observe(view, { childList: true, subtree: true });
  $('#profile-btn').innerHTML = icon('user').s;
  setUnread(0);
  $('#support-fab').addEventListener('click', toggleSupportPanel);
  refreshCartCount();

  try {
    const socket = await getSocket();
    socket.on('order:update', (u) => {
      const msg = u.status === 'cancelled' ? 'تم إلغاء أحد طلباتك'
        : u.adjusted ? `تم تعديل كمية الطلب ${u.orderNumber}`
        : u.paymentStatus === 'confirmed' ? `تم تأكيد دفع الطلب ${u.orderNumber} 🎉 يمكنك الآن تسجيل المخدومين`
          : u.paymentStatus === 'rejected' ? `تم رفض إثبات دفع الطلب ${u.orderNumber}: ${u.reason}` : 'تم تحديث طلب';
      toast(msg, u.paymentStatus === 'rejected' ? 'error' : 'success', 7000);
      const h = location.hash;
      if (h.startsWith('#/orders') || h === '#/' || h === '' || h.startsWith('#/register')) router();
    });
    socket.on('support:update', (u) => { if (!panelClient && u.unread) setUnread(u.unread); });
    socket.on('wallet:update', (u) => {
      if (u.amount > 0 && u.kind !== 'return') toast(`تمت إضافة ${moneyText(u.amount)} إلى محفظتك 💰 رصيدك الآن ${moneyText(u.balance)}`, 'success', 7000);
      const h = location.hash;
      if (h === '#/wallet' || h === '#/' || h === '' || h === '#/cart') router();
    });
  } catch { /* realtime optional */ }

  const safe = (fn) => async (...a) => { setActive(); try { await fn(...a); } catch (e) { toastError(e); mount(view, empty('تعذّر تحميل الصفحة', e.message, 'alert')); } };
  const router = hashRouter([
    [/^#?\/?$/, safe(overview)],
    [/^#\/market$/, safe(market)],
    [/^#\/activity\/([a-f0-9]{24})$/, safe(activity)],
    [/^#\/cart$/, safe(cart)],
    [/^#\/checkout$/, safe(checkout)],
    [/^#\/orders$/, safe(orders)],
    [/^#\/orders\/([a-f0-9]{24})$/, safe(orderDetail)],
    [/^#\/register$/, safe(registerHub)],
    [/^#\/children$/, safe(myChildren)],
    [/^#\/support$/, safe(supportPage)],
    [/^#\/profile$/, safe(profile)],
    [/^#\/wallet$/, safe(walletPage)]
  ], safe(overview));
})();

export { PAY, moneyText };
