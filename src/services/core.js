'use strict';
const { SystemSettings, AuditLog, Role, Counter, RegistrationPhase } = require('../models');
const { DEFAULT_ROLES } = require('../config/permissions');

/* ── Settings (singleton, cached briefly) ─────────────────────────── */
let settingsCache = null;
let settingsAt = 0;
async function getSettings(fresh = false) {
  if (!fresh && settingsCache && Date.now() - settingsAt < 5000) return settingsCache;
  let s = await SystemSettings.findOne({ key: 'main' }).lean();
  if (!s) {
    await SystemSettings.updateOne({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true });
    s = await SystemSettings.findOne({ key: 'main' }).lean();
  }
  settingsCache = s;
  settingsAt = Date.now();
  return s;
}
function invalidateSettings() {
  settingsCache = null;
}

/** Global phase windows: if active phases exist for a scope, "now" must be inside one of them. */
async function phaseAllows(scope) {
  const phases = await RegistrationPhase.find({ scope, isActive: true }).lean();
  if (!phases.length) return true;
  const now = Date.now();
  return phases.some((p) => new Date(p.startsAt).getTime() <= now && now <= new Date(p.endsAt).getTime());
}

/* ── Roles / permissions cache ────────────────────────────────────── */
let roleCache = null;
let roleAt = 0;
async function getRoleMap() {
  if (roleCache && Date.now() - roleAt < 30000) return roleCache;
  const roles = await Role.find().lean();
  roleCache = new Map(roles.map((r) => [r.key, r]));
  roleAt = Date.now();
  return roleCache;
}
function invalidateRoles() {
  roleCache = null;
}
async function ensureDefaultRoles() {
  for (const r of DEFAULT_ROLES) {
    await Role.updateOne({ key: r.key }, { $setOnInsert: r }, { upsert: true });
  }
  // permissions added after a role was created are granted ONCE to the system roles that have them
  // by default (a marker remembers it, so an admin who later removes the permission keeps it removed)
  for (const perm of ['wallet.manage', 'servants.delete']) {
    const mark = await Counter.findOneAndUpdate({ _id: `grant-${perm}` }, { $setOnInsert: { seq: 1 } }, { upsert: true, new: false });
    if (mark) continue;
    for (const r of DEFAULT_ROLES.filter((x) => x.permissions.includes(perm))) {
      await Role.updateOne({ key: r.key }, { $addToSet: { permissions: perm } });
    }
  }
  invalidateRoles();
}

/* ── Audit log ────────────────────────────────────────────────────── */
async function audit(req, action, entity, entityId, summary, meta = {}) {
  try {
    await AuditLog.create({
      actor: req && req.user ? req.user._id : null,
      actorName: req && req.user ? req.user.fullName : 'system',
      action,
      entity,
      entityId: entityId ? String(entityId) : '',
      summary,
      meta,
      ip: req ? req.ip : ''
    });
  } catch (e) {
    console.error('[audit] failed', e.message);
  }
}

/* ── Sequential order numbers: MHR-<year>-000001 ──────────────────── */
async function nextOrderNumber() {
  const year = new Date().getFullYear();
  const c = await Counter.findOneAndUpdate({ _id: `order-${year}` }, { $inc: { seq: 1 } }, { upsert: true, new: true });
  return `MHR-${year}-${String(c.seq).padStart(6, '0')}`;
}

/* ── Realtime (Socket.IO) handle, set by socket.js ────────────────── */
const realtime = {
  io: null,
  toUser(userId, event, payload) {
    if (this.io) this.io.to(`user:${userId}`).emit(event, payload);
  },
  toStaff(event, payload) {
    if (this.io) this.io.to('staff:support').emit(event, payload);
  },
  toRoom(room, event, payload) {
    if (this.io) this.io.to(room).emit(event, payload);
  },
  /** Drops every live socket of a user (suspension, role/password change) so stale sessions stop receiving data. */
  kickUser(userId) {
    if (this.io) this.io.in(`user:${userId}`).disconnectSockets(true);
  }
};

module.exports = {
  getSettings, invalidateSettings, phaseAllows, getRoleMap, invalidateRoles, ensureDefaultRoles,
  audit, nextOrderNumber, realtime
};
