/**
 * WhatsApp Channels & Newsletter Controller
 */

const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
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

class ChannelController {
  /**
   * Get Newsletter / Channel Metadata
   */
  async getChannelMetadata(req, res) {
    try {
      const { sessionId, channelJid } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const metadata = await socket.newsletterMetadata('jid', channelJid);
      return ApiResponse.success(res, metadata, 'Channel metadata retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch channel metadata', 500, err.message);
    }
  }

  /**
   * Follow / Unfollow Newsletter
   */
  async toggleFollow(req, res) {
    try {
      const { sessionId, channelJid, action } = req.body;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);

      if (action === 'follow') {
        await socket.newsletterFollow(channelJid);
      } else if (action === 'unfollow') {
        await socket.newsletterUnfollow(channelJid);
      } else {
        return ApiResponse.error(res, 'Action must be follow or unfollow.', 400);
      }

      return ApiResponse.success(res, null, `Channel ${action}ed successfully.`);
    } catch (err) {
      return ApiResponse.error(res, `Failed to ${req.body.action} channel`, 500, err.message);
    }
  }
}

module.exports = new ChannelController();
