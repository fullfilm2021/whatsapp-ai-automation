/**
 * Special Day & Festival Greeting Controller
 */

const { query } = require('../config/database');
const specialGreetingService = require('../services/specialGreeting.service');
const ApiResponse = require('../utils/response');
const path = require('path');
const appConfig = require('../config/app');

/**
 * Helper to verify whether a given greeting event belongs to the user
 */
async function verifyGreetingOwnership(greetingId, user) {
  if (!user || user.role === 'admin') return true;
  if (!greetingId) return false;
  const [row] = await query('SELECT id FROM special_greetings WHERE id = ? AND user_id = ? LIMIT 1', [greetingId, user.id]);
  return Boolean(row);
}

class SpecialGreetingController {
  /**
   * GET /api/v1/special-greetings
   */
  async list(req, res) {
    try {
      const greetings = await specialGreetingService.listGreetings(req.user?.id, req.user?.role);
      const todayIST = specialGreetingService.getTodayKolkataDate();
      return ApiResponse.success(res, { greetings, todayIST }, 'Special greetings retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch special greetings', 500, err.message);
    }
  }

  /**
   * POST /api/v1/special-greetings
   */
  async createOrUpdate(req, res) {
    try {
      const { id, sessionId, title, targetDate, messageText, delayMinutes, status } = req.body;
      let mediaUrl = req.body.mediaUrl || null;

      if (id) {
        const isOwner = await verifyGreetingOwnership(id, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Greeting not found or access denied.', 403);
        }
      }

      if (req.file) {
        const rel = path.relative(appConfig.paths.uploads, req.file.path).replace(/\\/g, '/');
        mediaUrl = `/uploads/${rel}`;
      }

      const postToStatus = (req.body.postToStatus !== undefined)
        ? (req.body.postToStatus === '1' || req.body.postToStatus === 1 || req.body.postToStatus === 'true' || req.body.postToStatus === true)
        : 1;

      const result = await specialGreetingService.saveGreeting({
        id: id ? parseInt(id, 10) : null,
        userId: req.user?.id || 1,
        sessionId: sessionId || 'all',
        title,
        targetDate,
        messageText,
        mediaUrl,
        delayMinutes: delayMinutes !== undefined ? parseInt(delayMinutes, 10) : 0,
        postToStatus,
        status: status || 'ACTIVE'
      });

      return ApiResponse.success(res, result, id ? 'Special greeting updated.' : 'Special greeting created.', id ? 200 : 201);
    } catch (err) {
      return ApiResponse.error(res, err.message || 'Failed to save special greeting', 400, err.message);
    }
  }

  /**
   * POST /api/v1/special-greetings/:id/post-status
   */
  async postStatusNow(req, res) {
    try {
      const { id } = req.params;
      const isOwner = await verifyGreetingOwnership(id, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Greeting not found or access denied.', 403);
      }

      const sessionId = req.body?.sessionId || null;
      if (sessionId && sessionId !== 'all' && req.user && req.user.role !== 'admin') {
        const [row] = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, req.user.id]);
        if (!row) {
          return ApiResponse.error(res, 'Session not found or access denied.', 403);
        }
      }

      const targetContacts = Array.isArray(req.body?.targetContacts) ? req.body.targetContacts : [];
      const baileysService = require('../services/baileys.service');
      const result = await specialGreetingService.postSingleGreetingToStatus(id, baileysService, sessionId, targetContacts);
      return ApiResponse.success(res, result, `WhatsApp Status posted successfully to ${result.successCount} session(s).`);
    } catch (err) {
      return ApiResponse.error(res, err.message || 'Failed to post status', 400, err.message);
    }
  }

  /**
   * PATCH /api/v1/special-greetings/:id/toggle
   */
  async toggle(req, res) {
    try {
      const { id } = req.params;
      const isOwner = await verifyGreetingOwnership(id, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Greeting not found or access denied.', 403);
      }

      const { status } = req.body;
      const result = await specialGreetingService.toggleStatus(id, status);
      return ApiResponse.success(res, result, `Special greeting status set to ${status}.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to toggle special greeting status', 500, err.message);
    }
  }

  /**
   * DELETE /api/v1/special-greetings/:id
   */
  async delete(req, res) {
    try {
      const { id } = req.params;
      const isOwner = await verifyGreetingOwnership(id, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Greeting not found or access denied.', 403);
      }

      await specialGreetingService.deleteGreeting(id);
      return ApiResponse.success(res, null, 'Special greeting deleted.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete special greeting', 500, err.message);
    }
  }
}

module.exports = new SpecialGreetingController();
