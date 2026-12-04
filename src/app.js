'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const helmet = require('helmet');
const mongoose = require('mongoose');
const env = require('./config/env');
const { loadUser, accountGate, can } = require('./middleware/auth');
const { issueCsrf, verifyCsrf, sanitizeInput, limits, errorHandler } = require('./middleware/security');
const storage = require('./services/storage');

// Page shells live in views/ (not public/): on Vercel the CDN serves public/ directly, and these
// pages must always go through the guards below. Literal paths let the bundler include them.
const VIEWS = {
  'index.html': path.join(__dirname, '..', 'views', 'index.html'),
  'app.html': path.join(__dirname, '..', 'views', 'app.html'),
  'admin.html': path.join(__dirname, '..', 'views', 'admin.html'),
  'desk.html': path.join(__dirname, '..', 'views', 'desk.html'),
  'print.html': path.join(__dirname, '..', 'views', 'print.html'),
  '404.html': path.join(__dirname, '..', 'views', '404.html')
};

function createApp() {
  const app = express();
  // Only believe X-Forwarded-For when a trusted proxy is configured (otherwise IPs – and rate limits – can be spoofed)
  app.set('trust proxy', env.trustProxy);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
        'img-src': ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
        'connect-src': ["'self'"], // covers same-origin ws:/wss: for Socket.IO
        'form-action': ["'self'"],
        'base-uri': ["'self'"],
        'frame-ancestors': ["'self'"],
        'frame-src': ["'self'", 'https://res.cloudinary.com'],
        'object-src': ["'self'"],
        'upgrade-insecure-requests': env.isProduction ? [] : null
      }
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true }
  }));
  app.use((req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });

  const sessionMiddleware = session({
    name: 'mh.sid',
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    store: MongoStore.create({ client: mongoose.connection.getClient(), dbName: mongoose.connection.name, ttl: env.sessionMaxAgeMs / 1000, touchAfter: 600 }),
    cookie: { httpOnly: true, sameSite: 'lax', secure: env.isProduction, maxAge: env.sessionMaxAgeMs }
  });
  app.locals.sessionMiddleware = sessionMiddleware;

  // ── static assets
  const pub = path.join(__dirname, '..', 'public');
  app.use(['/css', '/js', '/img'], (req, res, next) => {
    res.setHeader('Cache-Control', env.isProduction ? 'public, max-age=3600' : 'no-cache');
    next();
  });
  app.use('/css', express.static(path.join(pub, 'css')));
  app.use('/js', express.static(path.join(pub, 'js')));
  app.use('/img', express.static(path.join(pub, 'img')));
  // user-uploaded public files: never executable/scriptable even if opened directly
  app.use('/media', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (/\.(png|jpe?g|webp)$/i.test(req.path)) res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    next();
  }, express.static(storage.publicRoot(), { maxAge: '7d', fallthrough: false, dotfiles: 'deny', index: false }));
  app.get('/favicon.ico', (req, res) => res.redirect(301, '/img/mark.svg'));

  app.use(express.json({ limit: '200kb' }));
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(sessionMiddleware);
  app.use(issueCsrf);
  app.use(sanitizeInput);
  app.use(loadUser);

  // ── API
  app.get('/api/health', (req, res) => res.json({ ok: true, db: mongoose.connection.readyState === 1 }));
  app.use('/api', limits.api, verifyCsrf, accountGate);
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/public', require('./routes/public'));
  app.use('/api/me', require('./routes/servant'));
  app.use('/api/support', require('./routes/support'));
  app.use('/api/files', require('./routes/files'));
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'المسار غير موجود' }));

  // ── HTML shells (UX redirects only; every API enforces its own authorization)
  const page = (file) => (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(VIEWS[file]);
  };
  const loginRedirect = (req, res) => res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);

  app.get(['/', '/market', '/activity/:id', '/login', '/register', '/help'], page('index.html'));
  app.get(['/app', '/app/*'], (req, res, next) => {
    if (!req.user) return loginRedirect(req, res);
    if (req.user.role !== 'servant') return res.redirect(req.user.role === 'secretary' ? '/desk' : '/admin');
    next();
  }, page('app.html'));
  // print-ready reports (Save as PDF); data still comes from permission-checked APIs
  app.get('/admin/print/squads', (req, res, next) => {
    if (!req.user) return loginRedirect(req, res);
    if (!req.role || !req.role.isStaff || !(can(req, 'registrations.view') || can(req, 'registrations.manage'))) return res.redirect('/admin');
    next();
  }, page('print.html'));
  app.get(['/admin', '/admin/*'], (req, res, next) => {
    if (!req.user) return loginRedirect(req, res);
    if (!req.role || !req.role.isStaff) return res.redirect('/app');
    next();
  }, page('admin.html'));
  app.get(['/desk', '/desk/*'], (req, res, next) => {
    if (!req.user) return loginRedirect(req, res);
    if (!req.role || !req.role.isStaff || !can(req, 'payments.review')) return res.redirect(req.role && req.role.isStaff ? '/admin' : '/app');
    next();
  }, page('desk.html'));

  app.use((req, res) => res.status(404).sendFile(VIEWS['404.html']));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
