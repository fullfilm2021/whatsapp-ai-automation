/**
 * Ignored Numbers Service Layer
 * Manages blocked numbers list for Gemini AI auto-reply suppression with per-user isolation
 */

const { query } = require('../config/database');
const { normalizePhoneNumber } = require('../utils/helpers');
const logger = require('../utils/logger');

class IgnoredNumberService {
  constructor() {
    /** In-memory cache mapping sessionId -> userId to avoid querying DB on every incoming message */
    this.sessionUserCache = new Map();
    /** In-memory cache mapping sessionId -> session phone number */
    this.sessionPhoneCache = new Map();
  }

  /**
   * Helper: Resolve session phone number for a given sessionId
   * @param {string} sessionId
   * @returns {Promise<string|null>}
   */
  async getPhoneNumberForSession(sessionId) {
    if (!sessionId) return null;
    if (this.sessionPhoneCache.has(sessionId)) {
      return this.sessionPhoneCache.get(sessionId);
    }
    try {
      const rows = await query('SELECT phone_number FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      const phone = normalizePhoneNumber(rows[0]?.phone_number) || null;
      if (phone) {
        this.sessionPhoneCache.set(sessionId, phone);
      }
      return phone;
    } catch (e) {
      return null;
    }
  }

  /**
   * Helper: Resolve userId for a given sessionId
   * @param {string} sessionId 
   * @returns {Promise<number|null>}
   */
  async getUserIdForSession(sessionId) {
    if (!sessionId) return null;
    if (this.sessionUserCache.has(sessionId)) {
      return this.sessionUserCache.get(sessionId);
    }
    try {
      const rows = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      const userId = rows[0]?.user_id || null;
      if (userId) {
        this.sessionUserCache.set(sessionId, userId);
      }
      return userId;
    } catch (e) {
      return null;
    }
  }

  /**
   * Add or update an ignored number for a specific user
   * @param {string} rawNumber 
   * @param {string} note 
   * @param {number|null} userId
   */
  async addIgnoredNumber(rawNumber, note = '', userId = null) {
    const phoneNumber = normalizePhoneNumber(rawNumber);
    if (!phoneNumber) {
      throw new Error('Valid phone number is required.');
    }

    const noteText = note ? String(note).trim() : null;
    const targetUserId = userId || 1;

    // Safety guardrail: Prevent accidentally pausing or blocking the session's own phone number
    try {
      const ownSessions = await query('SELECT phone_number FROM sessions WHERE user_id = ?', [targetUserId]);
      const ownPhones = (ownSessions || []).map(s => normalizePhoneNumber(s.phone_number)).filter(Boolean);
      if (ownPhones.includes(phoneNumber)) {
        logger.warn(`[IgnoredNumber] Attempted to block connected session number ${phoneNumber}. Operation skipped.`);
        return { phone_number: phoneNumber, note: 'Self-session number protected' };
      }
    } catch (guardErr) { }

    await query(
      `INSERT INTO ignored_numbers (user_id, phone_number, note) 
       VALUES (?, ?, ?) 
       ON DUPLICATE KEY UPDATE note = VALUES(note)`,
      [targetUserId, phoneNumber, noteText]
    );

    const rows = await query(
      'SELECT id, user_id, phone_number, note, created_at FROM ignored_numbers WHERE user_id = ? AND phone_number = ? LIMIT 1',
      [targetUserId, phoneNumber]
    );

    const savedRecord = rows[0];

    // Real-time broadcast to connected WebSocket dashboard clients (isolated to owner)
    try {
      const wsService = require('./websocket.service');
      wsService.broadcastToUser(targetUserId, 'ignored_number_added', {
        id: savedRecord?.id || Date.now(),
        user_id: targetUserId,
        phone_number: phoneNumber,
        note: noteText,
        created_at: savedRecord?.created_at || new Date().toISOString()
      });
    } catch (wsErr) { }

    return savedRecord;
  }

  /**
   * Block a number due to detected automated bot loop for a specific session/user
   * @param {string} rawNumber 
   * @param {string} reason 
   * @param {number|null} userId
   */
  async blockBotLoopNumber(rawNumber, reason = 'Auto-blocked: Bot-to-bot loop detected', userId = null) {
    return this.addIgnoredNumber(rawNumber, reason, userId);
  }

  /**
   * Check if a message or AI reply indicates a bot loop and auto-ignore the number
   * @param {string} rawNumber 
   * @param {string} incomingMessage 
   * @param {Array} history 
   * @param {string|null} aiResponse 
   * @param {string|null} sessionId
   * @returns {Promise<{ isBotLoop: boolean, reason?: string, cleanedAiResponse?: string }>}
   */
  async checkAndHandleBotLoop(rawNumber, incomingMessage = '', history = [], aiResponse = null, sessionId = null) {
    try {
      const phoneNumber = normalizePhoneNumber(rawNumber);
      if (!phoneNumber) return { isBotLoop: false };

      const userId = sessionId ? await this.getUserIdForSession(sessionId) : null;

      // 1. AI Explicit Signal Check ([BOT_LOOP_DETECTED: custom reason] / [BOT_LOOP_DETECTED])
      if (aiResponse && typeof aiResponse === 'string') {
        const botLoopTagRegex = /\[BOT_LOOP_DETECTED(?::\s*([^\]]+))?\]|\[ACTION:IGNORE_BOT_LOOP(?::\s*([^\]]+))?\]|\[BOT_LOOP(?::\s*([^\]]+))?\]/i;
        const match = aiResponse.match(botLoopTagRegex);
        if (match) {
          const aiCustomReason = (match[1] || match[2] || match[3] || '').trim();
          const reason = aiCustomReason 
            ? `Auto-blocked (AI): ${aiCustomReason}`
            : 'Auto-blocked: Gemini AI detected automated bot-to-bot loop';

          await this.addIgnoredNumber(phoneNumber, reason, userId);
          logger.warn(`🛑 [Bot Loop Defense] Gemini detected bot loop from ${phoneNumber} for session ${sessionId || 'global'} (Reason: "${reason}"). Added to ignored numbers.`);
          
          const cleanedAiResponse = aiResponse.replace(botLoopTagRegex, '').trim();
          return { isBotLoop: true, reason, cleanedAiResponse };
        }
      }

      // 2. Heuristic Pattern Check on Incoming Messages & Conversation History
      if (incomingMessage) {
        const currentMsg = String(incomingMessage).trim().toLowerCase();

        // High-confidence standalone automated bot / IVR indicators (triggers even on Turn 1 / 0 history turns!)
        const standaloneBotIndicators = [
          /this is an automated (reply|message|response)/i,
          /automated (reply|message|response)/i,
          /auto-reply|autoreply/i,
          /do not reply to this (message|number)/i,
          /please do not reply/i,
          /swagatam|shubho shondhya|welcome to customer care/i,
          /স্বয়ংক্রিয় বার্তা/i,
          /আমাদের সাথে যোগাযোগ করার জন্য ধন্যবাদ/i,
          /অটোমেটিক রিপ্লাই/i,
          /press \d+ for|type (menu|help|start) to/i,
          /our (office|business|working) hours are/i,
          /we are (currently|right now) (closed|offline|away|unavailable)/i,
          /ticket #(?:[0-9a-z-]+)|your ticket (?:id|number) is/i
        ];

        if (standaloneBotIndicators.some(pattern => pattern.test(currentMsg))) {
          const reason = 'Auto-blocked: External automated IVR / Auto-responder bot detected';
          await this.addIgnoredNumber(phoneNumber, reason, userId);
          logger.warn(`🛑 [Bot Loop Defense] Standalone automated IVR/bot pattern detected from ${phoneNumber} ("${incomingMessage}"). Added to ignored numbers.`);
          return { isBotLoop: true, reason };
        }

        // Check against conversation history if available
        if (Array.isArray(history) && history.length > 0) {
          // Extract user turns from history
          const userTurns = history
            .filter(item => item.role === 'user')
            .map(item => {
              if (item.parts && Array.isArray(item.parts)) {
                return String(item.parts[0]?.text || '').trim().toLowerCase();
              }
              return String(item.message || '').trim().toLowerCase();
            })
            .filter(Boolean);

          // Check for 2+ consecutive identical user messages (Ping-Pong Echo Loop)
          if (userTurns.length >= 1) {
            const lastUserMsg = userTurns[userTurns.length - 1];
            if (lastUserMsg === currentMsg && currentMsg.length > 4) {
              const reason = 'Auto-blocked: Repetitive ping-pong loop detected (identical consecutive message)';
              await this.addIgnoredNumber(phoneNumber, reason, userId);
              logger.warn(`🛑 [Bot Loop Defense] Identical message loop detected for ${phoneNumber} ("${incomingMessage}"). Added to ignored numbers.`);
              return { isBotLoop: true, reason };
            }
          }

          // Conversational greeting / auto-responder loop indicators across 1+ turns
          const conversationalBotIndicators = [
            /thank you for (contacting|reaching out|messaging|calling)/i,
            /thanks for (contacting|reaching out|messaging|calling)/i,
            /we will get back to you/i,
            /we have received your message/i,
            /how can (we|i) (help|assist) you today\??/i,
            /i am (an automated|an ai|a virtual) assistant/i
          ];

          if (userTurns.length >= 1 && conversationalBotIndicators.some(p => p.test(currentMsg))) {
            const reason = 'Auto-blocked: Conversational auto-responder / greeting bot loop detected';
            await this.addIgnoredNumber(phoneNumber, reason, userId);
            logger.warn(`🛑 [Bot Loop Defense] Conversational auto-responder pattern detected from ${phoneNumber} ("${incomingMessage}"). Added to ignored numbers.`);
            return { isBotLoop: true, reason };
          }
        }
      }

      return { isBotLoop: false };
    } catch (err) {
      logger.error(`[Bot Loop Defense Error] ${err.message}`);
      return { isBotLoop: false };
    }
  }

  /**
   * Remove an ignored number for a specific user
   * @param {string} rawNumber 
   * @param {number|null} userId
   */
  async removeIgnoredNumber(rawNumber, userId = null) {
    const phoneNumber = normalizePhoneNumber(rawNumber);
    if (!phoneNumber) {
      throw new Error('Valid phone number is required.');
    }

    let result;
    if (userId) {
      result = await query(
        'DELETE FROM ignored_numbers WHERE phone_number = ? AND user_id = ?',
        [phoneNumber, userId]
      );
    } else {
      result = await query(
        'DELETE FROM ignored_numbers WHERE phone_number = ?',
        [phoneNumber]
      );
    }

    // Real-time broadcast removal to connected WebSocket dashboard clients (isolated to owner)
    try {
      const wsService = require('./websocket.service');
      wsService.broadcastToUser(userId, 'ignored_number_removed', {
        user_id: userId,
        phone_number: phoneNumber
      });
    } catch (wsErr) { }

    return {
      success: true,
      phoneNumber,
      affectedRows: result.affectedRows || 0
    };
  }

  /**
   * Get all ignored numbers for a user with optional search
   * @param {string} search 
   * @param {number|null} userId
   */
  async getIgnoredNumbers(search = '', userId = null) {
    let sql = 'SELECT id, user_id, phone_number, note, created_at FROM ignored_numbers WHERE 1=1';
    const params = [];

    if (userId) {
      sql += ' AND user_id = ?';
      params.push(userId);
    }

    if (search && search.trim() !== '') {
      const searchTerm = `%${search.trim()}%`;
      sql += ' AND (phone_number LIKE ? OR note LIKE ?)';
      params.push(searchTerm, searchTerm);
    }

    sql += ' ORDER BY created_at DESC';

    const rows = await query(sql, params);

    let countSql = 'SELECT COUNT(*) as total FROM ignored_numbers WHERE 1=1';
    const countParams = [];
    if (userId) {
      countSql += ' AND user_id = ?';
      countParams.push(userId);
    }
    const countRows = await query(countSql, countParams);
    const totalCount = countRows[0]?.total || 0;

    return {
      numbers: rows,
      total: totalCount
    };
  }

  /**
   * Check if a phone number exists in the ignored numbers list for a given session or user
   * @param {string} rawNumber 
   * @param {string|null} sessionId
   * @param {number|null} userId
   * @returns {Promise<boolean>}
   */
  async isNumberIgnored(rawNumber, sessionId = null, userId = null) {
    if (!rawNumber) return false;
    const phoneNumber = normalizePhoneNumber(rawNumber);
    if (!phoneNumber) return false;

    // Never ignore the session's own phone number!
    if (sessionId) {
      const ownPhone = await this.getPhoneNumberForSession(sessionId);
      if (ownPhone && (ownPhone === phoneNumber || (phoneNumber.length >= 10 && ownPhone.endsWith(phoneNumber.slice(-10))))) {
        return false;
      }
    }

    let targetUserId = userId;
    if (!targetUserId && sessionId) {
      targetUserId = await this.getUserIdForSession(sessionId);
    }

    // If targetUserId is resolved, check only records owned by this user
    if (targetUserId) {
      // 1. Direct exact match
      const rows = await query(
        'SELECT id FROM ignored_numbers WHERE user_id = ? AND phone_number = ? LIMIT 1',
        [targetUserId, phoneNumber]
      );
      if (rows.length > 0) return true;

      // 2. Flexible country code / suffix match (e.g. 919775181551 vs 9775181551)
      if (phoneNumber.length >= 10) {
        const tenDigits = phoneNumber.slice(-10);
        const fallbackRows = await query(
          'SELECT id FROM ignored_numbers WHERE user_id = ? AND (phone_number = ? OR phone_number LIKE CONCAT("%", ?) OR ? LIKE CONCAT("%", phone_number)) LIMIT 1',
          [targetUserId, tenDigits, tenDigits, tenDigits]
        );
        return fallbackRows.length > 0;
      }
      return false;
    }

    // Fallback if no user/session context: query globally
    const rows = await query(
      'SELECT id FROM ignored_numbers WHERE phone_number = ? LIMIT 1',
      [phoneNumber]
    );
    if (rows.length > 0) return true;

    if (phoneNumber.length >= 10) {
      const tenDigits = phoneNumber.slice(-10);
      const fallbackRows = await query(
        'SELECT id FROM ignored_numbers WHERE phone_number = ? OR phone_number LIKE CONCAT("%", ?) OR ? LIKE CONCAT("%", phone_number) LIMIT 1',
        [tenDigits, tenDigits, tenDigits]
      );
      return fallbackRows.length > 0;
    }

    return false;
  }
}

module.exports = new IgnoredNumberService();

