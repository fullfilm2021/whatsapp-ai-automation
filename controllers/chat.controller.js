/**
 * WhatsApp Chat & Conversation History Controller
 * Strict Multi-User Data Isolation (User vs Admin)
 */

const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const memoryRepository = require('../repositories/memoryRepository');
const memoryService = require('../services/memoryService');
const { formatJid } = require('../utils/helpers');
const ApiResponse = require('../utils/response');
const ignoredNumberService = require('../services/ignoredNumber.service');
const { resolveTargetSession } = require('./message.controller');
const path = require('path');
const appConfig = require('../config/app');

/**
 * Helper to verify whether a given sessionId belongs to the user
 */
async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId) return false;
  const [row] = await query('SELECT id FROM sessions WHERE (session_id = ? OR id = ?) AND user_id = ? LIMIT 1', [sessionId, sessionId, user.id]);
  return Boolean(row);
}

class ChatController {
  /**
   * Get Message History for a Chat
   */
  async getMessages(req, res) {
    try {
      const { sessionId, jid } = req.params;
      const { limit = 50, page = 1 } = req.query;
      const offset = (page - 1) * limit;

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or unauthorized.', 403);
      }

      const targetJid = formatJid(jid);

      const messages = await query(
        `SELECT id, session_id, message_id, jid, sender, from_me, message_type, content, media_url, status, timestamp, created_at
         FROM messages 
         WHERE session_id = ? AND jid = ? 
         ORDER BY id DESC LIMIT ? OFFSET ?`,
        [sessionId, targetJid, parseInt(limit, 10), parseInt(offset, 10)]
      );

      const [totalCount] = await query(
        `SELECT COUNT(*) as count FROM messages WHERE session_id = ? AND jid = ?`,
        [sessionId, targetJid]
      );

      return ApiResponse.paginate(res, messages, totalCount?.count || 0, page, limit, 'Messages retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch messages', 500, err.message);
    }
  }

  /**
   * Update Presence (Typing, Recording, Online)
   */
  async updatePresence(req, res) {
    try {
      const { sessionId, jid, presence } = req.body;
      if (!['composing', 'recording', 'paused', 'available', 'unavailable'].includes(presence)) {
        return ApiResponse.error(res, 'Invalid presence type.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or unauthorized.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const targetJid = formatJid(jid);
      await socket.sendPresenceUpdate(presence, targetJid);

      return ApiResponse.success(res, null, `Presence updated to ${presence}.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to update presence', 500, err.message);
    }
  }

  /**
   * Get All Active Live Chat Conversations (Strictly Isolated by User vs Admin)
   */
  async getLiveConversations(req, res) {
    try {
      const { sessionId } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id;

      // Always fetch sessions first so dropdown can be populated regardless of chat count
      let activeSessions = [];
      try {
        let sessSql = `SELECT session_id, phone_number, name, status FROM sessions`;
        let sessParams = [];
        if (!isAdmin) {
          sessSql += ` WHERE user_id = ?`;
          sessParams.push(userId);
        }
        sessSql += ` ORDER BY (status = 'CONNECTED') DESC, id DESC`;
        const sessRows = await query(sessSql, sessParams);
        if (Array.isArray(sessRows)) {
          activeSessions = sessRows.map(s => ({
            sessionId: s.session_id,
            phoneNumber: s.phone_number || s.session_id,
            name: s.name || s.phone_number || s.session_id,
            status: s.status || 'UNKNOWN'
          }));
        }
      } catch (e) { }

      // Resolve sessionId if numeric or alias
      let effectiveSessionId = sessionId;
      if (effectiveSessionId && effectiveSessionId !== 'all') {
        if (/^\d+$/.test(effectiveSessionId)) {
          const [sessRow] = await query('SELECT session_id FROM sessions WHERE id = ? LIMIT 1', [effectiveSessionId]);
          if (sessRow?.session_id) effectiveSessionId = sessRow.session_id;
        }
      }

      // 1. Query distinct phone numbers from chat_memory sorted by latest ID
      let distinctSql = '';
      let distinctParams = [];

      if (!isAdmin) {
        distinctSql = `
          SELECT cm.phone_number, MAX(cm.id) AS last_id, COUNT(*) AS total_messages
          FROM chat_memory cm
          INNER JOIN sessions s ON cm.session_id = s.session_id
          WHERE s.user_id = ?
        `;
        distinctParams.push(userId);
        if (effectiveSessionId && effectiveSessionId !== 'all') {
          distinctSql += ` AND cm.session_id = ?`;
          distinctParams.push(effectiveSessionId);
        }
        distinctSql += ` GROUP BY cm.phone_number ORDER BY last_id DESC`;
      } else {
        let sessionFilterSql = '';
        if (effectiveSessionId && effectiveSessionId !== 'all') {
          sessionFilterSql = 'WHERE session_id = ?';
          distinctParams.push(effectiveSessionId);
        }
        distinctSql = `
          SELECT phone_number, MAX(id) AS last_id, COUNT(*) AS total_messages
          FROM chat_memory
          ${sessionFilterSql}
          GROUP BY phone_number
          ORDER BY last_id DESC
        `;
      }

      const distinctPhones = await query(distinctSql, distinctParams);

      if (!distinctPhones || distinctPhones.length === 0) {
        return ApiResponse.success(res, { conversations: [], activeSessions }, 'No live conversations found.');
      }

      const lastIds = distinctPhones.map(dp => dp.last_id);

      // 2. Fetch the actual last message details for those IDs
      const lastMessages = await query(
        `SELECT id, phone_number, session_id, message, role, message_timestamp, created_at
         FROM chat_memory 
         WHERE id IN (${lastIds.map(() => '?').join(',')})`,
        lastIds
      );

      const msgMap = {};
      if (Array.isArray(lastMessages)) {
        lastMessages.forEach(m => { msgMap[m.phone_number] = m; });
      }

      // 3. Ignored numbers lookup (scoped to user)
      let pausedSet = new Set();
      try {
        let pSql = `SELECT phone_number FROM ignored_numbers`;
        let pParams = [];
        if (!isAdmin) {
          pSql += ` WHERE user_id = ?`;
          pParams.push(userId);
        }
        const pausedRows = await query(pSql, pParams);
        if (Array.isArray(pausedRows)) {
          pausedRows.forEach(p => {
            pausedSet.add(p.phone_number);
            const d = String(p.phone_number).replace(/[^0-9]/g, '');
            if (d) {
              pausedSet.add(d);
              pausedSet.add('+' + d);
            }
          });
        }
      } catch (e) { }

      let summaryMap = {};
      try {
        let sumSql = '';
        let sumParams = [];
        if (!isAdmin) {
          sumSql = `
            SELECT us.session_id, us.phone_number, us.summary 
            FROM user_summaries us
            INNER JOIN sessions s ON us.session_id = s.session_id
            WHERE s.user_id = ?
          `;
          sumParams.push(userId);
          if (sessionId && sessionId !== 'all') {
            sumSql += ` AND us.session_id = ?`;
            sumParams.push(sessionId);
          }
        } else {
          sumSql = `SELECT session_id, phone_number, summary FROM user_summaries`;
          if (sessionId && sessionId !== 'all') {
            sumSql += ` WHERE session_id = ?`;
            sumParams.push(sessionId);
          }
        }
        const summaryRows = await query(sumSql, sumParams);
        if (Array.isArray(summaryRows)) {
          summaryRows.forEach(s => {
            if (s.session_id && s.phone_number) {
              summaryMap[`${s.session_id}_${s.phone_number}`] = s.summary;
            }
            if (!summaryMap[s.phone_number]) {
              summaryMap[s.phone_number] = s.summary;
            }
          });
        }
      } catch (e) { }

      // 4. Contact name and avatar lookup (scoped to user)
      let contactMap = {};
      let contactImgMap = {};
      try {
        let cSql = `
          SELECT c.jid, c.lid, COALESCE(NULLIF(c.verified_name, ''), NULLIF(c.name, ''), c.notify_name) AS display_name, c.img_url 
          FROM contacts c
        `;
        let cParams = [];
        if (!isAdmin) {
          cSql += ` INNER JOIN sessions s ON c.session_id = s.session_id WHERE s.user_id = ?`;
          cParams.push(userId);
        }
        cSql += ` ORDER BY (CASE WHEN c.img_url IS NOT NULL AND c.img_url != '' THEN 1 ELSE 0 END) DESC, c.id DESC`;
        const contactRows = await query(cSql, cParams);
        if (Array.isArray(contactRows)) {
          contactRows.forEach(c => {
            const name = c.display_name;
            const img = c.img_url;
            if (c.jid) {
              const rawJid = c.jid;
              const rawDigits = rawJid.split('@')[0];
              const cleanDigits = rawDigits.split(':')[0].replace(/\D/g, '');

              const registerKey = (k) => {
                if (!k) return;
                if (name && !contactMap[k]) contactMap[k] = name;
                if (img && !contactImgMap[k]) contactImgMap[k] = img;
              };

              registerKey(rawDigits);
              registerKey(rawJid);
              if (cleanDigits) {
                registerKey(cleanDigits);
                registerKey(`+${cleanDigits}`);
                if (cleanDigits.length === 10) {
                  registerKey(`91${cleanDigits}`);
                  registerKey(`+91${cleanDigits}`);
                } else if (cleanDigits.startsWith('91') && cleanDigits.length === 12) {
                  registerKey(cleanDigits.substring(2));
                  registerKey(`+${cleanDigits}`);
                }
              }
            }
            if (c.lid) {
              const rawLid = c.lid.split('@')[0];
              if (name && !contactMap[rawLid]) contactMap[rawLid] = name;
              if (img && !contactImgMap[rawLid]) contactImgMap[rawLid] = img;
            }
          });
        }
      } catch (e) { }

      const conversations = distinctPhones.map(dp => {
        const phone = dp.phone_number;
        const lastMsg = msgMap[phone] || {};
        const msgSession = lastMsg.session_id || null;
        const cleanDigits = String(phone).replace(/\D/g, '');

        const matchedImg = contactImgMap[phone] || 
                           contactImgMap[cleanDigits] || 
                           (cleanDigits.length === 10 ? contactImgMap['91' + cleanDigits] : null) ||
                           (cleanDigits.startsWith('91') && cleanDigits.length === 12 ? contactImgMap[cleanDigits.substring(2)] : null) ||
                           null;

        const matchedName = contactMap[phone] || 
                            contactMap[cleanDigits] || 
                            (cleanDigits.length === 10 ? contactMap['91' + cleanDigits] : null) ||
                            (cleanDigits.startsWith('91') && cleanDigits.length === 12 ? contactMap[cleanDigits.substring(2)] : null) ||
                            null;

        return {
          phoneNumber: phone,
          sessionId: msgSession,
          lastMessage: lastMsg.message || '',
          lastRole: lastMsg.role || 'user',
          lastTime: (lastMsg.message_timestamp ? (lastMsg.message_timestamp < 1e11 ? lastMsg.message_timestamp * 1000 : lastMsg.message_timestamp) : null) || lastMsg.created_at || new Date(),
          totalMessages: dp.total_messages || 0,
          isAiPaused: pausedSet.has(phone),
          userSummary: (msgSession && summaryMap[`${msgSession}_${phone}`]) || summaryMap[phone] || null,
          contactName: matchedName,
          imgUrl: matchedImg
        };
      });

      return ApiResponse.success(res, { conversations, activeSessions }, 'Live conversations retrieved successfully.');
    } catch (err) {
      console.error('[getLiveConversations Error]:', err);
      return ApiResponse.error(res, 'Failed to fetch live conversations: ' + err.message, 500);
    }
  }

  /**
   * Get Live Messages for a specific phone number (Strictly Isolated by User vs Admin)
   */
  async getLiveMessages(req, res) {
    try {
      const { number } = req.params;
      const { sessionId } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id;

      if (!number) {
        return ApiResponse.error(res, 'Phone number parameter is required.', 400);
      }

      const cleanDigits = String(number).replace(/[^0-9]/g, '');

      let effectiveSessionId = sessionId;
      if (effectiveSessionId && effectiveSessionId !== 'all') {
        if (/^\d+$/.test(effectiveSessionId)) {
          const [sessRow] = await query('SELECT session_id FROM sessions WHERE id = ? LIMIT 1', [effectiveSessionId]);
          if (sessRow?.session_id) effectiveSessionId = sessRow.session_id;
        }
      }

      let sql = '';
      let params = [];

      if (!isAdmin) {
        sql = `
          SELECT cm.id, cm.session_id, cm.phone_number, cm.message_id, cm.message_timestamp, 
                 cm.role, cm.message_type, cm.message, cm.file_path, cm.file_name, cm.mime_type, 
                 cm.file_size, cm.quoted_message_id, cm.created_at 
          FROM chat_memory cm
          INNER JOIN sessions s ON cm.session_id = s.session_id
          WHERE s.user_id = ? AND (cm.phone_number = ? OR cm.phone_number = ? OR cm.phone_number LIKE ?)
        `;
        params = [userId, number, cleanDigits, `%${cleanDigits}%`];
        if (effectiveSessionId && effectiveSessionId !== 'all') {
          sql += ` AND cm.session_id = ?`;
          params.push(effectiveSessionId);
        }
        sql += ` ORDER BY cm.id ASC`;
      } else {
        sql = `
          SELECT id, session_id, phone_number, message_id, message_timestamp, 
                 role, message_type, message, file_path, file_name, mime_type, 
                 file_size, quoted_message_id, created_at 
          FROM chat_memory 
          WHERE (phone_number = ? OR phone_number = ? OR phone_number LIKE ?)
        `;
        params = [number, cleanDigits, `%${cleanDigits}%`];
        if (effectiveSessionId && effectiveSessionId !== 'all') {
          sql += ` AND session_id = ?`;
          params.push(effectiveSessionId);
        }
        sql += ` ORDER BY id ASC`;
      }

      const rows = await query(sql, params);

      let isAiPaused = false;
      try {
        let pSql = `SELECT id FROM ignored_numbers WHERE (phone_number = ? OR phone_number = ?)`;
        let pParams = [number, cleanDigits];
        if (!isAdmin) {
          pSql += ` AND user_id = ?`;
          pParams.push(userId);
        }
        pSql += ` LIMIT 1`;
        const pausedCheck = await query(pSql, pParams);
        isAiPaused = Array.isArray(pausedCheck) && pausedCheck.length > 0;
      } catch (e) { }

      let userSummary = null;
      let officeCustomer = null;
      try {
        let effectiveSession = (sessionId && sessionId !== 'all') ? sessionId : null;
        if (!effectiveSession && rows && rows.length > 0 && rows[0].session_id) {
          effectiveSession = rows[0].session_id;
        } else if (!effectiveSession && !isAdmin) {
          const userSess = await query("SELECT session_id FROM sessions WHERE user_id = ? ORDER BY id DESC LIMIT 1", [userId]);
          if (userSess && userSess.length > 0) {
            effectiveSession = userSess[0].session_id;
          }
        }
        const sumData = await memoryService.getUserSummary(number, effectiveSession);
        if (sumData) {
          userSummary = sumData.summary || null;
          // Protect office customer data: admin only!
          if (isAdmin) {
            officeCustomer = sumData.officeCustomer || null;
          }
        }
      } catch (e) { }

      const seenMsgIds = new Set();
      const sanitizedMessages = [];
      for (const m of (rows || [])) {
        if (m.message_id) {
          if (seenMsgIds.has(m.message_id)) continue;
          seenMsgIds.add(m.message_id);
        }
        if (m.file_path && typeof m.file_path === 'string') {
          if (!m.file_path.startsWith('http://') && !m.file_path.startsWith('https://') && !m.file_path.startsWith('data:')) {
            let p = m.file_path.replace(/\\/g, '/');
            const uploadIdx = p.indexOf('/uploads/');
            if (uploadIdx !== -1) {
              p = p.substring(uploadIdx);
            } else if (p.startsWith('uploads/')) {
              p = '/' + p;
            } else if (!p.startsWith('/')) {
              p = '/' + p;
            }
            sanitizedMessages.push({ ...m, file_path: p });
            continue;
          }
        }
        sanitizedMessages.push(m);
      }

      // Strictly sort messages chronologically: Oldest (Top) -> Newest (Bottom)
      sanitizedMessages.sort((a, b) => {
        const getTs = (m) => {
          if (m.message_timestamp) {
            const num = Number(m.message_timestamp);
            return num < 1e11 ? num * 1000 : num;
          }
          if (m.created_at) {
            const t = new Date(m.created_at).getTime();
            return isNaN(t) ? 0 : t;
          }
          return 0;
        };
        const diff = getTs(a) - getTs(b);
        if (diff !== 0) return diff;
        return Number(a.id || 0) - Number(b.id || 0);
      });

      return ApiResponse.success(res, {
        phoneNumber: number,
        isAiPaused,
        userSummary,
        officeCustomer,
        messages: sanitizedMessages
      }, 'Live chat messages retrieved.');
    } catch (err) {
      console.error('[getLiveMessages Error]:', err);
      return ApiResponse.error(res, 'Failed to fetch live messages: ' + err.message, 500);
    }
  }

  /**
   * Send Manual Live Message via WhatsApp & Record to Memory
   */
  async sendLiveMessage(req, res) {
    try {
      const { sessionId, phoneNumber, message, quotedMessageId } = req.body;
      if (!phoneNumber || !message) {
        return ApiResponse.error(res, 'phoneNumber and message parameters are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, phoneNumber);

      const sendResult = await baileysService.sendTextMessage(targetSession, phoneNumber, message);
      const savedMsg = await memoryRepository.saveMessage(targetSession, phoneNumber, 'model', message, {
        message_id: sendResult?.key?.id || null,
        message_timestamp: sendResult?.messageTimestamp || null,
        message_type: 'text',
        quoted_message_id: quotedMessageId || null
      });

      return ApiResponse.success(res, { sendResult, savedMsg }, 'Message sent successfully via WhatsApp.');
    } catch (err) {
      console.error('[sendLiveMessage Error]:', err);
      return ApiResponse.error(res, 'Failed to send live message: ' + err.message, 500);
    }
  }

  /**
   * Send Manual Live Media (Image / Document) via WhatsApp & Record to Memory
   */
  async sendLiveMedia(req, res) {
    try {
      const { sessionId, phoneNumber, type, caption } = req.body;
      const rawFiles = Array.isArray(req.files)
        ? req.files
        : (req.files && (req.files.files || req.files.file))
          ? [...(req.files.files || []), ...(req.files.file || [])]
          : (req.file ? [req.file] : []);

      if (!phoneNumber || rawFiles.length === 0) {
        return ApiResponse.error(res, 'phoneNumber and at least one file are required.', 400);
      }

      const detectFileType = (file, fallbackType) => {
        const mime = (file.mimetype || '').toLowerCase();
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
          return 'image';
        }
        if (mime.startsWith('video/') || ['.mp4', '.avi', '.mov', '.mkv', '.3gp'].includes(ext)) {
          return 'video';
        }
        if (mime.startsWith('audio/') || ['.mp3', '.ogg', '.opus', '.wav', '.aac'].includes(ext)) {
          return 'audio';
        }
        return fallbackType || 'document';
      };

      let captionsList = [];
      if (req.body.captions) {
        try {
          captionsList = typeof req.body.captions === 'string' ? JSON.parse(req.body.captions) : req.body.captions;
        } catch (e) {
          captionsList = [req.body.captions];
        }
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, phoneNumber);

      const mediaService = require('../services/media.service');
      const results = [];

      for (let i = 0; i < rawFiles.length; i++) {
        const file = rawFiles[i];
        const fileType = detectFileType(file, type);
        const fileCaption = (Array.isArray(captionsList) && captionsList[i] !== undefined && captionsList[i] !== null)
          ? captionsList[i]
          : (i === 0 ? (caption || '') : '');

        const mediaRecord = await mediaService.processAndSaveMedia(targetSession, file);
        const mediaSource = file.path || mediaRecord.storagePath || mediaRecord.publicUrl;

        const sendResult = await baileysService.sendMediaMessage(
          targetSession,
          phoneNumber,
          fileType,
          mediaSource,
          fileCaption || '',
          file.originalname,
          { mimetype: file.mimetype }
        );

        if (fileType === 'audio' && fileCaption && fileCaption.trim()) {
          try {
            await baileysService.sendTextMessage(targetSession, phoneNumber, fileCaption.trim(), {
              quoted: sendResult
            });
          } catch (capErr) {
            console.warn('[sendLiveMedia] Could not send audio caption text:', capErr?.message);
          }
        }

        const memMessage = fileType === 'image'
          ? (fileCaption ? `📷 Sent a photo: ${fileCaption}` : '📷 Sent a photo.')
          : fileType === 'video'
            ? (fileCaption ? `🎥 Sent a video: ${fileCaption}` : '🎥 Sent a video.')
            : fileType === 'audio'
              ? (fileCaption ? `🎵 Sent an audio: ${fileCaption}` : `🎵 Sent an audio: ${file.originalname}`)
              : `📄 Sent a document: ${file.originalname}`;

        const relFilePath = file?.path ? path.relative(appConfig.paths.uploads, file.path).replace(/\\/g, '/') : file?.filename;
        const publicFilePath = relFilePath ? `/uploads/${relFilePath}` : mediaSource;

        const savedMsg = await memoryRepository.saveMessage(targetSession, phoneNumber, 'model', memMessage, {
          message_id: sendResult?.key?.id || null,
          message_timestamp: sendResult?.messageTimestamp || null,
          message_type: fileType,
          file_path: publicFilePath,
          file_name: file.originalname,
          mime_type: file.mimetype,
          file_size: file.size
        });

        results.push({ sendResult, savedMsg, mediaUrl: mediaRecord.publicUrl });

        if (i < rawFiles.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }

      const first = results[0] || {};
      return ApiResponse.success(
        res,
        {
          count: results.length,
          items: results,
          sendResult: first.sendResult,
          savedMsg: first.savedMsg,
          mediaUrl: first.mediaUrl
        },
        rawFiles.length === 1
          ? `${detectFileType(rawFiles[0], type)} sent successfully.`
          : `${results.length} files sent successfully.`
      );
    } catch (err) {
      console.error('[sendLiveMedia Error]:', err);
      return ApiResponse.error(res, 'Failed to send media: ' + err.message, 500);
    }
  }

  /**
   * Send Manual Live Voice Note (PTT) via WhatsApp & Record to Memory
   */
  async sendLiveVoice(req, res) {
    try {
      const { sessionId, phoneNumber } = req.body;
      if (!phoneNumber || !req.file) {
        return ApiResponse.error(res, 'phoneNumber and audio file are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, phoneNumber);

      const mediaService = require('../services/media.service');
      const mediaRecord = await mediaService.processAndSaveMedia(targetSession, req.file);
      const audioSource = req.file.path || mediaRecord.storagePath || mediaRecord.publicUrl;

      const sendResult = await baileysService.sendAudioMessage(targetSession, phoneNumber, audioSource, true);
      const relAudioPath = req.file?.path ? path.relative(appConfig.paths.uploads, req.file.path).replace(/\\/g, '/') : req.file?.filename;
      const publicAudioPath = relAudioPath ? `/uploads/${relAudioPath}` : audioSource;

      const savedMsg = await memoryRepository.saveMessage(targetSession, phoneNumber, 'model', '🎙️ Sent a voice note.', {
        message_id: sendResult?.key?.id || null,
        message_timestamp: sendResult?.messageTimestamp || null,
        message_type: 'audio',
        file_path: publicAudioPath,
        file_name: req.file.originalname,
        mime_type: req.file.mimetype,
        file_size: req.file.size
      });

      return ApiResponse.success(res, { sendResult, savedMsg, audioUrl: mediaRecord.publicUrl }, 'Voice note sent successfully.');
    } catch (err) {
      console.error('[sendLiveVoice Error]:', err);
      return ApiResponse.error(res, 'Failed to send voice note: ' + err.message, 500);
    }
  }

  /**
   * Toggle AI Auto-Reply Pause/Resume status for a contact
   */
  async toggleAiPause(req, res) {
    try {
      const { phoneNumber, pause } = req.body;
      if (!phoneNumber) {
        return ApiResponse.error(res, 'phoneNumber parameter is required.', 400);
      }

      // Ensure ignored_numbers table exists with multi-tenant user_id support
      if (!global.__ignoredNumbersTableChecked) {
        try {
          await query(`
            CREATE TABLE IF NOT EXISTS ignored_numbers (
              id INT AUTO_INCREMENT PRIMARY KEY,
              user_id INT NULL,
              phone_number VARCHAR(64) NOT NULL,
              note TEXT NULL,
              created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              UNIQUE KEY unique_user_phone (user_id, phone_number),
              KEY idx_phone (phone_number),
              KEY idx_user (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
          `);
          global.__ignoredNumbersTableChecked = true;
        } catch (e) { }
      }

      const cleanDigits = String(phoneNumber).replace(/[^0-9]/g, '');
      const userId = req.user?.id || 1;

      let targetPause = pause;
      if (typeof targetPause === 'undefined') {
        const isIgnored = await ignoredNumberService.isNumberIgnored(cleanDigits, null, userId);
        targetPause = !isIgnored;
      }

      if (targetPause) {
        await ignoredNumberService.addIgnoredNumber(cleanDigits, 'Paused via Live Chat', userId);
      } else {
        await ignoredNumberService.removeIgnoredNumber(cleanDigits, userId);
      }

      return ApiResponse.success(res, { phoneNumber, isAiPaused: Boolean(targetPause) }, `AI auto-reply ${targetPause ? 'paused' : 'resumed'} for ${phoneNumber}.`);
    } catch (err) {
      console.error('[toggleAiPause Error]:', err);
      return ApiResponse.error(res, 'Failed to toggle AI status: ' + err.message, 500);
    }
  }
}

module.exports = new ChatController();
