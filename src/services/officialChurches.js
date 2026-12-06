'use strict';
/**
 * One-time sync of districts and churches to the official list (src/data/officialChurches.js):
 *   - 4 sectors: وسط (C), شرق (E), المنتزه (M), غرب (W). Any other district is switched off.
 *   - 95 churches with the Patriarchate numbers as church codes (E09 = east, church 9).
 * Existing churches are MATCHED, not deleted, so servants, teams and registrations keep their church:
 * a match needs the same area (after Arabic spelling normalisation) and similar saint names.
 * Matched churches are renamed, moved to their sector and given the official code; official churches
 * with no match are created; old churches with no match are switched off (kept for history).
 * Servant codes and participating-team codes are then re-issued from the new church codes.
 * Guarded by a Counter marker so it runs once; `force` re-runs it (used by tests / the admin).
 */
const { District, Church, User, Squad, Activity, Counter } = require('../models');
const { SECTORS, OFFICIAL_CHURCHES, officialLabel } = require('../data/officialChurches');

const MARKER = 'sync-official-churches-v1';

/** Arabic spelling normalisation for matching (hamza forms, ى/ي, ة/ه, diacritics, spaces). */
function norm(s) {
  return String(s || '')
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[()\-–—،,.]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
const STOP = new Set(['كنيسه', 'الكنيسه', 'و', 'السيده', 'القديس', 'القديسه', 'القديسين', 'القديسان', 'الشهيد', 'الشهيده', 'الشهيدين', 'الشهيدان',
  'العظيم', 'العظيمين', 'الجليل', 'الرسول', 'الشهداء', 'مريم', 'البار', 'السائح', 'السائحه', 'الكبير', 'الكبري', 'رييس', 'الملايكه']);
/** saint-name tokens: "مارجرجس"/"مار جرجس" → "جرجس", "أبي سيفين"/"أبوسيفين" → "ابوسيفين" … */
function tokens(s) {
  let t = ` ${norm(s)} `;
  t = t.replace(/\s(و?)مار\s+/g, ' $1').replace(/\s(و?)مار(?=\S)/g, ' $1');
  t = t.replace(/\s(و?)(ابو|ابي|ابا)\s+(?=سيفين)/g, ' $1ابو');
  t = t.replace(/فيلوباتير|مرقوريوس/g, 'ابوسيفين').replace(/هيرمينا/g, 'هرمينا').replace(/رافاييل/g, 'روفاييل');
  return new Set(t.split(' ')
    .map((w) => (w.length > 3 ? w.replace(/^و(?=\S)/, '') : w).replace(/^ال/, ''))
    .filter((w) => w && w.length > 1 && !STOP.has(w) && !STOP.has(`ال${w}`)));
}
// names shared by many churches: not enough on their own to pair two churches in different areas
const COMMON = new Set(['عذراء', 'انبا', 'ملاك', 'جرجس', 'مينا', 'ميخاييل', 'مرقس', 'ابوسيفين', 'كيرلس', 'بابا', 'سادس', 'باخوميوس', 'كاراس', 'ابانوب', 'موسي', 'بولا', 'انطونيوس']);
function areaParts(s) {
  return norm(s).replace(/اسبورتنج/g, 'سبورتنج').split(' ').filter((w) => w.length > 1).map((w) => w.replace(/^ال/, ''));
}
function areaScore(a, b) {
  const A = areaParts(a); const B = areaParts(b);
  if (!A.length || !B.length) return 0;
  const hit = A.filter((w) => B.includes(w)).length;
  return hit / Math.min(A.length, B.length);
}
function nameScore(a, b) {
  const A = tokens(a); const B = tokens(b);
  if (!A.size || !B.size) return { score: 0, rare: 0 };
  let hit = 0; let rare = 0;
  A.forEach((w) => { if (B.has(w)) { hit++; if (!COMMON.has(w)) rare++; } });
  return { score: hit / Math.max(A.size, B.size), rare };
}
const splitLabel = (label) => {
  const i = String(label).lastIndexOf(' – ');
  return i > 0 ? [label.slice(0, i), label.slice(i + 3)] : [label, ''];
};

/** Pairs official churches with existing ones (one-to-one, best scores first). */
function matchChurches(official, existing) {
  const pairs = [];
  official.forEach((o, oi) => existing.forEach((e, ei) => {
    const [ename, earea] = splitLabel(e.name);
    const a = areaScore(o.area, earea || ename);
    const { score: n, rare } = nameScore(o.name, ename);
    if (a >= 0.5 && n >= 0.34) pairs.push({ oi, ei, score: a * 2 + n });
    // same area written differently (e.g. "شارع 45" vs "العصافرة"): only for distinctive saint names
    else if (rare >= 2 && n >= 0.6) pairs.push({ oi, ei, score: n });
    // same area and the only church of that area on both sides, different dedication spelling (أمبروزو)
    else if (a === 1 && rare >= 1) pairs.push({ oi, ei, score: 1 + n });
  }));
  pairs.sort((x, y) => y.score - x.score);
  const usedO = new Set(); const usedE = new Set(); const map = new Map();
  for (const p of pairs) {
    if (usedO.has(p.oi) || usedE.has(p.ei)) continue;
    usedO.add(p.oi); usedE.add(p.ei); map.set(p.oi, existing[p.ei]);
  }
  return map;
}

async function syncOfficialChurches({ force = false, log = console.log } = {}) {
  // claim the run atomically: several server instances may boot at the same time
  if (!force) {
    const claim = await Counter.updateOne({ _id: MARKER }, { $setOnInsert: { seq: 0 } }, { upsert: true });
    if (!claim.upsertedCount) return null;
  }
  try {
    return await runSync(log);
  } catch (err) {
    await Counter.deleteOne({ _id: MARKER, seq: 0 }); // let the next boot retry
    throw err;
  }
}

async function runSync(log) {

  // 1) sectors
  const sectorId = {};
  for (const [i, s] of SECTORS.entries()) {
    let d = await District.findOne({ code: s.code }) || await District.findOne({ name: s.name });
    if (!d) d = await District.create({ name: s.name, code: s.code, sortOrder: i + 1, isActive: true });
    else {
      // free the name if another district already uses it
      await District.updateOne({ name: s.name, _id: { $ne: d._id } }, { $set: { name: `${s.name} (قديم)` } });
      await District.updateOne({ _id: d._id }, { $set: { name: s.name, code: s.code, sortOrder: i + 1, isActive: true } });
    }
    sectorId[s.code] = d._id;
  }
  const keep = Object.values(sectorId).map(String);
  const offDistricts = await District.updateMany({ _id: { $nin: Object.values(sectorId) } }, { $set: { isActive: false } });

  // 2) churches: match, then rename / move / recode
  const official = SECTORS.flatMap((s) => OFFICIAL_CHURCHES[s.code].map((row) => ({ sector: s.code, code: row[0], name: row[1], area: row[2], label: officialLabel(row) })));
  const existing = await Church.find().lean();
  const map = matchChurches(official, existing);
  // clear every church code first so the official numbers can be set without unique-index clashes,
  // and park matched churches under a temporary name (the official labels may swap between churches)
  await Church.updateMany({}, { $unset: { code: 1 } });
  for (const e of map.values()) await Church.updateOne({ _id: e._id }, { $set: { name: `__sync__${e._id}` } });
  const matchedIds = new Set([...map.values()].map((e) => String(e._id)));
  let created = 0; let renamed = 0;
  for (const [oi, o] of official.entries()) {
    const district = sectorId[o.sector];
    // an unmatched old church may hold the exact official label in that sector → rename it out of the way
    await Church.updateOne({ district, name: o.label, _id: { $nin: [...matchedIds] } }, { $set: { name: `${o.label} (قديم)` } });
    const e = map.get(oi);
    if (e) {
      await Church.updateOne({ _id: e._id }, { $set: { name: o.label, district, code: o.code, isActive: true } });
      renamed++;
    } else {
      await Church.create({ name: o.label, district, code: o.code, isActive: true });
      created++;
    }
  }
  // old churches with no official match: switched off, kept for history
  const unmatched = existing.filter((e) => !matchedIds.has(String(e._id)));
  if (unmatched.length) await Church.updateMany({ _id: { $in: unmatched.map((e) => e._id) } }, { $set: { isActive: false } });
  const stranded = await User.countDocuments({ role: 'servant', church: { $in: unmatched.map((e) => e._id) } });

  // servants follow their church's sector
  for (const c of await Church.find({ _id: { $in: [...matchedIds] } }).select('district').lean()) {
    await User.updateMany({ church: c._id }, { $set: { district: c.district } });
    await Squad.updateMany({ church: c._id }, { $set: { district: c.district } });
  }

  // 3) re-issue servant codes whose sector/church part changed (keeps the year + gender part)
  const recoded = await recodeByChurch();
  const squads = await recodeSquads();

  await Counter.updateOne({ _id: MARKER }, { $set: { seq: 1 } }, { upsert: true });
  log(`✓ Churches synced to the official list: ${renamed} matched, ${created} added, ${unmatched.length} old switched off`
    + ` (${stranded} servant(s) still on an old church), ${offDistricts.modifiedCount} district(s) switched off, ${recoded} servant code(s) and ${squads} team code(s) re-issued`);
  return { renamed, created, unmatched: unmatched.map((e) => e.name), stranded, recoded, squads, kept: keep };
}

/** Servant codes must start with <sector code><church code>; re-issue the ones that don't. */
async function recodeByChurch() {
  const { assignServantCode } = require('./codes');
  const churches = new Map((await Church.find().select('code district').lean()).map((c) => [String(c._id), c]));
  const districts = new Map((await District.find().select('code').lean()).map((d) => [String(d._id), d]));
  const stale = [];
  for (const u of await User.find({ role: 'servant', church: { $ne: null }, servantCode: { $type: 'string' } }).select('servantCode church').lean()) {
    const c = churches.get(String(u.church));
    const d = c && districts.get(String(c.district));
    if (!c || !d || !c.code || !d.code) continue;
    if (!u.servantCode.startsWith(`${d.code}${c.code}-`)) stale.push(u._id);
  }
  if (!stale.length) return 0;
  await User.updateMany({ _id: { $in: stale } }, { $unset: { servantCode: 1 } });
  for (const id of stale) await assignServantCode(id);
  return stale.length;
}

/** Participating-team codes = <sector><church><activity><NN>; refresh the church part, keep the number. */
async function recodeSquads() {
  const all = await Squad.find().select('church activity number code').lean();
  if (!all.length) return 0;
  const churches = new Map((await Church.find().select('code district').lean()).map((c) => [String(c._id), c]));
  const districts = new Map((await District.find().select('code').lean()).map((d) => [String(d._id), d]));
  const acts = new Map((await Activity.find().select('code').lean()).map((a) => [String(a._id), a]));
  const want = [];
  for (const s of all) {
    const c = churches.get(String(s.church)); const d = c && districts.get(String(c.district)); const a = acts.get(String(s.activity));
    if (!c || !d || !a || !c.code || !d.code || !a.code) continue;
    const code = `${d.code}${c.code}${a.code}${String(s.number).padStart(2, '0')}`;
    if (code !== s.code) want.push({ _id: s._id, code });
  }
  // two steps so codes can swap between teams without hitting the unique index
  for (const w of want) await Squad.updateOne({ _id: w._id }, { $set: { code: `__tmp__${w._id}` } });
  for (const w of want) await Squad.updateOne({ _id: w._id }, { $set: { code: w.code } });
  return want.length;
}

module.exports = { syncOfficialChurches, matchChurches, norm, tokens };
