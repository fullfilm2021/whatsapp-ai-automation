const express = require('express');
const router = express.Router();
const groupController = require('../controllers/group.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');

router.use(authenticateApiKey);

router.post('/create', groupController.createGroup);
router.get('/:sessionId/:groupJid', groupController.getGroupMetadata);
router.post('/participants', groupController.updateParticipants);
router.get('/:sessionId/:groupJid/invite-code', groupController.getInviteCode);

module.exports = router;
