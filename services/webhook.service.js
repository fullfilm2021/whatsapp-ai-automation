/**
 * Outbound Webhook Delivery Service
 * Dispatches session events via HTTP POST with HMAC signatures and retry logs
 */

const axios = require('axios');
const crypto = require('crypto');
const { query } = require('../config/database');
const logger = require('../utils/logger');

class WebhookService {
  /**
   * Dispatch an event to a session's webhook URL
   * @param {string} sessionId 
   * @param {string} event 
   * @param {Object} payload 
   */
  async dispatch(sessionId, event, payload) {
    try {
      const [sessions] = await query(
        'SELECT webhook_url, webhook_secret FROM sessions WHERE session_id = ? LIMIT 1',
        [sessionId]
      );

      if (!sessions || !sessions.webhook_url) return;

      const { webhook_url, webhook_secret } = sessions;
      const body = {
        event,
        sessionId,
        data: payload,
        timestamp: new Date().toISOString()
      };

      const jsonBody = JSON.stringify(body);
      const headers = { 'Content-Type': 'application/json' };

      if (webhook_secret) {
        const signature = crypto.createHmac('sha256', webhook_secret).update(jsonBody).digest('hex');
        headers['X-Webhook-Signature'] = signature;
      }

      const startTime = Date.now();
      let statusCode = 0;
      let responseData = '';

      try {
        const res = await axios.post(webhook_url, body, { headers, timeout: 8000 });
        statusCode = res.status;
        responseData = typeof res.data === 'object' ? JSON.stringify(res.data) : String(res.data);
      } catch (err) {
        statusCode = err.response?.status || 500;
        responseData = err.message;
      }

      const durationMs = Date.now() - startTime;

      // Log webhook delivery in MySQL database
      await query(
        `INSERT INTO webhook_logs (session_id, event, url, status_code, payload, response, duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [sessionId, event, webhook_url, statusCode, jsonBody, responseData.substring(0, 1000), durationMs]
      );
    } catch (err) {
      logger.error(`Webhook dispatch error for ${sessionId}: ${err.message}`);
    }
  }
}

module.exports = new WebhookService();
