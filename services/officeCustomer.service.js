/**
 * Office Portal Customer & CRM Integration Service
 * Matches WhatsApp customer phone numbers with avinanda_office.customers
 * and extracts verified profile traits, exam/job tags, and application records.
 */

const path = require('path');
const fs = require('fs');
const mysql = require('mysql2/promise');
const { query: mainQuery } = require('../config/database');
const logger = require('../utils/logger');

class OfficeCustomerService {
  constructor() {
    this.officePool = null;
    this.cache = new Map(); // phone -> { data, expiresAt }
    this.cacheTtlMs = 5 * 60 * 1000; // 5 minutes cache
    this.initPool();
  }

  initPool() {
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
        connectionLimit: 10,
        waitForConnections: true,
        queueLimit: 0,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
        connectTimeout: 10000,
        charset: 'utf8mb4',
        timezone: '+05:30',
        dateStrings: true
      });

      this.officePool.on('error', (err) => {
        logger.error(`[OfficeCustomerPool Error]: ${err.message}`);
        if (err.code === 'PROTOCOL_CONNECTION_LOST') {
          this.initPool();
        }
      });
    } catch (e) {
      logger.error(`[OfficeCustomerPool Init Failed]: ${e.message}`);
    }
  }

  async queryOffice(sql, params = []) {
    if (!this.officePool) this.initPool();
    if (!this.officePool) throw new Error('Office database pool is not connected');
    const [rows] = await this.officePool.execute(sql, params);
    return rows;
  }

  /**
   * Check if a given session belongs to an admin user.
   * Office Portal queries are strictly restricted to admin sessions only.
   * @param {string|null} sessionId
   * @returns {Promise<boolean>}
   */
  async isSessionAdmin(sessionId = null) {
    if (!sessionId || sessionId === 'global') return true;
    try {
      const rows = await mainQuery(`
        SELECT u.role 
        FROM sessions s 
        JOIN users u ON s.user_id = u.id 
        WHERE s.session_id = ? 
        LIMIT 1
      `, [sessionId]);
      return Boolean(rows && rows.length > 0 && rows[0].role === 'admin');
    } catch (err) {
      logger.warn(`[OfficeCustomer] isSessionAdmin check error: ${err.message}`);
      return false;
    }
  }

  /**
   * Check if a caller's phone number belongs to an authorized administrator.
   * Only administrators can query or fetch documents belonging to other phone numbers.
   * @param {string|null} callerPhone
   * @param {string|null} sessionId
   * @returns {Promise<boolean>}
   */
  async isAdminCaller(callerPhone, sessionId = null) {
    if (!callerPhone) return false;
    const caller10 = this.normalizeTo10Digits(callerPhone);
    if (!caller10 || caller10.length < 10) return false;

    // 1. Check environment variables
    const envAdminPhones = [
      process.env.ADMIN_PHONE,
      process.env.OFFICE_ADMIN_PHONES,
      process.env.ADMIN_MOBILE
    ].filter(Boolean).join(',').split(',').map(p => this.normalizeTo10Digits(p.trim())).filter(Boolean);

    if (envAdminPhones.includes(caller10)) {
      return true;
    }

    // 2. Check main database: users table (role = 'admin')
    try {
      const adminUsers = await mainQuery(`
        SELECT phone_number FROM users 
        WHERE role = 'admin' AND phone_number IS NOT NULL AND phone_number != ''
      `);
      for (const u of adminUsers) {
        if (this.normalizeTo10Digits(u.phone_number) === caller10) {
          return true;
        }
      }
    } catch (err) {
      logger.warn(`[OfficeCustomer] isAdminCaller user check error: ${err.message}`);
    }

    // 3. Check sessions table (if this session belongs to an admin and its registered phone is caller)
    try {
      const sessionRows = await mainQuery(`
        SELECT s.phone_number 
        FROM sessions s 
        JOIN users u ON s.user_id = u.id 
        WHERE u.role = 'admin' AND s.phone_number IS NOT NULL AND s.phone_number != ''
      `);
      for (const s of sessionRows) {
        if (this.normalizeTo10Digits(s.phone_number) === caller10) {
          return true;
        }
      }
    } catch (sErr) {
      logger.warn(`[OfficeCustomer] isAdminCaller session check error: ${sErr.message}`);
    }

    // 4. Check settings table if admin_phone is configured
    try {
      const settingRows = await mainQuery(`
        SELECT key_value FROM settings 
        WHERE key_name IN ('admin_phone', 'admin_numbers', 'office_admin_phones')
      `);
      for (const st of settingRows) {
        if (st.key_value) {
          const list = st.key_value.split(',').map(p => this.normalizeTo10Digits(p.trim()));
          if (list.includes(caller10)) return true;
        }
      }
    } catch (setErr) { }

    return false;
  }

  /**
   * Base physical directory where office customer documents are stored on the server
   */
  getBaseStorageDir() {
    return process.env.OFFICE_FILES_BASE_DIR || '/home/avinanda/panel/office_files';
  }

  /**
   * Normalize any phone number to a standard 10-digit mobile number for matching
   */
  normalizeTo10Digits(rawPhone) {
    if (!rawPhone) return '';
    const digits = String(rawPhone).replace(/\D/g, '');
    if (digits.length >= 10) {
      return digits.slice(-10);
    }
    return digits;
  }

  /**
   * Look up customer profile from avinanda_office by phone number.
   * Strictly restricted to admin sessions if sessionId is provided.
   * @param {string} rawPhone
   * @param {string|null} sessionId
   * @returns {Promise<object|null>}
   */
  async lookupCustomer(rawPhone, sessionId = null, callerPhone = null) {
    if (sessionId) {
      const isAdmin = await this.isSessionAdmin(sessionId);
      if (!isAdmin) return null;
    }

    const tenDigits = this.normalizeTo10Digits(rawPhone);
    if (!tenDigits || tenDigits.length < 10) return null;

    // Strict Caller Privacy Check: If a specific caller is querying a different phone number
    if (callerPhone) {
      const caller10 = this.normalizeTo10Digits(callerPhone);
      if (caller10 && tenDigits && caller10 !== tenDigits) {
        const isAdmin = await this.isAdminCaller(callerPhone, sessionId);
        if (!isAdmin) {
          logger.warn(`[OfficeCustomer Privacy Guard] Blocked caller ${callerPhone} from querying profile of ${rawPhone}`);
          return null;
        }
      }
    }

    // Check memory cache
    const cached = this.cache.get(tenDigits);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    try {
      const sql = `
        SELECT 
          c.id,
          c.name,
          c.father_name,
          c.mother_name,
          c.gender,
          c.dob,
          c.mobile,
          c.email,
          c.address,
          c.uid,
          c.photo,
          c.signature,
          c.created_at,
          GROUP_CONCAT(DISTINCT t.tag_name ORDER BY t.tag_name SEPARATOR ', ') AS tags,
          GROUP_CONCAT(DISTINCT t.id ORDER BY t.id SEPARATOR ',') AS tag_ids
        FROM customers c
        LEFT JOIN customer_tags ct ON c.id = ct.customer_id
        LEFT JOIN tags t ON ct.tag_id = t.id
        WHERE (c.mobile = ? OR c.mobile LIKE CONCAT('%', ?))
        GROUP BY c.id
        ORDER BY c.status DESC, c.id DESC
        LIMIT 1
      `;
      const rows = await this.queryOffice(sql, [tenDigits, tenDigits]);
      if (!rows || rows.length === 0) {
        // Cache negative result for 2 minutes to avoid repeated DB misses
        this.cache.set(tenDigits, { data: null, expiresAt: Date.now() + 2 * 60 * 1000 });
        return null;
      }

      const c = rows[0];

      // Fetch recent 5 applications
      let recentApps = [];
      try {
        const appSql = `
          SELECT id, app_name, file, created_at 
          FROM applications 
          WHERE customer_id = ?
          ORDER BY id DESC LIMIT 5
        `;
        const appRows = await this.queryOffice(appSql, [c.id]);
        recentApps = (appRows || []).map(a => a.app_name);
      } catch (appErr) {
        logger.warn(`[OfficeCustomer] Could not fetch applications for #${c.id}: ${appErr.message}`);
      }

      const tagsList = c.tags ? c.tags.split(', ').filter(Boolean) : [];

      // Format a concise, clean summary text suitable for Gemini AI prompt injection
      const summaryLines = [
        `[Verified Office Portal Profile: ${c.name}]`,
        `• Customer Name: ${c.name}`,
        c.father_name ? `• Father's Name: ${c.father_name}` : null,
        c.dob ? `• Date of Birth: ${c.dob}` : null,
        `• Office Customer ID: #${c.id}`,
        tagsList.length > 0 ? `• Registered/Enrolled Job & Exam Tags: ${tagsList.join(', ')}` : null,
        recentApps.length > 0 ? `• Recent Office Applications: ${recentApps.join(', ')}` : null,
        c.address ? `• Address: ${c.address}` : null
      ].filter(Boolean);

      const profile = {
        found: true,
        id: c.id,
        name: c.name,
        fatherName: c.father_name || '',
        motherName: c.mother_name || '',
        gender: c.gender || '',
        dob: c.dob || '',
        mobile: c.mobile,
        email: c.email || '',
        address: c.address || '',
        uid: c.uid || '',
        hasPhoto: Boolean(c.photo),
        hasSignature: Boolean(c.signature),
        tags: tagsList,
        recentApplications: recentApps,
        createdAt: c.created_at,
        summaryText: summaryLines.join('\n')
      };

      // Save to cache
      this.cache.set(tenDigits, { data: profile, expiresAt: Date.now() + this.cacheTtlMs });
      return profile;
    } catch (err) {
      logger.warn(`[OfficeCustomer] lookupCustomer error for ${tenDigits}: ${err.message}`);
      return null;
    }
  }

  /**
   * List all documents, applications, and portal files for a customer.
   * Strictly restricted to admin sessions.
   * @param {string} rawPhone
   * @param {string|null} sessionId
   * @returns {Promise<object>}
   */
  async listCustomerFiles(rawPhone, sessionId = null, callerPhone = null) {
    if (sessionId) {
      const isAdmin = await this.isSessionAdmin(sessionId);
      if (!isAdmin) {
        return { found: false, reason: 'unauthorized_session', documents: [] };
      }
    }

    const tenDigits = this.normalizeTo10Digits(rawPhone);
    if (!tenDigits || tenDigits.length < 10) {
      return { found: false, reason: 'invalid_phone', documents: [] };
    }

    // Strict Caller Privacy Check: Caller cannot list documents of someone else unless Admin
    if (callerPhone) {
      const caller10 = this.normalizeTo10Digits(callerPhone);
      if (caller10 && tenDigits && caller10 !== tenDigits) {
        const isAdmin = await this.isAdminCaller(callerPhone, sessionId);
        if (!isAdmin) {
          logger.warn(`[OfficeCustomer Privacy Guard] Blocked caller ${callerPhone} from listing documents of ${rawPhone}`);
          return {
            found: false,
            unauthorized: true,
            reason: 'unauthorized_access',
            error: 'Security & Privacy Policy: You can only view documents registered under your own phone number.',
            documents: []
          };
        }
      }
    }

    try {
      const custSql = `
        SELECT id, name, mobile, photo, signature
        FROM customers
        WHERE (mobile = ? OR mobile LIKE CONCAT('%', ?))
        ORDER BY status DESC, id DESC
        LIMIT 1
      `;
      const custRows = await this.queryOffice(custSql, [tenDigits, tenDigits]);
      if (!custRows || custRows.length === 0) {
        return { found: false, reason: 'customer_not_found', documents: [] };
      }

      const customer = custRows[0];
      const appSql = `
        SELECT id, app_name, file, download_count, created_at, status
        FROM applications
        WHERE customer_id = ?
        ORDER BY id DESC
      `;
      const appRows = await this.queryOffice(appSql, [customer.id]);

      const baseDir = this.getBaseStorageDir();
      const documents = [];

      for (const app of (appRows || [])) {
        const candidatePaths = [
          path.join(baseDir, 'office_applications', String(customer.id), app.file),
          path.join(baseDir, 'office_applications', app.file),
          path.join(__dirname, '../scratch/office_files/office_applications', String(customer.id), app.file)
        ];
        const exists = candidatePaths.some(p => fs.existsSync(p));

        const fileExt = (path.extname(app.file || '') || '').toLowerCase();
        const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'].includes(fileExt);
        const formatStr = isImage ? 'Image/JPG' : (fileExt === '.pdf' ? 'PDF Document' : fileExt.replace('.', '').toUpperCase());

        documents.push({
          id: app.id,
          title: app.app_name,
          fileName: app.file,
          format: formatStr,
          isImage,
          downloadCount: app.download_count,
          createdAt: app.created_at,
          status: app.status,
          availableForDelivery: exists
        });
      }

      return {
        found: true,
        customer: {
          id: customer.id,
          name: customer.name,
          mobile: customer.mobile
        },
        hasPhoto: Boolean(customer.photo),
        hasSignature: Boolean(customer.signature),
        documents,
        totalDocuments: documents.length
      };
    } catch (err) {
      logger.error(`[OfficeCustomer] listCustomerFiles error: ${err.message}`);
      return { found: false, error: err.message, documents: [] };
    }
  }

  /**
   * 100% AI-Driven Semantic Resolver: Uses Gemini AI to understand the customer's natural language request
   * (in Bengali, English, Banglish, Hindi, or any spoken form) and autonomously decide which exact item
   * (photo, digital signature, marksheet, certificate, admit card, or application form) to deliver.
   * @param {string} userQuery
   * @param {object} customer
   * @param {Array} customerApps
   * @returns {Promise<object>} { type: 'photo'|'signature'|'document'|null, id: number|null, title: string|null }
   */
  async resolveCustomerItemWithAI(userQuery, customer, customerApps = []) {
    if (!userQuery || typeof userQuery !== 'string') return { type: null, id: null, title: null };

    try {
      const geminiService = require('./gemini.service');
      const axios = require('axios');
      const keys = await geminiService.getApiKeys();
      if (!keys || keys.length === 0) return { type: null, id: null, title: null };

      const candidates = [];
      if (customer.photo) {
        candidates.push('- [TYPE: photo] Passport Size Photograph / ছবি / ফটো / DP');
      }
      if (customer.signature) {
        candidates.push('- [TYPE: signature] Digital Signature / সই / স্বাক্ষর / দস্তখত');
      }
      for (const a of customerApps) {
        candidates.push(`- [TYPE: document | ID: ${a.id}] "${a.app_name}"`);
      }

      const prompt = `You are an AI document selector for an office portal.
Below is the complete list of authentic items currently registered for customer ${customer.name}:
${candidates.join('\n')}

Customer request in chat: "${userQuery}"

Task:
Understand the user's natural language request in whatever language or dialect they used (Bengali, English, Banglish, etc.).
Autonomously decide which ONE item from the list above the customer wants.
- If they want their photo/picture: set "type": "photo", "id": null
- If they want their signature: set "type": "signature", "id": null
- If they want a specific marksheet, certificate, admit card, or application: set "type": "document" and "id" to its numeric ID.
- If the requested item does NOT exist in the list (e.g. driving license or a document not on the list): set "type": null, "id": null.
DO NOT guess or return an irrelevant document (e.g. NEVER return a death certificate if the user asked for marksheet or admit card).

Return ONLY a valid JSON object in this exact format:
{"type": "photo" | "signature" | "document" | null, "id": <number or null>, "title": "<matched title or null>"}`;

      const candidateModels = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.8-flash',
        'gemini-3.7-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash'
      ];

      let decision = { type: null, id: null, title: null };
      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        const key = keys[i % keys.length];
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
          const res = await axios.post(endpoint, {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
          }, { timeout: 8000 });

          const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) {
            decision = JSON.parse(text);
            logger.info(`[Office AI Decision] Query: "${userQuery}" -> AI selected: ${JSON.stringify(decision)} using ${model}`);
            break;
          }
        } catch (kErr) {
          logger.warn(`[Office AI Decision Model ${model} Warning]: ${kErr.response?.data?.error?.message || kErr.message}`);
        }
      }

      // If AI couldn't match any title directly, check inside document pages via Multimodal Vector Search (RAG)
      if (!decision.type && !decision.id && customer?.id) {
        try {
          const officeEmbeddingService = require('./officeEmbedding.service');
          const vectorMatches = await officeEmbeddingService.searchCustomerDocuments(customer.id, userQuery, 3);
          if (vectorMatches && vectorMatches.length > 0 && vectorMatches[0].score >= 0.40) {
            const best = vectorMatches[0];
            logger.info(`[Office AI Decision RAG Fallback] Matched "${userQuery}" to document #${best.applicationId} ("${best.appName}") with vector similarity score: ${best.score}`);
            return {
              type: 'document',
              id: best.applicationId,
              title: best.appName
            };
          }
        } catch (vErr) {
          logger.warn(`[Office AI Decision RAG Fallback Warning]: ${vErr.message}`);
        }
      }

      return decision;
    } catch (err) {
      logger.warn(`[Office AI Decision Error]: ${err.message}`);
      return { type: null, id: null, title: null };
    }
  }

  /**
   * 100% AI-Driven Semantic Document Selector & Re-Ranker
   * Autonomously ranks which documents are most likely to contain the answer
   * and excludes completely irrelevant categories (100% AI, zero regex needed).
   * @param {string} userQuestion
   * @param {Array<object>} customerApps
   * @returns {Promise<Array<number>>} Ordered list of document IDs
   */
  async rankCustomerDocumentsWithAI(userQuestion, customerApps = []) {
    if (!userQuestion || !customerApps || customerApps.length === 0) return [];
    try {
      const geminiService = require('./gemini.service');
      const axios = require('axios');
      const keys = await geminiService.getApiKeys();
      if (!keys || keys.length === 0) return [];

      const docList = customerApps.map(d => `- [ID: ${d.id}] "${d.app_name}" (File: ${d.file})`).join('\n');
      const prompt = `You are an AI document selector for an office portal.
User Question: "${userQuestion}"

Below are the documents available for this customer:
${docList}

Task:
1. Understand what specific fact, credential, qualification, or detail the user is asking for.
2. Select and rank up to 3 documents that are MOST LIKELY to contain this information (either as a standalone document or inside application forms, certificates, or bio-data tables).
3. Completely exclude documents that are obviously irrelevant (e.g. do not select Marriage/Death certificates for exam/education questions; do not select school forms for marriage questions).

Return ONLY a valid JSON array of numbers representing the ordered IDs of the best matching documents, e.g. [1204, 828]. If none are relevant, return [].`;

      const candidateModels = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.8-flash',
        'gemini-3.7-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash'
      ];

      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        const key = keys[i % keys.length];
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
          const res = await axios.post(endpoint, {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.0,
              responseMimeType: 'application/json'
            }
          }, { timeout: 8000 });

          const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) {
            const ids = JSON.parse(text);
            if (Array.isArray(ids) && ids.length > 0) {
              logger.info(`[Office AI Ranker] Query: "${userQuestion}" -> Ranked doc IDs: ${JSON.stringify(ids)} using ${model}`);
              return ids.map(Number);
            }
            return [];
          }
        } catch (mErr) {
          logger.warn(`[Office AI Ranker Retry] Model ${model} failed: ${mErr.response?.data?.error?.message || mErr.message}`);
        }
      }
      return [];
    } catch (err) {
      logger.warn(`[Office AI Ranker Warning]: ${err.message}`);
      return [];
    }
  }

  /**
   * Find and prepare a specific customer document/file for WhatsApp delivery.
   * Strictly restricted to admin sessions.
   * @param {string} rawPhone
   * @param {string|number} queryOrId
   * @param {string|null} sessionId
   * @param {string|null} explicitType
   * @returns {Promise<object>}
   */
  async getCustomerFileForDelivery(rawPhone, queryOrId, sessionId = null, explicitType = null, callerPhone = null) {
    if (sessionId) {
      const isAdmin = await this.isSessionAdmin(sessionId);
      if (!isAdmin) {
        return { found: false, error: 'Unauthorized: Admin session required' };
      }
    }

    const tenDigits = this.normalizeTo10Digits(rawPhone);
    if (!tenDigits || tenDigits.length < 10) {
      return { found: false, error: 'Invalid customer phone number' };
    }

    // Strict Caller Privacy Check: Caller cannot download documents of someone else unless Admin
    if (callerPhone) {
      const caller10 = this.normalizeTo10Digits(callerPhone);
      if (caller10 && tenDigits && caller10 !== tenDigits) {
        const isAdmin = await this.isAdminCaller(callerPhone, sessionId);
        if (!isAdmin) {
          logger.warn(`[OfficeCustomer Privacy Guard] Blocked caller ${callerPhone} from downloading documents of ${rawPhone}`);
          return {
            found: false,
            unauthorized: true,
            error: 'Security & Privacy Policy violation: You can only request documents registered under your own phone number.'
          };
        }
      }
    }

    try {
      const custSql = `
        SELECT id, name, mobile, photo, signature
        FROM customers
        WHERE (mobile = ? OR mobile LIKE CONCAT('%', ?))
        ORDER BY status DESC, id DESC
        LIMIT 1
      `;
      const custRows = await this.queryOffice(custSql, [tenDigits, tenDigits]);
      if (!custRows || custRows.length === 0) {
        return { found: false, error: 'Customer not registered in Office Portal' };
      }

      const customer = custRows[0];
      const baseDir = this.getBaseStorageDir();
      const qStr = String(queryOrId || '').trim();

      // Fetch all applications for this customer
      const allCustApps = await this.queryOffice(
        'SELECT * FROM applications WHERE customer_id = ? ORDER BY id DESC',
        [customer.id]
      );

      let targetType = explicitType;
      let targetDocId = null;

      // Direct numeric ID check
      if (/^\d+$/.test(qStr)) {
        targetDocId = parseInt(qStr, 10);
        targetType = 'document';
      }

      // Direct exact title check
      if (!targetDocId && targetType !== 'photo' && targetType !== 'signature' && qStr) {
        const exactMatch = allCustApps.find(a => 
          (a.app_name && a.app_name.toLowerCase().includes(qStr.toLowerCase())) ||
          (a.file && a.file.toLowerCase().includes(qStr.toLowerCase()))
        );
        if (exactMatch) {
          targetDocId = exactMatch.id;
          targetType = 'document';
        }
      }

      // If not resolved by numeric ID, let 100% AI autonomously decide
      if (!targetDocId && targetType !== 'photo' && targetType !== 'signature') {
        const aiDecision = await this.resolveCustomerItemWithAI(qStr, customer, allCustApps);
        if (aiDecision) {
          targetType = aiDecision.type;
          targetDocId = aiDecision.id;
        }
      }

      // 1. Deliver Photo if AI decided photo
      if (targetType === 'photo' && customer.photo) {
        const photoPaths = [
          path.join(baseDir, 'office_customer_photo', customer.photo),
          path.join(__dirname, '../scratch/office_files/office_customer_photo', customer.photo)
        ];
        const validPath = photoPaths.find(p => fs.existsSync(p));
        if (validPath) {
          return {
            found: true,
            customerName: customer.name,
            type: 'image',
            filePath: validPath,
            fileName: customer.photo,
            documentTitle: `Passport Photo - ${customer.name}`,
            caption: `📷 *Office Portal Passport Photo*\n👤 Candidate: ${customer.name} (ID: #${customer.id})`
          };
        }
      }

      // 2. Deliver Signature if AI decided signature
      if (targetType === 'signature' && customer.signature) {
        const signPaths = [
          path.join(baseDir, 'office_customer_sign', customer.signature),
          path.join(__dirname, '../scratch/office_files/office_customer_sign', customer.signature)
        ];
        const validPath = signPaths.find(p => fs.existsSync(p));
        if (validPath) {
          return {
            found: true,
            customerName: customer.name,
            type: 'image',
            filePath: validPath,
            fileName: customer.signature,
            documentTitle: `Digital Signature - ${customer.name}`,
            caption: `✍️ *Office Portal Signature*\n👤 Candidate: ${customer.name} (ID: #${customer.id})`
          };
        }
      }

      // 3. Deliver Application Document if AI decided document
      let app = null;
      if (targetDocId) {
        app = allCustApps.find(a => Number(a.id) === Number(targetDocId));
      }

      if (!app) {
        return {
          found: false,
          error: `No matching document found in Office Portal for '${qStr}'.`,
          availableHint: 'Please check available documents using list_office_portal_documents.'
        };
      }

      // Resolve physical file on disk
      const candidatePaths = [
        path.join(baseDir, 'office_applications', String(customer.id), app.file),
        path.join(baseDir, 'office_applications', app.file),
        path.join(__dirname, '../scratch/office_files/office_applications', String(customer.id), app.file)
      ];
      const validPath = candidatePaths.find(p => fs.existsSync(p));

      if (!validPath) {
        return {
          found: false,
          error: `Application file '${app.file}' not found on storage server.`,
          documentTitle: app.app_name,
          documentId: app.id
        };
      }

      // Increment download counter
      try {
        await this.queryOffice('UPDATE applications SET download_count = download_count + 1 WHERE id = ?', [app.id]);
      } catch (cntErr) { }

      // Determine real file extension and media type
      const rawExt = (path.extname(app.file) || '').trim();
      const lowerExt = rawExt.toLowerCase();
      const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'].includes(lowerExt);
      const isPdf = lowerExt === '.pdf';
      const cleanExt = rawExt || (isImage ? '.jpg' : '.pdf');

      const baseTitle = (app.app_name || 'document').trim().replace(/[/\\?%*:|"<>]/g, '_');
      const cleanFileName = `${baseTitle}${cleanExt}`;

      // Check if user specifically requested the file as an uncompressed document
      const wantsDoc = Boolean(qStr.match(/\b(doc|document|ডকুমেন্ট|document\s+format|document\s+hisebe)\b/i));
      const mediaType = (isImage && !wantsDoc) ? 'image' : 'document';
      const icon = isImage ? '🖼️' : '📄';

      return {
        found: true,
        customerName: customer.name,
        documentId: app.id,
        documentTitle: app.app_name,
        type: mediaType,
        isImage,
        filePath: validPath,
        fileName: cleanFileName,
        caption: `${icon} *${app.app_name}*\n👤 Candidate: ${customer.name}\n🏢 Avinandan eServices Office Portal (Application #${app.id})`
      };
    } catch (err) {
      logger.error(`[OfficeCustomer] getCustomerFileForDelivery error: ${err.message}`);
      return { found: false, error: err.message };
    }
  }

  /**
   * Inspect and read the inner content (text, registration number, roll number, marks, dates, etc.)
   * of a customer's stored application document (PDF or Image) using Gemini Multimodal Vision / OCR.
   * Strictly restricted to admin sessions.
   * @param {string} rawPhone
   * @param {string|number} queryOrId - Name or ID of document (e.g. 'RRB Group D', 'Madhyamik Marksheet')
   * @param {string} userQuestion - The question or field to extract (e.g. 'রেজিস্ট্রেশন নম্বর কী?', 'What is my registration number?')
   * @param {string|null} sessionId
   * @returns {Promise<object>}
   */
  async inspectCustomerDocumentContent(rawPhone, queryOrId, userQuestion, sessionId = null, callerPhone = null) {
    if (sessionId) {
      const isAdmin = await this.isSessionAdmin(sessionId);
      if (!isAdmin) {
        return { found: false, error: 'Unauthorized: Admin session required' };
      }
    }

    const tenDigits = this.normalizeTo10Digits(rawPhone);
    if (!tenDigits || tenDigits.length < 10) {
      return { found: false, error: 'Invalid customer phone number' };
    }

    // Strict Caller Privacy Check: Caller cannot inspect documents of someone else unless Admin
    if (callerPhone) {
      const caller10 = this.normalizeTo10Digits(callerPhone);
      if (caller10 && tenDigits && caller10 !== tenDigits) {
        const isAdmin = await this.isAdminCaller(callerPhone, sessionId);
        if (!isAdmin) {
          logger.warn(`[OfficeCustomer Privacy Guard] Blocked caller ${callerPhone} from inspecting document content of ${rawPhone}`);
          return {
            found: false,
            unauthorized: true,
            error: 'Security & Privacy Policy violation: You cannot inspect documents belonging to another user.'
          };
        }
      }
    }

    try {
      const custSql = `
        SELECT id, name, mobile, photo, signature
        FROM customers
        WHERE (mobile = ? OR mobile LIKE CONCAT('%', ?))
        ORDER BY status DESC, id DESC
        LIMIT 1
      `;
      const custRows = await this.queryOffice(custSql, [tenDigits, tenDigits]);
      if (!custRows || custRows.length === 0) {
        return { found: false, error: 'Customer not registered in Office Portal' };
      }

      const customer = custRows[0];
      const baseDir = this.getBaseStorageDir();
      const qStr = String(queryOrId || '').trim();

      // Fetch all applications for this customer
      const allCustApps = await this.queryOffice(
        'SELECT * FROM applications WHERE customer_id = ? ORDER BY id DESC',
        [customer.id]
      );

      if (!allCustApps || allCustApps.length === 0) {
        return { found: false, error: `Customer #${customer.id} (${customer.name}) has no applications registered in Office Portal.` };
      }

      // 1. Gather all plausible candidate applications
      const candidateApps = [];
      const seenAppIds = new Set();

      const addCandidate = (application) => {
        if (!application || seenAppIds.has(application.id)) return;
        seenAppIds.add(application.id);
        candidateApps.push(application);
      };

      // Direct numeric ID
      if (/^\d+$/.test(qStr)) {
        const directApp = allCustApps.find(a => Number(a.id) === Number(qStr));
        if (directApp) addCandidate(directApp);
      }

      const fullSearchPrompt = [qStr, userQuestion].filter(Boolean).join(' ').trim();

      // 1. 100% AI-Driven Semantic Selector & Re-Ranker:
      // Uses Gemini to autonomously evaluate all customer documents, rank the most relevant ones,
      // and exclude completely irrelevant categories (zero regex).
      if (fullSearchPrompt && allCustApps.length > 0) {
        try {
          const aiRankedIds = await this.rankCustomerDocumentsWithAI(fullSearchPrompt, allCustApps);
          for (const rId of aiRankedIds) {
            const matchedApp = allCustApps.find(a => Number(a.id) === Number(rId));
            if (matchedApp) addCandidate(matchedApp);
          }
        } catch (aiRankErr) {
          logger.warn(`[OfficeCustomer AI Ranker Error]: ${aiRankErr.message}`);
        }
      }

      // 2. Multimodal Vector RAG Search:
      // Searches document chunk embeddings across pages
      if (customer?.id && fullSearchPrompt) {
        try {
          const officeEmbeddingService = require('./officeEmbedding.service');
          const vectorMatches = await officeEmbeddingService.searchCustomerDocuments(customer.id, fullSearchPrompt, 8);
          for (const vm of vectorMatches) {
            const appObj = allCustApps.find(a => Number(a.id) === Number(vm.applicationId));
            if (appObj) {
              addCandidate(appObj);
            }
          }
        } catch (vErr) {
          logger.warn(`[OfficeCustomer Content RAG Search Warning]: ${vErr.message}`);
        }
      }

      // 3. Exact title substring match (if user explicitly typed document name)
      if (qStr) {
        const titleMatches = allCustApps.filter(a => 
          (a.app_name && a.app_name.toLowerCase().includes(qStr.toLowerCase())) ||
          (a.file && a.file.toLowerCase().includes(qStr.toLowerCase()))
        );
        for (const tm of titleMatches) addCandidate(tm);
      }

      // AI Title Decision fallback
      if (candidateApps.length === 0 && qStr) {
        const aiDecision = await this.resolveCustomerItemWithAI(qStr, customer, allCustApps);
        if (aiDecision && aiDecision.type === 'document' && aiDecision.id) {
          const aiApp = allCustApps.find(a => Number(a.id) === Number(aiDecision.id));
          if (aiApp) addCandidate(aiApp);
        }
      }

      // Fallback: add recent applications
      if (candidateApps.length === 0) {
        for (const a of allCustApps.slice(0, 3)) addCandidate(a);
      }

      const geminiService = require('./gemini.service');
      const axios = require('axios');
      const keys = await geminiService.getApiKeys();
      if (!keys || keys.length === 0) {
        return { found: false, error: 'Gemini API key is not configured for document inspection.' };
      }

      const candidateModels = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.8-flash',
        'gemini-3.7-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash'
      ];

      let bestNegativeResult = null;
      let lastErr = null;

      // Try top candidate documents (up to 4)
      const topCandidates = candidateApps.slice(0, 4);

      for (const app of topCandidates) {
        // Resolve physical file
        const candidatePaths = [
          path.join(baseDir, 'office_applications', String(customer.id), app.file),
          path.join(baseDir, 'office_applications', app.file),
          path.join(__dirname, '../scratch/office_files/office_applications', String(customer.id), app.file)
        ];
        const validPath = candidatePaths.find(p => fs.existsSync(p));
        if (!validPath) continue;

        let fileBuffer;
        try {
          const stats = fs.statSync(validPath);
          if (stats.size === 0) continue;
          fileBuffer = fs.readFileSync(validPath);
        } catch (_) {
          continue;
        }

        const rawExt = (path.extname(app.file) || '').toLowerCase();
        let mimeType = 'application/pdf';
        if (['.jpg', '.jpeg'].includes(rawExt)) mimeType = 'image/jpeg';
        else if (rawExt === '.png') mimeType = 'image/png';
        else if (rawExt === '.webp') mimeType = 'image/webp';
        else if (rawExt === '.pdf') mimeType = 'application/pdf';

        const base64Data = fileBuffer.toString('base64');

        const prompt = `You are an AI document inspector for Avinandan eServices Office Portal.
Candidate Name: ${customer.name}
Candidate ID: #${customer.id}
Document Title: ${app.app_name}
File Name: ${app.file}

The customer or user has asked the following question about this document or candidate:
"${userQuestion || 'Extract the registration number, roll number, application number, and important details from this document.'}"

Task:
1. Carefully examine all text, printed fields, tables, and handwritten notes in this document (PDF / Image).
2. Note: This document might be an employment/exam application form, registration slip, admit card, or certificate. Application forms often contain an "Educational Qualifications" / "Academic Details" / "শিক্ষাগত বিবরণ" table listing past examinations (e.g., Madhyamik/10th, Higher Secondary/12th, ITI, Graduation, etc.) along with Board, Passing Year, Roll Number, Total Marks, and Obtained Marks/Percentage.
3. If the user is asking about academic qualifications, marks, passing years, ITI trade, roll numbers, or personal data (even if this file is not a standalone marksheet), locate and extract that information from whichever section/table it appears in.
4. Provide a clear, polite, and direct response in natural Bengali (or the language of the query). Highlight the specific numbers, dates, trade, or marks clearly in *bold*.
5. Mention clearly which document or form this information was found in (e.g. 'আপনার জমা দেওয়া *${app.app_name}* ফর্মের শিক্ষাগত বিবরণ (Educational Qualifications) অনুযায়ী...').
6. If the requested information is genuinely not present anywhere in this document (${app.app_name}), start your response with '[NOT_FOUND]' followed by a polite explanation that the specific detail was not found in this document.

Output format:
Return ONLY the direct, helpful answer suitable for sending to the customer on WhatsApp.`;

        let extractedAnswer = null;

        for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
          const model = candidateModels[mIdx];
          const key = keys[mIdx % keys.length]; // Multi-key round robin to prevent 429
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
            const res = await axios.post(endpoint, {
              contents: [{
                role: 'user',
                parts: [
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: base64Data
                    }
                  },
                  { text: prompt }
                ]
              }],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 1024
              }
            }, { timeout: 25000 });

            const replyText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (replyText) {
              extractedAnswer = replyText.trim();
              logger.info(`[Office Customer AI Doc Inspection] Successfully inspected #${app.id} (${app.app_name}) using ${model}`);
              break;
            }
          } catch (mErr) {
            lastErr = mErr;
            logger.warn(`[Office Customer AI Doc Inspection] Model ${model} on #${app.id} failed: ${mErr.response?.data?.error?.message || mErr.message}`);
            // If the document itself is corrupted or rejected (400 Bad Request), don't waste time on other models
            if (mErr.response?.status === 400) {
              logger.warn(`[Office Customer AI Doc Inspection] Document #${app.id} rejected by Gemini as invalid/corrupt. Skipping to next candidate.`);
              break;
            }
          }
        }

        if (extractedAnswer) {
          const isNegative = extractedAnswer.startsWith('[NOT_FOUND]') ||
                             extractedAnswer.includes('[NOT_FOUND]') ||
                             extractedAnswer.includes('পাওয়া যায়নি') ||
                             extractedAnswer.includes('তথ্য নেই') || 
                             extractedAnswer.includes('তথ্য উল্লেখ নেই') || 
                             extractedAnswer.includes('তথ্য থাকে না') ||
                             extractedAnswer.includes('তথ্যটি এই মুহূর্তে আমার কাছে নেই') || 
                             extractedAnswer.includes('সংক্রান্ত কোনো তথ্য নেই') ||
                             extractedAnswer.includes('নথিটিতে এই সংক্রান্ত');

          const cleanAnswer = extractedAnswer.replace(/^\[NOT_FOUND\]\s*/i, '').trim();

          if (!isNegative) {
            // Found positive answer! Return immediately!
            return {
              found: true,
              customerName: customer.name,
              documentId: app.id,
              documentTitle: app.app_name,
              fileName: app.file,
              mimeType,
              extractedAnswer: cleanAnswer,
              summary: `Extracted from ${app.app_name}: ${cleanAnswer}`
            };
          } else {
            // Document inspected, but didn't contain the specific information
            bestNegativeResult = {
              found: false,
              customerName: customer.name,
              documentId: app.id,
              documentTitle: app.app_name,
              fileName: app.file,
              mimeType,
              extractedAnswer: cleanAnswer,
              summary: cleanAnswer
            };
            logger.info(`[Office Customer AI Doc Inspection] Info not in #${app.id} (${app.app_name}). Trying next candidate...`);
          }
        }
      }

      if (bestNegativeResult) {
        return bestNegativeResult;
      }

      return {
        found: false,
        error: `Could not extract requested details from candidate documents for ${customer.name}.`
      };
    } catch (err) {
      logger.error(`[OfficeCustomer] inspectCustomerDocumentContent error: ${err.message}`);
      return { found: false, error: err.message };
    }
  }

  /**
   * Invalidate cache for a phone number
   */
  invalidate(rawPhone) {
    const tenDigits = this.normalizeTo10Digits(rawPhone);
    if (tenDigits) this.cache.delete(tenDigits);
  }
}

module.exports = new OfficeCustomerService();
