'use strict';
const mongoose = require('mongoose');
const { Schema } = mongoose;

const districtSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, unique: true, maxlength: 80 },
    // short Latin code used in servant codes, e.g. "M" for المنتزه
    code: { type: String, trim: true, uppercase: true, match: /^[A-Z0-9]{1,3}$/, default: undefined },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

const churchSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    district: { type: Schema.Types.ObjectId, ref: 'District', required: true, index: true },
    // short code unique within the district, e.g. "02"
    code: { type: String, trim: true, uppercase: true, match: /^[A-Z0-9]{1,3}$/, default: undefined },
    // per-church override of the servant limit (null → SystemSettings.servantLimits)
    maxMale: { type: Number, min: 0, max: 1000, default: null },
    maxFemale: { type: Number, min: 0, max: 1000, default: null },
    // active servants per gender; changed only through atomic conditional updates (services/churchSeats.js)
    servantCounts: {
      male: { type: Number, default: 0, min: 0 },
      female: { type: Number, default: 0, min: 0 }
    },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);
churchSchema.index({ district: 1, name: 1 }, { unique: true });
churchSchema.index({ district: 1, code: 1 }, { unique: true, partialFilterExpression: { code: { $type: 'string' } } });
districtSchema.index({ code: 1 }, { unique: true, partialFilterExpression: { code: { $type: 'string' } } });

const District = mongoose.model('District', districtSchema);
const Church = mongoose.model('Church', churchSchema);
module.exports = { District, Church };
