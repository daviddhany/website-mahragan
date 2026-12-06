'use strict';
// Entry point for both `npm start` (local) and Vercel (exports the HTTP server).
// `require('express')` here lets Vercel's zero-config detection treat this file as the Express entrypoint.
require('express');
const http = require('http');
const env = require('./src/config/env');
const { connectDB } = require('./src/config/db');
const { ensureDefaultRoles } = require('./src/services/core');

let handler = null;
let booting = null;

/** Connects the database, runs idempotent startup tasks, builds the app and attaches Socket.IO (once). */
async function boot() {
  await connectDB(env.mongoUri);
  await ensureDefaultRoles();
  const gradesSet = await require('./src/services/churchSeats').backfillGrades();
  if (gradesSet) console.log(`✓ Assigned a school year to ${gradesSet} existing servant(s)`);
  const issued = await require('./src/services/codes').ensureCodes(); // also moves old codes to the new format
  if (issued) console.log(`✓ Issued ${issued} missing servant code(s)`);
  const split = await require('./src/services/migrations').splitMixedTeams();
  if (split) console.log(`✓ Split ${split} mixed (boys + girls) team(s) into separate boys / girls teams`);
  await require('./src/services/officialChurches').syncOfficialChurches(); // one time: official sectors + church numbers
  await require('./src/services/churchSeats').recountSeats();
  const grouped = await require('./src/services/squads').autoAssignSquads();
  if (grouped) console.log(`✓ Grouped ${grouped} registration(s) into participating teams`);
  const { createApp } = require('./src/app');
  const { attachSocket } = require('./src/socket');
  const app = createApp();
  attachSocket(server, app.locals.sessionMiddleware);
  handler = app;
}

/** Boots once; if booting failed (e.g. database briefly unreachable) the next request tries again. */
function ready() {
  if (handler) return Promise.resolve();
  if (!booting) {
    booting = boot().catch((err) => {
      booting = null;
      console.error('Failed to start:', err.message);
      throw err;
    });
  }
  return booting;
}

const server = http.createServer((req, res) => {
  ready().then(() => handler(req, res)).catch(() => {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Retry-After', '5');
    res.end('الخدمة غير متاحة مؤقتاً، حاول بعد لحظات');
  });
});

if (require.main === module) {
  ready()
    .then(() => server.listen(env.port, () => console.log(`✓ Mahragan platform running on http://localhost:${env.port}`)))
    .catch(() => process.exit(1));
  const shutdown = () => {
    console.log('Shutting down…');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} else {
  ready().catch(() => {}); // warm up on Vercel cold start
}

module.exports = server;
