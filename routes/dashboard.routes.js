const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboard.controller');
const { authenticateJwt, requireAdmin } = require('../middlewares/auth.middleware');

router.use(authenticateJwt);

router.get('/stats', dashboardController.getStats);
router.get('/usage', dashboardController.getUsageStats);
router.get('/queue-jobs', dashboardController.getQueueJobs);
router.delete('/queue-jobs/:id', dashboardController.deleteQueueJob);
router.post('/queue-jobs/clear', dashboardController.clearOldJobs);
router.post('/reboot', requireAdmin, dashboardController.rebootServer);

module.exports = router;
