'use strict';
const { Order, Team, Activity, Child, ChildRegistration, Squad } = require('../models');
const squads = require('./squads');
const { getSettings, phaseAllows, audit } = require('./core');
const { isPast, requiresBirthCertificate, GENDER_LABEL } = require('./catalog');
const capacity = require('./capacity');
const storage = require('./storage');
const v = require('../utils/validate');
const { httpError } = require('../utils/http');

function nameKey(name) {
  return v.normalizeName(name)
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[ً-ْ]/g, '');
}

/** Validates organizer-defined extra fields of an activity. */
function readExtra(activity, body) {
  const extra = {};
  for (const f of activity.childFields || []) {
    const raw = v.str(body[`extra_${f.key}`], { max: 200 });
    if (f.required && !raw) throw httpError(400, `حقل "${f.label}" مطلوب`);
    if (raw && f.type === 'select' && !f.options.includes(raw)) throw httpError(400, `قيمة "${f.label}" غير صالحة`);
    if (raw && f.type === 'number' && !Number.isFinite(Number(v.normalizeDigits(raw)))) throw httpError(400, `"${f.label}" يجب أن يكون رقماً`);
    if (raw) extra[f.key] = raw;
  }
  return extra;
}

async function loadContext(servantId, orderId, itemId) {
  const order = await Order.findOne({ _id: orderId, servant: servantId });
  if (!order) throw httpError(404, 'الطلب غير موجود');
  const item = order.items.id(itemId);
  if (!item) throw httpError(404, 'العنصر غير موجود في الطلب');
  const [team, activity] = await Promise.all([
    Team.findById(item.team).lean(),
    Activity.findById(item.activity).populate('category').lean()
  ]);
  return { order, item, team, activity };
}

/** Every eligibility rule, checked on the server. Returns null if allowed, else Arabic reason. */
function registrationBlock({ order, item, team, activity }, settings) {
  if (order.status !== 'active') return 'الطلب ملغي';
  if (order.paymentStatus !== 'confirmed') return 'لا يمكن التسجيل قبل تأكيد الدفع';
  if (!settings.registrationOpen) return 'تسجيل المخدومين مغلق حالياً';
  if (!activity || !activity.isActive) return 'النشاط غير متاح';
  if (!team || !team.isActive) return 'الفريق غير متاح';
  if (!team.registrationOpen) return 'التسجيل مغلق لهذا الفريق';
  if (isPast(activity.registrationDeadline)) return 'انتهى موعد التسجيل لهذا النشاط';
  // whole-team purchases: children join the purchased teams, they do not use purchased units
  if ((item.unit || 'child') === 'child' && item.remaining <= 0) return 'استنفدت الكمية المشتراة لهذا العنصر';
  return null;
}

async function register(req, body, file) {
  const servant = req.user;
  const orderId = v.objectId(body.orderId, 'الطلب');
  const itemId = v.objectId(body.itemId, 'العنصر');
  const settings = await getSettings(true);
  const ctx = await loadContext(servant._id, orderId, itemId);
  const block = registrationBlock(ctx, settings);
  if (block) throw httpError(409, block, 'NOT_ELIGIBLE');
  if (!(await phaseAllows('registration'))) throw httpError(403, 'فترة التسجيل غير مفتوحة حالياً');
  const { team, activity, order } = ctx;

  // ── child data
  let child;
  if (body.childId) {
    child = await Child.findOne({ _id: v.objectId(body.childId, 'المخدوم'), servant: servant._id });
    if (!child) throw httpError(404, 'المخدوم غير موجود');
  } else {
    const fullName = v.normalizeName(body.fullName);
    if (!v.isArabicTripleName(fullName)) throw httpError(400, 'اكتب اسم المخدوم ثلاثياً فقط بالعربية: اسمه واسم الأب واسم الجد');
    // boys and girls are separate: a خادم registers boys and a خادمة registers girls
    const gender = v.oneOf(body.gender, ['male', 'female'], null) || servant.gender;
    if (!gender) throw httpError(400, 'اختر النوع');
    let phone = '';
    if (body.phone) {
      phone = v.phone(body.phone);
      if (!phone) throw httpError(400, 'رقم موبايل مصري غير صحيح: اكتب 10 أرقام بعد كود مصر (مثال: 1012345678)');
    } else if (settings.childPhoneRequired) throw httpError(400, 'رقم موبايل المخدوم مطلوب');
    const key = nameKey(fullName);
    child = await Child.findOne({ servant: servant._id, nameKey: key });
    if (child && child.gender !== gender) throw httpError(409, 'يوجد مخدوم بنفس الاسم ونوع مختلف لديك');
    if (!child) {
      try {
        child = await Child.create({
          servant: servant._id, fullName, nameKey: key, gender, phone, church: servant.church, district: servant.district
        });
      } catch (e) {
        if (e.code !== 11000) throw e;
        child = await Child.findOne({ servant: servant._id, nameKey: key });
      }
    } else if (phone && !child.phone) {
      child.phone = phone;
      await child.save();
    }
  }

  if (team.genderRule !== child.gender) {
    throw httpError(409, `هذا الفريق مخصص لـ${GENDER_LABEL[team.genderRule] || 'نوع آخر'} فقط`, 'GENDER');
  }
  if (servant.gender && child.gender !== servant.gender) {
    throw httpError(409, servant.gender === 'male' ? 'الخادم يسجّل البنين فقط' : 'الخادمة تسجّل البنات فقط', 'GENDER');
  }
  if (await ChildRegistration.exists({ child: child._id, activity: activity._id, status: 'registered' })) {
    throw httpError(409, `${child.fullName} مسجل بالفعل في ${activity.name}`, 'DUPLICATE_REGISTRATION');
  }
  const needsCert = requiresBirthCertificate(activity, activity.category);
  if (needsCert && !file) throw httpError(400, 'شهادة الميلاد مطلوبة لأنشطة الرياضة', 'BIRTH_CERT_REQUIRED');
  const extra = readExtra(activity, body);

  // team-based activity → the child must join one of this servant's teams for this division
  let squad = null;
  const maxSquad = (activity.squadSize && activity.squadSize.max) || 10;
  const wholeTeams = ctx.item.unit === 'team';
  if (activity.participation === 'team' || wholeTeams) {
    if (!body.squadId) throw httpError(400, 'اختر الفريق الذي سينضم إليه المخدوم', 'SQUAD_REQUIRED');
    const sq = { _id: v.objectId(body.squadId, 'الفريق'), servant: servant._id, activity: activity._id, team: team._id };
    if (wholeTeams) sq.orderItem = itemId; // only the teams bought in this order item
    squad = await Squad.findOne(sq).lean();
    if (!squad) throw httpError(404, 'الفريق غير موجود');
    if (squad.memberCount >= maxSquad) throw httpError(409, `الفريق ${squad.code} مكتمل (${maxSquad} أعضاء)`, 'SQUAD_FULL');
  }

  if (wholeTeams) {
    // the team (and its place) was already paid for and created: the child only takes a place in it
    await squads.joinSquad(squad._id, maxSquad);
    let cert = null;
    try {
      if (file) cert = await storage.save(file, { visibility: 'private', folder: 'birth-certificates' });
      const reg = await ChildRegistration.create({
        child: child._id, servant: servant._id, order: order._id, orderItem: itemId, activity: activity._id, team: team._id,
        gender: child.gender, church: child.church, district: child.district, birthCertificate: cert, extra, squad: squad._id
      });
      await audit(req, 'registration.create', 'ChildRegistration', reg._id, `تسجيل ${child.fullName} في ${activity.name} – فريق ${squad.code}`);
      return reg;
    } catch (e) {
      await squads.leaveSquad(squad._id);
      if (cert) await storage.remove(cert.key);
      if (e.code === 11000) throw httpError(409, `${child.fullName} مسجل بالفعل في ${activity.name}`, 'DUPLICATE_REGISTRATION');
      throw e;
    }
  }

  // ── 1) consume one purchased unit atomically (prefer a held seat)
  let usedHeld = true;
  let r = await Order.updateOne(
    { _id: order._id, servant: servant._id, status: 'active', paymentStatus: 'confirmed', items: { $elemMatch: { _id: itemId, remaining: { $gt: 0 }, heldSeats: { $gt: 0 } } } },
    { $inc: { 'items.$.remaining': -1, 'items.$.registeredCount': 1, 'items.$.heldSeats': -1 } }
  );
  if (!r.modifiedCount) {
    usedHeld = false;
    r = await Order.updateOne(
      { _id: order._id, servant: servant._id, status: 'active', paymentStatus: 'confirmed', items: { $elemMatch: { _id: itemId, remaining: { $gt: 0 } } } },
      { $inc: { 'items.$.remaining': -1, 'items.$.registeredCount': 1 } }
    );
  }
  if (!r.modifiedCount) throw httpError(409, 'لا يمكن تجاوز الكمية المشتراة', 'QUANTITY_EXCEEDED');

  const undoOrder = () => Order.updateOne(
    { _id: order._id, 'items._id': itemId },
    { $inc: { 'items.$.remaining': 1, 'items.$.registeredCount': -1, ...(usedHeld ? { 'items.$.heldSeats': 1 } : {}) } }
  );

  // ── 2) take a team seat atomically (capacity guard)
  const seat = usedHeld ? await capacity.consumeHeldSeat(team._id) : await capacity.takeFreeSeat(team._id);
  if (!seat) {
    await undoOrder();
    throw httpError(409, 'الفريق مكتمل العدد، لا توجد أماكن متاحة حالياً', 'TEAM_FULL');
  }
  const undoSeat = () => capacity.releaseRegisteredSeat(team._id, usedHeld);

  // ── 2b) take a place in the chosen participating team (atomic max size)
  if (squad) {
    try { await squads.joinSquad(squad._id, maxSquad); } catch (e) { await undoSeat(); await undoOrder(); throw e; }
  }

  // ── 3) store certificate + create registration
  let cert = null;
  try {
    if (file) cert = await storage.save(file, { visibility: 'private', folder: 'birth-certificates' });
    const reg = await ChildRegistration.create({
      child: child._id, servant: servant._id, order: order._id, orderItem: itemId, activity: activity._id, team: team._id,
      gender: child.gender, church: child.church, district: child.district, birthCertificate: cert, extra,
      squad: squad ? squad._id : null
    });
    await audit(req, 'registration.create', 'ChildRegistration', reg._id, `تسجيل ${child.fullName} في ${activity.name} – ${team.name}`);
    return reg;
  } catch (e) {
    if (squad) await squads.leaveSquad(squad._id);
    await undoSeat();
    await undoOrder();
    if (cert) await storage.remove(cert.key);
    if (e.code === 11000) throw httpError(409, `${child.fullName} مسجل بالفعل في ${activity.name}`, 'DUPLICATE_REGISTRATION');
    throw e;
  }
}

/** Cancels a registration and returns the unit to the order item (and the seat to the hold if applicable). */
async function cancelRegistration(req, reg) {
  const updated = await ChildRegistration.findOneAndUpdate(
    { _id: reg._id, status: 'registered' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: req.user._id } },
    { new: true }
  );
  if (!updated) throw httpError(409, 'التسجيل ملغي بالفعل');
  const order = await Order.findById(reg.order);
  const item = order && order.items.id(reg.orderItem);
  if (item && item.unit === 'team') {
    // whole-team purchase: the team keeps its paid place, the child just leaves it
    if (reg.squad) await squads.leaveSquad(reg.squad);
    await audit(req, 'registration.cancel', 'ChildRegistration', reg._id, 'إلغاء تسجيل مخدوم', { child: String(reg.child) });
    return updated;
  }
  const backToHeld = order && order.status === 'active' && order.reservationMode === 'hold_on_checkout';
  await Order.updateOne(
    { _id: reg.order, 'items._id': reg.orderItem },
    { $inc: { 'items.$.remaining': 1, 'items.$.registeredCount': -1, ...(backToHeld ? { 'items.$.heldSeats': 1 } : {}) } }
  );
  await capacity.releaseRegisteredSeat(reg.team, backToHeld);
  if (reg.squad) await squads.leaveSquad(reg.squad);
  await audit(req, 'registration.cancel', 'ChildRegistration', reg._id, 'إلغاء تسجيل مخدوم', { child: String(reg.child) });
  return updated;
}

/** Edit permitted info (name / phone / extra / certificate). Servants only before the deadline. */
async function editRegistration(req, reg, body, file, { byStaff }) {
  const activity = await Activity.findById(reg.activity).populate('category').lean();
  if (!byStaff && isPast(activity.registrationDeadline)) throw httpError(409, 'انتهى موعد التعديل لهذا النشاط');
  if (reg.status !== 'registered') throw httpError(409, 'لا يمكن تعديل تسجيل ملغي');
  const child = await Child.findById(reg.child);
  const changes = {};
  if (body.fullName !== undefined) {
    const fullName = v.normalizeName(body.fullName);
    if (!v.isArabicTripleName(fullName)) throw httpError(400, 'اكتب اسم المخدوم ثلاثياً فقط بالعربية: اسمه واسم الأب واسم الجد');
    if (fullName !== child.fullName) {
      changes.fullName = [child.fullName, fullName];
      child.fullName = fullName;
      child.nameKey = nameKey(fullName);
    }
  }
  if (body.phone !== undefined) {
    const phone = body.phone ? v.phone(body.phone) : '';
    if (body.phone && !phone) throw httpError(400, 'رقم الموبايل غير صحيح');
    changes.phone = [child.phone, phone];
    child.phone = phone;
  }
  await child.save();
  // move to another of the same servant's teams (same activity + division)
  if (body.squadId && String(body.squadId) !== String(reg.squad || '')) {
    if (activity.participation !== 'team') throw httpError(400, 'هذا النشاط فردي');
    const target = await Squad.findOne({ _id: v.objectId(body.squadId, 'الفريق'), servant: reg.servant, activity: reg.activity, team: reg.team }).lean();
    // whole-team purchases: a child can only move between teams of the same purchase
    const cur = reg.squad ? await Squad.findById(reg.squad).select('orderItem').lean() : null;
    if (target && cur && String(cur.orderItem || '') !== String(target.orderItem || '')) throw httpError(409, 'يمكن النقل فقط بين فرق نفس الطلب');
    if (!target) throw httpError(404, 'الفريق غير موجود');
    await squads.joinSquad(target._id, (activity.squadSize && activity.squadSize.max) || 10);
    if (reg.squad) await squads.leaveSquad(reg.squad);
    changes.squad = [String(reg.squad || ''), String(target._id)];
    reg.squad = target._id;
  }
  if (Object.keys(body).some((k) => k.startsWith('extra_'))) {
    reg.extra = readExtra(activity, body);
    changes.extra = true;
  }
  let oldCert = null;
  if (file) {
    oldCert = reg.birthCertificate && reg.birthCertificate.key;
    reg.birthCertificate = await storage.save(file, { visibility: 'private', folder: 'birth-certificates' });
    changes.birthCertificate = true;
  }
  await reg.save();
  if (oldCert) await storage.remove(oldCert);
  await audit(req, 'registration.update', 'ChildRegistration', reg._id, `تعديل تسجيل ${child.fullName}`, { changes, byStaff });
  return reg;
}

module.exports = { register, cancelRegistration, editRegistration, registrationBlock, nameKey };
