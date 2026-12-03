'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const { User, District, Church } = require('../models');
const { asyncHandler, httpError } = require('../utils/http');
const v = require('../utils/validate');
const { limits } = require('../middleware/security');
const { requireAuth } = require('../middleware/auth');
const { audit } = require('../services/core');
const { assignServantCode } = require('../services/codes');
const seats = require('../services/churchSeats');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-password', 12);

function passwordProblem(p) {
  if (typeof p !== 'string' || p.length < 8) return 'كلمة المرور يجب ألا تقل عن 8 أحرف';
  if (p.length > 128) return 'كلمة المرور طويلة جداً';
  if (!/[A-Za-z؀-ۿ]/.test(p) || !/\d/.test(p)) return 'كلمة المرور يجب أن تحتوي على حروف وأرقام';
  return null;
}

function startSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.uid = String(user._id);
      req.session.sv = user.sessionVersion || 0;
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

function me(req) {
  const u = req.user;
  return {
    _id: u._id, fullName: u.fullName, phone: u.phone, email: u.email || '', gender: u.gender, role: u.role, servantCode: u.servantCode || '',
    roleName: req.role ? req.role.name : '', isStaff: !!(req.role && req.role.isStaff),
    permissions: [...req.perms], district: u.district, church: u.church, createdAt: u.createdAt
  };
}

/** Public servant sign-up → account is ACTIVE immediately (no approval). */
router.post('/register', limits.register, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const fullName = v.normalizeName(b.fullName);
  const phone = v.phone(b.phone);
  const gender = v.oneOf(b.gender, ['male', 'female'], null);
  const errors = {};
  if (!v.isArabicTripleName(fullName)) errors.fullName = 'اكتب الاسم ثلاثياً باللغة العربية';
  if (!phone) errors.phone = 'رقم موبايل غير صحيح (11 رقم يبدأ بـ 01)';
  if (!gender) errors.gender = 'اختر النوع';
  const pwErr = passwordProblem(b.password);
  if (pwErr) errors.password = pwErr;
  else if (b.password !== b.confirmPassword) errors.confirmPassword = 'كلمتا المرور غير متطابقتين';

  const districtId = v.optionalObjectId(b.district);
  const churchId = v.optionalObjectId(b.church);
  const district = districtId ? await District.findOne({ _id: districtId, isActive: true }).lean() : null;
  if (!district) errors.district = 'اختر المنطقة';
  const church = churchId && district ? await Church.findOne({ _id: churchId, district: district._id, isActive: true }).lean() : null;
  if (!church) errors.church = 'اختر الكنيسة التابعة للمنطقة';

  if (Object.keys(errors).length) throw httpError(400, 'راجع البيانات المدخلة', 'VALIDATION', errors);
  if (await User.exists({ phone })) throw httpError(409, 'رقم الموبايل مسجل من قبل، سجّل الدخول', 'PHONE_TAKEN', { phone: 'رقم الموبايل مسجل من قبل' });

  // per-church limit (male / female) – atomic; released again if account creation fails
  await seats.takeSeat(church._id, gender);
  let user;
  try {
    user = await User.create({
      fullName, phone, gender, district: district._id, church: church._id, role: 'servant', status: 'active',
      passwordHash: await bcrypt.hash(b.password, 12)
    });
  } catch (e) {
    await seats.releaseSeat(church._id, gender);
    if (e.code === 11000) throw httpError(409, 'رقم الموبايل مسجل من قبل، سجّل الدخول', 'PHONE_TAKEN', { phone: 'رقم الموبايل مسجل من قبل' });
    throw e;
  }
  const servantCode = await assignServantCode(user._id);
  await startSession(req, user);
  await audit({ user, ip: req.ip }, 'servant.register', 'User', user._id, `تسجيل خادم جديد: ${fullName}`);
  res.status(201).json({ ok: true, redirect: '/app', servantCode });
}));

router.post('/login', limits.login, asyncHandler(async (req, res) => {
  const identifier = v.str(req.body.identifier, { max: 120 }).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!identifier || !password) throw httpError(400, 'أدخل رقم الموبايل وكلمة المرور');
  const phone = v.phone(identifier);
  const user = await User.findOne(phone ? { phone } : { email: identifier }).select('+passwordHash');
  // constant-ish time: always run bcrypt
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw httpError(401, 'بيانات الدخول غير صحيحة', 'BAD_CREDENTIALS');
  if (user.status !== 'active') {
    throw httpError(403, user.status === 'suspended' ? 'تم إيقاف هذا الحساب. تواصل مع إدارة المهرجان.' : 'هذا الحساب غير مفعّل', 'ACCOUNT_DISABLED');
  }
  user.lastLoginAt = new Date();
  await user.save();
  await startSession(req, user);
  const roleKey = user.role;
  const redirect = roleKey === 'servant' ? '/app' : roleKey === 'secretary' ? '/desk' : '/admin';
  res.json({ ok: true, redirect });
}));

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('mh.sid');
    res.json({ ok: true });
  });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: me(req) });
});

router.patch('/me', requireAuth, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const update = {};
  if (b.fullName !== undefined) {
    const n = v.normalizeName(b.fullName);
    if (!v.isArabicTripleName(n)) throw httpError(400, 'اكتب الاسم ثلاثياً باللغة العربية');
    update.fullName = n;
  }
  if (req.user.role === 'servant' && b.church) {
    const church = await Church.findOne({ _id: v.objectId(b.church, 'الكنيسة'), isActive: true }).lean();
    if (!church) throw httpError(400, 'الكنيسة غير متاحة');
    update.church = church._id;
    update.district = church.district;
  }
  const movingChurch = update.church && String(update.church) !== String(req.user.church);
  if (movingChurch) await seats.takeSeat(update.church, req.user.gender);
  try {
    await User.updateOne({ _id: req.user._id }, { $set: update });
  } catch (e) {
    if (movingChurch) await seats.releaseSeat(update.church, req.user.gender);
    throw e;
  }
  if (movingChurch) await seats.releaseSeat(req.user.church, req.user.gender);
  res.json({ ok: true });
}));

router.post('/me/password', requireAuth, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (typeof currentPassword !== 'string' || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw httpError(400, 'كلمة المرور الحالية غير صحيحة');
  }
  const pwErr = passwordProblem(newPassword);
  if (pwErr) throw httpError(400, pwErr);
  if (newPassword !== confirmPassword) throw httpError(400, 'كلمتا المرور غير متطابقتين');
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.sessionVersion += 1;
  await user.save();
  await startSession(req, user);
  await audit(req, 'user.password_change', 'User', user._id, 'تغيير كلمة المرور');
  res.json({ ok: true });
}));

module.exports = router;
module.exports.passwordProblem = passwordProblem;
