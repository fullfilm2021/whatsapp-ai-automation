const express = require('express');
const router = express.Router();
const sessionController = require('../controllers/session.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');
const upload = require('../middlewares/upload.middleware');

router.use(authenticateApiKey);

router.get('/', sessionController.listSessions);
router.post('/', sessionController.createSession);
router.get('/:sessionId/check-connection', sessionController.checkConnection);
router.post('/:sessionId/check-connection', sessionController.checkConnection);
router.get('/:sessionId/status', sessionController.checkConnection);
router.post('/:sessionId/connect', sessionController.connectSession);
router.post('/:sessionId/restart', sessionController.connectSession);
router.post('/:sessionId/disconnect', sessionController.disconnectSession);
router.delete('/:sessionId', sessionController.deleteSession);
router.get('/:sessionId/stats', sessionController.getSessionStats);
router.get('/:sessionId/qr', sessionController.getQrCode);
router.get('/:sessionId/pairing-code', sessionController.getPairingCode);
router.post('/:sessionId/pairing-code', sessionController.getPairingCode);
router.get('/:sessionId/export', sessionController.exportSessionZip);
router.post('/import', upload.single('sessionZip'), sessionController.importSessionZip);
router.patch('/:sessionId/toggle-gemini', sessionController.toggleGemini);
router.patch('/:sessionId/toggle-tts', sessionController.toggleTts);
router.patch('/:sessionId/toggle-job-alert', sessionController.toggleJobAlert);
router.patch('/:sessionId/settings', sessionController.updateSessionSettings);
router.put('/:sessionId/settings', sessionController.updateSessionSettings);
router.post('/:sessionId/settings', sessionController.updateSessionSettings);
router.patch('/:sessionId', sessionController.updateSessionSettings);
router.put('/:sessionId', sessionController.updateSessionSettings);
router.post('/:sessionId', sessionController.updateSessionSettings);
router.get('/:sessionId/prompt', sessionController.getSessionPrompt);
router.post('/:sessionId/prompt', sessionController.updateSessionPrompt);
router.put('/:sessionId/prompt', sessionController.updateSessionPrompt);
router.patch('/:sessionId/prompt', sessionController.updateSessionPrompt);

// Job Alert Subscribers & Custom Broadcast (Admin-only Cyber Cafe feature)
router.get('/:sessionId/job-subscribers', requireAdmin, sessionController.getJobSubscribers);
router.post('/:sessionId/job-subscribers', requireAdmin, sessionController.addJobSubscriber);
router.patch('/:sessionId/job-subscribers/:subscriberId/toggle', requireAdmin, sessionController.toggleJobSubscriber);
router.delete('/:sessionId/job-subscribers/:subscriberId', requireAdmin, sessionController.deleteJobSubscriber);
router.post('/:sessionId/job-broadcast', requireAdmin, sessionController.broadcastJobCustomNotice);
router.get('/:sessionId/job-broadcast/status', requireAdmin, sessionController.getJobBroadcastStatus);
router.get('/:sessionId/job-broadcast/history', requireAdmin, sessionController.getJobBroadcastHistory);

module.exports = router;
