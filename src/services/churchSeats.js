'use strict';
/**
 * Servant places per church, by school year (الصف الدراسي) and gender.
 *   - Every servant serves one year: 1 = أولى، 2 = ثانية، 3 = ثالثة إعدادي.
 *   - Each church has `perGrade` places per year per gender (default 1, editable in settings,
 *     overridable per church) → by default 3 male servants (one per year) + 3 female servants.
 *   - Church.gradeCounts.<gender>.<grade> is only changed through conditional atomic updates,
 *     so two sign-ups racing for the same year cannot both succeed.
 *   - Suspended/deactivated servants free their place.
 */
const { Church, User } = require('../models');
const { getSettings } = require('./core');
const { httpError } = require('../utils/http');

const GRADES = { 1: 'أولى إعدادي', 2: 'ثانية إعدادي', 3: 'ثالثة إعدادي' };
const GRADE_KEYS = [1, 2, 3];
const GENDER_LABEL = { male: 'خادم', female: 'خادمة' };

function defaultPerGrade(settings) {
  return Number.isInteger(settings.servantsPerGrade) ? settings.servantsPerGrade : 1;
}
function perGradeFor(church, settings) {
  return Number.isInteger(church.perGrade) ? church.perGrade : defaultPerGrade(settings);
}
const usedOf = (church, gender, grade) => (church.gradeCounts && church.gradeCounts[gender] && church.gradeCounts[gender][grade]) || 0;

/** Per gender and per year: { limit, used, full, grades: { 1: {used, limit, full}, … } }. */
function seatStatus(church, settings) {
  const per = perGradeFor(church, settings);
  const out = {};
  for (const g of ['male', 'female']) {
    const grades = {};
    let used = 0;
    for (const y of GRADE_KEYS) {
      const u = usedOf(church, g, y);
      used += u;
      grades[y] = { used: u, limit: per, full: u >= per };
    }
    out[g] = { limit: per * GRADE_KEYS.length, used, full: GRADE_KEYS.every((y) => grades[y].full), grades };
  }
  return out;
}

function readGrade(v) {
  const n = Number(v);
  return GRADE_KEYS.includes(n) ? n : null;
}

/** Atomically takes the place of `gender` + `grade` in the church. Throws 409 if it is taken. */
async function takeSeat(churchId, gender, grade) {
  if (!['male', 'female'].includes(gender)) throw httpError(400, 'النوع غير صالح');
  const y = readGrade(grade);
  if (!y) throw httpError(400, 'اختر الصف الدراسي الذي تخدمه', 'GRADE_REQUIRED', { grade: 'اختر الصف الدراسي' });
  const settings = await getSettings(true);
  const church = await Church.findById(churchId).lean();
  if (!church) throw httpError(400, 'الكنيسة غير موجودة');
  const per = perGradeFor(church, settings);
  const field = `gradeCounts.${gender}.${y}`;
  const ok = await Church.findOneAndUpdate(
    { _id: churchId, $expr: { $lt: [{ $ifNull: [`$${field}`, 0] }, per] } },
    { $inc: { [field]: 1, [`servantCounts.${gender}`]: 1 } },
    { new: true }
  );
  if (!ok) {
    const msg = per === 1
      ? `يوجد ${GENDER_LABEL[gender]} مسجل بالفعل لصف ${GRADES[y]} في ${church.name}. اختر صفاً آخر أو تواصل مع إدارة المهرجان.`
      : `اكتمل عدد ${GENDER_LABEL[gender] === 'خادم' ? 'الخدام' : 'الخادمات'} لصف ${GRADES[y]} في ${church.name} (${per}).`;
    throw httpError(409, msg, 'CHURCH_FULL', { grade: `صف ${GRADES[y]} مكتمل في هذه الكنيسة`, church: 'الصف المختار مكتمل في هذه الكنيسة' });
  }
  return ok;
}

async function releaseSeat(churchId, gender, grade) {
  if (!churchId || !['male', 'female'].includes(gender)) return;
  const y = readGrade(grade);
  const inc = { [`servantCounts.${gender}`]: -1 };
  const filter = { _id: churchId, [`servantCounts.${gender}`]: { $gte: 1 } };
  if (y) { inc[`gradeCounts.${gender}.${y}`] = -1; filter[`gradeCounts.${gender}.${y}`] = { $gte: 1 }; }
  await Church.updateOne(filter, { $inc: inc });
}

/** Rebuilds every church's counters from the active servants (startup / reconcile). */
async function recountSeats() {
  const rows = await User.aggregate([
    { $match: { role: 'servant', status: 'active', church: { $ne: null } } },
    { $group: { _id: { church: '$church', gender: '$gender', grade: '$grade' }, n: { $sum: 1 } } }
  ]);
  const blank = () => ({ servantCounts: { male: 0, female: 0 }, gradeCounts: { male: { 1: 0, 2: 0, 3: 0 }, female: { 1: 0, 2: 0, 3: 0 } } });
  const counts = new Map();
  rows.forEach((r) => {
    const k = String(r._id.church);
    if (!counts.has(k)) counts.set(k, blank());
    const c = counts.get(k);
    const g = r._id.gender;
    if (g !== 'male' && g !== 'female') return;
    c.servantCounts[g] += r.n;
    if (GRADE_KEYS.includes(r._id.grade)) c.gradeCounts[g][r._id.grade] += r.n;
  });
  let changed = 0;
  for (const ch of await Church.find().select('servantCounts gradeCounts').lean()) {
    const want = counts.get(String(ch._id)) || blank();
    if (JSON.stringify({ s: ch.servantCounts, g: ch.gradeCounts }) !== JSON.stringify({ s: want.servantCounts, g: want.gradeCounts })) {
      await Church.updateOne({ _id: ch._id }, { $set: want });
      changed++;
    }
  }
  return changed;
}

/**
 * Gives a school year to servants registered before this rule existed: the first year still free
 * for their gender in their church (oldest account first). Servants that do not fit stay without
 * a year until an admin sets one. Idempotent.
 */
async function backfillGrades() {
  const settings = await getSettings(true);
  const pending = await User.find({ role: 'servant', church: { $ne: null }, grade: { $exists: false } }).sort({ createdAt: 1 }).select('church gender status').lean();
  if (!pending.length) return 0;
  const taken = new Map(); // `${church}-${gender}-${grade}` → count
  (await User.find({ role: 'servant', status: 'active', grade: { $in: GRADE_KEYS } }).select('church gender grade').lean())
    .forEach((u) => { const k = `${u.church}-${u.gender}-${u.grade}`; taken.set(k, (taken.get(k) || 0) + 1); });
  const churches = new Map((await Church.find({ _id: { $in: [...new Set(pending.map((p) => String(p.church)))] } }).lean()).map((c) => [String(c._id), c]));
  let assigned = 0;
  for (const u of pending) {
    const per = perGradeFor(churches.get(String(u.church)) || {}, settings);
    const y = GRADE_KEYS.find((g) => (taken.get(`${u.church}-${u.gender}-${g}`) || 0) < per);
    if (!y) continue;
    await User.updateOne({ _id: u._id, grade: { $exists: false } }, { $set: { grade: y } });
    if (u.status === 'active') taken.set(`${u.church}-${u.gender}-${y}`, (taken.get(`${u.church}-${u.gender}-${y}`) || 0) + 1);
    assigned++;
  }
  return assigned;
}

module.exports = { GRADES, GRADE_KEYS, readGrade, takeSeat, releaseSeat, recountSeats, backfillGrades, seatStatus, perGradeFor, defaultPerGrade };
