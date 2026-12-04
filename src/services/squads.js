'use strict';
/**
 * Participating teams (Squad) for team-based activities.
 *   church code  = <district code><church code>   e.g. E02  (unique per church)
 *   team code    = <church code><activity code><NN> e.g. E02FB01
 * NN is allocated atomically per church + activity, so codes never collide even when two servants
 * of the same church create teams at the same moment.
 */
const { Squad, Church, District, Activity, Counter, ChildRegistration, Order } = require('../models');
const capacity = require('./capacity');
const { httpError } = require('../utils/http');

async function churchFullCode(churchId) {
  const church = await Church.findById(churchId).lean();
  if (!church) throw httpError(400, 'الكنيسة غير موجودة');
  const district = await District.findById(church.district).lean();
  if (!church.code || !district || !district.code) {
    await require('./codes').ensureCodes();
    return churchFullCode(churchId);
  }
  return { code: `${district.code}${church.code}`, church, district };
}

/** Creates the next team of a church in an activity (division = Team). */
async function createSquad({ servant, activity, team, order = null, orderItem = null }) {
  const act = activity.code ? activity : await Activity.findById(activity._id || activity).lean();
  if (!act || act.participation !== 'team') throw httpError(400, 'هذا النشاط فردي ولا يحتاج إلى فرق');
  if (!servant.church) throw httpError(400, 'حسابك غير مرتبط بكنيسة');
  const { code: churchCode, church } = await churchFullCode(servant.church);
  for (let attempt = 0; attempt < 5; attempt++) {
    const c = await Counter.findOneAndUpdate({ _id: `squad-${church._id}-${act._id}` }, { $inc: { seq: 1 } }, { upsert: true, new: true });
    try {
      return await Squad.create({
        activity: act._id, team, servant: servant._id, church: church._id, district: church.district,
        number: c.seq, code: `${churchCode}${act.code}${String(c.seq).padStart(2, '0')}`, order, orderItem
      });
    } catch (e) {
      if (e.code !== 11000) throw e; // number/code already used (e.g. codes renamed) → take the next one
    }
  }
  throw httpError(409, 'تعذّر إنشاء فريق جديد، حاول مرة أخرى');
}

/**
 * Team activities are bought per WHOLE team: once an order is paid, every purchased team unit becomes
 * a participating team with its own code (5 teams bought → 5 codes). Each creation atomically
 * consumes one unit of the order item and one team place on the division, so it is safe to call
 * repeatedly and concurrently. Returns how many teams were created.
 */
async function materializeSquads(orderOrId, servant) {
  const order = orderOrId && orderOrId.items ? orderOrId : await Order.findById(orderOrId).lean();
  if (!order || order.status !== 'active' || order.paymentStatus !== 'confirmed') return 0;
  let created = 0;
  for (const item of order.items) {
    if (item.unit !== 'team') continue;
    const activity = await Activity.findById(item.activity).lean();
    if (!activity) continue;
    for (let guard = 0; guard < item.quantity; guard++) {
      // 1) take one purchased team unit (prefer a seat held at checkout)
      let usedHeld = true;
      let r = await Order.updateOne(
        { _id: order._id, status: 'active', paymentStatus: 'confirmed', items: { $elemMatch: { _id: item._id, remaining: { $gt: 0 }, heldSeats: { $gt: 0 } } } },
        { $inc: { 'items.$.remaining': -1, 'items.$.registeredCount': 1, 'items.$.heldSeats': -1 } }
      );
      if (!r.modifiedCount) {
        usedHeld = false;
        r = await Order.updateOne(
          { _id: order._id, status: 'active', paymentStatus: 'confirmed', items: { $elemMatch: { _id: item._id, remaining: { $gt: 0 } } } },
          { $inc: { 'items.$.remaining': -1, 'items.$.registeredCount': 1 } }
        );
      }
      if (!r.modifiedCount) break; // every purchased team already exists
      const undoOrder = () => Order.updateOne({ _id: order._id, 'items._id': item._id },
        { $inc: { 'items.$.remaining': 1, 'items.$.registeredCount': -1, ...(usedHeld ? { 'items.$.heldSeats': 1 } : {}) } });
      // 2) take one team place in the division (capacity counts teams for team activities)
      const seat = usedHeld ? await capacity.consumeHeldSeat(item.team) : await capacity.takeFreeSeat(item.team);
      if (!seat) { await undoOrder(); break; }
      // 3) create the team with its code
      try {
        const servantDoc = servant || { _id: order.servant, church: (await require('../models').User.findById(order.servant).select('church').lean()).church };
        await createSquad({ servant: servantDoc, activity, team: item.team, order: order._id, orderItem: item._id });
        created++;
      } catch (e) {
        await capacity.releaseRegisteredSeat(item.team, usedHeld);
        await undoOrder();
        throw e;
      }
    }
  }
  return created;
}

/** Takes one place in a team (atomic: never exceeds the activity's max team size). */
async function joinSquad(squadId, max) {
  const r = await Squad.findOneAndUpdate({ _id: squadId, memberCount: { $lt: max } }, { $inc: { memberCount: 1 } }, { new: true });
  if (!r) throw httpError(409, `الفريق مكتمل (الحد الأقصى ${max} أعضاء). أنشئ فريقاً جديداً.`, 'SQUAD_FULL');
  return r;
}
async function leaveSquad(squadId) {
  if (!squadId) return;
  await Squad.updateOne({ _id: squadId, memberCount: { $gte: 1 } }, { $inc: { memberCount: -1 } });
}

/**
 * Groups registrations of team activities that have no team yet (e.g. activity switched to "team"
 * after children were registered) into teams per servant + division, filling up to the max size.
 * Idempotent; run at startup and after an activity is switched to team mode.
 */
async function autoAssignSquads(activityId) {
  const filter = { participation: 'team' };
  if (activityId) filter._id = activityId;
  let assigned = 0;
  for (const act of await Activity.find(filter).lean()) {
    if (!act.code) continue;
    const max = (act.squadSize && act.squadSize.max) || 10;
    const regs = await ChildRegistration.find({ activity: act._id, status: 'registered', squad: null })
      .populate('servant', 'church').sort({ createdAt: 1 }).lean();
    const groups = new Map();
    regs.forEach((r) => {
      const k = `${r.servant._id}-${r.team}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    for (const list of groups.values()) {
      const servant = list[0].servant;
      if (!servant.church) continue;
      for (const r of list) {
        let squad = await Squad.findOne({ servant: servant._id, activity: act._id, team: r.team, memberCount: { $lt: max } }).sort({ number: 1 });
        if (!squad) squad = await createSquad({ servant, activity: act, team: r.team });
        const joined = await Squad.findOneAndUpdate({ _id: squad._id, memberCount: { $lt: max } }, { $inc: { memberCount: 1 } });
        if (!joined) continue;
        await ChildRegistration.updateOne({ _id: r._id, squad: null }, { $set: { squad: squad._id } });
        assigned++;
      }
    }
  }
  return assigned;
}

/** Recomputes memberCount from registrations (used by reconcile). */
async function recountSquads() {
  const counts = new Map((await ChildRegistration.aggregate([
    { $match: { status: 'registered', squad: { $ne: null } } }, { $group: { _id: '$squad', n: { $sum: 1 } } }
  ])).map((c) => [String(c._id), c.n]));
  let changed = 0;
  for (const s of await Squad.find().select('memberCount').lean()) {
    const n = counts.get(String(s._id)) || 0;
    if (s.memberCount !== n) { await Squad.updateOne({ _id: s._id }, { $set: { memberCount: n } }); changed++; }
  }
  return changed;
}

module.exports = { materializeSquads, churchFullCode, createSquad, joinSquad, leaveSquad, autoAssignSquads, recountSquads };
