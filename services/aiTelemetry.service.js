/**
 * Central AI Telemetry & Usage Analytics Service
 * Asynchronously tracks, audits, and aggregates model invocations, API key rotations,
 * token consumption, latency, and task distribution across the entire platform.
 */

const { query } = require('../config/database');
const logger = require('../utils/logger');

class AiTelemetryService {
  /**
   * Helper to securely mask an API key for logs and public dashboard display
   * e.g. "AQ.ExampleKey1234567890abcd" -> "AQ.Exam...abcd"
   * @param {string} key 
   * @returns {string}
   */
  maskKey(key) {
    if (!key || typeof key !== 'string') return 'UNKNOWN_KEY';
    const trimmed = key.trim();
    if (trimmed.length <= 12) return trimmed;
    const prefix = trimmed.substring(0, 7);
    const suffix = trimmed.substring(trimmed.length - 4);
    return `${prefix}...${suffix}`;
  }

  /**
   * Non-blocking async usage logger.
   * Fire-and-forget: Errors are safely logged without interrupting caller operations.
   */
  logUsage({
    sessionId = null,
    taskType = 'CHAT_AUTO_REPLY',
    modelName = 'gemini-flash',
    apiKey = null,
    voiceName = null,
    promptTokens = 0,
    candidatesTokens = 0,
    totalTokens = 0,
    latencyMs = 0,
    status = 'SUCCESS',
    errorMessage = null,
    callerJid = null
  }) {
    // Run asynchronously outside the main execution loop
    setImmediate(async () => {
      try {
        const maskedKey = this.maskKey(apiKey);
        const cleanModel = String(modelName || 'unknown').replace(/^models\//, '');
        const pTokens = Math.max(0, parseInt(promptTokens, 10) || 0);
        const cTokens = Math.max(0, parseInt(candidatesTokens, 10) || 0);
        const tTokens = Math.max(pTokens + cTokens, parseInt(totalTokens, 10) || 0);
        const latMs = Math.max(0, parseInt(latencyMs, 10) || 0);
        const validStatus = ['SUCCESS', 'FAILED', 'RATE_LIMITED'].includes(status) ? status : 'SUCCESS';

        // 1. Insert into ai_usage_logs
        await query(
          `INSERT INTO ai_usage_logs 
           (session_id, task_type, model_name, api_key_masked, voice_name, prompt_tokens, candidates_tokens, total_tokens, latency_ms, status, error_message, caller_jid, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            sessionId || null,
            taskType,
            cleanModel,
            maskedKey,
            voiceName || null,
            pTokens,
            cTokens,
            tTokens,
            latMs,
            validStatus,
            errorMessage ? String(errorMessage).substring(0, 500) : null,
            callerJid ? String(callerJid).substring(0, 100) : null
          ]
        );

        // 2. Increment cumulative key metrics in gemini_key_metrics
        const isSuccess = validStatus === 'SUCCESS' ? 1 : 0;
        const isFail = validStatus !== 'SUCCESS' ? 1 : 0;
        await query(
          `INSERT INTO gemini_key_metrics (api_key_masked, total_calls, success_count, fail_count, last_model_used, last_used_at, last_error)
           VALUES (?, 1, ?, ?, ?, NOW(), ?)
           ON DUPLICATE KEY UPDATE
             total_calls = total_calls + 1,
             success_count = success_count + VALUES(success_count),
             fail_count = fail_count + VALUES(fail_count),
             last_model_used = VALUES(last_model_used),
             last_used_at = NOW(),
             last_error = VALUES(last_error)`,
          [maskedKey, isSuccess, isFail, cleanModel, errorMessage ? String(errorMessage).substring(0, 255) : null]
        );

      } catch (err) {
        logger.debug(`[AiTelemetry] Failed logging AI usage metric: ${err.message}`);
      }
    });
  }

  /**
   * Get High-Level Overview Metrics
   */
  async getOverviewMetrics(days = 30) {
    try {
      const daysInt = Math.max(1, parseInt(days, 10) || 30);
      const [totals] = await query(
        `SELECT 
           COUNT(*) as total_calls,
           SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as success_calls,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed_calls,
           SUM(CASE WHEN status = 'RATE_LIMITED' THEN 1 ELSE 0 END) as rate_limited_calls,
           SUM(total_tokens) as total_tokens,
           AVG(CASE WHEN latency_ms > 0 THEN latency_ms ELSE NULL END) as avg_latency_ms
         FROM ai_usage_logs
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [daysInt]
      );

      const [todayStats] = await query(
        `SELECT COUNT(*) as calls_today FROM ai_usage_logs WHERE DATE(created_at) = CURDATE()`
      );

      const [yesterdayStats] = await query(
        `SELECT COUNT(*) as calls_yesterday FROM ai_usage_logs WHERE DATE(created_at) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`
      );

      const totalCalls = totals?.total_calls || 0;
      const successCalls = totals?.success_calls || 0;
      const successRate = totalCalls > 0 ? ((successCalls / totalCalls) * 100).toFixed(1) : 100;

      return {
        totalCalls,
        successCalls,
        failedCalls: totals?.failed_calls || 0,
        rateLimitedCalls: totals?.rate_limited_calls || 0,
        successRate: parseFloat(successRate),
        totalTokens: totals?.total_tokens || 0,
        avgLatencyMs: Math.round(totals?.avg_latency_ms || 0),
        callsToday: todayStats?.calls_today || 0,
        callsYesterday: yesterdayStats?.calls_yesterday || 0
      };
    } catch (err) {
      logger.error(`[AiTelemetry] getOverviewMetrics error: ${err.message}`);
      return { totalCalls: 0, successCalls: 0, failedCalls: 0, rateLimitedCalls: 0, successRate: 100, totalTokens: 0, avgLatencyMs: 0, callsToday: 0, callsYesterday: 0 };
    }
  }

  /**
   * Get Model Usage Breakdown (Ranked by volume)
   */
  async getModelBreakdown(days = 30) {
    try {
      const daysInt = Math.max(1, parseInt(days, 10) || 30);
      const rows = await query(
        `SELECT 
           model_name,
           COUNT(*) as total_calls,
           SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as success_count,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as fail_count,
           SUM(CASE WHEN status = 'RATE_LIMITED' THEN 1 ELSE 0 END) as rate_limited_count,
           SUM(total_tokens) as total_tokens,
           AVG(CASE WHEN latency_ms > 0 THEN latency_ms ELSE NULL END) as avg_latency_ms,
           MAX(created_at) as last_used_at
         FROM ai_usage_logs
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
         GROUP BY model_name
         ORDER BY total_calls DESC`,
        [daysInt]
      );

      return rows.map(r => ({
        model: r.model_name,
        modelName: r.model_name,
        calls: r.total_calls,
        totalCalls: r.total_calls,
        successCount: r.success_count,
        failCount: r.fail_count,
        rateLimitedCount: r.rate_limited_count,
        totalTokens: r.total_tokens || 0,
        avgLatencyMs: Math.round(r.avg_latency_ms || 0),
        lastUsedAt: r.last_used_at
      }));
    } catch (err) {
      logger.error(`[AiTelemetry] getModelBreakdown error: ${err.message}`);
      return [];
    }
  }

  /**
   * Get API Key Usage & Health Breakdown
   */
  async getKeyBreakdown(days = 30) {
    try {
      const daysInt = Math.max(1, parseInt(days, 10) || 30);
      const rows = await query(
        `SELECT 
           api_key_masked,
           COUNT(*) as total_calls,
           SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as success_count,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as fail_count,
           SUM(CASE WHEN status = 'RATE_LIMITED' THEN 1 ELSE 0 END) as rate_limited_count,
           MAX(created_at) as last_used_at
         FROM ai_usage_logs
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
         GROUP BY api_key_masked
         ORDER BY total_calls DESC`,
        [daysInt]
      );

      return rows.map(r => ({
        apiKeyMasked: r.api_key_masked,
        totalCalls: r.total_calls,
        calls: r.total_calls,
        successCount: r.success_count,
        failCount: r.fail_count,
        rateLimitedCount: r.rate_limited_count,
        healthStatus: (r.rate_limited_count > 0 && r.fail_count > r.success_count) ? 'QUOTA_EXHAUSTED' : (r.rate_limited_count > 0 ? 'RATE_LIMITED' : 'HEALTHY'),
        lastUsedAt: r.last_used_at
      }));
    } catch (err) {
      logger.error(`[AiTelemetry] getKeyBreakdown error: ${err.message}`);
      return [];
    }
  }

  /**
   * Get Gemini TTS Voice Breakdown
   */
  async getTtsVoiceBreakdown(days = 30) {
    try {
      const daysInt = Math.max(1, parseInt(days, 10) || 30);
      const rows = await query(
        `SELECT 
           COALESCE(voice_name, 'Default') as voice_name,
           COUNT(*) as total_calls,
           SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as success_count,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as fail_count,
           AVG(CASE WHEN latency_ms > 0 THEN latency_ms ELSE NULL END) as avg_latency_ms,
           MAX(created_at) as last_used_at
         FROM ai_usage_logs
         WHERE (task_type = 'TTS_SPEECH' OR task_type = 'GEMINI_TTS' OR voice_name IS NOT NULL) AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
         GROUP BY voice_name
         ORDER BY total_calls DESC`,
        [daysInt]
      );

      return rows.map(r => ({
        voice: r.voice_name,
        voiceName: r.voice_name,
        calls: r.total_calls,
        totalCalls: r.total_calls,
        successCount: r.success_count,
        failCount: r.fail_count,
        avgLatencyMs: Math.round(r.avg_latency_ms || 0),
        lastUsedAt: r.last_used_at
      }));
    } catch (err) {
      logger.error(`[AiTelemetry] getTtsVoiceBreakdown error: ${err.message}`);
      return [];
    }
  }

  /**
   * Get Task Distribution (Chat, Vision, Audio, RAG, TTS, OCR)
   */
  async getTaskBreakdown(days = 30) {
    try {
      const daysInt = Math.max(1, parseInt(days, 10) || 30);
      const rows = await query(
        `SELECT 
           task_type,
           COUNT(*) as total_calls,
           SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as success_count,
           AVG(CASE WHEN latency_ms > 0 THEN latency_ms ELSE NULL END) as avg_latency_ms
         FROM ai_usage_logs
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
         GROUP BY task_type
         ORDER BY total_calls DESC`,
        [daysInt]
      );

      return rows.map(r => ({
        task: r.task_type,
        taskType: r.task_type,
        calls: r.total_calls,
        totalCalls: r.total_calls,
        successCount: r.success_count,
        avgLatencyMs: Math.round(r.avg_latency_ms || 0)
      }));
    } catch (err) {
      logger.error(`[AiTelemetry] getTaskBreakdown error: ${err.message}`);
      return [];
    }
  }

  /**
   * Get Detailed Recent Log Explorer
   */
  async getRecentLogs({ page = 1, limit = 25, model = null, status = null, taskType = null, search = null }) {
    try {
      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(100, Math.max(5, parseInt(limit, 10) || 25));
      const offset = (pageNum - 1) * limitNum;

      const conditions = [];
      const params = [];

      if (model && model !== 'ALL') {
        conditions.push('model_name = ?');
        params.push(model);
      }

      if (status && status !== 'ALL') {
        conditions.push('status = ?');
        params.push(status);
      }

      if (taskType && taskType !== 'ALL') {
        conditions.push('task_type = ?');
        params.push(taskType);
      }

      if (search && search.trim()) {
        conditions.push('(caller_jid LIKE ? OR session_id LIKE ? OR error_message LIKE ? OR voice_name LIKE ?)');
        const s = `%${search.trim()}%`;
        params.push(s, s, s, s);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const [countRow] = await query(
        `SELECT COUNT(*) as total FROM ai_usage_logs ${whereClause}`,
        params
      );
      const totalRecords = countRow?.total || 0;

      const rows = await query(
        `SELECT id, session_id, task_type, model_name, api_key_masked, voice_name, prompt_tokens, candidates_tokens, total_tokens, latency_ms, status, error_message, caller_jid, created_at
         FROM ai_usage_logs
         ${whereClause}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset]
      );

      return {
        total: totalRecords,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(totalRecords / limitNum),
        logs: rows
      };
    } catch (err) {
      logger.error(`[AiTelemetry] getRecentLogs error: ${err.message}`);
      return { total: 0, page: 1, limit: 25, totalPages: 0, logs: [] };
    }
  }

  /**
   * Delete logs older than X days (Housekeeping)
   */
  async clearOldLogs(days = 60) {
    try {
      const daysInt = Math.max(7, parseInt(days, 10) || 60);
      const res = await query(
        `DELETE FROM ai_usage_logs WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [daysInt]
      );
      return { deletedRows: res.affectedRows || 0 };
    } catch (err) {
      logger.error(`[AiTelemetry] clearOldLogs error: ${err.message}`);
      throw err;
    }
  }
}

module.exports = new AiTelemetryService();
