'use strict';
const { User } = require('../models');
const { getRoleMap } = require('../services/core');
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
    const roles = await getRoleMap();
    const role = roles.get(user.role);
    req.user = user;
    req.role = role || { key: user.role, permissions: [], isStaff: false };
    req.perms = new Set(req.role.permissions || []);
    next();
  } catch (e) {
    next(e);
  }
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
      return next(httpError(403, 'ليست لديك صلاحية لتنفيذ هذا الإجراء', 'FORBIDDEN'));
    }
    next();
  };
}

module.exports = { loadUser, can, requireAuth, requireServant, requireStaff, requirePerm };
