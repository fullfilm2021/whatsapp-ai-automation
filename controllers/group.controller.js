/**
 * WhatsApp Group Management Controller
 */

const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const { formatJid } = require('../utils/helpers');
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

class GroupController {
  /**
   * Create New WhatsApp Group
   */
  async createGroup(req, res) {
    try {
      const { sessionId, title, participants } = req.body;
      if (!sessionId || !title || !Array.isArray(participants)) {
        return ApiResponse.error(res, 'sessionId, title, and participants array are required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const memberJids = participants.map(p => formatJid(p));
      const group = await socket.groupCreate(title, memberJids);

      return ApiResponse.success(res, group, 'Group created successfully.', 201);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to create group', 500, err.message);
    }
  }

  /**
   * Get Group Metadata / Info
   */
  async getGroupMetadata(req, res) {
    try {
      const { sessionId, groupJid } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const jid = formatJid(groupJid, true);
      const metadata = await socket.groupMetadata(jid);

      return ApiResponse.success(res, metadata, 'Group metadata retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch group metadata', 500, err.message);
    }
  }

  /**
   * Update Group Participants (Add, Remove, Promote, Demote)
   */
  async updateParticipants(req, res) {
    try {
      const { sessionId, groupJid, action, participants } = req.body;
      if (!['add', 'remove', 'promote', 'demote'].includes(action)) {
        return ApiResponse.error(res, 'Action must be add, remove, promote, or demote.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const jid = formatJid(groupJid, true);
      const memberJids = participants.map(p => formatJid(p));
      const result = await socket.groupParticipantsUpdate(jid, memberJids, action);

      return ApiResponse.success(res, result, `Participants ${action}d successfully.`);
    } catch (err) {
      return ApiResponse.error(res, `Failed to ${req.body.action} participants`, 500, err.message);
    }
  }

  /**
   * Get Group Invite Code
   */
  async getInviteCode(req, res) {
    try {
      const { sessionId, groupJid } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const jid = formatJid(groupJid, true);
      const code = await socket.groupInviteCode(jid);

      return ApiResponse.success(res, { inviteCode: code, inviteUrl: `https://chat.whatsapp.com/${code}` }, 'Group invite code generated.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get group invite code', 500, err.message);
    }
  }
}

module.exports = new GroupController();
