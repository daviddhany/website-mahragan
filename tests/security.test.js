'use strict';
/**
 * Security regression suite. Each test reproduces an attack against the real app (HTTP + Socket.IO)
 * and asserts it is blocked. Several of these were exploitable before the hardening pass.
 */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { boot, Client, PNG, staff } = require('./helpers');

let ctx; let M;
const ids = {};
let seq = 0;
const nextPhone = () => `0127${String(1000000 + ++seq).slice(-7)}`;

async function login(phone, password = 'Staff12345', extra = {}) {
  const c = new Client(ctx.base);
  const r = await c.post('/api/auth/login', { identifier: phone, password, ...extra });
  return { c, r };
}
async function servant() {
  const c = new Client(ctx.base);
  const phone = nextPhone();
  const r = await c.post('/api/auth/register', { fullName: 'مينا جرجس فهمي', phone, gender: 'male', district: String(ids.district), church: String(ids.church), grade: 1, password: 'Servant123', confirmPassword: 'Servant123' });
  assert.equal(r.status, 201);
  return { c, phone, id: (await c.get('/api/auth/me')).data.user._id };
}

before(async () => {
  ctx = await boot();
  M = ctx.models;
  const d = await M.District.create({ name: 'شرق', code: 'E' });
  const ch = await M.Church.create({ name: 'كنيسة', district: d._id, code: '01' });
  ids.district = d._id; ids.church = ch._id;
  await M.SystemSettings.updateOne({ key: 'main' }, { $set: { servantsPerGrade: 1000 } }, { upsert: true });
  require('../src/services/core').invalidateSettings();
  await staff(M, 'super_admin', '01090000001');
  ctx.admin = (await login('01090000001')).c;
});
after(async () => { await ctx.close(); });

describe('A07 Authentication', () => {
  test('per-account lockout after 8 failures, independent of IP; audited', async () => {
    const s = await servant();
    for (let i = 0; i < 7; i++) assert.equal((await login(s.phone, 'wrong-pass-1')).r.status, 401);
    const eighth = await login(s.phone, 'wrong-pass-1');
    assert.equal(eighth.r.status, 429);
    assert.equal(eighth.r.data.code, 'ACCOUNT_LOCKED');
    assert.equal((await login(s.phone, 'Servant123')).r.status, 429, 'even the right password is refused while locked');
    assert.ok(await M.AuditLog.exists({ action: 'security.account_locked' }));
    await M.User.updateOne({ phone: s.phone }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
    assert.equal((await login(s.phone, 'Servant123')).r.status, 200, 'unlocks after the lock window');
  });

  test('X-Forwarded-For is not trusted unless TRUST_PROXY is configured (no IP spoofing)', async () => {
    const c = new Client(ctx.base);
    await c.req('POST', '/api/auth/login', { identifier: '01090000001', password: 'nope-nope-1' }, { raw: true });
    // raw fetch with a spoofed header
    await fetch(`${ctx.base}/api/auth/login`, { method: 'POST', headers: { cookie: c.cookieHeader(), 'x-csrf-token': decodeURIComponent(c.jar.mh_csrf), 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' }, body: JSON.stringify({ identifier: '01090000001', password: 'nope-nope-2' }) });
    const logs = await M.AuditLog.find({ action: 'security.login_failed' }).lean();
    assert.ok(logs.length >= 1);
    assert.ok(logs.every((l) => l.ip !== '203.0.113.77'), 'spoofed IP must not be recorded / used for rate limiting');
    assert.equal(require('../src/config/env').trustProxy, false);
  });

  test('TOTP two-factor: required at login, wrong code rejected, replay rejected', async () => {
    const totp = require('../src/services/totp');
    await staff(M, 'admin', '01090000050');
    const { c } = await login('01090000050');
    const setup = await c.post('/api/auth/mfa/setup');
    assert.equal(setup.status, 200);
    assert.equal((await c.post('/api/auth/mfa/enable', { code: '000000' })).status, 400);
    const now = Math.floor(Date.now() / 30000);
    assert.equal((await c.post('/api/auth/mfa/enable', { code: totp.codeAt(setup.data.secret, now) })).status, 200);
    const stored = await M.User.findOne({ phone: '01090000050' }).select('+mfaSecret').lean();
    assert.ok(stored.mfaSecret && !stored.mfaSecret.includes(setup.data.secret), 'seed encrypted at rest');
    assert.equal((await c.get('/api/admin/users')).status, 403, 'unrelated: admin role has no users.manage');

    const noOtp = await login('01090000050');
    assert.equal(noOtp.r.status, 401);
    assert.equal(noOtp.r.data.code, 'MFA_REQUIRED');
    assert.equal((await login('01090000050', 'Staff12345', { otp: '123456' })).r.data.code, 'MFA_INVALID');
    const used = totp.codeAt(setup.data.secret, now); // already consumed when enabling
    assert.equal((await login('01090000050', 'Staff12345', { otp: used })).r.status, 401, 'replayed code refused');
    const fresh = totp.codeAt(setup.data.secret, now + 1);
    assert.equal((await login('01090000050', 'Staff12345', { otp: fresh })).r.status, 200);
    assert.equal((await M.User.findOne({ phone: '01090000050' }).select('+mfaSecret')).mfaSecret.startsWith('v1.'), true);
  });

  test('admin-issued temporary password: old sessions revoked, everything blocked until changed', async () => {
    const s = await servant();
    const r = await ctx.admin.post(`/api/admin/servants/${s.id}/reset-password`);
    assert.equal(r.status, 200);
    assert.ok(r.data.temporaryPassword.length >= 10);
    assert.equal((await s.c.get('/api/me/overview')).status, 401, 'existing session revoked');
    const { c } = await login(s.phone, r.data.temporaryPassword);
    const blocked = await c.get('/api/me/overview');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await c.get('/api/auth/me')).data.user.mustChangePassword, true);
    assert.equal((await c.post('/api/auth/me/password', { currentPassword: r.data.temporaryPassword, newPassword: r.data.temporaryPassword, confirmPassword: r.data.temporaryPassword })).status, 400, 'must differ');
    assert.equal((await c.post('/api/auth/me/password', { currentPassword: r.data.temporaryPassword, newPassword: 'MyNewPass99', confirmPassword: 'MyNewPass99' })).status, 200);
    assert.equal((await c.get('/api/me/overview')).status, 200);
    assert.ok(await M.AuditLog.exists({ action: 'servant.password_reset' }));
  });

  test('mandatory staff 2FA blocks staff APIs until enrolled', async () => {
    await ctx.admin.put('/api/admin/settings', { requireStaffMfa: true });
    await staff(M, 'secretary', '01090000060');
    const { c } = await login('01090000060');
    const r = await c.get('/api/admin/payments');
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'MFA_SETUP_REQUIRED');
    assert.equal((await c.post('/api/auth/mfa/setup')).status, 200, 'enrolment endpoints stay reachable');
    assert.equal((await c.get('/api/auth/me')).data.user.mfaRequired, true);
    // servants are not affected
    const s = await servant();
    assert.equal((await s.c.get('/api/me/overview')).status, 200);
    await M.SystemSettings.updateOne({ key: 'main' }, { $set: { requireStaffMfa: false } });
    require('../src/services/core').invalidateSettings();
  });
});

describe('A01 Broken access control / privilege escalation', () => {
  test('a delegated user-manager cannot create or take over super admins', async () => {
    await M.Role.create({ key: 'hr', name: 'HR', permissions: ['users.manage'], isStaff: true });
    require('../src/services/core').invalidateRoles();
    await staff(M, 'hr', '01090000010');
    const hr = (await login('01090000010')).c;
    const mk = await hr.post('/api/admin/users', { fullName: 'مهاجم داخلي', phone: '01090000011', role: 'super_admin', password: 'Escalate123' });
    assert.equal(mk.status, 403);
    assert.equal(mk.data.code, 'ESCALATION');
    assert.equal((await hr.post('/api/admin/users', { fullName: 'سكرتير جديد', phone: '01090000012', role: 'secretary', password: 'Escalate123' })).status, 403, 'secretary has payments.review which HR lacks');
    const sa = await M.User.findOne({ phone: '01090000001' });
    assert.equal((await hr.put(`/api/admin/users/${sa._id}`, { password: 'Takeover123' })).status, 403);
    assert.ok(await M.AuditLog.exists({ action: 'security.privilege_escalation_blocked' }));
    // the super admin can still do it
    assert.equal((await ctx.admin.post('/api/admin/users', { fullName: 'سكرتير جديد', phone: '01090000013', role: 'secretary', password: 'Escalate123' })).status, 201);
    assert.equal((await M.User.findOne({ phone: '01090000013' })).mustChangePassword, true, 'admin-set password is temporary');
  });

  test('a delegated role-manager cannot grant itself (or anyone) permissions it lacks', async () => {
    await M.Role.create({ key: 'rm', name: 'RM', permissions: ['roles.manage', 'reports.view'], isStaff: true });
    require('../src/services/core').invalidateRoles();
    await staff(M, 'rm', '01090000020');
    const rm = (await login('01090000020')).c;
    const own = await M.Role.findOne({ key: 'rm' });
    assert.equal((await rm.put(`/api/admin/roles/${own._id}`, { permissions: ['roles.manage', 'users.manage', 'payments.review'] })).status, 403);
    assert.equal((await rm.post('/api/admin/roles', { key: 'evil', name: 'Evil', permissions: ['settings.manage'] })).status, 403);
    assert.equal((await rm.post('/api/admin/roles', { key: 'viewer', name: 'Viewer', permissions: ['reports.view'] })).status, 201, 'subset is fine');
    const sec = await M.Role.findOne({ key: 'secretary' });
    assert.equal((await rm.put(`/api/admin/roles/${sec._id}`, { permissions: [] })).status, 403, 'cannot edit roles holding powers it lacks');
    assert.deepEqual((await M.Role.findOne({ key: 'rm' })).permissions, ['roles.manage', 'reports.view']);
  });

  test('mass assignment on profile is ignored', async () => {
    const s = await servant();
    await s.c.patch('/api/auth/me', { fullName: 'مينا جرجس فهمي', role: 'super_admin', status: 'active', mustChangePassword: false, mfaEnabled: true, sessionVersion: 99, servantCode: 'X01-999' });
    const u = await M.User.findById(s.id).lean();
    assert.equal(u.role, 'servant');
    assert.notEqual(u.servantCode, 'X01-999');
    assert.equal(u.mfaEnabled, false);
  });

  test('admin order detail does not leak internal storage keys', async () => {
    const s = await servant();
    const cat = await M.ActivityCategory.create({ name: 'فنون' });
    const act = await M.Activity.create({ name: 'رسم', category: cat._id });
    const team = await M.Team.create({ activity: act._id, name: 'فريق', price: 10, capacity: 10, genderRule: 'male' });
    await s.c.post('/api/me/cart/items', { teamId: String(team._id), quantity: 1 });
    const co = await s.c.post('/api/me/checkout', { checkoutKey: 'sec-key-0001' });
    const fd = new FormData(); fd.append('proof', PNG(), 'p.png');
    assert.equal((await s.c.req('POST', `/api/me/orders/${co.data.orderId}/payment-proof`, fd)).status, 200);
    const od = await ctx.admin.get(`/api/admin/orders/${co.data.orderId}`);
    assert.equal(od.status, 200);
    assert.ok(od.data.payment.proof, 'proof metadata still present');
    assert.doesNotMatch(JSON.stringify(od.data), /local:private:|"key"/);
  });
});

describe('Realtime (Socket.IO)', () => {
  test('cross-site WebSocket hijacking is refused; suspended users are disconnected', async () => {
    const { io } = require('socket.io-client');
    const s = await servant();
    const evil = io(ctx.base, { extraHeaders: { cookie: s.c.cookieHeader(), origin: 'https://evil.example' }, transports: ['polling'], reconnection: false });
    const res = await new Promise((r) => { evil.on('connect', () => r('connected')); evil.on('connect_error', () => r('refused')); setTimeout(() => r('timeout'), 4000); });
    evil.close();
    assert.equal(res, 'refused');

    const good = io(ctx.base, { extraHeaders: { cookie: s.c.cookieHeader(), origin: ctx.base }, transports: ['polling'], reconnection: false });
    await new Promise((r, j) => { good.on('connect', r); good.on('connect_error', j); });
    const dropped = new Promise((r) => good.on('disconnect', () => r(true)));
    await ctx.admin.post(`/api/admin/servants/${s.id}/status`, { status: 'suspended', reason: 'اختبار' });
    assert.equal(await Promise.race([dropped, new Promise((r) => setTimeout(() => r(false), 3000))]), true);
    good.close();
  });
});

describe('A03 Injection, A05 Misconfiguration, input handling', () => {
  test('NoSQL operator injection in body and query is neutralised', async () => {
    const r1 = await new Client(ctx.base).post('/api/auth/login', { identifier: { $gt: '' }, password: { $gt: '' } });
    assert.ok([400, 401].includes(r1.status));
    const r2 = await ctx.admin.get('/api/admin/orders?paymentStatus[$ne]=x&q[$regex]=.*');
    assert.equal(r2.status, 200);
    const r3 = await ctx.admin.get('/api/admin/servants?q=(a%2B)%2B%24');
    assert.equal(r3.status, 200, 'regex metacharacters are escaped (no ReDoS / injection)');
  });

  test('prototype pollution payloads have no effect', async () => {
    const c = new Client(ctx.base);
    await c.req('POST', '/api/auth/login', JSON.parse('{"identifier":"x","password":"y","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}'));
    assert.equal({}.polluted, undefined);
    assert.equal({}.polluted2, undefined);
  });

  test('HTML/script in names is rejected; oversized bodies refused', async () => {
    const r = await new Client(ctx.base).post('/api/auth/register', { fullName: '<img src=x onerror=alert(1)>', phone: nextPhone(), gender: 'male', district: String(ids.district), church: String(ids.church), grade: 1, password: 'Servant123', confirmPassword: 'Servant123' });
    assert.equal(r.status, 400);
    const big = await new Client(ctx.base).post('/api/auth/login', { identifier: 'x', password: 'y'.repeat(300 * 1024) });
    assert.equal(big.status, 413);
  });

  test('uploads: disguised SVG/HTML rejected by content signature', async () => {
    const s = await servant();
    const cat = await M.ActivityCategory.create({ name: 'ثقافي' });
    const act = await M.Activity.create({ name: 'معلومات', category: cat._id });
    const team = await M.Team.create({ activity: act._id, name: 'فردي', price: 5, capacity: 10, genderRule: 'male' });
    await s.c.post('/api/me/cart/items', { teamId: String(team._id), quantity: 1 });
    const co = await s.c.post('/api/me/checkout', { checkoutKey: 'sec-key-0002' });
    for (const [body, type, name] of [['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'image/png', 'x.png'], ['<html><script>alert(1)</script>', 'application/pdf', 'x.pdf'], ['MZ\x90\x00', 'image/jpeg', 'x.exe']]) {
      const fd = new FormData(); fd.append('proof', new Blob([body], { type }), name);
      assert.equal((await s.c.req('POST', `/api/me/orders/${co.data.orderId}/payment-proof`, fd)).status, 400, name);
    }
  });

  test('path traversal on file routes and media is blocked', async () => {
    for (const p of ['/media/..%2f..%2f.env', '/media/../../package.json', '/media/%2e%2e/%2e%2e/.env']) {
      const r = await fetch(ctx.base + p);
      assert.ok([400, 403, 404].includes(r.status), `${p} → ${r.status}`);
      assert.doesNotMatch(await r.text(), /MONGODB_URI|"dependencies"/);
    }
    assert.equal((await ctx.admin.get('/api/files/payment/..%2f..%2f.env')).status, 400);
  });

  test('security headers: CSP, HSTS, frame, nosniff, referrer, no x-powered-by; open redirect impossible', async () => {
    const r = await fetch(ctx.base + '/');
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.doesNotMatch(csp, /connect-src[^;]*ws:/);
    assert.ok(r.headers.get('strict-transport-security'));
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(r.headers.get('x-powered-by'), null);
    const red = await fetch(ctx.base + '/app?next=https://evil.example', { redirect: 'manual' });
    assert.match(red.headers.get('location'), /^\/login\?next=/);
  });

  test('CSRF: cross-origin and token-less state changes are refused', async () => {
    const s = await servant();
    assert.equal((await s.c.post('/api/me/cart/items', { teamId: '000000000000000000000000' }, { csrf: false })).status, 403);
    const r = await fetch(`${ctx.base}/api/auth/logout`, { method: 'POST', headers: { cookie: s.c.cookieHeader(), 'x-csrf-token': decodeURIComponent(s.c.jar.mh_csrf), origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
    assert.equal((await s.c.get('/api/me/overview')).status, 200, 'session still alive');
  });
});
