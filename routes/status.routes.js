const express = require('express');
const router = express.Router();
const statusController = require('../controllers/status.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');
const upload = require('../middlewares/upload.middleware');

router.use(authenticateApiKey);

router.post('/upload', upload.single('media'), statusController.uploadStatus);

module.exports = router;
