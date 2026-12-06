'use strict';
/**
 * Idempotent seed.
 *   npm run seed       → roles, settings, the Alexandria districts and their Coptic Orthodox churches
 *                        (src/data/officialChurches.js), the first super admin (from .env)
 *   npm run seed:demo  → + demo categories, activities, teams and demo staff accounts
 */
const bcrypt = require('bcryptjs');
const env = require('../src/config/env');
const { connectDB } = require('../src/config/db');
const { ensureDefaultRoles, getSettings } = require('../src/services/core');
const { User, District, Church, ActivityCategory, Activity, Team, SystemSettings } = require('../src/models');

// districts (with codes) and their churches – all editable later from the admin (المناطق والكنائس)
const { SECTORS, OFFICIAL_CHURCHES, officialLabel } = require('../src/data/officialChurches');

async function upsertUser({ fullName, phone, email, role, password, mustChangePassword = false }) {
  const exists = await User.findOne({ phone });
  if (exists) return { user: exists, created: false };
  const user = await User.create({ fullName, phone, email: email || undefined, role, mustChangePassword, passwordHash: await bcrypt.hash(password, 12) });
  return { user, created: true };
}

async function seedBase() {
  await ensureDefaultRoles();
  await getSettings(true);
  // only inserts, never overwrites: admin edits (names, codes, limits, active flags) are kept on re-seed
  let added = 0;
  for (const [i, { name, code }] of SECTORS.entries()) {
    await District.updateOne({ name }, { $setOnInsert: { name, sortOrder: i + 1, isActive: true } }, { upsert: true });
    if (!(await District.exists({ code }))) await District.updateOne({ name, code: { $exists: false } }, { $set: { code } });
    const d = await District.findOne({ name });
    for (const row of OFFICIAL_CHURCHES[code]) {
      const label = officialLabel(row);
      const set = (await Church.exists({ district: d._id, code: row[0] })) ? {} : { code: row[0] };
      const r = await Church.updateOne({ district: d._id, name: label }, { $setOnInsert: { district: d._id, name: label, ...set } }, { upsert: true });
      added += r.upsertedCount;
    }
  }
  console.log(`✓ Districts and churches ready (${added} new churches)`);
  const phone = process.env.SUPER_ADMIN_PHONE || '01000000000';
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password || password.length < 8) throw new Error('Set SUPER_ADMIN_PASSWORD (≥ 8 chars) in .env before seeding.');
  // never create a super admin with the published example password or a weak one in production
  const KNOWN_DEFAULTS = ['ChangeMe-Strong-Password-123', 'Admin123456!', 'Admin123456'];
  if (env.isProduction && (KNOWN_DEFAULTS.includes(password) || password.length < 12 || !/[A-Za-z]/.test(password) || !/\d/.test(password))) {
    throw new Error('In production SUPER_ADMIN_PASSWORD must be ≥ 12 chars with letters and digits and must not be the example value.');
  }
  const { created } = await upsertUser({
    fullName: process.env.SUPER_ADMIN_NAME || 'مدير النظام', phone, email: process.env.SUPER_ADMIN_EMAIL, role: 'super_admin', password,
    mustChangePassword: env.isProduction // the seeded password is temporary on a live site
  });
  console.log(created ? `✓ Super admin created (login: ${phone})` : `• Super admin already exists (${phone})`);
}

async function seedDemo() {
  await SystemSettings.updateOne({ key: 'main' }, {
    $set: {
      'instapay.accountName': 'خدمة مهرجان الكرازة الإعدادي',
      'instapay.address': 'mahragan.alex@instapay',
      'instapay.phone': '01200000000',
      'instapay.instructions': 'حوّل المبلغ الإجمالي للطلب مرة واحدة، واكتب رقم الطلب في ملاحظة التحويل، ثم ارفع صورة إيصال التحويل.',
      faq: [
        { q: 'هل أحتاج موافقة على حسابي؟', a: 'لا، حسابك يتفعّل فوراً بعد التسجيل ويمكنك البدء مباشرة.' },
        { q: 'هل أدفع لكل نشاط على حدة؟', a: 'لا، كل الأنشطة والفرق في الطلب الواحد تُدفع بتحويل واحد وإثبات واحد.' },
        { q: 'متى أستطيع تسجيل المخدومين؟', a: 'بمجرد تأكيد السكرتارية لدفع الطلب، يُفتح التسجيل لكل العناصر المشتراة فيه.' },
        { q: 'ماذا لو رُفض إثبات الدفع؟', a: 'ستظهر لك أسباب الرفض ويمكنك رفع إثبات جديد لنفس الطلب.' }
      ]
    }
  });
  const cats = [
    { name: 'رياضة', description: 'مسابقات رياضية – تتطلب شهادة ميلاد', requiresBirthCertificate: true, color: '#C2410C', icon: 'ball', sortOrder: 1 },
    { name: 'كرازة وألحان', description: 'مسابقات الحفظ والألحان والكرازة', color: '#0F5257', icon: 'book', sortOrder: 2 },
    { name: 'فنون', description: 'رسم، أشغال، مسرح', color: '#7C3AED', icon: 'palette', sortOrder: 3 },
    { name: 'ثقافي وتقني', description: 'معلومات عامة وبرمجة وتصميم', color: '#0369A1', icon: 'chip', sortOrder: 4 }
  ];
  const catDocs = {};
  for (const c of cats) {
    await ActivityCategory.updateOne({ name: c.name }, { $setOnInsert: c }, { upsert: true });
    catDocs[c.name] = await ActivityCategory.findOne({ name: c.name });
  }
  const in30 = new Date(Date.now() + 30 * 86400000);
  const in45 = new Date(Date.now() + 45 * 86400000);
  const acts = [
    { name: 'كرة القدم الخماسي', code: 'FB', cat: 'رياضة', summary: 'دوري خماسي بين فرق الكنائس بنظام المجموعات', teams: [
      { name: 'فريق بنين – أولى وثانية إعدادي', price: 150, capacity: 20, genderRule: 'male' },
      { name: 'فريق بنين – ثالثة إعدادي', price: 150, capacity: 35, genderRule: 'male' }] },
    { name: 'تنس الطاولة', code: 'TT', cat: 'رياضة', summary: 'منافسات فردي وزوجي', teams: [
      { name: 'فردي بنات', price: 80, capacity: 12, genderRule: 'female' },
      { name: 'فردي بنين', price: 80, capacity: 12, genderRule: 'male' }] },
    { name: 'مسابقة الألحان الجماعية', code: 'HY', cat: 'كرازة وألحان', summary: 'أداء جماعي لألحان مختارة من دليل المهرجان', teams: [
      { name: 'كورال بنين', price: 120, capacity: 30, genderRule: 'male' },
      { name: 'كورال بنات', price: 120, capacity: 30, genderRule: 'female' }] },
    { name: 'الحفظ والكرازة', code: 'HF', cat: 'كرازة وألحان', summary: 'حفظ الآيات والمزامير حسب المنهج المقرر', teams: [
      { name: 'مستوى عام – بنين', price: 50, capacityMode: 'unlimited', genderRule: 'male' },
      { name: 'مستوى عام – بنات', price: 50, capacityMode: 'unlimited', genderRule: 'female' }] },
    { name: 'الرسم والأشغال الفنية', code: 'AR', cat: 'فنون', summary: 'لوحات وأعمال فنية بموضوع المهرجان', teams: [
      { name: 'رسم فردي – بنين', price: 60, capacity: 20, genderRule: 'male' },
      { name: 'رسم فردي – بنات', price: 60, capacity: 20, genderRule: 'female' },
      { name: 'أشغال جماعية – بنين', price: 90, capacity: 15, genderRule: 'male' },
      { name: 'أشغال جماعية – بنات', price: 90, capacity: 15, genderRule: 'female' }],
      childFields: [{ key: 'grade', label: 'الصف الدراسي', type: 'select', required: true, options: ['أولى إعدادي', 'ثانية إعدادي', 'ثالثة إعدادي'] }] },
    { name: 'البرمجة للمبتدئين', code: 'PR', cat: 'ثقافي وتقني', summary: 'مشروع صغير بلغة Scratch بموضوع المهرجان', teams: [
      { name: 'فرق ثنائية – بنين', price: 100, capacity: 15, genderRule: 'male' },
      { name: 'فرق ثنائية – بنات', price: 100, capacity: 15, genderRule: 'female' }] }
  ];
  for (const [i, a] of acts.entries()) {
    let act = await Activity.findOne({ name: a.name });
    if (!act) {
      act = await Activity.create({
        name: a.name, code: a.code, category: catDocs[a.cat]._id, summary: a.summary,
        description: `${a.summary}.\nيرجى مراجعة دليل المهرجان لمعرفة الشروط التفصيلية والمواعيد.`,
        purchaseDeadline: in30, registrationDeadline: in45, sortOrder: i, childFields: a.childFields || []
      });
    }
    if (!act.code && !(await Activity.exists({ code: a.code }))) await Activity.updateOne({ _id: act._id }, { $set: { code: a.code } });
    for (const [j, t] of a.teams.entries()) {
      await Team.updateOne({ activity: act._id, name: t.name }, {
        $setOnInsert: { activity: act._id, name: t.name, price: t.price, capacityMode: t.capacityMode || 'limited', capacity: t.capacity || 0, genderRule: t.genderRule, sortOrder: j }
      }, { upsert: true });
    }
  }
  const demoPw = 'Demo12345';
  for (const s of [
    { fullName: 'مريم سكرتارية المهرجان', phone: '01011111111', role: 'secretary' },
    { fullName: 'مينا خدمة العملاء', phone: '01022222222', role: 'customer_service' },
    { fullName: 'بيشوي مسؤول الأنشطة', phone: '01033333333', role: 'admin' }
  ]) {
    const { created } = await upsertUser({ ...s, password: demoPw });
    console.log(`${created ? '✓' : '•'} ${s.role}: ${s.phone} / ${demoPw}`);
  }
  console.log('✓ Demo catalog ready');
}

(async () => {
  await connectDB(env.mongoUri);
  await seedBase();
  if (process.argv.includes('--demo')) {
    // demo data ships staff accounts with a published password → never in production
    if (env.isProduction) throw new Error('--demo is disabled when NODE_ENV=production (it creates accounts with a known password).');
    await seedDemo();
  }
  await require('../src/services/codes').ensureCodes(); // fill any remaining codes
  process.exit(0);
})().catch((e) => {
  console.error('Seed failed:', e.message);
  process.exit(1);
});
