'use strict';
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const { User, SupportConversation } = require('./models');
const { getRoleMap, realtime } = require('./services/core');

/** Socket.IO shares the express session; rooms: user:<id>, staff:support, staff:payments, conv:<id>. */
function attachSocket(server, sessionMiddleware) {
  const io = new Server(server, { serveClient: true, cors: { origin: false } });
  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    try {
      const s = socket.request.session;
      if (!s || !s.uid) return next(new Error('unauthorized'));
      const user = await User.findById(s.uid).lean();
      if (!user || user.status !== 'active' || user.sessionVersion !== s.sv) return next(new Error('unauthorized'));
      const role = (await getRoleMap()).get(user.role) || { permissions: [], isStaff: false };
      socket.data.user = user;
      socket.data.role = role;
      next();
    } catch (e) {
      next(new Error('unauthorized'));
    }
  });

  const has = (role, p) => role.isStaff && (role.permissions.includes('*') || role.permissions.includes(p));

  io.on('connection', (socket) => {
    const { user, role } = socket.data;
    socket.join(`user:${user._id}`);
    if (has(role, 'support.handle')) socket.join('staff:support');
    if (has(role, 'payments.review')) socket.join('staff:payments');

    socket.on('conv:join', async (id, ack) => {
      try {
        if (!mongoose.isValidObjectId(id)) throw new Error('bad id');
        const conv = await SupportConversation.findById(id).select('servant').lean();
        const allowed = conv && (String(conv.servant) === String(user._id) || has(role, 'support.handle'));
        if (!allowed) throw new Error('forbidden');
        socket.join(`conv:${id}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (e) {
        if (typeof ack === 'function') ack({ ok: false });
      }
    });
    socket.on('conv:leave', (id) => socket.leave(`conv:${id}`));
    socket.on('conv:typing', (id) => {
      if (socket.rooms.has(`conv:${id}`)) {
        socket.to(`conv:${id}`).emit('support:typing', { conversationId: id, staff: role.isStaff });
      }
    });
  });

  realtime.io = io;
  return io;
}

module.exports = { attachSocket };
