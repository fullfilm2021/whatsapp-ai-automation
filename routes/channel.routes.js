const express = require('express');
const router = express.Router();
const channelController = require('../controllers/channel.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');

router.use(authenticateApiKey);

router.get('/:sessionId/:channelJid', channelController.getChannelMetadata);
router.post('/follow', channelController.toggleFollow);

module.exports = router;
