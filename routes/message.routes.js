const express = require('express');
const router = express.Router();
const messageController = require('../controllers/message.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');
const upload = require('../middlewares/upload.middleware');

router.use(authenticateApiKey);

router.post('/send', messageController.sendText);
router.post('/send-text', messageController.sendText);
router.post('/send-media', upload.single('media'), messageController.sendMedia);
router.post('/send-audio', upload.single('audio'), messageController.sendAudio);
router.post('/send-sticker', upload.single('sticker'), messageController.sendSticker);
router.post('/send-reaction', messageController.sendReaction);
router.post('/send-poll', messageController.sendPoll);
router.post('/send-location', messageController.sendLocation);

module.exports = router;
