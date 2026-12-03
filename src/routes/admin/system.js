'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const { User, Role, District, Church, RegistrationPhase, SystemSettings, AuditLog } = require('../../models');
const { asyncHandler, httpError, paginate, escapeRegex } = require('../../utils/http');
const v = require('../../utils/validate');
const { requirePerm } = require('../../middleware/auth');
const { upload, limits } = require('../../middleware/security');
const { audit, getSettings, invalidateSettings, invalidateRoles, getRoleMap, realtime } = require('../../services/core');
const { securityEvent } = require('../../services/securityLog');
const storage = require('../../services/storage');
const { PERMISSIONS } = require('../../config/permissions');
const { passwordProblem } = require('../auth');
const { readCode, nextChurchCode, nextDistrictCode } = require('../../services/codes');
const { seatStatus, defaultLimits } = require('../../services/churchSeats');

/** Optional per-church override: blank → null (use the default). */
function readOverride(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = v.int(val, { min: 0, max: 1000 });
  if (n === null) throw httpError(400, 'حد الخدام للكنيسة يجب أن يكون رقماً صحيحاً أو فارغاً');
  return n;
}

/** Turns a duplicate-key error on a code into a clear message. */
function dupCode(e) {
  if (e && e.code === 11000) {
    throw httpError(409, /code/.test(JSON.stringify(e.keyPattern || {})) ? 'هذا الكود مستخدم بالفعل، اختر كوداً آخر' : 'الاسم مستخدم بالفعل');
  }
  throw e;
}

const router = express.Router();

/* ─────────────── Districts & churches ─────────────── */
router.get('/districts', requirePerm('geo.manage', 'servants.view'), asyncHandler(async (req, res) => {
  const districts = await District.find().sort({ sortOrder: 1, name: 1 }).lean();
  const churches = await Church.find().sort({ name: 1 }).lean();
  const settings = await getSettings(true);
  const servants = await User.aggregate([{ $match: { role: 'servant' } }, { $group: { _id: '$church', n: { $sum: 1 } } }]);
  const sm = new Map(servants.map((s) => [String(s._id), s.n]));
  res.json(districts.map((d) => ({
    ...d,
    churches: churches.filter((c) => String(c.district) === String(d._id)).map((c) => ({ ...c, servants: sm.get(String(c._id)) || 0, seats: seatStatus(c, settings) }))
  })));
}));
router.post('/districts', requirePerm('geo.manage'), asyncHandler(async (req, res) => {
  const name = v.str(req.body.name, { max: 80 });
  if (name.length < 2) throw httpError(400, 'اسم المنطقة مطلوب');
  const code = readCode(req.body.code) || await nextDistrictCode();
  const d = await District.create({ name, code, sortOrder: v.int(req.body.sortOrder, { min: 0, max: 999 }) || 0 }).catch(dupCode);
  await audit(req, 'district.create', 'District', d._id, `إضافة منطقة ${name}`);
  res.status(201).json(d);
}));
router.put('/districts/:id', requirePerm('geo.manage'), asyncHandler(async (req, res) => {
  const name = v.str(req.body.name, { max: 80 });
  if (name.length < 2) throw httpError(400, 'اسم المنطقة مطلوب');
  const set = { name, isActive: v.bool(req.body.isActive), sortOrder: v.int(req.body.sortOrder, { min: 0, max: 999 }) || 0 };
  const code = readCode(req.body.code);
  if (code) set.code = code;
  const d = await District.findByIdAndUpdate(v.objectId(req.params.id), set, { new: true, runValidators: true }).catch(dupCode);
  if (!d) throw httpError(404, 'المنطقة غير موجودة');
  await audit(req, 'district.update', 'District', d._id, `تعديل منطقة ${name}`, { isActive: d.isActive });
  res.json(d);
}));
router.post('/churches', requirePerm('geo.manage'), asyncHandler(async (req, res) => {
  const name = v.str(req.body.name, { max: 120 });
  if (name.length < 2) throw httpError(400, 'اسم الكنيسة مطلوب');
  const district = await District.findById(v.objectId(req.body.district, 'المنطقة')).lean();
  if (!district) throw httpError(400, 'المنطقة غير موجودة');
  const code = readCode(req.body.code) || await nextChurchCode(district._id);
  const c = await Church.create({ name, district: district._id, code, maxMale: readOverride(req.body.maxMale), maxFemale: readOverride(req.body.maxFemale) }).catch(dupCode);
  await audit(req, 'church.create', 'Church', c._id, `إضافة كنيسة ${name}`);
  res.status(201).json(c);
}));
router.put('/churches/:id', requirePerm('geo.manage'), asyncHandler(async (req, res) => {
  const name = v.str(req.body.name, { max: 120 });
  if (name.length < 2) throw httpError(400, 'اسم الكنيسة مطلوب');
  const district = await District.findById(v.objectId(req.body.district, 'المنطقة')).lean();
  if (!district) throw httpError(400, 'المنطقة غير موجودة');
  const set = { name, district: district._id, isActive: v.bool(req.body.isActive), maxMale: readOverride(req.body.maxMale), maxFemale: readOverride(req.body.maxFemale) };
  const code = readCode(req.body.code);
  if (code) set.code = code;
  const c = await Church.findByIdAndUpdate(v.objectId(req.params.id), set, { new: true, runValidators: true }).catch(dupCode);
  if (!c) throw httpError(404, 'الكنيسة غير موجودة');
  await audit(req, 'church.update', 'Church', c._id, `تعديل كنيسة ${name}`, { isActive: c.isActive });
  res.json(c);
}));

/* ─────────────── Registration phases ─────────────── */
router.get('/phases', requirePerm('settings.manage'), asyncHandler(async (req, res) => {
  res.json(await RegistrationPhase.find().sort({ startsAt: 1 }).lean());
}));
function readPhase(b) {
  const name = v.str(b.name, { max: 80 });
  const startsAt = v.date(b.startsAt);
  const endsAt = v.date(b.endsAt);
  if (!name || !startsAt || !endsAt || endsAt <= startsAt) throw httpError(400, 'أدخل اسماً وتاريخ بداية ونهاية صحيحين');
  return { name, scope: v.oneOf(b.scope, ['purchase', 'registration'], 'registration'), startsAt, endsAt, isActive: b.isActive === undefined ? true : v.bool(b.isActive) };
}
router.post('/phases', requirePerm('settings.manage'), asyncHandler(async (req, res) => {
  const p = await RegistrationPhase.create(readPhase(req.body));
  await audit(req, 'phase.create', 'RegistrationPhase', p._id, `إضافة فترة ${p.name}`);
  res.status(201).json(p);
}));
router.put('/phases/:id', requirePerm('settings.manage'), asyncHandler(async (req, res) => {
  const p = await RegistrationPhase.findByIdAndUpdate(v.objectId(req.params.id), readPhase(req.body), { new: true });
  if (!p) throw httpError(404, 'غير موجودة');
  await audit(req, 'phase.update', 'RegistrationPhase', p._id, `تعديل فترة ${p.name}`);
  res.json(p);
}));
router.delete('/phases/:id', requirePerm('settings.manage'), asyncHandler(async (req, res) => {
  await RegistrationPhase.deleteOne({ _id: v.objectId(req.params.id) });
  await audit(req, 'phase.delete', 'RegistrationPhase', req.params.id, 'حذف فترة');
  res.json({ ok: true });
}));

/* ─────────────── Settings ─────────────── */
const boolOr = (val, fallback) => (val === undefined ? !!fallback : v.bool(val));
const intOr = (val, fallback) => {
  if (val === undefined || val === '') return fallback;
  const n = v.int(val, { min: 0, max: 1000 });
  if (n === null) throw httpError(400, 'الحد الأقصى للخدام يجب أن يكون رقماً صحيحاً من 0 إلى 1000');
  return n;
};
const strOr = (val, fallback, max) => (val === undefined ? fallback || '' : v.str(val, { max }));
router.get('/settings', requirePerm('settings.manage'), asyncHandler(async (req, res) => {
  res.json(await getSettings(true));
}));
router.put('/settings', requirePerm('settings.manage'), limits.upload, upload.single('qrImage'), asyncHandler(async (req, res) => {
  const b = req.body || {};
  const before = await getSettings(true);
  const set = {
    festivalName: v.str(b.festivalName, { max: 120 }) || before.festivalName,
    festivalYear: v.str(b.festivalYear, { max: 10 }) || before.festivalYear,
    marketplaceOpen: boolOr(b.marketplaceOpen, before.marketplaceOpen),
    registrationOpen: boolOr(b.registrationOpen, before.registrationOpen),
    reservationMode: v.oneOf(b.reservationMode, ['hold_on_checkout', 'none'], before.reservationMode),
    enforceServantGender: boolOr(b.enforceServantGender, before.enforceServantGender),
    childPhoneRequired: boolOr(b.childPhoneRequired, before.childPhoneRequired),
    requireStaffMfa: boolOr(b.requireStaffMfa, before.requireStaffMfa),
    maxQuantityPerItem: v.int(b.maxQuantityPerItem, { min: 1, max: 500 }) || before.maxQuantityPerItem,
    'servantLimits.male': intOr(b.servantLimitMale, defaultLimits(before).male),
    'servantLimits.female': intOr(b.servantLimitFemale, defaultLimits(before).female),
    'instapay.accountName': strOr(b.instapayAccountName, before.instapay.accountName, 120),
    'instapay.address': strOr(b.instapayAddress, before.instapay.address, 120),
    'instapay.phone': strOr(b.instapayPhone, before.instapay.phone, 20),
    'instapay.instructions': strOr(b.instapayInstructions, before.instapay.instructions, 2000),
    supportHours: strOr(b.supportHours, before.supportHours, 120)
  };
  if (b.faq !== undefined) {
    let faq = b.faq;
    if (typeof faq === 'string') { try { faq = JSON.parse(faq); } catch { faq = []; } }
    set.faq = (Array.isArray(faq) ? faq : []).slice(0, 40).map((f) => ({ q: v.str(f.q, { max: 300 }), a: v.str(f.a, { max: 2000 }) })).filter((f) => f.q && f.a);
  }
  if (req.file) {
    set['instapay.qrImage'] = await storage.save(req.file, { visibility: 'public', folder: 'instapay', allowed: storage.IMAGE_TYPES });
    if (before.instapay && before.instapay.qrImage) await storage.remove(before.instapay.qrImage.key);
  } else if (v.bool(b.removeQr)) set['instapay.qrImage'] = null;
  await SystemSettings.updateOne({ key: 'main' }, { $set: set });
  invalidateSettings();
  const after = await getSettings(true);
  const changed = Object.keys(set).filter((k) => {
    const path = k.split('.');
    const a = path.reduce((o, p) => (o ? o[p] : undefined), before);
    const bb = path.reduce((o, p) => (o ? o[p] : undefined), after);
    return JSON.stringify(a) !== JSON.stringify(bb);
  });
  if (changed.length) await audit(req, 'settings.update', 'SystemSettings', 'main', `تعديل الإعدادات: ${changed.join('، ')}`, { changed });
  res.json(after);
}));

/* ─────────────── Staff users ─────────────── */
router.get('/users', requirePerm('users.manage'), asyncHandler(async (req, res) => {
  const roles = await getRoleMap();
  const staffKeys = [...roles.values()].filter((r) => r.isStaff).map((r) => r.key);
  const filter = { role: { $in: staffKeys } };
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.$or = [{ fullName: new RegExp(escapeRegex(q), 'i') }, { phone: new RegExp(escapeRegex(q), 'i') }];
  const users = await User.find(filter).sort({ createdAt: -1 }).lean();
  res.json(users.map((u) => ({ _id: u._id, fullName: u.fullName, phone: u.phone, email: u.email, role: u.role, status: u.status, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt, mfaEnabled: !!u.mfaEnabled, mustChangePassword: !!u.mustChangePassword })));
}));

async function staffRole(key) {
  const role = (await getRoleMap()).get(key);
  if (!role || !role.isStaff) throw httpError(400, 'الدور غير صالح');
  return role;
}

/**
 * Anti privilege-escalation: an actor may only hand out (or manage holders of) permissions they hold
 * themselves. Only "*" (super admin) can create/edit super admins or roles with permissions it lacks.
 */
function canGrant(req, perms) {
  if (req.perms.has('*')) return true;
  return (perms || []).every((p) => p !== '*' && req.perms.has(p));
}
function denyEscalation(req, what) {
  securityEvent('privilege_escalation_blocked', req, { what, summary: `محاولة تصعيد صلاحيات: ${what}` }, { persist: true });
  return httpError(403, 'لا يمكنك منح أو إدارة صلاحيات أعلى من صلاحياتك', 'ESCALATION');
}

router.post('/users', requirePerm('users.manage'), asyncHandler(async (req, res) => {
  const b = req.body || {};
  const fullName = v.normalizeName(b.fullName);
  const phone = v.phone(b.phone);
  if (fullName.length < 3) throw httpError(400, 'الاسم مطلوب');
  if (!phone) throw httpError(400, 'رقم الموبايل غير صحيح');
  const email = v.str(b.email, { max: 120 }).toLowerCase();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw httpError(400, 'البريد الإلكتروني غير صحيح');
  const role = await staffRole(b.role);
  if (!canGrant(req, role.permissions)) throw denyEscalation(req, `create user with role ${role.key}`);
  const pw = passwordProblem(b.password);
  if (pw) throw httpError(400, pw);
  if (await User.exists({ phone })) throw httpError(409, 'رقم الموبايل مستخدم');
  // the admin-chosen password is temporary: the new staff member must replace it at first login
  const u = await User.create({ fullName, phone, email: email || undefined, role: role.key, mustChangePassword: true, passwordHash: await bcrypt.hash(b.password, 12) });
  await audit(req, 'user.create', 'User', u._id, `إنشاء حساب موظف ${fullName} (${role.name})`, { role: role.key });
  res.status(201).json({ _id: u._id });
}));

router.put('/users/:id', requirePerm('users.manage'), asyncHandler(async (req, res) => {
  const u = await User.findById(v.objectId(req.params.id));
  if (!u || u.role === 'servant') throw httpError(404, 'المستخدم غير موجود');
  const b = req.body || {};
  const before = { role: u.role, status: u.status };
  // you can only manage accounts whose powers you already have (protects super admins from delegated managers)
  const currentRole = (await getRoleMap()).get(u.role);
  if (!canGrant(req, currentRole ? currentRole.permissions : ['*'])) throw denyEscalation(req, `manage user with role ${u.role}`);
  if (b.fullName) u.fullName = v.normalizeName(b.fullName);
  if (b.role && b.role !== u.role) {
    if (String(u._id) === String(req.user._id)) throw httpError(400, 'لا يمكنك تغيير دورك بنفسك');
    const target = await staffRole(b.role);
    if (!canGrant(req, target.permissions)) throw denyEscalation(req, `assign role ${target.key}`);
    u.role = target.key;
    u.sessionVersion += 1;
  }
  if (b.status && b.status !== u.status) {
    if (String(u._id) === String(req.user._id)) throw httpError(400, 'لا يمكنك إيقاف حسابك');
    u.status = v.oneOf(b.status, ['active', 'suspended', 'deactivated'], u.status);
    u.sessionVersion += 1;
  }
  if (b.password) {
    const pw = passwordProblem(b.password);
    if (pw) throw httpError(400, pw);
    u.passwordHash = await bcrypt.hash(b.password, 12);
    u.sessionVersion += 1;
    u.mustChangePassword = String(u._id) !== String(req.user._id); // admin-set passwords are temporary
  }
  if (v.bool(b.resetMfa) && u.mfaEnabled) {
    u.mfaEnabled = false;
    u.mfaSecret = null;
    u.mfaLastStep = 0;
    u.sessionVersion += 1;
  }
  if (u.role !== 'super_admin' && before.role === 'super_admin') {
    const supers = await User.countDocuments({ role: 'super_admin', status: 'active', _id: { $ne: u._id } });
    if (!supers) throw httpError(400, 'يجب أن يبقى مدير عام واحد على الأقل');
  }
  await u.save();
  if (u.sessionVersion !== undefined) realtime.kickUser(u._id);
  if (v.bool(b.resetMfa)) await audit(req, 'user.mfa_reset', 'User', u._id, `إعادة ضبط التحقق بخطوتين لـ ${u.fullName}`);
  if (before.role !== u.role) await audit(req, 'user.role_change', 'User', u._id, `تغيير دور ${u.fullName}: ${before.role} ← ${u.role}`, { from: before.role, to: u.role });
  if (before.status !== u.status) await audit(req, 'user.status_change', 'User', u._id, `تغيير حالة ${u.fullName} إلى ${u.status}`);
  if (b.password) await audit(req, 'user.password_reset', 'User', u._id, `إعادة تعيين كلمة مرور ${u.fullName}`);
  res.json({ ok: true });
}));

/* ─────────────── Roles ─────────────── */
router.get('/roles', requirePerm('roles.manage', 'users.manage'), asyncHandler(async (req, res) => {
  const roles = await Role.find().sort({ isSystem: -1, name: 1 }).lean();
  const counts = await User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]);
  const cm = new Map(counts.map((c) => [c._id, c.n]));
  res.json({ roles: roles.map((r) => ({ ...r, users: cm.get(r.key) || 0 })), permissions: PERMISSIONS });
}));
function readPerms(list) {
  return (Array.isArray(list) ? list : []).filter((p) => Object.prototype.hasOwnProperty.call(PERMISSIONS, p));
}
router.post('/roles', requirePerm('roles.manage'), asyncHandler(async (req, res) => {
  const key = v.str(req.body.key, { max: 40 }).toLowerCase();
  const name = v.str(req.body.name, { max: 80 });
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(key) || !name) throw httpError(400, 'أدخل مفتاحاً لاتينياً واسماً للدور');
  const permissions = readPerms(req.body.permissions);
  if (!canGrant(req, permissions)) throw denyEscalation(req, `create role ${key}`);
  const r = await Role.create({ key, name, description: v.str(req.body.description, { max: 300 }), permissions, isStaff: true });
  invalidateRoles();
  await audit(req, 'role.create', 'Role', r._id, `إنشاء دور ${name}`, { permissions: r.permissions });
  res.status(201).json(r);
}));
router.put('/roles/:id', requirePerm('roles.manage'), asyncHandler(async (req, res) => {
  const r = await Role.findById(v.objectId(req.params.id));
  if (!r) throw httpError(404, 'الدور غير موجود');
  if (r.key === 'super_admin' || r.key === 'servant') throw httpError(400, 'لا يمكن تعديل صلاحيات هذا الدور');
  const permissions = readPerms(req.body.permissions);
  if (!req.perms.has('*') && r.key === req.user.role) throw denyEscalation(req, 'edit own role');
  if (!canGrant(req, r.permissions) || !canGrant(req, permissions)) throw denyEscalation(req, `edit role ${r.key}`);
  const before = [...r.permissions];
  if (req.body.name) r.name = v.str(req.body.name, { max: 80 });
  if (req.body.description !== undefined) r.description = v.str(req.body.description, { max: 300 });
  r.permissions = permissions;
  await r.save();
  invalidateRoles();
  const holders = await User.find({ role: r.key }).select('_id').lean();
  holders.forEach((h) => realtime.kickUser(h._id)); // live sockets re-auth with the new permissions
  await audit(req, 'role.update', 'Role', r._id, `تعديل صلاحيات ${r.name}`, { before, after: r.permissions });
  res.json(r);
}));

/* ─────────────── Audit log ─────────────── */
router.get('/audit', requirePerm('audit.view'), asyncHandler(async (req, res) => {
  const { page, limit, skip } = paginate(req.query);
  const filter = {};
  const action = v.str(req.query.action, { max: 60 });
  if (action) filter.action = new RegExp(`^${escapeRegex(action)}`);
  const entity = v.str(req.query.entity, { max: 40 });
  if (entity) filter.entity = entity;
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.$or = [{ summary: new RegExp(escapeRegex(q), 'i') }, { actorName: new RegExp(escapeRegex(q), 'i') }];
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AuditLog.countDocuments(filter)
  ]);
  res.json({ items, total, page, limit });
}));

module.exports = router;
