'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;

/**
 * Single account collection for servants (خدام) and staff.
 * `role` references Role.key. Servants are active immediately on sign-up (no approval workflow).
 */
const userSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, unique: true, trim: true },
    email: { type: String, trim: true, lowercase: true, default: undefined },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, default: 'servant', index: true },
    gender: { type: String, enum: ['male', 'female'], default: undefined },
    district: { type: Schema.Types.ObjectId, ref: 'District', default: null, index: true },
    church: { type: Schema.Types.ObjectId, ref: 'Church', default: null, index: true },
    // servants: the school year they serve (1 أولى، 2 ثانية، 3 ثالثة إعدادي)
    grade: { type: Number, enum: [1, 2, 3], default: undefined },
    // servants only: <districtCode><churchCode>-<serial in church>, e.g. "M02-007". Stable once issued.
    servantCode: { type: String, default: undefined },
    // servants: money kept for them (refunds, credits). Only changed through services/wallet.js (atomic $inc).
    walletBalance: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['active', 'suspended', 'deactivated'], default: 'active', index: true },
    statusReason: { type: String, default: '' },
    // Bumped on suspension / password change → invalidates existing sessions.
    sessionVersion: { type: Number, default: 0 },
    // brute-force protection (per account, independent of IP)
    failedLogins: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    // set when an admin issues a temporary password: every API except changing it is blocked
    mustChangePassword: { type: Boolean, default: false },
    // TOTP two-factor (staff). Seed stored AES-256-GCM encrypted, never returned by the API.
    mfaEnabled: { type: Boolean, default: false },
    mfaSecret: { type: String, default: null, select: false },
    mfaLastStep: { type: Number, default: 0, select: false }, // blocks OTP replay
    lastLoginAt: { type: Date, default: null }
  },
  { timestamps: true }
);
userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });
userSchema.index({ fullName: 'text' });
userSchema.index({ servantCode: 1 }, { unique: true, partialFilterExpression: { servantCode: { $type: 'string' } } });

userSchema.methods.toSafeJSON = function toSafeJSON() {
  const o = this.toObject({ virtuals: false });
  delete o.passwordHash;
  delete o.__v;
  return o;
};

module.exports = mongoose.model('User', userSchema);
