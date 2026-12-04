'use strict';
const { Cart, Order, Payment, Team, Activity, ChildRegistration, Squad } = require('../models');
const { getSettings, phaseAllows, nextOrderNumber, audit, realtime } = require('./core');
const { purchaseBlock } = require('./catalog');
const capacity = require('./capacity');
const { httpError } = require('../utils/http');

const LOCK_TTL_MS = 60 * 1000;

async function getOrCreateCart(servantId) {
  return Cart.findOneAndUpdate({ servant: servantId }, { $setOnInsert: { servant: servantId, items: [] } }, { upsert: true, new: true });
}

/**
 * Builds the authoritative cart view from the DB: live prices, availability, subtotal, total.
 * Client-supplied prices/totals are never used.
 */
async function priceCart(cart, servant) {
  const settings = await getSettings();
  const teamIds = cart.items.map((i) => i.team);
  const teams = await Team.find({ _id: { $in: teamIds } }).lean();
  const activities = await Activity.find({ _id: { $in: teams.map((t) => t.activity) } }).populate('category', 'name color icon').lean();
  const teamMap = new Map(teams.map((t) => [String(t._id), t]));
  const actMap = new Map(activities.map((a) => [String(a._id), a]));

  let total = 0;
  const items = cart.items.map((i) => {
    const team = teamMap.get(String(i.team));
    const activity = team ? actMap.get(String(team.activity)) : null;
    const block = purchaseBlock(team, activity, settings, servant.gender);
    const cap = team ? capacity.describe(team) : null;
    let warning = null;
    if (!block && cap && cap.remaining !== null && i.quantity > cap.remaining) {
      warning = `المتاح حالياً ${cap.remaining} فقط`;
    }
    const unitPrice = team ? team.price : 0;
    const subtotal = unitPrice * i.quantity;
    if (!block) total += subtotal;
    return {
      _id: i._id,
      team: team ? { _id: team._id, name: team.name, genderRule: team.genderRule, remaining: cap.remaining, capacityMode: team.capacityMode } : null,
      activity: activity
        ? {
          _id: activity._id, name: activity.name, coverImage: activity.coverImage ? activity.coverImage.url : '',
          category: activity.category ? activity.category.name : '', color: activity.category ? activity.category.color : '',
          purchaseDeadline: activity.purchaseDeadline, registrationDeadline: activity.registrationDeadline
        }
        : null,
      quantity: i.quantity,
      // team activities: quantity = number of whole teams and the price is per team
      unit: activity && activity.participation === 'team' ? 'team' : 'child',
      squadMax: activity && activity.participation === 'team' ? ((activity.squadSize && activity.squadSize.max) || 10) : null,
      unitPrice,
      subtotal,
      available: !block,
      blockedReason: block,
      warning
    };
  });
  return {
    items,
    total,
    count: items.reduce((s, i) => s + i.quantity, 0),
    canCheckout: items.length > 0 && items.every((i) => i.available && !i.warning) && settings.marketplaceOpen,
    maxQuantityPerItem: settings.maxQuantityPerItem,
    reservationMode: settings.reservationMode
  };
}

/**
 * Checkout → exactly ONE order with N items and ONE payment record for the full amount.
 * Idempotent per (servant, checkoutKey); a cart lock blocks parallel double-submits.
 */
async function checkout(req, checkoutKey) {
  const servant = req.user;
  const existing = await Order.findOne({ servant: servant._id, checkoutKey });
  if (existing) return { order: existing, duplicate: true };

  const settings = await getSettings(true);
  if (!settings.marketplaceOpen) throw httpError(403, 'المتجر مغلق حالياً');
  if (!(await phaseAllows('purchase'))) throw httpError(403, 'فترة الشراء غير مفتوحة حالياً');

  const now = new Date();
  const cart = await Cart.findOneAndUpdate(
    { servant: servant._id, $or: [{ lockedAt: null }, { lockedAt: { $lt: new Date(now - LOCK_TTL_MS) } }] },
    { $set: { lockedAt: now } },
    { new: true }
  );
  if (!cart) {
    const again = await Order.findOne({ servant: servant._id, checkoutKey });
    if (again) return { order: again, duplicate: true };
    throw httpError(409, 'جاري تنفيذ طلب آخر، انتظر لحظات', 'CHECKOUT_IN_PROGRESS');
  }

  const held = [];
  try {
    if (!cart.items.length) throw httpError(400, 'السلة فارغة');

    // merge duplicate teams
    const merged = new Map();
    for (const i of cart.items) {
      const k = String(i.team);
      merged.set(k, (merged.get(k) || 0) + i.quantity);
    }
    const teams = await Team.find({ _id: { $in: [...merged.keys()] } }).lean();
    const activities = await Activity.find({ _id: { $in: teams.map((t) => t.activity) } }).populate('category', 'name').lean();
    const teamMap = new Map(teams.map((t) => [String(t._id), t]));
    const actMap = new Map(activities.map((a) => [String(a._id), a]));

    const items = [];
    for (const [teamId, qty] of merged) {
      const team = teamMap.get(teamId);
      const activity = team ? actMap.get(String(team.activity)) : null;
      const block = purchaseBlock(team, activity, settings, servant.gender);
      if (block) throw httpError(409, `${activity ? activity.name : 'عنصر'} – ${team ? team.name : ''}: ${block}`, 'ITEM_UNAVAILABLE');
      if (qty > settings.maxQuantityPerItem) throw httpError(400, `الحد الأقصى للكمية ${settings.maxQuantityPerItem}`);
      items.push({
        activity: activity._id, team: team._id, activityName: activity.name, teamName: team.name,
        categoryName: activity.category ? activity.category.name : '',
        quantity: qty, unitPrice: team.price, subtotal: team.price * qty, registeredCount: 0, remaining: qty, heldSeats: 0,
        unit: activity.participation === 'team' ? 'team' : 'child'
      });
    }

    // capacity: hold seats atomically, or verify availability
    for (const item of items) {
      if (settings.reservationMode === 'hold_on_checkout') {
        const ok = await capacity.holdSeats(item.team, item.quantity);
        if (!ok) throw httpError(409, `لا توجد أماكن كافية في ${item.activityName} – ${item.teamName}`, 'CAPACITY');
        held.push({ team: item.team, qty: item.quantity });
        item.heldSeats = item.quantity;
      } else {
        const cap = capacity.describe(teamMap.get(String(item.team)));
        if (cap.remaining !== null && item.quantity > cap.remaining) {
          throw httpError(409, `المتاح في ${item.activityName} – ${item.teamName} هو ${cap.remaining} فقط`, 'CAPACITY');
        }
      }
    }

    const total = items.reduce((s, i) => s + i.subtotal, 0);
    let order;
    try {
      order = await Order.create({
        orderNumber: await nextOrderNumber(),
        servant: servant._id,
        items,
        total,
        reservationMode: settings.reservationMode,
        checkoutKey
      });
    } catch (e) {
      if (e.code === 11000) {
        const dup = await Order.findOne({ servant: servant._id, checkoutKey });
        if (dup) {
          await Promise.all(held.map((h) => capacity.releaseSeats(h.team, h.qty)));
          held.length = 0;
          return { order: dup, duplicate: true };
        }
      }
      throw e;
    }
    held.length = 0; // ownership of holds moved to the order

    await Payment.create({
      order: order._id, servant: servant._id, amount: total, status: 'awaiting_payment',
      history: [{ action: 'created', by: servant._id, note: 'تم إنشاء الطلب' }]
    });
    await Cart.updateOne({ _id: cart._id }, { $set: { items: [] } });
    await audit(req, 'order.create', 'Order', order._id, `طلب جديد ${order.orderNumber} بقيمة ${total}`, { items: items.length, total });
    return { order, duplicate: false };
  } finally {
    if (held.length) await Promise.all(held.map((h) => capacity.releaseSeats(h.team, h.qty)));
    await Cart.updateOne({ _id: cart._id }, { $set: { lockedAt: null } });
  }
}

/** Cancels an order and releases its held seats. Confirmed orders with registrations cannot be cancelled. */
async function cancelOrder(req, order, reason, { byStaff }) {
  if (order.status === 'cancelled') throw httpError(409, 'الطلب ملغي بالفعل');
  if (!byStaff && !['awaiting_payment', 'rejected'].includes(order.paymentStatus)) {
    throw httpError(409, 'لا يمكن إلغاء طلب تم إرسال إثبات دفعه أو تأكيده. تواصل مع الدعم.');
  }
  const regs = await ChildRegistration.countDocuments({ order: order._id, status: 'registered' });
  if (regs > 0) throw httpError(409, 'لا يمكن إلغاء طلب له مخدومين مسجلين. ألغِ التسجيلات أولاً.');
  if (await Squad.exists({ order: order._id, memberCount: { $gt: 0 } })) throw httpError(409, 'لا يمكن إلغاء طلب في فرقه أعضاء. ألغِ التسجيلات أولاً.');

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: 'active' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: req.user._id, cancelReason: reason || '' } },
    { new: true }
  );
  if (!updated) throw httpError(409, 'الطلب ملغي بالفعل');
  for (const item of updated.items) {
    if (item.heldSeats > 0) await capacity.releaseSeats(item.team, item.heldSeats);
  }
  // purchased whole teams that were already created (empty): remove them and free their places
  for (const s of await Squad.find({ order: order._id, memberCount: 0 }).lean()) {
    const r = await Squad.deleteOne({ _id: s._id, memberCount: 0 });
    if (r.deletedCount) await capacity.releaseRegisteredSeat(s.team, false);
  }
  await Order.updateOne({ _id: order._id }, { $set: { 'items.$[].heldSeats': 0 } });
  await Payment.updateOne({ order: order._id }, { $push: { history: { action: 'cancelled', by: req.user._id, note: reason || '' } } });
  await audit(req, 'order.cancel', 'Order', order._id, `إلغاء الطلب ${order.orderNumber}`, { reason, byStaff });
  realtime.toUser(order.servant, 'order:update', { orderId: order._id, status: 'cancelled' });
  return updated;
}

module.exports = { getOrCreateCart, priceCart, checkout, cancelOrder };
