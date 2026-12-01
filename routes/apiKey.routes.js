const express = require('express');
const router = express.Router();
const apiKeyController = require('../controllers/apiKey.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');

router.use(authenticateJwt);

router.get('/', apiKeyController.listKeys);
router.post('/', apiKeyController.createKey);
router.patch('/:id/revoke', apiKeyController.revokeKey);
router.delete('/:id', apiKeyController.deleteKey);

module.exports = router;
