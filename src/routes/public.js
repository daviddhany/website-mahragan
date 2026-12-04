'use strict';
const express = require('express');
const { District, Church, ActivityCategory, Activity, Team } = require('../models');
const { asyncHandler, httpError, escapeRegex } = require('../utils/http');
const v = require('../utils/validate');
const { getSettings } = require('../services/core');
const { presentActivity } = require('../services/catalog');
const { seatStatus } = require('../services/churchSeats');

const router = express.Router();

/** Signed-in servants see only their own gender's teams (boys for a خادم, girls for a خادمة). */
function viewerGender(req) {
  return req.user && req.user.role === 'servant' && req.user.gender ? req.user.gender : null;
}

router.get('/settings', asyncHandler(async (req, res) => {
  const s = await getSettings();
  res.json({
    festivalName: s.festivalName, festivalYear: s.festivalYear, marketplaceOpen: s.marketplaceOpen,
    registrationOpen: s.registrationOpen, supportHours: s.supportHours, faq: s.faq || [],
    childPhoneRequired: s.childPhoneRequired, maxQuantityPerItem: s.maxQuantityPerItem
  });
}));

router.get('/districts', asyncHandler(async (req, res) => {
  res.json(await District.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).select('name').lean());
}));

router.get('/districts/:id/churches', asyncHandler(async (req, res) => {
  const id = v.objectId(req.params.id, 'المنطقة');
  const settings = await getSettings();
  const churches = await Church.find({ district: id, isActive: true }).sort({ name: 1 }).select('name perGrade gradeCounts').lean();
  // which school years are still free for each gender (no names or counts exposed)
  res.json(churches.map((c) => {
    const st = seatStatus(c, settings);
    const freeYears = (g) => Object.entries(st[g].grades).filter(([, x]) => !x.full).map(([y]) => Number(y));
    return { _id: c._id, name: c.name, full: { male: st.male.full, female: st.female.full }, free: { male: freeYears('male'), female: freeYears('female') } };
  }));
}));

router.get('/categories', asyncHandler(async (req, res) => {
  res.json(await ActivityCategory.find({ isActive: true }).sort({ sortOrder: 1, name: 1 })
    .select('name description color icon requiresBirthCertificate').lean());
}));

async function loadActivities(filter, viewerGender) {
  const activities = await Activity.find(filter).populate('category').sort({ sortOrder: 1, createdAt: -1 }).lean();
  const teams = await Team.find({ activity: { $in: activities.map((a) => a._id) }, isActive: true }).sort({ sortOrder: 1, price: 1 }).lean();
  const byAct = new Map();
  teams.forEach((t) => {
    const k = String(t.activity);
    if (!byAct.has(k)) byAct.set(k, []);
    byAct.get(k).push(t);
  });
  const settings = await getSettings();
  return activities
    .filter((a) => a.category && a.category.isActive)
    .map((a) => presentActivity(a, byAct.get(String(a._id)) || [], settings, viewerGender))
    .filter((a) => !viewerGender || a.teams.length); // nothing of the other gender is offered
}

router.get('/activities', asyncHandler(async (req, res) => {
  const filter = { isActive: true };
  const cat = v.optionalObjectId(req.query.category);
  if (cat) filter.category = cat;
  const q = v.str(req.query.q, { max: 60 });
  if (q) filter.$or = [{ name: new RegExp(escapeRegex(q), 'i') }, { summary: new RegExp(escapeRegex(q), 'i') }];
  let list = await loadActivities(filter, viewerGender(req));
  if (req.query.available === '1') list = list.filter((a) => a.availableTeams > 0);
  res.json(list.map((a) => ({ ...a, description: undefined, childFields: undefined })));
}));

router.get('/activities/:id', asyncHandler(async (req, res) => {
  const id = v.objectId(req.params.id, 'النشاط');
  const [activity] = await loadActivities({ _id: id, isActive: true }, viewerGender(req));
  if (!activity) throw httpError(404, 'النشاط غير موجود');
  res.json(activity);
}));

module.exports = router;
