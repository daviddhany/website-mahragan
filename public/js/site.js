// Public site: landing, marketplace, activity details, login, register, help.
import { html, mount, $, api, icon, getMe, toast, toastError, withLoading, formData, showFieldErrors, empty } from './core.js';
import { renderMarket, renderActivity, activityCard } from './market.js';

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
  $('#menu-btn').innerHTML = icon('menu').s;
  $('#menu-btn').addEventListener('click', () => {
    const d = $('#drawer');
    d.hidden = !d.hidden;
    $('#menu-btn').setAttribute('aria-expanded', String(!d.hidden));
  });
  addEventListener('scroll', () => $('#site-header').classList.toggle('is-scrolled', scrollY > 8), { passive: true });
  const me = await getMe().catch(() => null);
  const actions = me
    ? html`<a class="btn btn-primary btn-sm" href="${dashboardHref(me)}">${icon('user')} لوحتي</a>`
    : html`<a class="btn btn-ghost btn-sm" href="/login">دخول</a><a class="btn btn-primary btn-sm" href="/register">حساب خادم جديد</a>`;
  mount('#auth-actions', actions);
  mount('#drawer-auth', actions);
  return me;
}

/* ───────────── landing ───────────── */
async function landing() {
  mount(main, html`
    <section class="hero"><div class="container hero-grid">
      <div>
        <span class="eyebrow">${icon('sparkle')} ${settings.festivalName || 'مهرجان الكرازة'} ${settings.festivalYear || ''}</span>
        <h1>اشترِ أنشطة المهرجان لمخدوميك، <em>وادفع مرة واحدة</em>، وسجّلهم في دقائق.</h1>
        <p class="lead">منصة واحدة لخدام المرحلة الإعدادية بالإسكندرية: تصفّح الأنشطة والفرق، أضفها للسلة، حوّل المبلغ بانستاباي، وبعد التأكيد سجّل أسماء المخدومين مباشرة.</p>
        <div class="row" style="margin-top:22px">
          <a class="btn btn-primary btn-lg" href="/register">ابدأ الآن – الحساب يتفعّل فوراً</a>
          <a class="btn btn-lg" href="/market">${icon('store')} تصفّح الأنشطة</a>
        </div>
        <div class="row small muted" style="margin-top:18px;gap:18px">
          <span class="row" style="gap:6px">${icon('check')} بدون انتظار موافقة</span>
          <span class="row" style="gap:6px">${icon('wallet')} تحويل واحد لكل الطلب</span>
          <span class="row" style="gap:6px">${icon('chat')} دعم مباشر</span>
        </div>
      </div>
      <div class="hero-visual" aria-hidden="true">
        <div class="orb"></div><div class="beam"></div><img src="/img/mark.svg" alt="">
        <div class="float-card" style="top:12%;inset-inline-start:0">${icon('check')} تم تأكيد الدفع</div>
        <div class="float-card" style="bottom:14%;inset-inline-end:2%;animation-delay:-2s">${icon('child')} 12 مخدوم مسجلين</div>
      </div>
    </div></section>

    <section class="section" style="padding-top:10px"><div class="container">
      <div class="section-head"><div><h2>كيف تعمل المنصة؟</h2><p>أربع خطوات بسيطة من التصفح حتى تسجيل المخدومين.</p></div></div>
      <div class="how">
        <div class="how-step"><h3>أنشئ حسابك</h3><p>سجّل بياناتك ومنطقتك وكنيستك، وحسابك يعمل فوراً بدون موافقة.</p></div>
        <div class="how-step"><h3>اختر الأنشطة والفرق</h3><p>أضف فرقاً من أنشطة مختلفة للسلة مع عدد المخدومين لكل فريق.</p></div>
        <div class="how-step"><h3>ادفع مرة واحدة</h3><p>تحويل انستاباي واحد بإجمالي الطلب وإثبات واحد تراجعه السكرتارية.</p></div>
        <div class="how-step"><h3>سجّل مخدوميك</h3><p>بعد تأكيد الدفع يُفتح تسجيل الأسماء لكل ما اشتريته في الطلب.</p></div>
      </div>
    </div></section>

    <section class="section"><div class="container">
      <div class="section-head"><div><h2>أنشطة المهرجان</h2><p>اختر من بين المسابقات الرياضية والروحية والفنية والثقافية.</p></div>
        <a class="btn" href="/market">كل الأنشطة ${icon('arrow')}</a></div>
      <div id="featured"><div class="loader"></div></div>
    </div></section>

    <section class="section"><div class="container">
      <div class="band">
        <div><h2>طلب واحد · دفعة واحدة · تأكيد واحد</h2>
          <p style="margin:0;color:#cfe6e4">مهما كان عدد الأنشطة والفرق في طلبك، تدفع إجمالي الطلب بتحويل واحد، وتأكيده يفتح التسجيل لكل العناصر.</p></div>
        <a class="btn btn-accent btn-lg" href="/register">أنشئ حسابك</a>
      </div>
    </div></section>`);
  try {
    const list = await api.get('/api/public/activities');
    mount('#featured', list.length
      ? html`<div class="activity-grid">${list.slice(0, 6).map((a) => activityCard(a, `/activity/${a._id}`))}</div>`
      : empty('لم تُنشر الأنشطة بعد', 'تابعنا قريباً', 'store'));
  } catch (e) { mount('#featured', empty('تعذّر تحميل الأنشطة', e.message, 'alert')); }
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
      <h1 style="font-size:1.6rem">أهلاً بعودتك</h1><p class="muted" style="margin:0">ادخل برقم موبايلك (أو البريد لحسابات الإدارة)</p></div>
    <form id="login-form" class="stack" novalidate>
      <div class="field"><label for="identifier">رقم الموبايل</label><input class="input" id="identifier" name="identifier" dir="ltr" inputmode="tel" autocomplete="username" required placeholder="01xxxxxxxxx"></div>
      <div class="field"><label for="password">كلمة المرور</label><input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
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
      <div class="field span-all"><label for="fullName">الاسم ثلاثي</label><input class="input" id="fullName" name="fullName" autocomplete="name" required placeholder="مثال: مينا جرجس عبد المسيح"><span class="error-text"></span></div>
      <div class="field"><label for="phone">رقم الموبايل</label><input class="input" id="phone" name="phone" dir="ltr" inputmode="tel" autocomplete="tel" required placeholder="01xxxxxxxxx"><span class="hint">سيكون هو اسم المستخدم للدخول</span><span class="error-text"></span></div>
      <div class="field"><span class="label">النوع</span>
        <div class="segmented" role="radiogroup"><label><input type="radio" name="gender" value="male"><span>خادم</span></label><label><input type="radio" name="gender" value="female"><span>خادمة</span></label></div>
        <input type="hidden" name="gender_ph"><span class="error-text" data-for="gender"></span></div>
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
  // churches are marked full per gender (limit of servants / servant-women per church)
  let churches = [];
  const genderNow = () => ($('#reg-form').querySelector('[name=gender]:checked') || {}).value;
  const renderChurches = () => {
    const g = genderNow();
    const keep = cSel.value;
    const open = churches.filter((c) => !g || !c.full[g]);
    cSel.innerHTML = html`<option value="">${!churches.length ? 'لا توجد كنائس مفعّلة بهذه المنطقة' : open.length ? 'اختر الكنيسة' : 'كل الكنائس مكتملة لهذا النوع'}</option>
      ${churches.map((c) => {
        const full = g && c.full[g];
        return html`<option value="${c._id}" ${full ? 'disabled' : ''} ${keep === String(c._id) && !full ? 'selected' : ''}>${c.name}${full ? ` — مكتملة (${g === 'male' ? 'خدام' : 'خادمات'})` : ''}</option>`;
      })}`.s;
    cSel.disabled = !churches.length;
  };
  dSel.addEventListener('change', async () => {
    cSel.disabled = true;
    cSel.innerHTML = '<option value="">جاري التحميل…</option>';
    if (!dSel.value) { churches = []; cSel.innerHTML = '<option value="">اختر المنطقة أولاً</option>'; return; }
    churches = await api.get(`/api/public/districts/${dSel.value}/churches`).catch(() => []);
    renderChurches();
  });
  $('#reg-form').addEventListener('change', (e) => { if (e.target.name === 'gender' && churches.length) renderChurches(); });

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
(async () => {
  settings = await api.get('/api/public/settings').catch(() => ({}));
  const me = await header();
  const m = path.match(/^\/activity\/([a-f0-9]{24})$/);
  if (path === '/') landing();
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
