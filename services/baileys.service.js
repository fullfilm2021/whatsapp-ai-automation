/**
 * Core Baileys WhatsApp Multi-Session Service Manager
 * Handles WASocket initialization, state persistence, QR/Pairing code, events, messaging APIs & Gemini Vision
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  downloadMediaMessage,
  delay,
  Browsers
} = require('@whiskeysockets/baileys');

const appConfig = require('../config/app');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const { formatJid, normalizePhoneNumber, getKolkataDateTime, formatWhatsAppText, isTrivialConversationalMessage } = require('../utils/helpers');
const geminiService = require('./gemini.service');
const webhookService = require('./webhook.service');
const pluginService = require('./plugin.service');
const ignoredNumberService = require('./ignoredNumber.service');
const memoryService = require('./memoryService');
const printOrderService = require('./printOrderService');
const astrologyService = require('./astrology.service');
const cricketScoreService = require('./cricketScore.service');
const cricketAlertService = require('./cricketAlert.service');
const reminderService = require('./reminder.service');
const imageService = require('./image.service');
const jobAlertService = require('./jobAlert.service');
const pnrService = require('./pnr.service');
const trainStatusService = require('./trainStatus.service');
const wbsedclService = require('./wbsedcl.service');
const banglarbhumiService = require('./banglarbhumi.service');
const redisService = require('./redis.service');
const banglarbhumiTrackerService = require('./banglarbhumiTracker.service');
const mouzaMapService = require('./mouzaMap.service');
const voterService = require('./voter.service');
const videoUrlService = require('./videoUrl.service');
const jinaService = require('./jina.service');
const XLSX = require('xlsx');
const ExcelStylist = require('../utils/excelStylist');

/**
 * Robust Text Extractor for Baileys Message Payload (handles conversation, extendedText, ephemeral, buttons, captions)
 */
function extractMessageText(msg) {
  if (!msg || !msg.message) return '';
  const m = msg.message;

  // Extract location details if locationMessage is present
  const loc = m.locationMessage ||
    m.ephemeralMessage?.message?.locationMessage ||
    m.viewOnceMessage?.message?.locationMessage ||
    m.viewOnceMessageV2?.message?.locationMessage;
  if (loc) {
    const lat = loc.degreesLatitude;
    const lng = loc.degreesLongitude;
    const name = loc.name ? ` (${loc.name})` : '';
    const address = loc.address ? ` - ${loc.address}` : '';
    const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
    return `[Location: ${lat}, ${lng}${name}${address}] ${mapUrl}`;
  }

  // Extract live location details if liveLocationMessage is present
  const liveLoc = m.liveLocationMessage ||
    m.ephemeralMessage?.message?.liveLocationMessage ||
    m.viewOnceMessage?.message?.liveLocationMessage ||
    m.viewOnceMessageV2?.message?.liveLocationMessage;
  if (liveLoc) {
    const lat = liveLoc.degreesLatitude;
    const lng = liveLoc.degreesLongitude;
    const caption = liveLoc.caption ? ` (${liveLoc.caption})` : '';
    const accuracy = liveLoc.accuracyInMeters ? ` [Accuracy: ~${Math.round(liveLoc.accuracyInMeters)}m]` : '';
    const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
    return `[Live Location: ${lat}, ${lng}${caption}${accuracy}] ${mapUrl}`;
  }

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.ephemeralMessage?.message?.conversation ||
    m.ephemeralMessage?.message?.extendedTextMessage?.text ||
    m.ephemeralMessage?.message?.imageMessage?.caption ||
    m.viewOnceMessage?.message?.imageMessage?.caption ||
    m.viewOnceMessageV2?.message?.imageMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.templateButtonReplyMessage?.selectedId ||
    ''
  );
}

/**
 * Helper to persist incoming WhatsApp media Buffer to uploads/media and return file metadata
 * @param {Buffer} buffer
 * @param {string} defaultName
 * @param {string} mimetype
 * @returns {{ fileName: string, filePath: string|null, fileSize: number|null }}
 */
function saveIncomingMedia(buffer, defaultName = 'media_file', mimetype = '') {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    return { fileName: defaultName, filePath: null, fileSize: null };
  }
  try {
    const uploadDir = path.join(appConfig.paths.uploads, 'media');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    const ext = path.extname(defaultName) || (
      mimetype.includes('pdf') ? '.pdf' :
        mimetype.includes('spreadsheet') || mimetype.includes('excel') || mimetype.includes('csv') ? '.xlsx' :
          mimetype.includes('image/png') ? '.png' :
            mimetype.includes('image') ? '.jpg' :
              mimetype.includes('audio') || mimetype.includes('ogg') ? '.ogg' :
                mimetype.includes('video') ? '.mp4' :
                  mimetype.includes('text') ? '.txt' : '.bin'
    );
    const cleanBase = path.basename(defaultName, ext).replace(/[^a-zA-Z0-9_-]/g, '_') || 'file';
    const fileName = `${cleanBase}_${Date.now()}${ext}`;
    const fullPath = path.join(uploadDir, fileName);
    fs.writeFileSync(fullPath, buffer);
    const relPath = `uploads/media/${fileName}`;
    return { fileName, filePath: relPath, fileSize: buffer.length };
  } catch (err) {
    logger.warn(`Failed to persist incoming media file: ${err.message}`);
    return { fileName: defaultName, filePath: null, fileSize: buffer.length || null };
  }
}

/**
 * Clean AI-generated response by stripping any accidental timestamp prefixes,
 * quoted message tags, or internal reminder action blocks.
 * @param {string} text
 * @returns {string}
 */
/**
 * Detect if user explicitly requested a voice note / spoken audio reply in their message
 * @param {string} text
 * @returns {boolean}
 */
function isVoiceReplyRequested(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.toLowerCase();
  return (
    // Bengali listening & speaking triggers
    /(?:শুনব|শুনবো|শুনতে\s*চাই|শোনাও|শোনান)/i.test(t) ||
    /(?:ভয়েসে|ভয়েসে|কণ্ঠে|মুখে|কথায়)\s*(?:বল|বলো|বলুন|শোন|শোনাও|শোনান|উত্তর|রিপ্লাই|জানাও|জানান)/i.test(t) ||
    /(?:ভয়েস|ভয়েস|অডিও)\s*(?:মেসেজ|নোট|রেকর্ডিং|পাঠাও|পাঠান|দাও|দিন|করো|করুন|বলো|বলুন)/i.test(t) ||
    /মুখে\s*বলে\s*শোনাও|মুখে\s*বলো|মুখে\s*বলুন|গল্প\s*শোনাও|গান\s*শোনাও|গান\s*গেয়ে\s*শোনাও/i.test(t) ||
    // Banglish / Romanized triggers
    /\b(?:sunbo|shunbo|shunte\s*chai|sunte\s*chai|sunao|shunao|shunan|sunan)\b/i.test(t) ||
    /\b(?:voice|audio)\b/i.test(t) ||
    /\b(?:mukhe\s*bolo|mukhe\s*bolun|mukhe\s*shunao|mukhe\s*sunao|kothay\s*bolo)\b/i.test(t) ||
    /\b(?:speak|listen|hear)\b/i.test(t) ||
    /\b(?:send\s*voice|voice\s*reply|voice\s*note|voice\s*message)\b/i.test(t)
  );
}

function cleanAiGeneratedText(text, preserveVocalTags = false) {
  if (!text) return '';
  let cleaned = String(text)
    .replace(/\[REMINDER_ACTION:[\s\S]*?\]/gi, '')
    .replace(/\[ASTROLOGY_CALCULATION:[\s\S]*?\]/gi, '')
    .replace(/\[OFFICE_PORTAL_ACTION:[\s\S]*?\]/gi, '')
    .replace(/\[IMAGE_GENERATION:[\s\S]*?\]/gi, '')
    .replace(/\[BOT_LOOP_DETECTED:[\s\S]*?\]/gi, '')
    .replace(/\[VOICE_NOTE_REQUESTED\]/gi, '')
    .replace(/\[Style:[\s\S]*?\]\s*/gi, '')
    .replace(/\[(laughs?|giggles?|sighs?|whispers?|crying?|cry|sobs?|sad|excited|happy|stern|angry|calm|soothing|warning|sleepy|shocked)\]/gi, '')
    .replace(/^\[(?:[0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{1,2}:[0-9]{2}\s*(?:am|pm)?|\d{1,2}\/\d{1,2}\/\d{2,4}[^\]]*)\]\s*/i, '')
    .replace(/^\[(?:User replied to|Quoted|Replying to)\s+[^\]]+\]\s*/i, '');

  // Always strip audio emotion tags like <chuckle>, </chuckle>, <sigh>, </sigh>, etc.
  cleaned = cleaned
    .replace(/<\/?(?:laughs?|giggles?|sighs?|whispers?|chuckles?|gasp|snicker|yawn|cough|throat-clearing|crying?|cry|sobs?|sad|excited|happy|smiling?|applause|cheer|pause)[^>]*>/gi, '')
    .replace(/<\/?(?:chuckle|sigh|laugh|giggle|whisper|cry|sob|smile)[^>]*>/gi, '');

  if (!preserveVocalTags) {
    cleaned = cleaned
      .replace(/<\/?[a-zA-Z\s_-]{2,30}>/g, '');
  }

  cleaned = cleaned.trim();
  return formatWhatsAppText(cleaned);
}

/**
 * Split AI multi-message bubbles separated by ---MSG_BREAK---
 * @param {string} text
 * @returns {Array<string>}
 */
function splitAiMultiMessages(text) {
  if (!text || typeof text !== 'string') return [];
  const delimiterRegex = /(?:---MSG_BREAK---|(?:\r?\n)\s*-{3,}\s*(?:\r?\n))/i;
  const parts = text.split(delimiterRegex)
    .map(p => cleanAiGeneratedText(p))
    .filter(p => Boolean(p && p.trim()));
  return parts;
}

/**
 * Extract Quoted/Replied Message Details from Baileys contextInfo
 * @param {object} msg
 * @returns {{ text: string, stanzaId: string|null, participant: string|null, isFromMe: boolean|null }}
 */
function extractQuotedInfo(msg) {
  if (!msg || !msg.message) return { text: '', stanzaId: null, participant: null, isFromMe: null };
  const m = msg.message;
  const contextInfo =
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.ephemeralMessage?.message?.extendedTextMessage?.contextInfo ||
    m.ephemeralMessage?.message?.imageMessage?.contextInfo ||
    m.ephemeralMessage?.message?.videoMessage?.contextInfo ||
    m.ephemeralMessage?.message?.documentMessage?.contextInfo ||
    m.viewOnceMessageV2?.message?.imageMessage?.contextInfo ||
    m.viewOnceMessageV2?.message?.videoMessage?.contextInfo;

  if (!contextInfo || !contextInfo.quotedMessage) return { text: '', stanzaId: null, participant: null, isFromMe: null };

  const qm = contextInfo.quotedMessage;
  const text = (
    qm.conversation ||
    qm.extendedTextMessage?.text ||
    qm.imageMessage?.caption ||
    qm.videoMessage?.caption ||
    qm.documentMessage?.caption ||
    qm.ephemeralMessage?.message?.conversation ||
    qm.ephemeralMessage?.message?.extendedTextMessage?.text ||
    qm.ephemeralMessage?.message?.imageMessage?.caption ||
    qm.ephemeralMessage?.message?.videoMessage?.caption ||
    qm.viewOnceMessageV2?.message?.imageMessage?.caption ||
    qm.viewOnceMessageV2?.message?.videoMessage?.caption ||
    ''
  );

  return {
    text,
    stanzaId: contextInfo.stanzaId || null,
    participant: contextInfo.participant || null,
    isFromMe: contextInfo.isFromMe !== undefined ? Boolean(contextInfo.isFromMe) : null
  };
}

/**
 * Sanitize Quoted Message reference to avoid LID vs PN mismatch in WhatsApp Multi-Device Sync.
 * If targetJid is phone-based (@s.whatsapp.net), ensure quoted.key remoteJid/participant does not use @lid.
 * @param {object} quoted
 * @param {string} targetJid
 * @returns {object|null}
 */
function sanitizeQuotedMessage(quoted, targetJid) {
  if (!quoted || typeof quoted !== 'object') return null;
  try {
    const clone = JSON.parse(JSON.stringify(quoted));
    if (clone.key) {
      if (clone.key.remoteJid && clone.key.remoteJid.includes('@lid') && targetJid && targetJid.includes('@s.whatsapp.net')) {
        clone.key.remoteJid = targetJid;
      }
      if (clone.key.participant && clone.key.participant.includes('@lid') && targetJid && targetJid.includes('@s.whatsapp.net')) {
        clone.key.participant = targetJid;
      }
    }
    return clone;
  } catch (e) {
    return null;
  }
}

/**
 * Format message content with smart quoted message attribution
 * (e.g. "[User replied to Assistant/Bot's message: "..."]" vs "[User replied to User's own message: "..."]")
 * @param {string} sessionId
 * @param {object} msg
 * @param {string} rawContent
 * @param {object} [socket]
 * @returns {Promise<string>}
 */
async function formatSmartQuotedContent(sessionId, msg, rawContent, socket = null) {
  const quotedInfo = extractQuotedInfo(msg);
  if (!quotedInfo || !quotedInfo.text) {
    return rawContent || '';
  }

  const quotedText = quotedInfo.text.trim();
  let senderType = null;

  try {
    // 1. Direct explicit flag if present
    if (quotedInfo.isFromMe === true) {
      senderType = 'assistant';
    } else if (quotedInfo.isFromMe === false) {
      senderType = 'user';
    }

    // 2. Query database messages table by stanzaId
    if (!senderType && quotedInfo.stanzaId) {
      const rows = await query(
        'SELECT from_me FROM messages WHERE session_id = ? AND message_id = ? LIMIT 1',
        [sessionId, quotedInfo.stanzaId]
      );
      if (rows.length > 0) {
        senderType = (rows[0].from_me === 1 || rows[0].from_me === '1' || rows[0].from_me === true) ? 'assistant' : 'user';
      }
    }

    // 3. Query chat_memory by message text and phone number (checks role: 'model' vs 'user')
    if (!senderType && quotedText) {
      const fromJid = msg?.key?.remoteJid || '';
      const userPhone = normalizePhoneNumber(fromJid) || normalizePhoneNumber(msg?.key?.senderPn || '');
      if (userPhone) {
        const memRows = await query(
          `SELECT role FROM chat_memory 
           WHERE session_id = ? AND phone_number = ? AND (message = ? OR message LIKE ? OR ? LIKE CONCAT('%', message, '%'))
           ORDER BY id DESC LIMIT 1`,
          [sessionId, userPhone, quotedText, `%${quotedText.substring(0, 40)}%`, quotedText]
        );
        if (memRows.length > 0) {
          senderType = memRows[0].role === 'model' ? 'assistant' : 'user';
        }
      }
    }

    // 4. Compare participant against bot identity and remote user identity
    if (!senderType && quotedInfo.participant) {
      const myJid = socket?.user?.id;
      const myLid = socket?.user?.lid;
      const myPhone = myJid ? normalizePhoneNumber(myJid) : null;
      const partJid = quotedInfo.participant;
      const partPhone = normalizePhoneNumber(partJid);
      const remoteJid = msg?.key?.remoteJid;
      const remotePhone = normalizePhoneNumber(remoteJid);
      const remotePn = msg?.key?.senderPn ? normalizePhoneNumber(msg.key.senderPn) : null;

      const isBot = Boolean(
        (myPhone && partPhone && myPhone === partPhone) ||
        (myJid && partJid && myJid.split('@')[0] === partJid.split('@')[0]) ||
        (myLid && partJid && myLid.split('@')[0] === partJid.split('@')[0])
      );

      const isRemoteUser = Boolean(
        (remotePhone && partPhone && remotePhone === partPhone) ||
        (remotePn && partPhone && remotePn === partPhone) ||
        (remoteJid && partJid && remoteJid.split('@')[0] === partJid.split('@')[0])
      );

      if (isBot) {
        senderType = 'assistant';
      } else if (isRemoteUser) {
        senderType = 'user';
      }
    }

    // 5. Default fallback in direct 1-on-1 chats: default to assistant when quoting
    if (!senderType) {
      senderType = 'assistant';
    }
  } catch (e) {
    senderType = 'assistant';
  }

  const label = senderType === 'assistant'
    ? `[User replied to Assistant/Bot's message: "${quotedText}"]`
    : `[User replied to User's own message: "${quotedText}"]`;

  if (rawContent && rawContent.trim()) {
    return `${label}\n${rawContent.trim()}`;
  }
  return label;
}

class BaileysService {
  constructor() {
    /** @type {Map<string, { socket: any, qr: string, pairingCode: string, status: string, user: any }>} */
    this.sessions = new Map();
    /** Cache mapping LID or Session to true phone number */
    this.lidPhoneCache = new Map();
    /** Deduplication cache to prevent duplicate AI replies for same messageId */
    this.processedMsgCache = new Set();
    /** Cooldown cache for missed-call auto-replies to prevent spam (max 1 reply per 5 minutes per number) */
    this.callCooldownCache = new Map();
    /** Temporary 10-minute sleep mode cache per (sessionId:phone) when AI detects user wants a break */
    this.chatSleepCache = new Map();
    /** Set to deduplicate rapid call termination events for the same call ID */
    this.processedCallIds = new Set();
    /** Live Presence Store: Map<`${sessionId}:${jid}`, { sessionId: string, jid: string, lastKnownPresence: string, lastSeen: Date, updatedAt: Date }> */
    this.presenceStore = new Map();
    /** Debounce batch map for rapid multi-message text bursts */
    this.textBatchMap = new Map();
    /** In-memory initialization mutex to prevent parallel socket creation for same session */
    this.initPromises = new Map();
    /** In-memory cache of outbound sent messages to immediately serve WhatsApp getMessage peer sync/retries */
    this.sentMessageCache = new Map();
    /** In-memory set of message IDs sent by our bot system to accurately differentiate from manual phone/web messages */
    this.botSentMessageIds = new Set();
  }

  /**
   * Track outbound message IDs generated by our bot/system to distinguish from manual messages sent via phone/web
   * @param {string} sessionId
   * @param {string} messageId
   */
  markBotSentMessage(sessionId, messageId) {
    if (!messageId) return;
    if (!this.botSentMessageIds) this.botSentMessageIds = new Set();
    this.botSentMessageIds.add(`${sessionId}:${messageId}`);
    this.botSentMessageIds.add(messageId);
    if (this.botSentMessageIds.size > 10000) {
      const oldest = this.botSentMessageIds.values().next().value;
      if (oldest) this.botSentMessageIds.delete(oldest);
    }
  }

  /**
   * Temporarily pause AI auto-replies for a specific user in a session (Hybrid Memory + Redis, 10-minute default)
   */
  async setChatSleep(sessionId, phone, durationMs = 10 * 60 * 1000) {
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
    if (!sessionId || !cleanPhone) return;
    if (!this.chatSleepCache) this.chatSleepCache = new Map();
    const key = `${sessionId}:${cleanPhone}`;
    const expiresAt = Date.now() + durationMs;
    this.chatSleepCache.set(key, expiresAt);
    if (this.chatSleepCache.size > 5000) {
      const oldest = this.chatSleepCache.keys().next().value;
      if (oldest) this.chatSleepCache.delete(oldest);
    }
    try {
      await redisService.set(`chat_sleep:${key}`, { expiresAt }, Math.max(1, Math.ceil(durationMs / 1000)));
    } catch (_) { }
  }

  /**
   * Check whether a user's chat is currently in temporary AI sleep mode (Memory fast-path + Redis persistence)
   */
  async isChatSleeping(sessionId, phone) {
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
    if (!sessionId || !cleanPhone) return false;
    if (!this.chatSleepCache) this.chatSleepCache = new Map();
    const key = `${sessionId}:${cleanPhone}`;
    const memExpiresAt = this.chatSleepCache.get(key);
    if (memExpiresAt) {
      if (Date.now() < memExpiresAt) return true;
      this.chatSleepCache.delete(key);
    }
    try {
      const redisVal = await redisService.get(`chat_sleep:${key}`);
      if (redisVal && redisVal.expiresAt && Date.now() < redisVal.expiresAt) {
        this.chatSleepCache.set(key, redisVal.expiresAt);
        return true;
      }
    } catch (_) { }
    return false;
  }

  /**
   * Check if a message was sent by our automated bot system
   * @param {string} sessionId
   * @param {string} messageId
   * @returns {boolean}
   */
  isBotSentMessage(sessionId, messageId) {
    if (!messageId || !this.botSentMessageIds) return false;
    return this.botSentMessageIds.has(`${sessionId}:${messageId}`) || this.botSentMessageIds.has(messageId);
  }

  /**
   * Cache outbound sent message proto in memory for fast getMessage peer sync & retry recovery
   * @param {string} sessionId
   * @param {string} messageId
   * @param {object} messageContent
   */
  cacheSentMessage(sessionId, messageId, messageContent) {
    if (!messageId || !messageContent) return;
    if (!this.sentMessageCache) this.sentMessageCache = new Map();
    this.sentMessageCache.set(`${sessionId}:${messageId}`, messageContent);
    this.sentMessageCache.set(messageId, messageContent);
    if (this.sentMessageCache.size > 10000) {
      const oldest = this.sentMessageCache.keys().next().value;
      if (oldest) this.sentMessageCache.delete(oldest);
    }
  }

  /**
   * Helper to set items in lidPhoneCache with LRU capacity limit (max 5000)
   * and auto-migrate historical chat_memory/user_summaries from LID to real phone number
   */
  setLidPhoneCache(key, value) {
    if (!key || !value) return;
    if (this.lidPhoneCache.size >= 5000) {
      const firstKey = this.lidPhoneCache.keys().next().value;
      if (firstKey) this.lidPhoneCache.delete(firstKey);
    }
    this.lidPhoneCache.set(key, value);

    // Auto-migrate any past chat_memory rows and user_summaries stored with this LID to the real phone number
    const cleanLid = String(key).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    const cleanPhone = String(value).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    if (cleanLid && cleanPhone && cleanLid !== cleanPhone && cleanPhone.length <= 13) {
      query('UPDATE chat_memory SET phone_number = ? WHERE phone_number = ?', [cleanPhone, cleanLid]).catch(() => { });
      (async () => {
        try {
          const lidRows = await query('SELECT id, session_id FROM user_summaries WHERE phone_number = ?', [cleanLid]);
          if (Array.isArray(lidRows)) {
            for (const lr of lidRows) {
              const existingPhone = await query('SELECT id FROM user_summaries WHERE session_id = ? AND phone_number = ? LIMIT 1', [lr.session_id, cleanPhone]);
              if (existingPhone && existingPhone.length > 0) {
                await query('DELETE FROM user_summaries WHERE id = ?', [lr.id]);
              } else {
                await query('UPDATE user_summaries SET phone_number = ? WHERE id = ?', [cleanPhone, lr.id]);
              }
            }
          }
        } catch (e) { }
      })().catch(() => { });
      query('UPDATE ignored_numbers SET phone_number = ? WHERE phone_number = ?', [cleanPhone, cleanLid]).catch(() => { });
      logger.info(`[LID Migration] Auto-converted chat_memory & user_summaries records from LID ${cleanLid} -> Phone ${cleanPhone}`);
    }
  }

  /**
   * Initialize and restore all active sessions from Database on server boot
   */
  async restoreSessions() {
    logger.info('Initializing WhatsApp Baileys Multi-Session Engine...');
    this.isShuttingDown = false;
    try {
      const allSessions = await query(
        `SELECT session_id, phone_number, status FROM sessions`
      );

      const sessionsToRestore = new Set();

      for (const row of allSessions) {
        // 1. If marked as CONNECTED or CONNECTING in DB
        if (row.status === 'CONNECTED' || row.status === 'CONNECTING') {
          sessionsToRestore.add(row.session_id);
          continue;
        }

        // 2. If session has paired credentials on disk
        const sessionDir = path.join(appConfig.paths.sessions, row.session_id);
        const credsPath = path.join(sessionDir, 'creds.json');
        if (fs.existsSync(credsPath)) {
          try {
            const raw = fs.readFileSync(credsPath, 'utf8');
            const creds = JSON.parse(raw);
            if (creds && (creds.registered || creds.me)) {
              logger.info(`[restoreSessions] Found saved credentials for paired session: ${row.session_id} (${row.phone_number || creds.me?.id || 'paired'})`);
              sessionsToRestore.add(row.session_id);
            }
          } catch (e) {
            logger.warn(`[restoreSessions] Error inspecting creds.json for ${row.session_id}: ${e.message}`);
          }
        }
      }

      // 3. Scan filesystem for any session directory with valid credentials
      if (fs.existsSync(appConfig.paths.sessions)) {
        try {
          const diskEntries = fs.readdirSync(appConfig.paths.sessions, { withFileTypes: true });
          for (const entry of diskEntries) {
            if (entry.isDirectory()) {
              const credsPath = path.join(appConfig.paths.sessions, entry.name, 'creds.json');
              if (fs.existsSync(credsPath) && !sessionsToRestore.has(entry.name)) {
                try {
                  const raw = fs.readFileSync(credsPath, 'utf8');
                  const creds = JSON.parse(raw);
                  if (creds && (creds.registered || creds.me)) {
                    logger.info(`[restoreSessions] Found on-disk paired credentials: ${entry.name}`);
                    sessionsToRestore.add(entry.name);
                  }
                } catch (e) { }
              }
            }
          }
        } catch (dirErr) {
          logger.warn(`[restoreSessions] Could not scan sessions directory: ${dirErr.message}`);
        }
      }

      logger.info(`[restoreSessions] Auto-restoring ${sessionsToRestore.size} paired WhatsApp session(s)...`);

      for (const sessionId of sessionsToRestore) {
        logger.info(`[restoreSessions] Auto-connecting session: ${sessionId}`);
        this.initSession(sessionId).catch(err => {
          logger.error(`Failed auto-restoring session ${sessionId}: ${err.message}`);
        });
      }
    } catch (error) {
      logger.error(`Error during session auto-restore: ${error.message}`);
    }
  }

  /**
   * Start Self-Healing Connection Health Watchdog
   * Periodically checks active sessions and auto-reconnects disconnected sockets
   */
  startHealthCheckWatchdog() {
    if (this.healthWatchdogInterval) return;
    logger.info('Starting Baileys WhatsApp Connection Health Watchdog...');
    this.healthWatchdogInterval = setInterval(async () => {
      try {
        const allSessions = await query(
          `SELECT session_id, status FROM sessions`
        );
        for (const row of allSessions) {
          const sess = this.sessions.get(row.session_id);
          const credsPath = path.join(appConfig.paths.sessions, row.session_id, 'creds.json');
          const hasSavedCreds = fs.existsSync(credsPath);

          if ((row.status === 'CONNECTED' || (hasSavedCreds && row.status !== 'DISCONNECTED')) && (!sess || !sess.socket || sess.status === 'DISCONNECTED')) {
            logger.info(`[Watchdog] Auto-healing connection for session: ${row.session_id}`);
            this.initSession(row.session_id).catch(() => { });
          }
        }
      } catch (e) {
        logger.debug(`[Watchdog] Error during health check: ${e.message}`);
      }
    }, 60000);
  }

  /**
   * Resolve the live WhatsApp Web client version (prevents Code 405 rejections from stale GitHub version metadata)
   */
  async getLatestWaVersion() {
    const CACHE_TTL_MS = 15 * 60 * 1000;
    if (this.cachedWaVersion && (Date.now() - this.cachedWaVersion.fetchedAt) < CACHE_TTL_MS) {
      return this.cachedWaVersion.version;
    }

    // 1. Prefer Baileys built-in fetchLatestWaWebVersion (scrapes live sw.js client_revision)
    if (typeof fetchLatestWaWebVersion === 'function') {
      try {
        const vData = await fetchLatestWaWebVersion();
        if (vData?.isLatest && Array.isArray(vData?.version) && vData.version.length === 3) {
          this.cachedWaVersion = { version: vData.version, fetchedAt: Date.now() };
          logger.info(`[Baileys] Resolved live WA Web version via fetchLatestWaWebVersion: [${vData.version.join(', ')}]`);
          return vData.version;
        }
      } catch (e) {
        logger.warn(`[Baileys] fetchLatestWaWebVersion failed: ${e.message}`);
      }
    }

    // 2. Direct sw.js fallback in case older Baileys package lacks fetchLatestWaWebVersion
    try {
      const res = await fetch('https://web.whatsapp.com/sw.js', {
        method: 'GET',
        headers: {
          'sec-fetch-site': 'none',
          'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        }
      });
      if (res.ok) {
        const body = await res.text();
        const match = body.match(/\\?"client_revision\\?":\s*(\d+)/);
        if (match?.[1]) {
          const liveVersion = [2, 3000, Number(match[1])];
          this.cachedWaVersion = { version: liveVersion, fetchedAt: Date.now() };
          logger.info(`[Baileys] Resolved live WA Web version directly from sw.js: [${liveVersion.join(', ')}]`);
          return liveVersion;
        }
      }
    } catch (swErr) {
      logger.warn(`[Baileys] Direct sw.js version fetch failed: ${swErr.message}`);
    }

    // 3. Final fallback to updated baseline
    const fallback = [2, 3000, 1056643362];
    try {
      const vData = await fetchLatestBaileysVersion();
      if (Array.isArray(vData?.version) && vData.version[2] > fallback[2]) {
        return vData.version;
      }
    } catch (e) { }
    return fallback;
  }

  /**
   * Initialize or reconnect a Baileys session
   * @param {string} sessionId 
   * @param {string} [phoneNumber] - Optional phone number for Pairing Code login
   */
  async initSession(sessionId, phoneNumber = null) {
    if (!sessionId) return null;
    if (this.initPromises.has(sessionId)) {
      logger.info(`[initSession] Session ${sessionId} initialization already running, awaiting existing promise.`);
      return this.initPromises.get(sessionId);
    }
    const initTask = this._executeInitSession(sessionId, phoneNumber);
    this.initPromises.set(sessionId, initTask);
    try {
      return await initTask;
    } finally {
      this.initPromises.delete(sessionId);
    }
  }

  async _executeInitSession(sessionId, phoneNumber = null) {
    if (this.sessions.has(sessionId)) {
      const existing = this.sessions.get(sessionId);
      if (existing.socket && existing.status === 'CONNECTED') {
        return existing;
      }
      if (existing.socket) {
        try {
          existing.socket.ev.removeAllListeners();
          existing.socket.end(new Error('Re-initializing session socket'));
        } catch (e) { }
      }
    }

    const sessionDir = path.join(appConfig.paths.sessions, sessionId);
    if (!fs.existsSync(sessionDir)) {
      fs.mkdirSync(sessionDir, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);

    const version = await this.getLatestWaVersion();

    // Persistent retry counter cache per session to prevent E2E pre-key desync ('Waiting for this message')
    if (!this.msgRetryCounterCaches) this.msgRetryCounterCaches = new Map();
    if (!this.msgRetryCounterCaches.has(sessionId)) {
      class MsgRetryCache {
        constructor() {
          this.cache = new Map();
        }
        get(key) {
          return this.cache.get(key);
        }
        set(key, val) {
          this.cache.set(key, val);
          setTimeout(() => this.cache.delete(key), 30 * 60 * 1000);
        }
        del(key) {
          this.cache.delete(key);
        }
      }
      this.msgRetryCounterCaches.set(sessionId, new MsgRetryCache());
    }
    const msgRetryCounterCache = this.msgRetryCounterCaches.get(sessionId);

    const socket = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger)
      },
      msgRetryCounterCache,
      getMessage: async (key) => {
        try {
          if (!key || !key.id) return undefined;
          const keyId = key.id;

          // 1. Fast in-memory cache lookup (check session-prefixed, bare keyId, and remoteJid-prefixed)
          let inMemMsg = this.sentMessageCache?.get(`${sessionId}:${keyId}`) ||
            this.sentMessageCache?.get(keyId) ||
            (key.remoteJid ? this.sentMessageCache?.get(`${key.remoteJid}:${keyId}`) : null);
          if (inMemMsg) {
            return inMemMsg;
          }

          // 2. Exact message_id lookup in messages table (search globally by message_id first)
          const rows = await query(
            'SELECT raw_payload, content, message_type FROM messages WHERE message_id = ? ORDER BY id DESC LIMIT 1',
            [keyId]
          );
          if (rows && rows.length > 0) {
            const row = rows[0];
            if (row.raw_payload) {
              try {
                const parsed = JSON.parse(row.raw_payload);
                if (parsed && parsed.message) {
                  this.cacheSentMessage(sessionId, keyId, parsed.message);
                  return parsed.message;
                }
                if (parsed && (parsed.conversation || parsed.extendedTextMessage || parsed.audioMessage || parsed.imageMessage || parsed.videoMessage || parsed.documentMessage || parsed.stickerMessage || parsed.locationMessage)) {
                  this.cacheSentMessage(sessionId, keyId, parsed);
                  return parsed;
                }
              } catch (e) { }
            }
            if (row.content && typeof row.content === 'string' && row.content.trim()) {
              const fallbackProto = { conversation: row.content.trim() };
              this.cacheSentMessage(sessionId, keyId, fallbackProto);
              return fallbackProto;
            }
          }

          // 3. Exact message_id lookup in chat_memory
          const memRows = await query(
            'SELECT message FROM chat_memory WHERE message_id = ? ORDER BY id DESC LIMIT 1',
            [keyId]
          );
          if (memRows && memRows.length > 0 && memRows[0].message) {
            const memText = String(memRows[0].message).trim();
            if (memText) {
              const memProto = { conversation: memText };
              this.cacheSentMessage(sessionId, keyId, memProto);
              return memProto;
            }
          }

          // 4. Safe retry logging: Never delete contact Signal session files!
          // Deleting session files destroys cryptographic ratchet keys and causes permanent "Waiting for this message"
          const retryCount = msgRetryCounterCache?.get(keyId) || 0;
          if (retryCount > 0) {
            logger.debug(`[Signal Retry] Fulfilling message retry #${retryCount} for keyId=${keyId}, remoteJid=${key.remoteJid || 'unknown'}`);
          }
        } catch (err) {
          logger.warn(`[getMessage Error] sessionId=${sessionId}, keyId=${key?.id}: ${err.message}`);
        }

        // CRITICAL: NEVER return { conversation: '' }!
        // Returning { conversation: '' } causes WhatsApp to treat the message as valid empty text,
        // rendering an empty/blank green bubble on the primary phone.
        // Returning undefined tells Baileys to gracefully handle missing keys without corrupting bubbles.
        return undefined;
      },
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }),
      browser: Browsers.ubuntu('Chrome'),
      generateHighQualityLinkPreview: true,
      // History sync disabled: prevent downloading/importing old chats & messages on connect
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      markOnlineOnConnect: true,
      retryRequestDelayMs: 250
    });

    const sessionData = {
      socket,
      qr: null,
      pairingCode: null,
      status: 'CONNECTING',
      sessionId,
      saveCreds
    };

    this.sessions.set(sessionId, sessionData);
    await this.updateSessionDbStatus(sessionId, 'CONNECTING');

    // Handle Pairing Code request if phone number is supplied
    if (phoneNumber && !socket.authState.creds.registered) {
      setTimeout(async () => {
        try {
          let cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
          if (cleanPhone.length === 10 && /^[6-9]\d{9}$/.test(cleanPhone)) {
            cleanPhone = `91${cleanPhone}`;
          }
          const code = await socket.requestPairingCode(cleanPhone);
          sessionData.pairingCode = code;
          await query('UPDATE sessions SET pairing_code = ? WHERE session_id = ?', [code, sessionId]);
          this.emitWebSocketEvent(sessionId, 'pairing_code', { sessionId, code });
        } catch (err) {
          logger.error(`Error requesting pairing code for ${sessionId}: ${err.message}`);
        }
      }, 3000);
    }

    // Credentials Update & Push Name Sync
    socket.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch (saveErr) {
        logger.warn(`[saveCreds Error] session ${sessionId}: ${saveErr.message}`);
      }
      try {
        const pName = socket.user?.name || socket.authState?.creds?.me?.name;
        if (pName) {
          const kolkataNow = getKolkataDateTime();
          await query(
            `UPDATE devices SET pushname = ?, last_seen = ? WHERE session_id = ?`,
            [pName, kolkataNow, sessionId]
          );
        }
      } catch (e) { }
    });

    // Connection Status Update
    socket.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          const qrDataUrl = await QRCode.toDataURL(qr);
          sessionData.qr = qrDataUrl;
          await query('UPDATE sessions SET qr_code = ? WHERE session_id = ?', [qrDataUrl, sessionId]);
          this.emitWebSocketEvent(sessionId, 'qr_update', { sessionId, qr: qrDataUrl });
        } catch (err) {
          logger.error(`Error rendering QR Code: ${err.message}`);
        }
      }

      if (connection === 'open') {
        sessionData.status = 'CONNECTED';
        sessionData.qr = null;
        sessionData.pairingCode = null;
        if (this.reconnectAttempts405) this.reconnectAttempts405.delete(sessionId);
        if (this.qrTimeoutAttempts) this.qrTimeoutAttempts.delete(sessionId);

        const phone = socket.user?.id ? socket.user.id.split(':')[0] : null;
        sessionData.phoneNumber = phone;

        await query(
          'UPDATE sessions SET status = "CONNECTED", qr_code = NULL, pairing_code = NULL, auto_reply = 1, gemini_enabled = 1, phone_number = ? WHERE session_id = ?',
          [phone, sessionId]
        );

        // Duplicate Phone Number Guard: prevent the same WhatsApp number from replying twice across multiple sessions
        if (phone) {
          try {
            const dupes = await query(
              'SELECT session_id FROM sessions WHERE phone_number = ? AND session_id != ? AND status = "CONNECTED"',
              [phone, sessionId]
            );
            if (dupes && dupes.length > 0) {
              for (const d of dupes) {
                logger.warn(`⚠️ [Duplicate Phone Guard] Phone +${phone} connected on ${sessionId}. Disconnecting older duplicate session ${d.session_id} to prevent double AI replies.`);
                const dupeSess = this.sessions.get(d.session_id);
                if (dupeSess) {
                  dupeSess.isDuplicateReplaced = true;
                }
                await this.disconnectSession(d.session_id).catch(() => {});
                this.emitWebSocketEvent(d.session_id, 'connection_status', {
                  sessionId: d.session_id,
                  status: 'DISCONNECTED',
                  reason: `Duplicate connection replaced by ${sessionId}`
                });
              }
            }
          } catch (dupErr) {
            logger.warn(`[Duplicate Phone Guard Warning]: ${dupErr.message}`);
          }
        }

        // Record & track device hardware specs in devices table
        try {
          const rawPlatform = socket.authState?.creds?.platform || 'android';
          const platformName = (rawPlatform === 'smbi' || rawPlatform === 'iphone') ? 'iOS (iPhone)' : ((rawPlatform === 'smba' || rawPlatform === 'android') ? 'Android' : (rawPlatform.charAt(0).toUpperCase() + rawPlatform.slice(1)));
          const pushName = socket.user?.name || socket.authState?.creds?.me?.name || 'WhatsApp User';
          const userAgent = `WhatsApp Platform / Chrome 120 (${platformName})`;
          const kolkataNow = getKolkataDateTime();

          await query(
            `INSERT INTO devices (session_id, platform, pushname, user_agent, last_seen)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               platform = VALUES(platform),
               pushname = VALUES(pushname),
               user_agent = VALUES(user_agent),
               last_seen = VALUES(last_seen)`,
            [sessionId, platformName, pushName, userAgent, kolkataNow]
          );
          logger.info(`[Device Telemetry] Updated device profile for ${sessionId}: ${platformName} | "${pushName}"`);
        } catch (dErr) {
          logger.warn(`Failed to update devices table: ${dErr.message}`);
        }

        // Fetch & cache session owner DP
        try {
          const userJid = socket.user?.id ? formatJid(socket.user.id) : null;
          if (userJid) {
            const dpUrl = await socket.profilePictureUrl(userJid, 'image').catch(() => null);
            if (dpUrl) {
              sessionData.imgUrl = dpUrl;
              await query(
                `INSERT INTO contacts (session_id, jid, name, img_url)
                 VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE img_url = VALUES(img_url)`,
                [sessionId, userJid, pushName, dpUrl]
              );
            }
          }
        } catch (dpErr) { }

        logger.info(`Session [${sessionId}] connected successfully (${phone})`);
        this.emitWebSocketEvent(sessionId, 'connection_status', { sessionId, status: 'CONNECTED', phone });

        // Trigger Webhook & Plugins
        webhookService.dispatch(sessionId, 'connection.update', { sessionId, status: 'CONNECTED', phone });
        pluginService.triggerHook('onConnectionChange', { sessionId, status: 'CONNECTED' });
      } else if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isReplaced = statusCode === DisconnectReason.connectionReplaced || statusCode === 440 || Boolean(sessionData.isDuplicateReplaced);

        sessionData.status = 'DISCONNECTED';
        if (!this.isShuttingDown) {
          await this.updateSessionDbStatus(sessionId, 'DISCONNECTED');
        } else {
          logger.info(`[Shutdown] Preserving active session status for ${sessionId} in DB across server restart.`);
        }
        try {
          const kolkataNow = getKolkataDateTime();
          await query(`UPDATE devices SET last_seen = ? WHERE session_id = ?`, [kolkataNow, sessionId]);
        } catch (e) { }

        this.emitWebSocketEvent(sessionId, 'connection_status', { sessionId, status: 'DISCONNECTED', statusCode });

        webhookService.dispatch(sessionId, 'connection.update', { sessionId, status: 'DISCONNECTED', statusCode });
        pluginService.triggerHook('onConnectionChange', { sessionId, status: 'DISCONNECTED' });

        if (isLoggedOut) {
          logger.warn(`Session [${sessionId}] logged out by WhatsApp app. Removing auth files.`);
          this.sessions.delete(sessionId);
          if (fs.existsSync(sessionDir)) {
            fs.rmSync(sessionDir, { recursive: true, force: true });
          }
        } else if (isReplaced) {
          logger.warn(`Session [${sessionId}] connection replaced by another active process or device (Code ${statusCode || 440}). Stopping reconnect loop.`);
          if (sessionData.socket) {
            try { sessionData.socket.ev.removeAllListeners(); } catch (e) { }
          }
          this.sessions.delete(sessionId);
        } else {
          const isUnregisteredQrTimeout = statusCode === 408 && !socket.authState?.creds?.registered;
          if (isUnregisteredQrTimeout) {
            if (!this.qrTimeoutAttempts) this.qrTimeoutAttempts = new Map();
            const qrAttempts = (this.qrTimeoutAttempts.get(sessionId) || 0) + 1;
            this.qrTimeoutAttempts.set(sessionId, qrAttempts);
            if (qrAttempts >= 2) {
              logger.info(`Session [${sessionId}] QR pairing timed out (${qrAttempts}x Code 408) while unregistered. Stopping background QR loop until user clicks Connect.`);
              if (sessionData.socket) {
                try { sessionData.socket.ev.removeAllListeners(); } catch (e) { }
              }
              this.sessions.delete(sessionId);
              this.qrTimeoutAttempts.delete(sessionId);
              return;
            }
          }

          if (!this.reconnectAttempts405) this.reconnectAttempts405 = new Map();
          if (statusCode === 405) {
            this.cachedWaVersion = null;
          }
          const attempts = statusCode === 405 ? ((this.reconnectAttempts405.get(sessionId) || 0) + 1) : 0;
          if (statusCode === 405) {
            this.reconnectAttempts405.set(sessionId, attempts);
          } else {
            this.reconnectAttempts405.delete(sessionId);
          }
          const retryDelayMs = statusCode === 405 ? Math.min(30000, 5000 * attempts) : 5000;
          logger.info(`Session [${sessionId}] closed (Code ${statusCode || 'N/A'}). Reconnecting in ${retryDelayMs / 1000}s...`);
          setTimeout(() => this.initSession(sessionId), retryDelayMs);
        }
      }
    });

    // Incoming Messages Upsert Event Listener
    socket.ev.on('messages.upsert', async ({ messages }) => {
      for (const msg of messages) {
        if (!msg.message) continue;

        const messageId = msg.key.id;
        const dedupKey = messageId ? `${sessionId}:${messageId}` : null;

        // Deduplication check: skip if messageId was already processed for this specific session
        if (dedupKey && this.processedMsgCache.has(dedupKey)) {
          logger.debug(`[Deduplication] Message ${messageId} already processed for session ${sessionId}. Skipping duplicate trigger.`);
          continue;
        }

        if (dedupKey) {
          this.processedMsgCache.add(dedupKey);
          if (this.processedMsgCache.size > 5000) {
            const firstKey = this.processedMsgCache.values().next().value;
            this.processedMsgCache.delete(firstKey);
          }
        }

        const fromJid = msg.key.remoteJid;
        const isFromMe = Boolean(msg.key.fromMe);
        const timestamp = msg.messageTimestamp;

        // Extract text message content & smart quoted text context
        const rawContent = extractMessageText(msg);
        const content = await formatSmartQuotedContent(sessionId, msg, rawContent, socket);

        logger.info(`[Msg Received] Session: ${sessionId} | From: ${fromJid} | senderPn: ${msg.key.senderPn || 'N/A'} | isFromMe: ${isFromMe} | Text: "${content}"`);

        const isLiveLoc = Boolean(
          msg.message?.liveLocationMessage ||
          msg.message?.ephemeralMessage?.message?.liveLocationMessage ||
          msg.message?.viewOnceMessage?.message?.liveLocationMessage ||
          msg.message?.viewOnceMessageV2?.message?.liveLocationMessage
        );
        const isLoc = Boolean(
          msg.message?.locationMessage ||
          msg.message?.ephemeralMessage?.message?.locationMessage ||
          msg.message?.viewOnceMessage?.message?.locationMessage ||
          msg.message?.viewOnceMessageV2?.message?.locationMessage
        );
        const msgType = isLiveLoc ? 'live_location' : (isLoc ? 'location' : 'text');

        // Store message in MySQL database
        await query(
          `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'DELIVERED', ?, ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status), raw_payload = VALUES(raw_payload)`,
          [sessionId, messageId, fromJid, msg.key.participant || fromJid, isFromMe ? 1 : 0, msgType, content, timestamp, JSON.stringify(msg)]
        );

        // WhatsApp Status Stories Handler (Incognito Status Saver Vault)
        if (fromJid === 'status@broadcast') {
          try {
            const statusSaverService = require('./statusSaver.service');
            statusSaverService.handleIncomingStatus(sessionId, msg, socket).catch(err => {
              logger.error(`[StatusSaver Hook] Error processing status: ${err.message}`);
            });
          } catch (stErr) {
            logger.error(`[StatusSaver Hook] Load error: ${stErr.message}`);
          }
          continue;
        }

        if (msg.message && messageId) {
          this.cacheSentMessage(sessionId, messageId, msg.message);
        }

        // Resolve true phone number first for reliable webhook delivery, multi-session ignored check and memory recording
        const resolvedPhone = await this.resolvePhoneNumber(sessionId, msg, socket);

        // Auto-save & update contact display name from message pushName
        const senderPushName = (msg.pushName && String(msg.pushName).trim()) ? String(msg.pushName).trim() : null;
        if (senderPushName && !isFromMe && fromJid && !fromJid.endsWith('@broadcast')) {
          const mainJid = resolvedPhone ? `${resolvedPhone}@s.whatsapp.net` : fromJid;
          const altLid = fromJid.endsWith('@lid') ? fromJid : (msg.key.participantAlt || null);
          if (mainJid && (mainJid.endsWith('@s.whatsapp.net') || mainJid.endsWith('@c.us'))) {
            try {
              await query(
                `INSERT INTO contacts (session_id, jid, lid, notify_name)
                 VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE 
                   notify_name = COALESCE(NULLIF(VALUES(notify_name), ''), notify_name),
                   lid = COALESCE(VALUES(lid), lid)`,
                [sessionId, mainJid, altLid, senderPushName]
              );
              // If fromJid was a LID and we resolved its real phone, clean up any old orphan @lid row in contacts
              if (fromJid !== mainJid && fromJid.endsWith('@lid')) {
                await query('DELETE FROM contacts WHERE session_id = ? AND jid = ?', [sessionId, fromJid]).catch(() => { });
              }

              // Asynchronously fetch & cache contact's WhatsApp DP if missing
              if (socket && mainJid && !mainJid.endsWith('@g.us') && !mainJid.endsWith('@broadcast')) {
                setTimeout(async () => {
                  try {
                    const cleanSenderDigits = resolvedPhone || mainJid.split('@')[0].split(':')[0];
                    const [existing] = await query(
                      `SELECT img_url FROM contacts WHERE session_id = ? AND (jid = ? OR jid LIKE ?) AND img_url IS NOT NULL AND img_url != '' LIMIT 1`,
                      [sessionId, mainJid, `%${cleanSenderDigits}%`]
                    );
                    if (!existing?.img_url) {
                      let dpUrl = await socket.profilePictureUrl(mainJid, 'image').catch(() => null);
                      if (!dpUrl) dpUrl = await socket.profilePictureUrl(mainJid, 'preview').catch(() => null);
                      if (dpUrl) {
                        await query(
                          `UPDATE contacts SET img_url = ? WHERE session_id = ? AND (jid = ? OR jid LIKE ?)`,
                          [dpUrl, sessionId, mainJid, `%${cleanSenderDigits}%`]
                        );
                      }
                    }
                  } catch (e) { }
                }, 200);
              }
            } catch (cErr) { }
          }
        }

        // Notify Webhooks & Plugins with real resolved phone number
        webhookService.dispatch(sessionId, 'message.upsert', { sessionId, message: msg, senderPhone: resolvedPhone, content });
        pluginService.triggerHook('onMessageReceived', { sessionId, message: msg, content, senderPhone: resolvedPhone });

        const myJid = socket?.user?.id || '';
        const myPhone = normalizePhoneNumber(myJid);
        const candidateSenders = [
          resolvedPhone,
          msg.key.participant,
          msg.key.remoteJid,
          msg.key.senderPn,
          msg.key.remoteJidAlt,
          msg.key.participantAlt
        ].filter(Boolean).filter(cand => {
          const norm = normalizePhoneNumber(cand);
          return norm && norm !== myPhone;
        });

        if (!isFromMe) {
          let isIgnored = false;
          let matchedNumber = resolvedPhone || '';

          for (const cand of candidateSenders) {
            if (await ignoredNumberService.isNumberIgnored(cand, sessionId)) {
              isIgnored = true;
              if (!matchedNumber) matchedNumber = normalizePhoneNumber(cand);
              break;
            }
          }

          if (isIgnored) {
            // Check if user is attempting to unblock or re-enable service
            const cleanCheck = (content || '').trim().toUpperCase();
            const isUnblockIntent = /^(?:START|UNSTOP|UNBLOCK|RESUME|ALERT\s*ON|JOB\s*ALERT|START\s*CHAT|চালু)\b/i.test(cleanCheck);

            if (isUnblockIntent && matchedNumber) {
              logger.info(`[Auto-Unblock] Ignored number ${matchedNumber} sent "${cleanCheck}". Removing from ignored_numbers...`);
              await ignoredNumberService.removeIgnoredNumber(matchedNumber).catch(() => {});
              isIgnored = false;
            } else {
              logger.info(`Ignored number ${matchedNumber}: Saving message/media to chat_memory & print_queue without AI auto-reply`);

            if (matchedNumber && matchedNumber.length <= 20) {
              try {
                // Detect media type and build a memory-friendly label
                const docMsg = msg.message?.documentMessage || msg.message?.ephemeralMessage?.message?.documentMessage || msg.message?.viewOnceMessageV2?.message?.documentMessage;
                const audioMsg = msg.message?.audioMessage || msg.message?.ephemeralMessage?.message?.audioMessage || msg.message?.viewOnceMessageV2?.message?.audioMessage;
                const imageMsg = msg.message?.imageMessage || msg.message?.viewOnceMessageV2?.message?.imageMessage || msg.message?.ephemeralMessage?.message?.imageMessage;
                const videoMsg = msg.message?.videoMessage || msg.message?.viewOnceMessageV2?.message?.videoMessage || msg.message?.ephemeralMessage?.message?.videoMessage;

                let memoryText = content || null;

                let savedMedia = { fileName: null, filePath: null, fileSize: null };

                if (docMsg) {
                  const rawFileName = docMsg.fileName || docMsg.caption || 'document';
                  memoryText = `📄 Sent a document: ${rawFileName}`;
                  try {
                    const buffer = await downloadMediaMessage(msg, 'buffer', {});
                    if (buffer) {
                      savedMedia = saveIncomingMedia(buffer, rawFileName, docMsg.mimetype || 'application/pdf');
                      this.handleAutoPrintQueue(sessionId, matchedNumber, fromJid, docMsg, buffer, matchedNumber).catch(err => {
                        logger.error(`Error saving ignored number document to print queue: ${err.message}`);
                      });
                    }
                  } catch (dErr) {
                    logger.warn(`Failed to download ignored number document for print queue: ${dErr.message}`);
                  }
                } else if (imageMsg) {
                  const caption = imageMsg.caption || content || '';
                  memoryText = caption ? `📷 Sent a photo: ${caption}` : '📷 Sent a photo.';
                  try {
                    const buffer = await downloadMediaMessage(msg, 'buffer', {});
                    if (buffer) {
                      const mimeType = imageMsg.mimetype || 'image/jpeg';
                      savedMedia = saveIncomingMedia(buffer, `photo_${Date.now()}.jpg`, mimeType);
                      this.handleAutoPrintQueue(sessionId, matchedNumber, fromJid, { fileName: `photo_${Date.now()}.jpg`, mimetype: mimeType, caption }, buffer, matchedNumber).catch(err => {
                        logger.error(`Error saving ignored number photo to print queue: ${err.message}`);
                      });
                    }
                  } catch (iErr) {
                    logger.warn(`Failed to download ignored number image for print queue: ${iErr.message}`);
                  }
                } else if (videoMsg) {
                  const caption = videoMsg.caption || content || '';
                  memoryText = caption ? `📹 Sent a video: ${caption}` : '📹 Sent a video.';
                  try {
                    const buffer = await downloadMediaMessage(msg, 'buffer', {});
                    if (buffer) {
                      savedMedia = saveIncomingMedia(buffer, 'video.mp4', videoMsg.mimetype || 'video/mp4');
                    }
                  } catch (vErr) { }
                } else if (audioMsg) {
                  memoryText = '🎙️ Sent a voice note.';
                  try {
                    const buffer = await downloadMediaMessage(msg, 'buffer', {});
                    if (buffer) {
                      savedMedia = saveIncomingMedia(buffer, 'voice_note.ogg', audioMsg.mimetype || 'audio/ogg');
                    }
                  } catch (aErr) { }
                }

                if (memoryText) {
                  const ignoredQuotedInfo = extractQuotedInfo(msg);
                  await memoryService.addMessage(sessionId, matchedNumber, 'user', memoryText, {
                    message_id: msg.key?.id || null,
                    message_timestamp: msg.messageTimestamp || null,
                    message_type: docMsg ? 'document' : (imageMsg ? 'image' : (videoMsg ? 'video' : (audioMsg ? 'audio' : 'text'))),
                    file_path: savedMedia.filePath,
                    file_name: savedMedia.fileName || docMsg?.fileName || docMsg?.caption || imageMsg?.fileName || null,
                    mime_type: docMsg?.mimetype || imageMsg?.mimetype || videoMsg?.mimetype || audioMsg?.mimetype || null,
                    file_size: savedMedia.fileSize || docMsg?.fileLength || imageMsg?.fileLength || videoMsg?.fileLength || audioMsg?.fileLength || null,
                    quoted_message_id: ignoredQuotedInfo?.stanzaId || null
                  });
                }
              } catch (memErr) {
                logger.warn(`[Ignored] Failed to save media/message to chat_memory for ${matchedNumber}: ${memErr.message}`);
              }
              }
              continue;
            }
          }
        }

        // Gemini AI Auto Reply trigger (only for direct 1-on-1 chats, excluding status@broadcast & groups)
        const isDirectChat = !fromJid.endsWith('@g.us') && !fromJid.endsWith('@newsletter') && !fromJid.includes('status@broadcast');

        // Record Manual Outbound Messages (sent by owner via phone or web) into chat_memory for full AI context & live chat sync
        if (isFromMe && isDirectChat) {
          // If this message was sent by our bot system, skip recording it again to prevent duplicate rows
          if (msg.key?.id && this.isBotSentMessage(sessionId, msg.key.id)) {
            continue;
          }
          try {
            let targetNumber = await this.resolvePhoneNumber(sessionId, msg, socket);
            if (!targetNumber && fromJid) {
              targetNumber = normalizePhoneNumber(fromJid) || String(fromJid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
            }

            if (targetNumber && targetNumber.length >= 14) {
              try {
                const contactRow = await query(
                  `SELECT jid FROM contacts WHERE session_id = ? AND (lid LIKE ? OR jid LIKE ?) LIMIT 1`,
                  [sessionId, `%${targetNumber}%`, `%${targetNumber}%`]
                );
                if (contactRow && contactRow.length > 0 && contactRow[0].jid) {
                  const p = normalizePhoneNumber(contactRow[0].jid);
                  if (p && p.length <= 13) targetNumber = p;
                }
              } catch (e) { }
            }

            if (targetNumber && targetNumber.length <= 20) {
              const docMsg = msg.message?.documentMessage || msg.message?.ephemeralMessage?.message?.documentMessage || msg.message?.viewOnceMessageV2?.message?.documentMessage;
              const audioMsg = msg.message?.audioMessage || msg.message?.ephemeralMessage?.message?.audioMessage || msg.message?.viewOnceMessageV2?.message?.audioMessage;
              const imageMsg = msg.message?.imageMessage || msg.message?.viewOnceMessageV2?.message?.imageMessage || msg.message?.ephemeralMessage?.message?.imageMessage;
              const videoMsg = msg.message?.videoMessage || msg.message?.viewOnceMessageV2?.message?.videoMessage || msg.message?.ephemeralMessage?.message?.videoMessage;

              let memoryText = content || null;
              let savedMedia = { fileName: null, filePath: null, fileSize: null };

              if (docMsg) {
                const rawFileName = docMsg.fileName || docMsg.caption || 'document.pdf';
                memoryText = `📄 Sent a document: ${rawFileName}`;
                try {
                  const buffer = await downloadMediaMessage(msg, 'buffer', {});
                  if (buffer) {
                    savedMedia = saveIncomingMedia(buffer, rawFileName, docMsg.mimetype || 'application/pdf');
                  }
                } catch (dErr) {
                  logger.warn(`Failed to download outbound document: ${dErr.message}`);
                }
              } else if (imageMsg) {
                const caption = imageMsg.caption || content || '';
                memoryText = caption ? `📷 Sent a photo: ${caption}` : '📷 Sent a photo.';
                try {
                  const buffer = await downloadMediaMessage(msg, 'buffer', {});
                  if (buffer) {
                    const mimeType = imageMsg.mimetype || 'image/jpeg';
                    savedMedia = saveIncomingMedia(buffer, `photo_${Date.now()}.jpg`, mimeType);
                  }
                } catch (iErr) {
                  logger.warn(`Failed to download outbound photo: ${iErr.message}`);
                }
              } else if (videoMsg) {
                const caption = videoMsg.caption || content || '';
                memoryText = caption ? `📹 Sent a video: ${caption}` : '📹 Sent a video.';
                try {
                  const buffer = await downloadMediaMessage(msg, 'buffer', {});
                  if (buffer) {
                    savedMedia = saveIncomingMedia(buffer, 'video.mp4', videoMsg.mimetype || 'video/mp4');
                  }
                } catch (vErr) {
                  logger.warn(`Failed to download outbound video: ${vErr.message}`);
                }
              } else if (audioMsg) {
                memoryText = '🎙️ Sent a voice note.';
                try {
                  const buffer = await downloadMediaMessage(msg, 'buffer', {});
                  if (buffer) {
                    savedMedia = saveIncomingMedia(buffer, 'voice_note.ogg', audioMsg.mimetype || 'audio/ogg');
                  }
                } catch (aErr) {
                  logger.warn(`Failed to download outbound voice note: ${aErr.message}`);
                }
              }

              if (memoryText && memoryText.trim()) {
                const trimmed = memoryText.trim();
                // Check if message was already recorded in chat_memory by message_id
                let isAlreadySaved = false;
                if (msg.key?.id) {
                  const existingMsg = await query(
                    `SELECT id FROM chat_memory WHERE session_id = ? AND message_id = ? LIMIT 1`,
                    [sessionId, msg.key.id]
                  );
                  if (existingMsg && existingMsg.length > 0) {
                    isAlreadySaved = true;
                  }
                }

                if (!isAlreadySaved) {
                  const outboundQuoted = extractQuotedInfo(msg);
                  await memoryService.addMessage(sessionId, targetNumber, 'model', trimmed, {
                    message_id: msg.key?.id || null,
                    message_timestamp: msg.messageTimestamp || null,
                    message_type: docMsg ? 'document' : (imageMsg ? 'image' : (videoMsg ? 'video' : (audioMsg ? 'audio' : 'text'))),
                    file_path: savedMedia.filePath,
                    file_name: savedMedia.fileName || docMsg?.fileName || docMsg?.caption || imageMsg?.fileName || null,
                    mime_type: docMsg?.mimetype || imageMsg?.mimetype || videoMsg?.mimetype || audioMsg?.mimetype || null,
                    file_size: savedMedia.fileSize || docMsg?.fileLength || imageMsg?.fileLength || videoMsg?.fileLength || audioMsg?.fileLength || null,
                    quoted_message_id: outboundQuoted?.stanzaId || null
                  });
                  logger.info(`[Outbound Memory] Saved manual owner message to chat_memory for ${targetNumber}: "${trimmed.substring(0, 60)}" (File: ${savedMedia.filePath || 'None'})`);
                }
              }
            } else {
              logger.warn(`[Outbound Memory] Could not resolve valid target phone number for manual message to ${fromJid} (resolved: "${targetNumber || 'N/A'}")`);
            }
          } catch (outErr) {
            logger.warn(`[Outbound Memory] Failed to save manual message to chat_memory: ${outErr.message}`);
          }
          continue;
        }

        if (!isFromMe && isDirectChat) {
          const targetNumber = await this.resolvePhoneNumber(sessionId, msg, socket);
          const validPhoneJid = targetNumber ? formatJid(targetNumber) : null;

          // CRITICAL E2EE FIX: Always reply to the exact conversation JID (fromJid) where the incoming message originated!
          // When users message a WhatsApp Business account, WhatsApp assigns an @lid identity to their chat.
          // Replying to validPhoneJid (@s.whatsapp.net) instead of fromJid (@lid) breaks E2EE decryption on LID-enabled phones,
          // resulting in "Waiting for this message. This may take a while."
          // By using fromJid as primaryJid, replies are always sent on the exact active encryption channel!
          const primaryJid = fromJid;
          const fallbackJid = validPhoneJid && validPhoneJid !== fromJid ? validPhoneJid : (msg.key.senderPn || msg.key.remoteJidAlt || null);

          // 1st-Message-Of-The-Day Special Day / Festival Greeting Hook (Strict India/Kolkata IST Date)
          try {
            const specialGreetingService = require('./specialGreeting.service');
            await specialGreetingService.checkAndSendGreeting(this, sessionId, targetNumber, primaryJid, fallbackJid);
          } catch (gErr) {
            logger.warn(`[Special Greeting] Check error: ${gErr.message}`);
          }

          // Snapshot the clean quote WAMessage reference BEFORE downloading media
          const quotedRef = JSON.parse(JSON.stringify(msg));

          // Check if message contains a Document file (PDF, DOCX, TXT, etc.)
          const docMsg = msg.message?.documentMessage || msg.message?.ephemeralMessage?.message?.documentMessage || msg.message?.viewOnceMessageV2?.message?.documentMessage;

          if (docMsg) {
            try {
              logger.info(`[Document Received] Session: ${sessionId} | Processing print queue order & AI reply...`);
              const buffer = await downloadMediaMessage(msg, 'buffer', {});
              if (buffer) {
                const docBase64 = buffer.toString('base64');
                const mimeType = docMsg.mimetype || 'application/pdf';
                this.handleAutoPrintQueue(sessionId, primaryJid, fallbackJid, docMsg, buffer, targetNumber, quotedRef).catch(err => {
                  logger.error(`Error in handleAutoPrintQueue: ${err.message}`);
                });
                // AI multimodal document reply with quoted mark on the document (passes buffer for Excel parsing)
                this.handleAutoReplyDocument(sessionId, primaryJid, fallbackJid, docMsg, docBase64, mimeType, targetNumber, quotedRef, buffer).catch(err => {
                  logger.error(`Error in handleAutoReplyDocument: ${err.message}`);
                });
                continue;
              }
            } catch (docErr) {
              logger.error(`Error downloading document for print queue: ${docErr.message}`);
            }
          }

          // Check if message contains an audio voice note
          const audioMsg = msg.message?.audioMessage || msg.message?.ephemeralMessage?.message?.audioMessage || msg.message?.viewOnceMessageV2?.message?.audioMessage;

          if (audioMsg) {
            try {
              logger.info(`[Voice Note Received] Session: ${sessionId} | Downloading audio for Gemini Audio analysis...`);
              const buffer = await downloadMediaMessage(msg, 'buffer', {});
              if (buffer) {
                const audioBase64 = buffer.toString('base64');
                const mimeType = audioMsg.mimetype || 'audio/ogg';
                this.handleAutoReplyAudio(sessionId, primaryJid, fallbackJid, audioBase64, mimeType, targetNumber, quotedRef, buffer).catch(err => {
                  logger.error(`Error in handleAutoReplyAudio: ${err.message}`);
                });
                continue;
              }
            } catch (audErr) {
              logger.error(`Error downloading voice note for Gemini Audio: ${audErr.message}`);
            }
          }

          // Check if message contains an image photo
          const imageMsg = msg.message?.imageMessage || msg.message?.viewOnceMessageV2?.message?.imageMessage || msg.message?.ephemeralMessage?.message?.imageMessage;

          if (imageMsg) {
            try {
              logger.info(`[Photo Received] Session: ${sessionId} | Downloading image for Print Queue & Gemini Vision...`);
              const buffer = await downloadMediaMessage(msg, 'buffer', {});
              if (buffer) {
                const imageBase64 = buffer.toString('base64');
                const caption = imageMsg.caption || content || '';
                const mimeType = imageMsg.mimetype || 'image/jpeg';
                this.handleAutoPrintQueue(sessionId, primaryJid, fallbackJid, { fileName: `photo_${Date.now()}.jpg`, mimetype: mimeType, caption }, buffer, targetNumber, quotedRef).catch(err => {
                  logger.error(`Error in handleAutoPrintQueue image: ${err.message}`);
                });

                // Check for direct Photo-to-Style Transformation command (@ghibli, @anime, @pixar, etc.)
                if (this.isStyleTransformRequest(caption)) {
                  this.handlePhotoStyleTransformation(sessionId, primaryJid, fallbackJid, imageBase64, mimeType, caption, targetNumber, quotedRef).catch(err => {
                    logger.error(`Error in handlePhotoStyleTransformation: ${err.message}`);
                  });
                  continue;
                }

                this.handleAutoReplyImage(sessionId, primaryJid, fallbackJid, caption, imageBase64, mimeType, targetNumber, quotedRef, buffer).catch(err => {
                  logger.error(`Error in handleAutoReplyImage: ${err.message}`);
                });
                continue;
              }
            } catch (imgErr) {
              logger.error(`Error downloading image for Gemini Vision: ${imgErr.message}`);
            }
          }

          // Check if message contains a video file (<= 20MB)
          const videoMsg = msg.message?.videoMessage || msg.message?.viewOnceMessageV2?.message?.videoMessage || msg.message?.ephemeralMessage?.message?.videoMessage;

          if (videoMsg) {
            try {
              const caption = videoMsg.caption || content || '';
              const mimeType = videoMsg.mimetype || 'video/mp4';
              const MAX_VIDEO_BYTES = 20 * 1024 * 1024; // 20 MB

              if (videoMsg.fileLength && Number(videoMsg.fileLength) > MAX_VIDEO_BYTES) {
                logger.info(`[Video Received] Video file (${(Number(videoMsg.fileLength) / 1024 / 1024).toFixed(1)} MB) exceeds 20MB limit. Skipping Gemini video analysis.`);
              } else {
                logger.info(`[Video Received] Session: ${sessionId} | Downloading video for Gemini Video analysis...`);
                const buffer = await downloadMediaMessage(msg, 'buffer', {});
                if (buffer) {
                  if (buffer.length <= MAX_VIDEO_BYTES) {
                    const videoBase64 = buffer.toString('base64');
                    this.handleAutoReplyVideo(sessionId, primaryJid, fallbackJid, caption, videoBase64, mimeType, targetNumber, quotedRef, buffer).catch(err => {
                      logger.error(`Error in handleAutoReplyVideo: ${err.message}`);
                    });
                    continue;
                  } else {
                    logger.info(`[Video Received] Downloaded video buffer (${(buffer.length / 1024 / 1024).toFixed(1)} MB) exceeds 20MB. Skipping.`);
                  }
                }
              }
            } catch (vidErr) {
              logger.error(`Error downloading video for Gemini Video: ${vidErr.message}`);
            }
          }

          // Text message auto-reply
          if (content) {
            this.handleAutoReply(sessionId, primaryJid, fallbackJid, content, targetNumber, null, msg).catch(err => {
              logger.error(`Error in handleAutoReply text: ${err.message}`);
            });
          }
        }
      }
    });

    // Call Events Listener (Smart Missed Call & Call Reject Handling)
    socket.ev.on('call', async (calls) => {
      for (const call of calls) {
        if (!call) continue;

        logger.info(`[Call Event] Session: ${sessionId} | ID: ${call.id} | From: ${call.from || call.chatId} | Status: ${call.status} | isVideo: ${call.isVideo}`);

        // Auto reject call if session has auto_reject_calls enabled
        if (call.status === 'offer') {
          try {
            const sessRows = await query('SELECT auto_reject_calls FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
            if (sessRows.length > 0 && sessRows[0].auto_reject_calls) {
              await socket.rejectCall(call.id, call.from);
              logger.info(`[Auto Reject Call] Rejected incoming call from ${call.from} on session ${sessionId}`);
            }
          } catch (rejErr) {
            logger.debug(`[Auto Reject Call Error]: ${rejErr.message}`);
          }
        }

        // Trigger smart AI missed-call auto-reply when call ended/timed-out/rejected/terminated
        if (call.status === 'timeout' || call.status === 'reject' || call.status === 'terminate' || (!['offer', 'ringing', 'accept'].includes(call.status))) {
          this.handleMissedCallReply(sessionId, call).catch(err => {
            logger.error(`Error in handleMissedCallReply: ${err.message}`);
          });
        }
      }
    });

    // Messages Status Updates (Read/Delivered receipts)
    socket.ev.on('messages.update', async (updates) => {
      for (const update of updates) {
        const { key, update: msgUpdate } = update;
        let statusStr = null;
        if (msgUpdate.status === 2) statusStr = 'SENT';
        if (msgUpdate.status === 3) statusStr = 'DELIVERED';
        if (msgUpdate.status === 4) statusStr = 'READ';

        if (statusStr) {
          await query(
            'UPDATE messages SET status = ? WHERE session_id = ? AND message_id = ?',
            [statusStr, sessionId, key.id]
          );
          webhookService.dispatch(sessionId, 'messages.update', { sessionId, messageId: key.id, status: statusStr });
        }
      }
    });

    // WhatsApp History Synchronization Listener (Disabled)
    socket.ev.on('messaging-history.set', async ({ chats, contacts, messages, isLatest }) => {
      logger.debug(`[History Sync] Session ${sessionId}: History sync is disabled (skipped ${contacts?.length || 0} contacts, ${chats?.length || 0} chats, ${messages?.length || 0} messages).`);
    });

    // Contact Updates & LID Synchronization Listener
    socket.ev.on('contacts.upsert', async (contacts) => {
      for (const contact of contacts) {
        if (!contact) continue;
        const jid = contact.id;
        const lid = contact.lid;
        const name = contact.name || contact.notify || contact.verifiedName || null;

        if (lid && jid && jid.endsWith('@s.whatsapp.net')) {
          const lidStr = String(lid).split('@')[0].split(':')[0];
          const phone = normalizePhoneNumber(jid);
          if (lidStr && phone) {
            this.setLidPhoneCache(lidStr, phone);
          }
        }

        if (jid && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@c.us'))) {
          try {
            await query(
              `INSERT INTO contacts (session_id, jid, lid, name, notify_name, verified_name)
               VALUES (?, ?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE 
                 lid = COALESCE(VALUES(lid), lid),
                 name = COALESCE(NULLIF(VALUES(name), ''), name), 
                 notify_name = COALESCE(NULLIF(VALUES(notify_name), ''), notify_name),
                 verified_name = COALESCE(NULLIF(VALUES(verified_name), ''), verified_name)`,
              [sessionId, jid, lid || null, contact.name || null, contact.notify || null, contact.verifiedName || null]
            );
          } catch (e) { }
        }
      }
    });

    socket.ev.on('contacts.update', async (updates) => {
      for (const update of updates) {
        if (!update) continue;
        const jid = update.id;
        const lid = update.lid;
        const updateName = update.name || update.verifiedName || null;
        const updateNotify = update.notify || null;

        if (lid && jid && jid.endsWith('@s.whatsapp.net')) {
          const lidStr = String(lid).split('@')[0].split(':')[0];
          const phone = normalizePhoneNumber(jid);
          if (lidStr && phone) {
            this.setLidPhoneCache(lidStr, phone);
          }
        }
        if (jid) {
          try {
            await query(
              `UPDATE contacts SET 
                 lid = COALESCE(?, lid),
                 name = COALESCE(NULLIF(?, ''), name),
                 notify_name = COALESCE(NULLIF(?, ''), notify_name)
               WHERE session_id = ? AND jid = ?`,
              [lid || null, updateName, updateNotify, sessionId, jid]
            );
          } catch (e) { }
        }
      }
    });

    // Live Presence & Activity Updates Listener
    socket.ev.on('presence.update', ({ id, presences }) => {
      try {
        if (!presences) return;
        for (const [participantJid, pData] of Object.entries(presences)) {
          const target = participantJid || id;
          const rawNum = String(target).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
          if (!rawNum) continue;
          const key = `${sessionId}:${rawNum}`;
          const record = {
            sessionId,
            jid: target,
            phoneNumber: rawNum,
            lastKnownPresence: pData.lastKnownPresence || 'available',
            lastSeen: pData.lastSeen ? new Date(pData.lastSeen * 1000) : new Date(),
            updatedAt: new Date()
          };
          this.presenceStore.set(key, record);
        }
      } catch (e) { }
    });

    return sessionData;
  }

  /**
   * Subscribe to live presence updates for a given contact
   */
  async subscribePresence(sessionId, jid) {
    const socket = this.getSocket(sessionId);
    const targetJid = formatJid(jid);
    const rawNum = targetJid.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    const key = `${sessionId}:${rawNum}`;

    if (!this.presenceStore.has(key)) {
      this.presenceStore.set(key, {
        sessionId,
        jid: targetJid,
        phoneNumber: rawNum,
        lastKnownPresence: 'subscribing',
        lastSeen: new Date(),
        updatedAt: new Date()
      });
    }

    await socket.presenceSubscribe(targetJid);
    return true;
  }

  /**
   * Get all actively monitored presence entries
   */
  getAllPresences(sessionId = null) {
    const list = Array.from(this.presenceStore.values());
    if (sessionId && sessionId !== 'all') {
      return list.filter(p => p.sessionId === sessionId);
    }
    return list;
  }

  /**
   * Get cached live presence for a session & contact
   */
  getPresence(sessionId, jid) {
    const rawNum = formatJid(jid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
    const key = `${sessionId}:${rawNum}`;
    return this.presenceStore.get(key) || null;
  }

  /**
   * Get Profile Picture (DP) of the connected WhatsApp account
   */
  async getSessionProfilePicture(sessionId) {
    try {
      const session = this.sessions.get(sessionId);
      if (session?.imgUrl) return session.imgUrl;
      if (!session || !session.socket) return null;
      const userJid = session.socket.user?.id ? formatJid(session.socket.user.id) : null;
      if (!userJid) return null;
      let dpUrl = await session.socket.profilePictureUrl(userJid, 'image').catch(() => null);
      if (!dpUrl) {
        dpUrl = await session.socket.profilePictureUrl(userJid, 'preview').catch(() => null);
      }
      if (dpUrl) session.imgUrl = dpUrl;
      return dpUrl;
    } catch (e) {
      return null;
    }
  }

  /**
   * Request pairing code for a session
   */
  async requestPairingCode(sessionId, phoneNumber) {
    let sessionData = this.sessions.get(sessionId);
    if (!sessionData || !sessionData.socket) {
      sessionData = await this.initSession(sessionId);
    }

    let cleanPhone = phoneNumber ? String(phoneNumber).replace(/[^0-9]/g, '') : null;
    if (!cleanPhone) {
      throw new Error('Valid phoneNumber parameter is required for pairing code generation.');
    }

    // Auto-prefix 10-digit Indian mobile numbers with 91 country code if omitted
    if (cleanPhone.length === 10 && /^[6-9]\d{9}$/.test(cleanPhone)) {
      cleanPhone = `91${cleanPhone}`;
    }

    // Wait up to 3 seconds if socket is still initializing
    for (let i = 0; i < 6; i++) {
      if (sessionData.socket) break;
      await new Promise(r => setTimeout(r, 500));
    }

    if (!sessionData.socket) {
      throw new Error('WhatsApp socket could not be initialized for pairing code.');
    }

    if (sessionData.socket.authState?.creds?.registered) {
      throw new Error('This session is already registered and connected to WhatsApp.');
    }

    sessionData.pairingCode = null;
    await query('UPDATE sessions SET pairing_code = NULL WHERE session_id = ?', [sessionId]);

    try {
      logger.info(`Requesting fresh WhatsApp pairing code for session [${sessionId}] number [${cleanPhone}]...`);
      const code = await sessionData.socket.requestPairingCode(cleanPhone);
      sessionData.pairingCode = code;
      await query('UPDATE sessions SET pairing_code = ? WHERE session_id = ?', [code, sessionId]);
      this.emitWebSocketEvent(sessionId, 'pairing_code', { sessionId, code, phoneNumber: cleanPhone });
      return code;
    } catch (err) {
      logger.error(`Error requesting pairing code for ${sessionId}: ${err.message}`);
      throw err;
    }
  }

  /**
   * Extract Phone Number safely from candidate fields of a Baileys message
   * @param {any} msg - Baileys message object
   * @param {any} [socket] - Optional Baileys socket instance for LID resolution
   * @returns {string} Normalized phone number or ""
   */
  extractPhoneNumberFromMsg(msg, socket = null) {
    if (!msg || !msg.key) return '';

    const isFromMe = Boolean(msg.key.fromMe);
    const candidateFields = isFromMe
      ? [msg.key.remoteJidAlt, msg.key.remoteJid].filter(Boolean)
      : [
        msg.key.senderPn,
        msg.key.remoteJidAlt,
        msg.key.participantPn,
        msg.key.participantAlt,
        msg.key.remoteJid,
        msg.key.participant
      ].filter(Boolean);

    // 1. Try candidates that explicitly end with @s.whatsapp.net or @c.us
    for (const cand of candidateFields) {
      const candStr = String(cand).trim();
      if (candStr.endsWith('@s.whatsapp.net') || candStr.endsWith('@c.us')) {
        const phone = normalizePhoneNumber(candStr);
        if (phone && phone.length <= 13) {
          return phone;
        }
      }
    }

    // 2. Check candidates without @lid domain
    for (const cand of candidateFields) {
      const candStr = String(cand).trim();
      if (!candStr.includes('@lid') && !candStr.endsWith('@lid')) {
        const phone = normalizePhoneNumber(candStr);
        if (phone && phone.length <= 13) {
          return phone;
        }
      }
    }

    return '';
  }

  /**
   * Resolve true phone number for message, using candidates, caches, signalRepository, and contacts lookup
   */
  async resolvePhoneNumber(sessionId, msg, socket = null) {
    if (!msg || !msg.key) return '';

    const isFromMe = Boolean(msg.key.fromMe);
    // For outgoing messages (fromMe = true), the target is ALWAYS the recipient (remoteJid / remoteJidAlt).
    // Never include senderPn or participant as they belong to the sender (owner) device.
    const candidateFields = isFromMe
      ? [msg.key.remoteJidAlt, msg.key.remoteJid].filter(Boolean)
      : [
        msg.key.senderPn,
        msg.key.remoteJidAlt,
        msg.key.participantPn,
        msg.key.participantAlt,
        msg.key.remoteJid,
        msg.key.participant
      ].filter(Boolean);

    // 1. Try direct extraction from message key candidates
    for (const cand of candidateFields) {
      const candStr = String(cand).trim();
      if (candStr.endsWith('@s.whatsapp.net') || candStr.endsWith('@c.us')) {
        const phone = normalizePhoneNumber(candStr);
        if (phone && phone.length <= 13) {
          const lidStr = candidateFields.map(j => String(j).split('@')[0].split(':')[0]).find(s => s && s.length >= 14);
          if (lidStr) this.setLidPhoneCache(lidStr, phone);
          return phone;
        }
      }
    }

    // 2. Check candidates without @lid domain
    for (const cand of candidateFields) {
      const candStr = String(cand).trim();
      if (!candStr.includes('@lid') && !candStr.endsWith('@lid')) {
        const phone = normalizePhoneNumber(candStr);
        if (phone && phone.length <= 13) {
          return phone;
        }
      }
    }

    // 3. Handle LID JID resolution
    const lidJid = candidateFields.find(j => j && String(j).includes('@lid'));
    const lidStr = lidJid ? String(lidJid).split('@')[0].split(':')[0] : null;

    // 3.1 Check in-memory specific LID cache
    if (lidStr && this.lidPhoneCache.has(lidStr)) {
      return this.lidPhoneCache.get(lidStr);
    }

    // 3.2 Asynchronously query Baileys signalRepository jidToUserMap / lidToJid
    if (lidJid && socket && socket.signalRepository) {
      try {
        if (typeof socket.signalRepository.jidToUserMap === 'function') {
          const userMap = await socket.signalRepository.jidToUserMap([lidJid]);
          if (userMap && userMap[lidJid]) {
            const phone = normalizePhoneNumber(userMap[lidJid]);
            if (phone && phone.length <= 13) {
              if (lidStr) this.setLidPhoneCache(lidStr, phone);
              return phone;
            }
          }
        }
      } catch (err) {
        logger.debug(`LID resolution via signalRepository.jidToUserMap failed for ${lidJid}: ${err.message}`);
      }

      try {
        if (typeof socket.signalRepository.lidToJid === 'function') {
          const mappedJid = await socket.signalRepository.lidToJid(lidJid);
          if (mappedJid) {
            const phone = normalizePhoneNumber(mappedJid);
            if (phone && phone.length <= 13) {
              if (lidStr) this.setLidPhoneCache(lidStr, phone);
              return phone;
            }
          }
        }
      } catch (err) {
        logger.debug(`LID resolution via signalRepository.lidToJid failed for ${lidJid}: ${err.message}`);
      }
    }

    // 3.3 Fallback: Lookup in contacts table by LID (session isolated)
    if (lidStr) {
      try {
        const rows = await query(
          `SELECT jid FROM contacts WHERE session_id = ? AND (lid LIKE ? OR jid LIKE ?) AND (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@c.us') LIMIT 1`,
          [sessionId, `%${lidStr}%`, `%${lidStr}%`]
        );
        if (rows.length > 0 && rows[0].jid) {
          const mappedPhone = normalizePhoneNumber(rows[0].jid);
          if (mappedPhone && mappedPhone.length <= 13) {
            this.setLidPhoneCache(lidStr, mappedPhone);
            return mappedPhone;
          }
        }
      } catch (err) {
        logger.debug(`[resolvePhoneNumber] Contacts fallback error: ${err.message}`);
      }
    }

    // 3.4 Direct LID string fallback (e.g. 15-digit WhatsApp LID)
    if (lidStr && lidStr.length >= 10 && lidStr.length <= 20 && /^[0-9]+$/.test(lidStr)) {
      return lidStr;
    }

    // 3.5 Candidate digits fallback
    for (const cand of candidateFields) {
      const candStr = String(cand).trim();
      const digits = candStr.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
      if (digits && digits.length >= 10 && digits.length <= 20) {
        return digits;
      }
    }

    return '';
  }

  /**
   * Automatic AI Auto-Reply Handler for Text Messages with Rapid Multi-Message Debounce Batching
   * Combines rapid consecutive short messages (e.g. "amar", "naam holo", "sachin") into 1 unified prompt.
   * Note: Text replies are sent plain (no quoted/mark). Media/file replies pass quotedMsg for quoted reply.
   */
  async handleAutoReply(sessionId, primaryJid, fallbackJid, userMessage, overrideTargetNumber = null, quotedMsg = null, rawMsg = null) {
    try {
      let targetNumber = overrideTargetNumber ||
        normalizePhoneNumber(fallbackJid) ||
        normalizePhoneNumber(primaryJid);

      if (!targetNumber || targetNumber.length > 13) {
        targetNumber = normalizePhoneNumber(fallbackJid) || normalizePhoneNumber(primaryJid);
      }

      const effectiveMsg = rawMsg || quotedMsg;
      const messageId = effectiveMsg?.key?.id || null;
      const messageTimestamp = effectiveMsg?.messageTimestamp || null;
      const quotedStanzaId = extractQuotedInfo(effectiveMsg)?.stanzaId || null;

      if (targetNumber && await ignoredNumberService.isNumberIgnored(targetNumber, sessionId)) {
        const cleanUpper = (userMessage || '').trim().toUpperCase();
        const isUnblockIntent = /^(?:START|UNSTOP|UNBLOCK|RESUME|ALERT\s*ON|JOB\s*ALERT|START\s*CHAT|চালু)\b/i.test(cleanUpper);

        if (isUnblockIntent) {
          logger.info(`[Auto-Unblock] Number ${targetNumber} sent unblock intent "${cleanUpper}". Unblocking from ignored_numbers...`);
          await ignoredNumberService.removeIgnoredNumber(targetNumber).catch(() => {});
        } else {
          logger.info(`Ignored message from blocked number: ${targetNumber}`);
          if (targetNumber.length <= 13 && userMessage && userMessage.trim()) {
            await memoryService.addMessage(sessionId, targetNumber, 'user', userMessage.trim(), {
              message_id: messageId,
              message_timestamp: messageTimestamp,
              message_type: 'text',
              quoted_message_id: quotedStanzaId
            }).catch(() => { });
          }
          return;
        }
      }

      // Explicit Start / Unblock command handler
      const cleanUpperCmd = (userMessage || '').trim().toUpperCase();
      if (/^(?:START|UNSTOP|UNBLOCK|RESUME|START\s*CHAT|চালু)$/i.test(cleanUpperCmd)) {
        if (targetNumber) {
          await ignoredNumberService.removeIgnoredNumber(targetNumber).catch(() => {});
        }
        const startMsg = `> ✅ *বট সেবা সম্পূর্ণ সক্রিয় রয়েছে!*\n\nআপনি যেকোনো সময়:\n• 🌾 পর্চা / দাগের তথ্য: *bb help*\n• 🗳️ ভোটার স্লিপ: *epic <নম্বর>*\n• ⚡ বিদ্যুৎ বিল: *bill pdf <কনজিউমার আইডি>*\n• 📢 চাকরির নোটিফিকেশন: *Alert on*\n\nযেকোনো প্রশ্ন লিখে পাঠাতে পারেন। ধন্যবাদ!`;
        await this.sendTextMessage(sessionId, primaryJid, startMsg, quotedMsg || rawMsg);
        return;
      }

      // Explicit Bot Pause command
      if (targetNumber && ['STOP BOT', 'PAUSE BOT', 'BLOCK BOT', 'বট বন্ধ'].includes(cleanUpperCmd)) {
        try {
          const [sessOwner] = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
          const ownerId = sessOwner ? sessOwner.user_id : 1;
          await ignoredNumberService.addIgnoredNumber(targetNumber, `User Requested Bot Pause (${cleanUpperCmd})`, ownerId);
          await this.sendTextMessage(sessionId, primaryJid, `> ⏸️ *বট সেবা সাময়িকভাবে বন্ধ করা হয়েছে!*\n\nপুনরায় চালু করতে যেকোনো সময় *START* লিখে পাঠান।`, quotedMsg || rawMsg);
        } catch (optErr) {
          logger.warn(`[Bot Pause] Failed for ${targetNumber}: ${optErr.message}`);
        }
        return;
      }

      // Safe Auto Opt-Out: Unsubscribe from Broadcast Alerts while leaving normal chat ACTIVE
      if (targetNumber && ['STOP', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT', 'STOP PROMO', 'ALERT OFF', 'ALERTOFF'].includes(cleanUpperCmd)) {
        try {
          // 1. Unsubscribe from Job Alerts
          await jobAlertService.unsubscribe(sessionId, targetNumber).catch(() => {});
          // 2. Unsubscribe from Cricket Alerts
          await cricketAlertService.unsubscribe(sessionId, targetNumber).catch(() => {});

          const optOutMsg = `> 🛑 *নোটিফিকেশন অ্যালার্ট বন্ধ করা হয়েছে!*\n\nআপনার নম্বরে আর কোনো চাকরির বিজ্ঞপ্তি, স্কলারশিপ বা স্বয়ংক্রিয় নোটিফিকেশন পাঠানো হবে না।\n\n📌 *নোট:* সাধারণ চ্যাট ও অন্যান্য সেবা (পর্চা, ভোটার স্লিপ, বিল ইত্যাদি) সক্রিয় রয়েছে।\n\nপুনরায় অ্যালার্ট চালু করতে *Alert on* বা যেকোনো সময় *Start* লিখুন। ধন্যবাদ!`;
          await this.sendTextMessage(sessionId, primaryJid, optOutMsg, quotedMsg || rawMsg);
        } catch (optErr) {
          logger.warn(`[Auto Opt-Out] Failed for ${targetNumber}: ${optErr.message}`);
        }
        return;
      }

      // Check for Job Alert subscription / unsubscribe keywords (strictly session-isolated)
      const pushName = rawMsg?.pushName || quotedMsg?.pushName || '';
      const jobReply = await jobAlertService.checkAndHandleChatKeywords(
        sessionId,
        userMessage,
        primaryJid,
        targetNumber,
        pushName
      );
      if (jobReply && jobReply.handled) {
        if (targetNumber && targetNumber.length <= 13 && userMessage && userMessage.trim()) {
          await memoryService.addMessage(sessionId, targetNumber, 'user', userMessage.trim(), {
            message_id: messageId,
            message_timestamp: messageTimestamp,
            message_type: 'text',
            quoted_message_id: quotedStanzaId
          }).catch(() => { });
        }
        if (jobReply.reply) {
          await this.sendTextMessage(sessionId, primaryJid, jobReply.reply, quotedMsg || rawMsg).catch(e => {
            logger.error(`[JobAlert] Failed to send response: ${e.message}`);
          });
          if (targetNumber && targetNumber.length <= 13) {
            await memoryService.addMessage(sessionId, targetNumber, 'assistant', jobReply.reply, {
              message_type: 'text'
            }).catch(() => { });
          }
        }
        return;
      }

      // Check for Cricket Live Alert subscription / unsubscribe / status keywords
      const cricketReply = await cricketAlertService.checkAndHandleChatKeywords(
        sessionId,
        userMessage,
        primaryJid,
        targetNumber,
        pushName
      );
      if (cricketReply && cricketReply.handled) {
        if (targetNumber && targetNumber.length <= 13 && userMessage && userMessage.trim()) {
          await memoryService.addMessage(sessionId, targetNumber, 'user', userMessage.trim(), {
            message_id: messageId,
            message_timestamp: messageTimestamp,
            message_type: 'text',
            quoted_message_id: quotedStanzaId
          }).catch(() => { });
        }
        if (cricketReply.reply) {
          await this.sendTextMessage(sessionId, primaryJid, cricketReply.reply, quotedMsg || rawMsg).catch(e => {
            logger.error(`[CricketAlert] Failed to send response: ${e.message}`);
          });
          if (targetNumber && targetNumber.length <= 13) {
            await memoryService.addMessage(sessionId, targetNumber, 'assistant', cricketReply.reply, {
              message_type: 'text'
            }).catch(() => { });
          }
        }
        return;
      }

      // Check if session owner account is active and plan is valid
      const [sessRow] = await query(`
        SELECT s.gemini_enabled, u.id as user_id, u.role, u.status, u.subscription_plan, 
               u.subscription_ends_at, u.trial_ends_at 
        FROM sessions s 
        LEFT JOIN users u ON s.user_id = u.id 
        WHERE s.session_id = ? LIMIT 1
      `, [sessionId]);

      if (sessRow) {
        if (sessRow.role && sessRow.role !== 'admin') {
          const { checkUserSubscriptionAndStatus } = require('../utils/helpers');
          const check = checkUserSubscriptionAndStatus({
            role: sessRow.role,
            status: sessRow.status,
            subscription_plan: sessRow.subscription_plan,
            subscription_ends_at: sessRow.subscription_ends_at,
            trial_ends_at: sessRow.trial_ends_at
          });
          if (!check.isValid) {
            logger.warn(`[Gemini Bot Suppressed] Session ${sessionId} owner #${sessRow.user_id} blocked: ${check.reason}`);
            return;
          }
        }
        if (sessRow.gemini_enabled === 0 || sessRow.gemini_enabled === '0') {
          logger.info(`[Gemini Bot Skipped] AI Auto-Reply is turned OFF for session ${sessionId}`);
          return;
        }
      }

      // 1. Immediately save incoming user message to memory repository (role: 'user') so live chat and DB are real-time
      if (targetNumber && targetNumber.length <= 13) {
        await memoryService.addMessage(sessionId, targetNumber, 'user', userMessage, {
          message_id: messageId,
          message_timestamp: messageTimestamp,
          message_type: 'text',
          quoted_message_id: quotedStanzaId
        });
      } else {
        logger.warn(`[Gemini Bot] No valid phone number resolved for memory saving (JID: ${primaryJid})`);
      }

      const keys = await geminiService.getApiKeys(sessionId);
      if (keys.length === 0) {
        logger.info(`[Gemini Bot Skipped] No Gemini API key configured for session ${sessionId} (owner must provide custom Gemini key)`);
        return;
      }

      // Check if incoming message is an AI Image Generation command or Photo Style Transformation
      const rawText = (userMessage || '').trim();
      const isStyleCmd = this.isStyleTransformRequest(rawText);
      const imageCmdMatch = rawText.match(/^(?:\/|!|\.|@)(?:image|img|draw|imagine|photo|picture)\b\s*([\s\S]*)$/i) ||
        rawText.match(/^(?:ছবি\s*(?:আঁকো|বানাও|তৈরি\s*করো|দাও|বানিয়ে\s*দাও))\s*[:,\s]*([\s\S]*)$/i);

      if (isStyleCmd || imageCmdMatch) {
        // Check if user quoted/replied to an image message
        const contextInfo = quotedMsg?.message?.extendedTextMessage?.contextInfo || quotedMsg?.contextInfo;
        const quotedImage = contextInfo?.quotedMessage?.imageMessage ||
          contextInfo?.quotedMessage?.viewOnceMessageV2?.message?.imageMessage ||
          quotedMsg?.message?.imageMessage ||
          quotedMsg?.imageMessage;

        if (quotedImage) {
          try {
            logger.info(`[Photo Style Quoted Trigger] Downloading quoted image for style transformation ("${rawText}")...`);
            const quotedRawMsg = {
              key: {
                remoteJid: primaryJid,
                id: contextInfo?.stanzaId || quotedMsg.key?.id,
                participant: contextInfo?.participant
              },
              message: contextInfo?.quotedMessage || quotedMsg.message
            };
            const buffer = await downloadMediaMessage(quotedRawMsg, 'buffer', {});
            if (buffer) {
              const imageBase64 = buffer.toString('base64');
              const mimeType = quotedImage.mimetype || 'image/jpeg';
              this.handlePhotoStyleTransformation(sessionId, primaryJid, fallbackJid, imageBase64, mimeType, rawText, targetNumber, quotedMsg).catch(err => {
                logger.error(`Error in handlePhotoStyleTransformation quoted: ${err.message}`);
              });
              return;
            }
          } catch (qErr) {
            logger.warn(`Failed downloading quoted photo: ${qErr.message}. Falling back to text generation...`);
          }
        }

        // Fresh Text-to-Image Generation (if not a quoted image)
        const promptParam = imageCmdMatch ? (imageCmdMatch[1] || '').trim() : rawText;
        if (promptParam && promptParam.length >= 2) {
          logger.info(`[Image Bot Triggered] Session: ${sessionId} | Target: ${primaryJid} | Prompt: "${promptParam}"`);
          this.handleImageGeneration(sessionId, primaryJid, fallbackJid, promptParam, targetNumber, quotedMsg).catch(err => {
            logger.error(`Error in handleImageGeneration: ${err.message}`);
          });
          return;
        }
      }

      // 2. Debounce burst message aggregation (2.5s window to collect rapid consecutive messages)
      if (!this.textBatchMap) this.textBatchMap = new Map();
      const batchKey = `${sessionId}_${primaryJid}`;
      const TEXT_DEBOUNCE_MS = 2500;
      const MAX_TEXT_BATCH = 8;

      if (this.textBatchMap.has(batchKey)) {
        const batch = this.textBatchMap.get(batchKey);
        clearTimeout(batch.timer);
        batch.messages.push(userMessage);
        if (quotedMsg) batch.quotedMsg = quotedMsg;
        else if (effectiveMsg && !batch.quotedMsg) batch.quotedMsg = effectiveMsg;
        logger.info(`[Text Batch Queue] Collected text fragment #${batch.messages.length} from ${targetNumber || primaryJid}: "${userMessage}"`);

        if (batch.messages.length >= MAX_TEXT_BATCH) {
          logger.info(`[Text Batch Queue] Reached limit (${MAX_TEXT_BATCH} fragments) for ${primaryJid}. Processing immediately...`);
          this.processTextBatch(sessionId, primaryJid, batchKey).catch(e => logger.error(`Text batch error: ${e.message}`));
        } else {
          batch.timer = setTimeout(() => {
            this.processTextBatch(sessionId, primaryJid, batchKey).catch(e => logger.error(`Text batch error: ${e.message}`));
          }, TEXT_DEBOUNCE_MS);
        }
      } else {
        const batch = {
          messages: [userMessage],
          fallbackJid,
          targetNumber,
          quotedMsg: quotedMsg || effectiveMsg || null,
          timer: setTimeout(() => {
            this.processTextBatch(sessionId, primaryJid, batchKey).catch(e => logger.error(`Text batch error: ${e.message}`));
          }, TEXT_DEBOUNCE_MS)
        };
        this.textBatchMap.set(batchKey, batch);
        logger.info(`[Text Batch Queue] Started debounce window (${TEXT_DEBOUNCE_MS / 1000}s) for ${targetNumber || primaryJid}: "${userMessage}"`);
      }
    } catch (err) {
      logger.error(`Auto reply error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * Process accumulated text batch into 1 single unified AI request and WhatsApp reply
   */
  async processTextBatch(sessionId, primaryJid, batchKey) {
    try {
      if (!this.textBatchMap || !this.textBatchMap.has(batchKey)) return;
      const batch = this.textBatchMap.get(batchKey);
      this.textBatchMap.delete(batchKey);

      const { messages, fallbackJid, targetNumber, quotedMsg } = batch;
      if (!messages || messages.length === 0) return;

      const batchMsgId = quotedMsg?.key?.id || null;
      const batchCount = messages.length;
      const combinedMessage = messages.join('\n').trim();

      // 1. Fetch recent conversation history context if targetNumber is valid
      let history = targetNumber ? await memoryService.getContextHistory(sessionId, targetNumber, 30) : [];

      // Slicing: Since the incoming messages in this batch were already saved to DB individually,
      // slice off the last batchCount items so combinedMessage acts as the clean current user turn without repetition.
      if (history.length >= batchCount) {
        history = history.slice(0, history.length - batchCount);
      }

      // Resolve session ownership once: Cyber Cafe / WB / Railway utilities are strictly Admin-only
      const sessCtx = await geminiService.getSessionApiContext(sessionId).catch(() => ({ isOwnerAdmin: false }));
      const isOwnerAdminSession = Boolean(sessCtx?.isOwnerAdmin);

      // Check for direct Bill PDF command: "bill pdf <consumer_id>" or "wbsedcl pdf <consumer_id>"
      const cleanCmd = String(combinedMessage || '').trim().toLowerCase();
      if (isOwnerAdminSession) {
      const directBillPdfMatch = cleanCmd.match(/^(?:bill\s*pdf|wbsedcl\s*pdf|pdf\s*bill)\s*(\d{9})?$/i);
      if (directBillPdfMatch) {
        const targetConId = directBillPdfMatch[1] || wbsedclService.extractConsumerId(cleanCmd) || (wbsedclService.lastQueriedBill ? wbsedclService.lastQueriedBill.consumerId : null);
        if (targetConId) {
          const bData = await wbsedclService.fetchBill(targetConId);
          if (bData && bData.success) {
            const pdfPath = wbsedclService.generateBillPdf(bData);
            if (pdfPath && fs.existsSync(pdfPath)) {
              await this.sendMediaMessage(sessionId, primaryJid, 'document', pdfPath, `⚡ *WBSEDCL ইলেকট্রিসিটি বিল পেমেন্ট স্লিপ*\n👤 গ্রাহক: *${bData.consumerName}* (ID: ${targetConId})\n💰 সর্বমোট প্রদেয়: *₹${bData.totalPayable}*\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য পেমেন্ট রিসিট স্লিপ সংযুক্ত করা হলো।_`, `WBSEDCL_Bill_${targetConId}.pdf`);
              return;
            }
          }
        }
      }

      // Check for direct Voter / EPIC command: "epic <EPIC_NO>", "voter <EPIC_NO>", or standalone EPIC (e.g. ABC1234567)
      const detectedEpic = voterService.extractEpic(combinedMessage);
      if (detectedEpic) {
        logger.info(`🗳️ [Voter Search Triggered] Detected EPIC: ${detectedEpic} for ${primaryJid}`);
        try {
          await this.sendTextMessage(sessionId, primaryJid, `🔍 *ভোটার আইডি ${detectedEpic} অনুসন্ধান করা হচ্ছে...*\n\nভারতের নির্বাচন কমিশন (ECI) সার্ভার থেকে বুথ ও ভোটার তথ্য যাচাই করা হচ্ছে, অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করুন...`);
          const vResult = await voterService.searchVoter(detectedEpic);
          if (vResult && vResult.success && vResult.voter) {
            const cardMsg = voterService.formatVoterCard(vResult.voter);
            await this.sendTextMessage(sessionId, primaryJid, cardMsg);

            // Generate printable A4 Voter Slip PDF
            const pdfPath = await voterService.generateVoterSlipPdf(vResult.voter);
            if (pdfPath && fs.existsSync(pdfPath)) {
              const safeEpicName = detectedEpic.replace(/[\/\\?%*:|"<>]/g, '_');
              const fileName = `${safeEpicName}_Voter_Information_Slip.pdf`;
              const caption = `🗳️ *কম্পিউটারাইজড ভোটার তথ্য স্লিপ*\n🆔 ভোটার কার্ড: *${detectedEpic}*\n👤 ভোটার: *${vResult.voter.fullNameL1 || vResult.voter.applicantFirstName || ''}*\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য ভোটার স্লিপ PDF সংযুক্ত করা হলো।_`;
              await this.sendMediaMessage(sessionId, primaryJid, 'document', pdfPath, caption, fileName);
            }
            return;
          } else {
            await this.sendTextMessage(sessionId, primaryJid, vResult.message || `⚠️ *${detectedEpic}* নম্বরের কোনো ভোটার রেকর্ড পাওয়া যায়নি।`);
            return;
          }
        } catch (vErr) {
          logger.error(`[Voter Search Error] ${vErr.message}`);
          await this.sendTextMessage(sessionId, primaryJid, `⚠️ ভোটার তথ্য অনুসন্ধানে সমস্যা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর পুনরায় চেষ্টা করুন।`);
          return;
        }
      }

      // Check for direct Banglarbhumi PDF command: "bb pdf", "pingla jl 14 plot 276 pdf", "pingla jl 15 plot 545 bb pdf", etc.
      const hasBbPdf = (/\bbb\s+(?:pdf|live)\b/i.test(cleanCmd) ||
                        /\bbb\s+pdf\s+live\b/i.test(cleanCmd) ||
                        /^(?:dag|plot|খতিয়ান|দাগ)\s+(?:pdf|live)/i.test(cleanCmd) ||
                        (/(?:pdf|slip|parcha|print|স্লিপ|পর্চা|পিডিএফ|প্রিন্ট)/i.test(cleanCmd) && /(?:dag|plot|khatian|খতিয়ান|দাগ)/i.test(cleanCmd))) &&
                       !/(?:map|maps|ম্যাপ|নকশা|cadastral)/i.test(cleanCmd);
      if (hasBbPdf) {
        try {
          const isForceLive = /\blive\b/i.test(cleanCmd);
          const cmdForParsing = cleanCmd.replace(/\blive\b/gi, '').replace(/\s+/g, ' ').trim();
          const parsed = await banglarbhumiService.parseQueryLocationAndDetails(cmdForParsing);
          let record = null;

          if (parsed && parsed.loc && parsed.qNum) {
            const loc = parsed.loc;
            const cleanTarget = String(targetNumber || primaryJid || '');
            const isAdminUser = cleanTarget.includes('8016181551');

            const displayQNum = parsed.bataNum ? `${parsed.qNum}/${parsed.bataNum}` : parsed.qNum;

            if (parsed.isKhatian) {
              const kh = await banglarbhumiService.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, parsed.qNum, parsed.bataNum || '', isForceLive, loc);
              if (kh.success) {
                record = { type: 'khatian', data: kh, location: loc };
              } else if (kh.sessionExpired) {
                await banglarbhumiService.triggerLoginOtp().catch(() => {});
                banglarbhumiService.addPendingQueue({
                  sessionId,
                  primaryJid,
                  phone: targetNumber || normalizePhoneNumber(primaryJid),
                  type: 'pdf',
                  isKhatian: true,
                  qNum: parsed.qNum,
                  bataNum: parsed.bataNum || '',
                  loc,
                  cmd: cleanCmd
                });
                if (isAdminUser) {
                  await this.sendTextMessage(sessionId, primaryJid, `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nদয়া করে এখানে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)\n\nOTP সম্পন্ন হওয়ামাত্র আপনার খতিয়ান ${displayQNum}-এর PDF সাথে সাথে পাঠিয়ে দেওয়া হবে।`);
                } else {
                  const jlText = loc.jlNo ? ` (জে.এল. ${loc.jlNo})` : '';
                  await this.sendTextMessage(sessionId, primaryJid, `⏳ *আপনার অনুরোধটি গ্রহণ করা হয়েছে!*\n━━━━━━━━━━━━━━━━━━━━━\n📍 মৌজা: *${loc.mouzaName}*${jlText} | ব্লক: *${loc.blockName}*\n📜 খতিয়ান নং: *${displayQNum}*\n\nসরকারি পোর্টাল থেকে লাইভ তথ্য প্রস্তুত করা হচ্ছে। ভেরিফিকেশন সম্পন্ন হওয়ামাত্র আপনার PDF টি সরাসরি এখানে পাঠিয়ে দেওয়া হবে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`);
                  try {
                    const customerPhone = targetNumber || normalizePhoneNumber(primaryJid) || primaryJid.split('@')[0].split(':')[0];
                    const adminMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\n👤 গ্রাহক (+${customerPhone}) *${loc.mouzaName}* মৌজার খতিয়ান নং *${displayQNum}*-এর PDF চেয়েছেন।\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nলগইন সম্পন্ন ও PDF ডেলিভারি করতে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)`;
                    await this.sendTextMessage(sessionId, '918016181551@s.whatsapp.net', adminMsg);
                  } catch (_) {}
                }
                return;
              } else {
                await this.sendTextMessage(sessionId, primaryJid, `⚠️ *খতিয়ান পাওয়া যায়নি*: ${loc.districtName} জেলার ${loc.blockName} ব্লকের ${loc.mouzaName} মৌজায় ${displayQNum} নং খতিয়ানের কোনো তথ্য পাওয়া যায়নি (${kh.message || 'Record Not Found'})।`);
                return;
              }
            } else {
              const pl = await banglarbhumiService.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, parsed.qNum, parsed.bataNum || '', isForceLive, loc);
              if (pl.success) {
                record = { type: 'plot', data: pl, location: loc };
              } else if (pl.sessionExpired) {
                await banglarbhumiService.triggerLoginOtp().catch(() => {});
                banglarbhumiService.addPendingQueue({
                  sessionId,
                  primaryJid,
                  phone: targetNumber || normalizePhoneNumber(primaryJid),
                  type: 'pdf',
                  isKhatian: false,
                  qNum: parsed.qNum,
                  bataNum: parsed.bataNum || '',
                  loc,
                  cmd: cleanCmd
                });
                if (isAdminUser) {
                  await this.sendTextMessage(sessionId, primaryJid, `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nদয়া করে এখানে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)\n\nOTP সম্পন্ন হওয়ামাত্র আপনার দাগ ${displayQNum}-এর PDF সাথে সাথে পাঠিয়ে দেওয়া হবে।`);
                } else {
                  const jlText = loc.jlNo ? ` (জে.এল. ${loc.jlNo})` : '';
                  await this.sendTextMessage(sessionId, primaryJid, `⏳ *আপনার অনুরোধটি গ্রহণ করা হয়েছে!*\n━━━━━━━━━━━━━━━━━━━━━\n📍 মৌজা: *${loc.mouzaName}*${jlText} | ব্লক: *${loc.blockName}*\n🏷️ দাগ নং: *${displayQNum}*\n\nসরকারি পোর্টাল থেকে লাইভ তথ্য প্রস্তুত করা হচ্ছে। ভেরিফিকেশন সম্পন্ন হওয়ামাত্র আপনার PDF টি সরাসরি এখানে পাঠিয়ে দেওয়া হবে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`);
                  try {
                    const customerPhone = targetNumber || normalizePhoneNumber(primaryJid) || primaryJid.split('@')[0].split(':')[0];
                    const adminMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\n👤 গ্রাহক (+${customerPhone}) *${loc.mouzaName}* মৌজার দাগ নং *${displayQNum}*-এর PDF চেয়েছেন।\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nলগইন সম্পন্ন ও PDF ডেলিভারি করতে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)`;
                    await this.sendTextMessage(sessionId, '918016181551@s.whatsapp.net', adminMsg);
                  } catch (_) {}
                }
                return;
              } else {
                await this.sendTextMessage(sessionId, primaryJid, `⚠️ *দাগ পাওয়া যায়নি*: ${loc.districtName} জেলার ${loc.blockName} ব্লকের ${loc.mouzaName} মৌজায় ${displayQNum} নং দাগের কোনো তথ্য পাওয়া যায়নি (${pl.message || 'Record Not Found'})।`);
                return;
              }
            }
          } else if (/^\s*(?:bb\s*pdf|bb\s*live|bb\s*pdf\s*live|pdf|live)\s*$/i.test(cleanCmd)) {
            record = banglarbhumiService.lastQueriedRecord;
            if (isForceLive && record && record.data && record.location) {
              const loc = record.location;
              if (record.type === 'plot') {
                const cleanP = record.data.plotNoOnly || record.data.plotNo;
                const cleanB = record.data.bataNoOnly || '';
                const pl = await banglarbhumiService.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, cleanP, cleanB, true, loc);
                if (pl && pl.success) {
                  record = { type: 'plot', data: pl, location: loc };
                }
              } else {
                const kh = await banglarbhumiService.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, record.data.khatianNo, '', true, loc);
                if (kh && kh.success) {
                  record = { type: 'khatian', data: kh, location: loc };
                }
              }
            }
          }

          if (record && record.data && record.location) {
            const jlText = record.location.jlNo ? ` (জে.এল. ${record.location.jlNo})` : '';
            const timeStr = banglarbhumiService.formatBengaliDateTime(record.data.savedAt || new Date());
            const baseCmd = cleanCmd.replace(/\blive\b/gi, '').replace(/\s+/g, ' ').trim();

            let statusBadge = '';
            let liveHint = '';
            if (record.data.isFromCache) {
              statusBadge = `💾 *সংরক্ষিত রেকর্ড* • শেষ আপডেট: *${timeStr}*`;
              liveHint = `\n\n🔄 _সর্বশেষ সরকারি লাইভ রেকর্ড দেখতে লিখুন:_\n👉 *${baseCmd} live*`;
            } else {
              statusBadge = `🔴 *লাইভ রেকর্ড* • সরাসরি সরকারি পোর্টাল থেকে সংগৃহীত\n🕒 সংগ্রহের সময়: *${timeStr}*`;
              liveHint = `\n\n💾 _ভবিষ্যতে দ্রুত পাওয়ার জন্য রেকর্ডটি ডাটাবেসে সেভ করা হয়েছে।_`;
            }

            if (record.type === 'plot') {
              if (!record.data.mapFeatures && record.data.dcode) {
                try {
                  const mapResult = await banglarbhumiService.fetchPlotMap(
                    record.data.dcode,
                    record.data.bcode,
                    record.data.mcode,
                    record.data.plotNoOnly || record.data.plotNo,
                    record.data.bataNoOnly || '',
                    record.data.mapFlag || 'Y'
                  );
                  if (mapResult && mapResult.features && mapResult.features.length > 0) {
                    record.data.mapFeatures = mapResult.features;
                    record.data.mapTargetPlot = mapResult.mappedPtsr;
                    record.data.isParentMapFallback = Boolean(mapResult.isParentFallback);
                  }
                } catch (_) {}
              }
              const pdfPath = banglarbhumiService.generatePlotPdf(record.data, record.location);
              if (pdfPath && fs.existsSync(pdfPath)) {
                const cleanPlotFile = String(record.data.plotNo).replace(/[\/\\]/g, '_');
                const caption = `📋 *বাংলার ভূমি - দাগের তথ্য স্লিপ*\n${statusBadge}\n\n📍 মৌজা: *${record.location.mouzaName}*${jlText}\n🏷️ দাগ নং: *${record.data.plotNo}* (${record.data.classification || ''})\n📐 মোট জমি: *${record.data.totalAreaAcre} একর (${record.data.totalAreaSatak} শতক)*\n👥 মোট অংশীদার: *${record.data.ownerCount || (record.data.owners ? record.data.owners.length : 0)} জন*${liveHint}\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_`;
                await this.sendMediaMessage(sessionId, primaryJid, 'document', pdfPath, caption, `Banglarbhumi_Dag_${cleanPlotFile}.pdf`);
                return;
              }
            } else {
              const pdfPath = banglarbhumiService.generateKhatianPdf(record.data, record.location);
              if (pdfPath && fs.existsSync(pdfPath)) {
                const cleanKhFile = String(record.data.khatianNo).replace(/[\/\\]/g, '_');
                const creationDateText = record.data.creationDate ? `\n🗓️ তৈরির তারিখ: *${record.data.creationDate}*` : '';
                const caption = `📋 *বাংলার ভূমি - খতিয়ানের তথ্য (Parcha) স্লিপ*\n${statusBadge}\n\n📍 মৌজা: *${record.location.mouzaName}*${jlText}\n📜 খতিয়ান নং: *${record.data.khatianNo}*\n👤 রায়ত: *${record.data.ownerName}*\n📐 মোট জমি: *${record.data.totalLand}*\n🔢 মোট দাগ: *${record.data.plotCount || (record.data.plots ? record.data.plots.length : 0)} টি*${creationDateText}${liveHint}\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_`;
                await this.sendMediaMessage(sessionId, primaryJid, 'document', pdfPath, caption, `Banglarbhumi_Khatian_${cleanKhFile}.pdf`);
                return;
              }
            }
          } else {
            await this.sendTextMessage(sessionId, primaryJid, '⚠️ কোনো দাগ বা খতিয়ান তথ্য খুঁজে পাওয়া যায়নি। অনুগ্রহ করে সঠিক ফরম্যাটে লিখুন:\n*<জেলা> <ব্লক> jl <JL নং> dag <দাগ নং> bb pdf*\nযেমন:\n*Birbhum khayrasole jl 78 dag 218 bb pdf*\nঅথবা\n*Pingla jl 15 plot 74 bb pdf*\n\n💡 _সরাসরি লাইভ পোর্টাল থেকে দেখতে শেষে *live* যোগ করুন_ (যেমন: *bb pdf live*)');
            return;
          }
        } catch (ePdf) {
          logger.error(`Direct BB PDF error: ${ePdf.message}`);
        }
      }

      // Check for Mouza Map request (100% AI-Driven with Context Continuity)
      try {
        const isMouzaMapCmd = await mouzaMapService.isMouzaMapQueryAI(cleanCmd, sessionId, primaryJid);
        if (isMouzaMapCmd) {
          const handled = await mouzaMapService.handleMouzaMapRequest(sessionId, primaryJid, combinedMessage, this, quotedMsg || batch?.effectiveMsg);
          if (handled) return;
        }
      } catch (mErr) {
        logger.error(`[MouzaMap Baileys Error]: ${mErr.message}`);
      }

      // Check for direct Banglarbhumi Admin & Help Commands (bb help, bb login, bb otp <otp>, bb status, bb pending, bb retry, bb clear, bb tracker)
      if (/^(?:bb|banglarbhumi)(?:\s+(?:help|menu|login|otp\s+\d+|status|pending|queue|retry|process|run|tra(?:ck|k)er(?:\s+(?:status|run|list))?|clear(?:\s+(?:queue|pending))?))?$/i.test(cleanCmd) || /^(?:help\s+bb)$/i.test(cleanCmd)) {
        try {
          if (/^(?:(?:bb|banglarbhumi)(?:\s+(?:help|menu))?|help\s+bb)$/i.test(cleanCmd)) {
            const helpText = `🌾 *বাংলার ভূমি (Banglarbhumi) সেবা নির্দেশিকা* 🌾\n━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `🔍 *১. খতিয়ান ও দাগ অনুসন্ধান (Search)*:\n` +
              `• খতিয়ানের তথ্য দেখতে:\n` +
              `  \`<ব্লক> jl <JL নং> khatian <খতিয়ান নং>\`\n` +
              `  _যেমন:_ \`pingla jl 15 khatian 110\`\n` +
              `• দাগের তথ্য ও অংশীদার দেখতে:\n` +
              `  \`<ব্লক> jl <JL নং> dag <দাগ নং>\`\n` +
              `  _যেমন:_ \`pingla jl 15 dag 74\`\n` +
              `• সরাসরি প্রিন্টযোগ্য PDF স্লিপ পেতে শেষে \`bb pdf\` যোগ করুন:\n` +
              `  _যেমন:_ \`pingla jl 15 khatian 110 bb pdf\`\n` +
              `  _অথবা:_ \`pingla jl 15 dag 74 bb pdf\`\n\n` +
              `📝 *২. সরকারি পর্চা (RoR) অনলাইন আবেদন (ফি মকুব)*:\n` +
              `• তাৎক্ষণিক URN পাওয়ার জন্য লিখুন:\n` +
              `  \`ror apply <ব্লক> jl <JL> khatian <খতিয়ান>\`\n` +
              `  _যেমন:_ \`ror apply pingla jl 15 khatian 110\`\n` +
              `• নাম ও ঠিকানা সহ সম্পূর্ণ আবেদন:\n` +
              `  \`ror apply pingla jl 15 khatian 110 name রাম দাস father শ্যাম দাস pin 721155\`\n\n` +
              `📥 *৩. ডিজিটালি স্বাক্ষরিত পর্চা (Signed RoR) ডাউনলোড*:\n` +
              `• আবেদন নম্বর (URN) দিয়ে সরাসরি PDF নামাতে:\n` +
              `  _যেমন:_ \`ROR20261016022085\`\n` +
              `• অথবা লিখুন:\n` +
              `  \`ror download ROR20261016022085\`\n\n` +
              `⚙️ *৪. সেশন ও অ্যাডমিন কমান্ড*:\n` +
              `• সেশন অবস্থা দেখতে: \`bb status\`\n` +
              `• অপেক্ষারত রিকোয়েস্ট দেখতে: \`bb pending\`\n` +
              `• পেন্ডিং কিউ প্রসেস করতে: \`bb retry\`\n` +
              `• পেন্ডিং কিউ খালি করতে: \`bb clear\`\n` +
              `• ট্র্যাকার সামারি দেখতে: \`bb tracker\`\n` +
              `• ট্র্যাকার এখনই চালাতে: \`bb tracker run\`\n` +
              `• নতুন লগইন OTP পাঠাতে: \`bb login\`\n` +
              `• OTP দিয়ে লগইন করতে: \`bb otp <OTP>\`\n` +
              `• সংরক্ষিত রেকর্ডের তালিকা দেখতে: \`bb history\`\n` +
              `━━━━━━━━━━━━━━━━━━━━━\n` +
              `💡 _যেকোনো সময় এই নির্দেশিকা পেতে লিখুন:_ *bb help*`;
            await this.sendTextMessage(sessionId, primaryJid, helpText);
            return;
          }

          if (/^(?:bb|banglarbhumi)\s+login$/i.test(cleanCmd)) {
            const otpRes = await banglarbhumiService.triggerLoginOtp();
            const replyText = otpRes.success
              ? `📩 *বাংলার ভূমি লগইন*\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন OTP পাঠানো হয়েছে!\n\nলগইন সম্পন্ন করতে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)`
              : `❌ *OTP রিকোয়েস্ট ব্যর্থ*: ${otpRes.message}`;
            await this.sendTextMessage(sessionId, primaryJid, replyText);
            return;
          }

          const otpMatch = cleanCmd.match(/^(?:bb|banglarbhumi)\s+otp\s+(\d+)/i);
          if (otpMatch) {
            const otpDigits = otpMatch[1];
            const submitRes = await banglarbhumiService.submitLoginOtp(otpDigits);
            if (submitRes.success) {
              const replyText = `🎉 *বাংলার ভূমি লগইন সফল হয়েছে!*\n\nনতুন সেশন সফলভাবে সেভ করা হয়েছে। এখন যে কোনো গ্রাহক খতিয়ান ও দাগের তথ্য নির্বিঘ্নে দেখতে পারবেন।`;
              await this.sendTextMessage(sessionId, primaryJid, replyText);

              // Automatically process pending customer requests
              this.processPendingBbQueue().catch(qErr => {
                logger.error(`[Banglarbhumi Queue Error]: ${qErr.message}`);
              });
              return;
            } else {
              await this.sendTextMessage(sessionId, primaryJid, `❌ *লগইন ব্যর্থ*: ${submitRes.message}`);
              return;
            }
          }

          if (/^(?:bb|banglarbhumi)\s+status$/i.test(cleanCmd)) {
            const status = banglarbhumiService.getStatus();
            const queue = banglarbhumiService.getPendingQueue();
            const queueLine = queue.length > 0
              ? `⏳ *পেন্ডিং রিকোয়েস্ট*: ${queue.length} টি (তালিকা দেখতে: *bb pending*)`
              : `⏳ *পেন্ডিং রিকোয়েস্ট*: নেই (০ টি)`;
            const replyText = `ℹ️ *বাংলার ভূমি সেশন স্ট্যাটাস*\n━━━━━━━━━━━━━━━━━━━━━\n👤 *User ID*: ${status.username}\n🟢 *লগইন অবস্থা*: ${status.isLoggedIn ? 'সক্রিয় (Active) ✅' : 'লগআউট / এক্সপায়ার্ড ❌'}\n🍪 *কুকি সেভ করা আছে*: ${status.hasCookies ? 'হ্যাঁ' : 'না'}\n${queueLine}\n\nপুনরায় লগইন করতে লিখুন: *bb login*`;
            await this.sendTextMessage(sessionId, primaryJid, replyText);
            return;
          }

          if (/^(?:bb|banglarbhumi)\s+(?:pending|queue)$/i.test(cleanCmd)) {
            const queue = banglarbhumiService.getPendingQueue();
            if (!queue || queue.length === 0) {
              await this.sendTextMessage(sessionId, primaryJid, 'ℹ️ *বাংলার ভূমি পেন্ডিং কিউ*: বর্তমানে কোনো পেন্ডিং রিকোয়েস্ট নেই। সব রিকোয়েস্ট সম্পন্ন হয়েছে। ✅');
              return;
            }

            let msg = `📋 *বাংলার ভূমি - পেন্ডিং রিকোয়েস্টের তালিকা (মোট ${queue.length}টি)*:\n━━━━━━━━━━━━━━━━━━━━━\n`;
            queue.forEach((item, idx) => {
              const userPhone = item.phone || (item.primaryJid ? item.primaryJid.split('@')[0].split(':')[0] : 'অজানা');
              const timeStr = banglarbhumiService.formatBengaliDateTime(item.createdAt);
              const displayNum = item.bataNum ? `${item.qNum}/${item.bataNum}` : item.qNum;
              if (item.type === 'pdf') {
                const label = item.isKhatian ? `📜 খতিয়ান নং: *${displayNum}*` : `🏷️ দাগ নং: *${displayNum}*`;
                const loc = item.loc ? `\n   📍 মৌজা: ${item.loc.mouzaName} (JL ${item.loc.jlNo || '-'}), ব্লক: ${item.loc.blockName}` : '';
                msg += `${idx + 1}. 👤 গ্রাহক: *+${userPhone}*\n   ${label}${loc}\n   🕒 সময়: _${timeStr}_\n\n`;
              } else if (item.type === 'signed_pdf') {
                msg += `${idx + 1}. 👤 গ্রাহক: *+${userPhone}*\n   📄 স্বাক্ষরিত RoR: *${item.rawAppNo}*\n   🕒 সময়: _${timeStr}_\n\n`;
              }
            });
            msg += `━━━━━━━━━━━━━━━━━━━━━\n💡 _লগইন করে সবগুলোর PDF অটো-ডেলিভারি করতে লিখুন:_ *bb otp <OTP>*\n💡 _পেন্ডিং কিউ ম্যানুয়ালি রান করতে লিখুন:_ *bb retry*`;
            await this.sendTextMessage(sessionId, primaryJid, msg);
            return;
          }

          if (/^(?:bb|banglarbhumi)\s+(?:retry|process|run)$/i.test(cleanCmd)) {
            const queue = banglarbhumiService.getPendingQueue();
            if (!queue || queue.length === 0) {
              await this.sendTextMessage(sessionId, primaryJid, 'ℹ️ *বাংলার ভূমি পেন্ডিং কিউ*: বর্তমানে কোনো পেন্ডিং রিকোয়েস্ট নেই। সব রিকোয়েস্ট সম্পন্ন হয়েছে। ✅');
              return;
            }
            await this.sendTextMessage(sessionId, primaryJid, `⏳ *বাংলার ভূমি*: ${queue.length}টি পেন্ডিং রিকোয়েস্ট প্রসেসিং শুরু হয়েছে...`);
            this.processPendingBbQueue().catch(qErr => {
              logger.error(`[Banglarbhumi Queue Manual Error]: ${qErr.message}`);
            });
            return;
          }

          if (/^(?:bb|banglarbhumi)\s+(?:clear|clear\s+queue|clear\s+pending)$/i.test(cleanCmd)) {
            banglarbhumiService.clearPendingQueue();
            await this.sendTextMessage(sessionId, primaryJid, '🗑️ *বাংলার ভূমি পেন্ডিং কিউ খালি করা হয়েছে।* ✅');
            return;
          }

          if (/^(?:bb|banglarbhumi)\s+tra(?:ck|k)er(?:\s+(?:status|list))?$/i.test(cleanCmd)) {
            const sum = await banglarbhumiTrackerService.getTrackerSummary();
            const recents = await banglarbhumiTrackerService.getRecentApplications(5);
            let msg = `🤖 *বাংলার ভূমি - স্বয়ংক্রিয় পর্চা ট্র্যাকার (Auto-Delivery)*\n━━━━━━━━━━━━━━━━━━━━━\n`;
            msg += `⏳ *পেন্ডিং স্বাক্ষর*: ${sum.pending || 0} টি\n`;
            msg += `✅ *মোট ডেলিভারি সম্পন্ন*: ${sum.delivered || 0} টি (আজকে: ${sum.delivered_today || 0} টি)\n`;
            msg += `❌ *বাতিল (Rejected)*: ${sum.rejected || 0} টি\n`;
            msg += `📊 *মোট ট্র্যাক করা আবেদন*: ${sum.total || 0} টি\n`;
            if (recents && recents.length > 0) {
              msg += `\n📋 *সাম্প্রতিক আবেদনসমূহ:*\n`;
              recents.forEach((r, i) => {
                const st = r.status === 'DELIVERED' ? '✅ সই হয়ে ডেলিভার্ড' : (r.status === 'REJECTED' ? '❌ বাতিল' : '⏳ পেন্ডিং');
                msg += `${i + 1}. *${r.urn}* (${r.service_type || 'ROR'})\n   👤 +${r.customer_phone} | ${r.mouza_name || '-'} | ${st}\n`;
              });
            }
            msg += `\n━━━━━━━━━━━━━━━━━━━━━\n💡 _সবগুলো পেন্ডিং এখনই চেক ও ডেলিভারি করতে লিখুন:_ *bb tracker run*`;
            await this.sendTextMessage(sessionId, primaryJid, msg);
            return;
          }

          if (/^(?:bb|banglarbhumi)\s+tra(?:ck|k)er\s+run$/i.test(cleanCmd)) {
            await this.sendTextMessage(sessionId, primaryJid, `⏳ *স্বয়ংক্রিয় ট্র্যাকার সক্রিয় করা হয়েছে*...\nBL&LRO পোর্টাল থেকে পেন্ডিং আবেদনগুলোর স্বাক্ষর স্ট্যাটাস চেক করা হচ্ছে।`);
            const runRes = await banglarbhumiTrackerService.checkPendingApplications();
            if (runRes.running) {
              await this.sendTextMessage(sessionId, primaryJid, `ℹ️ ট্র্যাকার ইতিমধ্যে প্রসেস হচ্ছে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`);
            } else {
              await this.sendTextMessage(sessionId, primaryJid, `✅ *ট্র্যাকার চেক সম্পন্ন*:\n• মোট পেন্ডিং ছিল: ${runRes.totalPending} টি\n• চেক করা হয়েছে: ${runRes.checked} টি\n• নতুন ডেলিভারি: ${runRes.delivered} টি\n• এখনও পেন্ডিং: ${runRes.stillPending} টি`);
            }
            return;
          }
        } catch (errBbCmd) {
          logger.error(`[Banglarbhumi Command Error]: ${errBbCmd.message}`);
          await this.sendTextMessage(sessionId, primaryJid, `❌ কমান্ড প্রসেসিং এরর: ${errBbCmd.message}`);
          return;
        }
      }

      // Check for Banglarbhumi Saved History Commands: "bb history", "bb saved", "bb list"
      if (/^(?:bb|banglarbhumi)\s+(?:history|saved|list)$/i.test(cleanCmd)) {
        try {
          const hist = await banglarbhumiService.getSavedHistory(8, 0);
          if (!hist || !hist.records || hist.records.length === 0) {
            await this.sendTextMessage(sessionId, primaryJid, 'ℹ️ ডেটাবেসে এখনও কোনো সংরক্ষিত রেকর্ড নেই। কোনো দাগ বা খতিয়ান সার্চ করলে তা এখানে স্বয়ংক্রিয়ভাবে সংরক্ষিত হবে।');
            return;
          }

          let msg = `💾 *বাংলার ভূমি - সংরক্ষিত রেকর্ডের তালিকা (মোট ${hist.total}টি)*:\n━━━━━━━━━━━━━━━━━━━━━\n`;
          hist.records.forEach((r, idx) => {
            const timeStr = banglarbhumiService.formatBengaliDateTime(r.updatedAt);
            const jlText = r.jlNo ? ` (JL: ${r.jlNo})` : '';
            const typeLabel = r.recordType === 'plot' ? 'দাগ নং' : 'খতিয়ান নং';
            msg += `${idx + 1}. *${typeLabel} ${r.queryNumber}* • ${r.mouzaName}${jlText}\n`;
            msg += `   📍 ${r.blockName || '-'}, ${r.districtName || '-'}\n`;
            if (r.recordType === 'plot') {
              msg += `   📐 জমি: ${r.totalLand} | 👥 ${r.ownerSummary}\n`;
            } else {
              msg += `   👤 রায়ত: ${r.ownerSummary} | 📐 জমি: ${r.totalLand}\n`;
            }
            msg += `   🕒 শেষ আপডেট: _${timeStr}_\n`;
            msg += `   👉 স্লিপ: *${r.blockName || r.districtName} jl ${r.jlNo || ''} ${r.recordType === 'plot' ? 'dag' : 'khatian'} ${r.queryNumber} bb pdf*\n\n`;
          });

          msg += `━━━━━━━━━━━━━━━━━━━━━\n💡 _যেকোনো রেকর্ডের স্লিপ পেতে সরাসরি উপরের কমান্ডটি লিখে পাঠান।_`;
          await this.sendTextMessage(sessionId, primaryJid, msg);
          return;
        } catch (errHist) {
          logger.error(`Banglarbhumi history command error: ${errHist.message}`);
        }
      }

      // Check for Banglarbhumi Signed ROR / PI / PLM Copy Download or Status
      // Matches: "ROR20261016022085", "ror download ROR20261016022085", "bb ror ROR20261016022085", "পর্চা ROR20261016022085", etc.
      const signedAppMatch = String(combinedMessage || '').match(/\b(ROR\d{14}|PI\d{14}|PLM\d{14})\b/i);
      if (signedAppMatch) {
        const rawAppNo = signedAppMatch[1].toUpperCase();
        try {
          await this.sendTextMessage(sessionId, primaryJid, `⏳ *বাংলার ভূমি অফিশিয়াল পোর্টাল থেকে আবেদন নম্বর ${rawAppNo} এর স্বাক্ষরিত কপি ও স্ট্যাটাস অনুসন্ধান করা হচ্ছে...*\n\nঅনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`);

          const isForceRefresh = /\b(?:fresh|live|refresh)\b/i.test(cleanCmd);
          const res = await banglarbhumiService.downloadSignedPdf(rawAppNo, { forceRefresh: isForceRefresh });

          if (res.success && res.status === 'SIGNED' && res.pdfPath && fs.existsSync(res.pdfPath)) {
            const d = res.data || {};
            const appNo = d.appli_no || rawAppNo;
            const urn = d.urn || rawAppNo;
            const docTitle = rawAppNo.startsWith('PI')
              ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ইনফরমেশন (Signed PI)'
              : (rawAppNo.startsWith('PLM') ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ম্যাপ (Signed PLM)' : 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত পর্চা (Signed RoR)');
            const applicant = d.applicant_name ? `👤 আবেদনকারী: *${d.applicant_name}*\n` : '';
            const loc = (d.dist_name || d.block_name || d.mouza_name)
              ? `📍 মৌজা: *${d.mouza_name || '-'}* | ব্লক: *${d.block_name || '-'}* | জেলা: *${d.dist_name || '-'}*\n`
              : '';
            const kh = d.khatian_no ? `📜 খতিয়ান নং: *${d.khatian_no}*\n` : ((d.kt_pt1 || d.kt_pt2) ? `📜 খতিয়ান/দাগ: *${d.kt_pt1 || '-'}/${d.kt_pt2 || '-'}*\n` : '');
            const dt = d.appli_date ? `🗓️ আবেদনের তারিখ: *${d.appli_date}*\n` : '';

            const caption = `📄 *বাংলার ভূমি - ${docTitle}*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: সফলভাবে প্রস্তুত ও স্বাক্ষরিত\n📋 আবেদন নম্বর: *${appNo}*\n🔖 URN: *${urn}*\n${applicant}${loc}${kh}${dt}\n🖨️ _অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF কপি সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
            await this.sendMediaMessage(sessionId, primaryJid, 'document', res.pdfPath, caption, `${rawAppNo}_Signed.pdf`);
            return;
          } else if (res.status === 'PENDING') {
            const d = res.data || {};
            const appNo = d.appli_no || rawAppNo;
            const urn = d.urn || rawAppNo;
            const applicant = d.applicant_name ? `👤 আবেদনকারী: *${d.applicant_name}*\n` : '';
            const loc = (d.dist_name || d.block_name || d.mouza_name)
              ? `📍 মৌজা: *${d.mouza_name || '-'}* | ব্লক: *${d.block_name || '-'}* | জেলা: *${d.dist_name || '-'}*\n`
              : '';
            const kh = d.khatian_no ? `📜 খতিয়ান নং: *${d.khatian_no}*\n` : '';
            const dt = d.appli_date ? `🗓️ আবেদনের তারিখ: *${d.appli_date}*\n` : '';

            // Auto-enroll in Background Delivery Tracker
            await banglarbhumiTrackerService.registerApplication({
              urn: rawAppNo,
              serviceType: rawAppNo.startsWith('PI') ? 'PI' : 'ROR',
              customerPhone: targetNumber || normalizePhoneNumber(primaryJid) || primaryJid.split('@')[0].split(':')[0],
              primaryJid,
              sessionId,
              applicantName: d.applicant_name || null,
              districtName: d.dist_name || null,
              blockName: d.block_name || null,
              mouzaName: d.mouza_name || null,
              khatianOrPlot: d.khatian_no || null
            }).catch(() => {});

            const pendingMsg = `⏳ *বাংলার ভূমি - পর্চা আবেদন স্ট্যাটাস*\n━━━━━━━━━━━━━━━━━━━━━\n🕒 *স্ট্যাটাস*: প্রসেসিং চলছে / BL&LRO স্বাক্ষরের অপেক্ষায় (Pending Approval)\n📋 আবেদন নম্বর: *${appNo}*\n🔖 URN: *${urn}*\n${applicant}${loc}${kh}${dt}\n🤖 *স্বয়ংক্রিয় ট্র্যাকার সক্রিয়*: BL&LRO অফিস ডিজিটাল সই করামাত্র সরাসরি হোয়াটসঅ্যাপে আপনার মূল Signed PDF ফাইলটি পৌঁছে যাবে! আপনাকে আর বারবার চেক করতে হবে না।`;
            await this.sendTextMessage(sessionId, primaryJid, pendingMsg);
            return;
          } else if (res.status === 'REJECTED') {
            const d = res.data || {};
            const appNo = d.appli_no || rawAppNo;
            const urn = d.urn || rawAppNo;
            const applicant = d.applicant_name ? `👤 আবেদনকারী: *${d.applicant_name}*\n` : '';
            const loc = (d.dist_name || d.block_name || d.mouza_name)
              ? `📍 মৌজা: *${d.mouza_name || '-'}* | ব্লক: *${d.block_name || '-'}* | জেলা: *${d.dist_name || '-'}*\n`
              : '';
            const kh = d.khatian_no ? `📜 খতিয়ান নং: *${d.khatian_no}*\n` : '';
            const dt = d.appli_date ? `🗓️ আবেদনের তারিখ: *${d.appli_date}*\n` : '';

            const rejMsg = `❌ *বাংলার ভূমি - পর্চা আবেদন স্ট্যাটাস*\n━━━━━━━━━━━━━━━━━━━━━\n⚠️ *স্ট্যাটাস*: বাতিল / প্রত্যাখ্যাত (Rejected)\n📋 আবেদন নম্বর: *${appNo}*\n🔖 URN: *${urn}*\n${applicant}${loc}${kh}${dt}`;
            await this.sendTextMessage(sessionId, primaryJid, rejMsg);
            return;
          } else if (res.sessionExpired || res.status === 'UNAUTHORIZED') {
            await banglarbhumiService.triggerLoginOtp().catch(() => {});
            const cleanTarget = String(targetNumber || primaryJid || '');
            const isAdminUser = cleanTarget.includes('8016181551');
            const customerPhone = targetNumber || normalizePhoneNumber(primaryJid) || primaryJid.split('@')[0].split(':')[0];
            banglarbhumiService.addPendingQueue({
              sessionId,
              primaryJid,
              phone: customerPhone,
              type: 'signed_pdf',
              rawAppNo
            });
            if (isAdminUser) {
              const expMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\nআপনার রেজিস্টার্ড মোবাইল নম্বরে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nদয়া করে এখানে লিখুন:\n*bb otp <OTP>* (যেমন: \`bb otp 1234\`)`;
              await this.sendTextMessage(sessionId, primaryJid, expMsg);
            } else {
              await this.sendTextMessage(sessionId, primaryJid, `⏳ *আপনার অনুরোধটি গ্রহণ করা হয়েছে!*\n━━━━━━━━━━━━━━━━━━━━━\n📋 আবেদন নম্বর: *${rawAppNo}*\n\nসরকারি পোর্টাল থেকে স্বাক্ষরিত কপি সংগ্রহের প্রসেসিং চলছে। ভেরিফিকেশন সম্পন্ন হওয়ামাত্র আপনার PDF কপিটি সরাসরি এখানে পাঠিয়ে দেওয়া হবে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`);
              try {
                const adminMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\n👤 গ্রাহক (+${customerPhone}) RoR আবেদন *${rawAppNo}*-এর স্বাক্ষরিত PDF চেয়েছেন।\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nলগইন সম্পন্ন ও PDF ডেলিভারি করতে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)`;
                await this.sendTextMessage(sessionId, '918016181551@s.whatsapp.net', adminMsg);
              } catch (_) {}
            }
            return;
          } else {
            await this.sendTextMessage(sessionId, primaryJid, `⚠️ *পর্চা কপি ডাউনলোড ব্যর্থ*:\n${res.message || 'পোর্টাল থেকে কোনো তথ্য পাওয়া যায়নি।'}`);
            return;
          }
        } catch (errSigned) {
          logger.error(`[Banglarbhumi Signed PDF Error]: ${errSigned.message}`);
          await this.sendTextMessage(sessionId, primaryJid, `❌ ত্রুটি ঘটেছে: ${errSigned.message}`);
          return;
        }
      }

      // Check for Banglarbhumi RoR (Porcha) Online Application
      // Matches: "ror apply", "bb ror apply", "পর্চা আবেদন", "ror আবেদন", etc.
      const isRorApplyCmd = /(?:^|\s)(?:(?:bb\s+)?ror\s+apply|পর্চা\s+আবেদন|ror\s+আবেদন|apply\s+ror)(?:\s|$)/i.test(cleanCmd);
      if (isRorApplyCmd) {
        try {
          const parsed = await banglarbhumiService.parseQueryLocationAndDetails(cleanCmd);
          if (!parsed || !parsed.loc || !parsed.qNum) {
            const helpText = `ℹ️ *বাংলার ভূমি পর্চা (RoR) অনলাইন আবেদনের নিয়মাবলী:*\n━━━━━━━━━━━━━━━━━━━━━\nসঠিক ফরম্যাটে লিখুন:\n👉 *ror apply <জেলা> <ব্লক> jl <JL নং> khatian <খতিয়ান নং>*\n\n*উদাহরণ:*\n• \`ror apply pingla jl 236 khatian 200\`\n• \`ror apply Birbhum khayrasole jl 78 khatian 218\`\n\n💡 *নাম ও ঠিকানা সহ আবেদন করতে:*\n• \`ror apply pingla jl 236 khatian 200 name সুবাস ঘোষ father অমৃতা ঘোষ village জলচক pin 721155\`\n\n⚠️ _আবেদন জমা পড়লে তাৎক্ষণিক সরকারি আবেদন নম্বর (URN) তৈরি হবে এবং কোনো সরকারি ফি লাগবে না (ফি মকুব)।_`;
            await this.sendTextMessage(sessionId, primaryJid, helpText);
            return;
          }

          // Extract optional applicant custom details if supplied in text
          const nameMatch = cleanCmd.match(/(?:name|নাম)\s*[:=\s]?\s*([a-zA-Z\u0980-\u09FF\s]+?)(?=\s+(?:father|guardian|পিতা|বাবা|স্বামী|vill|village|গ্রাম|পোস্ট|ps|থানা|pin|পিন|phone|mobile|মোবাইল|$))/i);
          const fatherMatch = cleanCmd.match(/(?:father|guardian|পিতা|বাবা|স্বামী|husband)\s*[:=\s]?\s*([a-zA-Z\u0980-\u09FF\s]+?)(?=\s+(?:vill|village|গ্রাম|পোস্ট|ps|থানা|pin|পিন|phone|mobile|মোবাইল|$))/i);
          const villMatch = cleanCmd.match(/(?:vill|village|গ্রাম|গ্রামঃ|ঠিকানা)\s*[:=\s]?\s*([a-zA-Z\u0980-\u09FF0-9\s]+?)(?=\s+(?:po|পোস্ট|ps|থানা|pin|পিন|phone|mobile|মোবাইল|$))/i);
          const pinMatch = cleanCmd.match(/(?:pin|পিন|pincode)\s*[:=\s]?\s*(\d{6})/i);
          const phoneInCmdMatch = cleanCmd.match(/(?:phone|mobile|মোবাইল|নম্বর)\s*[:=\s]?\s*(\d{10})/i);

          const applicantPhone = phoneInCmdMatch ? phoneInCmdMatch[1] : (targetNumber || normalizePhoneNumber(primaryJid) || primaryJid.split('@')[0].split(':')[0]);

          let officeProfile = null;
          if (applicantPhone && !nameMatch) {
            try {
              const officeCustomerService = require('./officeCustomer.service');
              officeProfile = await officeCustomerService.lookupCustomer(applicantPhone);
            } catch (ocErr) {
              logger.warn(`[Baileys Ror Apply] Office customer lookup error: ${ocErr.message}`);
            }
          }

          let firstName = '';
          let lastName = '';
          if (nameMatch) {
            const parts = nameMatch[1].trim().split(/\s+/);
            firstName = parts[0] || '';
            lastName = parts.slice(1).join(' ') || '';
          } else if (officeProfile && officeProfile.name) {
            const parts = officeProfile.name.trim().split(/\s+/);
            firstName = parts[0] || '';
            lastName = parts.slice(1).join(' ') || '';
          }
          firstName = firstName || process.env.BB_DEFAULT_FIRST_NAME || 'Avinandan';
          lastName = lastName || process.env.BB_DEFAULT_LAST_NAME || 'Jana';

          let guardianName = fatherMatch ? fatherMatch[1].trim() : (officeProfile?.fatherName ? officeProfile.fatherName.trim() : (process.env.BB_DEFAULT_GUARDIAN_NAME || 'Jugal Jana'));
          
          // Address & PIN: Strictly use Dujipur, Pingla, 721140 unless customer specified in command
          const address1 = villMatch ? `Vill ${villMatch[1].trim()}` : (process.env.BB_DEFAULT_ADDRESS1 || 'Dujipur');
          const address2 = process.env.BB_DEFAULT_ADDRESS2 || 'Pingla';
          const pinCode = pinMatch ? pinMatch[1] : (process.env.BB_DEFAULT_PIN || '721140');
          const khatianDisplay = parsed.bataNum ? `${parsed.qNum}/${parsed.bataNum}` : parsed.qNum;

          await this.sendTextMessage(
            sessionId,
            primaryJid,
            `⏳ *বাংলার ভূমি পোর্টালে খতিয়ান নং ${khatianDisplay} (${parsed.loc.mouzaName} মৌজা)-এর RoR পর্চা আবেদন জমা দেওয়া হচ্ছে...*\n\nঅনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`
          );

          const applyRes = await banglarbhumiService.applyRor({
            dcode: parsed.loc.dcode,
            bcode: parsed.loc.cleanBcode || parsed.loc.bcode,
            mcode: parsed.loc.mcode,
            khatianNo: parsed.qNum,
            bataKhatianNo: parsed.bataNum || '',
            firstName,
            lastName,
            guardianType: '1',
            guardianName,
            address1,
            address2,
            pinCode,
            phone: applicantPhone,
            location: parsed.loc
          });

          if (applyRes.success) {
            // Auto-enroll in Background Delivery Tracker
            await banglarbhumiTrackerService.registerApplication({
              urn: applyRes.applicationNo,
              serviceType: 'ROR',
              customerPhone: applicantPhone,
              primaryJid,
              sessionId,
              applicantName: `${firstName} ${lastName}`.trim(),
              guardianName,
              districtName: parsed.loc.districtName,
              blockName: parsed.loc.blockName,
              mouzaName: parsed.loc.mouzaName,
              jlNo: parsed.loc.jlNo,
              khatianOrPlot: khatianDisplay,
              fee: applyRes.fee || '0'
            }).catch(() => {});

            const customerBadge = officeProfile ? ` (অফিস পোর্টাল গ্রাহক #${officeProfile.id})` : '';
            const successMsg = `📋 *বাংলার ভূমি - অফিশিয়াল পর্চা (RoR) আবেদন সফল হয়েছে!*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: আবেদন সফলভাবে গৃহীত হয়েছে\n🔖 *আবেদন নম্বর (URN)*: *${applyRes.applicationNo}*\n🏛️ *দপ্তর রেফারেন্স (Dept Ref)*: ${applyRes.deptRefNo || '-'}\n📍 *মৌজা*: *${parsed.loc.mouzaName}* (জে.এল. ${parsed.loc.jlNo || '-'})\n🏢 *ব্লক*: *${parsed.loc.blockName}* | *জেলা*: *${parsed.loc.districtName}*\n📜 *খতিয়ান নং*: *${khatianDisplay}*\n👤 *আবেদনকারী*: *${firstName} ${lastName}*${customerBadge}\n💰 *সরকারি প্রসেসিং ফি*: ₹${applyRes.fee || '0'} (ফি মকুব)\n\n🕒 *বর্তমান অবস্থা*: BL&LRO অফিসের অনুমোদনের অপেক্ষায় (Pending)\n\n🤖 *স্বয়ংক্রিয় ট্র্যাকার সক্রিয়*: BL&LRO অফিস ডিজিটাল সই করামাত্র সরাসরি হোয়াটসঅ্যাপে আপনার মূল Signed PDF ফাইলটি পৌঁছে যাবে!\n_(অথবা নিজে চেক করতে যেকোনো সময় URN নম্বরটি পাঠিয়ে দিন)_`;
            await this.sendTextMessage(sessionId, primaryJid, successMsg);
            return;
          } else if (applyRes.sessionExpired) {
            await banglarbhumiService.triggerLoginOtp().catch(() => {});
            const expMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\nআপনার রেজিস্টার্ড মোবাইলে একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nদয়া করে এখানে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)\n\nOTP ভেরিফাই হওয়ামাত্র পুনরায় আবেদনটি স্বয়ংক্রিয়ভাবে প্রসেস করা হবে।`;
            await this.sendTextMessage(sessionId, primaryJid, expMsg);
            return;
          } else {
            await this.sendTextMessage(sessionId, primaryJid, `❌ *RoR পর্চা আবেদন ব্যর্থ*: ${applyRes.message}`);
            return;
          }
        } catch (errApply) {
          logger.error(`[Banglarbhumi Apply Ror Command Error]: ${errApply.message}`);
          await this.sendTextMessage(sessionId, primaryJid, `❌ ত্রুটি ঘটেছে: ${errApply.message}`);
          return;
        }
      }

      // Check for Banglarbhumi PI (Plot Information) Online Application
      // Matches: "pi apply", "bb pi apply", "দাগের তথ্য আবেদন", "pi আবেদন", "apply pi", etc.
      const isPiApplyCmd = /(?:^|\s)(?:(?:bb\s+)?pi\s+apply|দাগের\s+তথ্য\s+আবেদন|দাগ\s+আবেদন|pi\s+আবেদন|apply\s+pi)(?:\s|$)/i.test(cleanCmd);
      if (isPiApplyCmd) {
        try {
          const parsed = await banglarbhumiService.parseQueryLocationAndDetails(cleanCmd);
          if (!parsed || !parsed.loc || !parsed.qNum) {
            const helpText = `ℹ️ *বাংলার ভূমি দাগের তথ্য (PI) অনলাইন আবেদনের নিয়মাবলী:*\n━━━━━━━━━━━━━━━━━━━━━\nসঠিক ফরম্যাটে লিখুন:\n👉 *pi apply <জেলা> <ব্লক> jl <JL নং> plot <দাগ নং>*\n\n*উদাহরণ:*\n• \`pi apply pingla jl 15 plot 316\`\n• \`pi apply pingla jl 15 plot 316/531\`\n\n💡 *নাম ও ঠিকানা সহ আবেদন করতে:*\n• \`pi apply pingla jl 15 plot 316 name রাম দাস father শ্যাম দাস pin 721140\`\n\n⚠️ _আবেদন জমা পড়লে তাৎক্ষণিক সরকারি আবেদন নম্বর (URN) তৈরি হবে।_`;
            await this.sendTextMessage(sessionId, primaryJid, helpText);
            return;
          }

          const nameMatch = cleanCmd.match(/(?:name|নাম)\s*[:=\s]?\s*([a-zA-Z\u0980-\u09FF\s]+?)(?=\s+(?:father|guardian|পিতা|বাবা|স্বামী|vill|village|গ্রাম|পোস্ট|ps|থানা|pin|পিন|phone|mobile|মোবাইল|$))/i);
          const fatherMatch = cleanCmd.match(/(?:father|guardian|পিতা|বাবা|স্বামী|husband)\s*[:=\s]?\s*([a-zA-Z\u0980-\u09FF\s]+?)(?=\s+(?:vill|village|গ্রাম|পোস্ট|ps|থানা|pin|পিন|phone|mobile|মোবাইল|$))/i);
          const villMatch = cleanCmd.match(/(?:vill|village|গ্রাম|গ্রামঃ|ঠিকানা)\s*[:=\s]?\s*([a-zA-Z\u0980-\u09FF0-9\s]+?)(?=\s+(?:po|পোস্ট|ps|থানা|pin|পিন|phone|mobile|মোবাইল|$))/i);
          const pinMatch = cleanCmd.match(/(?:pin|পিন|pincode)\s*[:=\s]?\s*(\d{6})/i);
          const phoneInCmdMatch = cleanCmd.match(/(?:phone|mobile|মোবাইল|নম্বর)\s*[:=\s]?\s*(\d{10})/i);

          const applicantPhone = phoneInCmdMatch ? phoneInCmdMatch[1] : (targetNumber || normalizePhoneNumber(primaryJid) || primaryJid.split('@')[0].split(':')[0]);

          let officeProfile = null;
          if (applicantPhone && !nameMatch) {
            try {
              const officeCustomerService = require('./officeCustomer.service');
              officeProfile = await officeCustomerService.lookupCustomer(applicantPhone);
            } catch (ocErr) {
              logger.warn(`[Baileys PI Apply] Office customer lookup error: ${ocErr.message}`);
            }
          }

          let firstName = '';
          let lastName = '';
          if (nameMatch) {
            const parts = nameMatch[1].trim().split(/\s+/);
            firstName = parts[0] || '';
            lastName = parts.slice(1).join(' ') || '';
          } else if (officeProfile && officeProfile.name) {
            const parts = officeProfile.name.trim().split(/\s+/);
            firstName = parts[0] || '';
            lastName = parts.slice(1).join(' ') || '';
          }
          firstName = firstName || process.env.BB_DEFAULT_FIRST_NAME || 'Avinandan';
          lastName = lastName || process.env.BB_DEFAULT_LAST_NAME || 'Jana';

          let guardianName = fatherMatch ? fatherMatch[1].trim() : (officeProfile?.fatherName ? officeProfile.fatherName.trim() : (process.env.BB_DEFAULT_GUARDIAN_NAME || 'Jugal Jana'));
          
          // Address & PIN: Strictly use Dujipur, Pingla, 721140 unless customer specified in command
          const address1 = villMatch ? `Vill ${villMatch[1].trim()}` : (process.env.BB_DEFAULT_ADDRESS1 || 'Dujipur');
          const address2 = process.env.BB_DEFAULT_ADDRESS2 || 'Pingla';
          const pinCode = pinMatch ? pinMatch[1] : (process.env.BB_DEFAULT_PIN || '721140');
          const plotDisplay = parsed.bataNum ? `${parsed.qNum}/${parsed.bataNum}` : parsed.qNum;

          await this.sendTextMessage(
            sessionId,
            primaryJid,
            `⏳ *বাংলার ভূমি পোর্টালে দাগ নং ${plotDisplay} (${parsed.loc.mouzaName} মৌজা)-এর PI (দাগের তথ্য) আবেদন জমা দেওয়া হচ্ছে...*\n\nঅনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`
          );

          const applyRes = await banglarbhumiService.applyPi({
            dcode: parsed.loc.dcode,
            bcode: parsed.loc.cleanBcode || parsed.loc.bcode,
            mcode: parsed.loc.mcode,
            plotNo: parsed.qNum,
            bataPlotNo: parsed.bataNum || '',
            firstName,
            lastName,
            guardianType: '1',
            guardianName,
            address1,
            address2,
            pinCode,
            phone: applicantPhone,
            location: parsed.loc
          });

          if (applyRes.success) {
            // Auto-enroll in Background Delivery Tracker
            await banglarbhumiTrackerService.registerApplication({
              urn: applyRes.applicationNo,
              serviceType: 'PI',
              customerPhone: applicantPhone,
              primaryJid,
              sessionId,
              applicantName: `${firstName} ${lastName}`.trim(),
              guardianName,
              districtName: parsed.loc.districtName,
              blockName: parsed.loc.blockName,
              mouzaName: parsed.loc.mouzaName,
              jlNo: parsed.loc.jlNo,
              khatianOrPlot: plotDisplay,
              fee: applyRes.fee || '0'
            }).catch(() => {});

            const customerBadge = officeProfile ? ` (অফিস পোর্টাল গ্রাহক #${officeProfile.id})` : '';
            const successMsg = `📋 *বাংলার ভূমি - অফিশিয়াল দাগের তথ্য (PI) আবেদন সফল হয়েছে!*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: আবেদন সফলভাবে গৃহীত হয়েছে\n🔖 *আবেদন নম্বর (URN)*: *${applyRes.applicationNo}*\n🏛️ *দপ্তর রেফারেন্স (Dept Ref)*: ${applyRes.deptRefNo || '-'}\n📍 *মৌজা*: *${parsed.loc.mouzaName}* (জে.এল. ${parsed.loc.jlNo || '-'})\n🏢 *ব্লক*: *${parsed.loc.blockName}* | *জেলা*: *${parsed.loc.districtName}*\n🏷️ *দাগ নং*: *${plotDisplay}*\n👤 *আবেদনকারী*: *${firstName} ${lastName}*${customerBadge}\n💰 *সরকারি প্রসেসিং ফি*: ₹${applyRes.fee || '0'} (ফি মকুব)\n\n🕒 *বর্তমান অবস্থা*: BL&LRO অফিসের অনুমোদনের অপেক্ষায় (Pending)\n\n🤖 *স্বয়ংক্রিয় ট্র্যাকার সক্রিয়*: BL&LRO অফিস ডিজিটাল সই করামাত্র সরাসরি হোয়াটসঅ্যাপে আপনার মূল Signed PDF ফাইলটি পৌঁছে যাবে!\n_(অথবা নিজে চেক করতে যেকোনো সময় URN নম্বরটি পাঠিয়ে দিন)_`;
            await this.sendTextMessage(sessionId, primaryJid, successMsg);
            return;
          } else if (applyRes.sessionExpired) {
            await banglarbhumiService.triggerLoginOtp().catch(() => {});
            const expMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\nআপনার রেজিস্টার্ড মোবাইলে একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nদয়া করে এখানে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)\n\nOTP ভেরিফাই হওয়ামাত্র পুনরায় আবেদনটি স্বয়ংক্রিয়ভাবে প্রসেস করা হবে।`;
            await this.sendTextMessage(sessionId, primaryJid, expMsg);
            return;
          } else {
            await this.sendTextMessage(sessionId, primaryJid, `❌ *PI আবেদন ব্যর্থ*: ${applyRes.message}`);
            return;
          }
        } catch (errApplyPi) {
          logger.error(`[Banglarbhumi Apply PI Command Error]: ${errApplyPi.message}`);
          await this.sendTextMessage(sessionId, primaryJid, `❌ ত্রুটি ঘটেছে: ${errApplyPi.message}`);
          return;
        }
      }
      } // end if (isOwnerAdminSession) direct Cyber Cafe / WB command interceptors

      // Check if AI previously put this chat into temporary 10-minute sleep mode
      if (targetNumber && await this.isChatSleeping(sessionId, targetNumber)) {
        logger.info(`😴 [Chat Sleep Mode] Skipping AI auto-reply for ${targetNumber} in session ${sessionId} (10m sleep active).`);
        return;
      }

      // Check for bot-to-bot loop or repetitive automated spam before triggering AI
      if (targetNumber) {
        const loopPreCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, combinedMessage, history, null, sessionId);
        if (loopPreCheck.isBotLoop) {
          logger.warn(`🛑 [Gemini Bot Aborted] Bot loop detected on incoming message from ${targetNumber} (${loopPreCheck.reason}). Suppressing auto-reply.`);
          return;
        }
      }

      // Fetch long-term user profile summary for prompt injection (session-isolated)
      let userSummaryText = null;
      if (targetNumber) {
        try {
          const sumData = await memoryService.getUserSummary(targetNumber, sessionId);
          if (sumData && sumData.summary) {
            userSummaryText = sumData.summary;
          }
        } catch (e) { }
      }

      // 0. Ultra-Fast Zero-Token Intent Classification & Triage via Gemini Decision 1 (Decisions API)
      let aiDecision = null;
      try {
        const recentHistory = targetNumber ? await memoryService.getContextHistory(sessionId, targetNumber, 6) : [];
        aiDecision = await geminiService.classifyWhatsAppIntent(combinedMessage, { 
          sessionId, 
          callerJid: primaryJid || targetNumber,
          history: recentHistory
        });
        if (aiDecision) {
          logger.info(`[Gemini Decision 1 Router] Detected Intent: "${aiDecision.intent}" (Confidence: ${Number(aiDecision.confidence).toFixed(2)}) for ${targetNumber || primaryJid}`);

          // Smart Natural Language Opt-Out handling via Decision 1 (Strict confirmation to prevent false-positives)
          const isExplicitOptOutText = /(?:stop|unsubscribe|unsub|optout|opt-out|বন্ধ\s*করো|মেসেজ\s*পাঠাবেন\s*না|আর\s*মেসেজ\s*দিও\s*না|অ্যালার্ট\s*বন্ধ)/i.test(combinedMessage);
          if (aiDecision.is_opt_out && isExplicitOptOutText && targetNumber) {
            try {
              const [sessOwner] = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
              const ownerId = sessOwner ? sessOwner.user_id : 1;
              await ignoredNumberService.addIgnoredNumber(targetNumber, 'Gemini Decision 1 Auto Opt-Out', ownerId);
              await this.sendTextMessage(sessionId, primaryJid, 'You have been unsubscribed from automated promotional messages. Thank you.');
              return;
            } catch (optErr) {
              logger.warn(`[AI Opt-Out Error]: ${optErr.message}`);
            }
          }

          // Smart AI Bot-to-Bot Loop Defense via Gemini Decision 1
          if (aiDecision.is_automated_bot && targetNumber) {
            try {
              const [sessOwner] = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
              const ownerId = sessOwner ? sessOwner.user_id : 1;
              const reason = 'Auto-blocked: Gemini Decision 1 detected automated bot/IVR loop';
              await ignoredNumberService.addIgnoredNumber(targetNumber, reason, ownerId);
              logger.warn(`🛑 [Bot Loop Defense] Gemini Decision 1 detected automated bot from ${targetNumber} ("${combinedMessage}"). Auto-added to ignored numbers. Suppressing reply.`);
              try {
                const socket = this.getSocket(sessionId);
                if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
              } catch (e) { }
              return;
            } catch (botErr) {
              logger.warn(`[AI Bot Loop Defense Error]: ${botErr.message}`);
            }
          }

          // Voice Note Intent Handling
          if (aiDecision.wants_voice_note) {
            userSummaryText = userSummaryText
              ? `${userSummaryText}\n\n[USER REQUESTED SPOKEN/AUDIO RESPONSE: Format your response naturally as a spoken script in the user's language so it can be spoken out loud.]`
              : "[USER REQUESTED SPOKEN/AUDIO RESPONSE: Format your response naturally as a spoken script in the user's language so it can be spoken out loud.]";
          }

          // Reminder Intent Injection
          if (aiDecision.is_reminder || aiDecision.intent === 'reminder') {
            const remInstruction = '[USER REMINDER REQUEST: The user is requesting to set a reminder, alarm, or task schedule. Acknowledge the task and time clearly and include [REMINDER_ACTION: {"action":"SET", "task":"<clean task description>", "target_time":"YYYY-MM-DD HH:mm:ss", "recurrence":"none"|"daily"|"weekly"|"monthly", "delivery":"text"|"voice"}] in your response.]';
            userSummaryText = userSummaryText ? `${userSummaryText}\n\n${remInstruction}` : remInstruction;
          }

          // Smart Web Link Reading via Jina Reader Grounding
          const readableUrl = jinaService.extractReadableUrl(combinedMessage);
          if (readableUrl && (aiDecision.should_fetch_web_content || aiDecision.link_action === 'news_article')) {
            try {
              const articleMarkdown = await jinaService.readUrl(readableUrl);
              if (articleMarkdown) {
                const webFeed = `[WEB ARTICLE CONTENT FOR ${readableUrl} VIA JINA READER]:\n${articleMarkdown}\n[END WEB ARTICLE CONTENT. Read this content carefully to answer the user's question accurately in the user's language.]`;
                userSummaryText = userSummaryText ? `${userSummaryText}\n\n${webFeed}` : webFeed;
                logger.info(`✓ [Jina Reader Grounding] Injected live webpage markdown for ${readableUrl} into prompt for ${targetNumber || primaryJid}`);
              }
            } catch (jinaErr) {
              logger.warn(`[Jina Reader Warning]: ${jinaErr.message}`);
            }
          }

          // Smart Real-time Live Web Search Grounding via Jina Search
          if (aiDecision.needs_live_search || aiDecision.intent === 'web_search') {
            try {
              const liveSearchResults = await jinaService.search(combinedMessage);
              if (liveSearchResults) {
                const searchFeed = `[REAL-TIME LIVE WEB SEARCH RESULTS]:\n${liveSearchResults}\n[END LIVE SEARCH. Use the most recent facts above to answer the user's inquiry accurately in the user's language.]`;
                userSummaryText = userSummaryText ? `${userSummaryText}\n\n${searchFeed}` : searchFeed;
                logger.info(`✓ [Jina Search Grounding] Injected live search results for "${combinedMessage.substring(0, 40)}" for ${targetNumber || primaryJid}`);
              }
            } catch (searchErr) {
              logger.warn(`[Jina Search Warning]: ${searchErr.message}`);
            }
          }

          // Urgent Escalation Detection
          if (aiDecision.is_escalation) {
            logger.warn(`🚨 [Urgent Escalation] Frustrated user ${targetNumber || primaryJid}: "${combinedMessage}"`);
            const escalationTag = `[URGENT ESCALATION DETECTED: The user is expressing severe frustration, anger, or an emergency. Be exceptionally polite, empathetic, calm, and reassuring. Offer immediate assistance and mention that our team is monitoring.]`;
            userSummaryText = userSummaryText ? `${userSummaryText}\n\n${escalationTag}` : escalationTag;
          }
        }
      } catch (decErr) {
        logger.debug(`[Gemini Decision 1 Router Error]: ${decErr.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Live Cricket Scores
      const isTrivialMsg = isTrivialConversationalMessage(combinedMessage);
      try {
        const isCricket = (aiDecision?.intent === 'cricket_score') || cricketScoreService.isCricketScoreQuery(combinedMessage);
        const queryForCricket = isTrivialMsg ? '' : geminiService.resolveConversationDomainContext(combinedMessage, history, (text) => isCricket || cricketScoreService.isCricketScoreQuery(text));

        if (isCricket || (!isTrivialMsg && cricketScoreService.isCricketScoreQuery(queryForCricket))) {
          const cricketFeed = await cricketScoreService.getLiveCricketFeedPrompt(queryForCricket);
          if (cricketFeed) {
            userSummaryText = userSummaryText
              ? `${userSummaryText}\n\n${cricketFeed}`
              : cricketFeed;
            logger.info(`[Cricket Engine] Injected real-time live cricket feed into Gemini prompt for ${targetNumber || primaryJid}`);
          }
        }
      } catch (errCric) {
        logger.warn(`[Cricket Engine Warning]: ${errCric.message}`);
      }

      if (isOwnerAdminSession) {
      // 100% AI-Driven Contextual Grounding for Indian Railways PNR Status
      try {
        const isPnr = (aiDecision?.intent === 'pnr_status') || pnrService.isPnrQuery(combinedMessage);
        const queryForPnr = isTrivialMsg ? '' : geminiService.resolveConversationDomainContext(combinedMessage, history, (text) => isPnr || pnrService.isPnrQuery(text));
        const targetPnr = pnrService.extractPnr(queryForPnr);

        if (targetPnr || isPnr) {
          const pnrToQuery = targetPnr || pnrService.extractPnr(combinedMessage);
          if (pnrToQuery) {
            const pnrData = await pnrService.getPnrStatus(pnrToQuery);
            if (pnrData) {
              const pnrFeed = pnrService.getPnrFeedPrompt(pnrToQuery, pnrData);
              userSummaryText = userSummaryText
                ? `${userSummaryText}\n\n${pnrFeed}`
                : pnrFeed;
              logger.info(`[PNR Engine] Injected real-time PNR feed for ${pnrToQuery} into Gemini prompt for ${targetNumber || primaryJid}`);
            }
          }
        }
      } catch (errPnr) {
        logger.warn(`[PNR Engine Warning]: ${errPnr.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Indian Railways Train Live Running Status
      try {
        const isTrain = (aiDecision?.intent === 'train_status') || trainStatusService.isTrainStatusQuery(combinedMessage);
        const queryForTrain = geminiService.resolveConversationDomainContext(combinedMessage, history, (text) => isTrain || trainStatusService.isTrainStatusQuery(text));
        const targetTrain = trainStatusService.extractTrainNumber(queryForTrain) || trainStatusService.extractTrainNumber(combinedMessage);

        if (targetTrain) {
          const trainData = await trainStatusService.getTrainLiveStatus(targetTrain);
          if (trainData) {
            const trainFeed = trainStatusService.getTrainStatusFeedPrompt(targetTrain, trainData);
            userSummaryText = userSummaryText
              ? `${userSummaryText}\n\n${trainFeed}`
              : trainFeed;
            logger.info(`[Train Status Engine] Injected real-time live status for ${targetTrain} into Gemini prompt for ${targetNumber || primaryJid}`);
          }
        }
      } catch (errTrain) {
        logger.warn(`[Train Status Engine Warning]: ${errTrain.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Banglarbhumi Land Records
      try {
        const isLand = (aiDecision?.intent === 'banglarbhumi_land') || banglarbhumiService.isBanglarbhumiQuery(combinedMessage);
        const queryForLand = geminiService.resolveConversationDomainContext(combinedMessage, history, (text) => isLand || banglarbhumiService.isBanglarbhumiQuery(text));
        if (isLand || banglarbhumiService.isBanglarbhumiQuery(queryForLand)) {
          const landFeed = await banglarbhumiService.getBanglarbhumiLivePrompt(queryForLand);
          if (landFeed) {
            userSummaryText = userSummaryText
              ? `${userSummaryText}\n\n${landFeed}`
              : landFeed;
            logger.info(`[Banglarbhumi Engine] Injected real-time live land record status into Gemini prompt for ${targetNumber || primaryJid}`);
          }
        }
      } catch (errBb) {
        logger.warn(`[Banglarbhumi Engine Warning]: ${errBb.message}`);
      }

      // 100% AI-Driven Contextual Grounding for WBSEDCL Electricity Bill
      try {
        const isWb = (aiDecision?.intent === 'electricity_bill') || wbsedclService.isWbsedclQuery(combinedMessage);
        const queryForWbsedcl = geminiService.resolveConversationDomainContext(combinedMessage, history, (text) => isWb || wbsedclService.isWbsedclQuery(text));

        if (isWb || wbsedclService.isWbsedclQuery(queryForWbsedcl)) {
          const wbsedclFeed = await wbsedclService.getWbsedclLivePrompt(queryForWbsedcl);
          if (wbsedclFeed) {
            userSummaryText = userSummaryText
              ? `${userSummaryText}\n\n${wbsedclFeed}`
              : wbsedclFeed;
            logger.info(`[WBSEDCL Engine] Injected real-time live electricity bill status into Gemini prompt for ${targetNumber || primaryJid}`);
          }
        }
      } catch (errWb) {
        logger.warn(`[WBSEDCL Engine Warning]: ${errWb.message}`);
      }
      } // end if (isOwnerAdminSession) Railway / Banglarbhumi / WBSEDCL contextual grounding

      logger.info(`[Gemini Bot Triggered] Session: ${sessionId} | Target: ${primaryJid} | Phone: ${targetNumber || 'N/A'} | Batched fragments: ${batchCount} | History turns: ${history.length} | HasSummary: ${Boolean(userSummaryText)} | Prompt: "${combinedMessage}"`);

      // Start typing indicator on WhatsApp
      try {
        const socket = this.getSocket(sessionId);
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      // 2. Generate Gemini AI response with conversation context & long-term profile facts
      let aiResponse = null;

      // Smart Multimodal Video Detection: If message contains a YouTube / Facebook / Instagram video link, analyze video/audio directly
      if (videoUrlService.isVideoUrl(combinedMessage)) {
        try {
          const videoResult = await videoUrlService.processAndAnalyzeVideo(combinedMessage, history, userSummaryText, { sessionId, senderPhone: targetNumber, remoteJid: primaryJid });
          if (videoResult && videoResult.reply) {
            aiResponse = videoResult.reply;
            logger.info(`✓ [VideoUrl Service] Generated Multimodal AI Response for video URL in session: ${sessionId}`);
          }
        } catch (vidErr) {
          logger.warn(`[VideoUrl Service Error]: ${vidErr.message}`);
        }
      }

      if (!aiResponse) {
        let modelCandidates = null;
        if (aiDecision?.complexity === 'complex') {
          modelCandidates = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash'];
        } else if (aiDecision?.complexity === 'simple') {
          modelCandidates = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
        }

        aiResponse = await geminiService.generateResponse(combinedMessage, history, userSummaryText, {
          sessionId,
          senderPhone: targetNumber,
          remoteJid: primaryJid,
          modelCandidates
        });
      }
      if (aiResponse) {
        // Check if Gemini detected an automated bot-to-bot loop
        if (targetNumber) {
          const loopPostCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, combinedMessage, history, aiResponse, sessionId);
          if (loopPostCheck.isBotLoop) {
            logger.warn(`🛑 [Gemini Bot Aborted] Bot loop detected by Gemini AI for ${targetNumber} (${loopPostCheck.reason}). Suppressing reply.`);
            try {
              const socket = this.getSocket(sessionId);
              if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
            } catch (e) { }
            return;
          }
        }

        // 3. Check and execute any structured AI Reminder Actions
        const reminderMatch = aiResponse.match(/\[REMINDER_ACTION:\s*(\{[\s\S]*?\})\]/i);
        let reminderHandled = false;
        if (reminderMatch) {
          try {
            const actionData = JSON.parse(reminderMatch[1]);
            const remResult = await reminderService.handleReminderAction(actionData, {
              sessionId,
              userJid: primaryJid,
              phoneNumber: targetNumber,
              promptText: combinedMessage,
              deliveryMode: (aiDecision?.wants_voice_note || /(?:voice|ভয়েস|মুখে)/i.test(combinedMessage)) ? 'voice_note' : 'text'
            });
            if (remResult) {
              reminderHandled = true;
              logger.info(`✓ [AI Reminder Action Executed] Action: ${actionData.action} for ${primaryJid} | Result: Success`);
            } else {
              logger.warn(`[AI Reminder Action Notice] handleReminderAction returned null for ${primaryJid}, will check NLP safety net.`);
            }
          } catch (remErr) {
            logger.warn(`[Reminder Action Error]: ${remErr.message}`);
          }
        }

        // Double-layer safety net: Ingest text message with NLP parser when confirmed by Decision 1 or NLP if action tag did not complete
        if (!reminderHandled && combinedMessage && (aiDecision?.is_reminder || aiDecision?.intent === 'reminder' || reminderService.parseReminderIntentFromText(combinedMessage))) {
          try {
            const autoRem = await reminderService.extractAndScheduleReminderFromPrompt(combinedMessage, {
              sessionId,
              userJid: primaryJid,
              phoneNumber: targetNumber,
              deliveryMode: aiDecision?.wants_voice_note ? 'voice_note' : 'text'
            });
            if (autoRem) {
              reminderHandled = true;
              logger.info(`✓ [AI Reminder Safety Net] Successfully scheduled reminder for ${primaryJid} (ID: ${autoRem.id})`);
            }
          } catch (e) {
            logger.warn(`[Reminder Safety Net Error]: ${e.message}`);
          }
        }

        // 4. Check and execute structured AI Image Generation Actions if triggered by Gemini
        const imageMatch = aiResponse.match(/\[IMAGE_GENERATION:\s*(\{[\s\S]*?\})\]/i);
        if (imageMatch) {
          try {
            const imgData = JSON.parse(imageMatch[1]);
            const imagePrompt = (imgData && imgData.prompt) ? imgData.prompt.trim() : combinedMessage;
            if (imagePrompt && imagePrompt.length >= 2) {
              logger.info(`🎨 [AI Structured Image Trigger] Generating image from Gemini prompt: "${imagePrompt}"`);
              this.handleImageGeneration(sessionId, primaryJid, fallbackJid, imagePrompt, targetNumber, quotedMsg).catch(imgErr => {
                logger.error(`Error in structured image generation: ${imgErr.message}`);
              });
            }
          } catch (imgErr) {
            logger.warn(`[Image Action Error]: ${imgErr.message}`);
          }
        }

        // 5. Safety Net: Check and execute structured AI Office Portal Actions if triggered by Gemini
        const officeDocMatch = aiResponse.match(/\[OFFICE_PORTAL_ACTION:\s*(\{[\s\S]*?\})\]/i);
        if (officeDocMatch) {
          try {
            const actionData = JSON.parse(officeDocMatch[1]);
            if (actionData.action === 'SEND_DOCUMENT' || actionData.document_id || actionData.query) {
              const officeCustomerService = require('./officeCustomer.service');
              const isAdmin = await officeCustomerService.isSessionAdmin(sessionId);
              if (isAdmin) {
                const queryParam = actionData.query || actionData.document_id;
                const reqPhone = actionData.customer_phone || targetNumber;
                const docItem = await officeCustomerService.getCustomerFileForDelivery(reqPhone, queryParam, sessionId, null, targetNumber);
                if (docItem && docItem.found && docItem.filePath && !docItem.unauthorized) {
                  await this.sendMediaMessage(
                    sessionId,
                    primaryJid,
                    docItem.type || 'document',
                    docItem.filePath,
                    docItem.caption || '',
                    docItem.fileName || 'document.pdf'
                  );
                  logger.info(`✓ [Office Portal Safety Net Executed] Delivered ${docItem.fileName} (${docItem.type}) to ${primaryJid}`);
                }
              }
            }
          } catch (offErr) {
            logger.warn(`[Office Action Safety Net Error]: ${offErr.message}`);
          }
        }

        const cleanAiReply = cleanAiGeneratedText(aiResponse);
        const messageParts = splitAiMultiMessages(aiResponse);

        logger.info(`[Gemini Bot Reply Generated] Parts: ${messageParts.length} | Text: "${cleanAiReply}"`);

        const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};
        const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);
        // 100% AI-Driven Intent + Regex Safety Net for On-Demand Voice Notes
        const isAiVoiceTagged = /\[VOICE_NOTE_REQUESTED\]/i.test(aiResponse);
        const isVoiceRequested = isAiVoiceTagged || isVoiceReplyRequested(combinedMessage);
        if (isVoiceRequested) {
          let isTtsEnabled = true;
          try {
            const { query } = require('../config/database');
            const [sessRow] = await query("SELECT tts_enabled FROM sessions WHERE session_id = ? LIMIT 1", [sessionId]);
            if (sessRow && (sessRow.tts_enabled === 0 || sessRow.tts_enabled === '0')) {
              isTtsEnabled = false;
            }
          } catch (e) { }

          if (isTtsEnabled) {
            try {
              const socket = this.getSocket(sessionId);
              if (socket && primaryJid) await socket.sendPresenceUpdate('recording', primaryJid);
            } catch (e) { }

            try {
              const ttsService = require('./tts.service');
              logger.info(`🎙️ [Text-to-Voice on Demand Triggered] Generating voice note for prompt: "${combinedMessage}"`);
              const oggPath = await ttsService.generateVoiceNote(cleanAiReply, 'auto', sessionId);

              if (oggPath && fs.existsSync(oggPath)) {
                let audioBuffer = null;
                try { audioBuffer = fs.readFileSync(oggPath); } catch (e) { }

                const audioPayload = audioBuffer
                  ? { audio: audioBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true }
                  : { audio: { url: oggPath }, mimetype: 'audio/ogg; codecs=opus', ptt: true };

                const socket = this.getSocket(sessionId);
                let deliveredAsVoice = false;
                let sentResult = null;
                for (const destJid of targetJids) {
                  try {
                    sentResult = await socket.sendMessage(destJid, audioPayload);
                    deliveredAsVoice = true;
                    logger.info(`✓ [Text-to-Voice on Demand Sent] Delivered PTT audio voice note to ${destJid}`);
                    break;
                  } catch (vErr) {
                    logger.warn(`Failed sending on-demand voice note to ${destJid}: ${vErr.message}`);
                  }
                }

                if (deliveredAsVoice && sentResult?.key?.id) {
                  this.markMessageAsProcessed(sessionId, sentResult.key.id);
                  const audioMsgProto = sentResult.message || { audioMessage: audioPayload };
                  this.cacheSentMessage(sessionId, sentResult.key.id, audioMsgProto);
                  try {
                    const timestamp = Math.floor(Date.now() / 1000);
                    await query(
                      `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
                       VALUES (?, ?, ?, ?, 1, 'audio', '🎙️ Voice Note (On Demand)', 'SENT', ?, ?)
                       ON DUPLICATE KEY UPDATE status = VALUES(status), from_me = 1, raw_payload = VALUES(raw_payload)`,
                      [sessionId, sentResult.key.id, primaryJid, socket?.user?.id || 'me', timestamp, JSON.stringify(sentResult)]
                    );
                  } catch (dbErr) { }

                  // Save to chat memory as audio
                  if (targetNumber && targetNumber.length <= 13) {
                    await memoryService.addMessage(sessionId, targetNumber, 'model', cleanAiReply, {
                      message_id: sentResult.key.id,
                      message_timestamp: sentResult.messageTimestamp || Math.floor(Date.now() / 1000),
                      message_type: 'audio',
                      file_path: oggPath,
                      file_name: path.basename(oggPath),
                      file_size: fs.statSync(oggPath).size,
                      mime_type: 'audio/ogg',
                      quoted_message_id: batchMsgId
                    });
                  }

                  // Extended cleanup: 30 minutes
                  setTimeout(() => {
                    try { if (fs.existsSync(oggPath)) fs.unlinkSync(oggPath); } catch (e) { }
                  }, 30 * 60 * 1000);

                  try {
                    if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
                  } catch (e) { }

                  return; // Successfully delivered on-demand voice note!
                }
              }
            } catch (vGenErr) {
              logger.warn(`[Text-to-Voice on Demand Fail]: ${vGenErr.message}. Falling back to standard text.`);
            }
          }
        }


        // Multi-Message Delivery: If AI separated response into multiple natural messages
        if (messageParts.length > 1) {
          for (let idx = 0; idx < messageParts.length; idx++) {
            const partText = messageParts[idx];
            const isFirst = idx === 0;

            if (!isFirst) {
              try {
                const socket = this.getSocket(sessionId);
                if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
              } catch (e) { }
              await delay(1600);
            }

            for (const destJid of targetJids) {
              try {
                const sentResult = await this.sendTextMessage(sessionId, destJid, partText, {});
                if (targetNumber && targetNumber.length <= 13) {
                  await memoryService.addMessage(sessionId, targetNumber, 'model', partText, {
                    message_id: sentResult?.key?.id || null,
                    message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
                    message_type: 'text',
                    quoted_message_id: batchMsgId
                  });
                }
                break;
              } catch (partErr) {
                logger.warn(`Multi-part text send failed for ${destJid}: ${partErr.message}`);
              }
            }
          }

          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
          } catch (e) { }
          return;
        }

        if (!cleanAiReply || !cleanAiReply.trim()) {
          logger.warn(`[Gemini Bot Suppressed] Cleaned reply was empty for ${primaryJid}. Suppressing empty bubble.`);
          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
          } catch (e) { }
          return;
        }

        let sent = false;
        let sentResult = null;

        for (const destJid of targetJids) {
          if (sent) break;
          // Send plain direct unquoted text message
          try {
            sentResult = await this.sendTextMessage(sessionId, destJid, cleanAiReply);
            sent = true;
            logger.info(`✓ [Gemini Bot Reply Sent Direct] Delivered reply to ${destJid}`);
          } catch (errDirect) {
            logger.error(`Failed sending direct AI reply to ${destJid}: ${errDirect.message}`);
          }
        }

        // 3. Fallback: If session was temporarily offline/reconnecting, retry after short pause or enqueue
        if (!sent) {
          logger.warn(`[Delivery Fallback] Session ${sessionId} was offline. Retrying delivery in 3.5s...`);
          await delay(3500);
          for (const destJid of targetJids) {
            if (sent) break;
            try {
              sentResult = await this.sendTextMessage(sessionId, destJid, cleanAiReply, {});
              sent = true;
              logger.info(`✓ [Gemini Bot Reply Recovered & Delivered] Sent to ${destJid}`);
            } catch (rErr) { }
          }
          if (!sent) {
            try {
              const queueService = require('./queue.service');
              await queueService.enqueue(sessionId, 'send_text', { to: primaryJid, text: cleanAiReply, options: sendOpts }, 10);
              logger.info(`[Queue Fallback] Enqueued Text AI reply to queue_jobs for ${primaryJid}`);
            } catch (qErr) {
              logger.error(`Failed to enqueue text reply: ${qErr.message}`);
            }
          }
        }

        // 4. Save model response to memory repository (role: 'model') with real message_id & timestamp
        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'model', cleanAiReply, {
            message_id: sentResult?.key?.id || null,
            message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
            message_type: 'text',
            quoted_message_id: batchMsgId
          });
        }

        try {
          const socket = this.getSocket(sessionId);
          if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
        } catch (e) { }

        // Check if AI generated a CSV/Excel code block or markdown table, convert to .xlsx and send
        await this.checkAndSendExcel(sessionId, primaryJid, aiResponse, sendOpts, combinedMessage);

        // Check if user or AI requested a printable PDF for WBSEDCL Bill or Banglarbhumi Land Record
        await this.checkAndSendPrintablePdf(sessionId, primaryJid, combinedMessage, aiResponse, history);
      }
    } catch (err) {
      logger.error(`Process text batch error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * AI Image Generation Handler
   * Enhances user prompt using Gemini and renders via Hugging Face (FLUX.1 / SDXL)
   * with zero-cost high-speed fallback.
   */
  async handleImageGeneration(sessionId, primaryJid, fallbackJid, rawPrompt, targetNumber, quotedMsg = null) {
    try {
      const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);
      const socket = this.getSocket(sessionId);

      // If user provided empty or very short prompt (e.g. just typed "/image")
      if (!rawPrompt || rawPrompt.trim().length < 2) {
        const helpText = `🎨 *AI Image Generator*\n\nঅনুগ্রহ করে ছবির একটি ছোট বর্ণনা দিন।\n\n*ব্যবহার করার নিয়ম:*\n• \`/image সূর্যাস্তের নদী ও গ্রাম\`\n• \`/draw a cute puppy in a garden\`\n• \`!imagine futuristic sports car in neon city, 8k\``;
        for (const destJid of targetJids) {
          try {
            await this.sendTextMessage(sessionId, destJid, helpText, quotedMsg ? { quoted: quotedMsg } : {});
            break;
          } catch (e) { }
        }
        return;
      }

      // 1. Show composing / typing presence
      try {
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      // 2. Acknowledge with reaction if message key is available
      if (quotedMsg?.key) {
        try {
          await this.sendReactionMessage(sessionId, primaryJid, quotedMsg.key, '🎨');
        } catch (e) { }
      }

      // 3. Generate image via ImageService (Gemini prompt translation & enhancement -> Hugging Face / Open FLUX)
      const result = await imageService.generateImage(rawPrompt);

      if (result && result.success && result.buffer) {
        const promptSnippet = result.enhancedPrompt ? result.enhancedPrompt.substring(0, 180) : rawPrompt;
        const caption = `🎨 *AI Image Result*\n\n📝 *Prompt:* ${promptSnippet}${result.enhancedPrompt && result.enhancedPrompt.length > 180 ? '...' : ''}`;
        const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};
        let sent = false;
        let sentResult = null;
        for (const destJid of targetJids) {
          if (sent) break;
          try {
            sentResult = await this.sendMediaMessage(sessionId, destJid, 'image', result.buffer, caption, null, sendOpts);
            sent = true;
            logger.info(`✓ [Image Bot Reply Sent] Delivered generated AI image to ${destJid}`);
          } catch (err) {
            logger.warn(`Failed to send image to ${destJid}: ${err.message}`);
          }
        }

        // 4. Save AI image response to chat memory with disk path and sent message_id
        if (targetNumber && targetNumber.length <= 13) {
          const savedGenImg = saveIncomingMedia(result.buffer, 'ai_generated.jpg', 'image/jpeg');
          await memoryService.addMessage(sessionId, targetNumber, 'model', `🎨 Generated AI Image for prompt: "${rawPrompt}"`, {
            message_id: sentResult?.key?.id || null,
            message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
            message_type: 'image',
            file_path: savedGenImg.filePath,
            file_name: savedGenImg.fileName,
            file_size: savedGenImg.fileSize,
            mime_type: 'image/jpeg',
            quoted_message_id: quotedMsg?.key?.id || null
          });
        }
      } else {
        const errMsg = `❌ দুঃখিত, ছবিটি তৈরি করা সম্ভব হয়নি (${result.error || 'Server busy'})। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।`;
        for (const destJid of targetJids) {
          try {
            await this.sendTextMessage(sessionId, destJid, errMsg, quotedMsg ? { quoted: quotedMsg } : {});
            break;
          } catch (e) { }
        }
      }

      // Reset presence
      try {
        if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
      } catch (e) { }
    } catch (err) {
      logger.error(`[handleImageGeneration Error]: ${err.message}`);
    }
  }

  /**
   * Helper to check if a caption or text represents an Image Style Transformation request
   * @param {string} text 
   * @returns {boolean}
   */
  isStyleTransformRequest(text) {
    if (!text || typeof text !== 'string') return false;
    const lower = text.trim().toLowerCase();
    return (
      /@?(ghibli|anime|manga|cartoon|pixar|disney|cyberpunk|sketch|painting|oilpaint|watercolor|vintage|comic|3d|avatar|caricature)\b/i.test(lower) ||
      /(?:গিবলি|ঘিবলি|অ্যানিমে|কার্টুন|পিক্সার|পেইন্টিং|স্কেচ|সাইবারপাঙ্ক|আর্ট)\s*(?:বানাও|করো|স্টাইল|দাও|করে\s*দাও|রূপান্তর)/i.test(lower) ||
      /^(?:\/|!|\.)(?:ghibli|anime|cartoon|pixar|cyberpunk|sketch|painting)\b/i.test(lower)
    );
  }

  /**
   * Handle AI Photo-to-Style Transformation (e.g. @ghibli, @anime, @pixar, @cartoon, @cyberpunk)
   * 1. Uses Gemini Vision to deeply analyze photo details & compose an identity-preserving prompt
   * 2. Renders the transformed artwork using our multi-model AI pool
   * 3. Sends back the stunning result to WhatsApp with style branding
   */
  async handlePhotoStyleTransformation(sessionId, primaryJid, fallbackJid, imageBase64, mimeType, caption, targetNumber, quotedMsg = null) {
    try {
      const socket = this.getSocket(sessionId);
      const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);

      // 1. Show composing presence
      try {
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      // 2. React with 🎨 palette emoji to acknowledge processing
      if (quotedMsg?.key) {
        try {
          await this.sendReactionMessage(sessionId, primaryJid, quotedMsg.key, '🎨');
        } catch (e) { }
      }

      logger.info(`[Photo Style Transform Triggered] Session: ${sessionId} | Target: ${primaryJid} | Caption/Style: "${caption}"`);

      // 3. Transform photo using ImageService (Gemini Vision -> Multi-Model HF Pool)
      const result = await imageService.transformPhotoToStyle(imageBase64, mimeType, caption);

      if (result && result.success && result.buffer) {
        const styleTitle = result.styleName || 'Studio Ghibli Anime';
        const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};
        const replyCaption = `🎨 *${styleTitle} Style Transformation*\n\n✨ _Re-imagined with AI from your photo!_`;

        let sent = false;
        let sentResult = null;
        for (const destJid of targetJids) {
          if (sent) break;
          try {
            sentResult = await this.sendMediaMessage(sessionId, destJid, 'image', result.buffer, replyCaption, null, sendOpts);
            sent = true;
            logger.info(`✓ [Photo Style Transform Sent] Delivered stylized image to ${destJid}`);
          } catch (err) {
            logger.warn(`Failed to send transformed image to ${destJid}: ${err.message}`);
          }
        }

        // 4. Save to chat memory with disk path and sent message_id
        if (targetNumber && targetNumber.length <= 13) {
          const savedStyleImg = saveIncomingMedia(result.buffer, 'styled_photo.jpg', 'image/jpeg');
          await memoryService.addMessage(sessionId, targetNumber, 'user', `📷 Sent photo with style request: "${caption}"`, {
            message_id: quotedMsg?.key?.id || null,
            message_timestamp: quotedMsg?.messageTimestamp || null,
            message_type: 'image',
            quoted_message_id: extractQuotedInfo(quotedMsg)?.stanzaId || null
          });
          await memoryService.addMessage(sessionId, targetNumber, 'model', `🎨 Generated ${styleTitle} transformation`, {
            message_id: sentResult?.key?.id || null,
            message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
            message_type: 'image',
            file_path: savedStyleImg.filePath,
            file_name: savedStyleImg.fileName,
            file_size: savedStyleImg.fileSize,
            mime_type: 'image/jpeg',
            quoted_message_id: quotedMsg?.key?.id || null
          });
        }
      } else {
        const errMsg = `❌ দুঃখিত, ছবিটি ${caption || 'Ghibli'} স্টাইলে রূপান্তর করা সম্ভব হয়নি (${result?.error || 'Server busy'})। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।`;
        for (const destJid of targetJids) {
          try {
            await this.sendTextMessage(sessionId, destJid, errMsg, quotedMsg ? { quoted: quotedMsg } : {});
            break;
          } catch (e) { }
        }
      }

      // Reset presence
      try {
        if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
      } catch (e) { }
    } catch (err) {
      logger.error(`[handlePhotoStyleTransformation Error]: ${err.message}`);
    }
  }

  /**
   * Handle Smart Context-Aware Auto-Reply for Missed or Manually Rejected Calls
   * @param {string} sessionId 
   * @param {object} call 
   */
  async handleMissedCallReply(sessionId, call) {
    try {
      if (!call || call.isGroup) return;

      // Deduplicate rapid call termination events for the same call ID
      if (call.id) {
        if (!this.processedCallIds) this.processedCallIds = new Set();
        if (this.processedCallIds.has(call.id)) {
          return;
        }
        this.processedCallIds.add(call.id);
        if (this.processedCallIds.size > 2000) {
          const firstKey = this.processedCallIds.values().next().value;
          this.processedCallIds.delete(firstKey);
        }
      }

      const fromJid = call.from || call.chatId;
      if (!fromJid || fromJid.includes('broadcast') || fromJid.endsWith('@g.us')) return;

      let callerNumber = normalizePhoneNumber(fromJid);

      // LID Fallback: If caller came as a LID, resolve via in-memory cache, contacts table, or messages table
      if (!callerNumber && fromJid.includes('@lid')) {
        const lidStr = fromJid.split('@')[0].split(':')[0];
        if (this.lidPhoneCache && this.lidPhoneCache.has(lidStr)) {
          callerNumber = this.lidPhoneCache.get(lidStr);
        }

        // 1. Search in contacts table by LID or JID
        if (!callerNumber) {
          try {
            const rows = await query(
              `SELECT jid FROM contacts WHERE (lid LIKE ? OR jid LIKE ?) ORDER BY (session_id = ?) DESC LIMIT 1`,
              [`%${lidStr}%`, `%${lidStr}%`, sessionId]
            );
            if (rows.length > 0 && rows[0].jid) {
              callerNumber = normalizePhoneNumber(rows[0].jid);
              if (callerNumber) {
                this.setLidPhoneCache(lidStr, callerNumber);
              }
            }
          } catch (e) { }
        }

        // 2. Secondary fallback: Search in messages table
        if (!callerNumber) {
          try {
            const mRows = await query(
              `SELECT jid, sender FROM messages WHERE session_id = ? AND (sender LIKE ? OR jid LIKE ?) AND jid LIKE '%@s.whatsapp.net' ORDER BY id DESC LIMIT 1`,
              [sessionId, `%${lidStr}%`, `%${lidStr}%`]
            );
            if (mRows.length > 0) {
              callerNumber = normalizePhoneNumber(mRows[0].jid) || normalizePhoneNumber(mRows[0].sender);
              if (callerNumber) {
                this.setLidPhoneCache(lidStr, callerNumber);
              }
            }
          } catch (e) { }
        }

        // 3. If still unresolved to phone, use lidStr as caller identifier so call is not dropped
        if (!callerNumber && lidStr) {
          callerNumber = lidStr;
        }
      }

      if (!callerNumber) return;

      // Check if number is in ignored list (only for real phone numbers)
      if (callerNumber.length <= 13 && await ignoredNumberService.isNumberIgnored(callerNumber, sessionId)) {
        logger.info(`[Missed Call] Ignored call from blocked number: ${callerNumber}`);
        return;
      }

      // Debounce check: Prevent spamming multiple missed-call replies to the same number within 5 minutes
      const debounceKey = `${sessionId}:${callerNumber}`;
      const now = Date.now();
      const lastSentTime = this.callCooldownCache.get(debounceKey) || 0;
      if (now - lastSentTime < 5 * 60 * 1000) {
        logger.info(`[Missed Call] Skipping reply for ${callerNumber} (cooldown active, last sent ${Math.round((now - lastSentTime) / 1000)}s ago)`);
        return;
      }

      // Check if auto_reply and gemini are enabled for this session
      const sessionRows = await query('SELECT auto_reply, gemini_enabled, name FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      if (sessionRows.length > 0 && (!sessionRows[0].auto_reply || !sessionRows[0].gemini_enabled)) {
        logger.info(`[Missed Call] Auto reply / Gemini disabled for session ${sessionId}`);
        return;
      }

      // Set cooldown
      this.callCooldownCache.set(debounceKey, now);
      if (this.callCooldownCache.size > 2000) {
        const firstKey = this.callCooldownCache.keys().next().value;
        this.callCooldownCache.delete(firstKey);
      }

      logger.info(`[Missed Call Detected] Session: ${sessionId} | Caller: ${callerNumber} (${fromJid}) | Status: ${call.status} | Generating AI response...`);

      // Record missed call event into chat_memory (role: 'user')
      const callTypeLabel = call.isVideo ? '📹 WhatsApp Video Call (Missed/Unanswered)' : '📞 WhatsApp Voice Call (Missed/Unanswered)';
      await memoryService.addMessage(sessionId, callerNumber, 'user', `[${callTypeLabel}]`);

      // Also record into messages table for Live Chat timeline visibility
      const targetJid = (callerNumber && callerNumber.length <= 13) ? formatJid(callerNumber) : fromJid;
      try {
        const callMsgId = `call_${call.id || Date.now()}`;
        await query(
          `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
           VALUES (?, ?, ?, ?, 0, 'call', ?, 'READ', UNIX_TIMESTAMP(), ?)
           ON DUPLICATE KEY UPDATE content = VALUES(content)`,
          [sessionId, callMsgId, targetJid, fromJid, `[${callTypeLabel}]`, JSON.stringify(call)]
        );
      } catch (mErr) { }

      // Fetch recent conversation history context (last 10 turns)
      const history = await memoryService.getContextHistory(sessionId, callerNumber, 10);

      // Fetch long-term user profile summary
      let userSummaryText = null;
      try {
        const sumData = await memoryService.getUserSummary(callerNumber, sessionId);
        if (sumData && sumData.summary) {
          userSummaryText = sumData.summary;
        }
      } catch (e) { }

      // Custom prompt instruction for natural missed-call reply (strictly in English)
      const missedCallPrompt = `[MISSED CALL SYSTEM EVENT]:
The customer (${callerNumber}) made a WhatsApp ${call.isVideo ? 'Video Call' : 'Voice Call'} to you, but it could not be answered / was missed just now.
TASK:
- Write a short, warm, polite, and completely natural WhatsApp text reply in **English only** (1-2 sentences).
- Acknowledge that the call could not be answered/received right now, and kindly invite the customer to write their requirement or send their document/query here in this chat.
- STRICT LANGUAGE RULE:
  * ALWAYS reply in clear, natural English (for example: "Hello! Sorry, I missed your call as I am currently unavailable. Please send your message, query, or document here in this chat, and I will get back to you shortly."). DO NOT reply in Bengali or Hindi.`;

      const aiResponse = await geminiService.generateResponse(missedCallPrompt, history, userSummaryText, { sessionId, senderPhone: callerNumber, remoteJid: targetJid });

      if (aiResponse) {
        // Record model response in chat_memory
        await memoryService.addMessage(sessionId, callerNumber, 'model', aiResponse);

        const socket = this.getSocket(sessionId);
        if (socket) {
          await delay(1500); // 1.5s natural human pause
          try { await socket.sendPresenceUpdate('composing', targetJid); } catch (e) { }
          await delay(1000);

          try {
            const sentMissed = await socket.sendMessage(targetJid, { text: aiResponse });
            if (sentMissed?.key?.id) {
              this.markMessageAsProcessed(sessionId, sentMissed.key.id);
            }
            logger.info(`[Missed Call Auto-Reply Sent] Delivered to ${targetJid}: "${aiResponse}"`);
          } catch (sendErr) {
            if (fromJid !== targetJid) {
              const sentFallback = await socket.sendMessage(fromJid, { text: aiResponse });
              if (sentFallback?.key?.id) {
                this.markMessageAsProcessed(sessionId, sentFallback.key.id);
              }
              logger.info(`[Missed Call Auto-Reply Fallback Sent] Delivered to ${fromJid}`);
            }
          }
        }
      }
    } catch (err) {
      logger.error(`[Missed Call Error] Session: ${sessionId} | Error: ${err.message}`);
    }
  }

  /**
   * Check if AI response contains CSV code block, Markdown table, or raw CSV data, convert to .xlsx and send via WhatsApp
   */
  async checkAndSendExcel(sessionId, targetJid, aiResponse, sendOpts = {}, userPrompt = '') {
    if (!aiResponse || typeof aiResponse !== 'string') return;

    // Strict @excel Mode Check: Only generate Excel file if user explicitly included '@excel' in their message or sendOpts.forceExcel is set
    const hasExcelTrigger = /@excel\b/i.test(userPrompt || '') || /@excel\b/i.test(aiResponse || '') || sendOpts.forceExcel;
    if (!hasExcelTrigger) {
      logger.info(`[CheckAndSendExcel] Skipped: Strict @excel Mode is ACTIVE and '@excel' trigger was not included in user message.`);
      return;
    }

    logger.info(`[CheckAndSendExcel] Triggered by '@excel'! Inspecting AI response (${aiResponse.length} chars) for tabular data...`);

    let parsedRows = null;
    let overrideTheme = null;

    // 1. Check for any code block ``` ... ``` containing CSV / tabular data
    const codeBlockMatches = [...aiResponse.matchAll(/```(?:csv|excel|text|txt)?\s*([\s\S]*?)```/gi)];
    for (const match of codeBlockMatches) {
      const rawBlockContent = match[1] ? match[1].trim() : '';
      if (!rawBlockContent) continue;

      // Extract color comment e.g. <!-- color: blue -->
      const colorMatch = rawBlockContent.match(/<!--\s*(?:color|theme):\s*([a-z0-9_#]+)\s*-->/i);
      if (colorMatch && colorMatch[1]) {
        overrideTheme = colorMatch[1].trim();
      }

      // Clean HTML comments out of block content before CSV parsing
      const blockContent = rawBlockContent.replace(/<!--[\s\S]*?-->/g, '').trim();

      if (blockContent.includes(',') || blockContent.includes('\t') || blockContent.includes('|')) {
        try {
          if (blockContent.includes('|')) {
            // Table inside code block
            const rows = blockContent.split('\n')
              .map(l => l.trim())
              .filter(l => l.includes('|') && !l.replace(/\s/g, '').includes('|---|'))
              .map(l => l.split('|').map(c => c.trim()).filter((c, idx, arr) => (idx > 0 && idx < arr.length - 1) || c !== ''));
            if (rows.length >= 2) {
              parsedRows = rows;
              logger.info(`✓ [CheckAndSendExcel] Parsed table inside code block (${rows.length} rows)`);
              break;
            }
          } else {
            // Standard CSV inside code block
            const tempWb = XLSX.read(blockContent, { type: 'string' });
            const sheet = tempWb.Sheets[tempWb.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
            if (rows && rows.length >= 2) {
              parsedRows = rows;
              logger.info(`✓ [CheckAndSendExcel] Parsed CSV inside code block (${rows.length} rows)`);
              break;
            }
          }
        } catch (e) {
          logger.warn(`Failed parsing code block CSV: ${e.message}`);
        }
      }
    }

    // 2. If no parsedRows from code block, check for Markdown table (| Col1 | Col2 |)
    if (!parsedRows) {
      const lines = aiResponse.split('\n').map(l => l.trim());
      const tableLines = lines.filter(l => l.includes('|') && (l.startsWith('|') || l.endsWith('|')));

      if (tableLines.length >= 2) {
        const rows = tableLines
          .filter(l => !l.replace(/\s/g, '').includes('|---|') && !l.replace(/\s/g, '').includes('|:--'))
          .map(l => {
            const cells = l.split('|').map(c => c.trim());
            if (cells[0] === '') cells.shift();
            if (cells[cells.length - 1] === '') cells.pop();
            return cells;
          });

        if (rows.length >= 2) {
          parsedRows = rows;
          logger.info(`✓ [CheckAndSendExcel] Parsed Markdown table (${rows.length} rows)`);
        }
      }
    }

    // 3. If still no parsedRows, check for standalone CSV lines (lines with multiple commas)
    if (!parsedRows) {
      const csvLines = aiResponse.split('\n')
        .map(l => l.trim())
        .filter(l => l.length > 3 && !l.startsWith('<!--') && (l.match(/,/g) || []).length >= 2);

      if (csvLines.length >= 2) {
        try {
          const rawCsvText = csvLines.join('\n');
          const tempWb = XLSX.read(rawCsvText, { type: 'string' });
          const sheet = tempWb.Sheets[tempWb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
          if (rows && rows.length >= 2) {
            parsedRows = rows;
            logger.info(`✓ [CheckAndSendExcel] Parsed standalone CSV lines (${rows.length} lines)`);
          }
        } catch (e) {
          logger.warn(`Failed parsing standalone CSV lines: ${e.message}`);
        }
      }
    }

    // 4. Generate A4 Print-Ready Stylish .xlsx buffer and send via WhatsApp
    if (parsedRows && parsedRows.length >= 2) {
      try {
        // Detect requested color theme or Hex code
        let detectedTheme = overrideTheme || 'blue';
        if (!overrideTheme) {
          const lowerRes = aiResponse.toLowerCase();
          const themeMatch = aiResponse.match(/(?:theme|color|theme_color|colour):\s*([a-z0-9_#]+)/i);
          if (themeMatch && themeMatch[1]) {
            detectedTheme = themeMatch[1].trim();
          } else if (lowerRes.includes('green') || lowerRes.includes('সবুজ')) {
            detectedTheme = 'green';
          } else if (lowerRes.includes('red') || lowerRes.includes('লাল')) {
            detectedTheme = 'red';
          } else if (lowerRes.includes('purple') || lowerRes.includes('বেগুনি')) {
            detectedTheme = 'purple';
          } else if (lowerRes.includes('gold') || lowerRes.includes('yellow') || lowerRes.includes('হলুদ')) {
            detectedTheme = 'gold';
          } else if (lowerRes.includes('emerald')) {
            detectedTheme = 'emerald';
          } else if (lowerRes.includes('teal')) {
            detectedTheme = 'teal';
          } else if (lowerRes.includes('black') || lowerRes.includes('kalo') || lowerRes.includes('কালো')) {
            detectedTheme = 'black';
          } else if (lowerRes.includes('orange') || lowerRes.includes('কমলা')) {
            detectedTheme = 'orange';
          } else if (lowerRes.includes('dark')) {
            detectedTheme = 'dark';
          }
        }

        logger.info(`[CheckAndSendExcel] Using Excel Theme Color: "${detectedTheme}"`);
        const excelBuffer = await ExcelStylist.createStylishBuffer(parsedRows, { sheetName: 'Report', theme: detectedTheme });
        const excelFileName = `report_${Date.now()}.xlsx`;
        logger.info(`Sending A4 print-ready stylish Excel file: ${excelFileName} to ${targetJid}...`);

        try {
          await this.sendMediaMessage(
            sessionId,
            targetJid,
            'document',
            excelBuffer,
            '📊 Here is your generated A4 Print-Ready Excel (.xlsx) file!',
            excelFileName,
            sendOpts
          );
          logger.info(`✓ [Gemini Auto-Excel Sent Successfully] Delivered ${excelFileName} to ${targetJid}`);
        } catch (sendErr1) {
          logger.warn(`Failed sending Excel with quoted message: ${sendErr1.message}. Retrying unquoted...`);
          await this.sendMediaMessage(
            sessionId,
            targetJid,
            'document',
            excelBuffer,
            '📊 Here is your generated A4 Print-Ready Excel (.xlsx) file!',
            excelFileName,
            {}
          );
          logger.info(`✓ [Gemini Auto-Excel Sent Unquoted] Delivered ${excelFileName} to ${targetJid}`);
        }
      } catch (exGenErr) {
        logger.error(`Excel auto-generation/sending error: ${exGenErr.message}`, exGenErr);
      }
    } else {
      logger.info(`[CheckAndSendExcel] No valid tabular data detected in AI response.`);
    }
  }

  /**
   * Check and deliver on-demand A4 printable PDF documents for WBSEDCL Bills & Banglarbhumi Land Records
   */
  async checkAndSendPrintablePdf(sessionId, targetJid, combinedMessage = '', aiResponse = '', history = []) {
    try {
      const fullText = `${combinedMessage || ''} ${aiResponse || ''}`;
      const isPdfUserRequest = /(?:pdf|print|printout|slip|parcha|পর্চা|রসিদ|রিসিট|স্লিপ|পিডিএফ|প্রিন্ট|কাগজ)/i.test(combinedMessage || '');
      const isPdfAiTagged = /\[(?:PDF_REQUESTED|SEND_PDF_DOCUMENT)\]/i.test(aiResponse || '');
      if (!isPdfUserRequest && !isPdfAiTagged) return;

      logger.info(`📄 [Printable PDF Check] Detected PDF/Print intent for ${targetJid}`);

      // 1. WBSEDCL Bill PDF Check
      const consumerId = wbsedclService.extractConsumerId(combinedMessage) ||
                         wbsedclService.extractConsumerId(aiResponse) ||
                         (wbsedclService.lastQueriedBill ? wbsedclService.lastQueriedBill.consumerId : null);

      if (consumerId && (wbsedclService.isWbsedclQuery(fullText) || /(?:বিদ্যুৎ|কারেন্ট|electric|current|bill|বিল)/i.test(fullText))) {
        logger.info(`📄 [Printable PDF] Generating WBSEDCL Bill PDF for Consumer ID: ${consumerId}`);
        let billData = (wbsedclService.lastQueriedBill && wbsedclService.lastQueriedBill.consumerId === consumerId)
          ? wbsedclService.lastQueriedBill
          : await wbsedclService.fetchBill(consumerId);

        if (billData && billData.success) {
          const pdfPath = wbsedclService.generateBillPdf(billData);
          if (pdfPath && fs.existsSync(pdfPath)) {
            const fileName = `WBSEDCL_Bill_${consumerId}.pdf`;
            const caption = `⚡ *WBSEDCL ইলেকট্রিসিটি বিল পেমেন্ট স্লিপ*\n👤 গ্রাহক: *${billData.consumerName}*\n🔢 কনজিউমার আইডি: *${consumerId}*\n💰 সর্বমোট প্রদেয়: *₹${billData.totalPayable}*\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য পেমেন্ট রিসিট স্লিপ সংযুক্ত করা হলো।_`;
            await this.sendMediaMessage(sessionId, targetJid, 'document', pdfPath, caption, fileName);
            logger.info(`✓ [Printable PDF Delivered] WBSEDCL Bill PDF sent to ${targetJid}`);
            return;
          }
        }
      }

      // 2. Banglarbhumi Land Record PDF Check (দাগ বা খতিয়ান)
      if (banglarbhumiService.isBanglarbhumiQuery(fullText) || /(?:দাগ|খতিয়ান|plot|khatian|মৌজা|mouza|প্লট)/i.test(fullText)) {
        let record = null;
        if (banglarbhumiService.isBanglarbhumiQuery(combinedMessage)) {
          await banglarbhumiService.getBanglarbhumiLivePrompt(combinedMessage);
          record = banglarbhumiService.lastQueriedRecord;
        } else if (banglarbhumiService.isBanglarbhumiQuery(fullText)) {
          await banglarbhumiService.getBanglarbhumiLivePrompt(fullText);
          record = banglarbhumiService.lastQueriedRecord;
        } else {
          record = banglarbhumiService.lastQueriedRecord;
        }

        if (record && record.data && record.location) {
          if (record.type === 'plot') {
            if (!record.data.mapFeatures && record.data.dcode) {
              try {
                const mapResult = await banglarbhumiService.fetchPlotMap(
                  record.data.dcode,
                  record.data.bcode,
                  record.data.mcode,
                  record.data.plotNoOnly || record.data.plotNo,
                  record.data.bataNoOnly || '',
                  record.data.mapFlag || 'Y'
                );
                if (mapResult && mapResult.features && mapResult.features.length > 0) {
                  record.data.mapFeatures = mapResult.features;
                  record.data.mapTargetPlot = mapResult.mappedPtsr;
                  record.data.isParentMapFallback = Boolean(mapResult.isParentFallback);
                }
              } catch (_) {}
            }
            const pdfPath = banglarbhumiService.generatePlotPdf(record.data, record.location);
            if (pdfPath && fs.existsSync(pdfPath)) {
              const cleanPlotFile = String(record.data.plotNo).replace(/[\/\\]/g, '_');
              const fileName = `Banglarbhumi_Dag_${cleanPlotFile}.pdf`;
              const jlText = record.location.jlNo ? ` (জে.এল. ${record.location.jlNo})` : '';
              const timeStr = banglarbhumiService.formatBengaliDateTime(record.data.savedAt || new Date());
              const statusBadge = record.data.isFromCache 
                ? `💾 *সংরক্ষিত রেকর্ড* • শেষ আপডেট: *${timeStr}*\n_(লাইভ দেখতে শেষে live লিখুন)_` 
                : `🔴 *লাইভ রেকর্ড* • সংগ্রহ: *${timeStr}*`;
              const caption = `📋 *বাংলার ভূমি - দাগের তথ্য স্লিপ*\n${statusBadge}\n\n📍 মৌজা: *${record.location.mouzaName}*${jlText}\n🏷️ দাগ নং: *${record.data.plotNo}* (${record.data.classification || ''})\n📐 মোট জমি: *${record.data.totalAreaAcre} একর (${record.data.totalAreaSatak} শতক)*\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_`;
              await this.sendMediaMessage(sessionId, targetJid, 'document', pdfPath, caption, fileName);
              logger.info(`✓ [Printable PDF Delivered] Banglarbhumi Plot PDF sent to ${targetJid}`);
              return;
            }
          } else if (record.type === 'khatian') {
            const pdfPath = banglarbhumiService.generateKhatianPdf(record.data, record.location);
            if (pdfPath && fs.existsSync(pdfPath)) {
              const cleanKhatianFile = String(record.data.khatianNo).replace(/[\/\\]/g, '_');
              const fileName = `Banglarbhumi_Khatian_${cleanKhatianFile}.pdf`;
              const jlText = record.location.jlNo ? ` (জে.এল. ${record.location.jlNo})` : '';
              const timeStr = banglarbhumiService.formatBengaliDateTime(record.data.savedAt || new Date());
              const statusBadge = record.data.isFromCache 
                ? `💾 *সংরক্ষিত রেকর্ড* • শেষ আপডেট: *${timeStr}*\n_(লাইভ দেখতে শেষে live লিখুন)_` 
                : `🔴 *লাইভ রেকর্ড* • সংগ্রহ: *${timeStr}*`;
              const creationDateText = record.data.creationDate ? `\n🗓️ তৈরির তারিখ: *${record.data.creationDate}*` : '';
              const caption = `📋 *বাংলার ভূমি - খতিয়ানের তথ্য (Parcha) স্লিপ*\n${statusBadge}\n\n📍 মৌজা: *${record.location.mouzaName}*${jlText}\n📜 খতিয়ান নং: *${record.data.khatianNo}*\n👤 রায়ত: *${record.data.ownerName}*\n📐 মোট জমি: *${record.data.totalLand}*${creationDateText}\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_`;
              await this.sendMediaMessage(sessionId, targetJid, 'document', pdfPath, caption, fileName);
              logger.info(`✓ [Printable PDF Delivered] Banglarbhumi Khatian PDF sent to ${targetJid}`);
              return;
            }
          }
        } else if (!record && (isPdfUserRequest || isPdfAiTagged)) {
          try {
            const parsed = await banglarbhumiService.parseQueryLocationAndDetails(fullText);
            if (parsed && parsed.loc && parsed.qNum) {
              const loc = parsed.loc;
              const displayQNum = parsed.bataNum ? `${parsed.qNum}/${parsed.bataNum}` : parsed.qNum;
              const customerPhone = normalizePhoneNumber(targetJid) || (targetJid ? targetJid.split('@')[0].split(':')[0] : '');
              const cleanTarget = String(customerPhone || targetJid || '');
              const isAdminUser = cleanTarget.includes('8016181551');

              await banglarbhumiService.triggerLoginOtp().catch(() => {});
              banglarbhumiService.addPendingQueue({
                sessionId,
                primaryJid: targetJid,
                phone: customerPhone,
                type: 'pdf',
                isKhatian: parsed.isKhatian,
                qNum: parsed.qNum,
                bataNum: parsed.bataNum || '',
                loc,
                cmd: combinedMessage
              });

              if (isAdminUser) {
                const label = parsed.isKhatian ? `খতিয়ান ${displayQNum}` : `দাগ ${displayQNum}`;
                await this.sendTextMessage(sessionId, targetJid, `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nদয়া করে এখানে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)\n\nOTP সম্পন্ন হওয়ামাত্র আপনার ${label}-এর PDF সাথে সাথে পাঠিয়ে দেওয়া হবে।`);
              } else {
                const jlText = loc.jlNo ? ` (জে.এল. ${loc.jlNo})` : '';
                const label = parsed.isKhatian ? `📜 খতিয়ান নং: *${displayQNum}*` : `🏷️ দাগ নং: *${displayQNum}*`;
                await this.sendTextMessage(sessionId, targetJid, `⏳ *আপনার অনুরোধটি গ্রহণ করা হয়েছে!*\n━━━━━━━━━━━━━━━━━━━━━\n📍 মৌজা: *${loc.mouzaName}*${jlText} | ব্লক: *${loc.blockName}*\n${label}\n\nসরকারি পোর্টাল থেকে লাইভ তথ্য প্রস্তুত করা হচ্ছে। ভেরিফিকেশন সম্পন্ন হওয়ামাত্র আপনার PDF টি সরাসরি এখানে পাঠিয়ে দেওয়া হবে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।`);
                try {
                  const typeLabel = parsed.isKhatian ? 'খতিয়ান নং' : 'দাগ নং';
                  const adminMsg = `⚠️ *বাংলার ভূমি সেশনের মেয়াদ শেষ হয়েছে!*\n\n👤 গ্রাহক (+${customerPhone}) *${loc.mouzaName}* মৌজার ${typeLabel} *${displayQNum}*-এর PDF চেয়েছেন।\n\nআপনার রেজিস্টার্ড মোবাইলে (${banglarbhumiService.username || '8016181551'}) একটি নতুন লগইন OTP পাঠানো হয়েছে।\n\nলগইন সম্পন্ন ও PDF ডেলিভারি করতে লিখুন:\n*bb otp <OTP>* (যেমন: bb otp 9821)`;
                  await this.sendTextMessage(sessionId, '918016181551@s.whatsapp.net', adminMsg);
                } catch (_) {}
              }
              return;
            }
          } catch (ePendingQueue) {
            logger.warn(`[Pending Queue Fallback Error]: ${ePendingQueue.message}`);
          }
        }
      }
    } catch (errPdf) {
      logger.warn(`[CheckAndSendPrintablePdf Warning]: ${errPdf.message}`);
    }
  }

  /**
   * Automatic AI Auto-Reply Handler for Documents & PDFs & Excel (Gemini Multimodal Document Analysis) with Persistent Memory
   */
  async handleAutoReplyDocument(sessionId, primaryJid, fallbackJid, docMsg, docBase64, mimeType, overrideTargetNumber = null, quotedMsg = null, buffer = null) {
    try {
      let targetNumber = overrideTargetNumber ||
        normalizePhoneNumber(fallbackJid) ||
        normalizePhoneNumber(primaryJid);

      if (!targetNumber || targetNumber.length > 13) {
        targetNumber = normalizePhoneNumber(fallbackJid) || normalizePhoneNumber(primaryJid);
      }

      if (targetNumber && await ignoredNumberService.isNumberIgnored(targetNumber, sessionId)) {
        logger.info(`Ignored message from blocked number: ${targetNumber}`);
        return;
      }

      // Check if AI Auto-Reply is enabled for this session
      const [sessRow] = await query('SELECT gemini_enabled, auto_reply FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      if (sessRow && (sessRow.gemini_enabled === 0 || sessRow.gemini_enabled === '0' || sessRow.auto_reply === 0 || sessRow.auto_reply === '0')) {
        logger.info(`[Gemini Document Bot Skipped] AI Auto-Reply is turned OFF for session ${sessionId}`);
        return;
      }

      const keys = await geminiService.getApiKeys(sessionId);
      if (keys.length === 0) return;

      // 1. Fetch recent conversation history
      const history = targetNumber ? await memoryService.getContextHistory(sessionId, targetNumber, 30) : [];

      const fileName = docMsg.fileName || 'document.pdf';
      const caption = docMsg.caption || '';
      const userPrompt = caption ? `📄 ${caption} (File: ${fileName})` : `📄 Sent a document: ${fileName}`;

      // Check for bot-to-bot loop or repetitive automated spam before processing document
      if (targetNumber) {
        const loopPreCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, userPrompt, history, null, sessionId);
        if (loopPreCheck.isBotLoop) {
          logger.warn(`🛑 [Gemini Document Bot Aborted] Bot loop detected from ${targetNumber} (${loopPreCheck.reason}). Suppressing reply.`);
          return;
        }
      }

      const docMsgId = quotedMsg?.key?.id || null;
      const docTimestamp = quotedMsg?.messageTimestamp || null;
      const docQuotedStanza = extractQuotedInfo(quotedMsg)?.stanzaId || null;
      const savedDocMedia = buffer ? saveIncomingMedia(buffer, fileName, mimeType) : { fileName, filePath: null, fileSize: docMsg.fileLength || null };

      logger.info(`[Gemini Document Bot Triggered] Session: ${sessionId} | Target: ${primaryJid} | Phone: ${targetNumber || 'N/A'} | File: ${fileName} | Mime: ${mimeType}`);

      // Wait 1 second (simulating human reading time), then start typing indicator on document receipt
      await delay(1000);
      try {
        const socket = this.getSocket(sessionId);
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      let aiResponse = null;
      let docSummary = null;

      // Check if document is an Excel / CSV file (.xlsx, .xls, .csv)
      const isExcel = mimeType.includes('excel') || mimeType.includes('spreadsheet') || mimeType.includes('csv') ||
        /\.(xlsx|xls|csv)$/i.test(fileName);

      if (isExcel && buffer) {
        try {
          const workbook = XLSX.read(buffer, { type: 'buffer' });
          const excelText = workbook.SheetNames.map(sheetName => {
            const csvData = XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]);
            return `--- Sheet: ${sheetName} ---\n${csvData}`;
          }).join('\n\n');

          logger.info(`[Excel File Read] Parsed ${workbook.SheetNames.length} sheet(s) from ${fileName}`);
          docSummary = excelText.length > 1500 ? excelText.substring(0, 1500) + '...' : excelText;
          const promptForExcel = `📄 Attached Excel/CSV Document Data (Filename: ${fileName}):\n\n${excelText}\n\nUser Question/Caption: ${caption || 'Please read, analyze, and summarize the key data in this Excel file.'}`;
          aiResponse = await geminiService.generateResponse(promptForExcel, history, null, { sessionId });
        } catch (exErr) {
          logger.warn(`Excel parsing fallback for ${fileName}: ${exErr.message}`);
        }
      }

      // Standard PDF or multimodal document fallback
      if (!aiResponse) {
        const promptForGemini = caption ? `${caption}\n(Filename: ${fileName})` : `Please thoroughly read and analyze this attached document (${fileName}). If it contains questions, exam papers, or exercises, solve them step-by-step with clear answers. Otherwise summarize key details in the document politely in the user's language.`;

        let cleanMime = mimeType || 'application/pdf';
        if (cleanMime.includes('pdf')) cleanMime = 'application/pdf';

        const docResult = await geminiService.generateResponseWithImage(promptForGemini, docBase64, cleanMime, history, null, { sessionId });
        aiResponse = typeof docResult === 'object' && docResult !== null ? docResult.reply : docResult;
        docSummary = typeof docResult === 'object' && docResult !== null ? docResult.photoSummary : null;
      }

      const finalUserPrompt = caption
        ? (docSummary ? `📄 ${caption} (File: ${fileName}) [Document Content: ${docSummary}]` : `📄 ${caption} (File: ${fileName})`)
        : (docSummary ? `📄 Sent document: ${fileName} [Document Content: ${docSummary}]` : `📄 Sent a document: ${fileName}`);

      // 2. Save incoming user document with full vision/extracted data to memory (role: 'user')
      if (targetNumber && targetNumber.length <= 13) {
        await memoryService.addMessage(sessionId, targetNumber, 'user', finalUserPrompt, {
          message_id: docMsgId,
          message_timestamp: docTimestamp,
          message_type: 'document',
          file_path: savedDocMedia.filePath,
          file_name: savedDocMedia.fileName || fileName,
          mime_type: mimeType,
          file_size: savedDocMedia.fileSize || docMsg.fileLength || null,
          quoted_message_id: docQuotedStanza
        });
      }

      if (aiResponse) {
        // Check if Gemini detected an automated bot loop
        if (targetNumber) {
          const loopPostCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, finalUserPrompt, history, aiResponse, sessionId);
          if (loopPostCheck.isBotLoop) {
            logger.warn(`🛑 [Gemini Document Bot Aborted] Bot loop detected by Gemini AI for ${targetNumber} (${loopPostCheck.reason}). Suppressing reply.`);
            try {
              const socket = this.getSocket(sessionId);
              if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
            } catch (e) { }
            return;
          }
        }

        const cleanDocReply = cleanAiGeneratedText(aiResponse);
        const messageParts = splitAiMultiMessages(aiResponse);
        logger.info(`[Gemini Document Reply Generated] Parts: ${messageParts.length} | Text: "${cleanDocReply}"`);

        const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};
        const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);
        let sent = false;
        let sentResult = null;

        // Multi-Message Delivery: If AI separated response into multiple natural messages
        if (messageParts.length > 1) {
          for (let idx = 0; idx < messageParts.length; idx++) {
            const partText = messageParts[idx];
            const isFirst = idx === 0;

            if (!isFirst) {
              try {
                const socket = this.getSocket(sessionId);
                if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
              } catch (e) { }
              await delay(1600);
            }

            for (const destJid of targetJids) {
              try {
                const currentSendOpts = (isFirst && quotedMsg) ? { quoted: quotedMsg } : {};
                const partSentResult = await this.sendTextMessage(sessionId, destJid, partText, currentSendOpts);
                if (targetNumber && targetNumber.length <= 13) {
                  await memoryService.addMessage(sessionId, targetNumber, 'model', partText, {
                    message_id: partSentResult?.key?.id || null,
                    message_timestamp: partSentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
                    message_type: 'text',
                    quoted_message_id: isFirst ? docMsgId : null
                  });
                }
                break;
              } catch (partErr) {
                logger.warn(`Multi-part document text send failed for ${destJid}: ${partErr.message}`);
              }
            }
          }

          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
          } catch (e) { }
          return;
        }

        for (const destJid of targetJids) {
          if (sent) break;
          // 1. Try with quoted message
          if (quotedMsg) {
            try {
              sentResult = await this.sendTextMessage(sessionId, destJid, cleanDocReply, { quoted: quotedMsg });
              sent = true;
              logger.info(`✓ [Gemini Document Reply Sent Quoted] Delivered reply to ${destJid}`);
            } catch (errQ) {
              logger.debug(`Quoted document reply failed for ${destJid}: ${errQ.message}. Retrying unquoted...`);
            }
          }
          // 2. Retry unquoted
          if (!sent) {
            try {
              sentResult = await this.sendTextMessage(sessionId, destJid, cleanDocReply, {});
              sent = true;
              logger.info(`✓ [Gemini Document Reply Sent Unquoted] Delivered reply to ${destJid}`);
            } catch (errU) {
              logger.warn(`Unquoted document reply failed for ${destJid}: ${errU.message}`);
            }
          }
        }

        // 4. Save model response to memory (role: 'model') with real sent message_id
        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'model', cleanDocReply, {
            message_id: sentResult?.key?.id || null,
            message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
            message_type: 'text',
            quoted_message_id: docMsgId
          });
        }

        // 3. Fallback: If session was temporarily offline/reconnecting, retry or enqueue
        if (!sent) {
          logger.warn(`[Document Delivery Fallback] Session ${sessionId} offline. Retrying delivery in 3.5s...`);
          await delay(3500);
          for (const destJid of targetJids) {
            if (sent) break;
            try {
              await this.sendTextMessage(sessionId, destJid, aiResponse, {});
              sent = true;
              logger.info(`✓ [Gemini Document Reply Recovered & Delivered] Sent to ${destJid}`);
            } catch (rErr) { }
          }
          if (!sent) {
            try {
              const queueService = require('./queue.service');
              await queueService.enqueue(sessionId, 'send_text', { to: primaryJid, text: aiResponse, options: sendOpts }, 10);
              logger.info(`[Queue Fallback] Enqueued Document AI reply to queue_jobs for ${primaryJid}`);
            } catch (qErr) {
              logger.error(`Failed to enqueue document reply: ${qErr.message}`);
            }
          }
        }

        try {
          const socket = this.getSocket(sessionId);
          if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
        } catch (e) { }

        // Check if AI generated a CSV/Excel code block or markdown table, convert to .xlsx and send
        await this.checkAndSendExcel(sessionId, primaryJid, aiResponse, sendOpts, userPrompt);

        // Check and send printable PDF if requested via Voice Note (e.g. Banglarbhumi land record or WBSEDCL bill)
        await this.checkAndSendPrintablePdf(sessionId, primaryJid, transcription || userPrompt, aiResponse, history);
      }
    } catch (err) {
      logger.error(`Document auto reply error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * Automatic AI Auto-Reply Handler for Photo Images (Gemini Vision) with Debounced Multi-Image Batching
   */
  async handleAutoReplyImage(sessionId, primaryJid, fallbackJid, caption, imageBase64, mimeType, overrideTargetNumber = null, quotedMsg = null, buffer = null) {
    try {
      const targetNumber = overrideTargetNumber ||
        normalizePhoneNumber(fallbackJid) ||
        normalizePhoneNumber(primaryJid);

      if (targetNumber && await ignoredNumberService.isNumberIgnored(targetNumber, sessionId)) {
        logger.info(`Ignored message from blocked number: ${targetNumber}`);
        return;
      }

      if (!this.imageBatchMap) this.imageBatchMap = new Map();
      const batchKey = `${sessionId}_${primaryJid}`;

      const imageItem = { caption, imageBase64, mimeType, fallbackJid, overrideTargetNumber, quotedMsg, targetNumber, buffer };

      const MAX_BATCH_IMAGES = 8;
      const BATCH_DEBOUNCE_MS = 4500;

      if (this.imageBatchMap.has(batchKey)) {
        const batch = this.imageBatchMap.get(batchKey);
        clearTimeout(batch.timer);
        batch.items.push(imageItem);
        logger.info(`[Image Batch Queue] Added photo #${batch.items.length} to batch for ${primaryJid}.`);

        if (batch.items.length >= MAX_BATCH_IMAGES) {
          logger.info(`[Image Batch Queue] Reached batch limit (${MAX_BATCH_IMAGES} photos) for ${primaryJid}. Processing immediately...`);
          this.processImageBatch(sessionId, primaryJid, batchKey).catch(e => logger.error(`Image batch error: ${e.message}`));
        } else {
          batch.timer = setTimeout(() => {
            this.processImageBatch(sessionId, primaryJid, batchKey).catch(e => logger.error(`Image batch error: ${e.message}`));
          }, BATCH_DEBOUNCE_MS);
        }
      } else {
        const batch = {
          items: [imageItem],
          timer: setTimeout(() => {
            this.processImageBatch(sessionId, primaryJid, batchKey).catch(e => logger.error(`Image batch error: ${e.message}`));
          }, BATCH_DEBOUNCE_MS)
        };
        this.imageBatchMap.set(batchKey, batch);
        logger.info(`[Image Batch Queue] Received photo #1 for ${primaryJid}. Window open (${BATCH_DEBOUNCE_MS / 1000}s)...`);
      }
    } catch (err) {
      logger.error(`Vision auto reply error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * Process accumulated image batch (combines single photo or multi-photo batch into 1 merged response & 1 Excel file)
   */
  async processImageBatch(sessionId, primaryJid, batchKey) {
    try {
      if (!this.imageBatchMap || !this.imageBatchMap.has(batchKey)) return;

      const batch = this.imageBatchMap.get(batchKey);
      this.imageBatchMap.delete(batchKey);

      const items = batch.items;
      if (!items || items.length === 0) return;

      // Limit to max 8 photos to prevent API payload overflow
      const processedItems = items.slice(0, 8);

      const firstItem = processedItems[0];
      const { fallbackJid, quotedMsg, targetNumber } = firstItem;

      // Check if AI Auto-Reply is enabled for this session
      const [sessRow] = await query('SELECT gemini_enabled, auto_reply FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      if (sessRow && (sessRow.gemini_enabled === 0 || sessRow.gemini_enabled === '0' || sessRow.auto_reply === 0 || sessRow.auto_reply === '0')) {
        logger.info(`[Gemini Vision Bot Skipped] AI Auto-Reply is turned OFF for session ${sessionId}`);
        return;
      }

      const keys = await geminiService.getApiKeys(sessionId);
      if (keys.length === 0) return;

      const history = targetNumber ? await memoryService.getContextHistory(sessionId, targetNumber, 6) : [];

      try {
        const socket = this.getSocket(sessionId);
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      let aiResponse = null;
      let userPrompt = '';
      const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};

      const allCaptions = processedItems.map(it => it.caption).filter(Boolean).join('; ');
      if (/@excel\b/i.test(allCaptions)) {
        sendOpts.forceExcel = true;
      }

      if (processedItems.length === 1) {
        // Single photo case
        logger.info(`[Gemini Vision Single Photo] Processing 1 photo for ${primaryJid}...`);
        const visionResult = await geminiService.generateResponseWithImage(firstItem.caption, firstItem.imageBase64, firstItem.mimeType, history, null, { sessionId });

        aiResponse = typeof visionResult === 'object' && visionResult !== null ? visionResult.reply : visionResult;
        const photoSummary = typeof visionResult === 'object' && visionResult !== null ? visionResult.photoSummary : null;

        userPrompt = firstItem.caption
          ? (photoSummary ? `📷 ${firstItem.caption} [Photo Details: ${photoSummary}]` : firstItem.caption)
          : (photoSummary ? `📷 [Photo Details: ${photoSummary}]` : 'Sent a photo.');

        // Auto-detect handwritten or printed Banglarbhumi query from photo OCR text
        const combinedOcrText = `${firstItem.caption || ''} ${photoSummary || ''}`.trim();
        if (combinedOcrText && banglarbhumiService.isBanglarbhumiQuery(combinedOcrText)) {
          try {
            logger.info(`[Vision Banglarbhumi Trigger] Detected land record query in photo for ${primaryJid}: "${combinedOcrText}"`);
            await banglarbhumiService.getBanglarbhumiLivePrompt(combinedOcrText);
            const rec = banglarbhumiService.lastQueriedRecord;
            if (rec && rec.data && rec.location) {
              const isKh = rec.type === 'khatian';
              const num = isKh ? rec.data?.khatianNo : rec.data?.plotNo;
              const mouza = rec.location?.mouzaName || '';
              const owner = rec.data?.ownerName ? `\n👤 রায়ত: *${rec.data.ownerName}*` : '';
              const area = rec.data?.totalLand ? `\n📐 মোট জমি: *${rec.data.totalLand}*` : (rec.data?.totalAreaAcre ? `\n📐 জমি: *${rec.data.totalAreaAcre} একর*` : '');
              const jl = rec.location?.jlNo ? ` (জে.এল. ${rec.location.jlNo})` : '';
              const timeStr = banglarbhumiService.formatBengaliDateTime(rec.data.savedAt || new Date());
              const statusBadge = rec.data.isFromCache 
                ? `💾 *সংরক্ষিত রেকর্ড* • শেষ আপডেট: *${timeStr}*` 
                : `🔴 *লাইভ রেকর্ড* • সংগ্রহ: *${timeStr}*`;
              const isPdf = /(?:pdf|parcha|স্লিপ|পর্চা|পিডিএফ|print|প্রিন্ট)/i.test(combinedOcrText);
              aiResponse = `📋 *বাংলার ভূমি - ${isKh ? 'খতিয়ানের তথ্য (Parcha)' : 'দাগের তথ্য'}*\n${statusBadge}\n\n📍 মৌজা: *${mouza}*${jl}\n📜 ${isKh ? 'খতিয়ান' : 'দাগ'} নং: *${num}*${owner}${area}\n\n${isPdf ? '🖨️ _A4 কম্পিউটারাইজড তথ্য স্লিপ নিচে সংযুক্ত করে দেওয়া হলো।_' : 'আপনার জমির তথ্য সংরক্ষিত রয়েছে।'}`;
            }
          } catch (bbErr) {
            logger.warn(`[Vision Banglarbhumi Error]: ${bbErr.message}`);
          }
        }

        if (!aiResponse || !aiResponse.trim()) {
          const sessCtx = await geminiService.getSessionApiContext(sessionId).catch(() => ({ isOwnerAdmin: false }));
          if (sessCtx?.isOwnerAdmin) {
            aiResponse = photoSummary ? `নমস্কার! আপনার ছবিতে উল্লেখিত বিষয়বস্তু:\n"${photoSummary}"` : 'আপনার পাঠানো ছবি পেয়েছি।';
          } else {
            aiResponse = photoSummary ? `Image Summary:\n"${photoSummary}"` : 'Received your image.';
          }
        }

        const photoMsgId = firstItem.quotedMsg?.key?.id || null;
        const photoTimestamp = firstItem.quotedMsg?.messageTimestamp || null;
        const photoQuotedStanza = extractQuotedInfo(firstItem.quotedMsg)?.stanzaId || null;
        const savedPhotoMedia = firstItem.buffer ? saveIncomingMedia(firstItem.buffer, 'photo.jpg', firstItem.mimeType || 'image/jpeg') : { fileName: 'photo.jpg', filePath: null, fileSize: null };

        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'user', userPrompt, {
            message_id: photoMsgId,
            message_timestamp: photoTimestamp,
            message_type: 'image',
            file_path: savedPhotoMedia.filePath,
            file_name: savedPhotoMedia.fileName || `photo_${Date.now()}.jpg`,
            mime_type: firstItem.mimeType || 'image/jpeg',
            file_size: savedPhotoMedia.fileSize || null,
            quoted_message_id: photoQuotedStanza
          });
        }
      } else {
        // Multiple photos batch case (merged into 1 Excel file!)
        logger.info(`[Gemini Vision Multi-Photo Batch] Processing ${processedItems.length} photos together for ${primaryJid}...`);

        const imagesArray = processedItems.map(it => ({ imageBase64: it.imageBase64, mimeType: it.mimeType }));
        const batchPrompt = allCaptions
          ? `The user sent ${processedItems.length} photos together with prompt/caption: "${allCaptions}".
Please carefully examine ALL ${processedItems.length} photos.
- If the photos contain questions, exam papers, or problems (or if caption is "solve these questions", "solve this", "উত্তর দাও", etc.): SOLVE each and every question step-by-step and provide complete, accurate answers.
- If the user asked a specific question, answer their question thoroughly and accurately based on all the photos.
- If the photos contain item lists, bills, names, numbers, or tabular data, consolidate and merge all entries sequentially into one unified dataset and output it inside a \`\`\`csv code block at the end.
- If no tabular data or lists are present, provide a natural, helpful, conversational response.`
          : `The user sent ${processedItems.length} photos together.
Please carefully inspect ALL ${processedItems.length} photos.
- If the photos contain questions, exam papers, or exercises, SOLVE all visible questions step-by-step with complete, accurate answers.
- If the photos contain list items, products, names, numbers, or bills/accounts, extract and MERGE all entries into ONE single continuous consolidated table (re-numbering items 1, 2, 3... sequentially across all photos) and output it inside a \`\`\`csv code block.
- If the photos are general or casual images (not lists/tables), provide a clear, friendly summary and description.`;

        const visionResult = await geminiService.generateResponseWithMultipleImages(batchPrompt, imagesArray, history, null, { sessionId });

        aiResponse = typeof visionResult === 'object' && visionResult !== null ? visionResult.reply : visionResult;
        const photoSummary = typeof visionResult === 'object' && visionResult !== null ? visionResult.photoSummary : null;

        userPrompt = allCaptions
          ? (photoSummary ? `📷 Sent ${processedItems.length} photos (${allCaptions}) [Batch Details: ${photoSummary}]` : `Sent ${processedItems.length} photos (${allCaptions})`)
          : (photoSummary ? `📷 Sent ${processedItems.length} photos together [Batch Details: ${photoSummary}]` : `Sent ${processedItems.length} photos together.`);

        if (!aiResponse || !aiResponse.trim()) {
          const sessCtx = await geminiService.getSessionApiContext(sessionId).catch(() => ({ isOwnerAdmin: false }));
          if (sessCtx?.isOwnerAdmin) {
            aiResponse = photoSummary ? `নমস্কার! ছবিতে উল্লেখিত বিষয়বস্তু:\n"${photoSummary}"` : 'আপনার পাঠানো ছবিগুলো পেয়েছি।';
          } else {
            aiResponse = photoSummary ? `Images Summary:\n"${photoSummary}"` : 'Received your images.';
          }
        }

        const firstPhotoMsgId = firstItem.quotedMsg?.key?.id || null;
        const firstPhotoTimestamp = firstItem.quotedMsg?.messageTimestamp || null;
        const firstPhotoQuotedStanza = extractQuotedInfo(firstItem.quotedMsg)?.stanzaId || null;
        const savedFirstImg = firstItem.buffer ? saveIncomingMedia(firstItem.buffer, 'photo.jpg', firstItem.mimeType || 'image/jpeg') : { fileName: 'photo.jpg', filePath: null, fileSize: null };

        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'user', userPrompt, {
            message_id: firstPhotoMsgId,
            message_timestamp: firstPhotoTimestamp,
            message_type: 'image',
            file_path: savedFirstImg.filePath,
            file_name: savedFirstImg.fileName,
            mime_type: firstItem.mimeType || 'image/jpeg',
            file_size: savedFirstImg.fileSize || null,
            quoted_message_id: firstPhotoQuotedStanza
          });
        }
      }

      if (aiResponse && targetNumber) {
        const loopPostCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, userPrompt, history, aiResponse, sessionId);
        if (loopPostCheck.isBotLoop) {
          logger.warn(`🛑 [Gemini Vision Bot Aborted] Bot loop detected by Gemini AI for ${targetNumber} (${loopPostCheck.reason}). Suppressing reply.`);
          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
          } catch (e) { }
          return;
        }
      }

      // Check and execute any structured Astrology Calculation Action from Vision
      let effectiveAiResponse = aiResponse;
      const astroMatch = aiResponse.match(/\[ASTROLOGY_CALCULATION:\s*(\{[\s\S]*?\})\]/i);
      if (astroMatch) {
        try {
          const astroData = JSON.parse(astroMatch[1]);
          const astrologyService = require('./astrology.service');
          const calcRes = await astrologyService.calculateForAiTool(astroData);
          if (calcRes && calcRes.success) {
            const formattedKundli = astrologyService.formatKundliReport(calcRes);
            logger.info(`✓ [AI Vision Astrology Action Executed] Generated Kundli for ${primaryJid}`);
            effectiveAiResponse = effectiveAiResponse.replace(astroMatch[0], '').trim();
            if (effectiveAiResponse.includes('অপেক্ষা করুন') || effectiveAiResponse.includes('গণনা শেষ হলেই')) {
              effectiveAiResponse = effectiveAiResponse.replace(/(?:একটু\s*)?অপেক্ষা করুন[\s\S]*?(?:জানিয়ে দিচ্ছি|জানিয়ে দেব)[^.\n]*[।!?😊]*/i, '').trim();
            }
            effectiveAiResponse = effectiveAiResponse ? `${effectiveAiResponse}\n\n${formattedKundli}` : formattedKundli;
          }
        } catch (astroErr) {
          logger.warn(`[Vision Astrology Action Error]: ${astroErr.message}`);
        }
      }

      const cleanVisionReply = cleanAiGeneratedText(effectiveAiResponse);
      const messageParts = splitAiMultiMessages(effectiveAiResponse);
      logger.info(`[Gemini Vision Batch Reply Generated] Parts: ${messageParts.length} | Text: "${cleanVisionReply}"`);

      const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);
      let sent = false;
      let sentResult = null;

      // Multi-Message Delivery: If AI separated response into multiple natural messages
      if (messageParts.length > 1) {
        for (let idx = 0; idx < messageParts.length; idx++) {
          const partText = messageParts[idx];
          const isFirst = idx === 0;

          if (!isFirst) {
            try {
              const socket = this.getSocket(sessionId);
              if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
            } catch (e) { }
            await delay(1600);
          }

          for (const destJid of targetJids) {
            try {
              const currentSendOpts = (isFirst && sendOpts.quoted) ? sendOpts : {};
              const partSentResult = await this.sendTextMessage(sessionId, destJid, partText, currentSendOpts);
              if (targetNumber && targetNumber.length <= 13) {
                await memoryService.addMessage(sessionId, targetNumber, 'model', partText, {
                  message_id: partSentResult?.key?.id || null,
                  message_timestamp: partSentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
                  message_type: 'text',
                  quoted_message_id: isFirst ? (firstItem.quotedMsg?.key?.id || null) : null
                });
              }
              break;
            } catch (partErr) {
              logger.warn(`Multi-part vision text send failed for ${destJid}: ${partErr.message}`);
            }
          }
        }

        try {
          const socket = this.getSocket(sessionId);
          if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
        } catch (e) { }
        return;
      }

      for (const destJid of targetJids) {
        if (sent) break;
        // 1. Try with quoted message
        if (sendOpts.quoted) {
          try {
            sentResult = await this.sendTextMessage(sessionId, destJid, cleanVisionReply, sendOpts);
            sent = true;
            logger.info(`✓ [Gemini Vision Batch Reply Sent Quoted] Delivered text response to ${destJid}`);
          } catch (errQ) {
            logger.debug(`Quoted vision batch send failed for ${destJid}: ${errQ.message}. Retrying unquoted...`);
          }
        }
        // 2. Retry unquoted
        if (!sent) {
          try {
            sentResult = await this.sendTextMessage(sessionId, destJid, cleanVisionReply, {});
            sent = true;
            logger.info(`✓ [Gemini Vision Batch Reply Sent Unquoted] Delivered text response to ${destJid}`);
          } catch (errU) {
            logger.warn(`Unquoted vision batch send failed for ${destJid}: ${errU.message}`);
          }
        }
      }

      // Save model reply with sent message ID & timestamp
      if (cleanVisionReply && targetNumber && targetNumber.length <= 13) {
        await memoryService.addMessage(sessionId, targetNumber, 'model', cleanVisionReply, {
          message_id: sentResult?.key?.id || null,
          message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
          message_type: 'text',
          quoted_message_id: firstItem.quotedMsg?.key?.id || null
        });
      }

      // 3. Fallback: If session was temporarily offline/reconnecting, retry or enqueue
      if (!sent) {
        logger.warn(`[Vision Delivery Fallback] Session ${sessionId} offline. Retrying delivery in 3.5s...`);
        await delay(3500);
        for (const destJid of targetJids) {
          if (sent) break;
          try {
            await this.sendTextMessage(sessionId, destJid, aiResponse, {});
            sent = true;
            logger.info(`✓ [Gemini Vision Reply Recovered & Delivered] Sent to ${destJid}`);
          } catch (rErr) { }
        }
        if (!sent) {
          try {
            const queueService = require('./queue.service');
            await queueService.enqueue(sessionId, 'send_text', { to: primaryJid, text: aiResponse, options: sendOpts }, 10);
            logger.info(`[Queue Fallback] Enqueued Vision AI reply to queue_jobs for ${primaryJid}`);
          } catch (qErr) {
            logger.error(`Failed to enqueue vision reply: ${qErr.message}`);
          }
        }
      }

      try {
        const socket = this.getSocket(sessionId);
        if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
      } catch (e) { }

      // Check if AI generated CSV code block or table, convert to 1 SINGLE MERGED .xlsx file and send!
      await this.checkAndSendExcel(sessionId, primaryJid, aiResponse, sendOpts, userPrompt);

      // Check if user or AI requested a printable PDF for WBSEDCL Bill or Banglarbhumi Land Record
      const pdfSearchQuery = `${userPrompt || ''} ${allCaptions || ''}`.trim();
      await this.checkAndSendPrintablePdf(sessionId, primaryJid, pdfSearchQuery, aiResponse);
    } catch (err) {
      logger.error(`Vision batch processing error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * Automatic AI Auto-Reply Handler for Video Messages (Gemini Video <= 20MB) with Persistent Memory
   */
  async handleAutoReplyVideo(sessionId, primaryJid, fallbackJid, caption, videoBase64, mimeType, overrideTargetNumber = null, quotedMsg = null, buffer = null) {
    try {
      let targetNumber = overrideTargetNumber ||
        normalizePhoneNumber(fallbackJid) ||
        normalizePhoneNumber(primaryJid);

      if (!targetNumber || targetNumber.length > 13) {
        targetNumber = normalizePhoneNumber(fallbackJid) || normalizePhoneNumber(primaryJid);
      }

      if (targetNumber && await ignoredNumberService.isNumberIgnored(targetNumber, sessionId)) {
        logger.info(`Ignored video message from blocked number: ${targetNumber}`);
        return;
      }

      // Check if AI Auto-Reply is enabled for this session
      const [sessRow] = await query('SELECT gemini_enabled, auto_reply FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      if (sessRow && (sessRow.gemini_enabled === 0 || sessRow.gemini_enabled === '0' || sessRow.auto_reply === 0 || sessRow.auto_reply === '0')) {
        logger.info(`[Gemini Video Bot Skipped] AI Auto-Reply is turned OFF for session ${sessionId}`);
        return;
      }

      const keys = await geminiService.getApiKeys(sessionId);
      if (keys.length === 0) return;

      const history = targetNumber ? await memoryService.getContextHistory(sessionId, targetNumber, 10) : [];

      let userSummaryText = null;
      if (targetNumber) {
        try {
          const sumData = await memoryService.getUserSummary(targetNumber, sessionId);
          if (sumData && sumData.summary) {
            userSummaryText = sumData.summary;
          }
        } catch (e) { }
      }

      logger.info(`[Gemini Video Bot Triggered] Session: ${sessionId} | Target: ${primaryJid} | Caption: "${caption || 'N/A'}" | History turns: ${history.length}`);

      // Start WhatsApp typing indicator
      try {
        const socket = this.getSocket(sessionId);
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      const videoResult = await geminiService.generateResponseWithVideo(caption, videoBase64, mimeType, history, userSummaryText, { sessionId });

      const aiResponse = typeof videoResult === 'object' && videoResult !== null ? videoResult.reply : videoResult;
      const videoSummary = typeof videoResult === 'object' && videoResult !== null ? videoResult.videoSummary : null;

      if (aiResponse) {
        const userPrompt = caption
          ? (videoSummary ? `📹 ${caption} [Video Summary: ${videoSummary}]` : `📹 ${caption}`)
          : (videoSummary ? `📹 Sent a video [Video Summary: ${videoSummary}]` : '📹 Sent a video.');

        // Bot loop detection check
        if (targetNumber) {
          const loopPostCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, userPrompt, history, aiResponse, sessionId);
          if (loopPostCheck.isBotLoop) {
            logger.warn(`🛑 [Gemini Video Bot Aborted] Bot loop detected by Gemini AI for ${targetNumber} (${loopPostCheck.reason}). Suppressing reply.`);
            try {
              const socket = this.getSocket(sessionId);
              if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
            } catch (e) { }
            return;
          }
        }

        const vidMsgId = quotedMsg?.key?.id || null;
        const vidTimestamp = quotedMsg?.messageTimestamp || null;
        const vidQuotedStanza = extractQuotedInfo(quotedMsg)?.stanzaId || null;
        const savedVidMedia = buffer ? saveIncomingMedia(buffer, 'video.mp4', mimeType || 'video/mp4') : { fileName: 'video.mp4', filePath: null, fileSize: null };

        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'user', userPrompt, {
            message_id: vidMsgId,
            message_timestamp: vidTimestamp,
            message_type: 'video',
            file_path: savedVidMedia.filePath,
            file_name: savedVidMedia.fileName,
            mime_type: mimeType,
            file_size: savedVidMedia.fileSize || null,
            quoted_message_id: vidQuotedStanza
          });
        }

        const cleanVidReply = cleanAiGeneratedText(aiResponse);
        const messageParts = splitAiMultiMessages(aiResponse);
        logger.info(`[Gemini Video Reply Generated] Summary: "${videoSummary || 'N/A'}" | Parts: ${messageParts.length} | Reply: "${cleanVidReply}"`);

        const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};
        const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);
        let sent = false;
        let sentResult = null;

        // Multi-Message Delivery: If AI separated response into multiple natural messages
        if (messageParts.length > 1) {
          for (let idx = 0; idx < messageParts.length; idx++) {
            const partText = messageParts[idx];
            const isFirst = idx === 0;

            if (!isFirst) {
              try {
                const socket = this.getSocket(sessionId);
                if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
              } catch (e) { }
              await delay(1600);
            }

            for (const destJid of targetJids) {
              try {
                const currentSendOpts = (isFirst && quotedMsg) ? { quoted: quotedMsg } : {};
                const partSentResult = await this.sendTextMessage(sessionId, destJid, partText, currentSendOpts);
                if (targetNumber && targetNumber.length <= 13) {
                  await memoryService.addMessage(sessionId, targetNumber, 'model', partText, {
                    message_id: partSentResult?.key?.id || null,
                    message_timestamp: partSentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
                    message_type: 'text',
                    quoted_message_id: isFirst ? vidMsgId : null
                  });
                }
                break;
              } catch (partErr) {
                logger.warn(`Multi-part video text send failed for ${destJid}: ${partErr.message}`);
              }
            }
          }

          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
          } catch (e) { }
          return;
        }

        for (const destJid of targetJids) {
          if (sent) break;
          // 1. Try with quoted message
          if (quotedMsg) {
            try {
              sentResult = await this.sendTextMessage(sessionId, destJid, cleanVidReply, { quoted: quotedMsg });
              sent = true;
              logger.info(`✓ [Gemini Video Reply Sent Quoted] Delivered reply to ${destJid}`);
            } catch (errQ) {
              logger.debug(`Quoted video reply failed for ${destJid}: ${errQ.message}. Retrying unquoted...`);
            }
          }
          // 2. Retry unquoted
          if (!sent) {
            try {
              sentResult = await this.sendTextMessage(sessionId, destJid, cleanVidReply, {});
              sent = true;
              logger.info(`✓ [Gemini Video Reply Sent Unquoted] Delivered reply to ${destJid}`);
            } catch (errU) {
              logger.warn(`Unquoted video reply failed for ${destJid}: ${errU.message}`);
            }
          }
        }

        // Save model video reply
        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'model', cleanVidReply, {
            message_id: sentResult?.key?.id || null,
            message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
            message_type: 'text',
            quoted_message_id: vidMsgId
          });
        }

        // 3. Fallback delivery
        if (!sent) {
          logger.warn(`[Video Delivery Fallback] Session ${sessionId} offline. Retrying delivery in 3.5s...`);
          await delay(3500);
          for (const destJid of targetJids) {
            if (sent) break;
            try {
              await this.sendTextMessage(sessionId, destJid, aiResponse, {});
              sent = true;
              logger.info(`✓ [Gemini Video Reply Recovered & Delivered] Sent to ${destJid}`);
            } catch (rErr) { }
          }
          if (!sent) {
            try {
              const queueService = require('./queue.service');
              await queueService.enqueue(sessionId, 'send_text', { to: primaryJid, text: aiResponse, options: sendOpts }, 10);
              logger.info(`[Queue Fallback] Enqueued Video AI reply to queue_jobs for ${primaryJid}`);
            } catch (qErr) {
              logger.error(`Failed to enqueue video reply: ${qErr.message}`);
            }
          }
        }

        try {
          const socket = this.getSocket(sessionId);
          if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
        } catch (e) { }

        // Check if AI generated CSV code block or table, convert to .xlsx
        await this.checkAndSendExcel(sessionId, primaryJid, aiResponse, sendOpts, userPrompt);
      }
    } catch (err) {
      logger.error(`Video auto reply error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * Automatic AI Auto-Reply Handler for Voice Notes (Gemini Audio) with Persistent Memory
   */
  async handleAutoReplyAudio(sessionId, primaryJid, fallbackJid, audioBase64, mimeType, overrideTargetNumber = null, quotedMsg = null, buffer = null) {
    try {
      let targetNumber = overrideTargetNumber ||
        normalizePhoneNumber(fallbackJid) ||
        normalizePhoneNumber(primaryJid);

      if (!targetNumber || targetNumber.length > 13) {
        targetNumber = normalizePhoneNumber(fallbackJid) || normalizePhoneNumber(primaryJid);
      }

      if (targetNumber && await ignoredNumberService.isNumberIgnored(targetNumber, sessionId)) {
        logger.info(`Ignored message from blocked number: ${targetNumber}`);
        return;
      }

      // Check if AI Auto-Reply is enabled for this session
      const [sessRow] = await query('SELECT gemini_enabled FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      if (sessRow && (sessRow.gemini_enabled === 0 || sessRow.gemini_enabled === '0')) {
        logger.info(`[Gemini Audio Bot Skipped] AI Auto-Reply is turned OFF for session ${sessionId}`);
        return;
      }

      const keys = await geminiService.getApiKeys(sessionId);
      if (keys.length === 0) return;

      // 1. Fetch recent conversation history
      const history = targetNumber ? await memoryService.getContextHistory(sessionId, targetNumber, 30) : [];

      // 2. Fetch long-term user profile summary (session-isolated)
      let userSummaryText = null;
      if (targetNumber) {
        try {
          const sumData = await memoryService.getUserSummary(targetNumber, sessionId);
          if (sumData && sumData.summary) {
            userSummaryText = sumData.summary;
          }
        } catch (e) { }
      }

      logger.info(`[Gemini Audio Bot Triggered] Session: ${sessionId} | Target: ${primaryJid} | Phone: ${targetNumber || 'N/A'} | History turns: ${history.length}`);

      // Wait 1 second (simulating human listening time), then start typing indicator on WhatsApp
      await delay(1000);
      try {
        const socket = this.getSocket(sessionId);
        if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
      } catch (e) { }

      // 3. Generate audio response with conversation context, Gemini Decision 1 routing & live grounding
      const audioResult = await geminiService.generateResponseWithAudio(audioBase64, mimeType, history, userSummaryText, { sessionId, senderPhone: targetNumber, remoteJid: primaryJid });

      const aiResponse = typeof audioResult === 'object' && audioResult !== null ? audioResult.reply : audioResult;
      const transcription = typeof audioResult === 'object' && audioResult !== null ? audioResult.transcription : null;
      let voiceDecision = typeof audioResult === 'object' && audioResult !== null ? audioResult.voiceDecision : null;

      if (aiResponse) {
        // Reuse or fallback to Voice Decision 1
        if (!voiceDecision && transcription) {
          try {
            voiceDecision = await geminiService.classifyWhatsAppIntent(transcription, { sessionId, callerJid: primaryJid || targetNumber });
          } catch (vDecErr) { }
        }

        if (voiceDecision) {
          logger.info(`[Voice Note Decision 1] Intent: "${voiceDecision.intent}" | is_reminder: ${voiceDecision.is_reminder} for ${targetNumber || primaryJid}`);

          // Voice Opt-Out handling
          if (voiceDecision.is_opt_out && targetNumber) {
            try {
              const [sessOwner] = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
              const ownerId = sessOwner ? sessOwner.user_id : 1;
              await ignoredNumberService.addIgnoredNumber(targetNumber, 'Voice Note AI Opt-Out', ownerId);
              await this.sendTextMessage(sessionId, primaryJid, 'You have been unsubscribed from automated promotional messages. Thank you.');
              return;
            } catch (optErr) {
              logger.warn(`[Voice Opt-Out Error]: ${optErr.message}`);
            }
          }
        }

        // Check for 100% AI-Driven Mouza Map Voice Request
        if (transcription) {
          try {
            const isMouza = await mouzaMapService.isMouzaMapQueryAI(transcription, sessionId, primaryJid);
            if (isMouza) {
              logger.info(`🎙️ [Voice Note AI Mouza Map Triggered] Session: ${sessionId} | Target: ${primaryJid} | Spoken: "${transcription}"`);
              const handled = await mouzaMapService.handleMouzaMapRequest(sessionId, primaryJid, transcription, this, quotedMsg, true);
              if (handled) return;
            }
          } catch (mMapErr) {
            logger.warn(`[Voice Note Mouza Map Error]: ${mMapErr.message}`);
          }
        }

        // Check and execute any structured AI Reminder Actions from Voice Note
        const reminderMatch = aiResponse.match(/\[REMINDER_ACTION:\s*(\{[\s\S]*?\})\]/i);
        let reminderHandled = false;
        if (reminderMatch) {
          try {
            const actionData = JSON.parse(reminderMatch[1]);
            const remResult = await reminderService.handleReminderAction(actionData, {
              sessionId,
              userJid: primaryJid,
              phoneNumber: targetNumber,
              promptText: transcription,
              deliveryMode: 'voice_note'
            });
            if (remResult) {
              reminderHandled = true;
              logger.info(`✓ [AI Audio Reminder Action Executed] Action: ${actionData.action} for ${primaryJid} | Result: Success`);
            } else {
              logger.warn(`[AI Audio Reminder Action Notice] handleReminderAction returned null for ${primaryJid}, will check NLP safety net.`);
            }
          } catch (remErr) {
            logger.warn(`[Reminder Action Error]: ${remErr.message}`);
          }
        }

        // Double-layer safety net: Ingest transcribed voice note with NLP parser when confirmed by Decision 1
        if (!reminderHandled && transcription && (voiceDecision?.is_reminder || voiceDecision?.intent === 'reminder' || reminderService.parseReminderIntentFromText(transcription))) {
          try {
            const autoRem = await reminderService.extractAndScheduleReminderFromPrompt(transcription, {
              sessionId,
              userJid: primaryJid,
              phoneNumber: targetNumber,
              deliveryMode: 'voice_note'
            });
            if (autoRem) {
              reminderHandled = true;
              logger.info(`✓ [AI Audio Reminder Safety Net] Scheduled reminder for ${primaryJid} (ID: ${autoRem.id})`);
            }
          } catch (e) {
            logger.warn(`[Audio Reminder Safety Net Error]: ${e.message}`);
          }
        }

        const cleanAiReply = cleanAiGeneratedText(aiResponse, true);

        const userPrompt = transcription ? `🎙️ [Voice]: ${transcription}` : '🎙️ Sent a voice note.';

        // Check if Gemini detected an automated bot loop
        if (targetNumber) {
          const loopPostCheck = await ignoredNumberService.checkAndHandleBotLoop(targetNumber, userPrompt, history, cleanAiReply, sessionId);
          if (loopPostCheck.isBotLoop) {
            logger.warn(`🛑 [Gemini Audio Bot Aborted] Bot loop detected by Gemini AI for ${targetNumber} (${loopPostCheck.reason}). Suppressing reply.`);
            try {
              const socket = this.getSocket(sessionId);
              if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
            } catch (e) { }
            return;
          }
        }

        const messageParts = splitAiMultiMessages(aiResponse);

        // 4. Save user voice note with transcription into memory for accurate multi-turn history
        const audMsgId = quotedMsg?.key?.id || null;
        const audTimestamp = quotedMsg?.messageTimestamp || null;
        const audQuotedStanza = extractQuotedInfo(quotedMsg)?.stanzaId || null;
        const savedAudMedia = buffer ? saveIncomingMedia(buffer, 'voice_note.ogg', mimeType || 'audio/ogg') : { fileName: 'voice_note.ogg', filePath: null, fileSize: null };

        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'user', userPrompt, {
            message_id: audMsgId,
            message_timestamp: audTimestamp,
            message_type: 'audio',
            file_path: savedAudMedia.filePath,
            file_name: savedAudMedia.fileName,
            mime_type: mimeType,
            file_size: savedAudMedia.fileSize || null,
            quoted_message_id: audQuotedStanza
          });
        }

        logger.info(`[Gemini Audio Reply Generated] Transcription: "${transcription || 'N/A'}" | Parts: ${messageParts.length} | Reply: "${cleanAiReply}"`);

        const targetJids = [primaryJid, fallbackJid].filter((j, i, arr) => Boolean(j) && arr.indexOf(j) === i);

        // Check if TTS Voice Auto-Reply is enabled for this specific session (defaults to enabled '1')
        let isTtsEnabled = true;
        try {
          const { query } = require('../config/database');
          const [sessRow] = await query("SELECT tts_enabled FROM sessions WHERE session_id = ? LIMIT 1", [sessionId]);
          if (sessRow && (sessRow.tts_enabled === 0 || sessRow.tts_enabled === '0')) {
            isTtsEnabled = false;
          }
        } catch (e) { }

        // Multi-Message Delivery: Only split into multiple text bubbles if TTS voice reply is explicitly disabled!
        if (!isTtsEnabled && messageParts.length > 1) {
          for (let idx = 0; idx < messageParts.length; idx++) {
            const partText = messageParts[idx];
            const isFirst = idx === 0;
            const currentQuoted = isFirst ? quotedMsg : null;

            if (!isFirst) {
              try {
                const socket = this.getSocket(sessionId);
                if (socket && primaryJid) await socket.sendPresenceUpdate('composing', primaryJid);
              } catch (e) { }
              await delay(1600);
            }

            for (const destJid of targetJids) {
              try {
                let sentResult = null;
                if (currentQuoted) {
                  sentResult = await this.sendTextMessage(sessionId, destJid, partText, { quoted: currentQuoted });
                } else {
                  sentResult = await this.sendTextMessage(sessionId, destJid, partText, {});
                }
                if (targetNumber && targetNumber.length <= 13) {
                  await memoryService.addMessage(sessionId, targetNumber, 'model', partText, {
                    message_id: sentResult?.key?.id || null,
                    message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
                    message_type: 'text',
                    quoted_message_id: audMsgId
                  });
                }
                break;
              } catch (partErr) {
                logger.warn(`Multi-part audio text send failed for ${destJid}: ${partErr.message}`);
              }
            }
          }

          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
          } catch (e) { }
          return;
        }

        const sendOpts = quotedMsg ? { quoted: quotedMsg } : {};

        let oggPath = null;
        if (isTtsEnabled) {
          // Update WhatsApp presence status to 'recording' (recording audio...)
          try {
            const socket = this.getSocket(sessionId);
            if (socket && primaryJid) await socket.sendPresenceUpdate('recording', primaryJid);
          } catch (e) { }

          // Generate TTS Voice Note OGG File
          try {
            const ttsService = require('./tts.service');
            oggPath = await ttsService.generateVoiceNote(cleanAiReply, 'auto', sessionId);
          } catch (ttsErr) {
            logger.warn(`[TTS Voice Generation Fail]: ${ttsErr.message}`);
          }
        }

        // Ensure socket is available (retry up to 3 times if briefly reconnecting)
        let socket = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            socket = this.getSocket(sessionId);
            if (socket) break;
          } catch (e) {
            await delay(1000);
          }
        }

        let sent = false;
        let sentResult = null;
        let savedTtsMedia = { fileName: null, filePath: null, fileSize: null };
        let isVoiceDelivered = false;

        // 1. Try sending as WhatsApp PTT Voice Note (if TTS is enabled & ogg file exists)
        if (oggPath && fs.existsSync(oggPath) && socket) {
          try {
            const oggBuffer = fs.readFileSync(oggPath);
            savedTtsMedia = saveIncomingMedia(oggBuffer, 'ai_voice_note.ogg', 'audio/ogg');
          } catch (mErr) {
            logger.warn(`Failed to persist TTS voice note for memory: ${mErr.message}`);
          }

          let audioBuffer = null;
          try {
            if (fs.existsSync(oggPath)) {
              audioBuffer = fs.readFileSync(oggPath);
            }
          } catch (readErr) {
            logger.warn(`Failed reading oggPath into buffer: ${readErr.message}`);
          }

          const audioPayload = audioBuffer
            ? { audio: audioBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true }
            : { audio: { url: oggPath }, mimetype: 'audio/ogg; codecs=opus', ptt: true };

          for (const destJid of targetJids) {
            if (sent) break;
            // Native PTT voice notes are cleanly sent unquoted for maximum compatibility across all WhatsApp clients
            try {
              sentResult = await socket.sendMessage(destJid, audioPayload);
              sent = true;
              isVoiceDelivered = true;
              logger.info(`✓ [Gemini TTS Voice Note Sent] Delivered PTT audio voice note to ${destJid}`);
            } catch (uErr) {
              logger.warn(`PTT voice send failed for ${destJid}: ${uErr.message}`);
            }
          }

          // Cache outbound audio message and persist in messages table for WhatsApp peer retry / key-sync
          if (sentResult?.key?.id) {
            this.markMessageAsProcessed(sessionId, sentResult.key.id);
            const audioMsgProto = sentResult.message || { audioMessage: audioPayload };
            this.cacheSentMessage(sessionId, sentResult.key.id, audioMsgProto);
            try {
              const timestamp = Math.floor(Date.now() / 1000);
              await query(
                `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
                 VALUES (?, ?, ?, ?, 1, 'audio', '🎙️ Voice Note', 'SENT', ?, ?)
                 ON DUPLICATE KEY UPDATE status = VALUES(status), from_me = 1, raw_payload = VALUES(raw_payload)`,
                [sessionId, sentResult.key.id, primaryJid, socket?.user?.id || 'me', timestamp, JSON.stringify(sentResult)]
              );
            } catch (dbErr) { }
          }

          // Extended cleanup: 30 minutes instead of 15 seconds to allow peer retry key-sync
          setTimeout(() => {
            try { if (fs.existsSync(oggPath)) fs.unlinkSync(oggPath); } catch (e) { }
          }, 30 * 60 * 1000);
        }

        // 2. Fallback: If Voice Note failed or was disabled, deliver clean text message (Guaranteed Delivery)
        const cleanFallbackText = cleanAiReply.replace(/<[a-zA-Z\s_-]{2,30}>/g, '').replace(/\s+/g, ' ').trim();
        if (!sent) {
          for (const destJid of targetJids) {
            if (sent) break;
            // 2.1 Try text with quoted
            if (quotedMsg) {
              try {
                sentResult = await this.sendTextMessage(sessionId, destJid, cleanFallbackText, { quoted: quotedMsg });
                sent = true;
                logger.info(`✓ [Gemini Fallback Text Reply Sent Quoted] Delivered text reply to ${destJid}`);
              } catch (errQ) {
                logger.debug(`Quoted fallback text send failed for ${destJid}: ${errQ.message}. Retrying unquoted...`);
              }
            }
            // 2.2 Try text unquoted
            if (!sent) {
              try {
                sentResult = await this.sendTextMessage(sessionId, destJid, cleanFallbackText, {});
                sent = true;
                logger.info(`✓ [Gemini Fallback Text Reply Sent Unquoted] Delivered text reply to ${destJid}`);
              } catch (errU) {
                logger.error(`Unquoted fallback text send failed for ${destJid}: ${errU.message}`);
              }
            }
          }
        }

        // Save model audio reply to memory (with audio file path & full clean text)
        if (targetNumber && targetNumber.length <= 13) {
          await memoryService.addMessage(sessionId, targetNumber, 'model', cleanFallbackText, {
            message_id: sentResult?.key?.id || null,
            message_timestamp: sentResult?.messageTimestamp || Math.floor(Date.now() / 1000),
            message_type: isVoiceDelivered ? 'audio' : 'text',
            file_path: isVoiceDelivered ? savedTtsMedia.filePath : null,
            file_name: isVoiceDelivered ? savedTtsMedia.fileName : null,
            file_size: isVoiceDelivered ? savedTtsMedia.fileSize : null,
            mime_type: isVoiceDelivered ? 'audio/ogg' : null,
            quoted_message_id: audMsgId
          });
        }

        // 2.3 Queue fallback for audio/voice-reply
        if (!sent) {
          logger.warn(`[Audio Delivery Fallback] Session ${sessionId} offline. Retrying delivery in 3.5s...`);
          await delay(3500);
          for (const destJid of targetJids) {
            if (sent) break;
            try {
              await this.sendTextMessage(sessionId, destJid, cleanFallbackText, {});
              sent = true;
              logger.info(`✓ [Gemini Audio Reply Recovered & Delivered] Sent to ${destJid}`);
            } catch (rErr) { }
          }
          if (!sent) {
            try {
              const queueService = require('./queue.service');
              await queueService.enqueue(sessionId, 'send_text', { to: primaryJid, text: cleanFallbackText, options: sendOpts }, 10);
              logger.info(`[Queue Fallback] Enqueued Audio AI reply to queue_jobs for ${primaryJid}`);
            } catch (qErr) {
              logger.error(`Failed to enqueue audio reply: ${qErr.message}`);
            }
          }
        }

        try {
          const socket = this.getSocket(sessionId);
          if (socket && primaryJid) await socket.sendPresenceUpdate('paused', primaryJid);
        } catch (e) { }

        // Check if AI generated a CSV/Excel code block or markdown table, convert to .xlsx and send
        await this.checkAndSendExcel(sessionId, primaryJid, aiResponse, sendOpts, userPrompt);

        // Check and send printable PDF if requested via Voice Note (e.g. Banglarbhumi land record or WBSEDCL bill)
        await this.checkAndSendPrintablePdf(sessionId, primaryJid, transcription || userPrompt, aiResponse, history);
      }
    } catch (err) {
      logger.error(`Audio auto reply error for ${sessionId}: ${err.message}`);
    }
  }

  /**
   * Automatic Print Queue Order Handler (saves document file & generates unique PRINT-#1042 Order ID)
   */
  async handleAutoPrintQueue(sessionId, primaryJid, fallbackJid, docMsg, buffer, overrideTargetNumber = null, quotedMsg = null) {
    try {
      let targetNumber = overrideTargetNumber ||
        normalizePhoneNumber(fallbackJid) ||
        normalizePhoneNumber(primaryJid);

      if (!targetNumber || targetNumber.length > 13) {
        targetNumber = normalizePhoneNumber(fallbackJid) || normalizePhoneNumber(primaryJid);
      }

      const uploadDir = path.join(appConfig.paths.uploads, 'print-queue');
      const publicUploadDir = path.join(appConfig.paths.public, 'uploads/print-queue');
      if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
      if (!fs.existsSync(publicUploadDir)) fs.mkdirSync(publicUploadDir, { recursive: true });

      const rawFileName = docMsg.fileName || docMsg.caption || 'document.pdf';
      const ext = path.extname(rawFileName) || (docMsg.mimetype?.includes('pdf') ? '.pdf' : '.png');
      const cleanBaseName = path.basename(rawFileName, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
      const fileName = `print_${Date.now()}_${cleanBaseName}${ext}`;
      const filePath = path.join(uploadDir, fileName);
      const publicFilePath = path.join(publicUploadDir, fileName);

      fs.writeFileSync(filePath, buffer);
      try { fs.writeFileSync(publicFilePath, buffer); } catch (e) { }

      const publicUrl = `/uploads/print-queue/${fileName}`;
      const mimeType = docMsg.mimetype || 'application/pdf';
      const fileSize = buffer.length;

      // Fast Multimodal Document Screening with Gemini Decision 1 (<1s, 0 output tokens)
      let docCategory = null;
      let printMode = null;
      try {
        const docBase64 = buffer.toString('base64');
        const docDecision = await geminiService.classifyDocument(docBase64, mimeType, rawFileName, { sessionId });
        if (docDecision) {
          docCategory = docDecision.category;
          printMode = docDecision.print_mode;
          logger.info(`✓ [Gemini Decision 1 Document Triage] Category: ${docCategory} | Print Mode: ${printMode} | Printable: ${docDecision.is_printable} (${rawFileName})`);
        }
      } catch (docDecErr) {
        logger.debug(`[Document Decision 1 Triage Notice]: ${docDecErr.message}`);
      }

      const notesTag = docCategory ? `[${docCategory.toUpperCase()}|${printMode === 'color' ? 'COLOR' : 'B&W'}] ` : '';
      const notes = `${notesTag}${docMsg.caption || ''}`.trim() || null;

      const printOrder = await printOrderService.createOrder({
        sessionId,
        phoneNumber: targetNumber || primaryJid,
        fileName,
        originalName: rawFileName,
        mimeType,
        fileSize,
        publicUrl,
        storagePath: filePath,
        notes
      });

      logger.info(`[Print Order Created] ${printOrder.order_id} for ${targetNumber} | File: ${rawFileName}`);
    } catch (err) {
      logger.error(`Print queue auto order error: ${err.message}`);
    }
  }

  /**
   * Simulate Human-like Typing or Recording Presence
   */
  async sendTypingPresence(sessionId, jid, mode = 'composing', durationMs = 2000) {
    try {
      const socket = this.getSocket(sessionId);
      if (socket && jid) {
        await socket.sendPresenceUpdate(mode, jid);
        await delay(durationMs);
        await socket.sendPresenceUpdate('paused', jid);
      }
    } catch (e) {
      // Ignore presence update errors gracefully
    }
  }

  /**
   * Helper to emit WebSockets updates
   */
  emitWebSocketEvent(sessionId, event, data) {
    try {
      const wsService = require('./websocket.service');
      wsService.broadcastToSession(sessionId, event, data);
    } catch (e) { }
  }

  /**
   * Get all active and stored sessions
   * @returns {Array<{ sessionId: string, status: string, qr: string|null, pairingCode: string|null, phoneNumber: string|null }>}
   */
  getAllSessions() {
    return Array.from(this.sessions.values()).map(s => ({
      sessionId: s.sessionId,
      status: s.status,
      qr: s.qr,
      pairingCode: s.pairingCode,
      phoneNumber: s.phoneNumber || null
    }));
  }

  /**
   * Alias for getAllSessions()
   */
  listSessions() {
    return this.getAllSessions();
  }

  /**
   * Resolve the best WhatsApp destination JID for sending messages.
   * If a contact has an active LID in this session and previously chatted on LID,
   * routes through the LID channel to prevent E2EE "Waiting for this message" delays.
   */
  async resolveDestinationJid(sessionId, to) {
    if (!to) return null;
    let jid = formatJid(to);
    if (!jid) return null;

    if (jid.endsWith('@lid') || jid.endsWith('@g.us') || jid.endsWith('@newsletter') || jid.includes('status@broadcast')) {
      return jid;
    }

    if (jid.endsWith('@s.whatsapp.net')) {
      const cleanPhone = jid.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
      try {
        const contactRows = await query(
          'SELECT lid FROM contacts WHERE session_id = ? AND (jid = ? OR jid LIKE ? OR jid LIKE ?) AND lid IS NOT NULL AND lid != "" LIMIT 1',
          [sessionId, jid, `%${cleanPhone}%`, `%${cleanPhone}@%`]
        );
        if (contactRows && contactRows.length > 0 && contactRows[0].lid) {
          logger.debug(`[LID Route] Routing outgoing message for ${cleanPhone} to active LID: ${contactRows[0].lid}`);
          return contactRows[0].lid;
        }
      } catch (e) { }
    }

    return jid;
  }

  /**
   * Get session connection status ('CONNECTED', 'CONNECTING', or 'DISCONNECTED')
   * @param {string} sessionId
   * @returns {string}
   */
  getSessionStatus(sessionId) {
    if (!sessionId) return 'DISCONNECTED';
    const session = this.sessions.get(sessionId);
    return session?.status || 'DISCONNECTED';
  }

  /**
   * Check if a session exists and is actively connected
   */
  isSessionConnected(sessionId) {
    if (!sessionId) return false;
    const session = this.sessions.get(sessionId);
    return Boolean(session && session.socket && session.status === 'CONNECTED');
  }

  /**
   * Get Socket instance or throw error
   */
  getSocket(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session || !session.socket || session.status !== 'CONNECTED') {
      throw new Error(`Session ${sessionId} is not connected.`);
    }
    return session.socket;
  }

  /**
   * Get an active connected socket, either by preferred sessionId or first available connected session
   */
  getAnyActiveSocket(preferredSessionId = null) {
    if (preferredSessionId && preferredSessionId !== 'all') {
      const s = this.sessions.get(preferredSessionId);
      if (s && s.socket && s.status === 'CONNECTED') {
        return { socket: s.socket, sessionId: preferredSessionId };
      }
    }
    for (const [id, s] of this.sessions.entries()) {
      if (s && s.socket && s.status === 'CONNECTED') {
        return { socket: s.socket, sessionId: id };
      }
    }
    return null;
  }

  /**
   * Helper to mark outbound sent message as processed to prevent echo duplication
   */
  markMessageAsProcessed(sessionId, messageId) {
    if (!messageId) return;
    const dedupKey = `${sessionId}:${messageId}`;
    this.processedMsgCache.add(dedupKey);
    this.markBotSentMessage(sessionId, messageId);
    if (this.processedMsgCache.size > 5000) {
      const firstKey = this.processedMsgCache.values().next().value;
      if (firstKey) this.processedMsgCache.delete(firstKey);
    }
  }

  /**
   * Send Text Message
   */
  async sendTextMessage(sessionId, to, text, options = {}) {
    if (!text || typeof text !== 'string' || !text.trim()) {
      logger.warn(`[sendTextMessage Suppressed] Refusing to send empty text message to ${to}`);
      return null;
    }
    const cleanText = cleanAiGeneratedText(text).trim();
    const socket = this.getSocket(sessionId);
    const jid = (await this.resolveDestinationJid(sessionId, to)) || formatJid(to);
    try {
      await socket.sendPresenceUpdate('available', jid);
    } catch (e) { }

    const { quoted, ...restOptions } = options || {};
    let sendOptions = restOptions;
    if (quoted) {
      const sanitizedQuote = sanitizeQuotedMessage(quoted, jid);
      if (sanitizedQuote) sendOptions = { quoted: sanitizedQuote, ...restOptions };
    }

    const sent = await socket.sendMessage(jid, { text: cleanText }, sendOptions);
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
      this.cacheSentMessage(sessionId, sent.key.id, sent.message || { conversation: cleanText });
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        await query(
          `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
           VALUES (?, ?, ?, ?, 1, 'text', ?, 'SENT', ?, ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status), from_me = 1, raw_payload = VALUES(raw_payload)`,
          [sessionId, sent.key.id, jid, socket?.user?.id || 'me', cleanText, timestamp, JSON.stringify(sent)]
        );

        if (!jid.endsWith('@g.us') && !jid.endsWith('@newsletter') && !jid.includes('status@broadcast')) {
          let destPhone = normalizePhoneNumber(to) || String(to).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
          if (destPhone && destPhone.length > 13) {
            if (this.lidPhoneCache?.has(destPhone)) {
              destPhone = this.lidPhoneCache.get(destPhone);
            } else if (this.lidPhoneCache?.has(`${destPhone}@lid`)) {
              destPhone = this.lidPhoneCache.get(`${destPhone}@lid`);
            } else {
              try {
                const cRow = await query('SELECT jid FROM contacts WHERE session_id = ? AND (lid LIKE ? OR jid LIKE ?) LIMIT 1', [sessionId, `%${destPhone}%`, `%${destPhone}%`]);
                if (cRow && cRow.length > 0 && cRow[0].jid) {
                  const p = normalizePhoneNumber(cRow[0].jid);
                  if (p && p.length <= 13) destPhone = p;
                }
              } catch (e) { }
            }
          }
          if (destPhone && destPhone.length <= 13) {
            memoryService.addMessage(sessionId, destPhone, 'model', cleanText, {
              message_id: sent.key.id,
              message_timestamp: timestamp,
              message_type: 'text'
            }).catch(mErr => logger.warn(`[sendTextMessage] Memory save warning: ${mErr.message}`));
          }
        }
      } catch (dbErr) { }
    }
    return sent;
  }

  /**
   * Validate that a local file path resides within authorized storage boundaries
   */
  isPathWithinAllowedDirs(filePath) {
    if (!filePath || typeof filePath !== 'string') return false;
    try {
      const resolved = path.resolve(filePath);
      const baseName = path.basename(resolved).toLowerCase();
      // Block sensitive session, auth, and environment files
      if (baseName.startsWith('.env') || resolved.includes('auth_info') || resolved.includes('sessions') || baseName.includes('bb_auth')) {
        return false;
      }

      const officeBaseDir = process.env.OFFICE_FILES_BASE_DIR || '/home/avinanda/panel/office_files';
      const officeTagFilesDir = process.env.OFFICE_FILES_PATH || '/home/avinanda/panel/office_files/tag_files';
      const allowedRoots = [
        path.resolve(appConfig.paths.uploads),
        path.resolve(appConfig.paths.public),
        path.resolve(appConfig.paths.root, 'storage'),
        path.resolve(appConfig.paths.root, 'tmp'),
        path.resolve(appConfig.paths.root, 'scratch'),
        path.resolve(os.tmpdir()),
        path.resolve(officeBaseDir),
        path.resolve(officeTagFilesDir)
      ];
      return allowedRoots.some(root => resolved.startsWith(root + path.sep) || resolved === root);
    } catch (e) {
      return false;
    }
  }

  /**
   * Helper to resolve media input (Buffer, Local File Path, or Remote URL) without localhost loopback failure
   * Strictly verifies file boundaries to prevent arbitrary local file disclosure
   */
  resolveMediaSource(mediaInput) {
    if (!mediaInput) return mediaInput;
    if (Buffer.isBuffer(mediaInput)) return mediaInput;

    if (typeof mediaInput === 'string') {
      // 0. Base64 Data URI or Raw Base64 string
      if (mediaInput.startsWith('data:') && mediaInput.includes(';base64,')) {
        const base64Data = mediaInput.split(';base64,')[1];
        return Buffer.from(base64Data, 'base64');
      }
      if (mediaInput.length > 200 && !mediaInput.startsWith('http') && !mediaInput.includes('/') && !mediaInput.includes('\\')) {
        try {
          return Buffer.from(mediaInput, 'base64');
        } catch (e) { }
      }

      // 1. Direct local file on disk - Strictly allow only if inside authorized directories
      if (fs.existsSync(mediaInput)) {
        if (!this.isPathWithinAllowedDirs(mediaInput)) {
          logger.warn(`[Security Alert] Blocked attempt to read unauthorized local file: ${mediaInput}`);
          throw new Error('Access to requested local file path is forbidden.');
        }
        try {
          return fs.readFileSync(mediaInput);
        } catch (e) {
          return { url: mediaInput };
        }
      }

      // 2. Resolve internal /uploads/ URL to direct disk file (with path traversal protection)
      if (mediaInput.includes('/uploads/')) {
        const parts = mediaInput.split('/uploads/');
        const subPath = parts[1];
        if (subPath) {
          // Sanitize path against directory traversal
          const sanitizedSubPath = path.normalize(subPath).replace(/^(\.\.[\/\\])+/, '');
          const possiblePaths = [
            path.join(appConfig.paths.uploads, sanitizedSubPath),
            path.join(appConfig.paths.uploads, 'chat', sanitizedSubPath),
            path.join(appConfig.paths.uploads, 'broadcast', sanitizedSubPath),
            path.join(appConfig.paths.uploads, 'payments', sanitizedSubPath),
            path.join(appConfig.paths.uploads, 'media', sanitizedSubPath),
            path.join(appConfig.paths.public, 'uploads', sanitizedSubPath),
            path.join(process.cwd(), 'uploads', sanitizedSubPath)
          ];
          for (const p of possiblePaths) {
            if (fs.existsSync(p) && this.isPathWithinAllowedDirs(p)) {
              try { return fs.readFileSync(p); } catch (e) { }
            }
          }
        }
      }

      // 3. Remote URL
      return { url: mediaInput };
    }

    return mediaInput;
  }

  /**
   * Send Media Message (Image, Video, Document)
   */
  async sendMediaMessage(sessionId, to, type, mediaBufferOrUrl, caption = '', fileName = null, options = {}) {
    // If caller passed options as 6th argument (e.g. sendMediaMessage(..., caption, options))
    if (fileName && typeof fileName === 'object' && Object.keys(options || {}).length === 0) {
      options = fileName;
      fileName = null;
    }

    const socket = this.getSocket(sessionId);
    const jid = (await this.resolveDestinationJid(sessionId, to)) || formatJid(to);

    try {
      await socket.sendPresenceUpdate('available', jid);
    } catch (e) { }

    let messagePayload = {};
    const mediaSource = this.resolveMediaSource(mediaBufferOrUrl);

    if (type === 'image') messagePayload = { image: mediaSource, caption };
    if (type === 'video') messagePayload = { video: mediaSource, caption };
    if (type === 'audio') {
      const lower = (fileName || '').toLowerCase();
      let mime = options?.mimetype || 'audio/mpeg';
      if (!options?.mimetype) {
        if (lower.endsWith('.mp3')) mime = 'audio/mpeg';
        else if (lower.endsWith('.ogg') || lower.endsWith('.opus')) mime = 'audio/ogg; codecs=opus';
        else if (lower.endsWith('.wav')) mime = 'audio/wav';
        else if (lower.endsWith('.aac')) mime = 'audio/aac';
        else if (lower.endsWith('.m4a')) mime = 'audio/mp4';
      }
      messagePayload = {
        audio: mediaSource,
        mimetype: mime,
        ptt: Boolean(options?.ptt)
      };
    }
    if (type === 'document') {
      const lower = (fileName || '').toLowerCase();
      let mime = 'application/pdf';
      if (lower.endsWith('.xlsx')) mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      else if (lower.endsWith('.xls')) mime = 'application/vnd.ms-excel';
      else if (lower.endsWith('.csv')) mime = 'text/csv';
      else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) mime = 'image/jpeg';
      else if (lower.endsWith('.png')) mime = 'image/png';
      else if (lower.endsWith('.webp')) mime = 'image/webp';
      else if (lower.endsWith('.doc')) mime = 'application/msword';
      else if (lower.endsWith('.docx')) mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      else if (lower.endsWith('.mp3')) mime = 'audio/mpeg';
      else if (lower.endsWith('.wav')) mime = 'audio/wav';
      else if (lower.endsWith('.mp4')) mime = 'video/mp4';
      else if (lower.endsWith('.zip')) mime = 'application/zip';
      else if (lower.endsWith('.txt')) mime = 'text/plain';
      else if (options?.mimetype) mime = options.mimetype;
      messagePayload = { document: mediaSource, fileName: fileName || 'document.pdf', caption, mimetype: mime };
    }

    if (!messagePayload.image && !messagePayload.video && !messagePayload.audio && !messagePayload.document) {
      messagePayload = {
        document: mediaSource,
        fileName: fileName || 'file',
        caption,
        mimetype: options?.mimetype || 'application/octet-stream'
      };
    }

    const { quoted, ...restOptions } = options || {};
    let sendOptions = restOptions;
    if (quoted) {
      const sanitizedQuote = sanitizeQuotedMessage(quoted, jid);
      if (sanitizedQuote) sendOptions = { quoted: sanitizedQuote, ...restOptions };
    }

    const sent = await socket.sendMessage(jid, messagePayload, sendOptions);
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
      this.cacheSentMessage(sessionId, sent.key.id, sent.message);
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        await query(
          `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
           VALUES (?, ?, ?, ?, 1, ?, ?, 'SENT', ?, ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status), from_me = 1, raw_payload = VALUES(raw_payload)`,
          [sessionId, sent.key.id, jid, socket?.user?.id || 'me', type, caption || fileName || type, timestamp, JSON.stringify(sent)]
        );
      } catch (dbErr) { }
    }
    return sent;
  }

  /**
   * Send Audio / Voice Note
   */
  async sendAudioMessage(sessionId, to, audioBufferOrUrl, ptt = true) {
    const socket = this.getSocket(sessionId);
    const jid = (await this.resolveDestinationJid(sessionId, to)) || formatJid(to);
    const mediaSource = this.resolveMediaSource(audioBufferOrUrl);
    const sent = await socket.sendMessage(jid, { audio: mediaSource, mimetype: 'audio/mp4', ptt });
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
      this.cacheSentMessage(sessionId, sent.key.id, sent.message);
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        await query(
          `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
           VALUES (?, ?, ?, ?, 1, 'audio', '🎙️ Audio Message', 'SENT', ?, ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status), from_me = 1, raw_payload = VALUES(raw_payload)`,
          [sessionId, sent.key.id, jid, socket?.user?.id || 'me', timestamp, JSON.stringify(sent)]
        );
      } catch (dbErr) { }
    }
    return sent;
  }

  /**
   * Send Sticker
   */
  async sendStickerMessage(sessionId, to, stickerBufferOrUrl) {
    const socket = this.getSocket(sessionId);
    const jid = (await this.resolveDestinationJid(sessionId, to)) || formatJid(to);
    const mediaSource = this.resolveMediaSource(stickerBufferOrUrl);
    const sent = await socket.sendMessage(jid, { sticker: mediaSource });
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
      this.cacheSentMessage(sessionId, sent.key.id, sent.message);
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        await query(
          `INSERT INTO messages (session_id, message_id, jid, sender, from_me, message_type, content, status, timestamp, raw_payload)
           VALUES (?, ?, ?, ?, 1, 'sticker', 'Sticker', 'SENT', ?, ?)
           ON DUPLICATE KEY UPDATE status = VALUES(status), from_me = 1, raw_payload = VALUES(raw_payload)`,
          [sessionId, sent.key.id, jid, socket?.user?.id || 'me', timestamp, JSON.stringify(sent)]
        );
      } catch (dbErr) { }
    }
    return sent;
  }

  /**
   * Send Reaction
   */
  async sendReactionMessage(sessionId, to, messageKeyOrId, emoji, fromMe) {
    const socket = this.getSocket(sessionId);
    const jid = (await this.resolveDestinationJid(sessionId, to)) || formatJid(to);
    const detectedFromMe = typeof fromMe === 'boolean'
      ? fromMe
      : Boolean(this.sentMessageCache?.has(`${sessionId}:${messageKeyOrId}`) || this.sentMessageCache?.has(messageKeyOrId));
    const key = (typeof messageKeyOrId === 'object' && messageKeyOrId !== null)
      ? messageKeyOrId
      : { remoteJid: jid, id: messageKeyOrId, fromMe: detectedFromMe };

    const sanitizedKey = { ...key };
    if (sanitizedKey.remoteJid && sanitizedKey.remoteJid.includes('@lid') && jid.includes('@s.whatsapp.net')) {
      sanitizedKey.remoteJid = jid;
    }

    const sent = await socket.sendMessage(jid, {
      react: { text: emoji, key: sanitizedKey }
    });
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
      this.cacheSentMessage(sessionId, sent.key.id, sent.message);
    }
    return sent;
  }

  /**
   * Send Location
   */
  async sendLocationMessage(sessionId, to, degreesLatitude, degreesLongitude, name = '', address = '') {
    const socket = this.getSocket(sessionId);
    const jid = formatJid(to);
    const sent = await socket.sendMessage(jid, {
      location: { degreesLatitude, degreesLongitude, name, address }
    });
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
    }
    return sent;
  }

  /**
   * Send Poll
   */
  async sendPollMessage(sessionId, to, name, options = [], selectableCount = 1) {
    const socket = this.getSocket(sessionId);
    const jid = formatJid(to);
    const sent = await socket.sendMessage(jid, {
      poll: { name, values: options, selectableCount }
    });
    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
    }
    return sent;
  }

  /**
   * Post Photo/Image Banner to WhatsApp Status/Story (status@broadcast)
   * @param {string} sessionId
   * @param {string|Buffer} mediaInput - File path, URL, or Buffer
   * @param {string} [caption] - Optional text caption
   * @param {string[]} [targetContacts] - Optional explicit list of contact numbers/JIDs to distribute the status to
   * @returns {Promise<any>}
   */
  async postImageStatus(sessionId, mediaInput, caption = '', targetContacts = []) {
    const socket = this.getSocket(sessionId);
    const mediaSource = this.resolveMediaSource(mediaInput);
    if (!mediaSource) {
      throw new Error('Invalid image media source for status.');
    }

    // 1. Build targeted audience list ONLY if explicitly provided by caller
    let statusJidList = null;
    const isAllMode = !Array.isArray(targetContacts) || targetContacts.length === 0 || targetContacts.includes('all');
    if (!isAllMode) {
      const isSelfOnly = targetContacts.length === 1 && targetContacts[0] === 'self';
      const audienceSet = new Set();
      if (socket.user?.id) {
        const ownPhone = socket.user.id.split('@')[0].split(':')[0];
        if (/^\d{10,15}$/.test(ownPhone)) {
          audienceSet.add(`${ownPhone}@s.whatsapp.net`);
        }
      }
      if (!isSelfOnly) {
        targetContacts.forEach(c => {
          if (!c || c === 'self' || c === 'all') return;
          const cleanPhone = String(c).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
          if (/^\d{10,15}$/.test(cleanPhone)) {
            audienceSet.add(`${cleanPhone}@s.whatsapp.net`);
          }
        });
      }
      if (audienceSet.size > 0) {
        statusJidList = Array.from(audienceSet);
      }
    } else {
      // In WhatsApp Multi-Device, to broadcast status to all contacts, Baileys MUST have the recipient JIDs
      // to distribute the Signal SenderKey. If targetContacts was not passed, load all saved contacts for this session from DB!
      try {
        const contactRows = await query(
          "SELECT jid FROM contacts WHERE session_id = ? AND (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@c.us')",
          [sessionId]
        );
        if (contactRows && contactRows.length > 0) {
          const audienceSet = new Set();
          if (socket.user?.id) {
            const ownPhone = socket.user.id.split('@')[0].split(':')[0];
            if (/^\d{10,15}$/.test(ownPhone)) {
              audienceSet.add(`${ownPhone}@s.whatsapp.net`);
            }
          }
          contactRows.forEach(c => {
            if (c.jid && !c.jid.includes('@lid') && !c.jid.includes('@g.us')) {
              const cleanPhone = String(c.jid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
              if (/^\d{10,15}$/.test(cleanPhone)) {
                audienceSet.add(`${cleanPhone}@s.whatsapp.net`);
              }
            }
          });
          if (audienceSet.size > 0) {
            statusJidList = Array.from(audienceSet);
          }
        }
      } catch (e) {
        logger.warn(`[WhatsApp Status] Could not load saved contacts for session ${sessionId}: ${e.message}`);
      }
    }

    // 2. Build image payload with automatic sharp compression for faster upload
    let finalMedia = mediaSource;
    if (Buffer.isBuffer(mediaSource) && mediaSource.length > 300 * 1024) {
      try {
        const sharp = require('sharp');
        finalMedia = await sharp(mediaSource)
          .resize({ width: 1280, withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
      } catch (e) {
        finalMedia = mediaSource;
      }
    }

    const imagePayload = Buffer.isBuffer(finalMedia)
      ? { image: finalMedia }
      : (typeof finalMedia === 'object' && finalMedia.url ? { image: { url: finalMedia.url } } : { image: finalMedia });

    if (caption && String(caption).trim()) {
      imagePayload.caption = String(caption).trim();
    }

    // 3. Send message to status@broadcast
    // Enable device caching to prevent redundant USync lookups on repeated status posts
    const sendOptions = {
      broadcast: true,
      useUserDevicesCache: true
    };
    if (statusJidList && statusJidList.length > 0) {
      sendOptions.statusJidList = statusJidList;
    }

    const audienceCount = statusJidList ? statusJidList.length : 0;
    logger.info(`[WhatsApp Status] Posting image banner to status@broadcast for session ${sessionId} (${audienceCount > 0 ? `Targeted Audience: ${audienceCount} contacts` : 'All Saved Phonebook Contacts'})...`);

    // Dynamic timeout: for 3000+ contacts, USync lookups + Signal key generation takes 60-120 seconds.
    // Give at least 180 seconds up to 360 seconds for massive contact lists so it never aborts prematurely!
    const timeoutSeconds = Math.max(180, Math.ceil(audienceCount * 0.08) + 90);
    const sendPromise = socket.sendMessage('status@broadcast', imagePayload, sendOptions);
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`WhatsApp Status upload timed out after ${timeoutSeconds}s. Check WhatsApp connection.`)), timeoutSeconds * 1000)
    );
    const sent = await Promise.race([sendPromise, timeoutPromise]);

    if (sent?.key?.id) {
      this.markMessageAsProcessed(sessionId, sent.key.id);
      this.emitWebSocketEvent(sessionId, 'status_posted', {
        id: sent.key.id,
        sessionId,
        caption: caption || null,
        timestamp: Date.now()
      });
    }

    return sent;
  }

  /**
   * Safely disconnect active socket without destroying WhatsApp credentials folder
   */
  async disconnectSession(sessionId) {
    if (this.sessions.has(sessionId)) {
      const session = this.sessions.get(sessionId);
      if (session && session.socket) {
        try {
          session.socket.end(new Error('User account suspended or expired'));
        } catch (e) { }
      }
      this.sessions.delete(sessionId);
    }
    await this.updateSessionDbStatus(sessionId, 'DISCONNECTED');
  }

  /**
   * Disconnect & logout session
   */
  async logoutSession(sessionId) {
    if (this.sessions.has(sessionId)) {
      const session = this.sessions.get(sessionId);
      if (session.socket) {
        try {
          await session.socket.logout();
        } catch (e) { }
      }
      this.sessions.delete(sessionId);
    }
    const sessionDir = path.join(appConfig.paths.sessions, sessionId);
    if (fs.existsSync(sessionDir)) {
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
    await this.updateSessionDbStatus(sessionId, 'DISCONNECTED');
  }

  /**
   * Auto-heal / clear stale Signal session keys for a specific contact JID or LID
   * forces Baileys to request a fresh PreKey bundle from WhatsApp on next handshake
   */
  async clearContactSignalSession(sessionId, jid) {
    if (!sessionId || !jid) return;
    try {
      const sessionDir = path.join(appConfig.paths.sessions, sessionId);
      if (!fs.existsSync(sessionDir)) return;
      const cleanTarget = String(jid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
      if (!cleanTarget || cleanTarget.length < 5) return;

      const files = fs.readdirSync(sessionDir);
      let removedCount = 0;
      for (const f of files) {
        if (f.startsWith('session-') && f.includes(cleanTarget)) {
          try {
            fs.unlinkSync(path.join(sessionDir, f));
            removedCount++;
          } catch (e) { }
        }
      }
      if (removedCount > 0) {
        logger.info(`[Auto-Heal Session] Removed ${removedCount} stale Signal session files for ${jid} (${cleanTarget}) in session ${sessionId}`);
      }
    } catch (err) {
      logger.warn(`[clearContactSignalSession Error]: ${err.message}`);
    }
  }

  /**
   * Helper DB update
   */
  async updateSessionDbStatus(sessionId, status) {
    if (status === 'DISCONNECTED' || status === 'CONNECTING') {
      await query('UPDATE sessions SET status = ?, pairing_code = NULL WHERE session_id = ?', [status, sessionId]);
    } else {
      await query('UPDATE sessions SET status = ? WHERE session_id = ?', [status, sessionId]);
    }
  }

  /**
   * Process all pending Banglarbhumi customer requests after Admin successfully logs in via OTP
   */
  async processPendingBbQueue() {
    try {
      const queue = banglarbhumiService.getPendingQueue();
      if (!queue || queue.length === 0) return;

      logger.info(`[Banglarbhumi Queue] Processing ${queue.length} pending request(s) after citizen login...`);

      for (const item of queue) {
        try {
          const activeSessionId = this.sessions.has(item.sessionId) ? item.sessionId : (this.sessions.keys().next().value || item.sessionId);

          if (item.type === 'pdf') {
            let loc = item.loc;
            if (item.cmd) {
              try {
                const refreshed = await banglarbhumiService.parseQueryLocationAndDetails(item.cmd);
                if (refreshed) {
                  if (refreshed.loc) loc = refreshed.loc;
                  if (refreshed.qNum) item.qNum = refreshed.qNum;
                  if (refreshed.bataNum) item.bataNum = refreshed.bataNum;
                }
              } catch (_) {}
            }
            let record = null;
            if (item.isKhatian) {
              const kh = await banglarbhumiService.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, item.qNum, item.bataNum || '', true, loc);
              if (kh.success) {
                record = { type: 'khatian', data: kh, location: loc };
              } else if (!kh.sessionExpired) {
                banglarbhumiService.removePendingQueue(item.id);
              }
            } else {
              const pl = await banglarbhumiService.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, item.qNum, item.bataNum || '', true, loc);
              if (pl.success) {
                record = { type: 'plot', data: pl, location: loc };
              } else if (!pl.sessionExpired) {
                banglarbhumiService.removePendingQueue(item.id);
              }
            }

            if (record && record.data && record.location) {
              const jlText = record.location.jlNo ? ` (জে.এল. ${record.location.jlNo})` : '';
              const timeStr = banglarbhumiService.formatBengaliDateTime(record.data.savedAt || new Date());
              const statusBadge = `🔴 *লাইভ রেকর্ড* • সরাসরি সরকারি পোর্টাল থেকে সংগৃহীত\n🕒 সংগ্রহের সময়: *${timeStr}*`;

              if (record.type === 'plot') {
                if (!record.data.mapFeatures && record.data.dcode) {
                  try {
                    const mapResult = await banglarbhumiService.fetchPlotMap(
                      record.data.dcode,
                      record.data.bcode,
                      record.data.mcode,
                      record.data.plotNoOnly || record.data.plotNo,
                      record.data.bataNoOnly || '',
                      record.data.mapFlag || 'Y'
                    );
                    if (mapResult && mapResult.features && mapResult.features.length > 0) {
                      record.data.mapFeatures = mapResult.features;
                      record.data.mapTargetPlot = mapResult.mappedPtsr;
                      record.data.isParentMapFallback = Boolean(mapResult.isParentFallback);
                    }
                  } catch (_) {}
                }
                const pdfPath = banglarbhumiService.generatePlotPdf(record.data, record.location);
                if (pdfPath && fs.existsSync(pdfPath)) {
                  const cleanPlotFile = String(record.data.plotNo).replace(/[\/\\]/g, '_');
                  const caption = `📋 *বাংলার ভূমি - দাগের তথ্য স্লিপ*\n${statusBadge}\n\n📍 মৌজা: *${record.location.mouzaName}*${jlText}\n🏷️ দাগ নং: *${record.data.plotNo}* (${record.data.classification || ''})\n📐 মোট জমি: *${record.data.totalAreaAcre} একর (${record.data.totalAreaSatak} শতক)*\n👥 মোট অংশীদার: *${record.data.ownerCount || (record.data.owners ? record.data.owners.length : 0)} জন*\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
                  await this.sendMediaMessage(activeSessionId, item.primaryJid, 'document', pdfPath, caption, `Banglarbhumi_Dag_${cleanPlotFile}.pdf`);
                  banglarbhumiService.removePendingQueue(item.id);
                  logger.info(`[Banglarbhumi Queue] Successfully delivered pending Plot PDF to ${item.primaryJid}`);
                }
              } else {
                const pdfPath = banglarbhumiService.generateKhatianPdf(record.data, record.location);
                if (pdfPath && fs.existsSync(pdfPath)) {
                  const cleanKhFile = String(record.data.khatianNo).replace(/[\/\\]/g, '_');
                  const creationDateText = record.data.creationDate ? `\n🗓️ তৈরির তারিখ: *${record.data.creationDate}*` : '';
                  const caption = `📋 *বাংলার ভূমি - খতিয়ানের তথ্য (Parcha) স্লিপ*\n${statusBadge}\n\n📍 মৌজা: *${record.location.mouzaName}*${jlText}\n📜 খতিয়ান নং: *${record.data.khatianNo}*\n👤 রায়ত: *${record.data.ownerName}*\n📐 মোট জমি: *${record.data.totalLand}*\n🔢 মোট দাগ: *${record.data.plotCount || (record.data.plots ? record.data.plots.length : 0)} টি*${creationDateText}\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
                  await this.sendMediaMessage(activeSessionId, item.primaryJid, 'document', pdfPath, caption, `Banglarbhumi_Khatian_${cleanKhFile}.pdf`);
                  banglarbhumiService.removePendingQueue(item.id);
                  logger.info(`[Banglarbhumi Queue] Successfully delivered pending Khatian PDF to ${item.primaryJid}`);
                }
              }
            }
          } else if (item.type === 'signed_pdf') {
            const res = await banglarbhumiService.downloadSignedPdf(item.rawAppNo, { forceRefresh: true });
            if (res.success && res.status === 'SIGNED' && res.pdfPath && fs.existsSync(res.pdfPath)) {
              const d = res.data || {};
              const appNo = d.appli_no || item.rawAppNo;
              const urn = d.urn || item.rawAppNo;
              const docTitle = item.rawAppNo.startsWith('PI')
                ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ইনফরমেশন (Signed PI)'
                : (item.rawAppNo.startsWith('PLM') ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ম্যাপ (Signed PLM)' : 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত পর্চা (Signed RoR)');
              const applicant = d.applicant_name ? `👤 আবেদনকারী: *${d.applicant_name}*\n` : '';
              const loc = (d.dist_name || d.block_name || d.mouza_name)
                ? `📍 মৌজা: *${d.mouza_name || '-'}* | ব্লক: *${d.block_name || '-'}* | জেলা: *${d.dist_name || '-'}*\n`
                : '';
              const kh = d.khatian_no ? `📜 খতিয়ান নং: *${d.khatian_no}*\n` : ((d.kt_pt1 || d.kt_pt2) ? `📜 খতিয়ান/দাগ: *${d.kt_pt1 || '-'}/${d.kt_pt2 || '-'}*\n` : '');
              const dt = d.appli_date ? `🗓️ আবেদনের তারিখ: *${d.appli_date}*\n` : '';

              const caption = `📄 *বাংলার ভূমি - ${docTitle}*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: সফলভাবে প্রস্তুত ও স্বাক্ষরিত\n📋 আবেদন নম্বর: *${appNo}*\n🔖 URN: *${urn}*\n${applicant}${loc}${kh}${dt}\n🖨️ _অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF কপি সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
              await this.sendMediaMessage(activeSessionId, item.primaryJid, 'document', res.pdfPath, caption, `${item.rawAppNo}_Signed.pdf`);
              banglarbhumiService.removePendingQueue(item.id);
              logger.info(`[Banglarbhumi Queue] Successfully delivered pending Signed PDF to ${item.primaryJid}`);
            }
          }

          // Small 1.5s pace between deliveries
          await new Promise(r => setTimeout(r, 1500));
        } catch (itemErr) {
          logger.error(`[Banglarbhumi Queue Item Error]: ${itemErr.message}`);
        }
      }
    } catch (queueErr) {
      logger.error(`[Banglarbhumi Queue Fatal Error]: ${queueErr.message}`);
    }
  }

  /**
   * Gracefully close all active WhatsApp sockets and stop watchdog on server shutdown
   */
  async shutdown() {
    this.isShuttingDown = true;
    logger.info('Gracefully closing all active Baileys WhatsApp connections...');
    if (this.healthWatchdogInterval) {
      clearInterval(this.healthWatchdogInterval);
      this.healthWatchdogInterval = null;
    }
    for (const [sessionId, sessionData] of this.sessions.entries()) {
      if (sessionData.saveCreds) {
        try {
          await sessionData.saveCreds();
          logger.info(`Auth credentials flushed to disk for session: ${sessionId}`);
        } catch (e) { }
      }
      if (sessionData.socket) {
        try {
          sessionData.socket.end(new Error('Process shutting down gracefully'));
          logger.info(`Closed WhatsApp socket for session: ${sessionId}`);
        } catch (e) { }
      }
    }
    this.sessions.clear();
  }
}

module.exports = new BaileysService();
