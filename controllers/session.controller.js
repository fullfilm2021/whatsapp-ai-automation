/**
 * WhatsApp Session Controller
 * Multi-device Baileys session management, QR/Pairing code generation, ZIP export/import, rename & clone
 */

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { v4: uuidv4 } = require('uuid');
const { query } = require('../config/database');
const appConfig = require('../config/app');
const baileysService = require('../services/baileys.service');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');

/**
 * Helper to verify whether a given sessionId belongs to the user
 */
async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId) return false;
  const [row] = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, user.id]);
  return Boolean(row);
}

let humanAgentColEnsured = false;
async function ensureHumanAgentColumn() {
  if (humanAgentColEnsured) return;
  try {
    const cols = await query("SHOW COLUMNS FROM sessions LIKE 'human_agent_phone'");
    if (!cols || cols.length === 0) {
      await query("ALTER TABLE sessions ADD COLUMN human_agent_phone TEXT NULL DEFAULT NULL AFTER custom_prompt");
      logger.info('[SessionController] Auto-added human_agent_phone column to sessions table.');
    } else if (cols[0].Type && String(cols[0].Type).toLowerCase().includes('varchar(30)')) {
      await query("ALTER TABLE sessions MODIFY COLUMN human_agent_phone TEXT NULL DEFAULT NULL");
      logger.info('[SessionController] Upgraded human_agent_phone column to TEXT for multi-number support.');
    }
    humanAgentColEnsured = true;
  } catch (e) { }
}

class SessionController {
  /**
   * List all user sessions
   */
  async listSessions(req, res) {
    try {
      await ensureHumanAgentColumn();
      const sessions = await query(
        `SELECT s.id, s.session_id, s.name, s.phone_number, s.status, s.pairing_code, s.qr_code,
                s.auto_reply, s.auto_read, s.auto_reject_calls, 
                s.gemini_enabled, s.gemini_api_key, s.job_alert_enabled, s.tts_enabled, s.custom_prompt, s.human_agent_phone, s.created_at,
                (SELECT COUNT(*) FROM job_subscribers js WHERE js.session_id = s.session_id AND js.is_active = 1) AS job_subscribers_count,
                d.platform as device_platform, d.pushname as device_pushname, d.user_agent as device_user_agent, d.last_seen as device_last_seen,
                (SELECT c.img_url FROM contacts c WHERE c.session_id = s.session_id AND (c.jid = CONCAT(s.phone_number, '@s.whatsapp.net') OR c.jid LIKE CONCAT(s.phone_number, '%')) ORDER BY c.id DESC LIMIT 1) as contact_img_url
         FROM sessions s
         LEFT JOIN devices d ON d.session_id = s.session_id
         WHERE s.user_id = ? ORDER BY s.id DESC`,
        [req.user.id]
      );

      // Add in-memory cached DPs and live status/pairing code
      const enriched = await Promise.all(sessions.map(async s => {
        let imgUrl = s.contact_img_url || null;
        if (!imgUrl && s.status === 'CONNECTED') {
          imgUrl = await baileysService.getSessionProfilePicture(s.session_id);
        }
        const memSess = baileysService.sessions.get(s.session_id);
        const livePairing = memSess?.pairingCode || null;
        const liveQr = memSess?.qr || s.qr_code || null;
        const maskedApiKey = (s.gemini_api_key && String(s.gemini_api_key).trim().length > 8)
          ? `${s.gemini_api_key.substring(0, 6)}...${s.gemini_api_key.slice(-4)}`
          : null;
        return {
          ...s,
          gemini_api_key: maskedApiKey,
          has_custom_api_key: Boolean(s.gemini_api_key && String(s.gemini_api_key).trim().length > 8),
          img_url: imgUrl,
          pairing_code: livePairing,
          qr_code: liveQr
        };
      }));

      return ApiResponse.success(res, enriched, 'Sessions retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch sessions', 500, err.message);
    }
  }

  /**
   * Create a new Session
   */
  async createSession(req, res) {
    try {
      const { webhookUrl, webhookSecret, autoReply = false, autoRead = false, geminiEnabled = false, ttsEnabled = true, customPrompt = null } = req.body;
      const rawName = req.body.name || req.body.sessionId || req.body.session_id;
      if (!rawName) {
        return ApiResponse.error(res, 'Session name is required.', 400);
      }
      const name = String(rawName).trim();
      const rawPhone = req.body.phoneNumber || req.body.phone_number || null;
      const phoneNumber = rawPhone ? String(rawPhone).trim().replace(/[^0-9]/g, '') : null;

      // Enforce max 5 sessions limit for non-admin accounts
      const isAdmin = req.user?.role === 'admin';
      if (!isAdmin) {
        const [cntRow] = await query('SELECT COUNT(*) as count FROM sessions WHERE user_id = ?', [req.user.id]);
        const currentCount = Number(cntRow?.count || 0);
        if (currentCount >= 5) {
          return ApiResponse.error(
            res,
            'Maximum session limit reached (5 sessions max per account). Please delete an existing session or contact support to upgrade.',
            403,
            { maxLimit: 5, currentCount }
          );
        }
      }

      // Determine sessionId: if custom sessionId passed and is safe alphanumeric, check availability or generate
      const rawCustomId = req.body.sessionId || req.body.session_id;
      let sessionId;
      if (rawCustomId && typeof rawCustomId === 'string' && /^[a-zA-Z0-9_-]{2,64}$/.test(rawCustomId.trim())) {
        const candidate = rawCustomId.trim();
        const [existing] = await query('SELECT id FROM sessions WHERE session_id = ? LIMIT 1', [candidate]);
        if (existing) {
          sessionId = `sess_${candidate}_${uuidv4().substring(0, 6)}`;
        } else {
          sessionId = candidate;
        }
      } else {
        sessionId = `sess_${Date.now()}_${uuidv4().substring(0, 8)}`;
      }

      const trimmedPrompt = (typeof customPrompt === 'string' && customPrompt.trim().length > 0) ? customPrompt.trim() : null;
      const rawKey = req.body.geminiApiKey || req.body.gemini_api_key;
      let cleanKey = (rawKey && String(rawKey).trim().length > 10) ? String(rawKey).trim() : null;

      // Auto-inherit: If no specific key is provided for this new session, inherit from user's account or existing sessions
      if (!cleanKey) {
        const [uKey] = await query('SELECT gemini_api_key FROM users WHERE id = ?', [req.user.id]);
        if (uKey && uKey.gemini_api_key && uKey.gemini_api_key.trim()) {
          cleanKey = uKey.gemini_api_key.trim();
        } else {
          const [sKey] = await query(
            'SELECT gemini_api_key FROM sessions WHERE user_id = ? AND gemini_api_key IS NOT NULL AND TRIM(gemini_api_key) != "" LIMIT 1',
            [req.user.id]
          );
          if (sKey && sKey.gemini_api_key && sKey.gemini_api_key.trim()) {
            cleanKey = sKey.gemini_api_key.trim();
          }
        }
      } else {
        // Sync to user account so future sessions have it by default
        await query('UPDATE users SET gemini_api_key = ? WHERE id = ?', [cleanKey, req.user.id]).catch(() => {});
      }

      await query(
        `INSERT INTO sessions (session_id, user_id, name, phone_number, status, webhook_url, webhook_secret, auto_reply, auto_read, gemini_enabled, gemini_api_key, tts_enabled, custom_prompt)
         VALUES (?, ?, ?, ?, 'DISCONNECTED', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [sessionId, req.user.id, name, phoneNumber, webhookUrl || null, webhookSecret || null, autoReply ? 1 : 0, autoRead ? 1 : 0, geminiEnabled ? 1 : 0, cleanKey, ttsEnabled ? 1 : 0, trimmedPrompt]
      );

      return ApiResponse.success(res, { sessionId, name, phone_number: phoneNumber, status: 'DISCONNECTED', gemini_api_key: cleanKey, ttsEnabled: Boolean(ttsEnabled), customPrompt: trimmedPrompt }, 'Session created successfully.', 201);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to create session', 500, err.message);
    }
  }

  /**
   * Get AI Custom Persona / Prompt for Session
   */
  async getSessionPrompt(req, res) {
    try {
      await ensureHumanAgentColumn();
      const { sessionId } = req.params;
      const [sess] = await query(
        'SELECT session_id, name, phone_number, gemini_enabled, gemini_api_key, custom_prompt, human_agent_phone FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1',
        [sessionId, req.user.id]
      );
      if (!sess) {
        return ApiResponse.error(res, 'Session not found.', 404);
      }
      return ApiResponse.success(res, sess, 'Session AI prompt retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch session AI prompt', 500, err.message);
    }
  }

  /**
   * Update AI Custom Persona / Prompt & API Key for Session
   */
  async updateSessionPrompt(req, res) {
    try {
      await ensureHumanAgentColumn();
      const { sessionId } = req.params;
      const { customPrompt } = req.body;
      const rawKey = req.body.geminiApiKey !== undefined ? req.body.geminiApiKey : req.body.gemini_api_key;
      const rawAgentPhone = req.body.humanAgentPhone !== undefined ? req.body.humanAgentPhone : req.body.human_agent_phone;

      const trimmedPrompt = (typeof customPrompt === 'string' && customPrompt.trim().length > 0)
        ? customPrompt.trim()
        : null;

      const cleanKey = (rawKey !== undefined)
        ? (rawKey && String(rawKey).trim().length > 0 ? String(rawKey).trim() : null)
        : undefined;

      const cleanAgentPhone = (rawAgentPhone !== undefined)
        ? (() => {
            const list = String(rawAgentPhone || '')
              .split(/[,\n;]+/)
              .map(p => p.replace(/[^0-9]/g, '').trim())
              .filter(p => p.length >= 8 && p.length <= 15);
            const unique = [...new Set(list)];
            return unique.length > 0 ? unique.join(', ') : null;
          })()
        : undefined;

      const sess = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, req.user.id]);
      if (sess.length === 0) {
        return ApiResponse.error(res, 'Session not found.', 404);
      }

      const updates = ['custom_prompt = ?'];
      const params = [trimmedPrompt];

      if (cleanKey !== undefined) {
        updates.push('gemini_api_key = ?');
        params.push(cleanKey);
        if (cleanKey) {
          await query('UPDATE users SET gemini_api_key = ? WHERE id = ?', [cleanKey, req.user.id]).catch(() => {});
        }
      }

      if (cleanAgentPhone !== undefined) {
        updates.push('human_agent_phone = ?');
        params.push(cleanAgentPhone);
      }

      params.push(sessionId, req.user.id);
      await query(
        `UPDATE sessions SET ${updates.join(', ')} WHERE session_id = ? AND user_id = ?`,
        params
      );

      return ApiResponse.success(res, { sessionId, customPrompt: trimmedPrompt, gemini_api_key: cleanKey, human_agent_phone: cleanAgentPhone }, 'Session AI settings updated successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to update session AI settings', 500, err.message);
    }
  }

  /**
   * Check live connection status of a session with Baileys
   */
  async checkConnection(req, res) {
    try {
      const { sessionId } = req.params;
      const [dbSess] = await query('SELECT session_id, name, phone_number, status FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, req.user.id]);
      if (!dbSess) {
        return ApiResponse.error(res, 'Session not found or access denied.', 404);
      }

      const memSess = baileysService.sessions.get(sessionId);
      const isSocketLive = Boolean(memSess?.socket && memSess?.socket?.ws?.readyState === 1);
      const isRegistered = Boolean(memSess?.socket?.user?.id || memSess?.socket?.authState?.creds?.registered);

      let status = memSess?.status || dbSess.status || 'DISCONNECTED';
      if (isSocketLive && isRegistered) {
        status = 'CONNECTED';
        if (dbSess.status !== 'CONNECTED') {
          await query('UPDATE sessions SET status = "CONNECTED", qr_code = NULL, pairing_code = NULL WHERE session_id = ?', [sessionId]);
        }
      } else if (status === 'CONNECTED' && !isSocketLive) {
        // Auto-heal socket if unexpectedly disconnected
        baileysService.initSession(sessionId).catch(() => {});
        status = 'CONNECTING';
      }

      const isConnected = status === 'CONNECTED';
      const userJid = memSess?.socket?.user?.id || null;
      const pushName = memSess?.socket?.user?.name || dbSess.name;
      const phone = dbSess.phone_number || (userJid ? userJid.split('@')[0] : null);

      return ApiResponse.success(res, {
        sessionId,
        status,
        isConnected,
        userJid,
        pushName,
        phone
      }, isConnected ? 'WhatsApp connection is active and healthy.' : `Session status: ${status}`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to check connection', 500, err.message);
    }
  }

  /**
   * Start / Connect Session (returns QR Code)
   */
  async connectSession(req, res) {
    try {
      const { sessionId } = req.params;
      const { phoneNumber } = req.body || {};

      const sess = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, req.user.id]);
      if (sess.length === 0) {
        return ApiResponse.error(res, 'Session not found.', 404);
      }

      const sessionData = await baileysService.initSession(sessionId, phoneNumber);

      if (!sessionData.qr && !sessionData.pairingCode && sessionData.status === 'CONNECTING') {
        await new Promise(r => setTimeout(r, 1500));
      }

      const [dbSess] = await query('SELECT qr_code, pairing_code, status FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);

      const currentStatus = sessionData.status || dbSess?.status || 'CONNECTING';
      const isConnected = currentStatus === 'CONNECTED';

      return ApiResponse.success(res, {
        sessionId,
        status: currentStatus,
        qr: isConnected ? null : (sessionData.qr || dbSess?.qr_code || null),
        pairingCode: isConnected ? null : (sessionData.pairingCode || dbSess?.pairing_code || null)
      }, isConnected ? 'Session is already connected.' : 'Session connection initialized.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to connect session', 500, err.message);
    }
  }

  /**
   * Disconnect / Logout Session
   */
  async disconnectSession(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }
      await baileysService.logoutSession(sessionId);
      return ApiResponse.success(res, null, 'Session disconnected.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to disconnect session', 500, err.message);
    }
  }

  /**
   * Delete Session
   */
  async deleteSession(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }
      await baileysService.logoutSession(sessionId);
      const sql = req.user.role === 'admin'
        ? 'DELETE FROM sessions WHERE session_id = ?'
        : 'DELETE FROM sessions WHERE session_id = ? AND user_id = ?';
      const params = req.user.role === 'admin' ? [sessionId] : [sessionId, req.user.id];
      await query(sql, params);
      return ApiResponse.success(res, null, 'Session deleted.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete session', 500, err.message);
    }
  }

  /**
   * Session Statistics
   */
  async getSessionStats(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const [msgStats] = await query(
        `SELECT 
           COUNT(*) as total_messages,
           SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) as sent,
           SUM(CASE WHEN status = 'DELIVERED' THEN 1 ELSE 0 END) as delivered,
           SUM(CASE WHEN status = 'READ' THEN 1 ELSE 0 END) as read_count,
           SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed
         FROM messages WHERE session_id = ?`,
        [sessionId]
      );
      return ApiResponse.success(res, msgStats || {}, 'Session stats retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch session stats', 500, err.message);
    }
  }

  /**
   * Export Session to ZIP
   */
  async exportSessionZip(req, res) {
    try {
      const { sessionId } = req.params;
      const sess = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, req.user.id]);
      if (sess.length === 0) {
        return ApiResponse.error(res, 'Session not found or access denied.', 404);
      }

      const sessionDir = path.join(appConfig.paths.sessions, sessionId);
      if (!fs.existsSync(sessionDir)) {
        return ApiResponse.error(res, 'Session auth folder not found.', 404);
      }

      const zip = new AdmZip();
      zip.addLocalFolder(sessionDir);
      const zipBuffer = zip.toBuffer();

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${sessionId}-backup.zip"`);
      return res.send(zipBuffer);
    } catch (err) {
      return ApiResponse.error(res, 'Export failed', 500, err.message);
    }
  }

  /**
   * Import Session from ZIP file
   */
  async importSessionZip(req, res) {
    let tempPath = null;
    try {
      if (!req.file) {
        return ApiResponse.error(res, 'ZIP file required.', 400);
      }

      // Enforce max 5 sessions limit for non-admin accounts
      const isAdmin = req.user?.role === 'admin';
      if (!isAdmin) {
        const [cntRow] = await query('SELECT COUNT(*) as count FROM sessions WHERE user_id = ?', [req.user.id]);
        const currentCount = Number(cntRow?.count || 0);
        if (currentCount >= 5) {
          return ApiResponse.error(
            res,
            'Maximum session limit reached (5 sessions max per account). Cannot import additional sessions.',
            403,
            { maxLimit: 5, currentCount }
          );
        }
      }
      tempPath = req.file.path;

      const sessionId = `sess_imp_${Date.now()}_${uuidv4().substring(0, 6)}`;
      const targetDir = path.join(appConfig.paths.sessions, sessionId);

      const zip = new AdmZip(tempPath);
      const zipEntries = zip.getEntries();
      for (const entry of zipEntries) {
        if (entry.entryName.includes('..') || path.isAbsolute(entry.entryName)) {
          return ApiResponse.error(res, 'Malicious ZIP file structure detected (Path traversal rejected).', 400);
        }
      }

      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      zip.extractAllTo(targetDir, true);

      await query(
        `INSERT INTO sessions (session_id, user_id, name, status) VALUES (?, ?, ?, 'DISCONNECTED')`,
        [sessionId, req.user.id, `Imported Session ${sessionId}`]
      );

      return ApiResponse.success(res, { sessionId }, 'Session imported successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Import failed: ' + err.message, 500);
    } finally {
      if (tempPath && fs.existsSync(tempPath)) {
        try { fs.unlinkSync(tempPath); } catch (e) {}
      }
    }
  }

  /**
   * GET /api/v1/sessions/:sessionId/pairing-code?phoneNumber=9876543210
   */
  async getPairingCode(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const phoneNumber = req.query.phoneNumber || req.body?.phoneNumber || null;

      if (!phoneNumber) {
        return ApiResponse.error(res, 'phoneNumber query parameter is required (e.g. ?phoneNumber=919876543210).', 400);
      }

      let pairingCode = null;
      try {
        pairingCode = await baileysService.requestPairingCode(sessionId, phoneNumber);
      } catch (reqErr) {
        logger.error(`[PairingCode] Baileys error for ${sessionId}: ${reqErr.message}`);
        return ApiResponse.error(res, `Failed to generate pairing code: ${reqErr.message}`, 500);
      }

      return ApiResponse.success(res, { sessionId, phoneNumber, pairingCode }, 'Pairing code generated successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch pairing code', 500, err.message);
    }
  }

  /**
   * GET /api/v1/sessions/:sessionId/qr
   */
  async getQrCode(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const sessionData = await baileysService.initSession(sessionId);
      
      let qr = sessionData.qr;
      if (!qr) {
        const [dbSess] = await query('SELECT qr_code FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
        qr = dbSess?.qr_code || null;
      }

      return ApiResponse.success(res, { sessionId, qr }, 'QR code retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch QR code', 500, err.message);
    }
  }

  /**
   * PATCH /api/v1/sessions/:sessionId/toggle-gemini
   */
  async toggleGemini(req, res) {
    try {
      const { sessionId } = req.params;
      const { enabled } = req.body;
      const val = enabled ? 1 : 0;
      const result = await query(
        'UPDATE sessions SET gemini_enabled = ?, auto_reply = ? WHERE session_id = ? AND user_id = ?',
        [val, val, sessionId, req.user.id]
      );
      if (!result || result.affectedRows === 0) {
        return ApiResponse.error(res, 'Session not found or access denied.', 404);
      }
      return ApiResponse.success(
        res,
        { sessionId, gemini_enabled: Boolean(val), auto_reply: Boolean(val) },
        `AI Auto-reply ${val ? 'enabled' : 'disabled'} successfully.`
      );
    } catch (err) {
      return ApiResponse.error(res, 'Failed to toggle AI auto-reply', 500, err.message);
    }
  }

  /**
   * PATCH /api/v1/sessions/:sessionId/toggle-tts
   */
  async toggleTts(req, res) {
    try {
      const { sessionId } = req.params;
      const { enabled } = req.body;
      const val = enabled ? 1 : 0;
      const result = await query(
        'UPDATE sessions SET tts_enabled = ? WHERE session_id = ? AND user_id = ?',
        [val, sessionId, req.user.id]
      );
      if (!result || result.affectedRows === 0) {
        return ApiResponse.error(res, 'Session not found or access denied.', 404);
      }
      return ApiResponse.success(
        res,
        { sessionId, tts_enabled: Boolean(val) },
        `TTS voice reply ${val ? 'enabled' : 'disabled'} successfully.`
      );
    } catch (err) {
      return ApiResponse.error(res, 'Failed to toggle TTS voice reply', 500, err.message);
    }
  }

  /**
   * PATCH /api/v1/sessions/:sessionId/toggle-job-alert
   */
  async toggleJobAlert(req, res) {
    try {
      if (req.user.role !== 'admin') {
        return ApiResponse.error(res, 'Forbidden. Office Job Alert feature is available only for Admin.', 403);
      }
      const { sessionId } = req.params;
      const { enabled } = req.body;
      const val = enabled ? 1 : 0;
      const result = await query(
        'UPDATE sessions SET job_alert_enabled = ? WHERE session_id = ? AND user_id = ?',
        [val, sessionId, req.user.id]
      );
      if (!result || result.affectedRows === 0) {
        return ApiResponse.error(res, 'Session not found or access denied.', 404);
      }
      return ApiResponse.success(
        res,
        { sessionId, job_alert_enabled: Boolean(val) },
        `Job Alert Auto-Broadcast ${val ? 'enabled' : 'disabled'} for this session.`
      );
    } catch (err) {
      return ApiResponse.error(res, 'Failed to toggle Job Alert', 500, err.message);
    }
  }

  /**
   * PATCH /api/v1/sessions/:sessionId/settings
   */
  async updateSessionSettings(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const { name, webhookUrl, webhookSecret } = req.body;

      if (webhookUrl && typeof webhookUrl === 'string' && webhookUrl.trim().length > 0) {
        const cleanWebhook = webhookUrl.trim();
        try {
          const parsed = new URL(cleanWebhook);
          if (!['http:', 'https:'].includes(parsed.protocol)) {
            return ApiResponse.error(res, 'Webhook URL must use HTTP or HTTPS protocol.', 400);
          }
          const host = parsed.hostname.toLowerCase();
          if (process.env.APP_ENV !== 'development') {
            if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' ||
                /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) || /^169\.254\./.test(host)) {
              return ApiResponse.error(res, 'Internal or private network webhook URLs are forbidden.', 400);
            }
          }
        } catch (urlErr) {
          return ApiResponse.error(res, 'Invalid webhook URL format.', 400);
        }
      }

      const [existing] = await query('SELECT name, webhook_url, webhook_secret FROM sessions WHERE session_id = ?', [sessionId]);
      if (!existing) {
        return ApiResponse.error(res, 'Session not found.', 404);
      }

      const updatedName = name !== undefined ? (name ? String(name).trim() : null) : existing.name;
      const updatedWebhook = webhookUrl !== undefined ? (webhookUrl ? String(webhookUrl).trim() : null) : existing.webhook_url;
      const updatedSecret = webhookSecret !== undefined ? (webhookSecret ? String(webhookSecret).trim() : null) : existing.webhook_secret;

      await query(
        `UPDATE sessions SET 
           name = ?,
           webhook_url = ?,
           webhook_secret = ?
         WHERE session_id = ?`,
        [updatedName, updatedWebhook, updatedSecret, sessionId]
      );

      return ApiResponse.success(res, { sessionId, name: updatedName, webhookUrl: updatedWebhook, webhookSecret: updatedSecret }, 'Session settings updated successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to update session settings', 500, err.message);
    }
  }

  /**
   * GET /api/v1/sessions/:sessionId/job-subscribers
   */
  async getJobSubscribers(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const subscribers = await query(
        `SELECT id, session_id, phone_number, user_jid, name, is_active, subscribed_at, unsubscribed_at, last_alert_sent_at, created_at
         FROM job_subscribers 
         WHERE session_id = ? 
         ORDER BY is_active DESC, id DESC`,
        [sessionId]
      );
      return ApiResponse.success(res, subscribers, 'Job alert subscribers fetched.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch subscribers', 500, err.message);
    }
  }

  /**
   * POST /api/v1/sessions/:sessionId/job-subscribers
   */
  async addJobSubscriber(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const rawPhone = req.body.phoneNumber || req.body.phone;
      if (!rawPhone || !String(rawPhone).trim()) {
        return ApiResponse.error(res, 'Phone number is required.', 400);
      }
      const phoneNumber = String(rawPhone).trim();
      const name = req.body.name;
      const jobAlertService = require('../services/jobAlert.service');
      await jobAlertService.subscribe(sessionId, phoneNumber, null, name || null);
      return ApiResponse.success(res, { sessionId, phoneNumber, name }, 'Subscriber added successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to add subscriber', 500, err.message);
    }
  }

  /**
   * PATCH /api/v1/sessions/:sessionId/job-subscribers/:subscriberId/toggle
   */
  async toggleJobSubscriber(req, res) {
    try {
      const { sessionId, subscriberId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      await query(
        `UPDATE job_subscribers 
         SET is_active = IF(is_active = 1, 0, 1),
             unsubscribed_at = IF(is_active = 1, NULL, NOW())
         WHERE id = ? AND session_id = ?`,
        [subscriberId, sessionId]
      );
      return ApiResponse.success(res, { subscriberId }, 'Subscriber status toggled.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to toggle subscriber', 500, err.message);
    }
  }

  /**
   * DELETE /api/v1/sessions/:sessionId/job-subscribers/:subscriberId
   */
  async deleteJobSubscriber(req, res) {
    try {
      const { sessionId, subscriberId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      await query(
        'DELETE FROM job_subscribers WHERE id = ? AND session_id = ?',
        [subscriberId, sessionId]
      );
      return ApiResponse.success(res, { subscriberId }, 'Subscriber deleted.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete subscriber', 500, err.message);
    }
  }

  /**
   * POST /api/v1/sessions/:sessionId/job-broadcast
   */
  async broadcastJobCustomNotice(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const { title, messageText, category } = req.body;
      if (!title || !title.trim()) {
        return ApiResponse.error(res, 'Notice title is required.', 400);
      }
      const jobAlertService = require('../services/jobAlert.service');
      const baileysService = require('../services/baileys.service');

      const jobData = {
        title: title.trim(),
        category: category || 'job',
        aiCardText: messageText && messageText.trim() ? messageText.trim() : null,
        source: 'manual_broadcast',
        force: true
      };

      const result = await jobAlertService.broadcastJobNotice(baileysService, sessionId, jobData);
      return ApiResponse.success(res, result, 'Broadcast initiated with safe Anti-Ban pacing.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to broadcast notice', 500, err.message);
    }
  }

  /**
   * GET /api/v1/sessions/:sessionId/job-broadcast/status
   */
  async getJobBroadcastStatus(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const jobAlertService = require('../services/jobAlert.service');
      const status = await jobAlertService.getBroadcastStatus(sessionId);
      return ApiResponse.success(res, status, 'Broadcast status retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get broadcast status', 500, err.message);
    }
  }

  /**
   * GET /api/v1/sessions/:sessionId/job-broadcast/history
   */
  async getJobBroadcastHistory(req, res) {
    try {
      const { sessionId } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const jobAlertService = require('../services/jobAlert.service');
      const history = await jobAlertService.getBroadcastHistory(sessionId);
      return ApiResponse.success(res, history, 'Broadcast history retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get broadcast history', 500, err.message);
    }
  }
}

module.exports = new SessionController();
