// Print-ready report of participating teams → the browser's "Save as PDF".
// Arabic shaping/RTL is rendered by the browser itself, so the PDF text is correct and selectable.
// Uses the same authorized admin API (/api/admin/squads); the server enforces permissions.
import { html, mount, $, api, qs, GENDER, toastError } from './core.js';

const params = new URLSearchParams(location.search);
const filters = {};
['q', 'activity', 'district', 'church', 'empty'].forEach((k) => { if (params.get(k)) filters[k] = params.get(k); });

async function loadAll() {
  const items = [];
  for (let page = 1; page < 100; page++) {
    const r = await api.get(`/api/admin/squads${qs({ ...filters, page, limit: 200 })}`);
    items.push(...r.items);
    if (items.length >= r.total || !r.items.length) break;
  }
  return items;
}

function render(items, { onePerPage, phones }) {
  const stamp = new Date().toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'long', timeStyle: 'short' });
  const members = items.reduce((s, t) => s + t.members.length, 0);
  const scope = [
    filters.q && `بحث: ${filters.q}`,
    filters.activity && items[0] && `النشاط: ${items[0].activity?.name || ''}`,
    filters.church && items[0] && `الكنيسة: ${items[0].church?.name || ''}`,
    filters.district && items[0] && `المنطقة: ${items[0].district?.name || ''}`
  ].filter(Boolean).join(' · ');
  mount('#report', html`
    <header class="rp-head">
      <img src="/img/mark.svg" alt="" width="52" height="52">
      <div><h1>تقرير الفرق المشاركة</h1>
        <div class="rp-sub">مهرجان الكرازة الإعدادي – الإسكندرية · ${stamp}</div>
        ${scope ? html`<div class="rp-sub">${scope}</div>` : ''}</div>
      <div class="rp-totals"><b class="num">${items.length}</b> فريق · <b class="num">${members}</b> عضو</div>
    </header>
    <p class="rp-note">كود الفريق = كود الكنيسة + كود النشاط + رقم الفريق (مثال: E02FB01 = أول فريق كرة قدم لكنيسة E02).</p>
    ${items.length ? items.map((t) => {
      const max = t.activity?.squadSize?.max || '';
      return html`<section class="rp-team ${onePerPage ? 'page-break' : ''}">
        <div class="rp-team-head">
          <div class="rp-code">${t.code}</div>
          <div class="rp-meta">
            <b>${t.activity?.name || ''}</b> · ${t.team?.name || ''}
            <div>${t.church?.name || ''}${t.district?.name ? ` · ${t.district.name}` : ''}</div>
            <div>الخادم: ${t.servant?.fullName || ''} <span class="num">${t.servant?.servantCode || ''}</span>${phones && t.servant?.phone ? html` · <span class="num">${t.servant.phone}</span>` : ''}</div>
          </div>
          <div class="rp-count"><b class="num">${t.members.length}</b>${max ? html`<span> / <span class="num">${max}</span></span>` : ''}<small>عضو</small></div>
        </div>
        ${t.members.length ? html`<table class="rp-table"><thead><tr><th style="width:42px">م</th><th>اسم المخدوم</th><th style="width:80px">النوع</th>${phones ? html`<th style="width:140px">الموبايل</th>` : ''}<th style="width:120px">التوقيع / ملاحظات</th></tr></thead>
          <tbody>${t.members.map((c, i) => html`<tr><td class="num">${i + 1}</td><td>${c?.fullName || ''}</td><td>${GENDER[c?.gender] || ''}</td>${phones ? html`<td class="num">${c?.phone || ''}</td>` : ''}<td></td></tr>`)}</tbody></table>`
          : html`<div class="rp-empty">لا يوجد أعضاء مسجلين في هذا الفريق بعد</div>`}
      </section>`;
    }) : html`<div class="rp-empty">لا توجد فرق مطابقة</div>`}
    <footer class="rp-foot">تقرير صادر من منصة مهرجان الكرازة الإعدادي – للاستخدام الداخلي</footer>`);
}

(async () => {
  api.onUnauthorized = () => { location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`; };
  let items;
  try { items = await loadAll(); } catch (e) {
    $('#pt-status').textContent = e.message;
    return toastError(e);
  }
  const opts = () => ({ onePerPage: $('#pt-one').checked, phones: $('#pt-phones').checked });
  if (params.get('onePerPage') === '1') $('#pt-one').checked = true;
  render(items, opts());
  $('#pt-one').addEventListener('change', () => render(items, opts()));
  $('#pt-phones').addEventListener('change', () => render(items, opts()));
  $('#pt-status').textContent = `${items.length} فريق جاهز. اختر «حفظ كـ PDF» من نافذة الطباعة.`;
  const btn = $('#pt-print');
  btn.disabled = false;
  btn.addEventListener('click', () => window.print());
  if (params.get('auto') === '1') setTimeout(() => window.print(), 400);
})();
