'use strict';
require('dotenv').config();
const crypto = require('crypto');
const path = require('path');

const isProduction = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

function fail(msg) {
  console.error(`[config] ${msg}`);
  process.exit(1);
}

let sessionSecret = process.env.SESSION_SECRET || '';
if (sessionSecret.length < 32 || /replace_with/.test(sessionSecret)) {
  if (isProduction) fail('SESSION_SECRET must be set to at least 32 random characters in production.');
  sessionSecret = crypto.randomBytes(48).toString('hex');
  if (!isTest) console.warn('[config] SESSION_SECRET missing/weak – using a temporary secret (sessions reset on restart).');
}

const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/alex_prep_mahragan';
if (!/^mongodb(\+srv)?:\/\/.+/.test(mongoUri)) fail('MONGODB_URI is missing or invalid.');

const storageDriver = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
if (!['local', 'cloudinary'].includes(storageDriver)) fail('STORAGE_DRIVER must be "local" or "cloudinary".');
if (storageDriver === 'cloudinary' &&
  !(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)) {
  fail('STORAGE_DRIVER=cloudinary requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.');
}

module.exports = {
  isProduction,
  isTest,
  port: Number(process.env.PORT) || 3000,
  // load-testing/simulation only; ignored in production
  rateLimitDisabled: !isProduction && process.env.RATE_LIMIT_DISABLED === '1',
  mongoUri,
  sessionSecret,
  sessionMaxAgeMs: (Number(process.env.SESSION_MAX_AGE_HOURS) || 12) * 3600 * 1000,
  storageDriver,
  storageDir: path.resolve(process.env.STORAGE_DIR || './storage'),
  maxUploadBytes: (Number(process.env.MAX_UPLOAD_MB) || 5) * 1024 * 1024,
  cloudinary: {
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  }
};
