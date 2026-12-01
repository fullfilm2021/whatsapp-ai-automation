const express = require('express');
const router = express.Router();
const settingsController = require('../controllers/settings.controller');
const { authenticateJwt, requireAdmin } = require('../middlewares/auth.middleware');

router.use(authenticateJwt, requireAdmin);

router.get('/', settingsController.getSettings);
router.post('/', settingsController.updateSettings);
router.post('/test-gemini', settingsController.testGemini);
router.post('/test-cloudflare', settingsController.testCloudflare);
router.get('/key-metrics', settingsController.getKeyMetrics);
router.post('/key-metrics/reset', settingsController.resetKeyMetrics);

module.exports = router;
