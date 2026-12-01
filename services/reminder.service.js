/**
 * AI-Powered WhatsApp Smart Reminder & Task Scheduler Engine
 * Features: Natural Language Schedule Ingestion, Persistent MySQL Storage,
 * Background Precision Ticker (15s), Recurring Rules (Daily/Weekly/Monthly),
 * Snooze Management & Dual Voice/Text Alarm Delivery.
 */

const { query } = require('../config/database');
const logger = require('../utils/logger');

class ReminderService {
  constructor() {
    this.tickerInterval = null;
    this.isProcessing = false;
    this.schemaChecked = false;
    this.ensureSchema().catch(() => { });
  }

  /**
   * Auto-create reminders table if not exists with user isolation support
   */
  async ensureSchema() {
    if (this.schemaChecked) return;
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS reminders (
          id BIGINT(20) NOT NULL AUTO_INCREMENT,
          session_id VARCHAR(64) NOT NULL,
          user_id INT(11) DEFAULT NULL,
          user_jid VARCHAR(128) NOT NULL,
          phone_number VARCHAR(64) DEFAULT NULL,
          task_text TEXT NOT NULL,
          remind_at DATETIME NOT NULL,
          remind_at_ms BIGINT(20) NOT NULL,
          is_recurring TINYINT(1) NOT NULL DEFAULT 0,
          recurrence_pattern VARCHAR(50) DEFAULT NULL,
          status ENUM('pending','triggered','snoozed','completed','cancelled') NOT NULL DEFAULT 'pending',
          delivery_mode ENUM('text','voice_note') NOT NULL DEFAULT 'text',
          triggered_at DATETIME DEFAULT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY idx_status_remind_at (status, remind_at_ms),
          KEY idx_user_jid (user_jid),
          KEY idx_user_id (user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // Ensure user_id column exists if table was already created earlier
      const cols = await query("SHOW COLUMNS FROM reminders LIKE 'user_id'");
      if (!cols || cols.length === 0) {
        await query("ALTER TABLE reminders ADD COLUMN user_id INT(11) DEFAULT NULL AFTER session_id");
        await query("ALTER TABLE reminders ADD INDEX idx_user_id (user_id)").catch(() => {});
      }

      // Backfill user_id from sessions table where possible
      await query(`
        UPDATE reminders r
        INNER JOIN sessions s ON r.session_id = s.session_id
        SET r.user_id = s.user_id
        WHERE r.user_id IS NULL
      `).catch(() => {});

      // Fallback for default sessions: assign to primary user ID 1
      await query(`
        UPDATE reminders
        SET user_id = 1
        WHERE user_id IS NULL
      `).catch(() => {});

      // Sanitize any existing rows with literal 'undefined' string or empty session_id
      await query(`
        UPDATE reminders 
        SET session_id = 'default' 
        WHERE session_id = 'undefined' OR session_id = '' OR session_id IS NULL
      `).catch(() => {});

      this.schemaChecked = true;
      logger.info('✓ [ReminderService] Reminders database schema verified with user isolation.');
    } catch (e) {
      logger.warn(`[ReminderService ensureSchema notice]: ${e.message}`);
    }
  }

  /**
   * Helper word-to-number parser for Bengali, Banglish, Hindi & English
   * @param {string|number} val 
   * @returns {number|null}
   */
  parseNumericWord(val) {
    if (val === null || val === undefined) return null;
    let s = String(val).trim().toLowerCase();
    const bengaliToAsciiMap = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    s = s.replace(/[০-৯]/g, d => bengaliToAsciiMap[d] || d);
    if (/^\d+$/.test(s)) return parseInt(s, 10);

    const wordToNumber = {
      // Bengali Number Words
      'এক': 1, 'দুই': 2, 'দু': 2, 'দুটো': 2, 'দুটোয়': 2, 'দুটোর': 2, 'তিন': 3, 'তিনটে': 3, 'তিনটেয়': 3, 'তিনটের': 3,
      'চার': 4, 'চারটে': 4, 'চারটেয়': 4, 'চারটের': 4, 'পাঁচ': 5, 'পাঁচটা': 5, 'ছয়': 6, 'ছ': 6, 'ছটা': 6,
      'সাত': 7, 'সাতটা': 7, 'আট': 8, 'আটটা': 8, 'নয়': 9, 'নটা': 9, 'দশ': 10, 'দশটা': 10,
      'এগারো': 11, 'এগারোটা': 11, 'বারো': 12, 'বারোটা': 12, 'তেরো': 13, 'চোদ্দ': 14, 'চৌদ্দ': 14, 'পনেরো': 15, 'পনের': 15, 'ষোলো': 16, 'সতেরো': 17, 'আঠারো': 18,
      'উনিশ': 19, 'কুড়ি': 20, 'বিশ': 20, 'একুশ': 21, 'বাইশ': 22, 'তেইশ': 23, 'চব্বিশ': 24, 'পঁচিশ': 25, 'ছাব্বিশ': 26, 'সাতাইশ': 27,
      'আটাশ': 28, 'ঊনত্রিশ': 29, 'ত্রিশ': 30, 'তিরিশ': 30, 'একচল্লিশ': 41, 'চল্লিশ': 40, 'পঞ্চাশ': 50, 'ষাট': 60,
      // Banglish / Romanized Words
      'ek': 1, 'dui': 2, 'du': 2, 'duto': 2, 'tin': 3, 'tinte': 3, 'char': 4, 'chaar': 4, 'charte': 4, 'panch': 5, 'paanch': 5, 'chhoy': 6, 'choy': 6,
      'saat': 7, 'aath': 8, 'aat': 8, 'noy': 9, 'dos': 10, 'das': 10, 'egaro': 11, 'baro': 12, 'tero': 13, 'choddo': 14,
      'ponero': 15, 'pondro': 15, 'solo': 16, 'sotero': 17, 'atharo': 18, 'unish': 19, 'kuri': 20, 'bish': 20, 'pochish': 25,
      'tirish': 30, 'trish': 30, 'chollish': 40, 'ponchash': 50, 'shaat': 60,
      // Hindi / Urdu / Regional Words
      'do': 2, 'teen': 3, 'che': 6, 'nau': 9, 'pandrah': 15, 'bees': 20, 'pachees': 25, 'tees': 30, 'chalis': 40, 'pachas': 50, 'saatth': 60,
      // English Words
      'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
      'fifteen': 15, 'twenty': 20, 'thirty': 30, 'forty': 40, 'fifty': 50
    };

    if (wordToNumber[s] !== undefined) return wordToNumber[s];
    return null;
  }

  /**
   * Parse target time string into Date object and timestamp ms (interprets as Asia/Kolkata)
   * Robust support for ISO, MySQL DATETIME, relative offsets (+2m, 2 minutes, ২ মিনিট পর) & natural language.
   * @param {string|number|Date} timeInput 
   * @param {Date} referenceDate
   * @returns {{ date: Date, timestampMs: number, formattedIST: string }|null}
   */
  parseTargetTime(timeInput, referenceDate = new Date()) {
    try {
      if (!timeInput) return null;
      let targetDate = null;
      const now = (referenceDate instanceof Date && !isNaN(referenceDate.getTime())) ? referenceDate : new Date();

      if (timeInput instanceof Date) {
        targetDate = timeInput;
      } else if (typeof timeInput === 'number') {
        targetDate = new Date(timeInput);
      } else if (typeof timeInput === 'string') {
        let cleanStr = timeInput.trim();

        // Sanitize edge-case where hour 24 is generated at midnight (e.g. 2026-09-12 24:08:00 -> 2026-09-12 00:08:00)
        cleanStr = cleanStr.replace(/([ T])24:(\d{2})(:?\d{2})?/, '$100:$2$3');

        // Convert Bengali script numerals (০-৯) to standard ASCII digits (0-9)
        const bengaliToAsciiMap = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
        cleanStr = cleanStr.replace(/[০-৯]/g, d => bengaliToAsciiMap[d] || d);

        // Check if string is in standard "YYYY-MM-DD HH:mm:ss" or ISO format
        if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?/.test(cleanStr)) {
          const formatted = cleanStr.replace(' ', 'T');
          const withTz = formatted.includes('+') || formatted.includes('Z') ? formatted : `${formatted}+05:30`;
          const d = new Date(withTz);
          if (!isNaN(d.getTime())) targetDate = d;
        } else {
          const d = new Date(cleanStr);
          if (!isNaN(d.getTime())) {
            targetDate = d;
          }
        }

        // Relative minute patterns (e.g. "2 minutes", "2 mins", "2 min", "2m", "২ মিনিট", "in 2 minutes", "+2m")
        if (!targetDate || isNaN(targetDate.getTime())) {
          const minMatch = cleanStr.match(/(?:in|\+)?\s*(\d+|[a-zA-Z\u0980-\u09FF]+)\s*(?:মিনিটের|মিনিট|মিন|minutes|minute|minits|minit|mins|min|m)\b/iu);
          if (minMatch) {
            const num = this.parseNumericWord(minMatch[1]);
            if (num && num > 0) {
              targetDate = new Date(now.getTime() + num * 60 * 1000);
            }
          }
        }

        // Relative hour patterns (e.g. "1 hour", "2 hrs", "১ ঘণ্টা", "in 1 hr", "+1h")
        if (!targetDate || isNaN(targetDate.getTime())) {
          const hrMatch = cleanStr.match(/(?:in|\+)?\s*(\d+|[a-zA-Z\u0980-\u09FF]+)\s*(?:ঘণ্টার|ঘণ্টা|ঘন্টার|ঘন্টা|hours|hour|ghonton|ghante|ghanta|hrs|hr|h)\b/iu);
          if (hrMatch) {
            const num = this.parseNumericWord(hrMatch[1]);
            if (num && num > 0) {
              targetDate = new Date(now.getTime() + num * 60 * 60 * 1000);
            }
          }
        }

        // Relative seconds patterns (e.g. "30 seconds", "45 secs", "৩০ সেকেন্ড")
        if (!targetDate || isNaN(targetDate.getTime())) {
          const secMatch = cleanStr.match(/(?:in|\+)?\s*(\d+|[a-zA-Z\u0980-\u09FF]+)\s*(?:সেকেন্ডের|সেকেন্ড|seconds|second|secs|sec|s)\b/iu);
          if (secMatch) {
            const num = this.parseNumericWord(secMatch[1]);
            if (num && num > 0) {
              targetDate = new Date(now.getTime() + num * 1000);
            }
          }
        }

        // Fractional offsets (আধ ঘণ্টা, দেড় ঘণ্টা)
        if (!targetDate || isNaN(targetDate.getTime())) {
          if (/(আধ\s*ঘণ্টা|আধা\s*ঘণ্টা|আধ\s*ঘন্টা|আধা\s*ঘন্টা|aadha\s*ghanta|adha\s*ghanta|half\s*an\s*hour)/iu.test(cleanStr)) {
            targetDate = new Date(now.getTime() + 30 * 60 * 1000);
          } else if (/(দেড়\s*ঘণ্টা|দেড়\s*ঘণ্টা|দেড়\s*ঘন্টা|দেড়\s*ঘন্টা|dedh\s*ghanta|der\s*ghanta|one\s*and\s*half\s*hours?)/iu.test(cleanStr)) {
            targetDate = new Date(now.getTime() + 90 * 60 * 1000);
          }
        }

        // Fallback: Use extractReminderFromPrompt with synthetic reminder prefix
        if (!targetDate || isNaN(targetDate.getTime())) {
          const ext = this.extractReminderFromPrompt(`রিমাইন্ডার ${cleanStr}`, now);
          if (ext && ext.targetDate && !isNaN(ext.targetDate.getTime())) {
            targetDate = ext.targetDate;
          }
        }
      }

      if (!targetDate || isNaN(targetDate.getTime())) {
        return null;
      }

      const timestampMs = targetDate.getTime();
      const formattedIST = targetDate.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'full',
        timeStyle: 'short'
      });

      return { date: targetDate, timestampMs, formattedIST };
    } catch (e) {
      return null;
    }
  }

  /**
   * Format any Date object to exact MySQL DATETIME string in Asia/Kolkata timezone (YYYY-MM-DD HH:mm:ss)
   * Strictly enforces 00-23 hour format (hourCycle: 'h23') to prevent MySQL '24:xx:xx' rejection.
   * @param {Date} dateObj 
   * @returns {string}
   */
  formatDateToISTSql(dateObj) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    let formatted = formatter.format(dateObj).replace(',', '').trim();
    // Safety guard: ensure hour 24 is never passed to MySQL (valid range is 00-23)
    return formatted.replace(/(\s+)24:/, '$100:');
  }

  /**
   * Create a new reminder in Database with User Ownership
   */
  async createReminder({
    sessionId,
    userJid,
    phoneNumber = null,
    taskText,
    targetTime,
    isRecurring = false,
    recurrencePattern = null,
    deliveryMode = 'text',
    userId = null
  }) {
    await this.ensureSchema();

    // Resolve owner user_id from session or default
    let resolvedUserId = userId ? parseInt(userId, 10) : null;
    let resolvedSessionId = (sessionId && sessionId !== 'undefined' && sessionId !== 'null') ? sessionId : null;

    if (!resolvedSessionId || resolvedSessionId === 'default') {
      try {
        if (resolvedUserId) {
          const userSessions = await query("SELECT session_id FROM sessions WHERE user_id = ? AND status = 'CONNECTED' LIMIT 1", [resolvedUserId]);
          if (userSessions && userSessions.length > 0 && userSessions[0].session_id) {
            resolvedSessionId = userSessions[0].session_id;
          }
        }
        if (!resolvedSessionId || resolvedSessionId === 'default') {
          const baileysService = require('./baileys.service');
          const activeSessions = baileysService.getAllSessions();
          const connected = activeSessions.find(s => s.status === 'CONNECTED');
          if (connected && connected.sessionId) {
            resolvedSessionId = connected.sessionId;
          } else if (activeSessions.length > 0 && activeSessions[0].sessionId) {
            resolvedSessionId = activeSessions[0].sessionId;
          }
        }
      } catch (e) {}
    }

    if (!resolvedSessionId || resolvedSessionId === 'undefined') {
      resolvedSessionId = 'default';
    }

    if (!resolvedUserId && resolvedSessionId && resolvedSessionId !== 'default') {
      try {
        const sessRows = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [resolvedSessionId]);
        if (sessRows && sessRows.length > 0 && sessRows[0]?.user_id) {
          resolvedUserId = sessRows[0].user_id;
        }
      } catch (e) {}
    }
    if (!resolvedUserId) {
      resolvedUserId = 1;
    }

    // Check owner subscription & status (non-admin)
    if (resolvedUserId && resolvedUserId !== 1) {
      try {
        const [u] = await query('SELECT role, status, subscription_plan, subscription_ends_at, trial_ends_at FROM users WHERE id = ? LIMIT 1', [resolvedUserId]);
        if (u && u.role !== 'admin') {
          const { checkUserSubscriptionAndStatus } = require('../utils/helpers');
          const check = checkUserSubscriptionAndStatus(u);
          if (!check.isValid) {
            throw new Error(`Cannot schedule reminder: ${check.reason}. Please renew your subscription.`);
          }
        }
      } catch (checkErr) {
        if (checkErr.message.includes('Cannot schedule reminder')) throw checkErr;
      }
    }

    const parsed = this.parseTargetTime(targetTime);
    if (!parsed) {
      throw new Error(`Invalid target time: ${targetTime}`);
    }

    const remindAtSql = this.formatDateToISTSql(parsed.date);

    const sql = `
      INSERT INTO reminders (session_id, user_id, user_jid, phone_number, task_text, remind_at, remind_at_ms, is_recurring, recurrence_pattern, status, delivery_mode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `;

    const res = await query(sql, [
      resolvedSessionId,
      resolvedUserId,
      userJid,
      phoneNumber,
      taskText,
      remindAtSql,
      parsed.timestampMs,
      isRecurring ? 1 : 0,
      recurrencePattern || null,
      deliveryMode === 'voice_note' ? 'voice_note' : 'text'
    ]);

    logger.info(`✓ [Reminder Created] ID: ${res.insertId} | User: ${userJid} (UserID: ${resolvedUserId}) | Task: "${taskText}" | RemindAt: ${parsed.formattedIST}`);

    return {
      id: res.insertId,
      userId: resolvedUserId,
      taskText,
      remindAtMs: parsed.timestampMs,
      formattedIST: parsed.formattedIST,
      isRecurring: Boolean(isRecurring),
      recurrencePattern
    };
  }

  /**
   * List all pending reminders for a specific user
   */
  async listUserReminders(userJid) {
    await this.ensureSchema();
    try {
      const rows = await query(`
        SELECT id, task_text, remind_at_ms, is_recurring, recurrence_pattern, delivery_mode
        FROM reminders
        WHERE user_jid = ? AND status = 'pending' AND remind_at_ms > ?
        ORDER BY remind_at_ms ASC
        LIMIT 10
      `, [userJid, Date.now() - 60000]);

      return rows.map(r => {
        const d = new Date(Number(r.remind_at_ms));
        const formatted = d.toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'medium',
          timeStyle: 'short'
        });
        return {
          id: r.id,
          taskText: r.task_text,
          formattedIST: formatted,
          isRecurring: Boolean(r.is_recurring),
          recurrencePattern: r.recurrence_pattern
        };
      });
    } catch (e) {
      logger.warn(`[ReminderService listUserReminders Error]: ${e.message}`);
      return [];
    }
  }

  /**
   * Cancel reminder by ID or keyword
   */
  async cancelReminder(userJid, identifier = null) {
    await this.ensureSchema();
    try {
      let rows;
      if (identifier && !isNaN(Number(identifier))) {
        rows = await query(
          `UPDATE reminders SET status = 'cancelled' WHERE user_jid = ? AND id = ? AND status = 'pending'`,
          [userJid, Number(identifier)]
        );
      } else if (identifier && typeof identifier === 'string' && identifier.trim().length > 1) {
        rows = await query(
          `UPDATE reminders SET status = 'cancelled' WHERE user_jid = ? AND task_text LIKE ? AND status = 'pending'`,
          [userJid, `%${identifier.trim()}%`]
        );
      } else {
        // Cancel the next upcoming reminder
        rows = await query(`
          UPDATE reminders 
          SET status = 'cancelled' 
          WHERE user_jid = ? AND status = 'pending' 
          ORDER BY remind_at_ms ASC 
          LIMIT 1
        `, [userJid]);
      }
      return rows.affectedRows > 0;
    } catch (e) {
      return false;
    }
  }

  /**
   * Snooze user's most recent reminder by X minutes (or by ID)
   */
  async snoozeReminder(userJid, minutes = 10, reminderId = null) {
    await this.ensureSchema();
    try {
      const mins = Math.max(1, Math.min(1440, Number(minutes) || 10));
      const snoozeMs = mins * 60 * 1000;
      const newTimeMs = Date.now() + snoozeMs;
      const newDate = new Date(newTimeMs);
      const newDateSql = this.formatDateToISTSql(newDate);

      let res;
      if (reminderId) {
        res = await query(`
          UPDATE reminders
          SET remind_at = ?, remind_at_ms = ?, status = 'pending'
          WHERE id = ?
        `, [newDateSql, newTimeMs, reminderId]);
      } else {
        res = await query(`
          UPDATE reminders
          SET remind_at = ?, remind_at_ms = ?, status = 'pending'
          WHERE user_jid = ? AND status IN ('triggered', 'pending')
          ORDER BY updated_at DESC
          LIMIT 1
        `, [newDateSql, newTimeMs, userJid]);
      }

      return res.affectedRows > 0 ? mins : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Get all reminders with stats & search for UI Dashboard (Strict User vs Admin Isolation)
   */
  async getAllReminders({ status = null, search = null, limit = 50, offset = 0, userId = null, isAdmin = true } = {}) {
    await this.ensureSchema();
    try {
      let whereClauses = [];
      let params = [];

      // 1. Strict Isolation: If non-admin user, only fetch reminders owned by this user
      if (!isAdmin && userId) {
        whereClauses.push('(r.user_id = ? OR s.user_id = ?)');
        params.push(userId, userId);
      }

      if (status && status !== 'all') {
        whereClauses.push('r.status = ?');
        params.push(status);
      }

      if (search && search.trim()) {
        whereClauses.push('(r.task_text LIKE ? OR r.phone_number LIKE ? OR r.user_jid LIKE ?)');
        const term = `%${search.trim()}%`;
        params.push(term, term, term);
      }

      const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

      // Get stats (Strictly isolated if non-admin)
      let statsSql = `
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN r.status = 'pending' THEN 1 ELSE 0 END) as pending,
          SUM(CASE WHEN r.status = 'triggered' THEN 1 ELSE 0 END) as triggered,
          SUM(CASE WHEN r.status = 'completed' THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN r.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
          SUM(CASE WHEN r.is_recurring = 1 THEN 1 ELSE 0 END) as recurring
        FROM reminders r
        LEFT JOIN sessions s ON r.session_id = s.session_id
      `;
      let statsParams = [];
      if (!isAdmin && userId) {
        statsSql += ` WHERE (r.user_id = ? OR s.user_id = ?)`;
        statsParams.push(userId, userId);
      }
      const statsRows = await query(statsSql, statsParams);

      const stats = {
        total: Number(statsRows[0]?.total || 0),
        pending: Number(statsRows[0]?.pending || 0),
        triggered: Number(statsRows[0]?.triggered || 0),
        completed: Number(statsRows[0]?.completed || 0),
        cancelled: Number(statsRows[0]?.cancelled || 0),
        recurring: Number(statsRows[0]?.recurring || 0)
      };

      const limitNum = Math.max(1, parseInt(limit, 10) || 50);
      const offsetNum = Math.max(0, parseInt(offset, 10) || 0);

      // Get list rows with Owner details (for admin) and session details
      const listSql = `
        SELECT 
          r.id, r.session_id, r.user_id, r.user_jid, r.phone_number, r.task_text, 
          r.remind_at, r.remind_at_ms, r.is_recurring, r.recurrence_pattern, 
          r.status, r.delivery_mode, r.triggered_at, r.created_at, r.updated_at,
          u.username AS owner_username, u.email AS owner_email,
          s.name AS session_name
        FROM reminders r
        LEFT JOIN users u ON r.user_id = u.id
        LEFT JOIN sessions s ON r.session_id = s.session_id
        ${whereSql}
        ORDER BY 
          CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END,
          CASE WHEN r.status = 'pending' THEN r.remind_at_ms END ASC,
          r.remind_at_ms DESC,
          r.id DESC
        LIMIT ${limitNum} OFFSET ${offsetNum}
      `;

      const rows = await query(listSql, params);

      const now = Date.now();
      const formattedList = rows.map(r => {
        const targetMs = Number(r.remind_at_ms);
        const diffMs = targetMs - now;
        const isPast = diffMs < 0;
        const absDiffSec = Math.floor(Math.abs(diffMs) / 1000);

        let countdown = '';
        if (r.status === 'pending') {
          if (isPast) {
            countdown = 'Overdue';
          } else if (absDiffSec < 60) {
            countdown = `in ${absDiffSec}s`;
          } else if (absDiffSec < 3600) {
            countdown = `in ${Math.floor(absDiffSec / 60)}m`;
          } else if (absDiffSec < 86400) {
            countdown = `in ${Math.floor(absDiffSec / 3600)}h ${Math.floor((absDiffSec % 3600) / 60)}m`;
          } else {
            countdown = `in ${Math.floor(absDiffSec / 86400)}d`;
          }
        }

        const dateObj = (!isNaN(targetMs) && targetMs > 0) ? new Date(targetMs) : (r.remind_at ? new Date(r.remind_at) : new Date());
        let formattedIST = 'N/A';
        try {
          formattedIST = dateObj.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            dateStyle: 'medium',
            timeStyle: 'short'
          });
        } catch (dErr) {
          formattedIST = String(r.remind_at || '');
        }

        const validSessionId = (!r.session_id || r.session_id === 'undefined' || r.session_id === 'default') ? 'default' : r.session_id;
        const { formatDisplayPhone } = require('../utils/helpers');
        const display_phone = formatDisplayPhone(r.phone_number || r.user_jid);

        return {
          ...r,
          session_id: validSessionId,
          display_phone,
          formattedIST,
          countdown,
          isPast: isPast && r.status === 'pending',
          owner_username: r.owner_username || null,
          owner_email: r.owner_email || null,
          session_name: r.session_name || null
        };
      });

      return { stats, reminders: formattedList };
    } catch (e) {
      logger.error(`[ReminderService getAllReminders Error]: ${e.message}`);
      return { stats: { total: 0, pending: 0, triggered: 0, completed: 0, cancelled: 0, recurring: 0 }, reminders: [] };
    }
  }

  /**
   * Trigger / Fire a reminder immediately on demand
   */
  async triggerReminderNow(id) {
    await this.ensureSchema();
    const rows = await query(`
      SELECT r.id, r.session_id, r.user_id, r.user_jid, r.phone_number, r.task_text, 
             r.remind_at_ms, r.is_recurring, r.recurrence_pattern, r.delivery_mode,
             u.role AS user_role, u.status AS user_status, u.subscription_plan, 
             u.subscription_ends_at, u.trial_ends_at
      FROM reminders r
      LEFT JOIN users u ON r.user_id = u.id
      WHERE r.id = ? LIMIT 1
    `, [id]);

    if (!rows || rows.length === 0) {
      throw new Error('Reminder not found');
    }

    const item = rows[0];
    if (item.user_role && item.user_role !== 'admin') {
      const { checkUserSubscriptionAndStatus } = require('../utils/helpers');
      const check = checkUserSubscriptionAndStatus({
        role: item.user_role,
        status: item.user_status,
        subscription_plan: item.subscription_plan,
        subscription_ends_at: item.subscription_ends_at,
        trial_ends_at: item.trial_ends_at
      });
      if (!check.isValid) {
        throw new Error(`Cannot trigger reminder: ${check.reason}. Please renew your subscription.`);
      }
    }

    const baileysService = require('./baileys.service');

    let targetSessionId = item.session_id;
    try {
      baileysService.getSocket(targetSessionId);
    } catch (e) {
      const activeSessions = baileysService.getAllSessions();
      const connected = activeSessions.find(s => s.status === 'CONNECTED');
      if (connected) targetSessionId = connected.sessionId;
    }

    const formattedIST = new Date().toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit'
    });

    const alertMessage = await this.generateAiReminderMessage(item.task_text, formattedIST, targetSessionId, item.user_jid);

    await baileysService.sendTextMessage(targetSessionId, item.user_jid, alertMessage);

    // If delivery mode is voice, send voice note
    if (item.delivery_mode === 'voice' || item.delivery_mode === 'voice_note') {
      try {
        const ttsService = require('./tts.service');
        const fs = require('fs');
        const cleanSpeech = alertMessage
          .replace(/>?\s*💡[\s\S]*$/i, '')
          .replace(/\(১০ মিনিট পর মনে করাতে[\s\S]*$/i, '')
          .replace(/[\*_#💡_~💧💊☕🚿🚗📚🔔⏰👉❤️🎂🎉]/g, '')
          .trim();
        const voiceText = cleanSpeech.length > 5 ? cleanSpeech : `নমস্কার! আপনার রিমাইন্ডারের সময় হয়ে গেছে। বিষয়: ${item.task_text}`;
        const oggPath = await ttsService.generateVoiceNote(voiceText, 'auto', targetSessionId);
        if (oggPath && fs.existsSync(oggPath)) {
          const socket = baileysService.getSocket(targetSessionId);
          let audioBuffer = null;
          try { audioBuffer = fs.readFileSync(oggPath); } catch (e) { }
          const audioPayload = audioBuffer
            ? { audio: audioBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true }
            : { audio: { url: oggPath }, mimetype: 'audio/ogg; codecs=opus', ptt: true };

          const sent = await socket.sendMessage(item.user_jid, audioPayload);
          if (sent?.key?.id) {
            baileysService.markMessageAsProcessed(targetSessionId, sent.key.id);
            baileysService.cacheSentMessage(targetSessionId, sent.key.id, sent.message);
          }
          logger.info(`✓ [Spoken Voice Note Alarm Sent] ID: ${id} -> ${item.user_jid}`);
          setTimeout(() => {
            try { if (fs.existsSync(oggPath)) fs.unlinkSync(oggPath); } catch (e) { }
          }, 30 * 60 * 1000);
        }
      } catch (ttsErr) {
        logger.warn(`[Voice Reminder Alert Warning]: ${ttsErr.message}`);
      }
    }

    await query(`
      UPDATE reminders
      SET status = 'triggered', triggered_at = NOW()
      WHERE id = ?
    `, [id]);

    logger.info(`✓ [Manual Trigger Executed] ID: ${id} -> ${item.user_jid}`);
    return { success: true, id };
  }

  /**
   * Delete reminder permanently by ID
   */
  async deleteReminder(id) {
    await this.ensureSchema();
    const res = await query('DELETE FROM reminders WHERE id = ?', [id]);
    return res.affectedRows > 0;
  }

  /**
   * Update status of a reminder (e.g. 'completed', 'cancelled', 'pending')
   */
  async updateStatus(id, newStatus) {
    await this.ensureSchema();
    const res = await query('UPDATE reminders SET status = ? WHERE id = ?', [newStatus, id]);
    return res.affectedRows > 0;
  }

  /**
   * Generate lively, human-like, caring AI reminder message using Gemini
   * Respects the user's preferred/ongoing language from chat memory when available.
   */
  async generateAiReminderMessage(taskText, formattedIST, sessionId = null, userJid = null) {
    const defaultActionFooter = `> 💡 _(১০ মিনিট পর মনে করাতে লিখুন *Snooze 10m* বা কাজ হয়ে গেলে লিখুন *Done*)_`;
    try {
      const geminiService = require('./gemini.service');
      const memoryRepository = require('../repositories/memoryRepository');
      const { formatWhatsAppText } = require('../utils/helpers');

      // Fetch recent chat history & user summary to honor user's language preference
      let recentContextBlock = '';
      if (userJid) {
        try {
          const [history, summary] = await Promise.all([
            memoryRepository.getHistoryByNumber(userJid, sessionId).catch(() => []),
            memoryRepository.getUserSummary(userJid, sessionId).catch(() => null)
          ]);
          const parts = [];
          if (summary && typeof summary === 'string' && summary.trim()) {
            parts.push(`User Profile Summary: ${summary.trim().slice(0, 400)}`);
          }
          if (Array.isArray(history) && history.length > 0) {
            const recentTurns = history
              .slice(-8)
              .map(h => `${h.role === 'model' ? 'Assistant' : 'User'}: ${String(h.message || '').slice(0, 220)}`)
              .join('\n');
            if (recentTurns) parts.push(`Recent Chat Transcript:\n${recentTurns}`);
          }
          if (parts.length > 0) {
            recentContextBlock = `\n<user_language_context>\n${parts.join('\n\n')}\n</user_language_context>\n`;
          }
        } catch (memErr) {
          logger.debug(`[AiReminderMessage Memory Lookup]: ${memErr.message}`);
        }
      }

      const prompt = `Task/Reminder: "${taskText}"
Scheduled Time (IST): ${formattedIST}
${recentContextBlock}
You are a warm, intelligent, caring personal assistant on WhatsApp.
Generate a lively, human-like, caring, and natural reminder message for the user.

CRITICAL LANGUAGE RULE:
- Check <user_language_context> carefully for any explicit language instruction from the user (e.g., "Always reply in Marathi", "Speak in Hindi", "English only") or the language/script of the user's recent messages.
- If the user has set a preferred language or was conversing in a specific language (e.g., Marathi, Hindi, English, Banglish, Bengali), you MUST write the ENTIRE reminder message (including the greeting, time mention, and closing Snooze/Done tip) in that EXACT language and script!
- Only if there is no prior language preference in <user_language_context>, use sweet modern spoken Bengali (চলিত ও প্রাঞ্জল বাংলা, or natural English if the task was strictly in English).

Rules:
1. Greet warmly and remind the user about the specific task in a lively, helpful human tone (e.g. for water, medicine, bath/shower, tea, study, meeting, office notice, etc.).
2. Use suitable emojis (e.g. 💧, 💊, ☕, 🚿, 🚗, 📚, 🔔, ⏰).
3. Mention the scheduled time (${formattedIST}) naturally in the chosen language.
4. Keep it short, caring, and lively (2-3 sentences max).
5. For late night / sleep reminders, maintain a soft, cozy, peaceful tone (you may use a subtle <yawn>).
6. For morning / gym / important work, speak with bright lively energy (you may use <cheer>).
7. For health / medicine / water, speak with gentle, caring affection.
8. On a new line at the very end, add a short blockquote tip in the SAME language starting with "> 💡 _" telling the user they can reply *Snooze 10m* to be reminded after 10 minutes or *Done* when finished (keep the exact command keywords *Snooze 10m* and *Done* intact).`;

      const aiReply = await geminiService.generateUtilityResponse(prompt, 'You are a warm, caring, personalized WhatsApp AI assistant.');
      if (aiReply && aiReply.trim() && aiReply.length > 5) {
        let cleanBody = formatWhatsAppText(aiReply.trim());
        if (!cleanBody.includes('Snooze 10m')) {
          return `${cleanBody}\n\n${defaultActionFooter}`;
        }
        return cleanBody;
      }
    } catch (e) {
      logger.warn(`[AiReminderMessage Notice]: ${e.message}`);
    }

    // High quality fallback if AI is momentarily busy
    return `⏰ *রিমাইন্ডার এলার্ট!* 🔔\n\nনমস্কার! আপনার নির্ধারিত কাজের সময় হয়ে গেছে (${formattedIST}):\n> 👉 *${taskText}*\n\n${defaultActionFooter}`;
  }

  /**
   * Calculate next trigger time for recurring reminders
   */
  getNextRecurringTimeMs(currentMs, pattern) {
    const d = new Date(currentMs);
    const p = (pattern || 'daily').toLowerCase();

    if (p === 'daily') {
      d.setDate(d.getDate() + 1);
    } else if (p === 'weekly') {
      d.setDate(d.getDate() + 7);
    } else if (p === 'monthly') {
      d.setMonth(d.getMonth() + 1);
    } else {
      d.setDate(d.getDate() + 1);
    }

    return d.getTime();
  }

  /**
   * Background Precision Worker: Process due reminders and deliver via Baileys WhatsApp
   */
  async processDueReminders() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      const nowMs = Date.now();
      const dueRows = await query(`
        SELECT r.id, r.session_id, r.user_id, r.user_jid, r.phone_number, r.task_text, 
               r.remind_at_ms, r.is_recurring, r.recurrence_pattern, r.delivery_mode,
               u.role AS user_role, u.status AS user_status, u.subscription_plan, 
               u.subscription_ends_at, u.trial_ends_at
        FROM reminders r
        LEFT JOIN users u ON r.user_id = u.id
        WHERE r.status = 'pending' AND r.remind_at_ms <= ?
        ORDER BY r.remind_at_ms ASC
        LIMIT 20
      `, [nowMs + 5000]); // 5s threshold buffer

      if (!dueRows || dueRows.length === 0) {
        this.isProcessing = false;
        return;
      }

      const baileysService = require('./baileys.service');

      for (const item of dueRows) {
        try {
          // Check if owner's account is suspended or plan has expired
          if (item.user_role && item.user_role !== 'admin') {
            const { checkUserSubscriptionAndStatus } = require('../utils/helpers');
            const check = checkUserSubscriptionAndStatus({
              role: item.user_role,
              status: item.user_status,
              subscription_plan: item.subscription_plan,
              subscription_ends_at: item.subscription_ends_at,
              trial_ends_at: item.trial_ends_at
            });
            if (!check.isValid) {
              logger.warn(`[Reminder Delivery Suppressed] Reminder ID: ${item.id} skipped for owner #${item.user_id}: ${check.reason}`);
              await query("UPDATE reminders SET status = 'snoozed' WHERE id = ?", [item.id]);
              continue;
            }
          }

          const formattedIST = new Date(Number(item.remind_at_ms)).toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit'
          });

          // Smart Session Resolution: If stored sessionId is disconnected, fallback to any active connected session
          let targetSessionId = item.session_id;
          try {
            baileysService.getSocket(targetSessionId);
          } catch (sockErr) {
            const activeSessions = baileysService.getAllSessions();
            const connected = activeSessions.find(s => s.status === 'CONNECTED');
            if (connected) {
              targetSessionId = connected.sessionId;
            }
          }

          logger.info(`⏰ [Delivering Reminder Alert] ID: ${item.id} -> ${item.user_jid} via session [${targetSessionId}] | Task: "${item.task_text}"`);

          // Generate Human-like, Lively AI Reminder Message
          const alertMessage = await this.generateAiReminderMessage(item.task_text, formattedIST, targetSessionId, item.user_jid);

          // Send message directly via Baileys Socket
          await baileysService.sendTextMessage(targetSessionId, item.user_jid, alertMessage);

          // If delivery mode is voice or requested, also send an authentic spoken Bengali Voice Note alarm
          if (item.delivery_mode === 'voice' || item.delivery_mode === 'voice_note') {
            try {
              const ttsService = require('./tts.service');
              const fs = require('fs');
              const cleanSpeech = alertMessage
                .replace(/>?\s*💡[\s\S]*$/i, '')
                .replace(/\(১০ মিনিট পর মনে করাতে[\s\S]*$/i, '')
                .replace(/[\*_#💡_~💧💊☕🚿🚗📚🔔⏰👉❤️🎂🎉]/g, '')
                .trim();
              const voiceText = cleanSpeech.length > 5 ? cleanSpeech : `নমস্কার! আপনার রিমাইন্ডারের সময় হয়ে গেছে। বিষয়: ${item.task_text}`;
              const oggPath = await ttsService.generateVoiceNote(voiceText, 'auto', targetSessionId);
              if (oggPath && fs.existsSync(oggPath)) {
                const socket = baileysService.getSocket(targetSessionId);
                let audioBuffer = null;
                try { audioBuffer = fs.readFileSync(oggPath); } catch (e) { }
                const audioPayload = audioBuffer
                  ? { audio: audioBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true }
                  : { audio: { url: oggPath }, mimetype: 'audio/ogg; codecs=opus', ptt: true };

                const sent = await socket.sendMessage(item.user_jid, audioPayload);
                if (sent?.key?.id) {
                  baileysService.markMessageAsProcessed(targetSessionId, sent.key.id);
                  baileysService.cacheSentMessage(targetSessionId, sent.key.id, sent.message);
                }
                logger.info(`✓ [Spoken Voice Note Alarm Sent] ID: ${item.id} -> ${item.user_jid}`);
                setTimeout(() => {
                  try { if (fs.existsSync(oggPath)) fs.unlinkSync(oggPath); } catch (e) { }
                }, 30 * 60 * 1000);
              }
            } catch (ttsErr) {
              logger.warn(`[Voice Reminder Alert Warning]: ${ttsErr.message}`);
            }
          }

          // Update reminder status
          if (item.is_recurring) {
            const nextTimeMs = this.getNextRecurringTimeMs(Number(item.remind_at_ms), item.recurrence_pattern);
            const nextDate = new Date(nextTimeMs);
            const nextDateSql = this.formatDateToISTSql(nextDate);

            await query(`
              UPDATE reminders
              SET remind_at = ?, remind_at_ms = ?, status = 'pending', triggered_at = NOW()
              WHERE id = ?
            `, [nextDateSql, nextTimeMs, item.id]);

            logger.info(`✓ [Recurring Reminder Rescheduled] ID: ${item.id} -> Next Run: ${nextDateSql}`);
          } else {
            await query(`
              UPDATE reminders
              SET status = 'triggered', triggered_at = NOW()
              WHERE id = ?
            `, [item.id]);
          }

        } catch (deliveryErr) {
          logger.error(`[Reminder Delivery Error] ID ${item.id}: ${deliveryErr.message}`);
        }
      }
    } catch (err) {
      logger.error(`[ReminderService processDueReminders Error]: ${err.message}`);
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Start Precision Ticker (Runs every 15 seconds)
   */
  startTicker(pollIntervalMs = 15000) {
    if (this.tickerInterval) clearInterval(this.tickerInterval);
    logger.info(`⏰ [ReminderService] Background Reminder Ticker started (Poll every ${pollIntervalMs / 1000}s)`);

    this.tickerInterval = setInterval(() => {
      this.processDueReminders().catch(e => {
        logger.warn(`[Reminder Ticker Notice]: ${e.message}`);
      });
    }, pollIntervalMs);
  }

  /**
   * Stop Ticker
   */
  stopTicker() {
    if (this.tickerInterval) {
      clearInterval(this.tickerInterval);
      this.tickerInterval = null;
      logger.info('🛑 [ReminderService] Background Reminder Ticker stopped.');
    }
  }

  /**
   * Multilingual Natural Language Reminder Intent & Time Extractor (Comprehensive Dialect Support)
   * Supports: Bengali digits (০-৯), Bengali words (এক-ষাট), Fractionals (দেড়, আড়াই, সাড়ে, সোয়া, পৌনে, আধ),
   * Clock times (সকাল, দুপুর, বিকেল, সন্ধ্যা, রাত, ভোর), Weekdays (সোম-রবি),
   * Banglish/Hindi/Bhojpuri (kal subah, yaad dila dena, reminder de diyo, 2 min baad, dopahar),
   * and English relative/absolute times with robust task extraction.
   * @param {string} text 
   * @param {Date} [now]
   * @returns {object|null}
   */
  extractReminderFromPrompt(text, now = new Date()) {
    if (!text || typeof text !== 'string') return null;
    let raw = text.trim();

    // 1. Convert Bengali script numerals (০-৯) to standard ASCII digits (0-9)
    const bengaliToAsciiMap = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    raw = raw.replace(/[০-৯]/g, d => bengaliToAsciiMap[d] || d);

    // 2. Ignore pure personal introduction / memory statements (e.g. "মনে রেখো আমার নাম রাহুল", "my name is...", etc.)
    if (/(আমার\s*নাম|আমার\s*বাড়ি|আমি\s*থাকি|mera\s*naam|my\s*name\s*is|i\s*am\s*called|मेरा\s*नाम)/i.test(raw) && !/(কাল|সকাল|রাত|পর|\d+\s*মিনিট|\d+\s*ঘণ্টা|\d+\s*min|\d+\s*hr)/i.test(raw)) {
      return null;
    }

    // 3. Strict Intent Trigger Detection (Bengali, Banglish, Hindi, English)
    const isReminderIntent = /(মনে\s*(?:করিয়ে|করিয়ে|করে|করায়|করাবে|করবে|করবেন|রাখিস|রেখো|করবা|করাস)|mone\s*(?:kore|koriye|koras|rekho|rakhis|koro|korbe|korabe|korben)|রিমাইন্ডার|reminder|remind\s*me|remind|alert\s*me|alarm|অ্যালার্ম|এলার্ম|yaad\s*dila|yaad\s*se|স্নুজ|snooze)/iu.test(raw);
    if (!isReminderIntent) return null;

    // 3. Exhaustive Word-to-Number Dictionary
    const wordToNumber = {
      // Bengali Number Words
      'এক': 1, 'দুই': 2, 'দু': 2, 'দুটো': 2, 'দুটোয়': 2, 'দুটোর': 2, 'তিন': 3, 'তিনটে': 3, 'তিনটেয়': 3, 'তিনটের': 3,
      'চার': 4, 'চারটে': 4, 'চারটেয়': 4, 'চারটের': 4, 'পাঁচ': 5, 'পাঁচটা': 5, 'ছয়': 6, 'ছ': 6, 'ছটা': 6,
      'সাত': 7, 'সাতটা': 7, 'আট': 8, 'আটটা': 8, 'নয়': 9, 'নটা': 9, 'দশ': 10, 'দশটা': 10,
      'এগারো': 11, 'এগারোটা': 11, 'বারো': 12, 'বারোটা': 12, 'তেরো': 13, 'চোদ্দ': 14, 'চৌদ্দ': 14, 'পনেরো': 15, 'পনের': 15, 'ষোলো': 16, 'সতেরো': 17, 'আঠারো': 18,
      'উনিশ': 19, 'কুড়ি': 20, 'বিশ': 20, 'একুশ': 21, 'বাইশ': 22, 'তেইশ': 23, 'চব্বিশ': 24, 'পঁচিশ': 25, 'ছাব্বিশ': 26, 'সাতাইশ': 27,
      'আটাশ': 28, 'ঊনত্রিশ': 29, 'ত্রিশ': 30, 'তিরিশ': 30, 'একত্রিশ': 31, 'বত্রিশ': 32, 'তেত্রিশ': 33, 'চৌত্রিশ': 34, 'পঁয়ত্রিশ': 35,
      'ছত্রিশ': 36, 'সাঁইত্রিশ': 37, 'আটত্রিশ': 38, 'ঊনচল্লিশ': 39, 'চল্লিশ': 40, 'একচল্লিশ': 41, 'বিয়াল্লিশ': 42, 'তেতাল্লিশ': 43,
      'চুয়াল্লিশ': 44, 'পঁয়তাল্লিশ': 45, 'ছেচল্লিশ': 46, 'সাতচল্লিশ': 47, 'আটচল্লিশ': 48, 'ঊনপঞ্চাশ': 49, 'পঞ্চাশ': 50, 'পঞ্চান্ন': 55, 'ষাট': 60,
      // Banglish / Romanized Words
      'ek': 1, 'dui': 2, 'du': 2, 'duto': 2, 'tin': 3, 'tinte': 3, 'char': 4, 'chaar': 4, 'charte': 4, 'panch': 5, 'paanch': 5, 'chhoy': 6, 'choy': 6,
      'saat': 7, 'aath': 8, 'aat': 8, 'noy': 9, 'dos': 10, 'das': 10, 'egaro': 11, 'baro': 12, 'tero': 13, 'choddo': 14,
      'ponero': 15, 'pondro': 15, 'solo': 16, 'sotero': 17, 'atharo': 18, 'unish': 19, 'kuri': 20, 'bish': 20, 'pochish': 25,
      'tirish': 30, 'trish': 30, 'chollish': 40, 'ponchash': 50, 'shaat': 60,
      // Hindi / Urdu / Regional Words
      'do': 2, 'teen': 3, 'che': 6, 'nau': 9, 'pandrah': 15, 'bees': 20, 'pachees': 25, 'tees': 30, 'chalis': 40, 'pachas': 50, 'saatth': 60
    };

    const parseNum = (val) => {
      if (!val) return null;
      const s = String(val).trim().toLowerCase();
      if (/^\d+$/.test(s)) return parseInt(s, 10);
      if (wordToNumber[s] !== undefined) return wordToNumber[s];
      return null;
    };

    let targetMs = null;

    // 4. Recurrence Detection (Daily, Weekly, Monthly)
    const isDaily = /(প্রতিদিন|রোজ|রোজকার|প্রত্যহ|নিত্য|দৈনিক|daily|everyday|every\s*day|roz|har\s*roz|har\s*din)/iu.test(raw);
    const isWeekly = /(প্রতি\s*সপ্তাহে|প্রতি\s*সোমবারে|প্রতি\s*রবিবারে|weekly|every\s*week|har\s*hafte)/iu.test(raw);
    const isMonthly = /(প্রতি\s*মাসে|প্রতি\s*মাসের\s*\d+\s*তারিখে|monthly|every\s*month|har\s*mahine)/iu.test(raw);
    const isRecurring = isDaily || isWeekly || isMonthly;
    const recurrencePattern = isWeekly ? 'weekly' : (isMonthly ? 'monthly' : (isDaily ? 'daily' : null));

    // 5. Special Fractional Offsets (আধ ঘণ্টা, দেড় ঘণ্টা, আড়াই ঘণ্টা, ইত্যাদি)
    if (/(আধ\s*ঘণ্টা|আধা\s*ঘণ্টা|আধ\s*ঘন্টা|আধা\s*ঘন্টা|aadha\s*ghanta|adha\s*ghanta|half\s*an\s*hour)/iu.test(raw)) {
      targetMs = now.getTime() + 30 * 60 * 1000;
    } else if (/(দেড়\s*ঘণ্টা|দেড়\s*ঘণ্টা|দেড়\s*ঘন্টা|দেড়\s*ঘন্টা|dedh\s*ghanta|der\s*ghanta|one\s*and\s*half\s*hours?)/iu.test(raw)) {
      targetMs = now.getTime() + 90 * 60 * 1000;
    } else if (/(আড়াই\s*ঘণ্টা|আড়াই\s*ঘণ্টা|আড়াই\s*ঘন্টা|আড়াই\s*ঘন্টা|dhaai\s*ghanta|dhai\s*ghanta|two\s*and\s*half\s*hours?)/iu.test(raw)) {
      targetMs = now.getTime() + 150 * 60 * 1000;
    }

    // 6. Relative Minutes (e.g. "Paanch minit por", "দু মিনিট পরে", "2 min pore", "5 minutes later", "10 মিনিট পর", "15 mins", "২ মিনিট বাদে")
    if (!targetMs) {
      const minMatch = raw.match(/(?:^|[\s,।\.\-?!])(\d+|[a-zA-Z\u0980-\u09FF]+?)\s*(?:মিনিটের|মিনিট|মিন|minutes|minute|minits|minit|mins|min)(?:[\s,।\.\-?!]|$)\s*(?:পরে|পর|বাদে|বাদ|বা বাদে|after|later|in|baad|pore|por)?/iu)
        || raw.match(/(\d+|[a-zA-Z\u0980-\u09FF]+?)\s*(?:মিনিটের|মিনিট|মিন|minutes|minute|minits|minit|mins|min)/iu);
      if (minMatch) {
        const num = parseNum(minMatch[1]);
        if (num && num > 0) {
          targetMs = now.getTime() + num * 60 * 1000;
        }
      }
    }

    // 7. Relative Hours (e.g. "১ ঘণ্টা পর", "2 hours later", "এক ঘন্টা পরে", "3 hrs baad", "1 hr baad")
    if (!targetMs) {
      const hrMatch = raw.match(/(?:^|[\s,।\.\-?!])(\d+|[a-zA-Z\u0980-\u09FF]+?)\s*(?:ঘণ্টা|ঘন্টার|ঘন্টা|ঘণ্টার|hour|hours|hr|hrs|ghanta|ghante|ghonton)(?:[\s,।\.\-?!]|$)\s*(?:পরে|পর|বাদে|বাদ|after|later|in|baad|pore)?/iu)
        || raw.match(/(\d+|[a-zA-Z\u0980-\u09FF]+?)\s*(?:ঘণ্টা|ঘন্টার|ঘন্টা|ঘণ্টার|hour|hours|hr|hrs|ghanta|ghante|ghonton)/iu);
      if (hrMatch) {
        const num = parseNum(hrMatch[1]);
        if (num && num > 0) {
          targetMs = now.getTime() + num * 60 * 60 * 1000;
        }
      }
    }

    // 8. Relative Seconds (e.g. "৩০ সেকেন্ড পর", "45 seconds later")
    if (!targetMs) {
      const secMatch = raw.match(/(?:^|[\s,।\.\-?!])(\d+|[a-zA-Z\u0980-\u09FF]+?)\s*(?:সেকেন্ড|সেকেন্ডের|sec|secs|second|seconds)(?:[\s,।\.\-?!]|$)\s*(?:পরে|পর|বাদে|বাদ|after|later|in)?/iu)
        || raw.match(/(\d+|[a-zA-Z\u0980-\u09FF]+?)\s*(?:সেকেন্ড|সেকেন্ডের|sec|secs|second|seconds)/iu);
      if (secMatch) {
        const num = parseNum(secMatch[1]);
        if (num && num > 0) {
          targetMs = now.getTime() + num * 1000;
        }
      }
    }

    // 9. Clock Time & Specific Day/Date Parser
    if (!targetMs) {
      // Detect Day offset
      let dayOffset = 0;
      if (/(কাল|কালকে|কালকের|আগামীকাল|আগামীকালের|tomorrow|kal|kaal)/iu.test(raw)) {
        dayOffset = 1;
      } else if (/(পরশু|পরশুকে|পরশুর|আগামী\s*পরশু|পরশুদিন|day\s*after\s*tomorrow|parso)/iu.test(raw)) {
        dayOffset = 2;
      } else if (/(তরশু|তরশুদিন|tarso)/iu.test(raw)) {
        dayOffset = 3;
      }

      // Check specific Weekday names
      const weekdayNames = {
        'রবি': 0, 'রবিবার': 0, 'sunday': 0,
        'সোম': 1, 'সোমবার': 1, 'monday': 1,
        'মঙ্গল': 2, 'মঙ্গলবার': 2, 'tuesday': 2,
        'বুধ': 3, 'বুধবার': 3, 'wednesday': 3,
        'বৃহস্পতি': 4, 'বৃহস্পতিবার': 4, 'thursday': 4,
        'শুক্র': 5, 'শুক্রবার': 5, 'friday': 5,
        'শনি': 6, 'শনিবার': 6, 'saturday': 6
      };
      for (const [wName, wDay] of Object.entries(weekdayNames)) {
        const wRegex = new RegExp(`(?:সামনে|পরের|আগামী|next)?\\s*${wName}`, 'iu');
        if (wRegex.test(raw)) {
          const currentDay = now.getDay();
          dayOffset = (wDay - currentDay + 7) % 7;
          if (dayOffset === 0) dayOffset = 7; // next occurrence
          break;
        }
      }

      // Detect general period of day
      const isMorning = /(সকাল|সকালে|সকালবেলা|ভোর|ভোরে|subah|morning)/iu.test(raw);
      const isNoon = /(দুপুর|দুপুরে|noon|afternoon|dopahar)/iu.test(raw);
      const isEvening = /(বিকেল|বিকেলে|সন্ধ্যা|সন্ধ্যায়|সন্ধে|evening|shaam|sham)/iu.test(raw);
      const isNight = /(রাত|রাতে|night|raat)/iu.test(raw);

      let hour = null;
      let minute = 0;

      // Special fractional clocks: সাড়ে ৮টা (8:30), সোয়া ৯টা (9:15), পৌনে ১০টা (9:45)
      const fractionalClockMatch = raw.match(/(সাড়ে|সাড়ে|সোয়া|সোয়া|পৌনে|saade|sawa|paune)\s*(\d+|[a-zA-Z\u0980-\u09FF]+)\s*(?:টায়|টায়|টার\s*সময়|বাজে|টা|baje)?/iu);
      if (fractionalClockMatch) {
        const prefix = fractionalClockMatch[1].toLowerCase();
        const baseH = parseNum(fractionalClockMatch[2]);
        if (baseH && baseH >= 1 && baseH <= 12) {
          if (prefix.includes('সাড়ে') || prefix.includes('সাড়ে') || prefix.includes('saade')) {
            hour = baseH;
            minute = 30;
          } else if (prefix.includes('সোয়া') || prefix.includes('সোয়া') || prefix.includes('sawa')) {
            hour = baseH;
            minute = 15;
          } else if (prefix.includes('পৌনে') || prefix.includes('paune')) {
            hour = baseH === 1 ? 12 : baseH - 1;
            minute = 45;
          }
        }
      }

      // Standard clock pattern: "৮টা ১৫", "8:30", "৮টা", "8 baje"
      if (hour === null) {
        const standardClockMatch = raw.match(/(\d{1,2})(?::(\d{2})|\s*টা\s*(\d{1,2})|\s*বেজে\s*(\d{1,2}))?\s*(?:টায়|টায়|টার\s*সময়|বাজে|টা|am|pm|baje|o'clock)?/iu);
        if (standardClockMatch) {
          hour = parseInt(standardClockMatch[1], 10);
          minute = parseInt(standardClockMatch[2] || standardClockMatch[3] || standardClockMatch[4] || '0', 10);
        }
      }

      // Word clock pattern: "দুটোয়", "তিনটে বাজে", "দুটোর সময়"
      if (hour === null) {
        const wordClockMatch = raw.match(/(?:^|[\s,।\.\-?!])([a-zA-Z\u0980-\u09FF]+)\s*(?:টায়|টায়|টার\s*সময়|টের\s*সময়|টোর\s*সময়|বাজে|টা|টে|টো)(?:[\s,।\.\-?!]|$)/iu);
        if (wordClockMatch) {
          const parsedH = parseNum(wordClockMatch[1]);
          if (parsedH && parsedH >= 1 && parsedH <= 12) {
            hour = parsedH;
            minute = 0;
          }
        }
      }

      // If no clock time specified but day or recurrence is given, default to 9:00 AM IST
      if (hour === null && (dayOffset > 0 || isRecurring || /(কাল|আগামীকাল|পরশু|আজ|tomorrow|today|kal)/iu.test(raw))) {
        hour = (isNight || isEvening) ? 20 : ((isNoon) ? 14 : 9);
        minute = 0;
      }

      // If hour resolved (0-24)
      if (hour !== null && hour >= 0 && hour <= 24) {
        // Adjust for 12-hour AM/PM conventions
        if ((isNight || isEvening) && hour < 12) {
          hour += 12;
        } else if (isNoon && hour === 12) {
          hour = 12;
        } else if (isNoon && hour < 12 && hour <= 4) {
          hour += 12; // e.g. দুপুর ১টা, দুপুর ২টা -> 13:00, 14:00
        } else if (isMorning && hour === 12) {
          hour = 0;
        }

        const d = new Date(now);
        if (dayOffset > 0) {
          d.setDate(d.getDate() + dayOffset);
        }
        d.setHours(hour, minute, 0, 0);

        // If today and time has already passed, schedule for tomorrow
        if (dayOffset === 0 && d.getTime() <= now.getTime()) {
          d.setDate(d.getDate() + 1);
        }

        targetMs = d.getTime();
      }
    }

    // 10. Fallback: ONLY if user explicitly asked for a reminder ("মনে করিয়ে দেবে", "mone kore debe", etc.) without specifying a time
    if (!targetMs) {
      const hasExplicitReminderVerb = /(mone\s*(?:kore|koriye|koras|rekho|rakhis|koro|korbe|korabe|korben)|মনে\s*(?:করিয়ে|করিয়ে|করে|করায়|করাবে|করবে|করবেন|রাখিস|রেখো)|reminder|রিমাইন্ডার|yaad\s*dila|অ্যালার্ম|alarm)/iu.test(raw);
      if (hasExplicitReminderVerb) {
        targetMs = now.getTime() + 15 * 60 * 1000;
      } else {
        return null; // Return null to avoid accidental false-positive reminder triggers
      }
    }

    // 11. Clean & Refine Task Description
    let cleanTask = raw
      .replace(/^.*?\[voice\]:\s*/i, '')
      // Remove greetings & personal pronouns
      .replace(/(?:^|[\s,।\.\-?!])(নমস্কার|হ্যালো|hello|hi|আমাকে|আমায়|আমারে|হমার\s*কে|hamar\s*ke|mujhe|humko|amake|amar\s*jonno|mera|aami|ami|আমি|ektu|একটু)(?=[\s,।\.\-?!]|$)/giu, ' ')
      // Remove recurrence phrases
      .replace(/(?:^|[\s,।\.\-?!])(প্রতিদিন|রোজ|রোজকার|প্রত্যহ|নিত্য|দৈনিক|daily|everyday|every\s*day|roz|har\s*roz|har\s*din|প্রতি\s*সপ্তাহে|প্রতি\s*মাসে|weekly|monthly)(?=[\s,।\.\-?!]|$)/giu, ' ')
      // Remove time offset phrases
      .replace(/(?:^|[\s,।\.\-?!])(\d+|[a-zA-Z\u0980-\u09FF]+)\s*(?:মিনিটের|মিনিট|মিন|minutes|minute|minits|minit|mins|min|ঘণ্টার|ঘণ্টা|ঘন্টার|ঘন্টা|hours|hour|ghonton|ghante|ghanta|hrs|hr|সেকেন্ডের|সেকেন্ড|seconds|second|secs|sec)\s*(?:পরে|পর|বাদে|বাদ|বা বাদে|after|later|in|baad|pore|por)?/giu, ' ')
      // Remove day & clock markers
      .replace(/(কাল|কালকে|কালকের|আগামীকাল|পরশু|পরশুদিন|আজ|আজকে|আজকের|tomorrow|today|kal|parso)/giu, ' ')
      .replace(/(রবিবার|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|শনিবার|সোমবারে|শুক্রবারে|রবিবারে|সোম|মঙ্গল|বুধ|বৃহস্পতি|শুক্র|শনি|রবি)/giu, ' ')
      .replace(/(সামনে|সামনের|পরের|আগামী|next)/giu, ' ')
      .replace(/(সকাল|সকালে|সকালবেলা|দুপুর|দুপুরে|বিকেল|বিকেলে|সন্ধ্যা|সন্ধ্যায়|সন্ধে|রাত|রাতে|ভোর|ভোরে|subah|morning|noon|evening|night|shaam|sham)/giu, ' ')
      .replace(/(সাড়ে|সাড়ে|সোয়া|সোয়া|পৌনে)\s*(\d+|[a-zA-Z\u0980-\u09FF]+)\s*(টায়|টায়|টার\s*সময়|বাজে|টা)?/giu, ' ')
      .replace(/\d{1,2}(?::\d{2})?\s*(টায়|টায়|টার\s*সময়|বাজে|টা|am|pm|baje|o'clock)?/giu, ' ')
      // Remove reminder & imperative verbs
      .replace(/(বলো\s*যে|বলো|বলে\s*দিও|বলে\s*দাও|বলে\s*দিবি|বলিস|জানাবে|জানিয়ে\s*দিও|bolo\s*ki|bolo|bolbe|bol\s*dena|bata\s*dena)/giu, ' ')
      .replace(/(mone\s*(?:kore|koriye|koras|rekho|rakhis|koro|korbe|korabe|korben)\s*(?:debe|dio|dena)?|মনে\s*(?:করিয়ে|করিয়ে|করে|করায়|করাবে|করবে|করবেন|রাখিস|রেখো)\s*(?:দিও|দাও|দেবে|দিবি|দিন)?|yaad\s*dila\s*dena|yaad\s*se|yaad)/giu, ' ')
      .replace(/(reminder\s*de\s*diyo|reminder\s*dena|reminder\s*lagao|reminder\s*diyo|reminder\s*set\s*koro|reminder\s*set\s*kar\s*do|রিমাইন্ডার\s*দাও|রিমাইন্ডার\s*সেট\s*করো|রিমাইন্ডার\s*দিও|রিমাইন্ডার\s*লাগাও|এলার্ম\s*দাও|এলার্ম\s*সেট\s*করো|alarm\s*set\s*koro|reminder|alarm)/giu, ' ')
      // Remove trailing punctuation & whitespace
      .replace(/^[,।\s\-:]+|[,।\s\-:]+$/g, '')
      .trim();

    if (!cleanTask || cleanTask.length < 2) {
      cleanTask = raw;
    }

    return {
      task: cleanTask,
      targetMs,
      targetDate: new Date(targetMs),
      isRecurring,
      recurrencePattern
    };
  }

  /**
   * 100% AI-Driven Precision Reminder & Task Ingestion Engine
   * Uses Gemini AI to understand natural spoken/written Bengali, Banglish, Hindi & English.
   * Calculates exact IST target timestamp, extracts clean task, determines recurrence & delivery mode.
   * @param {string} promptText - User input text or voice note transcription
   * @param {object} options - { sessionId, referenceDate }
   * @returns {Promise<{ is_reminder: boolean, action: string, task: string, target_time: string, is_recurring: boolean, recurrence_pattern: string|null, delivery_mode: string, snooze_minutes: number, cancel_keyword: string, confirmation_message: string }|null>}
   */
  async parseReminderWithAi(promptText, options = {}) {
    if (!promptText || typeof promptText !== 'string' || !promptText.trim()) return null;
    const cleanPrompt = promptText.trim();
    if (cleanPrompt.length < 2) return null;

    try {
      const geminiService = require('./gemini.service');
      const now = options.referenceDate instanceof Date ? options.referenceDate : new Date();
      const currentIST = now.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'full',
        timeStyle: 'medium',
        hourCycle: 'h23'
      });
      const nowIsoIST = this.formatDateToISTSql(now);

      const systemPrompt = `You are a precision AI Reminder & Alarm Engine for WhatsApp users.
Current Date & Time in IST (Asia/Kolkata): ${currentIST} (${nowIsoIST}).
You understand colloquial, dialectal, and informal Bengali (চলিত ও আঞ্চলিক বাংলা), Banglish, English, and Hindi.

Analyze the user's message and determine if they are requesting a reminder, alarm, timer, task schedule, checking saved reminders, cancelling, or snoozing.
Return a STRICT JSON object with these exact keys:
{
  "is_reminder": true,
  "action": "CREATE"|"LIST"|"CANCEL"|"SNOOZE"|"NONE",
  "task": "<clean, sweet, polite description of what to do in Bengali or English>",
  "target_time": "YYYY-MM-DD HH:mm:ss",
  "is_recurring": false,
  "recurrence_pattern": "daily"|"weekly"|"monthly"|null,
  "delivery_mode": "text"|"voice_note",
  "snooze_minutes": 10,
  "cancel_keyword": null,
  "confirmation_message": "<warm, caring, friendly confirmation in natural spoken Bengali with emojis (e.g. 💧, ⏰, 💊, 🔔)>"
}

Rules for time calculation:
1. Relative offsets: "২ মিনিট পরে" / "2 minutes later" / "in 5 mins" -> Add exactly that offset to Current IST (${nowIsoIST}).
2. Fractional clocks: "সাড়ে ৮টা" = 08:30:00 (or 20:30:00 if night/evening), "পৌনে ১০টা" = 09:45:00, "সোয়া ৯টা" = 09:15:00.
3. Word numbers: "দু মিনিট" = 2 minutes, "আধ ঘণ্টা" = 30 minutes, "দেড় ঘণ্টা" = 90 minutes.
4. If time has already passed today, schedule for the next occurrence tomorrow.
5. If user hints they want to hear/listen/speak ("ভয়েসে বলো", "মুখে বলো", "ভয়েস পাঠাও"), set delivery_mode = "voice_note", else "text".
6. If the user is NOT setting or managing a reminder, return {"is_reminder": false, "action": "NONE"}.`;

      const aiJson = await geminiService.generateUtilityResponse(
        `User Message: "${cleanPrompt}"`,
        systemPrompt,
        {
          sessionId: options.sessionId || null,
          responseMimeType: 'application/json',
          temperature: 0.1
        }
      );

      if (aiJson) {
        let parsed = null;
        try {
          parsed = JSON.parse(aiJson);
        } catch (jsonErr) {
          const match = aiJson.match(/\{[\s\S]*\}/);
          if (match) parsed = JSON.parse(match[0]);
        }

        if (parsed && parsed.is_reminder && parsed.action && parsed.action !== 'NONE') {
          return parsed;
        }
      }
    } catch (e) {
      logger.warn(`[parseReminderWithAi Error]: ${e.message}`);
    }

    return null;
  }

  /**
   * Auto-extract and schedule reminder directly from user prompt (100% AI Engine + Instant Fallback)
   * @param {string} promptText 
   * @param {object} context 
   * @returns {Promise<object|null>}
   */
  async extractAndScheduleReminderFromPrompt(promptText, { sessionId, userJid, phoneNumber, deliveryMode = 'text' }) {
    try {
      // 1. Try 100% AI-Driven Ingestion first
      const aiExtracted = await this.parseReminderWithAi(promptText, { sessionId });
      if (aiExtracted && (aiExtracted.action === 'CREATE' || aiExtracted.action === 'SET') && aiExtracted.target_time) {
        const created = await this.createReminder({
          sessionId,
          userJid,
          phoneNumber,
          taskText: aiExtracted.task || 'নির্ধারিত কাজ',
          targetTime: aiExtracted.target_time,
          isRecurring: Boolean(aiExtracted.is_recurring),
          recurrencePattern: aiExtracted.recurrence_pattern || null,
          deliveryMode: aiExtracted.delivery_mode || deliveryMode || 'text'
        });

        if (created) {
          logger.info(`✓ [100% AI Reminder Scheduled] ID: ${created.id} | Task: "${created.taskText}" | IST: ${created.formattedIST}`);
          return {
            ...created,
            confirmationMessage: aiExtracted.confirmation_message || null
          };
        }
      }

      // 2. Fast Fallback: Local NLP parser
      const extracted = this.extractReminderFromPrompt(promptText);
      if (!extracted || !extracted.targetMs) return null;

      // Prevent duplicate insertion within 30 seconds for the same task
      const recentRows = await query(`
        SELECT id FROM reminders 
        WHERE user_jid = ? AND status = 'pending' AND ABS(remind_at_ms - ?) < 30000 
        LIMIT 1
      `, [userJid, extracted.targetMs]);

      if (recentRows && recentRows.length > 0) {
        return { id: recentRows[0].id, alreadyScheduled: true };
      }

      const created = await this.createReminder({
        sessionId,
        userJid,
        phoneNumber,
        taskText: extracted.task,
        targetTime: extracted.targetDate.toISOString(),
        isRecurring: extracted.isRecurring,
        recurrencePattern: extracted.recurrencePattern,
        deliveryMode: deliveryMode || 'text'
      });

      logger.info(`✓ [Auto-NLP Reminder Ingested] ID: ${created.id} | Task: "${extracted.task}" | IST: ${created.formattedIST}`);
      return created;
    } catch (err) {
      logger.warn(`[Auto-NLP Reminder Ingest Warning]: ${err.message}`);
      return null;
    }
  }

  /**
   * Helper alias for checking if a text prompt has reminder intent
   * @param {string} text 
   * @returns {boolean}
   */
  parseReminderIntentFromText(text) {
    if (!text || typeof text !== 'string') return false;
    const res = this.extractReminderFromPrompt(text);
    return Boolean(res && res.targetMs);
  }

  /**
   * Handle JSON structured action tag parsed from Gemini AI response
   * @param {object} actionData 
   * @param {object} context 
   * @returns {Promise<string|object|null>}
   */
  async handleReminderAction(actionData, { sessionId, userJid, phoneNumber, promptText = null, deliveryMode: contextDeliveryMode = null }) {
    if (!actionData || !actionData.action) return null;

    const action = String(actionData.action).toUpperCase().trim();

    if (action === 'SET' || action === 'CREATE') {
      const task = actionData.task || actionData.task_text || actionData.title || actionData.description || 'নির্ধারিত কাজ';
      let rawTargetTime = actionData.target_time || 
                          actionData.targetTime || 
                          actionData.time || 
                          actionData.remind_at || 
                          actionData.remindAt || 
                          actionData.datetime || 
                          actionData.dateTime || 
                          actionData.scheduled_at || 
                          actionData.schedule_time || 
                          actionData.timestamp;

      // Check if relative minutes or time_offset provided in actionData
      if (!rawTargetTime && (actionData.minutes || actionData.minute || actionData.time_offset)) {
        const offsetMins = parseInt(actionData.minutes || actionData.minute || actionData.time_offset, 10);
        if (!isNaN(offsetMins) && offsetMins > 0) {
          rawTargetTime = new Date(Date.now() + offsetMins * 60000);
        }
      }

      // If still missing, try extracting targetTime from promptText or task
      if (!rawTargetTime && promptText) {
        const extracted = this.extractReminderFromPrompt(promptText);
        if (extracted && extracted.targetDate) {
          rawTargetTime = extracted.targetDate;
        }
      }

      if (!rawTargetTime && task) {
        const extracted = this.extractReminderFromPrompt(task);
        if (extracted && extracted.targetDate) {
          rawTargetTime = extracted.targetDate;
        }
      }

      const isRecurring = actionData.recurrence && actionData.recurrence !== 'none';
      const recurrencePattern = isRecurring ? actionData.recurrence : null;
      const isVoice = contextDeliveryMode === 'voice_note' ||
                      actionData.delivery === 'voice' ||
                      actionData.delivery === 'voice_note' ||
                      /(?:voice|ভয়েস|অডিও|মুখে)/i.test(actionData.delivery || '') ||
                      /(?:voice|ভয়েস|অডিও)/i.test(task || '');
      const deliveryMode = isVoice ? 'voice_note' : 'text';

      if (!rawTargetTime) {
        logger.warn(`[handleReminderAction] Could not resolve target time from actionData: ${JSON.stringify(actionData)}`);
        return null;
      }

      const created = await this.createReminder({
        sessionId,
        userJid,
        phoneNumber,
        taskText: task,
        targetTime: rawTargetTime,
        isRecurring,
        recurrencePattern,
        deliveryMode
      });

      return created ? `[REMINDER_SUCCESS: ID ${created.id} scheduled for ${created.formattedIST}]` : null;
    }

    if (action === 'LIST') {
      const list = await this.listUserReminders(userJid);
      return list;
    }

    if (action === 'CANCEL') {
      const keyword = actionData.keyword || actionData.id || null;
      const cancelled = await this.cancelReminder(userJid, keyword);
      return cancelled;
    }

    if (action === 'SNOOZE') {
      const mins = actionData.minutes || 10;
      const snoozed = await this.snoozeReminder(userJid, mins);
      return snoozed;
    }

    return null;
  }
}

module.exports = new ReminderService();
