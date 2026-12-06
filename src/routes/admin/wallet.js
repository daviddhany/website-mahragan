'use strict';
/**
 * Staff wallet desk (secretary / admin, permission wallet.manage):
 *  - find a servant by code (or phone / e-mail / name),
 *  - see the wallet balance, its history and the orders that can still be refunded,
 *  - refund (part of) a paid order into the wallet, or add a credit with a reason.
 * Every action is atomic, written to the wallet ledger and to the audit log.
 */
const express = require('express');
const { User, Order, WalletTransaction, Squad } = require('../../models');
const { asyncHandler, httpError, escapeRegex } = require('../../utils/http');
const { requirePerm } = require('../../middleware/auth');
const wallet = require('../../services/wallet');
const adjust = require('../../services/adjust');
const { audit } = require('../../services/core');
const v = require('../../utils/validate');

const router = express.Router();
const perm = requirePerm('wallet.manage');

/** Search: exact servant code first, then phone / e-mail / name. */
router.get('/wallet/search', perm, asyncHandler(async (req, res) => {
  const q = v.str(req.query.q, { max: 80 });
  if (q.length < 2) return res.json([]);
  const code = q.toUpperCase().replace(/\s+/g, '');
  const ph = v.phone(q);
  const rx = new RegExp(escapeRegex(q), 'i');
  const or = [{ servantCode: new RegExp(`^${escapeRegex(code)}`) }, { email: rx }, { fullName: rx }];
  if (ph) or.push({ phone: ph });
  const list = await User.find({ role: 'servant', $or: or }).sort({ servantCode: 1 }).limit(10)
    .select('fullName servantCode phone email church walletBalance status').populate('church', 'name').lean();
  res.json(list.map((u) => ({ _id: u._id, fullName: u.fullName, servantCode: u.servantCode || '', phone: u.phone, email: u.email || '', church: u.church ? u.church.name : '', balance: wallet.round(u.walletBalance || 0), status: u.status })));
}));

router.get('/wallet/:servantId', perm, asyncHandler(async (req, res) => {
  const u = await User.findOne({ _id: v.objectId(req.params.servantId, 'الخادم'), role: 'servant' })
    .select('fullName servantCode phone email church district walletBalance status').populate('church', 'name').populate('district', 'name').lean();
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const [tx, orders] = await Promise.all([
    WalletTransaction.find({ servant: u._id }).sort({ createdAt: -1 }).limit(100).populate('order', 'orderNumber').populate('by', 'fullName').lean(),
    Order.find({ servant: u._id }).sort({ createdAt: -1 }).limit(100).select('orderNumber total walletUsed refundedAmount status paymentStatus createdAt items').lean()
  ]);
  // empty purchased teams per order item (they can still be removed)
  const empties = await Squad.aggregate([{ $match: { servant: u._id, memberCount: 0, orderItem: { $ne: null } } }, { $group: { _id: '$orderItem', n: { $sum: 1 } } }]);
  const emptyOf = new Map(empties.map((e) => [String(e._id), e.n]));
  res.json({
    servant: { _id: u._id, fullName: u.fullName, servantCode: u.servantCode || '', phone: u.phone, email: u.email || '', church: u.church ? u.church.name : '', district: u.district ? u.district.name : '', status: u.status },
    balance: wallet.round(u.walletBalance || 0),
    transactions: tx.map((t) => ({ _id: t._id, amount: t.amount, kind: t.kind, note: t.note, balanceAfter: t.balanceAfter, createdAt: t.createdAt, by: t.by ? t.by.fullName : '', order: t.order ? t.order.orderNumber : '' })),
    orders: orders.map((o) => ({ _id: o._id, orderNumber: o.orderNumber, total: o.total, walletUsed: o.walletUsed || 0, refundedAmount: o.refundedAmount || 0, status: o.status, paymentStatus: o.paymentStatus, createdAt: o.createdAt, refundable: wallet.refundableOf(o),
      items: o.status === 'active' ? o.items.map((i) => ({ _id: i._id, activityName: i.activityName, teamName: i.teamName, unit: i.unit || 'child', quantity: i.quantity, unitPrice: i.unitPrice, free: i.remaining + (i.unit === 'team' ? emptyOf.get(String(i._id)) || 0 : 0) })) : [] }))
  });
}));

/**
 * body: { kind: 'refund' | 'credit', amount, reason, orderId? }
 *   refund → money of a paid order goes back to the wallet (orderId required, never more than paid)
 *   credit → money added to the wallet for another reason (reason required)
 */
router.post('/wallet/:servantId', perm, asyncHandler(async (req, res) => {
  const servantId = v.objectId(req.params.servantId, 'الخادم');
  const servant = await User.findOne({ _id: servantId, role: 'servant' }).select('fullName servantCode').lean();
  if (!servant) throw httpError(404, 'الخادم غير موجود');
  const kind = v.oneOf(req.body.kind, ['refund', 'credit'], null);
  if (!kind) throw httpError(400, 'اختر نوع العملية: استرداد أو إضافة رصيد');
  const amount = v.money(req.body.amount);
  if (!amount || amount <= 0 || amount > wallet.MAX_AMOUNT) throw httpError(400, `اكتب مبلغاً بين 1 و ${wallet.MAX_AMOUNT} ج.م`);
  const reason = v.str(req.body.reason, { max: 300 });
  let tx;
  if (kind === 'refund') {
    const order = await Order.findOne({ _id: v.objectId(req.body.orderId, 'الطلب'), servant: servantId }).lean();
    if (!order) throw httpError(404, 'الطلب غير موجود لهذا الخادم');
    tx = await wallet.refundOrder(req, order, amount, reason ? `استرداد من الطلب ${order.orderNumber}: ${reason}` : `استرداد من الطلب ${order.orderNumber}`);
  } else {
    if (reason.length < 3) throw httpError(400, 'اكتب سبب إضافة الرصيد');
    tx = await wallet.credit(servantId, amount, { kind: 'credit', by: req.user._id, note: reason });
    await audit(req, 'wallet.credit', 'User', servantId, `إضافة ${amount} ج.م لمحفظة ${servant.fullName} (${servant.servantCode || ''})`, { amount, reason });
  }
  res.status(201).json({ ok: true, balance: tx.balanceAfter, transactionId: tx._id });
}));

/** Reduce an order item ("bought 5 teams, needs 4"): body { itemId, by, reason }. Paid → refund to wallet. */
router.post('/wallet/orders/:orderId/reduce', perm, asyncHandler(async (req, res) => {
  const orderId = v.objectId(req.params.orderId, 'الطلب');
  const itemId = v.objectId(req.body.itemId, 'العنصر');
  const r = await adjust.reduceItem(req, orderId, itemId, req.body.by, v.str(req.body.reason, { max: 300 }));
  res.json({ ok: true, ...r, balance: await wallet.balanceOf((await Order.findById(orderId).select('servant').lean()).servant) });
}));

module.exports = router;
