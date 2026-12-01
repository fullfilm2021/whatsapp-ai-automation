/**
 * Banglarbhumi RoR & PI Application Service
 * Dedicated service for:
 * 1. RoR (Record of Rights / Khatian / পর্চা) Online Application (RORReq.action)
 * 2. PI (Plot Information / দাগের তথ্য) Online Application (PIReq.action)
 * 3. Signed RoR / PI / PLM Copy Status & Download (signedPdfList.action)
 * 
 * Directorate of Land Records & Surveys, Govt. of West Bengal
 * Reverse engineered with Apache Struts 2 navigation & session isolation
 */

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

class BanglarbhumiRorPiService {
  constructor() {
    this.baseUrl = 'https://banglarbhumi.gov.in';
    this.contextPath = '/BanglarBhumi';
    this.authFilePath = path.join(__dirname, '..', 'storage', 'bb_auth.json');
    this.cacheDir = path.join(__dirname, '..', 'storage', 'pdf_cache');

    if (!fs.existsSync(this.cacheDir)) {
      try { fs.mkdirSync(this.cacheDir, { recursive: true }); } catch (_) {}
    }
  }

  /**
   * Load active citizen cookies and session data from storage
   */
  getSession() {
    try {
      if (fs.existsSync(this.authFilePath)) {
        const raw = fs.readFileSync(this.authFilePath, 'utf8');
        const auth = JSON.parse(raw);
        if (auth && auth.cookies && auth.cookies.JSESSIONID) {
          return {
            isLoggedIn: true,
            username: auth.username || 'Citizen',
            cookies: { ...auth.cookies },
            loginTime: auth.loginTime
          };
        }
      }
    } catch (e) {
      logger.warn(`[BanglarbhumiRorPi] Could not read auth file: ${e.message}`);
    }
    return { isLoggedIn: false, username: null, cookies: {}, loginTime: null };
  }

  /**
   * Format cookie dictionary into HTTP Cookie header string
   */
  stringifyCookies(cookies) {
    if (!cookies) return '';
    return Object.entries(cookies)
      .filter(([k, v]) => Boolean(k) && Boolean(v))
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  /**
   * Merge response set-cookie headers into session cookie map
   */
  mergeCookies(targetCookies, resHeaders) {
    const setCookies = resHeaders['set-cookie'] || [];
    for (const sc of setCookies) {
      const parts = sc.split(';')[0].split('=');
      if (parts.length >= 2) {
        const key = parts[0].trim();
        const val = parts.slice(1).join('=').trim();
        // Do not let temporary guest resets overwrite active citizen JSESSIONID
        if (key.toUpperCase() === 'JSESSIONID' && targetCookies.JSESSIONID && val.length < 10) {
          continue;
        }
        targetCookies[key] = val;
      }
    }
  }

  /**
   * Persist updated cookies back to bb_auth.json
   */
  saveSession(sessionCookies) {
    try {
      if (!sessionCookies || !sessionCookies.JSESSIONID) return;
      const current = this.getSession();
      const updated = {
        username: current.username || 'Citizen',
        cookies: { ...current.cookies, ...sessionCookies },
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(this.authFilePath, JSON.stringify(updated, null, 2));
    } catch (_) {}
  }

  /**
   * Execute HTTPS request with Legacy TLS renegotiation support
   * Isolated: Never destroys global citizen auth file on temporary redirects
   */
  request(endpoint, options = {}, sessionCookies = {}) {
    return new Promise((resolve, reject) => {
      const urlStr = endpoint.startsWith('http')
        ? endpoint
        : `${this.baseUrl}${this.contextPath}/${endpoint.replace(/^\//, '')}`;
      const url = new URL(urlStr);
      const postData = options.body || '';

      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
        'Origin': this.baseUrl,
        'Cookie': this.stringifyCookies(sessionCookies),
        ...(options.headers || {})
      };

      if (postData && !headers['Content-Length']) {
        headers['Content-Length'] = Buffer.byteLength(postData);
      }

      const req = https.request({
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: options.method || (postData ? 'POST' : 'GET'),
        headers: headers,
        rejectUnauthorized: false,
        secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT
      }, (res) => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          this.mergeCookies(sessionCookies, res.headers);
          if (sessionCookies && sessionCookies.JSESSIONID) {
            this.saveSession(sessionCookies);
          }
          const bodyBuf = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            bodyBuf: bodyBuf,
            bodyText: bodyBuf.toString('utf8')
          });
        });
      });

      req.on('error', reject);
      if (postData) req.write(postData);
      req.end();
    });
  }

  /**
   * Verify whether the current citizen session is actively authenticated on the server
   */
  async checkSessionAlive(sessionCookies) {
    try {
      if (!sessionCookies || !sessionCookies.JSESSIONID) return false;
      const res = await this.request('Home.action', {
        method: 'GET'
      }, sessionCookies);

      if (res.statusCode === 200) {
        const body = res.bodyText || '';
        const current = this.getSession();
        const username = current.username || '';
        if (username && (body.includes(`user = '${username}'`) || body.includes(username))) return true;
        if (body.includes("user_type = 'citizen'")) return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  /**
   * Gemini Vision AI Captcha Solver for Banglarbhumi Math/Alphanumeric Captchas
   */
  /**
   * Solve Banglarbhumi Captcha
   * Priority #1: Groq LPU Ultra-Fast Vision (qwen/qwen3.8-27b) [~380ms latency]
   * Priority #2 (Fallback): Google Gemini Multimodal Vision Rotation
   */
  async solveCaptcha(imgBuf) {
    if (!imgBuf || imgBuf.length < 100) return null;
    const prompt = 'Solve this captcha. If it is a mathematical equation (like 5+3=? or 9-4=?), solve it and return ONLY the numeric answer. If it is plain letters/digits, return ONLY those exact alphanumeric characters. Do not include spaces, words, or punctuation.';

    // ========================================================
    // PRIORITY #1: Groq Ultra-Fast LPU Vision (qwen/qwen3.8-27b)
    // ========================================================
    const groqKey = process.env.GROQ_API_KEY ? process.env.GROQ_API_KEY.trim() : null;
    if (groqKey) {
      try {
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${groqKey.trim()}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            messages: [{
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${imgBuf.toString('base64')}` } }
              ]
            }],
            temperature: 0.0,
            max_tokens: 20
          }),
          signal: AbortSignal.timeout(5000)
        });

        if (groqRes.ok) {
          const groqData = await groqRes.json();
          const text = (groqData.choices?.[0]?.message?.content || '').trim();
          const clean = text.replace(/[^a-zA-Z0-9]/g, '');
          if (clean) {
            logger.info(`[BanglarbhumiRorPi Captcha Solved via Groq #1] ✓ Answer: "${clean}" | Model: qwen/qwen3.8-27b (Ultra-Fast)`);
            return clean;
          }
        } else {
          const errBody = await groqRes.json().catch(() => ({}));
          logger.warn(`[BanglarbhumiRorPi Captcha Groq Fail] Status: ${groqRes.status} | ${errBody?.error?.message || ''}`);
        }
      } catch (groqErr) {
        logger.warn(`[BanglarbhumiRorPi Captcha Groq Error] ${groqErr.message} (Falling back to Gemini Vision)`);
      }
    }

    // ========================================================
    // PRIORITY #2 (Fallback): Google Gemini Multimodal Vision Rotation
    // ========================================================
    try {
      let keys = [];
      try {
        const geminiService = require('./gemini.service');
        if (typeof geminiService.getRotatedApiKeys === 'function') {
          keys = await geminiService.getRotatedApiKeys();
        } else if (typeof geminiService.getGlobalAdminKeys === 'function') {
          keys = await geminiService.getGlobalAdminKeys();
        }
      } catch (_) {}

      if (!keys || keys.length === 0) {
        let key = process.env.GEMINI_API_KEY;
        if (!key) {
          try {
            const envContent = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
            const m = envContent.match(/GEMINI_API_KEY\s*=\s*([^\r\n]+)/);
            if (m) key = m[1].trim();
          } catch (_) {}
        }
        if (key) {
          keys = key.split(',').map(k => k.trim()).filter(Boolean);
        }
      }

      if (!keys || keys.length === 0) {
        logger.error('[BanglarbhumiRorPi Captcha] No GEMINI_API_KEY available.');
        return null;
      }

      let models = [
        'gemini-3.5-flash-lite',   // Highest Quota: 15 RPM / 250K TPM / 500 RPD
        'gemini-3.1-flash-lite',   // Highest Quota: 15 RPM / 250K TPM / 500 RPD
        'gemini-3.8-flash',        // Flash 3.8: 5 RPM / 250K TPM / 20 RPD
        'gemini-3.7-flash',        // Latest Flash: 5 RPM / 250K TPM / 20 RPD
        'gemini-3.6-flash',        // Flash 3.6: 5 RPM / 250K TPM / 20 RPD
        'gemini-3.5-flash',        // Flash 3.5: 5 RPM / 250K TPM / 20 RPD
        'gemini-3-flash-preview',  // Flash 3.0: 5 RPM / 250K TPM / 20 RPD
        'gemini-flash-lite-latest',// Dynamic Auto-Latest Lite Alias
        'gemini-flash-latest'      // Dynamic Auto-Latest Flash Alias
      ];

      try {
        const geminiService = require('./gemini.service');
        if (geminiService && typeof geminiService.getModelCandidates === 'function') {
          const candidates = await geminiService.getModelCandidates('vision');
          if (candidates && candidates.length > 0) {
            models = [...new Set([...candidates, ...models])];
          }
        }
      } catch (_) {}
      const base64Img = imgBuf.toString('base64');

      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (!k || !k.startsWith('AIza')) continue;
        const keyMasked = `${k.substring(0, 8)}...${k.substring(k.length - 4)}`;

        for (const model of models) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${k}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType: 'image/png', data: base64Img } }
                  ]
                }],
                generationConfig: { temperature: 0.0, maxOutputTokens: 15 }
              })
            });

            if (res.ok) {
              const data = await res.json();
              const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
              const clean = text.replace(/[^a-zA-Z0-9]/g, '');
              if (clean) {
                logger.info(`[BanglarbhumiRorPi Captcha Solved] ✓ Answer: "${clean}" | Model: ${model} | Key: ${keyMasked} (#${i + 1}/${keys.length})`);
                try {
                  const geminiService = require('./gemini.service');
                  if (typeof geminiService.recordKeyUsage === 'function') {
                    geminiService.recordKeyUsage(keyMasked, model, true, null, { taskType: 'CAPTCHA_SOLVER' }).catch(() => {});
                  }
                } catch (_) {}
                return clean;
              }
            } else {
              const errBody = await res.json().catch(() => ({}));
              const errMsg = errBody?.error?.message || `HTTP ${res.status}`;
              logger.warn(`[BanglarbhumiRorPi Captcha Fail] Model: ${model} | Key: ${keyMasked} | ${errMsg}`);
              try {
                const geminiService = require('./gemini.service');
                if (typeof geminiService.recordKeyUsage === 'function') {
                  geminiService.recordKeyUsage(keyMasked, model, false, errMsg, { taskType: 'CAPTCHA_SOLVER' }).catch(() => {});
                }
              } catch (_) {}
            }
          } catch (fetchErr) {
            logger.warn(`[BanglarbhumiRorPi Captcha Network Fail] Model: ${model} | Key: ${keyMasked} | ${fetchErr.message}`);
          }
        }
      }
      return null;
    } catch (err) {
      logger.error(`[BanglarbhumiRorPi Captcha Error]: ${err.message}`);
      return null;
    }
  }

  /**
   * Sanitize text input for Banglarbhumi forms (Govt portal strict validation)
   */
  sanitizeText(val, fallback = '') {
    if (!val) return fallback;
    const clean = String(val).replace(/[^a-zA-Z0-9\s.,\-_]/g, '').replace(/\s+/g, ' ').trim();
    return clean || fallback;
  }

  /**
   * Save application record into MySQL Database cache
   */
  async saveRecord(recordType, dcode, bcode, mcode, queryNumber, deptRefNo, data, location = null) {
    try {
      if (!data || !data.success) return false;
      const { query } = require('../config/database');
      const cleanB = String(bcode || '').split('_')[0];
      const qNum = String(queryNumber || '').trim();
      const refNo = String(deptRefNo || '').trim();

      const dataJson = JSON.stringify(data);
      const locJson = location ? JSON.stringify(location) : null;

      await query(
        `INSERT INTO banglarbhumi_records 
           (record_type, dcode, bcode, mcode, query_number, bata_number, data_json, location_json, updated_at) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW()) 
         ON DUPLICATE KEY UPDATE 
           data_json = VALUES(data_json), 
           location_json = VALUES(location_json), 
           updated_at = NOW()`,
        [recordType, String(dcode), cleanB, String(mcode), qNum, refNo, dataJson, locJson]
      );
      return true;
    } catch (err) {
      logger.warn(`[BanglarbhumiRorPi Save Record Warning]: ${err.message}`);
      return false;
    }
  }

  /**
   * Resolve applicant details (Name, Guardian, Address, PIN)
   * Priority:
   * 1. Explicitly provided parameters (firstName, lastName, etc.)
   * 2. Office Portal customer profile (if phone / mobile matches avinanda_office.customers)
   * 3. Configured / Default details (Avinandan Jana, Jugal Jana, Dujipur, Pingla, 721140)
   */
  async resolveApplicantDetails({
    firstName,
    lastName,
    guardianName,
    address1,
    address2,
    pinCode,
    phone,
    mobile,
    customerPhone,
    location
  } = {}) {
    const defaultFirst = process.env.BB_DEFAULT_FIRST_NAME || 'Avinandan';
    const defaultLast = process.env.BB_DEFAULT_LAST_NAME || 'Jana';
    const defaultGuardian = process.env.BB_DEFAULT_GUARDIAN_NAME || 'Jugal Jana';
    const defaultAddress1 = process.env.BB_DEFAULT_ADDRESS1 || 'Dujipur';
    const defaultAddress2 = process.env.BB_DEFAULT_ADDRESS2 || 'Pingla';
    const defaultPin = process.env.BB_DEFAULT_PIN || '721140';

    let resolvedFirst = firstName && firstName !== 'Citizen' ? this.sanitizeText(firstName, '').trim() : '';
    let resolvedLast = lastName && lastName !== 'Applicant' ? this.sanitizeText(lastName, '').trim() : '';
    let resolvedGuardian = guardianName && guardianName !== 'Guardian' ? this.sanitizeText(guardianName, '').trim() : '';
    let resolvedAddress1 = address1 ? this.sanitizeText(address1, '').trim() : '';
    let resolvedAddress2 = address2 ? this.sanitizeText(address2, '').trim() : '';
    let resolvedPin = pinCode ? String(pinCode).replace(/[^0-9]/g, '').slice(0, 6) : '';
    let officeCustomer = null;

    // If name or guardian is missing, check Office Portal customer database
    // Note: Strictly customer's full name and father's name are used from Office Portal;
    // Address defaults to Dujipur, Pingla, 721140 unless explicitly specified.
    const lookupPhone = phone || mobile || customerPhone;
    if (lookupPhone && (!resolvedFirst || !resolvedGuardian)) {
      try {
        const officeCustomerService = require('./officeCustomer.service');
        officeCustomer = await officeCustomerService.lookupCustomer(lookupPhone);
        if (officeCustomer && officeCustomer.found && officeCustomer.name) {
          logger.info(`[BanglarbhumiRorPi] Matched Office Portal customer #${officeCustomer.id} (${officeCustomer.name}) for phone ${lookupPhone}`);

          if (!resolvedFirst) {
            const nameParts = officeCustomer.name.trim().split(/\s+/);
            resolvedFirst = this.sanitizeText(nameParts[0] || defaultFirst, defaultFirst);
            if (!resolvedLast && nameParts.length > 1) {
              resolvedLast = this.sanitizeText(nameParts.slice(1).join(' '), defaultLast);
            }
          }

          if (!resolvedGuardian && officeCustomer.fatherName) {
            resolvedGuardian = this.sanitizeText(officeCustomer.fatherName, defaultGuardian);
          }
        }
      } catch (err) {
        logger.warn(`[BanglarbhumiRorPi] Office Customer lookup failed: ${err.message}`);
      }
    }

    resolvedFirst = (resolvedFirst || defaultFirst).slice(0, 25);
    resolvedLast = (resolvedLast || defaultLast).slice(0, 25);
    resolvedGuardian = (resolvedGuardian || defaultGuardian).slice(0, 30);
    resolvedAddress1 = (resolvedAddress1 || defaultAddress1).slice(0, 30);
    resolvedAddress2 = (resolvedAddress2 || defaultAddress2).slice(0, 30);
    resolvedPin = (resolvedPin || defaultPin).padEnd(6, '0').slice(0, 6);

    return {
      firstName: resolvedFirst,
      lastName: resolvedLast,
      guardianName: resolvedGuardian,
      address1: resolvedAddress1,
      address2: resolvedAddress2,
      pinCode: resolvedPin,
      officeCustomer
    };
  }

  /**
   * Apply for Signed RoR (Record of Rights / Porcha / খতিয়ান)
   * Reverse-engineered workflow:
   * 1. Pre-flight putTargetMenuActionName.action (message=RORReq)
   * 2. POST RORReq.action to acquire Struts anti-CSRF token
   * 3. Solve Captcha & submit RORFeeCalculationAction.action (radioMenuType=1)
   * 4. Set Payment Mode: rorPaymentTypeSet.action (radioPayType=8)
   * 5. Forward to GRIPS: RORGripsForward.action
   * 6. Extract Application No (ROR...) and Dept Ref No (051...)
   */
  async applyRor(params = {}) {
    const session = this.getSession();
    const cookies = { ...session.cookies };

    const {
      dcode,
      bcode,
      mcode,
      khatianNo,
      bataKhatianNo,
      firstName,
      lastName,
      guardianType = '1', // 1=Father, 2=Husband, 0=Other
      guardianName,
      address1,
      address2,
      pinCode,
      phone,
      mobile,
      customerPhone,
      location = null
    } = params;

    if (!dcode || !bcode || !mcode) {
      return { success: false, message: 'জেলা, ব্লক এবং মৌজা কোড আবশ্যক।' };
    }

    let cleanKhatian = String(khatianNo || '').trim();
    let cleanBataKhatian = String(bataKhatianNo || '').trim();
    if (cleanKhatian.includes('/')) {
      const parts = cleanKhatian.split('/');
      cleanKhatian = parts[0].trim();
      cleanBataKhatian = cleanBataKhatian || parts[1].trim();
    }

    if (!cleanKhatian) {
      return { success: false, message: 'খতিয়ান নম্বর আবশ্যক।' };
    }
    if (cleanKhatian === '1' && !cleanBataKhatian) {
      return { success: false, message: '১ নং খতিয়ানের জন্য RoR আবেদন গ্রহণযোগ্য নয় (Govt Khash record)।' };
    }

    const cleanDcode = String(dcode).trim().padStart(2, '0').slice(-2);
    const cleanBcode = String(bcode).split('_')[0].replace(/[^0-9]/g, '').padStart(2, '0').slice(-2);
    const cleanMcode = String(mcode).trim().padStart(3, '0');

    const cleanMouza = this.sanitizeText(location?.mouzaName, 'Local');
    const cleanBlock = this.sanitizeText(location?.blockName, 'Local');

    const applicant = await this.resolveApplicantDetails({
      firstName,
      lastName,
      guardianName,
      address1,
      address2,
      pinCode,
      phone: phone || mobile || customerPhone,
      location
    });

    const cleanFirstName = applicant.firstName;
    const cleanLastName = applicant.lastName;
    const cleanGuardianName = applicant.guardianName;
    const cleanAddress1 = applicant.address1;
    const cleanAddress2 = applicant.address2;
    const cleanPinCode = applicant.pinCode;

    try {
      const khatianDisplay = cleanBataKhatian ? `${cleanKhatian}/${cleanBataKhatian}` : cleanKhatian;
      logger.info(`[BanglarbhumiRorPi] Starting RoR application for Khatian ${khatianDisplay} in Mouza ${cleanMcode} (${cleanMouza}), Block ${cleanBcode}...`);

      // 1. Pre-flight Navigation Menu Registration (Struts Session Interceptor Requirement)
      await this.request('putTargetMenuActionName.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: 'message=RORReq&ajax=true'
      }, cookies).catch(() => {});

      // 2. Load RORReq.action entry page via POST (mimics $("#form_MainMenuPage").submit())
      const rorPage = await this.request('RORReq.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: ''
      }, cookies);

      // Check if server rejected citizen session
      if (rorPage.statusCode === 302 && (rorPage.headers?.location?.includes('/Home') || rorPage.headers?.location === '/BanglarBhumi/Home')) {
        return {
          success: false,
          sessionExpired: true,
          message: 'বাংলার ভূমি পোর্টালে সক্রিয় সিটিজেন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" লিখে পুনরায় লগইন করুন।'
        };
      }

      let tokenMatch = rorPage.bodyText.match(/name="token"\s+value="([^"]+)"/i);
      let token = tokenMatch ? tokenMatch[1] : '';

      // 2b. Register Mouza Selection with Struts Session: convMouzaSelection.action
      await this.request('convMouzaSelection.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/RORReq.action`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: new URLSearchParams({
          lstDistrictCode1: cleanDcode,
          lstBlockCode1: cleanBcode,
          lstMouzaCode: cleanMcode,
          ajax: 'true'
        }).toString()
      }, cookies).catch(() => {});

      // 3. Captcha Solving & Fee Calculation Loop (Up to 4 attempts)
      let feeResult = null;
      const MAX_ATTEMPTS = 4;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        logger.info(`[BanglarbhumiRorPi] RoR fee calculation attempt ${attempt}/${MAX_ATTEMPTS}...`);

        // If retrying, refresh entry page to get a fresh Struts anti-CSRF token
        if (attempt > 1 || !token) {
          const freshPage = await this.request('RORReq.action', {
            method: 'POST',
            headers: {
              'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: ''
          }, cookies);
          tokenMatch = freshPage.bodyText.match(/name="token"\s+value="([^"]+)"/i);
          token = tokenMatch ? tokenMatch[1] : token;
        }

        const cRes = await this.request(`generateCaptcha?${Date.now()}`, {
          method: 'GET',
          headers: { 'Referer': `${this.baseUrl}${this.contextPath}/RORReq.action` }
        }, cookies);

        if (!cRes.bodyBuf || cRes.bodyBuf.length < 300) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        const captchaVal = await this.solveCaptcha(cRes.bodyBuf);
        if (!captchaVal) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        const calcParams = new URLSearchParams({
          'struts.token.name': 'token',
          'token': token,
          lstDistrictCode1: cleanDcode,
          lstBlockCode1: cleanBcode,
          lstMouzaCode: cleanMcode,
          txtKhatianCode1: cleanKhatian,
          txtBataKhatianCode1: cleanBataKhatian,
          txtPlotCode1: '',
          txtBataPlotCode1: '',
          txtFirstName: cleanFirstName,
          txtLastName: cleanLastName,
          radioGuardian: guardianType,
          hiddenGuardian: guardianType,
          txtGuardianName: cleanGuardianName,
          txtAddress1: cleanAddress1,
          txtAddress2: cleanAddress2,
          txtAddress3: cleanPinCode,
          drawText1: captchaVal,
          radioMenuType: '1',
          applnSubmit: 'Submit'
        }).toString();

        const calcRes = await this.request('RORFeeCalculationAction.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/RORReq.action`,
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body: calcParams
        }, cookies);

        if (calcRes.statusCode === 302) {
          const loc = calcRes.headers?.location || '';
          if (loc.includes('exception')) {
            const excMatch = loc.match(/exception=([^&]+)/);
            const excMsg = excMatch ? decodeURIComponent(excMatch[1].replace(/\+/g, ' ')) : 'ভ্যালিডেশন এরর';
            logger.warn(`[BanglarbhumiRorPi] RoR Fee calculation exception: ${excMsg}`);
            return { success: false, message: `আবেদন গ্রহণ করেনি: ${excMsg}` };
          }
          if (loc.includes('/Home') || loc === '/BanglarBhumi/Home') {
            return {
              success: false,
              sessionExpired: true,
              message: 'বাংলার ভূমি পোর্টালে সক্রিয় সিটিজেন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" লিখে পুনরায় লগইন করুন।'
            };
          }
        }

        if (!calcRes.bodyText) continue;

        let data;
        try {
          data = JSON.parse(calcRes.bodyText);
        } catch (_) {
          continue;
        }

        if (data.messageShow === 'Invalid Captcha') {
          logger.info(`[BanglarbhumiRorPi] Captcha invalid (${captchaVal}), retrying...`);
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        if (data.messageShow && (data.messageShow.toLowerCase().includes('try again') || data.messageShow.toLowerCase().includes('session') || data.messageShow.toLowerCase().includes('login'))) {
          return {
            success: false,
            sessionExpired: true,
            message: 'বাংলার ভূমি পোর্টালে সেশনের মেয়াদ শেষ হয়েছে। "bb login" করুন।'
          };
        }

        if (data.txtBlock === 'failed' && data.messageShow) {
          return { success: false, message: data.messageShow };
        }

        // Direct application submission success
        const appNoMatch = data.messageShow?.match(/\b(ROR\d{14}|PI\d{14}|PLM\d{14})\b/i)?.[1];
        const directAppNo = data.txt_appln_no || data.appli_no || data.txtAPPLN_NO || appNoMatch || null;
        if (directAppNo) {
          logger.info(`[BanglarbhumiRorPi] RoR application created successfully: ${directAppNo}`);
          return {
            success: true,
            applicationNo: directAppNo,
            deptRefNo: data.txtReqNo || directAppNo,
            fee: data.txtProcessFee || '0',
            data: data,
            message: `RoR আবেদন সফলভাবে গৃহীত হয়েছে। সরকারি আবেদন নম্বর (URN): ${directAppNo}`
          };
        }

        feeResult = data;
        break;
      }

      if (!feeResult) {
        return { success: false, message: 'ক্যাপচা যাচাইকরণে বিলম্ব হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' };
      }

      // 4. Handle Free RoR Application fallback
      const appNoMatch = feeResult.messageShow?.match(/\b(ROR\d{14}|PI\d{14}|PLM\d{14})\b/i)?.[1];
      const directAppNo = feeResult.txt_appln_no || feeResult.appli_no || feeResult.txtAPPLN_NO || appNoMatch || null;
      if (directAppNo) {
        logger.info(`[BanglarbhumiRorPi] Free RoR application verified: ${directAppNo}`);
        return {
          success: true,
          applicationNo: directAppNo,
          deptRefNo: feeResult.txtReqNo || directAppNo,
          fee: feeResult.txtProcessFee || '0',
          data: feeResult,
          message: `RoR আবেদন সফলভাবে গৃহীত হয়েছে। সরকারি আবেদন নম্বর (URN): ${directAppNo}`
        };
      } else {
        // Fee > 0: proceed to payment mode selection & GRIPS forwarding
        await this.request('rorPaymentTypeSet.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/RORReq.action`,
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body: 'radioPayType=8&ajax=true'
        }, cookies).catch(() => {});

        const gripsParams = new URLSearchParams({
          'struts.token.name': 'token',
          'token': token,
          lstDistrictCode1: cleanDcode,
          lstBlockCode1: cleanBcode,
          lstMouzaCode: cleanMcode,
          txtKhatianCode1: cleanKhatian,
          txtBataKhatianCode1: bataKhatianNo || '',
          txtFirstName: cleanFirstName,
          txtLastName: cleanLastName,
          radioGuardian: guardianType,
          hiddenGuardian: guardianType,
          txtGuardianName: cleanGuardianName,
          txtAddress1: cleanAddress1,
          txtAddress2: cleanAddress2,
          txtAddress3: cleanPinCode,
          radioPayType: '8',
          radioMenuType: '1',
          'action:RORGripsForward': 'Continue'
        }).toString();

        const gripsRes = await this.request('RORGripsForward.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/RORReq.action`,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: gripsParams
        }, cookies);

        if (gripsRes.statusCode === 302 && (gripsRes.headers?.location?.includes('/Home') || gripsRes.headers?.location === '/BanglarBhumi/Home')) {
          return { success: false, sessionExpired: true, message: 'সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" করুন।' };
        }

        const deptRefMatch = gripsRes.bodyText.match(/name=['"]PaymentDetailsForm['"]\s+value=['"](051\d{10,20})['"]/i) ||
                             gripsRes.bodyText.match(/\b(051\d{13,16})\b/);
        deptRefNo = deptRefMatch ? deptRefMatch[1] : (feeResult.txt_appln_no || null);
      }

      if (deptRefNo && deptRefNo.startsWith('051')) {
        // Format: 051 + [YYYY] + [DCODE] + [BCODE] + [SERIAL]
        // Example: 051 2026 10 16 025856 -> ROR 2026 10 16 025856
        const remainder = deptRefNo.slice(3);
        const year = remainder.slice(0, 4);
        const dist = remainder.slice(4, 6);
        const blk = remainder.slice(6, 8);
        const serial = remainder.slice(8);
        const paddedSerial = serial.padStart(6, '0');
        rorAppNo = `ROR${year}${dist}${blk}${paddedSerial}`;
      } else if (deptRefNo && !rorAppNo) {
        rorAppNo = deptRefNo.startsWith('ROR')
          ? deptRefNo
          : `ROR${deptRefNo}`;
      }

      if (!rorAppNo && !deptRefNo) {
        return {
          success: false,
          message: feeResult.messageShow || 'আবেদন নম্বর তৈরি করা সম্ভব হয়নি।'
        };
      }

      const finalAppNo = rorAppNo || deptRefNo;
      logger.info(`[BanglarbhumiRorPi] RoR application created successfully: ${finalAppNo} (Dept Ref: ${deptRefNo})`);

      // 7. Save application record in DB cache
      await this.saveRecord(
        'ror_application',
        cleanDcode,
        cleanBcode,
        cleanMcode,
        finalAppNo,
        deptRefNo || '',
        {
          success: true,
          applicationType: 'ROR',
          applicationNo: finalAppNo,
          deptRefNo: deptRefNo,
          fee: feeResult.txtProcessFee || '20.00',
          totalPages: feeResult.txtNoOfPage || '1',
          status: 'PENDING',
          applicantName: `${cleanFirstName} ${cleanLastName}`.trim(),
          guardianName: cleanGuardianName,
          address1: cleanAddress1,
          address2: cleanAddress2,
          pinCode: cleanPinCode,
          khatianNo: cleanKhatian,
          appliedAt: new Date().toISOString()
        },
        location || { dcode: cleanDcode, bcode: cleanBcode, mcode: cleanMcode, districtName: location?.districtName, blockName: cleanBlock, mouzaName: cleanMouza }
      );

      return {
        success: true,
        applicationType: 'ROR',
        applicationNo: finalAppNo,
        deptRefNo: deptRefNo,
        fee: feeResult.txtProcessFee || '20.00',
        totalPages: feeResult.txtNoOfPage || '1',
        officeCustomer: applicant.officeCustomer ? {
          id: applicant.officeCustomer.id,
          name: applicant.officeCustomer.name
        } : null,
        data: {
          applicationType: 'ROR',
          applicationNo: finalAppNo,
          deptRefNo,
          khatianNo: cleanKhatian,
          applicantName: `${cleanFirstName} ${cleanLastName}`.trim(),
          guardianName: cleanGuardianName,
          districtName: location?.districtName || cleanDcode,
          blockName: location?.blockName || cleanBcode,
          mouzaName: location?.mouzaName || cleanMcode,
          status: 'PENDING'
        },
        message: `RoR (খতিয়ান/পর্চা) আবেদন সফলভাবে জমা পড়েছে।\n📋 আবেদন নম্বর (URN): ${finalAppNo}\n🔖 Dept Ref No: ${deptRefNo || '-'}\n💰 ফি: ₹${feeResult.txtProcessFee || '20.00'}`
      };
    } catch (err) {
      logger.error(`[BanglarbhumiRorPi applyRor Error]: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /**
   * Apply for Signed PI (Plot Information / দাগের তথ্য)
   * Reverse-engineered workflow:
   * 1. Pre-flight putTargetMenuActionName.action (message=PIReq)
   * 2. POST PIReq.action to acquire Struts anti-CSRF token
   * 3. Solve Captcha & submit RORFeeCalculationAction.action (radioMenuType=2, txtPlotCode1)
   * 4. Set Payment Mode: rorPaymentTypeSet.action (radioPayType=8)
   * 5. Forward to GRIPS: RORGripsForward.action
   * 6. Extract Application No (PI...) and Dept Ref No (051...)
   */
  async applyPi(params = {}) {
    const session = this.getSession();
    const cookies = { ...session.cookies };

    const {
      dcode,
      bcode,
      mcode,
      plotNo,
      bataPlotNo,
      firstName,
      lastName,
      guardianType = '1',
      guardianName,
      address1,
      address2,
      pinCode,
      phone,
      mobile,
      customerPhone,
      location = null
    } = params;

    if (!dcode || !bcode || !mcode) {
      return { success: false, message: 'জেলা, ব্লক এবং মৌজা কোড আবশ্যক।' };
    }

    let cleanPlot = String(plotNo || '').trim();
    let cleanBataPlot = String(bataPlotNo || '').trim();
    if (cleanPlot.includes('/')) {
      const parts = cleanPlot.split('/');
      cleanPlot = parts[0].trim();
      cleanBataPlot = cleanBataPlot || parts[1].trim();
    }

    if (!cleanPlot) {
      return { success: false, message: 'দাগ নম্বর (Plot No) আবশ্যক।' };
    }

    const cleanDcode = String(dcode).trim().padStart(2, '0').slice(-2);
    const cleanBcode = String(bcode).split('_')[0].replace(/[^0-9]/g, '').padStart(2, '0').slice(-2);
    const cleanMcode = String(mcode).trim().padStart(3, '0');

    const cleanMouza = this.sanitizeText(location?.mouzaName, 'Local');
    const cleanBlock = this.sanitizeText(location?.blockName, 'Local');

    const applicant = await this.resolveApplicantDetails({
      firstName,
      lastName,
      guardianName,
      address1,
      address2,
      pinCode,
      phone: phone || mobile || customerPhone,
      location
    });

    const cleanFirstName = applicant.firstName;
    const cleanLastName = applicant.lastName;
    const cleanGuardianName = applicant.guardianName;
    const cleanAddress1 = applicant.address1;
    const cleanAddress2 = applicant.address2;
    const cleanPinCode = applicant.pinCode;

    try {
      const plotDisplay = cleanBataPlot ? `${cleanPlot}/${cleanBataPlot}` : cleanPlot;
      logger.info(`[BanglarbhumiRorPi] Starting PI application for Plot ${plotDisplay} in Mouza ${cleanMcode} (${cleanMouza}), Block ${cleanBcode}...`);

      // 1. Pre-flight Navigation Menu Registration for PI
      await this.request('putTargetMenuActionName.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: 'message=PIReq&ajax=true'
      }, cookies).catch(() => {});

      // 2. Load PIReq.action entry page via POST
      const piPage = await this.request('PIReq.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: ''
      }, cookies);

      if (piPage.statusCode === 302 && (piPage.headers?.location?.includes('/Home') || piPage.headers?.location === '/BanglarBhumi/Home')) {
        return {
          success: false,
          sessionExpired: true,
          message: 'বাংলার ভূমি পোর্টালে সক্রিয় সিটিজেন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" লিখে পুনরায় লগইন করুন।'
        };
      }

      let tokenMatch = piPage.bodyText.match(/name="token"\s+value="([^"]+)"/i);
      let token = tokenMatch ? tokenMatch[1] : '';

      // 2b. Register Mouza Selection with Struts Session: convMouzaSelection.action
      await this.request('convMouzaSelection.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/PIReq.action`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: new URLSearchParams({
          lstDistrictCode1: cleanDcode,
          lstBlockCode1: cleanBcode,
          lstMouzaCode: cleanMcode,
          ajax: 'true'
        }).toString()
      }, cookies).catch(() => {});

      // 3. Captcha Solving & Fee Calculation Loop (radioMenuType=2 for PI)
      let feeResult = null;
      const MAX_ATTEMPTS = 4;

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        logger.info(`[BanglarbhumiRorPi] PI fee calculation attempt ${attempt}/${MAX_ATTEMPTS}...`);

        if (attempt > 1 || !token) {
          const freshPage = await this.request('PIReq.action', {
            method: 'POST',
            headers: {
              'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: ''
          }, cookies);
          tokenMatch = freshPage.bodyText.match(/name="token"\s+value="([^"]+)"/i);
          token = tokenMatch ? tokenMatch[1] : token;
        }

        const cRes = await this.request(`generateCaptcha?${Date.now()}`, {
          method: 'GET',
          headers: { 'Referer': `${this.baseUrl}${this.contextPath}/PIReq.action` }
        }, cookies);

        if (!cRes.bodyBuf || cRes.bodyBuf.length < 300) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        const captchaVal = await this.solveCaptcha(cRes.bodyBuf);
        if (!captchaVal) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        const calcParams = new URLSearchParams({
          'struts.token.name': 'token',
          'token': token,
          lstDistrictCode1: cleanDcode,
          lstBlockCode1: cleanBcode,
          lstMouzaCode: cleanMcode,
          txtKhatianCode1: '',
          txtBataKhatianCode1: '',
          txtPlotCode1: cleanPlot,
          txtBataPlotCode1: cleanBataPlot,
          txtFirstName: cleanFirstName,
          txtLastName: cleanLastName,
          radioGuardian: guardianType,
          hiddenGuardian: guardianType,
          txtGuardianName: cleanGuardianName,
          txtAddress1: cleanAddress1,
          txtAddress2: cleanAddress2,
          txtAddress3: cleanPinCode,
          drawText1: captchaVal,
          radioMenuType: '2', // CRITICAL: 2 indicates Plot Information
          applnSubmit: 'Submit'
        }).toString();

        const calcRes = await this.request('RORFeeCalculationAction.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/PIReq.action`,
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body: calcParams
        }, cookies);

        if (calcRes.statusCode === 302) {
          const loc = calcRes.headers?.location || '';
          if (loc.includes('exception')) {
            const excMatch = loc.match(/exception=([^&]+)/);
            const excMsg = excMatch ? decodeURIComponent(excMatch[1].replace(/\+/g, ' ')) : 'ভ্যালিডেশন এরর';
            logger.warn(`[BanglarbhumiRorPi] PI Fee calculation exception: ${excMsg}`);
            return { success: false, message: `আবেদন গ্রহণ করেনি: ${excMsg}` };
          }
          if (loc.includes('/Home') || loc === '/BanglarBhumi/Home') {
            return {
              success: false,
              sessionExpired: true,
              message: 'বাংলার ভূমি পোর্টালে সক্রিয় সিটিজেন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" লিখে পুনরায় লগইন করুন।'
            };
          }
        }

        if (!calcRes.bodyText) continue;

        let data;
        try {
          data = JSON.parse(calcRes.bodyText);
        } catch (_) {
          continue;
        }

        if (data.messageShow === 'Invalid Captcha') {
          logger.info(`[BanglarbhumiRorPi] Captcha invalid (${captchaVal}), retrying...`);
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        if (data.messageShow && (data.messageShow.toLowerCase().includes('try again') || data.messageShow.toLowerCase().includes('session') || data.messageShow.toLowerCase().includes('login'))) {
          return {
            success: false,
            sessionExpired: true,
            message: 'বাংলার ভূমি পোর্টালে সেশনের মেয়াদ শেষ হয়েছে। "bb login" করুন।'
          };
        }

        if (data.txtBlock === 'failed' && data.messageShow) {
          return { success: false, message: data.messageShow };
        }

        // Direct application submission success
        const appNoMatch = data.messageShow?.match(/\b(ROR\d{14}|PI\d{14}|PLM\d{14})\b/i)?.[1];
        const directAppNo = data.txt_appln_no || data.appli_no || data.txtAPPLN_NO || appNoMatch || null;
        if (directAppNo) {
          logger.info(`[BanglarbhumiRorPi] PI application created successfully: ${directAppNo}`);
          return {
            success: true,
            applicationNo: directAppNo,
            deptRefNo: data.txtReqNo || directAppNo,
            fee: data.txtProcessFee || '0',
            data: data,
            message: `দাগের তথ্য (PI) আবেদন সফলভাবে গৃহীত হয়েছে। সরকারি আবেদন নম্বর (URN): ${directAppNo}`
          };
        }

        feeResult = data;
        break;
      }

      if (!feeResult) {
        return { success: false, message: 'ক্যাপচা যাচাইকরণে বিলম্ব হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' };
      }

      // 4. Handle Free PI Application fallback
      const appNoMatch = feeResult.messageShow?.match(/\b(ROR\d{14}|PI\d{14}|PLM\d{14})\b/i)?.[1];
      const directAppNo = feeResult.txt_appln_no || feeResult.appli_no || feeResult.txtAPPLN_NO || appNoMatch || null;
      if (directAppNo) {
        logger.info(`[BanglarbhumiRorPi] Free PI application verified: ${directAppNo}`);
        return {
          success: true,
          applicationNo: directAppNo,
          deptRefNo: feeResult.txtReqNo || directAppNo,
          fee: feeResult.txtProcessFee || '0',
          data: feeResult,
          message: `দাগের তথ্য (PI) আবেদন সফলভাবে গৃহীত হয়েছে। সরকারি আবেদন নম্বর (URN): ${directAppNo}`
        };
      } else {
        // Fee > 0: Set Payment Mode: Online (radioPayType = 8) & submit to GRIPS
        await this.request('rorPaymentTypeSet.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/PIReq.action`,
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body: 'radioPayType=8&ajax=true'
        }, cookies).catch(() => {});

        const gripsParams = new URLSearchParams({
          'struts.token.name': 'token',
          'token': token,
          lstDistrictCode1: cleanDcode,
          lstBlockCode1: cleanBcode,
          lstMouzaCode: cleanMcode,
          txtKhatianCode1: '',
          txtBataKhatianCode1: '',
          txtPlotCode1: cleanPlot,
          txtBataPlotCode1: bataPlotNo || '',
          txtFirstName: cleanFirstName,
          txtLastName: cleanLastName,
          radioGuardian: guardianType,
          hiddenGuardian: guardianType,
          txtGuardianName: cleanGuardianName,
          txtAddress1: cleanAddress1,
          txtAddress2: cleanAddress2,
          txtAddress3: cleanPinCode,
          radioPayType: '8',
          radioMenuType: '2',
          'action:RORGripsForward': 'Continue'
        }).toString();

        const gripsRes = await this.request('RORGripsForward.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/PIReq.action`,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: gripsParams
        }, cookies);

        if (gripsRes.statusCode === 302 && (gripsRes.headers?.location?.includes('/Home') || gripsRes.headers?.location === '/BanglarBhumi/Home')) {
          return { success: false, sessionExpired: true, message: 'সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" করুন।' };
        }

        const deptRefMatch = gripsRes.bodyText.match(/name=['"]PaymentDetailsForm['"]\s+value=['"](051\d{10,20})['"]/i) ||
                             gripsRes.bodyText.match(/\b(051\d{13,16})\b/);
        deptRefNo = deptRefMatch ? deptRefMatch[1] : (feeResult.txt_appln_no || null);
      }

      if (deptRefNo && deptRefNo.startsWith('051')) {
        // Format: 051 + [YYYY] + [DCODE] + [BCODE] + [SERIAL] -> PI20261016...
        const remainder = deptRefNo.slice(3);
        const year = remainder.slice(0, 4);
        const dist = remainder.slice(4, 6);
        const blk = remainder.slice(6, 8);
        const serial = remainder.slice(8);
        const paddedSerial = serial.padStart(6, '0');
        piAppNo = `PI${year}${dist}${blk}${paddedSerial}`;
      } else if (deptRefNo && !piAppNo) {
        piAppNo = deptRefNo.startsWith('PI')
          ? deptRefNo
          : `PI${deptRefNo}`;
      }

      if (!piAppNo && !deptRefNo) {
        return {
          success: false,
          message: feeResult.messageShow || 'PI আবেদন নম্বর তৈরি করা সম্ভব হয়নি।'
        };
      }

      const finalAppNo = piAppNo || deptRefNo;
      logger.info(`[BanglarbhumiRorPi] PI application created successfully: ${finalAppNo} (Dept Ref: ${deptRefNo})`);

      // 7. Save application record in DB cache
      await this.saveRecord(
        'pi_application',
        cleanDcode,
        cleanBcode,
        cleanMcode,
        finalAppNo,
        deptRefNo || '',
        {
          success: true,
          applicationType: 'PI',
          applicationNo: finalAppNo,
          deptRefNo: deptRefNo,
          fee: feeResult.txtProcessFee || '20.00',
          totalPages: feeResult.txtNoOfPage || '1',
          status: 'PENDING',
          applicantName: `${cleanFirstName} ${cleanLastName}`.trim(),
          guardianName: cleanGuardianName,
          address1: cleanAddress1,
          address2: cleanAddress2,
          pinCode: cleanPinCode,
          plotNo: cleanPlot,
          appliedAt: new Date().toISOString()
        },
        location || { dcode: cleanDcode, bcode: cleanBcode, mcode: cleanMcode, districtName: location?.districtName, blockName: cleanBlock, mouzaName: cleanMouza }
      );

      return {
        success: true,
        applicationType: 'PI',
        applicationNo: finalAppNo,
        deptRefNo: deptRefNo,
        fee: feeResult.txtProcessFee || '20.00',
        totalPages: feeResult.txtNoOfPage || '1',
        officeCustomer: applicant.officeCustomer ? {
          id: applicant.officeCustomer.id,
          name: applicant.officeCustomer.name
        } : null,
        data: {
          applicationType: 'PI',
          applicationNo: finalAppNo,
          deptRefNo,
          plotNo: cleanPlot,
          applicantName: `${cleanFirstName} ${cleanLastName}`.trim(),
          guardianName: cleanGuardianName,
          districtName: location?.districtName || cleanDcode,
          blockName: location?.blockName || cleanBcode,
          mouzaName: location?.mouzaName || cleanMcode,
          status: 'PENDING'
        },
        message: `PI (দাগের তথ্য) আবেদন সফলভাবে জমা পড়েছে।\n📋 আবেদন নম্বর (URN): ${finalAppNo}\n🔖 Dept Ref No: ${deptRefNo || '-'}\n💰 ফি: ₹${feeResult.txtProcessFee || '20.00'}`
      };
    } catch (err) {
      logger.error(`[BanglarbhumiRorPi applyPi Error]: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /**
   * Search & Download Digitally Signed RoR / PI / PLM Copy (signedPdfList.action)
   * radioMenuType: 0 = ROR, 1 = PI, 2 = PLM
   */
  async downloadSignedPdf(appliNo, options = {}) {
    if (!appliNo) {
      return { success: false, message: 'আবেদন নম্বর আবশ্যক।' };
    }

    const cleanAppliNo = String(appliNo).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanAppliNo || cleanAppliNo.length < 3 || cleanAppliNo.length > 50) {
      return { success: false, message: 'সঠিক আবেদন নম্বর দিন (Invalid Application No)।' };
    }
    const targetPath = path.join(this.cacheDir, `${cleanAppliNo}_Signed.pdf`);

    // Return cached PDF if already downloaded and not forcing refresh
    if (!options.forceRefresh && fs.existsSync(targetPath)) {
      const stats = fs.statSync(targetPath);
      if (stats.size > 1000) {
        return {
          success: true,
          status: 'SIGNED',
          pdfPath: targetPath,
          isFromCache: true,
          message: `অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF কপি পাওয়া গেছে (${cleanAppliNo})।`
        };
      }
    }

    const session = this.getSession();
    if (!session || !session.cookies || !session.cookies.JSESSIONID) {
      return {
        success: false,
        sessionExpired: true,
        status: 'UNAUTHORIZED',
        message: 'বাংলার ভূমি পোর্টালে সক্রিয় সিটিজেন সেশন নেই। অনুগ্রহ করে "bb login" লিখে পুনরায় লগইন করুন।'
      };
    }
    const cookies = { ...session.cookies };

    // On signedPdfList.action: radioMenuType 0 = Application No, 1 = Khatian No, 2 = Plot No.
    // Since we are searching by Application Number (ROR..., PI..., PLM...), radioMenuType is always '0'.
    const radioMenuType = '0';

    try {
      logger.info(`[BanglarbhumiRorPi] Searching signed PDF for ${cleanAppliNo} (type: ${radioMenuType})...`);

      // 1. Load signedPdfList.action entry page via POST (replicating $("#form_MainMenuPage").submit())
      const initPage = await this.request('signedPdfList.action', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: ''
      }, cookies);

      if (initPage.statusCode === 302 && (initPage.headers?.location?.includes('/Home') || initPage.headers?.location === '/BanglarBhumi/Home')) {
        return {
          success: false,
          sessionExpired: true,
          status: 'UNAUTHORIZED',
          message: 'বাংলার ভূমি পোর্টালে সক্রিয় সিটিজেন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে "bb login" লিখে পুনরায় লগইন করুন।'
        };
      }

      const MAX_ATTEMPTS = 4;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        logger.info(`[BanglarbhumiRorPi] Signed PDF search attempt ${attempt}/${MAX_ATTEMPTS} for ${cleanAppliNo}...`);

        if (attempt > 1) {
          await this.request('signedPdfList.action', {
            method: 'POST',
            headers: {
              'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: ''
          }, cookies).catch(() => {});
        }

        const cRes = await this.request(`generateCaptcha?${Date.now()}`, {
          method: 'GET',
          headers: { 'Referer': `${this.baseUrl}${this.contextPath}/signedPdfList.action` }
        }, cookies);

        if (!cRes.bodyBuf || cRes.bodyBuf.length < 300) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        const captchaVal = await this.solveCaptcha(cRes.bodyBuf);
        if (!captchaVal) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }

        const postParams = new URLSearchParams({
          radioMenuType: radioMenuType,
          txtAppliNo: cleanAppliNo,
          drawText1: captchaVal,
          ajax: 'true'
        }).toString();

        const searchRes = await this.request('RorPiPlmSearchAction.action', {
          method: 'POST',
          headers: {
            'Referer': `${this.baseUrl}${this.contextPath}/signedPdfList.action`,
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body: postParams
        }, cookies);

        if (searchRes.statusCode === 302 && (searchRes.headers?.location?.includes('/Home') || searchRes.headers?.location === '/BanglarBhumi/Home')) {
          return {
            success: false,
            sessionExpired: true,
            status: 'UNAUTHORIZED',
            message: 'বাংলার ভূমি পোর্টালে সেশনের মেয়াদ শেষ হয়েছে। "bb login" করুন।'
          };
        }

        if (!searchRes.bodyText) continue;

        let searchData;
        try {
          searchData = JSON.parse(searchRes.bodyText);
        } catch (_) {
          continue;
        }

        if (searchData.messageShow === 'Invalid Captcha') {
          logger.info(`[BanglarbhumiRorPi] Captcha invalid (${captchaVal}), retrying...`);
          await new Promise(r => setTimeout(r, 500));
          continue;
        }

        if (searchData.messageShow && (searchData.messageShow.toLowerCase().includes('try again') || searchData.messageShow.toLowerCase().includes('session') || searchData.messageShow.toLowerCase().includes('login'))) {
          return {
            success: false,
            sessionExpired: true,
            status: 'UNAUTHORIZED',
            message: 'বাংলার ভূমি পোর্টালে সেশনের মেয়াদ শেষ হয়েছে। নতুন লগইন প্রয়োজন।'
          };
        }

        const appList = searchData.signedRorPiPlmAppList || searchData.applicationList || [];
        if (!appList || appList.length === 0) {
          if (searchData.messageShow && searchData.messageShow !== 'OK' && searchData.messageShow !== cleanAppliNo) {
            return {
              success: false,
              status: 'NOT_FOUND',
              message: searchData.messageShow
            };
          }
          return {
            success: false,
            status: 'NOT_FOUND',
            message: `আবেদন নম্বর ${cleanAppliNo} এর কোনো তথ্য পোর্টালে পাওয়া যায়নি। অনুগ্রহ করে নম্বরটি ও ধরন (RoR/PI) যাচাই করুন।`
          };
        }

        const item = appList[0];
        const urn = item.urn || cleanAppliNo;
        const pdfStatus = (item.pdf_status || '').toUpperCase();

        logger.info(`[BanglarbhumiRorPi] Application ${cleanAppliNo} found. URN: ${urn}, Status: ${pdfStatus}`);

        if (pdfStatus === 'Y') {
          // Download binary signed PDF
          const dlRes = await this.request('downloadSignedPdfAction', {
            method: 'POST',
            headers: {
              'Referer': `${this.baseUrl}${this.contextPath}/signedPdfList.action`,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({ urn: urn }).toString()
          }, cookies);

          if (dlRes.statusCode === 200 && dlRes.bodyBuf && dlRes.bodyBuf.length > 1000) {
            fs.writeFileSync(targetPath, dlRes.bodyBuf);
            logger.info(`[BanglarbhumiRorPi] Signed PDF downloaded & saved: ${targetPath} (${dlRes.bodyBuf.length} bytes)`);

            return {
              success: true,
              status: 'SIGNED',
              pdfPath: targetPath,
              data: item,
              message: `অফিশিয়াল ডিজিটালি স্বাক্ষরিত পর্চা/কপি সফলভাবে ডাউনলোড হয়েছে (${cleanAppliNo})।`
            };
          } else {
            return {
              success: false,
              status: 'DOWNLOAD_FAILED',
              data: item,
              message: 'পোর্টাল থেকে PDF ডাউনলোড করতে সমস্যা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর চেষ্টা করুন।'
            };
          }
        } else if (pdfStatus === 'N') {
          return {
            success: false,
            status: 'PENDING',
            data: item,
            message: `আবেদন নম্বর ${cleanAppliNo} (URN: ${urn}) এখনও প্রসেসিং বা BL&LRO অফিস কর্তৃক স্বাক্ষরের অপেক্ষায় (Pending) রয়েছে।`
          };
        } else if (pdfStatus === 'R') {
          return {
            success: false,
            status: 'REJECTED',
            data: item,
            message: `আবেদন নম্বর ${cleanAppliNo} (URN: ${urn}) বাতিল (Rejected) করা হয়েছে।`
          };
        } else {
          return {
            success: false,
            status: pdfStatus,
            data: item,
            message: `আবেদনের বর্তমান স্ট্যাটাস: ${pdfStatus} (URN: ${urn})`
          };
        }
      }

      return { success: false, message: 'পোর্টাল থেকে কোনো উত্তর পাওয়া যায়নি। কিছুক্ষণ পর চেষ্টা করুন।' };
    } catch (err) {
      logger.error(`[BanglarbhumiRorPi downloadSignedPdf Error]: ${err.message}`);
      return { success: false, message: err.message };
    }
  }
}

module.exports = new BanglarbhumiRorPiService();

