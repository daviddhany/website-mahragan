'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;
const { fileRefSchema } = require('./Catalog');

/** A child (مخدوم) belongs to the servant who registered them. */
const childSchema = new Schema(
  {
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    nameKey: { type: String, required: true }, // normalized for duplicate detection
    gender: { type: String, enum: ['male', 'female'], required: true },
    phone: { type: String, default: '' },
    church: { type: Schema.Types.ObjectId, ref: 'Church', default: null, index: true },
    district: { type: Schema.Types.ObjectId, ref: 'District', default: null, index: true }
  },
  { timestamps: true }
);
childSchema.index({ servant: 1, nameKey: 1 }, { unique: true });
childSchema.index({ fullName: 'text' });

/** Registration of a child into a purchased team (consumes one unit of an OrderItem). */
const registrationSchema = new Schema(
  {
    child: { type: Schema.Types.ObjectId, ref: 'Child', required: true, index: true },
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderItem: { type: Schema.Types.ObjectId, required: true },
    activity: { type: Schema.Types.ObjectId, ref: 'Activity', required: true, index: true },
    team: { type: Schema.Types.ObjectId, ref: 'Team', required: true, index: true },
    // denormalized for fast admin filtering/reporting
    gender: { type: String, enum: ['male', 'female'], required: true },
    church: { type: Schema.Types.ObjectId, ref: 'Church', default: null, index: true },
    district: { type: Schema.Types.ObjectId, ref: 'District', default: null, index: true },
    birthCertificate: { type: fileRefSchema, default: null },
    squad: { type: Schema.Types.ObjectId, ref: 'Squad', default: null, index: true }, // team-based activities only
    extra: { type: Map, of: String, default: {} },
    status: { type: String, enum: ['registered', 'cancelled'], default: 'registered', index: true },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);
// A child cannot be registered twice in the same activity.
registrationSchema.index(
  { child: 1, activity: 1 },
  { unique: true, partialFilterExpression: { status: 'registered' } }
);

/** Optional global windows. If any active phase of a scope exists, that operation is only allowed inside one. */
const phaseSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    scope: { type: String, enum: ['purchase', 'registration'], required: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

const Child = mongoose.model('Child', childSchema);
const ChildRegistration = mongoose.model('ChildRegistration', registrationSchema);
const RegistrationPhase = mongoose.model('RegistrationPhase', phaseSchema);
module.exports = { Child, ChildRegistration, RegistrationPhase };
