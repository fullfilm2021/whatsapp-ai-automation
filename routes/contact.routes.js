const express = require('express');
const router = express.Router();
const contactController = require('../controllers/contact.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');

// Public WhatsApp CDN Avatar Proxy (Strict whitelist for WhatsApp CDN, no auth required so <img> tags work seamlessly)
router.get('/avatar-proxy', contactController.proxyAvatar);

router.use(authenticateApiKey);

router.get('/', contactController.getContacts);
router.get('/stats', contactController.getStats);
router.post('/check-number', contactController.checkNumber);
router.get('/:sessionId/:jid/profile-picture', contactController.getProfilePicture);
router.post('/sync', contactController.syncContactInfo);
router.post('/sync-all', contactController.syncAllContacts);
router.post('/block', contactController.updateBlockStatus);
router.delete('/:id', contactController.deleteContact);
router.delete('/', contactController.deleteContact);

module.exports = router;
