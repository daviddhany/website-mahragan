'use strict';
module.exports = {
  User: require('./User'),
  Role: require('./Role'),
  ...require('./Geo'),
  ...require('./Catalog'),
  ...require('./Commerce'),
  ...require('./Registration'),
  ...require('./System'),
  Squad: require('./Squad')
};
