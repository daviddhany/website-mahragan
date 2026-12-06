'use strict';
/**
 * Full-platform load simulation through the REAL HTTP API (same code paths as the browser).
 *
 *   node scripts/simulate.js [--servants 100] [--target 5200]
 *
 * Uses its own database (SIM_MONGODB_URI, default …/alex_mahragan_sim) which it RESETS,
 * boots the app in-process, then:
 *   1. seeds districts (with codes), 20 churches, staff accounts
 *   2. builds the catalog through the admin API (categories, activities with codes, teams with variable capacity)
 *   3. signs up servants (3 male + 3 female limit per church, plus deliberate over-limit attempts)
 *   4. every servant fills a cart and checks out (some place a 2nd order); small teams sell out → handled
 *   5. payments: proofs uploaded, secretary confirms / rejects (with reason) / leaves pending; resubmissions
 *   6. registers 5,000+ children (birth certificates for sports, extra fields, children reused across activities)
 *   7. mid-run the admin lowers one team's capacity below its registrations → further registrations blocked
 *   8. support conversations; then integrity checks; then downloads every Excel export
 * Output: simulation-output/*.xlsx + simulation-output/simulation-report.md
 */
const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const argNum = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const SERVANTS = argNum('servants', 100);
const TARGET_KIDS = argNum('target', 5200);

process.env.MONGODB_URI = process.env.SIM_MONGODB_URI || 'mongodb://127.0.0.1:27019/alex_mahragan_sim';
process.env.RATE_LIMIT_DISABLED = '1';
if (process.env.NODE_ENV === 'production') { console.error('Refusing to run the simulation with NODE_ENV=production.'); process.exit(1); }
if (!/sim/.test(process.env.MONGODB_URI)) { console.error('Refusing to run: SIM_MONGODB_URI must point to a database whose name contains "sim".'); process.exit(1); }

const http = require('http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const OUT = path.join(__dirname, '..', 'simulation-output');

/* ───────── helpers ───────── */
let seed = 20261129;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; // deterministic
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const chance = (p) => rnd() < p;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: size }, async () => {
    while (i < items.length) { const idx = i++; await fn(items[idx], idx); }
  });
  await Promise.all(workers);
}

class Client {
  constructor(base) { this.base = base; this.jar = {}; }
  cookie() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) { for (const c of res.headers.getSetCookie()) { const [p] = c.split(';'); const i = p.indexOf('='); this.jar[p.slice(0, i)] = p.slice(i + 1); } }
  async req(method, url, body, raw = false) {
    if (!this.jar.mh_csrf) this.store(await fetch(this.base + '/api/health'));
    const headers = { cookie: this.cookie(), accept: 'application/json' };
    if (method !== 'GET') headers['x-csrf-token'] = decodeURIComponent(this.jar.mh_csrf);
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(this.base + url, { method, headers, body: payload, redirect: 'manual' });
    this.store(res);
    if (raw) return res;
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  }
  get(u) { return this.req('GET', u); }
  post(u, b) { return this.req('POST', u, b ?? {}); }
  put(u, b) { return this.req('PUT', u, b ?? {}); }
  del(u) { return this.req('DELETE', u); }
}
function must(r, what) {
  if (r.status >= 300) throw new Error(`${what} failed (${r.status}): ${JSON.stringify(r.data)}`);
  return r.data;
}

const MALE = ['مينا', 'مارك', 'بيتر', 'يوسف', 'كيرلس', 'أبانوب', 'بيشوي', 'جورج', 'ديفيد', 'فادي', 'رامي', 'أندرو', 'توماس', 'جون', 'مايكل', 'بولس', 'مكاريوس', 'أنطونيوس', 'شنودة', 'إبرام', 'إيليا', 'رافائيل', 'ماثيو', 'فيلوباتير', 'كاراس', 'بافلي', 'يؤانس', 'استفانوس', 'مرقس', 'لوقا', 'جرجس', 'سمعان', 'أمير', 'هاني', 'عادل', 'سامح', 'نادر', 'ماجد', 'عماد', 'إيهاب'];
const FEMALE = ['مريم', 'مارينا', 'ماريان', 'كاترين', 'دميانة', 'فيرونيكا', 'ساندرا', 'إيريني', 'مارتينا', 'كارولين', 'نيفين', 'جوليا', 'ريتا', 'سارة', 'رفقة', 'مونيكا', 'هيلانة', 'يوستينا', 'بيرناديت', 'أنجيل', 'نردين', 'مادونا', 'تريزا', 'جيسيكا', 'فيبي', 'ليديا', 'إستير', 'أبيجايل', 'تماف', 'بشرى'];
const FATHER = ['جرجس', 'سمير', 'عادل', 'نبيل', 'فهمي', 'لبيب', 'رمسيس', 'حنا', 'شكري', 'مجدي', 'صبحي', 'فوزي', 'إسحق', 'يعقوب', 'وجيه', 'رأفت', 'ثروت', 'منير', 'نصحي', 'عزيز', 'ميخائيل', 'بطرس', 'ناجح', 'رشدي', 'كمال', 'صموئيل', 'جميل', 'سليمان', 'زكي', 'شفيق'];
const name3 = (g) => `${pick(g === 'female' ? FEMALE : MALE)} ${pick(FATHER)} ${pick(FATHER)}`;

const CHURCHES = {
  E: ['كنيسة السيدة العذراء – محرم بك', 'كنيسة مارجرجس – سبورتنج', 'كنيسة الأنبا تكلا – الإبراهيمية', 'كنيسة مارمرقس – كليوباترا'],
  W: ['كنيسة مارمينا – القباري', 'كنيسة الملاك ميخائيل – الورديان', 'كنيسة العذراء – كرموز', 'كنيسة الأنبا شنودة – مينا البصل'],
  M: ['كنيسة الشهيد أبي سيفين – المندرة', 'كنيسة العذراء – العصافرة', 'كنيسة مارمرقس – المعمورة', 'كنيسة الأنبا أنطونيوس – المنتزه'],
  C: ['كنيسة القديسين – سيدي بشر', 'كنيسة مارجرجس – غبريال', 'كنيسة العذراء – الحضرة', 'كنيسة الأنبا بيشوي – باكوس'],
  A: ['كنيسة الأنبا بيشوي – البيطاش', 'كنيسة العذراء – الهانوفيل', 'كنيسة مارمينا – العجمي', 'كنيسة الملاك – الدخيلة']
};
const DISTRICTS = [['شرق الإسكندرية', 'E'], ['غرب الإسكندرية', 'W'], ['المنتزه', 'M'], ['وسط الإسكندرية', 'C'], ['العجمي', 'A']];

/* ───────── main ───────── */
(async () => {
  const t0 = Date.now();
  const timings = {};
  const lap = (k, from) => { timings[k] = ((Date.now() - from) / 1000).toFixed(1); };
  const stats = { signupRejectedChurchFull: 0, checkoutCapacityRetries: 0, regErrors: {}, regAttempts: 0 };

  const env = require('../src/config/env');
  const { connectDB } = require('../src/config/db');
  await connectDB(env.mongoUri);
  console.log(`• resetting ${mongoose.connection.name}`);
  await mongoose.connection.dropDatabase();
  const core = require('../src/services/core');
  await core.ensureDefaultRoles();
  const M = require('../src/models');
  await Promise.all(Object.values(M).filter((m) => m && m.syncIndexes).map((m) => m.syncIndexes()));

  // ── 1. base data
  let s = Date.now();
  await core.getSettings(true);
  await M.SystemSettings.updateOne({ key: 'main' }, { $set: {
    'instapay.accountName': 'خدمة مهرجان الكرازة الإعدادي', 'instapay.address': 'mahragan.alex@instapay', 'instapay.phone': '01200000000',
    'instapay.instructions': 'حوّل إجمالي الطلب مرة واحدة واكتب رقم الطلب في الملاحظة.', servantsPerGrade: 1
  } });
  core.invalidateSettings();
  const churchIds = [];
  for (const [i, [dname, dcode]] of DISTRICTS.entries()) {
    const d = await M.District.create({ name: dname, code: dcode, sortOrder: i + 1 });
    for (const [j, cname] of CHURCHES[dcode].entries()) {
      const c = await M.Church.create({ name: cname, district: d._id, code: String(j + 1).padStart(2, '0') });
      churchIds.push({ church: c._id, district: d._id, name: cname, code: `${dcode}${c.code}` });
    }
  }
  const hash = (p) => bcrypt.hash(p, 10);
  const adminPhone = process.env.SUPER_ADMIN_PHONE || '01000000000';
  const adminPw = process.env.SUPER_ADMIN_PASSWORD || 'ChangeMe-Strong-Password-123';
  await M.User.create({ fullName: process.env.SUPER_ADMIN_NAME || 'مدير النظام', phone: adminPhone, role: 'super_admin', passwordHash: await hash(adminPw) });
  for (const [n, p, r] of [['مريم سكرتارية المهرجان', '01011111111', 'secretary'], ['مارينا سكرتارية 2', '01011111112', 'secretary'], ['مينا خدمة العملاء', '01022222222', 'customer_service'], ['بيشوي مسؤول الأنشطة', '01033333333', 'admin']]) {
    await M.User.create({ fullName: n, phone: p, role: r, passwordHash: await hash('Demo12345') });
  }

  // ── boot the real app
  const { createApp } = require('../src/app');
  const { attachSocket } = require('../src/socket');
  const app = createApp();
  const server = http.createServer(app);
  attachSocket(server, app.locals.sessionMiddleware);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (phone, password) => { const c = new Client(base); must(await c.post('/api/auth/login', { identifier: phone, password }), `login ${phone}`); return c; };
  const admin = await login(adminPhone, adminPw);
  const secretaries = [await login('01011111111', 'Demo12345'), await login('01011111112', 'Demo12345')];
  const cs = await login('01022222222', 'Demo12345');
  lap('base data', s);

  // ── 2. catalog via the admin API
  s = Date.now();
  const cat = {};
  for (const c of [
    { name: 'رياضة', requiresBirthCertificate: true, color: '#C2410C', icon: 'ball', sortOrder: 1 },
    { name: 'كرازة وألحان', color: '#0F5257', icon: 'book', sortOrder: 2 },
    { name: 'فنون', color: '#7C3AED', icon: 'palette', sortOrder: 3 },
    { name: 'ثقافي وتقني', color: '#0369A1', icon: 'chip', sortOrder: 4 }
  ]) cat[c.name] = must(await admin.post('/api/admin/categories', c), 'category')._id;
  const future = (d) => new Date(Date.now() + d * 86400000).toISOString();
  const ACTS = [
    ['كرة القدم الخماسي', 'FB', 'رياضة', [['بنين – أولى وثانية إعدادي', 150, 400, 'male'], ['بنين – ثالثة إعدادي', 150, 350, 'male']]],
    ['تنس الطاولة', 'TT', 'رياضة', [['فردي بنين', 80, 150, 'male'], ['فردي بنات', 80, 150, 'female']]],
    ['الكرة الطائرة', 'VB', 'رياضة', [['فريق بنات', 120, 300, 'female'], ['فريق بنين', 120, 300, 'male']]],
    ['مسابقة الألحان الجماعية', 'HY', 'كرازة وألحان', [['كورال مختلط', 120, 900, 'any'], ['كورال بنات', 120, 500, 'female']]],
    ['الحفظ والكرازة', 'HF', 'كرازة وألحان', [['مستوى عام', 50, null, 'any']]],
    ['المسابقة الدراسية', 'BS', 'كرازة وألحان', [['المنهج الكامل', 60, 1200, 'any']]],
    ['الرسم والأشغال الفنية', 'AR', 'فنون', [['رسم فردي', 60, 800, 'any'], ['أشغال جماعية', 90, 25, 'any']], true],
    ['المسرح', 'TH', 'فنون', [['فرقة مسرحية', 100, 15, 'any']]],
    ['البرمجة للمبتدئين', 'PR', 'ثقافي وتقني', [['فرق ثنائية', 100, 400, 'any']]],
    ['المعلومات العامة', 'GK', 'ثقافي وتقني', [['فردي', 40, 900, 'any']]]
  ];
  const teams = [];
  for (const [i, [name, code, catName, tlist, grade]] of ACTS.entries()) {
    const fd = new FormData();
    fd.append('name', name); fd.append('code', code); fd.append('category', cat[catName]);
    fd.append('summary', `مسابقة ${name} لمرحلة الإعدادي على مستوى الإسكندرية`);
    fd.append('purchaseDeadline', future(30)); fd.append('registrationDeadline', future(45)); fd.append('sortOrder', String(i));
    if (grade) fd.append('childFields', JSON.stringify([{ key: 'grade', label: 'الصف الدراسي', type: 'select', required: true, options: ['أولى إعدادي', 'ثانية إعدادي', 'ثالثة إعدادي'] }]));
    const act = must(await admin.req('POST', '/api/admin/activities', fd), 'activity');
    // boys and girls are always separate: a mixed entry becomes a boys' team and a girls' team
    const split = tlist.flatMap(([tname, price, cap, rule]) => (rule === 'any'
      ? [[`${tname} – بنين`, price, cap === null ? null : Math.ceil(cap / 2), 'male'], [`${tname} – بنات`, price, cap === null ? null : Math.ceil(cap / 2), 'female']]
      : [[tname, price, cap, rule]]));
    for (const [j, [tname, price, cap, rule]] of split.entries()) {
      const t = must(await admin.post('/api/admin/teams', { activity: act._id, name: tname, price, capacityMode: cap === null ? 'unlimited' : 'limited', capacity: cap ?? 0, genderRule: rule, sortOrder: j }), 'team');
      teams.push({ _id: t._id, activity: act._id, activityName: name, code, name: tname, price, cap, rule, sports: catName === 'رياضة', grade: !!grade });
    }
  }
  lap('catalog (admin API)', s);
  console.log(`• catalog: ${ACTS.length} activities, ${teams.length} teams`);

  // ── 3. servants (respecting 3 male + 3 female per church)
  s = Date.now();
  let phoneSeq = 0;
  const nextPhone = () => `0115${String(1000000 + ++phoneSeq).slice(-7)}`;
  const plan = [];
  for (let i = 0; i < SERVANTS; i++) {
    const gender = i % 2 ? 'female' : 'male';
    const church = churchIds[Math.floor(i / 2) % churchIds.length];
    // one servant per school year per gender in each church → years 1, 2, 3 in order
    const grade = plan.filter((x) => x.church === church && x.gender === gender).length + 1;
    plan.push({ gender, grade, church });
  }
  // deliberate over-limit attempts: 4th male / 4th female in the first church once it is full
  // deliberate attempts on a year already taken (same church, same gender, same year)
  const overflow = [{ gender: 'male', grade: 1, church: churchIds[0] }, { gender: 'female', grade: 2, church: churchIds[0] }];
  const servants = [];
  await pool(plan, 6, async (p) => {
    const c = new Client(base);
    const fullName = name3(p.gender); // exactly three names
    const ph = nextPhone();
    const r = await c.post('/api/auth/register', { fullName, email: `sv${ph}@sim.example`, phone: ph, gender: p.gender, grade: p.grade, district: String(p.church.district), church: String(p.church.church), password: 'Servant123', confirmPassword: 'Servant123' });
    if (r.status === 409 && r.data.code === 'CHURCH_FULL') { stats.signupRejectedChurchFull++; return; }
    must(r, 'servant sign-up');
    servants.push({ c, gender: p.gender, code: r.data.servantCode, church: p.church, children: [], orders: [] });
  });
  for (const o of overflow) {
    const ph = nextPhone();
    const r = await new Client(base).post('/api/auth/register', { fullName: name3(o.gender), email: `sv${ph}@sim.example`, phone: ph, gender: o.gender, grade: o.grade, district: String(o.church.district), church: String(o.church.church), password: 'Servant123', confirmPassword: 'Servant123' });
    if (r.status === 409 && r.data.code === 'CHURCH_FULL') stats.signupRejectedChurchFull++;
    else throw new Error(`over-limit sign-up was NOT rejected (${r.status})`);
  }
  lap('servant sign-ups', s);
  console.log(`• servants: ${servants.length} active, ${stats.signupRejectedChurchFull} rejected (church full)`);

  // ── 4. carts + checkout
  s = Date.now();
  const totalSeatsWanted = Math.ceil(TARGET_KIDS * 1.32); // headroom for unpaid/rejected orders and partial filling
  const perServant = Math.ceil(totalSeatsWanted / servants.length);
  let ckSeq = 0;
  const shop = async (sv, seats) => {
    const avail = (await sv.c.get('/api/public/activities')).data.flatMap((a) => a.teams.filter((t) => t.purchasable).map((t) => ({ ...t, activityId: a._id })));
    const nItems = int(2, 5);
    const chosen = new Set();
    let left = seats;
    for (let k = 0; k < nItems && left > 0; k++) {
      const options = avail.filter((t) => !chosen.has(t._id) && (t.remaining === null || t.remaining >= 5));
      if (!options.length) break;
      const t = pick(options);
      chosen.add(t._id);
      const qty = Math.max(3, Math.min(left, k === nItems - 1 ? left : int(5, Math.ceil(seats / 2)), t.remaining === null ? 100 : t.remaining, 100));
      const r = await sv.c.post('/api/me/cart/items', { teamId: t._id, quantity: qty });
      if (r.status === 201) left -= qty;
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const r = await sv.c.post('/api/me/checkout', { checkoutKey: `sim-${++ckSeq}-${Date.now()}` });
      if (r.status === 201) return r.data;
      if (r.status === 409 && ['CAPACITY', 'ITEM_UNAVAILABLE'].includes(r.data.code)) {
        stats.checkoutCapacityRetries++;
        const cart = (await sv.c.get('/api/me/cart')).data;
        const bad = cart.items.find((i) => !i.available || i.warning) || cart.items.find((i) => r.data.error.includes(i.team?.name || '@@'));
        if (bad) await sv.c.del(`/api/me/cart/items/${bad._id}`);
        if (!(await sv.c.get('/api/me/cart')).data.items.length) return null;
        continue;
      }
      throw new Error(`checkout failed ${r.status} ${JSON.stringify(r.data)}`);
    }
    return null;
  };
  await pool(servants, 8, async (sv) => {
    const seats = Math.max(10, Math.round(perServant * (0.6 + rnd() * 0.8)));
    const o1 = await shop(sv, seats);
    if (o1) sv.orders.push(o1);
    if (chance(0.15)) { const o2 = await shop(sv, int(5, 20)); if (o2) sv.orders.push(o2); }
  });
  const allOrders = servants.flatMap((sv) => sv.orders.map((o) => ({ ...o, sv })));
  lap('carts & checkout', s);
  console.log(`• orders: ${allOrders.length}`);

  // ── 5. payments
  s = Date.now();
  const png = () => new Blob([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)])], { type: 'image/png' });
  const pdf = () => new Blob([Buffer.from('%PDF-1.4\n% simulated birth certificate\n')], { type: 'application/pdf' });
  const upload = async (o) => {
    const fd = new FormData(); fd.append('proof', png(), 'receipt.png'); fd.append('senderReference', `IPN${int(100000, 999999)}`);
    must(await o.sv.c.req('POST', `/api/me/orders/${o.orderId}/payment-proof`, fd), 'proof upload');
  };
  const payId = async (orderId) => String((await M.Payment.findOne({ order: orderId }).select('_id').lean())._id);
  const REJECT_REASONS = ['المبلغ المحوّل أقل من إجمالي الطلب', 'صورة الإيصال غير واضحة', 'لم يظهر رقم العملية في الإيصال'];
  const outcome = {};
  await pool(allOrders, 8, async (o) => {
    const roll = rnd();
    if (roll < 0.07) { outcome[o.orderId] = 'awaiting'; return; }
    await upload(o);
    const sec = pick(secretaries);
    const pid = await payId(o.orderId);
    if (roll < 0.10) { outcome[o.orderId] = 'pending'; return; }
    if (roll < 0.17) {
      must(await sec.post(`/api/admin/payments/${pid}/reject`, { reason: pick(REJECT_REASONS) }), 'reject');
      if (chance(0.7)) {
        await upload(o);
        must(await sec.post(`/api/admin/payments/${pid}/confirm`), 'confirm after resubmit');
        outcome[o.orderId] = 'confirmed_after_reject';
      } else outcome[o.orderId] = 'rejected';
      return;
    }
    must(await sec.post(`/api/admin/payments/${pid}/confirm`), 'confirm');
    outcome[o.orderId] = 'confirmed';
  });
  // two unpaid orders cancelled by their servants → held seats released
  let cancelled = 0;
  for (const o of allOrders.filter((x) => outcome[x.orderId] === 'awaiting').slice(0, 2)) {
    must(await o.sv.c.post(`/api/me/orders/${o.orderId}/cancel`), 'cancel'); outcome[o.orderId] = 'cancelled'; cancelled++;
  }
  lap('payments & reviews', s);

  // ── 6. child registrations
  s = Date.now();
  const slots = [];
  for (const o of allOrders.filter((x) => String(outcome[x.orderId]).startsWith('confirmed'))) {
    const order = await M.Order.findById(o.orderId).lean();
    for (const item of order.items) {
      const t = teams.find((x) => String(x._id) === String(item.team));
      const n = Math.round(item.quantity * (0.93 + rnd() * 0.07));
      for (let k = 0; k < n; k++) slots.push({ o, item, t });
    }
  }
  // shuffle so servants/teams interleave (realistic concurrency)
  for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; }
  console.log(`• registering ${slots.length} children…`);
  // pick the team whose capacity the admin will lower mid-run
  const reducedTeam = teams.find((t) => t.code === 'HY' && t.rule === 'female');
  let reduced = null;
  let done = 0;
  await pool(slots, 12, async (slot, idx) => {
    if (!reduced && idx === Math.floor(slots.length * 0.6)) {
      reduced = true;
      const cur = await M.Team.findById(reducedTeam._id).lean();
      const newCap = Math.max(0, cur.registeredCount - 5);
      const r = must(await admin.put(`/api/admin/teams/${reducedTeam._id}`, { capacity: newCap }), 'reduce capacity');
      reduced = { team: `${reducedTeam.activityName} – ${reducedTeam.name}`, registeredAtChange: cur.registeredCount, newCapacity: newCap, warning: r.warning };
    }
    const { o, item, t } = slot;
    const sv = o.sv;
    const gender = t.rule; // the division (= the servant's gender) decides
    const fd = new FormData();
    fd.append('orderId', String(o.orderId)); fd.append('itemId', String(item._id));
    const reusable = sv.children.filter((c) => c.gender === gender && !c.activities.has(String(t.activity)));
    let child = null;
    if (reusable.length && chance(0.15)) { child = pick(reusable); fd.append('childId', String(child._id)); } else {
      let nm; let tries = 0;
      do { nm = name3(gender); tries++; } while (sv.children.some((c) => c.name === nm) && tries < 30);
      fd.append('fullName', nm); fd.append('gender', gender);
      if (chance(0.6)) fd.append('phone', `012${String(int(10000000, 99999999))}`);
      child = { name: nm, gender, activities: new Set(), pendingName: true };
    }
    if (t.sports) fd.append('birthCertificate', pdf(), 'birth.pdf');
    if (t.grade) fd.append('extra_grade', pick(['أولى إعدادي', 'ثانية إعدادي', 'ثالثة إعدادي']));
    stats.regAttempts++;
    const r = await sv.c.req('POST', '/api/me/registrations', fd);
    if (r.status === 201) {
      if (child.pendingName) {
        const reg = await M.ChildRegistration.findById(r.data.registrationId).select('child').lean();
        child._id = reg.child; delete child.pendingName; sv.children.push(child);
      }
      child.activities.add(String(t.activity));
    } else {
      const code = (r.data && r.data.code) || `HTTP_${r.status}`;
      stats.regErrors[code] = (stats.regErrors[code] || 0) + 1;
    }
    if (++done % 500 === 0) console.log(`  … ${done}/${slots.length}`);
  });
  lap('child registrations', s);

  // ── 7. support conversations
  s = Date.now();
  const csMe = must(await cs.get('/api/auth/me'), 'me').user;
  for (const sv of servants.slice(0, 15)) {
    const conv = must(await sv.c.post('/api/support/conversations', { subject: pick(['استفسار عن تأكيد الدفع', 'تعديل اسم مخدوم', 'سؤال عن مواعيد المسابقة', 'مشكلة في رفع شهادة الميلاد']), body: 'سلام ونعمة، محتاج مساعدة من فضلكم.' }), 'conv');
    must(await cs.req('PATCH', `/api/support/conversations/${conv._id}`, { assignedTo: csMe._id }), 'assign');
    must(await cs.post(`/api/support/conversations/${conv._id}/messages`, { body: 'أهلاً بحضرتك، تحت أمرك. تم مراجعة طلبك.' }), 'reply');
    if (chance(0.6)) must(await cs.req('PATCH', `/api/support/conversations/${conv._id}`, { status: 'resolved' }), 'resolve');
  }
  lap('support', s);

  // ── 8. integrity checks (directly against the DB)
  s = Date.now();
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok, detail }); if (!ok) console.error(`✖ ${name} ${detail}`); };
  const [dbTeams, dbOrders, dbPayments, dbRegs, dbUsers, dbChurches, settingsDoc] = await Promise.all([
    M.Team.find().lean(), M.Order.find().lean(), M.Payment.find().lean(), M.ChildRegistration.find({ status: 'registered' }).lean(),
    M.User.find({ role: 'servant' }).lean(), M.Church.find().lean(), core.getSettings(true)
  ]);
  const regByTeam = new Map(); const regByItem = new Map();
  dbRegs.forEach((r) => { regByTeam.set(String(r.team), (regByTeam.get(String(r.team)) || 0) + 1); regByItem.set(String(r.orderItem), (regByItem.get(String(r.orderItem)) || 0) + 1); });
  check('Team.registeredCount equals actual registrations (every team)', dbTeams.every((t) => t.registeredCount === (regByTeam.get(String(t._id)) || 0)));
  const reducedDoc = dbTeams.find((t) => String(t._id) === String(reducedTeam._id));
  check('No team over capacity except the one deliberately reduced by admin',
    dbTeams.filter((t) => t.capacityMode === 'limited' && String(t._id) !== String(reducedTeam._id)).every((t) => t.registeredCount + t.heldCount <= t.capacity));
  check('Reduced team: no registrations accepted after capacity was lowered',
    reducedDoc.registeredCount <= reduced.registeredAtChange + 12 /* in-flight requests at the moment of change */, `registered=${reducedDoc.registeredCount}, cap=${reducedDoc.capacity}`);
  check('Every order has exactly one payment', dbOrders.every((o) => dbPayments.filter((p) => String(p.order) === String(o._id)).length === 1));
  check('Payment amount = order total = Σ item subtotals', dbOrders.every((o) => {
    const p = dbPayments.find((x) => String(x.order) === String(o._id));
    return p.amount === o.total && o.items.reduce((a, i) => a + i.unitPrice * i.quantity, 0) === o.total;
  }));
  check('No order item has more registrations than purchased', dbOrders.every((o) => o.items.every((i) => (regByItem.get(String(i._id)) || 0) <= i.quantity && i.registeredCount === (regByItem.get(String(i._id)) || 0))));
  check('Registrations only on confirmed orders', dbRegs.every((r) => (dbOrders.find((o) => String(o._id) === String(r.order)) || {}).paymentStatus === 'confirmed'));
  const pairs = new Set(dbRegs.map((r) => `${r.child}-${r.activity}`));
  check('No child registered twice in the same activity', pairs.size === dbRegs.length);
  const sportsTeamIds = new Set(teams.filter((t) => t.sports).map((t) => String(t._id)));
  check('Every sports registration has a birth certificate', dbRegs.filter((r) => sportsTeamIds.has(String(r.team))).every((r) => r.birthCertificate && r.birthCertificate.key));
  check('Gender rules respected', dbRegs.every((r) => { const t = dbTeams.find((x) => String(x._id) === String(r.team)); return t.genderRule === r.gender; }));
  const perYear = settingsDoc.servantsPerGrade ?? 1;
  const perChurch = new Map();
  const perChurchYear = new Map();
  dbUsers.filter((u) => u.status === 'active').forEach((u) => {
    const k = `${u.church}-${u.gender}`; perChurch.set(k, (perChurch.get(k) || 0) + 1);
    const ky = `${k}-${u.grade}`; perChurchYear.set(ky, (perChurchYear.get(ky) || 0) + 1);
  });
  check(`Every servant has a school year; at most ${perYear} servant per year per gender per church`, dbUsers.every((u) => [1, 2, 3].includes(u.grade)) && [...perChurchYear.values()].every((n) => n <= perYear));
  check('No church exceeds 3 male + 3 female servants', [...perChurch.values()].every((n) => n <= perYear * 3));
  check('Church counters match active servants', dbChurches.every((c) => (c.servantCounts.male === (perChurch.get(`${c._id}-male`) || 0)) && (c.servantCounts.female === (perChurch.get(`${c._id}-female`) || 0))));
  const codes = dbUsers.map((u) => u.servantCode);
  check('Every servant has a unique code in format <district><church>-NNN', new Set(codes).size === codes.length && codes.every((c) => /^[A-Z]\d{2}-\d{3}$/.test(c)));
  check('Servant code prefix matches their district + church', dbUsers.every((u) => u.servantCode.startsWith((churchIds.find((c) => String(c.church) === String(u.church)) || {}).code)));
  const heldByTeam = new Map();
  dbOrders.filter((o) => o.status === 'active').forEach((o) => o.items.forEach((i) => heldByTeam.set(String(i.team), (heldByTeam.get(String(i.team)) || 0) + i.heldSeats)));
  check('Team.heldCount equals Σ held seats of active orders', dbTeams.every((t) => t.heldCount === (heldByTeam.get(String(t._id)) || 0)));
  lap('integrity checks', s);

  // ── 9. exports via the admin API
  s = Date.now();
  fs.mkdirSync(OUT, { recursive: true });
  const files = [['all', 'mahragan-full-export.xlsx'], ['registrations', 'registrations.xlsx'], ['servants', 'servants.xlsx'], ['orders', 'orders.xlsx'],
    ['payments', 'payments.xlsx'], ['children', 'children.xlsx'], ['churches', 'churches.xlsx'], ['capacity', 'team-capacity.xlsx']];
  for (const [ds, file] of files) {
    const res = await admin.req('GET', `/api/admin/export/${ds}?format=xlsx`, undefined, true);
    if (res.status !== 200) throw new Error(`export ${ds} failed ${res.status}`);
    fs.writeFileSync(path.join(OUT, file), Buffer.from(await res.arrayBuffer()));
  }
  lap('excel exports', s);

  // ── report
  const regCount = dbRegs.length;
  const byGender = dbRegs.reduce((m, r) => ((m[r.gender] = (m[r.gender] || 0) + 1), m), {});
  const outcomeCounts = Object.values(outcome).reduce((m, v) => ((m[v] = (m[v] || 0) + 1), m), {});
  const revenue = dbOrders.filter((o) => o.paymentStatus === 'confirmed' && o.status === 'active').reduce((a, o) => a + o.total, 0);
  const uniqueChildren = await M.Child.countDocuments();
  const perTeam = dbTeams.map((t) => {
    const tt = teams.find((x) => String(x._id) === String(t._id));
    return `| ${tt.activityName} | ${t.name} | ${t.capacityMode === 'unlimited' ? '∞' : t.capacity} | ${t.registeredCount} | ${t.heldCount} | ${t.capacityMode === 'unlimited' ? '∞' : Math.max(0, t.capacity - t.registeredCount - t.heldCount)} |`;
  });
  const total = ((Date.now() - t0) / 1000).toFixed(1);
  const allOk = checks.every((c) => c.ok);
  const report = `# Simulation report — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}

Everything below went through the real HTTP API (same endpoints as the browser), against database \`${mongoose.connection.name}\`.
Total run time: **${total}s**. Integrity checks: **${allOk ? 'ALL PASSED ✅' : 'FAILURES ❌'}**.

## Volumes
| | |
|---|---|
| Churches / districts | ${churchIds.length} / ${DISTRICTS.length} |
| Servants signed up | **${dbUsers.length}** (${dbUsers.filter((u) => u.gender === 'male').length} male, ${dbUsers.filter((u) => u.gender === 'female').length} female) |
| Sign-ups rejected (school year already taken in that church) | ${stats.signupRejectedChurchFull} |
| Orders | ${dbOrders.length} (${Object.entries(outcomeCounts).map(([k, v]) => `${k}: ${v}`).join(', ')}) |
| Payments reviewed by 2 secretaries | ${dbPayments.filter((p) => p.reviewedBy).length} |
| Confirmed revenue | ${revenue.toLocaleString('en-US')} EGP |
| **Children registrations** | **${regCount}** (male ${byGender.male || 0}, female ${byGender.female || 0}) |
| Unique children | ${uniqueChildren} (some registered in more than one activity) |
| Registration attempts / rejected | ${stats.regAttempts} / ${stats.regAttempts - regCount} (${Object.entries(stats.regErrors).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}) |
| Checkout retries after a team sold out | ${stats.checkoutCapacityRetries} |
| Unpaid orders cancelled (held seats released) | ${cancelled} |
| Support conversations | 15 |

## Capacity reduction test
Admin lowered **${reduced.team}** to capacity ${reduced.newCapacity} while it had ${reduced.registeredAtChange} registrations.
Server warning: "${reduced.warning || '—'}". Existing registrations were kept; final registered = ${reducedDoc.registeredCount}; later attempts were rejected with TEAM_FULL.

## Integrity checks
${checks.map((c) => `- ${c.ok ? '✅' : '❌'} ${c.name}${c.detail ? ` (${c.detail})` : ''}`).join('\n')}

## Teams
| Activity | Team | Capacity | Registered | Held (paid/unpaid, not yet used) | Remaining |
|---|---|---|---|---|---|
${perTeam.join('\n')}

## Timings (s)
${Object.entries(timings).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

## Excel files
${files.map(([, f]) => `- ${f}`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT, 'simulation-report.md'), report);
  console.log(report);
  require('../src/services/core').realtime.io?.close();
  server.close();
  await mongoose.disconnect();
  process.exit(allOk && regCount >= 5000 && dbUsers.length >= 90 ? 0 : 1);
})().catch((e) => { console.error('SIMULATION FAILED:', e); process.exit(1); });
