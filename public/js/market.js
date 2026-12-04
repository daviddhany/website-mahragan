// Marketplace UI shared by the public site and the servant app.
import { html, mount, $, $$, api, icon, cover, money, deadline, empty, skeletonCards, debounce, capacityMeter, GENDER_RULE, toastError, qs, esc } from './core.js';

export async function renderMarket(root, { href }) {
  mount(root, html`
    <div class="market-toolbar">
      <div class="searchbox">${icon('search')}<input class="input" type="search" id="mk-q" placeholder="ابحث عن نشاط: كرة قدم، ألحان، رسم…" aria-label="بحث"></div>
      <div class="row-between">
        <div class="chips" id="mk-cats" role="tablist" aria-label="التصنيفات"></div>
        <label class="check small"><input type="checkbox" id="mk-avail"> المتاح للشراء فقط</label>
      </div>
    </div>
    <div id="mk-grid">${skeletonCards(6)}</div>`);

  const state = { q: '', category: '', available: false };
  const cats = await api.get('/api/public/categories').catch(() => []);
  mount('#mk-cats', html`<button class="chip is-active" data-cat="">الكل</button>${cats.map((c) => html`<button class="chip" data-cat="${c._id}">${icon(c.icon)} ${c.name}</button>`)}`);
  $$('#mk-cats svg').forEach((s) => { s.style.width = '16px'; });

  const load = async () => {
    try {
      const list = await api.get(`/api/public/activities${qs({ q: state.q, category: state.category, available: state.available ? 1 : '' })}`);
      if (!list.length) return mount('#mk-grid', empty('لا توجد أنشطة مطابقة', 'جرّب كلمة بحث أخرى أو تصنيفاً مختلفاً', 'search'));
      mount('#mk-grid', html`<div class="activity-grid">${list.map((a) => activityCard(a, href(a._id)))}</div>`);
    } catch (e) { toastError(e); mount('#mk-grid', empty('تعذّر تحميل الأنشطة', e.message, 'alert')); }
  };
  $('#mk-q').addEventListener('input', debounce((e) => { state.q = e.target.value.trim(); load(); }, 300));
  $('#mk-avail').addEventListener('change', (e) => { state.available = e.target.checked; load(); });
  $('#mk-cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    $$('#mk-cats .chip').forEach((c) => c.classList.toggle('is-active', c === b));
    state.category = b.dataset.cat;
    load();
  });
  load();
}

function teamsLabel(n) {
  if (n === 1) return 'فريق واحد متاح';
  if (n === 2) return 'فريقان متاحان';
  if (n <= 10) return `${n} فرق متاحة`;
  return `${n} فريقاً متاحاً`;
}

export function activityCard(a, link) {
  const status = a.purchaseClosed ? html`<span class="badge danger">انتهى الشراء</span>`
    : a.availableTeams === 0 ? html`<span class="badge">غير متاح حالياً</span>`
      : html`<span class="badge success">${teamsLabel(a.availableTeams)}</span>`;
  return html`<a class="activity-card" href="${link}">
    <div style="position:relative">${cover(a)}
      <div class="cover-badges" style="position:absolute;top:12px;inset-inline:12px;display:flex;justify-content:space-between">
        ${a.category ? html`<span class="badge plain">${a.category.name}</span>` : html`<span></span>`}${status}
      </div></div>
    <div class="activity-body">
      <h3>${a.name}</h3>
      <p>${a.summary || 'اضغط لعرض التفاصيل والفرق المتاحة'}</p>
      ${a.requiresBirthCertificate ? html`<span class="tiny muted">${icon('file')} يتطلب شهادة ميلاد</span>` : ''}
      <div class="activity-meta">
        <div><div class="tiny muted">يبدأ من</div><div class="price">${a.minPrice === null ? '—' : money(a.minPrice)}</div><div class="tiny muted">${a.priceUnit === 'team' ? 'للفريق كاملاً' : 'للمخدوم'}</div></div>
        <div style="text-align:end">${deadline(a.purchaseDeadline, 'الشراء حتى')}</div>
      </div>
    </div></a>`;
}

/**
 * Activity details with team picker.
 * mode: 'public' (shows login CTA) | 'servant' (add to cart via onAdd)
 */
export async function renderActivity(root, id, { mode, onAdd, backHref }) {
  root.innerHTML = '<div class="loader"></div>';
  let a;
  try { a = await api.get(`/api/public/activities/${encodeURIComponent(id)}`); } catch (e) {
    return mount(root, empty('النشاط غير موجود', e.message, 'alert', html`<a class="btn btn-primary" href="${backHref}">العودة للأنشطة</a>`));
  }
  document.title = `${a.name} · مهرجان الكرازة`;
  const firstAvail = a.teams.find((t) => t.purchasable);
  mount(root, html`
    <a class="back-link" href="${backHref}">${icon('arrow')} كل الأنشطة</a>
    <div class="activity-hero">
      <div class="stack">
        ${cover(a)}
        <div class="row">${a.category ? html`<span class="badge accent plain">${a.category.name}</span>` : ''}
          ${a.requiresBirthCertificate ? html`<span class="badge info plain">${icon('file')} يتطلب شهادة ميلاد للمخدوم</span>` : ''}
          ${a.participation === 'team' ? html`<span class="badge success plain">${icon('users')} مسابقة فرق (${a.squadSize.min}–${a.squadSize.max} أعضاء)</span>` : ''}</div>
        <h1 style="margin:0">${a.name}</h1>
        ${a.summary ? html`<p class="muted" style="font-size:1.05rem;margin:0">${a.summary}</p>` : ''}
        <div class="card card-pad stack" style="--gap:10px">
          <div class="row" style="gap:20px">${deadline(a.purchaseDeadline, 'آخر موعد للشراء')}${deadline(a.registrationDeadline, 'آخر موعد لتسجيل المخدومين')}</div>
          ${a.description ? html`<hr class="divider"><div style="white-space:pre-line">${a.description}</div>` : ''}
          ${a.attachments.length ? html`<hr class="divider"><div class="row">${a.attachments.map((f) => html`<a class="btn btn-soft btn-sm" href="${f.url}" target="_blank" rel="noopener">${icon('file')} ${f.name}</a>`)}</div>` : ''}
        </div>
      </div>
      <div class="sticky">
        <div class="card buy-box">
          <div class="row-between"><h3 style="margin:0">اختر الفريق</h3><span class="tiny muted">${a.teams.length} فرق</span></div>
          ${a.priceUnit === 'team' ? html`<div class="panel-note small">${icon('users')}<span>هنا تشتري <b>الفريق كاملاً</b> (حتى ${a.squadSize?.max || 10} أعضاء). لو محتاج 5 فرق اشترِ 5 — كل فريق يأخذ كوداً خاصاً بعد تأكيد الدفع.</span></div>` : ''}
          ${a.teams.length ? html`<div class="team-list" role="radiogroup" aria-label="الفرق">${a.teams.map((t) => teamOption(t, firstAvail && t._id === firstAvail._id, a.priceUnit))}</div>`
            : empty('لا توجد فرق بعد', 'سيتم إضافة الفرق قريباً', 'layers')}
          ${mode === 'servant' ? html`
            <div class="row-between"><span class="label">${a.priceUnit === 'team' ? 'عدد الفرق' : 'عدد المخدومين'}</span>
              <div class="qty"><button type="button" data-q="+1" aria-label="زيادة">+</button><input id="qty" type="number" min="1" value="1" inputmode="numeric" aria-label="الكمية"><button type="button" data-q="-1" aria-label="إنقاص">−</button></div></div>
            <div class="buy-total"><span class="muted">الإجمالي</span><b class="price" id="buy-total">—</b></div>
            <button class="btn btn-primary btn-lg btn-block" id="add-cart" ${firstAvail ? '' : 'disabled'}>${icon('cart')} أضف إلى السلة</button>
            <p class="tiny muted" style="margin:0;text-align:center">يمكنك إضافة فرق من أنشطة مختلفة ودفعها كلها بتحويل واحد.</p>`
            : html`<a class="btn btn-primary btn-lg btn-block" href="/login?next=${encodeURIComponent(`/app#/activity/${a._id}`)}">سجّل الدخول للشراء</a>
            <p class="tiny muted" style="margin:0;text-align:center">ليس لديك حساب؟ <a href="/register">أنشئ حساب خادم في دقيقة</a> — يتفعّل فوراً.</p>`}
        </div>
      </div>
    </div>`);

  const priceOf = () => {
    const sel = $('input[name=team]:checked', root);
    return sel ? Number(sel.dataset.price) : 0;
  };
  const update = () => {
    $$('.team-option', root).forEach((o) => o.classList.toggle('is-selected', o.querySelector('input').checked));
    const q = $('#qty', root);
    if (q && $('#buy-total', root)) $('#buy-total', root).innerHTML = money(priceOf() * Math.max(1, Number(q.value) || 1)).s;
  };
  root.addEventListener('change', update);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (b) { const q = $('#qty', root); q.value = Math.max(1, (Number(q.value) || 1) + Number(b.dataset.q)); update(); }
  });
  $('#qty', root)?.addEventListener('input', update);
  $('#add-cart', root)?.addEventListener('click', async (e) => {
    const sel = $('input[name=team]:checked', root);
    if (!sel) return;
    await onAdd(sel.value, Math.max(1, Number($('#qty', root).value) || 1), e.currentTarget);
  });
  update();
}

function teamOption(t, checked, unit = 'child') {
  const disabled = !t.purchasable;
  return html`<label class="team-option ${disabled ? 'is-disabled' : ''}">
    <input type="radio" name="team" value="${t._id}" data-price="${t.price}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
    <div style="display:grid;gap:4px;min-width:0">
      <span class="t-name">${t.name}</span>
      <span class="t-sub"><span class="badge plain">${GENDER_RULE[t.genderRule]}</span>${t.description ? html`<span>${t.description}</span>` : ''}</span>
      ${capacityMeter(t)}
      ${disabled && t.purchaseBlockedReason ? html`<span class="tiny" style="color:var(--danger)">${t.purchaseBlockedReason}</span>` : ''}
    </div>
    <div class="price">${money(t.price)}<div class="tiny muted" style="text-align:end">${unit === 'team' ? 'للفريق' : 'للمخدوم'}</div></div>
  </label>`;
}

export { esc };
