/**
 * Express Central API Router Index
 */

const express = require('express');
const router = express.Router();

const authRoutes = require('./auth.routes');
const apiKeyRoutes = require('./apiKey.routes');
const sessionRoutes = require('./session.routes');
const messageRoutes = require('./message.routes');
const groupRoutes = require('./group.routes');
const contactRoutes = require('./contact.routes');
const chatRoutes = require('./chat.routes');
const statusRoutes = require('./status.routes');
const channelRoutes = require('./channel.routes');
const webhookRoutes = require('./webhook.routes');
const broadcastRoutes = require('./broadcast.routes');
const templateRoutes = require('./template.routes');
const dashboardRoutes = require('./dashboard.routes');
const settingsRoutes = require('./settings.routes');
const ignoredNumberRoutes = require('./ignoredNumber.routes');
const chatHistoryRoutes = require('./chatHistory.routes');
const printOrderRoutes = require('./printOrder.routes');
const syncRoutes = require('./sync.routes');
const specialGreetingRoutes = require('./specialGreeting.routes');
const knowledgeBaseRoutes = require('./knowledgeBase.routes');
const reminderRoutes = require('./reminder.routes');
const aiAnalyticsRoutes = require('./aiAnalytics.routes');
const officeAlertRoutes = require('./officeAlert.routes');
const affiliateRoutes = require('./affiliate.routes');
const userRoutes = require('./user.routes');
const statusSaverRoutes = require('./statusSaver.routes');
const banglarbhumiRoutes = require('./banglarbhumi.routes');
const paymentRoutes = require('./payment.routes');

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/apikeys', apiKeyRoutes);
router.use('/sessions', sessionRoutes);
router.use('/messages', messageRoutes);
router.use('/groups', groupRoutes);
router.use('/contacts', contactRoutes);
router.use('/chats', chatRoutes);
router.use('/status', statusRoutes);
router.use('/status-saver', statusSaverRoutes);
router.use('/channels', channelRoutes);
router.use('/webhooks', webhookRoutes);
router.use('/broadcast', broadcastRoutes);
router.use('/templates', templateRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/settings', settingsRoutes);
router.use('/ignore-number', ignoredNumberRoutes);
router.use('/chat-history', chatHistoryRoutes);
router.use('/print-orders', printOrderRoutes);
router.use('/sync', syncRoutes);
router.use('/special-greetings', specialGreetingRoutes);
router.use('/knowledge-base', knowledgeBaseRoutes);
router.use('/reminders', reminderRoutes);
router.use('/ai-analytics', aiAnalyticsRoutes);
router.use('/office-alerts', officeAlertRoutes);
router.use('/affiliate', affiliateRoutes);
router.use('/banglarbhumi', banglarbhumiRoutes);
router.use('/payment', paymentRoutes);

// Compatibility alias for /chat-threads
const chatHistoryController = require('../controllers/chatHistory.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');
router.get('/chat-threads', authenticateApiKey, requireAdmin, (req, res) => chatHistoryController.getThreads(req, res));

// NSOU Latest Notices API (Admin Only)
const ApiResponse = require('../utils/response');
router.get('/nsou/notices', authenticateApiKey, requireAdmin, async (req, res) => {
  try {
    const nsouScraper = require('../services/nsouScraper.service');
    const category = req.query.category || 'all';
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 35));
    const notices = await nsouScraper.getLatestNotices({ category, limit });
    return ApiResponse.success(res, notices, 'NSOU latest notices retrieved successfully.');
  } catch (err) {
    return ApiResponse.error(res, err.message, 500);
  }
});

// System Version & Health Info
router.get('/version', (req, res) => {
  const pkg = require('../package.json');
  return ApiResponse.success(res, {
    name: 'WA Platform',
    version: pkg.version || '2.4.0',
    buildDate: '2026-11-18',
    environment: process.env.NODE_ENV || 'production',
    uptime: Math.floor(process.uptime())
  }, 'System version retrieved successfully.');
});

module.exports = router;
