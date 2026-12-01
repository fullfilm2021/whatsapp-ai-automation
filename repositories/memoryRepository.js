/**
 * Memory Repository Layer
 * Database abstraction for chat_memory and user_summaries tables with Multi-Session Isolation
 */

const fs = require('fs');
const path = require('path');
const appConfig = require('../config/app');
const { query } = require('../config/database');
const { normalizePhoneNumber, getKolkataDateTime } = require('../utils/helpers');
const logger = require('../utils/logger');

class MemoryRepository {
  constructor() {
    this.inFlightLocks = new Map();
  }

  /**
   * Save a single message turn (user or model) into chat_memory with rich metadata
   * @param {string} sessionId 
   * @param {string} rawNumber 
   * @param {'user'|'model'} role 
   * @param {string} message 
   * @param {object} [metadata]
   */
  async saveMessage(sessionId, rawNumber, role, message, metadata = {}) {
    const messageId = metadata.message_id || metadata.messageId || null;
    const lockKey = (sessionId && messageId) ? `${sessionId}_${messageId}` : null;
    let resolveLock;

    try {
      if (lockKey && this.inFlightLocks.has(lockKey)) {
        try {
          await this.inFlightLocks.get(lockKey);
          const existing = await query(
            'SELECT id, session_id, phone_number, message_id, message_timestamp, role, message_type, message, file_path, file_name, mime_type, file_size, quoted_message_id, created_at FROM chat_memory WHERE session_id = ? AND message_id = ? LIMIT 1',
            [sessionId, messageId]
          );
          if (existing && existing.length > 0) return existing[0];
        } catch (lErr) {}
      }

      if (lockKey) {
        this.inFlightLocks.set(lockKey, new Promise(res => { resolveLock = res; }));
      }

      let phoneNumber = normalizePhoneNumber(rawNumber);
      if (!phoneNumber && rawNumber) {
        phoneNumber = String(rawNumber).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
      }

      if (!sessionId || !phoneNumber || phoneNumber.length > 20 || !message) {
        logger.warn(`[MemoryRepository] Blocked saving invalid phone/LID number into memory: "${rawNumber}" (resolved: "${phoneNumber || 'N/A'}")`);
        return null;
      }

      const normalizedRole = String(role || '').toLowerCase();
      const validRole = (normalizedRole === 'model' || normalizedRole === 'assistant' || normalizedRole === 'bot') ? 'model' : 'user';
      const msgText = String(message).trim();
      const kolkataTime = getKolkataDateTime();
      let rawTs = metadata.message_timestamp ?? metadata.messageTimestamp ?? null;
      let messageTimestamp = null;
      if (rawTs !== null && rawTs !== undefined) {
        if (typeof rawTs === 'object') {
          if (typeof rawTs.toNumber === 'function') {
            messageTimestamp = rawTs.toNumber();
          } else if (rawTs.low !== undefined) {
            messageTimestamp = Number(rawTs.low);
          } else if (rawTs instanceof Date) {
            messageTimestamp = Math.floor(rawTs.getTime() / 1000);
          } else {
            const parsed = parseInt(String(rawTs), 10);
            messageTimestamp = !isNaN(parsed) ? parsed : Math.floor(Date.now() / 1000);
          }
        } else {
          const parsed = parseInt(rawTs, 10);
          messageTimestamp = !isNaN(parsed) ? parsed : null;
        }
      }
      const messageType = metadata.message_type || metadata.messageType || 'text';
      const filePath = metadata.file_path || metadata.filePath || null;
      const fileName = metadata.file_name || metadata.fileName || null;
      const mimeType = metadata.mime_type || metadata.mimeType || null;
      const fileSize = metadata.file_size || metadata.fileSize || null;
      const quotedMessageId = metadata.quoted_message_id || metadata.quotedMessageId || null;

      // Idempotency guard: prevent duplicate records for the exact same message_id in the same session
      if (messageId) {
        try {
          const existing = await query(
            'SELECT id, quoted_message_id, file_path FROM chat_memory WHERE session_id = ? AND message_id = ? LIMIT 1',
            [sessionId, messageId]
          );
          if (existing && existing.length > 0) {
            const row = existing[0];
            const updates = [];
            const updateParams = [];
            if (quotedMessageId && !row.quoted_message_id) {
              updates.push('quoted_message_id = ?');
              updateParams.push(quotedMessageId);
            }
            if (filePath && !row.file_path) {
              updates.push('file_path = ?, file_name = ?, mime_type = ?, file_size = ?');
              updateParams.push(filePath, fileName, mimeType, fileSize);
            }
            if (updates.length > 0) {
              updateParams.push(row.id);
              await query(`UPDATE chat_memory SET ${updates.join(', ')} WHERE id = ?`, updateParams);
            }
            return {
              id: row.id,
              session_id: sessionId,
              phone_number: phoneNumber,
              message_id: messageId,
              message_timestamp: messageTimestamp,
              role: validRole,
              message_type: messageType,
              message: msgText,
              file_path: filePath || row.file_path,
              file_name: fileName,
              mime_type: mimeType,
              file_size: fileSize,
              quoted_message_id: quotedMessageId || row.quoted_message_id,
              created_at: kolkataTime
            };
          }
        } catch (chkErr) {
          logger.warn(`[MemoryRepository] Dedup check error for ${messageId}: ${chkErr.message}`);
        }
      }

      const result = await query(
        `INSERT INTO chat_memory (
          session_id, phone_number, message_id, message_timestamp, role, message_type, 
          message, file_path, file_name, mime_type, file_size, quoted_message_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE 
          quoted_message_id = COALESCE(chat_memory.quoted_message_id, VALUES(quoted_message_id)),
          file_path = COALESCE(chat_memory.file_path, VALUES(file_path)),
          file_name = COALESCE(chat_memory.file_name, VALUES(file_name)),
          mime_type = COALESCE(chat_memory.mime_type, VALUES(mime_type)),
          file_size = COALESCE(chat_memory.file_size, VALUES(file_size))`,
        [
          sessionId, phoneNumber, messageId, messageTimestamp, validRole, messageType,
          msgText, filePath, fileName, mimeType, fileSize, quotedMessageId, kolkataTime
        ]
      );

      return {
        id: result.insertId,
        session_id: sessionId,
        phone_number: phoneNumber,
        message_id: messageId,
        message_timestamp: messageTimestamp,
        role: validRole,
        message_type: messageType,
        message: msgText,
        file_path: filePath,
        file_name: fileName,
        mime_type: mimeType,
        file_size: fileSize,
        quoted_message_id: quotedMessageId,
        created_at: kolkataTime
      };
    } catch (err) {
      logger.warn(`[MemoryRepository] Failed to save message: ${err.message}`);
      return null;
    } finally {
      if (lockKey) {
        if (resolveLock) resolveLock();
        setTimeout(() => this.inFlightLocks.delete(lockKey), 5000);
      }
    }
  }

  /**
   * Get recent conversation history for a specific session and user (chronological order)
   * @param {string} sessionId 
   * @param {string} rawNumber 
   * @param {number} limit 
   * @returns {Promise<Array<{ id: number, session_id: string, phone_number: string, message_id: string, message_timestamp: number, role: string, message_type: string, message: string, file_path: string, file_name: string, mime_type: string, file_size: number, quoted_message_id: string, created_at: string }>>}
   */
  async getRecentHistory(sessionId, rawNumber, limit = 30) {
    try {
      let phoneNumber = normalizePhoneNumber(rawNumber);
      if (!phoneNumber && rawNumber) {
        phoneNumber = String(rawNumber).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
      }
      if (!sessionId || !phoneNumber) return [];

      const maxLimit = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100);
      const cleanDigits = phoneNumber.slice(-10);

      const rows = await query(
        `SELECT id, session_id, phone_number, message_id, message_timestamp, role, message_type, message, file_path, file_name, mime_type, file_size, quoted_message_id, created_at 
         FROM chat_memory 
         WHERE session_id = ? AND (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?)))
         ORDER BY id DESC LIMIT ?`,
        [sessionId, phoneNumber, cleanDigits, cleanDigits, cleanDigits, maxLimit]
      );

      // Return in chronological ASC order without mutating rows array in-place
      return [...rows].reverse();
    } catch (err) {
      logger.warn(`[MemoryRepository] Failed to fetch history: ${err.message}`);
      return [];
    }
  }

  /**
   * Get chat history for Admin Viewer by phone number and optional sessionId
   * @param {string} rawNumber 
   * @param {string|null} sessionId 
   */
  async getHistoryByNumber(rawNumber, sessionId = null) {
    try {
      let phoneNumber = normalizePhoneNumber(rawNumber);
      if (!phoneNumber && rawNumber) {
        phoneNumber = String(rawNumber).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
      }
      let sql = 'SELECT id, session_id, phone_number, message_id, message_timestamp, role, message_type, message, file_path, file_name, mime_type, file_size, quoted_message_id, created_at FROM chat_memory WHERE 1=1';
      const params = [];

      if (phoneNumber) {
        const cleanDigits = phoneNumber.slice(-10);
        sql += ' AND (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?)))';
        params.push(phoneNumber, cleanDigits, cleanDigits, cleanDigits);
      }

      if (sessionId) {
        sql += ' AND session_id = ?';
        params.push(sessionId);
      }

      sql += ' ORDER BY id ASC LIMIT 500';

      const rows = await query(sql, params);
      return rows;
    } catch (err) {
      logger.warn(`[MemoryRepository] Failed to query admin history: ${err.message}`);
      return [];
    }
  }

  /**
   * Get all active chat threads grouped by session & customer phone (Deduplicated & Normalized)
   * @param {string|null} sessionId 
   * @param {string|null} search 
   */
  async getActiveThreads(sessionId = null, search = null) {
    try {
      let sql = `
        SELECT 
          cm.session_id,
          cm.phone_number,
          COUNT(cm.id) as message_count,
          MAX(cm.created_at) as last_activity,
          s.name as session_name,
          s.phone_number as session_phone
        FROM chat_memory cm
        LEFT JOIN sessions s ON s.session_id = cm.session_id
        WHERE 1=1
      `;
      const params = [];

      if (sessionId && sessionId !== 'all') {
        sql += ' AND cm.session_id = ?';
        params.push(sessionId);
      }

      if (search && search.trim()) {
        const term = `%${search.trim()}%`;
        sql += ' AND (cm.phone_number LIKE ? OR cm.message LIKE ?)';
        params.push(term, term);
      }

      sql += `
        GROUP BY cm.session_id, cm.phone_number, s.name, s.phone_number
        ORDER BY last_activity DESC
        LIMIT 250
      `;

      const rows = await query(sql, params);

      // Deduplicate and group by (session_id + normalized 10/12-digit phone number)
      const mergedMap = new Map();

      for (const row of rows) {
        let normalized = normalizePhoneNumber(row.phone_number);
        if (!normalized) {
          const rawDigits = String(row.phone_number || '').split('@')[0].replace(/\D/g, '');
          if (rawDigits && rawDigits.length >= 10 && rawDigits.length <= 20) {
            normalized = rawDigits;
          } else {
            continue;
          }
        }

        const groupKey = `${row.session_id}_${normalized}`;

        if (!mergedMap.has(groupKey)) {
          mergedMap.set(groupKey, {
            session_id: row.session_id,
            phone_number: normalized,
            raw_phone_variants: [row.phone_number],
            message_count: parseInt(row.message_count, 10) || 0,
            last_activity: row.last_activity,
            session_name: row.session_name,
            session_phone: row.session_phone
          });
        } else {
          const existing = mergedMap.get(groupKey);
          existing.message_count += parseInt(row.message_count, 10) || 0;
          if (!existing.raw_phone_variants.includes(row.phone_number)) {
            existing.raw_phone_variants.push(row.phone_number);
          }
          if (new Date(row.last_activity) > new Date(existing.last_activity)) {
            existing.last_activity = row.last_activity;
          }
        }
      }

      // Batch load contact names & avatars from contacts table (strictly scoped to matching sessions)
      let contactMap = {};
      let contactImgMap = {};
      const relevantSessions = Array.from(new Set(Array.from(mergedMap.values()).map(m => m.session_id)));
      if (relevantSessions.length > 0) {
        try {
          const placeholders = relevantSessions.map(() => '?').join(',');
          const contactRows = await query(`
            SELECT session_id, jid, lid, COALESCE(NULLIF(name, ''), NULLIF(verified_name, ''), notify_name) AS display_name, img_url 
            FROM contacts
            WHERE session_id IN (${placeholders})
          `, relevantSessions);
          if (Array.isArray(contactRows)) {
            contactRows.forEach(c => {
              const name = c.display_name;
              const img = c.img_url;
              const sPrefix = c.session_id ? `${c.session_id}:` : '';
              if (c.jid) {
                const raw = c.jid.split('@')[0].replace(/\D/g, '');
                const ten = raw.slice(-10);
                if (name) {
                  if (!contactMap[`${sPrefix}${raw}`]) contactMap[`${sPrefix}${raw}`] = name;
                  if (!contactMap[`${sPrefix}${ten}`]) contactMap[`${sPrefix}${ten}`] = name;
                  if (!contactMap[raw]) contactMap[raw] = name;
                  if (!contactMap[ten]) contactMap[ten] = name;
                }
                if (img) {
                  if (!contactImgMap[`${sPrefix}${raw}`]) contactImgMap[`${sPrefix}${raw}`] = img;
                  if (!contactImgMap[`${sPrefix}${ten}`]) contactImgMap[`${sPrefix}${ten}`] = img;
                  if (!contactImgMap[raw]) contactImgMap[raw] = img;
                  if (!contactImgMap[ten]) contactImgMap[ten] = img;
                }
              }
              if (c.lid) {
                const rawLid = c.lid.split('@')[0].replace(/\D/g, '');
                const tenLid = rawLid.slice(-10);
                if (name) {
                  if (!contactMap[`${sPrefix}${rawLid}`]) contactMap[`${sPrefix}${rawLid}`] = name;
                  if (!contactMap[`${sPrefix}${tenLid}`]) contactMap[`${sPrefix}${tenLid}`] = name;
                  if (!contactMap[rawLid]) contactMap[rawLid] = name;
                  if (!contactMap[tenLid]) contactMap[tenLid] = name;
                }
                if (img) {
                  if (!contactImgMap[`${sPrefix}${rawLid}`]) contactImgMap[`${sPrefix}${rawLid}`] = img;
                  if (!contactImgMap[`${sPrefix}${tenLid}`]) contactImgMap[`${sPrefix}${tenLid}`] = img;
                  if (!contactImgMap[rawLid]) contactImgMap[rawLid] = img;
                  if (!contactImgMap[tenLid]) contactImgMap[tenLid] = img;
                }
              }
            });
          }
        } catch (e) {
          logger.warn(`[MemoryRepository] Could not load contacts: ${e.message}`);
        }
      }

      const officeCustomerService = require('../services/officeCustomer.service');
      const isSessionAdmin = await officeCustomerService.isSessionAdmin(sessionId);

      // Fetch the latest message for each merged thread
      const threadsWithLastMsg = await Promise.all(Array.from(mergedMap.values()).map(async (thread) => {
        const rawDigits = String(thread.phone_number).replace(/\D/g, '');
        const tenDigits = rawDigits.slice(-10);
        let contactName = contactMap[rawDigits] || contactMap[tenDigits] || null;
        let imgUrl = contactImgMap[rawDigits] || contactImgMap[tenDigits] || null;
        let isOfficeCustomer = false;

        // If no WhatsApp contact name or to check office customer status (strictly admin sessions only)
        if (isSessionAdmin) {
          try {
            const oc = await officeCustomerService.lookupCustomer(rawDigits, sessionId);
            if (oc && oc.name) {
              isOfficeCustomer = true;
              if (!contactName) {
                contactName = oc.name;
              }
            }
          } catch (ocErr) {}
        }

        try {
          const placeholders = thread.raw_phone_variants.map(() => '?').join(',');
          const lastMsgRow = await query(
            `SELECT message, role, created_at FROM chat_memory 
             WHERE session_id = ? AND (phone_number IN (${placeholders}) OR phone_number LIKE CONCAT("%", ?)) 
             ORDER BY id DESC LIMIT 1`,
            [thread.session_id, ...thread.raw_phone_variants, thread.phone_number]
          );

          return {
            session_id: thread.session_id,
            phone_number: thread.phone_number,
            contact_name: contactName || null,
            img_url: imgUrl || null,
            is_office_customer: isOfficeCustomer,
            message_count: thread.message_count,
            last_activity: lastMsgRow[0]?.created_at || thread.last_activity,
            last_message: lastMsgRow[0]?.message || '',
            last_role: lastMsgRow[0]?.role || 'user',
            session_name: thread.session_name,
            session_phone: thread.session_phone
          };
        } catch (e) {
          return {
            session_id: thread.session_id,
            phone_number: thread.phone_number,
            contact_name: contactName || null,
            img_url: imgUrl || null,
            is_office_customer: isOfficeCustomer,
            message_count: thread.message_count,
            last_activity: thread.last_activity,
            last_message: '',
            last_role: 'user',
            session_name: thread.session_name,
            session_phone: thread.session_phone
          };
        }
      }));

      // Sort by last_activity descending
      threadsWithLastMsg.sort((a, b) => new Date(b.last_activity) - new Date(a.last_activity));

      return threadsWithLastMsg;
    } catch (err) {
      logger.error(`[MemoryRepository] getActiveThreads error: ${err.message}`);
      return [];
    }
  }

  /**
   * Helper to safely delete physical chat media files from disk (uploads/media, audio voice notes, etc.)
   * IMPORTANT: Files in uploads/print-queue are strictly PROTECTED and NEVER deleted here.
   * @param {Array<string>} fileReferences - List of file paths, URLs, or file names
   * @returns {number} Count of successfully deleted physical files
   */
  _deletePhysicalFiles(fileReferences = []) {
    if (!Array.isArray(fileReferences) || fileReferences.length === 0) return 0;

    const baseUploads = appConfig.paths?.uploads || path.join(__dirname, '../uploads');
    const basePublic = appConfig.paths?.public || path.join(__dirname, '../public');
    const rootDir = path.resolve(__dirname, '..');

    const candidatePaths = new Set();

    for (const ref of fileReferences) {
      if (!ref || typeof ref !== 'string') continue;
      // STRICT SAFETY GUARD: uploads/print-queue is protected for printing orders
      if (/print-queue/i.test(ref)) continue;

      const cleanRef = ref.trim().replace(/^[/\\]+/, '');
      const baseName = path.basename(cleanRef);

      // If already an absolute path
      if (path.isAbsolute(ref)) {
        if (!/print-queue/i.test(ref)) candidatePaths.add(path.resolve(ref));
      } else {
        if (!/print-queue/i.test(cleanRef)) {
          candidatePaths.add(path.resolve(rootDir, cleanRef));
          candidatePaths.add(path.resolve(baseUploads, cleanRef));
          candidatePaths.add(path.resolve(basePublic, cleanRef));
        }
      }

      // Check common media subdirectories by baseName (EXCLUDING print-queue)
      if (baseName && baseName.length > 2 && !/print-queue/i.test(baseName)) {
        candidatePaths.add(path.resolve(baseUploads, 'media', baseName));
        candidatePaths.add(path.resolve(baseUploads, baseName));
        candidatePaths.add(path.resolve(basePublic, 'uploads', 'media', baseName));
        candidatePaths.add(path.resolve(basePublic, 'uploads', baseName));
      }
    }

    let deletedCount = 0;
    for (const targetPath of candidatePaths) {
      try {
        // Double safety check against print-queue
        if (/print-queue/i.test(targetPath)) continue;

        if (fs.existsSync(targetPath)) {
          const stat = fs.statSync(targetPath);
          if (stat.isFile()) {
            fs.unlinkSync(targetPath);
            deletedCount++;
            logger.info(`[MemoryRepository] Deleted physical chat media file: ${targetPath}`);
          }
        }
      } catch (err) {
        logger.warn(`[MemoryRepository] Could not unlink file ${targetPath}: ${err.message}`);
      }
    }

    return deletedCount;
  }

  /**
   * Delete conversation history and chat media files (voice notes, chat photos) for a specific phone number and session.
   * NOTE: Files in uploads/print-queue and print_orders are strictly preserved and NEVER deleted.
   * @param {string} rawNumber 
   * @param {string|null} sessionId 
   */
  async deleteHistoryByNumber(rawNumber, sessionId = null) {
    try {
      const phoneNumber = normalizePhoneNumber(rawNumber) || String(rawNumber).replace(/[^0-9]/g, '');
      if (!phoneNumber) return { affectedRows: 0, deletedFiles: 0 };

      const cleanDigits = phoneNumber.slice(-10); // last 10 digits for flexible matching

      // 1. Fetch chat media file paths and file names from chat_memory (EXCLUDING any print-queue paths)
      let selectMediaSql = 'SELECT file_path, file_name FROM chat_memory WHERE (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?))) AND ((file_path IS NOT NULL AND file_path != "") OR (file_name IS NOT NULL AND file_name != ""))';
      const selectMediaParams = [phoneNumber, cleanDigits, cleanDigits, cleanDigits];

      if (sessionId && sessionId !== 'all') {
        selectMediaSql += ' AND session_id = ?';
        selectMediaParams.push(sessionId);
      }

      const mediaRows = await query(selectMediaSql, selectMediaParams);
      const filesToUnlink = [];
      if (mediaRows && mediaRows.length > 0) {
        for (const row of mediaRows) {
          // STRICT FILTER: Do not touch print-queue files
          if (row.file_path && !/print-queue/i.test(row.file_path)) filesToUnlink.push(row.file_path);
          if (row.file_name && !/print-queue/i.test(row.file_name) && !row.file_name.startsWith('print_')) filesToUnlink.push(row.file_name);
        }
      }

      // 2. Also check if there are any media_url records in messages table for this phone/JID (excluding print-queue)
      try {
        let msgSql = 'SELECT media_url FROM messages WHERE (jid LIKE CONCAT("%", ?, "%") OR sender LIKE CONCAT("%", ?, "%")) AND media_url IS NOT NULL AND media_url != ""';
        const msgParams = [cleanDigits, cleanDigits];
        if (sessionId && sessionId !== 'all') {
          msgSql += ' AND session_id = ?';
          msgParams.push(sessionId);
        }
        const msgRows = await query(msgSql, msgParams);
        if (msgRows && msgRows.length > 0) {
          for (const row of msgRows) {
            if (row.media_url && !/print-queue/i.test(row.media_url)) filesToUnlink.push(row.media_url);
          }
        }
      } catch (msgErr) { }

      // 3. Safely delete chat media files (voice notes, chat photos) while leaving print-queue 100% safe
      const deletedFiles = this._deletePhysicalFiles(filesToUnlink);

      // 4. Delete records from chat_memory
      let sql = 'DELETE FROM chat_memory WHERE (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?)))';
      const params = [phoneNumber, cleanDigits, cleanDigits, cleanDigits];

      if (sessionId && sessionId !== 'all') {
        sql += ' AND session_id = ?';
        params.push(sessionId);
      }

      const result = await query(sql, params);

      // 5. Delete summary for this phone + session
      if (sessionId && sessionId !== 'all') {
        await query(
          'DELETE FROM user_summaries WHERE (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?))) AND session_id = ?',
          [phoneNumber, cleanDigits, cleanDigits, cleanDigits, sessionId]
        );
      } else {
        await query(
          'DELETE FROM user_summaries WHERE (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?)))',
          [phoneNumber, cleanDigits, cleanDigits, cleanDigits]
        );
      }

      logger.info(`[MemoryRepository] Cleared memory for ${phoneNumber}: ${result.affectedRows || 0} messages deleted, ${deletedFiles} chat media files unlinked (print-queue preserved).`);
      return { affectedRows: result.affectedRows || 0, deletedFiles };
    } catch (err) {
      logger.error(`[MemoryRepository] Delete failed: ${err.message}`);
      return { affectedRows: 0, deletedFiles: 0 };
    }
  }

  /**
   * Clear all conversation history and chat media files from database and disk.
   * NOTE: Files in uploads/print-queue are strictly preserved and NEVER deleted.
   */
  async clearAllHistory() {
    try {
      // 1. Fetch chat media files from chat_memory (EXCLUDING print-queue)
      const mediaRows = await query('SELECT file_path, file_name FROM chat_memory WHERE (file_path IS NOT NULL AND file_path != "") OR (file_name IS NOT NULL AND file_name != "")');
      const filesToUnlink = [];
      if (mediaRows && mediaRows.length > 0) {
        for (const row of mediaRows) {
          if (row.file_path && !/print-queue/i.test(row.file_path)) filesToUnlink.push(row.file_path);
          if (row.file_name && !/print-queue/i.test(row.file_name) && !row.file_name.startsWith('print_')) filesToUnlink.push(row.file_name);
        }
      }

      const deletedFiles = this._deletePhysicalFiles(filesToUnlink);

      const result = await query('DELETE FROM chat_memory');
      await query('DELETE FROM user_summaries');
      logger.info(`[MemoryRepository] Clear all completed: ${result.affectedRows || 0} messages and ${deletedFiles} chat media files deleted (print-queue preserved).`);
      return { affectedRows: result.affectedRows || 0, deletedFiles };
    } catch (err) {
      logger.error(`[MemoryRepository] Clear all failed: ${err.message}`);
      return { affectedRows: 0, deletedFiles: 0 };
    }
  }

  /**
   * Get persistent long-term AI profile summary with Multi-Session support
   * @param {string} rawNumber 
   * @param {string|null} sessionId 
   */
  async getUserSummary(rawNumber, sessionId = null) {
    try {
      const phoneNumber = normalizePhoneNumber(rawNumber);
      if (!phoneNumber) return null;
      const cleanDigits = phoneNumber.slice(-10);

      // 1. Session-specific summary: strictly isolated per session
      if (sessionId && sessionId !== 'all') {
        const rows = await query(
          'SELECT session_id, phone_number, summary, message_count, updated_at FROM user_summaries WHERE session_id = ? AND (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?))) LIMIT 1',
          [sessionId, phoneNumber, cleanDigits, cleanDigits, cleanDigits]
        );
        if (rows.length > 0 && rows[0].summary) return rows[0];
        return null; // Strict Session Isolation: Never leak another session's summary!
      }

      // 2. Global query only when sessionId is not provided or is 'all'
      const rows = await query(
        'SELECT session_id, phone_number, summary, message_count, updated_at FROM user_summaries WHERE (phone_number = ? OR phone_number = ? OR (LENGTH(?) = 10 AND phone_number LIKE CONCAT("%", ?))) ORDER BY id DESC LIMIT 1',
        [phoneNumber, cleanDigits, cleanDigits, cleanDigits]
      );
      return rows[0] || null;
    } catch (err) {
      logger.warn(`[MemoryRepository] Failed to fetch user summary: ${err.message}`);
      return null;
    }
  }

  /**
   * Save or update long-term AI profile summary with session_id
   * @param {string} rawNumber 
   * @param {string} summaryText 
   * @param {number} messageCount 
   * @param {string} sessionId 
   */
  async saveUserSummary(rawNumber, summaryText, messageCount = 0, sessionId = '') {
    try {
      const phoneNumber = normalizePhoneNumber(rawNumber);
      if (!phoneNumber || !summaryText) return null;

      const cleanSessionId = sessionId || '';
      const kolkataTime = getKolkataDateTime();

      await query(
        `INSERT INTO user_summaries (session_id, phone_number, summary, message_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE summary = VALUES(summary), message_count = VALUES(message_count), updated_at = VALUES(updated_at)`,
        [cleanSessionId, phoneNumber, String(summaryText).trim(), messageCount, kolkataTime, kolkataTime]
      );

      return await this.getUserSummary(phoneNumber, cleanSessionId);
    } catch (err) {
      logger.error(`[MemoryRepository] Failed to save user summary: ${err.message}`);
      return null;
    }
  }

  /**
   * Get memory summary statistics for admin dashboard
   */
  async getStats() {
    try {
      const totalRows = await query('SELECT COUNT(*) as totalMessages FROM chat_memory');
      const uniqueChats = await query('SELECT COUNT(DISTINCT session_id, phone_number) as totalChats FROM chat_memory');
      const totalSummaries = await query('SELECT COUNT(*) as totalSummaries FROM user_summaries');

      return {
        totalMessages: totalRows[0]?.totalMessages || 0,
        totalChats: uniqueChats[0]?.totalChats || 0,
        totalSummaries: totalSummaries[0]?.totalSummaries || 0
      };
    } catch (err) {
      return { totalMessages: 0, totalChats: 0, totalSummaries: 0 };
    }
  }
}

module.exports = new MemoryRepository();
