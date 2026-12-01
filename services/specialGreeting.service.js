/**
 * Special Day & Festival Day Greeting Service
 * Strict Indian Standard Time (Asia/Kolkata / IST +05:30)
 * Handles 1st-message-of-the-day special event greetings with optional banner photo
 */

const { query } = require('../config/database');
const { getKolkataDateTime, formatJid } = require('../utils/helpers');
const logger = require('../utils/logger');

class SpecialGreetingService {
  constructor() {
    this.schemaChecked = false;
    this.ensureSchema().catch(() => {});
  }

  /**
   * Auto-verify and migrate special_greetings schema
   */
  async ensureSchema() {
    if (this.schemaChecked) return;
    try {
      const cols = await query(`
        SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'special_greetings' AND COLUMN_NAME = 'post_to_status'
      `);
      if (!cols || cols.length === 0) {
        await query(`
          ALTER TABLE special_greetings 
          ADD COLUMN post_to_status TINYINT(1) NOT NULL DEFAULT 1 AFTER delay_minutes,
          ADD COLUMN status_posted_date VARCHAR(10) NULL AFTER post_to_status
        `);
        logger.info('[SpecialGreetingService] Auto-added post_to_status & status_posted_date columns.');
      }
      this.schemaChecked = true;
    } catch (e) {
      logger.warn(`[SpecialGreetingService ensureSchema notice]: ${e.message}`);
    }
  }

  /**
   * Get Current Indian Standard Time (Asia/Kolkata) Date string: YYYY-MM-DD
   * @returns {string} e.g. "2026-08-20"
   */
  getTodayKolkataDate() {
    const kolkataStr = getKolkataDateTime(); // e.g. "2026-08-20 11:23:45"
    return kolkataStr ? kolkataStr.split(' ')[0] : new Date().toISOString().split('T')[0];
  }

  /**
   * Daily status scheduler (runs at 9:00 AM IST or on check)
   * Finds active greetings for today's IST date where post_to_status = 1, has media_url, and status_posted_date != todayIST
   */
  async checkAndPostDailyStatus(baileysService) {
    if (!baileysService) return false;
    const todayIST = this.getTodayKolkataDate();

    try {
      await this.ensureSchema();

      const greetings = await query(
        `SELECT id, session_id, user_id, title, message_text, media_url, post_to_status, status_posted_date 
         FROM special_greetings 
         WHERE target_date = ? 
           AND status = 'ACTIVE' 
           AND post_to_status = 1 
           AND media_url IS NOT NULL 
           AND (status_posted_date IS NULL OR status_posted_date != ?)`,
        [todayIST, todayIST]
      );

      if (!greetings || greetings.length === 0) return false;

      let postedAny = false;
      for (const greeting of greetings) {
        let sessionsToPost = [];
        if (greeting.session_id && greeting.session_id !== 'all') {
          sessionsToPost.push(greeting.session_id);
        } else {
          // Scope to connected sessions belonging only to the greeting's user_id
          const userSessions = await query(
            'SELECT session_id FROM sessions WHERE user_id = ? AND status = ?',
            [greeting.user_id, 'CONNECTED']
          );
          const userSessionIds = new Set((userSessions || []).map(s => s.session_id));
          const allActive = baileysService.getAllSessions().filter(s => s.status === 'CONNECTED');
          sessionsToPost = allActive
            .filter(s => userSessionIds.has(s.sessionId))
            .map(s => s.sessionId);
        }

        for (const sId of sessionsToPost) {
          try {
            await baileysService.postImageStatus(sId, greeting.media_url, greeting.message_text || '');
            postedAny = true;
            logger.info(`✓ [Special Greeting Status] Auto-posted banner for "${greeting.title}" on session ${sId} (Date: ${todayIST} IST)`);
          } catch (postErr) {
            logger.error(`[Special Greeting Status] Failed posting banner for session ${sId}: ${postErr.message}`);
          }
        }

        await query('UPDATE special_greetings SET status_posted_date = ? WHERE id = ?', [todayIST, greeting.id]);
      }

      return postedAny;
    } catch (err) {
      logger.error(`[Special Greeting Status] checkAndPostDailyStatus error: ${err.message}`);
      return false;
    }
  }

  /**
   * Manual 1-click trigger to post a specific greeting banner to WhatsApp Status
   */
  async postSingleGreetingToStatus(greetingId, baileysService, overrideSessionId = null, targetContacts = []) {
    if (!baileysService) throw new Error('Baileys service not ready.');
    await this.ensureSchema();

    const rows = await query('SELECT * FROM special_greetings WHERE id = ? LIMIT 1', [greetingId]);
    if (!rows || rows.length === 0) {
      throw new Error('Greeting event not found.');
    }
    const greeting = rows[0];
    if (!greeting.media_url) {
      throw new Error('This greeting event does not have a photo banner attached. Please upload a photo banner first.');
    }

    let sessionsToPost = [];
    if (overrideSessionId && overrideSessionId !== 'all') {
      sessionsToPost.push(overrideSessionId);
    } else if (greeting.session_id && greeting.session_id !== 'all') {
      sessionsToPost.push(greeting.session_id);
    } else {
      // Scope to connected sessions belonging only to the greeting's user_id
      const userSessions = await query(
        'SELECT session_id FROM sessions WHERE user_id = ? AND status = ?',
        [greeting.user_id, 'CONNECTED']
      );
      const userSessionIds = new Set((userSessions || []).map(s => s.session_id));
      const allActive = baileysService.getAllSessions().filter(s => s.status === 'CONNECTED');
      sessionsToPost = allActive
        .filter(s => userSessionIds.has(s.sessionId))
        .map(s => s.sessionId);
    }

    if (sessionsToPost.length === 0) {
      throw new Error('No active connected WhatsApp sessions found for your account. Please connect your WhatsApp in Sessions.');
    }

    let successCount = 0;
    const errors = [];

    for (const sId of sessionsToPost) {
      try {
        await baileysService.postImageStatus(sId, greeting.media_url, greeting.message_text || '', targetContacts);
        successCount++;
        logger.info(`✓ [Manual Status Post] Posted "${greeting.title}" to session ${sId} (Audience: ${targetContacts.length} contacts)`);
      } catch (err) {
        logger.error(`[Manual Status Post] Failed for session ${sId}: ${err.message}`);
        errors.push(`${sId}: ${err.message}`);
      }
    }

    if (successCount === 0) {
      throw new Error(`Failed to post status: ${errors.join(', ')}`);
    }

    const todayIST = this.getTodayKolkataDate();
    await query('UPDATE special_greetings SET status_posted_date = ? WHERE id = ?', [todayIST, greeting.id]);

    return {
      success: true,
      sessionsCount: sessionsToPost.length,
      successCount,
      errors
    };
  }

  /**
   * Check if today has an active greeting, and send it if not delivered yet today to this contact
   * @param {any} baileysService - Instance of BaileysService
   * @param {string} sessionId - WhatsApp session ID
   * @param {string} targetNumber - Clean customer phone number
   * @param {string} primaryJid - Primary JID to send message to
   * @param {string} [fallbackJid] - Fallback JID if needed
   * @returns {Promise<boolean>} True if a greeting was sent, false otherwise
   */
  async checkAndSendGreeting(baileysService, sessionId, targetNumber, primaryJid, fallbackJid = null) {
    if (!targetNumber || !sessionId) return false;
    const cleanPhone = String(targetNumber).replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 10) return false;

    const todayIST = this.getTodayKolkataDate();

    try {
      // Resolve tenant user_id who owns this WhatsApp session
      const sessionRows = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      const sessionUserId = sessionRows.length > 0 ? sessionRows[0].user_id : 1;

      // 1. Fetch ALL active greetings for today's IST date matching this specific session OR tenant's all-sessions
      const greetings = await query(
        `SELECT id, session_id, user_id, title, target_date, message_text, media_url, COALESCE(delay_minutes, 0) AS delay_minutes, status 
         FROM special_greetings 
         WHERE target_date = ? AND status = 'ACTIVE' 
           AND (session_id = ? OR (session_id = 'all' AND user_id = ?))
         ORDER BY (session_id = ?) DESC, delay_minutes ASC, id ASC`,
        [todayIST, sessionId, sessionUserId, sessionId]
      );

      if (!greetings || greetings.length === 0) return false;

      let anyImmediateSent = false;
      const queueService = require('./queue.service');
      const destinationJid = primaryJid || formatJid(cleanPhone);

      for (const greeting of greetings) {
        // 2. Check if this customer already received or queued this greeting today on THIS specific session
        const logs = await query(
          `SELECT id FROM special_greeting_logs 
           WHERE greeting_id = ? AND session_id = ? AND phone_number = ? AND sent_date = ? LIMIT 1`,
          [greeting.id, sessionId, cleanPhone, todayIST]
        );

        if (logs && logs.length > 0) {
          continue; // Already processed today
        }

        // 3. Mark delivery in DB first to prevent double-send / double-queue race conditions
        await query(
          `INSERT IGNORE INTO special_greeting_logs (greeting_id, session_id, phone_number, sent_date, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [greeting.id, sessionId, cleanPhone, todayIST, getKolkataDateTime()]
        );

        const delayMins = parseInt(greeting.delay_minutes || 0, 10);

        if (delayMins > 0) {
          // Delayed Delivery: Schedule via MySQL Queue (Kolkata IST Datetime)
          const scheduledTime = getKolkataDateTime(new Date(Date.now() + delayMins * 60 * 1000));
          logger.info(`[Special Greeting] Queuing delayed (${delayMins} mins) greeting "${greeting.title}" to ${cleanPhone} on Session ${sessionId} for ${scheduledTime}...`);

          if (greeting.media_url) {
            await queueService.enqueue(
              sessionId,
              'send_media',
              {
                to: cleanPhone,
                type: 'image',
                mediaUrl: greeting.media_url,
                caption: greeting.message_text || ''
              },
              2, // High priority
              scheduledTime
            );
          } else if (greeting.message_text) {
            await queueService.enqueue(
              sessionId,
              'send_text',
              {
                to: cleanPhone,
                text: greeting.message_text
              },
              2, // High priority
              scheduledTime
            );
          }
        } else {
          // Immediate Delivery: Send right now
          logger.info(`[Special Greeting] Sending instant 1st-message greeting "${greeting.title}" to ${cleanPhone} on Session ${sessionId} (Date: ${todayIST} IST)...`);

          if (greeting.media_url) {
            await baileysService.sendMediaMessage(
              sessionId,
              destinationJid,
              'image',
              greeting.media_url,
              greeting.message_text || ''
            );
          } else if (greeting.message_text) {
            await baileysService.sendTextMessage(
              sessionId,
              destinationJid,
              greeting.message_text
            );
          }

          // Record greeting into chat_memory
          try {
            const memoryService = require('./memoryService');
            const recordedText = (greeting.message_text && greeting.message_text.trim())
              ? `[Special Event Greeting: "${greeting.title}"]\n${greeting.message_text.trim()}`
              : `[Special Event Greeting: "${greeting.title}"] 📷 (Sent Photo Banner)`;
            await memoryService.addMessage(sessionId, cleanPhone, 'model', recordedText);
          } catch (mErr) { }

          anyImmediateSent = true;
          await new Promise(r => setTimeout(r, 1200));
        }
      }

      return anyImmediateSent;
    } catch (err) {
      logger.error(`[Special Greeting] Error in checkAndSendGreeting: ${err.message}`);
      return false;
    }
  }

  /**
   * List all configured special greetings (Multi-tenant isolated per user)
   */
  async listGreetings(userId = null, userRole = 'user') {
    const todayIST = this.getTodayKolkataDate();
    let sql = `
      SELECT g.*, COUNT(l.id) AS total_sent_today
      FROM special_greetings g
      LEFT JOIN special_greeting_logs l ON l.greeting_id = g.id AND l.sent_date = ?
    `;
    const params = [todayIST];
    if (userId && userRole !== 'admin') {
      sql += ` WHERE g.user_id = ? `;
      params.push(userId);
    }
    sql += ` GROUP BY g.id ORDER BY g.target_date DESC, g.delay_minutes ASC, g.id DESC `;
    return await query(sql, params);
  }

  /**
   * Create or Update a Special Greeting
   */
  async saveGreeting({ id, userId = 1, sessionId = 'all', title, targetDate, messageText, mediaUrl = null, delayMinutes = 0, postToStatus = 1, status = 'ACTIVE' }) {
    await this.ensureSchema();
    const textVal = (messageText !== undefined && messageText !== null) ? String(messageText).trim() : '';
    const delayVal = parseInt(delayMinutes || 0, 10);
    const postStatusVal = (postToStatus === false || postToStatus === 0 || postToStatus === '0' || postToStatus === 'false') ? 0 : 1;
    if (!title || !targetDate || (!textVal && !mediaUrl)) {
      throw new Error('Title, Target Date, and either Message Text or Poster Photo are required.');
    }

    if (id) {
      // If mediaUrl is null, keep the existing mediaUrl if no new media was uploaded
      let finalMediaUrl = mediaUrl;
      if (mediaUrl === undefined || mediaUrl === null) {
        const existing = await query('SELECT media_url FROM special_greetings WHERE id = ? LIMIT 1', [id]);
        if (existing.length > 0 && existing[0].media_url) {
          finalMediaUrl = existing[0].media_url;
        }
      }

      await query(
        `UPDATE special_greetings 
         SET session_id = ?, title = ?, target_date = ?, message_text = ?, media_url = ?, delay_minutes = ?, post_to_status = ?, status = ?
         WHERE id = ?`,
        [sessionId || 'all', title, targetDate, textVal, finalMediaUrl, delayVal, postStatusVal, status, id]
      );
      return { id, title, targetDate, messageText: textVal, mediaUrl: finalMediaUrl, delayMinutes: delayVal, postToStatus: postStatusVal, status };
    } else {
      const res = await query(
        `INSERT INTO special_greetings (user_id, session_id, title, target_date, message_text, media_url, delay_minutes, post_to_status, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, sessionId || 'all', title, targetDate, textVal, mediaUrl, delayVal, postStatusVal, status]
      );
      return { id: res.insertId, title, targetDate, messageText: textVal, mediaUrl, delayMinutes: delayVal, postToStatus: postStatusVal, status };
    }
  }

  /**
   * Toggle Greeting Active / Inactive status
   */
  async toggleStatus(id, status) {
    await query('UPDATE special_greetings SET status = ? WHERE id = ?', [status, id]);
    return { id, status };
  }

  /**
   * Delete a Greeting
   */
  async deleteGreeting(id) {
    await query('DELETE FROM special_greeting_logs WHERE greeting_id = ?', [id]);
    await query('DELETE FROM special_greetings WHERE id = ?', [id]);
    return { success: true };
  }
}

module.exports = new SpecialGreetingService();
