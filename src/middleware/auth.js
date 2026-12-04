'use strict';
const { User } = require('../models');
const { getRoleMap, getSettings } = require('../services/core');
const env = require('../config/env');
const { httpError } = require('../utils/http');

/** Loads req.user + req.perms from the session. Kills sessions of suspended users / stale versions. */
async function loadUser(req, res, next) {
  try {
    req.user = null;
    req.perms = new Set();
    const uid = req.session && req.session.uid;
    if (!uid) return next();
    const user = await User.findById(uid).lean();
    if (!user || user.status !== 'active' || user.sessionVersion !== req.session.sv) {
      return req.session.destroy(() => next());
    }
    // absolute session lifetime (rolling cookies alone would let a session live forever)
    if (!req.session.createdAt) req.session.createdAt = Date.now();
    if (Date.now() - req.session.createdAt > env.sessionAbsoluteMs) {
      return req.session.destroy(() => next());
    }
    const roles = await getRoleMap();
    const role = roles.get(user.role);
    req.user = user;
    req.role = role || { key: user.role, permissions: [], isStaff: false };
    req.perms = new Set(req.role.permissions || []);
    if (req.role.isStaff && !user.mfaEnabled) {
      const settings = await getSettings();
      req.mfaRequired = !!settings.requireStaffMfa;
    }
    next();
  } catch (e) {
    next(e);
  }
}

/**
 * Account gate: while a temporary password is in force (or staff must enrol in 2FA), every API is
 * blocked except the few needed to fix it. Enforced on the server, not just in the UI.
 */
const GATE_ALLOW = [/^\/api\/auth\/(me|logout|me\/password|mfa\/(setup|enable))$/, /^\/api\/public\//, /^\/api\/health$/];
function accountGate(req, res, next) {
  if (!req.user) return next();
  const path = req.originalUrl.split('?')[0];
  if (GATE_ALLOW.some((rx) => rx.test(path))) return next();
  if (req.user.mustChangePassword) return next(httpError(403, 'يجب تغيير كلمة المرور المؤقتة أولاً', 'PASSWORD_CHANGE_REQUIRED'));
  if (req.mfaRequired) return next(httpError(403, 'يجب تفعيل التحقق بخطوتين لحسابات الإدارة', 'MFA_SETUP_REQUIRED'));
  // servants from before e-mail sign-in: must add an e-mail (PATCH /api/auth/me is allowed above)
  if (req.user.role === 'servant' && !req.user.email) return next(httpError(403, 'أضف بريدك الإلكتروني للمتابعة: الدخول أصبح بالبريد الإلكتروني', 'EMAIL_REQUIRED'));
  next();
}

function can(req, perm) {
  return req.perms.has('*') || req.perms.has(perm);
}

const requireAuth = (req, res, next) => (req.user ? next() : next(httpError(401, 'يجب تسجيل الدخول أولاً', 'AUTH_REQUIRED')));

const requireServant = (req, res, next) => {
  if (!req.user) return next(httpError(401, 'يجب تسجيل الدخول أولاً', 'AUTH_REQUIRED'));
  if (req.user.role !== 'servant') return next(httpError(403, 'هذه الصفحة مخصصة لحسابات الخدام'));
  next();
};

const requireStaff = (req, res, next) => {
  if (!req.user) return next(httpError(401, 'يجب تسجيل الدخول أولاً', 'AUTH_REQUIRED'));
  if (!req.role || !req.role.isStaff) return next(httpError(403, 'غير مصرح لك بالوصول'));
  next();
};

/** Passes if the user has ANY of the given permission keys. */
function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.user) return next(httpError(401, 'يجب تسجيل الدخول أولاً', 'AUTH_REQUIRED'));
    if (!req.role || !req.role.isStaff || !perms.some((p) => can(req, p))) {
      require('../services/securityLog').securityEvent('forbidden', req, { needed: perms });
      return next(httpError(403, 'ليست لديك صلاحية لتنفيذ هذا الإجراء', 'FORBIDDEN'));
    }
    next();
  };
}

module.exports = { loadUser, accountGate, can, requireAuth, requireServant, requireStaff, requirePerm };
