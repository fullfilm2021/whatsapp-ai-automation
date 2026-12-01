/**
 * WhatsApp Message Delivery Controller
 * Handles all message types: Text, Media, Voice, Sticker, Location, Poll, Reaction, Status & Buttons
 * Strictly verifies Session Ownership for Non-Admin users
 */

const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const mediaService = require('../services/media.service');
const ApiResponse = require('../utils/response');
const { parseSpintext } = require('../utils/helpers');

/**
 * Helper to verify whether a given sessionId belongs to the user
 */
async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId) return false;
  const [row] = await query('SELECT id FROM sessions WHERE (session_id = ? OR id = ?) AND user_id = ? LIMIT 1', [sessionId, sessionId, user.id]);
  return Boolean(row);
}

/**
 * Helper to resolve a valid, active connected session for sending messages
 * Enforces strict user isolation and contact affinity for multi-session / multi-tenant users
 */
async function resolveTargetSession(sessionId, user, to = null) {
  const isAdmin = Boolean(user && user.role === 'admin');
  const userId = user?.id;

  if (!user) {
    throw new Error('Authentication required.');
  }

  // Handle comma-separated IDs (e.g. from MySQL GROUP_CONCAT in contacts list)
  if (sessionId && typeof sessionId === 'string' && sessionId.includes(',')) {
    const candidates = sessionId.split(',').map(s => s.trim()).filter(Boolean);
    for (const cand of candidates) {
      const isOwner = await verifySessionOwnership(cand, user);
      if (isOwner && baileysService.isSessionConnected(cand)) {
        return cand;
      }
    }
    sessionId = candidates[0];
  }

  // 1. If a specific session was requested by the user / client
  if (sessionId && sessionId !== 'all' && sessionId !== 'auto') {
    let resolvedId = String(sessionId).trim();

    // If it's a numeric ID, lookup the session_id from the database
    if (/^\d+$/.test(resolvedId)) {
      const idSql = isAdmin
        ? 'SELECT session_id FROM sessions WHERE id = ? OR phone_number = ? OR phone_number = ? LIMIT 1'
        : 'SELECT session_id FROM sessions WHERE (id = ? OR phone_number = ? OR phone_number = ?) AND user_id = ? LIMIT 1';
      const idParams = isAdmin
        ? [resolvedId, resolvedId, resolvedId.replace(/^91/, '')]
        : [resolvedId, resolvedId, resolvedId.replace(/^91/, ''), userId];
      const [sessRow] = await query(idSql, idParams);
      if (sessRow?.session_id) {
        resolvedId = sessRow.session_id;
      }
    } else if (!baileysService.isSessionConnected(resolvedId)) {
      // If not already directly connected under this exact string, check DB by session_id, name, or phone_number
      const lookupSql = isAdmin
        ? 'SELECT session_id FROM sessions WHERE session_id = ? OR name = ? OR phone_number = ? LIMIT 1'
        : 'SELECT session_id FROM sessions WHERE (session_id = ? OR name = ? OR phone_number = ?) AND user_id = ? LIMIT 1';
      const lookupParams = isAdmin
        ? [resolvedId, resolvedId, resolvedId]
        : [resolvedId, resolvedId, resolvedId, userId];
      const [sessRow] = await query(lookupSql, lookupParams);
      if (sessRow?.session_id) {
        resolvedId = sessRow.session_id;
      }
    }

    const isOwner = await verifySessionOwnership(resolvedId, user);
    if (!isOwner) {
      throw new Error('Requested WhatsApp session not found or does not belong to your account.');
    }

    if (baileysService.isSessionConnected(resolvedId)) {
      return resolvedId;
    }

    // Do NOT silently switch to another phone number if user explicitly chose a session!
    throw new Error(`The selected WhatsApp session (${sessionId}) is currently disconnected. Please reconnect it or choose another active session.`);
  }

  // 2. Auto-resolve: if recipient phone number 'to' is provided, check if recipient has previous chat memory or contact affinity
  if (to) {
    const cleanDigits = String(to).replace(/[^0-9]/g, '');
    try {
      // Check chat memory first (strictly scoped to this user unless admin)
      const memSql = `
        SELECT cm.session_id FROM chat_memory cm
        INNER JOIN sessions s ON cm.session_id = s.session_id
        WHERE ${isAdmin ? '1=1' : 's.user_id = ?'} 
          AND (cm.phone_number = ? OR cm.phone_number = ?)
          AND s.status = 'CONNECTED'
        ORDER BY cm.id DESC LIMIT 1
      `;
      const memParams = isAdmin ? [to, cleanDigits] : [userId, to, cleanDigits];
      const memRows = await query(memSql, memParams);
      if (memRows && memRows.length > 0 && memRows[0].session_id && baileysService.isSessionConnected(memRows[0].session_id)) {
        return memRows[0].session_id;
      }

      // Check contacts table affinity
      const conSql = `
        SELECT c.session_id FROM contacts c
        INNER JOIN sessions s ON c.session_id = s.session_id
        WHERE ${isAdmin ? '1=1' : 's.user_id = ?'}
          AND (c.jid = ? OR c.jid LIKE ? OR c.phone = ?)
          AND s.status = 'CONNECTED'
        ORDER BY c.id DESC LIMIT 1
      `;
      const conParams = isAdmin ? [to, `${cleanDigits}@%`, cleanDigits] : [userId, to, `${cleanDigits}@%`, cleanDigits];
      const conRows = await query(conSql, conParams);
      if (conRows && conRows.length > 0 && conRows[0].session_id && baileysService.isSessionConnected(conRows[0].session_id)) {
        return conRows[0].session_id;
      }
    } catch (e) { }
  }

  // 3. Auto-resolve fallback: prioritize active connected session belonging to THIS user
  const userSessSql = "SELECT session_id FROM sessions WHERE user_id = ? AND status = 'CONNECTED' ORDER BY id DESC";
  const userActiveRows = await query(userSessSql, [userId]);
  if (Array.isArray(userActiveRows) && userActiveRows.length > 0) {
    for (const row of userActiveRows) {
      if (baileysService.isSessionConnected(row.session_id)) {
        return row.session_id;
      }
    }
  }

  // 4. If Admin and admin doesn't have an own session, allow fallback to other connected sessions in system
  if (isAdmin) {
    const adminSessSql = "SELECT session_id FROM sessions WHERE status = 'CONNECTED' ORDER BY id DESC";
    const adminActiveRows = await query(adminSessSql);
    if (Array.isArray(adminActiveRows) && adminActiveRows.length > 0) {
      for (const row of adminActiveRows) {
        if (baileysService.isSessionConnected(row.session_id)) {
          return row.session_id;
        }
      }
    }
  }

  // 5. Strict isolation: non-admin users with no connected sessions can NEVER leak or use another user's session
  throw new Error('No connected WhatsApp session available for your account. Please link or reconnect a WhatsApp session.');
}

class MessageController {
  constructor() {
    this.resolveTargetSession = resolveTargetSession;
    this.sendText = this.sendText.bind(this);
    this.sendMedia = this.sendMedia.bind(this);
    this.sendAudio = this.sendAudio.bind(this);
    this.sendSticker = this.sendSticker.bind(this);
    this.sendReaction = this.sendReaction.bind(this);
    this.sendPoll = this.sendPoll.bind(this);
    this.sendLocation = this.sendLocation.bind(this);
  }

  /**
   * Send Text Message
   */
  async sendText(req, res) {
    try {
      const { sessionId, to, text, mentions, quoted } = req.body;
      if (!to || !text) {
        return ApiResponse.error(res, 'to and text are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      const options = {};
      if (mentions) options.mentions = mentions;
      if (quoted) options.quoted = quoted;

      const resolvedText = parseSpintext(String(text).replace(/\{\{phone\}\}/gi, String(to)));
      const sent = await baileysService.sendTextMessage(targetSession, to, resolvedText, options);
      return ApiResponse.success(res, { messageId: sent?.key?.id, status: 'SENT', resolvedText, sessionId: targetSession }, 'Text message sent successfully.');
    } catch (err) {
      console.error('[sendText Error]:', err);
      return ApiResponse.error(res, 'Failed to send text message: ' + err.message, 500, err.message);
    }
  }

  /**
   * Send Media Message (Image, Video, Document)
   */
  async sendMedia(req, res) {
    try {
      const { sessionId, to, type, mediaUrl, caption } = req.body;
      let mediaSource = mediaUrl;

      if (!to || !type) {
        return ApiResponse.error(res, 'to and type are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      if (req.file) {
        const mediaRecord = await mediaService.processAndSaveMedia(targetSession, req.file);
        mediaSource = req.file.path || mediaRecord.storagePath || mediaRecord.publicUrl;
      } else if (mediaUrl) {
        const isRemoteOrData = /^https?:\/\//i.test(mediaUrl) || /^data:[a-zA-Z0-9-+/]+;base64,/i.test(mediaUrl);
        if (!isRemoteOrData) {
          return ApiResponse.error(res, 'Invalid mediaUrl. Only HTTP/HTTPS URLs or Base64 data URIs are permitted.', 400);
        }
      }

      if (!mediaSource) {
        return ApiResponse.error(res, 'Media file or mediaUrl is required.', 400);
      }

      const resolvedCaption = parseSpintext(String(caption || '').replace(/\{\{phone\}\}/gi, String(to)));
      const sent = await baileysService.sendMediaMessage(
        targetSession,
        to,
        type,
        mediaSource,
        resolvedCaption,
        req.file?.originalname,
        { mimetype: req.file?.mimetype }
      );
      return ApiResponse.success(res, { messageId: sent?.key?.id, status: 'SENT', sessionId: targetSession }, `${type} message sent successfully.`);
    } catch (err) {
      console.error('[sendMedia Error]:', err);
      return ApiResponse.error(res, 'Failed to send media message: ' + err.message, 500, err.message);
    }
  }

  /**
   * Send Voice Note / Audio
   */
  async sendAudio(req, res) {
    try {
      const { sessionId, to, audioUrl, ptt = true } = req.body;
      let audioSource = audioUrl;

      if (!to) {
        return ApiResponse.error(res, 'to is required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      if (req.file) {
        const mediaRecord = await mediaService.processAndSaveMedia(targetSession, req.file);
        audioSource = req.file.path || mediaRecord.storagePath || mediaRecord.publicUrl;
      } else if (audioUrl) {
        const isRemoteOrData = /^https?:\/\//i.test(audioUrl) || /^data:[a-zA-Z0-9-+/]+;base64,/i.test(audioUrl);
        if (!isRemoteOrData) {
          return ApiResponse.error(res, 'Invalid audioUrl. Only HTTP/HTTPS URLs or Base64 data URIs are permitted.', 400);
        }
      }

      if (!audioSource) {
        return ApiResponse.error(res, 'Audio file or audioUrl is required.', 400);
      }

      const sent = await baileysService.sendAudioMessage(targetSession, to, audioSource, Boolean(ptt));
      return ApiResponse.success(res, { messageId: sent?.key?.id, status: 'SENT', sessionId: targetSession }, 'Audio message sent successfully.');
    } catch (err) {
      console.error('[sendAudio Error]:', err);
      return ApiResponse.error(res, 'Failed to send audio message: ' + err.message, 500, err.message);
    }
  }

  /**
   * Send Sticker
   */
  async sendSticker(req, res) {
    try {
      const { sessionId, to, stickerUrl } = req.body;
      let stickerSource = stickerUrl;

      if (!to) {
        return ApiResponse.error(res, 'to is required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      if (req.file) {
        const mediaRecord = await mediaService.processAndSaveMedia(targetSession, req.file);
        stickerSource = mediaRecord.publicUrl;
      } else if (stickerUrl) {
        const isRemoteOrData = /^https?:\/\//i.test(stickerUrl) || /^data:[a-zA-Z0-9-+/]+;base64,/i.test(stickerUrl);
        if (!isRemoteOrData) {
          return ApiResponse.error(res, 'Invalid stickerUrl. Only HTTP/HTTPS URLs or Base64 data URIs are permitted.', 400);
        }
      }

      if (!stickerSource) {
        return ApiResponse.error(res, 'Sticker file or stickerUrl is required.', 400);
      }

      const sent = await baileysService.sendStickerMessage(targetSession, to, stickerSource);
      return ApiResponse.success(res, { messageId: sent.key.id, status: 'SENT', sessionId: targetSession }, 'Sticker message sent.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to send sticker: ' + err.message, 500, err.message);
    }
  }

  /**
   * Send Reaction
   */
  async sendReaction(req, res) {
    try {
      const { sessionId, to, messageId, emoji, fromMe } = req.body;
      if (!to || !messageId || !emoji) {
        return ApiResponse.error(res, 'to, messageId, and emoji are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      const parsedFromMe = typeof fromMe === 'boolean' ? fromMe : undefined;
      await baileysService.sendReactionMessage(targetSession, to, messageId, emoji, parsedFromMe);
      return ApiResponse.success(res, { sessionId: targetSession }, 'Reaction sent.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to send reaction: ' + err.message, 500, err.message);
    }
  }

  /**
   * Send Poll
   */
  async sendPoll(req, res) {
    try {
      const { sessionId, to, title, options, selectableCount = 1 } = req.body;
      if (!to || !title || !Array.isArray(options)) {
        return ApiResponse.error(res, 'to, title, and options array are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      const sent = await baileysService.sendPollMessage(targetSession, to, title, options, selectableCount);
      return ApiResponse.success(res, { messageId: sent.key.id, sessionId: targetSession }, 'Poll message sent.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to send poll: ' + err.message, 500, err.message);
    }
  }

  /**
   * Send Location
   */
  async sendLocation(req, res) {
    try {
      const { sessionId, to, latitude, longitude, name, address } = req.body;
      const latNum = parseFloat(latitude);
      const lngNum = parseFloat(longitude);

      if (!to || latitude === undefined || latitude === null || longitude === undefined || longitude === null || isNaN(latNum) || isNaN(lngNum)) {
        return ApiResponse.error(res, 'Valid to, numeric latitude, and numeric longitude are required.', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, to);

      const sent = await baileysService.sendLocationMessage(
        targetSession, to, parseFloat(latitude), parseFloat(longitude), name || '', address || ''
      );
      return ApiResponse.success(res, { messageId: sent.key.id, sessionId: targetSession }, 'Location sent.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to send location: ' + err.message, 500, err.message);
    }
  }
}

const messageControllerInstance = new MessageController();
messageControllerInstance.resolveTargetSession = resolveTargetSession;

module.exports = messageControllerInstance;
module.exports.resolveTargetSession = resolveTargetSession;
