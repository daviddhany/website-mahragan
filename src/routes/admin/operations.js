'use strict';
const express = require('express');
const mongoose = require('mongoose');
const { User, Order, Payment, Child, ChildRegistration, Church } = require('../../models');
const { asyncHandler, httpError, paginate, escapeRegex } = require('../../utils/http');
const v = require('../../utils/validate');
const { requirePerm, can } = require('../../middleware/auth');
const { upload, limits } = require('../../middleware/security');
const { audit } = require('../../services/core');
const commerce = require('../../services/commerce');
const payments = require('../../services/payments');
const regs = require('../../services/registrations');
const { ORDER_PAYMENT_STATUSES } = require('../../models/Commerce');
const { Activity, Squad } = require('../../models');
const { activityServantCode } = require('../../services/codes');
const seats = require('../../services/churchSeats');
const { realtime } = require('../../services/core');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const servantAdmin = require('../../services/servantAdmin');

const router = express.Router();

async function servantIdsMatching(q) {
  const rx = new RegExp(escapeRegex(q), 'i');
  const users = await User.find({ $or: [{ fullName: rx }, { phone: rx }, { servantCode: new RegExp(`^${escapeRegex(q)}`, 'i') }] }).select('_id').limit(500).lean();
  return users.map((u) => u._id);
}

/* ─────────────── Orders ─────────────── */
router.get('/orders', requirePerm('orders.view'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = {};
  const ps = v.oneOf(req.query.paymentStatus, ORDER_PAYMENT_STATUSES, null);
  if (ps) filter.paymentStatus = ps;
  const st = v.oneOf(req.query.status, ['active', 'cancelled'], null);
  if (st) filter.status = st;
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.$or = [{ orderNumber: new RegExp(escapeRegex(q), 'i') }, { servant: { $in: await servantIdsMatching(q) } }];
  const [items, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .populate({ path: 'servant', select: 'fullName phone church servantCode', populate: { path: 'church', select: 'name' } }).lean(),
    Order.countDocuments(filter)
  ]);
  res.json({ items, total, page, limit });
}));

router.get('/orders/:id', requirePerm('orders.view'), asyncHandler(async (req, res) => {
  const order = await Order.findById(v.objectId(req.params.id))
    .populate({ path: 'servant', select: 'fullName phone gender church district servantCode', populate: [{ path: 'church', select: 'name' }, { path: 'district', select: 'name' }] })
    .lean();
  if (!order) throw httpError(404, 'الطلب غير موجود');
  const payment = await Payment.findOne({ order: order._id }).populate('reviewedBy', 'fullName').populate('history.by', 'fullName').lean();
  const registrations = await ChildRegistration.find({ order: order._id }).populate('child', 'fullName gender').populate('team', 'name').lean();
  // never expose internal storage keys; files are fetched through /api/files/* (authorized)
  const fileInfo = (f) => (f ? { mime: f.mime, size: f.size } : null);
  res.json({
    order,
    payment: payment && { ...payment, proof: fileInfo(payment.proof), history: payment.history.map((h) => ({ ...h, proof: fileInfo(h.proof) })) },
    registrations: registrations.map((r) => ({ ...r, birthCertificate: fileInfo(r.birthCertificate) }))
  });
}));

router.post('/orders/:id/cancel', requirePerm('orders.manage'), asyncHandler(async (req, res) => {
  const order = await Order.findById(v.objectId(req.params.id));
  if (!order) throw httpError(404, 'الطلب غير موجود');
  const reason = v.str(req.body.reason, { max: 300 });
  if (reason.length < 3) throw httpError(400, 'سبب الإلغاء مطلوب');
  // refund: also return the InstaPay money that was received to the servant's wallet (needs wallet.manage)
  const refund = v.bool(req.body.refund) && can(req, 'wallet.manage');
  const r = await commerce.cancelOrder(req, order, reason, { byStaff: true, refund });
  res.json({ ok: true, refunded: r.refundedNow || 0, walletReturned: r.walletUsed || 0 });
}));

/* ─────────────── Payments (secretary queue) ─────────────── */
router.get('/payments', requirePerm('payments.view', 'payments.review'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = {};
  const st = v.oneOf(req.query.status, ORDER_PAYMENT_STATUSES, null);
  if (st) filter.status = st;
  const q = v.str(req.query.q, { max: 60 });
  if (q) {
    const orders = await Order.find({ orderNumber: new RegExp(escapeRegex(q), 'i') }).select('_id').limit(200).lean();
    filter.$or = [{ order: { $in: orders.map((o) => o._id) } }, { servant: { $in: await servantIdsMatching(q) } }];
  }
  const sort = st === 'pending_verification' ? { submittedAt: 1 } : { updatedAt: -1 };
  const [items, total, counts] = await Promise.all([
    Payment.find(filter).sort(sort).skip(skip).limit(limit)
      .populate('order', 'orderNumber total items status createdAt')
      .populate({ path: 'servant', select: 'fullName phone church servantCode', populate: { path: 'church', select: 'name' } })
      .populate('reviewedBy', 'fullName')
      .select('-history').lean(),
    Payment.countDocuments(filter),
    Payment.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, amount: { $sum: '$amount' } } }])
  ]);
  res.json({
    items: items.map((p) => ({ ...p, proof: p.proof ? { mime: p.proof.mime, size: p.proof.size } : null })),
    total, page, limit,
    counts: Object.fromEntries(counts.map((c) => [c._id, { n: c.n, amount: c.amount }]))
  });
}));

router.get('/payments/:id', requirePerm('payments.view', 'payments.review'), asyncHandler(async (req, res) => {
  const p = await Payment.findById(v.objectId(req.params.id))
    .populate({ path: 'order' })
    .populate({ path: 'servant', select: 'fullName phone gender church district servantCode', populate: [{ path: 'church', select: 'name' }, { path: 'district', select: 'name' }] })
    .populate('reviewedBy', 'fullName').populate('history.by', 'fullName').lean();
  if (!p) throw httpError(404, 'غير موجود');
  res.json({
    ...p,
    proof: p.proof ? { mime: p.proof.mime, size: p.proof.size, name: p.proof.name } : null,
    history: p.history.map((h) => ({ action: h.action, at: h.at, note: h.note, by: h.by, hasProof: !!h.proof, proofMime: h.proof ? h.proof.mime : null }))
  });
}));

router.post('/payments/:id/confirm', requirePerm('payments.review'), asyncHandler(async (req, res) => {
  const p = await payments.review(req, v.objectId(req.params.id), 'confirm');
  res.json({ ok: true, status: p.status });
}));

router.post('/payments/:id/reject', requirePerm('payments.review'), asyncHandler(async (req, res) => {
  const p = await payments.review(req, v.objectId(req.params.id), 'reject', req.body.reason);
  res.json({ ok: true, status: p.status });
}));

/* ─────────────── Registrations & children ─────────────── */
async function registrationFilter(query) {
  const filter = {};
  const st = v.oneOf(query.status, ['registered', 'cancelled'], 'registered');
  filter.status = st;
  for (const k of ['activity', 'team', 'servant', 'church', 'district']) {
    const id = v.optionalObjectId(query[k]);
    if (id) filter[k] = id;
  }
  const g = v.oneOf(query.gender, ['male', 'female'], null);
  if (g) filter.gender = g;
  const q = v.str(query.q, { max: 60 });
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    const children = await Child.find({ fullName: rx }).select('_id').limit(1000).lean();
    const squadsHit = await Squad.find({ code: new RegExp(`^${escapeRegex(q)}`, 'i') }).select('_id').limit(500).lean();
    filter.$or = [{ child: { $in: children.map((c) => c._id) } }, { servant: { $in: await servantIdsMatching(q) } }, { squad: { $in: squadsHit.map((s) => s._id) } }];
  }
  return filter;
}

router.get('/registrations', requirePerm('registrations.view', 'registrations.manage'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = await registrationFilter(req.query);
  const [items, total, byGender] = await Promise.all([
    ChildRegistration.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .populate('child', 'fullName gender phone').populate('activity', 'name code').populate('team', 'name').populate('squad', 'code')
      .populate('servant', 'fullName phone servantCode').populate('church', 'name').populate('district', 'name').populate('order', 'orderNumber').lean(),
    ChildRegistration.countDocuments(filter),
    ChildRegistration.aggregate([{ $match: filter }, { $group: { _id: '$gender', n: { $sum: 1 } } }])
  ]);
  res.json({
    items: items.map((r) => ({ ...r, birthCertificate: r.birthCertificate ? { mime: r.birthCertificate.mime } : null })),
    total, page, limit, byGender: Object.fromEntries(byGender.map((g) => [g._id, g.n]))
  });
}));

router.patch('/registrations/:id', requirePerm('registrations.manage'), limits.upload, upload.single('birthCertificate'), asyncHandler(async (req, res) => {
  const reg = await ChildRegistration.findById(v.objectId(req.params.id));
  if (!reg) throw httpError(404, 'التسجيل غير موجود');
  await regs.editRegistration(req, reg, req.body || {}, req.file, { byStaff: true });
  res.json({ ok: true });
}));

router.post('/registrations/:id/cancel', requirePerm('registrations.manage'), asyncHandler(async (req, res) => {
  const reg = await ChildRegistration.findById(v.objectId(req.params.id)).lean();
  if (!reg) throw httpError(404, 'التسجيل غير موجود');
  await regs.cancelRegistration(req, reg);
  res.json({ ok: true });
}));

router.get('/children', requirePerm('registrations.view', 'registrations.manage'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = {};
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.fullName = new RegExp(escapeRegex(q), 'i');
  for (const k of ['church', 'district', 'servant']) {
    const id = v.optionalObjectId(req.query[k]);
    if (id) filter[k] = id;
  }
  const g = v.oneOf(req.query.gender, ['male', 'female'], null);
  if (g) filter.gender = g;
  const [items, total] = await Promise.all([
    Child.find(filter).sort({ fullName: 1 }).skip(skip).limit(limit)
      .populate('servant', 'fullName phone servantCode').populate('church', 'name').populate('district', 'name').lean(),
    Child.countDocuments(filter)
  ]);
  const counts = await ChildRegistration.aggregate([
    { $match: { child: { $in: items.map((c) => c._id) }, status: 'registered' } },
    { $group: { _id: '$child', n: { $sum: 1 } } }
  ]);
  const cm = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json({ items: items.map((c) => ({ ...c, registrations: cm.get(String(c._id)) || 0 })), total, page, limit });
}));

/* ─────────────── Servants ─────────────── */
router.get('/servants', requirePerm('servants.view', 'servants.manage'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = { role: 'servant' };
  const st = v.oneOf(req.query.status, ['active', 'suspended', 'deactivated'], null);
  if (st) filter.status = st;
  for (const k of ['church', 'district']) {
    const id = v.optionalObjectId(req.query[k]);
    if (id) filter[k] = id;
  }
  const g = v.oneOf(req.query.gender, ['male', 'female'], null);
  if (g) filter.gender = g;
  const gr = seats.readGrade(req.query.grade);
  if (gr) filter.grade = gr;
  const q = v.str(req.query.q, { max: 60 });
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    const digits = v.phone(q); // "+20 10…" / "10…" / "010…" all find the stored 010… number
    filter.$or = [{ fullName: rx }, { phone: digits || rx }, { email: rx }, { servantCode: new RegExp(`^${escapeRegex(q)}`, 'i') }];
  }
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('church', 'name').populate('district', 'name').lean(),
    User.countDocuments(filter)
  ]);
  const ids = items.map((u) => u._id);
  const [orderStats, childStats] = await Promise.all([
    Order.aggregate([{ $match: { servant: { $in: ids }, status: 'active' } }, { $group: { _id: '$servant', orders: { $sum: 1 }, paid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'confirmed'] }, '$total', 0] } } } }]),
    ChildRegistration.aggregate([{ $match: { servant: { $in: ids }, status: 'registered' } }, { $group: { _id: '$servant', n: { $sum: 1 } } }])
  ]);
  const om = new Map(orderStats.map((o) => [String(o._id), o]));
  const cm = new Map(childStats.map((c) => [String(c._id), c.n]));
  res.json({
    items: items.map((u) => ({
      _id: u._id, servantCode: u.servantCode || '', fullName: u.fullName, phone: u.phone, email: u.email || '', gender: u.gender, grade: u.grade || null, status: u.status, statusReason: u.statusReason,
      church: u.church, district: u.district, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt,
      orders: (om.get(String(u._id)) || {}).orders || 0, paid: (om.get(String(u._id)) || {}).paid || 0, registrations: cm.get(String(u._id)) || 0
    })),
    total, page, limit
  });
}));

router.get('/servants/:id', requirePerm('servants.view', 'servants.manage'), asyncHandler(async (req, res) => {
  const u = await User.findOne({ _id: v.objectId(req.params.id), role: 'servant' }).populate('church', 'name').populate('district', 'name').lean();
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const [orders, registrations] = await Promise.all([
    Order.find({ servant: u._id }).sort({ createdAt: -1 }).select('orderNumber total paymentStatus status createdAt items.activity').lean(),
    ChildRegistration.find({ servant: u._id, status: 'registered' }).populate('child', 'fullName').populate('activity', 'name code').populate('team', 'name').lean()
  ]);
  const actIds = [...new Set(orders.filter((o) => o.status === 'active').flatMap((o) => (o.items || []).map((i) => String(i.activity))))];
  const acts = await Activity.find({ _id: { $in: actIds } }).select('name code').lean();
  const activityCodes = acts.map((a) => ({ activity: a.name, code: activityServantCode(u.servantCode, a.code) }));
  res.json({ servant: u, activityCodes, orders, registrations: can(req, 'registrations.view') || can(req, 'registrations.manage') ? registrations : [] });
}));

router.post('/servants/:id/status', requirePerm('servants.manage'), asyncHandler(async (req, res) => {
  const status = v.oneOf(req.body.status, ['active', 'suspended', 'deactivated'], null);
  if (!status) throw httpError(400, 'حالة غير صالحة');
  const reason = v.str(req.body.reason, { max: 300 });
  if (status !== 'active' && reason.length < 3) throw httpError(400, 'اذكر سبب الإيقاف');
  const current = await User.findOne({ _id: v.objectId(req.params.id), role: 'servant' }).lean();
  if (!current) throw httpError(404, 'الخادم غير موجود');
  const wasActive = current.status === 'active';
  const willBeActive = status === 'active';
  // reactivating needs a free place in the church; suspending/deactivating frees one
  if (!wasActive && willBeActive) await seats.takeSeat(current.church, current.gender, current.grade);
  const u = await User.findOneAndUpdate(
    { _id: current._id, status: current.status },
    { $set: { status, statusReason: willBeActive ? '' : reason }, $inc: { sessionVersion: willBeActive ? 0 : 1 } },
    { new: true }
  );
  if (!u) {
    if (!wasActive && willBeActive) await seats.releaseSeat(current.church, current.gender, current.grade);
    throw httpError(409, 'تم تعديل حالة الحساب للتو، أعد المحاولة');
  }
  if (wasActive && !willBeActive) {
    await seats.releaseSeat(current.church, current.gender, current.grade);
    realtime.kickUser(current._id);
  }
  await audit(req, `servant.${status}`, 'User', u._id, `${status === 'active' ? 'تفعيل' : 'إيقاف'} حساب ${u.fullName}`, { reason });
  res.json({ ok: true, status: u.status });
}));

/** Moves an active servant to another school year in the same church (place checked atomically). */
router.post('/servants/:id/grade', requirePerm('servants.manage'), asyncHandler(async (req, res) => {
  const u = await User.findOne({ _id: v.objectId(req.params.id), role: 'servant' });
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const grade = seats.readGrade(req.body.grade);
  if (!grade) throw httpError(400, 'اختر الصف الدراسي');
  if (grade === u.grade) return res.json({ ok: true, grade });
  if (u.status === 'active') await seats.takeSeat(u.church, u.gender, grade);
  const before = u.grade || null;
  const r = await User.updateOne({ _id: u._id, grade: u.grade === undefined ? { $exists: false } : u.grade }, { $set: { grade } });
  if (!r.modifiedCount) {
    if (u.status === 'active') await seats.releaseSeat(u.church, u.gender, grade);
    throw httpError(409, 'تم تعديل الخادم للتو، أعد المحاولة');
  }
  if (u.status === 'active' && before) await seats.releaseSeat(u.church, u.gender, before);
  else if (u.status === 'active') await Church.updateOne({ _id: u.church, [`servantCounts.${u.gender}`]: { $gte: 1 } }, { $inc: { [`servantCounts.${u.gender}`]: -1 } });
  await audit(req, 'servant.grade_change', 'User', u._id, `تغيير صف الخادم ${u.fullName}: ${seats.GRADES[before] || '—'} ← ${seats.GRADES[grade]}`);
  res.json({ ok: true, grade });
}));

/**
 * Account recovery without email/SMS: an admin issues a one-time temporary password (shown once),
 * all sessions are revoked, and the servant must choose a new password before using anything.
 */
router.post('/servants/:id/reset-password', requirePerm('servants.manage'), asyncHandler(async (req, res) => {
  const u = await User.findOne({ _id: v.objectId(req.params.id), role: 'servant' });
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const temp = `${Array.from(crypto.randomBytes(6), (b) => alphabet[b % alphabet.length]).join('')}${crypto.randomInt(1000, 9999)}`;
  u.passwordHash = await bcrypt.hash(temp, 12);
  u.mustChangePassword = true;
  u.failedLogins = 0;
  u.lockUntil = null;
  u.sessionVersion += 1;
  await u.save();
  realtime.kickUser(u._id);
  await audit(req, 'servant.password_reset', 'User', u._id, `إصدار كلمة مرور مؤقتة للخادم ${u.fullName}`);
  res.json({ ok: true, temporaryPassword: temp });
}));

/** Full edit of a servant: name, phone, email, gender, year, church and code. */
router.put('/servants/:id', requirePerm('servants.manage'), asyncHandler(async (req, res) => {
  res.json({ ok: true, ...(await servantAdmin.editServant(req, req.params.id, req.body || {})) });
}));
router.get('/servants/:id/delete-summary', requirePerm('servants.delete'), asyncHandler(async (req, res) => {
  res.json(await servantAdmin.deleteSummary(req.params.id));
}));
/** Deletes the account and all its data; places, held seats and teams are released first. */
router.delete('/servants/:id', requirePerm('servants.delete'), asyncHandler(async (req, res) => {
  const reason = v.str((req.body || {}).reason, { max: 300 });
  if (reason.length < 3) throw httpError(400, 'اذكر سبب الحذف');
  res.json({ ok: true, ...(await servantAdmin.deleteServant(req, req.params.id, reason)) });
}));

/* children (مخدومين) */
router.get('/children/:id', requirePerm('registrations.view', 'registrations.manage'), asyncHandler(async (req, res) => {
  const child = await Child.findById(v.objectId(req.params.id)).populate('servant', 'fullName phone servantCode').populate('church', 'name').populate('district', 'name').lean();
  if (!child) throw httpError(404, 'المخدوم غير موجود');
  const registrations = await ChildRegistration.find({ child: child._id }).sort({ createdAt: -1 })
    .populate('activity', 'name code').populate('team', 'name genderRule').populate('squad', 'code').populate('order', 'orderNumber').lean();
  res.json({ child, registrations: registrations.map((r) => ({ ...r, birthCertificate: r.birthCertificate ? { mime: r.birthCertificate.mime } : null })) });
}));
router.put('/children/:id', requirePerm('registrations.manage', 'servants.manage'), asyncHandler(async (req, res) => {
  res.json({ ok: true, ...(await servantAdmin.editChild(req, req.params.id, req.body || {})) });
}));
router.delete('/children/:id', requirePerm('registrations.manage', 'servants.manage'), asyncHandler(async (req, res) => {
  res.json({ ok: true, ...(await servantAdmin.deleteChild(req, req.params.id)) });
}));

/* ─────────────── Participating teams ─────────────── */
router.get('/squads', requirePerm('registrations.view', 'registrations.manage'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = {};
  for (const k of ['activity', 'team', 'church', 'district', 'servant']) {
    const id = v.optionalObjectId(req.query[k]);
    if (id) filter[k] = id;
  }
  if (req.query.empty === '0') filter.memberCount = { $gt: 0 };
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.$or = [{ code: new RegExp(`^${escapeRegex(q)}`, 'i') }, { servant: { $in: await servantIdsMatching(q) } }];
  const [items, total] = await Promise.all([
    Squad.find(filter).sort({ code: 1 }).skip(skip).limit(limit)
      .populate('activity', 'name code squadSize').populate('team', 'name genderRule')
      .populate('servant', 'fullName phone servantCode').populate('church', 'name').populate('district', 'name').lean(),
    Squad.countDocuments(filter)
  ]);
  const members = await ChildRegistration.find({ squad: { $in: items.map((s) => s._id) }, status: 'registered' })
    .populate('child', 'fullName gender phone').select('squad child').lean();
  const bySquad = new Map();
  members.forEach((m) => {
    const k = String(m.squad);
    if (!bySquad.has(k)) bySquad.set(k, []);
    bySquad.get(k).push(m.child);
  });
  res.json({ items: items.map((s) => ({ ...s, members: bySquad.get(String(s._id)) || [] })), total, page, limit });
}));

router.get('/lookups', requirePerm('registrations.view', 'registrations.manage', 'servants.view', 'reports.view', 'orders.view'), asyncHandler(async (req, res) => {
  const { Activity, Team, District } = mongoose.models;
  const [activities, teams, districts, churches] = await Promise.all([
    Activity.find().select('name').sort({ name: 1 }).lean(),
    Team.find().select('name activity').sort({ name: 1 }).lean(),
    District.find().select('name').sort({ sortOrder: 1, name: 1 }).lean(),
    Church.find().select('name district').sort({ name: 1 }).lean()
  ]);
  res.json({ activities, teams, districts, churches });
}));

module.exports = router;
