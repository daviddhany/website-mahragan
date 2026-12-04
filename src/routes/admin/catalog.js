'use strict';
const express = require('express');
const { ActivityCategory, Activity, Team, Order, ChildRegistration } = require('../../models');
const { asyncHandler, httpError, escapeRegex } = require('../../utils/http');
const v = require('../../utils/validate');
const { requirePerm, can } = require('../../middleware/auth');
const { upload, limits } = require('../../middleware/security');
const { audit } = require('../../services/core');
const storage = require('../../services/storage');
const { describe } = require('../../services/capacity');
const { requiresBirthCertificate } = require('../../services/catalog');
const { readCode, nextActivityCode } = require('../../services/codes');

function dupActivityCode(e) {
  if (e && e.code === 11000) throw httpError(409, 'كود النشاط مستخدم في نشاط آخر');
  throw e;
}

const router = express.Router();

/* ─────────────── Categories ─────────────── */
router.get('/categories', requirePerm('activities.manage'), asyncHandler(async (req, res) => {
  const cats = await ActivityCategory.find().sort({ sortOrder: 1, name: 1 }).lean();
  const counts = await Activity.aggregate([{ $group: { _id: '$category', n: { $sum: 1 } } }]);
  const cm = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json(cats.map((c) => ({ ...c, activities: cm.get(String(c._id)) || 0 })));
}));

function readCategory(b) {
  const name = v.str(b.name, { max: 80 });
  if (name.length < 2) throw httpError(400, 'اسم التصنيف مطلوب');
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#0F5257';
  return {
    name, description: v.str(b.description, { max: 500 }), requiresBirthCertificate: v.bool(b.requiresBirthCertificate),
    color, icon: v.str(b.icon, { max: 30 }) || 'sparkle', sortOrder: v.int(b.sortOrder, { min: 0, max: 9999 }) || 0,
    isActive: b.isActive === undefined ? true : v.bool(b.isActive)
  };
}
router.post('/categories', requirePerm('activities.manage'), asyncHandler(async (req, res) => {
  const cat = await ActivityCategory.create(readCategory(req.body));
  await audit(req, 'category.create', 'ActivityCategory', cat._id, `إضافة تصنيف ${cat.name}`);
  res.status(201).json(cat);
}));
router.put('/categories/:id', requirePerm('activities.manage'), asyncHandler(async (req, res) => {
  const data = readCategory(req.body);
  const cat = await ActivityCategory.findByIdAndUpdate(v.objectId(req.params.id), data, { new: true, runValidators: true });
  if (!cat) throw httpError(404, 'التصنيف غير موجود');
  await audit(req, 'category.update', 'ActivityCategory', cat._id, `تعديل تصنيف ${cat.name}`, data);
  res.json(cat);
}));

/* ─────────────── Activities ─────────────── */
router.get('/activities', requirePerm('activities.manage', 'capacity.manage', 'pricing.manage'), asyncHandler(async (req, res) => {
  const filter = {};
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.name = new RegExp(escapeRegex(q), 'i');
  const cat = v.optionalObjectId(req.query.category);
  if (cat) filter.category = cat;
  const acts = await Activity.find(filter).populate('category', 'name color requiresBirthCertificate').sort({ sortOrder: 1, createdAt: -1 }).lean();
  const teams = await Team.find({ activity: { $in: acts.map((a) => a._id) } }).lean();
  res.json(acts.map((a) => {
    const ts = teams.filter((t) => String(t.activity) === String(a._id));
    return {
      ...a, requiresBirthCertificateEffective: requiresBirthCertificate(a, a.category),
      teamsCount: ts.length, registered: ts.reduce((s, t) => s + t.registeredCount, 0)
    };
  }));
}));

router.get('/activities/:id', requirePerm('activities.manage', 'capacity.manage', 'pricing.manage'), asyncHandler(async (req, res) => {
  const a = await Activity.findById(v.objectId(req.params.id)).populate('category').lean();
  if (!a) throw httpError(404, 'النشاط غير موجود');
  const teams = await Team.find({ activity: a._id }).sort({ sortOrder: 1, name: 1 }).lean();
  res.json({ ...a, teams: teams.map((t) => ({ ...t, ...describe(t) })) });
}));

function readChildFields(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw || '[]'); } catch { throw httpError(400, 'الحقول الإضافية غير صالحة'); }
  }
  if (!Array.isArray(list)) return [];
  return list.slice(0, 10).map((f, i) => {
    const label = v.str(f.label, { max: 80 });
    if (!label) throw httpError(400, 'اسم الحقل الإضافي مطلوب');
    return {
      key: /^[a-z][a-z0-9_]{0,30}$/.test(f.key || '') ? f.key : `field_${i + 1}`,
      label, type: v.oneOf(f.type, ['text', 'number', 'select', 'date'], 'text'), required: v.bool(f.required),
      options: Array.isArray(f.options) ? f.options.map((o) => v.str(o, { max: 80 })).filter(Boolean).slice(0, 30) : []
    };
  });
}

async function readActivity(b) {
  const name = v.str(b.name, { max: 120 });
  if (name.length < 2) throw httpError(400, 'اسم النشاط مطلوب');
  const category = await ActivityCategory.findById(v.objectId(b.category, 'التصنيف')).lean();
  if (!category) throw httpError(400, 'التصنيف غير موجود');
  const purchaseDeadline = v.date(b.purchaseDeadline);
  const registrationDeadline = v.date(b.registrationDeadline);
  return {
    name, category: category._id, code: readCode(b.code, { activity: true }), summary: v.str(b.summary, { max: 240 }), description: v.str(b.description, { max: 5000 }),
    purchaseDeadline, registrationDeadline,
    birthCertificate: v.oneOf(b.birthCertificate, ['inherit', 'required', 'not_required'], 'inherit'),
    childFields: readChildFields(b.childFields),
    participation: v.oneOf(b.participation, ['individual', 'team'], 'individual'),
    squadSize: (() => {
      const max = v.int(b.squadMax, { min: 1, max: 100 }) || 10;
      const min = Math.min(max, v.int(b.squadMin, { min: 1, max: 100 }) || 1);
      return { min, max };
    })(),
    sortOrder: v.int(b.sortOrder, { min: 0, max: 9999 }) || 0,
    isActive: b.isActive === undefined ? true : v.bool(b.isActive)
  };
}

const coverUpload = [limits.upload, upload.fields([{ name: 'cover', maxCount: 1 }, { name: 'attachments', maxCount: 4 }])];
async function attachFiles(req, activity) {
  const files = req.files || {};
  if (files.cover && files.cover[0]) {
    const old = activity.coverImage && activity.coverImage.key;
    activity.coverImage = await storage.save(files.cover[0], { visibility: 'public', folder: 'covers', allowed: storage.IMAGE_TYPES });
    if (old) await storage.remove(old);
  }
  for (const f of files.attachments || []) {
    activity.attachments.push(await storage.save(f, { visibility: 'public', folder: 'attachments' }));
  }
}

router.post('/activities', requirePerm('activities.manage'), ...coverUpload, asyncHandler(async (req, res) => {
  const data = await readActivity(req.body);
  data.code = data.code || await nextActivityCode();
  const activity = new Activity(data);
  await attachFiles(req, activity);
  await activity.save().catch(dupActivityCode);
  await audit(req, 'activity.create', 'Activity', activity._id, `إضافة نشاط ${activity.name}`);
  res.status(201).json(activity);
}));

router.put('/activities/:id', requirePerm('activities.manage'), ...coverUpload, asyncHandler(async (req, res) => {
  const activity = await Activity.findById(v.objectId(req.params.id));
  if (!activity) throw httpError(404, 'النشاط غير موجود');
  const data = await readActivity(req.body);
  if (!data.code) delete data.code; // blank → keep current code
  const before = { purchaseDeadline: activity.purchaseDeadline, registrationDeadline: activity.registrationDeadline, isActive: activity.isActive };
  Object.assign(activity, data);
  if (v.bool(req.body.removeCover) && activity.coverImage) {
    await storage.remove(activity.coverImage.key);
    activity.coverImage = null;
  }
  const removeIdx = String(req.body.removeAttachments || '').split(',').map(Number).filter((n) => Number.isInteger(n));
  if (removeIdx.length) {
    for (const i of removeIdx) if (activity.attachments[i]) await storage.remove(activity.attachments[i].key);
    activity.attachments = activity.attachments.filter((_, i) => !removeIdx.includes(i));
  }
  await attachFiles(req, activity);
  await activity.save().catch(dupActivityCode);
  if (activity.participation === 'team') await require('../../services/squads').autoAssignSquads(activity._id);
  await audit(req, 'activity.update', 'Activity', activity._id, `تعديل نشاط ${activity.name}`, { before });
  res.json(activity);
}));

router.delete('/activities/:id', requirePerm('activities.manage'), asyncHandler(async (req, res) => {
  const id = v.objectId(req.params.id);
  if (await Order.exists({ 'items.activity': id })) {
    throw httpError(409, 'لا يمكن حذف نشاط له طلبات. يمكنك إيقافه بدلاً من ذلك.');
  }
  const a = await Activity.findByIdAndDelete(id);
  if (!a) throw httpError(404, 'النشاط غير موجود');
  await Team.deleteMany({ activity: id });
  if (a.coverImage) await storage.remove(a.coverImage.key);
  await audit(req, 'activity.delete', 'Activity', id, `حذف نشاط ${a.name}`);
  res.json({ ok: true });
}));

/* ─────────────── Teams (independent price + capacity) ─────────────── */
router.get('/teams', requirePerm('activities.manage', 'capacity.manage', 'pricing.manage'), asyncHandler(async (req, res) => {
  const filter = {};
  const act = v.optionalObjectId(req.query.activity);
  if (act) filter.activity = act;
  const teams = await Team.find(filter).populate({ path: 'activity', select: 'name category participation', populate: { path: 'category', select: 'name' } })
    .sort({ activity: 1, sortOrder: 1 }).lean();
  let out = teams.map((t) => ({
    _id: t._id, name: t.name, description: t.description, price: t.price, genderRule: t.genderRule,
    isActive: t.isActive, purchaseOpen: t.purchaseOpen, registrationOpen: t.registrationOpen, sortOrder: t.sortOrder,
    activity: t.activity && { _id: t.activity._id, name: t.activity.name, participation: t.activity.participation, category: t.activity.category && t.activity.category.name },
    ...describe(t)
  }));
  if (req.query.state === 'full') out = out.filter((t) => t.isFull);
  if (req.query.state === 'over') out = out.filter((t) => t.overCapacity);
  res.json(out);
}));

function readGender(g) {
  const r = v.oneOf(g, ['male', 'female'], null);
  if (!r) throw httpError(400, 'اختر لمن هذا الفريق: بنين أو بنات (لا توجد فرق مختلطة)');
  return r;
}
function readTeamBase(b) {
  const name = v.str(b.name, { max: 120 });
  if (name.length < 1) throw httpError(400, 'اسم الفريق مطلوب');
  return {
    name, description: v.str(b.description, { max: 1000 }),
    genderRule: readGender(b.genderRule),
    purchaseOpen: b.purchaseOpen === undefined ? true : v.bool(b.purchaseOpen),
    registrationOpen: b.registrationOpen === undefined ? true : v.bool(b.registrationOpen),
    isActive: b.isActive === undefined ? true : v.bool(b.isActive),
    sortOrder: v.int(b.sortOrder, { min: 0, max: 9999 }) || 0
  };
}
function readCapacity(b) {
  const capacityMode = v.oneOf(b.capacityMode, ['limited', 'unlimited'], 'limited');
  const capacity = capacityMode === 'unlimited' ? 0 : v.int(b.capacity, { min: 0, max: 100000 });
  if (capacityMode === 'limited' && capacity === null) throw httpError(400, 'السعة يجب أن تكون رقماً صحيحاً ≥ 0');
  return { capacityMode, capacity };
}
function readPrice(b) {
  const price = v.money(b.price);
  if (price === null) throw httpError(400, 'السعر غير صالح');
  return price;
}

router.post('/teams', requirePerm('activities.manage'), asyncHandler(async (req, res) => {
  const activity = await Activity.findById(v.objectId(req.body.activity, 'النشاط')).lean();
  if (!activity) throw httpError(404, 'النشاط غير موجود');
  const team = await Team.create({ activity: activity._id, ...readTeamBase(req.body), price: readPrice(req.body), ...readCapacity(req.body) });
  await audit(req, 'team.create', 'Team', team._id, `إضافة فريق ${team.name} إلى ${activity.name}`, {
    price: team.price, capacityMode: team.capacityMode, capacity: team.capacity
  });
  res.status(201).json({ ...team.toObject(), ...describe(team) });
}));

/** Edits a team. Price changes need pricing.manage; capacity changes need capacity.manage. Both audited. */
router.put('/teams/:id', requirePerm('activities.manage', 'capacity.manage', 'pricing.manage'), asyncHandler(async (req, res) => {
  const team = await Team.findById(v.objectId(req.params.id));
  if (!team) throw httpError(404, 'الفريق غير موجود');
  const b = req.body || {};
  const changes = {};
  if (can(req, 'activities.manage')) Object.assign(team, readTeamBase({ ...team.toObject(), ...b }));

  if (b.price !== undefined) {
    const price = readPrice(b);
    if (price !== team.price) {
      if (!can(req, 'pricing.manage')) throw httpError(403, 'تعديل السعر يتطلب صلاحية الأسعار');
      changes.price = { from: team.price, to: price };
      team.price = price;
    }
  }
  if (b.capacityMode !== undefined || b.capacity !== undefined) {
    const cap = readCapacity({ capacityMode: b.capacityMode ?? team.capacityMode, capacity: b.capacity ?? team.capacity });
    if (cap.capacityMode !== team.capacityMode || (cap.capacityMode === 'limited' && cap.capacity !== team.capacity)) {
      if (!can(req, 'capacity.manage')) throw httpError(403, 'تعديل السعة يتطلب صلاحية السعة');
      changes.capacity = { from: { mode: team.capacityMode, capacity: team.capacity }, to: { mode: cap.capacityMode, capacity: cap.capacity } };
      // Only the config fields are set; the counters are never touched here (no registration is deleted).
      await Team.updateOne({ _id: team._id }, { $set: cap });
      team.capacityMode = cap.capacityMode;
      team.capacity = cap.capacity;
    }
  }
  // Write config fields only – registeredCount/heldCount are owned by the atomic capacity service.
  const set = {};
  for (const k of ['name', 'description', 'genderRule', 'purchaseOpen', 'registrationOpen', 'isActive', 'sortOrder', 'price', 'capacityMode', 'capacity']) set[k] = team[k];
  await Team.updateOne({ _id: team._id }, { $set: set });
  const fresh = await Team.findById(team._id).lean();
  if (changes.price) await audit(req, 'team.price_change', 'Team', team._id, `تغيير سعر ${team.name}: ${changes.price.from} ← ${changes.price.to}`, changes.price);
  if (changes.capacity) await audit(req, 'team.capacity_change', 'Team', team._id, `تغيير سعة ${team.name}`, changes.capacity);
  await audit(req, 'team.update', 'Team', team._id, `تعديل فريق ${team.name}`);
  const d = describe(fresh);
  res.json({ ...fresh, ...d, warning: d.overCapacity ? 'السعة الجديدة أقل من عدد المسجلين حالياً. لن يتم حذف أي تسجيل، وسيتم منع التسجيلات الجديدة حتى يقل العدد عن السعة.' : (d.remaining === 0 ? 'الفريق مكتمل الآن ولن يقبل تسجيلات جديدة.' : null) });
}));

router.delete('/teams/:id', requirePerm('activities.manage'), asyncHandler(async (req, res) => {
  const id = v.objectId(req.params.id);
  if (await Order.exists({ 'items.team': id }) || await ChildRegistration.exists({ team: id })) {
    throw httpError(409, 'لا يمكن حذف فريق له طلبات أو تسجيلات. يمكنك إيقافه بدلاً من ذلك.');
  }
  const t = await Team.findByIdAndDelete(id);
  if (!t) throw httpError(404, 'الفريق غير موجود');
  await audit(req, 'team.delete', 'Team', id, `حذف فريق ${t.name}`);
  res.json({ ok: true });
}));

module.exports = router;
