'use strict';
/**
 * Support chat. Messages are persisted in MongoDB first, then pushed over Socket.IO.
 * Servants only ever see their own conversations; staff need support.handle.
 */
const express = require('express');
const { SupportConversation, SupportMessage, User, Order, SUPPORT_STATUSES } = require('../models');
const { asyncHandler, httpError, escapeRegex } = require('../utils/http');
const { requireAuth, can } = require('../middleware/auth');
const { limits } = require('../middleware/security');
const { audit, realtime, getRoleMap } = require('../services/core');
const v = require('../utils/validate');

const router = express.Router();
router.use(requireAuth);

const isServant = (req) => req.user.role === 'servant';
const isAgent = (req) => req.role && req.role.isStaff && can(req, 'support.handle');

function guard(req) {
  if (!isServant(req) && !isAgent(req)) throw httpError(403, 'ليست لديك صلاحية الدعم');
}

async function loadConversation(req, id) {
  const conv = await SupportConversation.findById(v.objectId(id, 'المحادثة'));
  if (!conv) throw httpError(404, 'المحادثة غير موجودة');
  if (isServant(req) && String(conv.servant) !== String(req.user._id)) throw httpError(404, 'المحادثة غير موجودة');
  if (!isServant(req) && !isAgent(req)) throw httpError(403, 'غير مصرح');
  return conv;
}

function shape(c) {
  const o = c.toObject ? c.toObject() : c;
  return {
    _id: o._id, subject: o.subject, status: o.status, lastMessageAt: o.lastMessageAt, lastMessagePreview: o.lastMessagePreview,
    unreadForServant: o.unreadForServant, unreadForStaff: o.unreadForStaff, createdAt: o.createdAt,
    servant: o.servant, assignedTo: o.assignedTo, relatedOrder: o.relatedOrder
  };
}

function broadcast(conv, event, payload) {
  realtime.toRoom(`conv:${conv._id}`, event, payload);
  realtime.toUser(conv.servant, 'support:update', { conversationId: conv._id, status: conv.status, unread: conv.unreadForServant });
  realtime.toStaff('support:update', { conversationId: conv._id, status: conv.status, assignedTo: conv.assignedTo });
}

router.get('/conversations', asyncHandler(async (req, res) => {
  guard(req);
  const filter = {};
  if (isServant(req)) filter.servant = req.user._id;
  else {
    const scope = v.oneOf(req.query.scope, ['queue', 'mine', 'all', 'active'], 'all');
    if (scope === 'queue') filter.status = 'waiting';
    if (scope === 'mine') filter.assignedTo = req.user._id;
    if (scope === 'active') filter.status = { $in: ['assigned', 'in_progress', 'waiting_for_user'] };
    const st = v.oneOf(req.query.status, SUPPORT_STATUSES, null);
    if (st) filter.status = st;
    const q = v.str(req.query.q, { max: 60 });
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      const servants = await User.find({ $or: [{ fullName: rx }, { phone: rx }, { servantCode: rx }] }).select('_id').limit(100).lean();
      filter.$or = [{ subject: rx }, { servant: { $in: servants.map((s) => s._id) } }];
    }
  }
  const list = await SupportConversation.find(filter).sort({ lastMessageAt: -1 }).limit(200)
    .populate('servant', 'fullName phone servantCode').populate('assignedTo', 'fullName').lean();
  res.json(list.map(shape));
}));

router.post('/conversations', limits.chat, asyncHandler(async (req, res) => {
  if (!isServant(req)) throw httpError(403, 'بدء المحادثة متاح للخدام فقط');
  const subject = v.str(req.body.subject, { max: 140 });
  const body = v.str(req.body.body, { max: 4000 });
  if (subject.length < 3) throw httpError(400, 'اكتب عنواناً للمحادثة');
  if (!body) throw httpError(400, 'اكتب رسالتك');
  const open = await SupportConversation.countDocuments({ servant: req.user._id, status: { $nin: ['resolved', 'closed'] } });
  if (open >= 5) throw httpError(429, 'لديك محادثات مفتوحة كثيرة، استكمل إحداها');
  let relatedOrder = null;
  if (req.body.orderId) {
    const o = await Order.findOne({ _id: v.objectId(req.body.orderId), servant: req.user._id }).select('_id').lean();
    relatedOrder = o ? o._id : null;
  }
  const conv = await SupportConversation.create({
    servant: req.user._id, subject, relatedOrder, lastMessagePreview: body.slice(0, 120), unreadForStaff: 1
  });
  await SupportMessage.create({ conversation: conv._id, sender: req.user._id, senderType: 'servant', body });
  realtime.toStaff('support:new', { conversationId: conv._id, subject, servant: req.user.fullName });
  res.status(201).json(shape(conv));
}));

router.get('/conversations/:id', asyncHandler(async (req, res) => {
  const conv = await loadConversation(req, req.params.id);
  await conv.populate([{ path: 'servant', select: 'fullName phone church district servantCode' }, { path: 'assignedTo', select: 'fullName' }]);
  const messages = await SupportMessage.find({ conversation: conv._id }).sort({ createdAt: 1 }).limit(1000)
    .populate('sender', 'fullName').lean();
  let context = null;
  if (isAgent(req)) {
    const orders = await Order.find({ servant: conv.servant._id }).sort({ createdAt: -1 }).limit(5)
      .select('orderNumber total paymentStatus status createdAt').lean();
    context = { orders };
  }
  res.json({
    conversation: shape(conv),
    messages: messages.map((m) => ({
      _id: m._id, body: m.body, senderType: m.senderType, createdAt: m.createdAt,
      senderName: m.senderType === 'staff' && isServant(req) ? 'فريق الدعم' : (m.sender && m.sender.fullName),
      mine: String(m.sender && m.sender._id) === String(req.user._id)
    })),
    context
  });
}));

router.post('/conversations/:id/messages', limits.chat, asyncHandler(async (req, res) => {
  const conv = await loadConversation(req, req.params.id);
  const body = v.str(req.body.body, { max: 4000 });
  if (!body) throw httpError(400, 'اكتب رسالتك');
  if (conv.status === 'closed') throw httpError(409, 'المحادثة مغلقة، ابدأ محادثة جديدة');

  const servantSide = isServant(req);
  if (servantSide) {
    if (conv.status === 'resolved' || conv.status === 'waiting_for_user') conv.status = conv.assignedTo ? 'in_progress' : 'waiting';
    conv.unreadForStaff += 1;
  } else {
    if (conv.assignedTo && String(conv.assignedTo) !== String(req.user._id) && !can(req, 'support.assign')) {
      throw httpError(403, 'هذه المحادثة مسندة لموظف آخر');
    }
    if (!conv.assignedTo) conv.assignedTo = req.user._id;
    if (['waiting', 'assigned', 'resolved'].includes(conv.status)) conv.status = 'in_progress';
    conv.unreadForServant += 1;
  }
  conv.lastMessageAt = new Date();
  conv.lastMessagePreview = body.slice(0, 120);
  const msg = await SupportMessage.create({ conversation: conv._id, sender: req.user._id, senderType: servantSide ? 'servant' : 'staff', body });
  await conv.save();
  const payload = {
    _id: msg._id, conversationId: conv._id, body, senderType: msg.senderType, createdAt: msg.createdAt,
    senderId: req.user._id, senderName: req.user.fullName
  };
  broadcast(conv, 'support:message', payload);
  res.status(201).json(payload);
}));

router.post('/conversations/:id/read', asyncHandler(async (req, res) => {
  const conv = await loadConversation(req, req.params.id);
  const field = isServant(req) ? 'unreadForServant' : 'unreadForStaff';
  await SupportConversation.updateOne({ _id: conv._id }, { $set: { [field]: 0 } });
  res.json({ ok: true });
}));

/** Staff: change status / assignment. */
router.patch('/conversations/:id', asyncHandler(async (req, res) => {
  if (!isAgent(req)) throw httpError(403, 'غير مصرح');
  const conv = await loadConversation(req, req.params.id);
  const before = { status: conv.status, assignedTo: conv.assignedTo };
  if (req.body.assignedTo !== undefined) {
    const target = req.body.assignedTo ? v.objectId(req.body.assignedTo, 'الموظف') : null;
    const self = target && String(target) === String(req.user._id);
    if (!self && !can(req, 'support.assign')) throw httpError(403, 'الإسناد لموظف آخر يتطلب صلاحية الإسناد');
    if (self && conv.assignedTo && String(conv.assignedTo) !== String(req.user._id) && !can(req, 'support.assign')) {
      throw httpError(409, 'المحادثة مسندة لموظف آخر');
    }
    if (target) {
      const agent = await User.findOne({ _id: target, status: 'active' }).lean();
      const roles = await getRoleMap();
      const role = agent && roles.get(agent.role);
      if (!role || !role.isStaff || !(role.permissions.includes('*') || role.permissions.includes('support.handle'))) {
        throw httpError(400, 'هذا الموظف لا يملك صلاحية الدعم');
      }
    }
    conv.assignedTo = target;
    if (target && conv.status === 'waiting') conv.status = 'assigned';
    if (!target && ['assigned', 'in_progress'].includes(conv.status)) conv.status = 'waiting';
  }
  if (req.body.status !== undefined) {
    const st = v.oneOf(req.body.status, SUPPORT_STATUSES, null);
    if (!st) throw httpError(400, 'حالة غير صالحة');
    conv.status = st;
  }
  await conv.save();
  if (before.status !== conv.status) {
    const labels = { resolved: 'تم حل المحادثة', closed: 'تم إغلاق المحادثة', waiting_for_user: 'في انتظار ردك', in_progress: 'جاري المتابعة' };
    if (labels[conv.status]) {
      const m = await SupportMessage.create({ conversation: conv._id, sender: req.user._id, senderType: 'system', body: labels[conv.status] });
      broadcast(conv, 'support:message', { _id: m._id, conversationId: conv._id, body: m.body, senderType: 'system', createdAt: m.createdAt });
    }
  }
  broadcast(conv, 'support:status', { conversationId: conv._id, status: conv.status, assignedTo: conv.assignedTo });
  await audit(req, 'support.update', 'SupportConversation', conv._id, 'تحديث محادثة دعم', { before, after: { status: conv.status, assignedTo: conv.assignedTo } });
  res.json(shape(conv));
}));

router.get('/agents', asyncHandler(async (req, res) => {
  if (!isAgent(req)) throw httpError(403, 'غير مصرح');
  const roles = await getRoleMap();
  const keys = [...roles.values()].filter((r) => r.isStaff && (r.permissions.includes('*') || r.permissions.includes('support.handle'))).map((r) => r.key);
  res.json(await User.find({ role: { $in: keys }, status: 'active' }).select('fullName role').lean());
}));

module.exports = router;
