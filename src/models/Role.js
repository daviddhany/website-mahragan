'use strict';
const mongoose = require('mongoose');

/** Role → list of permission keys (see src/config/permissions.js, the Permission catalog). */
const roleSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true, match: /^[a-z][a-z0-9_]{1,40}$/ },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    permissions: [{ type: String }],
    isStaff: { type: Boolean, default: true },
    isSystem: { type: Boolean, default: false }
  },
  { timestamps: true }
);
module.exports = mongoose.model('Role', roleSchema);
