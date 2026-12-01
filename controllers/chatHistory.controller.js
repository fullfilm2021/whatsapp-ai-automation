/**
 * Chat History & Memory Controller
 * Handles admin endpoints for managing persistent chat memory with Session-Wise Isolation
 */

const memoryService = require('../services/memoryService');
const ApiResponse = require('../utils/response');
const { query } = require('../config/database');

async function resolveAndVerifyUserSession(req, targetNumber, requestedSessionId) {
  const isAdmin = Boolean(req.user && req.user.role === 'admin');
  if (isAdmin) {
    return { ok: true, sessionId: requestedSessionId };
  }

  const userId = req.user?.id;
  if (!userId) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  // If specific session requested, verify user owns that session
  if (requestedSessionId && requestedSessionId !== 'all') {
    const rows = await query('SELECT session_id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [requestedSessionId, userId]);
    if (!rows || rows.length === 0) {
      return { ok: false, status: 403, error: 'Unauthorized: Session not found or does not belong to your account.' };
    }
    return { ok: true, sessionId: requestedSessionId };
  }

  // If no session passed, find session owned by user that has chatted with targetNumber
  const cleanDigits = String(targetNumber).replace(/[^0-9]/g, '');
  const sessRows = await query(
    `SELECT cm.session_id FROM chat_memory cm
     INNER JOIN sessions s ON cm.session_id = s.session_id
     WHERE s.user_id = ? AND (cm.phone_number = ? OR cm.phone_number = ? OR cm.phone_number LIKE CONCAT("%", ?))
     ORDER BY cm.id DESC LIMIT 1`,
    [userId, targetNumber, cleanDigits, cleanDigits]
  );
  if (sessRows && sessRows.length > 0) {
    return { ok: true, sessionId: sessRows[0].session_id };
  }

  // Otherwise fallback to user's connected session
  const fallback = await query('SELECT session_id FROM sessions WHERE user_id = ? ORDER BY id DESC LIMIT 1', [userId]);
  if (fallback && fallback.length > 0) {
    return { ok: true, sessionId: fallback[0].session_id };
  }

  return { ok: false, status: 403, error: 'No WhatsApp session found for your account.' };
}

class ChatHistoryController {
  /**
   * GET /api/chat-history/threads
   * Get active chat threads/contacts grouped by session & customer
   */
  async getThreads(req, res) {
    try {
      const sessionId = req.query.sessionId || null;
      const search = req.query.search || null;

      const threads = await memoryService.getActiveThreads(sessionId, search);
      return ApiResponse.success(res, threads, 'Active chat threads retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch chat threads', 500, err.message);
    }
  }

  /**
   * GET /api/chat-history/:number
   * Retrieve conversation history for a specific phone number and optional session
   */
  async getHistory(req, res) {
    try {
      const number = req.params.number;
      const sessionId = req.query.sessionId || null;

      if (!number) {
        return ApiResponse.error(res, 'Phone number parameter is required.', 400);
      }

      const auth = await resolveAndVerifyUserSession(req, number, sessionId);
      if (!auth.ok) {
        return ApiResponse.error(res, auth.error, auth.status);
      }

      const history = await memoryService.getUserHistory(number, auth.sessionId);
      return res.status(200).json({
        status: true,
        message: 'Conversation history retrieved successfully.',
        data: history,
        total: history.length,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch chat history', 500, err.message);
    }
  }

  /**
   * DELETE /api/chat-history/context/:number
   * Reset/wipe AI conversation context memory and facts for a specific phone number
   */
  async deleteContext(req, res) {
    try {
      const number = req.params.number;
      const sessionId = req.query.sessionId || null;

      if (!number) {
        return ApiResponse.error(res, 'Phone number parameter is required.', 400);
      }

      const auth = await resolveAndVerifyUserSession(req, number, sessionId);
      if (!auth.ok) {
        return ApiResponse.error(res, auth.error, auth.status);
      }

      const result = await memoryService.deleteUserMemory(number, auth.sessionId);
      return ApiResponse.success(res, result, `AI conversation context memory cleared for number: ${number}.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to clear AI context memory', 500, err.message);
    }
  }

  /**
   * DELETE /api/chat-history/:number
   * Delete conversation memory for a specific phone number
   */
  async deleteHistory(req, res) {
    try {
      const number = req.params.number;
      const sessionId = req.query.sessionId || null;

      if (!number) {
        return ApiResponse.error(res, 'Phone number parameter is required.', 400);
      }

      const auth = await resolveAndVerifyUserSession(req, number, sessionId);
      if (!auth.ok) {
        return ApiResponse.error(res, auth.error, auth.status);
      }

      const result = await memoryService.deleteUserMemory(number, auth.sessionId);
      return ApiResponse.success(res, result, `Conversation memory deleted for number: ${number}.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete user chat memory', 500, err.message);
    }
  }

  /**
   * POST /api/chat-history/clear-all
   * Clear all stored conversation memories
   */
  async clearAllHistory(req, res) {
    try {
      const result = await memoryService.clearAllMemory();
      return ApiResponse.success(res, result, 'All persistent conversation memory cleared successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to clear chat memory', 500, err.message);
    }
  }

  /**
   * GET /api/chat-history/summary/:number
   * Retrieve persistent long-term AI profile summary for a user and session
   */
  async getSummary(req, res) {
    try {
      const number = req.params.number;
      const sessionId = req.query.sessionId || null;

      if (!number) {
        return ApiResponse.error(res, 'Phone number parameter is required.', 400);
      }

      const auth = await resolveAndVerifyUserSession(req, number, sessionId);
      if (!auth.ok) {
        return ApiResponse.error(res, auth.error, auth.status);
      }

      const summaryData = await memoryService.getUserSummary(number, auth.sessionId);
      return ApiResponse.success(res, summaryData || { phoneNumber: number, summary: null }, 'User long-term AI summary retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch user summary', 500, err.message);
    }
  }

  /**
   * POST /api/chat-history/summarize/:number
   * Generate Gemini AI summary of user's conversation history
   */
  async summarizeHistory(req, res) {
    try {
      const number = req.params.number;
      const sessionId = req.body?.sessionId || req.query?.sessionId || null;

      if (!number) {
        return ApiResponse.error(res, 'Phone number parameter is required.', 400);
      }

      const auth = await resolveAndVerifyUserSession(req, number, sessionId);
      if (!auth.ok) {
        return ApiResponse.error(res, auth.error, auth.status);
      }

      const result = await memoryService.summarizeUserMemory(number, auth.sessionId);
      return ApiResponse.success(res, result, `Conversation summary generated for +${number}.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to summarize chat history', 500, err.message);
    }
  }

  /**
   * GET /api/chat-history/stats
   * Overview statistics for admin dashboard
   */
  async getStats(req, res) {
    try {
      const stats = await memoryService.getStats();
      return ApiResponse.success(res, stats, 'Chat memory statistics retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch memory stats', 500, err.message);
    }
  }
}

module.exports = new ChatHistoryController();
