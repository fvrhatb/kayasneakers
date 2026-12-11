'use strict';
const mysql = require('mysql2/promise');
function createPool(config) {
  return mysql.createPool(config.db);
}
module.exports = { createPool };
