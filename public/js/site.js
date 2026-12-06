// Public site: landing, marketplace, activity details, login, register, help.
import { html, mount, $, $$, api, icon, getMe, toast, toastError, withLoading, formData, showFieldErrors, empty, phoneInput } from './core.js';
import { renderMarket, renderActivity } from './market.js';
import { installRipple } from './celebrate.js';

const main = $('#main');
const path = location.pathname.replace(/\/+$/, '') || '/';
let settings = {};

function dashboardHref(u) {
  if (!u) return '/login';
  return u.role === 'servant' ? '/app' : u.role === 'secretary' ? '/desk' : '/admin';
}

async function header() {
  $('#year').textContent = new Date().getFullYear();
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('is-active', a.dataset.nav === path));
  addEventListener('scroll', () => $('#site-header').classList.toggle('is-scrolled', scrollY > 8), { passive: true });
  const me = await getMe().catch(() => null);
  const actions = me
    ? html`<a class="btn btn-primary btn-sm" href="${dashboardHref(me)}">${icon('user')} لوحتي</a>`
    : html`<a class="btn btn-ghost btn-sm" href="/login">دخول</a><a class="btn btn-primary btn-sm" href="/register">حساب خادم جديد</a>`;
  mount('#auth-actions', actions);
  return me;
}

/* ───────────── landing ───────────── */
async function landing(me) {
  // Public home: no internal details (no activities, prices or payments) – just a welcome and the two entry points.
  const cta = me
    ? html`<a class="btn btn-primary btn-lg" href="${dashboardHref(me)}">${icon('user')} الدخول إلى لوحتي</a>`
    : html`<a class="btn btn-primary btn-lg" href="/register">${icon('user')} أنشئ حسابك كخادم</a>
           <a class="btn btn-lg" href="/login">تسجيل الدخول</a>`;
  mount(main, html`
    <section class="hero hero-home"><div class="container hero-grid">
      <div>
        <span class="eyebrow">${icon('sparkle')} ${settings.festivalName || 'مهرجان الكرازة الإعدادي'} ${settings.festivalYear || ''}</span>
        <h1>خدمتك <em>تصنع فرقاً</em> في حياة مخدوميك</h1>
        <p class="lead">انضم إلى خدام المرحلة الإعدادية بالإسكندرية، وشارك مخدوميك فرحة المهرجان: مواهب تنمو، ومسابقات تبني، ومحبة تجمعنا معاً.</p>
        <blockquote class="verse">«وَكُلُّ مَا فَعَلْتُمْ، فَاعْمَلُوا مِنَ الْقَلْبِ، كَمَا لِلرَّبِّ»<cite>كولوسي 3: 23</cite></blockquote>
        <div class="row" style="margin-top:22px">${cta}</div>
        <div class="row small muted" style="margin-top:18px;gap:18px">
          <span class="row" style="gap:6px">${icon('check')} حسابك يتفعّل فوراً</span>
          <span class="row" style="gap:6px">${icon('users')} مكان لكل خادم وخادمة</span>
          <span class="row" style="gap:6px">${icon('chat')} فريق خدمة يساندك</span>
        </div>
      </div>
      <div class="hero-visual" aria-hidden="true">
        <div class="orb"></div><div class="beam"></div><img src="/img/mark.svg" alt="">
        <div class="float-card" style="top:12%;inset-inline-start:0">${icon('star')} مواهب تنمو</div>
        <div class="float-card" style="bottom:14%;inset-inline-end:2%;animation-delay:-2s">${icon('sparkle')} خدمة بفرح</div>
      </div>
    </div></section>`);
}

/* ───────────── auth ───────────── */
function safeNext() {
  const n = new URLSearchParams(location.search).get('next') || '';
  return /^\/(?!\/)[\w\-/#?=&%.]*$/.test(n) ? n : '';
}

function login(me) {
  if (me) { location.replace(safeNext() || dashboardHref(me)); return; }
  mount(main, html`<div class="auth-wrap"><div class="card auth-card"><div class="card-pad">
    <div style="text-align:center;margin-bottom:22px"><img src="/img/mark.svg" alt="" width="58" height="58" style="margin:0 auto 10px">
      <h1 style="font-size:1.6rem">أهلاً بعودتك</h1><p class="muted" style="margin:0">ادخل ببريدك الإلكتروني وكلمة المرور</p></div>
    <form id="login-form" class="stack" novalidate>
      <div class="field"><label for="identifier">البريد الإلكتروني</label><input class="input" id="identifier" name="identifier" type="text" dir="ltr" inputmode="email" autocomplete="username" autocapitalize="off" spellcheck="false" required placeholder="name@gmail.com"></div>
      <div class="field"><label for="password">كلمة المرور</label><input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
      <div class="field" id="otp-field" hidden><label for="otp">رمز التحقق (من تطبيق المصادقة)</label><input class="input num" id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" style="letter-spacing:.3em;text-align:center;font-size:1.2rem"></div>
      <div class="panel-note danger" id="login-err" hidden></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">دخول</button>
    </form>
    <hr class="divider"><p class="small muted" style="text-align:center;margin:0">خادم جديد؟ <a href="/register">أنشئ حسابك الآن</a> — يتفعّل فوراً بدون موافقة.</p>
  </div></div></div>`);
  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = e.submitter || $('#login-form button');
    withLoading(btn, async () => {
      $('#login-err').hidden = true;
      try {
        const r = await api.post('/api/auth/login', formData(e.target));
        // honor ?next= only when it points inside the area this account belongs to
        const next = safeNext();
        const area = r.redirect === '/app' ? /^\/app/ : /^\/(admin|desk)/;
        location.replace(next && area.test(next) ? next : r.redirect);
      } catch (err) {
        if (err.data && (err.data.code === 'MFA_REQUIRED' || err.data.code === 'MFA_INVALID')) {
          $('#otp-field').hidden = false;
          $('#otp').focus();
          if (err.data.code === 'MFA_REQUIRED') return;
        }
        $('#login-err').hidden = false;
        $('#login-err').textContent = err.message;
      }
    });
  });
}

async function register(me) {
  if (me) { location.replace(dashboardHref(me)); return; }
  mount(main, html`<div class="auth-wrap"><div class="card auth-card" style="width:min(680px,100%)"><div class="card-pad">
    <div style="margin-bottom:22px"><span class="eyebrow">${icon('shield')} تفعيل فوري بدون موافقة</span>
      <h1 style="font-size:1.7rem">حساب خادم جديد</h1><p class="muted" style="margin:0">بعد التسجيل تقدر تشتري الأنشطة لمخدوميك مباشرة.</p></div>
    <form id="reg-form" class="form-grid" novalidate>
      <div class="field span-all"><label for="fullName">الاسم ثلاثي</label><input class="input" id="fullName" name="fullName" autocomplete="name" required placeholder="مثال: مينا جرجس عبد المسيح"><span class="hint">ثلاثة أسماء فقط: اسمك واسم الأب واسم الجد</span><span class="error-text"></span></div>
      <div class="field"><label for="email">البريد الإلكتروني</label><input class="input" id="email" name="email" type="email" dir="ltr" autocomplete="email" autocapitalize="off" spellcheck="false" required placeholder="name@gmail.com"><span class="hint">ستدخل به على حسابك</span><span class="error-text"></span></div>
      <div class="field"><label for="phone">رقم الموبايل</label>${phoneInput({ required: true })}<span class="hint">اكتب الرقم بعد <bdi dir="ltr">+20</bdi> بدون الصفر الأول (مثال: <bdi dir="ltr">1012345678</bdi>)</span><span class="error-text"></span></div>
      <div class="field"><span class="label">النوع</span>
        <div class="segmented" role="radiogroup"><label><input type="radio" name="gender" value="male"><span>خادم</span></label><label><input type="radio" name="gender" value="female"><span>خادمة</span></label></div>
        <input type="hidden" name="gender_ph"><span class="error-text" data-for="gender"></span></div>
      <div class="field span-all"><span class="label">الصف الذي تخدمه</span>
        <div class="segmented" role="radiogroup" id="grade-seg"><label><input type="radio" name="grade" value="1"><span>أولى إعدادي</span></label><label><input type="radio" name="grade" value="2"><span>ثانية إعدادي</span></label><label><input type="radio" name="grade" value="3"><span>ثالثة إعدادي</span></label></div>
        <span class="hint">لكل كنيسة خادم واحد وخادمة واحدة لكل صف.</span><span class="error-text" data-for="grade"></span></div>
      <div class="field"><label for="district">المنطقة</label><select class="input" id="district" name="district" required><option value="">جاري التحميل…</option></select><span class="error-text"></span></div>
      <div class="field"><label for="church">الكنيسة</label><select class="input" id="church" name="church" required disabled><option value="">اختر المنطقة أولاً</option></select><span class="error-text"></span></div>
      <div class="field"><label for="password">كلمة المرور</label><input class="input" id="password" name="password" type="password" autocomplete="new-password" required><span class="hint">8 أحرف على الأقل تحتوي حروفاً وأرقاماً</span><span class="error-text"></span></div>
      <div class="field"><label for="confirmPassword">تأكيد كلمة المرور</label><input class="input" id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required><span class="error-text"></span></div>
      <div class="span-all"><div class="panel-note danger" id="reg-err" hidden></div></div>
      <div class="span-all"><button class="btn btn-primary btn-lg btn-block" type="submit">إنشاء الحساب والدخول</button></div>
    </form>
    <hr class="divider"><p class="small muted" style="text-align:center;margin:0">لديك حساب؟ <a href="/login">سجّل الدخول</a></p>
  </div></div></div>`);

  const dSel = $('#district');
  const cSel = $('#church');
  try {
    const districts = await api.get('/api/public/districts');
    dSel.innerHTML = html`<option value="">اختر المنطقة</option>${districts.map((d) => html`<option value="${d._id}">${d.name}</option>`)}`.s;
  } catch (e) { toastError(e); }
  // a church is unavailable when its place for the chosen gender + school year is taken
  let churches = [];
  const YEAR = { 1: 'أولى', 2: 'ثانية', 3: 'ثالثة' };
  const pick = (n) => ($('#reg-form').querySelector(`[name=${n}]:checked`) || {}).value;
  const renderChurches = () => {
    const g = pick('gender');
    const y = Number(pick('grade'));
    const keep = cSel.value;
    const isFull = (c) => (g && y ? !c.free[g].includes(y) : g ? c.full[g] : false);
    const open = churches.filter((c) => !isFull(c));
    cSel.innerHTML = html`<option value="">${!churches.length ? 'لا توجد كنائس مفعّلة بهذه المنطقة' : open.length ? 'اختر الكنيسة' : 'كل الكنائس مكتملة لهذا الاختيار'}</option>
      ${churches.map((c) => {
        const full = isFull(c);
        const why = g && y ? `يوجد ${g === 'male' ? 'خادم' : 'خادمة'} لصف ${YEAR[y]}` : `مكتملة (${g === 'male' ? 'خدام' : 'خادمات'})`;
        return html`<option value="${c._id}" ${full ? 'disabled' : ''} ${keep === String(c._id) && !full ? 'selected' : ''}>${c.name}${full ? ` — ${why}` : ''}</option>`;
      })}`.s;
    cSel.disabled = !churches.length;
    // also grey out years already taken in the selected church
    const ch = churches.find((c) => String(c._id) === cSel.value);
    $$('#grade-seg input').forEach((r) => {
      const taken = !!(ch && g && !ch.free[g].includes(Number(r.value)));
      r.closest('label').classList.toggle('is-taken', taken);
      r.closest('label').title = taken ? 'هذا الصف مأخوذ في الكنيسة المختارة' : '';
    });
  };
  dSel.addEventListener('change', async () => {
    cSel.disabled = true;
    cSel.innerHTML = '<option value="">جاري التحميل…</option>';
    if (!dSel.value) { churches = []; cSel.innerHTML = '<option value="">اختر المنطقة أولاً</option>'; return; }
    churches = await api.get(`/api/public/districts/${dSel.value}/churches`).catch(() => []);
    renderChurches();
  });
  $('#reg-form').addEventListener('change', (e) => { if (['gender', 'grade', 'church'].includes(e.target.name) && churches.length) renderChurches(); });

  $('#reg-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    withLoading(form.querySelector('button[type=submit]'), async () => {
      $('#reg-err').hidden = true;
      try {
        const data = formData(form);
        const r = await api.post('/api/auth/register', data);
        toast('تم إنشاء حسابك وتفعيله 🎉', 'success');
        location.replace(r.redirect || '/app');
      } catch (err) {
        const errors = err.data?.details || {};
        showFieldErrors(form, errors);
        if (errors.gender) form.querySelector('[data-for=gender]').textContent = errors.gender;
        if (errors.grade) form.querySelector('[data-for=grade]').textContent = errors.grade;
        $('#reg-err').hidden = false;
        $('#reg-err').textContent = err.message;
      }
    });
  });
}

/* ───────────── help ───────────── */
function help() {
  const faq = settings.faq || [];
  mount(main, html`<section class="section"><div class="container" style="max-width:860px">
    <span class="eyebrow">${icon('info')} المساعدة</span>
    <h1>الأسئلة الشائعة</h1>
    <p class="muted">إجابات سريعة عن الحساب والدفع وتسجيل المخدومين.</p>
    <div class="card card-pad faq">
      ${faq.length ? faq.map((f) => html`<details><summary>${f.q}</summary><p>${f.a}</p></details>`) : empty('لا توجد أسئلة بعد', '', 'info')}
    </div>
    <div class="band" style="margin-top:28px">
      <div><h2>تحتاج مساعدة مباشرة؟</h2>
        <p style="margin:0;color:#cfe6e4">سجّل الدخول واضغط زر الدعم في أسفل الشاشة للتحدث مع فريق خدمة الخدام. مواعيد الدعم: ${settings.supportHours || ''}</p></div>
      <a class="btn btn-accent btn-lg" href="/login?next=/app%23/support">${icon('chat')} افتح محادثة دعم</a>
    </div>
  </div></section>`);
}

/* ───────────── boot ───────────── */
installRipple();
(async () => {
  settings = await api.get('/api/public/settings').catch(() => ({}));
  const me = await header();
  const m = path.match(/^\/activity\/([a-f0-9]{24})$/);
  if (path === '/') landing(me);
  else if (path === '/market') {
    mount(main, html`<section class="section"><div class="container">
      <div class="page-title"><div><h1>أنشطة المهرجان</h1><p>${settings.marketplaceOpen === false ? 'المتجر مغلق حالياً – يمكنك التصفح فقط' : 'اختر النشاط ثم الفريق المناسب لمخدوميك'}</p></div></div>
      <div id="market"></div></div></section>`);
    renderMarket($('#market'), { href: (id) => `/activity/${id}` });
  } else if (m) {
    mount(main, html`<section class="section" style="padding-top:26px"><div class="container" id="act"></div></section>`);
    renderActivity($('#act'), m[1], { mode: me && me.role === 'servant' ? 'servant' : 'public', backHref: '/market',
      onAdd: async (teamId, quantity, btn) => withLoading(btn, async () => {
        try { await api.post('/api/me/cart/items', { teamId, quantity }); toast('تمت الإضافة إلى السلة', 'success'); location.href = '/app#/cart'; } catch (e) { toastError(e); }
      }) });
  } else if (path === '/login') login(me);
  else if (path === '/register') register(me);
  else if (path === '/help') help();
})();
