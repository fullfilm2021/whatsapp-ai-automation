/**
 * Job Alert & Exam Tracker Auto-Broadcast Service
 * 100% Anti-Spam & Anti-Ban Safe Architecture:
 * - Strictly Opt-in / Subscriber Model (Never sends unsolicited spam)
 * - Human-like Jitter Pacing (12-25 seconds dynamic delay between sends)
 * - Dynamic Spintax & AI Greeting Variation (No identical message hashes)
 * - One-word Instant Opt-out ('STOP' removes subscriber immediately)
 * - Session-Isolated: Only runs for sessions with job_alert_enabled = 1
 */

const { query } = require('../config/database');
const logger = require('../utils/logger');
const { formatJid, normalizePhoneNumber } = require('../utils/helpers');

// Robust inline sleep helper
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

class JobAlertService {
  constructor() {
    this.schemaInitialized = false;
    this.isBroadcasting = false;
    this.broadcastQueue = [];
    this.activeBroadcasts = new Map();
    this.ensureSchema().catch(() => { });
  }

  /**
   * Ensure database tables exist for Job Alert subscriptions & tracking
   */
  async ensureSchema() {
    if (this.schemaInitialized) return;
    try {
      // 1. Ensure sessions table has job_alert_enabled column
      const cols = await query(`
        SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'sessions' AND COLUMN_NAME = 'job_alert_enabled'
      `);
      if (!cols || cols.length === 0) {
        await query(`
          ALTER TABLE sessions 
          ADD COLUMN job_alert_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER gemini_enabled
        `);
        logger.info('[JobAlert] Auto-added job_alert_enabled column to sessions table.');
      }

      // 2. Create job_subscribers table
      await query(`
        CREATE TABLE IF NOT EXISTS job_subscribers (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL,
          phone_number VARCHAR(32) NOT NULL,
          user_jid VARCHAR(128) NOT NULL,
          name VARCHAR(128) NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          subscribed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          unsubscribed_at DATETIME NULL,
          last_alert_sent_at DATETIME NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_session_phone (session_id, phone_number),
          INDEX idx_session_active (session_id, is_active)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 3. Create job_alert_logs table to track sent notices and prevent duplicate sends
      await query(`
        CREATE TABLE IF NOT EXISTS job_alert_logs (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL,
          subscriber_id BIGINT NOT NULL,
          phone_number VARCHAR(32) NOT NULL,
          job_title VARCHAR(255) NOT NULL,
          doc_id INT NULL,
          source_type VARCHAR(64) NOT NULL DEFAULT 'knowledge_base',
          sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY idx_sub_job (subscriber_id, job_title(120)),
          INDEX idx_session_sent (session_id, sent_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 4. Auto-repair any subscriber user_jid that was stored as @lid or invalid format
      await query(`
        UPDATE job_subscribers 
        SET user_jid = CONCAT(
          CASE 
            WHEN LENGTH(phone_number) = 10 AND phone_number REGEXP '^[6-9]' THEN CONCAT('91', phone_number)
            ELSE phone_number
          END,
          '@s.whatsapp.net'
        ) 
        WHERE user_jid LIKE '%@lid' OR user_jid NOT LIKE '%@s.whatsapp.net'
      `).catch(() => { });

      this.schemaInitialized = true;
      logger.info('✓ [JobAlert Service] Schema initialization verified.');
    } catch (err) {
      logger.warn(`[JobAlert ensureSchema notice]: ${err.message}`);
    }
  }

  /**
   * Check if a session has Job Alert enabled
   * @param {string} sessionId
   * @returns {Promise<boolean>}
   */
  async isJobAlertEnabled(sessionId) {
    if (!sessionId) return false;
    try {
      const rows = await query('SELECT job_alert_enabled FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      return Boolean(rows && rows.length > 0 && rows[0].job_alert_enabled === 1);
    } catch (e) {
      return false;
    }
  }

  /**
   * Subscribe user to Job Alerts (Opt-in)
   * @param {string} sessionId 
   * @param {string} phoneNumber 
   * @param {string} userJid 
   * @param {string} [name] 
   */
  async subscribe(sessionId, phoneNumber, userJid, name = null) {
    await this.ensureSchema();
    let cleanPhone = normalizePhoneNumber(phoneNumber) || phoneNumber.replace(/[^0-9]/g, '');
    if (cleanPhone.length === 10 && /^[6-9]\d{9}$/.test(cleanPhone)) {
      cleanPhone = '91' + cleanPhone;
    }
    const jid = formatJid(cleanPhone) || `${cleanPhone}@s.whatsapp.net`;

    await query(`
      INSERT INTO job_subscribers (session_id, phone_number, user_jid, name, is_active, subscribed_at, unsubscribed_at)
      VALUES (?, ?, ?, ?, 1, NOW(), NULL)
      ON DUPLICATE KEY UPDATE
        user_jid = VALUES(user_jid),
        name = COALESCE(VALUES(name), name),
        is_active = 1,
        unsubscribed_at = NULL,
        updated_at = NOW()
    `, [sessionId, cleanPhone, jid, name]);

    logger.info(`✓ [JobAlert] User ${cleanPhone} subscribed successfully for session ${sessionId}`);
    return true;
  }

  /**
   * Unsubscribe user from Job Alerts (Opt-out)
   * @param {string} sessionId 
   * @param {string} phoneNumber 
   */
  async unsubscribe(sessionId, phoneNumber) {
    await this.ensureSchema();
    const cleanPhone = normalizePhoneNumber(phoneNumber) || phoneNumber.replace(/[^0-9]/g, '');

    const result = await query(`
      UPDATE job_subscribers 
      SET is_active = 0, unsubscribed_at = NOW() 
      WHERE session_id = ? AND phone_number = ?
    `, [sessionId, cleanPhone]);

    const modified = result && result.affectedRows > 0;
    if (modified) {
      logger.info(`✓ [JobAlert] User ${cleanPhone} unsubscribed from session ${sessionId}`);
    }
    return modified;
  }

  /**
   * Check if user is currently active subscriber
   * @param {string} sessionId 
   * @param {string} phoneNumber 
   * @returns {Promise<boolean>}
   */
  async isSubscribed(sessionId, phoneNumber) {
    try {
      const cleanPhone = normalizePhoneNumber(phoneNumber) || phoneNumber.replace(/[^0-9]/g, '');
      const rows = await query(
        'SELECT is_active FROM job_subscribers WHERE session_id = ? AND phone_number = ? LIMIT 1',
        [sessionId, cleanPhone]
      );
      return Boolean(rows && rows.length > 0 && rows[0].is_active === 1);
    } catch (e) {
      return false;
    }
  }

  /**
   * Get total active subscribers count for session
   * @param {string} sessionId 
   * @returns {Promise<number>}
   */
  async getSubscriberCount(sessionId) {
    try {
      const [row] = await query(
        'SELECT COUNT(*) as cnt FROM job_subscribers WHERE session_id = ? AND is_active = 1',
        [sessionId]
      );
      return Number(row?.cnt || 0);
    } catch (e) {
      return 0;
    }
  }

  /**
   * Check incoming message text for Job Alert Opt-in / Opt-out keywords
   * Only triggers if session has job_alert_enabled = 1!
   * @param {string} sessionId 
   * @param {string} text 
   * @param {string} userJid 
   * @param {string} phoneNumber 
   * @param {string} [name] 
   * @returns {Promise<{ handled: boolean, reply?: string, action?: 'subscribed'|'unsubscribed' }>}
   */
  async checkAndHandleChatKeywords(sessionId, text, userJid, phoneNumber, name = null) {
    if (!text || typeof text !== 'string') return { handled: false };
    const clean = text.trim();

    // Check if session has job alerts enabled
    const isEnabled = await this.isJobAlertEnabled(sessionId);
    if (!isEnabled) {
      return { handled: false };
    }

    // 1. Opt-out check (Exact or leading STOP / UNSUBSCRIBE / বন্ধ)
    const optOutRegex = /^(?:stop|unsubscribe|alert\s*off|চাকরি(?:র)?\s*(?:খবর|অ্যালার্ট)\s*বন্ধ|বিজ্ঞপ্তি\s*বন্ধ|স্কলারশিপ\s*বন্ধ|যোজনা\s*বন্ধ)\b/i;
    if (optOutRegex.test(clean)) {
      const wasSubscribed = await this.isSubscribed(sessionId, phoneNumber);
      if (wasSubscribed) {
        await this.unsubscribe(sessionId, phoneNumber);
        const reply = `> 🛑 *নোটিফিকেশন অ্যালার্ট বন্ধ করা হয়েছে!*\n\nআপনার নম্বরে আর কোনো চাকরির বিজ্ঞপ্তি, স্কলারশিপ বা সরকারি প্রকল্পের আপডেট পাঠানো হবে না।\n\nপুনরায় চালু করতে যেকোনো সময় *Job Alert* বা *Scholarship Alert* লিখে পাঠাতে পারেন। ধন্যবাদ!`;
        return { handled: true, action: 'unsubscribed', reply };
      }
    }

    // 2. Opt-in check (JOB ALERT / SCHOLARSHIP / YOJANA / চাকরির খবর / সরকারি প্রকল্প)
    const optInRegex = /^(?:job\s*alert|চাকরি(?:র)?\s*(?:খবর|অ্যালার্ট|নোটিফিকেশন)|alert\s*on|subscribe\s*job|চাকরির\s*আপডেট\s*(?:দাও|চাই|চালু)|scholarship\s*alert|স্কলারশিপ|বৃত্তি|সরকারি\s*(?:যোজনা|প্রকল্প)|yojana\s*alert|scheme\s*alert)\b/i;
    if (optInRegex.test(clean)) {
      await this.subscribe(sessionId, phoneNumber, userJid, name);
      const reply = `> ✅ *Job, Exam, Scholarship & Scheme Alert সফলভাবে সক্রিয় করা হয়েছে!*\n\nএখন থেকে নতুন চাকরির বিজ্ঞপ্তি, পরীক্ষার তারিখ, সরকারি স্কলারশিপ (SVMCM, Oasis, Kanyashree) বা গুরুত্বপূর্ণ সরকারি প্রকল্পের নোটিফিকেশন প্রকাশ পেলে আপনি সবার আগে মেসেজ পাবেন। 📢\n\n📌 *নিয়মাবলী:*\n• আমরা কোনো স্প্যাম মেসেজ পাঠাই না, শুধু অফিশিয়াল নোটিফিকেশন পাঠানো হয়।\n• সার্ভিসটি বন্ধ করতে চাইলে যেকোনো সময় *STOP* লিখে পাঠাবেন।\n\nধন্যবাদ!`;
      return { handled: true, action: 'subscribed', reply };
    }

    return { handled: false };
  }

  /**
   * Safe Anti-Ban Broadcast: Broadcast a Job Notice to Active Subscribers of a Session
   * Uses 12-25s human jitter delay, AI Spintax greeting variation, and duplication prevention.
   * @param {object} baileysService - Baileys service instance
   * @param {string} sessionId - Specific session to broadcast from
   * @param {object} jobData - { title, postName, vacancies, qualification, lastDate, applyUrl, source }
   * @param {number} [docId] - Optional knowledge base doc ID
   */
  async broadcastJobNotice(baileysService, sessionId, jobData, docId = null) {
    if (!baileysService || !sessionId || !jobData || !jobData.title) {
      return { success: false, reason: 'Invalid parameters' };
    }

    await this.ensureSchema();

    // Verify session has job_alert_enabled = 1 and is CONNECTED
    const session = baileysService.sessions?.get(sessionId);
    if (!session || session.status !== 'CONNECTED') {
      logger.info(`[JobAlert Skip] Session ${sessionId} is not connected.`);
      return { success: false, reason: 'Session not connected' };
    }

    const isEnabled = await this.isJobAlertEnabled(sessionId);
    if (!isEnabled) {
      logger.info(`[JobAlert Skip] Session ${sessionId} does not have job_alert_enabled turned on.`);
      return { success: false, reason: 'Job alert disabled for this session' };
    }

    // Fetch active subscribers in reliable order
    const subscribers = await query(
      'SELECT id, phone_number, user_jid, name FROM job_subscribers WHERE session_id = ? AND is_active = 1 ORDER BY id ASC',
      [sessionId]
    );

    if (!subscribers || subscribers.length === 0) {
      logger.info(`[JobAlert] No active subscribers found for session ${sessionId}.`);
      return { success: true, sentCount: 0, totalSubscribers: 0 };
    }

    logger.info(`🚀 [JobAlert Broadcast Started] Session: ${sessionId} | Subscribers: ${subscribers.length} | Notice: "${jobData.title}"`);

    // Initialize full tracking state for UI Live Monitor
    const broadcastId = `bcast_${Date.now()}_${sessionId}`;
    const broadcastState = {
      broadcastId,
      sessionId,
      jobTitle: jobData.title,
      category: jobData.category || 'job',
      source: jobData.source || (jobData.force ? 'manual_broadcast' : 'knowledge_base'),
      startedAt: new Date().toISOString(),
      completedAt: null,
      status: 'IN_PROGRESS',
      totalSubscribers: subscribers.length,
      sentCount: 0,
      skippedCount: 0,
      failedCount: 0,
      pendingCount: subscribers.length,
      currentSubscriber: null,
      nextDelaySeconds: 0,
      etaSeconds: Math.round(subscribers.length * (subscribers.length <= 5 ? 3 : 14)),
      recipients: subscribers.map((s, idx) => ({
        id: s.id,
        phone_number: s.phone_number,
        name: s.name || '',
        index: idx + 1,
        status: 'PENDING',
        sentAt: null,
        error: null
      }))
    };

    this.activeBroadcasts.set(sessionId, broadcastState);
    if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
      baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_progress', broadcastState);
    }

    // Queue in background so caller API responds immediately
    setImmediate(async () => {
      let sentCount = 0;
      let skippedCount = 0;
      let failedCount = 0;

      // Greeting Variations to avoid identical message hashes (Anti-Spam Spintax)
      const GREETINGS_MAP = {
        scholarship: [
          'নমস্কার শিক্ষার্থী বন্ধু! নতুন স্কলারশিপ / বৃত্তির জরুরি বিজ্ঞপ্তি:',
          'হ্যালো! স্কলারশিপের একটি অত্যন্ত গুরুত্বপূর্ণ আপডেট:',
          'জরুরি স্কলারশিপ নোটিফিকেশন! নতুন আবেদন বিজ্ঞপ্তি:',
          'নমস্কার! স্কলারশিপ ও অনুদান সংক্রান্ত অফিশিয়াল আপডেট:'
        ],
        exam: [
          'নমস্কার পরীক্ষার্থী বন্ধু! পরীক্ষার সময়সূচী ও নোটিফিকেশনের জরুরি আপডেট:',
          'হ্যালো! পরীক্ষার গুরুত্বপূর্ণ নোটিশ / অ্যাডমিট কার্ড সংক্রান্ত তথ্য:',
          'জরুরি পরীক্ষার খবর! অফিশিয়াল নোটিফিকেশন আপডেট:',
          'নমস্কার! পরীক্ষা সংক্রান্ত গুরুত্বপূর্ণ অফিশিয়াল ঘোষণা:'
        ],
        scheme: [
          'নমস্কার! সরকারি নতুন জনকল্যাণমূলক প্রকল্প / যোজনার জরুরি আপডেট:',
          'হ্যালো! সরকারি যোজনা ও সুবিধার একটি গুরুত্বপূর্ণ নোটিশ:',
          'জরুরি সরকারি প্রকল্প নোটিফিকেশন! নতুন আপডেট ও সুযোগ:',
          'নমস্কার! সরকারি জনকল্যাণ প্রকল্প সংক্রান্ত অফিশিয়াল ঘোষণা:'
        ],
        university: [
          'নমস্কার শিক্ষার্থী বন্ধু! নেতাজি সুভাষ মুক্ত বিশ্ববিদ্যালয় (NSOU) ও উচ্চশিক্ষা সংক্রান্ত জরুরি আপডেট:',
          'হ্যালো! বিশ্ববিদ্যালয়ের নতুন নোটিশ ও পরীক্ষার সময়সূচীর গুরুত্বপূর্ণ তথ্য:',
          'জরুরি বিশ্ববিদ্যালয় নোটিফিকেশন! NSOU অফিশিয়াল আপডেট:',
          'নমস্কার শিক্ষার্থী বন্ধু! বিশ্ববিদ্যালয় ও অ্যাসাইনমেন্ট সংক্রান্ত জরুরি ঘোষণা:'
        ],
        job: [
          'নমস্কার চাকরিপ্রার্থী বন্ধু! নতুন একটি চাকরির জরুরি নোটিফিকেশন:',
          'হ্যালো! চাকরির একটি অত্যন্ত গুরুত্বপূর্ণ ও নির্ভরযোগ্য আপডেট:',
          'নমস্কার! নতুন ফর্ম ফিলাপ ও নিয়োগের বিজ্ঞপ্তি:',
          'জরুরি চাকরির খবর! অফিশিয়াল নোটিফিকেশন আপডেট:'
        ]
      };

      // Spintax Footer Variations (Rotates across recipients to eliminate duplicate message hashes)
      const FOOTER_VARIATIONS = [
        'ℹ️ _বিস্তারিত তথ্য বা ফর্ম ফিলাপ সংক্রান্ত সহায়তার জন্য এখানে সরাসরি মেসেজ করতে পারেন।_\n> _(অ্যালার্ট বন্ধ করতে যেকোনো সময় *STOP* লিখে পাঠান)_',
        'ℹ️ _ফর্ম ফিলাপ বা যেকোনো সহায়তার প্রয়োজনে নির্দ্বিধায় মেসেজ করুন।_\n> _(বিজ্ঞপ্তি না পেতে চাইলে *STOP* লিখে রিপ্লাই দিন)_',
        'ℹ️ _অফিশিয়াল আবেদন বা তথ্যের প্রয়োজনে আমাদের ইনবক্সে মেসেজ করতে পারেন।_\n> _(মেসেজ বন্ধ করতে পাঠাতে পারেন *STOP*)_',
        'ℹ️ _আরও জানতে বা অনলাইন ফর্ম ফিলাপের জন্য সরাসরি যোগাযোগ করুন।_\n> _(অ্যালার্ট পরিষেবা বন্ধ রাখতে লিখুন *STOP*)_'
      ];

      const category = jobData.category || 'job';
      // Prioritize AI-generated custom greetings and footers specifically created for this alert
      const GREETINGS = (Array.isArray(jobData.aiGreetings) && jobData.aiGreetings.length > 0)
        ? jobData.aiGreetings
        : (GREETINGS_MAP[category] || GREETINGS_MAP.job);
      const FOOTERS = (Array.isArray(jobData.aiFooters) && jobData.aiFooters.length > 0)
        ? jobData.aiFooters
        : FOOTER_VARIATIONS;

      for (let i = 0; i < subscribers.length; i++) {
        const sub = subscribers[i];
        const recipient = broadcastState.recipients.find(rc => rc.id === sub.id);

        try {
          // Update dynamic remaining ETA
          const remaining = subscribers.length - (sentCount + skippedCount + failedCount);
          const avgDelay = subscribers.length <= 5 ? 3 : 14;
          broadcastState.etaSeconds = Math.max(0, remaining * avgDelay);

          // 1. Check if subscriber already received this exact job notice (skip duplicate check if manual broadcast)
          const isManual = Boolean(jobData.force || jobData.source === 'manual_broadcast');
          if (!isManual) {
            const existing = await query(
              'SELECT id FROM job_alert_logs WHERE subscriber_id = ? AND job_title = ? LIMIT 1',
              [sub.id, jobData.title]
            );
            if (existing && existing.length > 0) {
              skippedCount++;
              broadcastState.skippedCount = skippedCount;
              broadcastState.pendingCount = Math.max(0, subscribers.length - sentCount - skippedCount - failedCount);
              if (recipient) {
                recipient.status = 'SKIPPED';
                recipient.error = 'Already received this notice';
              }
              if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
                baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_progress', broadcastState);
              }
              continue;
            }
          }

          // 2. Anti-Ban Human Jitter Delay:
          // For small batches (<= 5 subscribers), use 2-4s so all subscribers receive promptly
          // For larger batches, scale up to 10-18s for maximum anti-ban safety
          if (sentCount > 0) {
            const minDelay = subscribers.length <= 5 ? 2000 : 10000;
            const maxDelay = subscribers.length <= 5 ? 4000 : 18000;
            const jitterMs = Math.floor(Math.random() * (maxDelay - minDelay + 1)) + minDelay;
            logger.info(`[JobAlert Anti-Ban Pacing] Waiting ${(jitterMs / 1000).toFixed(1)}s before sending to subscriber #${i + 1} (${sub.phone_number})...`);

            broadcastState.nextDelaySeconds = Math.round(jitterMs / 1000);
            broadcastState.currentSubscriber = {
              id: sub.id,
              phone: sub.phone_number,
              name: sub.name || '',
              index: i + 1,
              total: subscribers.length,
              status: 'WAITING_DELAY'
            };
            if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
              baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_progress', broadcastState);
            }

            await sleep(jitterMs);
          }

          // 3. Mark current recipient as actively sending
          broadcastState.nextDelaySeconds = 0;
          broadcastState.currentSubscriber = {
            id: sub.id,
            phone: sub.phone_number,
            name: sub.name || '',
            index: i + 1,
            total: subscribers.length,
            status: 'SENDING'
          };
          if (recipient) recipient.status = 'SENDING';
          if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
            baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_progress', broadcastState);
          }

          // 4. Construct clean, rich WhatsApp card (AI-generated if available, or template fallback)
          const greeting = GREETINGS[sentCount % GREETINGS.length];
          const footer = FOOTERS[sentCount % FOOTERS.length];
          let messageText = '';

          let cleanAiCard = null;
          if (jobData.aiCardText && typeof jobData.aiCardText === 'string') {
            const trimmedCard = jobData.aiCardText.trim();
            if (trimmedCard.startsWith('{') && (trimmedCard.includes('"category"') || trimmedCard.includes('"notice_card"') || trimmedCard.includes('"greetings"'))) {
              const unpacked = this._parseAiPackage(trimmedCard, category);
              cleanAiCard = unpacked.aiCardText;
            } else {
              cleanAiCard = trimmedCard;
            }
          }

          if (cleanAiCard) {
            // Strict Business Rule: Strip any website links, URLs, and official link lines
            cleanAiCard = cleanAiCard
              .replace(/^[^\n]*(?:অফিশিয়াল\s*ওয়েবসাইট|ওয়েবসাইট|লিঙ্ক|আবেদন\s*লিঙ্ক|website|apply\s*url|link|portal)[^\n]*(?:https?:\/\/[^\s\n]+|www\.[^\s\n]+)[^\n]*$/gim, '')
              .replace(/https?:\/\/[^\s\n]+/gi, '')
              .replace(/www\.[^\s\n]+/gi, '')
              .replace(/\n{3,}/g, '\n\n')
              .trim();

            messageText = [
              `📢 *${greeting}*`,
              '',
              cleanAiCard,
              '',
              footer
            ].join('\n');
          } else {
            const typeIcon = category === 'scholarship' ? '🎓' : category === 'exam' ? '📝' : category === 'scheme' ? '🏛️' : category === 'university' ? '🏫' : '📌';
            const typeLabel = category === 'scholarship' ? 'স্কলারশিপ / বৃত্তি' : category === 'exam' ? 'পরীক্ষা / অ্যাডমিট নোটিশ' : category === 'scheme' ? 'সরকারি প্রকল্প / যোজনা' : category === 'university' ? 'বিশ্ববিদ্যালয় / NSOU নোটিশ' : 'চাকরির বিজ্ঞপ্তি';

            const lines = [
              `📢 *${greeting}*`,
              '',
              `${typeIcon} *${typeLabel}:* *${jobData.title}*`
            ];

            if (jobData.postName) lines.push(`👥 *পদ / কোর্স / স্কিম:* ${jobData.postName}`);
            if (jobData.vacancies) lines.push(`🔢 *মোট শূন্যপদ / আসন:* ${jobData.vacancies}`);
            if (jobData.amount) lines.push(`💰 *বৃত্তি / অনুদানের পরিমাণ:* ${jobData.amount}`);
            if (jobData.qualification) lines.push(`🎓 *শিক্ষাগত যোগ্যতা:* ${jobData.qualification}`);
            if (jobData.lastDate) lines.push(`⏳ *আবেদনের শেষ তারিখ:* *${jobData.lastDate}*`);
            lines.push(`📝 *আবেদন বা ফর্ম ফিলাপের জন্য সরাসরি আমাদের সেন্টারে যোগাযোগ করুন।*`);

            lines.push('');
            lines.push(footer);

            messageText = lines.join('\n');
          }

          // 5. Always use reliable phone JID (@s.whatsapp.net) - prevents failure from @lid or device IDs
          let cleanNum = normalizePhoneNumber(sub.phone_number) || sub.phone_number.replace(/[^0-9]/g, '');
          if (cleanNum.length === 10 && /^[6-9]\d{9}$/.test(cleanNum)) {
            cleanNum = '91' + cleanNum;
          }
          const destJid = `${cleanNum}@s.whatsapp.net`;

          // Send plain direct WhatsApp message
          await baileysService.sendTextMessage(sessionId, destJid, messageText);
          sentCount++;

          // 6. Log in job_alert_logs and update subscriber timestamp
          await query(`
            INSERT INTO job_alert_logs (session_id, subscriber_id, phone_number, job_title, doc_id, source_type)
            VALUES (?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE sent_at = NOW()
          `, [sessionId, sub.id, sub.phone_number, jobData.title, docId || null, jobData.source || 'knowledge_base']);

          await query(`
            UPDATE job_subscribers 
            SET last_alert_sent_at = NOW() 
            WHERE id = ?
          `, [sub.id]);

          // Update recipient in live tracker
          broadcastState.sentCount = sentCount;
          broadcastState.pendingCount = Math.max(0, subscribers.length - sentCount - skippedCount - failedCount);
          if (recipient) {
            recipient.status = 'SENT';
            recipient.sentAt = new Date().toISOString();
          }

          if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
            baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_progress', broadcastState);
          }

          logger.info(`✓ [JobAlert Delivered] Sent notice "${jobData.title}" to ${sub.phone_number} (JID: ${destJid}) [${sentCount}/${subscribers.length}]`);
        } catch (subErr) {
          failedCount++;
          broadcastState.failedCount = failedCount;
          broadcastState.pendingCount = Math.max(0, subscribers.length - sentCount - skippedCount - failedCount);
          if (recipient) {
            recipient.status = 'FAILED';
            recipient.error = subErr.message;
          }
          if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
            baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_progress', broadcastState);
          }
          logger.error(`[JobAlert Broadcast Error] Failed sending to ${sub.phone_number}: ${subErr.message}`, subErr);
        }
      }

      // Mark broadcast fully completed
      broadcastState.status = 'COMPLETED';
      broadcastState.completedAt = new Date().toISOString();
      broadcastState.currentSubscriber = null;
      broadcastState.nextDelaySeconds = 0;
      broadcastState.etaSeconds = 0;
      broadcastState.pendingCount = 0;

      if (baileysService && typeof baileysService.emitWebSocketEvent === 'function') {
        baileysService.emitWebSocketEvent(sessionId, 'job_broadcast_completed', broadcastState);
      }

      logger.info(`🎉 [JobAlert Broadcast Finished] Session: ${sessionId} | Total Sent: ${sentCount} | Skipped: ${skippedCount} | Failed: ${failedCount}`);
    });

    return {
      success: true,
      queued: true,
      broadcastId,
      totalSubscribers: subscribers.length
    };
  }

  /**
   * Get current active or latest broadcast status for a session
   * @param {string} sessionId 
   */
  async getBroadcastStatus(sessionId) {
    // 1. Check in-memory active or cached broadcast
    const active = this.activeBroadcasts.get(sessionId);
    if (active) {
      return active;
    }

    // 2. If no in-memory broadcast, reconstruct the latest broadcast from persistent logs
    try {
      await this.ensureSchema();

      // Find the most recent job notice broadcasted for this session
      const [latestNotice] = await query(`
        SELECT job_title, source_type, doc_id, 
               MIN(sent_at) as started_at, MAX(sent_at) as completed_at,
               COUNT(*) as sent_count
        FROM job_alert_logs
        WHERE session_id = ?
        GROUP BY job_title, source_type, doc_id
        ORDER BY completed_at DESC
        LIMIT 1
      `, [sessionId]);

      if (!latestNotice) {
        return null;
      }

      // Fetch all subscribers for this session to construct full delivery status table
      const subscribers = await query(`
        SELECT id, phone_number, name, is_active, last_alert_sent_at
        FROM job_subscribers
        WHERE session_id = ?
        ORDER BY id ASC
      `, [sessionId]);

      if (!subscribers || subscribers.length === 0) {
        return null;
      }

      // Fetch which subscribers received this specific notice
      const sentLogs = await query(`
        SELECT subscriber_id, phone_number, sent_at
        FROM job_alert_logs
        WHERE session_id = ? AND job_title = ?
      `, [sessionId, latestNotice.job_title]);

      const sentSubMap = new Map();
      for (const log of sentLogs) {
        sentSubMap.set(String(log.subscriber_id), log.sent_at);
        sentSubMap.set(String(log.phone_number), log.sent_at);
      }

      let sentCount = 0;
      let skippedCount = 0;

      const recipients = subscribers.map((sub, idx) => {
        const sentAt = sentSubMap.get(String(sub.id)) || sentSubMap.get(String(sub.phone_number));
        if (sentAt) {
          sentCount++;
          return {
            id: sub.id,
            phone_number: sub.phone_number,
            name: sub.name || '',
            index: idx + 1,
            status: 'SENT',
            sentAt: sentAt,
            error: null
          };
        } else {
          skippedCount++;
          return {
            id: sub.id,
            phone_number: sub.phone_number,
            name: sub.name || '',
            index: idx + 1,
            status: sub.is_active ? 'SKIPPED' : 'INACTIVE',
            sentAt: null,
            error: sub.is_active ? 'Already received or outside alert criteria' : 'Subscriber Inactive'
          };
        }
      });

      const reconstructedState = {
        broadcastId: `bcast_history_${sessionId}`,
        sessionId,
        jobTitle: latestNotice.job_title,
        category: latestNotice.source_type || 'job',
        source: latestNotice.source_type || 'knowledge_base',
        startedAt: latestNotice.started_at,
        completedAt: latestNotice.completed_at,
        status: 'COMPLETED',
        totalSubscribers: subscribers.length,
        sentCount,
        skippedCount,
        failedCount: 0,
        pendingCount: 0,
        currentSubscriber: null,
        nextDelaySeconds: 0,
        etaSeconds: 0,
        recipients
      };

      // Cache this latest state in memory so subsequent fast polls return instantly
      this.activeBroadcasts.set(sessionId, reconstructedState);
      return reconstructedState;
    } catch (err) {
      logger.error(`[JobAlert getBroadcastStatus error]: ${err.message}`, err);
      return null;
    }
  }

  /**
   * Get broadcast history from persistent job_alert_logs
   * @param {string} sessionId 
   */
  async getBroadcastHistory(sessionId) {
    await this.ensureSchema();
    const rows = await query(`
      SELECT job_title, source_type, COUNT(*) as sent_count,
             MIN(sent_at) as first_sent_at, MAX(sent_at) as last_sent_at
      FROM job_alert_logs
      WHERE session_id = ?
      GROUP BY job_title, source_type
      ORDER BY last_sent_at DESC
      LIMIT 15
    `, [sessionId]);
    return rows;
  }

  /**
   * Auto-trigger Alert when a new Job/Exam/Scholarship/Scheme Notice is indexed in Knowledge Base
   * Finds all sessions with job_alert_enabled = 1 and queues the alert safely.
   * @param {object} baileysService 
   * @param {object} docInfo - { id, title, text, docType }
   */
  async handleNewIndexedDocument(baileysService, docInfo) {
    if (!docInfo || !docInfo.title) return;

    // STRICT GUARD 1: Exclude PIB press releases completely from Job Alerts (PIB is exclusively for KB / AI Chat)
    if (docInfo.docType === 'pib' || docInfo.source === 'pib' || (docInfo.title && docInfo.title.includes('[PIB'))) {
      logger.info(`[JobAlert Safety Guard] Blocked auto-broadcast for PIB document ID: ${docInfo.id || 'N/A'} ("${docInfo.title}"). PIB releases are excluded from Job Alerts.`);
      return;
    }

    // STRICT GUARD 2: Non-admin user PDF uploads are strictly for AI chat (RAG) and NEVER sent to subscribers.
    // ONLY Admin-uploaded PDFs (docInfo.isAdmin === true) or official system scrapers (NSOU) are allowed.
    const isUserPdf = (docInfo.docType === 'pdf' || docInfo.source === 'pdf' || docInfo.user_id || docInfo.userId);
    if (isUserPdf && !docInfo.isAdmin) {
      logger.info(`[JobAlert Safety Guard] Blocked auto-broadcast for PDF KB document ID: ${docInfo.id || 'N/A'} ("${docInfo.title}"). Non-admin user PDF documents are NEVER sent to subscribers.`);
      return;
    }

    const titleLower = docInfo.title.toLowerCase();
    const textSnippet = docInfo.text ? docInfo.text.substring(0, 3000) : '';
    const combined = `${docInfo.title}\n${textSnippet}`.toLowerCase();

    let category = null;

    // 1. Comprehensive heuristic detection across BOTH title and document text snippet
    if (/\b(nsou|netaji subhas|university|college|ug|pg|bdp|blis|term-end|assignment|renewal|syllabus|study centre|enrolment)\b/i.test(combined) ||
      /(?:নেতাজি সুভাষ|মুক্ত বিশ্ববিদ্যালয়|বিশ্ববিদ্যালয়|অ্যাসাইনমেন্ট|রিনিউয়াল|টার্ম এন্ড|টার্ম-এন্ড|স্টাডি সেন্টার|ভর্তি বিজ্ঞপ্তি)/i.test(combined) ||
      docInfo.docType === 'nsou_notice' || docInfo.docType === 'nsou') {
      category = 'university';
    } else if (/\b(scholarship|fellowship|svmcm|oasis|aikyashree|nsp|medhashree|kanyashree|taruner swapno|aikyashri|stipend|financial assistance)\b/i.test(combined) ||
      /(?:বৃত্তি|স্কলারশিপ|ঐক্যশ্রী|কন্যাশ্রী|মেধাশ্রী|স্বামী বিবেকানন্দ|তরুণের স্বপ্ন)/i.test(combined)) {
      category = 'scholarship';
    } else if (/\b(admit card|exam date|exam schedule|examination schedule|examination date|examination|exam|cbt|cbt-i|cbt-1|cbt-2|computer based test|hall ticket|interview schedule|roll no|result|cut off|merit list|e-call letter|call letter|test schedule)\b/i.test(combined) ||
      /(?:অ্যাডমিট|পরীক্ষার তারিখ|পরীক্ষা|রেজাল্ট|কাট অফ|ইন্টারভিউ|কল লেটার)/i.test(combined)) {
      category = 'exam';
    } else if (/\b(recruitment|vacancy|vacancies|job|jobs|hiring|ssc|rrb|psc|police|wb|ibps|upsc|defence|army|navy|airforce|clerk|constable|si|teacher|tets|junior engineer|depot material|metallurgical assistant|cen no|railway recruitment|railway)\b/i.test(combined) ||
      /(?:চাকরি|নিয়োগ|শূন্যপদ|কনস্টেবল|রেলওয়ে|পুলিশ|ক্লার্ক|প্রাইমারি|শিক্ষক)/i.test(combined)) {
      category = 'job';
    } else if (/\b(yojana|scheme|yuvashree|credit card|pension|subsidy|pm-kisan|pm kisan|swasthya sathi|lakshmir bhandar|bhandar|awas yojana|ration|pradhan mantri)\b/i.test(combined) ||
      /(?:লক্ষ্মীর ভাণ্ডার|কৃষক বন্ধু|যুবশ্রী|স্বাস্থ্য সাথী|স্টুডেন্ট ক্রেডিট কার্ড|প্রকল্প|যোজনা|আবাস যোজনা|পেনশন|ভাতা|অনুদান)/i.test(combined)) {
      category = 'scheme';
    }

    // 2. Intelligent AI Fallback (Safety Net): If heuristic regex did not catch it, ask Gemini
    if (!category && textSnippet.length >= 25) {
      try {
        const geminiService = require('./gemini.service');
        const classificationPrompt = `Analyze this official document title and content snippet. Determine if it is an official announcement relevant for public/student subscribers (such as a Job recruitment, Exam date/schedule/admit card, Scholarship, Government Scheme, or University/College notice).
Title: "${docInfo.title}"
Content:
${textSnippet.substring(0, 1500)}

Reply strictly with ONLY one word from: ["job", "exam", "scholarship", "scheme", "university", "none"]. Do not add punctuation or explanation.`;

        const detected = await geminiService.generateUtilityResponse(classificationPrompt, 'You are an objective document classifier. Respond only with the single matching category keyword or none.');
        const cleanDetected = detected ? detected.trim().toLowerCase().replace(/[^a-z]/g, '') : '';
        if (['job', 'exam', 'scholarship', 'scheme', 'university'].includes(cleanDetected)) {
          category = cleanDetected;
          logger.info(`[JobAlert Auto-Detector] AI fallback classified "${docInfo.title}" as: ${category.toUpperCase()}`);
        }
      } catch (classifyErr) {
        logger.warn(`[JobAlert AI classification fallback error]: ${classifyErr.message}`);
      }
    }

    if (!category) {
      logger.info(`[JobAlert Auto-Detector] Document "${docInfo.title}" does not match job/exam/scholarship/scheme/university criteria. Auto-alert skipped.`);
      return;
    }

    logger.info(`[JobAlert Auto-Detector] Detected ${category.toUpperCase()} document: "${docInfo.title}". Processing AI Broadcast Package...`);

    try {
      await this.ensureSchema();
      // Find all connected sessions with job_alert_enabled = 1
      const activeSessions = await query(
        'SELECT session_id FROM sessions WHERE job_alert_enabled = 1 AND status = "CONNECTED"'
      );

      if (!activeSessions || activeSessions.length === 0) {
        logger.info('[JobAlert Auto-Detector] No active connected sessions have job_alert_enabled turned on.');
        return;
      }

      // Extract brief metadata from document text snippet if available
      const lastDateMatch = textSnippet.match(/(?:last date|closing date|valid till|শেষ তারিখ|আবেদনের শেষ তারিখ)[:\s]*([0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{2,4})/i);
      const vacancyMatch = textSnippet.match(/(?:total vacancy|vacancies|posts|মোট শূন্যপদ|পদসংখ্যা)[:\s]*([0-9,]+)/i);
      const amountMatch = textSnippet.match(/(?:amount|scholarship amount|stipend|টাকার পরিমাণ|বৃত্তি|অনুদান)[:\s]*(?:rs\.?|inr|₹)?\s*([0-9,]+(?:\/-\s*|\s*(?:টাকা|per month|p\.m\.|প্রতি মাসে|বার্ষিক))?)/i);

      // Generate AI-powered Anti-Ban Broadcast Package (Contextual Greetings Spintax + Notice Card)
      const aiPkg = await this.generateAiBroadcastPackage(docInfo, category);
      const finalCategory = aiPkg.category || category;
      const aiCardText = aiPkg.aiCardText || await this.generateAiCard(docInfo, finalCategory);
      const aiGreetings = aiPkg.greetings;
      const aiFooters = aiPkg.footers;

      const jobData = {
        title: docInfo.title,
        category: finalCategory,
        aiCardText,
        aiGreetings,
        aiFooters,
        lastDate: lastDateMatch ? lastDateMatch[1] : null,
        vacancies: vacancyMatch ? vacancyMatch[1] : null,
        amount: amountMatch ? amountMatch[1] : null,
        source: docInfo.docType || 'knowledge_base'
      };

      for (const sess of activeSessions) {
        await this.broadcastJobNotice(baileysService, sess.session_id, jobData, docInfo.id);
      }
    } catch (err) {
      logger.warn(`[JobAlert handleNewIndexedDocument error]: ${err.message}`);
    }
  }

  /**
   * AI-Powered Anti-Ban Broadcast Package Generator
   * Generates tailored Bengali Greetings (Spintax variations), contextual Footers,
   * accurate category refinement, and structured WhatsApp card in ONE single AI call.
   * @param {object} docInfo - { id, title, text, docType }
   * @param {string} detectedCategory - 'job' | 'exam' | 'scholarship' | 'scheme' | 'university'
   * @returns {Promise<{category: string, aiCardText: string|null, greetings: string[]|null, footers: string[]|null}>}
   */
  async generateAiBroadcastPackage(docInfo, detectedCategory = 'job') {
    try {
      const geminiService = require('./gemini.service');
      const textSnippet = docInfo.text ? docInfo.text.substring(0, 3000) : '';
      if (!textSnippet || textSnippet.length < 25) {
        return {
          category: detectedCategory,
          aiCardText: null,
          greetings: null,
          footers: null
        };
      }

      const prompt = `বিজ্ঞপ্তির শিরোনাম: "${docInfo.title}"
প্রাথমিক বিভাগ: ${detectedCategory}
বিজ্ঞপ্তির বিস্তারিত অংশ:
${textSnippet}

নির্দেশনা:
তুমি একজন দক্ষ সাইবার ক্যাফে ও অনলাইন সার্ভিস সেন্টারের পেশাদার সহকারী এবং হোয়াটসঅ্যাপ অ্যান্টি-স্প্যাম/অ্যান্টি-ব্যান বিশেষজ্ঞ।
১. এই বিজ্ঞপ্তির বিষয়বস্তু বিশ্লেষণ করে সঠিক বিভাগ (category) নির্ধারণ করো: 'job' | 'exam' | 'scholarship' | 'scheme' | 'university'
   - যদি নেতাজি সুভাষ মুক্ত বিশ্ববিদ্যালয় (NSOU), কলেজ বা বিশ্ববিদ্যালয়ের পরীক্ষা/ভর্তি/অ্যাসাইনমেন্ট হয়, তবে অবশ্যই 'university' দেবে।
   - যদি কোনো সরকারি বা বেসরকারি চাকরির নিয়োগ/শূন্যপদ হয়, তবে 'job'।
   - যদি অ্যাডমিট কার্ড, পরীক্ষার রুটিন/তারিখ হয়, তবে 'exam'।
   - যদি কোনো স্কলারশিপ/বৃত্তি/অনুদান হয়, তবে 'scholarship'।
   - যদি সরকারি কোনো জনকল্যাণমূলক প্রকল্প/যোজনা (যেমন লক্ষ্মীর ভাণ্ডার, কৃষক বন্ধু, যুবশ্রী ইত্যাদি) হয়, তবে 'scheme'।

২. হোয়াটসঅ্যাপে বিভিন্ন গ্রাহককে পাঠানোর জন্য ৪টি সম্পূর্ণ ভিন্ন ভিন্ন এবং আকর্ষণীয় বাংলা অভিবাদন ও সূচনা বাক্য (greetings) তৈরি করো:
   - এটি অ্যান্টি-স্প্যাম ভ্যারিয়েশন (Anti-Spam Spintax) হিসেবে ব্যবহৃত হবে যাতে প্রত্যেকের মেসেজ হ্যাশ আলাদা হয়।
   - সম্বোধন বিজ্ঞপ্তির প্রেক্ষাপট অনুযায়ী করবে (যেমন NSOU-এর ক্ষেত্রে "নমস্কার শিক্ষার্থী বন্ধু! নেতাজি সুভাষ মুক্ত বিশ্ববিদ্যালয়ের...", চাকরির ক্ষেত্রে "নমস্কার চাকরিপ্রার্থী বন্ধু! নতুন চাকরির...", স্কলারশিপের ক্ষেত্রে "নমস্কার শিক্ষার্থী বন্ধু! স্কলারশিপের...", প্রকল্পের ক্ষেত্রে "নমস্কার! নতুন সরকারি প্রকল্পের...)।

৩. বিজ্ঞপ্তির মূল তথ্য দিয়ে সুন্দর ও পেশাদার একটি হোয়াটসঅ্যাপ নোটিশ কার্ড (notice_card) তৈরি করো:
   - উপযুক্ত ইমোজি এবং হোয়াটসঅ্যাপ মার্কডাউন (*বোল্ড*) ব্যবহার করবে।
   - বুলেট পয়েন্টে মূল তথ্য (পদ/কোর্স/স্কিমের নাম, মোট শূন্যপদ/আসন/বৃত্তি, শিক্ষাগত যোগ্যতা, বয়সসীমা, আবেদনের শেষ তারিখ) লিখবে।
   - বিশেষ সতর্কতা ও কড়া নিয়ম: কোনো ওয়েবসাইট বা পোর্টালের লিঙ্ক/URL (যেমন http/https/www ইত্যাদি) কখনোই দেবে না! কোনো লিঙ্ক উল্লেখ করা সম্পূর্ণ নিষেধ। এর বদলে লিখবে: "⚠️ আবেদন বা ফর্ম ফিলাপের জন্য সরাসরি আমাদের সাথে যোগাযোগ করুন।"
   - কোনো অপ্রয়োজনীয় ভূমিকা রাখবে না।

৪. নিচের নির্দিষ্ট JSON ফরম্যাটে আউটপুট দাও (কোনো অতিরিক্ত টেক্সট বা মার্কডাউন কোড ব্লক ছাড়া):
{
  "category": "university",
  "greetings": [
    "নমস্কার শিক্ষার্থী বন্ধু! নেতাজি সুভাষ মুক্ত বিশ্ববিদ্যালয় (NSOU)-এর জরুরি আপডেট:",
    "হ্যালো! বিশ্ববিদ্যালয়ের গুরুত্বপূর্ণ নোটিশ ও পরীক্ষার তথ্যাবলী:",
    "জরুরি নোটিফিকেশন! NSOU অফিশিয়াল নোটিশ সংক্রান্ত আপডেট:",
    "নমস্কার! বিশ্ববিদ্যালয় অ্যাসাইনমেন্ট ও পরীক্ষার জরুরি ঘোষণা:"
  ],
  "notice_card": "🎓 *বিশ্ববিদ্যালয় নোটিশ:*\n..."
}`;

      const systemInstruction = 'You are an expert Bengali copywriter and WhatsApp Anti-Spam messaging specialist for cyber cafes. Always respond with a clean, strictly valid JSON object without markdown code blocks.';
      const res = await geminiService.generateUtilityResponse(prompt, systemInstruction, {
        maxOutputTokens: 2048,
        responseMimeType: 'application/json'
      });
      if (res && res.trim()) {
        const parsedPkg = this._parseAiPackage(res, detectedCategory);
        if (parsedPkg && parsedPkg.aiCardText) {
          return parsedPkg;
        }
      }
    } catch (err) {
      logger.warn(`[JobAlert AI Broadcast Package Error]: ${err.message}`);
    }

    return {
      category: detectedCategory,
      aiCardText: null,
      greetings: null,
      footers: null
    };
  }

  /**
   * Robust parser to extract clean broadcast package from AI output
   * Handles valid JSON, unescaped string newlines, and regex fallback
   * Ensures raw JSON is NEVER returned as aiCardText
   * @param {string} rawText 
   * @param {string} defaultCategory 
   * @returns {{category: string, aiCardText: string|null, greetings: string[]|null, footers: string[]|null}}
   */
  _parseAiPackage(rawText, defaultCategory = 'job') {
    if (!rawText || typeof rawText !== 'string') {
      return { category: defaultCategory, aiCardText: null, greetings: null, footers: null };
    }

    let clean = rawText.trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    // 1. Direct JSON parse
    try {
      const parsed = JSON.parse(clean);
      if (parsed && (parsed.notice_card || parsed.aiCardText)) {
        return {
          category: parsed.category || defaultCategory,
          aiCardText: String(parsed.notice_card || parsed.aiCardText || '').trim(),
          greetings: Array.isArray(parsed.greetings) && parsed.greetings.length > 0 ? parsed.greetings : null,
          footers: Array.isArray(parsed.footers) && parsed.footers.length > 0 ? parsed.footers : null
        };
      }
    } catch (e) { }

    // 2. Repair unescaped newlines inside string literals
    try {
      const fixedJson = clean.replace(/"((?:\\.|[^"\\])*)"/gs, (match) => {
        return match.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t');
      });
      const parsed = JSON.parse(fixedJson);
      if (parsed && (parsed.notice_card || parsed.aiCardText)) {
        return {
          category: parsed.category || defaultCategory,
          aiCardText: String(parsed.notice_card || parsed.aiCardText || '').trim(),
          greetings: Array.isArray(parsed.greetings) && parsed.greetings.length > 0 ? parsed.greetings : null,
          footers: Array.isArray(parsed.footers) && parsed.footers.length > 0 ? parsed.footers : null
        };
      }
    } catch (e) { }

    // 3. Regex Fallback Extraction
    let extractedCard = null;
    const cardMatch = clean.match(/"notice_card"\s*:\s*"([\s\S]*?)(?:"\s*\}|",\s*"[a-zA-Z_]+":|"\s*$)/i);
    if (cardMatch) {
      extractedCard = cardMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').trim();
    }

    let extractedGreetings = null;
    const greetingsMatch = clean.match(/"greetings"\s*:\s*\[([\s\S]*?)\]/i);
    if (greetingsMatch) {
      const items = greetingsMatch[1]
        .split(/",\s*"|",\s*\n\s*"/)
        .map(s => s.replace(/^[\s\n\r"]+|[\s\n\r"]+$/g, '').trim())
        .filter(Boolean);
      if (items.length > 0) extractedGreetings = items;
    }

    let extractedCategory = defaultCategory;
    const catMatch = clean.match(/"category"\s*:\s*"([a-zA-Z_]+)"/i);
    if (catMatch) extractedCategory = catMatch[1].toLowerCase();

    // 4. Strict Security Guard: Never allow raw JSON block to leak into aiCardText
    if (!extractedCard) {
      if (clean.startsWith('{') && (clean.includes('"category"') || clean.includes('"notice_card"'))) {
        extractedCard = null; // Do NOT leak raw JSON
      } else {
        extractedCard = clean.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
      }
    }

    return {
      category: extractedCategory,
      aiCardText: extractedCard,
      greetings: extractedGreetings,
      footers: null
    };
  }

  /**
   * Fallback method: Let Gemini AI craft a clean, professional WhatsApp notice card
   * @param {object} docInfo - { id, title, text, docType }
   * @param {string} category - 'job' | 'exam' | 'scholarship' | 'scheme' | 'university'
   * @returns {Promise<string|null>}
   */
  async generateAiCard(docInfo, category) {
    try {
      const geminiService = require('./gemini.service');
      const textSnippet = docInfo.text ? docInfo.text.substring(0, 3000) : '';
      if (!textSnippet || textSnippet.length < 30) return null;

      const prompt = `বিজ্ঞপ্তির শিরোনাম: "${docInfo.title}"
বিভাগ: ${category}
বিজ্ঞপ্তির বিস্তারিত অংশ:
${textSnippet}

নির্দেশনা:
তুমি একজন পেশাদার সাইবার ক্যাফে / অনলাইন সার্ভিস সেন্টারের সহকারী। ওপরের বিজ্ঞপ্তি থেকে মূল তথ্যগুলো নিয়ে আকর্ষণীয়, সহজ-সরল এবং সুন্দর বাংলায় একটি হোয়াটসঅ্যাপ নোটিশ কার্ড তৈরি করো।
- প্রথম লাইনে সুন্দর টাইটেল লিখবে উপযুক্ত ইমোজি দিয়ে (যেমন: 📌 *চাকরির বিজ্ঞপ্তি:*, 🎓 *স্কলারশিপ নোটিফিকেশন:*, 🏛️ *সরকারি প্রকল্প/যোজনা:* অথবা 🏫 *বিশ্ববিদ্যালয়/NSOU নোটিশ:* ইত্যাদি)
- বুলেট পয়েন্টে লিখবে:
  • পদ / কোর্স / স্কিমের নাম:
  • মোট শূন্যপদ / আসন / অনুদান (প্রযোজ্য হলে):
  • শিক্ষাগত যোগ্যতা / শর্তাবলী:
  • বয়সসীমা (প্রযোজ্য হলে):
  • আবেদনের শেষ তারিখ:
- বিশেষ সতর্কতা ও কড়া নিয়ম: কোনো ওয়েবসাইট বা পোর্টালের লিঙ্ক/URL (যেমন http/https/www ইত্যাদি) কখনোই দেবে না! কোনো লিঙ্ক উল্লেখ করা সম্পূর্ণ নিষেধ। এর বদলে লিখবে: "⚠️ আবেদন বা ফর্ম ফিলাপের জন্য সরাসরি আমাদের সেন্টারে যোগাযোগ করুন।"
- শুধুমাত্র প্রয়োজনীয় তথ্য রাখবে, কোনো অপ্রয়োজনীয় ভূমিকা বা উপসংহার দেবে না।
- সুন্দর হোয়াটসঅ্যাপ মার্কডাউন (*বোল্ড*) এবং মানানসই ইমোজি ব্যবহার করবে। কোনো কোড ব্লক (\`\`\`) দেবে না।`;

      const systemInstruction = 'You are an expert Bengali copywriter for government job alerts, exams, schemes, and university notifications.';
      const res = await geminiService.generateUtilityResponse(prompt, systemInstruction);
      if (res && res.trim()) {
        return res.trim().replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
      }
    } catch (err) {
      logger.warn(`[JobAlert AI Card Error]: ${err.message}`);
    }
    return null;
  }
}

module.exports = new JobAlertService();
