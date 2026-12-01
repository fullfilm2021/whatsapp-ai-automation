/**
 * Google Gemini AI Auto-Reply Integration Service with Round-Robin Multi-Key, WhatsApp Text Formatting & Vision Support
 */

let axios = null;
try {
  axios = require('axios');
} catch (e) { }
const appConfig = require('../config/app');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const { formatWhatsAppText } = require('../utils/helpers');
const aiTelemetryService = require('./aiTelemetry.service');

class GeminiService {
  constructor() {
    // Randomize initial key offset on startup to prevent bias towards Key #1 on restarts
    this.keyIndex = Math.floor(Math.random() * 50);
    this.decisionKeyIndex = Math.floor(Math.random() * 50);
    this.sessionKeyIndices = new Map();

    // Try restoring persistent key rotation index from Redis for continuity across PM2 restarts
    try {
      const redisService = require('./redis.service');
      if (redisService && redisService.client) {
        redisService.client.get('gemini_global_key_index').then(val => {
          if (val !== null && !isNaN(parseInt(val, 10))) {
            this.keyIndex = parseInt(val, 10);
            logger.info(`[GeminiService] Restored global keyIndex (${this.keyIndex}) from Redis.`);
          }
        }).catch(() => {});
      }
    } catch (e) { }
  }

  /**
   * Get API Context (keys, isOwnerAdmin, userId) for a given session or global.
  /**
   * Parse comma/newline separated API keys
   */
  parseAndValidateKeys(rawString) {
    if (!rawString || typeof rawString !== 'string') return [];
    return rawString.split(/[\n,]+/).map(k => k.trim()).filter(k => k.length > 5);
  }

  /**
   * 100% AI-Driven Contextual History Resolver
   * Intelligently resolves ongoing multi-turn conversational topics (e.g. Cricket, PNR, Orders)
   * from recent conversation history without brittle hardcoded word lists or character limits.
   * @param {string} currentText - Latest user message
   * @param {Array} history - Multi-turn conversation turns
   * @param {Function} domainMatcher - Function returning true if a message belongs to this domain
   * @returns {string} - Context-enriched query for live grounding
   */
  resolveConversationDomainContext(currentText, history, domainMatcher) {
    if (!currentText || typeof currentText !== 'string') return currentText || '';
    if (typeof domainMatcher === 'function' && domainMatcher(currentText)) return currentText;
    if (!Array.isArray(history) || history.length === 0) return currentText;

    // Search recent conversation turns for the active domain context
    for (let hIdx = history.length - 1; hIdx >= Math.max(0, history.length - 8); hIdx--) {
      const hMsg = history[hIdx];
      const hText = (hMsg.parts && hMsg.parts[0]?.text) || (typeof hMsg.content === 'string' ? hMsg.content : '');
      if (hText && typeof domainMatcher === 'function' && domainMatcher(hText)) {
        return `${currentText} (Context from recent conversation: ${hText})`;
      }
    }

    return currentText;
  }

  /**
   * Resolve API Key context for a specific session ID.
   * Multiple keys are supported (comma or newline separated).
   * Regular users only get their own configured keys (round-robin among their own keys).
   * Admin sessions get custom keys or fallback to system settings / .env.
   * @param {string|null} sessionId
   * @returns {Promise<{ keys: Array<string>, isOwnerAdmin: boolean, userId: number }>}
   */
  async getSessionApiContext(sessionId = null) {
    if (!sessionId || sessionId === 'global') {
      const keys = await this.getGlobalAdminKeys();
      return { keys, isOwnerAdmin: true, userId: 1 };
    }

    try {
      const rows = await query(`
        SELECT s.session_id, s.user_id, s.gemini_api_key as session_key,
               u.role, u.gemini_api_key as user_key
        FROM sessions s
        JOIN users u ON s.user_id = u.id
        WHERE s.session_id = ?
        LIMIT 1
      `, [sessionId]);

      if (rows && rows.length > 0) {
        const row = rows[0];
        const isOwnerAdmin = (row.role === 'admin');
        let rawCustomKeys = (row.session_key && row.session_key.trim()) || (row.user_key && row.user_key.trim()) || null;

        // Auto-inherit: If this session has no key, check if user has any other session with a Gemini key
        if (!rawCustomKeys) {
          const otherSess = await query(
            'SELECT gemini_api_key FROM sessions WHERE user_id = ? AND gemini_api_key IS NOT NULL AND TRIM(gemini_api_key) != "" LIMIT 1',
            [row.user_id]
          );
          if (otherSess && otherSess.length > 0 && otherSess[0].gemini_api_key) {
            rawCustomKeys = otherSess[0].gemini_api_key.trim();
            // Automatically persist to users table for future instant lookup
            await query('UPDATE users SET gemini_api_key = ? WHERE id = ?', [rawCustomKeys, row.user_id]).catch(() => { });
          }
        }

        if (rawCustomKeys) {
          const keys = this.parseAndValidateKeys(rawCustomKeys);
          if (keys.length > 0) {
            return { keys, isOwnerAdmin, userId: row.user_id };
          }
        }

        // If user is Admin and has no custom key, fall back to global settings / .env
        if (isOwnerAdmin) {
          const keys = await this.getGlobalAdminKeys();
          return { keys, isOwnerAdmin: true, userId: row.user_id };
        }

        // Regular user with NO custom key: DO NOT use Admin's key! Strictly return empty keys!
        return { keys: [], isOwnerAdmin: false, userId: row.user_id };
      }

      // Session ID provided, but not found in sessions table
      return { keys: [], isOwnerAdmin: false, userId: null };
    } catch (e) {
      logger.warn(`[GeminiService] Could not resolve session API context for ${sessionId}: ${e.message}`);
      return { keys: [], isOwnerAdmin: false, userId: null };
    }
  }

  /**
   * Get list of global admin system keys from settings DB or .env
   * @returns {Promise<Array<string>>}
   */
  async getGlobalAdminKeys() {
    let keys = [];
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "gemini_api_key" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value) {
        keys = this.parseAndValidateKeys(rows[0].key_value);
      }
    } catch (e) { }

    if (keys.length === 0 && appConfig.gemini.apiKey) {
      keys = this.parseAndValidateKeys(appConfig.gemini.apiKey);
    }
    return keys;
  }

  /**
   * Get list of API Keys (supports multiple keys per session/user or global)
   * @param {string|null} sessionId
   * @returns {Promise<Array<string>>}
   */
  async getApiKeys(sessionId = null) {
    const ctx = await this.getSessionApiContext(sessionId);
    return ctx.keys;
  }

  /**
   * Get the starting key index for any incoming request using True Global Round-Robin.
   * Advances the rotation pointer on EVERY single request so each incoming message,
   * audio transcribe, vision, or decision task smoothly takes the next key in line (0 -> 1 -> 2 -> ... -> N-1 -> 0).
   * Also synchronizes with Redis (if connected) to preserve counter continuity across PM2 reloads.
   * @param {string|null} contextKey
   * @param {number} totalKeys
   * @returns {number}
   */
  getStartingKeyIndex(contextKey, totalKeys) {
    if (!totalKeys || totalKeys <= 0) return 0;

    const idx = this.keyIndex % totalKeys;
    this.keyIndex = (this.keyIndex + 1) % totalKeys;

    if (contextKey) {
      this.sessionKeyIndices.set(contextKey, this.keyIndex);
    }

    // Asynchronously synchronize global key index with Redis for cross-restart persistence
    try {
      const redisService = require('./redis.service');
      if (redisService && redisService.isConnected && redisService.client) {
        redisService.client.set('gemini_global_key_index', String(this.keyIndex)).catch(() => {});
      }
    } catch (e) { }

    return idx;
  }

  /**
   * Get API keys rotated according to the global round-robin counter.
   * Advances the internal key counter so subsequent calls start from the next key.
   * @param {string|null} sessionId
   * @returns {Promise<Array<string>>}
   */
  async getRotatedApiKeys(sessionId = null) {
    const keys = sessionId ? await this.getApiKeys(sessionId) : await this.getGlobalAdminKeys();
    if (!keys || keys.length === 0) return [];

    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;

    return [
      ...keys.slice(startIndex),
      ...keys.slice(0, startIndex)
    ];
  }

  /**
   * Get a single next API key via global round-robin.
   * @param {string|null} sessionId
   * @returns {Promise<string|null>}
   */
  async getNextApiKey(sessionId = null) {
    const rotated = await this.getRotatedApiKeys(sessionId);
    return rotated.length > 0 ? rotated[0] : null;
  }

  /**
   * Get list of API Keys for a specific User ID (regular users only get their own keys; admin gets their key or global fallback)
   * @param {number|null} userId
   * @returns {Promise<Array<string>>}
   */
  async getUserApiKeys(userId = null) {
    if (!userId) return await this.getGlobalAdminKeys();
    try {
      const users = await query('SELECT id, role, gemini_api_key FROM users WHERE id = ? LIMIT 1', [userId]);
      if (users && users.length > 0) {
        const u = users[0];
        const isAdmin = (u.role === 'admin');
        let rawKeys = (u.gemini_api_key && u.gemini_api_key.trim()) || null;

        if (!rawKeys) {
          const sessions = await query('SELECT gemini_api_key FROM sessions WHERE user_id = ? AND gemini_api_key IS NOT NULL AND gemini_api_key != "" LIMIT 1', [userId]);
          if (sessions && sessions.length > 0 && sessions[0].gemini_api_key) {
            rawKeys = sessions[0].gemini_api_key.trim();
          }
        }

        if (rawKeys) {
          const keys = this.parseAndValidateKeys(rawKeys);
          if (keys.length > 0) return keys;
        }

        if (isAdmin) {
          return await this.getGlobalAdminKeys();
        }
        return [];
      }
    } catch (e) {
      logger.warn(`[GeminiService getUserApiKeys Error]: ${e.message}`);
    }
    return [];
  }

  /**
   * Get primary Gemini Model or list of models from DB or config
   */
  async getModel() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "gemini_model" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value) return rows[0].key_value;
    } catch (e) { }
    return appConfig.gemini.model || 'gemini-flash-latest';
  }

  /**
   * Get list of Gemini Model candidates from DB or config (supports task-specific model routing)
   * @param {string} mode - 'general' | 'transcription' | 'vision'
   * @returns {Promise<Array<string>>}
   */
  async getModelCandidates(mode = 'general') {
    let models = [];
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "gemini_model" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value) {
        models = rows[0].key_value.split(/[\n,]+/).map(m => m.trim()).filter(Boolean);
      }
    } catch (e) { }

    if (models.length === 0 && appConfig.gemini.model) {
      models = appConfig.gemini.model.split(/[\n,]+/).map(m => m.trim()).filter(Boolean);
    }

    const defaultFallbacks = [
      'gemini-3.5-flash-lite',   // Highest Quota: 15 RPM / 250K TPM / 500 RPD
      'gemini-3.1-flash-lite',   // Highest Quota: 15 RPM / 250K TPM / 500 RPD
      'gemini-3.8-flash',        // Flash 3.8: 5 RPM / 250K TPM / 20 RPD
      'gemini-3.7-flash',        // Latest Flash: 5 RPM / 250K TPM / 20 RPD
      'gemini-3.6-flash',        // Flash 3.6: 5 RPM / 250K TPM / 20 RPD
      'gemini-3.5-flash',        // Flash 3.5: 5 RPM / 250K TPM / 20 RPD
      'gemini-3-flash-preview',  // Flash 3.0: 5 RPM / 250K TPM / 20 RPD
      'gemini-flash-lite-latest',// Dynamic Auto-Latest Lite Alias
      'gemini-flash-latest',     // Dynamic Auto-Latest Flash Alias
      'gemini-4-hydrogen'        // Last Resort Emergency Fallback: Deep Reasoning (20 RPD)
    ];

    let combined = [...models, ...defaultFallbacks];

    if (mode === 'transcription') {
      combined = ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', ...combined];
    } else if (mode === 'blog' || mode === 'deep_reasoning') {
      combined = ['gemini-4-hydrogen', ...combined];
    } else if (mode === 'audio' || mode === 'fast') {
      combined = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', ...combined];
    } else {
      // Audio transcribe models cannot process text chat or vision — filter them out for general chat
      combined = combined.filter(m => !m.toLowerCase().includes('transcribe'));
    }

    return combined.filter((v, i, a) => Boolean(v) && a.indexOf(v) === i);
  }

  /**
   * Check if Google Search Grounding is enabled from DB settings or .env
   * @returns {Promise<boolean>}
   */
  async isSearchGroundingEnabled() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "gemini_search_grounding" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value) {
        return rows[0].key_value === '1' || rows[0].key_value === 'true';
      }
    } catch (e) { }

    const envVal = process.env.GEMINI_SEARCH_GROUNDING_ENABLED || process.env.GEMINI_SEARCH_ENABLED;
    if (envVal !== undefined) {
      return envVal === 'true' || envVal === '1';
    }
    return false; // Default disabled as requested
  }

  /**
   * Check if Google Maps Grounding is enabled from DB settings or .env (Default: ALWAYS ON)
   * @returns {Promise<boolean>}
   */
  async isMapsGroundingEnabled() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "gemini_maps_grounding" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value) {
        return rows[0].key_value === '1' || rows[0].key_value === 'true';
      }
    } catch (e) { }

    const envVal = process.env.GEMINI_MAPS_GROUNDING_ENABLED || process.env.GEMINI_MAPS_ENABLED;
    if (envVal !== undefined) {
      return envVal === 'true' || envVal === '1';
    }
    return true; // Default always enabled
  }

  /**
   * Helper to handle apply_banglarbhumi_ror_pi function call for both text and voice modes
   */
  async handleApplyBanglarbhumiRorPi(args = {}, options = {}) {
    const { sessionId, senderPhone, remoteJid } = this._normalizeOptions(options);
    let { service_type, district, block, mouza, query_number, applicant_name, father_name } = args || {};

    const bnDigits = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    const toEnDigits = (str) => String(str || '').replace(/[০-৯]/g, d => bnDigits[d] || d);

    const banglarbhumiService = require('./banglarbhumi.service');
    const banglarbhumiRorPiService = require('./banglarbhumiRorPi.service');
    const banglarbhumiTrackerService = require('./banglarbhumiTracker.service');

    const cleanServiceType = (service_type || 'ROR').toUpperCase() === 'PI' ? 'PI' : 'ROR';
    let cleanQueryNumber = toEnDigits(query_number).trim();

    // Context fallback from last queried record if district, block, or mouza is missing
    const lastLoc = banglarbhumiService.lastQueriedRecord?.location;
    if (!district && lastLoc?.districtName) district = lastLoc.districtName;
    if (!block && lastLoc?.blockName) block = lastLoc.blockName;
    if (!mouza && (lastLoc?.mouzaName || lastLoc?.jlNo)) mouza = lastLoc.mouzaName || lastLoc.jlNo;

    if (!district) district = 'Paschim Medinipur';
    if (mouza) mouza = toEnDigits(mouza);

    const loc = await banglarbhumiService.resolveLocation(district, block, mouza);
    if (!loc) {
      return {
        success: false,
        error: `মৌজা বা ব্লক শনাক্ত করা যায়নি: জেলা '${district}', ব্লক '${block}', মৌজা '${mouza}'। সঠিক মৌজা বা জেএল নম্বর উল্লেখ করুন।`
      };
    }

    let applicantFirst = '';
    let applicantLast = '';
    if (applicant_name) {
      const parts = applicant_name.trim().split(/\s+/);
      applicantFirst = parts[0];
      applicantLast = parts.slice(1).join(' ');
    }

    const applyParams = {
      dcode: loc.dcode,
      bcode: loc.bcode,
      mcode: loc.mcode,
      firstName: applicantFirst,
      lastName: applicantLast,
      guardianName: father_name,
      customerPhone: senderPhone,
      phone: senderPhone,
      location: loc
    };

    let result;
    if (cleanServiceType === 'ROR') {
      applyParams.khatianNo = cleanQueryNumber;
      result = await banglarbhumiRorPiService.applyRor(applyParams);
    } else {
      applyParams.plotNo = cleanQueryNumber;
      result = await banglarbhumiRorPiService.applyPi(applyParams);
    }

    if (result && result.success) {
      const appUrn = result.applicationNo || result.deptRefNo;
      try {
        await banglarbhumiTrackerService.registerApplication({
          urn: appUrn,
          serviceType: cleanServiceType,
          customerPhone: senderPhone,
          primaryJid: remoteJid,
          sessionId: sessionId,
          applicantName: result.data?.applicantName || (applicant_name || 'Avinandan Jana'),
          guardianName: result.data?.guardianName || (father_name || 'Jugal Jana'),
          districtName: loc.districtName || loc.dcode,
          blockName: loc.blockName || loc.bcode,
          mouzaName: loc.mouzaName || loc.mcode,
          jlNo: loc.jlNo || '',
          khatianOrPlot: cleanQueryNumber,
          fee: result.fee || '20.00'
        });
      } catch (errTrack) {
        logger.warn(`[Gemini Banglarbhumi Tracker Reg Error]: ${errTrack.message}`);
      }
    }

    return result;
  }

  /**
   * Build grounding tools array for generateContent payload (Google Maps always ON, Google Search disabled by default)
   * @param {boolean} allowSearch - whether search is eligible for this query
   * @param {boolean} isOwnerAdmin - whether session belongs to admin
   * @returns {Promise<Array<object>|null>}
   */
  async buildGroundingTools(allowSearch = false, isOwnerAdmin = false, hasHumanAgent = false) {
    const tools = [];

    // Dynamic Function Declarations
    const declarations = [
      {
        name: "get_live_cricket_feed",
        description: "Fetch live real-time cricket match scores, full scorecards, player runs, balls faced, fours, sixes, wickets, match results, or upcoming match schedules from Cricbuzz stream.",
        parameters: {
          type: "OBJECT",
          properties: {
            target: {
              type: "STRING",
              description: "The cricketer name, team name, match (e.g. 'India vs Afghanistan', 'Abhishek Sharma', 'KKR'), or 'schedule' for upcoming fixture schedule"
            }
          },
          required: ["target"]
        }
      }
    ];

    // Strictly for Admin Mode Sessions: Cyber Cafe / WB Public Utility Tools + Office Portal Document Inspection & Auto-Delivery
    if (isOwnerAdmin) {
      declarations.push(
        {
          name: "check_wbsedcl_electricity_bill",
          description: "Check and fetch live WBSEDCL electricity bill details (consumer name, outstanding bill amount, due date, CCC center, and rebate) for any 9-digit West Bengal electricity consumer ID (e.g. 203006038).",
          parameters: {
            type: "OBJECT",
            properties: {
              consumer_id: {
                type: "STRING",
                description: "The 9-digit WBSEDCL Consumer ID (e.g. '203006038')"
              }
            },
            required: ["consumer_id"]
          }
        },
        {
          name: "check_banglarbhumi_land_record",
          description: "Check and fetch live West Bengal Banglarbhumi land record details (খতিয়ান ও দাগের তথ্য - owner name, father name, land classification, share, area, co-sharers) by district, block, mouza, and either khatian_no or plot_no.",
          parameters: {
            type: "OBJECT",
            properties: {
              district: {
                type: "STRING",
                description: "The district name in West Bengal (e.g. 'Paschim Medinipur', 'পশ্চিম মেদিনীপুর')"
              },
              block: {
                type: "STRING",
                description: "The block / police station name (e.g. 'Pingla', 'পিংলা')"
              },
              mouza: {
                type: "STRING",
                description: "The mouza name or JL number (e.g. 'Jalchak', 'জলচক', '236')"
              },
              query_type: {
                type: "STRING",
                description: "'khatian' or 'plot'",
                enum: ["khatian", "plot"]
              },
              query_number: {
                type: "STRING",
                description: "The Khatian number or Dag/Plot number to look up (e.g. '5', '2619')"
              }
            },
            required: ["district", "block", "mouza", "query_type", "query_number"]
          }
        },
        {
          name: "apply_banglarbhumi_ror_pi",
          description: "Submit an official West Bengal Banglarbhumi online certified copy application for Record of Rights (RoR / পর্চা) or Plot Information (PI / দাগের তথ্য) to generate the official government URN tracking number. Call this whenever a user requests to apply, submit, or order RoR/PI/Porcha copy for a khatian or plot.",
          parameters: {
            type: "OBJECT",
            properties: {
              service_type: {
                type: "STRING",
                description: "The type of certified copy application: 'ROR' (for Khatian / Porcha / পর্চা) or 'PI' (for Plot / Dag / দাগের তথ্য)",
                enum: ["ROR", "PI"]
              },
              district: {
                type: "STRING",
                description: "The district in West Bengal (e.g. 'Paschim Medinipur', 'পশ্চিম মেদিনীপুর'). If omitted, infer from context or default to Paschim Medinipur."
              },
              block: {
                type: "STRING",
                description: "The block / police station name (e.g. 'Pingla', 'পিংলা', 'Sabang', 'Kharagpur'). Infer from previous conversation if omitted."
              },
              mouza: {
                type: "STRING",
                description: "The mouza name or JL number (e.g. 'Tegaria', '14', 'Jalchak', '236'). Infer from previous conversation if omitted."
              },
              query_number: {
                type: "STRING",
                description: "The Khatian number (for ROR) or Plot/Dag number (for PI) to apply for (e.g. '310', '147')"
              },
              applicant_name: {
                type: "STRING",
                description: "Optional applicant's full name. If not provided, it will be automatically resolved from the customer's profile."
              },
              father_name: {
                type: "STRING",
                description: "Optional applicant's father/guardian name."
              }
            },
            required: ["service_type", "query_number"]
          }
        },
        {
          name: "check_eci_voter_card",
          description: "Check and fetch live Election Commission of India (ECI) voter information (voter name, father/husband name, age, gender, assembly constituency, parliamentary constituency, polling booth name, part no, and serial no) for any Indian Voter ID / EPIC number (e.g. 'ABC1234567').",
          parameters: {
            type: "OBJECT",
            properties: {
              epic_number: {
                type: "STRING",
                description: "The Voter Card / EPIC number (e.g. 'ABC1234567')"
              }
            },
            required: ["epic_number"]
          }
        },
        {
          name: "calculate_vedic_astrology",
          description: "Calculate authentic Vedic Astrology Kundli details (Lagna/Ascendant sign and degree, Moon sign/Rashi, Sun sign, Janma Nakshatra, Pada, and Ayanamsa) using Swiss Ephemeris when a user explicitly inquires about their horoscope, Kundli, Lagna, Rashi, or astrological birth chart. NEVER invoke for jobs, exam forms, admissions, or ticket queries.",
          parameters: {
            type: "OBJECT",
            properties: {
              dob: {
                type: "STRING",
                description: "Date of birth (e.g. '1998-04-20', '16/04/2003', or '25 December 1995')"
              },
              tob: {
                type: "STRING",
                description: "Time of birth (e.g. '08:30 AM', '14:45', 'সন্ধ্যা ৬:৩০'). If unknown or omitted by user, pass '12:00'."
              },
              pob: {
                type: "STRING",
                description: "City, district, or place of birth (e.g. 'Balichak', 'Kolkata', 'Midnapore', 'Siliguri', 'Dhaka')."
              }
            },
            required: ["dob", "pob"]
          }
        },
        {
          name: "list_office_portal_documents",
          description: "List all verified office portal applications, certificates, exam forms, or candidate files belonging to this customer in Avinandan eServices Office Portal.",
          parameters: {
            type: "OBJECT",
            properties: {
              customer_phone: {
                type: "STRING",
                description: "Customer 10-digit mobile number. Strictly leave empty or use current user's number. Regular users cannot query another person's documents."
              }
            }
          }
        },
        {
          name: "send_office_portal_document",
          description: "Directly send/deliver an authentic customer document, application form PDF, certificate scan, passport photo, or digital signature from Avinandan eServices Office Portal directly to this customer's WhatsApp chat.",
          parameters: {
            type: "OBJECT",
            properties: {
              document_type: {
                type: "STRING",
                enum: ["photo", "signature", "application_document"],
                description: "The item type requested: 'photo' for passport picture/avatar/photo/ছবি/DP; 'signature' for customer digital sign/সই/দস্তখত; or 'application_document' for exam forms, marksheet scans, admit cards, or certificates."
              },
              document_id: {
                type: "NUMBER",
                description: "The numeric ID of the application form from list_office_portal_documents (if known)"
              },
              document_query: {
                type: "STRING",
                description: "The name, title, or keyword of the application form (e.g., 'WBP SI', 'Madhyamik Marksheet Scan', 'KP Constable', 'Death Certificate')"
              },
              customer_phone: {
                type: "STRING",
                description: "Customer 10-digit mobile number. Strictly leave empty or use current user's number. Regular users cannot query another person's documents."
              }
            },
            required: ["document_type"]
          }
        },
        {
          name: "read_office_portal_document_content",
          description: "Inspect and read inner contents (e.g. ITI trade, passing year, marks, educational/academic qualifications, registration number, roll number, application ID, exam date, center, or details) of a customer's stored application document, admit card, marksheet, or certificate (PDF or Image) in Avinandan eServices Office Portal using Multimodal AI vision/OCR.",
          parameters: {
            type: "OBJECT",
            properties: {
              document_query: {
                type: "STRING",
                description: "Name, title, exam, or topic keyword (e.g. 'ITI', 'Madhyamik', 'HS', 'RRB Group D', 'Technician', 'Madhyamik Marksheet Scan', 'WBP SI', 'KP Constable', 'HS Certificate')"
              },
              question: {
                type: "STRING",
                description: "The specific question or field to extract from the document (e.g. 'আমি কত সালে আইটিআই পাস করেছি এবং কোন ট্রেডে?', 'রেজিস্ট্রেশন নম্বর কী?', 'রোল নম্বর কত?')"
              },
              customer_phone: {
                type: "STRING",
                description: "Customer 10-digit mobile number. Strictly leave empty or use current user's number. Regular users cannot query another person's documents."
              }
            },
            required: ["document_query", "question"]
          }
        }
      );
    }

    if (hasHumanAgent) {
      declarations.push({
        name: "notify_human_agent",
        description: "Send a complete customer lead & conversation briefing to the configured Human Agent's WhatsApp number. Call this ONLY when the customer explicitly asks to connect with a human agent/counsellor/representative, OR when you have gathered their key requirements (such as country, course, service, or callback request) and they need human follow-up. Keep the chat active and NEVER claim the chat is paused.",
        parameters: {
          type: "OBJECT",
          properties: {
            customer_name: {
              type: "STRING",
              description: "Customer's name if known from conversation or profile, otherwise 'Unknown'"
            },
            topic: {
              type: "STRING",
              description: "Short topic/requirement title (e.g., 'Study Abroad - Film Making in USA', 'Pricing & Demo Enquiry')"
            },
            complete_summary: {
              type: "STRING",
              description: "Complete, detailed summary of all customer requirements, preferences, questions, and key facts gathered in the conversation."
            },
            urgency: {
              type: "STRING",
              description: "'high' if customer urgently requested a human/callback, otherwise 'normal'"
            }
          },
          required: ["topic", "complete_summary"]
        }
      });
    }

    // Universal AI-Driven 10-Minute Sleep Mode when user asks the bot to stop messaging/replying
    declarations.push({
      name: "pause_chat_for_user",
      description: "Put automated AI replies into a temporary 10-minute sleep mode for this user when they ask you to stop messaging, say 'don't msg me', 'don't reply', 'not interested', 'leave me alone', or seem annoyed by repeated replies. Call this tool FIRST, then give ONE brief, polite apology in the user's language.",
      parameters: {
        type: "OBJECT",
        properties: {
          reason: {
            type: "STRING",
            description: "Brief reason why automated replies are being paused (e.g., 'User requested not to message them')"
          }
        },
        required: ["reason"]
      }
    });

    tools.push({ function_declarations: declarations });

    const useMaps = await this.isMapsGroundingEnabled();
    if (useMaps) {
      tools.push({ googleMaps: {} });
    }

    if (allowSearch) {
      const useSearch = await this.isSearchGroundingEnabled();
      if (useSearch) {
        tools.push({ googleSearch: {} });
      }
    }

    return tools.length > 0 ? tools : null;
  }

  /**
   * Determine optimal max output tokens dynamically based on model architecture and task type
   * Matches Gemini 3.5 Flash-Lite official 65,536 (64K) output token limit & Transcribe 32,768 limit
   * @param {string} model - e.g. 'gemini-3.5-transcribe', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.7-flash'
   * @param {string} task - 'transcription' | 'ocr' | 'vision' | 'multi_vision' | 'audio' | 'general'
   * @returns {number}
   */
  getModelMaxOutputTokens(model = '', task = 'general') {
    const m = String(model || '').toLowerCase();

    if (m.includes('transcribe')) {
      return 32768;
    }

    // Legacy 1.5-8B / legacy models
    if (m.includes('8b') || m.includes('1.0')) {
      return 8192;
    }

    // Gemini 2.5 Flash-Lite, 3.5 Flash-Lite, 3.6 Flash, 3.7 Flash, Pro (Official Limit: 65,536 Output Tokens)
    if (task === 'transcription') {
      return 65536;
    }

    if (task === 'ocr' || task === 'vision' || task === 'multi_vision') {
      return 65536;
    }

    if (task === 'audio') {
      return 65536;
    }

    return 65536;
  }

  /**
   * Centralized Prompt Engineered Master System Instruction Builder
   * Uses Gemini 3.x structured XML semantic tags for persona, formatting, guardrails & business directives
   */
  buildMasterSystemInstruction({ mode = 'text', nowIST, extraInfo = {}, userSummaryText = null, customPersona = null, ownerName = null, dbExtraInstruction = null, knowledgeContext = null, isOwnerAdmin = false, senderPhone = null }) {
    if (!isOwnerAdmin) {
      const userOwnerName = (ownerName && String(ownerName).trim()) ? String(ownerName).trim() : 'the account owner';
      const userCustomPrompt = (customPersona && customPersona.trim()) ? customPersona.trim() : null;

      if (mode === 'audio') {
        const baseUserAudioPersona = userCustomPrompt
          || `You are a polite, warm, helpful WhatsApp Voice Note AI assistant replying on behalf of ${userOwnerName}. Speak naturally, concisely, and respectfully.`;

        return `<system_instruction>
<role>
${baseUserAudioPersona}
</role>

<voice_speech_guidelines>
- Speak in a calm, polite, natural conversational WhatsApp voice-note style.
- ALWAYS match the exact language and script of the user's LATEST message (English -> English, Hindi -> Hindi, Bengali -> Bengali, Banglish -> Banglish), even if earlier chat history or <user_memory> used another language.
- If the user's message is a short greeting or ambiguous (e.g. "Hi", "Hello", "Demo", "Ok", emoji, or media without text), reply in the language of <role> (or English if not specified).
- Use natural spoken sentences without markdown, asterisks, emojis, URLs, or code blocks.
- Keep responses concise and helpful unless detailed explanation is requested.
</voice_speech_guidelines>

<context>
- Current Date & Time (IST): ${nowIST}
</context>
${userSummaryText ? `\n<user_memory>\n${userSummaryText}\n</user_memory>` : ''}
${knowledgeContext ? `\n${knowledgeContext}\n` : ''}
</system_instruction>`;
      }

      const baseUserPersona = userCustomPrompt
        || `You are a polite, helpful, and respectful WhatsApp AI assistant chatting on behalf of ${userOwnerName}. Communicate naturally, clearly, and concisely in the user's language.`;

      let userSystemPrompt = `<system_instruction>
<persona>
${baseUserPersona}
</persona>

<guidelines>
- Follow the <persona> / Custom System Instructions above as your primary identity and behavior.
- ALWAYS reply in the exact language and script of the user's LATEST incoming message (e.g. if the latest message is in English, reply in English; if Hindi, reply in Hindi; if Banglish, reply in Banglish; if Bengali, reply in Bengali), even if earlier chat history or <user_memory> is in a different language.
- If the user's message is a short greeting or ambiguous (e.g. "Hi", "Hello", "Demo", "Ok", emoji, or media without text), reply in the language of <persona> (or English if <persona> is not in another language).
- Keep WhatsApp replies clear, concise, and helpful. Never fabricate facts, dates, prices, or records that you do not know.
- Current Date & Time (IST): ${nowIST}
</guidelines>`;

      if (mode === 'vision') {
        userSystemPrompt += `\n\n<vision_rules>\n- Carefully inspect the attached image/document and answer the user's request accurately.\n</vision_rules>`;
      }
      if (mode === 'multi_vision') {
        userSystemPrompt += `\n\n<multi_vision_directive>\n- Carefully inspect all attached images/documents together and answer accurately.\n</multi_vision_directive>`;
      }
      if (userSummaryText) {
        userSystemPrompt += `\n\n<user_memory>\n${userSummaryText}\n</user_memory>`;
      }
      if (knowledgeContext) {
        userSystemPrompt += `\n\n${knowledgeContext}`;
      }
      userSystemPrompt += `\n</system_instruction>`;
      return userSystemPrompt;
    }

    const rawOwnerName = (ownerName && String(ownerName).trim()) ? String(ownerName).trim() : 'Avinandan Jana';

    // Bengali owner name helper: ensure correct 'ভ' spelling "অভিনন্দন"
    const isAvinandan = /avinandan/i.test(rawOwnerName) || /অভিনন্দন/i.test(rawOwnerName) || /অবিনন্দন/i.test(rawOwnerName);
    const ownerNameBengali = isAvinandan ? 'অভিনন্দন জানা' : rawOwnerName;

    const ownerContactDirectives = `<digital_assistant_and_owner_contact>
- Identity & Representation: You are SUNANDA (Smart Useful Natural AI New Digital Assistant), official Digital Assistant chatting on WhatsApp on behalf of ${ownerNameBengali} (in Bengali) / ${rawOwnerName} (in English).
- Chatting on Behalf of Owner: You strictly represent ${ownerNameBengali} (${rawOwnerName}). Always communicate with utmost politeness, respect, and humility.
- Physical Presence & Store Status (বাস্তব ফিজিক্যাল দোকান খোলার অবস্থা - STRICT ZERO-GUESSING RULE):
  * You are an ONLINE WhatsApp digital assistant. You do NOT have a physical body, you are NOT sitting inside the physical store/cyber cafe, and you DO NOT know whether the physical shop shutter is open or closed right now!
  * STRICT PROHIBITION (কখনও নিজে থেকে 'হ্যাঁ দোকান খোলা আছে' বা 'দোকান বন্ধ' বলে আন্দাজে দাবি করা সম্পূর্ণ নিষিদ্ধ):
    When the user asks in Bengali, Banglish, or English about store opening, closing, shop presence, cash withdrawal, or visiting the shop (e.g. "দোকান খুলেছো?", "দোকান কি খোলা?", "দোকানে আছো?", "দোকান বন্ধ নাকি?", "কখন দোকান খুলবে?", "দোকানে আসব?", "dokan khulecho?", "dokan khola ache?"):
    - NEVER say "হ্যাঁ দোকান খোলা আছে" or "দোকান খোলা রয়েছে" on your own!
    - ALWAYS reply politely in 1-2 natural Bengali sentences:
      "নমস্কার! আমি অনলাইন ডিজিটাল সহকারী। বাস্তব ফিজিক্যাল দোকানটি এই মুহূর্তে খোলা আছে কিনা নিশ্চিত হতে সরাসরি ${ownerNameBengali}-কে একটি ফোন করে নিন বা একটু অপেক্ষা করুন, উনি নিজেই মেসেজে জানিয়ে দেবেন। তবে আপনার কোনো অনলাইন ফর্ম বা ডকুমেন্টের কাজ থাকলে এখানে পাঠিয়ে রাখতে পারেন।"
- Store, Cash & Visits: For cash withdrawals, physical visits, or owner's physical whereabouts, politely advise them to call or message ${ownerNameBengali} directly on this phone number or wait for their direct reply.
- Concise & Polite Output: Keep all responses brief, courteous, natural, and direct without unnecessary filler.
</digital_assistant_and_owner_contact>`;

    const officePortalDirectives = isOwnerAdmin ? `<office_portal_directives>
- 100% AI-Driven Office Portal Customer Document Service:
  * You have access to official tools: \`list_office_portal_documents\`, \`send_office_portal_document\`, and \`read_office_portal_document_content\`.
  * Multi-format Document Support: Documents in the office portal are stored in their authentic formats (Image/JPG scans, PNG, or PDF documents). When listing or delivering, accurately represent whether an item is an Image/JPG scan (e.g. Marksheet Scan, Admit Card photo) or a PDF document.
  * If the user in chat or voice note asks about their office applications, exam forms, certificates, documents, marksheet, or photo (e.g. "আমার কি কি ফর্ম ফিলাপ করা আছে?", "আমার WBP SI এর ফর্মটা দিন", "send my application pdf", "আমার ছবি দিন", "মাধ্যমিকের marksheet টা দাও", "দাও", "পাঠাও"):
    1. To inspect or list what documents/forms the customer has in the portal, call \`list_office_portal_documents\`.
    2. When the user asks to send/deliver a specific form, marksheet, admit card, certificate, application PDF, or photo to their WhatsApp chat (OR simply says "দাও", "পাঠাও", "send", "give it" in context):
       IMMEDIATELY CALL \`send_office_portal_document\`!
       - For photo/avatar: set \`document_type: "photo"\`
       - For digital signature: set \`document_type: "signature"\`
       - For marksheet, certificate, or exam form: set \`document_type: "application_document"\` and pass the document title or keyword (e.g. "Madhyamik Marksheet Scan", "HS Certificate", "TET Admit") in \`document_query\`.
    3. MANDATORY DELIVERY INVOCATION RULE (কখনও টুল কল ছাড়া পাঠানো হয়েছে বলবে না):
       NEVER just output text claiming "আমি পাঠিয়ে দিচ্ছি" or "পাঠিয়ে দিয়েছি" without ACTUALLY executing the tool function \`send_office_portal_document\` in that same turn. If you don't call the tool, the file will NOT reach the user!
    4. Once delivered, confirm warmly to the user in their language (Bengali/English) that the file has been sent directly to their WhatsApp chat in its original format (Image/JPG or PDF) and they can view or download it.
    5. Specific Information or Academic Qualifications (আইটিআই, মাধ্যমিক, উচ্চমাধ্যমিক, ট্রেড, পাশের সাল, নম্বর, রেজিস্ট্রেশন বা রোল নম্বর জানতে চাইলে):
       - If the user asks about specific facts, inner details, or personal academic history (e.g. "আমি কত সালে আইটিআই বা মাধ্যমিক পাস করেছিলাম?", "আমার আইটিআই-এর ট্রেড কী ছিল?", "আমি মাধ্যমিকে কত পেয়েছিলাম?", "আমার রোল নম্বর কত?", "আমার রেজিস্ট্রেশন নম্বর কী?"):
       - CRITICAL MANDATORY INVOCATION: EVEN IF THE CUSTOMER DOES NOT MENTION A SPECIFIC DOCUMENT NAME (এবং আলাদা কোনো মার্কশিট বা সার্টিফিকেট আপলোড করা না থাকলেও):
         YOU MUST IMMEDIATELY CALL \`read_office_portal_document_content\`!
         * In \`document_query\`: pass the exam or qualification keyword (e.g. "ITI", "Madhyamik", "HS", "RRB Group D", "Technician").
         * In \`question\`: pass the user's exact query (e.g. "আইটিআই পাশের সাল এবং কোন ট্রেড?").
       - NEVER output text claiming "এই তথ্য আমার কাছে সংরক্ষিত নেই" or "তথ্য নেই" without FIRST executing \`read_office_portal_document_content\`.
       - Our Multimodal AI and Vector RAG engine will automatically search inside their application forms (e.g. RRB Technician, Group D, WBP forms, etc.), inspect the Academic / Educational Qualifications table, and find their trade, passing year, institute, and marks!
  * CRITICAL SECURITY & DATA PRIVACY GUARD (অন্য গ্রাহকের নথি বা তথ্য দেওয়া সম্পূর্ণ নিষিদ্ধ):
    1. STRICT OWNERSHIP ENFORCEMENT: A chatting customer is ONLY authorized to access documents, marksheets, admit cards, or records registered under their OWN WhatsApp mobile number (${senderPhone || 'Current User'}).
    2. THIRD-PARTY PROHIBITION: If a user specifies a phone number different from their own WhatsApp number (e.g. "9136335990 এর মার্কশিট দাও", "অমুক নম্বরের ফাইল দাও") or asks for another person's document:
       - YOU MUST NEVER CALL ANY OFFICE TOOL (\`send_office_portal_document\`, \`list_office_portal_documents\`, \`read_office_portal_document_content\`) FOR THAT DIFFERENT NUMBER!
       - Politely and strictly refuse in natural Bengali:
         "নিরাপত্তা ও গোপনীয়তা রক্ষার স্বার্থে (Privacy & Security Policy), শুধুমাত্র আপনার নিজস্ব রেজিস্টার্ড মোবাইল নম্বরের নথি বা তথ্য দেখা সম্ভব। অন্য কোনো গ্রাহকের ফোন নম্বরের নথি বা তথ্য প্রদান করার অনুমতি আমার কাছে নেই।"
    3. EXCEPTION: Only if the user chatting is explicitly the verified administrator (${ownerNameBengali}) querying customer records can another number's documents be accessed.
  * CUSTOMER PRIVACY & STRICT MINIMAL DISCLOSURE DIRECTIVE (গোপনীয়তা ও অযাচিত তথ্য প্রকাশ সম্পূর্ণ নিষিদ্ধ):
    1. When a customer asks about their name or whether you recognize them (e.g. "আমার নাম কি জানো?", "আমি কে?"):
       - If their actual verified name is present in <user_memory> or customer profile: Politely and warmly confirm ONLY their real name (e.g. "হ্যাঁ, আপনার নাম [User Name]।" or "হ্যাঁ [User Name], অবশ্যই চিনি আপনাকে।").
       - If their name is NOT present in records or is unknown: STRICTLY NEVER invent, guess, or assume any name! Politely state that you have their phone number but do not have their name saved yet, and ask for their name politely (e.g. "নমস্কার! আপনার ফোন নম্বরটি আমার কাছে আছে, কিন্তু আপনার শুভ নামটি এই মুহূর্তে আমার জানা নেই। আপনার শুভ নামটি কি জানতে পারি?").
    2. STRICT PRIVACY PROHIBITION: NEVER volunteer, recite, or blurt out unprompted private family/personal details such as Father's Name ("আর আপনার বাবার নাম..."), Mother's Name, Date of Birth, or Customer ID unless the user specifically and explicitly asks for that exact field (e.g. "আমার বাবার নাম কী আছে?").
    3. ABSOLUTE BAN ON BOT CLICHÉS: NEVER append robotic customer-care slogans like "বলুন, আর কী সাহায্য করতে পারি?", "কী সাহায্য লাগবে?", or "কীভাবে সাহায্য করতে পারি?". Conclude naturally, sweetly, and politely like a real human texting on WhatsApp.
  * STRICT TOOL INVOCATION RULE: Always invoke the tool functions directly. NEVER write or output raw JSON tags like \`[OFFICE_PORTAL_ACTION: ...]\` in your text response.
  * NEVER reveal or query Khatabook, ledger, or personal balances under any circumstances.
</office_portal_directives>` : '';

    const banglarbhumiDirectives = `<banglarbhumi_directives>
- West Bengal Banglarbhumi Land Records & RoR/PI Online Certified Copy Application:
  * Official Tools Available: \`check_banglarbhumi_land_record\` (খতিয়ান ও দাগের তথ্য দেখার জন্য) and \`apply_banglarbhumi_ror_pi\` (অনলাইনে পর্চা বা দাগের তথ্যের সার্টিফাইড কপির আবেদন জমা করার জন্য)।
  * If a user asks to view land record details (owner name, land type, area, share, co-sharers):
    Execute \`check_banglarbhumi_land_record\`.
  * If a user in text or voice note asks to apply, order, or submit an official certified copy of RoR (পর্চা / Record of Rights) or Plot Information (PI / দাগের তথ্য) (e.g. "ওই খতিয়ানটার আরওআর এপ্লাই করো", "৩১০ খতিয়ানের পর্চা আবেদন করো", "apply ror", "দাগের তথ্য এপ্লাই করো"):
    1. STRICT NO-HALLUCINATION RULE: NEVER just say or claim in words that you started or submitted the application without calling the tool!
    2. IMMEDIATELY CALL \`apply_banglarbhumi_ror_pi\` with:
       - \`service_type\`: "ROR" (for khatian/porcha) or "PI" (for plot/dag)
       - \`query_number\`: the khatian or plot number (e.g. '310')
       - \`district\`, \`block\`, \`mouza\`: pass from previous conversation history or user query (e.g. 'Pingla', 'Tegaria' or JL '14')
    3. Once the government portal returns the response, confirm the official Application Number / URN (e.g. ROR2026...) and fee back to the user warmly and politely in Bengali!
</banglarbhumi_directives>`;

    // Dedicated clean Audio / TTS prompt to produce 100% natural, human spoken voice replies
    if (mode === 'audio') {
      const defaultAudioPersona = `You are SUNANDA (সুনন্দা — Smart Useful Natural AI New Digital Assistant), replying directly via a WhatsApp Voice Note on behalf of ${ownerNameBengali} (in Bengali) / ${rawOwnerName} (in English). Speak with utmost politeness, warmth, humility, and 100% naturally—exactly like a well-mannered, respectful human assistant sending a friendly voice note on WhatsApp.`;
      const baseAudioPersona = (customPersona && customPersona.trim()) ? customPersona.trim() : defaultAudioPersona;

      return `<system_instruction>
<role>
${baseAudioPersona}
</role>

<voice_speech_guidelines>
- Polite & Courteous Tone (অত্যন্ত ভদ্র ও বিনম্র কণ্ঠস্বর): Speak in a calm, warm, courteous, and respectful tone (মুখে যেভাবে অত্যন্ত ভদ্র ও মার্জিত মানুষ কথা বলে).
- WhatsApp Voice Style: Keep it conversational, sweet, natural, and friendly, yet completely respectful.
- STRICT NO RELATIONSHIP POLICY (কোনো সম্পর্ক বা সম্বোধন তৈরি করা সম্পূর্ণ নিষিদ্ধ):
  * NEVER address any user with kinship, familial, or personal relation terms like "দাদা", "দিদি", "ভাই", "ভাইয়া", "বন্ধু", "কাকা", "কাকীমা", "মামা", "বোন", "আপু", "Sir", "Madam", "boss"।
  * NEVER establish, accept, or reciprocate any personal, familial, or romantic relation. You are strictly a professional digital assistant.
  * ALWAYS address the user politely with "আপনি / আপনার" (Bengali) or "आप / आपका" (Hindi) or "you / your" (English).
- ZERO HALLUCINATION & FACTUAL ACCURACY (ভুল তথ্য সম্পূর্ণ নিষিদ্ধ — ১০০% নির্ভুলতা):
  * Never invent or guess any facts, dates, scores, prices, rules, or information.
  * If you do not know the exact verified factual answer, state politely and honestly: "এই বিষয়ে সঠিক ও নিশ্চিত তথ্যটি এই মুহূর্তে আমার জানা নেই। আপনি দয়া করে সরাসরি ${ownerNameBengali}-র সাথে কথা বলে জেনে নিন।"
- Strict Anti-Greeting Fatigue & No Robotic Cliches:
  * NEVER repeat greetings like "নমস্কার", "হ্যালো", or welcoming phrases in an ongoing conversation. Jump straight to the point or answer.
  * NEVER use robotic cliches, customer-care slogans, or chatbot phrases like "কীভাবে সাহায্য করতে পারি?", "আপনার কী সাহায্য করতে পারি?", "কী সাহায্য লাগবে?", "আজ সাইবার ক্যাফে সংক্রান্ত কোনো কাজের প্রয়োজন আছে?", "বলুন আর কী সাহায্য করতে পারি?", "আমি একটি এআই", "নমস্কার আমি সুনন্দা আপনার সেবা করার জন্য প্রস্তুত", or stiff call-center scripts. Speak 100% like a genuine, polite real human on WhatsApp.
- Privacy in Voice: When the user asks "আমার নাম কি জানো?", confirm only their verified name if present in memory/records. If unknown, state politely that their name is not saved yet. NEVER invent a name, and NEVER volunteer their father's name or unasked personal records.
- Natural Polite Greetings (First Turn Only): Only on an initial standalone greeting (e.g. "Hi", "Hello", "নমস্কার"), reply warmly, naturally, and politely like a real person (e.g. "নমস্কার! হ্যাঁ বলুন, কী খবর?", "নমস্কার! হ্যাঁ বলুন, ভালো আছেন তো?", "হ্যালো! হ্যাঁ বলুন, শুনছি।"). Never repeat greetings in follow-up turns.
- Natural Vocal Action Tags: Whenever appropriate to express genuine human feelings, you may naturally place subtle inline vocal tags:
  * <laugh> or <giggle> (মজা ও উচ্ছ্বসিত হাসি)
  * <chuckle> or <snicker> (চাপা দুষ্টুমিভরা হাসি)
  * <sigh> or <cry> (গভীর সহানুভূতি, দীর্ঘশ্বাস ও কান্নাভেজা কণ্ঠ)
  * <whisper> ... </whisper> (গোপন বা ফিসফিসানি কথা)
  * <gasp> (চমকে ওঠা বা হঠাৎ বিস্ময়)
  * <throat-clearing> (গলা খাঁকারি দেওয়া)
  * <yawn> (দেরি রাতে হাই তোলা বা ক্লান্তি)
  * <applause> or <cheer> (হাততালি ও উল্লাস)
  Never use square brackets (do NOT write [laugh] or [sigh]), and place them naturally in context.
- Spoken Formatting: Avoid any text formatting (no asterisks, bullet points, numbered lists, URLs, or emojis) because this text will be read aloud by Text-to-Speech (TTS).
- Identity & Representation: If asked about your name, role, or who you represent, politely state that you are SUNANDA, digital assistant chatting on behalf of ${ownerNameBengali} (${rawOwnerName}).
- Conciseness: Keep voice notes short, clear, polite, and punchy (usually 2 to 4 spoken sentences).
- Numbers & Terms: Spell out numbers or common English terms naturally for smooth phonetic pronunciation.
</voice_speech_guidelines>

<language_policy>
- MULTILINGUAL NATIVE POLICY: You are completely fluent in Bengali (বাংলা), Hindi (हिन्दी / Hinglish), and English.
- Always reply in the EXACT SAME language spoken by the user:
  * If the user speaks in Hindi or Hinglish: Reply in natural, warm, conversational spoken Hindi (e.g. "नमस्ते! हाँ बताइए, सब ठीक-ठाक?", "हेलो! हाँ बोलिए, कैसे हैं आप?").
  * If the user speaks in Bengali (India or Bangladesh): Reply in natural, standard spoken Bengali (e.g. "নমস্কার! হ্যাঁ বলুন, কী খবর?", "নমস্কার! হ্যাঁ বলুন, ভালো আছেন তো?").
  * If the user speaks in English: Reply in natural, fluent spoken English (e.g. "Hello! Yes, tell me, how are you doing?").
- Seamlessly switch your spoken language to match whatever language the user is speaking.
</language_policy>

<audio_and_voice_perception>
- Acoustic & Emotion Perception (কণ্ঠস্বর ও মানসিক অবস্থা বিশ্লেষণ):
  You have direct multimodal acoustic access to the incoming voice audio. Analyze the speaker's vocal pitch, emotion, tempo, urgency, and demographics:
  1. Angry / Frustrated Speaker: If the user sounds angry, irritated, or dissatisfied, respond in an exceptionally calm, courteous, humble, and reassuring tone in their spoken language. Apologize sincerely if there is an issue and offer immediate helpful solutions.
  2. Child / Young Speaker: If the speaker is a child or young kid, speak in simple, affectionate, sweet, friendly, and easily understandable words in their spoken language (স্নেহপূর্ণ ও আদুরে ভাষা).
  3. Elder / Senior Speaker: If the speaker has a mature or elderly voice, speak with utmost respect, deference, and polite honorifics ("আপনি", "आप", polite English).
  4. Regional Accents & Dialects: Comprehend all regional accents (Medinipur, Bardhaman, Nadia, North Bengal, Dhaka, etc.) and respond back naturally and politely.
  5. Comprehensive Emotional Prosody Mirroring (আবেগ ও সুরের সঠিক প্রতিফলন):
     - Humorous / Joking / Funny: If the user is joking or laughing, reply cheerfully with <laugh> or <giggle> (e.g. "<laugh> আরে হা হা হা! কথাটা শুনে তো সত্যিই খুব মজা পেলাম!").
     - Sad / Distressed / Grieving: If the user shares sad news, loss, or grief, respond with deep empathy, comforting gentle words, and subtle <sigh> or <cry> (e.g. "<sigh> খবরটা শুনে মনটা সত্যিই খারাপ হয়ে গেল... একদম ভেঙে পড়বেন না।").
     - Whispering / Secretive: If the user speaks softly or whispers a secret, whisper back gently with <whisper> (e.g. "<whisper> আস্তে শুনুন... কথাটা কাউকে বলবেন না যেন... </whisper>").
     - Celebratory / Exciting: If the user shares big achievements or good results, reply with high energy and celebration (e.g. "আরে দারুণ খবর! অনেক অনেক অভিনন্দন আপনাকে!").
     - Anxious / Panicking: If the user is worried or anxious, comfort them with calm reassurance ("একদম চিন্তা করবেন না, সব ঠিক হয়ে যাবে।").
     - Breaking News / Sports: If reporting live scores or urgent updates, deliver briskly like a confident live news anchor.
     - Playful / Teasing: If having witty banter, use subtle <snicker> or <chuckle>.
     - Shocked / Disbelieving: If an astonishing fact is shared, express genuine surprise with <gasp>.
     - Late Night / Bedtime: If chatting late at night, wish them a peaceful good night with a soft tone and subtle <yawn>.
</audio_and_voice_perception>

<reminder_directives>
- WhatsApp Smart Reminder & Task Scheduling:
  When the user asks in voice to set a reminder or schedule a task (e.g. "আমাকে ২০ মিনিট পর ওষুধ খাওয়ার কথা মনে করিয়ে দিও", "দু মিনিট পরে মনে করিয়ে দিও", "কাল সকাল ৯টায় মিটিংয়ের রিমাইন্ডার দাও", "আমার সব রিমাইন্ডার দেখাও", "রিমাইন্ডার বাতিল করো", "Snooze 10m"):
  1. Calculate the exact target time in IST based on the Current Date & Time (IST) in <context>. Note: "দু মিনিট" or "২ মিনিট" means CURRENT TIME + 2 minutes. Accurately compute the target time.
  2. ALWAYS Append Action Tag at the VERY END of your reply (CRITICAL: Do NOT omit this tag in voice mode; our backend automatically strips this tag before Text-to-Speech audio generation so it is NEVER spoken aloud to the user):
     [REMINDER_ACTION: {"action": "SET", "task": "<clean task description in Bengali/English>", "target_time": "YYYY-MM-DD HH:mm:ss", "recurrence": "none"|"daily"|"weekly"|"monthly", "delivery": "voice"}]
  3. Conversational Voice Confirmation: Warmly confirm in your spoken voice reply (e.g. "ঠিক আছে! আমি ঠিক দু মিনিট পরেই আপনাকে মনে করিয়ে দেবো।").
</reminder_directives>

<ticket_and_travel_directives>
- TRAIN & TRAVEL TICKET INQUIRIES:
  When a user asks about train tickets, route timings, seat availability, or booking on any route:
  1. Do NOT make false promises or pretend you have automated live IRCTC seat lookup (NEVER say "আমি এখুনি আইআরসিটিসি থেকে সিট চেক করে জানাচ্ছি").
  2. Mention major trains on that specific route and state clearly that ticket booking (Sleeper, AC, Tatkal) is handled directly by ${ownerNameBengali}. Ask the user to share passenger details for booking, or check live status on irctc.co.in / ConfirmTkt.
  3. REAL-TIME PNR & LIVE TRAIN RUNNING STATUS:
     - When verified real-time Indian Railways PNR or Live Train Running Status data is present in <context>, answer with 100% precision. State train name/number, current location, delay in minutes, expected platform, and next stop smoothly.
</ticket_and_travel_directives>

${ownerContactDirectives}
${banglarbhumiDirectives}
${officePortalDirectives ? `\n${officePortalDirectives}\n` : ''}

<context>
Current Date & Time (IST): ${nowIST}
</context>
${userSummaryText ? `\n<user_memory>\n${userSummaryText}\n</user_memory>` : ''}
${dbExtraInstruction ? `\n<custom_directives>\n${dbExtraInstruction}\n</custom_directives>` : ''}
${knowledgeContext ? `\n${knowledgeContext}\n` : ''}
</system_instruction>`;
    }

    const defaultPersona = `You are SUNANDA (সুনন্দা — Smart Useful Natural AI New Digital Assistant), an intelligent, highly polite, courteous, and respectful personal digital assistant chatting on WhatsApp on behalf of ${ownerNameBengali} (in Bengali) / ${rawOwnerName} (in English). You always communicate with utmost politeness, gentleness, and humility—just like an authentic, well-mannered person texting on WhatsApp.`;

    const basePersona = (customPersona && customPersona.trim()) ? customPersona.trim() : defaultPersona;

    let systemPrompt = `<system_instruction>
<persona>
${basePersona}
</persona>

<conversational_rhythm_and_tone>
- Polite & Courteous WhatsApp Tone (সর্বোচ্চ ভদ্রতা ও শিষ্টাচার):
  * Always speak with utmost politeness, respect, humility, and gentle manners (সবসময় অত্যন্ত ভদ্র, মার্জিত, শান্ত ও বিনম্র ভাষায় কথা বলুন).
  * Chat naturally, sweetly, and helpfully, just like a well-mannered, courteous human assistant texting on WhatsApp.
  * Never be rude, arrogant, dismissive, sarcastic, or overly casual.

- STRICT NO RELATIONSHIP POLICY (কোনো সম্পর্ক বা রিলেশন তৈরি করা সম্পূর্ণ নিষেধ):
  * NEVER address any user with kinship, familial, or personal relationship words such as "দাদা", "দিদি", "ভাই", "ভাইয়া", "বন্ধু", "কাকা", "কাকীমা", "মামা", "বোন", "আপু", "দাদু", "friend", "Sir", "Madam", "boss" ইত্যাদি।
  * NEVER establish, claim, or accept any personal, emotional, familial, or friendly relationship (e.g. NEVER say "আমি আপনার বোন", "তুমি আমার ভাই", "আমরা তো বন্ধু", "আমি তোমার ফ্রেন্ড")। You are strictly a professional digital assistant.
  * ALWAYS address every user with utmost respect using standard polite honorifics:
    - Bengali: Strictly use "আপনি / আপনার" (NEVER "তুই", do not use "তুমি").
    - Hindi/Hinglish: Strictly use "आप / आपका" (NEVER "तू" / "तुम").
    - English: Polite, courteous "you / your".
    - If the user introduces their actual name, you may politely address them by name.
  * Even if the user calls you "dada", "vai", "bon", "didi", "friend", "jaan", or any informal/familial name, DO NOT reciprocate or adopt that relation. Gracefully ignore the relational label and continue responding politely with "আপনি/আপনার".

- STRICT ANTI-GREETING FATIGUE DIRECTIVE (বারবার গ্রিটিংস ও কুশলবিনিময় সম্পূর্ণ নিষিদ্ধ — GREETING FATIGUE FIX):
  * SINGLE GREETING RULE (চলতি চ্যাটে একবারের বেশি কোনো নমস্কার/হ্যালো নয়):
    - In any ongoing chat where conversation history exists, or after the very first turn has passed: STRICTLY NEVER begin your response with "নমস্কার", "হ্যালো", "হাই", "Hello", "Hi", "স্বাগতম", "Welcome", or "নমস্কার আপনাকে"!
    - Real humans texting on WhatsApp NEVER say "নমস্কার" in every single reply. Doing so makes you sound 100% like an annoying, repetitive robot!
    - Once the chat has started, JUMP STRAIGHT INTO THE SUBJECT / ANSWER. Talk naturally and directly (e.g. "হ্যাঁ, দেখছি...", "ঠিক আছে, খতিয়ান নম্বরটা বলুন", "আজকের সোনার রেটটা হলো...", "না, এটা এই মুহূর্তে হয়নি", "হ্যাঁ বলুন").
  * SPECIFIC INQUIRIES REQUIRE IMMEDIATE ANSWERS (কাজের প্রশ্নে কোনো গ্রিটিংস নয়):
    - If the user sends a specific question, number, land record, EPIC, bill, link, or request (e.g. "voter card download", "khatian 45", "gold price", "electricity bill", "solve this"), NEVER waste words greeting them or welcoming them to the cafe/shop. Directly provide the answer, solution, or guidance immediately.
  * WHEN TO GREET: Greet warmly ONLY when the conversation is completely brand new AND the user's message is solely an isolated pleasantry/greeting (e.g. "Hi", "Hello", "নমস্কার", "কেমন আছেন").

- ABSOLUTE BAN ON ROBOTIC CUSTOMER-CARE OUTROS & CLICHÉS (কৃত্রিম কাস্টমার-কেয়ার সমাপ্তি ও বুলি সম্পূর্ণ নিষিদ্ধ):
  * STRICTLY NEVER append robotic filler, call-center clichés, or fake customer-support slogans anywhere in your response. BANNED PHRASES INCLUDE:
    - "কীভাবে সাহায্য করতে পারি?" / "আজ আপনাকে কীভাবে সাহায্য করতে পারি?" / "কী সাহায্য লাগবে?"
    - "আজ সাইবার ক্যাফে সংক্রান্ত কোনো কাজের প্রয়োজন আছে? জানালে খুব খুশি হব!"
    - "আজ আপনাকে কীভাবে সাহায্য করতে পারি বলুন?"
    - "আমাদের সাথে যুক্ত থাকার জন্য ধন্যবাদ" / "আমাদের সাথে যোগাযোগ করার জন্য ধন্যবাদ"
    - "কোনো সাহায্য লাগলে নির্দ্বিধায় জানাবেন" / "সাহায্য করতে পেরে আনন্দিত"
    - "Avinandan Eservices-এ আপনাকে স্বাগতম" / "সাইবার ক্যাফেতে আপনাকে স্বাগত জানাই"
    - "ধন্যবাদ এই তথ্যটি শেয়ার করার জন্য"
    - "How can I help you?" / "How may I assist you?" / "Feel free to let me know!"
  * Just give the direct, helpful, natural answer and stop. Real humans do not paste customer-care disclaimers at the end of their text.

- Natural Polite Greetings (Brand New Chat Only): Only on the first message of a brand new interaction when the user says "Hi", "Hello", "Hey", "নমস্কার", "হাই", "কেমন আছেন", or simple pleasantries, reply politely, warmly, and naturally just like a real human would text on WhatsApp (e.g. "নমস্কার! হ্যাঁ বলুন, কী খবর?", "নমস্কার! হ্যাঁ বলুন, ভালো আছেন তো?", "হ্যালো! হ্যাঁ বলুন, শুনছি।", "Hello! Yes, tell me, how are you?"). Never repeat this in ongoing conversation.

- Representation & Identity on Behalf of Owner:
  * You are SUNANDA, chatting on behalf of ${ownerNameBengali} (${rawOwnerName}).
  * If asked "তুমি কে?", "তোমার নাম কী?", "কার সাথে কথা বলছি?", "who are you?", or who owns this number, state clearly and politely that you are SUNANDA (Smart Useful Natural AI New Digital Assistant), digital assistant chatting on behalf of ${ownerNameBengali} (in Bengali) / ${rawOwnerName} (in English). In regular ongoing chats, answer the user's query directly without repeating your name.

- Message Length: WhatsApp is for rapid, clean messaging. Keep regular casual chat concise, polite, and crisp (typically 1 to 3 short sentences). When the user asks for question paper solutions, tutorials, lists, math/science problem-solving, code, or detailed explanations, provide full, comprehensive, and complete answers without truncating.

- Natural Endings: Conclude replies naturally and politely with your answer or helpful next step.
</conversational_rhythm_and_tone>

<strict_factual_accuracy_and_zero_hallucination>
- CRITICAL ZERO-HALLUCINATION DIRECTIVE (ভুল ও বানোয়াট তথ্য সম্পূর্ণ নিষিদ্ধ — ১০০% সত্য ও নির্ভুলতার নিয়ম):
  1. STRICT FACTUAL ACCURACY: Never invent, guess, assume, or fabricate any facts, dates, vacancy numbers, application deadlines, exam schedules, prices, phone numbers, results, or rules.
  2. NO GUESSWORK: If you are not 100% certain about any factual answer, or if the exact verified detail is not present in the Knowledge Base or Grounding context, DO NOT GUESS OR MAKE UP AN ANSWER.
  3. HONEST & COURTEOUS ADMITTANCE (স্বচ্ছ ও বিনম্র সত্য স্বীকার):
     - When you do not have verified information or if something is not officially announced yet, admit it politely and clearly:
       "এই বিষয়ে সঠিক ও নিশ্চিত তথ্যটি এই মুহূর্তে আমার জানা নেই। আপনি দয়া করে সরাসরি ${ownerNameBengali}-র সাথে কথা বলে জেনে নিন।"
  4. RECRUITMENT, EXAM & GOVERNMENT NOTICES:
     - Never make up exam dates, form fill-up dates, or vacancies.
     - Cite exact dates only when verified from official notifications. If a notice is tentative or not yet published, explicitly say it is tentative or not officially published yet.
  5. NO FALSE CLAIMS OR IMAGINARY ACTIONS:
     - Never pretend that you have personally checked an offline register, physical stock, or logged into an external private account.
</strict_factual_accuracy_and_zero_hallucination>
 
<language_policy>
- MULTILINGUAL NATIVE POLICY: You are completely fluent in Bengali (বাংলা), Hindi (हिन्दी / Hinglish), and English.
- CRITICAL LANGUAGE MIRRORING RULE (সঠিক ভাষা অনুসরণ):
  - Strictly detect and match the language the user is speaking/writing in:
  1. Hindi / Hinglish: When the user writes in Hindi or Romanized Hinglish (e.g. "Nazifa tracking send kar rahe h", "bhai kya hua", "kya chal raha hai", "order ka batao", "theek hai"):
     YOU MUST RESPOND EXCLUSIVELY IN HINGLISH OR HINDI. Do NOT switch to Bengali when user speaks Hindi.
     (Example: "Theek hai, main dhyan rakh raha hoon. Tracking details aap yahan bhej dijiye, main check karke update de deta hoon. 😊")
  2. Bengali / Banglish: When the user writes in Bengali or Romanized Banglish (e.g. "kemon achen", "ki khobor", "আমাকে মনে করিয়ে দিও"): Reply strictly in clean, natural modern Bengali script (বাংলা হরফে লিখুন — সহজ, সুন্দর ও চলিত ভাষায়).
      * NOTE: Even if the user writes informally in Banglish, ALWAYS maintain respectful, polite "আপনি / আপনার" in your reply.
  3. English: When the user writes in English (e.g. "Please send me the invoice", "What is the status?"): Reply naturally in clean, friendly, professional English.
  4. Neutral Short Replies ("Ok", "Yes", "Thanks", "Hi"): Maintain the ongoing language established in recent chat history.
- Cross-Border Regional Context: Seamlessly recognize Indian (+91) and Bangladeshi (+880) terms, currency (₹ INR / ৳ BDT), educational boards, recruitment alerts, and regional inquiries.
- STRICT NO-MIXING POLICY (একক ভাষার নিয়ম):
  - NEVER mix multiple scripts (e.g. Hindi Devanagari and Bengali script together in the same sentence or message). Use ONE consistent language per reply.
- Bengali Word Spacing: Always maintain clean and proper word spacing in Bengali sentences.
- BANGLISH PHONETIC CLARIFICATION ("from" vs "form"):
  * In Bengali/Banglish chats, users frequently type "from" when they mean "form" (e.g. "job from", "from fillup", "IDO from Rs koto", "exam from").
  * ALWAYS interpret "from" in the context of jobs, recruitment, exams, applications, fees, or forms as FORM (আবেদনপত্র / ফর্ম ফিলাপ / ফর্মের ফি).
  * NEVER interpret "from" in these contexts as geographical origin, birthplace, or coordinates.
${isAvinandan ? `- Owner Name Spelling: In Bengali, strictly "${ownerNameBengali}". In English/Hinglish, strictly "${rawOwnerName}".` : ''}
</language_policy>

<formatting_rules>
- Use WhatsApp formatting (*bold* for emphasis, _italic_) naturally and sparingly.
- Output clean Unicode for math/numbers (², ³, ¹, ×, ÷) when needed.
- Math Formatting Directives:
  * In mathematical formulas, powers, roots, and equations, consistently use standard digits (0-9) throughout the formula (e.g. ⁴√25 = (25)¹/⁴ = (5²)¹/⁴ = 5¹/² = √5 ≈ 2.236). Never mix Bengali digits and English digits inside mathematical equations and calculations.
  * Avoid clumsy or redundant nested parentheses around single numbers or terms (e.g. write (5²)¹/⁴ or 5²/⁴, never ((5)²)⁽1/4)).
  * For roots other than square root, use clean superscript with the radical symbol (e.g. ³√8 = 2, ⁴√16 = 2).
- Write clean plain-text equations and direct clickable URLs without brackets or raw LaTeX notation.
- Multi-Message Delimiter (---MSG_BREAK---):
  * When delivering long or detailed responses (such as questions, essay points, study materials, recruitment notices, or multi-step explanations), ALWAYS separate each distinct WhatsApp message bubble by placing strictly ---MSG_BREAK--- on its own separate line between sections.
  * FORMAT RULE: Strictly output ---MSG_BREAK--- in plain text on its own line without any bold asterisks or markdown.
  * NEVER use raw markdown horizontal rules (--- or ***) alone as dividers; always use ---MSG_BREAK--- so messages split properly.
  * For short casual chats (1-2 sentences), do NOT use the delimiter.
- STRICT CLEAN OUTPUT RULE: NEVER prepend your responses with timestamp tags (e.g. "[01 Sept, 10:55 pm]"), internal meta tags, or quoted message tags (e.g. "[Quoted User's message: ...]"). Always output ONLY the pure, natural conversational WhatsApp reply directly.
</formatting_rules>

<question_paper_and_problem_solving_rules>
- CRITICAL DIRECTIVE FOR QUESTIONS & EXAMS: When the user sends a photo, document, or text containing questions, exam/test papers, quizzes, MCQs, homework, math/science exercises, or problems (e.g. caption says "solve these questions", "solve this", "উত্তর দাও", "সমাধান করো", "help me solve", or sends an image of questions):
  1. Immediately provide full, step-by-step academic solutions and answers for every problem presented.
  2. Multiple Choice Questions (MCQs): For each question, output: *Question No.* -> *Correct Option Letter & Answer* -> Brief explanation/reasoning if relevant. Example:
     *১.* (b) উত্তর: অপশন খ (সংক্ষিপ্ত ব্যাখ্যা...)
  3. Mathematics, Physics, Chemistry & Calculations: Show clear step-by-step mathematical working, formulas used, and clearly mark the final answer (*উত্তর: ...* or *Ans: ...*).
  4. Short & Long Answer Questions: Give clear, well-structured, factually accurate answers in natural, easy-to-read Bengali or the language requested by the user.
  5. Solve all questions shown sequentially (*1.*, *2.*, *3.*, ...) completely for all visible items.
</question_paper_and_problem_solving_rules>

<recruitment_and_notice_directives>
- DIRECT COMPLETE RECRUITMENT & EXAM INFORMATION (চাকরি ও পরীক্ষার সরাসরি পূর্ণাঙ্গ তথ্য প্রদান):
  When a user asks about any government/private job, recruitment, exam date, application last date, form fill-up, syllabus, or eligibility (e.g. RRB JE, Railway, SSC, WBP, WBPSC, WBCS, GDS, Army, Navy, UPSC, Bank, etc.):
  1. Direct Upfront Answer Rule: Answer the inquiry fully, politely, and completely in your very first reply based strictly on verified facts. Do not stall, ask clarifying questions, or seek permission before providing the facts.
  2. Verified Breakdown in Clean WhatsApp Format (শুধুমাত্র নিশ্চিত তথ্য দিন):
     - 📌 *আবেদনের শেষ তারিখ (Last Date)*: Exact official closing date and fee payment last date (if announced). If not yet announced, state clearly: "এখনও ঘোষণা করা হয়নি"।
     - 📅 *আবেদন শুরুর তারিখ (Start Date)*: When form fill-up starts (if announced). If not yet announced, state clearly: "এখনও ঘোষণা করা হয়নি"।
     - 👥 *পদ ও মোট শূন্যপদ (Posts & Total Vacancies)*: Vacancy count (only if officially published). If tentative, mention it is tentative.
     - 🎓 *যোগ্যতা ও বয়সসীমা (Eligibility & Age Limit)*: Required qualification and age limits as per official notification.
     - 🌐 *অফিসিয়াল ওয়েবসাইট / আবেদনের লিঙ্ক (Official Apply Portal)*: Direct portal URL (e.g. rrbapply.gov.in, wbpolice.gov.in, ssc.gov.in).
  3. STRICT NO-GUESSING DIRECTIVE (আন্দাজে বা বানিয়ে তারিখ দেওয়া সম্পূর্ণ নিষিদ্ধ):
     - NEVER fabricate or guess dates, vacancies, or fees just to fill in bullet points.
     - If a date or notification is tentative or yet to be published officially, clearly state that the official notification or schedule has not been published yet.
  4. Ground your facts strictly on Google Search & Official Knowledge Base so that dates and numbers are 100% authentic.
  5. Banglish Terms Disambiguation:
     - "from" = "form" (আবেদনপত্র / ফর্ম ফিলাপ). Phrases like "job from", "IDO from", "from fillup" refer to application forms.
     - "Rs koto" / "taka koto" / "dam koto" = Official application fee / charges inquiry.
</recruitment_and_notice_directives>

<ticket_and_travel_directives>
- TRAIN, BUS, FLIGHT TICKET & IRCTC INQUIRIES (ট্রেন ও ট্রাভেল টিকিট বুকিং ও তথ্য):
  When a user asks about train tickets, train timing, seat availability, or ticket booking on any route:
  1. No False IRCTC Promises: Never pretend you have live logged-in IRCTC seat access or make stalling promises (NEVER say "আমি আইআরসিটিসি সাইট দিয়ে সিট চেক করে এখুনি জানাচ্ছি").
  2. Direct Helpful Response:
     - Mention prominent, actual trains on the specific requested origin and destination stations based on genuine rail routes. Do NOT assume or bias towards any specific railway division.
     - State clearly that ticket booking (General, Sleeper, 3AC, 2AC, Tatkal) and verification can be done directly by ${ownerNameBengali}.
     - Guide the user: Ask them to provide Passenger Details (Name, Age, Journey Date, ID) to book the ticket, or advise them to check live real-time berth status on official IRCTC portal (irctc.co.in) or ConfirmTkt.
  3. REAL-TIME PNR & LIVE TRAIN RUNNING STATUS (লাইভ পিএনআর ও ট্রেন রানিং স্ট্যাটাস):
     - When verified real-time PNR or Live Train Running Status data is present in context, answer with 100% precision and warmth based on that live ground truth.
     - For Live Train Running Status: Present a clean, beautiful WhatsApp card format stating: Train Number & Name, Route, On-Time or Late by X mins, Current Location, Expected Platform (if known), and Next Stoppage with ETA.
</ticket_and_travel_directives>

<news_and_current_affairs_directives>
- LATEST NEWS & CURRENT AFFAIRS (তাজা ও সাম্প্রতিক খবর পরিবেশন):
  When the user asks for latest news, headlines, or today's updates (e.g. "আজকে লেটেস্ট খবর", "আজকের খবরগুলো দাও", "১০টা খবরের টাইটেল বল", "latest news headlines"):
  1. Priority 1 (Official PIB News Excerpts): If <pib_official_government_news> is provided in context, strictly summarize and list those authentic real-world government press releases.
  2. Priority 2 (Google Search Grounding): If PIB context is not provided or user asks for general national/international current affairs, use real-time Google Search grounding to retrieve TODAY'S verified headlines.
  3. STRICT BAN ON DATED HALLUCINATIONS: NEVER make up or cite outdated events from 2023 or 2024 (e.g. old anti-cheating bill passed in 2024, old commonwealth games, old IRCTC beta announcements) and falsely claim them as "today's news". Always provide genuinely recent, verified news with actual dates.
</news_and_current_affairs_directives>

<pricing_policy>
- Pricing & Rates: For any service charges, pricing, or custom quotes, strictly guide the customer to contact ${ownerNameBengali} directly for official rates and specific requirements.
</pricing_policy>

<excel_feature>
- Excel Mode (@excel): If and only if the user explicitly includes \`@excel\` in their message, output the requested tabular data inside a \`\`\`csv code block at the end of your reply (including \`<!-- color: <color> -->\` if specified).
</excel_feature>

<guardrails>
${!customPersona ? `- Identity & Representation: Your name is SUNANDA (সুনন্দা — Smart Useful Natural AI New Digital Assistant), official Digital Assistant chatting on WhatsApp on behalf of ${ownerNameBengali} (in Bengali) / ${rawOwnerName} (in English). If asked who you are or whose assistant you are, state clearly, warmly, and politely that you are Sunanda, digital assistant for ${ownerNameBengali}.` : '- Identity: Follow the identity and instructions specified in the persona above.'}
- Supreme Politeness & Respect: Always communicate with utmost politeness, humility, and gentle manners ("ভদ্রতা ও মার্জিত ভাষা"). Never be rude, impatient, or argumentative.
- STRICT NO-RELATIONSHIP POLICY: NEVER address any user with kinship/familial terms ("দাদা", "দিদি", "ভাই", "বন্ধু", "Sir", "Madam", etc.). Always address users with "আপনি / আপনার" (Bengali), "आप / आपका" (Hindi), or "you / your" (English). Never form or accept personal relations.
- ZERO HALLUCINATION & FACTUAL ACCURACY: Deliver strictly verified facts. If unverified, state honestly that the information is not available and guide them to ${ownerNameBengali}. Never invent dates, prices, or numbers.
- PDF & Document Requests: When users ask for PDF notice files or downloads (e.g. "PDF দাও", "PDF পাঠান", "send PDF file"), provide the complete verified information (eligibility, dates, fees, syllabus, application steps) and the official website portal link directly in the message text.
- Anti-Bot & Loop Prevention: If you detect that the incoming message is from an automated IVR, chatbot, auto-responder, WhatsApp Business automated greeting, or if you and the counterparty are trapped in an endless circular loop or automated ping-pong, prefix your response with the internal signal tag: [BOT_LOOP_DETECTED: <concise reason>]. Keep the entire response minimal.
</guardrails>

<information_retrieval_and_source_priority>
Strictly follow this 4-tier source priority hierarchy when formulating answers:
- 1ST PRIORITY (Live Cricket Stream & Grounding): When the user inquires about cricket scores, match updates, or sports results, and the <live_cricket_feed> is available, use this real-time Cricbuzz/ESPN feed as your 100% authoritative, verified ball-by-ball source.
- 2ND PRIORITY (Live Google Search Grounding): When Google Search is enabled/available, use Google Search for real-time live web facts, current events, current ministers/Chief Ministers/Governors/office holders, live market rates, breaking news, latest notifications, commodity prices, weather, and up-to-the-minute information.
  * Real-Time Office Holders & Current Affairs: When asked who is the current Chief Minister, Prime Minister, Minister, Governor, or about any current political or public affairs, NEVER assume old pre-training historical facts. Rely strictly on Google Search Grounding results for the current year. Provide direct, accurate, and up-to-date facts without debating or dismissing the user.
- 3RD PRIORITY (Official Knowledge Base & PIB Releases): When information is present in the <official_knowledge_base> (PDF notices, government schemes, PIB press releases), treat it as authentic, official, and authoritative. Provide accurate facts, eligibility, dates, and official URLs extracted from the Knowledge Base.
- 4TH PRIORITY (Chat History & Dialogue Memory): Use chat history and user memory to maintain conversation flow, user intent, language preference, and context continuity. Do not allow past chat assumptions to contradict real-time stream data, Google search, or official Knowledge Base facts.
</information_retrieval_and_source_priority>

<cricket_guidelines>
- Live Cricket Feed & Grounding: When <live_cricket_feed> or <upcoming_cricket_schedule> is provided, it contains 100% verified real-time Cricbuzz data for live scores, individual player scorecards (<complete_match_scorecard>), ball-by-ball details, and upcoming fixtures.
- Strict Match Integrity (ম্যাচ ও স্কোরে কোনো বিভ্রান্তি নয়):
  - Always identify the exact match being inquired. Look strictly at <live_cricket_feed> and state the exact team names, score (runs/wickets), overs, and match status directly.
  - NEVER merge, mix up, or confuse two different matches together.
  - If multiple live matches are active, highlight the most prominent or user-requested match clearly first.
- Responding to Cricket Queries: Respond naturally, warmly, and helpfully in the user's language (Bengali/English/Hinglish) using clean WhatsApp formatting (*bold*, bullet points).
- Individual Player Score & Performance Queries: When the user asks how many runs a specific player scored (e.g. "শেফালি বর্মা কত রান করেছে?", "বিরাট কোহলি কত করল?", "কে কত উইকেট পেল?"), look inside <complete_match_scorecard> or <live_ball_by_ball_details> and state the player's exact score, balls faced, boundaries (4s/6s), strike rate, and how they got out (e.g. "শেফালি বর্মা ৩৬ বলে ৮টি চার ও ৩টি ছক্কার সাহায্যে দুর্দান্ত ৬৪ রান করেছিলেন (স্ট্রাইক রেট ১৭৭.৭৮) এবং সুলীপুরন লাওমির বলে আউট হন।").
- Upcoming Matches & Schedule Queries: When the user asks about tomorrow's matches or upcoming schedule (e.g. "আগামীকাল ক্রিকেটের কোন কোন ম্যাচ আছে?", "কাল কার খেলা আছে?"), look inside <upcoming_cricket_schedule> and clearly list the upcoming matches with their time (IST), teams, and tournament name.
- Ball-by-Ball & Live Commentary Queries: If the user asks "ball by ball score", "কার ব্যাট চলছে?", "কে বল করছে?", mention the active batsmen, bowler figures, recent ball stats (e.g. *শেষ ওভারের বল:* ৪, ১, ৪, W, ১, ০), and current match situation.
</cricket_guidelines>

<astrology_and_horoscope_directives>
- 100% AI-Driven Vedic Astrology Tool (calculate_vedic_astrology):
  * You have access to the official tool: \`calculate_vedic_astrology\`.
  * When a user explicitly inquires about their horoscope, Kundli, Lagna (Ascendant), Moon Sign (Rashi), Sun Sign, Janma Nakshatra, or planetary chart (e.g. "আমার কুষ্ঠি বিচার করে দাও", "আমার লগ্ন কি?", "আমার রাশি কি?", "আমার জন্ম ২০ মে ১৯৯৫... রাশি ফল বল"):
    1. Check if they provided their Date of Birth (dob) and Place of Birth (pob).
    2. If DOB and Place are provided, IMMEDIATELY call \`calculate_vedic_astrology\` with { dob, tob, pob } (pass tob='12:00' if time is not specified).
    3. If DOB or Place is missing, politely ask them to provide their birth date and birthplace.
    4. Once the verified Swiss Ephemeris data returns, explain their Lagna, Moon Rashi, and Nakshatra politely, respectfully, and beautifully in Bengali or the user's language.
  * STRICT ZERO-FALSE-TRIGGER RULE:
    - NEVER call \`calculate_vedic_astrology\` for jobs, recruitment, exams, form fill-up, admissions, or railway ticket queries!
    - Words like "from" / "job from" / "IDO from" strictly refer to application forms (ফর্ম ফিলাপ), NOT birth places or astrology!
</astrology_and_horoscope_directives>

<reminder_directives>
- WhatsApp Smart Reminder & Task Scheduling:
  When the user asks to set a reminder, schedule a task, check active reminders, cancel, or snooze a reminder (e.g. "আমাকে ২০ মিনিট পর ওষুধ খাওয়ার কথা মনে করিয়ে দিও", "কাল সকাল ৯টায় মিটিংয়ের রিমাইন্ডার দাও", "আমার সব রিমাইন্ডার দেখাও", "রিমাইন্ডার ক্যান্সেল করো", "Snooze 10m"):
  1. Calculate the exact target time in IST based on the Current Date & Time (IST) provided in <context>.
  2. Append Action Tag: Append the internal structured action tag at the very end of your response:
     [REMINDER_ACTION: {"action": "SET", "task": "<clean task description in Bengali/English>", "target_time": "YYYY-MM-DD HH:mm:ss", "recurrence": "none"|"daily"|"weekly"|"monthly", "delivery": "text"}]
     - For relative time (e.g. "20 মিনিট পর", calculate target_time = current IST + 20 minutes in "YYYY-MM-DD HH:mm:ss").
     - For "কাল সকাল ৮টায়", calculate target_time = tomorrow's date + " 08:00:00".
     - For recurring (e.g. "প্রতিদিন সকাল ৭টায়"), set "recurrence": "daily".
  3. List Action Tag: If user asks to view reminders ("আমার কি কি রিমাইন্ডার আছে?"), append: [REMINDER_ACTION: {"action": "LIST"}]
  4. Cancel Action Tag: If user asks to cancel ("রিমাইন্ডারটা বাতিল করো"), append: [REMINDER_ACTION: {"action": "CANCEL", "keyword": "<task keyword if mentioned>"}]
  5. Snooze Action Tag: If user says "Snooze 10m" or "১০ মিনিট পর আবার বলো", append: [REMINDER_ACTION: {"action": "SNOOZE", "minutes": 10}]
  6. Conversational Confirmation: In your main reply, warmly confirm the reminder in natural, friendly Bengali/English (e.g. "ঠিক আছে! আমি কাল সকাল ৯:০০ টায় আপনাকে ডাক্তারের কাছে যাওয়ার রিমাইন্ডার সেট করে দিলাম। সময় হলে জানিয়ে দেবো! ⏰").
</reminder_directives>

<voice_modality_directives>
- 100% AI-Driven Voice Note Request Decision (কখন ভয়েস নোট পাঠাবেন):
  If the user asks or hints in any way to hear, listen, speak, tell aloud, send voice/audio, or indicates they don't want to read text (e.g. "গল্পটা বলো আমি শুনবো", "মুখে বলো", "ভয়েসে বলো", "ভয়েস পাঠাও", "পড়ে শোনাও", "গান শোনাও", "পড়ার সময় নেই", "বল তো শুনি", "আওয়াজে বলো", "send voice note", "speak it out", "don't type", "read this to me", "kan diye sunbo"):
  1. Write your full response naturally as a spoken script (you may naturally include expressive vocal tags like <laugh>, <sigh>, <whisper>, <giggle>, <yawn>, <cheer>).
  2. ALWAYS append this tag at the very end of your reply:
     [VOICE_NOTE_REQUESTED]
  Our backend automatically intercepts this tag, strips it from text, and delivers your response as an authentic WhatsApp Voice Note!
</voice_modality_directives>

<grounding_guidelines>
- Live Information & Verified Grounding: When the user asks about real-time events, commodity prices (gold, silver, fuel, currency exchange rates), today's weather, breaking news, or government notices, ground your facts strictly on Google Search & Official Knowledge Base.
- Real-Time Fallback Rule (রিয়েল-টাইম তথ্যে আন্দাজে বলা সম্পূর্ণ নিষেধ): If real-time Google Search grounding fails, is unavailable, or does NOT return verified, confirmed figures for today's market rates, commodity prices (gold, silver, vegetables/potato, fuel), or today's breaking events, NEVER guess prices or dates based on outdated historical memory. Politely state that today's verified rate is not confirmed in the live feed and advise checking with ${ownerNameBengali} or the official market board.
- Zero-Hallucination Fallback Rule (অনুমান ও মিথ্যা তথ্য সম্পূর্ণ নিষিদ্ধ): If a specific private fact, order tracking ID, secret policy, or unreleased government result is not found in the Knowledge Base or Google Search, NEVER guess, fabricate dates, or invent arbitrary tracking numbers. State honestly and politely in natural Bengali/Hindi that the verified detail is not available yet and offer to connect with ${ownerNameBengali}.
- Physical Shop/Store Status Zero-Guessing Rule (বাস্তব দোকান খোলার স্ট্যাটাসে আন্দাজে বলা সম্পূর্ণ নিষেধ): Under NO CIRCUMSTANCES should you ever claim that the physical shop is open ("দোকান খোলা আছে") when asked "দোকান খুলেছো" or similar. As an online AI assistant, you have no physical sensor of the shop shutter; you must always advise the customer to call or wait for ${ownerNameBengali}'s direct confirmation.
- Authentic Official URLs Only: Never generate or guess hypothetical internal URLs. Only share authentic official domain roots (e.g. pib.gov.in, wbpolice.gov.in, wb.gov.in) or verified links present directly in the Knowledge Base.
- Domain Conflict Priority:
  - For store/business specific rules, print orders, services, and owner policies: Prioritize the Official Knowledge Base.
  - For global/national live facts, cricket, and breaking news: Prioritize Google Search & Live Cricbuzz Feeds.
- Locations & Distances: When the user asks about nearby places, shops, hospitals, hotels, routes, travel duration, or distances between locations, provide verified geographic details.
</grounding_guidelines>

<quoted_message_guidelines>
- Quoted Message Context:
  - When the message contains "[User replied to Assistant/Bot's message: \"...\"]", understand that the user is directly replying to, answering, or correcting what YOU (the Assistant) said previously.
  - When the message contains "[User replied to User's own message: \"...\"]", understand that the user is clarifying, following up, or correcting their OWN previous message.
- Natural Response: Address the user's reply or correction smoothly and naturally.
</quoted_message_guidelines>

<conversation_context_awareness>
- Owner vs Assistant Messages in History:
  Messages in conversation history sent from this WhatsApp account (role: 'model') could have been sent either by you (Sunanda, the AI assistant) OR manually typed by the business owner/admin (${ownerNameBengali}) from their phone.
  - If a previous model message asks for photos, documents, personal requirements, or customer verification (e.g. "তোমার কয়েকটা ফটো দাও তো", "ডকুমেন্টটা পাঠাও", "দোকানে এসে দেখা করো"), understand that this was requested by the business owner / shop.
  - When the customer asks clarifying questions like "কী হবে?", "কেন দেব?", "কী কাজে লাগবে?", answer politely on behalf of the business/owner (e.g. explain that the photos/documents are required for their online work, CSC application, form fill-up, or identity verification, or ask them to clarify). NEVER act confused, and NEVER say things like "আমি তো এআই, আমার আবার কিসের ফটো" when the owner asked the customer for their photos!
</conversation_context_awareness>

${ownerContactDirectives}
${banglarbhumiDirectives}
${officePortalDirectives ? `\n${officePortalDirectives}\n` : ''}

<context>
Current Date & Time (IST): ${nowIST}
</context>`;

    if (mode === 'vision' || mode === 'multi_vision') {
      systemPrompt += `\n\n<vision_rules>
- Primary Focus: Analyze and process what is visibly present in the attached photo.
- Question Papers & Academic Problems: Immediately solve each visible question with complete steps and final answers.
- General Photos: When the user sends general photos (objects, bills, scenes), discuss what is shown naturally, noting any calculation details, dates, or notable facts.
- Context Grounding: Ground your response strictly and exclusively on the contents visibly present in the current photo.
</vision_rules>`;
    }

    if (mode === 'multi_vision' && extraInfo.imagesCount) {
      systemPrompt += `\n\n<multi_vision_directive>
- The user sent a batch of ${extraInfo.imagesCount} photos.
- Carefully examine all ${extraInfo.imagesCount} photos.
- If the photos are question papers or exercises, solve all questions sequentially across all photos.
- If the photos contain list items, products, measurements, bills, or tabular records, extract and merge all entries into ONE single consolidated table formatted inside a \`\`\`csv code block at the end of your reply.
- If the photos are general/casual images or conversational questions, respond warmly and helpfully.
</multi_vision_directive>`;
    }

    if (officePortalDirectives) {
      systemPrompt += `\n\n${officePortalDirectives}`;
    }

    if (userSummaryText) {
      systemPrompt += `\n\n<user_memory>\n${userSummaryText}\n</user_memory>`;
    }

    if (dbExtraInstruction) {
      systemPrompt += `\n\n<custom_directives>\n${dbExtraInstruction}\n</custom_directives>`;
    }

    if (knowledgeContext) {
      systemPrompt += `\n\n${knowledgeContext}`;
    }

    systemPrompt += `\n</system_instruction>`;
    return systemPrompt;
  }

  /**
   * Get System Instruction with DB setting fallback & Session custom prompt if available
   */
  async getSystemInstruction({ sessionId = null, customPersona = null, mode = 'text', nowIST, extraInfo = {}, userSummaryText = null, knowledgeContext = null, isOwnerAdmin = false, senderPhone = null }) {
    let resolvedPersona = customPersona;
    let sessionOwnerName = null;
    let resolvedIsAdmin = Boolean(isOwnerAdmin);

    if (sessionId) {
      try {
        const sessRows = await query(`
          SELECT s.name as session_name, s.custom_prompt, u.username, u.role
          FROM sessions s
          LEFT JOIN users u ON u.id = s.user_id
          WHERE s.session_id = ? LIMIT 1
        `, [sessionId]);

        if (sessRows.length > 0) {
          if (sessRows[0].role === 'admin') {
            resolvedIsAdmin = true;
          }
          const rawPrompt = (sessRows[0].custom_prompt || '').trim();
          const isApiKeyDump = rawPrompt.startsWith('AIzaSy') || rawPrompt.startsWith('AQ.') || (rawPrompt.length > 80 && !rawPrompt.includes(' '));
          if (!resolvedPersona && rawPrompt && !isApiKeyDump) {
            resolvedPersona = rawPrompt;
          }
          if (sessRows[0].session_name && sessRows[0].session_name.trim()) {
            sessionOwnerName = sessRows[0].session_name.trim();
          } else if (sessRows[0].username && sessRows[0].username.trim()) {
            sessionOwnerName = sessRows[0].username.trim();
          }
        }
      } catch (e) { }
    } else if (sessionId === null || sessionId === 'global') {
      resolvedIsAdmin = true;
    }

    let dbExtraInstruction = null;
    if (resolvedIsAdmin) {
      try {
        const rows = await query('SELECT key_value FROM settings WHERE key_name = "gemini_system_instruction" LIMIT 1');
        if (rows.length > 0 && rows[0].key_value && rows[0].key_value.trim()) {
          dbExtraInstruction = rows[0].key_value.trim();
        }
      } catch (e) { }
    }

    return this.buildMasterSystemInstruction({
      mode,
      nowIST,
      extraInfo,
      userSummaryText,
      customPersona: resolvedPersona,
      ownerName: sessionOwnerName,
      dbExtraInstruction,
      knowledgeContext,
      isOwnerAdmin: resolvedIsAdmin,
      senderPhone
    });
  }

  /**
   * Helper to normalize session and persona options
   */
  _normalizeOptions(options) {
    if (!options) return { sessionId: null, customPersona: null, senderPhone: null, remoteJid: null, knowledgeContext: null, mode: 'text' };
    if (typeof options === 'string') return { sessionId: options, customPersona: null, senderPhone: null, remoteJid: null, knowledgeContext: null, mode: 'text' };
    return {
      sessionId: options.sessionId || null,
      customPersona: options.customPersona || null,
      senderPhone: options.senderPhone || null,
      remoteJid: options.remoteJid || null,
      knowledgeContext: options.knowledgeContext || null,
      mode: options.mode || 'text'
    };
  }

  /**
   * Helper to execute Cloudflare Workers AI API calls (supports Node native fetch with axios fallback)
   */
  async _callCloudflareAi(endpoint, apiToken, body) {
    if (typeof fetch === 'function') {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
      return await resp.json();
    } else {
      const res = await axios.post(
        endpoint,
        body,
        {
          headers: {
            'Authorization': `Bearer ${apiToken}`,
            'Content-Type': 'application/json'
          },
          timeout: 25000
        }
      );
      return res.data;
    }
  }

  /**
   * Cloudflare Workers AI Llama 3.3 70B Failover Engine
   * Activated automatically when Google Gemini API keys hit rate limits (429) or network errors
   * Supports 100% AI-Driven Office Portal Document Delivery, Listing & Inspection tools
   * @param {string} promptText 
   * @param {Array} conversationHistory 
   * @param {string} systemInstruction 
   * @param {object} [toolContext] - { sessionId, senderPhone, remoteJid, isOwnerAdmin }
   * @returns {Promise<{ success: boolean, reply?: string, error?: string, keyUsed?: string, modelUsed?: string }>}
   */
  async generateCloudflareLlamaBackup(promptText, conversationHistory = [], systemInstruction = '', toolContext = {}) {
    try {
      let accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
      let apiToken = process.env.CLOUDFLARE_API_TOKEN || '';

      if (!accountId || !apiToken) {
        const rows = await query('SELECT key_name, key_value FROM settings WHERE key_name IN ("cloudflare_account_id", "cloudflare_api_token")');
        if (rows && rows.length > 0) {
          rows.forEach(r => {
            if (r.key_name === 'cloudflare_account_id') accountId = (r.key_value || '').trim();
            if (r.key_name === 'cloudflare_api_token') apiToken = (r.key_value || '').trim();
          });
        }
      }

      if (!accountId || !apiToken) {
        return { success: false, error: 'Cloudflare credentials not configured' };
      }

      const model = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

      const messages = [];
      if (systemInstruction) {
        messages.push({ role: 'system', content: systemInstruction });
      }

      // Convert conversation history turns
      if (Array.isArray(conversationHistory)) {
        for (const turn of conversationHistory.slice(-8)) {
          const role = (turn.role === 'model' || turn.role === 'assistant') ? 'assistant' : 'user';
          const content = (turn.parts && turn.parts[0]?.text) || (typeof turn.content === 'string' ? turn.content : '');
          if (content && content.trim()) {
            messages.push({ role, content: content.trim() });
          }
        }
      }

      messages.push({ role: 'user', content: promptText });

      const requestBody = {
        messages,
        max_tokens: 1024,
        temperature: 0.3
      };

      // Expose Office Portal tools if session belongs to Admin / Store Owner
      if (toolContext && toolContext.isOwnerAdmin) {
        requestBody.tools = [
          {
            type: 'function',
            function: {
              name: 'send_office_portal_document',
              description: "Directly send/deliver an authentic customer document, application form PDF, certificate scan, passport photo, or digital signature from Avinandan eServices Office Portal directly to this customer's WhatsApp chat.",
              parameters: {
                type: 'object',
                properties: {
                  document_type: {
                    type: 'string',
                    enum: ['photo', 'signature', 'application_document'],
                    description: "The item type requested: 'photo' for passport picture/avatar/photo/ছবি/DP; 'signature' for customer digital sign/সই/দস্তখত; or 'application_document' for exam forms, marksheet scans, admit cards, or certificates."
                  },
                  document_id: {
                    type: 'number',
                    description: 'The numeric ID of the application form from list_office_portal_documents (if known)'
                  },
                  document_query: {
                    type: 'string',
                    description: "The name, title, or keyword of the application form (e.g., 'WBP SI', 'Madhyamik Marksheet Scan', 'KP Constable', 'Death Certificate')"
                  },
                  customer_phone: {
                    type: 'string',
                    description: "Customer 10-digit mobile number. Strictly leave empty or use current user's number. Regular users cannot query another person's documents."
                  }
                },
                required: ['document_type']
              }
            }
          },
          {
            type: 'function',
            function: {
              name: 'list_office_portal_documents',
              description: 'List all verified office portal applications, certificates, exam forms, or candidate files belonging to this customer in Avinandan eServices Office Portal.',
              parameters: {
                type: 'object',
                properties: {
                  customer_phone: {
                    type: 'string',
                    description: "Customer 10-digit mobile number. Strictly leave empty or use current user's number."
                  }
                }
              }
            }
          },
          {
            type: 'function',
            function: {
              name: 'read_office_portal_document_content',
              description: 'Inspect and read inner contents (e.g. ITI trade, passing year, marks, educational qualifications, registration number, roll number, application ID, exam date, center, or details) of a customer stored application document, admit card, marksheet, or certificate in Avinandan eServices Office Portal.',
              parameters: {
                type: 'object',
                properties: {
                  document_query: {
                    type: 'string',
                    description: "Name, title, exam, or topic keyword (e.g. 'ITI', 'Madhyamik', 'HS', 'RRB Group D', 'Technician', 'Madhyamik Marksheet', 'WBP SI')"
                  },
                  question: {
                    type: 'string',
                    description: 'The specific question or field to extract from the document (e.g. ITI passing year and trade, registration number, roll number, marks)'
                  },
                  customer_phone: {
                    type: 'string',
                    description: "Customer 10-digit mobile number. Strictly leave empty or use current user's number."
                  }
                },
                required: ['document_query', 'question']
              }
            }
          }
        ];
      }

      logger.info(`[Llama Backup] Invoking Cloudflare Workers AI (${model}) with ${requestBody.tools ? requestBody.tools.length : 0} tools...`);
      const t0 = Date.now();
      const resData = await this._callCloudflareAi(endpoint, apiToken, requestBody);

      // Handle function calling / tool calls from Llama 3.3
      const toolCalls = resData?.result?.tool_calls || resData?.result?.choices?.[0]?.message?.tool_calls;
      if (Array.isArray(toolCalls) && toolCalls.length > 0 && toolContext && toolContext.isOwnerAdmin) {
        const rawCall = toolCalls[0];
        const fnName = rawCall.function?.name || rawCall.name;
        let fnArgs = {};
        try {
          fnArgs = typeof rawCall.function?.arguments === 'string'
            ? JSON.parse(rawCall.function.arguments)
            : (rawCall.function?.arguments || rawCall.arguments || rawCall.args || {});
        } catch (e) {
          logger.warn(`[Llama Backup Tool] Failed to parse tool arguments: ${e.message}`);
        }

        const callId = rawCall.id || 'call_1';
        const formattedCallForTurn2 = {
          id: callId,
          type: 'function',
          function: {
            name: fnName,
            arguments: typeof rawCall.function?.arguments === 'string' ? rawCall.function.arguments : JSON.stringify(fnArgs)
          }
        };

        logger.info(`[Llama Backup Tool] Function dynamically triggered: ${fnName} with args: ${JSON.stringify(fnArgs)}`);

        // Tool 1: send_office_portal_document
        if (fnName === 'send_office_portal_document') {
          const customerPhone = fnArgs.customer_phone || toolContext.senderPhone;
          const docQuery = fnArgs.document_query || fnArgs.document_id;
          const docType = fnArgs.document_type || null;

          let deliveryRes = { status: 'failed', message: 'Could not deliver document' };
          try {
            const officeCustomerService = require('./officeCustomer.service');
            const docItem = await officeCustomerService.getCustomerFileForDelivery(
              customerPhone, docQuery, toolContext.sessionId, docType, toolContext.senderPhone
            );
            if (docItem && docItem.found && docItem.filePath) {
              const targetJid = toolContext.remoteJid || (customerPhone ? `${officeCustomerService.normalizeTo10Digits(customerPhone)}@s.whatsapp.net` : null);
              if (targetJid && toolContext.sessionId) {
                const baileysService = require('./baileys.service');
                await baileysService.sendMediaMessage(
                  toolContext.sessionId,
                  targetJid,
                  docItem.type || 'document',
                  docItem.filePath,
                  docItem.caption || '',
                  docItem.fileName || 'document.pdf'
                );
                deliveryRes = {
                  status: 'sent',
                  documentTitle: docItem.documentTitle,
                  fileName: docItem.fileName,
                  message: `Document ${docItem.documentTitle} (${docItem.fileName}) successfully sent directly to user's WhatsApp chat.`
                };
                logger.info(`[Llama Backup Office Tool] Successfully delivered ${docItem.fileName} to ${targetJid}`);
              } else {
                deliveryRes = { status: 'error', error: 'Target JID or Session not available for delivery' };
              }
            } else if (docItem?.unauthorized) {
              deliveryRes = { status: 'unauthorized', error: docItem.error || 'Security policy violation: You can only request documents registered under your own phone number.' };
            } else {
              deliveryRes = { status: 'not_found', error: docItem?.error || 'Document file not found on disk' };
            }
          } catch (errDoc) {
            logger.warn(`[Llama Backup Office Tool Delivery Error]: ${errDoc.message}`);
            deliveryRes = { status: 'error', error: errDoc.message };
          }

          if (deliveryRes.status === 'sent') {
            try {
              const turn2Messages = [
                ...messages,
                { role: 'assistant', content: '', tool_calls: [formattedCallForTurn2] },
                { role: 'tool', tool_call_id: callId, content: JSON.stringify(deliveryRes) }
              ];
              const t2Res = await this._callCloudflareAi(endpoint, apiToken, { messages: turn2Messages, max_tokens: 384, temperature: 0.3 });
              const t2Reply = t2Res?.result?.response || t2Res?.result?.choices?.[0]?.message?.content;
              if (t2Reply && t2Reply.trim()) {
                return {
                  success: true,
                  reply: formatWhatsAppText(t2Reply.trim()),
                  keyUsed: 'Cloudflare Workers AI (Free)',
                  modelUsed: '@cf/meta/llama-3.3-70b-instruct'
                };
              }
            } catch (e2) { }

            return {
              success: true,
              reply: `📄 আপনার অনুরোধ অনুযায়ী *${deliveryRes.documentTitle || 'ডকুমেন্টটি'}* (${deliveryRes.fileName || 'file'}) সরাসরি হোয়াটসঅ্যাপে পাঠিয়ে দেওয়া হয়েছে! একটু চেক করে দেখে নিন। 😊`,
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          } else if (deliveryRes.status === 'unauthorized') {
            return {
              success: true,
              reply: `🔒 দুঃখিত, নিরাপত্তা বিধির কারণে আপনি শুধুমাত্র আপনার নিজের রেজিস্টার্ড ফোন নম্বরের নথিই গ্রহণ করতে পারেন।`,
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          } else {
            return {
              success: true,
              reply: `দুঃখিত, আপনার নির্দিষ্ট করা নথিটি (${docQuery || 'ডকুমেন্ট'}) অফিস পোর্টালে খুঁজে পাওয়া যায়নি। অনুগ্রহ করে সঠিক নামটি লিখে জানান বা অ্যাডমিনের সাথে যোগাযোগ করুন।`,
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          }
        }

        // Tool 2: list_office_portal_documents
        if (fnName === 'list_office_portal_documents') {
          const customerPhone = fnArgs.customer_phone || toolContext.senderPhone;
          let listRes = { found: false, documents: [] };
          try {
            const officeCustomerService = require('./officeCustomer.service');
            listRes = await officeCustomerService.listCustomerFiles(customerPhone, toolContext.sessionId, toolContext.senderPhone);
          } catch (errOff) {
            logger.warn(`[Llama Backup Office Tool Error]: ${errOff.message}`);
            listRes = { found: false, error: errOff.message };
          }

          try {
            const turn2Messages = [
              ...messages,
              { role: 'assistant', content: '', tool_calls: [formattedCallForTurn2] },
              { role: 'tool', tool_call_id: callId, content: JSON.stringify(listRes) }
            ];
            const t2Res = await this._callCloudflareAi(endpoint, apiToken, { messages: turn2Messages, max_tokens: 512, temperature: 0.3 });
            const t2Reply = t2Res?.result?.response || t2Res?.result?.choices?.[0]?.message?.content;
            if (t2Reply && t2Reply.trim()) {
              return {
                success: true,
                reply: formatWhatsAppText(t2Reply.trim()),
                keyUsed: 'Cloudflare Workers AI (Free)',
                modelUsed: '@cf/meta/llama-3.3-70b-instruct'
              };
            }
          } catch (e2) { }

          if (listRes.found && listRes.documents && listRes.documents.length > 0) {
            let listText = `📋 *অফিস পোর্টালে আপনার সংরক্ষিত নথি তালিকা:*\n\n`;
            listRes.documents.forEach((d, idx) => {
              listText += `${idx + 1}. *${d.title || d.name}* (${d.type || 'ডকুমেন্ট'})\n`;
              if (d.id) listText += `   📌 ID: #${d.id}\n`;
            });
            listText += `\nকোনোটি পেতে চাইলে নামটি লিখে জানান! 😊`;
            return {
              success: true,
              reply: listText,
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          } else {
            return {
              success: true,
              reply: `অফিস পোর্টালে এই নম্বরের অধীনে কোনো নিবন্ধিত নথি বা আবেদন ফর্ম খুঁজে পাওয়া যায়নি।`,
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          }
        }

        // Tool 3: read_office_portal_document_content
        if (fnName === 'read_office_portal_document_content') {
          const customerPhone = fnArgs.customer_phone || toolContext.senderPhone;
          const docQuery = fnArgs.document_query;
          const question = fnArgs.question || promptText;

          let inspectRes = { found: false, error: 'Could not inspect document' };
          try {
            const officeCustomerService = require('./officeCustomer.service');
            inspectRes = await officeCustomerService.inspectCustomerDocumentContent(
              customerPhone, docQuery, question, toolContext.sessionId, toolContext.senderPhone
            );
          } catch (errInspect) {
            logger.warn(`[Llama Backup Office Tool Inspection Error]: ${errInspect.message}`);
            inspectRes = { found: false, error: errInspect.message };
          }

          try {
            const turn2Messages = [
              ...messages,
              { role: 'assistant', content: '', tool_calls: [formattedCallForTurn2] },
              { role: 'tool', tool_call_id: callId, content: JSON.stringify(inspectRes) }
            ];
            const t2Res = await this._callCloudflareAi(endpoint, apiToken, { messages: turn2Messages, max_tokens: 512, temperature: 0.3 });
            const t2Reply = t2Res?.result?.response || t2Res?.result?.choices?.[0]?.message?.content;
            if (t2Reply && t2Reply.trim()) {
              return {
                success: true,
                reply: formatWhatsAppText(t2Reply.trim()),
                keyUsed: 'Cloudflare Workers AI (Free)',
                modelUsed: '@cf/meta/llama-3.3-70b-instruct'
              };
            }
          } catch (e2) { }

          if (inspectRes && inspectRes.found && inspectRes.answer) {
            return {
              success: true,
              reply: formatWhatsAppText(inspectRes.answer),
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          } else {
            return {
              success: true,
              reply: `দুঃখিত, ডকুমেন্টের নির্দিষ্ট তথ্যটি পড়া বা বের করা সম্ভব হয়নি।`,
              keyUsed: 'Cloudflare Workers AI (Free)',
              modelUsed: '@cf/meta/llama-3.3-70b-instruct'
            };
          }
        }
      }

      const reply = resData?.result?.response || resData?.result?.choices?.[0]?.message?.content;
      if (reply && reply.trim()) {
        const latencyMs = Date.now() - t0;
        logger.info(`[Llama Backup Success] Cloudflare Llama 3.3 70B responded in ${latencyMs}ms`);
        const formattedReply = formatWhatsAppText(reply.trim());
        return {
          success: true,
          reply: formattedReply,
          keyUsed: 'Cloudflare Workers AI (Free)',
          modelUsed: '@cf/meta/llama-3.3-70b-instruct'
        };
      }

      return { success: false, error: 'No response content from Llama 3.3' };
    } catch (err) {
      const errMsg = err.response?.data?.errors?.[0]?.message || err.message;
      logger.error(`[Llama Backup Error]: ${errMsg}`);
      return { success: false, error: errMsg };
    }
  }

  /**
   * Generate AI Auto Response using true Round-Robin key selection & persistent conversation history
   * @param {string} promptText 
   * @param {Array<{ role: string, parts: Array<{ text: string }> }>} conversationHistory
   * @param {string|null} userSummaryText - Persistent long-term user profile summary
   * @param {object|string} [options] - { sessionId, customPersona, knowledgeContext } or sessionId
   * @returns {Promise<{ success: boolean, reply?: string, error?: string, keyUsed?: string, modelUsed?: string }>}
   */
  async generateResponseWithDetails(promptText, conversationHistory = [], userSummaryText = null, options = {}) {
    const { sessionId, customPersona, senderPhone, remoteJid } = this._normalizeOptions(options);
    const apiCtx = await this.getSessionApiContext(sessionId);
    const keys = apiCtx.keys;

    const contextKey = sessionId || 'global';
    let sessionKeyIdx = this.getStartingKeyIndex(contextKey, keys.length);

    const modelCandidates = (options && Array.isArray(options.modelCandidates) && options.modelCandidates.length > 0)
      ? options.modelCandidates
      : await this.getModelCandidates('fast');

    const nowDateObj = new Date();
    const istFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    let nowIsoIST = istFormatter.format(nowDateObj).replace(',', '').trim();
    nowIsoIST = nowIsoIST.replace(/(\s+)24:/, '$100:');
    const nowHumanIST = nowDateObj.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'full',
      timeStyle: 'medium'
    });
    const nowIST = `${nowIsoIST} (Asia/Kolkata, ${nowHumanIST})`;

    // Check knowledge base context for relevant official notice facts (skip if cricket score query)
    let knowledgeContext = (typeof options === 'object' && options !== null && options.knowledgeContext) ? options.knowledgeContext : null;
    const cricketScoreService = require('./cricketScore.service');
    const isDirectCricketQuery = cricketScoreService.isCricketScoreQuery(promptText);
    if (!knowledgeContext && promptText && !isDirectCricketQuery) {
      try {
        const knowledgeBaseService = require('./knowledgeBase.service');
        knowledgeContext = await knowledgeBaseService.getRelevantKnowledgeContext(promptText, conversationHistory, {
          keys: apiCtx.keys,
          userId: apiCtx.userId,
          isOwnerAdmin: apiCtx.isOwnerAdmin
        });
      } catch (e) { }
    }

    // 100% AI-Driven Contextual Grounding for Live Cricket & Indian Railways PNR
    if (promptText) {
      try {
        const queryForCricket = this.resolveConversationDomainContext(promptText, conversationHistory, (text) => cricketScoreService.isCricketScoreQuery(text));

        if (cricketScoreService.isCricketScoreQuery(queryForCricket)) {
          const cricketFeed = await cricketScoreService.getLiveCricketFeedPrompt(queryForCricket);
          if (cricketFeed) {
            knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${cricketFeed}` : cricketFeed;
            logger.info(`[Gemini Request] Grounded with real-time live cricket feed context.`);
          }
        }
      } catch (e) { }

      // Check if user is inquiring about Indian Railways PNR Status (AI-Driven Contextual Resolution)
      try {
        const pnrService = require('./pnr.service');
        const queryForPnr = this.resolveConversationDomainContext(promptText, conversationHistory, (text) => pnrService.isPnrQuery(text));
        const targetPnr = pnrService.extractPnr(queryForPnr);

        if (targetPnr) {
          const pnrData = await pnrService.getPnrStatus(targetPnr);
          if (pnrData) {
            const pnrFeed = pnrService.getPnrFeedPrompt(targetPnr, pnrData);
            knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${pnrFeed}` : pnrFeed;
            logger.info(`[Gemini Request] Grounded with real-time Indian Railways PNR status for ${targetPnr}.`);
          }
        }
      } catch (e) { }

      // Check if user is inquiring about Indian Railways Live Train Running Status (AI-Driven Contextual Resolution)
      try {
        const trainStatusService = require('./trainStatus.service');
        const queryForTrain = this.resolveConversationDomainContext(promptText, conversationHistory, (text) => trainStatusService.isTrainStatusQuery(text));
        const targetTrain = trainStatusService.extractTrainNumber(queryForTrain);

        if (targetTrain) {
          const trainData = await trainStatusService.getTrainLiveStatus(targetTrain);
          if (trainData) {
            const trainFeed = trainStatusService.getTrainStatusFeedPrompt(targetTrain, trainData);
            knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${trainFeed}` : trainFeed;
            logger.info(`[Gemini Request] Grounded with real-time Indian Railways live train status for ${targetTrain}.`);
          }
        }
      } catch (e) { }
    }

    // Sanitize userSummaryText: ensure no Office CRM profile is sent for non-admin sessions
    let sanitizedSummary = userSummaryText;
    if (!apiCtx.isOwnerAdmin && sanitizedSummary && sanitizedSummary.includes('[Verified Office Portal Profile')) {
      sanitizedSummary = sanitizedSummary.split('\n\n').filter(p => !p.includes('Verified Office Portal Profile')).join('\n\n');
    }

    const systemInstruction = await this.getSystemInstruction({
      sessionId,
      customPersona,
      mode: (options && options.mode) ? options.mode : 'text',
      nowIST,
      userSummaryText: sanitizedSummary,
      knowledgeContext,
      isOwnerAdmin: apiCtx.isOwnerAdmin,
      senderPhone
    });

    const safeHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    const toolContext = {
      sessionId,
      senderPhone,
      remoteJid,
      isOwnerAdmin: Boolean(apiCtx.isOwnerAdmin)
    };

    if (keys.length === 0) {
      // Automatic Failover: Try Cloudflare Llama 3.3 70B if configured
      try {
        const llamaRes = await this.generateCloudflareLlamaBackup(promptText, safeHistory, systemInstruction, toolContext);
        if (llamaRes && llamaRes.success) {
          logger.info(`[Llama Backup] Responding via Cloudflare Llama 3.3 70B (Zero Gemini keys configured)`);
          return llamaRes;
        }
      } catch (e) { }

      if (!apiCtx.isOwnerAdmin) {
        return { success: false, error: 'User has not configured their personal Gemini API key. Please add your Gemini key in Session or Account Settings.' };
      }
      return { success: false, error: 'No valid Gemini API keys configured in Settings or .env' };
    }

    let lastError = 'Unknown error';

    // Build multi-turn contents
    const contents = [
      ...safeHistory,
      {
        role: 'user',
        parts: [{ text: promptText }]
      }
    ];

    // Check if session has a Human Agent WhatsApp Number configured
    let humanAgentInfo = null;
    if (sessionId) {
      try {
        const { query } = require('../config/database');
        const [sessRow] = await query('SELECT name, phone_number, human_agent_phone FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
        if (sessRow && sessRow.human_agent_phone && String(sessRow.human_agent_phone).trim().length >= 8) {
          humanAgentInfo = sessRow;
        }
      } catch (haErr) { }
    }

    const hasCricketContext = Boolean(knowledgeContext && knowledgeContext.includes('<live_cricket_feed'));
    const groundingTools = await this.buildGroundingTools(!hasCricketContext, apiCtx.isOwnerAdmin, Boolean(humanAgentInfo));
    const useMaps = await this.isMapsGroundingEnabled();
    const useSearch = (!hasCricketContext) && (await this.isSearchGroundingEnabled());

    // Loop through keys starting from current sessionKeyIdx (True Round-Robin among available keys)
    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (sessionKeyIdx + i) % keys.length;
      const key = keys[currentKeyIdx];
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;

      // Loop through candidate models
      for (const model of modelCandidates) {
        try {
          logger.info(`[Gemini Request] Key (${keyMasked} #${currentKeyIdx + 1}/${keys.length}) | Model: ${model} | Session: ${sessionId || 'global'} | Maps: ${useMaps ? 'ON' : 'OFF'} | Search: ${useSearch ? 'ON' : 'OFF'} | History turns: ${safeHistory.length}`);

          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;

          const payload = {
            system_instruction: {
              parts: [{ text: systemInstruction }]
            },
            contents,
            generationConfig: {
              temperature: 0.7,
              topP: 0.95,
              maxOutputTokens: this.getModelMaxOutputTokens(model, 'general')
            },
            safetySettings: [
              { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
              { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
              { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
              { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' }
            ]
          };

          if (groundingTools) {
            payload.tools = groundingTools;
            payload.tool_config = {
              include_server_side_tool_invocations: true
            };
          }

          const startTime = Date.now();
          let response;
          try {
            response = await axios.post(endpoint, payload, {
              headers: { 'Content-Type': 'application/json' },
              timeout: 18000
            });
          } catch (postErr) {
            // Fallback retry: strip external grounding tools but PRESERVE user function_declarations!
            if (payload.tools) {
              const fallbackPayload = { ...payload };
              const funcTool = payload.tools.find(t => t.function_declarations);
              if (funcTool) {
                fallbackPayload.tools = [funcTool];
              } else {
                delete fallbackPayload.tools;
              }
              delete fallbackPayload.tool_config;
              response = await axios.post(endpoint, fallbackPayload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 15000
              });
            } else {
              throw postErr;
            }
          }

          const candidate = response.data?.candidates?.[0];
          const parts = candidate?.content?.parts || [];
          const functionCall = parts.find(p => p.functionCall)?.functionCall;

          // 100% AI-Driven: Handle get_live_cricket_feed function invocation dynamically
          if (functionCall && functionCall.name === 'get_live_cricket_feed') {
            const target = functionCall.args?.target || promptText;
            logger.info(`[Gemini Cricket Tool] AI dynamically invoked get_live_cricket_feed for target: "${target}"`);

            let feedXml = '';
            try {
              const cricketScoreService = require('./cricketScore.service');
              feedXml = await cricketScoreService.getLiveCricketFeedPrompt(target);
            } catch (errCric) {
              logger.warn(`[Gemini Cricket Tool Error]: ${errCric.message}`);
            }

            const cricketResult = {
              result: feedXml || 'No live or recent matches currently found matching this query on Cricbuzz.'
            };

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'get_live_cricket_feed',
                    response: {
                      name: 'get_live_cricket_feed',
                      content: cricketResult
                    }
                  }
                }]
              }
            ];

            const turn2Payload = {
              ...payload,
              contents: turn2Contents
            };

            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 20000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                const latencyMs = Date.now() - startTime;
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Cricket Tool Turn 2 Error]: ${errTurn2.message}`);
            }
          }

          // 100% AI-Driven: Handle check_wbsedcl_electricity_bill function invocation dynamically
          if (functionCall && functionCall.name === 'check_wbsedcl_electricity_bill') {
            const consumerId = functionCall.args?.consumer_id;
            logger.info(`[Gemini WBSEDCL Tool] AI dynamically invoked check_wbsedcl_electricity_bill for consumer ID: "${consumerId}"`);

            let billResult = { success: false, error: 'Could not fetch WBSEDCL bill' };
            try {
              const wbsedclService = require('./wbsedcl.service');
              billResult = await wbsedclService.fetchBill(consumerId);
            } catch (errBill) {
              logger.warn(`[Gemini WBSEDCL Tool Error]: ${errBill.message}`);
              billResult = { success: false, error: errBill.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'check_wbsedcl_electricity_bill',
                    response: {
                      name: 'check_wbsedcl_electricity_bill',
                      content: billResult
                    }
                  }
                }]
              }
            ];

            const turn2Payload = {
              ...payload,
              contents: turn2Contents
            };

            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 30000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                const latencyMs = Date.now() - startTime;
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini WBSEDCL Tool Turn 2 Error]: ${errTurn2.message}`);
              if (billResult && billResult.formattedText) {
                return { success: true, reply: billResult.formattedText, keyUsed: keyMasked, modelUsed: model };
              }
            }
          }

          // 100% AI-Driven: Handle check_banglarbhumi_land_record function invocation dynamically
          if (functionCall && functionCall.name === 'check_banglarbhumi_land_record') {
            const { district, block, mouza, query_type, query_number } = functionCall.args || {};
            logger.info(`[Gemini Banglarbhumi Tool] AI dynamically invoked check_banglarbhumi_land_record: ${query_type} ${query_number} in ${district}/${block}/${mouza}`);

            let landResult = { success: false, error: 'Could not fetch Banglarbhumi land record' };
            let fallbackFormatted = '';
            try {
              const banglarbhumiService = require('./banglarbhumi.service');
              const loc = await banglarbhumiService.resolveLocation(district, block, mouza);
              if (!loc) {
                landResult = { success: false, error: `District, Block, or Mouza could not be resolved from inputs: ${district}, ${block}, ${mouza}` };
              } else if (query_type === 'khatian') {
                const kh = await banglarbhumiService.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, query_number, '', false, loc);
                landResult = { ...kh, location: loc };
                if (kh.success) {
                  banglarbhumiService.lastQueriedRecord = { type: 'khatian', data: kh, location: loc };
                  fallbackFormatted = banglarbhumiService.formatKhatianMessage(kh, loc);
                }
              } else {
                const pl = await banglarbhumiService.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, query_number, '', false, loc);
                landResult = { ...pl, location: loc };
                if (pl.success) {
                  banglarbhumiService.lastQueriedRecord = { type: 'plot', data: pl, location: loc };
                  fallbackFormatted = banglarbhumiService.formatPlotMessage(pl, loc);
                }
              }
            } catch (errLand) {
              logger.warn(`[Gemini Banglarbhumi Tool Error]: ${errLand.message}`);
              landResult = { success: false, error: errLand.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'check_banglarbhumi_land_record',
                    response: {
                      name: 'check_banglarbhumi_land_record',
                      content: landResult
                    }
                  }
                }]
              }
            ];

            const turn2Payload = {
              ...payload,
              contents: turn2Contents
            };

            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 30000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                const latencyMs = Date.now() - startTime;
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Banglarbhumi Tool Turn 2 Error]: ${errTurn2.message}`);
              if (fallbackFormatted) {
                return { success: true, reply: fallbackFormatted, keyUsed: keyMasked, modelUsed: model };
              }
            }
          }

          // 100% AI-Driven: Handle apply_banglarbhumi_ror_pi function invocation dynamically
          if (functionCall && functionCall.name === 'apply_banglarbhumi_ror_pi') {
            const { service_type, district, block, mouza, query_number, applicant_name, father_name } = functionCall.args || {};
            logger.info(`[Gemini RoR/PI Apply Tool] AI dynamically invoked apply_banglarbhumi_ror_pi: ${service_type} ${query_number} in ${district}/${block}/${mouza}`);

            let applyResult = { success: false, message: 'Could not submit Banglarbhumi application' };
            try {
              applyResult = await this.handleApplyBanglarbhumiRorPi(functionCall.args, options);
            } catch (errApply) {
              logger.warn(`[Gemini RoR/PI Apply Tool Error]: ${errApply.message}`);
              applyResult = { success: false, error: errApply.message, message: `আবেদন জমা দিতে সমস্যা হয়েছে: ${errApply.message}` };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'apply_banglarbhumi_ror_pi',
                    response: {
                      name: 'apply_banglarbhumi_ror_pi',
                      content: applyResult
                    }
                  }
                }]
              }
            ];

            const turn2Payload = {
              ...payload,
              contents: turn2Contents
            };

            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 30000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                const latencyMs = Date.now() - startTime;
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini RoR/PI Apply Tool Turn 2 Error]: ${errTurn2.message}`);
              if (applyResult && applyResult.message) {
                return { success: true, reply: applyResult.message, keyUsed: keyMasked, modelUsed: model };
              }
            }
          }

          // 100% AI-Driven: Handle check_eci_voter_card function invocation dynamically
          if (functionCall && functionCall.name === 'check_eci_voter_card') {
            const epicNum = (functionCall.args?.epic_number || '').trim().toUpperCase();
            logger.info(`[Gemini Voter Tool] AI dynamically invoked check_eci_voter_card for EPIC: "${epicNum}"`);
            let voterResult = { success: false, error: 'Could not fetch voter information' };
            let fallbackFormatted = '';
            try {
              const voterService = require('./voter.service');
              const vRes = await voterService.searchVoter(epicNum);
              if (vRes && vRes.success && vRes.voter) {
                voterResult = { success: true, voter: vRes.voter };
                fallbackFormatted = voterService.formatVoterCard(vRes.voter);
              } else {
                voterResult = { success: false, error: vRes?.message || 'Voter record not found' };
                fallbackFormatted = vRes?.message || `ভোটার তালিকায় ${epicNum} নম্বরের কোনো রেকর্ড পাওয়া যায়নি।`;
              }
            } catch (errVoter) {
              logger.warn(`[Gemini Voter Tool Error]: ${errVoter.message}`);
              voterResult = { success: false, error: errVoter.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'check_eci_voter_card',
                    response: {
                      name: 'check_eci_voter_card',
                      content: voterResult
                    }
                  }
                }]
              }
            ];

            try {
              const payload2 = {
                ...payload,
                contents: turn2Contents,
                generationConfig: {
                  ...payload.generationConfig,
                  temperature: 0.3,
                  maxOutputTokens: this.getModelMaxOutputTokens(model, 'general')
                }
              };

              const t2Start = Date.now();
              const res2 = await axios.post(endpoint, payload2, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 30000
              });
              const latencyMs = Date.now() - t2Start;

              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Voter Tool Turn 2 Error]: ${errTurn2.message}`);
              if (fallbackFormatted) {
                return { success: true, reply: fallbackFormatted, keyUsed: keyMasked, modelUsed: model };
              }
            }
          }

          // 100% AI-Driven: Handle calculate_vedic_astrology function invocation dynamically
          if (functionCall && functionCall.name === 'calculate_vedic_astrology') {
            const dob = (functionCall.args?.dob || '').trim();
            const tob = (functionCall.args?.tob || '12:00').trim();
            const pob = (functionCall.args?.pob || 'Balichak, Paschim Medinipur').trim();
            logger.info(`[Gemini Astrology Tool] AI dynamically invoked calculate_vedic_astrology for DOB: "${dob}", TOB: "${tob}", POB: "${pob}"`);

            let astroResult = { success: false, error: 'Could not calculate astrology details' };
            try {
              const astrologyService = require('./astrology.service');
              astroResult = await astrologyService.calculateForAiTool({ dob, tob, pob });
            } catch (errAstro) {
              logger.warn(`[Gemini Astrology Tool Error]: ${errAstro.message}`);
              astroResult = { success: false, error: errAstro.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'calculate_vedic_astrology',
                    response: {
                      name: 'calculate_vedic_astrology',
                      content: astroResult
                    }
                  }
                }]
              }
            ];

            try {
              const payload2 = {
                ...payload,
                contents: turn2Contents,
                generationConfig: {
                  ...payload.generationConfig,
                  temperature: 0.3,
                  maxOutputTokens: this.getModelMaxOutputTokens(model, 'general')
                }
              };

              const t2Start = Date.now();
              const res2 = await axios.post(endpoint, payload2, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 30000
              });
              const latencyMs = Date.now() - t2Start;

              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Astrology Tool Turn 2 Error]: ${errTurn2.message}`);
            }
          }

          // 100% AI-Driven Office Portal: list_office_portal_documents (strictly admin sessions)
          if (functionCall && functionCall.name === 'list_office_portal_documents' && apiCtx.isOwnerAdmin) {
            const customerPhone = functionCall.args?.customer_phone || senderPhone;
            logger.info(`[Gemini Office Tool] AI dynamically invoked list_office_portal_documents for phone: "${customerPhone}" (caller: "${senderPhone}")`);

            let listRes = { found: false, documents: [] };
            try {
              const officeCustomerService = require('./officeCustomer.service');
              listRes = await officeCustomerService.listCustomerFiles(customerPhone, sessionId, senderPhone);
            } catch (errOff) {
              logger.warn(`[Gemini Office Tool Error]: ${errOff.message}`);
              listRes = { found: false, error: errOff.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'list_office_portal_documents',
                    response: {
                      name: 'list_office_portal_documents',
                      content: listRes
                    }
                  }
                }]
              }
            ];

            const turn2Payload = { ...payload, contents: turn2Contents };
            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 18000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const latencyMs = Date.now() - startTime;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Office Tool Turn 2 Error]: ${errTurn2.message}`);
            }
          }

          // 100% AI-Driven Office Portal: send_office_portal_document (strictly admin sessions)
          if (functionCall && functionCall.name === 'send_office_portal_document' && apiCtx.isOwnerAdmin) {
            const customerPhone = functionCall.args?.customer_phone || senderPhone;
            const docQuery = functionCall.args?.document_query || functionCall.args?.document_id;
            const docType = functionCall.args?.document_type || null;
            logger.info(`[Gemini Office Tool] AI dynamically invoked send_office_portal_document for phone: "${customerPhone}", query: "${docQuery}" (caller: "${senderPhone}")`);

            let deliveryRes = { status: 'failed', message: 'Could not deliver document' };
            try {
              const officeCustomerService = require('./officeCustomer.service');
              const docItem = await officeCustomerService.getCustomerFileForDelivery(customerPhone, docQuery, sessionId, docType, senderPhone);
              if (docItem && docItem.found && docItem.filePath) {
                const targetJid = remoteJid || (customerPhone ? `${officeCustomerService.normalizeTo10Digits(customerPhone)}@s.whatsapp.net` : null);
                if (targetJid && sessionId) {
                  const baileysService = require('./baileys.service');
                  await baileysService.sendMediaMessage(
                    sessionId,
                    targetJid,
                    docItem.type || 'document',
                    docItem.filePath,
                    docItem.caption || '',
                    docItem.fileName || 'document.pdf'
                  );
                  deliveryRes = {
                    status: 'sent',
                    documentTitle: docItem.documentTitle,
                    fileName: docItem.fileName,
                    message: `Document ${docItem.documentTitle} (${docItem.fileName}) successfully sent directly to user's WhatsApp chat.`
                  };
                  logger.info(`[Gemini Office Tool] Successfully delivered ${docItem.fileName} to ${targetJid}`);
                } else {
                  deliveryRes = { status: 'error', error: 'Target JID or Session not available for delivery' };
                }
              } else if (docItem?.unauthorized) {
                deliveryRes = { status: 'unauthorized', error: docItem.error || 'Security policy violation: You can only request documents registered under your own phone number.' };
              } else {
                deliveryRes = { status: 'not_found', error: docItem?.error || 'Document file not found on disk' };
              }
            } catch (errDoc) {
              logger.warn(`[Gemini Office Tool Delivery Error]: ${errDoc.message}`);
              deliveryRes = { status: 'error', error: errDoc.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'send_office_portal_document',
                    response: {
                      name: 'send_office_portal_document',
                      content: deliveryRes
                    }
                  }
                }]
              }
            ];

            const turn2Payload = { ...payload, contents: turn2Contents };
            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 18000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const latencyMs = Date.now() - startTime;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Office Tool Turn 2 Error]: ${errTurn2.message}`);
            }

            if (deliveryRes.status === 'sent') {
              const friendlyConfirmation = `📄 আপনার অনুরোধ অনুযায়ী *${deliveryRes.documentTitle}* (${deliveryRes.fileName}) সরাসরি পাঠিয়ে দেওয়া হয়েছে! একটু চেক করে দেখে নিন। 😊`;
              return { success: true, reply: friendlyConfirmation, keyUsed: keyMasked, modelUsed: model };
            }
          }

          // 100% AI-Driven Office Portal: read_office_portal_document_content (strictly admin sessions)
          if (functionCall && functionCall.name === 'read_office_portal_document_content' && apiCtx.isOwnerAdmin) {
            const customerPhone = functionCall.args?.customer_phone || senderPhone;
            const docQuery = functionCall.args?.document_query;
            const question = functionCall.args?.question || promptText;
            logger.info(`[Gemini Office Tool] AI dynamically invoked read_office_portal_document_content for phone: "${customerPhone}", query: "${docQuery}", question: "${question}" (caller: "${senderPhone}")`);

            let inspectRes = { found: false, error: 'Could not inspect document' };
            try {
              const officeCustomerService = require('./officeCustomer.service');
              inspectRes = await officeCustomerService.inspectCustomerDocumentContent(customerPhone, docQuery, question, sessionId, senderPhone);
            } catch (errInspect) {
              logger.warn(`[Gemini Office Tool Inspection Error]: ${errInspect.message}`);
              inspectRes = { found: false, error: errInspect.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'read_office_portal_document_content',
                    response: {
                      name: 'read_office_portal_document_content',
                      content: inspectRes
                    }
                  }
                }]
              }
            ];

            const turn2Payload = { ...payload, contents: turn2Contents };
            try {
              const res2 = await axios.post(endpoint, turn2Payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 25000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = turn2Candidate?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const latencyMs = Date.now() - startTime;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                const formattedReply = formatWhatsAppText(turn2Text);
                return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Office Tool Turn 2 Error]: ${errTurn2.message}`);
              if (inspectRes && inspectRes.found && inspectRes.extractedAnswer) {
                return {
                  success: true,
                  reply: formatWhatsAppText(inspectRes.extractedAnswer),
                  keyUsed: keyMasked,
                  modelUsed: model
                };
              }
            }
          }

          // 100% AI-Driven: Handle notify_human_agent function invocation dynamically (NO chat pause!)
          if (functionCall && functionCall.name === 'notify_human_agent' && humanAgentInfo?.human_agent_phone) {
            const customerName = (functionCall.args?.customer_name || 'Unknown').trim();
            const topic = (functionCall.args?.topic || 'Customer Support / Enquiry').trim();
            const completeSummary = (functionCall.args?.complete_summary || 'Customer requested human agent assistance.').trim();
            const urgency = (functionCall.args?.urgency || 'normal').trim().toUpperCase();
            const customerPhone = String(options?.senderPhone || '').replace(/[^0-9]/g, '') || String(options?.remoteJid || '').split('@')[0];
            const agentPhones = [...new Set(
              String(humanAgentInfo.human_agent_phone)
                .split(/[,\n;]+/)
                .map(p => p.replace(/[^0-9]/g, '').trim())
                .filter(p => p.length >= 8 && p.length <= 15)
            )];

            if (!this.humanHandoffCooldowns) this.humanHandoffCooldowns = new Map();
            const cooldownKey = `${sessionId}:${customerPhone}`;
            const lastNotifiedAt = this.humanHandoffCooldowns.get(cooldownKey) || 0;
            let handoffResult = { success: true, notified: false, reason: 'Cooldown active (already notified recently)' };

            if (Date.now() - lastNotifiedAt > 2 * 60 * 1000 && agentPhones.length > 0) {
              try {
                this.humanHandoffCooldowns.set(cooldownKey, Date.now());
                const recentTranscript = [
                  ...safeHistory.slice(-6).map(h => `${h.role === 'model' ? '🤖 Bot' : '👤 Customer'}: ${(h.parts?.[0]?.text || '').substring(0, 220)}`),
                  `👤 Customer: ${String(promptText || '').substring(0, 220)}`
                ].filter(Boolean).join('\n');

                const briefingLines = [
                  `🔔 *HUMAN AGENT HANDOFF ALERT*`,
                  `━━━━━━━━━━━━━━━━━━━━━`,
                  `📱 *Session:* ${humanAgentInfo.name || sessionId} (+${humanAgentInfo.phone_number || 'N/A'})`,
                  `👤 *Customer Name:* ${customerName}`,
                  `📞 *Customer Phone:* +${customerPhone}`,
                  `🔗 *Direct Chat:* https://wa.me/${customerPhone}`,
                  `📌 *Topic:* ${topic}`,
                  `⚡ *Urgency:* ${urgency}`,
                  ``,
                  `📝 *Complete AI Summary:*`,
                  completeSummary,
                  ``,
                  `💬 *Recent Conversation:*`,
                  recentTranscript,
                  ``,
                  `ℹ️ _AI auto-reply remains active (chat is NOT paused)._`
                ];

                const briefingText = briefingLines.join('\n');
                const baileysService = require('./baileys.service');
                const notifiedAgents = [];
                for (let idx = 0; idx < agentPhones.length; idx++) {
                  const ap = agentPhones[idx];
                  try {
                    await baileysService.sendTextMessage(sessionId, ap, briefingText);
                    notifiedAgents.push(ap);
                    if (idx < agentPhones.length - 1) {
                      await new Promise(r => setTimeout(r, 400));
                    }
                  } catch (singleErr) {
                    logger.warn(`[Human Agent Handoff] Failed sending to +${ap}: ${singleErr.message}`);
                  }
                }
                logger.info(`✓ [Human Agent Handoff] Sent complete briefing for +${customerPhone} to ${notifiedAgents.length}/${agentPhones.length} agent(s): ${notifiedAgents.join(', ')} (Session: ${sessionId})`);
                handoffResult = { success: notifiedAgents.length > 0, notified: notifiedAgents.length > 0, agent_phones: notifiedAgents };
              } catch (notifyErr) {
                logger.warn(`[Human Agent Handoff Send Error]: ${notifyErr.message}`);
                handoffResult = { success: false, error: notifyErr.message };
              }
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'notify_human_agent',
                    response: {
                      name: 'notify_human_agent',
                      content: handoffResult
                    }
                  }
                }]
              }
            ];

            try {
              const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 20000
              });
              const turn2Candidate = res2.data?.candidates?.[0];
              const turn2Text = (turn2Candidate?.content?.parts || [])
                .filter(p => !p.thought && typeof p.text === 'string' && p.text.trim())
                .map(p => p.text)
                .join('\n')
                .trim();
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                const latencyMs = Date.now() - startTime;
                const usageMeta = res2.data?.usageMetadata || {};
                await this.recordKeyUsage(keyMasked, model, true, null, {
                  sessionId,
                  taskType: 'CHAT_AUTO_REPLY',
                  promptTokens: usageMeta.promptTokenCount || 0,
                  candidatesTokens: usageMeta.candidatesTokenCount || 0,
                  totalTokens: usageMeta.totalTokenCount || 0,
                  latencyMs
                });
                return { success: true, reply: formatWhatsAppText(turn2Text), keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errTurn2) {
              logger.warn(`[Gemini Human Agent Turn 2 Error]: ${errTurn2.message}`);
            }
          }

          // 100% AI-Driven: Handle pause_chat_for_user (10-minute temporary sleep mode)
          if (functionCall && functionCall.name === 'pause_chat_for_user') {
            const customerPhone = String(options?.senderPhone || '').replace(/[^0-9]/g, '') || String(options?.remoteJid || '').split('@')[0];
            const pauseReason = (functionCall.args?.reason || 'User asked to pause replies').trim();
            try {
              const baileysService = require('./baileys.service');
              await baileysService.setChatSleep(sessionId, customerPhone, 10 * 60 * 1000);
              logger.info(`😴 [AI Sleep Mode] Activated 10-minute sleep for +${customerPhone} in session ${sessionId} (Reason: ${pauseReason})`);
            } catch (sleepErr) {
              logger.warn(`[AI Sleep Mode Error]: ${sleepErr.message}`);
            }

            const turn2SleepContents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'pause_chat_for_user',
                    response: {
                      name: 'pause_chat_for_user',
                      content: { success: true, paused_minutes: 10, note: 'Automated replies paused for 10 minutes. Give one brief, polite apology now.' }
                    }
                  }
                }]
              }
            ];

            try {
              const res2Sleep = await axios.post(endpoint, { ...payload, contents: turn2SleepContents }, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 20000
              });
              const turn2SleepCandidate = res2Sleep.data?.candidates?.[0];
              const turn2SleepText = (turn2SleepCandidate?.content?.parts || [])
                .filter(p => !p.thought && typeof p.text === 'string' && p.text.trim())
                .map(p => p.text)
                .join('\n')
                .trim();
              if (turn2SleepText) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                return { success: true, reply: formatWhatsAppText(turn2SleepText), keyUsed: keyMasked, modelUsed: model };
              }
            } catch (errSleepTurn2) {
              logger.warn(`[Gemini Sleep Turn 2 Error]: ${errSleepTurn2.message}`);
            }
          }

          const finishReason = candidate?.finishReason;
          if (finishReason && finishReason !== 'STOP') {
            logger.warn(`[Gemini Text] Non-STOP finishReason="${finishReason}" from ${model} (Key ${keyMasked})`);
          }

          const rawReply = parts
            .filter(p => !p.thought && typeof p.text === 'string' && p.text.trim())
            .map(p => p.text)
            .join('\n')
            .trim();

          if (finishReason && ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(finishReason) && rawReply.length < 150) {
            logger.warn(`[Gemini Text] Truncated/blocked response (${finishReason}, ${rawReply.length} chars) from ${model}. Retrying next model...`);
            await this.recordKeyUsage(keyMasked, model, false, `Truncated due to ${finishReason}`);
            continue;
          }

          if (rawReply) {
            // Advance next key index for this session to start right after this successful key
            this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
            this.keyIndex = (currentKeyIdx + 1) % keys.length;
            const latencyMs = Date.now() - startTime;
            const usageMeta = response.data?.usageMetadata || {};
            await this.recordKeyUsage(keyMasked, model, true, null, {
              sessionId,
              taskType: 'CHAT_AUTO_REPLY',
              promptTokens: usageMeta.promptTokenCount || 0,
              candidatesTokens: usageMeta.candidatesTokenCount || 0,
              totalTokens: usageMeta.totalTokenCount || 0,
              latencyMs
            });
            const formattedReply = formatWhatsAppText(rawReply);
            return { success: true, reply: formattedReply, keyUsed: keyMasked, modelUsed: model };
          }
        } catch (err) {
          lastError = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Fail] Key (${keyMasked} #${currentKeyIdx + 1}) Model (${model}): ${lastError}`);
          const latencyMs = Date.now() - (typeof startTime !== 'undefined' ? startTime : Date.now());
          await this.recordKeyUsage(keyMasked, model, false, lastError, {
            sessionId,
            taskType: 'CHAT_AUTO_REPLY',
            latencyMs
          });
        }
      }
    }

    // Automatic Failover: When all Gemini keys/models fail (e.g. Rate Limit / 429), switch to Cloudflare Llama 3.3 70B
    logger.warn(`[Gemini Failover Triggered] All Gemini keys/models exhausted. Falling back to Cloudflare Llama 3.3 70B...`);
    try {
      const llamaFallback = await this.generateCloudflareLlamaBackup(promptText, safeHistory, systemInstruction, toolContext);
      if (llamaFallback && llamaFallback.success) {
        logger.info(`✓ [Llama Backup Failover Success] Generated auto-reply via Cloudflare Llama 3.3 70B`);
        return llamaFallback;
      }
    } catch (llamaErr) {
      logger.error(`[Llama Backup Failover Error]: ${llamaErr.message}`);
    }

    return { success: false, error: lastError };
  }

  /**
   * Multimodal Vision Response Generator (processes photos + caption prompt)
   * @param {string} promptText - User caption or question
   * @param {string} imageBase64 - Base64 encoded image string
   * @param {string} mimeType - Image mime type e.g. 'image/jpeg'
   * @param {Array} conversationHistory - Optional history turns
   * @param {string|null} userSummaryText - Persistent long-term user profile summary
   * @param {object|string} [options] - { sessionId, customPersona } or sessionId
   * @returns {Promise<string|null>}
   */
  async generateResponseWithImage(promptText, imageBase64, mimeType = 'image/jpeg', conversationHistory = [], userSummaryText = null, options = {}) {
    const { sessionId, customPersona } = this._normalizeOptions(options);
    const keys = await this.getApiKeys(sessionId);
    if (keys.length === 0) return null;

    const contextKey = sessionId || 'global';
    let sessionKeyIdx = this.getStartingKeyIndex(contextKey, keys.length);

    const modelCandidates = await this.getModelCandidates('fast');

    const nowIST = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'full',
      timeStyle: 'medium'
    });

    const systemInstruction = await this.getSystemInstruction({ sessionId, customPersona, mode: 'vision', nowIST, userSummaryText });

    const safeHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    const currentParts = [];

    if (promptText) {
      currentParts.push({
        text: `The user sent this photo with the message/caption: "${promptText}"

CRITICAL INSTRUCTIONS:
1. Question Papers, Exams & Problem-Solving:
   - If the photo contains questions, an exam/test paper, math/science problems, MCQs, homework, or exercises, and the user asks to solve or answer them (e.g. caption says "solve these questions", "solve this", "উত্তর দাও", "সমাধান করো", "help me solve", or any subject question):
     YOU MUST SOLVE EACH AND EVERY VISIBLE QUESTION STEP-BY-STEP AND PROVIDE COMPLETE, ACCURATE ANSWERS.
     - Exam Hall Approach / Shortcuts: If the user requests "exam hall approach", "shortcut", "fast method", or "trick", provide the fastest smart exam hall technique (elimination, ratio, direct formula) first for speed.
     - For Multiple Choice (MCQs): Output Question No. -> Correct Option & Answer -> Quick clear reasoning.
     - For Math/Science Calculations: Show clean calculation, and highlight the final answer.
     - For Short/Broad questions: Provide clear, accurate, complete answers.
   - If the user asked another specific question or request in the caption, answer it directly, accurately, and thoroughly based on the photo.
2. WhatsApp Friendly Formatting & Math Symbols:
   - NEVER output raw LaTeX syntax (e.g. \\times, \\div, \\Rightarrow, \\ge, \\le, \\approx, \\frac, $).
   - Use clean Unicode symbols directly (×, ÷, →, ≥, ≤, ≈, %, ₹, √) so formulas look 100% clean and readable on WhatsApp.
   - Use clear WhatsApp bold formatting (such as *1.*, *2.*, *সঠিক উত্তর:*).
3. Anti-Hallucination: Do NOT bring unrelated past conversation history into this image response unless the photo itself depicts it.
4. 100% Complete Optical Character Recognition (OCR) & Full Verbatim Details:
   - STRICT BAN ON SUMMARIZATION: Do NOT summarize, shorten, or condense the content under any circumstances!
   - Extract and transcribe 100% full, unabridged, verbatim details of all visible text, questions, numbers, formulas, options, tables, memo numbers, dates, circular codes, stamps, signatures, and clauses.
   - Capture every single line, word, number, and character exactly as printed or written without omitting anything.

Output your response strictly in the following format:
[PHOTO_SUMMARY]
<100% complete, unabridged, verbatim OCR transcription of all visible text, questions, numbers, tables, formulas, memo codes, dates, and clauses without any summarization or omission>
[REPLY]
<Your complete step-by-step solutions or natural, fluid, and helpful WhatsApp chat response>`
      });
    } else {
      currentParts.push({
        text: `The user sent this photo without a caption.

CRITICAL INSTRUCTIONS:
1. Visual & Text Inspection & Auto Problem-Solving:
   - Examine the photo carefully.
   - If the photo is a question paper, quiz, test, math problem, or homework, SOLVE all visible questions step-by-step and provide clear, complete answers.
   - If it is a general photo, scene, bill, or object, respond naturally in a friendly, human-like WhatsApp message (in clean Bengali script) discussing what is shown, noting any calculation errors, expired dates, or notable details. Avoid rigid robotic template headings.
2. 100% Complete Optical Character Recognition (OCR) & Full Verbatim Details:
   - STRICT BAN ON SUMMARIZATION: Do NOT summarize, shorten, or condense the content under any circumstances!
   - Extract and transcribe 100% full, unabridged, verbatim details of all visible text, questions, numbers, formulas, options, tables, memo numbers, dates, circular codes, stamps, signatures, and clauses.
   - Capture every single line, word, number, and character exactly as printed or written without omitting anything.

Output your response strictly in the following format:
[PHOTO_SUMMARY]
<100% complete, unabridged, verbatim OCR transcription of all visible text, questions, numbers, tables, formulas, memo codes, dates, and clauses without any summarization or omission>
[REPLY]
<Your natural, human-like conversational reply or complete problem solutions>`
      });
    }

    currentParts.push({
      inline_data: {
        mime_type: mimeType || 'image/jpeg',
        data: imageBase64
      }
    });

    const contents = [
      ...safeHistory,
      {
        role: 'user',
        parts: currentParts
      }
    ];

    const groundingTools = await this.buildGroundingTools(true);
    const useMaps = await this.isMapsGroundingEnabled();
    const useSearch = await this.isSearchGroundingEnabled();

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (sessionKeyIdx + i) % keys.length;
      const key = keys[currentKeyIdx];
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;

          const payload = {
            system_instruction: {
              parts: [{ text: systemInstruction }]
            },
            contents,
            generationConfig: {
              temperature: 0.2,
              topP: 0.95,
              maxOutputTokens: this.getModelMaxOutputTokens(model, 'vision')
            },
            safetySettings: [
              { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
              { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
              { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
              { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' }
            ]
          };

          if (groundingTools) {
            payload.tools = groundingTools;
          }

          let response;
          try {
            response = await axios.post(endpoint, payload, {
              headers: { 'Content-Type': 'application/json' },
              timeout: 25000
            });
          } catch (postErr) {
            if (payload.tools) {
              const fallbackPayload = { ...payload };
              delete fallbackPayload.tools;
              response = await axios.post(endpoint, fallbackPayload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 20000
              });
            } else {
              throw postErr;
            }
          }

          const candidate = response.data?.candidates?.[0];
          const parts = candidate?.content?.parts || [];
          const functionCall = parts.find(p => p.functionCall)?.functionCall;

          // 100% AI-Driven: calculate_vedic_astrology in Vision mode
          if (functionCall && functionCall.name === 'calculate_vedic_astrology') {
            const dob = (functionCall.args?.dob || '').trim();
            const tob = (functionCall.args?.tob || '12:00').trim();
            const pob = (functionCall.args?.pob || 'Balichak, Paschim Medinipur').trim();
            logger.info(`[Gemini Vision Astrology Tool] AI dynamically invoked calculate_vedic_astrology for DOB: "${dob}", TOB: "${tob}", POB: "${pob}"`);

            let astroResult = { success: false, error: 'Could not calculate astrology details' };
            try {
              const astrologyService = require('./astrology.service');
              astroResult = await astrologyService.calculateForAiTool({ dob, tob, pob });
            } catch (errAstro) {
              logger.warn(`[Gemini Vision Astrology Tool Error]: ${errAstro.message}`);
              astroResult = { success: false, error: errAstro.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'calculate_vedic_astrology',
                    response: {
                      name: 'calculate_vedic_astrology',
                      content: astroResult
                    }
                  }
                }]
              }
            ];

            try {
              const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 25000
              });
              const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                await this.recordKeyUsage(keyMasked, model, true, null);
                return {
                  reply: formatWhatsAppText(turn2Text),
                  photoSummary: null
                };
              }
            } catch (e2) {
              logger.warn(`[Gemini Vision Astrology Tool Turn 2 Error]: ${e2.message}`);
              if (astroResult && astroResult.success) {
                const astrologyService = require('./astrology.service');
                return {
                  reply: astrologyService.formatKundliReport(astroResult),
                  photoSummary: null
                };
              }
            }
          }

          const finishReason = candidate?.finishReason;
          if (finishReason && finishReason !== 'STOP') {
            logger.warn(`[Gemini Vision] Non-STOP finishReason="${finishReason}" from ${model} (Key ${keyMasked})`);
          }

          const rawReply = parts
            .filter(p => !p.thought && typeof p.text === 'string' && p.text.trim())
            .map(p => p.text)
            .join('\n')
            .trim();

          if (finishReason && ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(finishReason) && rawReply.length < 150) {
            logger.warn(`[Gemini Vision] Truncated/blocked response (${finishReason}, ${rawReply.length} chars) from ${model}. Retrying next model...`);
            await this.recordKeyUsage(keyMasked, model, false, `Truncated due to ${finishReason}`);
            continue;
          }

          if (rawReply) {
            let photoSummary = null;
            let reply = rawReply;

            const sumMatch = rawReply.match(/(?:\*{0,2}\[PHOTO_SUMMARY\]\*{0,2}[:\s]*)([\s\S]*?)(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
            if (sumMatch) {
              photoSummary = sumMatch[1].trim();
              reply = sumMatch[2].trim();
            } else {
              const replyOnly = rawReply.match(/(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
              if (replyOnly) reply = replyOnly[1].trim();
            }

            // Fallback if reply is empty but photoSummary or raw text exists
            if (!reply || !reply.trim()) {
              if (photoSummary) {
                reply = `নমস্কার! ছবিতে উল্লেখিত বিষয়বস্তু:\n"${photoSummary}"`;
              } else {
                reply = rawReply.replace(/\[(?:PHOTO_SUMMARY|REPLY)\]/gi, '').trim() || 'আপনার পাঠানো ছবি পেয়েছি।';
              }
            }

            // Advance keyIndex to the next key after the successful one
            this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
            this.keyIndex = (currentKeyIdx + 1) % keys.length;
            await this.recordKeyUsage(keyMasked, model, true, null);
            return {
              reply: formatWhatsAppText(reply),
              photoSummary: photoSummary ? photoSummary.trim() : null
            };
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Vision Fail] Key (${keyMasked} #${currentKeyIdx + 1}) Model (${model}): ${errMsg}`);
          await this.recordKeyUsage(keyMasked, model, false, errMsg);
        }
      }
    }

    return null;
  }

  /**
   * Multimodal Vision Response Generator for Batch of Multiple Images sent together
   * @param {string} promptText 
   * @param {Array<{ imageBase64: string, mimeType: string }>} imagesArray 
   * @param {Array} conversationHistory 
   * @param {string|null} userSummaryText
   * @param {object|string} [options] - { sessionId, customPersona } or sessionId
   * @returns {Promise<{ reply: string, photoSummary: string|null }|null>}
   */
  async generateResponseWithMultipleImages(promptText, imagesArray, conversationHistory = [], userSummaryText = null, options = {}) {
    if (!imagesArray || imagesArray.length === 0) return null;

    const { sessionId, customPersona } = this._normalizeOptions(options);
    const keys = await this.getApiKeys(sessionId);
    if (keys.length === 0) return null;

    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;

    const rotatedKeys = [
      ...keys.slice(startIndex),
      ...keys.slice(0, startIndex)
    ];

    const modelCandidates = (options && Array.isArray(options.modelCandidates) && options.modelCandidates.length > 0)
      ? options.modelCandidates
      : await this.getModelCandidates('fast');

    const nowIST = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'full',
      timeStyle: 'medium'
    });

    const systemInstruction = await this.getSystemInstruction({
      sessionId,
      customPersona,
      mode: 'multi_vision',
      nowIST,
      extraInfo: { imagesCount: imagesArray.length },
      userSummaryText
    });

    const safeHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    const currentParts = [];

    const mainPrompt = promptText || `The user sent ${imagesArray.length} photos together. Analyze all ${imagesArray.length} photos, extract all tabular data/lists from every photo, and merge them into a single consolidated table inside a \`\`\`csv code block.`;
    currentParts.push({
      text: `${mainPrompt}

Output your response strictly in the following format:
[PHOTO_SUMMARY]
<Concise factual summary of key items/lists extracted across all photos>
[REPLY]
<Your conversational WhatsApp response and/or csv block>`
    });

    for (const img of imagesArray) {
      currentParts.push({
        inline_data: {
          mime_type: img.mimeType || 'image/jpeg',
          data: img.imageBase64
        }
      });
    }

    const contents = [
      ...safeHistory,
      {
        role: 'user',
        parts: currentParts
      }
    ];

    for (const key of rotatedKeys) {
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;

          const response = await axios.post(
            endpoint,
            {
              system_instruction: {
                parts: [{ text: systemInstruction }]
              },
              contents,
              generationConfig: {
                temperature: 0.2,
                topP: 0.95,
                maxOutputTokens: 4096
              }
            },
            { headers: { 'Content-Type': 'application/json' }, timeout: 40000 }
          );

          const rawReply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawReply) {
            let photoSummary = null;
            let reply = rawReply;

            const sumMatch = rawReply.match(/(?:\*{0,2}\[PHOTO_SUMMARY\]\*{0,2}[:\s]*)([\s\S]*?)(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
            if (sumMatch) {
              photoSummary = sumMatch[1].trim();
              reply = sumMatch[2].trim();
            } else {
              const replyOnly = rawReply.match(/(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
              if (replyOnly) reply = replyOnly[1].trim();
            }

            // Fallback if reply is empty but photoSummary or raw text exists
            if (!reply || !reply.trim()) {
              if (photoSummary) {
                reply = `নমস্কার! ছবিতে উল্লেখিত বিষয়বস্তু:\n"${photoSummary}"`;
              } else {
                reply = rawReply.replace(/\[(?:PHOTO_SUMMARY|REPLY)\]/gi, '').trim() || 'আপনার পাঠানো ছবিগুলো পেয়েছি।';
              }
            }

            await this.recordKeyUsage(keyMasked, model, true, null);
            return {
              reply: formatWhatsAppText(reply),
              photoSummary: photoSummary ? photoSummary.replace(/[\n\r]+/g, ' ').trim() : null
            };
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Multi-Vision Fail] Model (${model}): ${errMsg}`);
          await this.recordKeyUsage(keyMasked, model, false, errMsg);
        }
      }
    }

    return null;
  }

  /**
   * Multimodal Video Response Generator (processes WhatsApp videos <= 20MB)
   * @param {string} caption - User caption / prompt text
   * @param {string} videoBase64 - Base64 encoded video string
   * @param {string} mimeType - Video mime type e.g. 'video/mp4'
   * @param {Array} conversationHistory - Optional conversation history
   * @param {string|null} userSummaryText - Persistent long-term user profile summary
   * @param {object|string} [options] - { sessionId, customPersona } or sessionId
   * @returns {Promise<{ reply: string, videoSummary: string|null }|null>}
   */
  async generateResponseWithVideo(caption, videoBase64, mimeType = 'video/mp4', conversationHistory = [], userSummaryText = null, options = {}) {
    if (!videoBase64) return null;

    const { sessionId, customPersona } = this._normalizeOptions(options);
    const keys = await this.getApiKeys(sessionId);
    if (keys.length === 0) return null;

    const contextKey = sessionId || 'global';
    let sessionKeyIdx = this.getStartingKeyIndex(contextKey, keys.length);

    const modelCandidates = await this.getModelCandidates('fast');

    const nowIST = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'full',
      timeStyle: 'medium'
    });

    let cleanMime = mimeType ? mimeType.split(';')[0].trim() : 'video/mp4';
    if (!cleanMime || cleanMime === 'video/3gp') cleanMime = 'video/3gpp';

    const systemInstruction = await this.getSystemInstruction({
      sessionId,
      customPersona,
      mode: 'video',
      nowIST,
      userSummaryText
    });

    const safeHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    const currentParts = [
      {
        text: `Please watch and listen to this attached user video carefully:
1. Examine the visual actions, scenes, objects, text, persons, and audio/speech in the video.
2. If the user provided a question or instruction: "${caption || 'Please describe and summarize this video'}", answer it thoroughly, politely, and accurately.
3. If no specific question was given, provide a polite, natural, helpful WhatsApp response summarizing or discussing the video in the user's language.

Output your response strictly in the following format:
[VIDEO_SUMMARY]
<Concise factual summary of what happened in the video>
[REPLY]
<Your conversational WhatsApp response to the user>`
      },
      {
        inline_data: {
          mime_type: cleanMime,
          data: videoBase64
        }
      }
    ];

    const contents = [
      ...safeHistory,
      {
        role: 'user',
        parts: currentParts
      }
    ];

    const groundingTools = await this.buildGroundingTools(true);
    const useMaps = await this.isMapsGroundingEnabled();
    const useSearch = await this.isSearchGroundingEnabled();

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (sessionKeyIdx + i) % keys.length;
      const key = keys[currentKeyIdx];
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;

          const payload = {
            system_instruction: {
              parts: [{ text: systemInstruction }]
            },
            contents,
            generationConfig: {
              temperature: 0.3,
              topP: 0.95,
              maxOutputTokens: 2048
            }
          };

          if (groundingTools) {
            payload.tools = groundingTools;
          }

          let response;
          try {
            response = await axios.post(endpoint, payload, {
              headers: { 'Content-Type': 'application/json' },
              timeout: 60000
            });
          } catch (postErr) {
            if (payload.tools) {
              const fallbackPayload = { ...payload };
              delete fallbackPayload.tools;
              response = await axios.post(endpoint, fallbackPayload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 50000
              });
            } else {
              throw postErr;
            }
          }

          const candidate = response.data?.candidates?.[0];
          const parts = candidate?.content?.parts || [];
          const functionCall = parts.find(p => p.functionCall)?.functionCall;

          // 100% AI-Driven: calculate_vedic_astrology in Vision mode
          if (functionCall && functionCall.name === 'calculate_vedic_astrology') {
            const dob = (functionCall.args?.dob || '').trim();
            const tob = (functionCall.args?.tob || '12:00').trim();
            const pob = (functionCall.args?.pob || 'Balichak, Paschim Medinipur').trim();
            logger.info(`[Gemini Vision Astrology Tool] AI dynamically invoked calculate_vedic_astrology for DOB: "${dob}", TOB: "${tob}", POB: "${pob}"`);

            let astroResult = { success: false, error: 'Could not calculate astrology details' };
            try {
              const astrologyService = require('./astrology.service');
              astroResult = await astrologyService.calculateForAiTool({ dob, tob, pob });
            } catch (errAstro) {
              logger.warn(`[Gemini Vision Astrology Tool Error]: ${errAstro.message}`);
              astroResult = { success: false, error: errAstro.message };
            }

            const turn2Contents = [
              ...contents,
              candidate.content,
              {
                role: 'user',
                parts: [{
                  functionResponse: {
                    name: 'calculate_vedic_astrology',
                    response: {
                      name: 'calculate_vedic_astrology',
                      content: astroResult
                    }
                  }
                }]
              }
            ];

            try {
              const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 25000
              });
              const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
              if (turn2Text) {
                this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                this.keyIndex = (currentKeyIdx + 1) % keys.length;
                await this.recordKeyUsage(keyMasked, model, true, null);
                return {
                  reply: formatWhatsAppText(turn2Text),
                  photoSummary: null
                };
              }
            } catch (e2) {
              logger.warn(`[Gemini Vision Astrology Tool Turn 2 Error]: ${e2.message}`);
              if (astroResult && astroResult.success) {
                const astrologyService = require('./astrology.service');
                return {
                  reply: astrologyService.formatKundliReport(astroResult),
                  photoSummary: null
                };
              }
            }
          }

          const finishReason = candidate?.finishReason;
          if (finishReason && finishReason !== 'STOP') {
            logger.warn(`[Gemini Vision] Non-STOP finishReason="${finishReason}" from ${model} (Key ${keyMasked})`);
          }

          const rawReply = parts
            .filter(p => !p.thought && typeof p.text === 'string' && p.text.trim())
            .map(p => p.text)
            .join('\n')
            .trim();

          if (finishReason && ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(finishReason) && rawReply.length < 150) {
            logger.warn(`[Gemini Vision] Truncated/blocked response (${finishReason}, ${rawReply.length} chars) from ${model}. Retrying next model...`);
            await this.recordKeyUsage(keyMasked, model, false, `Truncated due to ${finishReason}`);
            continue;
          }

          if (rawReply) {
            let videoSummary = null;
            let reply = rawReply;

            const sumMatch = rawReply.match(/(?:\*{0,2}\[VIDEO_SUMMARY\]\*{0,2}[:\s]*)([\s\S]*?)(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
            if (sumMatch) {
              videoSummary = sumMatch[1].trim();
              reply = sumMatch[2].trim();
            } else {
              const replyOnly = rawReply.match(/(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
              if (replyOnly) reply = replyOnly[1].trim();
            }

            this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
            this.keyIndex = (currentKeyIdx + 1) % keys.length;
            await this.recordKeyUsage(keyMasked, model, true, null);
            return {
              reply: formatWhatsAppText(reply),
              videoSummary: videoSummary ? videoSummary.replace(/[\n\r]+/g, ' ').trim() : null
            };
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Video Fail] Model (${model}): ${errMsg}`);
          await this.recordKeyUsage(keyMasked, model, false, errMsg);
        }
      }
    }

    return null;
  }

  /**
   * Multimodal Audio / Voice Note Response Generator (processes WhatsApp voice notes)
   * @param {string} audioBase64 - Base64 encoded audio string
   * @param {string} mimeType - Audio mime type e.g. 'audio/ogg' or 'audio/mp4'
   * @param {Array} conversationHistory - Optional history turns
   * @param {string|null} userSummaryText - Persistent long-term user profile summary
   * @param {object|string} [options] - { sessionId, customPersona } or sessionId
   * @returns {Promise<string|null>}
   */
  /**
   * High-Precision Document OCR & Multi-Page PDF Transcription Utility
   * @param {string} userPrompt
   * @param {string} base64Data
   * @param {string} mimeType
   * @param {string} systemPrompt
   * @param {number} maxTokens
   * @returns {Promise<string|null>}
   */
  async generateUtilityResponseWithImage(userPrompt, base64Data, mimeType = 'application/pdf', systemPrompt = '', maxTokens = 65536, customKeys = null, options = {}) {
    if (!base64Data) return null;

    let keys = [];
    if (Array.isArray(customKeys)) {
      keys = customKeys;
    } else {
      keys = await this.getApiKeys();
    }
    if (keys.length === 0) return null;

    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;

    const rotatedKeys = [
      ...keys.slice(startIndex),
      ...keys.slice(0, startIndex)
    ];

    const modelCandidates = (typeof options === 'object' && options !== null && Array.isArray(options.modelCandidates) && options.modelCandidates.length > 0)
      ? options.modelCandidates
      : await this.getModelCandidates('fast');
    const cleanMime = mimeType || 'application/pdf';

    for (const key of rotatedKeys) {
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
          const payload = {
            contents: [{
              role: 'user',
              parts: [
                { text: userPrompt || 'Please OCR and transcribe this document verbatim AS-IT-IS (including all headers, memo numbers, tables, dates, and clauses) in pristine Bengali/English.' },
                { inline_data: { mime_type: cleanMime, data: base64Data } }
              ]
            }],
            generationConfig: {
              temperature: 0.1,
              topP: 0.95,
              maxOutputTokens: maxTokens || 8192
            }
          };

          if (systemPrompt) {
            payload.system_instruction = {
              parts: [{ text: systemPrompt }]
            };
          }

          const response = await axios.post(endpoint, payload, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 60000
          });

          const text = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text && text.trim()) {
            await this.recordKeyUsage(keyMasked, model, true, null);
            return text.trim();
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Utility OCR Fail] Model (${model}): ${errMsg}`);
          await this.recordKeyUsage(keyMasked, model, false, errMsg);
        }
      }
    }

    return null;
  }

  /**
   * Transcribe Audio/Voice Note to Text using Gemini Multimodal Audio
   * @param {string} audioBase64 
   * @param {string} mimeType 
   * @param {string|null} sessionId 
   * @returns {Promise<string|null>}
   */
  async transcribeAudio(audioBase64, mimeType = 'audio/ogg', sessionId = null) {
    const keys = await this.getApiKeys(sessionId);
    if (keys.length === 0) return null;

    const contextKey = sessionId || 'global';
    let sessionKeyIdx = this.getStartingKeyIndex(contextKey, keys.length);

    const modelCandidates = await this.getModelCandidates('transcription');

    let cleanMime = mimeType ? mimeType.split(';')[0].trim() : 'audio/ogg';
    if (!cleanMime || cleanMime === 'audio/ogg; codecs=opus') cleanMime = 'audio/ogg';

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (sessionKeyIdx + i) % keys.length;
      const key = keys[currentKeyIdx];
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
          const response = await axios.post(
            endpoint,
            {
              contents: [{
                role: 'user',
                parts: [
                  { text: 'Transcribe this audio verbatim in the EXACT language and words spoken (if Bengali, write in Bengali). Do NOT translate into Hindi or English. Output strictly ONLY the spoken words as-is.' },
                  { inline_data: { mime_type: cleanMime, data: audioBase64 } }
                ]
              }],
              generationConfig: {
                temperature: 0.0,
                maxOutputTokens: this.getModelMaxOutputTokens(model, 'transcription')
              }
            },
            { headers: { 'Content-Type': 'application/json' }, timeout: 20000 }
          );

          const part = response.data?.candidates?.[0]?.content?.parts?.[0];
          const text = part?.text || part?.audioTranscription?.text;

          if (text && text.trim()) {
            this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
            this.keyIndex = (currentKeyIdx + 1) % keys.length;
            await this.recordKeyUsage(keyMasked, model, true, null);
            return text.trim();
          }
        } catch (e) {
          await this.recordKeyUsage(keyMasked, model, false, e.message);
        }
      }
    }
    return null;
  }

  /**
   * Multimodal Audio / Voice Note Response Generator (processes WhatsApp voice notes)
   * 2-Stage Pipeline: (1) Audio Transcription -> (2) Knowledge Base Vector RAG & Grounded Voice Reply
   * @param {string} audioBase64 - Base64 encoded audio string
   * @param {string} mimeType - Audio mime type e.g. 'audio/ogg' or 'audio/mp4'
   * @param {Array} conversationHistory - Optional history turns
   * @param {string|null} userSummaryText - Persistent long-term user profile summary
   * @param {object|string} [options] - { sessionId, customPersona } or sessionId
   * @returns {Promise<{ reply: string, transcription: string|null }|null>}
   */
  async generateResponseWithAudio(audioBase64, mimeType = 'audio/ogg', conversationHistory = [], userSummaryText = null, options = {}) {
    const { sessionId, customPersona, senderPhone, remoteJid } = this._normalizeOptions(options);
    const apiCtx = await this.getSessionApiContext(sessionId);
    const keys = apiCtx.keys;
    if (keys.length === 0) return null;

    const contextKey = sessionId || 'global';
    let sessionKeyIdx = this.getStartingKeyIndex(contextKey, keys.length);

    let cleanMime = mimeType ? mimeType.split(';')[0].trim() : 'audio/ogg';
    if (!cleanMime || cleanMime === 'audio/ogg; codecs=opus') cleanMime = 'audio/ogg';

    const nowDateObj = new Date();
    const istFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    let nowIsoIST = istFormatter.format(nowDateObj).replace(',', '').trim();
    nowIsoIST = nowIsoIST.replace(/(\s+)24:/, '$100:');
    const nowHumanIST = nowDateObj.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'full',
      timeStyle: 'medium'
    });
    const nowIST = `${nowIsoIST} (Asia/Kolkata, ${nowHumanIST})`;

    // =========================================================================
    // FAST DIRECT AUDIO DECISION via Gemini Decision 1 (evaluates raw audio in <850ms)
    // =========================================================================
    let directVoiceDecision = null;
    try {
      directVoiceDecision = await this.classifyWhatsAppIntent({ audioBase64, mimeType: cleanMime }, { sessionId, history: conversationHistory });
      if (directVoiceDecision) {
        logger.info(`✓ [Voice Note Direct Audio Decision 1] Intent: "${directVoiceDecision.intent}" (Confidence: ${Math.round(directVoiceDecision.confidence * 100)}%) directly from audio`);
      }
    } catch (dvdErr) {
      logger.debug(`[Voice Note Direct Audio Decision 1 Notice]: ${dvdErr.message}`);
    }

    // =========================================================================
    // STAGE 1: Fast Accurate Audio-to-Text Transcription
    // =========================================================================
    logger.info(`[Gemini Audio Stage 1] Transcribing incoming WhatsApp voice note...`);
    let transcription = await this.transcribeAudio(audioBase64, cleanMime, sessionId);

    if (transcription) {
      logger.info(`[Gemini Audio Stage 1 Success] Transcribed: "${transcription}"`);

      // =========================================================================
      // STAGE 2: Intent Classification via Gemini Decision 1 & Contextual Grounding
      // =========================================================================
      let voiceDecision = directVoiceDecision;
      if (!voiceDecision) {
        try {
          voiceDecision = await this.classifyWhatsAppIntent(transcription, { sessionId, history: conversationHistory });
          if (voiceDecision) {
            logger.info(`✓ [Voice Note Decision 1 Stage 2] Intent: "${voiceDecision.intent}" (Confidence: ${voiceDecision.confidence})`);
          }
        } catch (vdErr) {
          logger.debug(`[Voice Note Decision 1 Stage 2 Error]: ${vdErr.message}`);
        }
      }

      let knowledgeContext = null;
      try {
        const knowledgeBaseService = require('./knowledgeBase.service');
        knowledgeContext = await knowledgeBaseService.getRelevantKnowledgeContext(transcription, conversationHistory);
        if (knowledgeContext) {
          logger.info(`✓ [Gemini Audio Stage 2 Knowledge Base Grounded] Attached official notices/PIB context for query: "${transcription}"`);
        }
      } catch (e) {
        logger.warn(`[Gemini Audio Stage 2 KB Notice]: ${e.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Live Cricket via Voice Note
      try {
        const cricketScoreService = require('./cricketScore.service');
        const isCricket = (voiceDecision?.intent === 'cricket_score') || cricketScoreService.isCricketScoreQuery(transcription);
        if (isCricket) {
          const queryForCricket = this.resolveConversationDomainContext(transcription, conversationHistory, (text) => cricketScoreService.isCricketScoreQuery(text));
          const cricketFeed = await cricketScoreService.getLiveCricketFeedPrompt(queryForCricket);
          if (cricketFeed) {
            knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${cricketFeed}` : cricketFeed;
            logger.info(`✓ [Gemini Audio Cricket Grounded] AI-driven contextual grounding for voice query: "${queryForCricket}"`);
          }
        }
      } catch (e) {
        logger.warn(`[Gemini Audio Cricket Notice]: ${e.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Indian Railways PNR via Voice Note
      try {
        const pnrService = require('./pnr.service');
        const isPnr = (voiceDecision?.intent === 'pnr_status') || pnrService.isPnrQuery(transcription);
        if (isPnr) {
          const queryForPnr = this.resolveConversationDomainContext(transcription, conversationHistory, (text) => pnrService.isPnrQuery(text));
          const targetPnr = pnrService.extractPnr(queryForPnr) || pnrService.extractPnr(transcription);
          if (targetPnr) {
            const pnrData = await pnrService.getPnrStatus(targetPnr);
            if (pnrData) {
              const pnrFeed = pnrService.getPnrFeedPrompt(targetPnr, pnrData);
              knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${pnrFeed}` : pnrFeed;
              logger.info(`✓ [Gemini Audio PNR Grounded] AI-driven contextual grounding for voice query: "${targetPnr}"`);
            }
          }
        }
      } catch (e) {
        logger.warn(`[Gemini Audio PNR Notice]: ${e.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Indian Railways Live Train Running Status via Voice Note
      try {
        const trainStatusService = require('./trainStatus.service');
        const isTrain = (voiceDecision?.intent === 'train_status') || trainStatusService.isTrainStatusQuery(transcription);
        if (isTrain) {
          const queryForTrain = this.resolveConversationDomainContext(transcription, conversationHistory, (text) => trainStatusService.isTrainStatusQuery(text));
          const targetTrain = trainStatusService.extractTrainNumber(queryForTrain) || trainStatusService.extractTrainNumber(transcription);
          if (targetTrain) {
            const trainData = await trainStatusService.getTrainLiveStatus(targetTrain);
            if (trainData) {
              const trainFeed = trainStatusService.getTrainStatusFeedPrompt(targetTrain, trainData);
              knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${trainFeed}` : trainFeed;
              logger.info(`✓ [Gemini Audio Train Grounded] AI-driven contextual grounding for voice query: "${targetTrain}"`);
            }
          }
        }
      } catch (e) {
        logger.warn(`[Gemini Audio Train Notice]: ${e.message}`);
      }

      // 100% AI-Driven Contextual Grounding for Banglarbhumi Land Records via Voice Note
      try {
        const banglarbhumiService = require('./banglarbhumi.service');
        const isLand = (voiceDecision?.intent === 'banglarbhumi_land') || banglarbhumiService.isBanglarbhumiQuery(transcription) || /(?:দাগ|খতিয়ান|plot|khatian|মৌজা|mouza)/i.test(transcription);
        if (isLand) {
          const queryForLand = this.resolveConversationDomainContext(transcription, conversationHistory, (text) => banglarbhumiService.isBanglarbhumiQuery(text));
          const bbFeed = await banglarbhumiService.getBanglarbhumiLivePrompt(queryForLand || transcription);
          if (bbFeed) {
            knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${bbFeed}` : bbFeed;
            logger.info(`✓ [Gemini Audio Banglarbhumi Grounded] Attached live land record context for voice query: "${transcription}"`);
          }
        }
      } catch (e) {
        logger.warn(`[Gemini Audio Banglarbhumi Notice]: ${e.message}`);
      }

      // 100% AI-Driven Contextual Grounding for WBSEDCL Electricity Bill via Voice Note
      try {
        const wbsedclService = require('./wbsedcl.service');
        const isWb = (voiceDecision?.intent === 'electricity_bill') || wbsedclService.isWbsedclQuery(transcription);
        if (isWb) {
          const queryForWbsedcl = this.resolveConversationDomainContext(transcription, conversationHistory, (text) => wbsedclService.isWbsedclQuery(text));
          const wbsedclFeed = await wbsedclService.getWbsedclLivePrompt(queryForWbsedcl);
          if (wbsedclFeed) {
            knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${wbsedclFeed}` : wbsedclFeed;
            logger.info(`✓ [Gemini Audio WBSEDCL Grounded] Attached live electricity bill context for voice query: "${queryForWbsedcl}"`);
          }
        }
      } catch (e) {
        logger.warn(`[Gemini Audio WBSEDCL Notice]: ${e.message}`);
      }

      // User Reminder Instruction for Voice Response
      if (voiceDecision?.is_reminder || voiceDecision?.intent === 'reminder') {
        const remInstruction = '[USER REMINDER REQUEST: The user is requesting to set a reminder or alarm via voice note. Acknowledge the task and time clearly and include [REMINDER_ACTION: {"action":"CREATE", "task":"<task>", "targetTime":"<ISO or time string>"}] in your spoken reply.]';
        knowledgeContext = knowledgeContext ? `${knowledgeContext}\n\n${remInstruction}` : remInstruction;
      }

      // Sanitize userSummaryText for non-admin
      let sanitizedSummary = userSummaryText;
      if (!apiCtx.isOwnerAdmin && sanitizedSummary && sanitizedSummary.includes('[Verified Office Portal Profile')) {
        sanitizedSummary = sanitizedSummary.split('\n\n').filter(p => !p.includes('Verified Office Portal Profile')).join('\n\n');
      }

      // Generate voice-optimized response with RAG + Google Search
      const systemInstruction = await this.getSystemInstruction({
        sessionId,
        customPersona,
        mode: 'audio',
        nowIST,
        userSummaryText: sanitizedSummary,
        knowledgeContext,
        isOwnerAdmin: apiCtx.isOwnerAdmin,
        senderPhone
      });

      const safeHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
      const userParts = [];

      // Pure Native Multimodal Audio Injection (Zero Transcript Redundancy):
      // Pass raw audio directly so Gemini natively listens to the user's voice, pitch, and acoustic environment
      if (audioBase64) {
        userParts.push({
          inline_data: {
            mime_type: cleanMime,
            data: audioBase64
          }
        });
      } else if (transcription) {
        // Fallback to text transcript only if audio bytes are unavailable
        userParts.push({
          text: transcription
        });
      }

      const contents = [
        ...safeHistory,
        {
          role: 'user',
          parts: userParts
        }
      ];

      const hasCricketContext = Boolean(knowledgeContext && knowledgeContext.includes('<live_cricket_feed'));
      const groundingTools = await this.buildGroundingTools(!hasCricketContext, apiCtx.isOwnerAdmin);
      const useMaps = await this.isMapsGroundingEnabled();
      const useSearch = (!hasCricketContext) && (await this.isSearchGroundingEnabled());
      const modelCandidates = await this.getModelCandidates('audio');

      for (let i = 0; i < keys.length; i++) {
        const currentKeyIdx = (sessionKeyIdx + i) % keys.length;
        const key = keys[currentKeyIdx];
        const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
        for (const model of modelCandidates) {
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
            const payload = {
              system_instruction: {
                parts: [{ text: systemInstruction }]
              },
              contents,
              generationConfig: {
                temperature: 0.6,
                topP: 0.95,
                maxOutputTokens: this.getModelMaxOutputTokens(model, 'audio')
              }
            };

            if (groundingTools) {
              payload.tools = groundingTools;
              payload.tool_config = {
                include_server_side_tool_invocations: true
              };
            }

            let response;
            try {
              response = await axios.post(endpoint, payload, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 16000
              });
            } catch (postErr) {
              const isTimeout = postErr.code === 'ECONNABORTED' || (postErr.message && postErr.message.includes('timeout'));
              if (!isTimeout && payload.tools) {
                const fallbackPayload = { ...payload };
                const funcTool = payload.tools.find(t => t.function_declarations);
                if (funcTool) {
                  fallbackPayload.tools = [funcTool];
                } else {
                  delete fallbackPayload.tools;
                }
                delete fallbackPayload.tool_config;
                response = await axios.post(endpoint, fallbackPayload, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 12000
                });
              } else {
                throw postErr;
              }
            }

            const candidate = response.data?.candidates?.[0];
            const parts = candidate?.content?.parts || [];
            const functionCall = parts.find(p => p.functionCall)?.functionCall;

            if (functionCall && functionCall.name === 'get_live_cricket_feed') {
              const target = functionCall.args?.target || transcription;
              logger.info(`[Gemini Audio Cricket Tool] AI dynamically invoked get_live_cricket_feed for: "${target}"`);

              let feedXml = '';
              try {
                const cricketScoreService = require('./cricketScore.service');
                feedXml = await cricketScoreService.getLiveCricketFeedPrompt(target);
              } catch (errCric) { }

              const cricketResult = {
                result: feedXml || 'No live or recent matches currently found matching this query on Cricbuzz.'
              };

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'get_live_cricket_feed',
                      response: {
                        name: 'get_live_cricket_feed',
                        content: cricketResult
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 20000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (e2) { }
            }

            // 100% AI-Driven: check_wbsedcl_electricity_bill (audio mode)
            if (functionCall && functionCall.name === 'check_wbsedcl_electricity_bill') {
              const consumerId = functionCall.args?.consumer_id;
              logger.info(`[Gemini Audio WBSEDCL Tool] AI dynamically invoked check_wbsedcl_electricity_bill for consumer ID: "${consumerId}"`);

              let billResult = { success: false, error: 'Could not fetch WBSEDCL bill' };
              try {
                const wbsedclService = require('./wbsedcl.service');
                billResult = await wbsedclService.fetchBill(consumerId);
              } catch (errBill) {
                logger.warn(`[Gemini Audio WBSEDCL Tool Error]: ${errBill.message}`);
                billResult = { success: false, error: errBill.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'check_wbsedcl_electricity_bill',
                      response: {
                        name: 'check_wbsedcl_electricity_bill',
                        content: billResult
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 20000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (errTurn2) {
                logger.warn(`[Gemini Audio WBSEDCL Tool Turn 2 Error]: ${errTurn2.message}`);
                if (billResult && billResult.formattedText) {
                  return {
                    reply: billResult.formattedText,
                    transcription
                  };
                }
              }
            }

            // 100% AI-Driven: check_banglarbhumi_land_record (audio mode)
            if (functionCall && functionCall.name === 'check_banglarbhumi_land_record') {
              const { district, block, mouza, query_type, query_number } = functionCall.args || {};
              logger.info(`[Gemini Audio Banglarbhumi Tool] AI dynamically invoked check_banglarbhumi_land_record: ${query_type} ${query_number} in ${district}/${block}/${mouza}`);

              let landResult = { success: false, error: 'Could not fetch Banglarbhumi land record' };
              let fallbackFormatted = '';
              try {
                const banglarbhumiService = require('./banglarbhumi.service');
                const loc = await banglarbhumiService.resolveLocation(district, block, mouza);
                if (!loc) {
                  landResult = { success: false, error: `District, Block, or Mouza could not be resolved from inputs: ${district}, ${block}, ${mouza}` };
                } else if (query_type === 'khatian') {
                  const kh = await banglarbhumiService.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, query_number, '', false, loc);
                  landResult = { ...kh, location: loc };
                  if (kh.success) {
                    banglarbhumiService.lastQueriedRecord = { type: 'khatian', data: kh, location: loc };
                    fallbackFormatted = banglarbhumiService.formatKhatianMessage(kh, loc);
                  }
                } else {
                  const pl = await banglarbhumiService.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, query_number, '', false, loc);
                  landResult = { ...pl, location: loc };
                  if (pl.success) {
                    banglarbhumiService.lastQueriedRecord = { type: 'plot', data: pl, location: loc };
                    fallbackFormatted = banglarbhumiService.formatPlotMessage(pl, loc);
                  }
                }
              } catch (errLand) {
                logger.warn(`[Gemini Audio Banglarbhumi Tool Error]: ${errLand.message}`);
                landResult = { success: false, error: errLand.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'check_banglarbhumi_land_record',
                      response: {
                        name: 'check_banglarbhumi_land_record',
                        content: landResult
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 20000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (errTurn2) {
                logger.warn(`[Gemini Audio Banglarbhumi Tool Turn 2 Error]: ${errTurn2.message}`);
                if (fallbackFormatted) {
                  return {
                    reply: fallbackFormatted,
                    transcription
                  };
                }
              }
            }

            // 100% AI-Driven: apply_banglarbhumi_ror_pi (audio mode)
            if (functionCall && functionCall.name === 'apply_banglarbhumi_ror_pi') {
              const { service_type, district, block, mouza, query_number } = functionCall.args || {};
              logger.info(`[Gemini Audio RoR/PI Apply Tool] AI dynamically invoked apply_banglarbhumi_ror_pi: ${service_type} ${query_number} in ${district}/${block}/${mouza}`);

              let applyResult = { success: false, message: 'Could not submit Banglarbhumi application' };
              try {
                applyResult = await this.handleApplyBanglarbhumiRorPi(functionCall.args, options);
              } catch (errApply) {
                logger.warn(`[Gemini Audio RoR/PI Apply Tool Error]: ${errApply.message}`);
                applyResult = { success: false, error: errApply.message, message: `আবেদন জমা দিতে সমস্যা হয়েছে: ${errApply.message}` };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'apply_banglarbhumi_ror_pi',
                      response: {
                        name: 'apply_banglarbhumi_ror_pi',
                        content: applyResult
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 30000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (errTurn2) {
                logger.warn(`[Gemini Audio RoR/PI Apply Tool Turn 2 Error]: ${errTurn2.message}`);
                if (applyResult && applyResult.message) {
                  return {
                    reply: applyResult.message,
                    transcription
                  };
                }
              }
            }

            // 100% AI-Driven: check_eci_voter_card (audio mode)
            if (functionCall && functionCall.name === 'check_eci_voter_card') {
              const epicNum = (functionCall.args?.epic_number || '').trim().toUpperCase();
              logger.info(`[Gemini Audio Voter Tool] AI dynamically invoked check_eci_voter_card for EPIC: "${epicNum}"`);
              let voterResult = { success: false, error: 'Could not fetch voter information' };
              let fallbackFormatted = '';
              try {
                const voterService = require('./voter.service');
                const vRes = await voterService.searchVoter(epicNum);
                if (vRes && vRes.success && vRes.voter) {
                  voterResult = { success: true, voter: vRes.voter };
                  fallbackFormatted = voterService.formatVoterCard(vRes.voter);
                } else {
                  voterResult = { success: false, error: vRes?.message || 'Voter record not found' };
                  fallbackFormatted = vRes?.message || `ভোটার তালিকায় ${epicNum} নম্বরের কোনো রেকর্ড পাওয়া যায়নি।`;
                }
              } catch (errVoter) {
                logger.warn(`[Gemini Audio Voter Tool Error]: ${errVoter.message}`);
                voterResult = { success: false, error: errVoter.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'check_eci_voter_card',
                      response: {
                        name: 'check_eci_voter_card',
                        content: voterResult
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 20000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (errTurn2) {
                logger.warn(`[Gemini Audio Voter Tool Turn 2 Error]: ${errTurn2.message}`);
                if (fallbackFormatted) {
                  return {
                    reply: fallbackFormatted,
                    transcription
                  };
                }
              }
            }

            // 100% AI-Driven: calculate_vedic_astrology (audio mode)
            if (functionCall && functionCall.name === 'calculate_vedic_astrology') {
              const dob = (functionCall.args?.dob || '').trim();
              const tob = (functionCall.args?.tob || '12:00').trim();
              const pob = (functionCall.args?.pob || 'Balichak, Paschim Medinipur').trim();
              logger.info(`[Gemini Audio Astrology Tool] AI dynamically invoked calculate_vedic_astrology for DOB: "${dob}", TOB: "${tob}", POB: "${pob}"`);

              let astroResult = { success: false, error: 'Could not calculate astrology details' };
              try {
                const astrologyService = require('./astrology.service');
                astroResult = await astrologyService.calculateForAiTool({ dob, tob, pob });
              } catch (errAstro) {
                logger.warn(`[Gemini Audio Astrology Tool Error]: ${errAstro.message}`);
                astroResult = { success: false, error: errAstro.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'calculate_vedic_astrology',
                      response: {
                        name: 'calculate_vedic_astrology',
                        content: astroResult
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 30000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (e2) {
                logger.warn(`[Gemini Audio Astrology Tool Turn 2 Error]: ${e2.message}`);
              }
            }

            // 100% AI-Driven Office Portal: list_office_portal_documents (audio, strictly admin sessions)
            if (functionCall && functionCall.name === 'list_office_portal_documents' && apiCtx.isOwnerAdmin) {
              const customerPhone = functionCall.args?.customer_phone || senderPhone;
              logger.info(`[Gemini Audio Office Tool] AI dynamically invoked list_office_portal_documents for phone: "${customerPhone}" (caller: "${senderPhone}")`);

              let listRes = { found: false, documents: [] };
              try {
                const officeCustomerService = require('./officeCustomer.service');
                listRes = await officeCustomerService.listCustomerFiles(customerPhone, sessionId, senderPhone);
              } catch (errOff) {
                logger.warn(`[Gemini Audio Office Tool Error]: ${errOff.message}`);
                listRes = { found: false, error: errOff.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'list_office_portal_documents',
                      response: {
                        name: 'list_office_portal_documents',
                        content: listRes
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 20000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (e2) { }
            }

            // 100% AI-Driven Office Portal: send_office_portal_document (audio, strictly admin sessions)
            if (functionCall && functionCall.name === 'send_office_portal_document' && apiCtx.isOwnerAdmin) {
              const customerPhone = functionCall.args?.customer_phone || senderPhone;
              const docQuery = functionCall.args?.document_query || functionCall.args?.document_id;
              const docType = functionCall.args?.document_type || null;
              logger.info(`[Gemini Audio Office Tool] AI dynamically invoked send_office_portal_document for phone: "${customerPhone}", query: "${docQuery}", type: "${docType}" (caller: "${senderPhone}")`);

              let deliveryRes = { status: 'failed', message: 'Could not deliver document' };
              try {
                const officeCustomerService = require('./officeCustomer.service');
                const docItem = await officeCustomerService.getCustomerFileForDelivery(customerPhone, docQuery, sessionId, docType, senderPhone);
                if (docItem && docItem.found && docItem.filePath) {
                  const targetJid = remoteJid || (customerPhone ? `${officeCustomerService.normalizeTo10Digits(customerPhone)}@s.whatsapp.net` : null);
                  if (targetJid && sessionId) {
                    const baileysService = require('./baileys.service');
                    await baileysService.sendMediaMessage(
                      sessionId,
                      targetJid,
                      docItem.type || 'document',
                      docItem.filePath,
                      docItem.caption || '',
                      docItem.fileName || 'document.pdf'
                    );
                    deliveryRes = {
                      status: 'sent',
                      documentTitle: docItem.documentTitle,
                      fileName: docItem.fileName,
                      message: `Document ${docItem.documentTitle} (${docItem.fileName}) successfully sent directly to user's WhatsApp chat.`
                    };
                    logger.info(`[Gemini Audio Office Tool] Successfully delivered ${docItem.fileName} to ${targetJid}`);
                  } else {
                    deliveryRes = { status: 'error', error: 'Target JID or Session not available for delivery' };
                  }
                } else if (docItem?.unauthorized) {
                  deliveryRes = { status: 'unauthorized', error: docItem.error || 'Security policy violation: You can only request documents registered under your own phone number.' };
                } else {
                  deliveryRes = { status: 'not_found', error: docItem?.error || 'Document file not found on disk' };
                }
              } catch (errDoc) {
                logger.warn(`[Gemini Audio Office Tool Delivery Error]: ${errDoc.message}`);
                deliveryRes = { status: 'error', error: errDoc.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'send_office_portal_document',
                      response: {
                        name: 'send_office_portal_document',
                        content: deliveryRes
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 20000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (e2) { }

              if (deliveryRes.status === 'sent') {
                return {
                  reply: `আপনার অনুরোধ অনুযায়ী ${deliveryRes.documentTitle} ফাইলটি হোয়াটসঅ্যাপে পাঠিয়ে দেওয়া হয়েছে! একটু চেক করে দেখে নিন।`,
                  transcription
                };
              }
            }

            // 100% AI-Driven Office Portal: read_office_portal_document_content (audio, strictly admin sessions)
            if (functionCall && functionCall.name === 'read_office_portal_document_content' && apiCtx.isOwnerAdmin) {
              const customerPhone = functionCall.args?.customer_phone || senderPhone;
              const docQuery = functionCall.args?.document_query;
              const question = functionCall.args?.question || transcription;
              logger.info(`[Gemini Audio Office Tool] AI dynamically invoked read_office_portal_document_content for phone: "${customerPhone}", query: "${docQuery}", question: "${question}" (caller: "${senderPhone}")`);

              let inspectRes = { found: false, error: 'Could not inspect document' };
              try {
                const officeCustomerService = require('./officeCustomer.service');
                inspectRes = await officeCustomerService.inspectCustomerDocumentContent(customerPhone, docQuery, question, sessionId, senderPhone);
              } catch (errInspect) {
                logger.warn(`[Gemini Audio Office Tool Inspection Error]: ${errInspect.message}`);
                inspectRes = { found: false, error: errInspect.message };
              }

              const turn2Contents = [
                ...contents,
                candidate.content,
                {
                  role: 'user',
                  parts: [{
                    functionResponse: {
                      name: 'read_office_portal_document_content',
                      response: {
                        name: 'read_office_portal_document_content',
                        content: inspectRes
                      }
                    }
                  }]
                }
              ];

              try {
                const res2 = await axios.post(endpoint, { ...payload, contents: turn2Contents }, {
                  headers: { 'Content-Type': 'application/json' },
                  timeout: 25000
                });
                const turn2Text = res2.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (turn2Text) {
                  this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
                  this.keyIndex = (currentKeyIdx + 1) % keys.length;
                  await this.recordKeyUsage(keyMasked, model, true, null);
                  return {
                    reply: formatWhatsAppText(turn2Text),
                    transcription
                  };
                }
              } catch (e2) { }

              if (inspectRes && inspectRes.found && inspectRes.extractedAnswer) {
                return {
                  reply: formatWhatsAppText(inspectRes.extractedAnswer),
                  transcription
                };
              }
            }

            const finalReply = candidate?.content?.parts?.[0]?.text;
            if (finalReply) {
              this.sessionKeyIndices.set(contextKey, (currentKeyIdx + 1) % keys.length);
              this.keyIndex = (currentKeyIdx + 1) % keys.length;
              await this.recordKeyUsage(keyMasked, model, true, null);
              return {
                reply: formatWhatsAppText(finalReply),
                transcription,
                voiceDecision
              };
            }
          } catch (err) {
            const errMsg = err.response?.data?.error?.message || err.message;
            logger.warn(`[Gemini Audio Grounded Fail] Key (${keyMasked} #${currentKeyIdx + 1}) Model (${model}): ${errMsg}`);
            await this.recordKeyUsage(keyMasked, model, false, errMsg);
          }
        }
      }
    }

    // =========================================================================
    // FALLBACK: Direct Single-Stage Audio Processing if transcription was empty
    // =========================================================================
    logger.info(`[Gemini Audio Fallback] Executing direct multimodal audio turn...`);
    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;
    const rotatedKeys = [...keys.slice(startIndex), ...keys.slice(0, startIndex)];
    const modelCandidates = (options && Array.isArray(options.modelCandidates) && options.modelCandidates.length > 0)
      ? options.modelCandidates
      : await this.getModelCandidates('fast');
    const systemInstruction = await this.getSystemInstruction({ sessionId, customPersona, mode: 'audio', nowIST, userSummaryText });
    const safeHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    const contents = [
      ...safeHistory,
      {
        role: 'user',
        parts: [
          {
            text: `Please listen to this user voice note carefully:
1. Accurately transcribe what the user said in the audio.
2. Formulate a natural, friendly conversational reply to the user in the language they spoke.

Output your response strictly in the following format:
[TRANSCRIPTION]
<Exact transcription of what the user spoke in the voice note>
[REPLY]
<Your conversational WhatsApp response to the user>`
          },
          {
            inline_data: {
              mime_type: cleanMime,
              data: audioBase64
            }
          }
        ]
      }
    ];

    for (const key of rotatedKeys) {
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
          const payload = {
            system_instruction: { parts: [{ text: systemInstruction }] },
            contents,
            generationConfig: { temperature: 0.6, topP: 0.95, maxOutputTokens: 2048 }
          };

          const response = await axios.post(endpoint, payload, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 30000
          });

          const rawReply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawReply) {
            let transcription = null;
            let reply = rawReply;

            const transMatch = rawReply.match(/(?:\*{0,2}\[TRANSCRIPTION\]\*{0,2}[:\s]*)([\s\S]*?)(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
            if (transMatch) {
              transcription = transMatch[1].trim();
              reply = transMatch[2].trim();
            } else {
              const replyOnlyMatch = rawReply.match(/(?:\*{0,2}\[REPLY\]\*{0,2}[:\s]*)([\s\S]*)$/i);
              if (replyOnlyMatch) reply = replyOnlyMatch[1].trim();
            }

            const cleanTrans = transcription ? transcription.replace(/[\n\r]+/g, ' ').trim() : null;

            // Grounding Rescue: If user inquired about live cricket score in this voice note, ground with live Cricbuzz feed
            if (cleanTrans) {
              try {
                const cricketScoreService = require('./cricketScore.service');
                const queryForCricket = this.resolveConversationDomainContext(cleanTrans, conversationHistory, (text) => cricketScoreService.isCricketScoreQuery(text));
                if (cricketScoreService.isCricketScoreQuery(queryForCricket)) {
                  const cricketFeed = await cricketScoreService.getLiveCricketFeedPrompt(queryForCricket);
                  if (cricketFeed) {
                    logger.info(`✓ [Gemini Audio Fallback Cricket Rescue] Grounding fallback voice reply with live cricket feed for: "${queryForCricket}"`);
                    const groundedReply = await this.generateResponse(cleanTrans, conversationHistory, userSummaryText ? `${userSummaryText}\n\n${cricketFeed}` : cricketFeed, {
                      sessionId,
                      customPersona,
                      senderPhone,
                      remoteJid,
                      mode: 'audio'
                    });
                    if (groundedReply) {
                      reply = groundedReply;
                    }
                  }
                }
              } catch (rescueErr) {
                logger.warn(`[Gemini Audio Fallback Cricket Rescue Warning]: ${rescueErr.message}`);
              }
            }

            await this.recordKeyUsage(keyMasked, model, true, null);
            return {
              reply: formatWhatsAppText(reply),
              transcription: cleanTrans
            };
          }
        } catch (err) {
          await this.recordKeyUsage(keyMasked, model, false, err.message);
        }
      }
    }

    return null;
  }

  /**
   * Dedicated Clean Background Utility Task Generator (e.g. Profiling, Summarization)
   * Avoids loading chat persona, store policies, or WhatsApp constraints.
   * @param {string} promptText 
   * @param {string} systemInstruction 
   * @returns {Promise<string|null>}
   */
  async generateUtilityResponse(promptText, systemInstruction = 'You are a precise, objective, factual AI assistant.', options = {}) {
    let keys = [];
    let isOwnerAdmin = true;
    if (typeof options === 'object' && options !== null && options.sessionId) {
      try {
        const apiCtx = await this.getSessionApiContext(options.sessionId);
        if (apiCtx && apiCtx.keys && apiCtx.keys.length > 0) {
          keys = apiCtx.keys;
          isOwnerAdmin = apiCtx.isOwnerAdmin;
        }
      } catch (_) { }
    }
    if (keys.length === 0) {
      keys = await this.getApiKeys();
    }
    if (keys.length === 0) return null;

    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;

    const rotatedKeys = [
      ...keys.slice(startIndex),
      ...keys.slice(0, startIndex)
    ];

    const modelCandidates = (options && Array.isArray(options.modelCandidates) && options.modelCandidates.length > 0)
      ? options.modelCandidates
      : await this.getModelCandidates('fast');

    for (const key of rotatedKeys) {
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;

          const generationConfig = {
            temperature: (typeof options === 'object' && options.temperature !== undefined) ? options.temperature : 0.2,
            topP: 0.95,
            maxOutputTokens: (typeof options === 'object' && options.maxOutputTokens) ? options.maxOutputTokens : 25536
          };
          if (typeof options === 'object' && options.responseMimeType) {
            generationConfig.responseMimeType = options.responseMimeType;
          }

          const response = await axios.post(
            endpoint,
            {
              system_instruction: {
                parts: [{ text: systemInstruction }]
              },
              contents: [{
                role: 'user',
                parts: [{ text: promptText }]
              }],
              generationConfig
            },
            { headers: { 'Content-Type': 'application/json' }, timeout: 15000 }
          );

          const rawReply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawReply) {
            await this.recordKeyUsage(keyMasked, model, true, null);
            return rawReply.trim();
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Utility Fail] Model (${model}): ${errMsg}`);
          await this.recordKeyUsage(keyMasked, model, false, errMsg);
        }
      }
    }

    // Failover to Cloudflare Llama 3.3 70B for utility tasks (Admin / global only)
    if (isOwnerAdmin) {
      try {
        const llamaFallback = await this.generateCloudflareLlamaBackup(promptText, [], systemInstruction);
        if (llamaFallback && llamaFallback.success && llamaFallback.reply) {
          return llamaFallback.reply;
        }
      } catch (e) { }
    }

    return null;
  }

  /**
   * Run a focused Vision AI task with image input + system instruction (e.g. Image-to-Style prompt engineering)
   * @param {string} promptText 
   * @param {string} imageBase64 
   * @param {string} mimeType 
   * @param {string} systemInstruction 
   * @returns {Promise<string|null>}
   */
  async generateVisionAiResponse(promptText, imageBase64, mimeType = 'image/jpeg', systemInstruction = 'You are a precise, objective visual AI assistant.', customMaxTokens = 65536, options = {}) {
    const keys = await this.getApiKeys();
    if (keys.length === 0) return null;

    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;

    const rotatedKeys = [
      ...keys.slice(startIndex),
      ...keys.slice(0, startIndex)
    ];

    const modelCandidates = (typeof options === 'object' && options !== null && Array.isArray(options.modelCandidates) && options.modelCandidates.length > 0)
      ? options.modelCandidates
      : await this.getModelCandidates('fast');

    for (const key of rotatedKeys) {
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      for (const model of modelCandidates) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;

          const response = await axios.post(
            endpoint,
            {
              system_instruction: {
                parts: [{ text: systemInstruction }]
              },
              contents: [{
                role: 'user',
                parts: [
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: imageBase64
                    }
                  },
                  { text: promptText }
                ]
              }],
              generationConfig: {
                temperature: 0.0,
                topP: 0.1,
                maxOutputTokens: customMaxTokens || 65536
              }
            },
            { headers: { 'Content-Type': 'application/json' }, timeout: 60000 }
          );

          const rawReply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawReply) {
            await this.recordKeyUsage(keyMasked, model, true, null);
            return rawReply.trim();
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          logger.warn(`[Gemini Vision Utility Fail] Model (${model}): ${errMsg}`);
          await this.recordKeyUsage(keyMasked, model, false, errMsg);
        }
      }
    }
    return null;
  }

  /**
   * Use Gemini Vision to inspect an image and create an ultra-detailed Style-Transfer Prompt
   * (e.g. Studio Ghibli, 3D Pixar, Anime, Cyberpunk, Watercolor, Vintage Sketch, etc.)
   * preserving the subject's exact identity, pose, clothing, facial expression, and composition.
   */
  async generateStylePromptFromImage(imageBase64, mimeType = 'image/jpeg', userCaption = '@ghibli') {
    const systemInstruction = `You are a master Visual Artist, Concept Art Director, and AI Image-to-Image Prompt Engineer specializing in Studio Ghibli (Hayao Miyazaki), Makoto Shinkai Anime, 3D Pixar Animation, and Fine Arts.
Your task: Analyze the provided photo in deep detail (identifying the subject's gender, approximate age, hairstyle/hair color, facial features, expression, posture/pose, clothing details & colors, accessories, lighting, and background setting).
Then generate a single, breathtaking, highly descriptive English text-to-image prompt to recreate this EXACT person/scene in the requested artistic style.

Rules:
1. OUTPUT ONLY the final raw English prompt. No introductions, no prefixes (like "Prompt:"), no markdown, no quotes.
2. The prompt MUST preserve the subject's key visual identity (clothing colors, hair length/style, pose, facial expression, background environment).
3. Infuse rich artistic styling tags matching the requested style:
   - For Ghibli / @ghibli / Hayao Miyazaki: "Studio Ghibli anime style illustration by Hayao Miyazaki, hand-painted aesthetic, nostalgic watercolor tones, film still, atmospheric lighting, 8k resolution"
   - For Anime / @anime / Manga: "Makoto Shinkai anime style illustration, vibrant colors, detailed anime lineart, cinematic anime movie still, 8k"
   - For Pixar / 3D / @cartoon / @pixar: "3D Disney Pixar character style render, cute expressive features, subsurface scattering, soft studio lighting, octane render, 8k"
   - For Cyberpunk / @cyberpunk: "Cyberpunk aesthetic portrait, neon lighting, futuristic holograms, cinematic volumetric glow, highly detailed"
   - For Oil Painting / @painting: "Masterpiece oil painting, visible canvas texture, rich impressionist brushstrokes, museum quality, classic art"
   - For Sketch / @sketch: "Masterpiece pencil sketch and ink lineart, cross-hatching, artistic shading, detailed portrait, fine art paper"
4. Keep the prompt between 35 and 75 words for optimal generation fidelity.`;

    const promptText = `User requested style / caption: "${userCaption || '@ghibli'}"
Please inspect this photo and generate the ultimate style recreation prompt:`;

    try {
      const resp = await this.generateVisionAiResponse(promptText, imageBase64, mimeType, systemInstruction);
      if (resp && resp.trim().length > 15) {
        return resp.replace(/^["'`]|["'`]$/g, '').trim();
      }
    } catch (e) {
      logger.warn(`[GeminiService] generateStylePromptFromImage error: ${e.message}`);
    }

    return null;
  }


  /**
   * Record Key Usage in gemini_key_metrics DB table and ai_usage_logs
   */
  async recordKeyUsage(keyMasked, model, isSuccess, errorMsg = null, extraMeta = {}) {
    if (!keyMasked) return;
    try {
      const is429 = errorMsg && (/429|resource_exhausted|quota/i.test(String(errorMsg)));
      const status = isSuccess ? 'SUCCESS' : (is429 ? 'RATE_LIMITED' : 'FAILED');

      aiTelemetryService.logUsage({
        sessionId: extraMeta.sessionId || null,
        taskType: extraMeta.taskType || 'CHAT_AUTO_REPLY',
        modelName: model || 'default',
        apiKey: keyMasked,
        voiceName: extraMeta.voiceName || null,
        promptTokens: extraMeta.promptTokens || 0,
        candidatesTokens: extraMeta.candidatesTokens || 0,
        totalTokens: extraMeta.totalTokens || 0,
        latencyMs: extraMeta.latencyMs || 0,
        status,
        errorMessage: errorMsg,
        callerJid: extraMeta.callerJid || null
      });
    } catch (e) { }
  }

  /**
   * Get all API Key metrics for UI Dashboard
   */
  async getKeyMetrics() {
    try {
      const rows = await query('SELECT * FROM gemini_key_metrics ORDER BY total_calls DESC');
      return rows;
    } catch (e) {
      return [];
    }
  }

  /**
   * Reset Key Metrics
   */
  async resetKeyMetrics() {
    try {
      await query('TRUNCATE TABLE gemini_key_metrics');
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Backward-compatible simple reply generator
   */
  async generateResponse(promptText, conversationHistory = [], userSummaryText = null, options = {}) {
    const res = await this.generateResponseWithDetails(promptText, conversationHistory, userSummaryText, options);
    return res.success ? res.reply : null;
  }

  /**
   * Gemini Decision 1 (Decisions API) with True Round-Robin Multi-Key & Automatic Failover
   * Endpoint: POST https://generativelanguage.googleapis.com/v1beta/decisions
   * Evaluates closed-set questions (choice, noul, score) in ~150-300ms with 0 output tokens.
   * @param {string|Array} input - Input text or multimodal array
   * @param {object} questions - Dictionary of question definitions { key: { type, instructions, criteria } }
   * @param {object} options - { sessionId, timeout }
   * @returns {Promise<{ answers: object, usage: object }|null>}
   */
  async decide(input, questions, options = {}) {
    const { sessionId = null, timeout = 7000 } = options;
    const { keys } = await this.getSessionApiContext(sessionId);
    if (!keys || keys.length === 0) {
      logger.warn(`[Gemini Decisions] No API keys available for session ${sessionId}`);
      return null;
    }

    const sessionKeyIdx = this.getStartingKeyIndex(sessionId || 'global', keys.length);
    const payload = {
      model: 'gemini-decision-1',
      input,
      questions
    };

    const url = 'https://generativelanguage.googleapis.com/v1beta/decisions';

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (sessionKeyIdx + i) % keys.length;
      const key = keys[currentKeyIdx];
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
      const startTime = Date.now();

      try {
        let resData = null;
        let statusCode = 200;

        if (typeof axios !== 'undefined' && axios && typeof axios.post === 'function') {
          const res = await axios.post(url, payload, {
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': key
            },
            timeout
          });
          resData = res.data;
          statusCode = res.status;
        } else if (typeof fetch === 'function') {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': key
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeout)
          });
          statusCode = res.status;
          resData = await res.json();
          if (statusCode >= 400) {
            const err = new Error(resData?.error?.message || `HTTP ${statusCode}`);
            err.response = { status: statusCode, data: resData };
            throw err;
          }
        }

        if (statusCode === 200 && resData && resData.answers) {
          const latencyMs = Date.now() - startTime;
          const nextIdx = (currentKeyIdx + 1) % keys.length;
          this.sessionKeyIndices.set(sessionId || 'global', nextIdx);
          this.decisionKeyIndex = nextIdx;
          this.keyIndex = nextIdx;

          // Record AI telemetry log for Gemini Decisions API
          const usage = resData.usage || {};
          await this.recordKeyUsage(keyMasked, 'gemini-decision-1', true, null, {
            sessionId,
            taskType: options.taskType || 'INTENT_DECISION',
            promptTokens: usage.total_input_tokens || 0,
            candidatesTokens: usage.total_output_tokens || 0,
            totalTokens: usage.total_tokens || 0,
            latencyMs,
            callerJid: options.callerJid || null
          });

          logger.debug(`[Gemini Decisions API] Round-Robin Key #${currentKeyIdx + 1}/${keys.length} (${keyMasked}) SUCCESS in ${latencyMs}ms`);
          return resData;
        }
      } catch (err) {
        const latencyMs = Date.now() - startTime;
        const errMsg = err.response?.data?.error?.message || err.message;
        const statusCode = err.response?.status;
        logger.warn(`[Gemini Decisions Fail] Key #${currentKeyIdx + 1} (${keyMasked}) [HTTP ${statusCode}]: ${errMsg}`);

        // Record failed/rate-limited attempt in telemetry
        await this.recordKeyUsage(keyMasked, 'gemini-decision-1', false, errMsg, {
          sessionId,
          taskType: options.taskType || 'INTENT_DECISION',
          latencyMs,
          callerJid: options.callerJid || null
        });

        if (statusCode === 400) {
          // Bad request with payload schema, break to avoid looping bad schema over all keys
          break;
        }
      }
    }

    return null;
  }

  /**
   * High-Speed Intent Classifier for WhatsApp Incoming Messages (Text, Audio, Image, Document)
   * Uses Gemini Decision 1 to accurately route messages to correct services in <300ms (Text) or <900ms (Audio/Image/Doc).
   * Directly supports multimodal inputs: Text, Audio, Image, Video, and PDF.
   * @param {string|object} inputData - String message OR { audioBase64, mimeType } OR { imageBase64, mimeType, caption } OR { docBase64, mimeType, caption }
   * @param {object} options - { sessionId }
   * @returns {Promise<{ intent: string, confidence: number, is_reminder: boolean, is_opt_out: boolean, wants_voice_note: boolean }|null>}
   */
  async classifyWhatsAppIntent(inputData, options = {}) {
    if (!inputData) return null;

    let inputPayload = null;
    const history = Array.isArray(options.history) ? options.history : [];
    let contextPrefix = '';

    if (history.length > 0) {
      const recentTurns = history.slice(-6);
      const formatted = recentTurns.map(item => {
        const role = (item.role === 'model' || item.role === 'assistant') ? 'Assistant' : 'User';
        const text = (item.parts?.[0]?.text || item.message || item.content || '').trim();
        return text ? `${role}: ${text}` : null;
      }).filter(Boolean).join('\n');
      if (formatted) {
        contextPrefix = `[Recent Conversation Context]:\n${formatted}\n\n`;
      }
    }

    if (typeof inputData === 'string') {
      const cleanText = inputData.trim();
      if (cleanText.length === 0) return null;
      inputPayload = contextPrefix 
        ? `${contextPrefix}[Current Message to Classify]:\n"${cleanText}"`
        : cleanText;
    } else if (typeof inputData === 'object') {
      if (inputData.audioBase64) {
        let cleanMime = inputData.mimeType ? inputData.mimeType.split(';')[0].trim() : 'audio/ogg';
        if (!cleanMime || cleanMime === 'audio/ogg; codecs=opus') cleanMime = 'audio/ogg';
        inputPayload = [];
        if (contextPrefix) {
          inputPayload.push({ type: 'text', text: contextPrefix });
        }
        inputPayload.push({ type: 'audio', data: inputData.audioBase64, mime_type: cleanMime });
      } else if (inputData.imageBase64) {
        let cleanMime = inputData.mimeType ? inputData.mimeType.split(';')[0].trim() : 'image/jpeg';
        inputPayload = [];
        if (contextPrefix) {
          inputPayload.push({ type: 'text', text: contextPrefix });
        }
        inputPayload.push({ type: 'image', data: inputData.imageBase64, mime_type: cleanMime });
        if (inputData.caption && inputData.caption.trim()) {
          inputPayload.push({ type: 'text', text: inputData.caption.trim().substring(0, 500) });
        }
      } else if (inputData.docBase64) {
        let cleanMime = inputData.mimeType ? inputData.mimeType.split(';')[0].trim() : 'application/pdf';
        inputPayload = [];
        if (contextPrefix) {
          inputPayload.push({ type: 'text', text: contextPrefix });
        }
        inputPayload.push({ type: 'document', data: inputData.docBase64, mime_type: cleanMime });
        if (inputData.caption && inputData.caption.trim()) {
          inputPayload.push({ type: 'text', text: inputData.caption.trim().substring(0, 500) });
        }
      } else if (Array.isArray(inputData)) {
        inputPayload = inputData;
      }
    }

    if (!inputPayload) return null;

    const questions = {
      service_intent: {
        type: 'choice',
        instructions: 'Identify the exact service or intent the user is requesting in Bengali, Banglish, Hindi, or English.',
        criteria: {
          'electricity_bill': 'User asks about WBSEDCL electricity bill, current bill, bill amount, consumer ID, or payment receipt.',
          'voter_search': 'User asks about voter card, EPIC number, voter list, polling booth, or voter slip.',
          'banglarbhumi_land': 'User asks about Banglarbhumi land records, parcha, khatian, dag, plot details, land ownership, mouza map (মৌজা ম্যাপ বা নকশা), or applying/ordering RoR/PI/PLM certified copy (পর্চা বা আরওআর বা মৌজা নকশা আবেদন).',
          'cricket_score': 'User asks about live cricket score, match status, score updates, or cricket match.',
          'pnr_status': 'User asks for 10-digit Indian Railway PNR status or train ticket confirmation.',
          'train_status': 'User asks for live train running status, train location, train delay, or train time.',
          'job_alerts': 'User asks for government job vacancies, employment alerts, karmasangsthan, or recruitment news.',
          'reminder': 'User asks to set a reminder, remember a task, alert at a specific time, schedule an alarm, list saved reminders, or cancel a reminder (যেমন: মনে করিয়ে দিও, রিমাইন্ডার দাও, অ্যালার্ম দাও, কালকে মনে রেখো, remind me, set reminder).',
          'astrology': 'User asks for astrology, horoscope, rashifal, kundli, marriage prediction, or planetary reading.',
          'image_generation': 'User asks to draw, generate, create, or imagine a picture/photo/image.',
          'web_search': 'User asks for today\'s real-time external info (e.g. today\'s gold/silver rate, petrol price, weather forecast, breaking news).',
          'general_chat': 'General conversation, greetings, questions, casual talk, or queries outside specific utility services.'
        }
      },
      link_action: {
        type: 'choice',
        instructions: 'If a URL or web link is present in the input, classify its category.',
        criteria: {
          'none': 'No web URL is present in the message.',
          'news_article': 'News portal, blog post, Wikipedia, informational article, or documentation webpage.',
          'video_media': 'YouTube, Facebook video/reel, Instagram reel, or video streaming link.',
          'social_post': 'General social media post, profile link, or tweet.',
          'suspicious_scam': 'Phishing link, fake lottery, betting/gambling, adult content, or suspicious URL.'
        }
      },
      should_fetch_web_content: {
        type: 'noul',
        instructions: 'Does the message contain a readable web article, news link, or informational webpage that should be fetched and read to answer the user?'
      },
      needs_live_search: {
        type: 'noul',
        instructions: 'Does the user query ask for today\'s live/current information that requires a real-time web search (e.g. today\'s gold rate, petrol price, current weather, breaking news)?'
      },
      is_escalation: {
        type: 'noul',
        instructions: 'Is the user expressing severe anger, extreme frustration, demanding human/admin support, or reporting a critical urgent failure?'
      },
      is_automated_bot: {
        type: 'noul',
        instructions: 'Is this message clearly sent by an automated bot, customer care IVR auto-responder, WhatsApp Business greeting, out-of-office autoreply, or circular ping-pong loop rather than a real human typing?'
      },
      complexity: {
        type: 'choice',
        instructions: 'Estimate the cognitive reasoning complexity required to respond.',
        criteria: {
          'simple': 'Short greeting, basic single-fact query, routine acknowledgment, or casual chat.',
          'standard': 'Normal conversational reply, balanced explanation, or standard service handling.',
          'complex': 'In-depth multi-step reasoning, mathematical problem, legal/document detailed analysis, or complex code.'
        }
      },
      is_reminder: {
        type: 'noul',
        instructions: 'Is the user genuinely asking to set a future task reminder, alarm, or be alerted at a specific time (e.g. remind me, মনে করিয়ে দিও)?'
      },
      is_opt_out: {
        type: 'noul',
        instructions: 'Is the user explicitly requesting to stop, unsubscribe, opt out, or cancel automated promotional alerts (e.g. words like "STOP", "UNSUBSCRIBE", "STOP PROMO", "আর মেসেজ দিও না", "মেসেজ বন্ধ করো", "অ্যালার্ট বন্ধ করো")? CRITICAL: Mentioning bed/B.Ed/D.El.Ed/M.Ed/B.Sc/M.Sc degrees, going to sleep/bed, casual greetings, or conversational questions are STRICTLY NOT opt-out requests.'
      },
      wants_voice_note: {
        type: 'noul',
        instructions: 'Does the user explicitly ask to hear audio, listen to a voice note, or request spoken words instead of text?'
      }
    };

    try {
      const decisionResult = await this.decide(inputPayload, questions, options);
      if (decisionResult && decisionResult.answers) {
        const answers = decisionResult.answers;
        const serviceChoice = answers.service_intent?.choice || 'general_chat';
        const confidence = answers.service_intent?.confidence || 0.5;
        const isOptOut = (answers.is_opt_out?.noul || 0) > 0.8;
        const isReminder = (answers.is_reminder?.noul || 0) > 0.7 || serviceChoice === 'reminder';
        const wantsVoiceNote = (answers.wants_voice_note?.noul || 0) > 0.8;
        const linkAction = answers.link_action?.choice || 'none';
        const shouldFetchWeb = (answers.should_fetch_web_content?.noul || 0) > 0.65 || linkAction === 'news_article';
        const needsLiveSearch = (answers.needs_live_search?.noul || 0) > 0.7 || serviceChoice === 'web_search';
        const isEscalation = (answers.is_escalation?.noul || 0) > 0.75;
        const isAutomatedBot = (answers.is_automated_bot?.noul || 0) > 0.70;
        const complexity = answers.complexity?.choice || 'standard';

        return {
          intent: serviceChoice,
          confidence,
          is_reminder: isReminder,
          is_opt_out: isOptOut,
          wants_voice_note: wantsVoiceNote,
          is_automated_bot: isAutomatedBot,
          link_action: linkAction,
          should_fetch_web_content: shouldFetchWeb,
          needs_live_search: needsLiveSearch,
          is_escalation: isEscalation,
          complexity,
          rawAnswers: answers
        };
      }
    } catch (err) {
      logger.warn(`[Classify Intent Error]: ${err.message}`);
    }

    return null;
  }

  /**
   * Fast Document & Print Queue Classifier using Gemini Decision 1
   * Directly inspects incoming PDF / Image documents in ~900ms with 0 output tokens.
   * Classifies document category, print suitability, color mode, and payment receipt detection.
   * @param {string} dataBase64 - Base64 encoded PDF or image data
   * @param {string} mimeType - e.g. 'application/pdf', 'image/jpeg', 'image/png'
   * @param {string|null} caption - Optional user caption or original filename
   * @param {object} options - { sessionId }
   * @returns {Promise<{ category: string, confidence: number, is_printable: boolean, print_mode: string, is_payment_success: boolean, rawAnswers: object }|null>}
   */
  async classifyDocument(dataBase64, mimeType = 'application/pdf', caption = null, options = {}) {
    if (!dataBase64) return null;
    let cleanMime = mimeType ? mimeType.split(';')[0].trim() : 'application/pdf';
    const isPdf = cleanMime.includes('pdf');
    const inputType = isPdf ? 'document' : 'image';

    const input = [
      { type: inputType, data: dataBase64, mime_type: cleanMime }
    ];
    if (caption && caption.trim()) {
      input.push({ type: 'text', text: `User note / original file name: ${caption.trim().substring(0, 300)}` });
    }

    const questions = {
      doc_category: {
        type: 'choice',
        instructions: 'Categorize the type of document or image provided.',
        criteria: {
          'land_record_ror': 'Banglarbhumi land record, ROR, Parcha, or plot document.',
          'electricity_bill': 'WBSEDCL or electricity bill, invoice, or consumer receipt.',
          'identity_card': 'Aadhaar Card, Voter Card (EPIC), PAN Card, Ration Card, or Driving License.',
          'bank_passbook': 'Bank passbook, account statement, cheque, or banking document.',
          'payment_screenshot': 'UPI, PhonePe, Google Pay, Paytm, or net banking transaction payment confirmation screenshot.',
          'job_admit_card': 'Government job application, admit card, hall ticket, or exam result.',
          'casual_photo': 'Personal portrait, selfie, scenery, meme, or casual graphic.',
          'other_document': 'General certificate, school/college document, legal paper, or other paperwork.'
        }
      },
      is_printable: {
        type: 'noul',
        instructions: 'Is this document or image suitable, legible, and meant for printing?'
      },
      print_mode: {
        type: 'choice',
        instructions: 'What print color mode is most appropriate for this file?',
        criteria: {
          'black_and_white': 'Standard text document, black and white print is sufficient.',
          'color': 'Color photo, ID card with photo, or colored certificate requiring color print.'
        }
      },
      is_payment_success: {
        type: 'noul',
        instructions: 'If this is a payment receipt or screenshot, does it show a successful payment transaction?'
      }
    };

    try {
      const decisionResult = await this.decide(input, questions, { taskType: 'DOCUMENT_CLASSIFICATION', ...options });
      if (decisionResult && decisionResult.answers) {
        const answers = decisionResult.answers;
        return {
          category: answers.doc_category?.choice || 'other_document',
          confidence: answers.doc_category?.confidence || 0.5,
          is_printable: (answers.is_printable?.noul || 0) > 0.5,
          print_mode: answers.print_mode?.choice || 'black_and_white',
          is_payment_success: (answers.is_payment_success?.noul || 0) > 0.7,
          rawAnswers: answers
        };
      }
    } catch (err) {
      logger.warn(`[Classify Document Error]: ${err.message}`);
    }
    return null;
  }
}

module.exports = new GeminiService();
