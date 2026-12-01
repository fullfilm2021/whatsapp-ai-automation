const express = require('express');
const router = express.Router();
const chatController = require('../controllers/chat.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');

const upload = require('../middlewares/upload.middleware');

router.use(authenticateApiKey);

// Live Chat API Endpoints
router.get('/live/conversations', chatController.getLiveConversations);
router.get('/live/messages/:number', chatController.getLiveMessages);
router.post('/live/send', chatController.sendLiveMessage);
router.post('/live/send-media', upload.any(), chatController.sendLiveMedia);
router.post('/live/send-voice', upload.single('file'), chatController.sendLiveVoice);
router.post('/live/toggle-ai', chatController.toggleAiPause);
router.delete('/live/context/:number', (req, res) => require('../controllers/chatHistory.controller').deleteContext(req, res));

// Legacy/Standard Chat Endpoints
router.get('/:sessionId/:jid/messages', chatController.getMessages);
router.post('/presence', chatController.updatePresence);

module.exports = router;
