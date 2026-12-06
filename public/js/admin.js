// Admin dashboard (hash-routed). Navigation is built from the user's permissions;
// the server re-checks every permission on every API call.
import {
  html, raw, mount, $, $$, api, qs, icon, getMe, logout, toast, toastError, modal, confirmDialog, withLoading, formData,
  money, num, date, ago, payBadge, PAY, supportBadge, SUPPORT, GENDER, GENDER_RULE, empty, loader, hashRouter, debounce,
  capacityMeter, getSocket, phone, bindDropzone, dropzone, enforceAccountGate, accountModal, phoneInput
} from './core.js';
import { bindPill, countUp } from './motion.js';
import { openWalletDesk, renderWalletDesk } from './wallet-staff.js';
import { installRipple } from './celebrate.js';

const view = $('#view');
let railPill = null;
let lastTabPill = null;
let me;
const can = (p) => me.permissions.includes('*') || me.permissions.includes(p);
const canAny = (...ps) => ps.some(can);

// [href, icon, label, visible(), pill key, description]
const NAV = [
  ['عام', [
    ['#/', 'chart', 'نظرة عامة', () => can('dashboard.view'), null, 'صورة سريعة لحالة المهرجان: الخدام، المدفوعات، التسجيلات وإشغال الفرق.'],
    ['#/reports', 'gauge', 'التقارير والتصدير', () => can('reports.view'), null, 'تقارير المناطق والكنائس والإيرادات، وتصدير كل البيانات إلى Excel.']
  ]],
  ['المتجر', [
    ['#/activities', 'store', 'الأنشطة', () => can('activities.manage'), null, 'أضف الأنشطة وفئاتها وأسعارها ومواعيدها، وحدد هل المسابقة فردية أم فرق.'],
    ['#/categories', 'tag', 'التصنيفات', () => can('activities.manage'), null, 'أنواع الأنشطة: الرياضة تتطلب شهادة ميلاد لكل مخدوم.'],
    ['#/teams', 'layers', 'الفئات والسعة والأسعار', () => canAny('activities.manage', 'capacity.manage', 'pricing.manage'), null, 'لكل فئة سعة وسعر مستقل؛ تقليل السعة لا يحذف أي تسجيل.']
  ]],
  ['العمليات', [
    ['#/orders', 'receipt', 'الطلبات', () => can('orders.view'), null, 'كل طلب يُدفع بتحويل واحد يغطي كل عناصره.'],
    ['#/payments', 'wallet', 'المدفوعات', () => canAny('payments.view', 'payments.review'), 'pending', 'إثباتات الدفع وسجل المراجعة؛ التأكيد يفتح التسجيل لكل عناصر الطلب.'],
    ['#/wallet', 'wallet', 'محافظ الخدام', () => can('wallet.manage'), null, 'استرداد مبالغ الطلبات المدفوعة لمحفظة الخادم، أو إضافة رصيد له بكوده.'],
    ['#/support', 'inbox', 'صندوق الدعم', () => can('support.handle'), 'support', 'محادثات الخدام المباشرة: الإسناد، الرد، والمتابعة.']
  ]],
  ['المشاركون', [
    ['#/registrations', 'child', 'التسجيلات', () => canAny('registrations.view', 'registrations.manage'), null, 'كل مخدوم مسجل في نشاط، مع الكود والفريق والمستندات.'],
    ['#/squads', 'users', 'الفرق المشاركة', () => canAny('registrations.view', 'registrations.manage'), null, 'كل فريق بكود خاص: كود الكنيسة + كود النشاط + رقم الفريق.'],
    ['#/children', 'star', 'المخدومين', () => canAny('registrations.view', 'registrations.manage'), null, 'قائمة المخدومين بدون تكرار وعدد أنشطة كل منهم.'],
    ['#/servants', 'user', 'الخدام', () => canAny('servants.view', 'servants.manage'), null, 'حسابات الخدام وأكوادهم وطلباتهم؛ الإيقاف وكلمات المرور المؤقتة.']
  ]],
  ['الإعداد', [
    ['#/geo', 'map', 'المناطق والكنائس', () => can('geo.manage'), null, 'أكواد المناطق والكنائس وحدود الخدام (ذكور / إناث) لكل كنيسة.'],
    ['#/settings', 'settings', 'إعدادات النظام', () => can('settings.manage'), null, 'فتح وغلق المتجر والتسجيل، بيانات انستاباي، الحدود والأمان.'],
    ['#/users', 'key', 'حسابات الموظفين', () => can('users.manage'), null, 'حسابات الإدارة والسكرتارية وخدمة العملاء.'],
    ['#/roles', 'shield', 'الأدوار والصلاحيات', () => can('roles.manage'), null, 'ما يستطيع كل دور رؤيته وتنفيذه.'],
    ['#/audit', 'history', 'سجل العمليات', () => can('audit.view'), null, 'كل إجراء إداري وحدث أمان مسجل بمن نفّذه ومتى.']
  ]]
];
const PAGES = NAV.flatMap(([group, links]) => links.map(([h, i, l, ok, pill, d]) => ({ h, i, l, ok, pill, d, group })));
const visiblePages = () => PAGES.filter((p) => p.ok());
const currentKey = () => { const h = location.hash || '#/'; return h === '#/' ? '#/' : `#/${h.split('/')[1].split('?')[0]}`; };

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return (parts[0] || '').slice(0, 1) + (parts[1] || '').slice(0, 1);
}

function buildSidebar() {
  mount('#sidebar', html`
    <a class="rail-logo" href="#/" title="إدارة المهرجان"><img src="/img/mark.svg" alt=""><span class="rail-brand"><b>إدارة المهرجان</b><small>${me.roleName}</small></span></a>
    <div class="rail-scroll">
      ${NAV.map(([group, links]) => {
        const visible = links.filter((l) => l[3]());
        return visible.length ? html`<div class="rail-group"><span class="rail-label">${group}</span>${visible.map(([h, i, l, , pill]) => html`
          <a class="rail-link" href="${h}" data-tip="${l}" aria-label="${l}">${icon(i)}<span class="rail-text">${l}</span>${pill ? html`<span class="rail-badge" data-pill="${pill}" hidden></span>` : ''}</a>`)}</div>` : '';
      })}
      ${can('payments.review') ? html`<div class="rail-group"><a class="rail-link" href="/desk" data-tip="مكتب مراجعة المدفوعات" aria-label="مكتب مراجعة المدفوعات">${icon('eye')}<span class="rail-text">مكتب مراجعة المدفوعات</span></a></div>` : ''}
    </div>
    <div class="rail-foot">
      <a class="rail-link" href="/" data-tip="الموقع" aria-label="الموقع">${icon('home')}<span class="rail-text">الموقع</span></a>
      <button class="rail-me" id="my-account" aria-label="حسابي والأمان"><span class="rail-avatar">${initials(me.fullName)}</span><span class="rail-me-text"><b>${me.fullName}</b><small>حسابي والأمان</small></span></button>
    </div>`);
  $('#my-account').addEventListener('click', () => { toggleMenu(false); accountModal(); });
  $('#menu').innerHTML = icon('menu').s;
  $('#menu').addEventListener('click', () => toggleMenu(true));
  buildTopbar();
  railPill = bindPill($('.rail-scroll'), { variant: 'fill', selector: '.rail-link.is-active' });
  new MutationObserver(() => countUp(view)).observe(view, { childList: true, subtree: true });
}

function buildTopbar() {
  // quick-create menu (only what this role may do) + notifications + logout
  const quick = [
    can('activities.manage') && ['activity', 'store', 'نشاط جديد'],
    can('activities.manage') && ['category', 'tag', 'تصنيف جديد'],
    can('geo.manage') && ['church', 'church', 'كنيسة جديدة'],
    can('users.manage') && ['user', 'key', 'حساب موظف']
  ].filter(Boolean);
  mount('#top-quick', html`
    ${quick.length ? html`<div class="pop-wrap"><button class="btn btn-accent btn-sm" id="quick-btn" aria-haspopup="menu" aria-label="إضافة جديد">${icon('plus')}<span class="btn-label">جديد</span></button>
      <div class="pop" id="quick-menu" role="menu" hidden>${quick.map(([k, i, l]) => html`<button class="pop-item" data-quick="${k}" role="menuitem">${icon(i)} ${l}</button>`)}</div></div>` : ''}
    <div class="pop-wrap"><button class="btn btn-ghost btn-icon bell" id="bell" aria-label="التنبيهات">${icon('bell')}<span class="bell-dot" id="bell-dot" hidden></span></button>
      <div class="pop" id="bell-menu" hidden></div></div>
    <button class="btn btn-ghost btn-icon" id="logout" aria-label="تسجيل الخروج" title="خروج">${icon('logout')}</button>`);
  $('#logout').addEventListener('click', logout);
  const closePops = () => $$('.pop').forEach((p) => { p.hidden = true; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.pop-wrap')) closePops(); });
  $('#quick-btn')?.addEventListener('click', () => { const m = $('#quick-menu'); const open = m.hidden; closePops(); m.hidden = !open; });
  $('#quick-menu')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    closePops();
    const k = b.dataset.quick;
    if (k === 'activity') activityForm({}, () => { if (currentKey() === '#/activities') activities(); });
    if (k === 'category') location.hash = '#/categories';
    if (k === 'church') location.hash = '#/geo';
    if (k === 'user') location.hash = '#/users';
  });
  $('#bell').addEventListener('click', () => { const m = $('#bell-menu'); const open = m.hidden; closePops(); m.hidden = !open; });

  // command search (Ctrl+K): jump to a page, or search servants / team codes / orders
  $('#cmd-icon').innerHTML = icon('search').s;
  const input = $('#cmd-input');
  const menu = $('#cmd-menu');
  const render = () => {
    const q = input.value.trim();
    const pages = visiblePages().filter((p) => !q || p.l.includes(q) || p.group.includes(q)).slice(0, 6);
    const searches = q ? [
      canAny('servants.view', 'servants.manage') && ['#/servants', 'user', `خادم: «${q}»`],
      canAny('registrations.view', 'registrations.manage') && ['#/squads', 'users', `كود فريق: «${q}»`],
      canAny('registrations.view', 'registrations.manage') && ['#/registrations', 'child', `مخدوم: «${q}»`],
      can('orders.view') && ['#/orders', 'receipt', `طلب: «${q}»`]
    ].filter(Boolean) : [];
    menu.innerHTML = html`${pages.map((p) => html`<a class="pop-item" href="${p.h}">${icon(p.i)} ${p.l}<span class="tiny muted" style="margin-inline-start:auto">${p.group}</span></a>`)}
      ${searches.length ? html`<div class="pop-sep"></div>${searches.map(([h, i, l]) => html`<a class="pop-item" href="${h}" data-q="${q}">${icon(i)} ${l}</a>`)}` : ''}`.s;
    menu.hidden = !pages.length && !searches.length;
  };
  input.addEventListener('focus', render);
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = menu.querySelector('a'); if (first) first.click(); }
    if (e.key === 'Escape') { input.blur(); menu.hidden = true; }
  });
  menu.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    if (a.dataset.q) presetQuery = a.dataset.q;
    input.value = '';
    menu.hidden = true;
    if (a.getAttribute('href') === location.hash) { e.preventDefault(); window.dispatchEvent(new HashChangeEvent('hashchange')); }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#cmd')) menu.hidden = true; });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); input.select(); }
  });
}
let presetQuery = '';

function toggleMenu(open) {
  $('#sidebar').classList.toggle('is-open', open);
  $('.scrim')?.remove();
  if (open) { const s = document.createElement('div'); s.className = 'scrim'; s.onclick = () => toggleMenu(false); document.body.append(s); }
}
function setActive() {
  const key = currentKey();
  $$('.rail-link').forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === key));
  railPill?.sync();
  toggleMenu(false);
}

/** Page header in the style of the reference: overline · big title · description · sibling tabs · actions. */
function top(title, actions = '') {
  document.title = `${title} · إدارة المهرجان`;
  const key = currentKey();
  const page = PAGES.find((p) => p.h === key) || PAGES.find((p) => key.startsWith(p.h) && p.h !== '#/');
  const group = page ? page.group : '';
  const siblings = page ? visiblePages().filter((p) => p.group === group) : [];
  mount('#crumbs', html`<a href="#/">إدارة المهرجان</a>${group ? html`<span class="crumb-sep">›</span><span>${group}</span>` : ''}<span class="crumb-sep">›</span><b>${title}</b>`);
  mount('#page-head', html`
    <div class="page-head-row">
      <div>
        <div class="overline">${group || 'إدارة المهرجان'} · ${new Date().toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h1>${title}</h1>
        ${page && page.d && page.h === key ? html`<p class="page-desc">${page.d}</p>` : ''}
      </div>
      <div class="row page-actions">${actions}</div>
    </div>
    ${siblings.length > 1 ? html`<div class="tabs-line" role="tablist">${siblings.map((p) => html`<a class="tab ${p.h === key ? 'is-active' : ''}" href="${p.h}" role="tab" aria-selected="${p.h === key}">${p.l}${p.pill ? html`<span class="tab-count" data-pill="${p.pill}" hidden></span>` : ''}</a>`)}</div>` : ''}`);
  refreshPills(true);
  // underline slides from the previously selected tab (the header is re-rendered on every page)
  const tl = $('#page-head .tabs-line');
  if (tl) {
    const prev = lastTabPill && lastTabPill.__group === group ? lastTabPill.__st : null;
    const res = bindPill(tl, { variant: 'line', selector: '.tab.is-active', from: prev });
    res.pill.__group = group;
    lastTabPill = res.pill;
    // on phones the tab row scrolls sideways: bring the selected tab into view
    const act = tl.querySelector('.tab.is-active');
    if (act && tl.scrollWidth > tl.clientWidth) tl.scrollLeft += act.getBoundingClientRect().left - tl.getBoundingClientRect().left - (tl.clientWidth - act.offsetWidth) / 2;
  }
}

let pillCache = { pending: 0, support: 0 };
async function refreshPills(fromCache) {
  const paint = () => {
    $$('[data-pill]').forEach((p) => { const n = pillCache[p.dataset.pill] || 0; p.hidden = !n; p.textContent = n; });
    const total = pillCache.pending + pillCache.support;
    const dot = $('#bell-dot');
    if (dot) { dot.hidden = !total; dot.textContent = total; }
    const bm = $('#bell-menu');
    if (bm) {
      bm.innerHTML = html`${total ? '' : html`<div class="pop-empty">${icon('check')} لا توجد تنبيهات جديدة</div>`}
        ${pillCache.pending ? html`<a class="pop-item" href="/desk">${icon('wallet')} <span><b class="num">${pillCache.pending}</b> إثبات دفع بانتظار المراجعة</span></a>` : ''}
        ${pillCache.support ? html`<a class="pop-item" href="#/support">${icon('inbox')} <span><b class="num">${pillCache.support}</b> محادثة دعم في الانتظار</span></a>` : ''}`.s;
    }
  };
  if (fromCache) return paint();
  try {
    if (canAny('payments.view', 'payments.review')) pillCache.pending = (await api.get('/api/admin/payments?status=pending_verification&limit=1')).total;
    if (can('support.handle')) pillCache.support = (await api.get('/api/support/conversations?scope=queue')).length;
  } catch { /* ignore */ }
  paint();
}

/* ───────────── generic data table page ───────────── */
async function tablePage({ endpoint, filters = [], columns, onRow, empty: emptyText = 'لا توجد بيانات', paged = true, afterLoad, extraTop = '' }) {
  const state = { page: 1 };
  mount(view, html`${extraTop}<div class="card">
    ${filters.length ? html`<div class="filters" id="filters">${filters.map((f) => f.type === 'search'
      ? html`<div class="searchbox">${icon('search')}<input class="input" name="${f.name}" type="search" placeholder="${f.placeholder || 'بحث…'}"></div>`
      : html`<select class="input" name="${f.name}" aria-label="${f.label}"><option value="">${f.label}</option>${f.groups ? f.groups.map(([g, opts]) => html`<optgroup label="${g}">${opts.map(([v, l]) => html`<option value="${v}" ${f.value === v ? 'selected' : ''}>${l}</option>`)}</optgroup>`) : f.options.map(([v, l]) => html`<option value="${v}" ${f.value === v ? 'selected' : ''}>${l}</option>`)}</select>`)}</div>` : ''}
    <div id="tbl"><div class="loader"></div></div></div>`);
  filters.forEach((f) => { if (f.value) state[f.name] = f.value; });
  if (presetQuery && filters.some((f) => f.name === 'q')) {
    state.q = presetQuery;
    const box = view.querySelector('#filters [name=q]');
    if (box) box.value = presetQuery;
  }
  presetQuery = '';
  const load = async () => {
    try {
      const data = await api.get(endpoint + qs({ ...state, limit: paged ? 25 : undefined }));
      const rows = Array.isArray(data) ? data : data.items;
      afterLoad?.(data);
      if (!rows.length) return mount('#tbl', empty(emptyText, '', 'search'));
      const pages = data.total ? Math.ceil(data.total / data.limit) : 1;
      mount('#tbl', html`<div class="table-wrap"><table class="table stack-sm"><thead><tr>${columns.map((c) => html`<th>${c.label}</th>`)}</tr></thead>
        <tbody>${rows.map((r, i) => html`<tr data-i="${i}" class="${onRow ? 'is-clickable' : ''}">${columns.map((c) => html`<td data-label="${c.label}" class="${c.cls || ''}">${c.render(r)}</td>`)}</tr>`)}</tbody></table></div>
        ${pages > 1 ? html`<div class="pager"><button class="btn btn-sm" data-page="-1" ${state.page <= 1 ? 'disabled' : ''}>السابق</button><span class="small muted">صفحة <span class="num">${state.page}</span> من <span class="num">${pages}</span> · <span class="num">${data.total}</span> سجل</span><button class="btn btn-sm" data-page="1" ${state.page >= pages ? 'disabled' : ''}>التالي</button></div>` : html`<div class="pager small muted"><span class="num">${data.total ?? rows.length}</span> سجل</div>`}`);
      $('#tbl').onclick = (e) => {
        const pg = e.target.closest('[data-page]');
        if (pg) { state.page += Number(pg.dataset.page); return load(); }
        if (e.target.closest('button, a, input, select')) return;
        const tr = e.target.closest('tr[data-i]');
        if (tr && onRow) onRow(rows[Number(tr.dataset.i)], load);
      };
      $('#tbl').querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => columns.find((c) => c.actions)?.actions(b.dataset.act, rows[Number(b.closest('tr').dataset.i)], load, b)));
    } catch (e) { mount('#tbl', empty('تعذّر التحميل', e.message, 'alert')); }
  };
  const f = $('#filters');
  if (f) {
    f.addEventListener('input', debounce((e) => { if (e.target.type === 'search') { state[e.target.name] = e.target.value.trim(); state.page = 1; load(); } }, 300));
    f.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') { state[e.target.name] = e.target.value; state.page = 1; load(); } });
  }
  await load();
  return load;
}
let lookups;
// church filter options grouped by district (<optgroup>)
const churchGroups = (L) => L.districts.map((d) => [d.name, L.churches.filter((c) => String(c.district) === String(d._id)).map((c) => [c._id, c.name])]).filter(([, cs]) => cs.length);
async function getLookups() { lookups = lookups || await api.get('/api/admin/lookups'); return lookups; }

/* ───────────── overview ───────────── */
async function overview() {
  top('نظرة عامة', can('payments.review') ? html`<a class="btn btn-primary btn-sm" href="/desk">${icon('eye')} مراجعة المدفوعات</a>` : '');
  mount(view, loader());
  const o = await api.get('/api/admin/overview');
  const ord = (k) => o.orders[k] || { n: 0, amount: 0 };
  const maxDay = Math.max(1, ...o.registrationsDaily.map((d) => d.n));
  const maxAct = Math.max(1, ...o.topActivities.map((a) => a.n));
  mount(view, html`
    <div class="grid grid-4">
      <div class="card stat"><span class="stat-icon">${icon('user')}</span><span class="stat-label">الخدام</span><span class="stat-value num">${num(o.servants)}</span><span class="stat-foot">+<span class="num">${o.newServants}</span> هذا الأسبوع</span></div>
      <div class="card stat"><span class="stat-icon">${icon('wallet')}</span><span class="stat-label">إيراد مؤكد</span><span class="stat-value">${money(o.confirmedRevenue)}</span><span class="stat-foot">من متوقع ${money(o.expectedRevenue)}</span></div>
      <div class="card stat"><span class="stat-icon">${icon('clock')}</span><span class="stat-label">مدفوعات قيد المراجعة</span><span class="stat-value num">${ord('pending_verification').n}</span><span class="stat-foot">${money(o.pendingRevenue)}</span></div>
      <div class="card stat"><span class="stat-icon">${icon('child')}</span><span class="stat-label">تسجيلات المخدومين</span><span class="stat-value num">${num(o.registrations)}</span><span class="stat-foot"><span class="num">${o.children}</span> مخدوم فريد</span></div>
    </div>
    <div class="grid grid-2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>التسجيلات اليومية</h3><span class="small muted">آخر 14 يوماً</span></div>
        <div class="card-pad"><div class="bar-chart" role="img" aria-label="عدد التسجيلات اليومية خلال آخر 14 يوماً">${o.registrationsDaily.map((d) => html`<div class="bar" title="${d.date}: ${d.n} تسجيل"><i style="height:${(d.n / maxDay) * 100}%"></i><span>${d.date.slice(8)}</span></div>`)}</div>
        <div class="tiny muted" style="margin-top:6px">أعلى يوم: <span class="num">${maxDay === 1 && !o.registrationsDaily.some((d) => d.n) ? 0 : maxDay}</span> تسجيل</div></div></div>
      <div class="card"><div class="card-head"><h3>أكثر الأنشطة تسجيلاً</h3></div>
        <div class="card-pad">${o.topActivities.length ? o.topActivities.map((a) => html`<div class="hbar" title="${a.name}: ${a.n}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${a.name}</span><div class="meter"><i style="width:${(a.n / maxAct) * 100}%"></i></div><b class="num">${a.n}</b></div>`) : empty('لا توجد تسجيلات بعد', '', 'chart')}</div></div>
    </div>
    ${capacitySection(o)}
    <div class="grid grid-2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>الطلبات حسب حالة الدفع</h3><a class="small" href="#/orders">كل الطلبات</a></div>
        <div class="card-pad stack" style="--gap:10px">${Object.keys(PAY).map((k) => html`<div class="row-between"><span>${payBadge(k)}</span><span><b class="num">${ord(k).n}</b> طلب · ${money(ord(k).amount)}</span></div>`)}</div></div>
      ${can('support.handle') ? html`<div class="card"><div class="card-head"><h3>الدعم المباشر</h3><a class="small" href="#/support">فتح الصندوق</a></div>
        <div class="card-pad stack" style="--gap:10px"><div class="row-between"><span>${icon('inbox')} محادثات مفتوحة</span><b class="num">${o.support.open}</b></div><div class="row-between"><span>${icon('clock')} في الانتظار</span><b class="num">${o.support.waiting}</b></div></div></div>` : ''}
    </div>
`);
}

/** Capacity heat-grid (one row per activity, one tile per division) + ranked "almost full" list. */
function capacitySection(o) {
  const grid = o.capacityGrid || [];
  if (!grid.length) return '';
  const level = (t) => {
    if (t.capacityMode === 'unlimited') return 'heat-inf';
    const u = t.capacity ? ((t.registeredCount + t.heldCount) / t.capacity) * 100 : 100;
    return t.overCapacity || u > 100 ? 'heat-4' : u >= 85 ? 'heat-3' : u >= 50 ? 'heat-2' : u >= 20 ? 'heat-1' : 'heat-0';
  };
  let cellIndex = 0;
  const rows = [];
  grid.forEach((t) => {
    let r = rows.find((x) => String(x.id) === String(t.activityId));
    if (!r) { r = { id: t.activityId, name: t.activity, teams: [] }; rows.push(r); }
    r.teams.push(t);
  });
  const limited = grid.filter((t) => t.capacityMode === 'limited');
  const remaining = limited.reduce((s, t) => s + (t.remaining || 0), 0);
  const ranked = limited.slice().sort((a, b) => (b.utilization || 0) - (a.utilization || 0)).slice(0, 7);
  return html`<div class="heat-wrap" style="margin-top:18px">
    <div class="card">
      <div class="card-head"><div><h3>خريطة إشغال الفئات</h3><div class="tiny muted">كل مربع فئة: الرقم = المسجلين، والنسبة = الإشغال (مسجل + محجوز) من السعة</div></div><a class="small" href="#/teams">إدارة السعة</a></div>
      <div class="heat-grid">${rows.map((r) => html`<div class="heat-row"><span title="${r.name}">${r.name}</span><div class="heat-cells">
        ${r.teams.map((t) => html`<div class="heat-cell ${level(t)}" style="--i:${cellIndex++}" title="${t.activity} – ${t.team}: ${t.registeredCount} مسجل${t.capacityMode === 'limited' ? ` من ${t.capacity}` : ''}">
          <b class="num">${t.registeredCount}</b><small>${t.capacityMode === 'unlimited' ? 'مفتوحة' : `${Math.min(999, t.utilization ?? 0)}%`} · ${t.team}</small></div>`)}</div></div>`)}</div>
      <div class="heat-legend"><span><i class="heat-0"></i>أقل من 20%</span><span><i class="heat-1"></i>20–50%</span><span><i class="heat-2"></i>50–85%</span><span><i class="heat-3"></i>85–100%</span><span><i class="heat-4"></i>تجاوز السعة</span><span><i class="heat-inf"></i>سعة مفتوحة</span></div>
    </div>
    <div class="card">
      <div class="card-pad" style="padding-bottom:10px"><div class="tiny muted">${ranked.filter((t) => (t.utilization || 0) >= 85).length} فئات قاربت الاكتمال</div>
        <div class="rank-big"><span class="num">${num(remaining)}</span> <small class="small muted" style="font-family:var(--font);font-weight:500">مكان متبقٍ في الفئات المحدودة</small></div></div>
      <div class="rank-list">${ranked.map((t) => html`<div class="rank-item">
        <div class="rank-thumb" style="background:${t.color}">${t.cover ? html`<img src="${t.cover}" alt="" loading="lazy">` : icon(t.icon)}</div>
        <div style="min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${t.team}</b><span class="tiny muted">${t.activity}</span></div>
        <div class="rk-r"><b class="num">${t.utilization ?? 0}%</b><span class="num">${t.remaining ?? 0}</span> متبقٍ</div></div>`)}</div>
    </div>
  </div>`;
}

/* ───────────── categories ───────────── */
async function categories() {
  top('التصنيفات', html`<button class="btn btn-primary btn-sm" id="add">${icon('plus')} تصنيف جديد</button>`);
  const edit = (c = {}, reload) => {
    const m = modal({
      title: c._id ? 'تعديل تصنيف' : 'تصنيف جديد',
      body: html`<form class="form-grid" id="f">
        <div class="field span-all"><label>الاسم</label><input class="input" name="name" value="${c.name || ''}" required></div>
        <div class="field span-all"><label>الوصف</label><input class="input" name="description" value="${c.description || ''}"></div>
        <div class="field"><label>اللون</label><input class="input" type="color" name="color" value="${c.color || '#0F5257'}" style="padding:4px"></div>
        <div class="field"><label>الأيقونة</label><select class="input" name="icon">${['sparkle', 'ball', 'book', 'music', 'palette', 'chip', 'star'].map((i) => html`<option ${c.icon === i ? 'selected' : ''}>${i}</option>`)}</select></div>
        <div class="field"><label>الترتيب</label><input class="input" type="number" name="sortOrder" value="${c.sortOrder || 0}"></div>
        <label class="check span-all"><input type="checkbox" name="requiresBirthCertificate" ${c.requiresBirthCertificate ? 'checked' : ''}> نوع رياضي: يتطلب شهادة ميلاد لكل مخدوم</label>
        <label class="check span-all"><input type="checkbox" name="isActive" ${c.isActive !== false ? 'checked' : ''}> مفعّل</label></form>`,
      foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>`
    });
    m.$('#s').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
      try { await (c._id ? api.put(`/api/admin/categories/${c._id}`, formData(m.$('#f'))) : api.post('/api/admin/categories', formData(m.$('#f')))); m.close(); toast('تم الحفظ', 'success'); reload(); } catch (err) { toastError(err); }
    }));
  };
  const reload = await tablePage({
    endpoint: '/api/admin/categories', paged: false, onRow: (r, l) => edit(r, l),
    columns: [
      { label: 'التصنيف', render: (c) => html`<span class="row" style="gap:8px"><span style="width:14px;height:14px;border-radius:4px;background:${c.color}"></span><b>${c.name}</b></span><div class="tiny muted">${c.description}</div>` },
      { label: 'شهادة ميلاد', render: (c) => (c.requiresBirthCertificate ? html`<span class="badge info">مطلوبة</span>` : html`<span class="badge plain">غير مطلوبة</span>`) },
      { label: 'الأنشطة', render: (c) => html`<span class="num">${c.activities}</span>` },
      { label: 'الحالة', render: (c) => (c.isActive ? html`<span class="badge success">مفعّل</span>` : html`<span class="badge">متوقف</span>`) },
      { label: '', cls: 'actions', render: (c) => html`<button class="btn btn-sm btn-soft" data-act="add-activity">${icon('plus')} نشاط</button>`,
        actions: (act, c, load) => activityForm({ category: c._id }, load) }
    ]
  });
  $('#add').addEventListener('click', () => edit({}, reload));
}

/* ───────────── activities ───────────── */
const toLocalInput = (d) => (d ? new Date(new Date(d).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

async function activityForm(a = {}, reload) {
  const cats = await api.get('/api/admin/categories');
  const fields = a.childFields || [];
  const isNew = !a._id;
  const presetCat = cats.find((c) => String(c._id) === String(a.category?._id || a.category));
  const m = modal({
    title: isNew ? (presetCat ? `نشاط جديد في ${presetCat.name}` : 'نشاط جديد') : `تعديل: ${a.name}`, wide: true,
    body: html`<form class="form-grid" id="af">
      <div class="field"><label>اسم النشاط *</label><input class="input" name="name" value="${a.name || ''}" required placeholder="${presetCat && presetCat.requiresBirthCertificate ? 'مثال: الكرة الطائرة' : 'مثال: مسابقة الخط العربي'}"></div>
      <div class="field"><label>كود النشاط</label><input class="input" name="code" dir="ltr" maxlength="4" value="${a.code || ''}" placeholder="مثال: FB" style="text-transform:uppercase">
        <span class="hint">2–4 حروف إنجليزية/أرقام، يُضاف لكود الخادم (E01-1M-01-FB). اتركه فارغاً للتوليد التلقائي.</span></div>
      <div class="field"><label>التصنيف *</label><select class="input" name="category" required><option value="">اختر</option>${cats.map((c) => html`<option value="${c._id}" ${String(a.category?._id || a.category) === String(c._id) ? 'selected' : ''}>${c.name}${c.requiresBirthCertificate ? ' (رياضي)' : ''}</option>`)}</select></div>
      <div class="field"><span class="label">طريقة المشاركة</span>
        <div class="segmented"><label><input type="radio" name="participation" value="individual" ${a.participation !== 'team' ? 'checked' : ''}><span>فردي</span></label>
        <label><input type="radio" name="participation" value="team" ${a.participation === 'team' ? 'checked' : ''}><span>فرق (يُشترى الفريق كاملاً)</span></label></div>
        <span class="hint" id="price-hint">${a.participation === 'team' ? 'السعر والسعة لكل فريق كامل: الخادم يشتري عدد الفرق (5 فرق = 5 × سعر الفريق).' : 'السعر والسعة لكل مخدوم.'}</span></div>
      <div class="field" id="squad-size" ${a.participation === 'team' ? '' : 'hidden'}><label>عدد أعضاء الفريق</label>
        <div class="row" style="flex-wrap:nowrap"><input class="input" type="number" name="squadMin" min="1" max="100" value="${a.squadSize?.min ?? 5}" placeholder="من"><span>إلى</span><input class="input" type="number" name="squadMax" min="1" max="100" value="${a.squadSize?.max ?? 7}" placeholder="حتى"></div>
        <span class="hint">كود الفريق = كود الكنيسة + كود النشاط + رقم الفريق (مثال E02FB01)</span></div>
      ${isNew ? html`<div class="field span-all"><span class="label">فئات النشاط: بنين وبنات منفصلين دائماً (كل فئة بسعرها وسعتها)</span>
        <div id="tm-list" class="stack" style="--gap:8px"></div>
        <div class="row"><button type="button" class="btn btn-sm btn-soft" id="tm-add">${icon('plus')} إضافة فريق</button><span class="hint">اترك السعة فارغة لسعة غير محدودة. يمكنك تعديل الفرق لاحقاً.</span></div></div>
      <details class="span-all more-settings"><summary>إعدادات إضافية (اختياري): المواعيد، الوصف، الصورة، المرفقات، الحقول الإضافية</summary><div class="form-grid" style="margin-top:14px">` : ''}
      <div class="field span-all"><label>وصف مختصر (يظهر على البطاقة)</label><input class="input" name="summary" maxlength="240" value="${a.summary || ''}"></div>
      <div class="field span-all"><label>الوصف التفصيلي والشروط</label><textarea class="input" name="description" rows="4">${a.description || ''}</textarea></div>
      <div class="field"><label>آخر موعد للشراء</label><input class="input" type="datetime-local" name="purchaseDeadline" value="${toLocalInput(a.purchaseDeadline)}"></div>
      <div class="field"><label>آخر موعد لتسجيل المخدومين</label><input class="input" type="datetime-local" name="registrationDeadline" value="${toLocalInput(a.registrationDeadline)}"></div>
      <div class="field"><label>شهادة الميلاد</label><select class="input" name="birthCertificate">${[['inherit', 'حسب نوع التصنيف'], ['required', 'مطلوبة دائماً'], ['not_required', 'غير مطلوبة']].map(([v, l]) => html`<option value="${v}" ${a.birthCertificate === v ? 'selected' : ''}>${l}</option>`)}</select></div>
      <div class="field"><label>الترتيب</label><input class="input" type="number" name="sortOrder" value="${a.sortOrder || 0}"></div>
      <div class="field span-all"><span class="label">صورة الغلاف</span>${a.coverImage?.url ? html`<img src="${a.coverImage.url}" alt="" style="max-height:120px;border-radius:12px"><label class="check small"><input type="checkbox" name="removeCover"> حذف الصورة الحالية</label>` : ''}${dropzone('cover', 'اختر صورة غلاف (اختياري)', 'image/*')}</div>
      <div class="field span-all"><span class="label">مرفقات (لوائح، دليل المسابقة)</span>
        ${(a.attachments || []).map((f, i) => html`<label class="check small"><input type="checkbox" name="rmAtt" value="${i}"> حذف: <a href="${f.url}" target="_blank" rel="noopener">${f.name}</a></label>`)}
        <input class="input" type="file" name="attachments" multiple accept="image/*,application/pdf"></div>
      <div class="field span-all"><span class="label">حقول إضافية مطلوبة لكل مخدوم</span>
        <div id="cf-list" class="stack" style="--gap:8px"></div>
        <button type="button" class="btn btn-sm btn-soft" id="cf-add" style="justify-self:start">${icon('plus')} إضافة حقل</button></div>
      ${isNew ? raw('</div></details>') : ''}
      <label class="check span-all"><input type="checkbox" name="isActive" ${a.isActive !== false ? 'checked' : ''}> النشاط منشور ومتاح</label>
    </form>`,
    foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">${isNew ? 'إضافة النشاط وفرقه' : 'حفظ النشاط'}</button>`
  });
  const syncUnit = () => {
    const team = m.$('#af [name=participation]:checked')?.value === 'team';
    m.$('#squad-size').hidden = !team;
    m.$('#price-hint').textContent = team ? 'السعر والسعة لكل فريق كامل: الخادم يشتري عدد الفرق (5 فرق = 5 × سعر الفريق).' : 'السعر والسعة لكل مخدوم.';
    m.el.querySelectorAll('#tm-list [data-t=price]').forEach((i) => { i.placeholder = team ? 'سعر الفريق ج.م' : 'السعر للمخدوم ج.م'; });
    m.el.querySelectorAll('#tm-list [data-t=capacity]').forEach((i) => { i.placeholder = team ? 'عدد الفرق (فارغ = مفتوح)' : 'عدد المخدومين (فارغ = مفتوح)'; });
  };
  m.$('#af').addEventListener('change', (e) => { if (e.target.name === 'participation') syncUnit(); });
  // ── team rows (new activity only)
  const tmList = m.$('#tm-list');
  let teamsTouched = false;
  const addTeam = (t = {}) => {
    const row = document.createElement('div');
    row.className = 'team-row';
    row.innerHTML = html`<input class="input" data-t="name" placeholder="اسم الفريق (مثال: فريق بنين)" value="${t.name || ''}">
      <input class="input" data-t="price" type="number" min="0" step="0.5" placeholder="السعر ج.م" value="${t.price ?? ''}">
      <input class="input" data-t="capacity" type="number" min="0" placeholder="السعة (فارغ = مفتوح)" value="${t.capacity ?? ''}">
      <select class="input" data-t="genderRule">${Object.entries(GENDER_RULE).map(([v, l]) => html`<option value="${v}" ${t.genderRule === v ? 'selected' : ''}>${l}</option>`)}</select>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="حذف الفريق">${icon('trash')}</button>`.s;
    row.querySelector('button').onclick = () => { row.remove(); teamsTouched = true; };
    row.addEventListener('input', () => { teamsTouched = true; });
    tmList.append(row);
    syncUnit();
  };
  const suggestTeams = () => {
    if (!tmList || teamsTouched) return;
    tmList.innerHTML = '';
    const cat = cats.find((c) => String(c._id) === m.$('#af').category.value);
    if (cat && cat.requiresBirthCertificate) {
      const teamRadio = m.$('#af [name=participation][value=team]');
      if (teamRadio) { teamRadio.checked = true; m.$('#squad-size').hidden = false; }
      addTeam({ name: 'فريق بنين', genderRule: 'male', capacity: 20 });
      addTeam({ name: 'فريق بنات', genderRule: 'female', capacity: 20 });
    } else {
      addTeam({ name: 'بنين', genderRule: 'male', capacity: 30 });
      addTeam({ name: 'بنات', genderRule: 'female', capacity: 30 });
    }
  };
  if (tmList) {
    suggestTeams();
    m.$('#tm-add').onclick = () => { teamsTouched = true; addTeam(); };
    m.$('#af').category.addEventListener('change', suggestTeams);
  }
  bindDropzone(m.$('[data-dropzone]'));
  const list = m.$('#cf-list');
  const addRow = (f = {}) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = html`<input class="input" data-k="label" placeholder="اسم الحقل" value="${f.label || ''}" style="flex:2;min-width:140px">
      <select class="input" data-k="type" style="flex:1;min-width:110px">${[['text', 'نص'], ['number', 'رقم'], ['select', 'اختيار'], ['date', 'تاريخ']].map(([v, l]) => html`<option value="${v}" ${f.type === v ? 'selected' : ''}>${l}</option>`)}</select>
      <input class="input" data-k="options" placeholder="الخيارات مفصولة بفاصلة" value="${(f.options || []).join('، ')}" style="flex:2;min-width:140px">
      <label class="check small"><input type="checkbox" data-k="required" ${f.required ? 'checked' : ''}> إلزامي</label>
      <input type="hidden" data-k="key" value="${f.key || ''}"><button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="حذف">${icon('trash')}</button>`.s;
    row.querySelector('button').onclick = () => row.remove();
    list.append(row);
  };
  fields.forEach(addRow);
  m.$('#cf-add').onclick = () => addRow();
  m.$('#s').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    const form = m.$('#af');
    const fd = new FormData(form);
    ['purchaseDeadline', 'registrationDeadline'].forEach((k) => { const v = fd.get(k); fd.set(k, v ? new Date(v).toISOString() : ''); });
    fd.set('isActive', form.isActive.checked);
    fd.set('removeCover', !!form.removeCover?.checked);
    fd.set('removeAttachments', [...form.querySelectorAll('[name=rmAtt]:checked')].map((c) => c.value).join(','));
    fd.delete('rmAtt');
    if (!fd.get('cover')?.size) fd.delete('cover');
    if (![...form.attachments.files].length) fd.delete('attachments');
    const cf = [...list.children].map((r) => ({
      label: r.querySelector('[data-k=label]').value, type: r.querySelector('[data-k=type]').value, required: r.querySelector('[data-k=required]').checked,
      key: r.querySelector('[data-k=key]').value || undefined, options: r.querySelector('[data-k=options]').value.split(/[,،]/).map((s) => s.trim()).filter(Boolean)
    })).filter((f) => f.label);
    fd.set('childFields', JSON.stringify(cf));
    if (!isNew) {
      try { await api('PUT', `/api/admin/activities/${a._id}`, fd); m.close(); toast('تم حفظ النشاط', 'success'); reload(); } catch (err) { toastError(err); }
      return;
    }
    // validate teams before creating anything
    const teams = [...tmList.children].map((r) => ({
      name: r.querySelector('[data-t=name]').value.trim(), price: r.querySelector('[data-t=price]').value,
      capacity: r.querySelector('[data-t=capacity]').value, genderRule: r.querySelector('[data-t=genderRule]').value
    })).filter((t) => t.name || t.price);
    const bad = teams.find((t) => !t.name || t.price === '' || Number(t.price) < 0);
    if (bad) return toast('أكمل اسم وسعر كل فريق، أو احذف الصف الفارغ', 'error');
    if (!teams.length && !(await confirmDialog({ title: 'بدون فرق؟', message: 'لن يتمكن الخدام من شراء النشاط حتى تضيف فريقاً واحداً على الأقل.', confirmText: 'إضافة بدون فرق' }))) return;
    let created;
    try { created = await api('POST', '/api/admin/activities', fd); } catch (err) { return toastError(err); }
    const failed = [];
    for (const [i, t] of teams.entries()) {
      try {
        await api.post('/api/admin/teams', {
          activity: created._id, name: t.name, price: t.price, genderRule: t.genderRule, sortOrder: i,
          capacityMode: t.capacity === '' ? 'unlimited' : 'limited', capacity: t.capacity === '' ? 0 : t.capacity
        });
      } catch (err) { failed.push(`${t.name}: ${err.message}`); }
    }
    m.close();
    if (failed.length) toast(`تمت إضافة النشاط، لكن تعذّر إضافة: ${failed.join(' · ')}`, 'error', 9000);
    else toast(`تمت إضافة ${created.name}${teams.length ? ` و${{ 1: 'فريق واحد', 2: 'فريقين' }[teams.length] || `${teams.length} فرق`}` : ''}`, 'success');
    location.hash = `#/activities/${created._id}`;
  }));
}

async function activities() {
  top('الأنشطة', html`<button class="btn btn-primary btn-sm" id="add">${icon('plus')} نشاط جديد</button>`);
  const cats = await api.get('/api/admin/categories');
  const activeCats = cats.filter((c) => c.isActive);
  const reload = await tablePage({
    endpoint: '/api/admin/activities', paged: false,
    extraTop: html`<div class="card card-pad quick-add" style="margin-bottom:14px">
      <div><b>${icon('plus')} إضافة نشاط جديد</b><div class="small muted">اختر النوع، ثم اكتب الاسم والفرق في خطوة واحدة (مثال: الكرة الطائرة، كرة القدم، تنس الطاولة).</div></div>
      <div class="row">${activeCats.map((c) => html`<button class="btn btn-sm cat-add" data-cat="${c._id}" style="--b-bd:${c.color}">${icon(c.icon)} ${c.name}</button>`)}
        <a class="btn btn-sm btn-ghost" href="#/categories">${icon('tag')} تصنيف جديد</a></div></div>`,
    filters: [{ type: 'search', name: 'q', placeholder: 'ابحث باسم النشاط' }, { type: 'select', name: 'category', label: 'كل التصنيفات', options: cats.map((c) => [c._id, c.name]) }],
    onRow: (a) => { location.hash = `#/activities/${a._id}`; },
    columns: [
      { label: 'الكود', render: (a) => html`<b class="code-tag">${a.code || '—'}</b>` },
      { label: 'النشاط', render: (a) => html`<b>${a.name}</b><div class="tiny muted">${a.category?.name || '—'}</div>` },
      { label: 'الفئات', render: (a) => html`<span class="num">${a.teamsCount}</span>${a.participation === 'team' ? html` <span class="badge info plain">فرق</span>` : ''}` },
      { label: 'المسجلين', render: (a) => html`<span class="num">${a.registered}</span>` },
      { label: 'الشراء حتى', render: (a) => (a.purchaseDeadline ? date(a.purchaseDeadline) : '—') },
      { label: 'التسجيل حتى', render: (a) => (a.registrationDeadline ? date(a.registrationDeadline) : '—') },
      { label: 'شهادة ميلاد', render: (a) => (a.requiresBirthCertificateEffective ? html`<span class="badge info">مطلوبة</span>` : '—') },
      { label: 'الحالة', render: (a) => (a.isActive ? html`<span class="badge success">منشور</span>` : html`<span class="badge">متوقف</span>`) }
    ]
  });
  $('#add').addEventListener('click', () => activityForm({}, reload));
  view.querySelectorAll('.cat-add').forEach((b) => b.addEventListener('click', () => activityForm({ category: b.dataset.cat }, reload)));
}

function teamForm(t, activityId, reload, participation) {
  const perTeam = (participation || t.activity?.participation) === 'team';
  const m = modal({
    title: t._id ? `تعديل فريق: ${t.name}` : 'فريق جديد',
    body: html`<form class="form-grid" id="tf">
      <div class="field span-all"><label>اسم الفريق *</label><input class="input" name="name" value="${t.name || ''}" ${can('activities.manage') ? '' : 'disabled'} required></div>
      <div class="field span-all"><label>وصف</label><input class="input" name="description" value="${t.description || ''}" ${can('activities.manage') ? '' : 'disabled'}></div>
      <div class="field"><label>${perTeam ? 'سعر الفريق كاملاً (ج.م)' : 'السعر للمخدوم (ج.م)'}</label><input class="input" type="number" min="0" step="0.5" name="price" value="${t.price ?? ''}" ${t._id && !can('pricing.manage') ? 'disabled' : ''} required>
        <span class="hint">تغيير السعر لا يؤثر على الطلبات السابقة</span></div>
      <div class="field"><label>لمن هذا الفريق</label><select class="input" name="genderRule" ${can('activities.manage') ? '' : 'disabled'}>${Object.entries(GENDER_RULE).map(([v, l]) => html`<option value="${v}" ${t.genderRule === v ? 'selected' : ''}>${l}</option>`)}</select></div>
      <div class="field"><span class="label">نوع السعة</span><div class="segmented">
        <label><input type="radio" name="capacityMode" value="limited" ${t.capacityMode !== 'unlimited' ? 'checked' : ''} ${t._id && !can('capacity.manage') ? 'disabled' : ''}><span>محدودة</span></label>
        <label><input type="radio" name="capacityMode" value="unlimited" ${t.capacityMode === 'unlimited' ? 'checked' : ''} ${t._id && !can('capacity.manage') ? 'disabled' : ''}><span>غير محدودة</span></label></div></div>
      <div class="field" id="cap-field"><label>${perTeam ? 'أقصى عدد فرق' : 'السعة القصوى (مخدومين)'}</label><input class="input" type="number" min="0" name="capacity" value="${t.capacity ?? 20}" ${t._id && !can('capacity.manage') ? 'disabled' : ''}>
        ${t._id ? html`<span class="hint">مسجّل حالياً <b class="num">${t.registeredCount}</b> + محجوز <b class="num">${t.heldCount || 0}</b></span>` : ''}</div>
      <div class="span-all panel-note warn small" id="cap-warn" hidden></div>
      ${can('activities.manage') ? html`<label class="check"><input type="checkbox" name="purchaseOpen" ${t.purchaseOpen !== false ? 'checked' : ''}> الشراء مفتوح</label>
      <label class="check"><input type="checkbox" name="registrationOpen" ${t.registrationOpen !== false ? 'checked' : ''}> التسجيل مفتوح</label>
      <label class="check"><input type="checkbox" name="isActive" ${t.isActive !== false ? 'checked' : ''}> الفريق مفعّل</label>` : ''}
    </form>`,
    foot: html`${t._id && can('activities.manage') ? html`<button class="btn btn-ghost" id="del" style="color:var(--danger);margin-inline-end:auto">${icon('trash')} حذف</button>` : ''}<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>`
  });
  const f = m.$('#tf');
  const sync = () => {
    const unlimited = f.querySelector('[name=capacityMode]:checked')?.value === 'unlimited';
    m.$('#cap-field').hidden = unlimited;
    const cap = Number(f.capacity.value);
    const w = m.$('#cap-warn');
    w.hidden = !(t._id && !unlimited && cap < (t.registeredCount || 0));
    w.textContent = `السعة الجديدة (${cap}) أقل من عدد المسجلين (${t.registeredCount}). لن يُحذف أي تسجيل، لكن سيتم منع أي تسجيل جديد حتى يقل العدد عن السعة.`;
  };
  f.addEventListener('input', sync); sync();
  m.$('#s').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    const data = formData(f);
    if (!t._id) data.activity = activityId;
    try {
      const r = await (t._id ? api.put(`/api/admin/teams/${t._id}`, data) : api.post('/api/admin/teams', data));
      m.close();
      if (r.warning) toast(r.warning, 'error', 8000); else toast('تم حفظ الفريق', 'success');
      reload();
    } catch (err) { toastError(err); }
  }));
  m.$('#del')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'حذف الفريق؟', message: 'لا يمكن حذف فريق له طلبات. يمكنك إيقافه بدلاً من ذلك.', danger: true, confirmText: 'حذف' }))) return;
    try { await api.del(`/api/admin/teams/${t._id}`); m.close(); toast('تم الحذف'); reload(); } catch (err) { toastError(err); }
  });
}

async function activityDetail(id) {
  mount(view, loader());
  const a = await api.get(`/api/admin/activities/${id}`);
  top(a.name, html`<a class="btn btn-sm" href="#/activities">${icon('arrow')} الأنشطة</a>${can('activities.manage') ? html`<button class="btn btn-sm" id="edit">${icon('edit')} تعديل</button><button class="btn btn-primary btn-sm" id="add-team">${icon('plus')} فريق</button>` : ''}`);
  const reload = () => activityDetail(id);
  mount(view, html`<div class="grid grid-2" style="grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr))">
    <div class="card card-pad stack" style="--gap:10px">
      <div class="row">${a.category ? html`<span class="badge plain">${a.category.name}</span>` : ''}${a.isActive ? html`<span class="badge success">منشور</span>` : html`<span class="badge">متوقف</span>`}</div>
      <p class="muted" style="margin:0">${a.summary}</p>
      <dl class="kv"><dt>كود النشاط</dt><dd><b class="code-tag">${a.code || '—'}</b></dd><dt>آخر موعد للشراء</dt><dd>${date(a.purchaseDeadline, true)}</dd><dt>آخر موعد للتسجيل</dt><dd>${date(a.registrationDeadline, true)}</dd>
        <dt>شهادة الميلاد</dt><dd>${{ inherit: 'حسب التصنيف', required: 'مطلوبة', not_required: 'غير مطلوبة' }[a.birthCertificate]}</dd>
        <dt>المشاركة</dt><dd>${a.participation === 'team' ? `فرق (${a.squadSize?.min || 1}–${a.squadSize?.max || 10} أعضاء)` : 'فردي'}</dd><dt>حقول إضافية</dt><dd>${a.childFields.length ? a.childFields.map((f) => f.label).join('، ') : '—'}</dd></dl>
      <a class="btn btn-sm btn-soft" href="/activity/${a._id}" target="_blank" rel="noopener" style="justify-self:start">${icon('eye')} معاينة في المتجر</a>
    </div>
    <div class="card"><div class="card-head"><h3>الفرق (<span class="num">${a.teams.length}</span>)</h3></div>
      ${a.teams.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>الفريق</th><th>السعر</th><th>السعة</th><th>الحالة</th></tr></thead>
        <tbody>${a.teams.map((t, i) => html`<tr class="is-clickable" data-t="${i}"><td><b>${t.name}</b><div class="tiny muted">${GENDER_RULE[t.genderRule]}</div></td><td>${money(t.price)}</td>
          <td>${capacityMeter(t)}${t.overCapacity ? html`<div class="tiny" style="color:var(--danger)">${icon('alert')} المسجلين أكثر من السعة</div>` : ''}</td>
          <td>${t.isActive ? html`<span class="badge success">مفعّل</span>` : html`<span class="badge">متوقف</span>`}</td></tr>`)}</tbody></table></div>`
        : empty('لا توجد فرق', 'أضف فرقاً بأسعار وسعات مختلفة', 'layers')}</div></div>`);
  view.querySelectorAll('[data-t]').forEach((r) => r.addEventListener('click', () => teamForm(a.teams[Number(r.dataset.t)], a._id, reload, a.participation)));
  $('#edit')?.addEventListener('click', () => activityForm(a, reload));
  $('#add-team')?.addEventListener('click', () => teamForm({}, a._id, reload, a.participation));
}

/* ───────────── teams / capacity board ───────────── */
async function teams() {
  top('الفرق والسعة والأسعار', can('reports.export') ? html`<a class="btn btn-sm" href="/api/admin/export/capacity?format=xlsx">${icon('download')} تصدير السعة</a>` : '');
  const acts = await api.get('/api/admin/activities');
  await tablePage({
    endpoint: '/api/admin/teams', paged: false,
    extraTop: html`<div class="panel-note small" style="margin-bottom:14px">${icon('info')}<span>لكل فريق سعة مستقلة. "المحجوز" = أماكن في طلبات لم يُسجَّل فيها مخدومين بعد. تقليل السعة لا يحذف أي تسجيل لكنه يمنع التسجيلات الجديدة.</span></div>`,
    filters: [{ type: 'select', name: 'activity', label: 'كل الأنشطة', options: acts.map((a) => [a._id, a.name]) },
      { type: 'select', name: 'state', label: 'كل الحالات', options: [['full', 'مكتملة'], ['over', 'تجاوزت السعة']] }],
    onRow: (t, reload) => teamForm(t, t.activity?._id, reload),
    columns: [
      { label: 'الفريق', render: (t) => html`<b>${t.name}</b><div class="tiny muted">${t.activity?.name} · ${GENDER_RULE[t.genderRule]}</div>` },
      { label: 'السعر', render: (t) => money(t.price) },
      { label: 'نوع السعة', render: (t) => (t.capacityMode === 'unlimited' ? 'غير محدودة' : html`محدودة · <span class="num">${t.capacity}</span>`) },
      { label: 'مسجّل', render: (t) => html`<b class="num">${t.registeredCount}</b>` },
      { label: 'محجوز', render: (t) => html`<span class="num">${t.heldCount}</span>` },
      { label: 'المتبقي', render: (t) => capacityMeter(t) },
      { label: 'الحالة', render: (t) => (t.overCapacity ? html`<span class="badge danger">تجاوز السعة</span>` : t.isFull ? html`<span class="badge warn">مكتمل</span>` : !t.isActive ? html`<span class="badge">متوقف</span>` : html`<span class="badge success">متاح</span>`) }
    ]
  });
}

/* ───────────── orders ───────────── */
async function orderModal(id, reload) {
  const { order: o, payment: p, registrations } = await api.get(`/api/admin/orders/${id}`);
  const m = modal({
    title: `الطلب ${o.orderNumber}`, wide: true,
    body: html`<div class="grid grid-2">
      <dl class="kv"><dt>الخادم</dt><dd>${o.servant?.fullName} <span class="code-tag">${o.servant?.servantCode || ''}</span></dd><dt>الموبايل</dt><dd>${phone(o.servant?.phone)}</dd><dt>الكنيسة</dt><dd>${o.servant?.church?.name || '—'}</dd>
        <dt>التاريخ</dt><dd>${date(o.createdAt, true)}</dd><dt>حالة الدفع</dt><dd>${payBadge(o.paymentStatus)}</dd><dt>الطلب</dt><dd>${o.status === 'active' ? 'نشط' : html`<span class="badge danger">ملغي</span> ${o.cancelReason}`}</dd>
        <dt>حجز الأماكن</dt><dd>${o.reservationMode === 'hold_on_checkout' ? 'محجوزة عند الطلب' : 'بدون حجز'}</dd></dl>
      <div><div class="table-wrap"><table class="table"><thead><tr><th>العنصر</th><th>العدد</th><th>سعر وقت الشراء</th><th>مسجّل</th></tr></thead>
        <tbody>${o.items.map((i) => html`<tr><td><b>${i.activityName}</b><div class="tiny muted">${i.teamName}</div></td><td class="num">${i.quantity}${i.unit === 'team' ? html` <span class="tiny muted">${i.quantity === 1 ? 'فريق' : 'فرق'}</span>` : ''}</td><td>${money(i.subtotal)}<div class="tiny muted">${money(i.unitPrice)}</div></td><td class="num">${i.registeredCount}${o.status === 'active' && can('wallet.manage') && o.paymentStatus !== 'pending_verification' && (i.quantity > 1 || o.items.length > 1) ? html` <button class="btn btn-ghost btn-sm" data-reduce="${i._id}" title="تقليل العدد">${icon('minus')} تقليل</button>` : ''}</td></tr>`)}</tbody></table></div>
        <div class="summary-total"><span>الإجمالي</span><span>${money(o.total)}</span></div>
        ${o.walletUsed ? html`<div class="summary-line small"><span>${icon('wallet')} من محفظة الخادم</span><span>${money(o.walletUsed)}</span></div><div class="summary-line small"><span>بالتحويل</span><span>${money(o.total - o.walletUsed)}</span></div>` : ''}
        ${o.refundedAmount ? html`<div class="summary-line small" style="color:var(--success)"><span>مسترد إلى المحفظة</span><span>${money(o.refundedAmount)}</span></div>` : ''}</div></div>
      ${p ? html`<hr class="divider"><h3>الدفع</h3><div class="row">${p.proof ? html`<a class="btn btn-soft btn-sm" href="/api/files/payment/${p._id}" target="_blank" rel="noopener">${icon('eye')} عرض الإثبات</a>` : ''}
        ${p.reviewedBy ? html`<span class="small muted">راجعه ${p.reviewedBy.fullName} · ${date(p.reviewedAt, true)}</span>` : ''}
        ${p.status === 'pending_verification' && can('payments.review') ? html`<a class="btn btn-primary btn-sm" href="/desk#${p._id}">مراجعة في المكتب</a>` : ''}</div>
        <ul class="history-list" style="margin-top:12px">${p.history.map((h) => html`<li class="${h.action}"><div><b>${h.action}</b> <span class="tiny muted">${date(h.at, true)} ${h.by ? `· ${h.by.fullName}` : ''}</span>${h.note ? html`<div class="small">${h.note}</div>` : ''}</div></li>`)}</ul>` : ''}
      ${registrations.length ? html`<hr class="divider"><h3>المخدومين المسجلين (<span class="num">${registrations.filter((r) => r.status === 'registered').length}</span>)</h3><div class="small">${registrations.filter((r) => r.status === 'registered').map((r) => `${r.child?.fullName} (${r.team?.name})`).join('، ')}</div>` : ''}`,
    foot: html`${can('wallet.manage') && o.servant ? html`<button class="btn btn-soft" id="wallet" style="margin-inline-end:auto">${icon('wallet')} محفظة الخادم / استرداد</button>` : ''}${o.status === 'active' && can('orders.manage') ? html`<button class="btn btn-danger" id="cancel">إلغاء الطلب</button>` : ''}<button class="btn btn-ghost" data-close>إغلاق</button>`
  });
  m.$('#wallet')?.addEventListener('click', () => openWalletDesk({ servantId: o.servant._id }));
  m.el.querySelectorAll('[data-reduce]').forEach((b) => b.addEventListener('click', async () => {
    const it = o.items.find((x) => String(x._id) === b.dataset.reduce);
    const w = it.unit === 'team' ? 'فريق' : 'مكان';
    const n = await confirmDialog({
      title: `تقليل ${it.activityName} – ${it.teamName}`,
      message: `العدد الحالي ${it.quantity} ${w} × ${num(it.unitPrice)} ج.م. ${o.paymentStatus === 'confirmed' ? 'ثمن المحذوف يرجع لمحفظة الخادم.' : 'يقل المطلوب تحويله.'} يُحذف فقط غير المستخدم.`,
      confirmText: 'تقليل', input: { type: 'number', value: 1, label: `تقليل بعدد (${w})`, required: true, placeholder: '1', error: 'اكتب عدداً صحيحاً (1 أو أكثر)' }
    });
    if (!n) return;
    try {
      const r = await api.post(`/api/admin/wallet/orders/${o._id}/reduce`, { itemId: it._id, by: Number(n) });
      toast(r.refunded ? `تم التقليل واسترداد ${num(r.refunded)} ج.م لمحفظة الخادم` : `تم التقليل — الإجمالي الآن ${num(r.total)} ج.م`, 'success', 6000);
      m.close(); reload?.(); orderModal(o._id, reload);
    } catch (e) { toastError(e); }
  }));
  m.$('#cancel')?.addEventListener('click', () => {
    const paid = o.paymentStatus === 'confirmed' ? o.total - (o.walletUsed || 0) - (o.refundedAmount || 0) : 0;
    const d = modal({
      title: `إلغاء الطلب ${o.orderNumber}`,
      body: html`<p class="muted" style="margin-top:0">سيتم تحرير الأماكن المحجوزة. لا يمكن إلغاء طلب له تسجيلات.${o.walletUsed ? ` المبلغ المدفوع من المحفظة (${num(o.walletUsed)} ج.م) يرجع لها تلقائياً.` : ''}</p>
        <div class="field"><label for="cx-reason">سبب الإلغاء</label><input class="input" id="cx-reason" required maxlength="300"></div>
        ${paid > 0 && can('wallet.manage') ? html`<label class="wallet-use" style="margin-top:12px"><input type="checkbox" id="cx-refund" checked>
          <span><b>استرداد المبلغ المدفوع (${money(paid)}) إلى محفظة الخادم</b><span class="tiny muted" style="display:block">يقدر الخادم يستخدمه في أي طلب جديد.</span></span></label>` : ''}`,
      foot: html`<button class="btn btn-ghost" data-close>رجوع</button><button class="btn btn-danger" id="cx-go">إلغاء الطلب</button>`
    });
    d.$('#cx-go').addEventListener('click', (e) => {
      const reason = d.$('#cx-reason').value.trim();
      if (!reason) { toast('اكتب سبب الإلغاء', 'error'); d.$('#cx-reason').focus(); return; }
      withLoading(e.currentTarget, async () => {
        try {
          const r = await api.post(`/api/admin/orders/${o._id}/cancel`, { reason, refund: !!d.$('#cx-refund')?.checked });
          const back = (r.refunded || 0) + (r.walletReturned || 0);
          toast(back ? `تم إلغاء الطلب وإرجاع ${num(back)} ج.م لمحفظة الخادم` : 'تم إلغاء الطلب', 'success');
          d.close(); m.close(); reload?.();
        } catch (err) { toastError(err); }
      });
    });
  });
}
async function orders() {
  top('الطلبات', can('reports.export') ? html`<a class="btn btn-sm" href="/api/admin/export/orders?format=xlsx">${icon('download')} Excel</a><a class="btn btn-sm" href="/api/admin/export/orders?format=csv">CSV</a>` : '');
  await tablePage({
    endpoint: '/api/admin/orders',
    filters: [{ type: 'search', name: 'q', placeholder: 'رقم الطلب أو اسم/موبايل/كود الخادم' },
      { type: 'select', name: 'paymentStatus', label: 'كل حالات الدفع', options: Object.entries(PAY).map(([k, v]) => [k, v.label]) },
      { type: 'select', name: 'status', label: 'نشط وملغي', options: [['active', 'نشط'], ['cancelled', 'ملغي']] }],
    onRow: (o, reload) => orderModal(o._id, reload).catch(toastError),
    columns: [
      { label: 'رقم الطلب', render: (o) => html`<b class="num">${o.orderNumber}</b>` },
      { label: 'الخادم', render: (o) => html`${o.servant?.fullName}<div class="tiny muted"><span class="code-tag">${o.servant?.servantCode || ''}</span> · ${o.servant?.church?.name || ''}</div>` },
      { label: 'العناصر', render: (o) => html`<span class="num">${o.items.length}</span> · <span class="num">${o.items.reduce((s, i) => s + i.quantity, 0)}</span> مكان` },
      { label: 'الإجمالي', render: (o) => money(o.total) },
      { label: 'الدفع', render: (o) => (o.status === 'cancelled' ? html`<span class="badge">ملغي</span>` : payBadge(o.paymentStatus)) },
      { label: 'التاريخ', render: (o) => html`<span class="small">${date(o.createdAt)}</span>` }
    ]
  });
}

/* ───────────── payments ───────────── */
async function payments() {
  top('المدفوعات', can('payments.review') ? html`<a class="btn btn-primary btn-sm" href="/desk">${icon('eye')} فتح مكتب المراجعة</a>` : '');
  await tablePage({
    endpoint: '/api/admin/payments',
    filters: [{ type: 'search', name: 'q', placeholder: 'رقم الطلب أو الخادم' },
      { type: 'select', name: 'status', label: 'كل الحالات', value: 'pending_verification', options: Object.entries(PAY).map(([k, v]) => [k, v.label]) }],
    onRow: (p) => orderModal(p.order._id).catch(toastError),
    columns: [
      { label: 'الطلب', render: (p) => html`<b class="num">${p.order?.orderNumber}</b>` },
      { label: 'الخادم', render: (p) => html`${p.servant?.fullName}<div class="tiny muted"><span class="code-tag">${p.servant?.servantCode || ''}</span> · ${p.servant?.church?.name || ''}</div>` },
      { label: 'المبلغ', render: (p) => money(p.amount) },
      { label: 'الحالة', render: (p) => payBadge(p.status) },
      { label: 'أُرسل', render: (p) => html`<span class="small">${p.submittedAt ? ago(p.submittedAt) : '—'}</span>` },
      { label: 'المراجع', render: (p) => html`<span class="small">${p.reviewedBy?.fullName || '—'}</span>` },
      { label: '', cls: 'actions', render: (p) => (p.status === 'pending_verification' && can('payments.review') ? html`<a class="btn btn-sm btn-primary" href="/desk#${p._id}">مراجعة</a>` : '') }
    ]
  });
}

/* ───────────── registrations / children ───────────── */
async function registrations() {
  const L = await getLookups();
  top('تسجيلات المخدومين', can('reports.export') ? html`<a class="btn btn-sm" href="/api/admin/export/registrations?format=xlsx">${icon('download')} Excel</a><a class="btn btn-sm" href="/api/admin/export/registrations?format=csv">CSV</a>` : '');
  await tablePage({
    endpoint: '/api/admin/registrations',
    extraTop: html`<div class="row small muted" id="gstats" style="margin-bottom:10px"></div>`,
    afterLoad: (d) => mount('#gstats', html`الإجمالي: <b class="num">${d.total}</b> · ذكور: <b class="num">${d.byGender?.male || 0}</b> · إناث: <b class="num">${d.byGender?.female || 0}</b>`),
    filters: [{ type: 'search', name: 'q', placeholder: 'اسم المخدوم أو الخادم أو كوده' },
      { type: 'select', name: 'activity', label: 'كل الأنشطة', options: L.activities.map((a) => [a._id, a.name]) },
      { type: 'select', name: 'team', label: 'كل الفرق', options: L.teams.map((t) => [t._id, `${t.name} — ${(L.activities.find((a) => a._id === t.activity) || {}).name || ''}`]) },
      { type: 'select', name: 'district', label: 'كل المناطق', options: L.districts.map((d) => [d._id, d.name]) },
      { type: 'select', name: 'church', label: 'كل الكنائس', groups: churchGroups(L) },
      { type: 'select', name: 'gender', label: 'النوع', options: [['male', 'ذكور'], ['female', 'إناث']] },
      { type: 'select', name: 'status', label: 'المسجلين', options: [['cancelled', 'الملغاة']] }],
    columns: [
      { label: 'المخدوم', render: (r) => html`<b>${r.child?.fullName}</b><div class="tiny muted">${GENDER[r.gender]} ${r.child?.phone ? html`· ${phone(r.child.phone)}` : ''}</div>` },
      { label: 'النشاط / الفريق', render: (r) => html`${r.activity?.name}<div class="tiny muted">${r.team?.name}</div>` },
      { label: 'الكود', render: (r) => html`<b class="code-tag">${r.squad?.code || (r.servant?.servantCode && r.activity?.code ? `${r.servant.servantCode}-${r.activity.code}` : '—')}</b>${r.squad ? html`<div class="tiny muted">فريق</div>` : ''}` },
      { label: 'الخادم', render: (r) => html`${r.servant?.fullName}<div class="tiny muted">${r.church?.name || ''} · ${r.district?.name || ''}</div>` },
      { label: 'الطلب', render: (r) => html`<span class="num small">${r.order?.orderNumber}</span>` },
      { label: 'شهادة', render: (r) => (r.birthCertificate ? (can('documents.view') ? html`<a class="small" href="/api/files/birth-certificate/${r._id}" target="_blank" rel="noopener">${icon('file')} عرض</a>` : html`<span class="badge success plain">مرفوعة</span>`) : '—') },
      { label: '', cls: 'actions', render: (r) => (can('registrations.manage') && r.status === 'registered' ? html`<button class="btn btn-ghost btn-sm" data-act="edit">${icon('edit')}</button><button class="btn btn-ghost btn-sm" data-act="cancel" style="color:var(--danger)">إلغاء</button>` : r.status === 'cancelled' ? html`<span class="badge">ملغي</span>` : ''),
        actions: async (act, r, reload) => {
          if (act === 'cancel') {
            if (!(await confirmDialog({ title: 'إلغاء التسجيل؟', message: `${r.child?.fullName} — سيعود المكان لرصيد الطلب.`, danger: true, confirmText: 'إلغاء التسجيل' }))) return;
            try { await api.post(`/api/admin/registrations/${r._id}/cancel`); toast('تم الإلغاء'); reload(); } catch (e) { toastError(e); }
          }
          if (act === 'edit') {
            const m = modal({
              title: 'تعديل التسجيل',
              body: html`<form id="ef" class="stack"><div class="field"><label>اسم المخدوم</label><input class="input" name="fullName" value="${r.child?.fullName}"></div>
                <div class="field"><label>الموبايل</label><input class="input" name="phone" dir="ltr" value="${r.child?.phone || ''}"></div>
                <div class="field"><span class="label">استبدال شهادة الميلاد</span>${dropzone('birthCertificate', 'اختر ملفاً')}</div></form>`,
              foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>`
            });
            bindDropzone(m.$('[data-dropzone]'));
            m.$('#s').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
              const fd = new FormData(m.$('#ef'));
              if (!fd.get('birthCertificate')?.size) fd.delete('birthCertificate');
              try { await api('PATCH', `/api/admin/registrations/${r._id}`, fd); m.close(); toast('تم الحفظ', 'success'); reload(); } catch (err) { toastError(err); }
            }));
          }
        } }
    ]
  });
}
async function squadsPage() {
  const L = await getLookups();
  top('الفرق المشاركة', html`<button class="btn btn-primary btn-sm" id="squads-pdf">${icon('file')} PDF</button>${can('reports.export') ? html`<a class="btn btn-sm" href="/api/admin/export/squads?format=xlsx">${icon('download')} Excel</a>` : ''}`);
  // PDF follows the filters currently applied on the page
  $('#squads-pdf').addEventListener('click', () => {
    const p = {};
    view.querySelectorAll('#filters [name]').forEach((el) => { if (el.value) p[el.name] = el.value; });
    window.open(`/admin/print/squads${qs(p)}`, '_blank', 'noopener');
  });
  await tablePage({
    endpoint: '/api/admin/squads',
    extraTop: html`<div class="panel-note small" style="margin-bottom:14px">${icon('info')}<span>كل فريق في نشاط جماعي له كود فريد: <b>كود الكنيسة + كود النشاط + رقم الفريق</b>. مثال: E02FB01 = أول فريق كرة قدم لكنيسة E02.</span></div>`,
    filters: [{ type: 'search', name: 'q', placeholder: 'كود الفريق أو اسم الخادم' },
      { type: 'select', name: 'activity', label: 'كل الأنشطة', options: L.activities.map((a) => [a._id, a.name]) },
      { type: 'select', name: 'district', label: 'كل المناطق', options: L.districts.map((d) => [d._id, d.name]) },
      { type: 'select', name: 'church', label: 'كل الكنائس', options: L.churches.map((c) => [c._id, c.name]) },
      { type: 'select', name: 'empty', label: 'كل الفرق', options: [['0', 'الفرق التي بها أعضاء']] }],
    onRow: (s) => modal({
      title: `الفريق ${s.code}`,
      body: html`<dl class="kv"><dt>النشاط</dt><dd>${s.activity?.name} · ${s.team?.name}</dd><dt>الكنيسة</dt><dd>${s.church?.name} · ${s.district?.name || ''}</dd>
        <dt>الخادم</dt><dd>${s.servant?.fullName} <span class="code-tag">${s.servant?.servantCode || ''}</span></dd><dt>الأعضاء</dt><dd>${s.memberCount} / ${s.activity?.squadSize?.max || '—'}</dd></dl>
        <hr class="divider">${s.members.length ? html`<ol style="margin:0;padding-inline-start:20px">${s.members.map((c) => html`<li>${c?.fullName} <span class="tiny muted">${GENDER[c?.gender] || ''} ${c?.phone ? html`· ${phone(c.phone)}` : ''}</span></li>`)}</ol>` : empty('لا يوجد أعضاء بعد', '', 'users')}`,
      foot: html`<a class="btn btn-soft" href="/admin/print/squads${qs({ q: s.code, auto: 1 })}" target="_blank" rel="noopener">${icon('file')} PDF للفريق</a><button class="btn btn-primary" data-close>إغلاق</button>`
    }),
    columns: [
      { label: 'كود الفريق', render: (s) => html`<b class="code-tag" style="font-size:1rem">${s.code}</b>` },
      { label: 'النشاط / الفئة', render: (s) => html`${s.activity?.name}<div class="tiny muted">${s.team?.name}</div>` },
      { label: 'الكنيسة', render: (s) => html`${s.church?.name}<div class="tiny muted">${s.district?.name || ''}</div>` },
      { label: 'الخادم', render: (s) => html`${s.servant?.fullName}<div class="tiny muted code-tag">${s.servant?.servantCode || ''}</div>` },
      { label: 'الأعضاء', render: (s) => { const max = s.activity?.squadSize?.max || 10; return html`<div class="cap-cell"><div class="meter ${s.memberCount >= max ? 'warn' : ''}"><i style="width:${Math.round((s.memberCount / max) * 100)}%"></i></div><span class="tiny muted"><b class="num">${s.memberCount}</b> / <span class="num">${max}</span></span></div>`; } }
    ]
  });
}

async function children() {
  const L = await getLookups();
  top('المخدومين');
  await tablePage({
    endpoint: '/api/admin/children',
    onRow: (c, reload) => childModal(c._id, reload).catch(toastError),
    filters: [{ type: 'search', name: 'q', placeholder: 'اسم المخدوم' },
      { type: 'select', name: 'district', label: 'كل المناطق', options: L.districts.map((d) => [d._id, d.name]) },
      { type: 'select', name: 'church', label: 'كل الكنائس', groups: churchGroups(L) },
      { type: 'select', name: 'gender', label: 'النوع', options: [['male', 'ذكور'], ['female', 'إناث']] }],
    columns: [
      { label: 'المخدوم', render: (c) => html`<b>${c.fullName}</b>` },
      { label: 'النوع', render: (c) => GENDER[c.gender] },
      { label: 'الموبايل', render: (c) => phone(c.phone) },
      { label: 'الخادم', render: (c) => html`${c.servant?.fullName}<div class="tiny muted">${phone(c.servant?.phone)}</div>` },
      { label: 'الكنيسة', render: (c) => html`${c.church?.name || '—'}<div class="tiny muted">${c.district?.name || ''}</div>` },
      { label: 'التسجيلات', render: (c) => html`<span class="num">${c.registrations}</span>` }
    ]
  });
}

/* ───────────── servants ───────────── */
async function servants() {
  const L = await getLookups().catch(() => ({ districts: [], churches: [] }));
  top('الخدام', can('reports.export') ? html`<a class="btn btn-sm" href="/api/admin/export/servants?format=xlsx">${icon('download')} Excel</a>` : '');
  await tablePage({
    endpoint: '/api/admin/servants',
    filters: [{ type: 'search', name: 'q', placeholder: 'الاسم أو الموبايل أو الكود' },
      { type: 'select', name: 'district', label: 'كل المناطق', options: L.districts.map((d) => [d._id, d.name]) },
      { type: 'select', name: 'church', label: 'كل الكنائس', groups: churchGroups(L) },
      { type: 'select', name: 'status', label: 'كل الحالات', options: [['active', 'نشط'], ['suspended', 'موقوف'], ['deactivated', 'معطّل']] },
      { type: 'select', name: 'grade', label: 'كل الصفوف', options: Object.entries(GRADE_NAMES) },
      { type: 'select', name: 'gender', label: 'خدام وخادمات', options: [['male', 'خدام'], ['female', 'خادمات']] }],
    onRow: (s, reload) => servantModal(s._id, reload),
    columns: [
      { label: 'الكود', render: (s) => html`<b class="code-tag">${s.servantCode || '—'}</b>` },
      { label: 'الخادم', render: (s) => html`<b>${s.fullName}</b><div class="tiny muted">${phone(s.phone)}${s.email ? html` · <span dir="ltr">${s.email}</span>` : ''}</div>` },
      { label: 'الصف', render: (s) => (s.grade ? html`<span class="badge plain">${GRADE_NAMES[s.grade]}</span>` : html`<span class="badge warn plain">غير محدد</span>`) },
      { label: 'الكنيسة', render: (s) => html`${s.church?.name || '—'}<div class="tiny muted">${s.district?.name || ''}</div>` },
      { label: 'الطلبات', render: (s) => html`<span class="num">${s.orders}</span>` },
      { label: 'المدفوع', render: (s) => money(s.paid) },
      { label: 'المسجلين', render: (s) => html`<span class="num">${s.registrations}</span>` },
      { label: 'الحالة', render: (s) => (s.status === 'active' ? html`<span class="badge success">نشط</span>` : html`<span class="badge danger">${s.status === 'suspended' ? 'موقوف' : 'معطّل'}</span>`) },
      { label: 'انضم', render: (s) => html`<span class="small">${date(s.createdAt)}</span>` }
    ]
  });
}
async function servantModal(id, reload) {
  const { servant: s, orders: os, registrations: rs, activityCodes = [] } = await api.get(`/api/admin/servants/${id}`);
  const m = modal({
    title: `${s.fullName} · ${s.servantCode || ''}`, wide: true,
    body: html`<dl class="kv"><dt>كود الخادم</dt><dd><b class="code-tag">${s.servantCode || '—'}</b></dd><dt>البريد</dt><dd dir="ltr" style="text-align:start">${s.email || '—'}</dd><dt>الموبايل</dt><dd>${phone(s.phone)}</dd><dt>النوع</dt><dd>${s.gender === 'male' ? 'خادم' : 'خادمة'}</dd>
      <dt>الصف</dt><dd>${can('servants.manage') ? html`<select class="input" id="grade-sel" style="min-height:36px;width:auto;display:inline-block">${!s.grade ? html`<option value="">غير محدد</option>` : ''}${Object.entries(GRADE_NAMES).map(([y, n]) => html`<option value="${y}" ${Number(y) === s.grade ? 'selected' : ''}>${n}</option>`)}</select>` : (GRADE_NAMES[s.grade] || '—')}</dd><dt>الكنيسة</dt><dd>${s.church?.name || '—'} · ${s.district?.name || ''}</dd>
      <dt>الحالة</dt><dd>${s.status}${s.statusReason ? ` — ${s.statusReason}` : ''}</dd><dt>آخر دخول</dt><dd>${s.lastLoginAt ? ago(s.lastLoginAt) : '—'}</dd></dl>
      ${activityCodes.length ? html`<hr class="divider"><h3>أكواد الأنشطة</h3><div class="row">${activityCodes.map((c) => html`<span class="code-pill"><b class="num">${c.code}</b><span>${c.activity}</span></span>`)}</div>` : ''}
      <hr class="divider"><h3>الطلبات</h3>${os.length ? os.map((o) => html`<div class="row-between small" style="padding:4px 0"><span class="num">${o.orderNumber}</span>${payBadge(o.paymentStatus)}<span>${money(o.total)}</span></div>`) : html`<p class="muted small">لا توجد طلبات</p>`}
      ${rs.length ? html`<hr class="divider"><h3>المخدومين (<span class="num">${rs.length}</span>)</h3><div class="small">${rs.map((r) => `${r.child?.fullName} – ${r.activity?.name}`).join('، ')}</div>` : ''}`,
    foot: html`${can('servants.manage') ? html`<button class="btn btn-primary" id="sv-edit">${icon('edit')} تعديل البيانات</button>` : ''}${can('servants.delete') ? html`<button class="btn btn-ghost" id="sv-del" style="color:var(--danger)">${icon('trash')} حذف</button>` : ''}${can('wallet.manage') ? html`<button class="btn btn-soft" id="sv-wallet">${icon('wallet')} المحفظة (${money(s.walletBalance || 0)})</button>` : ''}${can('servants.manage') ? html`<button class="btn btn-ghost" id="temp-pw" style="margin-inline-end:auto">${icon('key')} كلمة مرور مؤقتة</button>` : ''}${can('servants.manage') ? (s.status === 'active' ? html`<button class="btn btn-danger" id="st" data-s="suspended">إيقاف الحساب</button>` : html`<button class="btn btn-success" id="st" data-s="active">إعادة التفعيل</button>`) : ''}<button class="btn btn-ghost" data-close>إغلاق</button>`
  });
  m.$('#sv-wallet')?.addEventListener('click', () => { m.close(); openWalletDesk({ servantId: s._id }); });
  m.$('#sv-edit')?.addEventListener('click', () => { m.close(); servantEditModal(s, reload).catch(toastError); });
  m.$('#sv-del')?.addEventListener('click', () => servantDelete(s, () => { m.close(); reload(); }).catch(toastError));
  m.$('#grade-sel')?.addEventListener('change', async (e) => {
    try { await api.post(`/api/admin/servants/${s._id}/grade`, { grade: e.target.value }); toast('تم تغيير الصف', 'success'); reload(); }
    catch (err) { toastError(err); e.target.value = s.grade || ''; }
  });
  m.$('#temp-pw')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'إصدار كلمة مرور مؤقتة؟', message: `سيتم تسجيل خروج ${s.fullName} من كل الأجهزة، وسيُطلب منه اختيار كلمة مرور جديدة عند الدخول. استخدمها فقط بعد التأكد من هويته.`, confirmText: 'إصدار' }))) return;
    try {
      const r = await api.post(`/api/admin/servants/${s._id}/reset-password`);
      modal({ title: 'كلمة المرور المؤقتة', body: html`<p class="muted" style="margin-top:0">أبلغها للخادم بشكل مباشر. لن تظهر مرة أخرى.</p><div class="code-pill" style="font-size:1.3rem"><b class="num">${r.temporaryPassword}</b></div>`, foot: html`<button class="btn btn-primary" data-close>تم</button>` });
    } catch (e) { toastError(e); }
  });
  m.$('#st')?.addEventListener('click', async (e) => {
    const status = e.currentTarget.dataset.s;
    const reason = status === 'active' ? await confirmDialog({ title: 'إعادة تفعيل الحساب؟', confirmText: 'تفعيل' })
      : await confirmDialog({ title: 'إيقاف الحساب', message: 'سيتم تسجيل خروج الخادم فوراً ولن يستطيع الدخول.', danger: true, confirmText: 'إيقاف', input: { label: 'سبب الإيقاف', required: true } });
    if (!reason) return;
    try { await api.post(`/api/admin/servants/${s._id}/status`, { status, reason: typeof reason === 'string' ? reason : '' }); toast('تم التحديث', 'success'); m.close(); reload(); } catch (err) { toastError(err); }
  });
}

/** Full edit of a servant (servants.manage): every field, with church places and the code kept right. */
async function servantEditModal(s, reload) {
  const L = await getLookups();
  const did = String(s.district?._id || s.district || '');
  const m = modal({
    title: `تعديل بيانات ${s.fullName}`,
    body: html`<form id="sef" class="stack">
      <div class="field"><label>الاسم ثلاثي</label><input class="input" name="fullName" value="${s.fullName}" required></div>
      <div class="grid grid-2" style="gap:12px">
        <div class="field"><label>الموبايل</label>${phoneInput({ value: s.phone, required: true })}</div>
        <div class="field"><label>البريد الإلكتروني</label><input class="input" type="email" name="email" dir="ltr" value="${s.email || ''}" required></div>
        <div class="field"><label>النوع</label><select class="input" name="gender"><option value="male" ${s.gender === 'male' ? 'selected' : ''}>خادم</option><option value="female" ${s.gender === 'female' ? 'selected' : ''}>خادمة</option></select></div>
        <div class="field"><label>الصف الذي يخدمه</label><select class="input" name="grade">${!s.grade ? html`<option value="">غير محدد</option>` : ''}${Object.entries(GRADE_NAMES).map(([y, n]) => html`<option value="${y}" ${Number(y) === s.grade ? 'selected' : ''}>${n}</option>`)}</select></div>
        <div class="field"><label>القطاع</label><select class="input" id="se-d">${L.districts.map((d) => html`<option value="${d._id}" ${String(d._id) === did ? 'selected' : ''}>${d.name}</option>`)}</select></div>
        <div class="field"><label>الكنيسة</label><select class="input" name="church" id="se-c"></select></div>
      </div>
      <div class="field"><label>كود الخادم</label><input class="input num" name="servantCode" dir="ltr" value="${s.servantCode || ''}" style="text-transform:uppercase">
        <span class="hint">عند تغيير الكنيسة أو النوع أو الصف يصدر كود جديد تلقائياً، إلا إذا كتبت كوداً بنفسك. تغيير الموبايل أو البريد يسجل خروجه من كل الأجهزة.</span></div>
    </form>`,
    foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ التعديلات</button>`
  });
  const dSel = m.$('#se-d'); const cSel = m.$('#se-c');
  const fill = () => {
    const cs = L.churches.filter((c) => String(c.district) === dSel.value);
    cSel.innerHTML = cs.map((c) => html`<option value="${c._id}" ${String(c._id) === String(s.church?._id || s.church) ? 'selected' : ''}>${c.name}</option>`.s).join('');
  };
  dSel.addEventListener('change', fill); fill();
  const before = formData(m.$('#sef'));
  m.$('#s').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    const data = formData(m.$('#sef'));
    if (String(data.servantCode || '').toUpperCase() === String(before.servantCode || '').toUpperCase()) delete data.servantCode;
    try {
      const r = await api.put(`/api/admin/servants/${s._id}`, data);
      m.close();
      toast(r.changed ? `تم الحفظ${r.servantCode && r.servantCode !== s.servantCode ? ` — الكود الجديد ${r.servantCode}` : ''}` : 'لا توجد تغييرات', 'success');
      reload();
    } catch (err) { toastError(err); }
  }));
}

/** Permanent delete (servants.delete): shows exactly what goes, asks for a reason. */
async function servantDelete(s, done) {
  const x = await api.get(`/api/admin/servants/${s._id}/delete-summary`);
  const lines = [
    x.activeOrders && `${x.activeOrders} طلب نشط سيُلغى (من ${x.orders})`,
    x.paid && `مدفوعات مؤكدة ${money(x.paid)} — لن تُسترد تلقائياً`,
    x.pendingReview && `${x.pendingReview} دفعة تحت المراجعة`,
    x.registrations && `${x.registrations} تسجيل مخدوم سيُلغى وتعود أماكنه للفرق`,
    x.children && `${x.children} مخدوم سيُحذف`,
    x.walletBalance && `رصيد محفظة ${money(x.walletBalance)} سيُحذف`
  ].filter(Boolean);
  const reason = await confirmDialog({
    title: `حذف ${x.fullName} نهائياً؟`,
    message: `${lines.length ? `سيتم: ${lines.join('، ')}. ` : 'لا توجد طلبات أو مخدومين. '}الحذف نهائي ولا يمكن التراجع عنه؛ يبقى فقط سطر في سجل العمليات.`,
    danger: true, confirmText: 'حذف نهائي', input: { label: 'سبب الحذف', required: true }
  });
  if (!reason) return;
  await api('DELETE', `/api/admin/servants/${s._id}`, { reason });
  toast(`تم حذف ${x.fullName}`, 'success');
  done();
}

/** A child (مخدوم): details, registrations, edit and delete. */
async function childModal(id, reload) {
  const { child: c, registrations: rs } = await api.get(`/api/admin/children/${id}`);
  const canEdit = can('registrations.manage') || can('servants.manage');
  const m = modal({
    title: c.fullName, wide: true,
    body: html`<form id="cf" class="stack">
      <div class="grid grid-2" style="gap:12px">
        <div class="field"><label>الاسم ثلاثي</label><input class="input" name="fullName" value="${c.fullName}" ${canEdit ? '' : 'disabled'}></div>
        <div class="field"><label>النوع</label><select class="input" name="gender" ${canEdit ? '' : 'disabled'}><option value="male" ${c.gender === 'male' ? 'selected' : ''}>ذكر</option><option value="female" ${c.gender === 'female' ? 'selected' : ''}>أنثى</option></select></div>
        <div class="field"><label>الموبايل (اختياري)</label><input class="input num" name="phone" dir="ltr" value="${c.phone || ''}" ${canEdit ? '' : 'disabled'}></div>
        <div class="field"><label>الخادم</label><input class="input" value="${c.servant?.fullName || '—'} · ${c.servant?.servantCode || ''}" disabled></div>
      </div></form>
      <hr class="divider"><h3>التسجيلات</h3>
      ${rs.length ? html`<table class="table"><tbody>${rs.map((r) => html`<tr><td>${r.activity?.name}<div class="tiny muted">${r.team?.name}</div></td><td><span class="code-tag">${r.squad?.code || ''}</span></td><td class="num small">${r.order?.orderNumber || ''}</td><td>${r.status === 'registered' ? html`<span class="badge success">مسجل</span>` : html`<span class="badge">ملغي</span>`}</td></tr>`)}</tbody></table>` : html`<p class="muted small">لا توجد تسجيلات</p>`}`,
    foot: html`${canEdit ? html`<button class="btn btn-ghost" id="c-del" style="color:var(--danger);margin-inline-end:auto">${icon('trash')} حذف المخدوم</button><button class="btn btn-primary" id="c-save">حفظ</button>` : ''}<button class="btn btn-ghost" data-close>إغلاق</button>`
  });
  m.$('#c-save')?.addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try { const r = await api.put(`/api/admin/children/${c._id}`, formData(m.$('#cf'))); m.close(); toast(r.changed ? 'تم الحفظ' : 'لا توجد تغييرات', 'success'); reload(); } catch (err) { toastError(err); }
  }));
  m.$('#c-del')?.addEventListener('click', async () => {
    const active = rs.filter((r) => r.status === 'registered').length;
    if (!(await confirmDialog({ title: `حذف ${c.fullName}؟`, message: `${active ? `سيُلغى ${active} تسجيل وتعود الأماكن لطلبات الخادم. ` : ''}الحذف نهائي.`, danger: true, confirmText: 'حذف' }))) return;
    try { await api.del(`/api/admin/children/${c._id}`); m.close(); toast('تم الحذف', 'success'); reload(); } catch (err) { toastError(err); }
  });
}

/* ───────────── wallets ───────────── */
function walletPage() {
  top('محافظ الخدام', can('reports.export') ? html`<a class="btn btn-sm" href="/api/admin/export/wallet?format=xlsx">${icon('download')} Excel</a>` : '');
  mount(view, html`<div class="card card-pad" style="max-width:980px">
    <p class="small muted" style="margin-top:0">ابحث بكود الخادم ثم اختر: <b>استرداد</b> مبلغ من طلب مدفوع إلى محفظته، أو <b>إضافة رصيد</b> لسبب آخر. يستخدم الخادم الرصيد في أي طلب جديد، وكل عملية مسجلة في سجل العمليات.</p>
    <div id="wallet-root"></div></div>`);
  renderWalletDesk($('#wallet-root'));
}

/* ───────────── geo ───────────── */
function seatBadge(label, s) {
  if (!s) return '';
  const cls = s.used > s.limit ? 'danger' : s.used >= s.limit ? 'warn' : 'success';
  const years = s.grades ? Object.entries(s.grades).map(([y, g]) => html`<i class="yr ${g.used >= g.limit ? 'on' : ''}" title="${GRADE_NAMES[y]}: ${g.used}/${g.limit}">${y}</i>`) : '';
  return html`<span class="badge ${cls} plain seat-badge" title="${label}: ${s.used} من ${s.limit}">${label} <span class="num">${s.used}/${s.limit}</span>${years ? html`<span class="yrs">${years}</span>` : ''}</span>`;
}
const GRADE_NAMES = { 1: 'أولى إعدادي', 2: 'ثانية إعدادي', 3: 'ثالثة إعدادي' };
async function geo() {
  top('المناطق والكنائس', html`<button class="btn btn-sm" id="add-d">${icon('plus')} منطقة</button><button class="btn btn-primary btn-sm" id="add-c">${icon('plus')} كنيسة</button>`);
  mount(view, loader());
  const ds = await api.get('/api/admin/districts');
  mount(view, html`<div class="grid grid-2">${ds.map((d) => html`<div class="card">
    <div class="card-head"><div><h3><span class="code-tag">${d.code || '?'}</span> · ${d.name}</h3><span class="tiny muted"><span class="num">${d.churches.length}</span> كنيسة · <span class="num">${d.churches.reduce((s, c) => s + c.servants, 0)}</span> خادم</span></div>
      <div class="row">${d.isActive ? html`<span class="badge success">مفعّلة</span>` : html`<span class="badge">متوقفة</span>`}<button class="btn btn-ghost btn-sm" data-ed="${d._id}">${icon('edit')}</button></div></div>
    ${d.churches.length ? html`<table class="table"><tbody>${d.churches.map((c) => html`<tr class="is-clickable" data-ec="${c._id}"><td><b class="code-tag">${d.code || ''}${c.code || '?'}</b></td><td style="width:100%">${c.name}<div class="row" style="gap:6px;margin-top:4px">${seatBadge('خدام', c.seats?.male)}${seatBadge('خادمات', c.seats?.female)}${c.isActive ? '' : html`<span class="badge">متوقفة</span>`}</div></td></tr>`)}</tbody></table>` : empty('لا توجد كنائس', '', 'church')}</div>`)}</div>`);
  const dForm = (d = {}) => {
    const m = modal({ title: d._id ? 'تعديل منطقة' : 'منطقة جديدة', body: html`<form id="f" class="stack"><div class="field"><label>الاسم</label><input class="input" name="name" value="${d.name || ''}"></div><div class="field"><label>كود المنطقة</label><input class="input" name="code" dir="ltr" maxlength="3" value="${d.code || ''}" placeholder="مثال: M" style="text-transform:uppercase"><span class="hint">1–3 حروف إنجليزية/أرقام. الأكواد الصادرة للخدام لا تتغير.</span></div><div class="field"><label>الترتيب</label><input class="input" type="number" name="sortOrder" value="${d.sortOrder || 0}"></div><label class="check"><input type="checkbox" name="isActive" ${d.isActive !== false ? 'checked' : ''}> مفعّلة</label></form>`, foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>` });
    m.$('#s').onclick = (e) => withLoading(e.currentTarget, async () => { try { await (d._id ? api.put(`/api/admin/districts/${d._id}`, formData(m.$('#f'))) : api.post('/api/admin/districts', formData(m.$('#f')))); m.close(); geo(); } catch (err) { toastError(err); } });
  };
  const cForm = (c = {}) => {
    const m = modal({ title: c._id ? 'تعديل كنيسة' : 'كنيسة جديدة', body: html`<form id="f" class="stack"><div class="field"><label>اسم الكنيسة</label><input class="input" name="name" value="${c.name || ''}"></div>
      <div class="field"><label>المنطقة</label><select class="input" name="district">${ds.map((d) => html`<option value="${d._id}" ${String(c.district) === String(d._id) ? 'selected' : ''}>${d.name}</option>`)}</select></div>
      <div class="field"><label>عدد الخدام لكل صف (لكل نوع)</label><input class="input" type="number" min="0" name="perGrade" value="${c.perGrade ?? ''}" placeholder="الافتراضي من الإعدادات"></div>
      <span class="hint">اتركه فارغاً لاستخدام الحد العام من الإعدادات.</span>
      <div class="field"><label>كود الكنيسة</label><input class="input" name="code" dir="ltr" maxlength="3" value="${c.code || ''}" placeholder="تلقائي: 01، 02…" style="text-transform:uppercase"><span class="hint">فريد داخل المنطقة. اتركه فارغاً للتوليد التلقائي.</span></div>
      <label class="check"><input type="checkbox" name="isActive" ${c.isActive !== false ? 'checked' : ''}> مفعّلة (تظهر في التسجيل)</label></form>`, foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>` });
    m.$('#s').onclick = (e) => withLoading(e.currentTarget, async () => { try { await (c._id ? api.put(`/api/admin/churches/${c._id}`, formData(m.$('#f'))) : api.post('/api/admin/churches', formData(m.$('#f')))); m.close(); geo(); } catch (err) { toastError(err); } });
  };
  $('#add-d').onclick = () => dForm();
  $('#add-c').onclick = () => cForm();
  view.querySelectorAll('[data-ed]').forEach((b) => { b.onclick = () => dForm(ds.find((d) => d._id === b.dataset.ed)); });
  view.querySelectorAll('[data-ec]').forEach((r) => { r.onclick = () => cForm(ds.flatMap((d) => d.churches).find((c) => c._id === r.dataset.ec)); });
}

/* ───────────── support inbox ───────────── */
let inboxState = { scope: 'queue', current: null };
async function supportInbox() {
  top('صندوق الدعم');
  const agents = await api.get('/api/support/agents').catch(() => []);
  mount(view, html`<div class="card" style="display:grid;grid-template-columns:minmax(260px,340px) 1fr;min-height:calc(100vh - 140px);overflow:hidden" id="inbox">
    <div style="border-inline-end:1px solid var(--line-2);display:flex;flex-direction:column;min-height:0">
      <div style="padding:12px;display:grid;gap:8px;border-bottom:1px solid var(--line-2)">
        <div class="chips">${[['queue', 'الانتظار'], ['mine', 'محادثاتي'], ['active', 'الجارية'], ['waiting_for_user', 'بانتظار الخادم'], ['resolved', 'تم الحل'], ['closed', 'مغلقة'], ['all', 'الكل']].map(([k, l]) => html`<button class="chip ${inboxState.scope === k ? 'is-active' : ''}" data-scope="${k}">${l}</button>`)}</div>
        <div class="searchbox">${icon('search')}<input class="input" id="iq" type="search" placeholder="بحث بالموضوع أو الخادم" style="min-height:40px"></div>
      </div>
      <div id="conv-list" style="overflow-y:auto;flex:1"></div>
    </div>
    <div id="conv-view" style="display:flex;flex-direction:column;min-height:0;background:#f7f5f0">${empty('اختر محادثة', 'المحادثات الجديدة تظهر في قائمة الانتظار', 'inbox')}</div></div>`);
  if (innerWidth < 800) $('#inbox').style.gridTemplateColumns = '1fr';
  let q = '';
  const loadList = async () => {
    const scope = inboxState.scope;
    const params = ['waiting_for_user', 'resolved', 'closed'].includes(scope) ? { status: scope, q } : { scope, q };
    const list = await api.get(`/api/support/conversations${qs(params)}`);
    mount('#conv-list', list.length ? html`${list.map((c) => html`<div class="conv-item" data-c="${c._id}" style="${String(inboxState.current) === String(c._id) ? 'background:var(--nile-50)' : ''}">
      <div class="row-between"><b>${c.servant?.fullName}</b>${c.unreadForStaff ? html`<span class="badge danger plain">${c.unreadForStaff}</span>` : html`<span class="tiny muted">${ago(c.lastMessageAt)}</span>`}</div>
      <div class="small">${c.subject}</div>
      <div class="row-between tiny muted"><span>${c.assignedTo ? `مع ${c.assignedTo.fullName}` : 'غير مسند'}</span>${supportBadge(c.status)}</div></div>`)}` : empty('لا توجد محادثات', '', 'inbox'));
  };
  $('#inbox').addEventListener('click', (e) => {
    const s = e.target.closest('[data-scope]');
    if (s) { inboxState.scope = s.dataset.scope; $$('[data-scope]').forEach((c) => c.classList.toggle('is-active', c === s)); loadList(); }
    const c = e.target.closest('[data-c]');
    if (c) openConv(c.dataset.c);
  });
  $('#iq').addEventListener('input', debounce((e) => { q = e.target.value.trim(); loadList(); }, 300));

  const socket = await getSocket().catch(() => null);
  const openConv = async (id) => {
    if (inboxState.current && socket) socket.emit('conv:leave', inboxState.current);
    inboxState.current = id;
    const d = await api.get(`/api/support/conversations/${id}`);
    socket?.emit('conv:join', id);
    api.post(`/api/support/conversations/${id}/read`).catch(() => {});
    const c = d.conversation;
    mount('#conv-view', html`
      <div class="row-between" style="padding:12px 16px;background:#fff;border-bottom:1px solid var(--line-2)">
        <div><b>${c.subject}</b><div class="tiny muted">${c.servant?.fullName} · <span class="code-tag">${c.servant?.servantCode || ''}</span> · ${phone(c.servant?.phone)}</div></div>
        <div class="row">
          <select class="input" id="assign" style="min-height:36px;width:auto" aria-label="إسناد" ${can('support.assign') ? '' : 'disabled'}><option value="">غير مسند</option>${agents.map((a) => html`<option value="${a._id}" ${String(c.assignedTo?._id) === String(a._id) ? 'selected' : ''}>${a.fullName}</option>`)}</select>
          ${!c.assignedTo ? html`<button class="btn btn-sm btn-primary" id="claim">استلام</button>` : ''}
          <select class="input" id="status" style="min-height:36px;width:auto" aria-label="الحالة">${Object.entries(SUPPORT).map(([k, v]) => html`<option value="${k}" ${c.status === k ? 'selected' : ''}>${v.label}</option>`)}</select>
        </div></div>
      ${d.context?.orders?.length ? html`<div class="row small" style="padding:8px 16px;background:#fffdf7;border-bottom:1px solid var(--line-2)">${icon('receipt')} ${d.context.orders.map((o) => html`<span class="badge plain"><span class="num">${o.orderNumber}</span> · ${PAY[o.paymentStatus]?.label}</span>`)}</div>` : ''}
      <div class="messages" id="msgs" style="flex:1;overflow-y:auto"></div>
      <div class="typing" id="typing"></div>
      <form class="composer" id="composer"><textarea class="input" name="body" rows="1" placeholder="اكتب ردك…  (Enter للإرسال)"></textarea><button class="btn btn-primary btn-icon" aria-label="إرسال">${icon('send')}</button></form>`);
    const msgs = $('#msgs');
    const add = (m) => {
      if (msgs.querySelector(`[data-id="${m._id}"]`)) return;
      const el = document.createElement('div');
      const cls = m.senderType === 'system' ? 'system' : m.senderType === 'staff' ? 'mine' : 'theirs';
      el.className = `msg ${cls}`; el.dataset.id = m._id;
      el.innerHTML = html`${m.body}${cls !== 'system' ? html`<div class="meta">${m.senderName || ''} · ${ago(m.createdAt)}</div>` : ''}`.s;
      msgs.append(el); msgs.scrollTop = msgs.scrollHeight;
    };
    d.messages.forEach(add);
    inboxState.add = add;
    const patch = async (body) => { try { await api.patch(`/api/support/conversations/${id}`, body); loadList(); } catch (e) { toastError(e); } };
    $('#assign').onchange = (e) => patch({ assignedTo: e.target.value || null });
    $('#status').onchange = (e) => patch({ status: e.target.value });
    $('#claim')?.addEventListener('click', () => patch({ assignedTo: me._id }).then(() => openConv(id)));
    const form = $('#composer');
    form.body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.body.addEventListener('input', () => socket?.emit('conv:typing', id));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = form.body.value.trim(); if (!body) return;
      form.body.value = '';
      try { await api.post(`/api/support/conversations/${id}/messages`, { body }); loadList(); } catch (err) { form.body.value = body; toastError(err); }
    });
    loadList();
  };
  if (socket && !socket.__inboxBound) {
    socket.__inboxBound = true;
    socket.on('support:message', (m) => { if (String(m.conversationId) === String(inboxState.current)) inboxState.add?.(m); if (location.hash.startsWith('#/support')) loadList(); });
    socket.on('support:new', (n) => { toast(`محادثة جديدة: ${n.subject}`, 'info'); refreshPills(); if (location.hash.startsWith('#/support')) loadList(); });
    socket.on('support:typing', (t) => { if (String(t.conversationId) === String(inboxState.current) && !t.staff) { const el = $('#typing'); if (el) { el.textContent = 'الخادم يكتب…'; setTimeout(() => { el.textContent = ''; }, 2500); } } });
  }
  loadList();
}

/* ───────────── reports ───────────── */
async function reports() {
  top('التقارير والتصدير', can('reports.export') ? html`<a class="btn btn-primary btn-sm" href="/api/admin/export/all">${icon('download')} ملف Excel الشامل</a>` : '');
  mount(view, loader());
  const r = await api.get('/api/admin/reports');
  const bars = (rows, label = (x) => x.name) => {
    const max = Math.max(1, ...rows.map((x) => x.n));
    return rows.length ? rows.map((x) => html`<div class="hbar" title="${label(x)}: ${x.n}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${label(x)}</span><div class="meter"><i style="width:${(x.n / max) * 100}%"></i></div><b class="num">${x.n}</b></div>`) : empty('لا توجد بيانات', '', 'chart');
  };
  const exp = (ds, title) => html`<div class="row-between" style="padding:10px 0;border-bottom:1px solid var(--line-2)"><span>${title}</span><span class="row"><a class="btn btn-sm" href="/api/admin/export/${ds}?format=xlsx">${icon('download')} Excel</a><a class="btn btn-sm btn-ghost" href="/api/admin/export/${ds}?format=csv">CSV</a></span></div>`;
  mount(view, html`
    <div class="grid grid-4">
      <div class="card stat"><span class="stat-label">الإيراد المتوقع</span><span class="stat-value">${money(r.revenue.expected)}</span><span class="stat-foot">كل الطلبات النشطة</span></div>
      <div class="card stat"><span class="stat-label">مدفوعات مؤكدة</span><span class="stat-value" style="color:var(--success)">${money(r.revenue.confirmed)}</span></div>
      <div class="card stat"><span class="stat-label">قيد المراجعة</span><span class="stat-value">${money(r.revenue.pending)}</span><span class="stat-foot">في انتظار الدفع: ${money(r.revenue.awaiting)}</span></div>
      <div class="card stat"><span class="stat-label">مرفوضة</span><span class="stat-value" style="color:var(--danger)">${money(r.revenue.rejected)}</span><span class="stat-foot">طلبات ملغاة: <span class="num">${r.orders.cancelled}</span></span></div>
    </div>
    <div class="grid grid-2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h3>الخدام حسب المنطقة</h3><span class="small muted">الإجمالي <span class="num">${r.servants.total}</span></span></div><div class="card-pad">${bars(r.servants.byDistrict)}</div></div>
      <div class="card"><div class="card-head"><h3>الخدام حسب الكنيسة</h3></div><div class="card-pad" style="max-height:320px;overflow:auto">${bars(r.servants.byChurch)}</div></div>
      <div class="card"><div class="card-head"><h3>التسجيلات حسب النشاط</h3></div><div class="card-pad">${bars(r.registrations.byActivity)}</div></div>
      <div class="card"><div class="card-head"><h3>التوزيع حسب النوع</h3></div><div class="card-pad">
        <h4 class="small muted">المخدومين</h4>${bars(r.registrations.byGender, (x) => GENDER[x._id] || 'غير محدد')}
        <h4 class="small muted" style="margin-top:14px">الخدام</h4>${bars(r.servants.byGender, (x) => (x._id === 'male' ? 'خدام' : x._id === 'female' ? 'خادمات' : 'غير محدد'))}</div></div>
    </div>
    <div class="card" style="margin-top:18px"><div class="card-head"><h3>استخدام سعة الفرق</h3></div>
      <div class="table-wrap"><table class="table stack-sm"><thead><tr><th>النشاط</th><th>الفريق</th><th>السعة</th><th>مسجّل</th><th>محجوز</th><th>المتبقي</th><th>الإشغال</th></tr></thead>
      <tbody>${r.capacity.map((t) => html`<tr><td data-label="النشاط">${t.activity}</td><td data-label="الفريق"><b>${t.team}</b></td><td data-label="السعة" class="num">${t.capacity ?? '∞'}</td><td data-label="مسجّل" class="num">${t.registeredCount}</td><td data-label="محجوز" class="num">${t.heldCount}</td><td data-label="المتبقي" class="num">${t.remaining ?? '∞'}</td><td data-label="الإشغال">${capacityMeter(t)}</td></tr>`)}</tbody></table></div></div>
    ${can('reports.export') ? html`<div class="card card-pad" style="margin-top:18px"><h3>تصدير البيانات</h3>
      <div class="panel-note success" style="margin-bottom:10px">${icon('download')}<span>ملف Excel واحد يحتوي كل الأوراق: الملخص، الكنائس، الخدام، الطلبات، المدفوعات، حركات المحافظ، التسجيلات، المخدومين، سعة الفرق.</span><a class="btn btn-success btn-sm" style="margin-inline-start:auto" href="/api/admin/export/all">تحميل الملف الشامل</a></div>
      ${exp('churches', 'الكنائس وحدود الخدام')}${exp('children', 'المخدومين (بدون تكرار)')}
      ${exp('registrations', 'تسجيلات المخدومين (كل البيانات)')}${exp('servants', 'الخدام')}${exp('orders', 'الطلبات')}${exp('payments', 'المدفوعات وسجل المراجعة')}${exp('wallet', 'حركات محافظ الخدام (استرداد وإضافة رصيد)')}${exp('capacity', 'سعة الفرق')}</div>` : ''}`);
}

/* ───────────── users & roles ───────────── */
async function users() {
  const { roles } = await api.get('/api/admin/roles');
  const staffRoles = roles.filter((r) => r.isStaff);
  const roleName = (k) => (roles.find((r) => r.key === k) || {}).name || k;
  top('حسابات الموظفين', html`<button class="btn btn-primary btn-sm" id="add">${icon('plus')} موظف جديد</button>`);
  const form = (u = {}, reload) => {
    const m = modal({
      title: u._id ? `تعديل: ${u.fullName}` : 'حساب موظف جديد',
      body: html`<form class="form-grid" id="f">
        <div class="field span-all"><label>الاسم</label><input class="input" name="fullName" value="${u.fullName || ''}"></div>
        ${u._id ? '' : html`<div class="field"><label>الموبايل (اسم الدخول)</label><input class="input" name="phone" dir="ltr"></div><div class="field"><label>البريد (اختياري)</label><input class="input" name="email" dir="ltr"></div>`}
        <div class="field"><label>الدور</label><select class="input" name="role">${staffRoles.map((r) => html`<option value="${r.key}" ${u.role === r.key ? 'selected' : ''}>${r.name}</option>`)}</select></div>
        ${u._id ? html`<div class="field"><label>الحالة</label><select class="input" name="status">${[['active', 'نشط'], ['suspended', 'موقوف'], ['deactivated', 'معطّل']].map(([v, l]) => html`<option value="${v}" ${u.status === v ? 'selected' : ''}>${l}</option>`)}</select></div>` : ''}
        <div class="field span-all"><label>${u._id ? 'كلمة مرور مؤقتة جديدة (اتركها فارغة لعدم التغيير)' : 'كلمة مرور مؤقتة'}</label><input class="input" name="password" type="password" autocomplete="new-password"><span class="hint">سيُطلب من الموظف تغييرها عند أول دخول.</span></div>
        ${u._id && u.mfaEnabled ? html`<label class="check span-all"><input type="checkbox" name="resetMfa"> إعادة ضبط التحقق بخطوتين (فقد الموظف هاتفه)</label>` : ''}</form>`,
      foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>`
    });
    m.$('#s').onclick = (e) => withLoading(e.currentTarget, async () => {
      const d = formData(m.$('#f')); if (!d.password) delete d.password;
      try { await (u._id ? api.put(`/api/admin/users/${u._id}`, d) : api.post('/api/admin/users', d)); m.close(); toast('تم الحفظ', 'success'); reload(); } catch (err) { toastError(err); }
    });
  };
  const reload = await tablePage({
    endpoint: '/api/admin/users', paged: false, filters: [{ type: 'search', name: 'q', placeholder: 'بحث' }], onRow: (u, l) => form(u, l),
    columns: [
      { label: 'الموظف', render: (u) => html`<b>${u.fullName}</b><div class="tiny muted">${phone(u.phone)} ${u.email || ''}</div>` },
      { label: 'الدور', render: (u) => html`<span class="badge accent plain">${roleName(u.role)}</span>` },
      { label: 'الحالة', render: (u) => (u.status === 'active' ? html`<span class="badge success">نشط</span>` : html`<span class="badge danger">${u.status}</span>`) },
      { label: 'الأمان', render: (u) => html`${u.mfaEnabled ? html`<span class="badge success plain">${icon('shield')} 2FA</span>` : html`<span class="badge warn plain">بدون 2FA</span>`}${u.mustChangePassword ? html` <span class="badge plain">كلمة مؤقتة</span>` : ''}` },
      { label: 'آخر دخول', render: (u) => html`<span class="small">${u.lastLoginAt ? ago(u.lastLoginAt) : '—'}</span>` }
    ]
  });
  $('#add').onclick = () => form({}, reload);
}
async function roles() {
  top('الأدوار والصلاحيات', html`<button class="btn btn-primary btn-sm" id="add">${icon('plus')} دور جديد</button>`);
  mount(view, loader());
  const { roles: list, permissions } = await api.get('/api/admin/roles');
  mount(view, html`<div class="grid grid-2">${list.filter((r) => r.isStaff).map((r) => html`<div class="card card-pad stack" style="--gap:8px">
    <div class="row-between"><h3 style="margin:0">${r.name}</h3><span class="row"><span class="badge plain"><span class="num">${r.users}</span> مستخدم</span>${r.key !== 'super_admin' ? html`<button class="btn btn-sm" data-r="${r._id}">${icon('edit')} تعديل</button>` : ''}</span></div>
    <div class="tiny muted num">${r.key}</div>
    <div class="row" style="gap:6px">${r.permissions.includes('*') ? html`<span class="badge success">كل الصلاحيات</span>` : r.permissions.map((p) => html`<span class="badge plain">${permissions[p] || p}</span>`)}</div></div>`)}</div>`);
  const form = (r = {}) => {
    const m = modal({
      title: r._id ? `صلاحيات: ${r.name}` : 'دور جديد', wide: true,
      body: html`<form id="f" class="stack">${r._id ? '' : html`<div class="form-grid"><div class="field"><label>المفتاح (لاتيني)</label><input class="input" name="key" dir="ltr" placeholder="data_entry"></div><div class="field"><label>الاسم</label><input class="input" name="name"></div></div>`}
        ${r._id ? html`<div class="field"><label>الاسم</label><input class="input" name="name" value="${r.name}"></div>` : ''}
        <div class="perm-grid">${Object.entries(permissions).map(([k, l]) => html`<label class="check small"><input type="checkbox" value="${k}" data-perm ${r.permissions?.includes(k) ? 'checked' : ''}> ${l}</label>`)}</div></form>`,
      foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>`
    });
    m.$('#s').onclick = (e) => withLoading(e.currentTarget, async () => {
      const d = formData(m.$('#f'));
      d.permissions = [...m.el.querySelectorAll('[data-perm]:checked')].map((c) => c.value);
      try { await (r._id ? api.put(`/api/admin/roles/${r._id}`, d) : api.post('/api/admin/roles', d)); m.close(); toast('تم الحفظ', 'success'); roles(); } catch (err) { toastError(err); }
    });
  };
  $('#add').onclick = () => form();
  view.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => form(list.find((r) => r._id === b.dataset.r)); });
}

/* ───────────── settings ───────────── */
async function settings() {
  top('إعدادات النظام');
  mount(view, loader());
  const [s, phases] = await Promise.all([api.get('/api/admin/settings'), api.get('/api/admin/phases')]);
  mount(view, html`<form id="sf" class="grid grid-2" style="align-items:start">
    <div class="card card-pad stack">
      <h3>التشغيل</h3>
      <div class="form-grid"><div class="field"><label>اسم المهرجان</label><input class="input" name="festivalName" value="${s.festivalName}"></div><div class="field"><label>السنة</label><input class="input" name="festivalYear" value="${s.festivalYear}"></div></div>
      <label class="check"><input type="checkbox" name="marketplaceOpen" ${s.marketplaceOpen ? 'checked' : ''}> المتجر مفتوح للشراء</label>
      <label class="check"><input type="checkbox" name="registrationOpen" ${s.registrationOpen ? 'checked' : ''}> تسجيل المخدومين مفتوح</label>
      <div class="field"><label>حجز الأماكن</label><select class="input" name="reservationMode">
        <option value="hold_on_checkout" ${s.reservationMode === 'hold_on_checkout' ? 'selected' : ''}>حجز الأماكن عند إنشاء الطلب (يُحرَّر عند الإلغاء)</option>
        <option value="none" ${s.reservationMode === 'none' ? 'selected' : ''}>بدون حجز – السعة تُطبَّق عند تسجيل المخدوم فقط</option></select>
        <span class="hint">الحجز يضمن للخادم أماكنه بعد الشراء ويمنع بيع أماكن أكثر من السعة.</span></div>
      <div class="panel-note small">${icon('info')}<span>البنين والبنات منفصلين دائماً: الخادم يرى ويشتري فرق البنين فقط، والخادمة فرق البنات فقط.</span></div>
      <label class="check"><input type="checkbox" name="childPhoneRequired" ${s.childPhoneRequired ? 'checked' : ''}> رقم موبايل المخدوم إلزامي</label>
      <label class="check"><input type="checkbox" name="requireStaffMfa" ${s.requireStaffMfa ? 'checked' : ''}> التحقق بخطوتين إلزامي لكل حسابات الإدارة</label>
      <div class="form-grid">
        <div class="field span-all"><label>عدد الخدام لكل صف دراسي في كل كنيسة (لكل نوع)</label><input class="input" type="number" min="0" max="100" name="servantsPerGrade" value="${s.servantsPerGrade ?? 1}">
          <span class="hint">1 = خادم واحد وخادمة واحدة لكل من أولى وثانية وثالثة إعدادي (6 خدام لكل كنيسة).</span></div>
      </div>
      <span class="hint" style="margin-top:-8px">يُحتسب الحسابات النشطة فقط. يمكن تحديد حد مختلف لكنيسة معينة من صفحة المناطق والكنائس. تقليل الحد لا يحذف أي حساب لكنه يمنع التسجيل الجديد.</span>
      <div class="field"><label>أقصى كمية للعنصر الواحد</label><input class="input" type="number" name="maxQuantityPerItem" value="${s.maxQuantityPerItem}"></div>
      <div class="field"><label>مواعيد الدعم</label><input class="input" name="supportHours" value="${s.supportHours}"></div>
    </div>
    <div class="card card-pad stack">
      <h3>بيانات الدفع (انستاباي)</h3>
      <div class="field"><label>اسم صاحب الحساب</label><input class="input" name="instapayAccountName" value="${s.instapay?.accountName || ''}"></div>
      <div class="field"><label>عنوان انستاباي (IPA)</label><input class="input" name="instapayAddress" dir="ltr" value="${s.instapay?.address || ''}" placeholder="name@instapay"></div>
      <div class="field"><label>رقم الموبايل / المحفظة</label><input class="input" name="instapayPhone" dir="ltr" value="${s.instapay?.phone || ''}"></div>
      <div class="field"><label>تعليمات الدفع</label><textarea class="input" name="instapayInstructions" rows="3">${s.instapay?.instructions || ''}</textarea></div>
      <div class="field"><span class="label">رمز QR</span>${s.instapay?.qrImage?.url ? html`<img src="${s.instapay.qrImage.url}" alt="QR" style="width:120px;border-radius:10px"><label class="check small"><input type="checkbox" name="removeQr"> حذف الرمز</label>` : ''}${dropzone('qrImage', 'رفع صورة QR', 'image/*')}</div>
    </div>
    <div class="card card-pad stack" style="grid-column:1/-1">
      <h3>الأسئلة الشائعة</h3><div id="faq" class="stack" style="--gap:8px"></div>
      <button type="button" class="btn btn-sm btn-soft" id="faq-add" style="justify-self:start">${icon('plus')} سؤال</button>
      <button class="btn btn-primary btn-lg" type="submit">حفظ الإعدادات</button>
    </div></form>
  <div class="card" style="margin-top:18px"><div class="card-head"><div><h3>فترات الشراء والتسجيل العامة</h3><span class="tiny muted">إن وُجدت فترة مفعّلة لنوع ما، لا يُسمح به إلا داخلها (بالإضافة لمواعيد كل نشاط).</span></div><button class="btn btn-sm" id="ph-add">${icon('plus')} فترة</button></div>
    ${phases.length ? html`<table class="table"><tbody>${phases.map((p) => html`<tr><td><b>${p.name}</b></td><td>${p.scope === 'purchase' ? 'الشراء' : 'التسجيل'}</td><td class="small">${date(p.startsAt, true)} ← ${date(p.endsAt, true)}</td><td>${p.isActive ? html`<span class="badge success">مفعّلة</span>` : html`<span class="badge">متوقفة</span>`}</td><td class="actions"><button class="btn btn-ghost btn-sm" data-del-ph="${p._id}">${icon('trash')}</button></td></tr>`)}</tbody></table>` : empty('لا توجد فترات', 'المواعيد تُحدد من كل نشاط', 'calendar')}</div>`);
  bindDropzone(view.querySelector('[data-dropzone]'));
  const faq = $('#faq');
  const addQ = (f = {}) => {
    const row = document.createElement('div');
    row.className = 'form-grid';
    row.innerHTML = html`<input class="input" data-q placeholder="السؤال" value="${f.q || ''}"><div class="row" style="flex-wrap:nowrap"><input class="input" data-a placeholder="الإجابة" value="${f.a || ''}"><button type="button" class="btn btn-ghost btn-icon" aria-label="حذف">${icon('trash')}</button></div>`.s;
    row.querySelector('button').onclick = () => row.remove();
    faq.append(row);
  };
  (s.faq || []).forEach(addQ);
  $('#faq-add').onclick = () => addQ();
  $('#sf').addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(e.submitter, async () => {
      const form = e.target;
      const fd = new FormData(form);
      ['marketplaceOpen', 'registrationOpen', 'childPhoneRequired', 'requireStaffMfa', 'removeQr'].forEach((k) => fd.set(k, !!form[k]?.checked));
      if (!fd.get('qrImage')?.size) fd.delete('qrImage');
      fd.set('faq', JSON.stringify([...faq.children].map((r) => ({ q: r.querySelector('[data-q]').value, a: r.querySelector('[data-a]').value }))));
      try { await api('PUT', '/api/admin/settings', fd); toast('تم حفظ الإعدادات', 'success'); settings(); } catch (err) { toastError(err); }
    });
  });
  $('#ph-add').onclick = () => {
    const m = modal({ title: 'فترة جديدة', body: html`<form id="pf" class="stack"><div class="field"><label>الاسم</label><input class="input" name="name"></div>
      <div class="field"><label>النوع</label><select class="input" name="scope"><option value="purchase">الشراء</option><option value="registration">تسجيل المخدومين</option></select></div>
      <div class="form-grid"><div class="field"><label>من</label><input class="input" type="datetime-local" name="startsAt"></div><div class="field"><label>إلى</label><input class="input" type="datetime-local" name="endsAt"></div></div></form>`,
    foot: html`<button class="btn btn-ghost" data-close>إلغاء</button><button class="btn btn-primary" id="s">حفظ</button>` });
    m.$('#s').onclick = (e) => withLoading(e.currentTarget, async () => {
      const d = formData(m.$('#pf'));
      d.startsAt = d.startsAt && new Date(d.startsAt).toISOString(); d.endsAt = d.endsAt && new Date(d.endsAt).toISOString();
      try { await api.post('/api/admin/phases', d); m.close(); settings(); } catch (err) { toastError(err); }
    });
  };
  view.querySelectorAll('[data-del-ph]').forEach((b) => { b.onclick = async () => { if (await confirmDialog({ title: 'حذف الفترة؟', danger: true, confirmText: 'حذف' })) { await api.del(`/api/admin/phases/${b.dataset.delPh}`).catch(toastError); settings(); } }; });
}

/* ───────────── audit ───────────── */
async function audit() {
  top('سجل العمليات');
  await tablePage({
    endpoint: '/api/admin/audit',
    filters: [{ type: 'search', name: 'q', placeholder: 'بحث في الوصف أو المنفّذ' },
      { type: 'select', name: 'action', label: 'كل العمليات', options: [['payment', 'المدفوعات'], ['team.price_change', 'تغيير الأسعار'], ['team.capacity_change', 'تغيير السعة'], ['registration', 'التسجيلات'], ['servant', 'حسابات الخدام'], ['user', 'الموظفين'], ['role', 'الأدوار'], ['settings', 'الإعدادات'], ['order', 'الطلبات'], ['report', 'التصدير'], ['security', 'أحداث الأمان']] }],
    columns: [
      { label: 'الوقت', render: (a) => html`<span class="small nowrap">${date(a.createdAt, true)}</span>` },
      { label: 'المنفّذ', render: (a) => a.actorName },
      { label: 'العملية', render: (a) => html`<span class="badge plain num">${a.action}</span>` },
      { label: 'الوصف', render: (a) => html`${a.summary}${a.meta && Object.keys(a.meta).length ? html`<div class="tiny muted num" style="max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${JSON.stringify(a.meta)}">${JSON.stringify(a.meta)}</div>` : ''}` }
    ]
  });
}

/* ───────────── boot ───────────── */
installRipple();
(async () => {
  api.onUnauthorized = () => { location.href = '/login?next=/admin'; };
  me = await getMe();
  if (!me || !me.isStaff) { location.href = '/login'; return; }
  buildSidebar();
  enforceAccountGate(me);
  refreshPills();
  setInterval(refreshPills, 60000);
  try {
    const s = await getSocket();
    s.on('payment:queue', (p) => { toast(`إثبات دفع جديد للطلب ${p.orderNumber}`); refreshPills(); });
    s.on('payment:reviewed', refreshPills);
  } catch { /* optional */ }
  const firstAllowed = NAV.flatMap((g) => g[1]).find((l) => l[3]());
  const home = can('dashboard.view') ? overview : () => { location.hash = firstAllowed ? firstAllowed[0] : '#/'; };
  const guard = (perms, fn) => async (...a) => {
    setActive();
    if (perms && !canAny(...perms)) { top('غير مصرح'); return mount(view, empty('ليست لديك صلاحية لهذه الصفحة', '', 'lock')); }
    try { await fn(...a); } catch (e) { toastError(e); mount(view, empty('تعذّر التحميل', e.message, 'alert')); }
  };
  hashRouter([
    [/^#?\/?$/, guard(null, home)],
    [/^#\/activities$/, guard(['activities.manage'], activities)],
    [/^#\/activities\/([a-f0-9]{24})$/, guard(['activities.manage', 'capacity.manage', 'pricing.manage'], activityDetail)],
    [/^#\/categories$/, guard(['activities.manage'], categories)],
    [/^#\/teams$/, guard(['activities.manage', 'capacity.manage', 'pricing.manage'], teams)],
    [/^#\/orders$/, guard(['orders.view'], orders)],
    [/^#\/payments$/, guard(['payments.view', 'payments.review'], payments)],
    [/^#\/registrations$/, guard(['registrations.view', 'registrations.manage'], registrations)],
    [/^#\/children$/, guard(['registrations.view', 'registrations.manage'], children)],
    [/^#\/squads$/, guard(['registrations.view', 'registrations.manage'], squadsPage)],
    [/^#\/servants$/, guard(['servants.view', 'servants.manage'], servants)],
    [/^#\/wallet$/, guard(['wallet.manage'], walletPage)],
    [/^#\/support$/, guard(['support.handle'], supportInbox)],
    [/^#\/geo$/, guard(['geo.manage'], geo)],
    [/^#\/reports$/, guard(['reports.view'], reports)],
    [/^#\/users$/, guard(['users.manage'], users)],
    [/^#\/roles$/, guard(['roles.manage'], roles)],
    [/^#\/settings$/, guard(['settings.manage'], settings)],
    [/^#\/audit$/, guard(['audit.view'], audit)]
  ], guard(null, home));
})();

export { raw, num };
