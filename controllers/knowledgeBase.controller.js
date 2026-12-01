/**
 * Knowledge Base Controller (PDF Official Notices & RAG Management)
 */

const fs = require('fs');
const path = require('path');
const appConfig = require('../config/app');
const knowledgeBaseService = require('../services/knowledgeBase.service');
const geminiService = require('../services/gemini.service');
const logger = require('../utils/logger');

function formatDocumentTitle(filename) {
  if (!filename) return 'Untitled Document';
  let name = filename.replace(/\.[^/.]+$/, ''); // Remove extension (.pdf)
  // Remove date-time-hash patterns like _20260825_211321_2e24f507 or -20260825-211321-2e24f507
  name = name.replace(/[_-]\d{8}[_-]\d{6}[_-][a-f0-9]+/gi, '');
  // Remove standalone timestamp + hash patterns like 1785605963571-d8ca63c5
  name = name.replace(/[_-]?\d{10,13}[_-][a-f0-9]{4,12}/gi, '');
  // Remove trailing hex hashes like _2e24f507, -2e24f507, _a1b2c3d4
  name = name.replace(/[_-][a-f0-9]{6,16}$/gi, '');
  // Remove trailing timestamp suffixes like _20260825_211321 or _20260825
  name = name.replace(/[_-]\d{8}(?:[_-]\d{4,6})?$/gi, '');
  // Remove copy indicators like (1), (2), _copy
  name = name.replace(/\(\d+\)/g, '').replace(/[_-]copy\b/gi, '');
  // Replace underscores, hyphens, and multiple dots with spaces
  name = name.replace(/[_\-.]+/g, ' ').trim();
  if (!name) return 'Untitled Document';
  // Capitalize first letters for clean title formatting
  return name.replace(/\b\w/g, char => char.toUpperCase());
}

class KnowledgeBaseController {
  /**
   * Upload and Ingest a new PDF notice
   */
  async uploadDocument(req, res) {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No PDF file uploaded' });
      }

      // Ensure target directory /uploads/knowledge_base exists
      const kbDir = appConfig.paths.knowledgeBaseUploads || path.join(appConfig.paths.uploads, 'knowledge_base');
      if (!fs.existsSync(kbDir)) {
        fs.mkdirSync(kbDir, { recursive: true });
      }

      let filePath = req.file.path;

      // Defensive check: if file is outside uploads/knowledge_base, move it in
      const currentDir = path.dirname(path.resolve(filePath));
      const targetDir = path.resolve(kbDir);
      if (currentDir !== targetDir) {
        const targetPath = path.join(targetDir, path.basename(filePath));
        try {
          fs.renameSync(filePath, targetPath);
          filePath = targetPath;
        } catch (mErr) {
          fs.copyFileSync(filePath, targetPath);
          try { fs.unlinkSync(filePath); } catch (uErr) { }
          filePath = targetPath;
        }
      }

      // Relative web/portable path for storage: uploads/knowledge_base/filename.pdf
      const relativePath = path.posix.join('uploads', 'knowledge_base', path.basename(filePath));
      const originalFilename = String(req.file.originalname || '').slice(0, 255);
      const rawTitle = typeof req.body?.title === 'string'
        ? req.body.title.trim()
        : (req.body?.title !== undefined && req.body?.title !== null ? String(req.body.title).trim() : '');
      const title = String(rawTitle || formatDocumentTitle(originalFilename)).slice(0, 250);
      const engine = req.body.engine || 'gemini';
      const batchSize = Math.min(4, Math.max(1, parseInt(req.body.batch_size || req.body.batchSize || '2', 10)));
      const stats = fs.statSync(filePath);

      // Check User API Key ownership & role
      const userId = req.user ? req.user.id : null;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const broadcastAlert = req.body.broadcast_alert !== undefined ? 
        (req.body.broadcast_alert === 'true' || req.body.broadcast_alert === true || req.body.broadcast_alert === '1') : true;
      const shouldBroadcastAlert = isAdmin && broadcastAlert;
      const userKeys = await geminiService.getUserApiKeys(userId);

      if (!isAdmin && (!userKeys || userKeys.length === 0)) {
        try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (e) { }
        return res.status(400).json({
          success: false,
          error: 'Gemini API Key missing! Please configure your personal Gemini API Key in Profile or Session settings first.'
        });
      }

      logger.info(`[KnowledgeBaseController] Received upload: "${title}" (${originalFilename}) by User ID ${userId || 'admin'} [isAdmin: ${isAdmin}, broadcastAlert: ${shouldBroadcastAlert}] -> Saved at: ${relativePath} [Engine: ${engine}, BatchSize: ${batchSize}]`);

      const { query } = require('../config/database');
      const isAdminAccessible = isAdmin ? 1 : 0;
      const insertDocSql = `
        INSERT INTO knowledge_base_documents (user_id, title, original_filename, file_path, file_size, status, doc_type, is_admin_accessible)
        VALUES (?, ?, ?, ?, ?, 'processing', 'pdf', ?)
      `;
      const docResult = await query(insertDocSql, [userId, title, originalFilename, relativePath, stats.size, isAdminAccessible]);
      const documentId = docResult.insertId;

      // Return HTTP response immediately so connection NEVER times out on shared hosting!
      res.status(200).json({
        success: true,
        message: 'PDF uploaded to /uploads/knowledge_base! Processing and indexing in background...',
        data: { documentId, title, filePath: relativePath, status: 'processing', batchSize, shouldBroadcastAlert }
      });

      // Background worker handles multi-page vector processing with user's keys
      setImmediate(async () => {
        try {
          await knowledgeBaseService.processDocumentInBackground(
            documentId,
            filePath,
            originalFilename,
            title,
            engine,
            batchSize,
            userKeys,
            { isAdmin, shouldBroadcastAlert, userId }
          );
        } catch (err) {
          logger.error(`[Background Ingestion Error] Doc ID ${documentId}: ${err.message}`);
        }
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController uploadDocument Error]: ${err.message}`);
      if (!res.headersSent) {
        return res.status(500).json({
          success: false,
          error: err.message || 'Failed to index PDF document'
        });
      }
    }
  }

  /**
   * List all indexed documents with optional doc_type filtering ('pdf' or 'pib')
   * Regular users only see their own uploaded PDFs. Admin sees all documents.
   */
  async listDocuments(req, res) {
    try {
      const userId = req.user ? req.user.id : null;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const docType = req.query?.doc_type ? String(req.query.doc_type).trim().toLowerCase() : null;

      // Regular users are strictly limited to their own uploaded PDF notices
      const filterUserId = isAdmin ? null : userId;
      const effectiveDocType = isAdmin ? docType : 'pdf';

      if (isAdmin) {
        // Ensure all admin/system uploaded documents are default active for Admin AI
        const { query } = require('../config/database');
        await query(`
          UPDATE knowledge_base_documents d
          LEFT JOIN users u ON d.user_id = u.id
          SET d.is_admin_accessible = 1
          WHERE (d.user_id IS NULL OR u.role = 'admin')
            AND (d.is_admin_accessible IS NULL OR d.is_admin_accessible = 0)
        `).catch(() => {});
      }

      const documents = await knowledgeBaseService.listDocuments(effectiveDocType, filterUserId);
      return res.status(200).json({
        success: true,
        data: documents
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController listDocuments Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Test Semantic Vector Search across documents
   * Uses user's Gemini API key and limits search to user's PDFs
   */
  async testSearch(req, res) {
    try {
      const queryText = req.body?.query || req.query?.query || '';
      const limit = parseInt(req.body?.limit || req.query?.limit || '5', 10);
      const threshold = parseFloat(req.body?.threshold || req.query?.threshold || '0.40');

      if (!queryText.trim()) {
        return res.status(400).json({ success: false, error: 'Search query cannot be empty' });
      }

      const userId = req.user ? req.user.id : null;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userKeys = await geminiService.getUserApiKeys(userId);

      if (!isAdmin && (!userKeys || userKeys.length === 0)) {
        return res.status(400).json({
          success: false,
          error: 'Gemini API Key missing! Please configure your Gemini API Key in Profile or Session settings to perform test search.'
        });
      }

      const results = await knowledgeBaseService.searchKnowledgeBase(
        queryText,
        limit,
        threshold,
        isAdmin ? null : 'pdf',
        userKeys,
        isAdmin ? null : userId
      );

      return res.status(200).json({
        success: true,
        query: queryText,
        totalMatches: results.length,
        data: results
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController testSearch Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  async searchKnowledge(req, res) {
    return this.testSearch(req, res);
  }

  /**
   * Reindex document in background
   */
  async reindexDocument(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      const engine = req.body?.engine || 'gemini';
      const batchSize = Math.min(4, Math.max(1, parseInt(req.body?.batch_size || req.body?.batchSize || '2', 10)));
      if (!id) {
        return res.status(400).json({ success: false, error: 'Invalid document ID' });
      }

      const userId = req.user ? req.user.id : null;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userKeys = await geminiService.getUserApiKeys(userId);

      if (!isAdmin && (!userKeys || userKeys.length === 0)) {
        return res.status(400).json({
          success: false,
          error: 'Gemini API Key missing! Please configure your Gemini API Key in Profile or Session settings.'
        });
      }

      const { query } = require('../config/database');
      let docQuery = 'SELECT * FROM knowledge_base_documents WHERE id = ?';
      const docParams = [id];
      if (!isAdmin) {
        docQuery += ' AND user_id = ?';
        docParams.push(userId);
      }
      docQuery += ' LIMIT 1';

      const docs = await query(docQuery, docParams);
      if (!docs || docs.length === 0) return res.status(404).json({ success: false, error: 'Document not found or access denied' });
      const doc = docs[0];

      await query('DELETE FROM knowledge_base_chunks WHERE document_id = ?', [id]);
      await query('UPDATE knowledge_base_documents SET status = "processing", error_message = NULL WHERE id = ?', [id]);

      res.status(200).json({
        success: true,
        message: 'Re-indexing started in background...',
        data: { documentId: id, status: 'processing', batchSize }
      });

      setImmediate(async () => {
        try {
          await knowledgeBaseService.processDocumentInBackground(id, doc.file_path, doc.original_filename, doc.title, engine, batchSize, userKeys);
        } catch (err) {
          logger.error(`[Background Re-index Error] Doc ID ${id}: ${err.message}`);
        }
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController reindexDocument Error]: ${err.message}`);
      if (!res.headersSent) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }
  }

  /**
   * Delete document and its embeddings
   */
  async deleteDocument(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      if (!id) {
        return res.status(400).json({ success: false, error: 'Invalid document ID' });
      }

      const userId = req.user ? req.user.id : null;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      const result = await knowledgeBaseService.deleteDocument(id, isAdmin ? null : userId);
      return res.status(200).json({
        success: true,
        message: 'Document and its vector chunks deleted successfully',
        data: result
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController deleteDocument Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Sync PIB Latest Press Releases manually on demand
   */
  async syncPib(req, res) {
    try {
      const pibScraperService = require('../services/pibScraper.service');
      const limit = parseInt(req.body?.limit, 10) || 20;
      const languages = Array.isArray(req.body?.languages) ? req.body.languages : ['en'];

      logger.info(`[KnowledgeBaseController] Manual PIB sync triggered (Limit: ${limit}, Langs: ${languages.join(',')})`);

      const syncResult = await pibScraperService.syncLatestReleases({ limit, languages, force: true });

      return res.status(200).json({
        success: true,
        message: `PIB Sync Completed: ${syncResult.newIndexed} new articles indexed, ${syncResult.skipped} skipped.`,
        data: syncResult
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController syncPib Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Get PIB Scraping & Sync Status
   */
  async getPibStatus(req, res) {
    try {
      const pibScraperService = require('../services/pibScraper.service');
      const stats = await pibScraperService.getPibStats();
      return res.status(200).json({ success: true, data: stats });
    } catch (err) {
      logger.error(`[KnowledgeBaseController getPibStatus Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Toggle PIB Scraping ON/OFF
   */
  async togglePibScraping(req, res) {
    try {
      const pibScraperService = require('../services/pibScraper.service');
      const current = await pibScraperService.isScrapingEnabled();
      const target = req.body?.enabled !== undefined ? Boolean(req.body.enabled) : !current;
      await pibScraperService.setScrapingEnabled(target);
      return res.status(200).json({
        success: true,
        data: { enabled: target },
        message: target ? 'PIB auto-scraping enabled successfully.' : 'PIB auto-scraping disabled successfully.'
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController togglePibScraping Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Auto-purge older PIB press releases (> 60 days) to keep database light and fast
   */
  async purgeOldPib(req, res) {
    try {
      const days = parseInt(req.body?.days || req.query?.days, 10) || 60;
      const result = await knowledgeBaseService.purgeOldPibReleases(days);
      return res.status(200).json({
        success: true,
        message: `Purged ${result.deletedCount} PIB releases older than ${days} days.`,
        data: result
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController purgeOldPib Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Sync NSOU Notices & Admissions into Knowledge Base
   */
  async syncNsou(req, res) {
    try {
      const nsouScraperService = require('../services/nsouScraper.service');
      const limit = parseInt(req.body?.limit, 10) || 8;
      const category = req.body?.category || 'all';

      const shouldBroadcastAlert = req.body?.broadcast_alert !== false && req.body?.broadcast !== false;

      logger.info(`[KnowledgeBaseController] Manual NSOU sync triggered (Limit: ${limit}, Category: ${category}, Broadcast: ${shouldBroadcastAlert})`);

      const syncResult = await nsouScraperService.syncLatestNoticesToKnowledgeBase({ limit, category, shouldBroadcastAlert });

      return res.status(200).json({
        success: syncResult.success,
        message: `NSOU Sync Completed: ${syncResult.newIndexed} new notices indexed, ${syncResult.skipped} already up to date.`,
        data: syncResult
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController syncNsou Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Get NSOU Sync Stats
   */
  async getNsouStatus(req, res) {
    try {
      const nsouScraperService = require('../services/nsouScraper.service');
      const stats = await nsouScraperService.getNsouStats();
      return res.status(200).json({ success: true, data: stats });
    } catch (err) {
      logger.error(`[KnowledgeBaseController getNsouStatus Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Auto-archive older NSOU notices (> 60 days) to nsou_archives
   */
  async archiveOldNsou(req, res) {
    try {
      const nsouScraperService = require('../services/nsouScraper.service');
      const days = parseInt(req.body?.days || req.query?.days, 10) || 60;
      const result = await nsouScraperService.archiveOlderNotices(days);
      return res.status(200).json({
        success: result.success,
        message: `Archived ${result.archivedCount} NSOU notices older than ${days} days into nsou_archives.`,
        data: result
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController archiveOldNsou Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  /**
   * Toggle Admin AI access for a user's uploaded document (Admin Only)
   */
  async toggleAdminAccess(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      if (!id) return res.status(400).json({ success: false, error: 'Invalid document ID' });

      const { query } = require('../config/database');
      const docs = await query('SELECT id, user_id, is_admin_accessible, title FROM knowledge_base_documents WHERE id = ? LIMIT 1', [id]);
      if (!docs || docs.length === 0) return res.status(404).json({ success: false, error: 'Document not found' });

      const currentVal = docs[0].is_admin_accessible ? 1 : 0;
      const newVal = currentVal ? 0 : 1;
      await query('UPDATE knowledge_base_documents SET is_admin_accessible = ? WHERE id = ?', [newVal, id]);

      logger.info(`[KnowledgeBase] Document ID ${id} ("${docs[0].title}") Admin AI access set to: ${newVal}`);

      return res.status(200).json({
        success: true,
        message: newVal ? 'Document enabled for Admin AI access!' : 'Document restricted to User only.',
        data: { id, is_admin_accessible: newVal }
      });
    } catch (err) {
      logger.error(`[KnowledgeBaseController toggleAdminAccess Error]: ${err.message}`);
      return res.status(500).json({ success: false, error: err.message });
    }
  }
}

module.exports = new KnowledgeBaseController();

