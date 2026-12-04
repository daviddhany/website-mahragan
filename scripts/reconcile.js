'use strict';
/**
 * Recomputes the denormalized counters from source records (safe to run any time):
 *   Team.registeredCount  ← count of active ChildRegistrations
 *   Team.heldCount        ← Σ OrderItem.heldSeats of active orders
 *   OrderItem.registeredCount / remaining ← active registrations per order item
 * Usage: node scripts/reconcile.js            (report only)
 *        node scripts/reconcile.js --fix      (write corrections)
 */
const env = require('../src/config/env');
const { connectDB } = require('../src/config/db');
const { Team, Order, ChildRegistration } = require('../src/models');

(async () => {
  await connectDB(env.mongoUri);
  const fix = process.argv.includes('--fix');
  let issues = 0;

  const regByItem = new Map((await ChildRegistration.aggregate([
    { $match: { status: 'registered' } }, { $group: { _id: '$orderItem', n: { $sum: 1 } } }
  ])).map((r) => [String(r._id), r.n]));

  for (const order of await Order.find()) {
    let dirty = false;
    for (const item of order.items) {
      const n = regByItem.get(String(item._id)) || 0;
      const held = order.status === 'active' && order.reservationMode === 'hold_on_checkout' ? Math.max(0, item.quantity - n) : 0;
      if (item.registeredCount !== n || item.remaining !== item.quantity - n || item.heldSeats !== held) {
        issues++;
        console.log(`order ${order.orderNumber} / ${item.teamName}: registered ${item.registeredCount}→${n}, remaining ${item.remaining}→${item.quantity - n}, held ${item.heldSeats}→${held}`);
        Object.assign(item, { registeredCount: n, remaining: item.quantity - n, heldSeats: held });
        dirty = true;
      }
    }
    if (dirty && fix) await order.save();
  }

  const regByTeam = new Map((await ChildRegistration.aggregate([
    { $match: { status: 'registered' } }, { $group: { _id: '$team', n: { $sum: 1 } } }
  ])).map((r) => [String(r._id), r.n]));
  const heldByTeam = new Map((await Order.aggregate([
    { $match: { status: 'active' } }, { $unwind: '$items' }, { $group: { _id: '$items.team', n: { $sum: '$items.heldSeats' } } }
  ])).map((r) => [String(r._id), r.n]));

  for (const t of await Team.find()) {
    const reg = regByTeam.get(String(t._id)) || 0;
    const held = heldByTeam.get(String(t._id)) || 0;
    if (t.registeredCount !== reg || t.heldCount !== held) {
      issues++;
      console.log(`team ${t.name}: registered ${t.registeredCount}→${reg}, held ${t.heldCount}→${held}`);
      if (fix) await Team.updateOne({ _id: t._id }, { $set: { registeredCount: reg, heldCount: held } });
    }
  }
  if (fix) {
    const s = await require('../src/services/squads').recountSquads();
    if (s) { issues += s; console.log(`participating teams: fixed ${s} member counter(s)`); }
  }
  console.log(issues ? `${issues} inconsistencies ${fix ? 'fixed' : 'found (run with --fix)'}` : '✓ all counters consistent');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
