/**
 * NSOU (Netaji Subhas Open University) Notices & PDF Scraper Service
 * Official Portal: https://www.wbnsou.ac.in/index_web.shtml
 */

const fs = require('fs');
const path = require('path');
const { query } = require('../config/database');
let logger;
try {
  logger = require('../utils/logger');
} catch (e) {
  logger = {
    info: (...args) => console.log('[INFO]', ...args),
    warn: (...args) => console.warn('[WARN]', ...args),
    error: (...args) => console.error('[ERROR]', ...args),
  };
}

class NsouScraperService {
  constructor() {
    this.baseUrl = 'https://www.wbnsou.ac.in/';
    this.homepageUrl = 'https://www.wbnsou.ac.in/index_web.shtml';
    this.downloadDir = path.join(__dirname, '../uploads/nsou_pdfs');
    this.kbUploadDir = path.join(__dirname, '../uploads/knowledge_base');
    this.headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
    };
    this.archiveSchemaInitialized = false;
    this.cronInterval = null;
    this.isSyncing = false;
  }

  /**
   * Ensure local storage directory exists
   */
  ensureStorage() {
    if (!fs.existsSync(this.downloadDir)) {
      fs.mkdirSync(this.downloadDir, { recursive: true });
    }
  }

  /**
   * Fetch and parse latest Admission & Examination notices from NSOU
   * @param {Object} options
   * @param {number} [options.limit=25]
   * @param {string} [options.category='all'] - 'all' | 'admission' | 'examination' | 'schedule'
   * @returns {Promise<Array>}
   */
  async getLatestNotices(options = {}) {
    const limit = options.limit || 30;
    const targetCategory = (options.category || 'all').toLowerCase();

    try {
      logger.info('[NSOU Scraper] Fetching latest notices from ' + this.homepageUrl);
      const res = await fetch(this.homepageUrl, {
        headers: this.headers,
        signal: AbortSignal.timeout(20000)
      });

      if (!res.ok) {
        throw new Error(`Failed to fetch NSOU page: HTTP ${res.status}`);
      }

      const html = await res.text();
      const notices = this.parseNoticesFromHtml(html);

      let filtered = notices;
      if (targetCategory !== 'all') {
        filtered = notices.filter(n => n.category.toLowerCase() === targetCategory);
      }

      return filtered.slice(0, limit);
    } catch (err) {
      logger.error(`[NSOU Scraper Error]: ${err.message}`);
      throw err;
    }
  }

  /**
   * Parse HTML <a> tags and extract PDF notices with categorization
   * @param {string} html
   * @returns {Array}
   */
  parseNoticesFromHtml(html) {
    const linkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gis;
    let match;
    const seenUrls = new Set();
    const notices = [];

    while ((match = linkRegex.exec(html)) !== null) {
      const href = match[1].trim();
      const rawText = match[2].replace(/<[^>]+>/g, '').trim().replace(/\s+/g, ' ');

      if (!href || !rawText || rawText.length < 3) continue;

      // Only focus on PDF links
      if (!href.toLowerCase().includes('.pdf')) continue;

      // Resolve full absolute URL
      let fullUrl = href;
      try {
        if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) {
          fullUrl = new URL(href, this.baseUrl).href;
        }
      } catch (e) {
        continue;
      }

      if (seenUrls.has(fullUrl)) continue;
      seenUrls.add(fullUrl);

      // Extract publication date if available in title (e.g. "11.09.2026: ..." or from URL "20260911_...")
      let pubDate = null;
      const datePrefixMatch = rawText.match(/^(\d{2}\.\d{2}\.\d{4})/);
      if (datePrefixMatch) {
        pubDate = datePrefixMatch[1];
      } else {
        const urlDateMatch = href.match(/\/(\d{4})(\d{2})(\d{2})_/);
        if (urlDateMatch) {
          pubDate = `${urlDateMatch[3]}.${urlDateMatch[2]}.${urlDateMatch[1]}`;
        }
      }

      // Categorize notice
      const lowerHref = href.toLowerCase();
      const lowerText = rawText.toLowerCase();

      let category = 'General';
      if (/admission|ভর্তি|eligibility|counseling|counselling|prospectus|merit|bed_special/i.test(lowerHref) || /admission|ভর্তি|কাউন্সেলিং|প্রসপেক্টাস/i.test(lowerText)) {
        category = 'Admission';
      } else if (/exam|পরীক্ষা|assignment|অ্যাসাইনমেন্ট|result|schedule|routine|viva|tee|term_end/i.test(lowerHref) || /exam|পরীক্ষা|অ্যাসাইনমেন্ট|ফলাফল|টার্ম এন্ড/i.test(lowerText)) {
        category = 'Examination';
      } else if (/pcp|class_schedule|online_routine|special_class/i.test(lowerHref) || /pcp|রুটিন|ক্লাস/i.test(lowerText)) {
        category = 'Schedule';
      }

      // Clean title text (remove redundant date prefix if already captured)
      let cleanTitle = rawText.replace(/^\d{2}\.\d{2}\.\d{4}\s*[:\-–]\s*/, '').trim();

      notices.push({
        date: pubDate || 'Recent',
        category,
        title: cleanTitle,
        originalText: rawText,
        pdfUrl: fullUrl
      });
    }

    // Sort notices: recent dates first if formatted as DD.MM.YYYY
    notices.sort((a, b) => {
      const parseD = (dStr) => {
        if (!dStr || dStr === 'Recent') return 0;
        const p = dStr.split('.');
        if (p.length === 3) return new Date(`${p[2]}-${p[1]}-${p[0]}`).getTime();
        return 0;
      };
      return parseD(b.date) - parseD(a.date);
    });

    return notices;
  }

  /**
   * Download a single PDF to local disk
   * @param {string} pdfUrl
   * @param {string} [customFileName]
   * @returns {Promise<string>} Local file path
   */
  async downloadPdf(pdfUrl, customFileName = null) {
    this.ensureStorage();

    const urlObj = new URL(pdfUrl);
    const originalName = path.basename(urlObj.pathname);
    const fileName = customFileName || originalName || `nsou_notice_${Date.now()}.pdf`;
    const targetPath = path.join(this.downloadDir, fileName);

    const res = await fetch(pdfUrl, {
      headers: this.headers,
      signal: AbortSignal.timeout(30000)
    });

    if (!res.ok) {
      throw new Error(`Failed to download PDF [${res.status}]: ${pdfUrl}`);
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(targetPath, buffer);
    return targetPath;
  }

  /**
   * Batch download latest notices
   * @param {Array} noticesList
   * @param {number} [maxFiles=5]
   * @returns {Promise<Array>}
   */
  async downloadBatch(noticesList, maxFiles = 5) {
    this.ensureStorage();
    const results = [];
    const slice = noticesList.slice(0, maxFiles);

    for (const notice of slice) {
      try {
        logger.info(`[NSOU Scraper] Downloading: ${notice.title} (${notice.pdfUrl})`);
        const filePath = await this.downloadPdf(notice.pdfUrl);
        results.push({ ...notice, localPath: filePath, downloaded: true });
        // Polite delay of 800ms between downloads to respect university server
        await new Promise(r => setTimeout(r, 800));
      } catch (err) {
        logger.warn(`[NSOU Scraper Warning] Failed to download ${notice.pdfUrl}: ${err.message}`);
        results.push({ ...notice, downloaded: false, error: err.message });
      }
    }

    return results;
  }

  /**
   * Check if an NSOU notice is already indexed in Knowledge Base
   * @param {string} pdfUrl 
   * @param {string} title 
   * @returns {Promise<boolean>}
   */
  async isNoticeIndexed(pdfUrl, title) {
    try {
      const rows = await query(
        `SELECT id FROM knowledge_base_documents 
         WHERE source_url = ? OR file_path = ? OR title = ? OR title LIKE ?
         LIMIT 1`,
        [pdfUrl, pdfUrl, title, `%${title.substring(0, 40)}%`]
      );
      return rows && rows.length > 0;
    } catch (e) {
      return false;
    }
  }

  /**
   * Automatically scrape, download, OCR, and ingest latest NSOU notices into Vector Knowledge Base
   * @param {Object} options
   * @param {number} [options.limit=8]
   * @param {string} [options.category='all']
   * @param {string} [options.engine='gemini']
   * @returns {Promise<Object>}
   */
  async syncLatestNoticesToKnowledgeBase(options = {}) {
    const limit = options.limit || 8;
    const category = options.category || 'all';
    const engine = options.engine || 'gemini';
    const shouldBroadcastAlert = options.shouldBroadcastAlert !== false;

    const knowledgeBaseService = require('./knowledgeBase.service');
    await knowledgeBaseService.ensureSchema();

    if (!fs.existsSync(this.kbUploadDir)) {
      fs.mkdirSync(this.kbUploadDir, { recursive: true });
    }

    const result = {
      success: true,
      totalDiscovered: 0,
      newIndexed: 0,
      skipped: 0,
      errors: [],
      indexedItems: []
    };

    try {
      logger.info(`[NSOU RAG Sync] Starting NSOU Knowledge Base Sync (Limit: ${limit}, Category: ${category})...`);
      const notices = await this.getLatestNotices({ limit: limit * 2, category });
      result.totalDiscovered = notices.length;

      let processedCount = 0;
      for (const notice of notices) {
        if (processedCount >= limit) break;

        const rawCategory = (notice.category || 'GENERAL').toUpperCase();
        const rawNoticeTitle = notice.title || 'Untitled Notice';
        const dateStr = notice.date ? ` (${notice.date})` : '';
        const maxNoticeTitleLen = 240 - `[NSOU ${rawCategory}] `.length - dateStr.length;
        const truncatedTitle = rawNoticeTitle.length > maxNoticeTitleLen
          ? rawNoticeTitle.substring(0, Math.max(10, maxNoticeTitleLen)) + '...'
          : rawNoticeTitle;
        const docTitle = `[NSOU ${rawCategory}] ${truncatedTitle}${dateStr}`.slice(0, 250);

        // Check deduplication
        const alreadyIndexed = await this.isNoticeIndexed(notice.pdfUrl, notice.title);
        if (alreadyIndexed) {
          result.skipped++;
          continue;
        }

        logger.info(`[NSOU RAG Sync] Downloading and indexing notice: "${notice.title.substring(0, 50)}..."`);

        try {
          // Download PDF to knowledge base uploads folder
          const urlObj = new URL(notice.pdfUrl);
          const rawName = path.basename(urlObj.pathname);
          const cleanName = rawName.replace(/[^a-zA-Z0-9_\-\.]/g, '_');
          const localFileName = `nsou_${Date.now()}_${cleanName}`;
          const localFilePath = path.join(this.kbUploadDir, localFileName);

          const res = await fetch(notice.pdfUrl, {
            headers: this.headers,
            signal: AbortSignal.timeout(30000)
          });

          if (!res.ok) {
            throw new Error(`HTTP ${res.status} when downloading ${notice.pdfUrl}`);
          }

          const buf = Buffer.from(await res.arrayBuffer());
          fs.writeFileSync(localFilePath, buf);

          // Ingest PDF into Knowledge Base with RAG Vector Embeddings & Auto Job/University Alert
          const ingestRes = await knowledgeBaseService.ingestPdf(
            localFilePath,
            rawName,
            docTitle,
            engine,
            'nsou',
            notice.pdfUrl,
            {
              isAdmin: true,
              shouldBroadcastAlert,
              docType: 'nsou'
            }
          );

          result.newIndexed++;
          processedCount++;
          result.indexedItems.push({
            title: docTitle,
            pdfUrl: notice.pdfUrl,
            category: notice.category,
            documentId: ingestRes?.documentId
          });

          // Polite pause between PDF downloads to avoid pressure on university server
          await new Promise(r => setTimeout(r, 1200));
        } catch (noticeErr) {
          logger.error(`[NSOU RAG Sync Error] Failed to ingest "${notice.title}": ${noticeErr.message}`);
          result.errors.push({ title: notice.title, url: notice.pdfUrl, error: noticeErr.message });
        }
      }

      logger.info(`✓ [NSOU RAG Sync Finished] New Indexed: ${result.newIndexed} | Skipped (Existing): ${result.skipped} | Total Discovered: ${result.totalDiscovered}`);
      return result;
    } catch (err) {
      logger.error(`[NSOU RAG Sync Fatal]: ${err.message}`);
      result.success = false;
      result.error = err.message;
      return result;
    }
  }

  /**
   * Get statistics of NSOU documents in Knowledge Base
   */
  async getNsouStats() {
    try {
      const stats = await query(`
        SELECT 
          COUNT(*) as totalDocs,
          COALESCE(SUM(total_chunks), 0) as totalChunks,
          COALESCE(SUM(CASE WHEN status = 'indexed' THEN 1 ELSE 0 END), 0) as indexedDocs,
          MAX(created_at) as lastSyncAt
        FROM knowledge_base_documents
        WHERE doc_type = 'nsou'
      `);
      return stats && stats[0] ? stats[0] : { totalDocs: 0, totalChunks: 0, indexedDocs: 0, lastSyncAt: null };
    } catch (e) {
      return { totalDocs: 0, totalChunks: 0, indexedDocs: 0, lastSyncAt: null };
    }
  }

  /**
   * Ensure NSOU archive tables exist in the database
   */
  async ensureArchiveSchema() {
    if (this.archiveSchemaInitialized) return;
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS \`nsou_archives\` (
          \`id\` bigint(20) NOT NULL AUTO_INCREMENT,
          \`original_document_id\` int(11) DEFAULT NULL,
          \`source_url\` varchar(500) DEFAULT NULL,
          \`title\` varchar(500) NOT NULL,
          \`category\` varchar(50) DEFAULT 'General',
          \`original_filename\` varchar(255) DEFAULT NULL,
          \`file_path\` varchar(500) DEFAULT NULL,
          \`file_size\` bigint(20) DEFAULT 0,
          \`total_chunks\` int(11) DEFAULT 0,
          \`content\` longtext DEFAULT NULL,
          \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
          \`archived_at\` timestamp NOT NULL DEFAULT current_timestamp(),
          PRIMARY KEY (\`id\`),
          KEY \`idx_nsou_archive_created\` (\`created_at\`),
          KEY \`idx_nsou_archive_url\` (\`source_url\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await query(`
        CREATE TABLE IF NOT EXISTS \`nsou_archive_chunks\` (
          \`id\` bigint(20) NOT NULL AUTO_INCREMENT,
          \`archive_id\` bigint(20) NOT NULL,
          \`document_title\` varchar(500) NOT NULL,
          \`page_number\` int(11) DEFAULT 1,
          \`chunk_index\` int(11) DEFAULT 0,
          \`content\` text NOT NULL,
          \`embedding_json\` longtext NOT NULL,
          \`token_count\` int(11) DEFAULT 0,
          \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
          PRIMARY KEY (\`id\`),
          KEY \`idx_nsou_arch_chunk_doc\` (\`archive_id\`),
          CONSTRAINT \`fk_nsou_arch_chunks_doc\` FOREIGN KEY (\`archive_id\`) REFERENCES \`nsou_archives\` (\`id\`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      this.archiveSchemaInitialized = true;
    } catch (err) {
      logger.error(`[NsouScraper ensureArchiveSchema Error]: ${err.message}`);
    }
  }

  /**
   * Move NSOU notices older than retentionDays (default: 60 days / 2 months) from active KB to nsou_archives
   * Preserves full body text and vector embeddings in nsou_archive_chunks for zero data loss.
   * @param {number} [retentionDays=60]
   * @returns {Promise<{ success: boolean, archivedCount: number, chunksArchived: number, error?: string }>}
   */
  async archiveOlderNotices(retentionDays = 60) {
    await this.ensureArchiveSchema();
    const days = parseInt(retentionDays, 10) || 60;
    const result = { success: true, archivedCount: 0, chunksArchived: 0 };

    try {
      const oldDocs = await query(`
        SELECT id, title, original_filename, file_path, source_url, file_size, total_chunks, created_at
        FROM knowledge_base_documents
        WHERE doc_type = 'nsou'
          AND created_at < NOW() - INTERVAL ? DAY
        ORDER BY created_at ASC
      `, [days]);

      if (!oldDocs || oldDocs.length === 0) {
        return result;
      }

      logger.info(`📦 [NSOU Archival] Found ${oldDocs.length} NSOU notice(s) older than ${days} days to archive...`);

      for (const doc of oldDocs) {
        try {
          // Detect category from title e.g. [NSOU ADMISSION]
          let category = 'General';
          if (doc.title && doc.title.includes('[NSOU ADMISSION]')) category = 'Admission';
          else if (doc.title && doc.title.includes('[NSOU EXAMINATION]')) category = 'Examination';
          else if (doc.title && doc.title.includes('[NSOU SCHEDULE]')) category = 'Schedule';

          // Fetch chunks with embeddings
          const chunks = await query(`
            SELECT chunk_index, page_number, content, embedding_json, token_count, created_at
            FROM knowledge_base_chunks
            WHERE document_id = ?
            ORDER BY chunk_index ASC
          `, [doc.id]);

          const fullContent = chunks && chunks.length > 0
            ? chunks.map(c => c.content).join('\n\n')
            : (doc.title || '');

          // Insert into nsou_archives
          const archiveRes = await query(`
            INSERT INTO nsou_archives 
              (original_document_id, source_url, title, category, original_filename, file_path, file_size, total_chunks, content, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `, [
            doc.id,
            doc.source_url || doc.file_path,
            doc.title,
            category,
            doc.original_filename,
            doc.file_path,
            doc.file_size || 0,
            chunks.length,
            fullContent,
            doc.created_at
          ]);

          const archiveId = archiveRes.insertId;

          if (archiveId && chunks && chunks.length > 0) {
            for (const chunk of chunks) {
              await query(`
                INSERT INTO nsou_archive_chunks
                  (archive_id, document_title, page_number, chunk_index, content, embedding_json, token_count, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `, [
                archiveId,
                doc.title,
                chunk.page_number || 1,
                chunk.chunk_index || 0,
                chunk.content,
                chunk.embedding_json,
                chunk.token_count || 0,
                chunk.created_at || new Date()
              ]);
              result.chunksArchived++;
            }
          }

          // Delete from knowledge_base_documents (cascades and cleans active knowledge_base_chunks)
          await query('DELETE FROM knowledge_base_documents WHERE id = ?', [doc.id]);
          result.archivedCount++;
        } catch (docErr) {
          logger.error(`[NSOU Archival Error] Failed to archive doc ID ${doc.id}: ${docErr.message}`);
        }
      }

      logger.info(`✓ [NSOU Archival Complete] Archived ${result.archivedCount} notices and ${result.chunksArchived} chunks to nsou_archives.`);
      return result;
    } catch (err) {
      logger.error(`[NSOU Archival Fatal Error]: ${err.message}`);
      result.success = false;
      result.error = err.message;
      return result;
    }
  }

  /**
   * Start Recurring Background Auto-Sync Scheduler for NSOU Notices
   * @param {number} [intervalMs=18000000] - Interval in milliseconds (default: 5 hours = 5 * 60 * 60 * 1000)
   */
  startCron(intervalMs = 5 * 60 * 60 * 1000) {
    if (this.cronInterval) {
      clearInterval(this.cronInterval);
    }

    const hours = (intervalMs / (60 * 60 * 1000)).toFixed(1);
    logger.info(`⏰ [NsouScraper Cron] Initialized auto-sync worker (Interval: ${hours} hrs)`);

    // Run first sync 90 seconds after boot so server starts cleanly without blocking
    setTimeout(() => {
      this.syncLatestNoticesToKnowledgeBase({ limit: 8, category: 'all', shouldBroadcastAlert: true }).catch(err => {
        logger.warn(`[NsouScraper Boot Sync Notice]: ${err.message}`);
      });
    }, 90 * 1000);

    // Schedule recurring interval (every 5 hours)
    this.cronInterval = setInterval(async () => {
      if (this.isSyncing) {
        logger.info(`[NsouScraper Cron] Previous sync still running, skipping this turn.`);
        return;
      }
      this.isSyncing = true;
      try {
        logger.info(`⏰ [NsouScraper Cron] Starting ${hours}-hr scheduled NSOU sync...`);
        const res = await this.syncLatestNoticesToKnowledgeBase({ limit: 8, category: 'all', shouldBroadcastAlert: true });
        logger.info(`✓ [NsouScraper Cron Complete] New Indexed: ${res.newIndexed} | Skipped: ${res.skipped}`);

        // Auto-archive notices older than 60 days
        const archRes = await this.archiveOlderNotices(60);
        if (archRes && archRes.archivedCount > 0) {
          logger.info(`📦 [NsouScraper Cron Archive] Moved ${archRes.archivedCount} older notices to nsou_archives.`);
        }
      } catch (err) {
        logger.warn(`[NsouScraper Cron Error]: ${err.message}`);
      } finally {
        this.isSyncing = false;
      }
    }, intervalMs);
  }

  /**
   * Stop Cron Worker
   */
  stopCron() {
    if (this.cronInterval) {
      clearInterval(this.cronInterval);
      this.cronInterval = null;
      logger.info(`[NsouScraper Cron] Stopped background auto-sync worker.`);
    }
  }
}

module.exports = new NsouScraperService();
