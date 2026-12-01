/**
 * Webhook Monitoring & Retry Controller
 */

const { query } = require('../config/database');
const webhookService = require('../services/webhook.service');
const ApiResponse = require('../utils/response');

class WebhookController {
  /**
   * List Webhook Logs
   */
  async getLogs(req, res) {
    try {
      const { limit = 50, page = 1, sessionId } = req.query;
      const offset = (page - 1) * limit;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      const whereClauses = [];
      const params = [];
      const countParams = [];

      if (!isAdmin) {
        whereClauses.push('session_id IN (SELECT session_id FROM sessions WHERE user_id = ?)');
        params.push(req.user.id);
        countParams.push(req.user.id);
      }

      if (sessionId && sessionId !== 'all') {
        whereClauses.push('session_id = ?');
        params.push(sessionId);
        countParams.push(sessionId);
      }

      const whereSql = whereClauses.length > 0 ? ' WHERE ' + whereClauses.join(' AND ') : '';

      const sql = `SELECT * FROM webhook_logs ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`;
      params.push(parseInt(limit, 10), parseInt(offset, 10));

      const logs = await query(sql, params);
      const [countRow] = await query(`SELECT COUNT(*) as total FROM webhook_logs ${whereSql}`, countParams);

      return ApiResponse.paginate(res, logs, countRow?.total || 0, page, limit, 'Webhook logs retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch webhook logs', 500, err.message);
    }
  }

  /**
   * Manual Webhook Retry Trigger
   */
  async retryWebhook(req, res) {
    try {
      const { id } = req.params;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      let logRow;
      if (isAdmin) {
        const rows = await query('SELECT * FROM webhook_logs WHERE id = ? LIMIT 1', [id]);
        logRow = rows[0];
      } else {
        const rows = await query(`
          SELECT w.* FROM webhook_logs w
          INNER JOIN sessions s ON w.session_id = s.session_id
          WHERE w.id = ? AND s.user_id = ?
          LIMIT 1
        `, [id, req.user.id]);
        logRow = rows[0];
      }

      if (!logRow) {
        return ApiResponse.error(res, 'Webhook log record not found or access denied.', 404);
      }

      const payload = typeof logRow.payload === 'string' ? JSON.parse(logRow.payload) : logRow.payload;
      await webhookService.dispatch(logRow.session_id, logRow.event, payload);

      return ApiResponse.success(res, null, 'Webhook retry triggered.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to retry webhook', 500, err.message);
    }
  }
}

module.exports = new WebhookController();
