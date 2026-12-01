/**
 * WhatsApp Status / Story Upload Controller
 */

const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const mediaService = require('../services/media.service');
const ApiResponse = require('../utils/response');

/**
 * Helper to verify whether a given sessionId belongs to the user
 */
async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId) return false;
  const [row] = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, user.id]);
  return Boolean(row);
}

class StatusController {
  /**
   * Upload Text or Media WhatsApp Status
   */
  async uploadStatus(req, res) {
    try {
      const { sessionId, type, text, mediaUrl } = req.body;
      if (!sessionId) {
        return ApiResponse.error(res, 'sessionId is required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      let mediaSource = mediaUrl;

      if (req.file) {
        const mediaRecord = await mediaService.processAndSaveMedia(sessionId, req.file);
        mediaSource = mediaRecord.publicUrl;
      }

      const socket = baileysService.getSocket(sessionId);
      const statusJid = 'status@broadcast';

      let sent;
      if (type === 'text') {
        sent = await socket.sendMessage(statusJid, { text }, { broadcast: true });
      } else if (type === 'image') {
        sent = await baileysService.postImageStatus(sessionId, mediaSource, text || '');
      } else if (type === 'video') {
        sent = await socket.sendMessage(statusJid, { video: { url: mediaSource }, caption: text || '' }, { broadcast: true });
      } else {
        return ApiResponse.error(res, 'Invalid status type. Use text, image, or video.', 400);
      }

      return ApiResponse.success(res, { messageId: sent.key.id }, 'Status uploaded successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to upload status', 500, err.message);
    }
  }
}

module.exports = new StatusController();
