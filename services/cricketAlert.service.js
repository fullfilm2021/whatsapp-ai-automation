/**
 * Real-Time Cricket Live Match & Wicket Alert Service
 * 100% Anti-Ban Safe Architecture:
 * - Real-time background detection of:
 *   1. Wicket Falls (আউট ও উইকেট পতন)
 *   2. Batsman Milestones (৫০ ও ১০০ রান)
 *   3. Close Finish Thrillers (শেষ ২-৩ ওভারে রোমাঞ্চকর পরিস্থিতি)
 *   4. Match Result Announcements (ম্যাচ সমাপ্তি ও বিজয়ী দল)
 *   5. Over-by-Over Score Summary (প্রতি ওভার সমাপ্তির স্কোরবোর্ড)
 * - Single Match Subscription from Live List (e.g. "cricket alert 1", "match 1")
 * - Safe Subscriber Model: Strictly opt-in / opt-out
 * - Group-First & Anti-Ban Jitter Pacing for Individual Chats (1.5-3.5s delay)
 * - Zero Duplication: Unique event hashing prevents duplicate alerts
 */

const { query } = require('../config/database');
const logger = require('../utils/logger');
const { formatJid, normalizePhoneNumber } = require('../utils/helpers');
const cricketScoreService = require('./cricketScore.service');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class CricketAlertService {
  constructor() {
    this.baileysService = null;
    this.schemaInitialized = false;
    this.watcherInterval = null;
    this.isChecking = false;
    this.matchStateTracker = new Map(); // matchId -> last known state object
    this.sentEventsCache = new Set();   // eventKey cache in memory for rapid deduplication
    this.dispatchQueue = [];
    this.isDispatching = false;
    this.cachedActiveMatches = null;

    // Prune sent events cache periodically (every 6 hours)
    setInterval(() => {
      if (this.sentEventsCache.size > 2000) {
        this.sentEventsCache.clear();
      }
    }, 6 * 60 * 60 * 1000);
  }

  /**
   * Bind BaileysService instance
   */
  setBaileysService(baileysService) {
    this.baileysService = baileysService;
  }

  /**
   * Convert Bengali or English string digits to an integer
   */
  parseMatchIndex(str) {
    if (!str) return null;
    const bDigits = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    const norm = String(str).replace(/[০-৯]/g, d => bDigits[d] || d);
    const num = parseInt(norm, 10);
    return isNaN(num) ? null : num;
  }

  /**
   * Format score string for a team
   */
  formatTeamScore(teamShort, teamScore) {
    if (!teamScore) return '';
    const inngs = teamScore.inngs2 || teamScore.inngs1;
    if (!inngs || inngs.runs === undefined) return '';
    return `${teamShort} ${inngs.runs}/${inngs.wickets !== undefined ? inngs.wickets : 0} (${inngs.overs || 0} ov)`;
  }

  /**
   * Ensure database schema exists for cricket subscribers and event history
   */
  async ensureSchema() {
    if (this.schemaInitialized) return;
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS cricket_alert_subscribers (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL,
          phone_number VARCHAR(32) NOT NULL,
          user_jid VARCHAR(128) NOT NULL,
          name VARCHAR(128) NULL,
          team_filter VARCHAR(64) NOT NULL DEFAULT 'all',
          match_id VARCHAR(64) NULL DEFAULT NULL,
          match_title VARCHAR(128) NULL DEFAULT NULL,
          is_group TINYINT(1) NOT NULL DEFAULT 0,
          over_alerts TINYINT(1) NOT NULL DEFAULT 1,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          subscribed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          unsubscribed_at DATETIME NULL,
          last_alert_sent_at DATETIME NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_session_jid (session_id, user_jid),
          INDEX idx_active (is_active),
          INDEX idx_match (match_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // Add match_id, match_title, and over_alerts columns only if missing
      try {
        const cols = await query(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cricket_alert_subscribers'`
        );
        const existingCols = new Set((cols || []).map(c => c.COLUMN_NAME));
        if (!existingCols.has('match_id')) {
          await query("ALTER TABLE cricket_alert_subscribers ADD COLUMN match_id VARCHAR(64) NULL DEFAULT NULL AFTER team_filter;");
        }
        if (!existingCols.has('match_title')) {
          await query("ALTER TABLE cricket_alert_subscribers ADD COLUMN match_title VARCHAR(128) NULL DEFAULT NULL AFTER match_id;");
        }
        if (!existingCols.has('over_alerts')) {
          await query("ALTER TABLE cricket_alert_subscribers ADD COLUMN over_alerts TINYINT(1) NOT NULL DEFAULT 1 AFTER is_group;");
        }
      } catch (_) {}

      await query(`
        CREATE TABLE IF NOT EXISTS cricket_alert_events (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          match_id VARCHAR(64) NOT NULL,
          event_key VARCHAR(128) NOT NULL UNIQUE,
          event_type VARCHAR(32) NOT NULL,
          match_name VARCHAR(255) NULL,
          alert_text TEXT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_match (match_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      this.schemaInitialized = true;
      logger.info('✓ [CricketAlertService] Schema initialized successfully.');
    } catch (err) {
      logger.error(`[CricketAlertService Schema Error]: ${err.message}`);
    }
  }

  /**
   * Start background match watcher ticker (default: 25 seconds)
   */
  startWatcher(intervalMs = 25000) {
    if (this.watcherInterval) clearInterval(this.watcherInterval);
    this.ensureSchema().catch(() => {});

    logger.info(`⏰ [CricketAlertService] Background Watcher started (Interval: ${(intervalMs / 1000).toFixed(0)}s)`);

    this.watcherInterval = setInterval(() => {
      this.checkLiveMatchesCycle().catch(err => {
        logger.error(`[CricketAlertService Cycle Error]: ${err.message}`);
      });
    }, intervalMs);

    // Initial check after 5 seconds
    setTimeout(() => {
      this.checkLiveMatchesCycle().catch(() => {});
    }, 5000);
  }

  /**
   * Stop background watcher
   */
  stopWatcher() {
    if (this.watcherInterval) {
      clearInterval(this.watcherInterval);
      this.watcherInterval = null;
    }
  }

  /**
   * Check if there are any active subscribers
   */
  async hasActiveSubscribers() {
    try {
      await this.ensureSchema();
      const rows = await query('SELECT id FROM cricket_alert_subscribers WHERE is_active = 1 LIMIT 1');
      return Boolean(rows && rows.length > 0);
    } catch (_) {
      return false;
    }
  }

  /**
   * Fetch live/active matches sorted by international priority
   */
  async getActiveMatchesList() {
    try {
      const allMatches = await cricketScoreService.getAllMatches(true);
      if (!allMatches || allMatches.length === 0) return [];

      const active = allMatches.filter(m => {
        const state = String(m.state || '').toLowerCase();
        const status = String(m.status || '').toLowerCase();
        return state === 'in progress' || state === 'live' ||
               status.includes('need') || status.includes('trail') || status.includes('lead') ||
               status.includes('opt') || status.includes('chose') || status.includes('day ') ||
               status.includes('session') || status.includes('break') || status.includes('stumps') ||
               status.includes('lunch') || status.includes('tea') || status.includes('innings break');
      });

      // Priority sort: International first, then major leagues, then domestic
      active.sort((a, b) => {
        const aInt = a.matchType === 'International' ? 0 : 1;
        const bInt = b.matchType === 'International' ? 0 : 1;
        return aInt - bInt;
      });

      // If active matches are fewer than 4, append upcoming preview matches
      if (active.length < 4) {
        const upcoming = allMatches.filter(m => {
          const s = String(m.state || '').toLowerCase();
          return s === 'preview' || s === 'upcoming';
        });
        for (const up of upcoming) {
          if (!active.some(c => c.id === up.id)) {
            active.push(up);
            if (active.length >= 7) break;
          }
        }
      }

      this.cachedActiveMatches = {
        timestamp: Date.now(),
        matches: active
      };

      return active;
    } catch (err) {
      logger.warn(`[CricketAlertService] getActiveMatchesList error: ${err.message}`);
      return [];
    }
  }

  /**
   * Render a clean numbered list menu of current live matches for WhatsApp
   */
  async renderLiveMatchesMenu() {
    const matches = await this.getActiveMatchesList();
    if (!matches || matches.length === 0) {
      return `🏏 *বর্তমানে কোনো লাইভ বা আসন্ন ক্রিকেট ম্যাচ নেই*\n\nসব ম্যাচের সাধারণ অ্যালার্ট অন করে রাখতে লিখুন:\n👉 *cricket alert all*`;
    }

    const numEmojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
    const displayMatches = matches.slice(0, 7);

    let text = `🏏 *চলতি ও লাইভ ক্রিকেট ম্যাচ তালিকা*
━━━━━━━━━━━━━━━━━━━━━
যেকোনো ১টি ম্যাচের লাইভ অ্যালার্ট চালু করতে নিচে দেওয়া নম্বরটি লিখুন:\n\n`;

    displayMatches.forEach((m, idx) => {
      const icon = numEmojis[idx] || `${idx + 1}.`;
      const s1 = this.formatTeamScore(m.team1Short || m.team1, m.score?.team1Score);
      const s2 = this.formatTeamScore(m.team2Short || m.team2, m.score?.team2Score);
      const scoreStr = [s1, s2].filter(Boolean).join(' | ');

      const formatOrDesc = m.matchDesc || m.format || '';
      text += `${icon} *${m.team1} বনাম ${m.team2}*${formatOrDesc ? ` (${formatOrDesc})` : ''}\n`;
      if (m.status) text += `   📊 ${m.status}\n`;
      if (scoreStr) text += `   🏏 ${scoreStr}\n`;
      text += `   👉 _লিখুন:_ *cricket alert ${idx + 1}* (বা *match ${idx + 1}*)\n\n`;
    });

    text += `━━━━━━━━━━━━━━━━━━━━━
💡 *কমান্ড নির্দেশিকা:*
• নির্দিষ্ট ১টি ম্যাচ: *cricket alert <নম্বর>* (যেমন: *cricket alert 1* বা *match 1*)
• সব ম্যাচের অ্যালার্ট: *cricket alert all*
• প্রতি ওভার স্কোর অ্যালার্ট: *cricket over on*
• স্ট্যাটাস চেক: *cricket alert status*
• অ্যালার্ট বন্ধ করতে: *cricket alert stop*`;

    return text;
  }

  /**
   * Handle incoming user keywords for subscribing / unsubscribing / listing in WhatsApp chat
   */
  async checkAndHandleChatKeywords(sessionId, text, userJid, phoneNumber, name = null) {
    if (!text || typeof text !== 'string') return { handled: false };
    const clean = text.trim().toLowerCase();

    // 1. Opt-out check
    const isOptOut = /^(?:cricket\s*alert\s*(?:stop|off|বন্ধ)|unsub\s*cricket|ক্রিকেট\s*অ্যালার্ট\s*বন্ধ|খেলা(?:র)?\s*অ্যালার্ট\s*বন্ধ|stop\s*cricket|ম্যাচ\s*অ্যালার্ট\s*বন্ধ)$/i.test(clean);

    // 2. Status check
    const isStatus = !isOptOut && /^(?:cricket\s*alert\s*(?:status|info|help)|ক্রিকেট\s*অ্যালার্ট\s*স্ট্যাটাস|ক্রিকেট\s*স্ট্যাটাস)$/i.test(clean);

    // 3. Over alert toggle checks
    const isOverOn = !isOptOut && !isStatus && /^(?:cricket\s*over\s*on|over\s*alert\s*on|over\s*score\s*on|প্রতি\s*ওভার\s*চালু|ওভার\s*অ্যালার্ট\s*চালু|over\s*on)$/i.test(clean);
    const isOverOff = !isOptOut && !isStatus && /^(?:cricket\s*over\s*off|over\s*alert\s*off|over\s*score\s*off|প্রতি\s*ওভার\s*বন্ধ|ওভার\s*অ্যালার্ট\s*বন্ধ|over\s*off)$/i.test(clean);

    // 4. Single match index selection check (e.g. "cricket alert 1", "match 1", "ম্যাচ ১", "cricket 2", "cricket alert #1")
    const idxMatch = !isOptOut && !isStatus && !isOverOn && !isOverOff && clean.match(/^(?:cricket\s*alert|ক্রিকেট\s*অ্যালার্ট|match|ম্যাচ|cricket)\s*(?:#)?([0-9১-৯]{1,2})$/i);
    const matchIndex = idxMatch ? this.parseMatchIndex(idxMatch[1]) : null;

    // 5. Live match list request
    const isList = !isOptOut && !isStatus && !isOverOn && !isOverOff && !matchIndex && (
      /^(?:cricket\s*alert\s*(?:list|matches|match)|cricket\s*matches|live\s*cricket\s*list|ম্যাচ\s*লিস্ট|লাইভ\s*ম্যাচ\s*লিস্ট|লাইভ\s*খেলা|লাইভ\s*ম্যাচ)$/i.test(clean) ||
      clean === 'cricket alert' || clean === 'ক্রিকেট অ্যালার্ট'
    );

    // 6. All matches / team filter opt-in
    const isOptIn = !isOptOut && !isStatus && !isOverOn && !isOverOff && !matchIndex && !isList && (
      /^(?:cricket\s*alert\s*(?:on|all|start|চালু)|alert\s*on\s*cricket|খেলা(?:র)?\s*অ্যালার্ট\s*চালু|sub\s*cricket)$/i.test(clean) ||
      /^(?:cricket\s*alert\s+[a-z0-9]{2,15}|cricket\s+[a-z0-9]{2,15}\s+alert)$/i.test(clean)
    );

    if (!isOptOut && !isStatus && !isOverOn && !isOverOff && !matchIndex && !isList && !isOptIn) {
      return { handled: false };
    }

    await this.ensureSchema();
    const isGroup = userJid.endsWith('@g.us');

    // --- Action: Opt-out ---
    if (isOptOut) {
      await query(
        `UPDATE cricket_alert_subscribers 
         SET is_active = 0, unsubscribed_at = NOW() 
         WHERE session_id = ? AND user_jid = ?`,
        [sessionId, userJid]
      );

      const reply = `🔕 *লাইভ ক্রিকেট অ্যালার্ট বন্ধ করা হয়েছে!*\n\nআপনার এই চ্যাটে আর কোনো উইকেট বা লাইভ ম্যাচের অ্যালার্ট পাঠানো হবে না।\n\nপুনরায় চালু করতে লিখুন:\n👉 *cricket alert list* (চলতি খেলার তালিকা দেখতে)\n👉 *cricket alert all* (সব খেলার অ্যালার্ট চালু করতে)`;
      return { handled: true, action: 'unsubscribed', reply };
    }

    // --- Action: Over Alert Toggle ---
    if (isOverOn) {
      await query(
        `UPDATE cricket_alert_subscribers 
         SET over_alerts = 1 
         WHERE session_id = ? AND user_jid = ?`,
        [sessionId, userJid]
      );
      const reply = `✅ *প্রতি ওভার শেষের স্কোর অ্যালার্ট চালু করা হয়েছে!* 🏏\n\nএখন থেকে খেলার প্রতি ওভার শেষ হওয়ামাত্রই বিস্তারিত স্কোরবোর্ড (ব্যাটসম্যান, বোলার ও পার্টনারশিপ) আপডেট পাবেন।\n\n_বন্ধ করতে লিখুন:_ *cricket over off*`;
      return { handled: true, action: 'over_on', reply };
    }

    if (isOverOff) {
      await query(
        `UPDATE cricket_alert_subscribers 
         SET over_alerts = 0 
         WHERE session_id = ? AND user_jid = ?`,
        [sessionId, userJid]
      );
      const reply = `🔕 *প্রতি ওভার শেষের স্কোর অ্যালার্ট বন্ধ করা হয়েছে।*\n\nএখন শুধু উইকেট পতন, ৫০/১০০ রান মাইলস্টোন, রুদ্ধশ্বাস ফিনিশ ও ফলাফল আপডেট পাবেন।\n\n_পুনরায় চালু করতে লিখুন:_ *cricket over on*`;
      return { handled: true, action: 'over_off', reply };
    }

    // --- Action: Status ---
    if (isStatus) {
      const rows = await query(
        'SELECT is_active, team_filter, match_id, match_title, over_alerts, subscribed_at FROM cricket_alert_subscribers WHERE session_id = ? AND user_jid = ? LIMIT 1',
        [sessionId, userJid]
      );

      if (rows && rows.length > 0 && rows[0].is_active) {
        let coverageDesc = '';
        if (rows[0].match_id && rows[0].match_title) {
          coverageDesc = `🎯 নির্ধারিত ম্যাচ: *${rows[0].match_title}* (Single Match Mode)`;
        } else if (rows[0].team_filter && rows[0].team_filter !== 'all') {
          coverageDesc = `🎯 টার্গেটেড টিম: *${rows[0].team_filter.toUpperCase()}*`;
        } else {
          coverageDesc = `🎯 কভারেজ: *সকল ম্যাচ (All Live Matches)*`;
        }

        const overStatus = rows[0].over_alerts ? 'সক্রিয় (ON)' : 'নিষ্ক্রিয় (OFF)';
        const reply = `📊 *ক্রিকেট অ্যালার্ট স্ট্যাটাস: সক্রিয় (ACTIVE)*\n\n${coverageDesc}\n🔔 নোটিফিকেশন: *উইকেট পতন, ৫০/১০০ মাইলস্টোন, রোমাঞ্চকর ওভার ও ম্যাচ ফিনিশ*\n📌 প্রতি ওভার স্কোরবোর্ড: *${overStatus}*\n\n_ওভার অ্যালার্ট টগল করতে:_ *cricket over on* / *off*\n_নতুন কোনো ম্যাচ বেছে নিতে:_ *cricket alert list*\n_অ্যালার্ট বন্ধ করতে:_ *cricket alert stop*`;
        return { handled: true, action: 'status', reply };
      } else {
        const reply = `ℹ️ *ক্রিকেট অ্যালার্ট বর্তমানে নিষ্ক্রিয় (INACTIVE)*\n\nলাইভ ম্যাচের তাৎক্ষণিক উইকেট ও মাইলস্টোন অ্যালার্ট চালু করতে লিখুন:\n👉 *cricket alert list* (চলতি ম্যাচের তালিকা থেকে ১টি বেছে নিতে)\n👉 *cricket alert all* (সব ম্যাচের অ্যালার্ট পেতে)`;
        return { handled: true, action: 'status', reply };
      }
    }

    // --- Action: Render Live Matches List Menu ---
    if (isList) {
      const menuText = await this.renderLiveMatchesMenu();
      return { handled: true, action: 'list', reply: menuText };
    }

    // --- Action: Single Match Selection by Number ---
    if (matchIndex) {
      const activeMatches = await this.getActiveMatchesList();
      if (!activeMatches || activeMatches.length === 0) {
        return {
          handled: true,
          action: 'no_matches',
          reply: `🏏 বর্তমানে কোনো লাইভ ম্যাচ পাওয়া যায়নি। নতুন কোনো খেলা শুরু হলে আবার ট্রাই করুন।\n\n_সব খেলার অ্যালার্ট অন রাখতে লিখুন:_ *cricket alert all*`
        };
      }

      if (matchIndex < 1 || matchIndex > activeMatches.length) {
        return {
          handled: true,
          action: 'invalid_index',
          reply: `⚠️ দুঃখিত! *${matchIndex}* নম্বরের কোনো ম্যাচ তালিকায় নেই।\n\nচলতি খেলার তালিকা দেখতে লিখুন: *cricket alert list* (১ থেকে ${Math.min(activeMatches.length, 7)} পর্যন্ত যে কোনো নম্বর নির্বাচন করুন)`
        };
      }

      const targetMatch = activeMatches[matchIndex - 1];
      const matchIdStr = String(targetMatch.id);
      const matchTitle = `${targetMatch.team1} বনাম ${targetMatch.team2}`;
      const formatStr = targetMatch.matchDesc || targetMatch.format || '';

      await query(
        `INSERT INTO cricket_alert_subscribers 
          (session_id, phone_number, user_jid, name, team_filter, match_id, match_title, is_group, over_alerts, is_active, subscribed_at)
         VALUES (?, ?, ?, ?, 'single', ?, ?, ?, 1, 1, NOW())
         ON DUPLICATE KEY UPDATE 
          team_filter = 'single',
          match_id = VALUES(match_id),
          match_title = VALUES(match_title),
          over_alerts = 1,
          is_active = 1,
          unsubscribed_at = NULL,
          updated_at = NOW()`,
        [sessionId, phoneNumber, userJid, name, matchIdStr, matchTitle, isGroup ? 1 : 0]
      );

      const reply = `✅ *${matchTitle}* ${formatStr ? `(${formatStr})` : ''} *ম্যাচের লাইভ অ্যালার্ট চালু হয়েছে!*
━━━━━━━━━━━━━━━━━━━━━
🎯 আপনি শুধুমাত্র এই নির্দিষ্ট ম্যাচের তাৎক্ষণিক আপডেট পাবেন:
• 💥 *প্রতিটি উইকেট পতন (Wickets)*
• 📌 *প্রতি ওভার শেষের সংক্ষিপ্ত স্কোরকার্ড (Over Summaries)*
• 💯 *৫০ ও ১০০ রান মাইলস্টোন*
• ⚡ *শেষ ওভারের রোমাঞ্চকর পরিস্থিতি*
• 🏆 *চূড়ান্ত ফলাফল (Match Result)*

ℹ️ *নোট:* ম্যাচটি শেষ হওয়ামাত্রই এই সিঙ্গেল ম্যাচ অ্যালার্ট স্বয়ংক্রিয়ভাবে সমাপ্ত হবে।
🔔 _বন্ধ করতে যেকোনো সময় লিখুন:_ *cricket alert stop*`;

      return { handled: true, action: 'subscribed_single', reply };
    }

    // --- Action: Opt-in (All matches or Team specific) ---
    if (isOptIn) {
      let teamFilter = 'all';
      const teamMatch = clean.match(/(?:alert|on)\s+([a-z0-9]{2,15})$/i) || clean.match(/cricket\s+([a-z0-9]{2,15})\s+alert/i);
      if (teamMatch && !['on', 'all', 'yes', 'start', 'চালু'].includes(teamMatch[1].toLowerCase())) {
        teamFilter = teamMatch[1].toLowerCase();
      }

      await query(
        `INSERT INTO cricket_alert_subscribers 
          (session_id, phone_number, user_jid, name, team_filter, match_id, match_title, is_group, over_alerts, is_active, subscribed_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, 1, NOW())
         ON DUPLICATE KEY UPDATE 
          team_filter = VALUES(team_filter),
          match_id = NULL,
          match_title = NULL,
          over_alerts = VALUES(over_alerts),
          is_active = 1,
          unsubscribed_at = NULL,
          updated_at = NOW()`,
        [sessionId, phoneNumber, userJid, name, teamFilter, isGroup ? 1 : 0, isGroup ? 1 : 0]
      );

      const teamDesc = teamFilter === 'all'
        ? 'সকল আন্তর্জাতিক ও প্রধান টি-টোয়েন্টি/আইপিএল ম্যাচ'
        : `শুধুমাত্র *${teamFilter.toUpperCase()}*-এর ম্যাচ`;

      const reply = `🏏 *লাইভ ক্রিকেট অ্যালার্ট সফলভাবে সক্রিয় করা হয়েছে!*
━━━━━━━━━━━━━━━━━━━━━
✅ আপনি এই চ্যাটে লাইভ খেলার তাৎক্ষণিক নোটিফিকেশন পাবেন:
• 🎯 *প্রতিটি উইকেট পতন (Wicket Alerts)*
• 💯 *হাফ-সেঞ্চুরি ও সেঞ্চুরি (50/100 Milestones)*
• ⚡ *শেষ ওভারের রুদ্ধশ্বাস ফিনিশ (Nail-biting Finish)*
• 🏆 *ম্যাচের চূড়ান্ত ফলাফল (Match Results)*
• 📌 *প্রতি ওভার সমাপ্তির স্কোর:* ${isGroup ? '*চালু (ON)*' : '_চালু করতে লিখুন "cricket over on"_'}

📌 কভারেজ: *${teamDesc}*
💡 _নির্দিষ্ট ১টি ম্যাচের অ্যালার্ট সেট করতে লিখুন:_ *cricket alert list*
🔔 _অ্যালার্ট বন্ধ করতে লিখুন:_ *cricket alert stop*`;

      return { handled: true, action: 'subscribed', reply };
    }

    return { handled: false };
  }

  /**
   * Main Cycle: Checks live matches and triggers alerts if major cricket events occur
   */
  async checkLiveMatchesCycle() {
    if (this.isChecking) return;
    this.isChecking = true;

    try {
      // 1. Verify active subscribers exist
      const hasSubs = await this.hasActiveSubscribers();
      if (!hasSubs) {
        this.isChecking = false;
        return;
      }

      // 2. Fetch live matches from Cricket Engine
      const allMatches = await cricketScoreService.getAllMatches(true);
      if (!allMatches || allMatches.length === 0) {
        this.isChecking = false;
        return;
      }

      // Filter matches that are in-progress or recently completed
      const activeMatches = allMatches.filter(m => {
        const state = String(m.state || '').toLowerCase();
        const status = String(m.status || '').toLowerCase();
        return state === 'in progress' || state === 'live' || state === 'complete' ||
               status.includes('need') || status.includes('trail') || status.includes('lead') ||
               status.includes('opt') || status.includes('chose') || status.includes('won by');
      });

      for (const match of activeMatches) {
        await this.inspectMatchForEvents(match);
      }
    } catch (err) {
      logger.warn(`[CricketAlertService] checkLiveMatchesCycle warning: ${err.message}`);
    } finally {
      this.isChecking = false;
    }
  }

  /**
   * Inspect a single match and compare against its last known state to detect events
   */
  async inspectMatchForEvents(match) {
    if (!match || !match.id) return;
    const matchId = String(match.id);
    const score = match.score || {};

    const t1Inngs = score.team1Score?.inngs1 || {};
    const t2Inngs = score.team2Score?.inngs1 || {};
    const t1Inngs2 = score.team1Score?.inngs2 || {};
    const t2Inngs2 = score.team2Score?.inngs2 || {};

    // Determine current active innings and scores
    const t1Wkts = (t1Inngs2.wickets !== undefined ? t1Inngs2.wickets : t1Inngs.wickets) || 0;
    const t2Wkts = (t2Inngs2.wickets !== undefined ? t2Inngs2.wickets : t2Inngs.wickets) || 0;
    const t1Runs = (t1Inngs2.runs !== undefined ? t1Inngs2.runs : t1Inngs.runs) || 0;
    const t2Runs = (t2Inngs2.runs !== undefined ? t2Inngs2.runs : t2Inngs.runs) || 0;
    const t1Overs = (t1Inngs2.overs !== undefined ? t1Inngs2.overs : t1Inngs.overs) || 0;
    const t2Overs = (t2Inngs2.overs !== undefined ? t2Inngs2.overs : t2Inngs.overs) || 0;

    // Detect currently batting team & active innings for over calculations
    let activeInngs = null;
    let activeTeam = '';
    let maxInningsId = -1;

    const candidates = [
      { team: match.team1, inngs: score.team1Score?.inngs1 },
      { team: match.team2, inngs: score.team2Score?.inngs1 },
      { team: match.team1, inngs: score.team1Score?.inngs2 },
      { team: match.team2, inngs: score.team2Score?.inngs2 },
    ];

    for (const c of candidates) {
      if (c.inngs && c.inngs.inningsId !== undefined && c.inngs.inningsId > maxInningsId) {
        maxInningsId = c.inngs.inningsId;
        activeInngs = c.inngs;
        activeTeam = c.team;
      }
    }

    const currentCompletedOver = activeInngs ? Math.floor(activeInngs.overs || 0) : 0;

    const prevState = this.matchStateTracker.get(matchId);

    // Initial baseline setup on first encounter
    if (!prevState) {
      const initialInngsOvers = {};
      if (maxInningsId > 0) {
        initialInngsOvers[maxInningsId] = currentCompletedOver;
      }
      this.matchStateTracker.set(matchId, {
        state: match.state,
        status: match.status,
        t1Wkts,
        t2Wkts,
        t1Runs,
        t2Runs,
        t1Overs,
        t2Overs,
        inngsOvers: initialInngsOvers,
        lastCompletedOver: currentCompletedOver,
        notifiedMilestones: new Set(),
        updatedAt: Date.now()
      });
      return;
    }

    const matchName = `${match.team1} vs ${match.team2}`;
    const seriesTitle = match.seriesName ? `[${match.seriesName}]` : '';

    // ==========================================
    // 1. EVENT: WICKET FALLEN (উইকেট পতন)
    // ==========================================
    let wicketFallen = false;
    let battingTeam = '';
    let bowlingTeam = '';
    let currentScoreStr = '';
    let newWkts = 0;

    if (t1Wkts > prevState.t1Wkts && t1Wkts <= 10) {
      wicketFallen = true;
      battingTeam = match.team1;
      bowlingTeam = match.team2;
      newWkts = t1Wkts;
      currentScoreStr = `${t1Runs}/${t1Wkts} (${t1Overs} ov)`;
    } else if (t2Wkts > prevState.t2Wkts && t2Wkts <= 10) {
      wicketFallen = true;
      battingTeam = match.team2;
      bowlingTeam = match.team1;
      newWkts = t2Wkts;
      currentScoreStr = `${t2Runs}/${t2Wkts} (${t2Overs} ov)`;
    }

    if (wicketFallen) {
      const eventKey = `${matchId}_w_${battingTeam.toLowerCase().replace(/\s+/g, '_')}_${newWkts}`;
      if (!this.sentEventsCache.has(eventKey) && !(await this.isEventDispatched(matchId, eventKey))) {
        // Fetch real-time mini-score from Cricbuzz for out details
        let lastWicketText = '';
        let targetText = '';
        let bowlerText = '';

        try {
          const mini = await cricketScoreService.fetchMatchMiniScore(matchId);
          if (mini && mini.miniscore) {
            const ms = mini.miniscore;
            if (ms.lastWicket) lastWicketText = ms.lastWicket;
            const targetVal = ms.target || (match.score?.team1Score?.inngs1?.runs && maxInningsId > 1 ? match.score.team1Score.inngs1.runs + 1 : null);
            if (targetVal && maxInningsId > 1) {
              let reqStr = '';
              if (ms.status && (ms.status.toLowerCase().includes('need') || ms.status.toLowerCase().includes('require'))) {
                reqStr = ` (${ms.status})`;
              } else if (activeInngs?.runs !== undefined) {
                const diff = targetVal - activeInngs.runs;
                if (diff > 0) reqStr = ` (প্রয়োজন ${diff} রান)`;
              }
              targetText = `\n🎯 *টার্গেট:* ${targetVal}${reqStr}`;
            }
            if (ms.bowlerStriker?.name) {
              bowlerText = `\n🎳 *বোলার:* ${ms.bowlerStriker.name} (${ms.bowlerStriker.overs}-${ms.bowlerStriker.maidens || 0}-${ms.bowlerStriker.runs}-${ms.bowlerStriker.wickets})`;
            }
          }
        } catch (_) {}

        const outLine = lastWicketText ? `💥 *আউট:* ${lastWicketText}\n` : '';
        const alertMsg = `🎯 *WICKET ALERT! | ${battingTeam} বনাম ${bowlingTeam}*\n${seriesTitle}\n━━━━━━━━━━━━━━━━━━━━━\n${outLine}📊 *${battingTeam} স্কোর:* *${currentScoreStr}*${bowlerText}${targetText}\n━━━━━━━━━━━━━━━━━━━━━\n🔔 _অ্যালার্ট বন্ধ করতে "cricket alert stop" লিখুন_`;

        await this.queueAlert(match, eventKey, 'WICKET', alertMsg);
      }
    }

    // ==========================================
    // 2. EVENT: BATSMAN MILESTONE (৫০ ও ১০০ রান)
    // ==========================================
    try {
      const mini = await cricketScoreService.fetchMatchMiniScore(matchId);
      if (mini && mini.miniscore) {
        const ms = mini.miniscore;
        const batsmen = [ms.batsmanStriker, ms.batsmanNonStriker].filter(Boolean);

        for (const b of batsmen) {
          if (!b.name || !b.runs) continue;
          const r = parseInt(b.runs, 10);
          const bName = b.name.trim();

          // Check 100
          if (r >= 100 && r < 105) {
            const eventKey = `${matchId}_100_${bName.toLowerCase().replace(/\s+/g, '_')}`;
            if (!this.sentEventsCache.has(eventKey) && !prevState.notifiedMilestones.has(eventKey) && !(await this.isEventDispatched(matchId, eventKey))) {
              prevState.notifiedMilestones.add(eventKey);
              const alertMsg = `💯 *CENTURY MILESTONE! | ${bName}*\n${seriesTitle} ${matchName}\n━━━━━━━━━━━━━━━━━━━━━\n⭐ *${bName} দুর্দান্ত সেঞ্চুরি করলেন!* 👑\n🏃 রান: *${b.runs}* (${b.balls} বল, ${b.fours || 0}টি চার, ${b.sixes || 0}টি ছক্কা)\n🏏 স্ট্রাইক রেট: ${b.strikeRate || '100+'}\n━━━━━━━━━━━━━━━━━━━━━\n🔔 _অ্যালার্ট বন্ধ করতে "cricket alert stop" লিখুন_`;
              await this.queueAlert(match, eventKey, 'HUNDRED', alertMsg);
            }
          }
          // Check 50
          else if (r >= 50 && r < 55) {
            const eventKey = `${matchId}_50_${bName.toLowerCase().replace(/\s+/g, '_')}`;
            if (!this.sentEventsCache.has(eventKey) && !prevState.notifiedMilestones.has(eventKey) && !(await this.isEventDispatched(matchId, eventKey))) {
              prevState.notifiedMilestones.add(eventKey);
              const alertMsg = `⭐ *HALF-CENTURY! | ${bName}*\n${seriesTitle} ${matchName}\n━━━━━━━━━━━━━━━━━━━━━\n🔥 *${bName} অর্ধ-শতক (৫০ রান) পূর্ণ করলেন!*\n🏃 রান: *${b.runs}* (${b.balls} বল, ${b.fours || 0}টি চার, ${b.sixes || 0}টি ছক্কা)\n🏏 স্ট্রাইক রেট: ${b.strikeRate || '100+'}\n━━━━━━━━━━━━━━━━━━━━━\n🔔 _অ্যালার্ট বন্ধ করতে "cricket alert stop" লিখুন_`;
              await this.queueAlert(match, eventKey, 'FIFTY', alertMsg);
            }
          }
        }
      }
    } catch (_) {}

    // ==========================================
    // 3. EVENT: CLOSE FINISH THRILLER (শেষ ওভারের থ্রিল)
    // ==========================================
    if (t2Runs > 0 && t2Overs >= 17) {
      try {
        const mini = await cricketScoreService.fetchMatchMiniScore(matchId);
        if (mini && mini.miniscore && mini.miniscore.remRunsToWin !== undefined) {
          const remRuns = parseInt(mini.miniscore.remRunsToWin, 10);
          const remOvers = parseFloat(mini.miniscore.oversRem || '0');
          if (remRuns > 0 && remRuns <= 25 && remOvers <= 2.0 && remOvers > 0) {
            const eventKey = `${matchId}_close_finish_thrill`;
            if (!this.sentEventsCache.has(eventKey) && !(await this.isEventDispatched(matchId, eventKey))) {
              const alertMsg = `⚡ *ROMAANCHAK FINISH! | ${matchName}*\n${seriesTitle}\n━━━━━━━━━━━━━━━━━━━━━\n🔥 *রুদ্ধশ্বাস সমাপ্তির মুখে ম্যাচ!*\n🎯 জয়ের জন্য প্রয়োজন: *${remOvers} ওভারে ${remRuns} রান!* (উইকেট হাতে: ${10 - t2Wkts})\n━━━━━━━━━━━━━━━━━━━━━\n🔔 _অ্যালার্ট বন্ধ করতে "cricket alert stop" লিখুন_`;
              await this.queueAlert(match, eventKey, 'CLOSE_FINISH', alertMsg);
            }
          }
        }
      } catch (_) {}
    }

    // ==========================================
    // 4. EVENT: OVER-BY-OVER SCORE SUMMARY (প্রতি ওভার সমাপ্তির স্কোরকার্ড)
    // ==========================================
    const prevInngsOver = (prevState.inngsOvers && prevState.inngsOvers[maxInningsId] !== undefined)
      ? prevState.inngsOvers[maxInningsId]
      : (prevState.lastCompletedOver && maxInningsId === 1 ? prevState.lastCompletedOver : 0);

    if (activeInngs && currentCompletedOver > prevInngsOver && currentCompletedOver > 0) {
      const eventKey = `${matchId}_inngs${maxInningsId}_ov_${currentCompletedOver}`;
      if (!this.sentEventsCache.has(eventKey) && !(await this.isEventDispatched(matchId, eventKey))) {
        let batsStr = '';
        let bowlerStr = '';
        let partnershipStr = '';
        let crrStr = '';
        let targetLine = '';

        try {
          const mini = await cricketScoreService.fetchMatchMiniScore(matchId);
          if (mini && mini.miniscore) {
            const ms = mini.miniscore;
            if (ms.batsmanStriker?.name) {
              batsStr += `\n🏃 *${ms.batsmanStriker.name}:* ${ms.batsmanStriker.runs}* (${ms.batsmanStriker.balls}b, ${ms.batsmanStriker.fours || 0}x4, ${ms.batsmanStriker.sixes || 0}x6)`;
            }
            if (ms.batsmanNonStriker?.name) {
              batsStr += `\n🏃 *${ms.batsmanNonStriker.name}:* ${ms.batsmanNonStriker.runs}* (${ms.batsmanNonStriker.balls}b, ${ms.batsmanNonStriker.fours || 0}x4, ${ms.batsmanNonStriker.sixes || 0}x6)`;
            }
            if (ms.bowlerStriker?.name) {
              bowlerStr = `\n🎳 *বোলার:* ${ms.bowlerStriker.name} (${ms.bowlerStriker.overs}-${ms.bowlerStriker.maidens || 0}-${ms.bowlerStriker.runs}-${ms.bowlerStriker.wickets})`;
            }
            if (ms.partnerShip?.runs !== undefined && ms.partnerShip.balls > 0) {
              partnershipStr = `\n🤝 *পার্টনারশিপ:* ${ms.partnerShip.runs} রান (${ms.partnerShip.balls} বল)`;
            }
            if (ms.currentRunRate) {
              crrStr = ` | CRR: ${ms.currentRunRate}`;
            }
            const targetVal = ms.target || (match.score?.team1Score?.inngs1?.runs && maxInningsId > 1 ? match.score.team1Score.inngs1.runs + 1 : null);
            if (targetVal && maxInningsId > 1) {
              let reqStr = '';
              if (ms.status && (ms.status.toLowerCase().includes('need') || ms.status.toLowerCase().includes('require'))) {
                reqStr = ` (${ms.status})`;
              } else if (activeInngs?.runs !== undefined) {
                const diff = targetVal - activeInngs.runs;
                if (diff > 0) reqStr = ` (প্রয়োজন ${diff} রান)`;
              }
              targetLine = `\n🎯 *টার্গেট:* ${targetVal}${reqStr}`;
            }
          }
        } catch (_) {}

        const alertMsg = `📌 *END OF OVER ${currentCompletedOver} | ${matchName}*\n${seriesTitle}\n━━━━━━━━━━━━━━━━━━━━━\n📊 *${activeTeam}:* *${activeInngs.runs}/${activeInngs.wickets || 0}* (${currentCompletedOver}.0 ov)${crrStr}${batsStr}${bowlerStr}${partnershipStr}${targetLine}\n━━━━━━━━━━━━━━━━━━━━━\n🔔 _অ্যালার্ট বন্ধ করতে "cricket alert stop" লিখুন_`;

        await this.queueAlert(match, eventKey, 'OVER_END', alertMsg, false);
      }
    }

    // ==========================================
    // 5. EVENT: MATCH RESULT (ম্যাচ সমাপ্তি)
    // ==========================================
    const isComplete = String(match.state || '').toLowerCase() === 'complete' ||
                       String(match.status || '').toLowerCase().includes('won by') ||
                       String(match.status || '').toLowerCase().includes('match tied');

    if (isComplete && prevState.state !== 'Complete') {
      const eventKey = `${matchId}_final_result`;
      if (!this.sentEventsCache.has(eventKey) && !(await this.isEventDispatched(matchId, eventKey))) {
        let t1Summary = `${match.team1}: ${t1Runs}/${t1Wkts} (${t1Overs} ov)`;
        let t2Summary = `${match.team2}: ${t2Runs}/${t2Wkts} (${t2Overs} ov)`;

        const alertMsg = `🏆 *MATCH RESULT! | ${matchName}*\n${seriesTitle}\n━━━━━━━━━━━━━━━━━━━━━\n🎉 *${match.status}*\n\n📊 *স্কোরকার্ড:*\n• ${t1Summary}\n• ${t2Summary}\n━━━━━━━━━━━━━━━━━━━━━\n🔔 _পরবর্তী ম্যাচের জন্য আপনার অ্যালার্ট সক্রিয় থাকবে_`;

        await this.queueAlert(match, eventKey, 'RESULT', alertMsg, true);
      }
    }

    // Update match state in tracker
    const updatedInngsOvers = { ...(prevState.inngsOvers || {}) };
    if (maxInningsId > 0) {
      updatedInngsOvers[maxInningsId] = Math.max(currentCompletedOver, updatedInngsOvers[maxInningsId] || 0);
    }

    this.matchStateTracker.set(matchId, {
      state: match.state,
      status: match.status,
      t1Wkts,
      t2Wkts,
      t1Runs,
      t2Runs,
      t1Overs,
      t2Overs,
      inngsOvers: updatedInngsOvers,
      lastCompletedOver: currentCompletedOver,
      notifiedMilestones: prevState.notifiedMilestones || new Set(),
      updatedAt: Date.now()
    });
  }

  /**
   * Check if an event was already dispatched and saved in database
   */
  async isEventDispatched(matchId, eventKey) {
    if (this.sentEventsCache.has(eventKey)) return true;
    try {
      await this.ensureSchema();
      const rows = await query(
        'SELECT id FROM cricket_alert_events WHERE match_id = ? AND event_key = ? LIMIT 1',
        [String(matchId), String(eventKey)]
      );
      if (rows && rows.length > 0) {
        this.sentEventsCache.add(eventKey);
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  /**
   * Record and dispatch a new cricket alert to all relevant subscribers
   */
  async queueAlert(match, eventKey, eventType, alertMessage, isFinalResult = false) {
    this.sentEventsCache.add(eventKey);

    // Save event in database
    try {
      await this.ensureSchema();
      await query(
        `INSERT IGNORE INTO cricket_alert_events (match_id, event_key, event_type, match_name, alert_text)
         VALUES (?, ?, ?, ?, ?)`,
        [String(match.id), String(eventKey), String(eventType), `${match.team1} vs ${match.team2}`, alertMessage]
      );
    } catch (err) {
      logger.warn(`[CricketAlertService] Save event warning: ${err.message}`);
    }

    // Push into dispatch queue
    this.dispatchQueue.push({
      match,
      eventKey,
      eventType,
      alertMessage,
      isFinalResult
    });

    this.processDispatchQueue().catch(() => {});
  }

  /**
   * Process alert dispatch queue with Anti-Ban Jitter Pacing
   */
  async processDispatchQueue() {
    if (this.isDispatching || this.dispatchQueue.length === 0) return;
    this.isDispatching = true;

    while (this.dispatchQueue.length > 0) {
      const item = this.dispatchQueue.shift();
      try {
        await this.broadcastToSubscribers(item.match, item.alertMessage, item.isFinalResult, item.eventType);
      } catch (err) {
        logger.error(`[CricketAlertService Dispatch Error]: ${err.message}`);
      }
      await sleep(1000);
    }

    this.isDispatching = false;
  }

  /**
   * Broadcast alert message to all matching subscribers across active sessions
   */
  async broadcastToSubscribers(match, message, isFinalResult = false, eventType = null) {
    if (!this.baileysService) {
      logger.warn('[CricketAlertService] BaileysService instance not attached.');
      return;
    }

    await this.ensureSchema();

    const subscribers = await query(
      `SELECT id, session_id, user_jid, phone_number, team_filter, match_id, match_title, is_group, over_alerts 
       FROM cricket_alert_subscribers 
       WHERE is_active = 1`
    );

    if (!subscribers || subscribers.length === 0) return;

    const t1Norm = String(match.team1 || '').toLowerCase();
    const t2Norm = String(match.team2 || '').toLowerCase();
    const t1SNorm = String(match.team1Short || '').toLowerCase();
    const t2SNorm = String(match.team2Short || '').toLowerCase();

    // Separate groups from individual chats for anti-ban pacing
    const groupSubs = [];
    const directSubs = [];

    for (const sub of subscribers) {
      let matches = false;

      // 1. Single match subscriber check
      if (sub.match_id) {
        if (String(sub.match_id) === String(match.id)) {
          // If it's an over-by-over update, check over_alerts setting
          if (eventType === 'OVER_END') {
            matches = sub.over_alerts !== 0;
          } else {
            matches = true;
          }
        }
      } else {
        // 2. Team filter or all check
        const filter = String(sub.team_filter || 'all').toLowerCase();
        let teamMatches = false;

        if (filter === 'all') {
          teamMatches = true;
        } else if (
          t1Norm.includes(filter) || t2Norm.includes(filter) ||
          t1SNorm === filter || t2SNorm === filter
        ) {
          teamMatches = true;
        }

        if (teamMatches) {
          if (eventType === 'OVER_END') {
            // For general subscribers, over summaries are enabled for groups and users who opted in
            matches = sub.is_group === 1 || sub.over_alerts === 1;
          } else {
            matches = true;
          }
        }
      }

      if (matches) {
        if (sub.is_group || sub.user_jid.endsWith('@g.us')) {
          groupSubs.push(sub);
        } else {
          directSubs.push(sub);
        }
      }
    }

    if (groupSubs.length === 0 && directSubs.length === 0) return;

    logger.info(`[CricketAlert Broadcast] (${eventType || 'ALERT'}) Sending to ${groupSubs.length} group(s) & ${directSubs.length} direct user(s)...`);

    // Helper to format text with completion note for single-match subscribers
    const prepareText = (sub) => {
      if (isFinalResult && sub.match_id && String(sub.match_id) === String(match.id)) {
        return message + `\n\n🏁 _এই ম্যাচটি সমাপ্ত হওয়ায় আপনার সিঙ্গেল ম্যাচ অ্যালার্ট সম্পন্ন হয়েছে। নতুন কোনো ম্যাচের অ্যালার্ট চালু করতে লিখুন:_ *cricket alert list*`;
      }
      return message;
    };

    // 1. Send to groups immediately (low ban risk, high reach)
    for (const sub of groupSubs) {
      const socket = this.baileysService.sessions?.get(sub.session_id)?.socket;
      if (socket) {
        try {
          const text = prepareText(sub);
          await this.baileysService.sendTextMessage(sub.session_id, sub.user_jid, text);
          await query('UPDATE cricket_alert_subscribers SET last_alert_sent_at = NOW() WHERE id = ?', [sub.id]);

          // Auto-deactivate single match subscriber upon final result
          if (isFinalResult && sub.match_id && String(sub.match_id) === String(match.id)) {
            await query('UPDATE cricket_alert_subscribers SET is_active = 0, unsubscribed_at = NOW() WHERE id = ?', [sub.id]).catch(() => {});
          }
        } catch (e) {
          logger.warn(`[CricketAlert Group Send Fail]: ${e.message}`);
        }
      }
    }

    // 2. Send to individual chats with Anti-Ban Jitter (1.5 - 3.5 seconds delay between sends)
    for (const sub of directSubs) {
      const socket = this.baileysService.sessions?.get(sub.session_id)?.socket;
      if (socket) {
        try {
          const text = prepareText(sub);
          await this.baileysService.sendTextMessage(sub.session_id, sub.user_jid, text);
          await query('UPDATE cricket_alert_subscribers SET last_alert_sent_at = NOW() WHERE id = ?', [sub.id]);

          // Auto-deactivate single match subscriber upon final result
          if (isFinalResult && sub.match_id && String(sub.match_id) === String(match.id)) {
            await query('UPDATE cricket_alert_subscribers SET is_active = 0, unsubscribed_at = NOW() WHERE id = ?', [sub.id]).catch(() => {});
          }
        } catch (e) {
          logger.warn(`[CricketAlert Direct Send Fail]: ${e.message}`);
        }
        // Human-like jitter delay
        const jitterMs = 1500 + Math.floor(Math.random() * 2000);
        await sleep(jitterMs);
      }
    }
  }
}

module.exports = new CricketAlertService();
