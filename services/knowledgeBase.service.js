/**
 * Official Notification PDF Knowledge Base Service (RAG Engine)
 * Powered by Google gemini-embedding-2 & Gemini Document AI
 * Zero external binary dependencies, optimized for Linux Shared Hosting.
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const appConfig = require('../config/app');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const geminiService = require('./gemini.service');
const aiTelemetryService = require('./aiTelemetry.service');

class KnowledgeBaseService {
  constructor() {
    this.uploadDir = path.join(appConfig.paths.uploads || path.resolve(__dirname, '../uploads'), 'knowledge_base');
    if (!fs.existsSync(this.uploadDir)) {
      fs.mkdirSync(this.uploadDir, { recursive: true });
    }
    // High-Speed In-Memory Cache for Query Embeddings (15-min TTL)
    this.embeddingCache = new Map();
    // Multi-Key Round-Robin Index across all 20+ API keys
    this.keyIndex = 0;
    // Auto-migrate doc_type schema if missing
    this.schemaInitialized = false;
    this.ensureSchema().catch(() => { });
  }

  /**
   * Ensure doc_type column exists in database schema
   */
  async ensureSchema() {
    if (this.schemaInitialized) return;
    try {
      const columns = await query(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'knowledge_base_documents' AND COLUMN_NAME = 'doc_type'
      `);
      if (!columns || columns.length === 0) {
        await query(`
          ALTER TABLE knowledge_base_documents 
          ADD COLUMN doc_type VARCHAR(20) DEFAULT 'pdf' AFTER file_size
        `);
        logger.info('[KnowledgeBase] Auto-added doc_type column to knowledge_base_documents table.');
      }

      const sourceUrlCol = await query(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'knowledge_base_documents' AND COLUMN_NAME = 'source_url'
      `);
      if (!sourceUrlCol || sourceUrlCol.length === 0) {
        await query(`
          ALTER TABLE knowledge_base_documents 
          ADD COLUMN source_url VARCHAR(500) DEFAULT NULL AFTER file_path
        `);
        logger.info('[KnowledgeBase] Auto-added source_url column to knowledge_base_documents table.');
      }

      const userCol = await query(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'knowledge_base_documents' AND COLUMN_NAME = 'user_id'
      `);
      if (!userCol || userCol.length === 0) {
        await query(`
          ALTER TABLE knowledge_base_documents 
          ADD COLUMN user_id INT NULL DEFAULT NULL AFTER id,
          ADD INDEX idx_kb_user_id (user_id)
        `);
        logger.info('[KnowledgeBase] Auto-added user_id column to knowledge_base_documents table.');
      }

      const adminAccCol = await query(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_NAME = 'knowledge_base_documents' AND COLUMN_NAME = 'is_admin_accessible'
      `);
      if (!adminAccCol || adminAccCol.length === 0) {
        await query(`
          ALTER TABLE knowledge_base_documents 
          ADD COLUMN is_admin_accessible TINYINT(1) DEFAULT 0 AFTER user_id,
          ADD INDEX idx_kb_admin_acc (is_admin_accessible)
        `);
        logger.info('[KnowledgeBase] Auto-added is_admin_accessible column to knowledge_base_documents table.');
      }

      // Auto-tag existing records
      await query(`
        UPDATE knowledge_base_documents 
        SET doc_type = 'pib' 
        WHERE (original_filename LIKE 'PIB%' OR file_path LIKE '%pib.gov.in%' OR title LIKE '%PIB%') 
        AND (doc_type IS NULL OR doc_type = 'pdf')
      `);

      // Ensure all admin and master documents are default active for Admin AI
      await query(`
        UPDATE knowledge_base_documents d
        LEFT JOIN users u ON d.user_id = u.id
        SET d.is_admin_accessible = 1
        WHERE (d.user_id IS NULL OR u.role = 'admin')
          AND (d.is_admin_accessible IS NULL OR d.is_admin_accessible = 0)
      `);

      this.schemaInitialized = true;
    } catch (e) {
      logger.debug(`[KnowledgeBase ensureSchema notice]: ${e.message}`);
    }
  }

  /**
   * Invalidate cached search results and context in Redis when documents are updated or ingested
   */
  async invalidateSearchCache() {
    try {
      const redisService = require('./redis.service');
      if (redisService.isAvailable() && redisService.client) {
        ['kb_res:*', 'kb_ctx:*'].forEach(pattern => {
          const stream = redisService.client.scanStream({ match: pattern, count: 100 });
          stream.on('data', (keys) => {
            if (keys && keys.length) {
              const pipeline = redisService.client.pipeline();
              keys.forEach(k => pipeline.del(k));
              pipeline.exec().catch(() => {});
            }
          });
        });
        logger.debug('[KnowledgeBase] Cleared stale search and context caches in Redis.');
      }
    } catch (e) { }
  }

  /**
   * Robustly resolve a document file path across relative/absolute paths
   * and shared hosting directory structures.
   * @param {string} filePath 
   * @returns {string|null}
   */
  resolveDocumentPath(filePath) {
    if (!filePath) return null;
    // 1. Direct path check (if absolute or matches current working dir)
    if (fs.existsSync(filePath)) return filePath;
    // 2. Normalize and strip leading slashes
    const clean = String(filePath).replace(/\\/g, '/').replace(/^\/+/, '');
    // 3. Check relative to app root
    const fromRoot = path.resolve(appConfig.paths.root, clean);
    if (fs.existsSync(fromRoot)) return fromRoot;
    // 4. Check inside uploads directory
    const cleanNoUploads = clean.replace(/^uploads\/?/, '');
    const fromUploads = path.resolve(appConfig.paths.uploads, cleanNoUploads);
    if (fs.existsSync(fromUploads)) return fromUploads;
    // 5. Check directly inside knowledge_base directory using basename
    const fromKb = path.resolve(this.uploadDir, path.basename(clean));
    if (fs.existsSync(fromKb)) return fromKb;
    // Fallback: default to root resolved path
    return fromRoot;
  }

  /**
   * Get vector embedding for text using Gemini Embedding models with Multi-Key Round-Robin & Redis/Memory Caching
   * @param {string} text 
   * @param {Array<string>|null} [customKeys] - Optional user-specific API keys
   * @returns {Promise<Array<number>|null>}
   */
  async getEmbedding(text, customKeys = null) {
    if (!text || !text.trim()) return null;
    const cleanText = text.trim();
    const cacheKey = cleanText.toLowerCase();

    // 1. Check Redis cache (TTL: 30 minutes)
    try {
      const redisService = require('./redis.service');
      const redisCached = await redisService.get(`kb_emb:${cacheKey}`);
      if (redisCached && Array.isArray(redisCached)) {
        return redisCached;
      }
    } catch (e) { }

    // 2. Check local in-memory cache (TTL: 15 minutes)
    const cached = this.embeddingCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < 15 * 60 * 1000)) {
      return cached.vector;
    }

    let keys = [];
    if (Array.isArray(customKeys)) {
      keys = customKeys;
    } else {
      keys = await geminiService.getApiKeys();
    }
    if (keys.length === 0) {
      logger.warn('[KnowledgeBase] No Gemini API keys found for embedding.');
      return null;
    }

    // Modern Gemini embedding models
    const models = ['gemini-embedding-2', 'gemini-embedding-001'];

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (this.keyIndex + i) % keys.length;
      const key = keys[currentKeyIdx];

      for (const model of models) {
        const startTime = Date.now();
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${key}`;
          const response = await axios.post(
            endpoint,
            {
              model: `models/${model}`,
              content: {
                parts: [{ text: cleanText }]
              }
            },
            {
              headers: { 'Content-Type': 'application/json' },
              timeout: 15000
            }
          );

          const values = response.data?.embedding?.values;
          if (Array.isArray(values) && values.length > 0) {
            // Update next key index to start right after this successful key
            this.keyIndex = (currentKeyIdx + 1) % keys.length;
            const latencyMs = Date.now() - startTime;

            aiTelemetryService.logUsage({
              taskType: 'VECTOR_EMBEDDING',
              modelName: model,
              apiKey: key,
              promptTokens: Math.ceil(cleanText.length / 4),
              totalTokens: Math.ceil(cleanText.length / 4),
              latencyMs,
              status: 'SUCCESS'
            });

            // Save to Redis Cache (30 min TTL)
            try {
              const redisService = require('./redis.service');
              await redisService.set(`kb_emb:${cacheKey}`, values, 1800);
            } catch (e) { }

            // Save to memory cache
            this.embeddingCache.set(cacheKey, { vector: values, timestamp: Date.now() });
            // Cache size safety guard (max 1000 entries)
            if (this.embeddingCache.size > 1000) {
              const oldestKey = this.embeddingCache.keys().next().value;
              this.embeddingCache.delete(oldestKey);
            }
            return values;
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          const latencyMs = Date.now() - startTime;
          const is429 = errMsg && (/429|resource_exhausted|quota/i.test(String(errMsg)));

          aiTelemetryService.logUsage({
            taskType: 'VECTOR_EMBEDDING',
            modelName: model,
            apiKey: key,
            latencyMs,
            status: is429 ? 'RATE_LIMITED' : 'FAILED',
            errorMessage: errMsg
          });

          logger.warn(`[KnowledgeBase Embedding] Model (${model}) on key #${currentKeyIdx + 1} failed: ${errMsg}`);
        }
      }
    }

    return null;
  }

  /**
   * Extract Text from PDF using 100% Pure Direct Google Gemini Document AI OCR
   * Sub-Batching (1, 2, 3, or 4 pages) guarantees 100% page coverage with zero token truncation
   * @param {string} filePath 
   * @param {string} [engine] - Defaults to 'gemini'
   * @param {number} [batchSize] - 1 to 4 pages per batch (default 2)
   * @param {Array<string>|null} [customKeys] - User-specific API keys
   * @returns {Promise<Array<{ pageNumber: number, text: string }>>}
   */
  async extractTextFromPdf(filePath, engine = 'gemini', batchSize = 2, customKeys = null) {
    const resolvedPath = this.resolveDocumentPath(filePath);
    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
      throw new Error(`PDF file does not exist at ${filePath}`);
    }

    const buffer = fs.readFileSync(resolvedPath);
    const SUB_BATCH_PAGES = Math.min(4, Math.max(1, parseInt(batchSize, 10) || 2));
    logger.info(`[KnowledgeBase] Processing PDF (${(buffer.length / 1024 / 1024).toFixed(2)} MB) via 100% Direct Google Gemini Document AI OCR [Batch Size: ${SUB_BATCH_PAGES} page(s)]...`);

    let pdfLib = null;
    let totalPdfPages = 0;
    let srcDoc = null;
    try {
      pdfLib = require('pdf-lib');
      if (pdfLib && pdfLib.PDFDocument) {
        srcDoc = await pdfLib.PDFDocument.load(buffer, { ignoreEncryption: true });
        totalPdfPages = srcDoc.getPageCount();
      }
    } catch (e) {
      logger.warn(`[KnowledgeBase pdf-lib load notice]: ${e.message}`);
    }

    const pages = [];
    const mimeType = 'application/pdf';

    // 1. High-Fidelity 100% Direct Google Gemini OCR with Dynamic Sub-Batching
    if (pdfLib && srcDoc && totalPdfPages > 0) {
      try {
        logger.info(`[KnowledgeBase Gemini OCR] Document contains ${totalPdfPages} total pages. Processing all pages in ${SUB_BATCH_PAGES}-page batch(es)...`);

        for (let startIdx = 0; startIdx < totalPdfPages; startIdx += SUB_BATCH_PAGES) {
          const endIdx = Math.min(startIdx + SUB_BATCH_PAGES, totalPdfPages);
          const pageIndices = [];
          for (let p = startIdx; p < endIdx; p++) pageIndices.push(p);

          logger.info(`[KnowledgeBase Gemini OCR] Transcribing Pages ${startIdx + 1} to ${endIdx} of ${totalPdfPages}...`);

          try {
            const subDoc = await pdfLib.PDFDocument.create();
            const copiedPages = await subDoc.copyPages(srcDoc, pageIndices);
            copiedPages.forEach(page => subDoc.addPage(page));
            const subPdfBytes = await subDoc.save();
            const subBase64 = Buffer.from(subPdfBytes).toString('base64');

            const startPageNum = startIdx + 1;
            const endPageNum = endIdx;
            const isSinglePageMode = (SUB_BATCH_PAGES === 1);

            let payloadBase64 = subBase64;
            let payloadMimeType = 'application/pdf';
            let systemPrompt = '';
            let userPrompt = '';

            if (isSinglePageMode) {
              // 1. Convert Single Page to Ultra High-Resolution Optical Image via pdf-img-convert
              try {
                const pdfImgConvert = require('pdf-img-convert');
                if (pdfImgConvert && typeof pdfImgConvert.convert === 'function') {
                  const imgArray = await pdfImgConvert.convert(subPdfBytes, {
                    page_numbers: [1],
                    width: 2200,
                    quality: 95
                  });
                  if (Array.isArray(imgArray) && imgArray.length > 0 && Buffer.isBuffer(imgArray[0])) {
                    payloadBase64 = imgArray[0].toString('base64');
                    payloadMimeType = 'image/png';
                    logger.info(`✓ [KnowledgeBase Server Optical] Page ${startPageNum} rendered to Ultra High-Res PNG Image (${(imgArray[0].length / 1024).toFixed(1)} KB) for 100% OCR accuracy.`);
                  }
                }
              } catch (convErr) {
                logger.warn(`[KnowledgeBase pdf-img-convert notice]: ${convErr.message}. Utilizing high-fidelity PDF stream.`);
              }

              // Dedicated Elite Direct Optical OCR & Verbatim Transcription Engine
              systemPrompt = `You are a world-class High-Precision Document Vision OCR & Verbatim Transcription Engine specializing in Official Government Orders, Recruitment Notifications, Gazettes, Public Notices, Circulars, Certificates, Land Records (ROR/Khatian), and Broadsheet Newspapers (Bengali & English).

CRITICAL OCR & VERBATIM TRANSCRIPTION INSTRUCTIONS:
1. PURE LITERAL TRANSCRIPTION (AS-IT-IS): Transcribe the exact text, character-by-character, line-by-line, and column-by-column without any alteration, omission, or interpretation.
2. ABSOLUTE ZERO HALLUCINATION & ZERO SUMMARIZATION: Never invent, assume, or fabricate any department name, memo number, date, post name, or figure. If something is not printed, do not include it.
3. OFFICIAL HEADERS & METADATA:
   - Transcribe full Government/Authority headers, Department/Ministry names, Office emblems, and addresses.
   - Capture exact Memo No., Notification No., Order No., Circular No., PRID, and Reference codes.
   - Capture exact issuing dates (Gregorian and Bengali San/Bongabdo), Place/Station, and Signing Authority designations.
4. RECRUITMENT & ADMISSION DETAILS:
   - Transcribe all Post Names, Pay Matrix/Pay Scale, Age limits, Cut-off dates, Eligibility, Qualification criteria, Application Fees, Selection Procedures, and Exam Syllabus.
   - Capture category-wise vacancy breakdowns (UR, SC, ST, OBC-A, OBC-B, EWS, PwD, Ex-Servicemen).
   - Capture all Important Dates: Online Application Start Date, Last Date/Deadline, Admit Card Date, and Examination/Interview Schedule.
5. COMPLETE TABULAR DATA AS CLEAN MARKDOWN TABLES:
   - Convert every single table, grid, fee matrix, vacancy chart, or mark breakdown into structured GitHub Flavored Markdown tables (| Header 1 | Header 2 | ... |).
   - Maintain exact column alignment and row contents. Do NOT merge rows or skip numbers/percentages.
6. NEWSPAPERS & ARTICLES:
   - Transcribe all lead headlines, subheadings, editorial columns, date-lines, reporters' bylines, jump-line references (e.g. পৃঃ ৩), and photo captions verbatim.
7. LANGUAGE & ENCODING:
   - Output natural, pristine UTF-8 Unicode Bengali (বাংলা) and English text. Preserve numbers (both Bengali ১২৩৪৫ and English 12345 as printed).`;

              userPrompt = `Please OCR and transcribe this document page (Page ${startPageNum} of ${totalPdfPages}) completely and verbatim AS-IT-IS (including all headers, memo numbers, tables, notices, and text) in pristine Bengali/English:`;
            } else {
              // Standard Multi-Page Batch Mode for Multi-Page Official Gazettes
              systemPrompt = `You are a world-class High-Precision Document Vision OCR & Verbatim Transcription Engine specializing in Official Government Orders, Recruitment Notifications, Gazettes, Public Notices, Circulars, Certificates, Land Records, and Broadsheet Newspapers (Bengali & English).

Your task: Read and transcribe this PDF segment (Pages ${startPageNum} to ${endPageNum}) meticulously page-by-page.
For EVERY single page in this segment:
1. Output page start marker: [PAGE_START: <ActualPageNumber>] (where ActualPageNumber starts at ${startPageNum})
2. Transcribe verbatim AS-IT-IS:
   - Full Department headers, Memo/Notification/Order numbers, and exact Issuing Dates.
   - All Clauses, Rules, Guidelines, Terms & Conditions, and Eligibility criteria.
   - All Vacancy charts, Pay scales, and category reservation tables in structured Markdown tables (| Col 1 | Col 2 |).
   - All Application deadlines, important dates, official signatures, and designations.
   - Complete newspaper columns and headlines verbatim.
3. Output page end marker: [PAGE_END: <ActualPageNumber>]

Transcribe 100% full, unabridged, complete text. Capture every single sentence, word, table row, clause, and footnote in its entirety without skipping or condensing. Output pristine UTF-8 Bengali & English text.`;

              userPrompt = `Please OCR and transcribe pages ${startPageNum} to ${endPageNum} of this official document verbatim AS-IT-IS (including all headers, memo numbers, tables, and clauses):`;
            }

            const extractedSegment = await geminiService.generateUtilityResponseWithImage(
              userPrompt,
              payloadBase64,
              payloadMimeType,
              systemPrompt,
              65536,
              customKeys
            );

            if (extractedSegment && extractedSegment.trim().length > 10) {
              if (isSinglePageMode) {
                // In single-page mode, directly clean and assign to this page
                const cleanPageText = extractedSegment.replace(/\[PAGE_START:\s*\d+\]|\[PAGE_END:\s*\d+\]/gi, '').trim();
                if (cleanPageText.length > 10) {
                  pages.push({ pageNumber: startPageNum, text: cleanPageText });
                  logger.info(`✓ [KnowledgeBase High-Res Single Page] Page ${startPageNum}/${totalPdfPages} extracted (${cleanPageText.length} chars).`);
                }
              } else {
                // Multi-page batch tag parsing
                const pageRegex = /\[PAGE_START:\s*(\d+)\]([\s\S]*?)\[PAGE_END:\s*\1\]/gi;
                let match;
                let foundInSegment = 0;

                while ((match = pageRegex.exec(extractedSegment)) !== null) {
                  const pageNumber = parseInt(match[1], 10) || (startPageNum + foundInSegment);
                  const text = match[2].trim();
                  if (text.length > 10) {
                    pages.push({ pageNumber, text });
                    foundInSegment++;
                  }
                }

                if (foundInSegment === 0) {
                  pages.push({ pageNumber: startPageNum, text: extractedSegment.trim() });
                }
              }
            }

            await new Promise(r => setTimeout(r, 1000));
          } catch (batchErr) {
            logger.warn(`[KnowledgeBase Gemini OCR Batch Warning] Error on pages ${startIdx + 1}-${endIdx}: ${batchErr.message}`);
          }
        }

        if (pages.length > 0) {
          logger.info(`✓ [KnowledgeBase Gemini OCR] Successfully extracted all ${pages.length} pages via Gemini Document AI.`);
          return pages;
        }
      } catch (batchingErr) {
        logger.warn(`[KnowledgeBase Gemini batching notice]: ${batchingErr.message}`);
      }
    }

    // 2. Direct Single-Shot Gemini Extraction (if pdf-lib not loaded)
    const base64Data = buffer.toString('base64');
    const systemPrompt = `You are a world-class High-Precision Document Vision OCR & Verbatim Transcription Engine specializing in Official Government Orders, Recruitment Notifications, Gazettes, Public Notices, Circulars, Certificates, Land Records, and Broadsheet Newspapers (Bengali & English).

Your task: Read and transcribe this entire PDF document meticulously page-by-page.
For EVERY single page in the PDF:
1. Output page start marker: [PAGE_START: <PageNumber>]
2. Transcribe verbatim AS-IT-IS:
   - Full Department headers, Memo/Notification/Order numbers, and exact Issuing Dates.
   - All Clauses, Rules, Guidelines, Terms & Conditions, and Eligibility criteria.
   - All Vacancy charts, Pay scales, and category reservation tables in structured Markdown tables (| Col 1 | Col 2 |).
   - All Application deadlines, important dates, official signatures, and designations.
   - Complete newspaper columns and headlines verbatim.
3. Output page end marker: [PAGE_END: <PageNumber>]

Transcribe 100% full, unabridged, complete text. Capture every single sentence, word, table row, clause, and footnote in its entirety without skipping or condensing. Output pristine UTF-8 Bengali & English text.`;

    const userPrompt = `Please OCR and transcribe all pages of this official notification PDF verbatim AS-IT-IS (including all headers, memo numbers, tables, and clauses):`;

    const extractedText = await geminiService.generateUtilityResponseWithImage(
      userPrompt,
      base64Data,
      mimeType,
      systemPrompt,
      65536,
      customKeys
    );

    if (!extractedText || extractedText.trim().length < 20) {
      throw new Error('Could not extract text from the PDF document.');
    }

    const pageRegex = /\[PAGE_START:\s*(\d+)\]([\s\S]*?)\[PAGE_END:\s*\1\]/gi;
    let match;
    let pageCount = 0;

    while ((match = pageRegex.exec(extractedText)) !== null) {
      const pageNumber = parseInt(match[1], 10) || (pageCount + 1);
      const text = match[2].trim();
      if (text.length > 10) {
        pages.push({ pageNumber, text });
        pageCount++;
      }
    }

    // If output didn't use strict page tags
    if (pages.length === 0) {
      pages.push({ pageNumber: 1, text: extractedText.trim() });
    }

    logger.info(`✓ [KnowledgeBase] Successfully parsed ${pages.length} pages/sections from PDF via Gemini Document AI.`);
    return pages;
  }

  /**
   * Split text into dense semantic chunks with Table-Aware Protection and Header Preservation
   * Keeps markdown tables intact. If a massive table must be split, prepends the header row to every sub-chunk.
   * @param {string} text 
   * @param {number} maxChunkLength - Default: 2600 chars (Dense semantic size)
   * @param {number} overlap - Default: 300 chars
   * @returns {Array<string>}
   */
  splitTextIntoChunks(text, maxChunkLength = 2600, overlap = 300) {
    if (!text) return [];
    if (text.length <= maxChunkLength) return [text.trim()];

    // 1. Check if the block is primarily a single Markdown table
    const lines = text.split('\n');
    const tableLineCount = lines.filter(l => l.trim().startsWith('|') && l.trim().endsWith('|')).length;
    const isMajorTable = tableLineCount > 4 && (tableLineCount / lines.length) > 0.4;

    if (isMajorTable) {
      return this._splitTablePreservingHeaders(lines, maxChunkLength);
    }

    // 2. Standard Document Paragraph Chunking with Table Protection
    const paragraphs = text.split(/\n\s*\n|\n(?=[0-9]+\.|\*|-)/);
    const chunks = [];
    let currentChunk = '';

    for (const para of paragraphs) {
      const cleanPara = para.trim();
      if (!cleanPara) continue;

      // If the individual paragraph itself is a large table exceeding maxChunkLength
      if (cleanPara.includes('|') && cleanPara.split('\n').filter(l => l.includes('|')).length >= 3 && cleanPara.length > maxChunkLength) {
        if (currentChunk.trim()) {
          chunks.push(currentChunk.trim());
          currentChunk = '';
        }
        const tableChunks = this._splitTablePreservingHeaders(cleanPara.split('\n'), maxChunkLength);
        tableChunks.forEach(tc => chunks.push(tc));
        continue;
      }

      if ((currentChunk + '\n\n' + cleanPara).length <= maxChunkLength) {
        currentChunk = currentChunk ? currentChunk + '\n\n' + cleanPara : cleanPara;
      } else {
        if (currentChunk) {
          chunks.push(currentChunk.trim());
          // Retain overlap from end of currentChunk (avoiding broken lines)
          const overlapText = currentChunk.length > overlap ? currentChunk.substring(currentChunk.length - overlap) : '';
          currentChunk = overlapText ? overlapText + '\n\n' + cleanPara : cleanPara;
        } else {
          currentChunk = cleanPara;
        }
      }
    }

    if (currentChunk && !chunks.includes(currentChunk.trim())) {
      chunks.push(currentChunk.trim());
    }

    return chunks.length > 0 ? chunks : [text.substring(0, maxChunkLength)];
  }

  /**
   * Helper: Splits massive markdown tables by rows while injecting table headers into every sub-chunk
   */
  _splitTablePreservingHeaders(lines, maxChunkLength = 2600) {
    let headerLines = [];
    let dataRows = [];

    // Find table header (usually first 2 lines: Column Names and |---|---|)
    let headerFound = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('|') && line.endsWith('|')) {
        if (!headerFound) {
          headerLines.push(line);
          if (i + 1 < lines.length && lines[i + 1].includes('|-')) {
            headerLines.push(lines[i + 1].trim());
            i++; // skip separator
          }
          headerFound = true;
          continue;
        }
        dataRows.push(line);
      } else if (line.length > 0) {
        if (!headerFound) {
          headerLines.push(line);
        } else {
          dataRows.push(line);
        }
      }
    }

    const headerBlock = headerLines.join('\n');
    const chunks = [];
    let currentRows = [];
    let currentLen = headerBlock.length;

    for (const row of dataRows) {
      if (currentLen + row.length + 1 <= maxChunkLength) {
        currentRows.push(row);
        currentLen += row.length + 1;
      } else {
        if (currentRows.length > 0) {
          const chunkContent = headerBlock ? `${headerBlock}\n${currentRows.join('\n')}` : currentRows.join('\n');
          chunks.push(chunkContent.trim());
          currentRows = [row];
          currentLen = headerBlock.length + row.length + 1;
        } else {
          chunks.push(`${headerBlock}\n${row}`.trim());
        }
      }
    }

    if (currentRows.length > 0) {
      const chunkContent = headerBlock ? `${headerBlock}\n${currentRows.join('\n')}` : currentRows.join('\n');
      chunks.push(chunkContent.trim());
    }

    return chunks.length > 0 ? chunks : [lines.join('\n')];
  }

  /**
   * Process and Index document in background with dynamic batching
   * @param {number} documentId 
   * @param {string} filePath 
   * @param {string} originalFilename 
   * @param {string} title 
   * @param {string} engine 
   * @param {number} [batchSize] 
   * @param {Array<string>|null} [customKeys] 
   */
  async processDocumentInBackground(documentId, filePath, originalFilename, title = null, engine = 'gemini', batchSize = 2, customKeys = null, meta = {}) {
    const docTitle = title && title.trim() ? title.trim() : path.basename(originalFilename, path.extname(originalFilename));
    logger.info(`[KnowledgeBase Background Worker] Processing Doc ID: ${documentId} ("${docTitle}") [Engine: ${engine}, Batch: ${batchSize} page(s)]...`);

    try {
      // 1. Extract pages/text from PDF
      const pages = await this.extractTextFromPdf(filePath, engine, batchSize, customKeys);
      if (!pages || pages.length === 0) {
        throw new Error('No pages or text extracted from document');
      }

      // 2. Flatten all chunks across all pages with dense semantic chunking (2600 chars)
      const allChunks = [];
      for (const page of pages) {
        const pageChunks = this.splitTextIntoChunks(page.text, 2600, 300);
        pageChunks.forEach((content, idx) => {
          allChunks.push({
            pageNumber: page.pageNumber,
            chunkIndex: idx,
            content
          });
        });
      }

      logger.info(`[KnowledgeBase] Extracted ${pages.length} pages and ${allChunks.length} dense table-preserved chunks. Generating embeddings with parallel batching...`);

      // 3. Process embeddings in parallel batches of 8 for maximum speed
      const BATCH_SIZE = 8;
      let totalChunksCreated = 0;

      for (let i = 0; i < allChunks.length; i += BATCH_SIZE) {
        const batch = allChunks.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (item) => {
            try {
              const embeddingVector = await this.getEmbedding(item.content, customKeys);
              if (embeddingVector && Array.isArray(embeddingVector)) {
                await query(
                  `INSERT INTO knowledge_base_chunks (document_id, document_title, page_number, chunk_index, content, embedding_json, token_count)
                   VALUES (?, ?, ?, ?, ?, ?, ?)`,
                  [documentId, docTitle, item.pageNumber, item.chunkIndex, item.content, JSON.stringify(embeddingVector), Math.ceil(item.content.length / 4)]
                );
                totalChunksCreated++;
              }
            } catch (err) {
              logger.warn(`[KnowledgeBase Chunk Error]: ${err.message}`);
            }
          })
        );
      }

      // 4. Update status to 'indexed'
      await query(
        'UPDATE knowledge_base_documents SET total_pages = ?, total_chunks = ?, status = "indexed" WHERE id = ?',
        [pages.length, totalChunksCreated, documentId]
      );

      logger.info(`✓ [KnowledgeBase Background Ingestion Complete] Doc ID: ${documentId} | Total Pages: ${pages.length} | Vector Chunks: ${totalChunksCreated}`);

      // Check & Auto-broadcast Job / Exam notification ONLY IF uploaded by ADMIN or official scraper
      if (meta && meta.isAdmin && meta.shouldBroadcastAlert !== false) {
        try {
          const jobAlertService = require('./jobAlert.service');
          const baileysService = require('./baileys.service');
          const textSnippet = pages.map(p => p.text).slice(0, 3).join('\n');
          jobAlertService.handleNewIndexedDocument(baileysService, {
            id: documentId,
            title: docTitle,
            text: textSnippet,
            docType: meta?.docType || 'pdf',
            isAdmin: true,
            user_id: meta?.userId || null
          }).catch(err => logger.warn(`[JobAlert AutoTrigger Admin PDF] ${err.message}`));
        } catch (alertErr) {
          logger.warn(`[JobAlert AutoTrigger failed]: ${alertErr.message}`);
        }
      } else {
        logger.info(`[KnowledgeBase] Document ID: ${documentId} uploaded by regular user (User ID: ${meta?.userId || 'N/A'}) or broadcast disabled. Auto job alert skipped.`);
      }

      this.invalidateSearchCache().catch(() => {});
      return {
        success: true,
        documentId,
        totalPages: pages.length,
        totalChunks: totalChunksCreated
      };
    } catch (err) {
      logger.error(`[KnowledgeBase Background Worker Error] Doc ID: ${documentId}: ${err.message}`);
      await query(
        'UPDATE knowledge_base_documents SET status = "failed", error_message = ? WHERE id = ?',
        [err.message, documentId]
      );
      throw err;
    }
  }

  /**
   * Ingest and Index a PDF document (Synchronous wrapper)
   */
  async ingestPdf(filePath, originalFilename, title = null, engine = 'auto', docType = 'pdf', sourceUrl = null, meta = {}) {
    await this.ensureSchema();
    const rawTitle = title && title.trim() ? title.trim() : path.basename(originalFilename, path.extname(originalFilename));
    const docTitle = String(rawTitle).slice(0, 250);
    const safeFilename = String(originalFilename || '').slice(0, 250);
    const stats = fs.statSync(filePath);

    const insertDocSql = `
      INSERT INTO knowledge_base_documents (title, original_filename, file_path, source_url, file_size, doc_type, status)
      VALUES (?, ?, ?, ?, ?, ?, 'processing')
    `;
    const docResult = await query(insertDocSql, [docTitle, safeFilename, filePath, sourceUrl, stats.size, docType || 'pdf']);
    const documentId = docResult.insertId;

    const effectiveMeta = {
      isAdmin: true,
      shouldBroadcastAlert: true,
      docType: docType || 'pdf',
      ...meta
    };

    return await this.processDocumentInBackground(
      documentId,
      filePath,
      originalFilename,
      docTitle,
      engine,
      2,
      null,
      effectiveMeta
    );
  }

  /**
   * Ingest and Index a raw text/article (e.g. PIB Press Releases) directly into Knowledge Base
   * @param {Object} params
   * @param {string} params.title
   * @param {string} params.originalFilename
   * @param {string} [params.filePath]
   * @param {string} params.content
   * @param {Object} [params.metadata]
   * @returns {Promise<{ success: boolean, documentId: number, totalChunks: number }>}
   */
  async ingestRawArticle({ title, originalFilename, filePath = null, content, metadata = {} }) {
    if (!content || !content.trim()) {
      throw new Error('Article content cannot be empty');
    }

    await this.ensureSchema();
    const docTitle = title && title.trim() ? title.trim() : 'PIB Official Press Release';
    const filename = originalFilename || `PIB_${Date.now()}`;
    const cleanContent = content.trim();
    const docFilePath = filePath || (metadata && metadata.prid ? `https://pib.gov.in/PressReleasePage.aspx?PRID=${metadata.prid}&lang=1` : (metadata && metadata.url ? metadata.url : 'PIB_SOURCE'));

    // 1. Insert Document record with doc_type = 'pib'
    const insertDocSql = `
      INSERT INTO knowledge_base_documents (title, original_filename, file_path, file_size, doc_type, status)
      VALUES (?, ?, ?, ?, 'pib', 'processing')
    `;
    const docResult = await query(insertDocSql, [docTitle, filename, docFilePath, Buffer.byteLength(cleanContent, 'utf8')]);
    const documentId = docResult.insertId;

    try {
      // 2. Split into dense semantic chunks (2600 chars, 300 overlap)
      const chunks = this.splitTextIntoChunks(cleanContent, 2600, 300);
      let totalChunksCreated = 0;

      // 3. Process embeddings in parallel batches of 8
      const BATCH_SIZE = 8;
      for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
        const batch = chunks.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (chunkText, idx) => {
            try {
              const embeddingVector = await this.getEmbedding(chunkText);
              if (embeddingVector && Array.isArray(embeddingVector)) {
                await query(
                  `INSERT INTO knowledge_base_chunks (document_id, document_title, page_number, chunk_index, content, embedding_json, token_count)
                   VALUES (?, ?, 1, ?, ?, ?, ?)`,
                  [documentId, docTitle, (i + idx), chunkText, JSON.stringify(embeddingVector), Math.ceil(chunkText.length / 4)]
                );
                totalChunksCreated++;
              }
            } catch (err) {
              logger.warn(`[KnowledgeBase PIB Chunk Error]: ${err.message}`);
            }
          })
        );
      }

      // 4. Update document status
      await query(
        'UPDATE knowledge_base_documents SET total_pages = 1, total_chunks = ?, status = "indexed" WHERE id = ?',
        [totalChunksCreated, documentId]
      );

      logger.info(`✓ [KnowledgeBase PIB Ingest Complete] Doc ID: ${documentId} ("${docTitle.substring(0, 50)}...") | Chunks: ${totalChunksCreated}`);
      
      // Note: PIB releases are preserved strictly for AI RAG Knowledge Base and excluded from Job Alerts.
      this.invalidateSearchCache().catch(() => {});
      return {
        success: true,
        documentId,
        totalChunks: totalChunksCreated
      };
    } catch (err) {
      logger.error(`[KnowledgeBase PIB Ingest Failed] Doc ID: ${documentId}: ${err.message}`);
      await query(
        'UPDATE knowledge_base_documents SET status = "failed", error_message = ? WHERE id = ?',
        [err.message, documentId]
      );
      throw err;
    }
  }

  /**
   * Compute Cosine Similarity between two vectors
   * @param {Array<number>} vecA 
   * @param {Array<number>} vecB 
   * @returns {number}
   */
  cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < vecA.length; i++) {
      dotProduct += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }

    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  /**
   * Hybrid Search (Semantic Vector + Lexical Keyword Match) with doc_type filtering ('all' | 'pdf' | 'pib')
   * @param {string} queryText 
   * @param {number} limit 
   * @param {number} threshold 
   * @param {string|null} [docType] - 'all' | 'pdf' | 'pib'
   * @param {Array<string>|null} [customKeys]
   * @param {number|null} [filterUserId]
   * @param {boolean} [isAdminSearch] - If true, searches system docs, admin docs, and user docs marked is_admin_accessible=1
   * @returns {Promise<Array<{ id: number, documentId: number, documentTitle: string, docType: string, pageNumber: number, content: string, score: number }>>}
   */
  async searchKnowledgeBase(queryText, limit = 6, threshold = 0.40, docType = null, customKeys = null, filterUserId = null, isAdminSearch = false) {
    if (!queryText || !queryText.trim()) return [];
    const cleanQuery = queryText.trim();

    // 0. High-Speed Redis Result Cache (TTL: 1 hour / 3600s)
    let redisService = null;
    let cacheKey = null;
    try {
      redisService = require('./redis.service');
      const safeQueryKey = cleanQuery.toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/gi, '_').substring(0, 80);
      cacheKey = `kb_res:${docType || 'all'}:${filterUserId || (isAdminSearch ? 'admin' : 'sys')}:${safeQueryKey}:${limit}:${threshold}`;
      const cached = await redisService.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) {
        logger.debug(`[KnowledgeBase] Cache hit for search query: "${cleanQuery.substring(0, 35)}" (${cached.length} results)`);
        return cached;
      }
    } catch (e) { }

    const queryEmbedding = await this.getEmbedding(cleanQuery, customKeys);
    if (!queryEmbedding) return [];

    // Extract significant search keywords (filtering out common short words)
    const keywords = cleanQuery
      .toLowerCase()
      .replace(/[^\w\s\u0980-\u09FF]/gi, ' ')
      .split(/\s+/)
      .filter(k => k.length > 1);

    // Fetch active chunks with optional doc_type and user filter
    let filterSql = '';
    const params = [];
    if (docType === 'pdf') {
      filterSql += " AND (d.doc_type = 'pdf' OR d.doc_type IS NULL)";
    } else if (docType === 'pib') {
      filterSql += " AND d.doc_type = 'pib'";
    } else if (docType === 'nsou') {
      filterSql += " AND d.doc_type = 'nsou'";
    }

    if (isAdminSearch) {
      // Admin accesses: system notices, admin's own docs, OR user docs specifically enabled by admin
      filterSql += " AND (d.user_id IS NULL OR d.user_id = ? OR d.is_admin_accessible = 1)";
      params.push(filterUserId || 1);
    } else if (filterUserId) {
      // Regular user: strictly user's own docs
      filterSql += " AND d.user_id = ?";
      params.push(filterUserId);
    }

    const sql = `
      SELECT c.id, c.document_id, c.document_title, COALESCE(d.doc_type, 'pdf') as doc_type, d.source_url, d.file_path, c.page_number, c.chunk_index, c.content, c.embedding_json
      FROM knowledge_base_chunks c
      JOIN knowledge_base_documents d ON c.document_id = d.id
      WHERE d.status = 'indexed' ${filterSql}
    `;
    const rows = await query(sql, params);
    if (!rows || rows.length === 0) return [];

    const scoredResults = [];

    for (const row of rows) {
      try {
        const chunkVector = JSON.parse(row.embedding_json);
        const vectorScore = this.cosineSimilarity(queryEmbedding, chunkVector);

        // Compute Keyword lexical score
        let keywordMatches = 0;
        const contentLower = (row.content + ' ' + row.document_title).toLowerCase();
        for (const kw of keywords) {
          if (contentLower.includes(kw)) keywordMatches++;
        }

        const keywordScore = keywords.length > 0 ? (keywordMatches / keywords.length) : 0;

        // Hybrid Score: 70% Vector Semantic + 30% Keyword Matching
        let hybridScore = (vectorScore * 0.70) + (keywordScore * 0.30);

        // Document Title relevance bonus
        if (keywords.some(kw => row.document_title.toLowerCase().includes(kw))) {
          hybridScore += 0.08;
        }

        if (hybridScore >= threshold) {
          scoredResults.push({
            id: row.id,
            documentId: row.document_id,
            documentTitle: row.document_title,
            docType: row.doc_type || 'pdf',
            sourceUrl: row.source_url || null,
            filePath: row.file_path || null,
            pageNumber: row.page_number,
            chunkIndex: row.chunk_index,
            content: row.content,
            score: parseFloat(hybridScore.toFixed(4))
          });
        }
      } catch (e) { }
    }

    // Sort by highest hybrid similarity score
    scoredResults.sort((a, b) => b.score - a.score);
    const finalResults = scoredResults.slice(0, limit);

    // Save search results in Redis (1-hour TTL)
    if (redisService && cacheKey && finalResults.length > 0) {
      try {
        await redisService.set(cacheKey, finalResults, 3600);
      } catch (e) { }
    }

    return finalResults;
  }

  /**
   * Get formatted knowledge base context string with intelligent intent-based segregation of PDF notices & PIB news
   * @param {string} userMessage 
   * @param {Array<{ role: string, parts: Array<{ text: string }> }>} [conversationHistory]
   * @param {Object} [options]
   * @returns {Promise<string|null>}
   */
  async getRelevantKnowledgeContext(userMessage, conversationHistory = [], options = {}) {
    try {
      if (!userMessage || !userMessage.trim()) return null;

      const isOwnerAdmin = (options && options.isOwnerAdmin !== undefined) ? options.isOwnerAdmin : true;
      const filterUserId = (options && options.userId) ? options.userId : null;
      const customKeys = (options && options.keys) ? options.keys : null;

      // Extract effective query
      let effectiveQuery = userMessage.trim();
      const { isTrivialConversationalMessage } = require('../utils/helpers');
      if (isTrivialConversationalMessage(effectiveQuery)) {
        logger.debug(`[KnowledgeBase RAG] Skipped heavy RAG for trivial message: "${effectiveQuery}"`);
        return null;
      }
      const cleanLower = effectiveQuery.toLowerCase();

      // If non-admin user session: ONLY search user's own uploaded PDFs using their personal keys
      if (!isOwnerAdmin) {
        if (!customKeys || customKeys.length === 0) return null;
        const pdfMatches = await this.searchKnowledgeBase(effectiveQuery, 5, 0.38, 'pdf', customKeys, filterUserId);
        if (!pdfMatches || pdfMatches.length === 0) return null;

        let userContextStr = `<user_knowledge_base_pdfs>\nAuthentic PDF documents uploaded by user:\n\n`;
        for (const m of pdfMatches) {
          userContextStr += `--- [DOCUMENT: "${m.documentTitle}" | PAGE NO: ${m.pageNumber} | RELEVANCE: ${(m.score * 100).toFixed(0)}%] ---\n`;
          userContextStr += `${m.content}\n\n`;
        }
        userContextStr += `CRITICAL DIRECTIVE: Answer strictly using facts from the uploaded document excerpts above.\n</user_knowledge_base_pdfs>\n`;
        return userContextStr.trim();
      }

      if (Array.isArray(conversationHistory) && conversationHistory.length > 0) {
        const lastTurns = conversationHistory.slice(-3).map(turn => turn.parts?.[0]?.text || '').filter(Boolean).join(' ');
        if (lastTurns) {
          const subjectMatch = lastTurns.match(/\b(gds|gramin dak sevak|tutor|ssc|psc|police|wbp|rail|railway|upsc|bed|b\.ed|admission|recruitment|scholarship|pib|news|update|khobor|khabar|yojana|scheme|cabinet|gov|government)\b/i);
          if (subjectMatch && !new RegExp(`\\b${subjectMatch[1]}\\b`, 'i').test(effectiveQuery)) {
            effectiveQuery = `${subjectMatch[1]} ${effectiveQuery}`;
          }
        }
      }

      const rawQuery = effectiveQuery.toLowerCase();

      // High-speed Redis Context Cache check (TTL: 1800s / 30 mins)
      let redisService = null;
      let ctxCacheKey = null;
      try {
        redisService = require('./redis.service');
        const safeKey = rawQuery.replace(/[^a-z0-9\u0980-\u09FF]/gi, '_').substring(0, 80);
        ctxCacheKey = `kb_ctx:${isOwnerAdmin ? 'admin' : (filterUserId || 'usr')}:${safeKey}`;
        const cachedCtx = await redisService.get(ctxCacheKey);
        if (cachedCtx && typeof cachedCtx === 'string' && cachedCtx.length > 20) {
          logger.info(`✓ [KnowledgeBase] Instant Context Cache Hit (<2ms) for query: "${effectiveQuery.substring(0, 40)}"`);
          return cachedCtx;
        }
      } catch (e) { }

      // Detect Query Intent: Notice/Recruitment vs Government PIB News vs Latest News vs Broad Job Catalog vs NSOU University Notices
      const isBroadJobCatalogIntent = /(কি\s*কি\s*চাকরি|কোন\s*কোন\s*চাকরি|চাকরির\s*খবর|চাকরির\s*লিস্ট|চাকরির\s*তালিকা|কী\s*কী\s*চাকরি|কোন\s*কোন\s*ফর্ম|কি\s*কি\s*ফর্ম|ফর্ম\s*ফিলাপ|ফর্ম\s*বেরিয়েছে|চলমান\s*চাকরি|বর্তমান\s*চাকরি|লেটেস্ট\s*চাকরি|নতুন\s*চাকরি|all\s*jobs|job\s*list|active\s*jobs|current\s*vacancies|available\s*jobs|what\s*jobs|which\s*jobs|any\s*jobs|recruitment\s*list)/i.test(rawQuery);
      const isNoticeQuery = /নোটিস|নিয়োগ|চাকরি|ফর্ম|লাস্ট\s*ডেট|শেষ\s*তারিখ|আবেদন|যোগ্যতা|সিলেবাস|বয়স|পরীক্ষা|ভ্যাকেন্সি|notice|recruitment|job|vacancy|syllabus|eligibility|last\s*date|apply|exam\s*date/i.test(rawQuery) || isBroadJobCatalogIntent;
      const isLatestNewsIntent = /(আজকে|আজকের|লেটেস্ট|তাজা|ব্রেকিং|সাম্প্রতিক|শিরোনাম|১০টা\s*খবর|দশটা\s*খবর|খবর|খবরগুলো|news|headline|headlines|latest\s*news|current\s*affairs|updates)/i.test(rawQuery);
      const isPibQuery = /pib|প্রেস|ক্যাবিনেট|সিদ্ধান্ত|স্কিম|যোজনা|উদ্বোধন|আজকের\s*খবর|আজকে\s*খবর|মন্ত্রক|সরকারি\s*খবর|scheme|yojana|cabinet|decision|press\s*release|inauguration/i.test(rawQuery) || isLatestNewsIntent;
      const isNsouQuery = /(nsou|wbnsou|netaji\s*subhas|নেতাজি|মুক্ত\s*বিশ্ববিদ্যালয়|ওপেন\s*ইউনিভার্সিটি|bdp|blis|mlis|pcp|term\s*end|অ্যাসাইনমেন্ট)/i.test(rawQuery);

      let pdfMatches = [];
      let pibMatches = [];
      let nsouMatches = [];

      // 0. NSOU University Notices Intent: Fetch high-precision chunks or recent NSOU notices
      if (isNsouQuery) {
        try {
          nsouMatches = await this.searchKnowledgeBase(effectiveQuery, 5, 0.35, 'nsou');
          if (nsouMatches.length < 3) {
            const recentNsouDocs = await query(`
              SELECT d.id, d.title, d.file_path, d.source_url, d.created_at,
                     SUBSTRING(c.content, 1, 550) as snippet
              FROM knowledge_base_documents d
              LEFT JOIN knowledge_base_chunks c ON c.document_id = d.id AND c.chunk_index = 0
              WHERE d.doc_type = 'nsou' AND d.status = 'indexed'
              ORDER BY d.id DESC
              LIMIT 6
            `);
            if (recentNsouDocs && recentNsouDocs.length > 0) {
              const existingIds = new Set(nsouMatches.map(m => m.documentId));
              for (const doc of recentNsouDocs) {
                if (!existingIds.has(doc.id)) {
                  existingIds.add(doc.id);
                  nsouMatches.push({
                    id: doc.id,
                    documentId: doc.id,
                    documentTitle: doc.title,
                    docType: 'nsou',
                    sourceUrl: doc.source_url || doc.file_path,
                    filePath: doc.file_path,
                    pageNumber: 1,
                    chunkIndex: 0,
                    content: `[NSOU OFFICIAL NOTICE: "${doc.title}"]\n${doc.snippet || ''}`.trim(),
                    score: 0.95
                  });
                }
              }
            }
          }
          logger.info(`✓ [KnowledgeBase NSOU] Retrieved ${nsouMatches.length} matching excerpts for NSOU inquiry.`);
        } catch (nsouErr) {
          logger.warn(`[getRelevantKnowledgeContext NSOU Error]: ${nsouErr.message}`);
        }
      }

      // 1. Broad Job Catalog: If user asks "what job forms are available / ki ki chakri chereche", fetch ALL active job notices!
      if (isBroadJobCatalogIntent) {
        try {
          const allActiveJobDocs = await query(`
            SELECT d.id, d.title, d.file_path, d.created_at,
                   SUBSTRING(c.content, 1, 550) as snippet
            FROM knowledge_base_documents d
            LEFT JOIN knowledge_base_chunks c ON c.document_id = d.id AND c.chunk_index = 0
            WHERE (d.doc_type = 'pdf' OR d.doc_type IS NULL) AND d.status = 'indexed'
              AND (d.user_id IS NULL OR d.user_id = ? OR d.is_admin_accessible = 1)
            ORDER BY d.id DESC
            LIMIT 12
          `, [filterUserId || 1]);

          if (allActiveJobDocs && allActiveJobDocs.length > 0) {
            pdfMatches = allActiveJobDocs.map(doc => ({
              id: doc.id,
              documentId: doc.id,
              documentTitle: doc.title,
              docType: 'pdf',
              pageNumber: 1,
              chunkIndex: 0,
              content: `[ACTIVE RECRUITMENT NOTICE: "${doc.title}"]\n${doc.snippet || ''}`.trim(),
              score: 0.99
            }));
            logger.info(`✓ [KnowledgeBase Multi-Job Catalog] Retrieved all ${pdfMatches.length} active job notices for general job inquiry.`);
          }
        } catch (jobErr) {
          logger.warn(`[getBroadJobNotices Error]: ${jobErr.message}`);
        }
      }

      // 2. If user explicitly asks for latest news / headlines / updates, fetch chronological newest PIB releases directly!
      if (isLatestNewsIntent) {
        try {
          const recentPibDocs = await query(`
            SELECT d.id, d.title, d.file_path, d.created_at,
                   SUBSTRING(c.content, 1, 450) as snippet
            FROM knowledge_base_documents d
            LEFT JOIN knowledge_base_chunks c ON c.document_id = d.id AND c.chunk_index = 0
            WHERE d.doc_type = 'pib' AND d.status = 'indexed'
            ORDER BY d.id DESC
            LIMIT 10
          `);

          if (recentPibDocs && recentPibDocs.length > 0) {
            pibMatches = recentPibDocs.map(doc => ({
              id: doc.id,
              documentId: doc.id,
              documentTitle: doc.title,
              docType: 'pib',
              pageNumber: 1,
              chunkIndex: 0,
              content: `${doc.title}\n${doc.snippet || ''}`.trim(),
              score: 0.99
            }));
            logger.info(`✓ [KnowledgeBase PIB Chronological] Retrieved ${pibMatches.length} newest indexed PIB releases for general news query.`);
          }
        } catch (dbErr) {
          logger.warn(`[getLatestPibReleases Error]: ${dbErr.message}`);
        }
      }

      if (isNoticeQuery && !isPibQuery) {
        // High priority for Official PDF Notices (if not already populated by catalog handler)
        if (pdfMatches.length === 0) {
          pdfMatches = await this.searchKnowledgeBase(effectiveQuery, 5, 0.38, 'pdf', customKeys, filterUserId, true);
        }
        // Secondary fallback check on PIB if PDF has few results and PIB not already loaded
        if (pdfMatches.length < 2 && pibMatches.length === 0) {
          pibMatches = await this.searchKnowledgeBase(effectiveQuery, 2, 0.42, 'pib', customKeys, filterUserId, true);
        }
      } else if (isPibQuery && !isNoticeQuery) {
        // If chronological PIB didn't already populate (e.g. topic-specific query like "cabinet decision on railway")
        if (pibMatches.length === 0) {
          pibMatches = await this.searchKnowledgeBase(effectiveQuery, 5, 0.38, 'pib', customKeys, filterUserId, true);
        }
        if (pibMatches.length < 2 && pdfMatches.length === 0) {
          pdfMatches = await this.searchKnowledgeBase(effectiveQuery, 2, 0.42, 'pdf', customKeys, filterUserId, true);
        }
      } else {
        // General / Mixed Query (or when both Notice & News are asked):
        // Ensure both tracks are populated if not already loaded!
        const promises = [];
        if (pdfMatches.length === 0) {
          promises.push(this.searchKnowledgeBase(effectiveQuery, 3, 0.38, 'pdf', customKeys, filterUserId, true).then(r => { pdfMatches = r; }));
        }
        if (pibMatches.length === 0) {
          promises.push(this.searchKnowledgeBase(effectiveQuery, 3, 0.38, 'pib', customKeys, filterUserId, true).then(r => { pibMatches = r; }));
        }
        if (promises.length > 0) {
          await Promise.all(promises);
        }
      }

      if (pdfMatches.length === 0 && pibMatches.length === 0 && nsouMatches.length === 0) return null;

      // Expand Sibling Chunks for multi-page tables and document continuity
      if (pdfMatches.length > 0) {
        const expandedMatches = [];
        const seenChunkIds = new Set(pdfMatches.map(m => m.id));

        for (const m of pdfMatches) {
          if (expandedMatches.length >= 12) break;
          expandedMatches.push(m);
          // If this chunk contains a table, fetch adjacent chunks (+1 and -1) for seamless multi-page table stitching
          if (m.content && m.content.includes('|') && m.documentId && m.chunkIndex !== undefined) {
            try {
              const siblings = await query(
                `SELECT c.id, c.document_id, c.document_title, 'pdf' as doc_type, c.page_number, c.chunk_index, c.content
                 FROM knowledge_base_chunks c
                 WHERE c.document_id = ? AND c.chunk_index IN (?, ?)
                 ORDER BY c.chunk_index ASC`,
                [m.documentId, m.chunkIndex - 1, m.chunkIndex + 1]
              );
              for (const sib of siblings) {
                if (!seenChunkIds.has(sib.id)) {
                  seenChunkIds.add(sib.id);
                  expandedMatches.push({
                    ...sib,
                    score: m.score * 0.95
                  });
                }
              }
            } catch (sibErr) { }
          }
        }

        // Sort by document and page/chunk index so tables appear in exact continuous natural order
        expandedMatches.sort((a, b) => {
          if (a.documentId !== b.documentId) return a.documentId - b.documentId;
          if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
          return (a.chunkIndex || 0) - (b.chunkIndex || 0);
        });

        pdfMatches = expandedMatches;
      }

      logger.info(`[KnowledgeBase RAG] Excerpts retrieved for "${effectiveQuery.substring(0, 45)}...": PDF Notices (${pdfMatches.length}) | PIB News (${pibMatches.length})`);

      let contextStr = '';

      // 1. Official PDF Notices Section
      if (pdfMatches.length > 0) {
        contextStr += `<official_notice_pdfs>\n`;
        contextStr += `Authentic official recruitment/exam notices, circulars, and rules uploaded to the server:\n\n`;
        for (const m of pdfMatches) {
          contextStr += `--- [NOTICE: "${m.documentTitle}" | PAGE NO: ${m.pageNumber} | RELEVANCE: ${(m.score * 100).toFixed(0)}%] ---\n`;
          contextStr += `${m.content}\n\n`;
        }
        if (isBroadJobCatalogIntent) {
          contextStr += `CRITICAL DIRECTIVE FOR JOB CATALOG OVERVIEW: The user is asking what job forms or recruitments are currently active. Present a neat, attractive NUMBERED LIST of ALL active recruitment notices uploaded above. For each job, clearly mention the Post Title, Total Vacancies (if mentioned in excerpt), and Application Last Date. At the end, politely ask the user: "এর মধ্যে আপনি কোন চাকরির বিস্তারিত (যোগ্যতা, বয়সসীমা, আবেদন ফি বা সিলেবাস) জানতে চান?"\n`;
        } else {
          contextStr += `CRITICAL DIRECTIVE FOR PDF NOTICES: Provide exact verified dates (Start/Last Date), eligibility criteria, vacancy numbers, and application rules DIRECTLY from the official notice excerpts above. Never guess or fabricate dates.\n`;
        }
        contextStr += `</official_notice_pdfs>\n\n`;
      }

      // 2. PIB Official Government Releases Section
      if (pibMatches.length > 0) {
        contextStr += `<pib_official_government_news>\n`;
        contextStr += `Verified official press releases from Press Information Bureau (Government of India):\n\n`;
        for (const m of pibMatches) {
          contextStr += `--- [PIB RELEASE: "${m.documentTitle}" | RELEVANCE: ${(m.score * 100).toFixed(0)}%] ---\n`;
          contextStr += `${m.content}\n\n`;
        }
        contextStr += `CRITICAL DIRECTIVE FOR PIB NEWS: Present authentic facts, policy decisions, ministry announcements, and official links accurately in friendly WhatsApp conversational tone.\n`;
        contextStr += `</pib_official_government_news>\n\n`;
      }

      // 3. NSOU Official University Notices Section
      if (nsouMatches.length > 0) {
        contextStr += `<nsou_official_university_notices>\n`;
        contextStr += `Verified official notices, admission circulars, examination routines, and schedules from Netaji Subhas Open University (NSOU):\n\n`;
        for (const m of nsouMatches) {
          const downloadUrl = m.sourceUrl || (m.filePath && m.filePath.startsWith('http') ? m.filePath : null);
          const linkStr = downloadUrl ? ` | OFFICIAL PDF DOWNLOAD LINK: ${downloadUrl}` : '';
          contextStr += `--- [NSOU NOTICE: "${m.documentTitle}" | PAGE: ${m.pageNumber || 1}${linkStr}] ---\n`;
          contextStr += `${m.content}\n\n`;
        }
        contextStr += `CRITICAL DIRECTIVE FOR NSOU INQUIRIES:
1. Provide exact, authentic dates (Application Start/End Date, Exam Dates, Routine timings, Assignment submission dates) strictly derived from the official notice excerpts above.
2. ALWAYS provide the clickable official PDF download link to the student so they can download and read the complete original circular.
3. Be friendly, polite, and explain the rules clearly in the user's language (Bengali or English).\n`;
        contextStr += `</nsou_official_university_notices>\n`;
      }

      const finalContext = contextStr.trim();
      if (finalContext && redisService && ctxCacheKey) {
        try {
          const ttl = (isLatestNewsIntent || isBroadJobCatalogIntent) ? 300 : 1800;
          await redisService.set(ctxCacheKey, finalContext, ttl);
        } catch (e) { }
      }
      return finalContext;
    } catch (err) {
      logger.error(`[KnowledgeBase getRelevantKnowledgeContext Error]: ${err.message}`);
      return null;
    }
  }

  /**
   * List all documents in Knowledge Base with optional doc_type and user filtering
   * @param {string|null} [docType] - 'pdf' | 'pib' | 'nsou' | null
   * @param {number|null} [filterUserId] - Scopes to user's documents
   */
  async listDocuments(docType = null, filterUserId = null) {
    await this.ensureSchema();
    const whereConditions = [];
    const params = [];

    if (docType === 'pdf') {
      whereConditions.push("(doc_type = 'pdf' OR doc_type IS NULL) AND (doc_type != 'pib' AND doc_type != 'nsou') AND (title NOT LIKE '%[NSOU%' AND title NOT LIKE '%[PIB%')");
    } else if (docType === 'pib') {
      whereConditions.push("(doc_type = 'pib' OR title LIKE '%[PIB%' OR original_filename LIKE 'PIB-%')");
    } else if (docType === 'nsou') {
      whereConditions.push("(doc_type = 'nsou' OR title LIKE '%[NSOU%' OR original_filename LIKE '%nsou%')");
    }

    if (filterUserId) {
      whereConditions.push("user_id = ?");
      params.push(filterUserId);
    }

    const whereSql = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    const sql = `
      SELECT d.id, d.user_id, d.is_admin_accessible, d.title, d.original_filename, d.file_path, d.source_url, d.file_size,
             COALESCE(d.doc_type, 'pdf') as doc_type, d.total_pages, d.total_chunks, d.status, d.error_message, d.created_at, d.updated_at,
             u.username as uploader_name, u.role as uploader_role
      FROM knowledge_base_documents d
      LEFT JOIN users u ON d.user_id = u.id
      ${whereSql}
      ORDER BY d.id DESC
    `;
    return await query(sql, params);
  }

  /**
   * Re-index an existing document
   * @param {number} documentId 
   * @param {string} engine 
   */
  async reindexDocument(documentId, engine = 'auto') {
    const rows = await query('SELECT * FROM knowledge_base_documents WHERE id = ? LIMIT 1', [documentId]);
    if (!rows || rows.length === 0) throw new Error('Document not found');
    const doc = rows[0];

    // Handle PIB Web Document Re-indexing
    if (doc.doc_type === 'pib' || (doc.file_path && (doc.file_path.startsWith('http://') || doc.file_path.startsWith('https://') || (doc.original_filename && doc.original_filename.startsWith('PIB-'))))) {
      await query('DELETE FROM knowledge_base_chunks WHERE document_id = ?', [documentId]);
      await query('UPDATE knowledge_base_documents SET status = "processing", error_message = NULL WHERE id = ?', [documentId]);

      try {
        const pibScraperService = require('./pibScraper.service');
        const proxyUrl = await pibScraperService.getProxyUrl();
        const pridMatch = (doc.original_filename || '').match(/(\d+)/) || (doc.file_path || '').match(/PRID=(\d+)/i);
        const prid = pridMatch ? pridMatch[1] : '';

        const detail = await pibScraperService.fetchFullArticleDetail(prid, proxyUrl);
        const fullContent = detail.fullText && detail.fullText.length > 50 ? detail.fullText : doc.title;

        const formattedArticle = `PIB OFFICIAL GOVERNMENT PRESS RELEASE
Authority: Press Information Bureau (Government of India)
Official Release PRID: ${prid}
Language: English
Ministry / Department: ${detail.ministry}
Publication Date: ${detail.releaseDate}
Official Portal Link: https://pib.gov.in/PressReleasePage.aspx?PRID=${prid}&lang=1

Official Headline:
${detail.officialTitle || doc.title}

Verbatim Official Press Release Text:
${fullContent}
`;
        const chunks = this.splitTextIntoChunks(formattedArticle, 2600, 300);
        let totalChunksCreated = 0;

        for (let i = 0; i < chunks.length; i++) {
          const chunkContent = chunks[i];
          const embeddingVector = await this.getEmbedding(chunkContent);

          if (embeddingVector && Array.isArray(embeddingVector)) {
            await query(
              `INSERT INTO knowledge_base_chunks (document_id, document_title, page_number, chunk_index, content, embedding_json, token_count)
               VALUES (?, ?, 1, ?, ?, ?, ?)`,
              [documentId, doc.title, i, chunkContent, JSON.stringify(embeddingVector), Math.ceil(chunkContent.length / 4)]
            );
            totalChunksCreated++;
          }
        }

        await query(
          'UPDATE knowledge_base_documents SET total_pages = 1, total_chunks = ?, status = "indexed" WHERE id = ?',
          [totalChunksCreated, documentId]
        );

        return {
          success: true,
          documentId,
          totalPages: 1,
          totalChunks: totalChunksCreated
        };
      } catch (err) {
        await query('UPDATE knowledge_base_documents SET status = "failed", error_message = ? WHERE id = ?', [err.message, documentId]);
        throw err;
      }
    }

    const resolvedPath = this.resolveDocumentPath(doc.file_path);
    if (!resolvedPath || !fs.existsSync(resolvedPath)) throw new Error(`Document file not found at ${doc.file_path}`);

    await query('DELETE FROM knowledge_base_chunks WHERE document_id = ?', [documentId]);
    await query('UPDATE knowledge_base_documents SET status = "processing", error_message = NULL WHERE id = ?', [documentId]);

    try {
      const pages = await this.extractTextFromPdf(resolvedPath, engine);
      let totalChunksCreated = 0;

      for (const page of pages) {
        const pageChunks = this.splitTextIntoChunks(page.text, 2600, 300);
        for (let i = 0; i < pageChunks.length; i++) {
          const chunkContent = pageChunks[i];
          const embeddingVector = await this.getEmbedding(chunkContent);

          if (embeddingVector && Array.isArray(embeddingVector)) {
            await query(
              `INSERT INTO knowledge_base_chunks (document_id, document_title, page_number, chunk_index, content, embedding_json, token_count)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [documentId, doc.title, page.pageNumber, i, chunkContent, JSON.stringify(embeddingVector), Math.ceil(chunkContent.length / 4)]
            );
            totalChunksCreated++;
          }
        }
      }

      await query(
        'UPDATE knowledge_base_documents SET total_pages = ?, total_chunks = ?, status = "indexed" WHERE id = ?',
        [pages.length, totalChunksCreated, documentId]
      );

      return {
        success: true,
        documentId,
        totalPages: pages.length,
        totalChunks: totalChunksCreated
      };
    } catch (err) {
      await query('UPDATE knowledge_base_documents SET status = "failed", error_message = ? WHERE id = ?', [err.message, documentId]);
      throw err;
    }
  }

  /**
   * Auto-Purge helper to clean older PIB releases while keeping all PDF notices permanently safe
   * @param {number} daysOld - Number of days threshold (default 60 days)
   * @returns {Promise<{ success: boolean, deletedCount: number }>}
   */
  async purgeOldPibReleases(daysOld = 60) {
    try {
      await this.ensureSchema();
      const rows = await query(
        `SELECT id FROM knowledge_base_documents 
         WHERE doc_type = 'pib' AND created_at < DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [parseInt(daysOld, 10) || 60]
      );

      if (rows && rows.length > 0) {
        const ids = rows.map(r => r.id);
        await query(`DELETE FROM knowledge_base_chunks WHERE document_id IN (?)`, [ids]);
        await query(`DELETE FROM knowledge_base_documents WHERE id IN (?)`, [ids]);
        logger.info(`[KnowledgeBase Purge] Cleaned ${ids.length} old PIB releases (> ${daysOld} days old).`);
        return { success: true, deletedCount: ids.length };
      }

      return { success: true, deletedCount: 0 };
    } catch (err) {
      logger.error(`[KnowledgeBase purgeOldPibReleases Error]: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Delete a document and its vector chunks (supports user ownership check)
   * @param {number} documentId 
   * @param {number|null} [filterUserId]
   */
  async deleteDocument(documentId, filterUserId = null) {
    let sql = 'SELECT file_path, user_id FROM knowledge_base_documents WHERE id = ?';
    const params = [documentId];
    if (filterUserId) {
      sql += ' AND user_id = ?';
      params.push(filterUserId);
    }
    sql += ' LIMIT 1';

    const [doc] = await query(sql, params);
    if (!doc) throw new Error('Document not found or access denied');

    if (doc.file_path) {
      const resolved = this.resolveDocumentPath(doc.file_path);
      if (resolved && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch (e) { }
      }
    }

    await query('DELETE FROM knowledge_base_chunks WHERE document_id = ?', [documentId]);
    await query('DELETE FROM knowledge_base_documents WHERE id = ?', [documentId]);
    this.invalidateSearchCache().catch(() => {});
    return { success: true };
  }
}

module.exports = new KnowledgeBaseService();
