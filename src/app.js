'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const helmet = require('helmet');
const mongoose = require('mongoose');
const env = require('./config/env');
const { loadUser, can } = require('./middleware/auth');
const { issueCsrf, verifyCsrf, sanitizeInput, limits, errorHandler } = require('./middleware/security');
const storage = require('./services/storage');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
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
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'frame-src': ["'self'", 'https://res.cloudinary.com'],
        'object-src': ["'self'"],
        'upgrade-insecure-requests': env.isProduction ? [] : null
      }
    },
    crossOriginEmbedderPolicy: false
  }));
  app.use((req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  const sessionMiddleware = session({
    name: 'mh.sid',
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    store: MongoStore.create({ client: mongoose.connection.getClient(), ttl: env.sessionMaxAgeMs / 1000, touchAfter: 600 }),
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
  app.use('/media', express.static(storage.publicRoot(), { maxAge: '7d', fallthrough: false }));
  app.get('/favicon.ico', (req, res) => res.sendFile(path.join(pub, 'img', 'mark.svg')));

  app.use(express.json({ limit: '200kb' }));
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(sessionMiddleware);
  app.use(issueCsrf);
  app.use(sanitizeInput);
  app.use(loadUser);

  // ── API
  app.get('/api/health', (req, res) => res.json({ ok: true, db: mongoose.connection.readyState === 1 }));
  app.use('/api', limits.api, verifyCsrf);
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
    res.sendFile(path.join(pub, file));
  };
  const loginRedirect = (req, res) => res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);

  app.get(['/', '/market', '/activity/:id', '/login', '/register', '/help'], page('index.html'));
  app.get(['/app', '/app/*'], (req, res, next) => {
    if (!req.user) return loginRedirect(req, res);
    if (req.user.role !== 'servant') return res.redirect(req.user.role === 'secretary' ? '/desk' : '/admin');
    next();
  }, page('app.html'));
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

  app.use((req, res) => res.status(404).sendFile(path.join(pub, '404.html')));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
