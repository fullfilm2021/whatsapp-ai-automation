/**
 * Controller for WhatsApp Status Saver (Incognito Vault)
 * Strictly isolated per user tenant
 */

const statusSaverService = require('../services/statusSaver.service');
const ApiResponse = require('../utils/response');
const { query } = require('../config/database');

async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId || sessionId === 'all') return false;
  const [row] = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, user.id]);
  return Boolean(row);
}

class StatusSaverController {
  /**
   * Get List of Saved Statuses
   */
  async getStatuses(req, res) {
    try {
      const { sessionId, mediaType = 'all', search = '', limit = 50, offset = 0 } = req.query;
      let sessionIdsFilter = null;

      if (sessionId && sessionId !== 'all') {
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Session access denied.', 403);
        }
      } else if (req.user && req.user.role !== 'admin') {
        // Scoped to all sessions owned by the authenticated user
        const rows = await query('SELECT session_id FROM sessions WHERE user_id = ?', [req.user.id]);
        sessionIdsFilter = rows.map(r => r.session_id);
      }

      const result = await statusSaverService.getStatuses({
        sessionId,
        mediaType,
        search,
        limit,
        offset,
        sessionIds: sessionIdsFilter
      });

      return ApiResponse.success(res, result, 'Statuses fetched successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch statuses', 500, err.message);
    }
  }

  /**
   * Get Vault Stats
   */
  async getStats(req, res) {
    try {
      const { sessionId } = req.query;
      let sessionIdsFilter = null;

      if (sessionId && sessionId !== 'all') {
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Session access denied.', 403);
        }
      } else if (req.user && req.user.role !== 'admin') {
        const rows = await query('SELECT session_id FROM sessions WHERE user_id = ?', [req.user.id]);
        sessionIdsFilter = rows.map(r => r.session_id);
      }

      const stats = await statusSaverService.getStats(sessionId, sessionIdsFilter);
      return ApiResponse.success(res, stats, 'Status statistics fetched.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get stats', 500, err.message);
    }
  }

  /**
   * Get Settings for a session
   */
  async getSettings(req, res) {
    try {
      const { sessionId } = req.query;
      if (!sessionId) {
        return ApiResponse.error(res, 'sessionId is required', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session access denied.', 403);
      }

      const settings = await statusSaverService.getSettings(sessionId);
      return ApiResponse.success(res, settings, 'Settings fetched successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get settings', 500, err.message);
    }
  }

  /**
   * Update Settings for a session
   */
  async updateSettings(req, res) {
    try {
      const { sessionId, ...data } = req.body;
      if (!sessionId) {
        return ApiResponse.error(res, 'sessionId is required', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session access denied.', 403);
      }

      const updated = await statusSaverService.updateSettings(sessionId, data);
      return ApiResponse.success(res, updated, 'Settings updated successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to update settings', 500, err.message);
    }
  }

  /**
   * Delete a status
   */
  async deleteStatus(req, res) {
    try {
      const { id } = req.params;
      const { sessionId } = req.query;

      // Ownership verification for non-admin
      if (req.user && req.user.role !== 'admin') {
        const [row] = await query(
          `SELECT ws.id FROM whatsapp_statuses ws
           INNER JOIN sessions s ON ws.session_id = s.session_id
           WHERE ws.id = ? AND s.user_id = ? LIMIT 1`,
          [id, req.user.id]
        );
        if (!row) {
          return ApiResponse.error(res, 'Status not found or access denied.', 403);
        }
      }

      const result = await statusSaverService.deleteStatus(id, sessionId);
      return ApiResponse.success(res, result, 'Status deleted successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete status', 500, err.message);
    }
  }

  /**
   * Bulk Delete statuses
   */
  async bulkDelete(req, res) {
    try {
      const { ids, sessionId } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return ApiResponse.error(res, 'No status ids provided for deletion', 400);
      }

      let allowedIds = ids;
      if (req.user && req.user.role !== 'admin') {
        const placeholders = ids.map(() => '?').join(',');
        const rows = await query(
          `SELECT ws.id FROM whatsapp_statuses ws
           INNER JOIN sessions s ON ws.session_id = s.session_id
           WHERE ws.id IN (${placeholders}) AND s.user_id = ?`,
          [...ids, req.user.id]
        );
        allowedIds = rows.map(r => r.id);
        if (allowedIds.length === 0) {
          return ApiResponse.error(res, 'No authorized statuses found to delete.', 403);
        }
      }

      const result = await statusSaverService.bulkDelete(allowedIds, sessionId);
      return ApiResponse.success(res, result, `Successfully deleted ${result.deleted} statuses.`);
    } catch (err) {
      return ApiResponse.error(res, 'Bulk delete failed', 500, err.message);
    }
  }
}

module.exports = new StatusSaverController();
