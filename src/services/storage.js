'use strict';
/**
 * File storage abstraction.
 *  - visibility "public": activity covers / attachments / InstaPay QR → served at /media/...
 *  - visibility "private": payment proofs, birth certificates → never publicly addressable;
 *    only streamed (local) or redirected to a short-lived signed URL (Cloudinary) by
 *    /api/files/* after an ownership/permission check.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');
const { httpError } = require('../utils/http');

let cloudinary = null;
if (env.storageDriver === 'cloudinary') {
  cloudinary = require('cloudinary').v2;
  cloudinary.config({ ...env.cloudinary, secure: true });
}

const TYPES = {
  'image/jpeg': { ext: 'jpg', sig: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', sig: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { ext: 'webp', sig: (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' },
  'application/pdf': { ext: 'pdf', sig: (b) => b.slice(0, 5).toString() === '%PDF-' }
};
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DOC_TYPES = [...IMAGE_TYPES, 'application/pdf'];

function root(visibility) {
  return path.join(env.storageDir, visibility === 'public' ? 'public' : 'private');
}
function ensureDirs() {
  for (const v of ['public', 'private']) fs.mkdirSync(root(v), { recursive: true });
}
if (env.storageDriver === 'local') ensureDirs(); // Vercel's filesystem is read-only: cloud storage creates nothing on disk

/** Validates declared mime AND magic bytes, returns extension. */
function inspect(file, allowed) {
  if (!file || !file.buffer || !file.buffer.length) throw httpError(400, 'الملف مطلوب');
  const t = TYPES[file.mimetype];
  if (!t || !allowed.includes(file.mimetype) || !t.sig(file.buffer)) {
    throw httpError(400, allowed.includes('application/pdf')
      ? 'نوع الملف غير مسموح. المسموح: JPG أو PNG أو WEBP أو PDF'
      : 'نوع الصورة غير مسموح. المسموح: JPG أو PNG أو WEBP');
  }
  return t.ext;
}

async function save(file, { visibility = 'private', folder = 'misc', allowed = DOC_TYPES } = {}) {
  const ext = inspect(file, allowed);
  const id = crypto.randomBytes(16).toString('hex');
  const safeFolder = folder.replace(/[^a-z0-9-]/gi, '');
  const meta = { name: path.basename(String(file.originalname || 'file')).slice(0, 120), mime: file.mimetype, size: file.size };

  if (cloudinary) {
    const resourceType = ext === 'pdf' ? 'raw' : 'image';
    const type = visibility === 'public' ? 'upload' : 'authenticated';
    const publicId = `mahragan/${safeFolder}/${id}${resourceType === 'raw' ? '.pdf' : ''}`;
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream({ resource_type: resourceType, type, public_id: publicId, overwrite: false }, (err, r) => (err ? reject(err) : resolve(r)))
        .end(file.buffer);
    });
    return {
      key: `cld:${resourceType}:${type}:${result.public_id}:${result.format || ext}`,
      url: visibility === 'public' ? result.secure_url : '',
      ...meta
    };
  }

  const dir = path.join(root(visibility), safeFolder);
  await fsp.mkdir(dir, { recursive: true });
  const filename = `${id}.${ext}`;
  await fsp.writeFile(path.join(dir, filename), file.buffer, { mode: 0o600 });
  return {
    key: `local:${visibility}:${safeFolder}/${filename}`,
    url: visibility === 'public' ? `/media/${safeFolder}/${filename}` : '',
    ...meta
  };
}

/** Returns { path } for local files or { redirect } (signed, 5 min) for Cloudinary private files. */
function resolvePrivate(key) {
  if (!key) return null;
  if (key.startsWith('local:')) {
    const [, visibility, rel] = key.split(':');
    const base = root(visibility);
    const full = path.resolve(base, rel);
    if (!full.startsWith(base + path.sep) || !fs.existsSync(full)) return null;
    return { path: full };
  }
  if (key.startsWith('cld:') && cloudinary) {
    const [, resourceType, type, publicId, format] = key.split(':');
    const url = cloudinary.utils.private_download_url(publicId, format, {
      resource_type: resourceType, type, expires_at: Math.floor(Date.now() / 1000) + 300
    });
    return { redirect: url };
  }
  return null;
}

async function remove(key) {
  try {
    if (!key) return;
    if (key.startsWith('local:')) {
      const r = resolvePrivate(key);
      if (r && r.path) await fsp.unlink(r.path);
    } else if (key.startsWith('cld:') && cloudinary) {
      const [, resourceType, type, publicId] = key.split(':');
      await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type });
    }
  } catch (e) {
    console.warn('[storage] remove failed', e.message);
  }
}

module.exports = { save, resolvePrivate, remove, IMAGE_TYPES, DOC_TYPES, publicRoot: () => root('public') };
