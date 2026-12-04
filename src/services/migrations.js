'use strict';
/**
 * Idempotent data migrations run at startup.
 *
 * splitMixedTeams: boys and girls are now always separate. Every old mixed team (genderRule "any")
 * becomes a boys' team, and a girls' twin is created with the same price and capacity. Everything
 * that belongs to girls moves to the twin:
 *   - order items and cart items of female servants,
 *   - registrations of girls, and participating teams (Squad) of female servants.
 * The twin's counters are then recomputed from what moved, so no seat is lost or counted twice.
 */
const { Team, Order, Cart, ChildRegistration, Squad, User } = require('../models');

function cleanName(name) {
  return String(name).replace(/\s*[-–]?\s*(مختلط|مختلطة|للجميع|عام)\s*$/u, '').trim() || String(name).trim();
}

async function uniqueName(activityId, wanted, exceptId) {
  let name = wanted;
  for (let i = 2; await Team.exists({ activity: activityId, name, _id: { $ne: exceptId } }); i++) name = `${wanted} (${i})`;
  return name;
}

/** Recomputes a team's counters from the orders and registrations that point at it. */
async function recountTeam(teamId) {
  const orders = await Order.find({ status: 'active', 'items.team': teamId }).select('items').lean();
  let held = 0;
  let teamUnits = 0;
  orders.forEach((o) => o.items.forEach((i) => {
    if (String(i.team) !== String(teamId)) return;
    held += i.heldSeats || 0;
    if (i.unit === 'team') teamUnits += i.registeredCount || 0;
  }));
  const childRegs = await ChildRegistration.countDocuments({ team: teamId, status: 'registered' });
  // child units: one seat per child; team units: one seat per created team (children of those don't use seats)
  const regsInTeamUnits = await ChildRegistration.countDocuments({ team: teamId, status: 'registered', squad: { $in: await Squad.distinct('_id', { team: teamId, orderItem: { $ne: null } }) } });
  await Team.updateOne({ _id: teamId }, { $set: { heldCount: held, registeredCount: childRegs - regsInTeamUnits + teamUnits } });
}

async function splitMixedTeams() {
  const mixed = await Team.find({ genderRule: { $nin: ['male', 'female'] } }).lean();
  for (const t of mixed) {
    const base = cleanName(t.name);
    const boysName = await uniqueName(t.activity, `${base} – بنين`, t._id);
    await Team.updateOne({ _id: t._id }, { $set: { genderRule: 'male', name: boysName } });
    const girlsName = await uniqueName(t.activity, `${base} – بنات`, t._id);
    const twin = await Team.create({
      activity: t.activity, name: girlsName, description: t.description, price: t.price,
      capacityMode: t.capacityMode, capacity: t.capacity, genderRule: 'female',
      purchaseOpen: t.purchaseOpen, registrationOpen: t.registrationOpen, sortOrder: (t.sortOrder || 0), isActive: t.isActive
    });

    const women = new Set((await User.find({ role: 'servant', gender: 'female' }).select('_id').lean()).map((u) => String(u._id)));
    // order items of female servants
    for (const o of await Order.find({ 'items.team': t._id }).select('servant').lean()) {
      if (!women.has(String(o.servant))) continue;
      await Order.updateOne({ _id: o._id }, { $set: { 'items.$[i].team': twin._id, 'items.$[i].teamName': girlsName } }, { arrayFilters: [{ 'i.team': t._id }] });
    }
    // cart items of female servants
    for (const c of await Cart.find({ 'items.team': t._id }).select('servant').lean()) {
      if (!women.has(String(c.servant))) continue;
      await Cart.updateOne({ _id: c._id }, { $set: { 'items.$[i].team': twin._id } }, { arrayFilters: [{ 'i.team': t._id }] });
    }
    // girls' registrations and female servants' participating teams
    await ChildRegistration.updateMany({ team: t._id, gender: 'female' }, { $set: { team: twin._id } });
    await Squad.updateMany({ team: t._id, servant: { $in: [...women] } }, { $set: { team: twin._id } });
    await recountTeam(t._id);
    await recountTeam(twin._id);
  }
  return mixed.length;
}

module.exports = { splitMixedTeams, recountTeam };
