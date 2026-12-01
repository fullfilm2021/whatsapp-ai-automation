const express = require('express');
const router = express.Router();
const webhookController = require('../controllers/webhook.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');

router.use(authenticateJwt);

router.get('/logs', webhookController.getLogs);
router.post('/logs/:id/retry', webhookController.retryWebhook);

module.exports = router;
