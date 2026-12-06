'use strict';
/**
 * Concurrency-safe team capacity operations.
 * Every change to Team.registeredCount / Team.heldCount goes through a single conditional
 * findOneAndUpdate, so MongoDB evaluates "is there room?" and "take the seat" atomically on the
 * document. Two parallel requests for the last seat → exactly one matches the filter.
 *
 * Occupancy = registeredCount + heldCount. If an admin lowers capacity below occupancy, every
 * "take a seat" filter fails until occupancy drops below the new capacity (nothing is deleted).
 */
const { Team } = require('../models');

const UNLIMITED = { capacityMode: 'unlimited' };

function roomFor(n) {
  return { $or: [UNLIMITED, { $expr: { $lte: [{ $add: ['$registeredCount', '$heldCount', n] }, '$capacity'] } }] };
}

/** Hold `qty` seats at checkout (hold_on_checkout mode). */
async function holdSeats(teamId, qty) {
  return Team.findOneAndUpdate({ _id: teamId, ...roomFor(qty) }, { $inc: { heldCount: qty } }, { new: true });
}

/** Release held seats (order cancelled). */
async function releaseSeats(teamId, qty) {
  if (!qty) return;
  const r = await Team.updateOne({ _id: teamId, heldCount: { $gte: qty } }, { $inc: { heldCount: -qty } });
  if (!r.modifiedCount) await Team.updateOne({ _id: teamId }, { $set: { heldCount: 0 } });
}

/** Convert one of this order's held seats into a registration. Still blocked if capacity was lowered below registrations. */
async function consumeHeldSeat(teamId) {
  return Team.findOneAndUpdate(
    {
      _id: teamId,
      heldCount: { $gte: 1 },
      $or: [UNLIMITED, { $expr: { $lt: ['$registeredCount', '$capacity'] } }]
    },
    { $inc: { heldCount: -1, registeredCount: 1 } },
    { new: true }
  );
}

/** Take a free (un-held) seat. */
async function takeFreeSeat(teamId) {
  return Team.findOneAndUpdate({ _id: teamId, ...roomFor(1) }, { $inc: { registeredCount: 1 } }, { new: true });
}

/** Undo a registration seat. If `backToHeld`, the seat returns to the order's hold. */
async function releaseRegisteredSeat(teamId, backToHeld = false) {
  const inc = backToHeld ? { registeredCount: -1, heldCount: 1 } : { registeredCount: -1 };
  await Team.updateOne({ _id: teamId, registeredCount: { $gte: 1 } }, { $inc: inc });
}

function describe(team) {
  const t = team.toObject ? team.toObject() : team;
  const unlimited = t.capacityMode === 'unlimited';
  const occupied = (t.registeredCount || 0) + (t.heldCount || 0);
  const remaining = unlimited ? null : Math.max(0, t.capacity - occupied);
  return {
    capacityMode: t.capacityMode,
    capacity: unlimited ? null : t.capacity,
    registeredCount: t.registeredCount || 0,
    heldCount: t.heldCount || 0,
    remaining,
    isFull: !unlimited && remaining === 0,
    overCapacity: !unlimited && (t.registeredCount || 0) > t.capacity,
    utilization: unlimited || !t.capacity ? null : Math.round((occupied / t.capacity) * 100)
  };
}

module.exports = { holdSeats, releaseSeats, consumeHeldSeat, takeFreeSeat, releaseRegisteredSeat, describe };
