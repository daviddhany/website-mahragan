'use strict';
/* Test harness: boots the real app (HTTP + Socket.IO) on a random port against an isolated DB. */
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27019/alex_mahragan_test';
process.env.STORAGE_DIR = './.test-db/storage';
process.env.STORAGE_DRIVER = 'local';

const http = require('http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

async function boot() {
  const env = require('../src/config/env');
  const { connectDB } = require('../src/config/db');
  await connectDB(env.mongoUri);
  await mongoose.connection.dropDatabase();
  const { ensureDefaultRoles } = require('../src/services/core');
  await ensureDefaultRoles();
  const models = require('../src/models');
  await Promise.all(Object.values(models).filter((m) => m && m.syncIndexes).map((m) => m.syncIndexes()));
  const { createApp } = require('../src/app');
  const { attachSocket } = require('../src/socket');
  const app = createApp();
  const server = http.createServer(app);
  attachSocket(server, app.locals.sessionMiddleware);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, models, server,
    async close() {
      require('../src/services/core').realtime.io?.close();
      await new Promise((r) => server.close(r));
      await mongoose.disconnect();
    }
  };
}

/**
 * Servants sign in with e-mail now. Older tests sign up with a phone only, so the harness gives every
 * such sign-up the e-mail s<phone>@test.example and translates a later login by that phone to it.
 */
const servantEmails = new Map();
function withTestEmail(path, body) {
  if (!body || body instanceof FormData || typeof body !== 'object') return body;
  if (path === '/api/auth/register' && body.email === undefined && typeof body.phone === 'string') {
    const email = `s${body.phone.replace(/\D/g, '')}@test.example`;
    servantEmails.set(body.phone, email);
    return { ...body, email };
  }
  if (path === '/api/auth/login' && typeof body.identifier === 'string' && servantEmails.has(body.identifier)) {
    return { ...body, identifier: servantEmails.get(body.identifier) };
  }
  return body;
}

class Client {
  constructor(base) { this.base = base; this.jar = {}; }
  cookieHeader() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.jar[pair.slice(0, i)] = pair.slice(i + 1);
    }
  }
  async req(method, path, body, { csrf = true, raw = false } = {}) {
    body = withTestEmail(path, body);
    if (!this.jar.mh_csrf) { const r = await fetch(this.base + '/api/health', { headers: { cookie: this.cookieHeader() } }); this.store(r); }
    const headers = { cookie: this.cookieHeader(), accept: 'application/json' };
    if (csrf && method !== 'GET') headers['x-csrf-token'] = decodeURIComponent(this.jar.mh_csrf);
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(this.base + path, { method, headers, body: payload, redirect: 'manual' });
    this.store(res);
    if (raw) return res;
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  get(p, o) { return this.req('GET', p, undefined, o); }
  post(p, b, o) { return this.req('POST', p, b ?? {}, o); }
  put(p, b) { return this.req('PUT', p, b ?? {}); }
  patch(p, b) { return this.req('PATCH', p, b ?? {}); }
  del(p) { return this.req('DELETE', p); }
}

const PNG = () => new Blob([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])], { type: 'image/png' });
const PDF = () => new Blob([Buffer.from('%PDF-1.4\n% test document\n')], { type: 'application/pdf' });
const FAKE_PNG = () => new Blob([Buffer.from('<script>alert(1)</script>')], { type: 'image/png' });

async function staff(models, role, phone) {
  await models.User.create({ fullName: `موظف ${role}`, phone, role, passwordHash: await bcrypt.hash('Staff12345', 4) });
  return phone;
}

module.exports = { boot, Client, PNG, PDF, FAKE_PNG, staff };
