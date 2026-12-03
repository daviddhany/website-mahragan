'use strict';
const mongoose = require('mongoose');
mongoose.set('strictQuery', true);

async function connectDB(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}
module.exports = { connectDB };
