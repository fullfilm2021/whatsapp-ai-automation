/**
 * AI Telemetry & Usage Analytics Controller
 * Provides real-time metrics, model distribution, key rotation health, TTS voice usage, and call logs
 */

const aiTelemetryService = require('../services/aiTelemetry.service');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');

class AiAnalyticsController {
  /**
   * GET /api/v1/ai-analytics/overview
   * Returns high-level metrics (total calls, tokens, avg latency, success rate, active keys)
   */
  async getOverview(req, res) {
    try {
      const data = await aiTelemetryService.getOverviewMetrics();
      return ApiResponse.success(res, data, 'AI overview metrics retrieved');
    } catch (error) {
      logger.error('AiAnalyticsController.getOverview error:', error);
      return ApiResponse.error(res, 'Failed to fetch AI overview metrics: ' + error.message, 500);
    }
  }

  /**
   * GET /api/v1/ai-analytics/models
   * Returns usage frequency and token stats grouped by AI model
   */
  async getModelStats(req, res) {
    try {
      const data = await aiTelemetryService.getModelBreakdown();
      return ApiResponse.success(res, data, 'Model usage breakdown retrieved');
    } catch (error) {
      logger.error('AiAnalyticsController.getModelStats error:', error);
      return ApiResponse.error(res, 'Failed to fetch model breakdown: ' + error.message, 500);
    }
  }

  /**
   * GET /api/v1/ai-analytics/keys
   * Returns Gemini API key rotation health, call counts, errors, and rate limits
   */
  async getKeyStats(req, res) {
    try {
      const data = await aiTelemetryService.getKeyBreakdown();
      return ApiResponse.success(res, data, 'API key breakdown retrieved');
    } catch (error) {
      logger.error('AiAnalyticsController.getKeyStats error:', error);
      return ApiResponse.error(res, 'Failed to fetch API key statistics: ' + error.message, 500);
    }
  }

  /**
   * GET /api/v1/ai-analytics/tts-voices
   * Returns usage frequency, audio durations, and latencies grouped by Gemini TTS voice
   */
  async getTtsVoiceStats(req, res) {
    try {
      const data = await aiTelemetryService.getTtsVoiceBreakdown();
      return ApiResponse.success(res, data, 'Gemini TTS voice stats retrieved');
    } catch (error) {
      logger.error('AiAnalyticsController.getTtsVoiceStats error:', error);
      return ApiResponse.error(res, 'Failed to fetch TTS voice statistics: ' + error.message, 500);
    }
  }

  /**
   * GET /api/v1/ai-analytics/tasks
   * Returns call breakdown grouped by task type (chat, audio_transcribe, tts, embedding, vision, ocr)
   */
  async getTaskStats(req, res) {
    try {
      const data = await aiTelemetryService.getTaskBreakdown();
      return ApiResponse.success(res, data, 'Task type breakdown retrieved');
    } catch (error) {
      logger.error('AiAnalyticsController.getTaskStats error:', error);
      return ApiResponse.error(res, 'Failed to fetch task breakdown: ' + error.message, 500);
    }
  }

  /**
   * GET /api/v1/ai-analytics/logs
   * Returns paginated filterable AI invocation logs
   */
  async getLogs(req, res) {
    try {
      const filters = {
        limit: req.query.limit,
        offset: req.query.offset,
        model: req.query.model,
        task: req.query.task,
        status: req.query.status,
        key: req.query.key,
        search: req.query.search
      };
      const data = await aiTelemetryService.getRecentLogs(filters);
      return ApiResponse.success(res, data, 'AI usage logs retrieved');
    } catch (error) {
      logger.error('AiAnalyticsController.getLogs error:', error);
      return ApiResponse.error(res, 'Failed to fetch AI usage logs: ' + error.message, 500);
    }
  }

  /**
   * DELETE /api/v1/ai-analytics/logs
   * Purges logs older than retention days (default 30, or all if days=0)
   */
  async clearLogs(req, res) {
    try {
      const days = req.query.days !== undefined ? parseInt(req.query.days, 10) : 30;
      const result = await aiTelemetryService.clearOldLogs(days);
      return ApiResponse.success(res, result, `Successfully purged ${result.deletedCount || 0} logs.`);
    } catch (error) {
      logger.error('AiAnalyticsController.clearLogs error:', error);
      return ApiResponse.error(res, 'Failed to clear logs: ' + error.message, 500);
    }
  }
}

module.exports = new AiAnalyticsController();
