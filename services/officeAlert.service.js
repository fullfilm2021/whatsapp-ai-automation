/**
 * Office Portal Job & Exam Alert Broadcast Service
 * Integrates directly with avinanda_office database:
 * - Reads job tags, tagged candidates, and uploaded official notice PDFs
 * - Broadcasts exam alerts & PDF notices to targeted candidates via Baileys WhatsApp sessions
 * - Anti-ban safe jitter pacing (10-25s delay) & Real-time delivery tracking
 */

const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const baileysService = require('./baileys.service');
const geminiService = require('./gemini.service');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const { formatJid, normalizePhoneNumber, parseSpintext } = require('../utils/helpers');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class OfficeAlertService {
  constructor() {
    this.officePool = null;
    this.broadcasts = new Map(); // broadcastId -> state
    this.initPool();
  }

  /**
   * Initialize connection pool to avinanda_office database
   */
  initPool() {
    try {
      const dbHost = process.env.OFFICE_DB_HOST || process.env.DB_HOST || 'localhost';
      const dbPort = parseInt(process.env.OFFICE_DB_PORT || process.env.DB_PORT || '3306', 10);
      const dbUser = process.env.OFFICE_DB_USER || 'avinanda_office';
      const dbPassword = process.env.OFFICE_DB_PASSWORD || 'avinanda_office';
      const dbName = process.env.OFFICE_DB_NAME || 'avinanda_office';

      this.officePool = mysql.createPool({
        host: dbHost,
        port: dbPort,
        user: dbUser,
        password: dbPassword,
        database: dbName,
        connectionLimit: 10,
        waitForConnections: true,
        queueLimit: 0,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
        connectTimeout: 10000,
        charset: 'utf8mb4',
        timezone: '+05:30',
        dateStrings: true
      });

      this.officePool.on('error', (err) => {
        logger.error(`[OfficeAlert DB Pool Error]: ${err.message}`);
      });
    } catch (e) {
      logger.error(`[OfficeAlert DB Init Failed]: ${e.message}`);
    }
  }

  /**
   * Execute SQL query on avinanda_office database
   */
  async queryOffice(sql, params = []) {
    if (!this.officePool) this.initPool();
    try {
      const [rows] = await this.officePool.query(sql, params);
      return rows;
    } catch (err) {
      logger.error(`[OfficeAlert Query Error]: ${err.message} | SQL: ${sql}`);
      throw err;
    }
  }

  /**
   * Test database connection status
   */
  async testConnection() {
    try {
      const rows = await this.queryOffice('SELECT 1 AS connected');
      return { ok: true, connected: rows.length > 0 };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  /**
   * Get list of all job tags with candidate counts and file counts
   */
  async getTags() {
    const sql = `
      SELECT 
        t.id, 
        t.tag_name, 
        t.tag_color, 
        t.description,
        t.created_at,
        COUNT(DISTINCT ct.customer_id) AS total_candidates,
        COUNT(DISTINCT tf.id) AS total_files
      FROM tags t
      LEFT JOIN customer_tags ct ON t.id = ct.tag_id
      LEFT JOIN tag_files tf ON t.id = tf.tag_id
      GROUP BY t.id, t.tag_name, t.tag_color, t.description, t.created_at
      ORDER BY total_candidates DESC, t.id ASC
    `;
    return await this.queryOffice(sql);
  }

  /**
   * Get candidates belonging to specific tag(s)
   * @param {number|Array<number>} tagIds
   */
  async getTagCandidates(tagIds) {
    const ids = Array.isArray(tagIds) ? tagIds.map(id => parseInt(id, 10)).filter(Boolean) : [parseInt(tagIds, 10)];
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => '?').join(',');
    const sql = `
      SELECT DISTINCT
        c.id,
        c.name,
        c.mobile,
        c.father_name,
        c.address,
        c.status,
        t.id AS tag_id,
        t.tag_name,
        t.tag_color
      FROM customers c
      JOIN customer_tags ct ON c.id = ct.customer_id
      JOIN tags t ON ct.tag_id = t.id
      WHERE t.id IN (${placeholders}) AND c.status = '1'
      ORDER BY t.tag_name ASC, c.name ASC
    `;
    return await this.queryOffice(sql, ids);
  }

  /**
   * Get files (PDFs, docs) associated with a tag
   * @param {number} tagId
   */
  async getTagFiles(tagId) {
    const id = parseInt(tagId, 10);
    if (!id) return [];

    const sql = `
      SELECT 
        id, 
        tag_id, 
        original_filename, 
        stored_filename, 
        uploaded_at
      FROM tag_files
      WHERE tag_id = ?
      ORDER BY uploaded_at DESC
    `;
    const rows = await this.queryOffice(sql, [id]);

    // Check local existence on disk
    return rows.map(r => {
      const diskPath = this.resolveStoredFilePath(r.tag_id, r.stored_filename);
      const exists = fs.existsSync(diskPath);
      let sizeBytes = 0;
      if (exists) {
        try {
          const stats = fs.statSync(diskPath);
          sizeBytes = stats.size;
        } catch (_) { }
      }
      return {
        ...r,
        file_exists: exists,
        size_bytes: sizeBytes
      };
    });
  }

  /**
   * Resolve physical path of stored tag file
   */
  resolveStoredFilePath(tagId, storedFilename) {
    const basePath = process.env.OFFICE_FILES_PATH || '/home/avinanda/panel/office_files/tag_files';
    return path.join(basePath, String(tagId), storedFilename);
  }

  /**
   * Generate an AI-assisted exam / job alert message
   */
  async generateAiNotice({ jobTitle, noticeType, examDate, details, language = 'bn' }) {
    const prompt = `
You are a professional educational and job exam notification assistant for a Cyber Cafe / Job Application Office in West Bengal.
Create an informative, polite, and urgent WhatsApp alert notice for students/job candidates.

Job / Exam Name: ${jobTitle || 'Government Examination'}
Notice Type: ${noticeType || 'Exam Date & Admit Card Update'}
Key Details / Exam Date / Instructions: ${details || examDate || 'Check the attached official notification PDF for dates and venue'}
Target Language: ${language === 'bn' ? 'Bengali (Bangla)' : 'English'}

Rules:
1. Include helpful WhatsApp formatting (bold with *, bullet points).
2. Use placeholder tags like {name} for candidate's name so it feels personal.
3. Clearly mention whether Admit Card download is started, exam date, or form correction rules.
4. If a PDF is attached, remind them: "বিস্তারিত জানতে নিচের অফিশিয়াল PDF ফাইলটি ভালো করে দেখে নিন।"
5. End with a supportive best wishes greeting and contact/cyber cafe name: "অভিনন্দন ইসার্ভিসেস (Avinandan eServices)".
6. Keep it neat, punchy, and mobile-friendly. Do not include markdown code block ticks.
`;

    try {
      const reply = await geminiService.generateResponse(prompt);
      if (reply) return reply.trim();
    } catch (e) {
      logger.warn(`[OfficeAlert AI Notice Generation Fallback]: ${e.message}`);
    }

    // Fallback template
    return `📢 *জরুরী পরীক্ষার নোটিশ ও আপডেট*\n\nনমস্কার {name},\nআপনার আবেদন করা *${jobTitle}* সংক্রান্ত নতুন অফিশিয়াল বিজ্ঞপ্তি প্রকাশিত হয়েছে।\n\n📌 *বিষয়:* ${noticeType || 'পরীক্ষার নোটিশ'}\n📅 *পরীক্ষার তারিখ/তথ্য:* ${examDate || 'অফিসিয়াল বিজ্ঞপ্তি অনুযায়ী'}\n\nℹ️ বিস্তারিত তথ্য ও নিয়মাবলী জানতে সাথে যুক্ত PDF ফাইলটি অবশ্যই ডাউনলোড করে দেখে নিন।\n\nধন্যবাদান্তে,\n*অভিনন্দন ইসার্ভিসেস*`;
  }

  /**
   * Start a safe broadcast to selected candidates
   */
  async startBroadcast({ sessionId, candidates, message, fileInfo, minDelay = 12, maxDelay = 22 }) {
    if (!sessionId) throw new Error('Active WhatsApp session ID is required.');
    if (typeof candidates === 'string') {
      try { candidates = JSON.parse(candidates); } catch (e) { candidates = []; }
    }
    if (!candidates || !Array.isArray(candidates) || candidates.length === 0) {
      throw new Error('At least one candidate must be selected.');
    }
    if (!message && !fileInfo) {
      throw new Error('Message text or a file attachment is required.');
    }

    // Ensure session is connected
    const memSess = baileysService.sessions ? baileysService.sessions.get(sessionId) : null;
    const isMemConnected = Boolean(memSess && memSess.socket && memSess.status === 'CONNECTED');
    if (!isMemConnected) {
      const dbSess = await query('SELECT status FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]).catch(() => []);
      const isDbConnected = dbSess && dbSess.length > 0 && String(dbSess[0].status).toUpperCase() === 'CONNECTED';
      if (!isDbConnected && (!memSess || !memSess.socket)) {
        throw new Error(`WhatsApp session [${sessionId}] is not connected or offline.`);
      }
    }

    const broadcastId = 'bcast_office_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

    const state = {
      id: broadcastId,
      sessionId,
      status: 'running', // running | completed | paused | aborted | failed
      total: candidates.length,
      sentCount: 0,
      failCount: 0,
      currentIndex: 0,
      minDelay: Math.max(5, parseInt(minDelay, 10) || 12),
      maxDelay: Math.max(8, parseInt(maxDelay, 10) || 22),
      startTime: new Date().toISOString(),
      endTime: null,
      logs: [],
      candidates: candidates.map(c => ({
        id: c.id,
        name: c.name || 'Candidate',
        mobile: c.mobile,
        tag_name: c.tag_name || '',
        status: 'pending',
        error: null,
        sentAt: null
      })),
      fileInfo: fileInfo || null,
      messageTemplate: message || ''
    };

    this.broadcasts.set(broadcastId, state);

    // Run async dispatch loop
    this.runBroadcastLoop(broadcastId).catch(err => {
      logger.error(`[OfficeAlert Broadcast Loop Crashed]: ${err.message}`);
    });

    return {
      broadcastId,
      totalCandidates: state.total,
      estimatedMinutes: Math.round((state.total * ((state.minDelay + state.maxDelay) / 2)) / 60)
    };
  }

  /**
   * Dispatch loop with anti-ban random delays
   */
  async runBroadcastLoop(broadcastId) {
    const state = this.broadcasts.get(broadcastId);
    if (!state) return;

    logger.info(`🚀 [OfficeAlert] Starting broadcast ${broadcastId} for ${state.total} candidates`);

    let fileBuffer = null;
    let fileMimetype = 'application/pdf';
    let originalFilename = 'Official_Notice.pdf';

    // Preload file buffer if attached
    if (state.fileInfo && state.fileInfo.filePath) {
      try {
        if (fs.existsSync(state.fileInfo.filePath)) {
          fileBuffer = fs.readFileSync(state.fileInfo.filePath);
          originalFilename = state.fileInfo.originalFilename || path.basename(state.fileInfo.filePath);
          if (originalFilename.toLowerCase().endsWith('.pdf')) {
            fileMimetype = 'application/pdf';
          } else if (/\.(jpg|jpeg|png)$/i.test(originalFilename)) {
            fileMimetype = 'image/jpeg';
          }
          logger.info(`[OfficeAlert] Loaded attachment: ${originalFilename} (${fileBuffer.length} bytes)`);
        } else {
          logger.warn(`[OfficeAlert] Attachment not found at ${state.fileInfo.filePath}`);
        }
      } catch (fe) {
        logger.error(`[OfficeAlert] Failed to read attachment file: ${fe.message}`);
      }
    }

    for (let i = 0; i < state.candidates.length; i++) {
      if (state.status === 'aborted') {
        logger.warn(`[OfficeAlert] Broadcast ${broadcastId} was aborted by user.`);
        break;
      }

      while (state.status === 'paused') {
        await sleep(2000);
        if (state.status === 'aborted') break;
      }
      if (state.status === 'aborted') break;

      state.currentIndex = i;
      const candidate = state.candidates[i];

      // Format phone number to WhatsApp JID
      let cleanPhone = normalizePhoneNumber(candidate.mobile) || candidate.mobile.replace(/[^0-9]/g, '');
      if (cleanPhone.length === 10 && /^[6-9]\d{9}$/.test(cleanPhone)) {
        cleanPhone = '91' + cleanPhone;
      }
      const toJid = formatJid(cleanPhone) || `${cleanPhone}@s.whatsapp.net`;

      // Compose personalized message with dynamic variables
      let personalizedText = (state.messageTemplate || '')
        .replace(/\{name\}/gi, candidate.name)
        .replace(/\{candidate_name\}/gi, candidate.name)
        .replace(/\{job_tag\}/gi, candidate.tag_name || 'পরীক্ষার নোটিশ')
        .replace(/\{exam_name\}/gi, candidate.tag_name || 'পরীক্ষার নোটিশ')
        .replace(/\{date\}/gi, new Date().toLocaleDateString('en-GB'));

      // Resolve Spintax alternatives {option1|option2|...} so each candidate gets distinct message phrasing
      personalizedText = parseSpintext(personalizedText);

      candidate.status = 'sending';

      try {
        if (fileBuffer) {
          // Send document with caption
          const sendType = fileMimetype.startsWith('image/') ? 'image' : 'document';
          await baileysService.sendMediaMessage(
            state.sessionId,
            toJid,
            sendType,
            fileBuffer,
            personalizedText,
            originalFilename,
            { mimetype: fileMimetype }
          );
        } else {
          // Send pure text
          await baileysService.sendTextMessage(state.sessionId, toJid, personalizedText);
        }

        candidate.status = 'delivered';
        candidate.sentAt = new Date().toISOString();
        state.sentCount++;

        state.logs.unshift({
          time: new Date().toLocaleTimeString('en-GB'),
          candidate: candidate.name,
          phone: candidate.mobile,
          status: 'Delivered',
          tag: candidate.tag_name
        });

        logger.info(`✓ [OfficeAlert ${i + 1}/${state.total}] Delivered to ${candidate.name} (${candidate.mobile})`);
      } catch (err) {
        candidate.status = 'failed';
        candidate.error = err.message;
        state.failCount++;

        state.logs.unshift({
          time: new Date().toLocaleTimeString('en-GB'),
          candidate: candidate.name,
          phone: candidate.mobile,
          status: 'Failed',
          tag: candidate.tag_name,
          error: err.message
        });

        logger.error(`✗ [OfficeAlert ${i + 1}/${state.total}] Failed to ${candidate.name}: ${err.message}`);
      }

      // Trim logs to keep memory lean
      if (state.logs.length > 200) state.logs.pop();

      // Human-like jitter delay between sends (if not last item)
      if (i < state.candidates.length - 1 && state.status === 'running') {
        const jitter = Math.floor(Math.random() * (state.maxDelay - state.minDelay + 1)) + state.minDelay;
        await sleep(jitter * 1000);
      }
    }

    if (state.status !== 'aborted') {
      state.status = 'completed';
    }
    state.endTime = new Date().toISOString();
    logger.info(`🏁 [OfficeAlert] Broadcast ${broadcastId} ended with status: ${state.status} (${state.sentCount} sent, ${state.failCount} failed)`);
  }

  /**
   * Get status of broadcast
   */
  getBroadcastStatus(broadcastId) {
    const state = this.broadcasts.get(broadcastId);
    if (!state) return null;

    const percent = state.total > 0 ? Math.round(((state.sentCount + state.failCount) / state.total) * 100) : 0;
    return {
      id: state.id,
      sessionId: state.sessionId,
      status: state.status,
      total: state.total,
      sentCount: state.sentCount,
      failCount: state.failCount,
      progressPercent: percent,
      currentIndex: state.currentIndex + 1,
      startTime: state.startTime,
      endTime: state.endTime,
      logs: state.logs.slice(0, 30),
      candidates: state.candidates
    };
  }

  /**
   * Abort or Pause a broadcast
   */
  controlBroadcast(broadcastId, action) {
    const state = this.broadcasts.get(broadcastId);
    if (!state) return false;

    if (action === 'abort' || action === 'stop') {
      state.status = 'aborted';
      return true;
    } else if (action === 'pause') {
      state.status = 'paused';
      return true;
    } else if (action === 'resume') {
      state.status = 'running';
      return true;
    }
    return false;
  }
}

module.exports = new OfficeAlertService();
