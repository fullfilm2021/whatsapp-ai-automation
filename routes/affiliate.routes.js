/**
 * Affiliate Routes (Protected: Admin Only)
 */

const express = require('express');
const router = express.Router();
const affiliateController = require('../controllers/affiliate.controller');
const { authenticateJwt, requireAdmin } = require('../middlewares/auth.middleware');

// Strict Admin-Only Security Guard
router.use(authenticateJwt);
router.use(requireAdmin);

router.get('/settings', affiliateController.getSettings);
router.post('/settings', affiliateController.updateSettings);
router.post('/convert', affiliateController.convertUrl);
router.get('/groups/:sessionId', affiliateController.getSessionGroups);
router.post('/broadcast', affiliateController.broadcastDeal);
router.get('/history', affiliateController.getDealHistory);
router.get('/curated', affiliateController.getCuratedDeals);

module.exports = router;
