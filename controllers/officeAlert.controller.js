/**
 * Office Job & Exam Alert Controller
 */

const officeAlertService = require('../services/officeAlert.service');
const baileysService = require('../services/baileys.service');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');

class OfficeAlertController {
  /**
   * GET /api/v1/office-alerts/status
   * Check connection to avinanda_office and fetch online WhatsApp sessions
   */
  async getStatus(req, res) {
    try {
      const dbStatus = await officeAlertService.testConnection();

      // Query sessions from wa-main database
      const rows = await query(`
        SELECT session_id, name, phone_number, status 
        FROM sessions 
        ORDER BY id DESC
      `).catch(() => []);

      const sessionsList = (rows || []).map(s => {
        const memSess = baileysService.sessions ? baileysService.sessions.get(s.session_id) : null;
        const isMemConnected = Boolean(memSess && memSess.socket && memSess.status === 'CONNECTED');
        const isConnected = String(s.status).toUpperCase() === 'CONNECTED' || isMemConnected;

        return {
          sessionId: s.session_id,
          name: s.name || s.phone_number || s.session_id,
          phoneNumber: s.phone_number,
          status: isConnected ? 'connected' : 'disconnected',
          isConnected
        };
      });

      const onlineSessions = sessionsList.filter(s => s.isConnected);

      return ApiResponse.success(res, {
        database: dbStatus,
        allSessions: sessionsList,
        onlineSessions: onlineSessions.length > 0 ? onlineSessions : sessionsList
      }, 'Office alert status retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get status', 500, err.message);
    }
  }

  /**
   * GET /api/v1/office-alerts/tags
   * List all job tags from avinanda_office
   */
  async getTags(req, res) {
    try {
      const tags = await officeAlertService.getTags();
      return ApiResponse.success(res, tags, 'Job tags fetched successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch job tags', 500, err.message);
    }
  }

  /**
   * GET /api/v1/office-alerts/candidates
   * Fetch candidates for tag(s)
   */
  async getCandidates(req, res) {
    try {
      const tagIdsParam = req.query.tagIds || req.query.tagId;
      if (!tagIdsParam) {
        return ApiResponse.error(res, 'tagIds query parameter is required', 400);
      }
      const tagIds = Array.isArray(tagIdsParam)
        ? tagIdsParam
        : String(tagIdsParam).split(',').map(id => id.trim()).filter(Boolean);

      const candidates = await officeAlertService.getTagCandidates(tagIds);
      return ApiResponse.success(res, candidates, `Fetched ${candidates.length} candidates.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch candidates', 500, err.message);
    }
  }

  /**
   * GET /api/v1/office-alerts/tags/:tagId/files
   * List official notice files attached to a tag
   */
  async getTagFiles(req, res) {
    try {
      const tagId = req.params.tagId;
      const files = await officeAlertService.getTagFiles(tagId);
      return ApiResponse.success(res, files, `Fetched ${files.length} tag notice files.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch tag files', 500, err.message);
    }
  }

  /**
   * POST /api/v1/office-alerts/generate-notice
   * AI-generated exam alert message
   */
  async generateAiNotice(req, res) {
    try {
      const { jobTitle, noticeType, examDate, details, language } = req.body;
      const generatedNotice = await officeAlertService.generateAiNotice({
        jobTitle,
        noticeType,
        examDate,
        details,
        language
      });
      return ApiResponse.success(res, { notice: generatedNotice }, 'Notice generated successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to generate notice', 500, err.message);
    }
  }

  /**
   * POST /api/v1/office-alerts/broadcast
   * Start broadcasting exam alert to candidates
   */
  async startBroadcast(req, res) {
    try {
      let { sessionId, candidates, message, tagId, fileId, storedFilename, minDelay, maxDelay } = req.body;

      if (!sessionId) {
        return ApiResponse.error(res, 'Active WhatsApp session is required', 400);
      }

      // 1. Support candidates as JSON string (from FormData multipart uploads) or comma-separated list
      if (typeof candidates === 'string') {
        try {
          candidates = JSON.parse(candidates);
        } catch (e) {
          if (candidates.includes(',')) {
            candidates = candidates.split(',').map(s => s.trim()).filter(Boolean);
          } else if (candidates.trim()) {
            candidates = [candidates.trim()];
          }
        }
      }

      // 2. If candidates list is empty or not passed, but tagId is provided, fetch all candidates for tag
      if ((!candidates || !Array.isArray(candidates) || candidates.length === 0) && tagId) {
        candidates = await officeAlertService.getTagCandidates(tagId);
      }

      // 3. If candidates contains IDs instead of full candidate objects, resolve them from the database
      if (Array.isArray(candidates) && candidates.length > 0) {
        const first = candidates[0];
        const isPrimitive = typeof first === 'number' || typeof first === 'string';
        const isMissingMobile = typeof first === 'object' && first && !first.mobile;

        if (isPrimitive || isMissingMobile) {
          const rawIds = candidates.map(c => (typeof c === 'object' && c ? c.id : c)).filter(Boolean);
          if (rawIds.length > 0) {
            const allCandidates = tagId
              ? await officeAlertService.getTagCandidates(tagId)
              : await officeAlertService.queryOffice(
                  `SELECT id, name, mobile, tag_name FROM customers WHERE id IN (${rawIds.map(() => '?').join(',')})`,
                  rawIds
                ).catch(() => []);
            const idMap = new Map(allCandidates.map(c => [String(c.id), c]));
            candidates = rawIds.map(id => idMap.get(String(id))).filter(Boolean);
          }
        }
      }

      if (!candidates || !Array.isArray(candidates) || candidates.length === 0) {
        return ApiResponse.error(res, 'At least one candidate must be selected', 400);
      }

      let fileInfo = null;

      // Handle custom uploaded file
      if (req.file) {
        fileInfo = {
          filePath: req.file.path,
          originalFilename: req.file.originalname,
          size: req.file.size
        };
      }
      // Handle fileId resolution from tag_files if storedFilename was not provided
      else if (fileId && !storedFilename) {
        try {
          const fileRows = await officeAlertService.queryOffice(
            'SELECT stored_filename, original_filename, tag_id FROM tag_files WHERE id = ? LIMIT 1',
            [fileId]
          );
          if (fileRows && fileRows.length > 0) {
            storedFilename = fileRows[0].stored_filename;
            if (!tagId) tagId = fileRows[0].tag_id;
            if (!req.body.originalFilename) req.body.originalFilename = fileRows[0].original_filename;
          }
        } catch (fe) {
          logger.warn(`Failed to resolve tag file from fileId [${fileId}]: ${fe.message}`);
        }
      }

      // Handle tag file from office portal
      if (!fileInfo && tagId && storedFilename) {
        const diskPath = officeAlertService.resolveStoredFilePath(tagId, storedFilename);
        fileInfo = {
          filePath: diskPath,
          originalFilename: req.body.originalFilename || storedFilename,
          tagId,
          storedFilename
        };
      }

      const result = await officeAlertService.startBroadcast({
        sessionId,
        candidates,
        message,
        fileInfo,
        minDelay: minDelay || 12,
        maxDelay: maxDelay || 22
      });

      return ApiResponse.success(res, result, 'Broadcast initiated successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Broadcast failed to start', 500, err.message);
    }
  }

  /**
   * GET /api/v1/office-alerts/broadcast/:broadcastId/status
   */
  async getBroadcastStatus(req, res) {
    try {
      const broadcastId = req.params.broadcastId;
      const status = officeAlertService.getBroadcastStatus(broadcastId);
      if (!status) {
        return ApiResponse.error(res, 'Broadcast not found or expired', 404);
      }
      return ApiResponse.success(res, status, 'Broadcast status retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to retrieve broadcast status', 500, err.message);
    }
  }

  /**
   * POST /api/v1/office-alerts/broadcast/:broadcastId/control
   */
  async controlBroadcast(req, res) {
    try {
      const broadcastId = req.params.broadcastId;
      const action = req.body.action; // 'abort' | 'pause' | 'resume'
      const success = officeAlertService.controlBroadcast(broadcastId, action);
      return ApiResponse.success(res, { success, action }, `Broadcast action ${action} applied.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to control broadcast', 500, err.message);
    }
  }
}

module.exports = new OfficeAlertController();
