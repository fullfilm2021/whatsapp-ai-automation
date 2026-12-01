/**
 * Smart Reminders & Task Scheduling Controller (User vs Admin Role-Based Isolation)
 */

const reminderService = require('../services/reminder.service');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');

class ReminderController {
  /**
   * Helper to verify if the requesting user owns the reminder or is an admin
   */
  async verifyOwnership(reminderId, user) {
    if (!user || user.role === 'admin') return true;
    if (!reminderId) return false;
    try {
      const [row] = await query(`
        SELECT r.id 
        FROM reminders r 
        LEFT JOIN sessions s ON r.session_id = s.session_id 
        WHERE r.id = ? AND (r.user_id = ? OR s.user_id = ?) 
        LIMIT 1
      `, [reminderId, user.id, user.id]);
      return Boolean(row);
    } catch (e) {
      logger.error(`[verifyOwnership Error]: ${e.message}`);
      return false;
    }
  }

  /**
   * GET /api/reminders
   * Query params: status, search, limit, offset
   */
  list = async (req, res) => {
    try {
      const { status, search, limit, offset } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id || null;

      const data = await reminderService.getAllReminders({
        status: status || null,
        search: search || null,
        limit: limit ? parseInt(limit, 10) : 50,
        offset: offset ? parseInt(offset, 10) : 0,
        userId,
        isAdmin
      });
      return ApiResponse.success(res, data, 'Reminders retrieved successfully.');
    } catch (err) {
      logger.error(`[ReminderController list Error]: ${err.message}`);
      return ApiResponse.error(res, 'Failed to fetch reminders', 500, err.message);
    }
  };

  /**
   * POST /api/reminders
   * Body: { sessionId, userJid, phoneNumber, taskText, targetTime, isRecurring, recurrencePattern, deliveryMode }
   */
  create = async (req, res) => {
    try {
      const { sessionId, userJid, phoneNumber, taskText, targetTime, isRecurring, recurrencePattern, deliveryMode } = req.body;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id || 1;

      if (!taskText || !taskText.trim()) {
        return ApiResponse.error(res, 'Task description is required', 400);
      }
      if (!targetTime) {
        return ApiResponse.error(res, 'Target time is required', 400);
      }

      // If regular user, verify that the chosen session belongs to them
      if (!isAdmin && sessionId && sessionId !== 'default') {
        const [sessRow] = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, userId]);
        if (!sessRow) {
          return ApiResponse.error(res, 'Invalid WhatsApp session or you do not have permission to use this session.', 403);
        }
      }

      // Format JID and Phone Number with auto-normalization for India (+91) & Bangladesh (+880)
      const { formatJid, normalizePhoneNumber } = require('../utils/helpers');
      let finalJid = userJid;
      let finalPhone = phoneNumber;

      if (phoneNumber) {
        finalPhone = normalizePhoneNumber(phoneNumber);
        if (!finalJid) {
          finalJid = formatJid(finalPhone);
        }
      } else if (finalJid) {
        finalJid = formatJid(finalJid);
        if (!finalPhone && !finalJid.includes('@lid')) {
          finalPhone = finalJid.split('@')[0];
        }
      }

      if (!finalJid) {
        return ApiResponse.error(res, 'User WhatsApp Phone Number or JID is required', 400);
      }

      const created = await reminderService.createReminder({
        sessionId: (sessionId && sessionId !== 'undefined') ? sessionId : 'default',
        userJid: finalJid,
        phoneNumber: finalPhone || null,
        taskText: taskText.trim(),
        targetTime,
        isRecurring: Boolean(isRecurring),
        recurrencePattern: recurrencePattern || null,
        deliveryMode: deliveryMode || 'text',
        userId
      });

      return ApiResponse.success(res, created, 'Reminder created successfully.', 201);
    } catch (err) {
      logger.error(`[ReminderController create Error]: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to create reminder', 400, err.message);
    }
  };

  /**
   * POST /api/reminders/:id/trigger
   * Trigger / Fire reminder immediately
   */
  trigger = async (req, res) => {
    try {
      const { id } = req.params;
      const reminderId = parseInt(id, 10);
      const isOwner = await this.verifyOwnership(reminderId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Access denied. You do not have permission to trigger this reminder.', 403);
      }

      const result = await reminderService.triggerReminderNow(reminderId);
      return ApiResponse.success(res, result, 'Reminder triggered and delivered immediately.');
    } catch (err) {
      logger.error(`[ReminderController trigger Error]: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to trigger reminder', 400, err.message);
    }
  };

  /**
   * POST /api/reminders/:id/snooze
   * Body: { minutes }
   */
  snooze = async (req, res) => {
    try {
      const { id } = req.params;
      const reminderId = parseInt(id, 10);
      const isOwner = await this.verifyOwnership(reminderId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Access denied. You do not have permission to snooze this reminder.', 403);
      }

      const minutes = req.body.minutes || 10;
      const snoozed = await reminderService.snoozeReminder(null, minutes, reminderId);
      if (!snoozed) {
        return ApiResponse.error(res, 'Could not snooze reminder', 404);
      }
      return ApiResponse.success(res, { minutes: snoozed }, `Reminder snoozed for ${snoozed} minutes.`);
    } catch (err) {
      logger.error(`[ReminderController snooze Error]: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to snooze reminder', 400, err.message);
    }
  };

  /**
   * PATCH /api/reminders/:id/status
   * Body: { status }
   */
  updateStatus = async (req, res) => {
    try {
      const { id } = req.params;
      const reminderId = parseInt(id, 10);
      const isOwner = await this.verifyOwnership(reminderId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Access denied. You do not have permission to update this reminder.', 403);
      }

      const { status } = req.body;
      const allowed = ['pending', 'triggered', 'snoozed', 'completed', 'cancelled'];
      if (!allowed.includes(status)) {
        return ApiResponse.error(res, `Invalid status. Must be one of: ${allowed.join(', ')}`, 400);
      }
      const updated = await reminderService.updateStatus(reminderId, status);
      return ApiResponse.success(res, { updated }, `Reminder status updated to ${status}.`);
    } catch (err) {
      logger.error(`[ReminderController updateStatus Error]: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to update reminder status', 400, err.message);
    }
  };

  /**
   * DELETE /api/reminders/:id
   */
  delete = async (req, res) => {
    try {
      const { id } = req.params;
      const reminderId = parseInt(id, 10);
      const isOwner = await this.verifyOwnership(reminderId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Access denied. You do not have permission to delete this reminder.', 403);
      }

      const deleted = await reminderService.deleteReminder(reminderId);
      return ApiResponse.success(res, { deleted }, 'Reminder deleted successfully.');
    } catch (err) {
      logger.error(`[ReminderController delete Error]: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to delete reminder', 400, err.message);
    }
  };
}

module.exports = new ReminderController();
