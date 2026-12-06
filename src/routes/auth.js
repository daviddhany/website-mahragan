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
const totp = require('../services/totp');
const { securityEvent, maskIdentifier } = require('../services/securityLog');
const { getSettings, realtime } = require('../services/core');

const MAX_FAILED = 8; // per account, then locked for LOCK_MINUTES (independent of the caller's IP)
const LOCK_MINUTES = 15;

/** Counts a failed credential check; locks the account after MAX_FAILED. Returns true if it is now locked. */
async function registerFailure(req, user, reason) {
  if (!user) return false;
  const r = await User.findOneAndUpdate({ _id: user._id }, { $inc: { failedLogins: 1 } }, { new: true });
  if (r.failedLogins >= MAX_FAILED) {
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } });
    securityEvent('account_locked', req, { userId: user._id, identifier: maskIdentifier(user.phone), reason, summary: `قفل الحساب ${LOCK_MINUTES} دقيقة بعد ${MAX_FAILED} محاولات فاشلة` }, { persist: true });
    return true;
  }
  return false;
}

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
      req.session.createdAt = Date.now(); // absolute lifetime (see middleware/auth.loadUser)
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

function me(req) {
  const u = req.user;
  return {
    _id: u._id, fullName: u.fullName, phone: u.phone, phoneIntl: v.intlPhone(u.phone), email: u.email || '', emailRequired: u.role === 'servant' && !u.email, gender: u.gender, role: u.role, servantCode: u.servantCode || '', grade: u.grade || null,
    roleName: req.role ? req.role.name : '', isStaff: !!(req.role && req.role.isStaff),
    permissions: [...req.perms], district: u.district, church: u.church, createdAt: u.createdAt,
    mustChangePassword: !!u.mustChangePassword, mfaEnabled: !!u.mfaEnabled, mfaRequired: !!req.mfaRequired
  };
}

/** Public servant sign-up → account is ACTIVE immediately (no approval). */
router.post('/register', limits.register, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const fullName = v.normalizeName(b.fullName);
  const phone = v.phone(b.phone);
  const email = v.email(b.email);
  const gender = v.oneOf(b.gender, ['male', 'female'], null);
  const grade = seats.readGrade(b.grade);
  const errors = {};
  if (!grade) errors.grade = 'اختر الصف الدراسي الذي تخدمه';
  if (!v.isArabicTripleName(fullName)) errors.fullName = 'اكتب الاسم ثلاثياً فقط بالعربية: اسمك واسم الأب واسم الجد';
  if (!email) errors.email = 'اكتب بريداً إلكترونياً صحيحاً (مثال: name@gmail.com)';
  if (!phone) errors.phone = 'رقم موبايل مصري غير صحيح: اكتب 10 أرقام بعد كود مصر (مثال: 1012345678)';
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
  if (await User.exists({ email })) throw httpError(409, 'البريد الإلكتروني مسجل من قبل، سجّل الدخول', 'EMAIL_TAKEN', { email: 'البريد الإلكتروني مسجل من قبل' });
  if (await User.exists({ phone })) throw httpError(409, 'رقم الموبايل مسجل من قبل', 'PHONE_TAKEN', { phone: 'رقم الموبايل مسجل من قبل' });

  // per-church limit (male / female) – atomic; released again if account creation fails
  await seats.takeSeat(church._id, gender, grade);
  let user;
  try {
    user = await User.create({
      fullName, phone, email, gender, grade, district: district._id, church: church._id, role: 'servant', status: 'active',
      passwordHash: await bcrypt.hash(b.password, 12)
    });
  } catch (e) {
    await seats.releaseSeat(church._id, gender, grade);
    if (e.code === 11000) {
      const byEmail = e.keyPattern && e.keyPattern.email;
      throw httpError(409, byEmail ? 'البريد الإلكتروني مسجل من قبل، سجّل الدخول' : 'رقم الموبايل مسجل من قبل', byEmail ? 'EMAIL_TAKEN' : 'PHONE_TAKEN',
        byEmail ? { email: 'البريد الإلكتروني مسجل من قبل' } : { phone: 'رقم الموبايل مسجل من قبل' });
    }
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
  if (!identifier || !password) throw httpError(400, 'أدخل البريد الإلكتروني وكلمة المرور');
  // Servants sign in with their e-mail. A phone number is still accepted for staff accounts and for
  // servants created before e-mail was required (they are then asked to add one: EMAIL_REQUIRED gate).
  const phone = identifier.includes('@') ? null : v.phone(identifier);
  let user = await User.findOne(phone ? { phone } : { email: identifier }).select('+passwordHash +mfaSecret +mfaLastStep');
  if (user && phone && user.role === 'servant' && user.email) user = null; // has an e-mail → must use it
  // constant-ish time: always run bcrypt, even for unknown accounts
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (user && user.lockUntil && user.lockUntil > new Date()) {
    securityEvent('login_while_locked', req, { identifier: maskIdentifier(identifier) });
    throw httpError(429, `تم إيقاف الدخول مؤقتاً بسبب محاولات كثيرة. حاول بعد ${LOCK_MINUTES} دقيقة.`, 'ACCOUNT_LOCKED');
  }
  if (!user || !ok) {
    securityEvent('login_failed', req, { identifier: maskIdentifier(identifier), knownAccount: !!user, summary: 'محاولة دخول فاشلة' }, { persist: !!user });
    const locked = await registerFailure(req, user, 'password');
    if (locked) throw httpError(429, `تم إيقاف الدخول مؤقتاً بسبب محاولات كثيرة. حاول بعد ${LOCK_MINUTES} دقيقة.`, 'ACCOUNT_LOCKED');
    throw httpError(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة', 'BAD_CREDENTIALS');
  }
  if (user.status !== 'active') {
    throw httpError(403, user.status === 'suspended' ? 'تم إيقاف هذا الحساب. تواصل مع إدارة المهرجان.' : 'هذا الحساب غير مفعّل', 'ACCOUNT_DISABLED');
  }
  // second factor
  if (user.mfaEnabled) {
    const otp = v.str(req.body.otp, { max: 10 });
    if (!otp) throw httpError(401, 'أدخل رمز التحقق من تطبيق المصادقة', 'MFA_REQUIRED');
    let step = null;
    try { step = totp.verify(totp.decrypt(user.mfaSecret), otp); } catch { step = null; }
    if (step === null || step <= (user.mfaLastStep || 0)) {
      securityEvent('mfa_failed', req, { identifier: maskIdentifier(identifier), summary: 'رمز تحقق خاطئ' }, { persist: true });
      const locked = await registerFailure(req, user, 'otp');
      if (locked) throw httpError(429, `تم إيقاف الدخول مؤقتاً بسبب محاولات كثيرة. حاول بعد ${LOCK_MINUTES} دقيقة.`, 'ACCOUNT_LOCKED');
      throw httpError(401, 'رمز التحقق غير صحيح', 'MFA_INVALID');
    }
    user.mfaLastStep = step;
  }
  user.failedLogins = 0;
  user.lockUntil = null;
  user.lastLoginAt = new Date();
  await user.save();
  await startSession(req, user);
  const roleKey = user.role;
  const redirect = roleKey === 'servant' ? '/app' : roleKey === 'secretary' ? '/desk' : '/admin';
  res.json({ ok: true, redirect, mustChangePassword: !!user.mustChangePassword });
}));

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('mh.sid', { path: '/' });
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
    if (!v.isArabicTripleName(n)) throw httpError(400, 'اكتب الاسم ثلاثياً فقط بالعربية: اسمك واسم الأب واسم الجد');
    update.fullName = n;
  }
  if (b.email !== undefined) {
    const email = v.email(b.email);
    if (!email) throw httpError(400, 'اكتب بريداً إلكترونياً صحيحاً');
    if (await User.exists({ email, _id: { $ne: req.user._id } })) throw httpError(409, 'البريد الإلكتروني مستخدم في حساب آخر');
    update.email = email;
  }
  if (b.phone !== undefined) {
    const phone = v.phone(b.phone);
    if (!phone) throw httpError(400, 'رقم موبايل مصري غير صحيح');
    if (await User.exists({ phone, _id: { $ne: req.user._id } })) throw httpError(409, 'رقم الموبايل مستخدم في حساب آخر');
    update.phone = phone;
  }
  if (req.user.role === 'servant' && b.church) {
    const church = await Church.findOne({ _id: v.objectId(b.church, 'الكنيسة'), isActive: true }).lean();
    if (!church) throw httpError(400, 'الكنيسة غير متاحة');
    update.church = church._id;
    update.district = church.district;
  }
  const movingChurch = update.church && String(update.church) !== String(req.user.church);
  // leaving a church that is no longer on the official list → new servant code for the new church
  const recode = movingChurch && req.user.servantCode && !(await Church.exists({ _id: req.user.church, isActive: true }));
  if (movingChurch) await seats.takeSeat(update.church, req.user.gender, req.user.grade);
  try {
    await User.updateOne({ _id: req.user._id }, { $set: update });
  } catch (e) {
    if (movingChurch) await seats.releaseSeat(update.church, req.user.gender, req.user.grade);
    throw e;
  }
  if (movingChurch) await seats.releaseSeat(req.user.church, req.user.gender, req.user.grade);
  if (recode) {
    await User.updateOne({ _id: req.user._id }, { $unset: { servantCode: 1 } });
    await assignServantCode(req.user._id);
  }
  res.json({ ok: true });
}));

router.post('/me/password', requireAuth, limits.login, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (typeof currentPassword !== 'string' || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    securityEvent('password_change_failed', req, { summary: 'كلمة مرور حالية خاطئة عند التغيير' });
    await registerFailure(req, user, 'password_change');
    throw httpError(400, 'كلمة المرور الحالية غير صحيحة');
  }
  const pwErr = passwordProblem(newPassword);
  if (pwErr) throw httpError(400, pwErr);
  if (newPassword !== confirmPassword) throw httpError(400, 'كلمتا المرور غير متطابقتين');
  if (await bcrypt.compare(newPassword, user.passwordHash)) throw httpError(400, 'اختر كلمة مرور مختلفة عن الحالية');
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.sessionVersion += 1;
  user.mustChangePassword = false;
  await user.save();
  realtime.kickUser(user._id);
  await startSession(req, user);
  await audit(req, 'user.password_change', 'User', user._id, 'تغيير كلمة المرور');
  res.json({ ok: true });
}));

/* ─────────────── Two-factor authentication (TOTP) ─────────────── */
router.post('/mfa/setup', requireAuth, asyncHandler(async (req, res) => {
  if (req.user.mfaEnabled) throw httpError(409, 'التحقق بخطوتين مفعّل بالفعل');
  const secret = totp.generateSecret();
  req.session.pendingMfa = totp.encrypt(secret); // held in the session until confirmed with a valid code
  res.json({ secret, otpauth: totp.otpauthUri(secret, req.user.phone) });
}));

router.post('/mfa/enable', requireAuth, limits.login, asyncHandler(async (req, res) => {
  if (!req.session.pendingMfa) throw httpError(400, 'ابدأ إعداد التحقق بخطوتين أولاً');
  const secret = totp.decrypt(req.session.pendingMfa);
  const step = totp.verify(secret, req.body.code);
  if (step === null) throw httpError(400, 'الرمز غير صحيح. تأكد من توقيت الهاتف وحاول مرة أخرى');
  await User.updateOne({ _id: req.user._id }, { $set: { mfaEnabled: true, mfaSecret: totp.encrypt(secret), mfaLastStep: step } });
  delete req.session.pendingMfa;
  await audit(req, 'user.mfa_enabled', 'User', req.user._id, 'تفعيل التحقق بخطوتين');
  res.json({ ok: true });
}));

router.post('/mfa/disable', requireAuth, limits.login, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash +mfaSecret +mfaLastStep');
  if (!user.mfaEnabled) throw httpError(409, 'التحقق بخطوتين غير مفعّل');
  const settings = await getSettings();
  if (settings.requireStaffMfa && req.role && req.role.isStaff) throw httpError(403, 'التحقق بخطوتين إلزامي لحسابات الإدارة');
  const pwOk = typeof req.body.password === 'string' && await bcrypt.compare(req.body.password, user.passwordHash);
  let step = null;
  try { step = totp.verify(totp.decrypt(user.mfaSecret), req.body.code); } catch { step = null; }
  if (!pwOk || step === null || step <= (user.mfaLastStep || 0)) {
    await registerFailure(req, user, 'mfa_disable');
    throw httpError(400, 'كلمة المرور أو الرمز غير صحيح');
  }
  await User.updateOne({ _id: user._id }, { $set: { mfaEnabled: false, mfaSecret: null, mfaLastStep: 0 } });
  await audit(req, 'user.mfa_disabled', 'User', user._id, 'إيقاف التحقق بخطوتين');
  res.json({ ok: true });
}));

module.exports = router;
module.exports.passwordProblem = passwordProblem;
