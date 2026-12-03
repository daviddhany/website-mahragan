'use strict';
/**
 * Per-church servant limits (default 3 male + 3 female ACTIVE servants, editable in
 * admin settings, overridable per church). Church.servantCounts.{male,female} is only
 * changed through conditional atomic updates, so two sign-ups racing for the last
 * place cannot both succeed. Suspended/deactivated servants free their place.
 */
const { Church, User } = require('../models');
const { getSettings } = require('./core');
const { httpError } = require('../utils/http');

const GENDER_LABEL = { male: 'الخدام', female: 'الخادمات' };

function defaultLimits(settings) {
  const l = settings.servantLimits || {};
  return { male: Number.isInteger(l.male) ? l.male : 3, female: Number.isInteger(l.female) ? l.female : 3 };
}

function limitFor(church, gender, settings) {
  const own = gender === 'male' ? church.maxMale : church.maxFemale;
  return Number.isInteger(own) ? own : defaultLimits(settings)[gender];
}

/** Public-safe status of a church for each gender. */
function seatStatus(church, settings) {
  const out = {};
  for (const g of ['male', 'female']) {
    const limit = limitFor(church, g, settings);
    const used = (church.servantCounts && church.servantCounts[g]) || 0;
    out[g] = { limit, used, full: used >= limit };
  }
  return out;
}

/** Atomically takes one place for `gender` in the church. Throws 409 if the church is full. */
async function takeSeat(churchId, gender) {
  if (!['male', 'female'].includes(gender)) throw httpError(400, 'النوع غير صالح');
  const settings = await getSettings(true);
  const church = await Church.findById(churchId).lean();
  if (!church) throw httpError(400, 'الكنيسة غير موجودة');
  const limit = limitFor(church, gender, settings);
  const field = `servantCounts.${gender}`;
  const ok = await Church.findOneAndUpdate(
    { _id: churchId, $expr: { $lt: [{ $ifNull: [`$${field}`, 0] }, limit] } },
    { $inc: { [field]: 1 } },
    { new: true }
  );
  if (!ok) {
    throw httpError(409, `اكتمل عدد ${GENDER_LABEL[gender]} في ${church.name} (الحد الأقصى ${limit}). تواصل مع إدارة المهرجان.`, 'CHURCH_FULL',
      { church: `اكتمل عدد ${GENDER_LABEL[gender]} في هذه الكنيسة` });
  }
  return ok;
}

async function releaseSeat(churchId, gender) {
  if (!churchId || !['male', 'female'].includes(gender)) return;
  const field = `servantCounts.${gender}`;
  await Church.updateOne({ _id: churchId, [field]: { $gte: 1 } }, { $inc: { [field]: -1 } });
}

/** Rebuilds every church's counters from the active servants (startup / reconcile). */
async function recountSeats() {
  const rows = await User.aggregate([
    { $match: { role: 'servant', status: 'active', church: { $ne: null } } },
    { $group: { _id: { church: '$church', gender: '$gender' }, n: { $sum: 1 } } }
  ]);
  const counts = new Map();
  rows.forEach((r) => {
    const k = String(r._id.church);
    if (!counts.has(k)) counts.set(k, { male: 0, female: 0 });
    if (r._id.gender === 'male' || r._id.gender === 'female') counts.get(k)[r._id.gender] = r.n;
  });
  let changed = 0;
  for (const c of await Church.find().select('servantCounts').lean()) {
    const want = counts.get(String(c._id)) || { male: 0, female: 0 };
    const have = c.servantCounts || {};
    if (have.male !== want.male || have.female !== want.female) {
      await Church.updateOne({ _id: c._id }, { $set: { servantCounts: want } });
      changed++;
    }
  }
  return changed;
}

module.exports = { takeSeat, releaseSeat, recountSeats, seatStatus, limitFor, defaultLimits };
