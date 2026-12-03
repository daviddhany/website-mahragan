'use strict';
/**
 * Servant API: cart, checkout, orders, payment proof, child registrations.
 * Every query is scoped to req.user._id (IDOR protection).
 */
const express = require('express');
const { Cart, Team, Activity, Order, Payment, Child, ChildRegistration } = require('../models');
const { asyncHandler, httpError } = require('../utils/http');
const v = require('../utils/validate');
const { requireServant } = require('../middleware/auth');
const { upload, limits } = require('../middleware/security');
const { getSettings } = require('../services/core');
const commerce = require('../services/commerce');
const payments = require('../services/payments');
const regs = require('../services/registrations');
const { requiresBirthCertificate, isPast } = require('../services/catalog');
const { activityServantCode } = require('../services/codes');

/** Map activityId → current activity code. */
async function activityCodes(ids) {
  const acts = await Activity.find({ _id: { $in: ids } }).select('code').lean();
  return new Map(acts.map((a) => [String(a._id), a.code || '']));
}

const router = express.Router();
router.use(requireServant);

/* ─────────────── Cart ─────────────── */
router.get('/cart', asyncHandler(async (req, res) => {
  const cart = await commerce.getOrCreateCart(req.user._id);
  res.json(await commerce.priceCart(cart, req.user));
}));

router.post('/cart/items', asyncHandler(async (req, res) => {
  const teamId = v.objectId(req.body.teamId, 'الفريق');
  const settings = await getSettings();
  const quantity = v.int(req.body.quantity ?? 1, { min: 1, max: settings.maxQuantityPerItem });
  if (!quantity) throw httpError(400, `الكمية يجب أن تكون بين 1 و ${settings.maxQuantityPerItem}`);
  const team = await Team.findById(teamId).lean();
  if (!team || !team.isActive) throw httpError(404, 'الفريق غير متاح');
  const activity = await Activity.findById(team.activity).lean();
  const { purchaseBlock } = require('../services/catalog');
  const block = purchaseBlock(team, activity, settings, req.user.gender);
  if (block) throw httpError(409, block);

  const cart = await commerce.getOrCreateCart(req.user._id);
  if (cart.lockedAt && Date.now() - cart.lockedAt < 60000) throw httpError(409, 'جاري إتمام طلب، انتظر لحظات');
  const existing = cart.items.find((i) => String(i.team) === String(teamId));
  if (existing) existing.quantity = Math.min(settings.maxQuantityPerItem, existing.quantity + quantity);
  else {
    if (cart.items.length >= 30) throw httpError(400, 'السلة ممتلئة');
    cart.items.push({ team: teamId, activity: team.activity, quantity });
  }
  await cart.save();
  res.status(201).json(await commerce.priceCart(cart, req.user));
}));

router.patch('/cart/items/:itemId', asyncHandler(async (req, res) => {
  const settings = await getSettings();
  const quantity = v.int(req.body.quantity, { min: 1, max: settings.maxQuantityPerItem });
  if (!quantity) throw httpError(400, `الكمية يجب أن تكون بين 1 و ${settings.maxQuantityPerItem}`);
  const cart = await commerce.getOrCreateCart(req.user._id);
  const item = cart.items.id(v.objectId(req.params.itemId));
  if (!item) throw httpError(404, 'العنصر غير موجود في السلة');
  item.quantity = quantity;
  await cart.save();
  res.json(await commerce.priceCart(cart, req.user));
}));

router.delete('/cart/items/:itemId', asyncHandler(async (req, res) => {
  const cart = await commerce.getOrCreateCart(req.user._id);
  const item = cart.items.id(v.objectId(req.params.itemId));
  if (!item) throw httpError(404, 'العنصر غير موجود في السلة');
  item.deleteOne();
  await cart.save();
  res.json(await commerce.priceCart(cart, req.user));
}));

router.delete('/cart', asyncHandler(async (req, res) => {
  await Cart.updateOne({ servant: req.user._id }, { $set: { items: [] } });
  res.json({ ok: true });
}));

/* ─────────────── Checkout & Orders ─────────────── */
router.post('/checkout', asyncHandler(async (req, res) => {
  const key = v.str(req.body.checkoutKey, { max: 64 });
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw httpError(400, 'مفتاح الطلب غير صالح');
  const { order, duplicate } = await commerce.checkout(req, key);
  res.status(duplicate ? 200 : 201).json({ orderId: order._id, orderNumber: order.orderNumber, total: order.total, duplicate });
}));

router.get('/orders', asyncHandler(async (req, res) => {
  const orders = await Order.find({ servant: req.user._id }).sort({ createdAt: -1 }).lean();
  const payments = await Payment.find({ order: { $in: orders.map((o) => o._id) } }).select('order status rejectionReason submittedAt reviewedAt').lean();
  const pm = new Map(payments.map((p) => [String(p.order), p]));
  res.json(orders.map((o) => ({
    _id: o._id, orderNumber: o.orderNumber, total: o.total, status: o.status, paymentStatus: o.paymentStatus,
    createdAt: o.createdAt, confirmedAt: o.confirmedAt,
    itemsCount: o.items.length,
    purchased: o.items.reduce((s, i) => s + i.quantity, 0),
    registered: o.items.reduce((s, i) => s + i.registeredCount, 0),
    rejectionReason: pm.get(String(o._id)) ? pm.get(String(o._id)).rejectionReason : '',
    items: o.items.map((i) => ({ activityName: i.activityName, teamName: i.teamName, quantity: i.quantity }))
  })));
}));

router.get('/orders/:id', asyncHandler(async (req, res) => {
  const order = await Order.findOne({ _id: v.objectId(req.params.id, 'الطلب'), servant: req.user._id }).lean();
  if (!order) throw httpError(404, 'الطلب غير موجود');
  const codes = await activityCodes(order.items.map((i) => i.activity));
  order.items.forEach((i) => { i.participantCode = activityServantCode(req.user.servantCode, codes.get(String(i.activity))); });
  const payment = await Payment.findOne({ order: order._id }).lean();
  const settings = await getSettings();
  const registrations = await ChildRegistration.find({ order: order._id, status: 'registered' }).populate('child', 'fullName gender').lean();
  res.json({
    order,
    payment: payment && {
      _id: payment._id, status: payment.status, amount: payment.amount, rejectionReason: payment.rejectionReason,
      submittedAt: payment.submittedAt, reviewedAt: payment.reviewedAt, attempts: payment.attempts, hasProof: !!payment.proof,
      history: payment.history.map((h) => ({ action: h.action, at: h.at, note: h.action === 'rejected' ? h.note : '' }))
    },
    instapay: {
      accountName: settings.instapay.accountName, address: settings.instapay.address, phone: settings.instapay.phone,
      instructions: settings.instapay.instructions, qrImage: settings.instapay.qrImage ? settings.instapay.qrImage.url : ''
    },
    registrations: registrations.map((r) => ({ _id: r._id, orderItem: r.orderItem, child: r.child, team: r.team }))
  });
}));

router.post('/orders/:id/cancel', asyncHandler(async (req, res) => {
  const order = await Order.findOne({ _id: v.objectId(req.params.id, 'الطلب'), servant: req.user._id });
  if (!order) throw httpError(404, 'الطلب غير موجود');
  await commerce.cancelOrder(req, order, v.str(req.body.reason, { max: 300 }) || 'ألغاه الخادم', { byStaff: false });
  res.json({ ok: true });
}));

router.post('/orders/:id/payment-proof', limits.upload, upload.single('proof'), asyncHandler(async (req, res) => {
  const order = await Order.findOne({ _id: v.objectId(req.params.id, 'الطلب'), servant: req.user._id });
  if (!order) throw httpError(404, 'الطلب غير موجود');
  if (!req.file) throw httpError(400, 'ارفع صورة إثبات التحويل');
  const payment = await payments.submitProof(req, order, req.file, {
    senderName: v.str(req.body.senderName, { max: 120 }),
    senderReference: v.str(req.body.senderReference, { max: 120 })
  });
  res.json({ ok: true, status: payment.status });
}));

/* ─────────────── Child registration ─────────────── */
/** Purchased items with their eligibility (paid orders unlock everything they contain). */
router.get('/registration/eligible', asyncHandler(async (req, res) => {
  const settings = await getSettings();
  const orders = await Order.find({ servant: req.user._id, status: 'active' }).sort({ createdAt: -1 }).lean();
  const teamIds = orders.flatMap((o) => o.items.map((i) => i.team));
  const [teams, activities] = await Promise.all([
    Team.find({ _id: { $in: teamIds } }).lean(),
    Activity.find({ _id: { $in: orders.flatMap((o) => o.items.map((i) => i.activity)) } }).populate('category').lean()
  ]);
  const tm = new Map(teams.map((t) => [String(t._id), t]));
  const am = new Map(activities.map((a) => [String(a._id), a]));
  const { describe } = require('../services/capacity');
  const codes = await activityCodes(orders.flatMap((o) => o.items.map((i) => i.activity)));
  const out = [];
  for (const o of orders) {
    for (const item of o.items) {
      const team = tm.get(String(item.team));
      const activity = am.get(String(item.activity));
      const block = regs.registrationBlock({ order: o, item, team, activity }, settings);
      const cap = team ? describe(team) : null;
      out.push({
        orderId: o._id, orderNumber: o.orderNumber, paymentStatus: o.paymentStatus, itemId: item._id,
        activityId: item.activity, activityName: item.activityName, teamName: item.teamName,
        participantCode: activityServantCode(req.user.servantCode, codes.get(String(item.activity))),
        quantity: item.quantity, registered: item.registeredCount, remaining: item.remaining,
        genderRule: team ? team.genderRule : 'any',
        requiresBirthCertificate: activity ? requiresBirthCertificate(activity, activity.category) : false,
        childFields: activity ? activity.childFields : [],
        registrationDeadline: activity ? activity.registrationDeadline : null,
        teamFull: !!(cap && cap.capacityMode === 'limited' && team.registeredCount >= team.capacity),
        eligible: !block, blockedReason: block
      });
    }
  }
  res.json(out);
}));

router.post('/registrations', limits.upload, upload.single('birthCertificate'), asyncHandler(async (req, res) => {
  const reg = await regs.register(req, req.body || {}, req.file);
  res.status(201).json({ ok: true, registrationId: reg._id });
}));

router.get('/registrations', asyncHandler(async (req, res) => {
  const list = await ChildRegistration.find({ servant: req.user._id })
    .sort({ createdAt: -1 })
    .populate('child', 'fullName gender phone')
    .populate('activity', 'name code registrationDeadline childFields')
    .populate('team', 'name')
    .populate('order', 'orderNumber')
    .lean();
  res.json(list.map((r) => ({
    _id: r._id, status: r.status, createdAt: r.createdAt, child: r.child, team: r.team, order: r.order,
    activity: r.activity && { _id: r.activity._id, name: r.activity.name, childFields: r.activity.childFields },
    participantCode: r.activity ? activityServantCode(req.user.servantCode, r.activity.code) : '',
    editable: r.status === 'registered' && !(r.activity && isPast(r.activity.registrationDeadline)),
    hasBirthCertificate: !!r.birthCertificate, extra: r.extra
  })));
}));

router.patch('/registrations/:id', limits.upload, upload.single('birthCertificate'), asyncHandler(async (req, res) => {
  const reg = await ChildRegistration.findOne({ _id: v.objectId(req.params.id), servant: req.user._id });
  if (!reg) throw httpError(404, 'التسجيل غير موجود');
  await regs.editRegistration(req, reg, req.body || {}, req.file, { byStaff: false });
  res.json({ ok: true });
}));

router.delete('/registrations/:id', asyncHandler(async (req, res) => {
  const reg = await ChildRegistration.findOne({ _id: v.objectId(req.params.id), servant: req.user._id }).populate('activity', 'registrationDeadline');
  if (!reg) throw httpError(404, 'التسجيل غير موجود');
  if (isPast(reg.activity.registrationDeadline)) throw httpError(409, 'انتهى موعد التعديل لهذا النشاط');
  await regs.cancelRegistration(req, { ...reg.toObject(), activity: reg.activity._id });
  res.json({ ok: true });
}));

router.get('/children', asyncHandler(async (req, res) => {
  const children = await Child.find({ servant: req.user._id }).sort({ fullName: 1 }).lean();
  const counts = await ChildRegistration.aggregate([
    { $match: { servant: req.user._id, status: 'registered' } },
    { $group: { _id: '$child', n: { $sum: 1 } } }
  ]);
  const cm = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json(children.map((c) => ({ _id: c._id, fullName: c.fullName, gender: c.gender, phone: c.phone, registrations: cm.get(String(c._id)) || 0 })));
}));

/* ─────────────── Overview ─────────────── */
router.get('/overview', asyncHandler(async (req, res) => {
  const [orders, registrations, children, cart] = await Promise.all([
    Order.find({ servant: req.user._id, status: 'active' }).lean(),
    ChildRegistration.find({ servant: req.user._id, status: 'registered' }).sort({ createdAt: -1 }).limit(6)
      .populate('child', 'fullName').populate('activity', 'name').populate('team', 'name').lean(),
    Child.countDocuments({ servant: req.user._id }),
    Cart.findOne({ servant: req.user._id }).lean()
  ]);
  const purchased = orders.filter((o) => o.paymentStatus === 'confirmed').reduce((s, o) => s + o.items.reduce((a, i) => a + i.quantity, 0), 0);
  const registered = orders.reduce((s, o) => s + o.items.reduce((a, i) => a + i.registeredCount, 0), 0);
  const actIds = [...new Set(orders.flatMap((o) => o.items.map((i) => String(i.activity))))];
  const acts = await Activity.find({ _id: { $in: actIds } }).select('name code').lean();
  const paidActs = new Set(orders.filter((o) => o.paymentStatus === 'confirmed').flatMap((o) => o.items.map((i) => String(i.activity))));
  res.json({
    servantCode: req.user.servantCode || '',
    activityCodes: acts.map((a) => ({
      activity: a.name, code: activityServantCode(req.user.servantCode, a.code), paid: paidActs.has(String(a._id))
    })),
    ordersByStatus: orders.reduce((m, o) => ((m[o.paymentStatus] = (m[o.paymentStatus] || 0) + 1), m), {}),
    totalSpent: orders.filter((o) => o.paymentStatus === 'confirmed').reduce((s, o) => s + o.total, 0),
    outstanding: orders.filter((o) => o.paymentStatus !== 'confirmed').reduce((s, o) => s + o.total, 0),
    purchasedSeats: purchased,
    registeredSeats: registered,
    children,
    cartCount: cart ? cart.items.reduce((s, i) => s + i.quantity, 0) : 0,
    recentRegistrations: registrations.map((r) => ({
      _id: r._id, child: r.child && r.child.fullName, activity: r.activity && r.activity.name, team: r.team && r.team.name, at: r.createdAt
    })),
    actionNeeded: orders.filter((o) => ['awaiting_payment', 'rejected'].includes(o.paymentStatus))
      .map((o) => ({ _id: o._id, orderNumber: o.orderNumber, total: o.total, paymentStatus: o.paymentStatus }))
  });
}));

module.exports = router;
