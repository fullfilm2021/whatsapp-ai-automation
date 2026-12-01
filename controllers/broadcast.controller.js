/**
 * Broadcast Campaign Controller
 */

const broadcastService = require('../services/broadcast.service');
const contactService = require('../services/contact.service');
const baileysService = require('../services/baileys.service');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');

class BroadcastController {
  /**
   * Create Broadcast Campaign with Multi-Session Rotation & Spintext
   */
  async createBroadcast(req, res) {
    try {
      const { sessionId, sessionIds, recipients, scheduledAt, checkWhatsApp, batchSize, batchCooldownSec } = req.body;
      const title = (req.body.title && String(req.body.title).trim()) || 'API Broadcast';
      const template = req.body.template || req.body.message;
      const minDelaySec = req.body.minDelaySec !== undefined ? req.body.minDelaySec : req.body.delayMin;
      const maxDelaySec = req.body.maxDelaySec !== undefined ? req.body.maxDelaySec : req.body.delayMax;
      let finalRecipients = recipients || [];

      if (typeof finalRecipients === 'string') {
        try {
          finalRecipients = JSON.parse(finalRecipients);
        } catch (e) {
          if (finalRecipients.includes(',') || finalRecipients.includes('\n')) {
            finalRecipients = finalRecipients.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean);
          } else if (finalRecipients.trim()) {
            finalRecipients = [finalRecipients.trim()];
          } else {
            finalRecipients = [];
          }
        }
      }

      if (!Array.isArray(finalRecipients)) {
        finalRecipients = [];
      }

      const contactsFile = req.files?.contactsFile?.[0] || req.file;
      if (contactsFile) {
        try {
          const parsed = await contactService.parseContactFile(contactsFile.path);
          finalRecipients = finalRecipients.concat(parsed);
        } finally {
          const fs = require('fs');
          try { if (contactsFile.path && fs.existsSync(contactsFile.path)) fs.unlinkSync(contactsFile.path); } catch (e) {}
        }
      }

      // Collect media files for random pool selection
      const uploadedMedia = req.files?.mediaFiles || [];
      const mediaPaths = uploadedMedia.map(f => f.path);
      if (req.body.mediaUrls) {
        try {
          const parsedUrls = typeof req.body.mediaUrls === 'string' ? JSON.parse(req.body.mediaUrls) : req.body.mediaUrls;
          if (Array.isArray(parsedUrls)) {
            const validUrls = parsedUrls.filter(u => typeof u === 'string' && (/^https?:\/\//i.test(u) || /^data:[a-zA-Z0-9-+/]+;base64,/i.test(u)));
            mediaPaths.push(...validUrls);
          }
        } catch (e) {}
      }

      if (!template || finalRecipients.length === 0) {
        return ApiResponse.error(res, 'Template (or message) and recipients are required.', 400);
      }

      // Parse candidate sessions
      let selectedSessionIds = [];
      if (sessionIds) {
        if (Array.isArray(sessionIds)) {
          selectedSessionIds = sessionIds;
        } else if (typeof sessionIds === 'string') {
          try {
            selectedSessionIds = JSON.parse(sessionIds);
          } catch (e) {
            selectedSessionIds = sessionIds.split(',').map(s => s.trim()).filter(Boolean);
          }
        }
      }

      if (selectedSessionIds.length === 0 && sessionId && sessionId !== 'all') {
        selectedSessionIds = [sessionId];
      }

      // If 'all' or empty, select all connected sessions for this user
      let validSessions = [];
      if (sessionId === 'all' || selectedSessionIds.length === 0) {
        // Multi-tenant business logic:
        // Always prioritize sessions belonging to the initiating user!
        let rows = await query('SELECT session_id, name, status FROM sessions WHERE user_id = ? AND status = "CONNECTED"', [req.user.id]);

        // If Admin has no sessions of their own, allow Admin to fallback to other connected sessions in the system
        if ((!rows || rows.length === 0) && req.user.role === 'admin') {
          rows = await query('SELECT session_id, name, status FROM sessions WHERE status = "CONNECTED"');
        }
        validSessions = (rows || []).map(r => r.session_id);
      } else {
        // Validate user ownership of requested sessions (resolving both numeric IDs and session_ids)
        const placeholders = selectedSessionIds.map(() => '?').join(',');
        const checkSql = req.user.role === 'admin'
          ? `SELECT session_id, status FROM sessions WHERE (session_id IN (${placeholders}) OR id IN (${placeholders}))`
          : `SELECT session_id, status FROM sessions WHERE (session_id IN (${placeholders}) OR id IN (${placeholders})) AND user_id = ?`;
        const params = req.user.role === 'admin'
          ? [...selectedSessionIds, ...selectedSessionIds]
          : [...selectedSessionIds, ...selectedSessionIds, req.user.id];
        const owned = await query(checkSql, params);
        validSessions = (owned || [])
          .filter(o => o.status === 'CONNECTED')
          .map(o => o.session_id);
      }

      // Verify live WhatsApp socket availability so disconnected sessions are never queued
      validSessions = validSessions.filter(sid => Boolean(baileysService.getSocket(sid)));

      if (validSessions.length === 0) {
        return ApiResponse.error(res, 'No connected WhatsApp sessions found. Please reconnect or scan QR first.', 400);
      }

      const parsedMinSec = minDelaySec !== undefined && minDelaySec !== '' ? Math.max(2, Math.min(120, parseInt(minDelaySec, 10) || 8)) : null;
      const parsedMaxSec = maxDelaySec !== undefined && maxDelaySec !== '' ? Math.max(parsedMinSec || 2, Math.min(120, parseInt(maxDelaySec, 10) || 18)) : null;
      const parsedBatchSize = batchSize !== undefined && batchSize !== '' ? Math.max(0, Math.min(500, parseInt(batchSize, 10) || 0)) : 0;
      const parsedBatchCooldown = batchCooldownSec !== undefined && batchCooldownSec !== '' ? Math.max(0, Math.min(1800, parseInt(batchCooldownSec, 10) || 0)) : 0;

      let formattedScheduledAt = null;
      if (scheduledAt && String(scheduledAt).trim()) {
        const parsedDate = new Date(scheduledAt);
        if (!isNaN(parsedDate.getTime())) {
          const { getKolkataDateTime } = require('../utils/helpers');
          formattedScheduledAt = getKolkataDateTime(parsedDate);
        }
      }

      const options = {
        checkWhatsApp: true,
        mediaPaths,
        minDelayMs: parsedMinSec !== null ? parsedMinSec * 1000 : null,
        maxDelayMs: parsedMaxSec !== null ? parsedMaxSec * 1000 : null,
        batchSize: parsedBatchSize,
        batchCooldownSec: parsedBatchCooldown
      };

      const result = await broadcastService.createBroadcast(
        req.user.id,
        validSessions,
        title,
        finalRecipients,
        template,
        formattedScheduledAt,
        options
      );

      return ApiResponse.success(res, result, 'Broadcast campaign created successfully.', 201);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to create broadcast', 500, err.message);
    }
  }

  /**
   * List Broadcast Campaigns
   */
  async listCampaigns(req, res) {
    try {
      const campaigns = await query(
        'SELECT * FROM broadcast_history WHERE user_id = ? ORDER BY id DESC',
        [req.user.id]
      );
      return ApiResponse.success(res, campaigns, 'Broadcast history retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch broadcast history', 500, err.message);
    }
  }

  /**
   * Pause Campaign
   */
  async pauseBroadcast(req, res) {
    try {
      const result = await broadcastService.pauseBroadcast(
        req.params.id,
        req.user.id,
        req.user.role === 'admin'
      );
      return ApiResponse.success(res, result, 'Campaign paused successfully.');
    } catch (err) {
      return ApiResponse.error(res, err.message || 'Failed to pause broadcast', 400);
    }
  }

  /**
   * Resume / Start Campaign
   */
  async resumeBroadcast(req, res) {
    try {
      const result = await broadcastService.resumeBroadcast(
        req.params.id,
        req.user.id,
        req.user.role === 'admin'
      );
      return ApiResponse.success(res, result, 'Campaign resumed successfully.');
    } catch (err) {
      return ApiResponse.error(res, err.message || 'Failed to resume broadcast', 400);
    }
  }

  /**
   * Cancel Campaign
   */
  async cancelBroadcast(req, res) {
    try {
      const result = await broadcastService.cancelBroadcast(
        req.params.id,
        req.user.id,
        req.user.role === 'admin'
      );
      return ApiResponse.success(res, result, 'Campaign cancelled successfully.');
    } catch (err) {
      return ApiResponse.error(res, err.message || 'Failed to cancel broadcast', 400);
    }
  }

  /**
   * Export Campaign Delivery Report (CSV)
   */
  async getCampaignReport(req, res) {
    try {
      const campaignId = parseInt(req.params.id, 10);
      if (!campaignId) {
        return ApiResponse.error(res, 'Invalid campaign ID.', 400);
      }

      const [campaign] = await query('SELECT * FROM broadcast_history WHERE id = ? LIMIT 1', [campaignId]);
      if (!campaign) {
        return ApiResponse.error(res, 'Campaign not found.', 404);
      }
      if (req.user.role !== 'admin' && Number(campaign.user_id) !== Number(req.user.id)) {
        return ApiResponse.error(res, 'Unauthorized access to campaign report.', 403);
      }

      const jobs = await query(
        `SELECT session_id, status, attempts, error_message, payload, processed_at, created_at
         FROM queue_jobs
         WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, "$.broadcastId")) = ?
         ORDER BY id ASC`,
        [String(campaignId)]
      );

      const escapeCsv = (val) => {
        const s = String(val ?? '');
        if (s.includes(',') || s.includes('"') || s.includes('\n')) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };

      const lines = ['Phone,Status,Session,Attempts,Error,Processed At'];
      for (const j of jobs) {
        let p = {};
        try {
          p = typeof j.payload === 'string' ? JSON.parse(j.payload) : (j.payload || {});
        } catch (e) {}
        lines.push([
          escapeCsv(p.to || ''),
          escapeCsv(j.status || ''),
          escapeCsv(j.session_id || ''),
          escapeCsv(j.attempts || 0),
          escapeCsv(j.error_message || ''),
          escapeCsv(j.processed_at || j.created_at || '')
        ].join(','));
      }

      const safeTitle = String(campaign.title || `campaign_${campaignId}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="broadcast_${campaignId}_${safeTitle}.csv"`);
      return res.send(lines.join('\n'));
    } catch (err) {
      return ApiResponse.error(res, 'Failed to export campaign report', 500, err.message);
    }
  }
}

module.exports = new BroadcastController();
