'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;

/**
 * A participating team (فريق مشارك) entered by a servant for a team-based activity.
 * Each team is its own unit with its own members and a code built from
 *   <church code><activity code><NN>  e.g. E02FB01 = church E02, football, team 01 of that church.
 * Numbering is per church + activity, so two servants of the same church get FB01, FB02, …
 * memberCount is only changed through atomic conditional updates (max team size enforced on the server).
 */
const squadSchema = new Schema(
  {
    activity: { type: Schema.Types.ObjectId, ref: 'Activity', required: true, index: true },
    team: { type: Schema.Types.ObjectId, ref: 'Team', required: true, index: true }, // the division (e.g. بنين – أولى وثانية)
    servant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    church: { type: Schema.Types.ObjectId, ref: 'Church', required: true, index: true },
    district: { type: Schema.Types.ObjectId, ref: 'District', default: null, index: true },
    number: { type: Number, required: true, min: 1 },
    code: { type: String, required: true, unique: true },
    memberCount: { type: Number, default: 0, min: 0 },
    // the purchased team unit this team was created from (null for teams of older per-child purchases)
    order: { type: Schema.Types.ObjectId, ref: 'Order', default: null, index: true },
    orderItem: { type: Schema.Types.ObjectId, default: null, index: true }
  },
  { timestamps: true }
);
squadSchema.index({ church: 1, activity: 1, number: 1 }, { unique: true });

module.exports = mongoose.model('Squad', squadSchema);
