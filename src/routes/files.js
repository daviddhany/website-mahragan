'use strict';
/**
 * Private document access. Files are never publicly addressable; each request is
 * authorized against ownership or a staff permission before streaming / signing.
 */
const express = require('express');
const { Payment, ChildRegistration } = require('../models');
const { asyncHandler, httpError } = require('../utils/http');
const { requireAuth, can } = require('../middleware/auth');
const storage = require('../services/storage');
const v = require('../utils/validate');

const router = express.Router();
router.use(requireAuth);

/**
 * Streams the file from our own origin. Cloud files are fetched server-side through a short-lived
 * signed URL instead of redirecting the browser: a redirect to another host is blocked by the
 * page's Content-Security-Policy for <img> previews, and it would also expose the signed URL.
 */
async function send(res, file) {
  const r = file && storage.resolvePrivate(file.key);
  if (!r) throw httpError(404, 'الملف غير موجود');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(file.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="document.${(file.mime || '').split('/')[1] || 'bin'}"`);
  if (r.redirect) {
    const upstream = await fetch(r.redirect, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!upstream || !upstream.ok) throw httpError(502, 'تعذّر تحميل الملف من التخزين، حاول مرة أخرى');
    return res.end(Buffer.from(await upstream.arrayBuffer()));
  }
  res.sendFile(r.path);
}

router.get('/payment/:id', asyncHandler(async (req, res) => {
  const payment = await Payment.findById(v.objectId(req.params.id)).lean();
  if (!payment) throw httpError(404, 'غير موجود');
  const isOwner = String(payment.servant) === String(req.user._id);
  const isStaff = req.role && req.role.isStaff && (can(req, 'payments.view') || can(req, 'payments.review'));
  if (!isOwner && !isStaff) throw httpError(403, 'غير مصرح');
  let file = payment.proof;
  if (req.query.h !== undefined) {
    const idx = v.int(req.query.h, { min: 0, max: 1000 });
    const h = idx !== null ? payment.history[idx] : null;
    file = h && h.proof;
  }
  await send(res, file);
}));

router.get('/birth-certificate/:id', asyncHandler(async (req, res) => {
  const reg = await ChildRegistration.findById(v.objectId(req.params.id)).lean();
  if (!reg) throw httpError(404, 'غير موجود');
  const isOwner = String(reg.servant) === String(req.user._id);
  const isStaff = req.role && req.role.isStaff && can(req, 'documents.view');
  if (!isOwner && !isStaff) throw httpError(403, 'غير مصرح');
  await send(res, reg.birthCertificate);
}));

module.exports = router;
