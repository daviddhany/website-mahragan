'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;
const { fileRefSchema } = require('./Catalog');

/* ── Cart (one per servant) with embedded CartItems ─────────────────── */
const cartItemSchema = new Schema(
  {
    activity: { type: Schema.Types.ObjectId, ref: 'Activity', required: true },
    team: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    quantity: { type: Number, required: true, min: 1, max: 500 },
    addedAt: { type: Date, default: Date.now }
  },
  { _id: true }
);
const cartSchema = new Schema(
  {
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    items: [cartItemSchema],
    // checkout lock (prevents double checkout from parallel requests)
    lockedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

/* ── Order with embedded OrderItems (price snapshots) ───────────────── */
const orderItemSchema = new Schema(
  {
    activity: { type: Schema.Types.ObjectId, ref: 'Activity', required: true },
    team: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    activityName: { type: String, required: true },
    teamName: { type: String, required: true },
    categoryName: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    registeredCount: { type: Number, default: 0, min: 0 },
    remaining: { type: Number, required: true, min: 0 }, // purchased − registered (atomic counter)
    heldSeats: { type: Number, default: 0, min: 0 }, // seats still held on the team for this item
    // child → one unit = one child place; team → one unit = one whole participating team (Squad).
    // For team units, registeredCount/remaining count teams created, not children.
    unit: { type: String, enum: ['child', 'team'], default: 'child' }
  },
  { _id: true }
);

const ORDER_PAYMENT_STATUSES = ['awaiting_payment', 'pending_verification', 'confirmed', 'rejected'];

const orderSchema = new Schema(
  {
    orderNumber: { type: String, required: true, unique: true },
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    items: { type: [orderItemSchema], validate: (v) => v.length > 0 },
    total: { type: Number, required: true, min: 0 },
    // part of the total paid from the servant's wallet at checkout (the rest is paid by InstaPay)
    walletUsed: { type: Number, default: 0, min: 0 },
    // money of this order already returned to the wallet as a refund (never more than was paid)
    refundedAmount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['active', 'cancelled'], default: 'active', index: true },
    paymentStatus: { type: String, enum: ORDER_PAYMENT_STATUSES, default: 'awaiting_payment', index: true },
    reservationMode: { type: String, enum: ['hold_on_checkout', 'none'], default: 'none' },
    checkoutKey: { type: String, required: true },
    confirmedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelReason: { type: String, default: '' }
  },
  { timestamps: true }
);
orderSchema.index({ servant: 1, checkoutKey: 1 }, { unique: true });
orderSchema.index({ createdAt: -1 });

/* ── Payment: exactly one per order (unique index on order) ─────────── */
const paymentHistorySchema = new Schema(
  {
    action: { type: String, enum: ['created', 'submitted', 'confirmed', 'rejected', 'cancelled', 'adjusted'], required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    at: { type: Date, default: Date.now },
    note: { type: String, default: '' },
    proof: { type: fileRefSchema, default: null }
  },
  { _id: false }
);
const paymentSchema = new Schema(
  {
    order: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, enum: ['instapay'], default: 'instapay' },
    status: { type: String, enum: ORDER_PAYMENT_STATUSES, default: 'awaiting_payment', index: true },
    proof: { type: fileRefSchema, default: null },
    senderName: { type: String, default: '' },
    senderReference: { type: String, default: '' },
    submittedAt: { type: Date, default: null, index: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    history: [paymentHistorySchema]
  },
  { timestamps: true }
);

/* ── Wallet ledger: every change of a servant's wallet balance ─────── */
const walletTxSchema = new Schema(
  {
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // + money in (refund, credit, return of wallet money from a cancelled order) / − money out (purchase)
    amount: { type: Number, required: true },
    kind: { type: String, enum: ['refund', 'credit', 'purchase', 'return'], required: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order', default: null, index: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    note: { type: String, default: '', maxlength: 300 },
    balanceAfter: { type: Number, required: true }
  },
  { timestamps: true }
);
walletTxSchema.index({ servant: 1, createdAt: -1 });

/* ── Atomic counters (order numbers) ────────────────────────────────── */
const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 0 } });

const Cart = mongoose.model('Cart', cartSchema);
const Order = mongoose.model('Order', orderSchema);
const Payment = mongoose.model('Payment', paymentSchema);
const Counter = mongoose.model('Counter', counterSchema);
const WalletTransaction = mongoose.model('WalletTransaction', walletTxSchema);
module.exports = { Cart, Order, Payment, Counter, WalletTransaction, ORDER_PAYMENT_STATUSES };
