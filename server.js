'use strict';
const http = require('http');
const env = require('./src/config/env');
const { connectDB } = require('./src/config/db');
const { ensureDefaultRoles } = require('./src/services/core');

async function start() {
  await connectDB(env.mongoUri);
  await ensureDefaultRoles();
  const issued = await require('./src/services/codes').ensureCodes();
  if (issued) console.log(`✓ Issued ${issued} missing servant code(s)`);
  const gradesSet = await require('./src/services/churchSeats').backfillGrades();
  if (gradesSet) console.log(`✓ Assigned a school year to ${gradesSet} existing servant(s)`);
  await require('./src/services/churchSeats').recountSeats();
  const grouped = await require('./src/services/squads').autoAssignSquads();
  if (grouped) console.log(`✓ Grouped ${grouped} registration(s) into participating teams`);
  const { createApp } = require('./src/app');
  const { attachSocket } = require('./src/socket');
  const app = createApp();
  const server = http.createServer(app);
  attachSocket(server, app.locals.sessionMiddleware);
  server.listen(env.port, () => console.log(`✓ Mahragan platform running on http://localhost:${env.port}`));

  const shutdown = () => {
    console.log('Shutting down…');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start:', err.message);
  process.exit(1);
});
