/**
 * Ignored Numbers REST API Routes
 */

const express = require('express');
const router = express.Router();
const ignoredNumberController = require('../controllers/ignoredNumber.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');

// Protect all routes with API key / JWT authentication
router.use(authenticateApiKey);

router.post('/', ignoredNumberController.addNumber);
router.delete('/:phone_number', ignoredNumberController.deleteNumber);
router.get('/', ignoredNumberController.getNumbers);

module.exports = router;
