/**
 * WhatsApp Status Saver & Incognito Vault Service
 * Listens for incoming WhatsApp Status updates (status@broadcast),
 * downloads photo and video media, preserves ghost/incognito mode,
 * and maintains database tracking with auto-cleanup policies.
 */

const fs = require('fs');
const path = require('path');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { query } = require('../config/database');
const appConfig = require('../config/app');
const logger = require('../utils/logger');

class StatusSaverService {
  constructor() {
    this.processedCache = new Set();
    this.statusesBaseDir = path.join(appConfig.paths.uploads, 'statuses');
    if (!fs.existsSync(this.statusesBaseDir)) {
      try {
        fs.mkdirSync(this.statusesBaseDir, { recursive: true });
      } catch (e) {
        logger.error(`[StatusSaver] Failed to create statuses dir: ${e.message}`);
      }
    }
  }

  /**
   * Get Settings for a Session
   */
  async getSettings(sessionId) {
    if (!sessionId) return null;
    try {
      const rows = await query(
        'SELECT * FROM status_saver_settings WHERE session_id = ? LIMIT 1',
        [sessionId]
      );
      if (rows && rows.length > 0) {
        return {
          ...rows[0],
          is_enabled: Boolean(rows[0].is_enabled),
          auto_download_images: Boolean(rows[0].auto_download_images),
          auto_download_videos: Boolean(rows[0].auto_download_videos),
          incognito_mode: Boolean(rows[0].incognito_mode)
        };
      }
      // Defaults
      return {
        session_id: sessionId,
        is_enabled: true,
        auto_download_images: true,
        auto_download_videos: true,
        target_mode: 'all',
        whitelist_numbers: '',
        incognito_mode: true,
        auto_delete_days: 7
      };
    } catch (err) {
      logger.error(`[StatusSaver] Error getting settings for ${sessionId}: ${err.message}`);
      return {
        session_id: sessionId,
        is_enabled: true,
        auto_download_images: true,
        auto_download_videos: true,
        target_mode: 'all',
        whitelist_numbers: '',
        incognito_mode: true,
        auto_delete_days: 7
      };
    }
  }

  /**
   * Update or Insert Settings for a Session
   */
  async updateSettings(sessionId, data) {
    if (!sessionId) throw new Error('sessionId is required.');
    const isEnabled = data.is_enabled !== undefined ? (data.is_enabled ? 1 : 0) : 1;
    const downloadImages = data.auto_download_images !== undefined ? (data.auto_download_images ? 1 : 0) : 1;
    const downloadVideos = data.auto_download_videos !== undefined ? (data.auto_download_videos ? 1 : 0) : 1;
    const targetMode = data.target_mode === 'whitelist' ? 'whitelist' : 'all';
    const whitelist = typeof data.whitelist_numbers === 'string' ? data.whitelist_numbers : '';
    const incognito = data.incognito_mode !== undefined ? (data.incognito_mode ? 1 : 0) : 1;
    const autoDeleteDays = Number(data.auto_delete_days) >= 0 ? Number(data.auto_delete_days) : 7;

    await query(
      `INSERT INTO status_saver_settings (session_id, is_enabled, auto_download_images, auto_download_videos, target_mode, whitelist_numbers, incognito_mode, auto_delete_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         is_enabled = VALUES(is_enabled),
         auto_download_images = VALUES(auto_download_images),
         auto_download_videos = VALUES(auto_download_videos),
         target_mode = VALUES(target_mode),
         whitelist_numbers = VALUES(whitelist_numbers),
         incognito_mode = VALUES(incognito_mode),
         auto_delete_days = VALUES(auto_delete_days)`,
      [sessionId, isEnabled, downloadImages, downloadVideos, targetMode, whitelist, incognito, autoDeleteDays]
    );

    return this.getSettings(sessionId);
  }

  /**
   * Main Listener Handler for incoming WhatsApp Status updates
   * @param {string} sessionId
   * @param {object} msg - Baileys WAMessage object
   * @param {object} socket - Baileys WASocket
   */
  async handleIncomingStatus(sessionId, msg, socket) {
    if (!msg || !msg.message) return;

    const messageId = msg.key?.id;
    if (!messageId) return;

    const dedupKey = `status:${sessionId}:${messageId}`;
    if (this.processedCache.has(dedupKey)) return;
    this.processedCache.add(dedupKey);

    // Keep cache bounded
    if (this.processedCache.size > 2000) {
      const first = this.processedCache.values().next().value;
      if (first) this.processedCache.delete(first);
    }

    // Check if message was already recorded in DB
    try {
      const [existing] = await query(
        'SELECT id FROM whatsapp_statuses WHERE session_id = ? AND message_id = ? LIMIT 1',
        [sessionId, messageId]
      );
      if (existing) return;
    } catch (e) { }

    // Fetch session settings
    const settings = await this.getSettings(sessionId);
    if (!settings.is_enabled) return;

    // Sender details
    const senderJid = msg.key?.participant || msg.participant || msg.key?.remoteJid;
    if (!senderJid) return;

    const cleanPhone = String(senderJid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    if (!cleanPhone) return;

    // Check target mode
    if (settings.target_mode === 'whitelist' && settings.whitelist_numbers) {
      const allowedNumbers = settings.whitelist_numbers
        .split(',')
        .map(n => n.replace(/[^0-9]/g, '').trim())
        .filter(Boolean);

      const isAllowed = allowedNumbers.some(n => cleanPhone.includes(n) || n.includes(cleanPhone));
      if (!isAllowed) {
        logger.debug(`[StatusSaver] Skipping status from ${cleanPhone} (Not in whitelist).`);
        return;
      }
    }

    // Resolve Contact Name
    let senderName = msg.pushName || null;
    try {
      const contactRow = await query(
        'SELECT notify_name, name FROM contacts WHERE session_id = ? AND (jid LIKE ? OR lid LIKE ?) LIMIT 1',
        [sessionId, `%${cleanPhone}%`, `%${cleanPhone}%`]
      );
      if (contactRow && contactRow.length > 0) {
        senderName = contactRow[0].name || contactRow[0].notify_name || senderName;
      }
    } catch (cErr) { }

    // Detect media types
    const imageMsg = msg.message?.imageMessage ||
      msg.message?.ephemeralMessage?.message?.imageMessage ||
      msg.message?.viewOnceMessageV2?.message?.imageMessage;

    const videoMsg = msg.message?.videoMessage ||
      msg.message?.ephemeralMessage?.message?.videoMessage ||
      msg.message?.viewOnceMessageV2?.message?.videoMessage;

    const textMsg = msg.message?.extendedTextMessage?.text ||
      msg.message?.conversation || null;

    let mediaType = 'text';
    let fileInfo = { fileName: null, filePath: null, fileSize: null, mimeType: null };
    let caption = null;

    // Prepare target directory for this sender
    const contactDir = path.join(this.statusesBaseDir, sessionId, cleanPhone);

    try {
      if (imageMsg) {
        if (!settings.auto_download_images) return;
        mediaType = 'image';
        caption = imageMsg.caption || null;
        const mimeType = imageMsg.mimetype || 'image/jpeg';

        logger.info(`[StatusSaver] 📷 Downloading image status from ${senderName || cleanPhone} (${cleanPhone})...`);
        const buffer = await downloadMediaMessage(msg, 'buffer', {});
        if (buffer && buffer.length > 0) {
          if (!fs.existsSync(contactDir)) {
            fs.mkdirSync(contactDir, { recursive: true });
          }
          const ext = mimeType.includes('png') ? '.png' : '.jpg';
          const fileName = `status_${Date.now()}${ext}`;
          const fullPath = path.join(contactDir, fileName);
          fs.writeFileSync(fullPath, buffer);

          fileInfo = {
            fileName,
            filePath: `uploads/statuses/${sessionId}/${cleanPhone}/${fileName}`,
            fileSize: buffer.length,
            mimeType
          };
        }
      } else if (videoMsg) {
        if (!settings.auto_download_videos) return;
        mediaType = 'video';
        caption = videoMsg.caption || null;
        const mimeType = videoMsg.mimetype || 'video/mp4';

        // Cap status video download at 40MB
        const MAX_STATUS_VIDEO = 40 * 1024 * 1024;
        if (videoMsg.fileLength && Number(videoMsg.fileLength) > MAX_STATUS_VIDEO) {
          logger.warn(`[StatusSaver] Status video from ${cleanPhone} exceeds 40MB. Skipping download.`);
          return;
        }

        logger.info(`[StatusSaver] 📹 Downloading video status from ${senderName || cleanPhone} (${cleanPhone})...`);
        const buffer = await downloadMediaMessage(msg, 'buffer', {});
        if (buffer && buffer.length > 0) {
          if (!fs.existsSync(contactDir)) {
            fs.mkdirSync(contactDir, { recursive: true });
          }
          const fileName = `status_${Date.now()}.mp4`;
          const fullPath = path.join(contactDir, fileName);
          fs.writeFileSync(fullPath, buffer);

          fileInfo = {
            fileName,
            filePath: `uploads/statuses/${sessionId}/${cleanPhone}/${fileName}`,
            fileSize: buffer.length,
            mimeType
          };
        }
      } else if (textMsg) {
        mediaType = 'text';
        caption = textMsg;
      }
    } catch (downloadErr) {
      logger.error(`[StatusSaver] Failed downloading media from ${cleanPhone}: ${downloadErr.message}`);
      return;
    }

    // Insert status into database
    const timestamp = msg.messageTimestamp ? Number(msg.messageTimestamp) : Math.floor(Date.now() / 1000);

    try {
      const result = await query(
        `INSERT INTO whatsapp_statuses (session_id, message_id, sender_jid, sender_phone, sender_name, media_type, file_path, file_name, mime_type, file_size, caption, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           sender_name = COALESCE(VALUES(sender_name), sender_name),
           caption = COALESCE(VALUES(caption), caption)`,
        [
          sessionId,
          messageId,
          senderJid,
          cleanPhone,
          senderName,
          mediaType,
          fileInfo.filePath,
          fileInfo.fileName,
          fileInfo.mimeType,
          fileInfo.fileSize,
          caption,
          timestamp
        ]
      );

      logger.info(`[StatusSaver] ✓ Successfully saved ${mediaType} status for ${senderName || cleanPhone} (ID: ${result.insertId || 'OK'}) [Incognito Ghost Mode]`);

      // GHOST MODE GUARANTEE:
      // NEVER call socket.readMessages([msg.key])!
      // This ensures WhatsApp never marks the status as seen by this account.
    } catch (dbErr) {
      logger.error(`[StatusSaver] DB Insert error: ${dbErr.message}`);
    }
  }

  /**
   * Get List of Saved Statuses with filters and pagination
   */
  async getStatuses({ sessionId, mediaType, search, limit = 50, offset = 0, sessionIds = null }) {
    let whereClause = 'WHERE 1=1';
    const params = [];

    if (sessionId && sessionId !== 'all') {
      whereClause += ' AND session_id = ?';
      params.push(sessionId);
    } else if (Array.isArray(sessionIds)) {
      if (sessionIds.length === 0) {
        return { total: 0, limit: Number(limit), offset: Number(offset), items: [] };
      }
      const placeholders = sessionIds.map(() => '?').join(',');
      whereClause += ` AND session_id IN (${placeholders})`;
      params.push(...sessionIds);
    }

    if (mediaType && mediaType !== 'all') {
      whereClause += ' AND media_type = ?';
      params.push(mediaType);
    }

    if (search && search.trim()) {
      const cleanSearch = `%${search.trim()}%`;
      whereClause += ' AND (sender_phone LIKE ? OR sender_name LIKE ? OR caption LIKE ?)';
      params.push(cleanSearch, cleanSearch, cleanSearch);
    }

    const countQuery = `SELECT COUNT(*) as total FROM whatsapp_statuses ${whereClause}`;
    const [countResult] = await query(countQuery, params);
    const total = countResult ? countResult.total : 0;

    const dataQuery = `
      SELECT id, session_id, message_id, sender_jid, sender_phone, sender_name, media_type, file_path, file_name, mime_type, file_size, caption, timestamp, created_at
      FROM whatsapp_statuses
      ${whereClause}
      ORDER BY timestamp DESC, created_at DESC
      LIMIT ? OFFSET ?
    `;
    const rows = await query(dataQuery, [...params, Number(limit), Number(offset)]);

    return {
      total,
      limit: Number(limit),
      offset: Number(offset),
      items: rows || []
    };
  }

  /**
   * Get Statistics for Status Vault
   */
  async getStats(sessionId, sessionIds = null) {
    let sessFilter = '';
    const params = [];
    if (sessionId && sessionId !== 'all') {
      sessFilter = 'WHERE session_id = ?';
      params.push(sessionId);
    } else if (Array.isArray(sessionIds)) {
      if (sessionIds.length === 0) {
        return { total: 0, images: 0, videos: 0, senders: 0, totalBytes: 0 };
      }
      const placeholders = sessionIds.map(() => '?').join(',');
      sessFilter = `WHERE session_id IN (${placeholders})`;
      params.push(...sessionIds);
    }

    const [totals] = await query(
      `SELECT 
         COUNT(*) as total_count,
         SUM(CASE WHEN media_type = 'image' THEN 1 ELSE 0 END) as image_count,
         SUM(CASE WHEN media_type = 'video' THEN 1 ELSE 0 END) as video_count,
         COUNT(DISTINCT sender_phone) as senders_count,
         COALESCE(SUM(file_size), 0) as total_bytes
       FROM whatsapp_statuses ${sessFilter}`,
      params
    );

    return {
      total: totals?.total_count || 0,
      images: totals?.image_count || 0,
      videos: totals?.video_count || 0,
      senders: totals?.senders_count || 0,
      totalBytes: Number(totals?.total_bytes || 0)
    };
  }

  /**
   * Delete a single status by ID
   */
  async deleteStatus(id, sessionId = null) {
    let sql = 'SELECT id, file_path FROM whatsapp_statuses WHERE id = ?';
    const params = [id];
    if (sessionId && sessionId !== 'all') {
      sql += ' AND session_id = ?';
      params.push(sessionId);
    }

    const [row] = await query(sql, params);
    if (!row) {
      throw new Error('Status not found or access denied.');
    }

    // Delete file from disk if it exists
    if (row.file_path) {
      try {
        const fullPath = path.join(appConfig.paths.root, row.file_path);
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
      } catch (fErr) {
        logger.warn(`[StatusSaver] Error removing file ${row.file_path}: ${fErr.message}`);
      }
    }

    await query('DELETE FROM whatsapp_statuses WHERE id = ?', [id]);
    return { success: true, id };
  }

  /**
   * Bulk Delete statuses
   */
  async bulkDelete(ids, sessionId = null) {
    if (!Array.isArray(ids) || ids.length === 0) return { deleted: 0 };

    let count = 0;
    for (const id of ids) {
      try {
        await this.deleteStatus(id, sessionId);
        count++;
      } catch (e) { }
    }
    return { deleted: count };
  }

  /**
   * Automatic Cleanup of expired statuses according to session auto_delete_days setting
   */
  async runAutoCleanup() {
    try {
      const settings = await query('SELECT session_id, auto_delete_days FROM status_saver_settings WHERE auto_delete_days > 0');
      for (const s of settings) {
        const cutoffDays = Number(s.auto_delete_days);
        if (cutoffDays <= 0) continue;

        const cutoffDate = new Date(Date.now() - cutoffDays * 24 * 60 * 60 * 1000);
        const rows = await query(
          'SELECT id, file_path FROM whatsapp_statuses WHERE session_id = ? AND created_at < ?',
          [s.session_id, cutoffDate]
        );

        if (rows && rows.length > 0) {
          for (const item of rows) {
            try {
              if (item.file_path) {
                const fullPath = path.join(appConfig.paths.root, item.file_path);
                if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
              }
              await query('DELETE FROM whatsapp_statuses WHERE id = ?', [item.id]);
            } catch (e) { }
          }
          logger.info(`[StatusSaver Cleanup] Removed ${rows.length} expired statuses for session ${s.session_id} (Older than ${cutoffDays} days).`);
        }
      }
    } catch (cleanErr) {
      logger.warn(`[StatusSaver Cleanup] Error during auto-cleanup: ${cleanErr.message}`);
    }
  }
}

module.exports = new StatusSaverService();
