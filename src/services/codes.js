'use strict';
/**
 * Servant & activity codes.
 *   District code  : 1–3 Latin chars/digits, admin-defined          e.g. "M"
 *   Church code    : 1–3 chars, unique inside its district (auto 01, 02, …) e.g. "02"
 *   Servant code   : <sector/district><church>-<school year><M|F>-<number>   e.g. "E01-1M-01"
 *                    = East, church 01, أولى إعدادي, male servant, the 1st one of that slot
 *   Activity code  : 2–4 chars, admin-defined (auto A01, A02 …)      e.g. "FB"
 *   Activity-servant code : <servant code>-<activity code>          e.g. "E01-1M-01-FB"
 * Servant codes are issued once and never change (they get printed on lists/badges),
 * even if the servant later moves church.
 */
const { District, Church, Activity, User, Counter } = require('../models');
const { httpError } = require('../utils/http');

const CODE_RX = /^[A-Z0-9]{1,3}$/;
const ACTIVITY_CODE_RX = /^[A-Z0-9]{2,4}$/;

function cleanCode(v) {
  return typeof v === 'string' ? v.trim().toUpperCase() : '';
}

/** Validates an admin-provided code, or returns null when blank (→ auto-generate). */
function readCode(v, { activity = false } = {}) {
  const c = cleanCode(v);
  if (!c) return null;
  if (!(activity ? ACTIVITY_CODE_RX : CODE_RX).test(c)) {
    throw httpError(400, activity
      ? 'كود النشاط يجب أن يكون من 2 إلى 4 حروف إنجليزية أو أرقام (مثال: FB)'
      : 'الكود يجب أن يكون من 1 إلى 3 حروف إنجليزية أو أرقام');
  }
  return c;
}

async function nextChurchCode(districtId) {
  const used = new Set((await Church.find({ district: districtId, code: { $type: 'string' } }).select('code').lean()).map((c) => c.code));
  for (let i = 1; i < 1000; i++) {
    const c = String(i).padStart(2, '0');
    if (!used.has(c)) return c;
  }
  throw httpError(409, 'لا توجد أكواد متاحة لهذه المنطقة');
}

async function nextDistrictCode() {
  const used = new Set((await District.find({ code: { $type: 'string' } }).select('code').lean()).map((d) => d.code));
  for (let i = 1; i < 1000; i++) {
    const c = `D${i}`;
    if (!used.has(c)) return c;
  }
  throw httpError(409, 'لا توجد أكواد متاحة');
}

async function nextActivityCode() {
  const used = new Set((await Activity.find({ code: { $type: 'string' } }).select('code').lean()).map((a) => a.code));
  for (let i = 1; i < 1000; i++) {
    const c = `A${String(i).padStart(2, '0')}`;
    if (!used.has(c)) return c;
  }
  throw httpError(409, 'لا توجد أكواد متاحة');
}

/** Issues a servant code if the servant has none. Safe under concurrency (atomic counter + conditional set). */
async function assignServantCode(userId) {
  const user = await User.findById(userId).select('role church district servantCode gender grade').lean();
  if (!user || user.role !== 'servant' || user.servantCode || !user.church) return user && user.servantCode;
  const church = await Church.findById(user.church).lean();
  const district = church && await District.findById(church.district).lean();
  if (!church || !district) return null;
  if (!district.code) await District.updateOne({ _id: district._id, code: { $exists: false } }, { $set: { code: await nextDistrictCode() } });
  if (!church.code) await Church.updateOne({ _id: church._id, code: { $exists: false } }, { $set: { code: await nextChurchCode(district._id) } });
  const [d, c] = await Promise.all([District.findById(district._id).lean(), Church.findById(church._id).lean()]);
  const slot = `${user.grade || 0}${user.gender === 'female' ? 'F' : 'M'}`;
  const prefix = `${d.code}${c.code}-${slot}`;
  for (let attempt = 0; attempt < 20; attempt++) {
    const counter = await Counter.findOneAndUpdate({ _id: `servant-${prefix}` }, { $inc: { seq: 1 } }, { upsert: true, new: true });
    const code = `${prefix}-${String(counter.seq).padStart(2, '0')}`;
    try {
      const r = await User.updateOne({ _id: userId, servantCode: { $exists: false } }, { $set: { servantCode: code } });
      return r.modifiedCount ? code : (await User.findById(userId).select('servantCode').lean()).servantCode;
    } catch (e) {
      if (e.code !== 11000) throw e; // code already taken (e.g. admin renamed codes) → try the next serial
    }
  }
  return null;
}

const SERVANT_CODE_RX = /^[A-Z0-9]+-[0-3][MF]-\d{2,}$/;

/**
 * One-off migration to the sector + church + school year + gender + number format: re-issues every
 * servant code still in an older format (e.g. "E01-001"). Idempotent.
 */
async function recodeServants() {
  const old = await User.find({ role: 'servant', servantCode: { $type: 'string', $not: SERVANT_CODE_RX } }).sort({ createdAt: 1 }).select('_id').lean();
  if (!old.length) return 0;
  await User.updateMany({ _id: { $in: old.map((u) => u._id) } }, { $unset: { servantCode: 1 } });
  for (const u of old) await assignServantCode(u._id);
  return old.length;
}

/** "E01-1M-01" + activity → "E01-1M-01-FB" */
function activityServantCode(servantCode, activityCode) {
  return servantCode && activityCode ? `${servantCode}-${activityCode}` : '';
}

/** Idempotent backfill run at startup: fills every missing district/church/activity/servant code. */
async function ensureCodes() {
  for (const d of await District.find({ code: { $exists: false } }).sort({ sortOrder: 1, createdAt: 1 })) {
    await District.updateOne({ _id: d._id }, { $set: { code: await nextDistrictCode() } });
  }
  for (const c of await Church.find({ code: { $exists: false } }).sort({ createdAt: 1 })) {
    await Church.updateOne({ _id: c._id }, { $set: { code: await nextChurchCode(c.district) } });
  }
  for (const a of await Activity.find({ code: { $exists: false } }).sort({ createdAt: 1 })) {
    await Activity.updateOne({ _id: a._id }, { $set: { code: await nextActivityCode() } });
  }
  await recodeServants();
  const pending = await User.find({ role: 'servant', servantCode: { $exists: false }, church: { $ne: null } }).sort({ createdAt: 1 }).select('_id').lean();
  for (const u of pending) await assignServantCode(u._id);
  return pending.length;
}

module.exports = { SERVANT_CODE_RX, recodeServants, readCode, nextChurchCode, nextDistrictCode, nextActivityCode, assignServantCode, activityServantCode, ensureCodes };
