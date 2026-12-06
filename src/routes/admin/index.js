'use strict';
const express = require('express');
const { requireStaff } = require('../../middleware/auth');

const router = express.Router();
router.use(requireStaff); // every admin route additionally checks a specific permission
router.use(require('./catalog'));
router.use(require('./operations'));
router.use(require('./system'));
router.use(require('./reports'));
router.use(require('./wallet'));
module.exports = router;
