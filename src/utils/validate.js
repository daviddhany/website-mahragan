'use strict';
const mongoose = require('mongoose');
const { httpError } = require('./http');

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function normalizeDigits(v) {
  return String(v ?? '').replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}
function str(v, { max = 500 } = {}) {
  if (v === undefined || v === null || typeof v === 'object') return '';
  return String(v).trim().slice(0, max);
}
function normalizeName(v) {
  return str(v, { max: 120 }).replace(/\s+/g, ' ');
}
/** Egyptian mobile number: 11 digits starting with 010/011/012/015 */
function phone(v) {
  const p = normalizeDigits(typeof v === 'object' ? '' : v).replace(/[\s-]/g, '');
  return /^01[0125]\d{8}$/.test(p) ? p : null;
}
function isArabicTripleName(v) {
  const n = normalizeName(v);
  return /^[؀-ۿ\s]+$/.test(n) && n.split(' ').length >= 3;
}
function objectId(v, label = 'المعرّف') {
  if (typeof v !== 'string' && !(v instanceof mongoose.Types.ObjectId)) throw httpError(400, `${label} غير صالح`);
  if (!mongoose.isValidObjectId(v)) throw httpError(400, `${label} غير صالح`);
  return new mongoose.Types.ObjectId(String(v));
}
function optionalObjectId(v) {
  return typeof v === 'string' && mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(v) : null;
}
function int(v, { min = 0, max = 1e9 } = {}) {
  if (v === '' || v === null || v === undefined || typeof v === 'object') return null;
  const n = Number(normalizeDigits(v));
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}
function money(v) {
  if (v === '' || v === null || v === undefined || typeof v === 'object') return null;
  const n = Number(normalizeDigits(v));
  if (!Number.isFinite(n) || n < 0 || n > 1e7) return null;
  return Math.round(n * 100) / 100;
}
function bool(v) {
  return v === true || v === 'true' || v === '1' || v === 1 || v === 'on';
}
function date(v) {
  if (!v || typeof v === 'object') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
function oneOf(v, list, fallback) {
  return list.includes(v) ? v : fallback;
}
function ensure(cond, message) {
  if (!cond) throw httpError(400, message);
}
module.exports = {
  normalizeDigits, str, normalizeName, phone, isArabicTripleName, objectId, optionalObjectId,
  int, money, bool, date, oneOf, ensure
};
