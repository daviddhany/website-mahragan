'use strict';
const mongoose = require('mongoose');
mongoose.set('strictQuery', true);

// MONGODB_DB names the database when the connection string doesn't (e.g. Atlas strings ending in "/").
async function connectDB(uri) {
  const opts = { serverSelectionTimeoutMS: 10000 };
  if (process.env.MONGODB_DB) opts.dbName = process.env.MONGODB_DB;
  await mongoose.connect(uri, opts);
  return mongoose.connection;
}
module.exports = { connectDB };
