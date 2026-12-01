/**
 * AI Telemetry & Usage Analytics Routes
 */

const express = require('express');
const router = express.Router();
const aiAnalyticsController = require('../controllers/aiAnalytics.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');

router.use(authenticateApiKey, requireAdmin);

// Overview metrics (total calls, tokens, latency, success rate, active keys)
router.get('/overview', (req, res) => aiAnalyticsController.getOverview(req, res));

// Model usage breakdown (calls, tokens, share %)
router.get('/models', (req, res) => aiAnalyticsController.getModelStats(req, res));

// API Key usage & health breakdown
router.get('/keys', (req, res) => aiAnalyticsController.getKeyStats(req, res));

// Gemini TTS voice breakdown (calls, duration, voices)
router.get('/tts-voices', (req, res) => aiAnalyticsController.getTtsVoiceStats(req, res));

// Task breakdown (chat, tts, embedding, audio transcription, etc.)
router.get('/tasks', (req, res) => aiAnalyticsController.getTaskStats(req, res));

// Paginated and filterable logs
router.get('/logs', (req, res) => aiAnalyticsController.getLogs(req, res));

// Purge / clear logs
router.delete('/logs', (req, res) => aiAnalyticsController.clearLogs(req, res));

module.exports = router;
