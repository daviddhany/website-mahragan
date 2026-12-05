'use strict';
/**
 * Reduce an order item ("bought 5 teams, only needs 4"): staff remove unused places / teams from an
 * order and the money goes back.
 *  - Paid order (confirmed): the price of the removed units is refunded into the servant's wallet.
 *  - Not paid yet: the amount to transfer goes down (wallet money above the new total goes back).
 *  - Only unused units can be removed: per-child places not yet given to a child, or purchased
 *    teams with no members (their empty team codes are deleted and their places freed).
 * Concurrency: the order update is conditional on the total read before (optimistic lock), so two
 * parallel reductions can never both succeed on the same version of the order.
 */
const { Order, Payment, Squad } = require('../models');
const capacity = require('./capacity');
const wallet = require('./wallet');
const { audit, realtime } = require('./core');
const { httpError } = require('../utils/http');

const round = wallet.round;

/** Units of an item that can still be removed: unused places + empty purchased teams. */
async function freeUnits(order, item) {
  const empty = item.unit === 'team'
    ? await Squad.countDocuments({ order: order._id, orderItem: item._id, memberCount: 0 })
    : 0;
  return item.remaining + empty;
}

async function reduceItem(req, orderId, itemId, by, reason = '') {
  let order = await Order.findById(orderId).lean();
  if (!order) throw httpError(404, 'الطلب غير موجود');
  if (order.status !== 'active') throw httpError(409, 'الطلب ملغي');
  if (order.paymentStatus === 'pending_verification') throw httpError(409, 'إثبات الدفع قيد المراجعة؛ راجعه أولاً ثم قلّل العدد', 'PAYMENT_PENDING');
  let item = order.items.find((i) => String(i._id) === String(itemId));
  if (!item) throw httpError(404, 'العنصر غير موجود في الطلب');
  by = Number(by);
  if (!Number.isInteger(by) || by < 1) throw httpError(400, 'اكتب عدداً صحيحاً للتقليل');
  if (by > item.quantity) throw httpError(400, `العنصر فيه ${item.quantity} فقط`);
  if (by === item.quantity && order.items.length === 1) throw httpError(409, 'هذا كل الطلب؛ استخدم «إلغاء الطلب» بدلاً من التقليل', 'USE_CANCEL');
  const unitWord = item.unit === 'team' ? 'فريق' : 'مكان';
  const free = await freeUnits(order, item);
  if (free < by) {
    throw httpError(409, item.unit === 'team'
      ? `يمكن حذف ${free} فريق فقط (الفرق الأخرى فيها أعضاء — ألغِ تسجيلاتهم أولاً)`
      : `يمكن تقليل ${free} مكان فقط (الباقي مسجل فيه مخدومين — ألغِ تسجيلاتهم أولاً)`, 'UNITS_IN_USE');
  }

  // empty purchased teams → back to unused units (their places on the division are freed)
  if (item.unit === 'team' && item.remaining < by) {
    const need = by - item.remaining;
    const squads = await Squad.find({ order: order._id, orderItem: item._id, memberCount: 0 }).sort({ number: -1 }).limit(need).lean();
    for (const s of squads) {
      const r = await Squad.deleteOne({ _id: s._id, memberCount: 0 });
      if (!r.deletedCount) continue;
      await capacity.releaseRegisteredSeat(s.team, false);
      await Order.updateOne({ _id: order._id, 'items._id': item._id }, { $inc: { 'items.$.remaining': 1, 'items.$.registeredCount': -1 } });
    }
    order = await Order.findById(orderId).lean();
    item = order.items.find((i) => String(i._id) === String(itemId));
    if (item.remaining < by) throw httpError(409, 'تغيّرت فرق هذا الطلب أثناء التعديل، أعد المحاولة', 'UNITS_IN_USE');
  }

  const amount = round(by * item.unitPrice);
  const newTotal = round(order.total - amount);
  const paid = order.paymentStatus === 'confirmed';
  if (paid && round(order.refundedAmount || 0) > newTotal) {
    throw httpError(409, `تم استرداد ${order.refundedAmount} ج.م من هذا الطلب بالفعل؛ لا يمكن تقليله أكثر`, 'REFUND_TOO_BIG');
  }
  // the wallet part shrinks first, so a later cancellation never returns more than was paid
  const walletBack = paid ? Math.min(order.walletUsed || 0, amount) : Math.max(0, round((order.walletUsed || 0) - newTotal));
  const r = await Order.updateOne(
    { _id: order._id, status: 'active', paymentStatus: order.paymentStatus, total: order.total, items: { $elemMatch: { _id: item._id, remaining: { $gte: by } } } },
    { $inc: { 'items.$.quantity': -by, 'items.$.remaining': -by, 'items.$.subtotal': -amount, total: -amount, walletUsed: -walletBack } }
  );
  if (!r.modifiedCount) throw httpError(409, 'تغيّر الطلب أثناء التعديل، أعد المحاولة', 'ORDER_CHANGED');

  // seats held at checkout for the removed units go back to the division
  const fresh = await Order.findById(orderId).lean();
  const fi = fresh.items.find((i) => String(i._id) === String(itemId));
  const extraHeld = fi.heldSeats - fi.remaining;
  if (extraHeld > 0) {
    const h = await Order.updateOne({ _id: order._id, items: { $elemMatch: { _id: item._id, heldSeats: fi.heldSeats } } }, { $inc: { 'items.$.heldSeats': -extraHeld } });
    if (h.modifiedCount) await capacity.releaseSeats(item.team, extraHeld);
  }
  if (fi.quantity === 0) await Order.updateOne({ _id: order._id }, { $pull: { items: { _id: item._id, quantity: 0 } } });

  const what = `${by} ${unitWord} من ${item.activityName} – ${item.teamName}`;
  const note = `تقليل ${what} في الطلب ${order.orderNumber}${reason ? `: ${reason}` : ''}`;
  let refunded = 0;
  let returned = 0;
  if (paid) {
    if (amount > 0) { await wallet.credit(order.servant, amount, { kind: 'refund', order: order._id, by: req.user._id, note }); refunded = amount; }
    await Payment.updateOne({ order: order._id }, { $push: { history: { action: 'adjusted', by: req.user._id, note: `${note} · استرداد ${amount} ج.م للمحفظة` } } });
  } else {
    if (walletBack > 0) { await wallet.credit(order.servant, walletBack, { kind: 'return', order: order._id, by: req.user._id, note }); returned = walletBack; }
    const walletUsed = round((order.walletUsed || 0) - walletBack);
    const due = round(newTotal - walletUsed);
    const set = { amount: due };
    const push = { action: 'adjusted', by: req.user._id, note: `${note} · المطلوب تحويله الآن ${due} ج.م` };
    await Payment.updateOne({ order: order._id }, { $set: set, $push: { history: push } });
    if (due === 0 && walletUsed > 0) {
      // what is left is fully covered by the wallet → confirmed, like a wallet-paid checkout
      const now = new Date();
      await Payment.updateOne({ order: order._id }, { $set: { status: 'confirmed', reviewedAt: now }, $push: { history: { action: 'confirmed', by: req.user._id, at: now, note: 'المتبقي مدفوع بالكامل من رصيد المحفظة' } } });
      await Order.updateOne({ _id: order._id, paymentStatus: order.paymentStatus }, { $set: { paymentStatus: 'confirmed', confirmedAt: now } });
      try { await require('./squads').materializeSquads(order._id); } catch (e) { console.warn('[adjust] creating teams failed', e.message); }
    }
  }
  await audit(req, 'order.reduce', 'Order', order._id, note, { itemId: String(item._id), by, amount, refunded, returned, reason });
  realtime.toUser(order.servant, 'order:update', { orderId: order._id, orderNumber: order.orderNumber, status: 'active', paymentStatus: paid ? 'confirmed' : order.paymentStatus, adjusted: true });
  return { amount, refunded, returned, total: newTotal };
}

module.exports = { reduceItem, freeUnits };
