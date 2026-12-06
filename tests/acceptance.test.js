'use strict';
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { boot, Client, PNG, PDF, FAKE_PNG, staff } = require('./helpers');

let ctx; let M;
const ids = {};
let phoneSeq = 0;
const nextPhone = () => `0101${String(1000000 + ++phoneSeq).slice(-7)}`;

function must(r, what) {
  assert.ok(r.status < 300, `${what} failed (${r.status}): ${JSON.stringify(r.data)}`);
  return r.data;
}

async function newServant(gender = 'male') {
  const c = new Client(ctx.base);
  const r = await c.post('/api/auth/register', {
    fullName: 'مينا جرجس عبد المسيح', phone: nextPhone(), gender, district: String(ids.district), church: String(ids.church),
    grade: 1, password: 'Servant123', confirmPassword: 'Servant123'
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}
async function login(phone, password = 'Staff12345') {
  const c = new Client(ctx.base);
  const r = await c.post('/api/auth/login', { identifier: phone, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return c;
}
async function buyAndConfirm(servant, items) {
  for (const [teamId, quantity] of items) assert.equal((await servant.post('/api/me/cart/items', { teamId: String(teamId), quantity })).status, 201);
  const co = await servant.post('/api/me/checkout', { checkoutKey: `key-${Date.now()}-${Math.random().toString(36).slice(2)}` });
  assert.equal(co.status, 201, JSON.stringify(co.data));
  const fd = new FormData(); fd.append('proof', PNG(), 'proof.png');
  assert.equal((await servant.req('POST', `/api/me/orders/${co.data.orderId}/payment-proof`, fd)).status, 200);
  const pay = await M.Payment.findOne({ order: co.data.orderId });
  assert.equal((await ctx.secretary.post(`/api/admin/payments/${pay._id}/confirm`)).status, 200);
  return co.data.orderId;
}
async function regChild(servant, orderId, itemId, name, extra = {}) {
  const fd = new FormData();
  fd.append('orderId', String(orderId)); fd.append('itemId', String(itemId));
  fd.append('fullName', name); fd.append('gender', extra.gender || 'male');
  if (extra.cert) fd.append('birthCertificate', extra.cert, 'cert.pdf');
  return servant.req('POST', '/api/me/registrations', fd);
}

before(async () => {
  ctx = await boot();
  M = ctx.models;
  const d = await M.District.create({ name: 'شرق الإسكندرية' });
  const ch = await M.Church.create({ name: 'كنيسة العذراء', district: d._id });
  ids.district = d._id; ids.church = ch._id;
  const sports = await M.ActivityCategory.create({ name: 'رياضة', requiresBirthCertificate: true });
  const arts = await M.ActivityCategory.create({ name: 'فنون' });
  const future = new Date(Date.now() + 10 * 86400000);
  const football = await M.Activity.create({ name: 'كرة القدم', category: sports._id, purchaseDeadline: future, registrationDeadline: future });
  const drawing = await M.Activity.create({ name: 'الرسم', category: arts._id, purchaseDeadline: future, registrationDeadline: future });
  ids.football = football._id; ids.drawing = drawing._id;
  ids.teamA = (await M.Team.create({ activity: football._id, name: 'فريق أ', price: 150, capacity: 20, genderRule: 'male' }))._id;
  ids.teamB = (await M.Team.create({ activity: football._id, name: 'فريق ب', price: 120, capacity: 35, genderRule: 'male' }))._id;
  ids.teamC = (await M.Team.create({ activity: drawing._id, name: 'رسم فردي', price: 60, capacity: 50, genderRule: 'male' }))._id;
  ids.teamU = (await M.Team.create({ activity: drawing._id, name: 'مفتوح', price: 10, capacityMode: 'unlimited', genderRule: 'male' }))._id;
  // most tests register many servants in one church → lift the per-church limit; the limit has its own test
  await M.SystemSettings.updateOne({ key: 'main' }, { $set: { servantsPerGrade: 1000 } }, { upsert: true });
  require('../src/services/core').invalidateSettings();
  ctx.admin = await login(await staff(M, 'super_admin', '01090000001'));
  ctx.secretary = await login(await staff(M, 'secretary', '01090000002'));
  ctx.cs = await login(await staff(M, 'customer_service', '01090000003'));
});
after(async () => { await ctx.close(); });

describe('Servant account', () => {
  test('registers, is active immediately (no approval), can log in and use own dashboard only', async () => {
    const phone = nextPhone();
    const c = new Client(ctx.base);
    const r = await c.post('/api/auth/register', { fullName: 'بيشوي سمير فهمي', phone, gender: 'male', district: String(ids.district), church: String(ids.church), grade: 1, password: 'Servant123', confirmPassword: 'Servant123' });
    assert.equal(r.status, 201);
    const u = await M.User.findOne({ phone });
    assert.equal(u.status, 'active');
    assert.equal(u.role, 'servant');
    assert.equal((await c.get('/api/me/overview')).status, 200);
    const again = await login(phone, 'Servant123');
    assert.equal((await again.get('/api/auth/me')).data.user.role, 'servant');
    assert.equal((await c.get('/api/admin/overview')).status, 403);
    assert.equal((await c.get('/api/admin/payments')).status, 403);
    const page = await c.get('/admin', { raw: true });
    assert.equal(page.status, 302);
  });
  test('rejects invalid registration data with field errors', async () => {
    const r = await new Client(ctx.base).post('/api/auth/register', { fullName: 'Mina', phone: '123', gender: 'x', password: 'short', confirmPassword: 'x' });
    assert.equal(r.status, 400);
    for (const f of ['fullName', 'phone', 'gender', 'password', 'district', 'church']) assert.ok(r.data.details[f], f);
  });
});

describe('Marketplace, cart and checkout', () => {
  test('multi-activity cart, quantity update, removal, server-side totals, one order + one payment', async () => {
    const s = await newServant();
    await s.post('/api/me/cart/items', { teamId: String(ids.teamA), quantity: 5, price: 1, unitPrice: 1 });
    await s.post('/api/me/cart/items', { teamId: String(ids.teamB), quantity: 3 });
    let cart = (await s.post('/api/me/cart/items', { teamId: String(ids.teamC), quantity: 4 })).data;
    assert.equal(cart.items.length, 3);
    assert.equal(cart.total, 5 * 150 + 3 * 120 + 4 * 60);
    const itemB = cart.items.find((i) => String(i.team._id) === String(ids.teamB));
    cart = (await s.patch(`/api/me/cart/items/${itemB._id}`, { quantity: 2 })).data;
    assert.equal(cart.total, 5 * 150 + 2 * 120 + 4 * 60);
    const tmp = (await s.post('/api/me/cart/items', { teamId: String(ids.teamU), quantity: 1 })).data;
    const itemU = tmp.items.find((i) => String(i.team._id) === String(ids.teamU));
    cart = (await s.del(`/api/me/cart/items/${itemU._id}`)).data;
    assert.equal(cart.items.length, 3);

    const key = 'checkout-key-001';
    const co = await s.post('/api/me/checkout', { checkoutKey: key, total: 1 });
    assert.equal(co.status, 201);
    assert.equal(co.data.total, 1230);
    const dup = await s.post('/api/me/checkout', { checkoutKey: key });
    assert.equal(dup.data.duplicate, true);
    assert.equal(String(dup.data.orderId), String(co.data.orderId));
    const me = (await s.get('/api/auth/me')).data.user;
    assert.equal(await M.Order.countDocuments({ servant: me._id }), 1);
    assert.equal(await M.Payment.countDocuments({ order: co.data.orderId }), 1);
    const order = await M.Order.findById(co.data.orderId);
    assert.equal(order.items.length, 3);
    assert.equal(order.paymentStatus, 'awaiting_payment');
    assert.equal((await s.get('/api/me/cart')).data.items.length, 0);
    ids.firstOrder = co.data.orderId;
    ids.firstServant = s;
  });

  test('parallel double-submit of checkout creates exactly one order', async () => {
    const s = await newServant();
    await s.post('/api/me/cart/items', { teamId: String(ids.teamC), quantity: 2 });
    const results = await Promise.all([1, 2, 3, 4].map(() => s.post('/api/me/checkout', { checkoutKey: 'same-key-parallel' })));
    assert.ok(results.every((r) => [200, 201, 409].includes(r.status)));
    const me = (await s.get('/api/auth/me')).data.user;
    assert.equal(await M.Order.countDocuments({ servant: me._id }), 1);
  });

  test('price snapshot survives later price changes', async () => {
    assert.equal((await ctx.admin.put(`/api/admin/teams/${ids.teamA}`, { price: 999 })).status, 200);
    const order = await M.Order.findById(ids.firstOrder);
    const item = order.items.find((i) => String(i.team) === String(ids.teamA));
    assert.equal(item.unitPrice, 150);
    assert.equal(order.total, 1230);
    await ctx.admin.put(`/api/admin/teams/${ids.teamA}`, { price: 150 });
    assert.ok(await M.AuditLog.exists({ action: 'team.price_change' }));
  });
});

describe('Payment (one payment per order)', () => {
  test('registration blocked before confirmation; proof → pending; secretary confirms whole order', async () => {
    const s = ids.firstServant;
    const order = await M.Order.findById(ids.firstOrder);
    const blocked = await regChild(s, order._id, order.items[2]._id, 'يوسف مينا جرجس');
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'NOT_ELIGIBLE');

    const fake = new FormData(); fake.append('proof', FAKE_PNG(), 'x.png');
    assert.equal((await s.req('POST', `/api/me/orders/${order._id}/payment-proof`, fake)).status, 400);

    const fd = new FormData(); fd.append('proof', PNG(), 'proof.png'); fd.append('senderReference', 'TX-1');
    const up = await s.req('POST', `/api/me/orders/${order._id}/payment-proof`, fd);
    assert.equal(up.status, 200);
    assert.equal(up.data.status, 'pending_verification');
    const fd2 = new FormData(); fd2.append('proof', PNG(), 'p2.png');
    assert.equal((await s.req('POST', `/api/me/orders/${order._id}/payment-proof`, fd2)).status, 409);

    const pay = await M.Payment.findOne({ order: order._id });
    const queue = await ctx.secretary.get('/api/admin/payments?status=pending_verification');
    assert.ok(queue.data.items.some((p) => String(p._id) === String(pay._id)));
    const proof = await ctx.secretary.get(`/api/files/payment/${pay._id}`, { raw: true });
    assert.equal(proof.status, 200);

    assert.equal((await s.post(`/api/admin/payments/${pay._id}/confirm`)).status, 403);
    const ok = await ctx.secretary.post(`/api/admin/payments/${pay._id}/confirm`);
    assert.equal(ok.status, 200);
    assert.equal((await ctx.secretary.post(`/api/admin/payments/${pay._id}/confirm`)).status, 409);
    const o = (await s.get(`/api/me/orders/${order._id}`)).data;
    assert.equal(o.order.paymentStatus, 'confirmed');
    const eligible = (await s.get('/api/me/registration/eligible')).data.filter((x) => String(x.orderId) === String(order._id));
    assert.equal(eligible.length, 3);
    assert.ok(eligible.every((x) => x.eligible), 'all purchased items unlocked by one confirmation');
    assert.ok(await M.AuditLog.exists({ action: 'payment.confirmed' }));
    assert.equal((await ctx.secretary.get('/api/admin/teams')).status, 403, 'secretary has no catalog permissions');
  });

  test('rejection requires a reason, servant sees it and can resubmit', async () => {
    const s = await newServant();
    await s.post('/api/me/cart/items', { teamId: String(ids.teamU), quantity: 2 });
    const co = await s.post('/api/me/checkout', { checkoutKey: 'reject-flow-key' });
    const fd = new FormData(); fd.append('proof', PDF(), 'p.pdf');
    await s.req('POST', `/api/me/orders/${co.data.orderId}/payment-proof`, fd);
    const pay = await M.Payment.findOne({ order: co.data.orderId });
    assert.equal((await ctx.secretary.post(`/api/admin/payments/${pay._id}/reject`, { reason: '' })).status, 400);
    assert.equal((await ctx.secretary.post(`/api/admin/payments/${pay._id}/reject`, { reason: 'المبلغ ناقص' })).status, 200);
    const o = (await s.get(`/api/me/orders/${co.data.orderId}`)).data;
    assert.equal(o.order.paymentStatus, 'rejected');
    assert.equal(o.payment.rejectionReason, 'المبلغ ناقص');
    const fd2 = new FormData(); fd2.append('proof', PNG(), 'p.png');
    assert.equal((await s.req('POST', `/api/me/orders/${co.data.orderId}/payment-proof`, fd2)).data.status, 'pending_verification');
    const fresh = await M.Payment.findById(pay._id);
    assert.equal(fresh.attempts, 2);
    assert.deepEqual(fresh.history.map((h) => h.action), ['created', 'submitted', 'rejected', 'submitted']);
  });

  test('servants cannot manipulate payment status, other orders or proofs', async () => {
    const other = await newServant();
    const pay = await M.Payment.findOne({ order: ids.firstOrder });
    assert.equal((await other.get(`/api/me/orders/${ids.firstOrder}`)).status, 404);
    assert.equal((await other.get(`/api/files/payment/${pay._id}`)).status, 403);
    assert.equal((await new Client(ctx.base).get(`/api/files/payment/${pay._id}`)).status, 401);
    assert.equal((await other.post(`/api/me/orders/${ids.firstOrder}/cancel`)).status, 404);
  });
});

describe('Child registration', () => {
  test('quantity limit, birth certificate for sports only, duplicates, gender rule, deadline', async () => {
    const s = ids.firstServant;
    const order = await M.Order.findById(ids.firstOrder);
    const itemA = order.items.find((i) => String(i.team) === String(ids.teamA)); // sports, male-only, qty 5
    const itemB = order.items.find((i) => String(i.team) === String(ids.teamB)); // sports, qty 2
    const itemC = order.items.find((i) => String(i.team) === String(ids.teamC)); // arts, qty 4

    const noCert = await regChild(s, order._id, itemA._id, 'كيرلس مينا فوزي');
    assert.equal(noCert.status, 400);
    assert.equal(noCert.data.code, 'BIRTH_CERT_REQUIRED');
    assert.equal((await regChild(s, order._id, itemA._id, 'كيرلس مينا فوزي', { cert: PDF() })).status, 201);
    assert.equal((await regChild(s, order._id, itemC._id, 'مارك عادل نبيل')).status, 201, 'arts: no certificate needed');

    const dup = await regChild(s, order._id, itemA._id, 'كيرلس  مينا فوزي', { cert: PDF() });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, 'DUPLICATE_REGISTRATION');

    const girl = await regChild(s, order._id, itemA._id, 'مريم مينا فوزي', { gender: 'female', cert: PDF() });
    assert.equal(girl.status, 409);
    assert.equal(girl.data.code, 'GENDER');

    assert.equal((await regChild(s, order._id, itemB._id, 'أبانوب رامي سعد', { cert: PDF() })).status, 201);
    assert.equal((await regChild(s, order._id, itemB._id, 'فادي رامي سعد', { cert: PDF() })).status, 201);
    const over = await regChild(s, order._id, itemB._id, 'جورج رامي سعد', { cert: PDF() });
    assert.equal(over.status, 409, 'cannot exceed purchased quantity');

    const reg = await M.ChildRegistration.findOne({ team: ids.teamA });
    const other = await newServant();
    assert.equal((await other.get(`/api/files/birth-certificate/${reg._id}`)).status, 403);
    assert.equal((await ctx.secretary.get(`/api/files/birth-certificate/${reg._id}`)).status, 403);
    assert.equal((await ctx.admin.get(`/api/files/birth-certificate/${reg._id}`, { raw: true })).status, 200);
    assert.equal((await s.get(`/api/files/birth-certificate/${reg._id}`, { raw: true })).status, 200);

    await M.Activity.updateOne({ _id: ids.drawing }, { registrationDeadline: new Date(Date.now() - 1000) });
    const late = await regChild(s, order._id, itemC._id, 'بولس عادل نبيل');
    assert.equal(late.status, 409);
    assert.match(late.data.error, /انتهى موعد التسجيل/);
    await M.Activity.updateOne({ _id: ids.drawing }, { registrationDeadline: new Date(Date.now() + 86400000) });

    const fresh = await M.Order.findById(order._id);
    assert.equal(fresh.items.find((i) => String(i.team) === String(ids.teamB)).remaining, 0);
    assert.equal((await M.Team.findById(ids.teamA)).registeredCount, 1);
  });
});

describe('Variable team capacity', () => {
  test('different capacities per team, unlimited mode, remaining places', async () => {
    const teams = (await ctx.admin.get('/api/admin/teams')).data;
    const a = teams.find((t) => String(t._id) === String(ids.teamA));
    const b = teams.find((t) => String(t._id) === String(ids.teamB));
    const u = teams.find((t) => String(t._id) === String(ids.teamU));
    assert.equal(a.capacity, 20); assert.equal(b.capacity, 35);
    assert.equal(u.capacityMode, 'unlimited'); assert.equal(u.remaining, null);
    // hold-on-checkout: order of 5 holds 5, 1 registered → remaining = 20 - 1 - 4
    assert.equal(a.registeredCount, 1); assert.equal(a.heldCount, 4); assert.equal(a.remaining, 15);
    const cap = await ctx.admin.put(`/api/admin/teams/${ids.teamA}`, { capacity: 25 });
    assert.equal(cap.data.capacity, 25);
    assert.ok(await M.AuditLog.exists({ action: 'team.capacity_change' }));
    assert.equal((await ctx.secretary.put(`/api/admin/teams/${ids.teamA}`, { capacity: 999 })).status, 403);
  });

  test('concurrent registrations can never exceed capacity (no reservation mode)', async () => {
    await M.SystemSettings.updateOne({ key: 'main' }, { $set: { reservationMode: 'none' } });
    require('../src/services/core').invalidateSettings();
    const t = await M.Team.create({ activity: ids.drawing, name: 'سعة 3', price: 5, capacity: 3, genderRule: 'male' });
    const s1 = await newServant(); const s2 = await newServant();
    const o1 = await buyAndConfirm(s1, [[t._id, 3]]);
    const o2 = await buyAndConfirm(s2, [[t._id, 3]]);
    const i1 = (await M.Order.findById(o1)).items[0]._id;
    const i2 = (await M.Order.findById(o2)).items[0]._id;
    const names = ['أندرو', 'بيتر', 'توماس', 'جون', 'ديفيد', 'رافائيل'];
    const results = await Promise.all(names.map((n, i) => regChild(i % 2 ? s2 : s1, i % 2 ? o2 : o1, i % 2 ? i2 : i1, `${n} سامي لبيب`)));
    const ok = results.filter((r) => r.status === 201).length;
    assert.equal(ok, 3, `exactly 3 should succeed, got ${results.map((r) => r.status)}`);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.data.code === 'TEAM_FULL'));
    assert.equal((await M.Team.findById(t._id)).registeredCount, 3);
    assert.equal(await M.ChildRegistration.countDocuments({ team: t._id, status: 'registered' }), 3);

    // reduce below registered → nothing deleted, new registrations blocked
    const red = await ctx.admin.put(`/api/admin/teams/${t._id}`, { capacity: 1 });
    assert.ok(red.data.warning);
    assert.equal(red.data.overCapacity, true);
    assert.equal(await M.ChildRegistration.countDocuments({ team: t._id, status: 'registered' }), 3);
    const regs = await M.ChildRegistration.find({ team: t._id, status: 'registered' });
    // cancelling two still leaves 1 = capacity → still blocked
    const owner = (r) => (String(r.order) === String(o1) ? s1 : s2);
    await owner(regs[0]).del(`/api/me/registrations/${regs[0]._id}`);
    await owner(regs[1]).del(`/api/me/registrations/${regs[1]._id}`);
    const sx = owner(regs[0]);
    const ox = String(regs[0].order) === String(o1) ? o1 : o2;
    const ix = String(regs[0].order) === String(o1) ? i1 : i2;
    assert.equal((await regChild(sx, ox, ix, 'إيليا سامي لبيب')).status, 409);
    // raise capacity → allowed again
    await ctx.admin.put(`/api/admin/teams/${t._id}`, { capacity: 3 });
    assert.equal((await regChild(sx, ox, ix, 'إيليا سامي لبيب')).status, 201);
    await M.SystemSettings.updateOne({ key: 'main' }, { $set: { reservationMode: 'hold_on_checkout' } });
    require('../src/services/core').invalidateSettings();
  });

  test('concurrent checkouts cannot over-sell held seats', async () => {
    const t = await M.Team.create({ activity: ids.drawing, name: 'سعة 2', price: 5, capacity: 2, genderRule: 'male' });
    const a = await newServant(); const b = await newServant();
    await a.post('/api/me/cart/items', { teamId: String(t._id), quantity: 2 });
    await b.post('/api/me/cart/items', { teamId: String(t._id), quantity: 2 });
    const [r1, r2] = await Promise.all([a.post('/api/me/checkout', { checkoutKey: 'race-a-123' }), b.post('/api/me/checkout', { checkoutKey: 'race-b-123' })]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
    assert.equal((await M.Team.findById(t._id)).heldCount, 2);
    const winner = r1.status === 201 ? [a, r1] : [b, r2];
    await winner[0].post(`/api/me/orders/${winner[1].data.orderId}/cancel`);
    assert.equal((await M.Team.findById(t._id)).heldCount, 0, 'cancel releases held seats');
  });
});

describe('Support chat', () => {
  test('servant starts conversation, staff assigns and replies in real time, messages persist, isolation', async () => {
    const { io } = require('socket.io-client');
    const s = await newServant();
    const conv = await s.post('/api/support/conversations', { subject: 'استفسار عن الدفع', body: 'متى يتم تأكيد الدفع؟' });
    assert.equal(conv.status, 201);
    const queue = await ctx.cs.get('/api/support/conversations?scope=queue');
    assert.ok(queue.data.some((c) => String(c._id) === String(conv.data._id)));
    const csMe = (await ctx.cs.get('/api/auth/me')).data.user;
    assert.equal((await ctx.cs.patch(`/api/support/conversations/${conv.data._id}`, { assignedTo: csMe._id })).data.status, 'assigned');

    const sock = io(ctx.base, { extraHeaders: { cookie: s.cookieHeader() }, transports: ['polling'] });
    await new Promise((r, j) => { sock.on('connect', r); sock.on('connect_error', j); });
    await new Promise((r) => sock.emit('conv:join', String(conv.data._id), r));
    const got = new Promise((r) => sock.on('support:message', r));
    await ctx.cs.post(`/api/support/conversations/${conv.data._id}/messages`, { body: 'خلال 24 ساعة' });
    const msg = await got;
    assert.equal(msg.body, 'خلال 24 ساعة');
    sock.close();

    await s.post(`/api/support/conversations/${conv.data._id}/messages`, { body: 'شكراً' });
    const thread = await s.get(`/api/support/conversations/${conv.data._id}`);
    assert.deepEqual(thread.data.messages.map((m) => m.body), ['متى يتم تأكيد الدفع؟', 'خلال 24 ساعة', 'شكراً']);
    const intruder = await newServant();
    assert.equal((await intruder.get(`/api/support/conversations/${conv.data._id}`)).status, 404);
    assert.equal((await intruder.get('/api/support/conversations')).data.length, 0);
    assert.equal((await ctx.secretary.get('/api/support/conversations')).status, 403);

    const bad = io(ctx.base, { transports: ['polling'] });
    const err = await new Promise((r) => bad.on('connect_error', r));
    assert.match(err.message, /unauthorized/);
    bad.close();
  });
});

describe('Servant & activity codes', () => {
  test('codes are built from district + church + serial, plus activity code; editable, unique and stable', async () => {
    const d = await ctx.admin.post('/api/admin/districts', { name: 'المنتزه', code: 'm' });
    assert.equal(d.status, 201);
    assert.equal(d.data.code, 'M');
    assert.equal((await ctx.admin.post('/api/admin/districts', { name: 'منطقة أخرى', code: 'M' })).status, 409, 'district code is unique');
    assert.equal((await ctx.admin.post('/api/admin/districts', { name: 'منطقة ثالثة', code: 'TOO-LONG' })).status, 400);
    const c1 = await ctx.admin.post('/api/admin/churches', { name: 'كنيسة مارمرقس', district: d.data._id });
    const c2 = await ctx.admin.post('/api/admin/churches', { name: 'كنيسة العذراء', district: d.data._id });
    assert.equal(c1.data.code, '01');
    assert.equal(c2.data.code, '02');

    const reg = async (name, church) => {
      const c = new Client(ctx.base);
      const r = await c.post('/api/auth/register', { fullName: name, phone: nextPhone(), gender: 'male', district: d.data._id, church, grade: 1, password: 'Servant123', confirmPassword: 'Servant123' });
      assert.equal(r.status, 201);
      return { c, code: r.data.servantCode };
    };
    const a = await reg('مينا جرجس فهمي', c2.data._id);
    const b = await reg('بيتر عادل نبيل', c2.data._id);
    const x = await reg('كيرلس سمير لبيب', c1.data._id);
    assert.equal(a.code, 'M02-1M-01');
    assert.equal(b.code, 'M02-1M-02');
    assert.equal(x.code, 'M01-1M-01');
    assert.equal((await a.c.get('/api/auth/me')).data.user.servantCode, 'M02-1M-01');

    const fd = new FormData();
    fd.append('name', 'كرة السلة'); fd.append('code', 'BB'); fd.append('category', String((await M.ActivityCategory.findOne({ name: 'فنون' }))._id));
    const act = await ctx.admin.req('POST', '/api/admin/activities', fd);
    assert.equal(act.status, 201);
    assert.equal(act.data.code, 'BB');
    const fd2 = new FormData(); fd2.append('name', 'نشاط مكرر'); fd2.append('code', 'BB'); fd2.append('category', act.data.category);
    assert.equal((await ctx.admin.req('POST', '/api/admin/activities', fd2)).status, 409, 'activity code is unique');
    const team = await ctx.admin.post('/api/admin/teams', { activity: act.data._id, name: 'فريق', price: 20, capacity: 10, genderRule: 'male' });
    const orderId = await buyAndConfirm(a.c, [[team.data._id, 2]]);

    const slots = (await a.c.get('/api/me/registration/eligible')).data;
    assert.equal(slots.find((s) => String(s.orderId) === String(orderId)).participantCode, 'M02-1M-01-BB');
    const ov = (await a.c.get('/api/me/overview')).data;
    assert.equal(ov.servantCode, 'M02-1M-01');
    assert.deepEqual(ov.activityCodes.map((c) => c.code), ['M02-1M-01-BB']);
    const order = await M.Order.findById(orderId);
    assert.equal((await regChild(a.c, orderId, order.items[0]._id, 'يوسف مينا جرجس')).status, 201);
    assert.equal((await a.c.get('/api/me/registrations')).data[0].participantCode, 'M02-1M-01-BB');

    const search = await ctx.admin.get('/api/admin/servants?q=M02-1M-02');
    assert.deepEqual(search.data.items.map((s) => s.servantCode), ['M02-1M-02']);
    const csv = await (await ctx.admin.get('/api/admin/export/registrations?format=csv', { raw: true })).text();
    assert.match(csv, /M02-1M-01-BB/);

    // stable: moving church does not change an issued code
    await a.c.patch('/api/auth/me', { church: c1.data._id });
    assert.equal((await a.c.get('/api/auth/me')).data.user.servantCode, 'M02-1M-01');
  });
});

describe('Servants per church: one per school year per gender (3 + 3)', () => {
  test('one male and one female servant per year, editable, freed by suspension, override, race-safe', async () => {
    assert.equal((await ctx.admin.put('/api/admin/settings', { servantsPerGrade: 1 })).status, 200);
    assert.equal((await ctx.admin.get('/api/admin/settings')).data.servantsPerGrade, 1);
    assert.equal((await ctx.secretary.put('/api/admin/settings', { servantsPerGrade: 9 })).status, 403);

    const church = (await ctx.admin.post('/api/admin/churches', { name: 'كنيسة الصفوف', district: String(ids.district) })).data;
    const signUp = async (gender, grade, name = gender === 'male' ? 'مينا سمير فهمي' : 'مريم سمير فهمي') => {
      const c = new Client(ctx.base);
      const r = await c.post('/api/auth/register', { fullName: name, phone: nextPhone(), gender, grade, district: String(ids.district), church: church._id, password: 'Servant123', confirmPassword: 'Servant123' });
      return { c, r };
    };
    const noYear = await new Client(ctx.base).post('/api/auth/register', { fullName: 'مينا سمير فهمي', phone: nextPhone(), gender: 'male', district: String(ids.district), church: church._id, password: 'Servant123', confirmPassword: 'Servant123' });
    assert.equal(noYear.status, 400);
    assert.ok(noYear.data.details.grade, 'school year is required');

    const m1 = await signUp('male', 1);
    assert.equal(m1.r.status, 201);
    const dupYear = await signUp('male', 1);
    assert.equal(dupYear.r.status, 409, 'second male servant for أولى in the same church is refused');
    assert.equal(dupYear.r.data.code, 'CHURCH_FULL');
    assert.equal((await signUp('female', 1)).r.status, 201, 'the opposite gender has its own place for the same year');
    assert.equal((await signUp('male', 2)).r.status, 201);
    assert.equal((await signUp('male', 3)).r.status, 201);
    assert.equal((await signUp('female', 2)).r.status, 201);
    assert.equal((await signUp('female', 3)).r.status, 201);
    assert.equal((await signUp('female', 3)).r.status, 409);
    assert.equal(await M.User.countDocuments({ church: church._id }), 6, '3 male + 3 female');

    const pub = (await new Client(ctx.base).get(`/api/public/districts/${ids.district}/churches`)).data.find((c) => c._id === church._id);
    assert.deepEqual(pub.full, { male: true, female: true });
    assert.deepEqual(pub.free, { male: [], female: [] });

    // suspending frees that year's place; reactivating needs it back
    const u1 = (await m1.c.get('/api/auth/me')).data.user;
    assert.equal(u1.grade, 1);
    assert.equal((await ctx.admin.post(`/api/admin/servants/${u1._id}/status`, { status: 'suspended', reason: 'اختبار' })).status, 200);
    const pub2 = (await new Client(ctx.base).get(`/api/public/districts/${ids.district}/churches`)).data.find((c) => c._id === church._id);
    assert.deepEqual(pub2.free.male, [1]);
    const replacement = await signUp('male', 1);
    assert.equal(replacement.r.status, 201);
    assert.equal((await ctx.admin.post(`/api/admin/servants/${u1._id}/status`, { status: 'active' })).status, 409);
    // allowing 2 per year in this church only
    assert.equal((await ctx.admin.put(`/api/admin/churches/${church._id}`, { name: church.name, district: String(ids.district), isActive: true, perGrade: 2 })).status, 200);
    assert.equal((await ctx.admin.post(`/api/admin/servants/${u1._id}/status`, { status: 'active' })).status, 200);
    const geo = (await ctx.admin.get('/api/admin/districts')).data.flatMap((d) => d.churches).find((c) => c._id === church._id);
    assert.deepEqual([geo.seats.male.grades[1].used, geo.seats.male.grades[1].limit, geo.seats.male.used, geo.seats.female.used], [2, 2, 4, 3]);

    // admin moves a servant to another year (place checked)
    const r2 = (await replacement.c.get('/api/auth/me')).data.user;
    assert.equal((await ctx.admin.post(`/api/admin/servants/${r2._id}/grade`, { grade: 2 })).status, 200);
    assert.equal((await M.User.findById(r2._id)).grade, 2);
    assert.equal((await ctx.admin.post(`/api/admin/servants/${u1._id}/grade`, { grade: 2 })).status, 409, 'year 2 now full (2/2)');

    // race: 6 simultaneous sign-ups for the same year → exactly 1
    const tiny = (await ctx.admin.post('/api/admin/churches', { name: 'كنيسة صغيرة', district: String(ids.district) })).data;
    const results = await Promise.all([1, 2, 3, 4, 5, 6].map(() => new Client(ctx.base).post('/api/auth/register', {
      fullName: 'مارينا عادل نبيل', phone: nextPhone(), gender: 'female', grade: 2, district: String(ids.district), church: tiny._id, password: 'Servant123', confirmPassword: 'Servant123'
    })));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(await M.User.countDocuments({ church: tiny._id }), 1);

    await ctx.admin.put('/api/admin/settings', { servantsPerGrade: 1000 });
  });

  test('full Excel workbook contains every sheet', async () => {
    const ExcelJS = require('exceljs');
    const res = await ctx.admin.get('/api/admin/export/all', { raw: true });
    assert.equal(res.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['ملخص', 'الكنائس', 'الخدام', 'الطلبات', 'المدفوعات', 'حركات المحافظ', 'تسجيلات المخدومين', 'الفرق المشاركة', 'المخدومين', 'سعة الفرق']);
    const regs = wb.getWorksheet('تسجيلات المخدومين');
    assert.equal(regs.rowCount - 1, await M.ChildRegistration.countDocuments({ status: 'registered' }));
    assert.equal(wb.getWorksheet('الخدام').rowCount - 1, await M.User.countDocuments({ role: 'servant' }));
    assert.equal((await ctx.secretary.get('/api/admin/export/all')).status, 403);
  });
});

describe('Participating teams (each team its own code: church + activity + number)', () => {
  test('team activities are bought per whole team: one code per purchased team, max size (race-safe), ownership, export', async () => {
    const d = await M.District.create({ name: 'شرق الفرق', code: 'Q' });
    const ch = await M.Church.create({ name: 'كنيسة مارمينا – فلمنج', district: d._id, code: '07' });
    const cat = await M.ActivityCategory.findOne({ name: 'رياضة' });
    const fd = new FormData();
    fd.append('name', 'الكرة الطائرة'); fd.append('code', 'VB'); fd.append('category', String(cat._id));
    fd.append('participation', 'team'); fd.append('squadMin', '2'); fd.append('squadMax', '3');
    const act = must(await ctx.admin.req('POST', '/api/admin/activities', fd), 'activity');
    assert.equal(act.participation, 'team');
    // price 500 = one whole team; capacity 3 = three teams in this division
    const div = must(await ctx.admin.post('/api/admin/teams', { activity: act._id, name: 'بنين', price: 500, capacity: 3, genderRule: 'male' }), 'team');
    assert.equal((await ctx.admin.post('/api/admin/teams', { activity: act._id, name: 'مختلط', price: 500, capacity: 3 })).status, 400, 'no mixed teams');

    const join = async (name, gender = 'male', grade = 1) => {
      const c = new Client(ctx.base);
      must(await c.post('/api/auth/register', { fullName: name, phone: nextPhone(), gender, district: String(d._id), church: String(ch._id), grade, password: 'Servant123', confirmPassword: 'Servant123' }), 'sign-up');
      return c;
    };
    const s1 = await join('مينا جرجس فهمي');
    const s2 = await join('بيتر عادل نبيل');

    // the cart prices whole teams: 2 teams × 500 = 1000 (not per child)
    must(await s1.post('/api/me/cart/items', { teamId: String(div._id), quantity: 2 }), 'add 2 teams');
    const cart = (await s1.get('/api/me/cart')).data;
    assert.equal(cart.items[0].unit, 'team');
    assert.equal(cart.total, 1000);
    await s1.del('/api/me/cart');
    const o1 = await buyAndConfirm(s1, [[div._id, 2]]);
    const order1 = await M.Order.findById(o1);
    assert.equal(order1.total, 1000);
    assert.equal(order1.items[0].unit, 'team');
    const item1 = order1.items[0]._id;

    // confirming the payment created one participating team (with its own code) per purchased team
    const mine = await M.Squad.find({ orderItem: item1 }).sort({ number: 1 }).lean();
    assert.deepEqual(mine.map((q) => q.code), ['Q07VB01', 'Q07VB02']);
    assert.equal((await M.Team.findById(div._id)).registeredCount, 2, 'capacity counts teams');
    assert.equal((await s1.post('/api/me/squads', { orderId: String(o1), itemId: String(item1) })).data.code, 'NO_TEAMS_LEFT', 'no extra teams beyond the purchase');
    const [sq1, sq2] = mine;

    const reg = (s, o, i, n, squadId) => { const f = new FormData(); f.append('orderId', String(o)); f.append('itemId', String(i)); f.append('fullName', n); if (squadId) f.append('squadId', String(squadId)); f.append('birthCertificate', PDF(), 'c.pdf'); return s.req('POST', '/api/me/registrations', f); };
    assert.equal((await reg(s1, o1, item1, 'يوسف مينا جرجس')).data.code, 'SQUAD_REQUIRED');

    // race: 5 children at once for a team of max 3 → exactly 3 join
    const names = ['أندرو سامي لبيب', 'بولس سامي لبيب', 'توماس سامي لبيب', 'جون سامي لبيب', 'ديفيد سامي لبيب'];
    const results = await Promise.all(names.map((n) => reg(s1, o1, item1, n, sq1._id)));
    assert.equal(results.filter((r) => r.status === 201).length, 3);
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.data.code === 'SQUAD_FULL'));
    assert.equal((await M.Squad.findById(sq1._id)).memberCount, 3);
    assert.equal((await reg(s1, o1, item1, 'كيرلس مينا فوزي', sq2._id)).status, 201);
    assert.equal((await M.Order.findById(o1)).items[0].registeredCount, 2, 'children do not use up purchased teams');

    // another servant of the same church continues the numbering, and cannot use s1's team
    const o2 = await buyAndConfirm(s2, [[div._id, 1]]);
    const item2 = (await M.Order.findById(o2)).items[0]._id;
    assert.equal((await reg(s2, o2, item2, 'فادي رامي سعد', sq2._id)).status, 404);
    const sq3 = await M.Squad.findOne({ orderItem: item2 }).lean();
    assert.equal(sq3.code, 'Q07VB03');
    // the division now holds 3 of 3 teams → sold out
    assert.equal((await s2.post('/api/me/cart/items', { teamId: String(div._id), quantity: 1 })).status, 409);

    // boys and girls are separate: a female servant does not see or buy the boys' division
    const girl = await join('مارينا عادل نبيل', 'female', 2);
    const seen = (await girl.get(`/api/public/activities/${act._id}`)).data;
    assert.ok(!seen.teams || !seen.teams.length || seen.teams.every((t) => t.genderRule === 'female'));
    assert.equal((await girl.post('/api/me/cart/items', { teamId: String(div._id), quantity: 1 })).status, 409);

    // cancelling a member frees a place in that team (the paid team itself stays)
    const r1 = await M.ChildRegistration.findOne({ squad: sq1._id });
    assert.equal((await s1.del(`/api/me/registrations/${r1._id}`)).status, 200);
    assert.equal((await M.Squad.findById(sq1._id)).memberCount, 2);
    assert.equal((await M.Team.findById(div._id)).registeredCount, 3);
    assert.equal((await reg(s1, o1, item1, 'مكاريوس سامي لبيب', sq1._id)).status, 201);

    const slots = (await s1.get('/api/me/registration/eligible')).data.filter((x) => String(x.orderId) === String(o1));
    assert.equal(slots[0].unit, 'team');
    assert.deepEqual(slots[0].squads.map((q) => [q.code, q.memberCount]), [['Q07VB01', 3], ['Q07VB02', 1]]);
    const list = (await ctx.admin.get('/api/admin/squads?q=Q07VB')).data;
    assert.equal(list.total, 3);
    const regsAdmin = (await ctx.admin.get('/api/admin/registrations?q=Q07VB02')).data;
    assert.equal(regsAdmin.total, 1);
    const csv = await (await ctx.admin.get('/api/admin/export/squads?format=csv', { raw: true })).text();
    assert.match(csv, /Q07VB01/);

    // cancelling s2's paid order (its team is empty) removes the team and frees the place
    assert.equal((await ctx.admin.post(`/api/admin/orders/${o2}/cancel`, { reason: 'إلغاء تجريبي' })).status, 200);
    assert.equal(await M.Squad.countDocuments({ orderItem: item2 }), 0);
    assert.equal((await M.Team.findById(div._id)).registeredCount, 2);
  });
});

describe('Sign-in, phone, names and servant codes', () => {
  test('e-mail login, +20 phone, exactly three names, code = sector + church + year + M/F + number', async () => {
    const d = await M.District.create({ name: 'غرب الإسكندرية', code: 'W' });
    const ch = await M.Church.create({ name: 'كنيسة مارجرجس', district: d._id, code: '03' });
    const base = { district: String(d._id), church: String(ch._id), password: 'Servant123', confirmPassword: 'Servant123' };
    const c = new Client(ctx.base);
    // two or four names are refused; the phone is typed after +20
    const two = await c.post('/api/auth/register', { ...base, fullName: 'مينا جرجس', email: 'two@test.example', phone: '1011112222', gender: 'male', grade: 3 });
    assert.equal(two.status, 400); assert.ok(two.data.details.fullName);
    const four = await c.post('/api/auth/register', { ...base, fullName: 'مينا جرجس فهمي لبيب', email: 'four@test.example', phone: '1011112222', gender: 'male', grade: 3 });
    assert.equal(four.status, 400); assert.ok(four.data.details.fullName);
    const noMail = await c.post('/api/auth/register', { ...base, fullName: 'مينا جرجس فهمي', email: 'not-an-email', phone: '1011112222', gender: 'male', grade: 3 });
    assert.ok(noMail.data.details.email);
    const ok = await c.post('/api/auth/register', { ...base, fullName: 'مينا جرجس عبد المسيح', email: 'Mina.G@Test.Example', phone: '+20 101 111 2222', gender: 'male', grade: 3 });
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
    assert.equal(ok.data.servantCode, 'W03-3M-01', 'sector W + church 03 + 3rd year + male + 01');
    const u = await M.User.findOne({ email: 'mina.g@test.example' }).lean();
    assert.equal(u.phone, '01011112222', 'stored as a national number');
    const girl = await new Client(ctx.base).post('/api/auth/register', { ...base, fullName: 'مريم عادل نبيل', email: 'mariam@test.example', phone: '1022223333', gender: 'female', grade: 3 });
    assert.equal(girl.data.servantCode, 'W03-3F-01');
    // same e-mail cannot be used twice
    assert.equal((await new Client(ctx.base).post('/api/auth/register', { ...base, fullName: 'بيتر عادل نبيل', email: 'mariam@test.example', phone: '1033334444', gender: 'male', grade: 1 })).data.code, 'EMAIL_TAKEN');

    // servants sign in with e-mail + password; the phone no longer works for them
    assert.equal((await new Client(ctx.base).post('/api/auth/login', { identifier: 'MINA.G@test.example', password: 'Servant123' })).status, 200);
    assert.equal((await new Client(ctx.base).post('/api/auth/login', { identifier: '01011112222', password: 'Servant123' })).status, 401);

    // a servant from before e-mail sign-in can still enter with the phone, but must add an e-mail first
    await M.User.create({ fullName: 'جرجس سمير لبيب', phone: '01044445555', role: 'servant', gender: 'male', grade: 2, district: d._id, church: ch._id, passwordHash: await require('bcryptjs').hash('Servant123', 4) });
    const old = new Client(ctx.base);
    assert.equal((await old.post('/api/auth/login', { identifier: '01044445555', password: 'Servant123' })).status, 200);
    assert.equal((await old.get('/api/auth/me')).data.user.emailRequired, true);
    assert.equal((await old.get('/api/me/orders')).data.code, 'EMAIL_REQUIRED');
    assert.equal((await old.patch('/api/auth/me', { email: 'girgis@test.example' })).status, 200);
    assert.equal((await old.get('/api/me/orders')).status, 200);

    // old-format codes move to the new format
    await M.User.updateOne({ email: 'girgis@test.example' }, { $set: { servantCode: 'W03-007' } });
    await require('../src/services/codes').recodeServants();
    assert.match((await M.User.findOne({ email: 'girgis@test.example' }).lean()).servantCode, /^W03-2M-\d{2}$/);
  });
});

describe('Servant wallet (refunds and credits)', () => {
  test('staff refund / credit by servant code, caps, wallet checkout (partial + full), cancel returns money, race-safe, permissions', async () => {
    const s = await newServant();
    const me = (await s.get('/api/auth/me')).data.user;
    const sid = String(me._id);
    assert.equal((await s.get('/api/me/wallet')).data.balance, 0);

    // a paid order of 2 × 60 = 120
    const orderId = await buyAndConfirm(s, [[ids.teamC, 2]]);

    // find by code (secretary)
    const found = must(await ctx.secretary.get(`/api/admin/wallet/search?q=${encodeURIComponent(me.servantCode)}`), 'search');
    assert.equal(String(found[0]._id), sid);
    const det = must(await ctx.secretary.get(`/api/admin/wallet/${sid}`), 'detail');
    assert.equal(det.orders.find((o) => String(o._id) === String(orderId)).refundable, 120);

    // permissions: servant and customer service cannot touch wallets
    assert.equal((await s.post(`/api/admin/wallet/${sid}`, { kind: 'credit', amount: 50, reason: 'hack' })).status, 403);
    assert.equal((await ctx.cs.get(`/api/admin/wallet/${sid}`)).status, 403);

    // refund caps: never more than paid
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'refund', orderId: String(orderId), amount: 121 })).status, 409);
    must(await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'refund', orderId: String(orderId), amount: 70, reason: 'إلغاء نشاط' }), 'refund 70');
    // parallel refunds of the remaining 50: only one succeeds
    const par = await Promise.all([1, 2, 3].map(() => ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'refund', orderId: String(orderId), amount: 50 })));
    assert.equal(par.filter((r) => r.status === 201).length, 1, JSON.stringify(par.map((r) => r.status)));
    assert.equal((await M.Order.findById(orderId)).refundedAmount, 120);
    assert.equal((await s.get('/api/me/wallet')).data.balance, 120);

    // credit needs a reason; amounts validated
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'credit', amount: 30 })).status, 400);
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'credit', amount: -5, reason: 'سبب' })).status, 400);
    must(await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'credit', amount: 30, reason: 'فرق سعر' }), 'credit');
    const w = (await s.get('/api/me/wallet')).data;
    assert.equal(w.balance, 150);
    assert.deepEqual(w.transactions.map((t) => t.kind), ['credit', 'refund', 'refund']);
    assert.ok(await M.AuditLog.exists({ action: 'wallet.credit' }));
    assert.ok(await M.AuditLog.exists({ action: 'wallet.refund' }));

    // partial wallet checkout: 3 × 60 = 180, wallet 150 → 30 left to transfer
    assert.equal((await s.post('/api/me/cart/items', { teamId: String(ids.teamC), quantity: 3 })).status, 201);
    assert.equal((await s.get('/api/me/cart')).data.walletBalance, 150);
    const co = must(await s.post('/api/me/checkout', { checkoutKey: `w-${Date.now()}`, useWallet: true }), 'wallet checkout');
    assert.equal(co.walletUsed, 150);
    assert.equal(co.paymentStatus, 'awaiting_payment');
    assert.equal((await M.Payment.findOne({ order: co.orderId })).amount, 30);
    assert.equal((await s.get('/api/me/wallet')).data.balance, 0);

    // servant cancels → wallet part comes back
    must(await s.post(`/api/me/orders/${co.orderId}/cancel`), 'cancel');
    assert.equal((await s.get('/api/me/wallet')).data.balance, 150);

    // full wallet checkout: 2 × 60 = 120 ≤ 150 → confirmed immediately, no transfer
    assert.equal((await s.post('/api/me/cart/items', { teamId: String(ids.teamC), quantity: 2 })).status, 201);
    const full = must(await s.post('/api/me/checkout', { checkoutKey: `w2-${Date.now()}`, useWallet: true }), 'full wallet checkout');
    assert.equal(full.walletUsed, 120);
    assert.equal(full.paymentStatus, 'confirmed');
    assert.equal((await M.Payment.findOne({ order: full.orderId })).status, 'confirmed');
    assert.equal((await s.get('/api/me/wallet')).data.balance, 30);
    const elig = (await s.get('/api/me/registration/eligible')).data.find((x) => String(x.orderId) === String(full.orderId));
    assert.ok(elig && elig.eligible, 'registration open after a wallet-paid order');

    // a wallet-paid order is not refundable twice: staff cancel with refund returns the wallet part only once
    const r = must(await ctx.admin.post(`/api/admin/orders/${full.orderId}/cancel`, { reason: 'اختبار', refund: true }), 'staff cancel');
    assert.equal(r.walletReturned, 120);
    assert.equal(r.refunded, 0);
    assert.equal((await s.get('/api/me/wallet')).data.balance, 150);

    // staff cancel of an InstaPay-paid order with refund → whole amount to the wallet
    const paidId = await buyAndConfirm(s, [[ids.teamU, 1]]);
    const r2 = must(await ctx.admin.post(`/api/admin/orders/${paidId}/cancel`, { reason: 'اختبار', refund: true }), 'staff cancel 2');
    assert.equal(r2.refunded, 10);
    assert.equal((await s.get('/api/me/wallet')).data.balance, 160);
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'refund', orderId: String(paidId), amount: 1 })).status, 409);

    // double-spend: two parallel checkouts with the wallet can never spend more than the balance
    const s2 = await newServant();
    const sid2 = String((await s2.get('/api/auth/me')).data.user._id);
    must(await ctx.secretary.post(`/api/admin/wallet/${sid2}`, { kind: 'credit', amount: 60, reason: 'تعويض' }), 'credit 2');
    assert.equal((await s2.post('/api/me/cart/items', { teamId: String(ids.teamC), quantity: 1 })).status, 201);
    await Promise.all([1, 2, 3].map((i) => s2.post('/api/me/checkout', { checkoutKey: `race-${i}-${Date.now()}`, useWallet: true })));
    const spent = await M.Order.aggregate([{ $match: { servant: new (require('mongoose').Types.ObjectId)(sid2) } }, { $group: { _id: null, w: { $sum: '$walletUsed' } } }]);
    assert.ok((spent[0]?.w || 0) <= 60);
    const bal = (await s2.get('/api/me/wallet')).data.balance;
    assert.equal(bal + (spent[0]?.w || 0), 60, 'money is never created or lost');
    assert.ok(bal >= 0);

    // export
    const x = await ctx.admin.get('/api/admin/export/wallet?format=csv', { raw: true });
    assert.equal(x.status, 200);
  });

  test('reduce an order: bought 5 teams, needs 4 → 1 team refunded to the wallet; only unused units; unpaid orders just cost less', async () => {
    const cat = await M.ActivityCategory.findOne({ name: 'فنون' });
    const fd = new FormData();
    fd.append('name', 'هوكي الفرق'); fd.append('code', 'HK'); fd.append('category', String(cat._id));
    fd.append('participation', 'team'); fd.append('squadMin', '2'); fd.append('squadMax', '5');
    const act = must(await ctx.admin.req('POST', '/api/admin/activities', fd), 'activity');
    const div = must(await ctx.admin.post('/api/admin/teams', { activity: act._id, name: 'بنين', price: 500, capacity: 10, genderRule: 'male' }), 'division');

    const s = await newServant();
    const sid = String((await s.get('/api/auth/me')).data.user._id);
    const orderId = await buyAndConfirm(s, [[div._id, 5]]);
    let order = await M.Order.findById(orderId);
    const itemId = String(order.items[0]._id);
    assert.equal(await M.Squad.countDocuments({ orderItem: itemId }), 5);
    assert.equal((await M.Team.findById(div._id)).registeredCount, 5);

    // the wallet desk lists the item with 5 unused teams
    const det = must(await ctx.secretary.get(`/api/admin/wallet/${sid}`), 'detail');
    assert.equal(det.orders.find((o) => String(o._id) === String(orderId)).items[0].free, 5);

    // servant / customer service cannot reduce
    assert.equal((await s.post(`/api/admin/wallet/orders/${orderId}/reduce`, { itemId, by: 1 })).status, 403);
    assert.equal((await ctx.cs.post(`/api/admin/wallet/orders/${orderId}/reduce`, { itemId, by: 1 })).status, 403);
    // whole order → use cancel instead
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/orders/${orderId}/reduce`, { itemId, by: 5 })).data.code, 'USE_CANCEL');

    // 5 → 4: one team's price back to the wallet, one empty team deleted, its place freed
    const r = must(await ctx.secretary.post(`/api/admin/wallet/orders/${orderId}/reduce`, { itemId, by: 1, reason: 'محتاج 4 بس' }), 'reduce');
    assert.equal(r.refunded, 500);
    assert.equal(r.balance, 500);
    order = await M.Order.findById(orderId);
    assert.equal(order.total, 2000);
    assert.equal(order.items[0].quantity, 4);
    assert.equal(order.items[0].subtotal, 2000);
    assert.equal(await M.Squad.countDocuments({ orderItem: itemId }), 4);
    assert.equal((await M.Team.findById(div._id)).registeredCount, 4);
    assert.ok(await M.AuditLog.exists({ action: 'order.reduce' }));
    const w = (await s.get('/api/me/wallet')).data;
    assert.equal(w.transactions[0].kind, 'refund');

    // teams with members can't be removed
    const left = await M.Squad.find({ orderItem: itemId }).sort({ number: 1 });
    await M.Squad.updateMany({ _id: { $in: left.slice(0, 3).map((q) => q._id) } }, { $set: { memberCount: 2 } });
    const used = await ctx.secretary.post(`/api/admin/wallet/orders/${orderId}/reduce`, { itemId, by: 2 });
    assert.equal(used.status, 409);
    assert.equal(used.data.code, 'UNITS_IN_USE');
    // refunds never exceed what is left: a full refund then a reduction is refused
    must(await ctx.secretary.post(`/api/admin/wallet/${sid}`, { kind: 'refund', orderId: String(orderId), amount: 2000 }), 'full refund');
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/orders/${orderId}/reduce`, { itemId, by: 1 })).data.code, 'REFUND_TOO_BIG');

    // unpaid order (per-child places): the amount to transfer goes down, no refund
    assert.equal((await s.post('/api/me/cart/items', { teamId: String(ids.teamC), quantity: 3 })).status, 201);
    const co = must(await s.post('/api/me/checkout', { checkoutKey: `red-${Date.now()}` }), 'checkout');
    const pitem = String((await M.Order.findById(co.orderId)).items[0]._id);
    const r2 = must(await ctx.secretary.post(`/api/admin/wallet/orders/${co.orderId}/reduce`, { itemId: pitem, by: 1 }), 'reduce unpaid');
    assert.equal(r2.refunded, 0);
    assert.equal((await M.Payment.findOne({ order: co.orderId })).amount, 120);
    // under payment review → refused until reviewed
    const pf = new FormData(); pf.append('proof', PNG(), 'p.png');
    assert.equal((await s.req('POST', `/api/me/orders/${co.orderId}/payment-proof`, pf)).status, 200);
    assert.equal((await ctx.secretary.post(`/api/admin/wallet/orders/${co.orderId}/reduce`, { itemId: pitem, by: 1 })).data.code, 'PAYMENT_PENDING');
  });
});

describe('Security', () => {
  test('unauthenticated, CSRF, NoSQL injection, role tampering', async () => {
    const anon = new Client(ctx.base);
    assert.equal((await anon.get('/api/me/orders')).status, 401);
    assert.equal((await anon.get('/api/admin/orders')).status, 401);
    const s = await newServant();
    assert.equal((await s.post('/api/me/cart/items', { teamId: String(ids.teamC) }, { csrf: false })).status, 403);
    const inj = await anon.post('/api/auth/login', { identifier: { $ne: null }, password: { $ne: null } });
    assert.ok([400, 401].includes(inj.status));
    const reg = await anon.post('/api/auth/register', { fullName: 'هاكر محمد علي', phone: nextPhone(), gender: 'male', district: String(ids.district), church: String(ids.church), grade: 1, password: 'Servant123', confirmPassword: 'Servant123', role: 'super_admin', status: 'active' });
    assert.equal(reg.status, 201);
    assert.equal((await anon.get('/api/auth/me')).data.user.role, 'servant');
  });

  test('suspension kills the session and is audited', async () => {
    const s = await newServant();
    const me = (await s.get('/api/auth/me')).data.user;
    assert.equal((await ctx.admin.post(`/api/admin/servants/${me._id}/status`, { status: 'suspended', reason: 'مخالفة' })).status, 200);
    assert.equal((await s.get('/api/me/overview')).status, 401);
    assert.ok(await M.AuditLog.exists({ action: 'servant.suspended' }));
  });

  test('exports respect permissions and produce CSV / XLSX', async () => {
    const csv = await ctx.admin.get('/api/admin/export/registrations?format=csv', { raw: true });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /اسم المخدوم/);
    const x = await ctx.admin.get('/api/admin/export/capacity?format=xlsx', { raw: true });
    assert.equal(x.status, 200);
    assert.match(x.headers.get('content-type'), /spreadsheetml/);
    assert.equal((await ctx.secretary.get('/api/admin/export/registrations')).status, 403);
    assert.equal((await ctx.cs.get('/api/admin/reports')).status, 403);
    const rep = await ctx.admin.get('/api/admin/reports');
    assert.equal(rep.status, 200);
    assert.ok(rep.data.revenue.confirmed > 0);
  });
});

describe('Admin: edit and delete servants and children', () => {
  test('full servant edit moves the church place and re-issues the code; child edit; delete frees every place', async () => {
    const ch2 = (await ctx.admin.post('/api/admin/churches', { name: 'كنيسة التعديل', district: String(ids.district) })).data;
    const s = await newServant();
    const me = (await s.get('/api/auth/me')).data.user;
    const sid = String(me._id);
    const placeOf = async (id) => ((await M.Church.findById(id).lean()).gradeCounts?.male?.['1']) || 0;
    const oldPlaces = await placeOf(ids.church);

    // customer service can view but not edit or delete
    assert.equal((await ctx.cs.put(`/api/admin/servants/${sid}`, { fullName: 'بيتر سمير فهمي' })).status, 403);
    assert.equal((await ctx.secretary.req('DELETE', `/api/admin/servants/${sid}`, { reason: 'تجربة الحذف' })).status, 403);

    // move church + year + name in one save → code re-issued, places moved
    const r = must(await ctx.admin.put(`/api/admin/servants/${sid}`, { fullName: 'بيتر سمير فهمي', church: ch2._id, grade: 2, email: 'peter.edit@example.com' }), 'edit servant');
    assert.ok(r.changed);
    const u = await M.User.findById(sid).lean();
    assert.equal(u.fullName, 'بيتر سمير فهمي'); assert.equal(String(u.church), String(ch2._id)); assert.equal(u.grade, 2); assert.equal(u.email, 'peter.edit@example.com');
    assert.notEqual(u.servantCode, me.servantCode); assert.equal(r.servantCode, u.servantCode);
    assert.equal(await placeOf(ids.church), oldPlaces - 1);
    assert.equal((await M.Church.findById(ch2._id).lean()).gradeCounts.male['2'], 1);
    assert.ok(await M.AuditLog.exists({ action: 'servant.update', entityId: sid }));
    // typed code; duplicates refused
    must(await ctx.admin.put(`/api/admin/servants/${sid}`, { servantCode: 'E99-2M-07' }), 'set code');
    assert.equal((await M.User.findById(sid)).servantCode, 'E99-2M-07');
    const other = await newServant();
    const oid = String((await other.get('/api/auth/me')).data.user._id);
    assert.equal((await ctx.admin.put(`/api/admin/servants/${oid}`, { servantCode: 'E99-2M-07' })).status, 409);

    // buy + register a child, then edit and delete the child
    const s2 = await (async () => { const c = new Client(ctx.base); must(await c.post('/api/auth/login', { identifier: 'peter.edit@example.com', password: 'Servant123' }), 'login after edit'); return c; })();
    const orderId = await buyAndConfirm(s2, [[ids.teamC, 2]]);
    const item = (await M.Order.findById(orderId)).items[0];
    assert.equal((await regChild(s2, orderId, item._id, 'يوسف مينا جرجس')).status, 201);
    const child = await M.Child.findOne({ servant: sid });
    must(await ctx.admin.put(`/api/admin/children/${child._id}`, { fullName: 'يوسف مينا عادل', phone: '01012345678' }), 'edit child');
    assert.equal((await M.Child.findById(child._id)).fullName, 'يوسف مينا عادل');
    // the drawing team is boys-only → cannot become female while registered
    assert.equal((await ctx.admin.put(`/api/admin/children/${child._id}`, { gender: 'female' })).status, 409);
    const det = must(await ctx.admin.get(`/api/admin/children/${child._id}`), 'child detail');
    assert.equal(det.registrations.length, 1);
    const teamBefore = (await M.Team.findById(ids.teamC)).registeredCount;
    must(await ctx.admin.del(`/api/admin/children/${child._id}`), 'delete child');
    assert.equal(await M.Child.countDocuments({ _id: child._id }), 0);
    assert.equal((await M.Team.findById(ids.teamC)).registeredCount, teamBefore - 1);
    assert.equal((await M.Order.findById(orderId)).items[0].remaining, 2);

    // delete the servant: summary first, reason required, then everything goes and the places come back
    assert.equal((await regChild(s2, orderId, item._id, 'كيرلس مينا جرجس')).status, 201);
    const sum = must(await ctx.admin.get(`/api/admin/servants/${sid}/delete-summary`), 'summary');
    assert.equal(sum.activeOrders, 1); assert.equal(sum.registrations, 1); assert.ok(sum.paid > 0);
    assert.equal((await ctx.admin.req('DELETE', `/api/admin/servants/${sid}`, {})).status, 400);
    const held = (await M.Team.findById(ids.teamC)).registeredCount;
    must(await ctx.admin.req('DELETE', `/api/admin/servants/${sid}`, { reason: 'حساب مكرر' }), 'delete servant');
    assert.equal(await M.User.countDocuments({ _id: sid }), 0);
    assert.equal(await M.Order.countDocuments({ servant: sid }), 0);
    assert.equal(await M.Payment.countDocuments({ servant: sid }), 0);
    assert.equal(await M.Child.countDocuments({ servant: sid }), 0);
    assert.equal(await M.ChildRegistration.countDocuments({ servant: sid }), 0);
    assert.equal((await M.Team.findById(ids.teamC)).registeredCount, held - 1);
    assert.equal((await M.Church.findById(ch2._id).lean()).gradeCounts.male['2'], 0);
    assert.ok(await M.AuditLog.exists({ action: 'servant.delete', entityId: sid }));
    // the deleted account can no longer use its session
    assert.equal((await s2.get('/api/me/overview')).status, 401);
  });
});

// runs last: the sync replaces the test districts with the 4 official sectors
describe('Official churches list (Patriarchate numbers)', () => {
  test('existing churches are matched, renamed and renumbered; servants get new codes; old ones are switched off', async () => {
    const { syncOfficialChurches } = require('../src/services/officialChurches');
    const east = await M.District.findById(ids.district);
    const agami = await M.District.create({ name: 'العجمي', code: 'A' });
    const gian = await M.Church.create({ name: 'كنيسة السيدة العذراء مريم وماريوحنا الحبيب – جناكليس', district: east._id });
    const bitash = await M.Church.create({ name: 'كنيسة السيدة العذراء مريم ومارمرقس الرسول – البيطاش', district: agami._id });
    const gone = await M.Church.create({ name: 'كنيسة الشهيد العظيم مارمينا – كينج مريوط', district: agami._id });
    const reg = async (church, district) => {
      const c = new Client(ctx.base);
      must(await c.post('/api/auth/register', { fullName: 'مينا جرجس عبد المسيح', phone: nextPhone(), gender: 'male', grade: 2, district: String(district), church: String(church), password: 'Servant123', confirmPassword: 'Servant123' }), 'register');
      return c;
    };
    const s1 = await reg(gian._id, east._id); const s2 = await reg(bitash._id, agami._id); const s3 = await reg(gone._id, agami._id);
    const id3 = (await s3.get('/api/auth/me')).data.user._id;

    const r = await syncOfficialChurches({ force: true, log: () => {} });
    assert.ok(r.created > 80);
    // sectors: 4 official ones active, العجمي switched off
    const active = await M.District.find({ isActive: true }).sort({ sortOrder: 1 }).lean();
    assert.deepEqual(active.map((d) => d.code), ['C', 'E', 'M', 'W']);
    assert.equal((await M.District.findById(agami._id)).isActive, false);
    assert.equal(await M.Church.countDocuments({ isActive: true }), 95);
    // جناكليس keeps its id, gets the official name and number 09 in the east sector
    const g = await M.Church.findById(gian._id);
    assert.equal(g.code, '09'); assert.equal(g.name, 'كنيسة السيدة العذراء ويوحنا الحبيب – جناكليس');
    assert.equal((await s1.get('/api/auth/me')).data.user.servantCode, 'E09-2M-01');
    // البيطاش moves from العجمي to غرب (W56) and its servant follows
    const b = await M.Church.findById(bitash._id);
    assert.equal(String(b.district), String(active.find((d) => d.code === 'W')._id)); assert.equal(b.code, '56');
    const u2 = (await s2.get('/api/auth/me')).data.user;
    assert.equal(u2.servantCode, 'W56-2M-01'); assert.equal(String(u2.district), String(b.district));
    // a church not on the list is switched off; its servant is asked to choose again
    assert.equal((await M.Church.findById(gone._id)).isActive, false);
    assert.equal((await s3.get('/api/me/overview')).data.churchRetired, true);
    assert.equal((await s1.get('/api/me/overview')).data.churchRetired, false);
    const pub = (await new Client(ctx.base).get('/api/public/districts')).data;
    assert.equal(pub.length, 4);
    // choosing an official church gives a code for that church
    must(await s3.patch('/api/auth/me', { church: String(gian._id) }), 'move church');
    assert.equal((await M.User.findById(id3)).servantCode, 'E09-2M-02');
    assert.equal((await s3.get('/api/me/overview')).data.churchRetired, false);
    // runs once: the marker stops a second automatic run
    assert.equal(await syncOfficialChurches({ log: () => {} }), null);
  });
});
