/**
 * Chat History & Memory REST API Routes
 * Admin authentication required
 */

const express = require('express');
const router = express.Router();
const chatHistoryController = require('../controllers/chatHistory.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');

// Protect all routes with API key / JWT authentication
router.use(authenticateApiKey);

router.get('/stats', requireAdmin, (req, res) => chatHistoryController.getStats(req, res));
router.get('/threads', requireAdmin, (req, res) => chatHistoryController.getThreads(req, res));
router.post('/clear-all', requireAdmin, (req, res) => chatHistoryController.clearAllHistory(req, res));
router.get('/summary/:number', (req, res) => chatHistoryController.getSummary(req, res));
router.get('/:number/summary', (req, res) => chatHistoryController.getSummary(req, res));
router.post('/summarize/:number', (req, res) => chatHistoryController.summarizeHistory(req, res));
router.post('/:number/summarize', (req, res) => chatHistoryController.summarizeHistory(req, res));
router.get('/:number', (req, res) => chatHistoryController.getHistory(req, res));
router.delete('/context/:number', (req, res) => chatHistoryController.deleteContext(req, res));
router.delete('/:number', (req, res) => chatHistoryController.deleteHistory(req, res));

module.exports = router;
