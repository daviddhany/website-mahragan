'use strict';
const crypto = require('crypto');
const multer = require('multer');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const sanitize = require('mongo-sanitize');
const env = require('../config/env');
const { HttpError, httpError } = require('../utils/http');
const { securityEvent } = require('../services/securityLog');

/* ── Cookie helper (no extra dependency) ──────────────────────────── */
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

/* ── CSRF: signed double-submit cookie + Origin check ─────────────── */
const CSRF_COOKIE = 'mh_csrf';
function sign(v) {
  return crypto.createHmac('sha256', env.sessionSecret).update(v).digest('base64url').slice(0, 24);
}
function issueCsrf(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  let token = cookies[CSRF_COOKIE];
  if (!token || !validToken(token)) {
    const raw = crypto.randomBytes(18).toString('base64url');
    token = `${raw}.${sign(raw)}`;
    res.cookie(CSRF_COOKIE, token, { httpOnly: false, sameSite: 'lax', secure: env.isProduction, path: '/' });
  }
  req.csrfToken = token;
  next();
}
function validToken(t) {
  const [raw, sig] = String(t).split('.');
  if (!raw || !sig) return false;
  const expected = sign(raw);
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}
function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let bad = false;
    try { bad = new URL(origin).host !== req.headers.host; } catch { bad = true; }
    if (bad) {
      securityEvent('csrf_origin_rejected', req, { origin: String(origin).slice(0, 100) });
      return next(httpError(403, 'طلب غير موثوق (Origin)', 'CSRF'));
    }
  }
  const cookie = parseCookies(req.headers.cookie)[CSRF_COOKIE];
  const header = req.headers['x-csrf-token'];
  if (!cookie || !header || cookie !== header || !validToken(header)) {
    securityEvent('csrf_token_rejected', req);
    return next(httpError(403, 'انتهت صلاحية الصفحة، أعد تحميلها وحاول مرة أخرى', 'CSRF'));
  }
  next();
}

/* ── NoSQL injection: strip $-prefixed keys ───────────────────────── */
function sanitizeInput(req, res, next) {
  if (req.body) req.body = sanitize(req.body);
  if (req.params) req.params = sanitize(req.params);
  if (req.query) {
    const q = sanitize({ ...req.query });
    Object.defineProperty(req, 'query', { value: q, writable: true, configurable: true });
  }
  next();
}

/* ── Rate limits ──────────────────────────────────────────────────── */
const limiter = (windowMin, max, message, extra = {}) =>
  rateLimit({
    windowMs: windowMin * 60 * 1000,
    max: env.isTest || env.rateLimitDisabled ? 1000000 : max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: message },
    handler: (req, res, next, options) => {
      securityEvent('rate_limited', req, { limit: options.limit });
      res.status(options.statusCode).json(options.message);
    },
    ...extra
  });
const limits = {
  api: limiter(15, 1500, 'طلبات كثيرة جداً، حاول بعد قليل'),
  login: limiter(15, 10, 'محاولات دخول كثيرة. حاول مرة أخرى بعد 15 دقيقة', { skipSuccessfulRequests: true }),
  register: limiter(60, 20, 'محاولات تسجيل كثيرة، حاول لاحقاً'),
  upload: limiter(15, 40, 'رفعت ملفات كثيرة، حاول بعد قليل'),
  chat: limiter(1, 40, 'رسائل كثيرة، تمهّل قليلاً')
};

/* ── Uploads: memory storage; type/magic-byte checks happen in services/storage ── */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes, files: 5, fields: 60, fieldSize: 64 * 1024, parts: 70, headerPairs: 100 }
});

/* ── Error handler (no stack traces / internals leak to clients) ──── */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
  }
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE'
      ? `حجم الملف أكبر من المسموح (${Math.round(env.maxUploadBytes / 1048576)} ميجا)`
      : 'خطأ في رفع الملف';
    return res.status(400).json({ error: msg, code: err.code });
  }
  if (err instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({ error: 'بيانات غير صالحة', details: Object.values(err.errors).map((e) => e.message) });
  }
  if (err instanceof mongoose.Error.CastError) {
    return res.status(400).json({ error: 'معرّف غير صالح' });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ error: 'هذه البيانات مسجلة من قبل', code: 'DUPLICATE' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'صيغة الطلب غير صحيحة' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'حجم الطلب كبير جداً' });
  }
  // client errors raised by express/serve-static (e.g. 403 for "../" paths, 404, 416) keep their status
  const status = err && (err.status || err.statusCode);
  if (status >= 400 && status < 500) {
    if (status === 403) securityEvent('forbidden_path', req);
    return res.status(status).json({ error: status === 404 ? 'غير موجود' : 'طلب مرفوض' });
  }
  console.error('[error]', req.method, req.originalUrl, err);
  res.status(500).json({ error: 'حدث خطأ غير متوقع، حاول مرة أخرى' });
}

module.exports = { parseCookies, issueCsrf, verifyCsrf, sanitizeInput, limits, upload, errorHandler };
