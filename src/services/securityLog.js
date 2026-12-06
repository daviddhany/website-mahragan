'use strict';
/**
 * Security event logging (OWASP A09).
 *  - Every event → one structured JSON line on stderr (ship to your log platform and alert on it).
 *  - Important events (lockouts, failed logins, privilege-escalation attempts) → also AuditLog, visible to super admins.
 * Never logs passwords, tokens, OTP codes, cookies or full phone numbers.
 */
const { AuditLog } = require('../models');
const env = require('../config/env');

function maskIdentifier(v) {
  const s = String(v || '');
  if (/^\d{11}$/.test(s)) return `${s.slice(0, 3)}*****${s.slice(-3)}`;
  if (s.includes('@')) return `${s[0]}***@${s.split('@')[1] || ''}`;
  return s ? `${s.slice(0, 2)}***` : '';
}

function securityEvent(event, req, extra = {}, { persist = false } = {}) {
  const line = {
    ts: new Date().toISOString(),
    type: 'security',
    event,
    ip: req && req.ip,
    uid: req && req.user ? String(req.user._id) : undefined,
    method: req && req.method,
    path: req && (req.originalUrl || '').split('?')[0],
    ...extra
  };
  if (!env.isTest) console.warn(JSON.stringify(line));
  if (persist) {
    AuditLog.create({
      actor: req && req.user ? req.user._id : null,
      actorName: req && req.user ? req.user.fullName : (extra.identifier || 'مجهول'),
      action: `security.${event}`,
      entity: 'Security',
      entityId: extra.userId ? String(extra.userId) : '',
      summary: extra.summary || event,
      meta: Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'summary')),
      ip: req ? req.ip : ''
    }).catch(() => {});
  }
}

module.exports = { securityEvent, maskIdentifier };
