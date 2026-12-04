'use strict';
const { Order, Payment } = require('../models');
const storage = require('./storage');
const { audit, realtime } = require('./core');
const { httpError } = require('../utils/http');

/** Servant uploads ONE proof for the WHOLE order (allowed when awaiting payment or after rejection). */
async function submitProof(req, order, file, { senderName, senderReference }) {
  if (order.status !== 'active') throw httpError(409, 'الطلب ملغي');
  if (!['awaiting_payment', 'rejected'].includes(order.paymentStatus)) {
    throw httpError(409, order.paymentStatus === 'confirmed' ? 'تم تأكيد الدفع بالفعل' : 'إثبات الدفع قيد المراجعة بالفعل', 'PAYMENT_STATE');
  }
  const proof = await storage.save(file, { visibility: 'private', folder: 'payment-proofs' });
  const payment = await Payment.findOneAndUpdate(
    { order: order._id, servant: req.user._id, status: { $in: ['awaiting_payment', 'rejected'] } },
    {
      $set: { status: 'pending_verification', proof, submittedAt: new Date(), senderName, senderReference, rejectionReason: '' },
      $inc: { attempts: 1 },
      $push: { history: { action: 'submitted', by: req.user._id, proof, note: senderReference || '' } }
    },
    { new: true }
  );
  if (!payment) {
    await storage.remove(proof.key);
    throw httpError(409, 'تم إرسال إثبات الدفع بالفعل', 'PAYMENT_STATE');
  }
  await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: 'pending_verification' } });
  await audit(req, 'payment.submit', 'Payment', payment._id, `إرسال إثبات دفع للطلب ${order.orderNumber}`);
  realtime.toRoom('staff:payments', 'payment:queue', { paymentId: payment._id, orderNumber: order.orderNumber });
  return payment;
}

/** Confirm/reject applies to the complete order. Conditional update prevents double review. */
async function review(req, paymentId, decision, reason) {
  if (!['confirm', 'reject'].includes(decision)) throw httpError(400, 'قرار غير صالح');
  const cleanReason = String(reason || '').trim().slice(0, 500);
  if (decision === 'reject' && cleanReason.length < 3) throw httpError(400, 'سبب الرفض مطلوب');

  const current = await Payment.findById(paymentId).populate('order');
  if (!current) throw httpError(404, 'عملية الدفع غير موجودة');
  if (!current.order || current.order.status !== 'active') throw httpError(409, 'الطلب ملغي');

  const status = decision === 'confirm' ? 'confirmed' : 'rejected';
  const now = new Date();
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, status: 'pending_verification' },
    {
      $set: { status, reviewedBy: req.user._id, reviewedAt: now, rejectionReason: decision === 'reject' ? cleanReason : '' },
      $push: { history: { action: status, by: req.user._id, at: now, note: cleanReason } }
    },
    { new: true }
  );
  if (!payment) throw httpError(409, 'تمت مراجعة هذه العملية بالفعل أو لم يتم إرسال إثبات', 'ALREADY_REVIEWED');

  const orderUpdate = { paymentStatus: status };
  if (status === 'confirmed') orderUpdate.confirmedAt = now;
  await Order.updateOne({ _id: payment.order }, { $set: orderUpdate });
  // whole teams bought for team activities get their participating teams (and codes) right away
  if (status === 'confirmed') {
    try { await require('./squads').materializeSquads(payment.order); } catch (e) { console.warn('[payments] creating teams failed', e.message); }
  }

  await audit(req, `payment.${status}`, 'Payment', payment._id,
    `${status === 'confirmed' ? 'تأكيد' : 'رفض'} دفع الطلب ${current.order.orderNumber} (${payment.amount} ج.م)`,
    { orderId: String(payment.order), reason: cleanReason });
  realtime.toUser(payment.servant, 'order:update', {
    orderId: payment.order, orderNumber: current.order.orderNumber, paymentStatus: status, reason: cleanReason
  });
  realtime.toRoom('staff:payments', 'payment:reviewed', { paymentId: payment._id, status });
  return payment;
}

module.exports = { submitProof, review };
