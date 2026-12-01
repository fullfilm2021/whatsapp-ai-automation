/**
 * Office Job & Exam Alert Routes
 */

const express = require('express');
const router = express.Router();
const upload = require('../middlewares/upload.middleware');
const officeAlertController = require('../controllers/officeAlert.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');


router.use(authenticateApiKey, requireAdmin);

// Status & statistics
router.get('/status', (req, res) => officeAlertController.getStatus(req, res));

// Tags & Candidates
router.get('/tags', (req, res) => officeAlertController.getTags(req, res));
router.get('/candidates', (req, res) => officeAlertController.getCandidates(req, res));
router.get('/tags/:tagId/files', (req, res) => officeAlertController.getTagFiles(req, res));

// AI generator
router.post('/generate-notice', (req, res) => officeAlertController.generateAiNotice(req, res));

// Broadcast
router.post('/broadcast', upload.single('noticeFile'), (req, res) => officeAlertController.startBroadcast(req, res));
router.get('/broadcast/:broadcastId/status', (req, res) => officeAlertController.getBroadcastStatus(req, res));
router.post('/broadcast/:broadcastId/control', (req, res) => officeAlertController.controlBroadcast(req, res));

module.exports = router;
