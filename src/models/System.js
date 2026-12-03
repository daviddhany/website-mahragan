'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;
const { fileRefSchema } = require('./Catalog');

/* ── Support chat ───────────────────────────────────────────────────── */
const SUPPORT_STATUSES = ['waiting', 'assigned', 'in_progress', 'waiting_for_user', 'resolved', 'closed'];
const conversationSchema = new Schema(
  {
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    subject: { type: String, required: true, trim: true, maxlength: 140 },
    status: { type: String, enum: SUPPORT_STATUSES, default: 'waiting', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    relatedOrder: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastMessagePreview: { type: String, default: '' },
    unreadForServant: { type: Number, default: 0 },
    unreadForStaff: { type: Number, default: 0 }
  },
  { timestamps: true }
);
const messageSchema = new Schema(
  {
    conversation: { type: Schema.Types.ObjectId, ref: 'SupportConversation', required: true, index: true },
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    senderType: { type: String, enum: ['servant', 'staff', 'system'], required: true },
    body: { type: String, required: true, maxlength: 4000 }
  },
  { timestamps: true }
);

/* ── System settings (singleton, key = "main") ──────────────────────── */
const settingsSchema = new Schema(
  {
    key: { type: String, default: 'main', unique: true },
    festivalName: { type: String, default: 'مهرجان الكرازة الإعدادي – الإسكندرية' },
    festivalYear: { type: String, default: '2026' },
    marketplaceOpen: { type: Boolean, default: true },
    registrationOpen: { type: Boolean, default: true },
    // hold_on_checkout → seats are held on the team at checkout (released on cancel)
    // none             → capacity is only enforced at child registration time
    reservationMode: { type: String, enum: ['hold_on_checkout', 'none'], default: 'hold_on_checkout' },
    enforceServantGender: { type: Boolean, default: false },
    // when on, every staff account must enrol in TOTP two-factor before using the admin
    requireStaffMfa: { type: Boolean, default: false },
    childPhoneRequired: { type: Boolean, default: false },
    maxQuantityPerItem: { type: Number, default: 100, min: 1, max: 500 },
    // ACTIVE servants per church per school year per gender (a church can override).
    // 1 → each church: one male + one female servant for each of أولى / ثانية / ثالثة إعدادي.
    servantsPerGrade: { type: Number, default: 1, min: 0, max: 100 },
    instapay: {
      accountName: { type: String, default: '' },
      address: { type: String, default: '' }, // InstaPay address e.g. name@instapay
      phone: { type: String, default: '' },
      instructions: { type: String, default: '' },
      qrImage: { type: fileRefSchema, default: null }
    },
    supportHours: { type: String, default: 'يومياً من 5 م حتى 10 م' },
    faq: [{ q: String, a: String, _id: false }]
  },
  { timestamps: true }
);

/* ── Audit log ──────────────────────────────────────────────────────── */
const auditSchema = new Schema(
  {
    actor: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorName: { type: String, default: '' },
    action: { type: String, required: true, index: true },
    entity: { type: String, required: true, index: true },
    entityId: { type: String, default: '', index: true },
    summary: { type: String, default: '' },
    meta: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: '' }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
auditSchema.index({ createdAt: -1 });

const SupportConversation = mongoose.model('SupportConversation', conversationSchema);
const SupportMessage = mongoose.model('SupportMessage', messageSchema);
const SystemSettings = mongoose.model('SystemSettings', settingsSchema);
const AuditLog = mongoose.model('AuditLog', auditSchema);
module.exports = { SupportConversation, SupportMessage, SystemSettings, AuditLog, SUPPORT_STATUSES };
