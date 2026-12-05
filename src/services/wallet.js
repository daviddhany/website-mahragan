'use strict';
/**
 * Servant wallet (المحفظة).
 * Money comes in from refunds and staff credits, and goes out when the servant pays (part of) an order
 * with it. The balance lives on the user (walletBalance) and is only changed with single atomic
 * updates: a debit only matches while the balance is still big enough, so two parallel checkouts can
 * never spend the same money twice. Every change is written to the WalletTransaction ledger.
 */
const { User, Order, WalletTransaction } = require('../models');
const { audit, realtime } = require('./core');
const { httpError } = require('../utils/http');

const MAX_AMOUNT = 100000;
const round = (n) => Math.round(Number(n) * 100) / 100;

async function balanceOf(userId) {
  const u = await User.findById(userId).select('walletBalance').lean();
  return u ? round(u.walletBalance || 0) : 0;
}

/** Adds money to a wallet. Returns the ledger entry. */
async function credit(userId, amount, { kind = 'credit', order = null, by = null, note = '' } = {}) {
  const amt = round(amount);
  if (!(amt > 0) || amt > MAX_AMOUNT) throw httpError(400, `المبلغ يجب أن يكون بين 1 و ${MAX_AMOUNT} ج.م`);
  const u = await User.findOneAndUpdate({ _id: userId, role: 'servant' }, { $inc: { walletBalance: amt } }, { new: true }).select('walletBalance').lean();
  if (!u) throw httpError(404, 'الخادم غير موجود');
  const tx = await WalletTransaction.create({ servant: userId, amount: amt, kind, order, by, note, balanceAfter: round(u.walletBalance) });
  realtime.toUser(userId, 'wallet:update', { balance: round(u.walletBalance), amount: amt, kind });
  return tx;
}

/** Takes money out of a wallet, only if the balance covers it (atomic). Returns the entry or null. */
async function debit(userId, amount, { kind = 'purchase', order = null, by = null, note = '' } = {}) {
  const amt = round(amount);
  if (!(amt > 0)) return null;
  const u = await User.findOneAndUpdate(
    { _id: userId, walletBalance: { $gte: amt } },
    { $inc: { walletBalance: -amt } },
    { new: true }
  ).select('walletBalance').lean();
  if (!u) return null;
  const tx = await WalletTransaction.create({ servant: userId, amount: -amt, kind, order, by, note, balanceAfter: round(u.walletBalance) });
  realtime.toUser(userId, 'wallet:update', { balance: round(u.walletBalance), amount: -amt, kind });
  return tx;
}

/**
 * How much of an order can still be refunded: only money that was actually received (payment
 * confirmed), minus what was already refunded. For a cancelled order the wallet part was already
 * given back automatically, so only the InstaPay part is left.
 */
function refundableOf(order) {
  if (!order || order.paymentStatus !== 'confirmed') return 0;
  const cap = order.total - (order.status === 'cancelled' ? (order.walletUsed || 0) : 0);
  return Math.max(0, round(cap - (order.refundedAmount || 0)));
}

/** Refunds (part of) a paid order into the servant's wallet. Atomic: can never exceed what was paid. */
async function refundOrder(req, order, amount, note) {
  const amt = round(amount);
  if (!(amt > 0)) throw httpError(400, 'اكتب مبلغ الاسترداد');
  const left = refundableOf(order);
  if (amt > left) throw httpError(409, left > 0 ? `أقصى مبلغ يمكن استرداده من هذا الطلب ${left} ج.م` : 'لا يوجد مبلغ مدفوع متبقٍ للاسترداد في هذا الطلب', 'REFUND_TOO_BIG');
  const cap = order.total - (order.status === 'cancelled' ? (order.walletUsed || 0) : 0);
  const r = await Order.updateOne(
    { _id: order._id, status: order.status, paymentStatus: 'confirmed', refundedAmount: { $lte: round(cap - amt) } },
    { $inc: { refundedAmount: amt } }
  );
  if (!r.modifiedCount) throw httpError(409, 'تغيّر الطلب أثناء الاسترداد، أعد المحاولة', 'REFUND_CONFLICT');
  try {
    const tx = await credit(order.servant, amt, { kind: 'refund', order: order._id, by: req.user._id, note: note || `استرداد من الطلب ${order.orderNumber}` });
    await audit(req, 'wallet.refund', 'Order', order._id, `استرداد ${amt} ج.م من الطلب ${order.orderNumber} إلى محفظة الخادم`, { amount: amt, note });
    return tx;
  } catch (e) {
    await Order.updateOne({ _id: order._id }, { $inc: { refundedAmount: -amt } });
    throw e;
  }
}

module.exports = { MAX_AMOUNT, round, balanceOf, credit, debit, refundableOf, refundOrder };
