'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;

const fileRefSchema = new Schema(
  { key: String, url: String, name: String, mime: String, size: Number },
  { _id: false }
);

/** ActivityCategory doubles as the "activity type": e.g. sports categories require birth certificates. */
const categorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, unique: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },
    requiresBirthCertificate: { type: Boolean, default: false },
    color: { type: String, default: '#0F5257', match: /^#[0-9a-fA-F]{6}$/ },
    icon: { type: String, default: 'sparkle', maxlength: 30 },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

const childFieldSchema = new Schema(
  {
    key: { type: String, required: true, match: /^[a-z][a-z0-9_]{0,30}$/ },
    label: { type: String, required: true, maxlength: 80 },
    type: { type: String, enum: ['text', 'number', 'select', 'date'], default: 'text' },
    required: { type: Boolean, default: false },
    options: [{ type: String, maxlength: 80 }]
  },
  { _id: false }
);

const activitySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // short Latin code appended to servant codes, e.g. "FB" → M02-007-FB
    code: { type: String, trim: true, uppercase: true, match: /^[A-Z0-9]{2,4}$/, default: undefined },
    summary: { type: String, default: '', maxlength: 240 },
    description: { type: String, default: '', maxlength: 5000 },
    category: { type: Schema.Types.ObjectId, ref: 'ActivityCategory', required: true, index: true },
    coverImage: { type: fileRefSchema, default: null },
    attachments: [fileRefSchema],
    purchaseDeadline: { type: Date, default: null },
    registrationDeadline: { type: Date, default: null },
    // inherit → follow category.requiresBirthCertificate
    birthCertificate: { type: String, enum: ['inherit', 'required', 'not_required'], default: 'inherit' },
    childFields: [childFieldSchema],
    // individual → each child competes alone (price & capacity per child);
    // team → servants buy WHOLE teams (price & capacity per team), children are then added to those teams (Squad)
    participation: { type: String, enum: ['individual', 'team'], default: 'individual' },
    squadSize: {
      min: { type: Number, default: 1, min: 1, max: 100 },
      max: { type: Number, default: 10, min: 1, max: 100 }
    },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true }
  },
  { timestamps: true }
);
activitySchema.index({ name: 'text', summary: 'text', description: 'text' });
activitySchema.index({ code: 1 }, { unique: true, partialFilterExpression: { code: { $type: 'string' } } });

/**
 * Team: independent price and capacity per team.
 *  - registeredCount: children registered.
 *  - heldCount: seats held by unpaid/paid orders that are not yet used (only in hold_on_checkout mode).
 *  Both counters are only changed with atomic conditional updates (see services/capacity.js).
 */
const teamSchema = new Schema(
  {
    activity: { type: Schema.Types.ObjectId, ref: 'Activity', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 1000 },
    price: { type: Number, required: true, min: 0 },
    capacityMode: { type: String, enum: ['limited', 'unlimited'], default: 'limited' },
    capacity: { type: Number, default: 20, min: 0 },
    registeredCount: { type: Number, default: 0, min: 0 },
    heldCount: { type: Number, default: 0, min: 0 },
    // every division is for boys OR girls — there are no mixed teams (old 'any' teams are split at startup)
    genderRule: { type: String, enum: ['male', 'female'], required: true },
    purchaseOpen: { type: Boolean, default: true },
    registrationOpen: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);
teamSchema.index({ activity: 1, name: 1 }, { unique: true });

const ActivityCategory = mongoose.model('ActivityCategory', categorySchema);
const Activity = mongoose.model('Activity', activitySchema);
const Team = mongoose.model('Team', teamSchema);
module.exports = { ActivityCategory, Activity, Team, fileRefSchema };
