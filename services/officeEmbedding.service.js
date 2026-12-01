/**
 * Office Portal Customer Files Multimodal Embedding Service
 * Powered by Google gemini-embedding-2 (Zero PDF Parser / Direct Multimodal Ingestion)
 * Ingests and indexes customer application documents (PDFs, JPGs, PNGs) from VPS office portal
 * Decoupled from phone_number & customer_name for zero stale data on phone updates.
 * Features Smart Auto-Sync:
 *  - Detects file replacements & size changes in applications.php -> Auto Re-embed
 *  - Detects title (app_name) changes -> Instant DB update with 0 API cost
 *  - Detects deleted portal files -> Auto cleanup of orphan vectors
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const mysql = require('mysql2/promise');
const appConfig = require('../config/app');
const { query: mainQuery } = require('../config/database');
const logger = require('../utils/logger');
const aiTelemetryService = require('./aiTelemetry.service');

class OfficeEmbeddingService {
  constructor() {
    this.officePool = null;
    this.keyIndex = 0;
    this.modelName = 'gemini-embedding-2';
    this.outputDimensionality = 768;
    this.initOfficePool();
    this.ensureSchema().catch(err => {
      logger.warn(`[OfficeEmbedding] Schema check warning: ${err.message}`);
    });
  }

  /**
   * Initialize connection pool to avinanda_office database
   */
  initOfficePool() {
    try {
      const dbHost = process.env.OFFICE_DB_HOST || process.env.DB_HOST || 'localhost';
      const dbPort = parseInt(process.env.OFFICE_DB_PORT || process.env.DB_PORT || '3306', 10);
      const dbUser = process.env.OFFICE_DB_USER || 'avinanda_office';
      const dbPassword = process.env.OFFICE_DB_PASSWORD || 'avinanda_office';
      const dbName = process.env.OFFICE_DB_NAME || 'avinanda_office';

      this.officePool = mysql.createPool({
        host: dbHost,
        port: dbPort,
        user: dbUser,
        password: dbPassword,
        database: dbName,
        connectionLimit: 5,
        waitForConnections: true,
        queueLimit: 0,
        enableKeepAlive: true,
        charset: 'utf8mb4',
        timezone: '+05:30'
      });
    } catch (e) {
      logger.error(`[OfficeEmbedding] Failed to initialize office db pool: ${e.message}`);
    }
  }

  async queryOffice(sql, params = []) {
    if (!this.officePool) this.initOfficePool();
    if (!this.officePool) throw new Error('Office database pool is not connected');
    const [rows] = await this.officePool.execute(sql, params);
    return rows;
  }

  /**
   * Base physical directory where office customer documents are stored on the VPS
   */
  getBaseStorageDir() {
    return process.env.OFFICE_FILES_BASE_DIR || '/home/avinanda/panel/office_files';
  }

  /**
   * Ensure office_customer_chunks table exists and auto-migrates away from phone_number & customer_name
   */
  async ensureSchema() {
    await mainQuery(`
      CREATE TABLE IF NOT EXISTS \`office_customer_chunks\` (
        \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY,
        \`customer_id\` INT NOT NULL,
        \`application_id\` INT NOT NULL,
        \`app_name\` VARCHAR(255) NOT NULL,
        \`file_name\` VARCHAR(255) NOT NULL,
        \`file_path\` VARCHAR(512) NOT NULL,
        \`mime_type\` VARCHAR(64) NOT NULL,
        \`file_size\` BIGINT NOT NULL DEFAULT 0,
        \`embedding_json\` LONGTEXT NOT NULL,
        \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY \`uniq_cust_app\` (\`customer_id\`, \`application_id\`),
        INDEX \`idx_chunk_cust\` (\`customer_id\`),
        INDEX \`idx_chunk_created\` (\`created_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // Auto-migration: expand mime_type width to 191 for openxml formats
    try {
      await mainQuery("ALTER TABLE `office_customer_chunks` MODIFY `mime_type` VARCHAR(191) NOT NULL");
    } catch (e) {}

    // Auto-migration: drop legacy phone_number and customer_name if they exist
    try {
      const [idx] = await mainQuery("SHOW INDEX FROM `office_customer_chunks` WHERE Key_name = 'idx_chunk_phone'");
      if (idx && idx.length > 0) {
        await mainQuery("ALTER TABLE `office_customer_chunks` DROP INDEX `idx_chunk_phone`");
      }
    } catch (e) {}

    try {
      const [cols] = await mainQuery("SHOW COLUMNS FROM `office_customer_chunks` LIKE 'phone_number'");
      if (cols && cols.length > 0) {
        await mainQuery("ALTER TABLE `office_customer_chunks` DROP COLUMN `phone_number`");
      }
    } catch (e) {}

    try {
      const [nameCols] = await mainQuery("SHOW COLUMNS FROM `office_customer_chunks` LIKE 'customer_name'");
      if (nameCols && nameCols.length > 0) {
        await mainQuery("ALTER TABLE `office_customer_chunks` DROP COLUMN `customer_name`");
      }
    } catch (e) {}
  }

  /**
   * Get all active Gemini API keys with multi-key round-robin support
   */
  getApiKeys() {
    const rawKeys = process.env.GEMINI_API_KEY || appConfig.gemini.apiKey || '';
    return rawKeys
      .split(',')
      .map(k => k.trim())
      .filter(k => k.length > 5);
  }

  /**
   * Normalize 10-digit mobile number
   */
  normalizeTo10Digits(rawPhone) {
    if (!rawPhone) return '';
    const digits = String(rawPhone).replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
  }

  /**
   * Determine exact MIME type from file extension
   */
  getMimeType(filename) {
    const ext = path.extname(filename || '').toLowerCase();
    switch (ext) {
      case '.pdf': return 'application/pdf';
      case '.jpg':
      case '.jpeg': return 'image/jpeg';
      case '.png': return 'image/png';
      case '.webp': return 'image/webp';
      case '.docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      case '.doc': return 'application/msword';
      case '.pptx': return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      case '.ppt': return 'application/vnd.ms-powerpoint';
      case '.xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      case '.xls': return 'application/vnd.ms-excel';
      case '.txt': return 'text/plain';
      case '.csv': return 'text/csv';
      case '.zip': return 'application/zip';
      case '.rar': return 'application/x-rar-compressed';
      case '.mp4': return 'video/mp4';
      default: return 'application/octet-stream';
    }
  }

  /**
   * Check if Gemini API supports raw inline_data binary for this MIME type
   */
  isMultimodalSupported(mimeType) {
    return [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp'
    ].includes(mimeType);
  }

  /**
   * Compute Cosine Similarity between two vectors
   */
  cosineSimilarity(vecA, vecB) {
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) return 0;
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < vecA.length; i++) {
      dot += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? (dot / denom) : 0;
  }

  /**
   * Generate Multimodal Vector Embedding directly using gemini-embedding-2
   * Accepts text or raw file Buffer (NO PDF PARSER USED)
   * @param {Object} options
   * @param {string|null} options.text
   * @param {Buffer|null} options.buffer
   * @param {string|null} options.mimeType
   */
  async generateMultimodalEmbedding({ text = null, buffer = null, mimeType = null }) {
    const keys = this.getApiKeys();
    if (keys.length === 0) {
      throw new Error('No Gemini API keys found for gemini-embedding-2.');
    }

    const parts = [];
    if (text && typeof text === 'string' && text.trim().length > 0) {
      parts.push({ text: text.trim() });
    }

    if (buffer && Buffer.isBuffer(buffer) && mimeType) {
      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: buffer.toString('base64')
        }
      });
    }

    if (parts.length === 0) {
      throw new Error('No valid text or binary content provided for embedding.');
    }

    let lastError = null;

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (this.keyIndex + i) % keys.length;
      const key = keys[currentKeyIdx];
      const startTime = Date.now();

      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:embedContent?key=${key}`;
        const response = await axios.post(
          url,
          {
            model: `models/${this.modelName}`,
            content: { parts },
            outputDimensionality: this.outputDimensionality
          },
          {
            headers: { 'Content-Type': 'application/json' },
            timeout: 30000,
            maxContentLength: 50 * 1024 * 1024
          }
        );

        const values = response.data?.embedding?.values;
        if (Array.isArray(values) && values.length > 0) {
          this.keyIndex = (currentKeyIdx + 1) % keys.length;
          const duration = Date.now() - startTime;

          aiTelemetryService.logUsage({
            taskType: 'OFFICE_EMBEDDING',
            modelName: this.modelName,
            apiKey: key,
            latencyMs: duration,
            status: 'SUCCESS'
          });

          return values;
        }

        throw new Error('Empty embedding response from Gemini API');
      } catch (err) {
        lastError = err;
        const errMsg = err.response?.data?.error?.message || err.message;
        const isClientDocError = errMsg.includes('The document has no pages') ||
                                 errMsg.includes('Invalid document') ||
                                 errMsg.includes('unsupported MIME type') ||
                                 errMsg.includes('Cannot parse');

        aiTelemetryService.logUsage({
          taskType: 'OFFICE_EMBEDDING',
          modelName: this.modelName,
          apiKey: key,
          status: 'ERROR',
          errorMessage: errMsg
        });
        logger.warn(`[OfficeEmbedding] gemini-embedding-2 failed on key #${currentKeyIdx + 1}: ${errMsg}`);

        // If the document itself is corrupted or has no pages, trying other keys won't help
        if (isClientDocError) {
          throw new Error(errMsg);
        }
      }
    }

    throw new Error(`Failed to generate gemini-embedding-2 vector: ${lastError?.message || 'All keys exhausted'}`);
  }

  /**
   * Scan office portal applications against indexed vector chunks:
   * Categorizes into:
   * - titlesToSync: Same file, but app_name changed in portal (zero AI token cost)
   * - modifiedToEmbed: File was replaced or file size changed (needs re-embed)
   * - newToEmbed: Newly uploaded applications not yet indexed (needs first embed)
   * - orphansToDelete: Deleted or missing applications/files
   * @param {number|null} customerId Optional filter for a specific customer
   */
  async detectChanges(customerId = null) {
    await this.ensureSchema();
    const baseDir = this.getBaseStorageDir();

    // 1. Fetch currently indexed records
    let indexedQuery = 'SELECT id, customer_id, application_id, app_name, file_name, file_size, file_path FROM office_customer_chunks';
    const indexedParams = [];
    if (customerId) {
      indexedQuery += ' WHERE customer_id = ?';
      indexedParams.push(customerId);
    }
    const indexedRows = await mainQuery(indexedQuery, indexedParams);
    const indexedMap = new Map();
    for (const r of indexedRows) {
      indexedMap.set(r.application_id, r);
    }

    // 2. Fetch active applications from avinanda_office
    let officeSql = `
      SELECT a.id as application_id, a.customer_id, a.app_name, a.file, a.created_at,
             c.name as customer_name, c.mobile as customer_mobile
      FROM applications a
      JOIN customers c ON a.customer_id = c.id
      WHERE a.status = '1' AND a.file IS NOT NULL AND a.file != ''
    `;
    const officeParams = [];
    if (customerId) {
      officeSql += ' AND a.customer_id = ?';
      officeParams.push(customerId);
    }
    officeSql += ' ORDER BY a.id DESC';
    const activeApps = await this.queryOffice(officeSql, officeParams);
    const activeAppIds = new Set(activeApps.map(a => a.application_id));

    const titlesToSync = [];
    const modifiedToEmbed = [];
    const newToEmbed = [];
    const orphansToDelete = [];

    // Check indexed records for orphans (deleted in portal or missing physical file)
    for (const item of indexedRows) {
      if (!activeAppIds.has(item.application_id) || !fs.existsSync(item.file_path)) {
        orphansToDelete.push(item);
      }
    }

    // Check active portal applications against indexed chunks
    for (const app of activeApps) {
      const filePath = path.join(baseDir, 'office_applications', String(app.customer_id), app.file);
      if (!fs.existsSync(filePath)) {
        continue; // physical file missing, cannot embed
      }

      let stats;
      try {
        stats = fs.statSync(filePath);
      } catch (e) {
        continue;
      }

      if (stats.size === 0) {
        continue; // skip corrupt 0-byte files
      }

      const indexed = indexedMap.get(app.application_id);

      if (!indexed) {
        // Brand new document
        newToEmbed.push({
          ...app,
          filePath,
          fileSize: stats.size,
          changeType: 'NEW'
        });
      } else {
        // Already indexed: check if file was replaced or content changed
        const fileReplaced = indexed.file_name !== app.file;
        const sizeChanged = Math.abs(indexed.file_size - stats.size) > 0;

        if (fileReplaced || sizeChanged) {
          // File content modified -> Needs re-embedding
          modifiedToEmbed.push({
            ...app,
            filePath,
            fileSize: stats.size,
            oldFileName: indexed.file_name,
            oldFileSize: indexed.file_size,
            changeType: fileReplaced ? 'FILE_REPLACED' : 'SIZE_CHANGED'
          });
        } else if (indexed.app_name !== app.app_name) {
          // Only title changed, file is identical -> Sync title in DB with 0 API tokens!
          titlesToSync.push({
            application_id: app.application_id,
            oldAppName: indexed.app_name,
            newAppName: app.app_name
          });
        }
      }
    }

    return {
      titlesToSync,
      modifiedToEmbed,
      newToEmbed,
      orphansToDelete,
      totalActiveApps: activeApps.length,
      totalIndexed: indexedRows.length
    };
  }

  /**
   * Sync changed document titles from portal to vector table without wasting Gemini tokens
   */
  async syncTitles(titlesToSync) {
    if (!titlesToSync || titlesToSync.length === 0) return 0;
    let count = 0;
    for (const item of titlesToSync) {
      await mainQuery(
        'UPDATE office_customer_chunks SET app_name = ?, updated_at = NOW() WHERE application_id = ?',
        [item.newAppName, item.application_id]
      );
      count++;
    }
    if (count > 0) {
      logger.info(`[OfficeEmbedding] Synced ${count} document title updates in DB (zero API calls).`);
    }
    return count;
  }

  /**
   * Clean up orphan records from office_customer_chunks
   */
  async cleanupOrphans() {
    await this.ensureSchema();
    try {
      const changes = await this.detectChanges();
      if (changes.orphansToDelete.length === 0) {
        return { deletedCount: 0 };
      }

      const idsToDelete = changes.orphansToDelete.map(o => o.id);
      const placeholders = idsToDelete.map(() => '?').join(',');
      await mainQuery(`DELETE FROM office_customer_chunks WHERE id IN (${placeholders})`, idsToDelete);

      logger.info(`[OfficeEmbedding] Cleaned up ${idsToDelete.length} orphan/deleted documents.`);
      return { deletedCount: idsToDelete.length, ids: idsToDelete };
    } catch (e) {
      logger.error(`[OfficeEmbedding] Orphan cleanup failed: ${e.message}`);
      return { deletedCount: 0, error: e.message };
    }
  }

  /**
   * Process a batch of office customer applications with Smart Auto-Sync:
   * 1. Auto-cleans up deleted documents
   * 2. Auto-syncs title changes with 0 API tokens
   * 3. Prioritizes modified/replaced files first, then new files
   * @param {number} limit Number of files to process (default: 10 per day)
   * @param {Object} options Options object { customerId: number|null }
   */
  async processDailyBatch(limit = 10, options = {}) {
    const startTime = Date.now();
    logger.info(`[OfficeEmbedding] Starting auto-sync batch processing (Limit: ${limit} files)...`);

    await this.ensureSchema();

    // 1. Detect all changes (modified files, new files, title changes, orphans)
    const changes = await this.detectChanges(options.customerId || null);

    // 2. Clean up any deleted/missing documents
    let cleanedOrphans = 0;
    if (changes.orphansToDelete.length > 0) {
      const idsToDelete = changes.orphansToDelete.map(o => o.id);
      const placeholders = idsToDelete.map(() => '?').join(',');
      await mainQuery(`DELETE FROM office_customer_chunks WHERE id IN (${placeholders})`, idsToDelete);
      cleanedOrphans = idsToDelete.length;
      logger.info(`[OfficeEmbedding] Cleaned up ${cleanedOrphans} orphan/deleted documents.`);
    }

    // 3. Sync title changes directly in DB (zero AI API calls)
    const titlesSynced = await this.syncTitles(changes.titlesToSync);

    // 4. Prioritize: modified files first (portal edits), then new files
    const priorityQueue = [
      ...changes.modifiedToEmbed,
      ...changes.newToEmbed
    ];

    const batch = priorityQueue.slice(0, limit);
    const totalPendingRemaining = Math.max(0, priorityQueue.length - batch.length);

    logger.info(`[OfficeEmbedding] Queue: ${changes.modifiedToEmbed.length} modified + ${changes.newToEmbed.length} new. Processing next ${batch.length} files...`);

    const results = {
      processed: 0,
      modifiedUpdated: 0,
      newEmbedded: 0,
      titlesSynced,
      orphansCleaned: cleanedOrphans,
      skipped: 0,
      failed: 0,
      totalPendingRemaining,
      details: []
    };

    for (const app of batch) {
      const appName = app.app_name || 'Customer Document';
      const customerName = app.customer_name || 'Customer';
      const filePath = app.filePath;

      if (!fs.existsSync(filePath)) {
        logger.warn(`[OfficeEmbedding] Physical file missing: ${filePath}`);
        results.failed++;
        results.details.push({
          applicationId: app.application_id,
          file: app.file,
          status: 'FILE_NOT_FOUND'
        });
        continue;
      }

      try {
        const stats = fs.statSync(filePath);
        if (stats.size === 0) {
          logger.warn(`[OfficeEmbedding] Skipping 0-byte corrupt file: ${filePath}`);
          results.skipped++;
          results.details.push({
            applicationId: app.application_id,
            file: app.file,
            status: 'SKIPPED_ZERO_BYTE'
          });
          continue;
        }

        const mimeType = this.getMimeType(app.file);
        const isBinarySupported = this.isMultimodalSupported(mimeType);

        // Read file buffer directly for supported visual formats (PDF, JPG, PNG, WEBP)
        const fileBuffer = isBinarySupported ? fs.readFileSync(filePath) : null;

        // Descriptive context (always preserved for all formats including PPTX/DOCX)
        const contextText = `Customer Document: ${appName} (Candidate: ${customerName}) [File: ${app.file}]`;

        let vector;
        try {
          // Call gemini-embedding-2 multimodal embedding
          vector = await this.generateMultimodalEmbedding({
            text: contextText,
            buffer: fileBuffer,
            mimeType: isBinarySupported ? mimeType : null
          });
        } catch (embedErr) {
          // Graceful fallback: If PDF is corrupt, digitally signed empty container, or has no readable pages
          if (embedErr.message && (embedErr.message.includes('The document has no pages') || embedErr.message.includes('Invalid document'))) {
            logger.warn(`[OfficeEmbedding] File ${app.file} has unreadable pages/structure. Gracefully falling back to metadata context embedding.`);
            vector = await this.generateMultimodalEmbedding({
              text: `${contextText} (Notice: Document binary has no readable visual pages)`
            });
          } else {
            throw embedErr;
          }
        }

        // Store or update vector in MySQL main database with ON DUPLICATE KEY UPDATE replacing all fields
        await mainQuery(
          `INSERT INTO office_customer_chunks 
             (customer_id, application_id, app_name, file_name, file_path, mime_type, file_size, embedding_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE 
             app_name = VALUES(app_name),
             file_name = VALUES(file_name),
             file_path = VALUES(file_path),
             mime_type = VALUES(mime_type),
             file_size = VALUES(file_size),
             embedding_json = VALUES(embedding_json),
             updated_at = NOW()`,
          [
            app.customer_id,
            app.application_id,
            appName,
            app.file,
            filePath,
            mimeType,
            stats.size,
            JSON.stringify(vector)
          ]
        );

        results.processed++;
        if (app.changeType === 'FILE_REPLACED' || app.changeType === 'SIZE_CHANGED') {
          results.modifiedUpdated++;
        } else {
          results.newEmbedded++;
        }

        results.details.push({
          applicationId: app.application_id,
          customerId: app.customer_id,
          appName,
          file: app.file,
          changeType: app.changeType,
          status: 'SUCCESS'
        });

        logger.info(`✓ [OfficeEmbedding ${results.processed}/${batch.length}] (${app.changeType}) ${appName} (${app.file}) for customer #${app.customer_id}`);

        // Safe 2.5s jitter delay between files to strictly obey 15 RPM / 100 RPM
        await new Promise(r => setTimeout(r, 2500));
      } catch (err) {
        results.failed++;
        results.details.push({
          applicationId: app.application_id,
          file: app.file,
          error: err.message,
          status: 'FAILED'
        });
        logger.error(`✗ [OfficeEmbedding Error] Failed to embed file ${app.file}: ${err.message}`);
      }
    }

    const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);
    logger.info(`✓ [OfficeEmbedding Finished in ${durationSec}s] Processed: ${results.processed} (${results.modifiedUpdated} modified, ${results.newEmbedded} new) | Titles Synced: ${results.titlesSynced} | Orphans Cleaned: ${results.orphansCleaned} | Failed: ${results.failed} | Remaining: ${results.totalPendingRemaining}`);

    return results;
  }

  /**
   * Search customer embedded documents using natural language query
   * Dynamically resolves customer_id from phone number so number changes NEVER break search!
   * @param {string|number} phoneNumberOrCustomerId Customer phone number or customer_id
   * @param {string} queryText Question or document query (e.g. "আমার উচ্চমাধ্যমিকের মার্কশিট")
   * @param {number} limit Max results to return
   */
  async searchCustomerDocuments(phoneNumberOrCustomerId, queryText, limit = 5) {
    if (!queryText || !queryText.trim()) throw new Error('Query text required.');

    let targetCustomerId = null;
    let customerProfile = null;

    if (typeof phoneNumberOrCustomerId === 'number' || (/^\d+$/.test(String(phoneNumberOrCustomerId).trim()) && String(phoneNumberOrCustomerId).length < 8)) {
      targetCustomerId = parseInt(phoneNumberOrCustomerId, 10);
    } else {
      const phone10 = this.normalizeTo10Digits(phoneNumberOrCustomerId);
      if (!phone10) throw new Error('Valid phone number or customer ID required.');

      // Look up current customer_id from avinanda_office
      try {
        const custRows = await this.queryOffice(
          'SELECT id, name, mobile FROM customers WHERE mobile = ? OR mobile LIKE ? LIMIT 1',
          [phone10, `%${phone10}%`]
        );
        if (custRows && custRows.length > 0) {
          targetCustomerId = custRows[0].id;
          customerProfile = custRows[0];
        }
      } catch (e) {
        logger.warn(`[OfficeEmbedding] Office lookup failed: ${e.message}`);
      }
    }

    if (!targetCustomerId) {
      return [];
    }

    // 1. Embed query text with gemini-embedding-2
    const queryVector = await this.generateMultimodalEmbedding({
      text: queryText.trim()
    });

    if (!queryVector || !Array.isArray(queryVector)) {
      throw new Error('Could not generate vector embedding for search query.');
    }

    // 2. Fetch chunks scoped strictly to this customer_id
    const rows = await mainQuery(
      `SELECT id, customer_id, application_id, app_name, 
              file_name, file_path, mime_type, file_size, embedding_json, created_at, updated_at
       FROM office_customer_chunks
       WHERE customer_id = ?`,
      [targetCustomerId]
    );

    if (!rows || rows.length === 0) {
      return [];
    }

    // 3. Compute cosine similarity for each document
    const scored = [];
    for (const row of rows) {
      try {
        const docVector = JSON.parse(row.embedding_json);
        const score = this.cosineSimilarity(queryVector, docVector);
        scored.push({
          applicationId: row.application_id,
          customerId: row.customer_id,
          customerName: customerProfile?.name || null,
          appName: row.app_name,
          fileName: row.file_name,
          filePath: row.file_path,
          mimeType: row.mime_type,
          fileSize: row.file_size,
          score: parseFloat(score.toFixed(4)),
          createdAt: row.created_at,
          updatedAt: row.updated_at
        });
      } catch (pe) {}
    }

    // 4. Sort descending by similarity score
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  /**
   * Get overall embedding statistics with Smart Change Breakdown
   */
  async getStats() {
    await this.ensureSchema();
    const changes = await this.detectChanges();

    const pendingRemaining = changes.modifiedToEmbed.length + changes.newToEmbed.length;
    const progressPercent = changes.totalActiveApps > 0
      ? ((changes.totalIndexed / changes.totalActiveApps) * 100).toFixed(1) + '%'
      : '0.0%';

    return {
      totalApplications: changes.totalActiveApps,
      totalIndexed: changes.totalIndexed,
      modifiedPending: changes.modifiedToEmbed.length,
      newPending: changes.newToEmbed.length,
      titlesOutOfSync: changes.titlesToSync.length,
      orphansPendingCleanup: changes.orphansToDelete.length,
      pendingRemaining,
      progressPercent,
      modelName: this.modelName,
      outputDimensionality: this.outputDimensionality,
      batchSizeDefault: 10
    };
  }
}

module.exports = new OfficeEmbeddingService();
