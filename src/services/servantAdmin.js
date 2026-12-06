'use strict';
/**
 * Admin-only changes to servant accounts and children (مخدومين):
 *   - editServant: name, phone, email, gender, school year, church and servant code in one save.
 *     Church places (per year + gender) are taken atomically before the old one is released.
 *   - deleteServant: removes the account and everything that belongs to it. Registrations and orders
 *     are cancelled first through the normal paths, so team places and held seats go back to the pool.
 *   - editChild / deleteChild: correct a child's name, gender or phone, or remove the child.
 */
const {
  User, Church, Cart, Order, Payment, WalletTransaction, Child, ChildRegistration, Squad,
  SupportConversation, SupportMessage
} = require('../models');
const { httpError } = require('../utils/http');
const v = require('../utils/validate');
const { audit, realtime } = require('./core');
const seats = require('./churchSeats');
const regs = require('./registrations');
const commerce = require('./commerce');
const storage = require('./storage');
const capacity = require('./capacity');
const { assignServantCode, SERVANT_CODE_RX } = require('./codes');

const GENDERS = ['male', 'female'];

async function editServant(req, id, body) {
  const u = await User.findOne({ _id: v.objectId(id), role: 'servant' }).lean();
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const set = {}; const changes = {};
  const note = (k, from, to) => { if (String(from ?? '') !== String(to ?? '')) { set[k] = to; changes[k] = [from ?? '', to]; } };

  if (body.fullName !== undefined) {
    const n = v.normalizeName(body.fullName);
    if (!v.isArabicTripleName(n)) throw httpError(400, 'اكتب الاسم ثلاثياً بالعربية', 'VALIDATION', { fullName: 'الاسم ثلاثي بالعربية' });
    note('fullName', u.fullName, n);
  }
  if (body.phone !== undefined) {
    const phone = v.phone(body.phone);
    if (!phone) throw httpError(400, 'رقم موبايل مصري غير صحيح', 'VALIDATION', { phone: 'رقم غير صحيح' });
    if (phone !== u.phone && await User.exists({ phone, _id: { $ne: u._id } })) throw httpError(409, 'رقم الموبايل مستخدم في حساب آخر');
    note('phone', u.phone, phone);
  }
  if (body.email !== undefined) {
    const email = v.email(body.email);
    if (!email) throw httpError(400, 'اكتب بريداً إلكترونياً صحيحاً', 'VALIDATION', { email: 'بريد غير صحيح' });
    if (email !== u.email && await User.exists({ email, _id: { $ne: u._id } })) throw httpError(409, 'البريد الإلكتروني مستخدم في حساب آخر');
    note('email', u.email, email);
  }
  const gender = body.gender !== undefined ? v.oneOf(body.gender, GENDERS, null) : u.gender;
  if (!gender) throw httpError(400, 'النوع غير صالح');
  const grade = body.grade !== undefined && body.grade !== '' ? seats.readGrade(body.grade) : (u.grade || null);
  if (body.grade !== undefined && body.grade !== '' && !grade) throw httpError(400, 'اختر الصف الدراسي');
  let church = u.church; let district = u.district;
  if (body.church) {
    const c = await Church.findById(v.objectId(body.church, 'الكنيسة')).lean();
    if (!c) throw httpError(400, 'الكنيسة غير موجودة');
    church = c._id; district = c.district;
  }
  note('gender', u.gender, gender);
  note('grade', u.grade || null, grade);
  note('church', u.church, church);
  if (String(district) !== String(u.district)) set.district = district;

  let code = null;
  if (body.servantCode !== undefined && String(body.servantCode).trim() && String(body.servantCode).trim().toUpperCase() !== (u.servantCode || '')) {
    code = String(body.servantCode).trim().toUpperCase();
    if (!SERVANT_CODE_RX.test(code)) throw httpError(400, 'صيغة كود الخادم غير صحيحة (مثال: E09-1M-01)');
    if (await User.exists({ servantCode: code, _id: { $ne: u._id } })) throw httpError(409, 'هذا الكود مستخدم لخادم آخر');
  }
  if (!Object.keys(set).length && !code) return { changed: false, servantCode: u.servantCode || '' };

  // the place in the church follows church + gender + year (active servants only)
  const placeMoves = u.status === 'active' && grade && (changes.church || changes.gender || changes.grade);
  if (placeMoves) await seats.takeSeat(church, gender, grade);
  const r = await User.updateOne({ _id: u._id, updatedAt: u.updatedAt }, { $set: set }).catch(async (e) => {
    if (placeMoves) await seats.releaseSeat(church, gender, grade);
    if (e.code === 11000) throw httpError(409, 'الموبايل أو البريد مستخدم في حساب آخر');
    throw e;
  });
  if (!r.matchedCount) {
    if (placeMoves) await seats.releaseSeat(church, gender, grade);
    throw httpError(409, 'تم تعديل الخادم للتو، أعد المحاولة');
  }
  if (placeMoves) await seats.releaseSeat(u.church, u.gender, u.grade);

  // children and registrations carry the servant's church for reports
  if (changes.church) {
    await Child.updateMany({ servant: u._id }, { $set: { church, district } });
    await ChildRegistration.updateMany({ servant: u._id }, { $set: { church, district } });
  }
  // code: typed by the admin, or re-issued when church / gender / year changed
  if (code) {
    await User.updateOne({ _id: u._id }, { $set: { servantCode: code } });
    changes.servantCode = [u.servantCode || '', code];
  } else if (changes.church || changes.gender || changes.grade) {
    await User.updateOne({ _id: u._id }, { $unset: { servantCode: 1 } });
    const fresh = await assignServantCode(u._id);
    changes.servantCode = [u.servantCode || '', fresh || ''];
  }
  if (changes.phone || changes.email) await User.updateOne({ _id: u._id }, { $inc: { sessionVersion: 1 } });
  if (changes.phone || changes.email) realtime.kickUser(u._id);
  await audit(req, 'servant.update', 'User', u._id, `تعديل بيانات الخادم ${set.fullName || u.fullName}`, { changes });
  const after = await User.findById(u._id).select('servantCode').lean();
  return { changed: true, servantCode: after.servantCode || '' };
}

/** What a delete would remove — shown to the admin before confirming. */
async function deleteSummary(id) {
  const u = await User.findOne({ _id: v.objectId(id), role: 'servant' }).lean();
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const [orders, children, registrations] = await Promise.all([
    Order.find({ servant: u._id }).select('status paymentStatus total refundedAmount').lean(),
    Child.countDocuments({ servant: u._id }),
    ChildRegistration.countDocuments({ servant: u._id, status: 'registered' })
  ]);
  const active = orders.filter((o) => o.status === 'active');
  return {
    fullName: u.fullName, servantCode: u.servantCode || '',
    orders: orders.length, activeOrders: active.length,
    paid: active.filter((o) => o.paymentStatus === 'confirmed').reduce((s, o) => s + o.total - (o.refundedAmount || 0), 0),
    pendingReview: active.filter((o) => o.paymentStatus === 'pending_verification').length,
    children, registrations, walletBalance: u.walletBalance || 0
  };
}

async function deleteServant(req, id, reason) {
  const u = await User.findOne({ _id: v.objectId(id), role: 'servant' }).lean();
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const summary = await deleteSummary(u._id);
  // lock the account first so nothing new happens while it is being removed
  await User.updateOne({ _id: u._id }, { $set: { status: 'deactivated', statusReason: 'حذف الحساب' }, $inc: { sessionVersion: 1 } });
  realtime.kickUser(u._id);

  // 1) registrations → their places go back to the teams
  for (const reg of await ChildRegistration.find({ servant: u._id, status: 'registered' }).lean()) {
    try { await regs.cancelRegistration(req, reg); } catch (e) { if (e.status !== 409) throw e; }
  }
  // 2) active orders → held seats and empty purchased teams are released
  for (const order of await Order.find({ servant: u._id, status: 'active' })) {
    try { await commerce.cancelOrder(req, order, `حذف حساب الخادم: ${reason}`, { byStaff: true }); } catch (e) { if (e.status !== 409) throw e; }
  }
  // any purchased team that is still there (e.g. left over from an old cancellation) gives its place back
  for (const s of await Squad.find({ servant: u._id }).lean()) {
    const r = await Squad.deleteOne({ _id: s._id });
    if (r.deletedCount && s.order) await capacity.releaseRegisteredSeat(s.team, false);
  }
  // 3) private files
  const files = [
    ...(await ChildRegistration.find({ servant: u._id, 'birthCertificate.key': { $exists: true } }).select('birthCertificate').lean()).map((r) => r.birthCertificate.key),
    ...(await Payment.find({ servant: u._id }).select('proof history.proof').lean()).flatMap((p) => [p.proof && p.proof.key, ...(p.history || []).map((h) => h.proof && h.proof.key)])
  ].filter(Boolean);
  for (const key of new Set(files)) await storage.remove(key);
  // 4) the data itself
  const convs = (await SupportConversation.find({ servant: u._id }).select('_id').lean()).map((c) => c._id);
  await Promise.all([
    ChildRegistration.deleteMany({ servant: u._id }), Child.deleteMany({ servant: u._id }), Cart.deleteMany({ servant: u._id }),
    Payment.deleteMany({ servant: u._id }), Order.deleteMany({ servant: u._id }), WalletTransaction.deleteMany({ servant: u._id }),
    SupportMessage.deleteMany({ conversation: { $in: convs } }), SupportConversation.deleteMany({ _id: { $in: convs } })
  ]);
  // 5) the church place and the account
  if (u.status === 'active') await seats.releaseSeat(u.church, u.gender, u.grade);
  await User.deleteOne({ _id: u._id });
  await audit(req, 'servant.delete', 'User', u._id, `حذف حساب الخادم ${u.fullName} (${u.servantCode || 'بدون كود'}) نهائياً`, { reason, summary, phone: u.phone, email: u.email || '' });
  return summary;
}

/* ── children ─────────────────────────────────────────────────────── */
async function editChild(req, id, body) {
  const child = await Child.findById(v.objectId(id));
  if (!child) throw httpError(404, 'المخدوم غير موجود');
  const changes = {};
  if (body.fullName !== undefined) {
    const n = v.normalizeName(body.fullName);
    if (!v.isArabicTripleName(n)) throw httpError(400, 'اكتب اسم المخدوم ثلاثياً بالعربية', 'VALIDATION', { fullName: 'الاسم ثلاثي بالعربية' });
    if (n !== child.fullName) { changes.fullName = [child.fullName, n]; child.fullName = n; child.nameKey = regs.nameKey(n); }
  }
  if (body.phone !== undefined) {
    const phone = body.phone ? v.phone(body.phone) : '';
    if (body.phone && !phone) throw httpError(400, 'رقم الموبايل غير صحيح', 'VALIDATION', { phone: 'رقم غير صحيح' });
    if (phone !== child.phone) { changes.phone = [child.phone, phone]; child.phone = phone; }
  }
  if (body.gender !== undefined) {
    const g = v.oneOf(body.gender, GENDERS, null);
    if (!g) throw httpError(400, 'النوع غير صالح');
    if (g !== child.gender) {
      // a boy cannot stay in a girls-only team (and the other way round)
      const active = await ChildRegistration.find({ child: child._id, status: 'registered' }).populate('team', 'name genderRule').populate('activity', 'name').lean();
      const clash = active.find((r) => r.team && r.team.genderRule && r.team.genderRule !== g);
      if (clash) throw httpError(409, `لا يمكن تغيير النوع: المخدوم مسجل في «${clash.activity?.name} – ${clash.team.name}» وهي لـ${clash.team.genderRule === 'male' ? 'الذكور' : 'الإناث'} فقط. ألغِ هذا التسجيل أولاً.`);
      changes.gender = [child.gender, g]; child.gender = g;
    }
  }
  if (!Object.keys(changes).length) return { changed: false };
  try { await child.save(); } catch (e) {
    if (e.code === 11000) throw httpError(409, 'يوجد مخدوم بنفس الاسم لدى نفس الخادم');
    throw e;
  }
  if (changes.gender) await ChildRegistration.updateMany({ child: child._id }, { $set: { gender: child.gender } });
  await audit(req, 'child.update', 'Child', child._id, `تعديل بيانات المخدوم ${child.fullName}`, { changes });
  return { changed: true };
}

async function deleteChild(req, id) {
  const child = await Child.findById(v.objectId(id)).lean();
  if (!child) throw httpError(404, 'المخدوم غير موجود');
  const all = await ChildRegistration.find({ child: child._id }).lean();
  for (const reg of all.filter((r) => r.status === 'registered')) {
    try { await regs.cancelRegistration(req, reg); } catch (e) { if (e.status !== 409) throw e; }
  }
  for (const r of all) if (r.birthCertificate && r.birthCertificate.key) await storage.remove(r.birthCertificate.key);
  await ChildRegistration.deleteMany({ child: child._id });
  await Child.deleteOne({ _id: child._id });
  await audit(req, 'child.delete', 'Child', child._id, `حذف المخدوم ${child.fullName}`, { registrations: all.length });
  return { registrations: all.filter((r) => r.status === 'registered').length };
}

module.exports = { editServant, deleteServant, deleteSummary, editChild, deleteChild };
