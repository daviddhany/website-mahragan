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
/**
 * Egyptian mobile number. Accepts "01xxxxxxxxx", "1xxxxxxxxx" (typed after a fixed +20),
 * "+201xxxxxxxxx", "00201…" or "201…". Stored canonically as 11 digits "01xxxxxxxxx".
 */
function phone(v) {
  let p = normalizeDigits(typeof v === 'object' ? '' : v).replace(/[\s\-()]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0020')) p = p.slice(4);
  else if (p.startsWith('20') && p.length === 12) p = p.slice(2);
  if (/^1[0125]\d{8}$/.test(p)) p = `0${p}`;
  return /^01[0125]\d{8}$/.test(p) ? p : null;
}
/** "01xxxxxxxxx" → "+20 1xx xxx xxxx" for display */
function intlPhone(p) {
  return /^01\d{9}$/.test(p || '') ? `+20${p.slice(1)}` : p || '';
}
const EMAIL_RX = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;
function email(v) {
  const e = str(v, { max: 120 }).toLowerCase();
  return EMAIL_RX.test(e) ? e : null;
}
/** Words of a name, keeping compound first parts together: "عبد المسيح", "أبو سيفين". */
function nameWords(v) {
  const parts = normalizeName(v).split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (/^(عبد|ابو|أبو|ابا|أبا)$/.test(parts[i]) && parts[i + 1]) { out.push(`${parts[i]} ${parts[i + 1]}`); i++; } else out.push(parts[i]);
  }
  return out;
}
/** Exactly three Arabic names (the person, the father, the grandfather) — not two, not four. */
function isArabicTripleName(v) {
  const n = normalizeName(v);
  return /^[؀-ۿ\s]+$/.test(n) && nameWords(n).length === 3;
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
  normalizeDigits, str, normalizeName, phone, intlPhone, email, nameWords, isArabicTripleName, objectId, optionalObjectId,
  int, money, bool, date, oneOf, ensure
};
