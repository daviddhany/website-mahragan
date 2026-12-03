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
    // servants only: <districtCode><churchCode>-<serial in church>, e.g. "M02-007". Stable once issued.
    servantCode: { type: String, default: undefined },
    status: { type: String, enum: ['active', 'suspended', 'deactivated'], default: 'active', index: true },
    statusReason: { type: String, default: '' },
    // Bumped on suspension / password change → invalidates existing sessions.
    sessionVersion: { type: Number, default: 0 },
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
