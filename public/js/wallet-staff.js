// Staff wallet desk (secretary / admin, permission wallet.manage):
// find a servant by code → see the wallet → refund a paid order into it, or add a credit with a reason.
import { html, api, icon, modal, toast, toastError, withLoading, money, moneyText, num, date, debounce, phone, payBadge, empty, loader } from './core.js';

const KIND = { refund: 'استرداد', credit: 'إضافة رصيد', purchase: 'دفع طلب', return: 'إرجاع رصيد' };

export const canManageWallet = (me) => !!me && me.isStaff && (me.permissions || []).some((p) => p === '*' || p === 'wallet.manage');

/** Opens the wallet desk in a modal. `servantId` jumps straight to one servant; `query` pre-fills the search. */
export function openWalletDesk(opts = {}) {
  const m = modal({ title: 'محافظ الخدام — استرداد وإضافة رصيد', wide: true, body: html`<div data-wd-root></div>` });
  renderWalletDesk(m.el.querySelector('[data-wd-root]'), opts);
  return m;
}

/** Renders the wallet desk (search → servant wallet → refund / credit) inside `root`. */
export function renderWalletDesk(root, { servantId = null, query = '' } = {}) {
  root.innerHTML = html`<div class="stack">
      <div class="field" style="margin:0"><label for="wd-q">ابحث بكود الخادم (أو الموبايل / البريد / الاسم)</label>
        <input class="input" id="wd-q" type="search" dir="auto" placeholder="مثال: E01-1M-01" value="${query}" autocomplete="off"></div>
      <div id="wd-results" class="stack" style="--gap:6px"></div>
      <div id="wd-detail"></div></div>`.s;
  const $ = (s) => root.querySelector(s);
  const q = $('#wd-q');

  const search = async () => {
    const v = q.value.trim();
    if (v.length < 2) { $('#wd-results').innerHTML = ''; return; }
    try {
      const list = await api.get(`/api/admin/wallet/search?q=${encodeURIComponent(v)}`);
      $('#wd-results').innerHTML = (list.length ? html`${list.map((u) => html`<button type="button" class="wd-hit" data-id="${u._id}">
          <b class="code-tag">${u.servantCode || '—'}</b><span style="flex:1;min-width:0;text-align:start"><b>${u.fullName}</b><span class="tiny muted" style="display:block">${u.church || ''} · ${phone(u.phone)}</span></span>
          <span class="price">${money(u.balance)}</span></button>`)}` : html`<div class="small muted">لا يوجد خادم بهذا الكود أو البيانات.</div>`).s;
      // an exact code match opens directly
      const exact = list.find((u) => u.servantCode && u.servantCode === v.toUpperCase().replace(/\s+/g, ''));
      if (exact && list.length === 1) show(exact._id);
    } catch (e) { toastError(e); }
  };
  q.addEventListener('input', debounce(search, 300));
  $('#wd-results').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) show(b.dataset.id); });

  async function show(id) {
    $('#wd-results').innerHTML = '';
    const box = $('#wd-detail');
    box.innerHTML = loader().s ?? '';
    let d;
    try { d = await api.get(`/api/admin/wallet/${id}`); } catch (e) { box.innerHTML = empty('تعذّر التحميل', e.message, 'alert').s; return; }
    const s = d.servant;
    const refundable = d.orders.filter((o) => o.refundable > 0);
    // items that still have unused places / empty teams (orders under payment review are skipped)
    const reducible = d.orders.filter((o) => o.status === 'active' && o.paymentStatus !== 'pending_verification')
      .flatMap((o) => o.items.filter((i) => i.free > 0 && (i.quantity > 1 || o.items.length > 1)).map((i) => ({ ...i, order: o })));
    const unitW = (i, n) => (i.unit === 'team' ? (n === 1 ? 'فريق' : 'فرق') : (n === 1 ? 'مكان' : 'أماكن'));
    box.innerHTML = html`<div class="wd-card">
        <div class="row-between" style="align-items:start;gap:12px;flex-wrap:wrap">
          <div><b>${s.fullName}</b> <b class="code-tag">${s.servantCode || '—'}</b>
            <div class="tiny muted">${s.church || ''}${s.district ? ` · ${s.district}` : ''} · ${phone(s.phone)}${s.email ? ` · ${s.email}` : ''}</div></div>
          <div style="text-align:end"><span class="tiny muted">رصيد المحفظة</span><div class="price" style="font-size:1.5rem">${money(d.balance)}</div></div>
        </div>
      </div>
      <form class="card card-pad stack" id="wd-form" style="margin-top:12px">
        <div class="seg" role="radiogroup" aria-label="نوع العملية">
          <label><input type="radio" name="kind" value="refund" ${refundable.length ? 'checked' : 'disabled'}> ${icon('receipt')} استرداد من طلب مدفوع</label>
          <label><input type="radio" name="kind" value="reduce"> ${icon('minus')} تقليل عدد من طلب</label>
          <label><input type="radio" name="kind" value="credit" ${refundable.length ? '' : 'checked'}> ${icon('plus')} إضافة رصيد</label>
        </div>
        <div class="stack" style="--gap:10px" data-for="reduce">
          <div class="panel-note small">${icon('info')}<span>مثال: اشترى 5 فرق ومحتاج 4 → قلّل 1. لو الطلب مدفوع يرجع ثمن المحذوف لمحفظته، ولو لسه مش مدفوع يقل المطلوب تحويله. يُحذف فقط ما لم يُستخدم (أماكن بدون مخدومين / فرق بدون أعضاء).</span></div>
          ${reducible.length ? '' : html`<div class="panel-note warn small">${icon('alert')}<span>لا يوجد ما يمكن تقليله لهذا الخادم الآن: كل الأماكن مسجل فيها مخدومين أو كل الفرق فيها أعضاء، أو الطلب قيد مراجعة الدفع، أو الطلب فيه عنصر واحد بكمية 1 (استخدم إلغاء الطلب).</span></div>`}
          <div class="field" style="margin:0" ${reducible.length ? '' : 'hidden'}><label for="wd-item">العنصر</label>
            <select class="input" id="wd-item">${reducible.map((i, k) => html`<option value="${k}">${i.order.orderNumber} · ${i.activityName} – ${i.teamName} · ${i.quantity} ${unitW(i, i.quantity)} × ${moneyText(i.unitPrice)} · غير مستخدم ${i.free}${i.order.paymentStatus === 'confirmed' ? '' : ' · غير مدفوع'}</option>`)}</select></div>
          <div class="row" style="gap:12px;align-items:end" ${reducible.length ? '' : 'hidden'}>
            <div class="field" style="margin:0;flex:0 0 140px"><label for="wd-by">تقليل بعدد</label><input class="input num" id="wd-by" type="number" min="1" step="1" value="1" dir="ltr"></div>
            <div class="small" id="wd-reduce-sum" style="flex:1;padding-bottom:10px"></div>
          </div>
        </div>
        ${refundable.length ? '' : html`<div class="tiny muted">لا توجد طلبات مدفوعة بها مبلغ قابل للاسترداد.</div>`}
        <div class="field" data-for="refund"><label for="wd-order">الطلب</label>
          <select class="input" id="wd-order" name="orderId">${refundable.map((o) => html`<option value="${o._id}" data-max="${o.refundable}">${o.orderNumber} · مدفوع ${moneyText(o.total)}${o.status === 'cancelled' ? ' · ملغي' : ''} · المتاح للاسترداد ${moneyText(o.refundable)}</option>`)}</select></div>
        <div class="grid grid-2" style="gap:12px">
          <div class="field" data-for="refund credit"><label for="wd-amount">المبلغ (ج.م)</label><input class="input num" id="wd-amount" name="amount" type="number" min="1" step="0.01" inputmode="decimal" required dir="ltr"></div>
          <div class="field"><label for="wd-reason">السبب / ملاحظة <span class="tiny muted" data-for="credit">(إلزامي)</span></label><input class="input" id="wd-reason" name="reason" maxlength="300" placeholder="مثال: إلغاء نشاط، فرق سعر، تعويض…"></div>
        </div>
        <button class="btn btn-primary btn-lg" type="submit">${icon('wallet')} <span id="wd-submit">تنفيذ</span></button>
      </form>
      <div class="card" style="margin-top:12px"><div class="card-head"><h3>حركات المحفظة</h3></div>
        ${d.transactions.length ? html`<div class="table-wrap"><table class="table stack-sm"><thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>الرصيد</th><th>الطلب</th><th>بواسطة</th><th>ملاحظة</th></tr></thead>
          <tbody>${d.transactions.map((t) => html`<tr><td data-label="التاريخ" class="tiny">${date(t.createdAt, true)}</td><td data-label="النوع">${KIND[t.kind] || t.kind}</td>
            <td data-label="المبلغ"><b class="num" dir="ltr" style="color:${t.amount > 0 ? 'var(--success)' : 'var(--danger)'}">${t.amount > 0 ? '+' : '−'}${num(Math.abs(t.amount))}</b></td>
            <td data-label="الرصيد" class="num">${num(t.balanceAfter)}</td><td data-label="الطلب" class="num">${t.order || '—'}</td><td data-label="بواسطة">${t.by || '—'}</td><td data-label="ملاحظة" class="small">${t.note || ''}</td></tr>`)}</tbody></table></div>`
          : empty('لا توجد حركات بعد', '', 'wallet')}
      </div>
      ${d.orders.length ? html`<div class="card" style="margin-top:12px"><div class="card-head"><h3>طلبات الخادم</h3></div>
        <div class="table-wrap"><table class="table stack-sm"><thead><tr><th>الطلب</th><th>الحالة</th><th>الإجمالي</th><th>من المحفظة</th><th>مسترد</th></tr></thead>
        <tbody>${d.orders.map((o) => html`<tr><td data-label="الطلب" class="num">${o.orderNumber}</td><td data-label="الحالة">${o.status === 'cancelled' ? html`<span class="badge danger">ملغي</span>` : payBadge(o.paymentStatus)}</td>
          <td data-label="الإجمالي">${money(o.total)}</td><td data-label="من المحفظة">${o.walletUsed ? money(o.walletUsed) : '—'}</td><td data-label="مسترد">${o.refundedAmount ? money(o.refundedAmount) : '—'}</td></tr>`)}</tbody></table></div></div>` : ''}`.s;

    const form = box.querySelector('#wd-form');
    const sel = box.querySelector('#wd-order');
    const amount = box.querySelector('#wd-amount');
    const itemSel = box.querySelector('#wd-item');
    const byIn = box.querySelector('#wd-by');
    const sync = () => {
      const kind = form.kind.value;
      box.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(kind); });
      box.querySelector('#wd-reason').required = kind === 'credit';
      amount.required = kind !== 'reduce';
      if (kind === 'reduce') {
        const it = reducible[Number(itemSel.value)];
        if (it) {
          byIn.max = Math.min(it.free, it.quantity);
          const n = Math.max(1, Math.min(Number(byIn.value) || 1, Number(byIn.max)));
          const amt = Math.round(n * it.unitPrice * 100) / 100;
          box.querySelector('#wd-reduce-sum').innerHTML = html`يصبح <b class="num">${it.quantity - n}</b> ${unitW(it, it.quantity - n)} ·
            ${it.order.paymentStatus === 'confirmed' ? html`يرجع <b>${money(amt)}</b> لمحفظة الخادم` : html`يقل المطلوب تحويله <b>${money(amt)}</b>`}`.s;
        }
      }
      if (kind === 'refund' && sel.selectedOptions[0]) {
        const max = Number(sel.selectedOptions[0].dataset.max);
        amount.max = max; amount.value = max;
      } else { amount.removeAttribute('max'); }
      box.querySelector('#wd-submit').textContent = { refund: 'استرداد إلى المحفظة', reduce: 'تقليل العدد', credit: 'إضافة الرصيد' }[kind];
    };
    form.addEventListener('change', (e) => { if (e.target.name === 'kind' || e.target === sel || e.target === itemSel) sync(); });
    byIn.addEventListener('input', sync);
    sync();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (form.kind.value === 'reduce') {
        const it = reducible[Number(itemSel.value)];
        if (!it) { toast('لا يوجد عنصر يمكن تقليله', 'error'); return; }
        withLoading(form.querySelector('[type=submit]'), async () => {
          try {
            const r = await api.post(`/api/admin/wallet/orders/${it.order._id}/reduce`, { itemId: it._id, by: Number(byIn.value), reason: form.reason.value.trim() });
            toast(r.refunded ? `تم التقليل واسترداد ${moneyText(r.refunded)} — رصيد ${s.fullName} الآن ${moneyText(r.balance)}` : `تم التقليل — إجمالي الطلب الآن ${moneyText(r.total)}`, 'success', 6000);
            show(s._id);
          } catch (err) { toastError(err); }
        });
        return;
      }
      const body = { kind: form.kind.value, amount: Number(amount.value), reason: form.reason.value.trim() };
      if (body.kind === 'refund') body.orderId = sel.value;
      withLoading(form.querySelector('[type=submit]'), async () => {
        try {
          const r = await api.post(`/api/admin/wallet/${s._id}`, body);
          toast(`${body.kind === 'refund' ? 'تم الاسترداد' : 'تمت إضافة الرصيد'} — رصيد ${s.fullName} الآن ${moneyText(r.balance)}`, 'success', 6000);
          show(s._id);
        } catch (err) { toastError(err); }
      });
    });
  }

  if (servantId) show(servantId); else if (query) search();
  setTimeout(() => q.focus(), 30);
}
