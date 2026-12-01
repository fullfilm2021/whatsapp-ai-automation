/**
 * Memory Service Layer
 * Business logic for Gemini context history management, token/turn limiting, and formatting
 * Supports Multi-Session Isolation & Thread Listing
 */

const memoryRepository = require('../repositories/memoryRepository');
const officeCustomerService = require('./officeCustomer.service');
const { getKolkataDateTime } = require('../utils/helpers');
const logger = require('../utils/logger');

/**
 * Format timestamp (or Date) to readable IST / Kolkata string
 * @param {number|string|Date} ts
 * @returns {string|null}
 */
function formatISTDateTime(ts) {
  if (!ts) return null;
  let epochMs = null;
  if (typeof ts === 'number' || !isNaN(Number(ts))) {
    const num = Number(ts);
    epochMs = num < 1e11 ? num * 1000 : num;
  } else {
    epochMs = new Date(ts).getTime();
  }
  if (!epochMs || isNaN(epochMs)) return null;

  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(new Date(epochMs));
  } catch (e) {
    return null;
  }
}

class MemoryService {
  /**
   * Add a new conversation message (user or model) with rich metadata
   * @param {string} sessionId 
   * @param {string} phoneNumber 
   * @param {'user'|'model'} role 
   * @param {string} message 
   * @param {object} [metadata]
   */
  async addMessage(sessionId, phoneNumber, role, message, metadata = {}) {
    try {
      const result = await memoryRepository.saveMessage(sessionId, phoneNumber, role, message, metadata);

      // Broadcast real-time WebSocket event for instant Live Chat updates
      try {
        const baileysService = require('./baileys.service');
        baileysService.emitWebSocketEvent(sessionId, 'new_chat_message', {
          id: result?.id || result?.insertId || Date.now(),
          sessionId,
          phoneNumber,
          message_id: metadata.message_id || metadata.messageId || null,
          message_timestamp: metadata.message_timestamp || metadata.messageTimestamp || null,
          role,
          message_type: metadata.message_type || metadata.messageType || 'text',
          message,
          file_path: metadata.file_path || metadata.filePath || null,
          file_name: metadata.file_name || metadata.fileName || null,
          mime_type: metadata.mime_type || metadata.mimeType || null,
          file_size: metadata.file_size || metadata.fileSize || null,
          quoted_message_id: metadata.quoted_message_id || metadata.quotedMessageId || null,
          created_at: getKolkataDateTime()
        });
      } catch (wsErr) { }

      // Auto-update long-term profile summary in background every 10 turns
      if (role === 'model' && phoneNumber) {
        memoryRepository.getHistoryByNumber(phoneNumber, sessionId).then(history => {
          if (history && history.length > 0 && history.length % 10 === 0) {
            this.summarizeUserMemory(phoneNumber, sessionId).catch(() => {});
          }
        }).catch(() => {});
      }
      return result;
    } catch (err) {
      logger.warn(`[MemoryService] addMessage error: ${err.message}`);
      return null;
    }
  }

  /**
   * Get formatted context history array for Gemini API payload
   * Combines timestamps, time elapsed gaps, quoted message links, and rich media metadata.
   * Rules: Maximum last 30 messages or 12 user/model exchanges.
   * Purges oldest messages first to stay within token limits.
   * @param {string} sessionId 
   * @param {string} phoneNumber 
   * @param {number} maxMessages 
   * @returns {Promise<Array<{ role: string, parts: Array<{ text: string }> }>>}
   */
  async getContextHistory(sessionId, phoneNumber, maxMessages = 30) {
    try {
      const limit = Math.min(maxMessages, 30);
      const rawHistory = await memoryRepository.getRecentHistory(sessionId, phoneNumber, limit);

      if (!rawHistory || rawHistory.length === 0) {
        return [];
      }

      // Build a fast lookup map for message_id -> { message, role } (to resolve quoted_message_id)
      const msgMap = new Map();
      rawHistory.forEach(item => {
        if (item.message_id && item.message) {
          msgMap.set(item.message_id, {
            message: item.message,
            role: item.role === 'model' ? 'model' : 'user'
          });
        }
      });

      // Limit to last 12 exchanges (max 24 messages) if larger
      let selected = rawHistory;
      if (selected.length > 24) {
        selected = selected.slice(selected.length - 24);
      }

      // Ensure the history starts with 'user' role for valid Gemini turn sequence
      const originalSelected = [...selected];
      while (selected.length > 0 && selected[0].role !== 'user') {
        selected.shift();
      }

      if (selected.length === 0 && originalSelected.length > 0) {
        selected = originalSelected;
      }

      let lastEpochMs = null;

      // Format for Gemini API contents
      return selected.map(item => {
        let msgText = (item.message || '').trim();

        // Clean any historical dirty tags from stored text
        msgText = msgText
          .replace(/^\[(?:[0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{1,2}:[0-9]{2}\s*(?:am|pm)?|\d{1,2}\/\d{1,2}\/\d{2,4}[^\]]*)\]\s*/i, '')
          .replace(/^\[(?:User replied to|Quoted)\s+[^\]]+\]\s*/i, '')
          .trim();

        if (item.role === 'model') {
          return {
            role: 'model',
            parts: [{ text: msgText || 'OK' }]
          };
        }

        // --- Below is User Turn formatting ---

        // 1. Quoted / Replied message context (clarifies who the user is replying to)
        if (item.quoted_message_id && msgMap.has(item.quoted_message_id)) {
          const quotedObj = msgMap.get(item.quoted_message_id);
          const quotedText = (quotedObj.message || '')
            .replace(/^\[(?:[0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{1,2}:[0-9]{2}\s*(?:am|pm)?|\d{1,2}\/\d{1,2}\/\d{2,4}[^\]]*)\]\s*/i, '')
            .replace(/^\[(?:User replied to|Quoted)\s+[^\]]+\]\s*/i, '')
            .trim();
          const cleanSnippet = quotedText.length > 50 ? quotedText.substring(0, 50) + '...' : quotedText;
          const quotedAuthor = quotedObj.role === 'model' ? "AI" : "User";

          if (cleanSnippet && !msgText.includes(cleanSnippet)) {
            msgText = `[Replying to ${quotedAuthor}: "${cleanSnippet}"] ${msgText}`;
          }
        }

        // 2. Media file annotation (type, name, size)
        if (item.message_type && item.message_type !== 'text') {
          const typeUpper = item.message_type.toUpperCase();
          const fileName = item.file_name || `${item.message_type}_file`;
          const sizeStr = item.file_size ? ` (${Math.round(item.file_size / 1024)} KB)` : '';
          if (!msgText.includes(fileName)) {
            msgText = `[Attached ${typeUpper}: ${fileName}${sizeStr}] ${msgText}`;
          }
        }

        // 3. Timestamp & Time gap annotation
        let timePrefix = '';
        let currentEpochMs = null;
        if (item.message_timestamp) {
          const num = Number(item.message_timestamp);
          currentEpochMs = num < 1e11 ? num * 1000 : num;
        } else if (item.created_at) {
          currentEpochMs = new Date(item.created_at).getTime();
        }

        if (currentEpochMs && !isNaN(currentEpochMs)) {
          const formattedTime = formatISTDateTime(currentEpochMs);
          if (formattedTime) {
            let gapNote = '';
            if (lastEpochMs) {
              const diffHours = (currentEpochMs - lastEpochMs) / (1000 * 60 * 60);
              if (diffHours >= 24) {
                const diffDays = Math.floor(diffHours / 24);
                gapNote = ` (${diffDays} day${diffDays > 1 ? 's' : ''} later)`;
              } else if (diffHours >= 3) {
                gapNote = ` (${Math.round(diffHours)} hours later)`;
              }
            }
            timePrefix = `[${formattedTime}${gapNote}] `;
            lastEpochMs = currentEpochMs;
          }
        }

        return {
          role: 'user',
          parts: [{ text: `${timePrefix}${msgText}`.trim() }]
        };
      });
    } catch (err) {
      logger.warn(`[MemoryService] getContextHistory error: ${err.message}`);
      return [];
    }
  }

  /**
   * Get user chat history for Admin UI
   * @param {string} phoneNumber 
   * @param {string|null} sessionId 
   */
  async getUserHistory(phoneNumber, sessionId = null) {
    return await memoryRepository.getHistoryByNumber(phoneNumber, sessionId);
  }

  /**
   * Get active chat threads/contacts grouped by session
   * @param {string|null} sessionId 
   * @param {string|null} search 
   */
  async getActiveThreads(sessionId = null, search = null) {
    return await memoryRepository.getActiveThreads(sessionId, search);
  }

  /**
   * Delete memory for a specific phone number
   * @param {string} phoneNumber 
   * @param {string|null} sessionId 
   */
  async deleteUserMemory(phoneNumber, sessionId = null) {
    const result = await memoryRepository.deleteHistoryByNumber(phoneNumber, sessionId);
    try {
      const redisService = require('./redis.service');
      if (redisService.isAvailable() && redisService.client) {
        const clean = String(phoneNumber).replace(/\D/g, '');
        const tenDigits = clean.slice(-10);
        ['user_summary:*', 'chat_memory:*', 'kb_ctx:*'].forEach(pattern => {
          const stream = redisService.client.scanStream({ match: pattern, count: 100 });
          stream.on('data', (keys) => {
            if (keys && keys.length) {
              const matching = keys.filter(k => k.includes(clean) || (tenDigits && k.includes(tenDigits)));
              if (matching.length) {
                const pipeline = redisService.client.pipeline();
                matching.forEach(k => pipeline.del(k));
                pipeline.exec().catch(() => {});
              }
            }
          });
        });
      }
    } catch (e) { }
    return result;
  }

  /**
   * Clear all conversation history
   */
  async clearAllMemory() {
    return await memoryRepository.clearAllHistory();
  }

  /**
   * Get persistent long-term AI profile summary for a user with session support
   * Enriched with verified Office Portal Customer Profile by phone match
   * @param {string} phoneNumber 
   * @param {string|null} sessionId 
   */
  async getUserSummary(phoneNumber, sessionId = null) {
    let summaryData = await memoryRepository.getUserSummary(phoneNumber, sessionId);
    if (!summaryData) {
      // Trigger background auto-generation asynchronously without blocking live message reply latency
      memoryRepository.getHistoryByNumber(phoneNumber, sessionId).then(history => {
        if (history && history.length >= 4) {
          this.summarizeUserMemory(phoneNumber, sessionId).catch(() => {});
        }
      }).catch(() => {});
    }

    // Enrich with verified Office Portal Customer Profile ONLY for Admin sessions
    let isSessionAdmin = true;
    if (sessionId) {
      try {
        const { query } = require('../config/database');
        const rows = await query('SELECT u.role FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.session_id = ? LIMIT 1', [sessionId]);
        if (rows && rows.length > 0 && rows[0].role !== 'admin') {
          isSessionAdmin = false;
        }
      } catch (e) {}
    }

    let officeCustomer = null;
    if (isSessionAdmin) {
      try {
        officeCustomer = await officeCustomerService.lookupCustomer(phoneNumber, sessionId);
      } catch (e) {
        logger.warn(`[MemoryService] Office customer lookup failed: ${e.message}`);
      }
    }

    if (officeCustomer && officeCustomer.found) {
      const officeSummary = officeCustomer.summaryText;
      if (summaryData && summaryData.summary) {
        // If DB summary already exists, merge office profile if not already present
        if (!summaryData.summary.includes('[Verified Office Portal Profile')) {
          summaryData = {
            ...summaryData,
            summary: `${officeSummary}\n\n${summaryData.summary}`,
            officeCustomer
          };
        } else {
          summaryData = {
            ...summaryData,
            officeCustomer
          };
        }
      } else {
        summaryData = {
          session_id: sessionId || '',
          phone_number: phoneNumber,
          summary: officeSummary,
          message_count: 0,
          updated_at: new Date().toISOString(),
          officeCustomer
        };
      }
    } else if (summaryData) {
      summaryData.officeCustomer = null;
    }

    return summaryData;
  }

  /**
   * Summarize conversation history for a specific user using Gemini AI and persist to DB
   * @param {string} phoneNumber 
   * @param {string|null} sessionId 
   */
  async summarizeUserMemory(phoneNumber, sessionId = null) {
    const geminiService = require('./gemini.service');
    const rawHistory = await memoryRepository.getHistoryByNumber(phoneNumber, sessionId);

    if (!rawHistory || rawHistory.length === 0) {
      throw new Error(`No conversation memory found for phone number: ${phoneNumber}`);
    }

    // Check if customer exists in Office Portal (strictly admin sessions only)
    let officeCustomer = null;
    try {
      officeCustomer = await officeCustomerService.lookupCustomer(phoneNumber, sessionId);
    } catch (e) {}

    const transcript = rawHistory
      .map(item => `${item.role === 'model' ? 'Gemini AI' : 'User'}: ${item.message}`)
      .join('\n');

    const officeContext = officeCustomer && officeCustomer.summaryText
      ? `\n\nVERIFIED OFFICE PORTAL PROFILE (Ground Truth):\n${officeCustomer.summaryText}\n`
      : '';

    const prompt = `Analyze the following conversation transcript for user +${phoneNumber}.${officeContext}\nExtract a concise bullet-point list of verified factual profile traits (language preferences, frequent requests, key details, background facts):\n\n${transcript}`;

    const systemInstruction = `You are an objective AI Memory Profiler. Your goal is to extract strictly factual, concise, bullet-pointed long-term memory notes about the user from the conversation. Combine any verified office portal profile facts with chat traits. Do not assume persona or reply to the user.`;

    const summaryText = await geminiService.generateUtilityResponse(prompt, systemInstruction, { sessionId });

    if (!summaryText && !(officeCustomer && officeCustomer.summaryText)) {
      return {
        phoneNumber,
        sessionId: sessionId || '',
        totalMessages: rawHistory.length,
        summary: null,
        officeCustomer: null
      };
    }

    // If office profile exists, prefix the summary with the verified office profile banner
    const finalSummary = officeCustomer && officeCustomer.summaryText
      ? `${officeCustomer.summaryText}\n\n[Chat Memory Insights]:\n${summaryText || 'No additional insights.'}`
      : (summaryText || 'No summary generated.');

    const saved = await memoryRepository.saveUserSummary(phoneNumber, finalSummary, rawHistory.length, sessionId || '');

    return {
      phoneNumber,
      sessionId: sessionId || '',
      totalMessages: rawHistory.length,
      summary: saved?.summary || finalSummary,
      officeCustomer
    };
  }

  /**
   * Get memory statistics
   */
  async getStats() {
    return await memoryRepository.getStats();
  }
}

module.exports = new MemoryService();
