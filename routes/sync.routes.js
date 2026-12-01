const express = require('express');
const router = express.Router();
const syncController = require('../controllers/sync.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');

router.use(authenticateApiKey);

router.get('/overview', syncController.getSyncOverview);
router.get('/inbox', syncController.getSyncedInbox);
router.post('/presence/subscribe', syncController.subscribePresence);
router.get('/presence/list', syncController.getPresenceList);
router.get('/presence/:sessionId/:jid', syncController.getLivePresence);
router.post('/profile-bio', syncController.fetchContactProfileAndBio);
router.post('/sync-all-contacts', syncController.syncAllContacts);
router.post('/mark-read', syncController.markChatAsRead);

// Office Portal Customer Documents Multimodal Embedding Endpoints
router.get('/office-embed/stats', requireAdmin, syncController.getOfficeEmbedStats);
router.post('/office-embed/process', requireAdmin, syncController.processOfficeEmbedBatch);
router.post('/office-embed/search', requireAdmin, syncController.searchOfficeCustomerDocs);

module.exports = router;
