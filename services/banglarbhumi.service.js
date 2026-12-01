/**
 * Banglarbhumi (বাংলার ভূমি) Land Records Service
 * Directorate of Land Records and Surveys, Govt of West Bengal
 * Fetches Live Khatian & Plot/Dag details with authenticated Citizen Session
 */

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');
const geminiService = require('./gemini.service');

let Fuse = null;
try {
  Fuse = require('fuse.js');
} catch (_) {}

class BanglarbhumiService {
  constructor() {
    this.baseUrl = 'https://banglarbhumi.gov.in';
    this.contextPath = '/BanglarBhumi';
    this.authFilePath = path.join(__dirname, '..', 'storage', 'bb_auth.json');
    this.pendingSessionPath = path.join(__dirname, '..', 'storage', 'bb_pending_session.json');
    this.pendingQueuePath = path.join(__dirname, '..', 'storage', 'bb_pending_queue.json');
    this.wbBlocksFilePath = path.join(__dirname, '..', 'storage', 'wb_all_blocks.json');
    this.cacheDir = path.join(__dirname, '..', 'storage');
    this.cookies = {};
    this.username = '';
    this.isLoggedIn = false;
    this.wbAllBlocks = null;
    this._keepAliveTimer = null;

    // In-memory cache
    this.districtsCache = null;
    this.blocksCache = new Map(); // dcode -> array
    this.mouzasCache = new Map(); // `${dcode}_${bcode}` -> array
    this.queryCache = new Map();  // key -> { data, timestamp }
    this.CACHE_TTL = 15 * 60 * 1000; // 15 mins
    this.lastQueriedRecord = null; // { type: 'plot'|'khatian', data, location }
    this.lastResolvedLocation = null;
    this._blocksFuseIndex = null;
    this._cachedBlockAliases = null;

    this.init();
  }

  /**
   * Load saved session from storage
   */
  init() {
    try {
      if (fs.existsSync(this.authFilePath)) {
        const raw = fs.readFileSync(this.authFilePath, 'utf8');
        const auth = JSON.parse(raw);
        if (auth.cookies && auth.cookies.JSESSIONID) {
          this.cookies = auth.cookies;
          this.username = auth.username || '';
          this.isLoggedIn = true;
          logger.info(`[Banglarbhumi] Loaded authenticated session for user ${this.username}`);
        }
      }
    } catch (err) {
      logger.warn(`[Banglarbhumi] Could not load saved auth session: ${err.message}`);
    }

    // Dynamic self-scheduling heartbeat with jitter (3.0 minutes ± 15 to 30 seconds)
    // Avoids clockwork intervals to bypass government WAF bot detection and keep session fresh
    this.scheduleNextKeepAlive(this.isLoggedIn ? 2000 : 60000);
  }

  /**
   * Solve Banglarbhumi Captcha
   * Priority #1: Groq LPU Ultra-Fast Vision (qwen/qwen3.8-27b) [~380ms latency]
   * Priority #2 (Fallback): Google Gemini Multimodal Vision Rotation
   */
  async solveCaptcha(imgBuf) {
    if (!imgBuf || imgBuf.length < 100) return null;
    const prompt = 'This image contains a simple math expression like A + B = ? or A x B = ? or A - B = ?. Ignore the colored crossing strike-through lines and colorful noise dots. Read the equation, calculate the mathematical answer, and reply with ONLY the number. If it is plain letters/digits, reply with only those characters.';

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
            logger.info(`[Banglarbhumi Captcha Solved via Groq #1] ✓ Answer: "${clean}" | Model: qwen/qwen3.8-27b (Ultra-Fast)`);
            return clean;
          }
        } else {
          const errBody = await groqRes.json().catch(() => ({}));
          logger.warn(`[Banglarbhumi Captcha Groq Fail] Status: ${groqRes.status} | ${errBody?.error?.message || ''}`);
        }
      } catch (groqErr) {
        logger.warn(`[Banglarbhumi Captcha Groq Error] ${groqErr.message} (Falling back to Gemini Vision)`);
      }
    }

    // ========================================================
    // PRIORITY #2 (Fallback): Google Gemini Multimodal Vision Rotation
    // ========================================================
    try {
      const keys = (typeof geminiService.getRotatedApiKeys === 'function')
        ? await geminiService.getRotatedApiKeys()
        : await geminiService.getGlobalAdminKeys();
      if (!keys || keys.length === 0) return null;

      let candidateModels = [];
      try {
        candidateModels = await geminiService.getModelCandidates('vision');
      } catch (_) { }

      const defaultFallbacks = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.8-flash',
        'gemini-3.7-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash',
        'gemini-3-flash-preview',
        'gemini-flash-lite-latest',
        'gemini-flash-latest'
      ];

      const modelList = [...(candidateModels || []), ...defaultFallbacks]
        .filter(m => Boolean(m) && !m.includes('1.5') && !m.toLowerCase().includes('transcribe'))
        .filter((v, i, a) => a.indexOf(v) === i);

      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!key || !key.startsWith('AIza')) continue;
        const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;

        for (const model of modelList) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType: 'image/png', data: imgBuf.toString('base64') } }
                  ]
                }],
                generationConfig: { temperature: 0.0, maxOutputTokens: 20 }
              })
            });

            if (res.ok) {
              const data = await res.json();
              const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
              const clean = text.replace(/[^a-zA-Z0-9]/g, '');
              if (clean) {
                logger.info(`[Banglarbhumi Captcha Solved] ✓ Answer: "${clean}" | Model: ${model} | Key: ${keyMasked} (#${i + 1}/${keys.length})`);
                try {
                  if (typeof geminiService.recordKeyUsage === 'function') {
                    geminiService.recordKeyUsage(keyMasked, model, true, null, { taskType: 'CAPTCHA_SOLVER' }).catch(() => {});
                  }
                } catch (_) {}
                return clean;
              }
            } else {
              const errBody = await res.json().catch(() => ({}));
              const errMsg = errBody?.error?.message || `HTTP ${res.status}`;
              logger.warn(`[Banglarbhumi Captcha Fail] Model: ${model} | Key: ${keyMasked} | ${errMsg}`);
              try {
                if (typeof geminiService.recordKeyUsage === 'function') {
                  geminiService.recordKeyUsage(keyMasked, model, false, errMsg, { taskType: 'CAPTCHA_SOLVER' }).catch(() => {});
                }
              } catch (_) {}
            }
          } catch (fetchErr) {
            logger.warn(`[Banglarbhumi Captcha Network Fail] Model: ${model} | Key: ${keyMasked} | ${fetchErr.message}`);
          }
        }
      }
      return null;
    } catch (err) {
      logger.error(`[Banglarbhumi Captcha Error]: ${err.message}`);
      return null;
    }
  }

  /**
   * Trigger Login OTP generation to user's phone
   */
  async triggerLoginOtp(customUser, customPass) {
    const user = customUser || process.env.BANGLARBHUMI_USERNAME || this.username || '8016181551';
    const pass = customPass || process.env.BANGLARBHUMI_PASSWORD || 'Bhumi@2025';

    try {
      this.cookies = {}; // Reset cookies for fresh login attempt
      logger.info(`[Banglarbhumi] Initiating Login OTP generation for user ${user}...`);

      // 1. Load Home page
      await this.request('Home.action');

      // 2. Load login modal area
      const r2 = await this.request('viewLoginAreaAction', {
        method: 'POST',
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'X-Requested-With': 'XMLHttpRequest'
        }
      });

      const saltMatch = r2.bodyText.match(/name="saltHashtext"\s+value="([^"]+)"/i);
      if (!saltMatch) {
        throw new Error('saltHashtext not found on login page');
      }
      const salt = saltMatch[1];

      // 3. Download Captcha
      const r3 = await this.request(`generateCaptcha?${Date.now()}`, {
        headers: { 'Referer': `${this.baseUrl}${this.contextPath}/Home.action` }
      });

      // 4. Solve Captcha
      const captchaVal = await this.solveCaptcha(r3.bodyBuf);
      if (!captchaVal) {
        throw new Error('Gemini could not solve captcha');
      }
      logger.info(`[Banglarbhumi] Captcha solved: "${captchaVal}"`);

      // 5. Encrypt Password: SHA256(MD5(MD5(rawPassword) + salt))
      const md5Pass = crypto.createHash('md5').update(pass).digest('hex');
      const md5SaltPass = crypto.createHash('md5').update(md5Pass + salt).digest('hex');
      const encPass = crypto.createHash('sha256').update(md5SaltPass).digest('hex');

      // 6. Request OTP
      const postParams = new URLSearchParams({
        userType: '2',
        username: user,
        txtInput: captchaVal,
        password: encPass,
        saltHashtext: salt,
        ajax: 'true'
      }).toString();

      const r4 = await this.request('loginOTPGenerationAction.action', {
        method: 'POST',
        body: postParams,
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        }
      });

      const otpRes = JSON.parse(r4.bodyText);
      if (otpRes.message === 'OK') {
        fs.writeFileSync(this.pendingSessionPath, JSON.stringify({
          cookies: this.cookies,
          salt: salt,
          encPass: encPass,
          username: user,
          timestamp: Date.now()
        }, null, 2));

        logger.info(`[Banglarbhumi] Login OTP generated and sent to mobile of ${user}`);
        return { success: true, message: `OTP পাঠানো হয়েছে ${user} নম্বরে।` };
      } else {
        throw new Error(otpRes.message || 'OTP generation rejected by portal');
      }
    } catch (err) {
      logger.error(`[Banglarbhumi] triggerLoginOtp failed: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /**
   * Submit Login OTP to finalize session
   */
  async submitLoginOtp(otp) {
    if (!otp) return { success: false, message: 'OTP দেওয়া হয়নি।' };

    try {
      if (!fs.existsSync(this.pendingSessionPath)) {
        return { success: false, message: 'কোনো পেন্ডিং লগইন সেশন পাওয়া যায়নি। প্রথমে "bb login" লিখে নতুন করে OTP রিকোয়েস্ট করুন।' };
      }

      const pending = JSON.parse(fs.readFileSync(this.pendingSessionPath, 'utf8'));
      const { cookies, salt, encPass, username } = pending;
      this.cookies = { ...this.cookies, ...cookies };

      // Encrypt user ID: SHA256(MD5(MD5(username) + salt))
      const md5User = crypto.createHash('md5').update(username).digest('hex');
      const md5SaltUser = crypto.createHash('md5').update(md5User + salt).digest('hex');
      const encUser = crypto.createHash('sha256').update(md5SaltUser).digest('hex');

      const encodedUserId = "RGxycyMxMjM=" + Buffer.from(username).toString('base64');
      const encodedUserType = "RGxycyMxMjM=" + Buffer.from('2').toString('base64');

      const postParams = new URLSearchParams({
        userType: encodedUserType,
        username: encodedUserId,
        password: encPass,
        saltHashtext: salt,
        retypepassword: encUser,
        txtOTP: String(otp).trim(),
        ajax: 'true'
      }).toString();

      logger.info(`[Banglarbhumi] Submitting OTP for user ${username}...`);

      const res = await this.request('login.action', {
        method: 'POST',
        body: postParams,
        headers: {
          'Referer': `${this.baseUrl}${this.contextPath}/Home.action`,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest'
        }
      });

      const data = JSON.parse(res.bodyText);
      if (data.checkmsg === 'success') {
        this.isLoggedIn = true;
        this.username = username;

        try { fs.unlinkSync(this.pendingSessionPath); } catch (_) { }

        fs.writeFileSync(this.authFilePath, JSON.stringify({
          username: this.username,
          cookies: this.cookies,
          loginTime: new Date().toISOString()
        }, null, 2));

        logger.info(`[Banglarbhumi] Login successful! New authenticated session saved.`);
        this.scheduleNextKeepAlive(2000);
        return { success: true, message: 'লগইন সফল হয়েছে! বাংলার ভূমি সার্ভিস সম্পূর্ণ সচল।' };
      } else {
        return { success: false, message: data.message || 'OTP ভুল হয়েছে বা এক্সপায়ার হয়ে গেছে।' };
      }
    } catch (err) {
      logger.error(`[Banglarbhumi] submitLoginOtp failed: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /**
   * Pending Customer Request Queue for Automatic Delivery on Login
   */
  getPendingQueue() {
    try {
      if (fs.existsSync(this.pendingQueuePath)) {
        const list = JSON.parse(fs.readFileSync(this.pendingQueuePath, 'utf8'));
        const cutoff = Date.now() - 4 * 60 * 60 * 1000; // TTL: 4 hours
        return Array.isArray(list) ? list.filter(item => (new Date(item.createdAt).getTime()) > cutoff) : [];
      }
    } catch (_) { }
    return [];
  }

  addPendingQueue(item) {
    try {
      const list = this.getPendingQueue();
      const isDuplicate = list.some(existing =>
        existing.primaryJid === item.primaryJid &&
        existing.type === item.type &&
        existing.qNum === item.qNum &&
        (existing.loc?.mcode === item.loc?.mcode || existing.rawAppNo === item.rawAppNo)
      );
      if (!isDuplicate) {
        list.push({
          id: `bbq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          createdAt: new Date().toISOString(),
          ...item
        });
        if (!fs.existsSync(this.cacheDir)) {
          fs.mkdirSync(this.cacheDir, { recursive: true });
        }
        fs.writeFileSync(this.pendingQueuePath, JSON.stringify(list, null, 2));
        logger.info(`[Banglarbhumi Queue] Added pending request from ${item.primaryJid} for ${item.type} ${item.qNum || item.rawAppNo || ''}`);
      }
    } catch (err) {
      logger.error(`[Banglarbhumi Queue] addPendingQueue error: ${err.message}`);
    }
  }

  removePendingQueue(id) {
    try {
      const list = this.getPendingQueue().filter(item => item.id !== id);
      fs.writeFileSync(this.pendingQueuePath, JSON.stringify(list, null, 2));
    } catch (_) { }
  }

  clearPendingQueue() {
    try {
      if (fs.existsSync(this.pendingQueuePath)) {
        fs.unlinkSync(this.pendingQueuePath);
      }
    } catch (_) { }
  }

  /**
   * Load master index of all 349 blocks across all 23 districts in West Bengal
   */
  getAllWbBlocks() {
    if (this.wbAllBlocks && this.wbAllBlocks.length > 0) return this.wbAllBlocks;
    try {
      if (fs.existsSync(this.wbBlocksFilePath)) {
        this.wbAllBlocks = JSON.parse(fs.readFileSync(this.wbBlocksFilePath, 'utf8'));
        return this.wbAllBlocks;
      }
    } catch (_) { }
    return [];
  }

  /**
   * Helper to normalize block names for reliable matching
   */
  normBlock(s) {
    return String(s || '').toLowerCase()
      .replace(/kharagpur|khargpur/g, 'khargapur')
      .replace(/mathabhanga/g, 'mathabanga')
      .replace(/dantan|daton|danton/g, 'datan')
      .replace(/keshiyari/g, 'keshiary')
      .replace(/[\s\-_]+/g, '')
      .replace(/ii\b|2|২/g, '2')
      .replace(/i\b|1|১/g, '1')
      .replace(/iii\b|3|৩/g, '3')
      .replace(/[^a-z0-9\u0980-\u09FF]/gi, '');
  }

  /**
   * Complete 23 West Bengal Districts Map with Bengali and English variations
   */
  getWbDistricts() {
    return [
      { name: 'Bankura', dcode: '01', aliases: ['bankura', 'বাঁকুড়া', 'বাঁকুড়া'] },
      { name: 'Purba Bardhaman', dcode: '02', aliases: ['purba bardhaman', 'পূর্ব বর্ধমান', 'burdwan east', 'purba burdwan'] },
      { name: 'Birbhum', dcode: '03', aliases: ['birbhum', 'বীরভূম'] },
      { name: 'Darjeeling', dcode: '04', aliases: ['darjeeling', 'দার্জিলিং', 'darjeeling gorkha'] },
      { name: 'Howrah', dcode: '05', aliases: ['howrah', 'হাওড়া', 'হাওড়া'] },
      { name: 'Hooghly', dcode: '06', aliases: ['hooghly', 'হুগলী', 'হুগলি', 'hugli'] },
      { name: 'Jalpaiguri', dcode: '07', aliases: ['jalpaiguri', 'জলপাইগুড়ি', 'জলপাইগুড়ি'] },
      { name: 'Cooch Behar', dcode: '08', aliases: ['cooch behar', 'কোচবিহার', 'coochbehar'] },
      { name: 'Malda', dcode: '09', aliases: ['malda', 'মালদা'] },
      { name: 'Paschim Medinipur', dcode: '10', aliases: ['paschim medinipur', 'পশ্চিম মেদিনীপুর', 'west midnapore', 'midnapore west'] },
      { name: 'Purba Medinipur', dcode: '11', aliases: ['purba medinipur', 'পূর্ব মেদিনীপুর', 'east midnapore', 'midnapore east'] },
      { name: 'Murshidabad', dcode: '12', aliases: ['murshidabad', 'মুর্শিদাবাদ'] },
      { name: 'Nadia', dcode: '13', aliases: ['nadia', 'নদীয়া', 'নদিয়া'] },
      { name: 'Purulia', dcode: '14', aliases: ['purulia', 'পুরুলিয়া', 'পুরুলিয়া'] },
      { name: 'North 24 Parganas', dcode: '15', aliases: ['north 24 parganas', 'উত্তর ২৪ পরগনা', 'উত্তর 24 পরগনা', 'north 24-parganas', 'উত্তর চব্বিশ পরগনা', 'north 24', 'উত্তর ২৪', 'উত্তর 24'] },
      { name: 'South 24 Parganas', dcode: '16', aliases: ['south 24 parganas', 'দক্ষিণ ২৪ পরগনা', 'দক্ষিণ 24 পরগনা', 'south 24-parganas', 'দক্ষিণ চব্বিশ পরগনা', 'south 24', 'দক্ষিণ ২৪', 'দক্ষিণ 24'] },
      { name: 'Dakshin Dinajpur', dcode: '17', aliases: ['dakshin dinajpur', 'dakhin dinajpur', 'দক্ষিণ দিনাজপুর', 'south dinajpur'] },
      { name: 'Uttar Dinajpur', dcode: '18', aliases: ['uttar dinajpur', 'উত্তর দিনাজপুর', 'north dinajpur'] },
      { name: 'Alipurduar', dcode: '20', aliases: ['alipurduar', 'আলিপুরদুয়ার', 'আলিপুরদুয়ার'] },
      { name: 'Kalimpong', dcode: '21', aliases: ['kalimpong', 'কালিম্পং'] },
      { name: 'Jhargram', dcode: '22', aliases: ['jhargram', 'ঝাড়গ্রাম', 'ঝাড়গ্রাম'] },
      { name: 'Paschim Bardhaman', dcode: '23', aliases: ['paschim bardhaman', 'পশ্চিম বর্ধমান', 'burdwan west', 'paschim burdwan'] },
      { name: 'Bardhaman', aliases: ['bardhaman', 'বর্ধমান', 'burdwan'] },
      { name: '24 Parganas', aliases: ['24 parganas', '২৪ পরগনা', '24 পরগনা'] },
      { name: 'Medinipur', aliases: ['medinipur', 'মেদিনীপুর', 'midnapore'] }
    ];
  }

  /**
   * Common Bengali & English Block Aliases / Variations
   */
  getBlockAliases() {
    if (this._cachedBlockAliases) return this._cachedBlockAliases;
    this._cachedBlockAliases = {
      'বহরমপুর': { eng_bname: 'BERHAMPUR SADAR', dcode: '12' },
      'berhampore': { eng_bname: 'BERHAMPUR SADAR', dcode: '12' },
      'berhampur': { eng_bname: 'BERHAMPUR SADAR', dcode: '12' },
      'বারুইপুর': { eng_bname: 'BARUIPUR', dcode: '16' },
      'baruipur': { eng_bname: 'BARUIPUR', dcode: '16' },
      'কৃষ্ণনগর ১': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'কৃষ্ণনগর 1': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'কৃষ্ণনগর ২': { eng_bname: 'KRISHNANAGAR - II', dcode: '13' },
      'কৃষ্ণনগর 2': { eng_bname: 'KRISHNANAGAR - II', dcode: '13' },
      'কৃষ্ণনগর': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'krishnagar': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'krishnagar 1': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'krishnagar 2': { eng_bname: 'KRISHNANAGAR - II', dcode: '13' },
      'krishnanagar': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'krishnanagar 1': { eng_bname: 'KRISHNANAGAR - I', dcode: '13' },
      'krishnanagar 2': { eng_bname: 'KRISHNANAGAR - II', dcode: '13' },
      'বারাসাত ১': { eng_bname: 'BARASAT - I', dcode: '15' },
      'বারাসাত 1': { eng_bname: 'BARASAT - I', dcode: '15' },
      'বারাসাত ২': { eng_bname: 'BARASAT - II', dcode: '15' },
      'বারাসাত 2': { eng_bname: 'BARASAT - II', dcode: '15' },
      'আলিপুরদুয়ার ১': { eng_bname: 'ALIPURDUAR - I', dcode: '20' },
      'আলিপুরদুয়ার 1': { eng_bname: 'ALIPURDUAR - I', dcode: '20' },
      'alipurduar 1': { eng_bname: 'ALIPURDUAR - I', dcode: '20' },
      'মাথাভাঙ্গা ১': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'মাথাভাঙ্গা 1': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'mathabhanga 1': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'রায়না ১': { eng_bname: 'RAINA - I', dcode: '02' },
      'রায়না 1': { eng_bname: 'RAINA - I', dcode: '02' },
      'রায়না 1': { eng_bname: 'RAINA - I', dcode: '02' },
      'ওন্দা': { eng_bname: 'ONDA', dcode: '01' },
      'onda': { eng_bname: 'ONDA', dcode: '01' },
      'হিলি': { eng_bname: 'HILI', dcode: '17' },
      'hili': { eng_bname: 'HILI', dcode: '17' },
      'বোলপুর': { eng_bname: 'BOLPUR', dcode: '03' },
      'bolpur': { eng_bname: 'BOLPUR', dcode: '03' },
      'খয়রাশোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খয়রাশোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খায়রাশোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'khayrasol': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'khoyrasol': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'রায়না': { eng_bname: 'RAINA - I', dcode: '02' },
      'রায়না ১': { eng_bname: 'RAINA - I', dcode: '02' },
      'রায়না ২': { eng_bname: 'RAINA - II', dcode: '02' },
      'raina': { eng_bname: 'RAINA - I', dcode: '02' },
      'raina 1': { eng_bname: 'RAINA - I', dcode: '02' },
      'raina 2': { eng_bname: 'RAINA - II', dcode: '02' },
      'আরামবাগ': { eng_bname: 'ARAMBAGH', dcode: '06' },
      'arambagh': { eng_bname: 'ARAMBAGH', dcode: '06' },
      'arambag': { eng_bname: 'ARAMBAGH', dcode: '06' },
      'রানাঘাট': { eng_bname: 'RANAGHAT - I', dcode: '13' },
      'রানাঘাট ১': { eng_bname: 'RANAGHAT - I', dcode: '13' },
      'রানাঘাট ২': { eng_bname: 'RANAGHAT - II', dcode: '13' },
      'ranaghat': { eng_bname: 'RANAGHAT - I', dcode: '13' },
      'কৃষ্ণনগর': { eng_bname: 'KRISHNAGAR - I', dcode: '13' },
      'krishnagar': { eng_bname: 'KRISHNAGAR - I', dcode: '13' },
      'বারাসাত': { eng_bname: 'BARASAT - I', dcode: '15' },
      'barasat': { eng_bname: 'BARASAT - I', dcode: '15' },
      'তমলুক': { eng_bname: 'TAMLUK', dcode: '11' },
      'tamluk': { eng_bname: 'TAMLUK', dcode: '11' },
      'ঘাটাল': { eng_bname: 'GHATAL', dcode: '10' },
      'ghatal': { eng_bname: 'GHATAL', dcode: '10' },
      'ঝাড়গ্রাম': { eng_bname: 'JHARGRAM', dcode: '22' },
      'jhargram': { eng_bname: 'JHARGRAM', dcode: '22' },
      'পুরুলিয়া': { eng_bname: 'PURULIA - I', dcode: '14' },
      'পুরুলিয়া': { eng_bname: 'PURULIA - I', dcode: '14' },
      'purulia': { eng_bname: 'PURULIA - I', dcode: '14' },
      'বালুরঘাট': { eng_bname: 'BALURGHAT', dcode: '17' },
      'balurghat': { eng_bname: 'BALURGHAT', dcode: '17' },
      'মালদা': { eng_bname: 'ENGLISHBAZAR', dcode: '09' },
      'ইংলিশবাজার': { eng_bname: 'ENGLISHBAZAR', dcode: '09' },
      'englishbazar': { eng_bname: 'ENGLISHBAZAR', dcode: '09' },
      'কালিয়াচক': { eng_bname: 'KALIACHAK - I', dcode: '09' },
      'কালিয়াচক ১': { eng_bname: 'KALIACHAK - I', dcode: '09' },
      'কালিয়াচক ২': { eng_bname: 'KALIACHAK - II', dcode: '09' },
      'কালিয়াচক ৩': { eng_bname: 'KALIACHAK - III', dcode: '09' },
      'kaliachak': { eng_bname: 'KALIACHAK - I', dcode: '09' },
      'শিলিগুড়ি': { eng_bname: 'SILIGURI TOWN', dcode: '04' },
      'শিলিগুড়ি': { eng_bname: 'SILIGURI TOWN', dcode: '04' },
      'কালিম্পং': { eng_bname: 'KALIMPONG - I', dcode: '21' },
      'হাওড়া': { eng_bname: 'BALLY-JAGACHHA', dcode: '05' },
      'হাওড়া': { eng_bname: 'BALLY-JAGACHHA', dcode: '05' },
      'উলুবেড়িয়া': { eng_bname: 'ULUBERIA - I', dcode: '05' },
      'উলুবেড়িয়া': { eng_bname: 'ULUBERIA - I', dcode: '05' },
      'উলুবেড়িয়া ১': { eng_bname: 'ULUBERIA - I', dcode: '05' },
      'উলুবেড়িয়া ২': { eng_bname: 'ULUBERIA - II', dcode: '05' },
      'uluberia': { eng_bname: 'ULUBERIA - I', dcode: '05' },
      'পাঁশকুড়া': { eng_bname: 'PANSKURA', dcode: '11' },
      'পাঁশকুড়া': { eng_bname: 'PANSKURA', dcode: '11' },
      'panskura': { eng_bname: 'PANSKURA', dcode: '11' },
      'কোলাঘাট': { eng_bname: 'KOLAGHAT', dcode: '11' },
      'kolaghat': { eng_bname: 'KOLAGHAT', dcode: '11' },
      'নন্দীগ্রাম': { eng_bname: 'NANDIGRAM - I', dcode: '11' },
      'নন্দীগ্রাম ১': { eng_bname: 'NANDIGRAM - I', dcode: '11' },
      'নন্দীগ্রাম ২': { eng_bname: 'NANDIGRAM - II', dcode: '11' },
      'nandigram': { eng_bname: 'NANDIGRAM - I', dcode: '11' },
      'কাঁথি': { eng_bname: 'CONTAI-1', dcode: '11' },
      'মেদিনীপুর সদর': { eng_bname: 'MIDNAPORE', dcode: '10' },
      'মেদিনীপুর': { eng_bname: 'MIDNAPORE', dcode: '10' },
      'চন্দ্রকোনা': { eng_bname: 'CHANDRAKONA - I', dcode: '10' },
      'দাসপুর': { eng_bname: 'DASPUR - I', dcode: '10' },
      'গরবেতা': { eng_bname: 'GARBETA - I', dcode: '10' },
      'শালবনি': { eng_bname: 'SALBONI', dcode: '10' },
      'salboni': { eng_bname: 'SALBONI', dcode: '10' },
      'সবং': { eng_bname: 'SABANG', dcode: '10' },
      'sabang': { eng_bname: 'SABANG', dcode: '10' },
      'পিংলা': { eng_bname: 'PINGLA', dcode: '10' },
      'pingla': { eng_bname: 'PINGLA', dcode: '10' },
      'ডেবরা': { eng_bname: 'DEBRA', dcode: '10' },
      'debra': { eng_bname: 'DEBRA', dcode: '10' },
      'haldia': { eng_bname: 'SUTAHATA-1', dcode: '11' },
      'mathabhanga': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'mathabhanga 1': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'mathabhanga 2': { eng_bname: 'MATHABANGA - II', dcode: '08' },
      'siliguri': { eng_bname: 'SILIGURI TOWN', dcode: '04' },
      'pulbazar': { eng_bname: 'BIJONBARI (PULBAZAR)', dcode: '04' },
      'bijonbari': { eng_bname: 'BIJONBARI (PULBAZAR)', dcode: '04' },
      'durgapur': { eng_bname: 'FARIDPUR-DURGAPUR', dcode: '23' },
      'asansol': { eng_bname: 'ASANSOLE', dcode: '23' },
      'kharagpur': { eng_bname: 'KHARGAPUR-II', dcode: '10' },
      'kharagpur 1': { eng_bname: 'KHARGAPUR-I', dcode: '10' },
      'kharagpur 2': { eng_bname: 'KHARGAPUR-II', dcode: '10' },
      'khargpur': { eng_bname: 'KHARGAPUR-II', dcode: '10' },
      'khargpur 1': { eng_bname: 'KHARGAPUR-I', dcode: '10' },
      'khargpur 2': { eng_bname: 'KHARGAPUR-II', dcode: '10' },
      'contai': { eng_bname: 'CONTAI-1', dcode: '11' },
      'kanthi': { eng_bname: 'CONTAI-1', dcode: '11' },
      'tamluk 2': { eng_bname: 'SAHID MATANGINI(TAMLUK-2)', dcode: '11' },
      'datan': { eng_bname: 'DATAN-I', dcode: '10' },
      'datan 1': { eng_bname: 'DATAN-I', dcode: '10' },
      'datan 2': { eng_bname: 'DATAN-II', dcode: '10' },
      'datan-1': { eng_bname: 'DATAN-I', dcode: '10' },
      'datan-2': { eng_bname: 'DATAN-II', dcode: '10' },
      'daton': { eng_bname: 'DATAN-I', dcode: '10' },
      'daton 1': { eng_bname: 'DATAN-I', dcode: '10' },
      'daton 2': { eng_bname: 'DATAN-II', dcode: '10' },
      'daton-1': { eng_bname: 'DATAN-I', dcode: '10' },
      'daton-2': { eng_bname: 'DATAN-II', dcode: '10' },
      'dantan': { eng_bname: 'DATAN-I', dcode: '10' },
      'dantan 1': { eng_bname: 'DATAN-I', dcode: '10' },
      'dantan 2': { eng_bname: 'DATAN-II', dcode: '10' },
      'dantan-1': { eng_bname: 'DATAN-I', dcode: '10' },
      'dantan-2': { eng_bname: 'DATAN-II', dcode: '10' },
      'belda': { eng_bname: 'NARAYANGARH', dcode: '10' },
      'keshiary': { eng_bname: 'KESHIARY', dcode: '10' },
      'keshiyari': { eng_bname: 'KESHIARY', dcode: '10' },
      'ডোমকল': { eng_bname: 'DOMKAL', dcode: '12' },
      'পিংলা': { eng_bname: 'PINGLA', dcode: '10' },
      'সবং': { eng_bname: 'SABANG', dcode: '10' },
      'খাতড়া': { eng_bname: 'KHATRA', dcode: '01' },
      'খাতরা': { eng_bname: 'KHATRA', dcode: '01' },
      'চাঁচল': { eng_bname: 'CHANCHAL-I', dcode: '09' },
      'চাঁচল ১': { eng_bname: 'CHANCHAL-I', dcode: '09' },
      'চাঁচল ২': { eng_bname: 'CHANCHAL-II', dcode: '09' },
      'তুফানগঞ্জ': { eng_bname: 'TUFANGANJ - I', dcode: '08' },
      'তুফানগঞ্জ ১': { eng_bname: 'TUFANGANJ - I', dcode: '08' },
      'তুফানগঞ্জ ২': { eng_bname: 'TUFANGANJ - II', dcode: '08' },
      'রানাঘাট': { eng_bname: 'RANAGHAT - I', dcode: '13' },
      'বোলপুর': { eng_bname: 'BOLPUR', dcode: '03' },
      'সিউড়ি': { eng_bname: 'SURI - I', dcode: '03' },
      'সিউরি': { eng_bname: 'SURI - I', dcode: '03' },
      'রামপুরহাট': { eng_bname: 'RAMPURHAT - I', dcode: '03' },
      'নানুর': { eng_bname: 'NANOOR', dcode: '03' },
      'লাভপুর': { eng_bname: 'LABPUR', dcode: '03' },
      'দুবরাজপুর': { eng_bname: 'DUBRAJPUR', dcode: '03' },
      'ময়ূরেশ্বর': { eng_bname: 'MAYURESWAR - I', dcode: '03' },
      'ময়ূরেশ্বর': { eng_bname: 'MAYURESWAR - I', dcode: '03' },
      'মুরারই': { eng_bname: 'MURARAI - I', dcode: '03' },
      'ইলামবাজার': { eng_bname: 'ILAMBAZAR', dcode: '03' },
      'খয়রাশোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খয়রাশোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খয়রাসোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খয়রাসোল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খয়রাসুল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'খয়রাসুল': { eng_bname: 'KHAYRASOL', dcode: '03' },
      'ডেবরা': { eng_bname: 'DEBRA', dcode: '10' },
      'ঘাটাল': { eng_bname: 'GHATAL', dcode: '10' },
      'দাসপুর': { eng_bname: 'DASPUR-I', dcode: '10' },
      'কেশপুর': { eng_bname: 'KESHPUR', dcode: '10' },
      'দাঁতন': { eng_bname: 'DATAN-I', dcode: '10' },
      'দাঁতন ১': { eng_bname: 'DATAN-I', dcode: '10' },
      'দাঁতন ২': { eng_bname: 'DATAN-II', dcode: '10' },
      'দাঁতন-১': { eng_bname: 'DATAN-I', dcode: '10' },
      'দাঁতন-২': { eng_bname: 'DATAN-II', dcode: '10' },
      'দান্তন': { eng_bname: 'DATAN-I', dcode: '10' },
      'দান্তন ১': { eng_bname: 'DATAN-I', dcode: '10' },
      'দান্তন ২': { eng_bname: 'DATAN-II', dcode: '10' },
      'দাতন': { eng_bname: 'DATAN-I', dcode: '10' },
      'দাতন ১': { eng_bname: 'DATAN-I', dcode: '10' },
      'দাতন ২': { eng_bname: 'DATAN-II', dcode: '10' },
      'বেলদা': { eng_bname: 'NARAYANGARH', dcode: '10' },
      'কেশিয়ারী': { eng_bname: 'KESHIARY', dcode: '10' },
      'কেশিয়ারী': { eng_bname: 'KESHIARY', dcode: '10' },
      'নারায়ণগড়': { eng_bname: 'NARAYANGARH', dcode: '10' },
      'নারায়নগড়': { eng_bname: 'NARAYANGARH', dcode: '10' },
      'মোহনপুর': { eng_bname: 'MOHANPUR', dcode: '10' },
      'চন্দ্রকোনা': { eng_bname: 'CHANDRAKONA - I', dcode: '10' },
      'শালবনী': { eng_bname: 'SALBONI', dcode: '10' },
      'মেদিনীপুর': { eng_bname: 'MIDNAPORE', dcode: '10' },
      'পাঁশকুড়া': { eng_bname: 'PANSHKURA-1', dcode: '11' },
      'পাঁশকুড়া': { eng_bname: 'PANSHKURA-1', dcode: '11' },
      'তমলুক': { eng_bname: 'TAMLUK-1', dcode: '11' },
      'নন্দীগ্রাম': { eng_bname: 'NANDIGRAM-1', dcode: '11' },
      'কাঁথি': { eng_bname: 'CONTAI-1', dcode: '11' },
      'এগরা': { eng_bname: 'EGRA-1', dcode: '11' },
      'হলদিয়া': { eng_bname: 'SUTAHATA-1', dcode: '11' },
      'হলদিবাড়ি': { eng_bname: 'HALDIBARI', dcode: '08' },
      'দিনহাটা': { eng_bname: 'DINHATA - I', dcode: '08' },
      'মাথাভাঙা': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'মাথাভাঙ্গা': { eng_bname: 'MATHABANGA - I', dcode: '08' },
      'শিলিগুড়ি': { eng_bname: 'SILIGURI TOWN', dcode: '04' },
      'শিলিগুড়ি': { eng_bname: 'SILIGURI TOWN', dcode: '04' },
      'কালিম্পং': { eng_bname: 'KALIMPONG - I', dcode: '21' },
      'আলিপুরদুয়ার': { eng_bname: 'ALIPURDUAR-1', dcode: '20' },
      'বারাসাত': { eng_bname: 'BARASAT-I', dcode: '15' },
      'হাবড়া': { eng_bname: 'HABRA-I', dcode: '15' },
      'হাবড়া': { eng_bname: 'HABRA-I', dcode: '15' },
      'বসিরহাট': { eng_bname: 'BASIRHAT-1', dcode: '15' },
      'ব্যারাকপুর': { eng_bname: 'BARRACKPORE-I', dcode: '15' },
      'বারুইপুর': { eng_bname: 'BARUIPUR', dcode: '16' },
      'ক্যানিং': { eng_bname: 'CANNING-I', dcode: '16' },
      'ডায়মন্ড হারবার': { eng_bname: 'DIAMOND HARBOUR-I', dcode: '16' },
      'কাটোয়া': { eng_bname: 'KATWA-I', dcode: '02' },
      'কাটোয়া': { eng_bname: 'KATWA-I', dcode: '02' },
      'কালনা': { eng_bname: 'KALNA-I', dcode: '02' },
      'মেমারী': { eng_bname: 'MEMARI-I', dcode: '02' },
      'মেমারি': { eng_bname: 'MEMARI-I', dcode: '02' },
      'রায়গঞ্জ': { eng_bname: 'RAIGANJ', dcode: '18' },
      'বালুরঘাট': { eng_bname: 'BALURGHAT', dcode: '17' },
      'গঙ্গারামপুর': { eng_bname: 'GANGARAMPUR', dcode: '17' },
      'ইংরেজবাজার': { eng_bname: 'ENGLISHBAZAR', dcode: '09' }
    };
    return this._cachedBlockAliases;
  }

  /**
   * Initialize or retrieve cached Fuse instance for WB Blocks and Aliases
   */
  getBlocksFuzzyIndex() {
    if (this._blocksFuseIndex) return this._blocksFuseIndex;
    let FuseClass = Fuse;
    if (!FuseClass) {
      try { FuseClass = require('fuse.js'); } catch (_) {}
    }
    if (!FuseClass) return null;

    const allBlocks = this.getAllWbBlocks();
    if (!allBlocks || allBlocks.length === 0) return null;

    const items = [];
    const seen = new Set();

    // 1. Add all master blocks
    for (const b of allBlocks) {
      const baseName = b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '').trim();
      const key = `${b.dcode}_${b.cleanBcode || b.bcode}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push({
          block: b,
          searchTerm: baseName.toLowerCase(),
          fullName: b.eng_bname.toLowerCase(),
          dcode: b.dcode,
          districtName: b.districtName
        });
      }
    }

    // 2. Add aliases from getBlockAliases() (English & Bengali)
    const aliases = this.getBlockAliases();
    for (const [alias, info] of Object.entries(aliases)) {
      const targetBlock = allBlocks.find(b => b.dcode === info.dcode && this.normBlock(b.eng_bname) === this.normBlock(info.eng_bname));
      if (targetBlock) {
        items.push({
          block: targetBlock,
          searchTerm: alias.toLowerCase(),
          fullName: targetBlock.eng_bname.toLowerCase(),
          dcode: info.dcode,
          districtName: targetBlock.districtName
        });
      }
    }

    this._blocksFuseIndex = new FuseClass(items, {
      keys: [
        { name: 'searchTerm', weight: 0.7 },
        { name: 'fullName', weight: 0.3 }
      ],
      threshold: 0.28,
      ignoreLocation: true,
      includeScore: true,
      minMatchCharLength: 3
    });

    return this._blocksFuseIndex;
  }

  /**
   * Get current authentication status
   */
  getStatus() {
    return {
      isLoggedIn: this.isLoggedIn,
      username: this.username || '8016181551',
      hasCookies: !!(this.cookies && this.cookies.JSESSIONID)
    };
  }

  /**
   * Helper to format cookies into header string
   */
  stringifyCookies(c = this.cookies) {
    return Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /**
   * Merge response set-cookie headers
   */
  extractCookies(resHeaders) {
    const setCookies = resHeaders['set-cookie'] || [];
    for (const sc of setCookies) {
      const parts = sc.split(';')[0].split('=');
      if (parts.length >= 2) {
        const key = parts[0].trim();
        const val = parts.slice(1).join('=').trim();
        // CRITICAL: NEVER overwrite authenticated citizen JSESSIONID with guest/temporary/reset JSESSIONID
        if (this.isLoggedIn && key.toUpperCase() === 'JSESSIONID') {
          continue;
        }
        this.cookies[key] = val;
      }
    }
  }

  /**
   * Perform HTTPS request to Banglarbhumi with legacy TLS renegotiation support
   */
  request(endpoint, options = {}) {
    return new Promise((resolve, reject) => {
      const urlStr = endpoint.startsWith('http') ? endpoint : `${this.baseUrl}${this.contextPath}/${endpoint.replace(/^\//, '')}`;
      const url = new URL(urlStr);
      const postData = options.body || options.data || '';

      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': `${this.baseUrl}${this.contextPath}/KnowYourProperty.action`,
        'X-Requested-With': 'XMLHttpRequest',
        'Cookie': this.stringifyCookies(),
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
          const is302 = res.statusCode === 302;
          const loc = res.headers.location || '';
          const isHomeRedirect = is302 && (loc.includes('/Home') || loc === '/BanglarBhumi/Home');
          const isExceptionRedirect = is302 && loc.includes('exception');

          // Do NOT extract cookies on 302 redirects or exceptions (prevents session hijacking by Tomcat/WAF clear-site-data)
          if (!is302) {
            this.extractCookies(res.headers);
          }
          const bodyBuf = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            bodyBuf: bodyBuf,
            bodyText: bodyBuf.toString('utf-8')
          });
        });
      });

      req.on('error', reject);
      if (postData) req.write(postData);
      req.end();
    });
  }

  /**
   * Determine if message is related to Banglarbhumi land records
   */
  isBanglarbhumiQuery(text) {
    if (!text || typeof text !== 'string') return false;
    return /(?:banglarbhumi|banglar\s*bhumi|বাংলার\s*ভূমি|খতিয়ান|খতিয়ান|দাগ\s*নম্বর|দাগ\s*নং|দাগের\s*তথ্য|জমির\s*তথ্য|পর্চা|মৌজা|দলিল|প্লট|plot|dag|khatian)/i.test(text);
  }

  /**
   * Smart query parser for Banglarbhumi queries from user messages
   */
  async parseQueryLocationAndDetails(text) {
    if (!text || typeof text !== 'string') return null;

    // Convert Bengali numerals (০-৯) to English digits (0-9)
    const bnToEnMap = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    text = text.replace(/[০-৯]/g, d => bnToEnMap[d]);

    const khNumMatch = text.match(/(?:\bkhatian\b|\bkh\b|খতিয়ান|খতিয়ানেন|খতিয়ান|খতিয়ানের)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+[A-Za-z\/\-_0-9]*)/i) ||
      text.match(/([0-9]+[A-Za-z\/\-_0-9]*)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*(?:খতিয়ান|খতিয়ানেন|খতিয়ান|খতিয়ানের|\bkhatian\b)/i);

    const plotNumMatch = text.match(/(?:\bdag\b|\bplot\b|দাগ|দাগের|প্লট)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+[A-Za-z\/\-_0-9]*)/i) ||
      text.match(/([0-9]+[A-Za-z\/\-_0-9]*)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*(?:দাগ|দাগের|\bdag\b|\bplot\b|প্লট)/i);

    const fallbackNumMatch = text.match(/\b(\d+)\s*(?:bb\s*pdf|pdf)/i) || text.match(/(?:bb\s*pdf|pdf)\s*(\d+)/i);

    const isKhatian = !!khNumMatch || (!plotNumMatch && /\b(?:kh|khatian|খতিয়ান|খতিয়ান)\b/i.test(text));
    let rawNum = (isKhatian ? khNumMatch?.[1] : plotNumMatch?.[1]) || khNumMatch?.[1] || plotNumMatch?.[1] || fallbackNumMatch?.[1] || '';
    let qNum = rawNum;
    let bataNum = '';
    if (rawNum.includes('/')) {
      const parts = rawNum.split('/');
      qNum = parts[0];
      bataNum = parts[1];
    }

    // JL match: "jl no 78", "jl 78", "জে.এল. ৭৮", "jl-14", "14 নম্বর মৌজা", "১৪ নং মৌজা", "জেল নাম্বার 14", "জে এল নং ১৪", "jail number 15", "77 নম্বর জেলের"
    const jlMatch = text.match(/(?:jl\s*no|jl\s*নং|\bjl\b|জে\.?এল\.?|জেল|জে\s*এল|\bjail\b|\bjeil\b)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+)/i) ||
      text.match(/([0-9]+)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*(?:মৌজা|মৌজার|mouza|mouja|জেলের|জেল|জে\.?এল\.?|জে\s*এল|\bjl\b)/i);

    // Mouza word: "mouja Dujipur", "mouza বাবুইজর", "মৌজা বাবুইজর", "বাবুইজর মৌজার", "তেগড়্যা মৌজার", "দুজি পুর মৌজা"
    const mouzaWordMatch = text.match(/(?:^|\s+)([a-zA-Z\u0980-\u09FF]{2,}(?:\s+[a-zA-Z\u0980-\u09FF]{2,})?)\s*(?:মৌজার|মৌজা|mouza|mouja)(?![a-zA-Z\u0980-\u09FF])/i) ||
      text.match(/(?:mouja|mouza|মৌজার|মৌজা)(?![a-zA-Z\u0980-\u09FF])\s*[:=#\-]?\s*(?!jl|জেল|জে\s*এল|jail|jeil|dag|দাগ|খতিয়ান|প্লট|নং|নম্বর|নাম্বার|\d)([a-zA-Z\u0980-\u09FF]{2,}(?:\s+[a-zA-Z\u0980-\u09FF]{2,})?)/i);

    let mouzaWord = mouzaWordMatch ? mouzaWordMatch[1].trim() : '';
    if (['নং', 'নম্বর', 'নাম্বার', 'no', 'number', 'জেল', 'jl', 'jail', 'jeil'].includes(mouzaWord.toLowerCase())) mouzaWord = '';

    // Block match helpers:
    const isDistrictWord = (s) => /district|dist|জেলা|medinipur|midnapore|birbhum|bankura|bardhaman|hooghly|howrah|nadia|murshidabad|malda|jalpaiguri|alipurduar|darjeeling|kalimpong|jhargram|purulia|24\s*parganas/i.test(s);

    const blockBeforeMatch = text.match(/([a-zA-Z\u0980-\u09FF0-9\-]+(?:\s+(?!(?:jl|জেল|জে\s*এল|দাগ|plot|খতিয়ান|khatian|মৌজা|mouza)\b)(?:[IVXLCDMivxlcdm]+|\d+|sadar|I|II|III|IV|V|[a-zA-Z\u0980-\u09FF]+))?)\s*(?:block|ব্লকের|ব্লক|থানা|ps\b)/i);
    const blockAfterMatch = text.match(/(?:block|ব্লকের|ব্লক|থানা|ps)\s*[:=#\-]?\s*(?!mouza|mouja|মৌজা|মৌজার|jl|জেল|জে\s*এল|দাগ|plot|খতিয়ান|khatian)([a-zA-Z\u0980-\u09FF0-9\-]+(?:\s+(?!(?:jl|জেল|জে\s*এল|দাগ|plot|খতিয়ান|khatian|মৌজা|mouza)\b)(?:[IVXLCDMivxlcdm]+|\d+|sadar|I|II|III|IV|V|[a-zA-Z\u0980-\u09FF]+))?)/i);

    let blockCandidate = '';
    if (blockBeforeMatch && !isDistrictWord(blockBeforeMatch[1])) {
      blockCandidate = blockBeforeMatch[1].trim();
    } else if (blockAfterMatch) {
      blockCandidate = blockAfterMatch[1].trim();
    }

    // West Bengal 23 Districts Map
    const WB_DISTRICT_MAP = this.getWbDistricts();

    // Common Bengali & English Block Aliases / Variations
    const BLOCK_ALIASES = this.getBlockAliases();

    const lowerText = text.toLowerCase().trim();
    const allBlocks = this.getAllWbBlocks();

    // 1. Detect District
    let matchedDist = null;
    for (const d of WB_DISTRICT_MAP) {
      if (d.aliases.some(alias => lowerText.includes(alias.toLowerCase()))) {
        matchedDist = d;
        break;
      }
    }

    const normBlock = (s) => this.normBlock(s);

    let matchedBlock = null;
    let candidateBlocks = [];

    const normBn = (s) => String(s || '').normalize('NFC')
      .replace(/\u09AF\u09BC/g, 'য়')
      .replace(/\u09A1\u09BC/g, 'ড়')
      .replace(/\u09A2\u09BC/g, 'ঢ়')
      .replace(/ণ/g, 'ন')
      .replace(/[ষশ]/g, 'স')
      .replace(/[ড়ঢ়]/g, 'র')
      .replace(/[\u0981\u0982\u0983]/g, '')
      .replace(/[\s\-_]+/g, '')
      .toLowerCase();

    const normalizedBnText = normBn(lowerText);

    // 2. Match from BLOCK_ALIASES (sorted longest first to ensure specific aliases like 'daton 2' match before 'daton')
    const sortedAliases = Object.entries(BLOCK_ALIASES).sort((a, b) => b[0].length - a[0].length);
    for (const [alias, info] of sortedAliases) {
      const aliasNormBn = normBn(alias);
      const reg = new RegExp('(?:^|\\s|[^a-z0-9\u0980-\u09FF])' + alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|\\s|[^a-z0-9\u0980-\u09FF])', 'i');
      if (reg.test(lowerText) || lowerText.includes(alias.toLowerCase()) || (aliasNormBn.length >= 3 && normalizedBnText.includes(aliasNormBn))) {
        const found = allBlocks.find(b => b.dcode === info.dcode && normBlock(b.eng_bname) === normBlock(info.eng_bname));
        if (found) {
          matchedBlock = found;
          if (/[\s\-_]+(?:[1-9]|i{1,3}|[১-৯])$/i.test(alias)) {
            candidateBlocks = [found];
          } else {
            candidateBlocks = allBlocks.filter(b => b.dcode === found.dcode && normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '')) === normBlock(found.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '')));
          }
          if (!matchedDist) {
            matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === found.dcode) || { name: found.districtName, dcode: found.dcode };
          }
          break;
        }
      }
    }

    // 3. Match from 349 WB Blocks master database
    if (!matchedBlock && allBlocks.length > 0) {
      let pool = allBlocks;
      if (matchedDist && matchedDist.dcode) {
        pool = allBlocks.filter(b => b.dcode === matchedDist.dcode);
      }

      // Check explicit block candidate first if user wrote "block <name>" or "<name> block"
      if (blockCandidate) {
        const bcNorm = normBlock(blockCandidate);
        const bMatches = pool.filter(b => {
          const bNorm = normBlock(b.eng_bname);
          const bBase = normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
          return bNorm === bcNorm || bBase === bcNorm || bNorm.includes(bcNorm) || bcNorm.includes(bBase);
        });
        if (bMatches.length > 0) {
          matchedBlock = bMatches[0];
          candidateBlocks = bMatches;
          if (!matchedDist) {
            matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === matchedBlock.dcode) || { name: matchedBlock.districtName, dcode: matchedBlock.dcode };
          }
        }
      }

      // Scan individual word tokens in text
      if (!matchedBlock) {
        const cleanTokens = lowerText.replace(/[^a-z0-9\u0980-\u09FF]/g, ' ')
          .split(/\s+/)
          .filter(t => t.length >= 3 && !['plot', 'dag', 'khatian', 'pdf', 'mouza', 'mouja', 'district', 'dist', 'block', 'thana', 'ps'].includes(t));

        for (const t of cleanTokens) {
          if (WB_DISTRICT_MAP.some(d => d.aliases.includes(t))) continue;

          const tNorm = normBlock(t);
          const matched = pool.filter(b => {
            const bNorm = normBlock(b.eng_bname);
            const bBase = normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
            return bNorm === tNorm || bBase === tNorm || bNorm.startsWith(tNorm) || tNorm.startsWith(bBase);
          });

          if (matched.length > 0) {
            matchedBlock = matched[0];
            candidateBlocks = matched;
            if (!matchedDist) {
              matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === matchedBlock.dcode) || { name: matchedBlock.districtName, dcode: matchedBlock.dcode };
            }
            break;
          }
        }
      }

      // If text mentioned a district that is also a block (e.g. Alipurduar, Bankura, Cooch Behar, Jalpaiguri)
      if (!matchedBlock && matchedDist) {
        const dNorm = normBlock(matchedDist.name);
        const dMatches = pool.filter(b => {
          const bNorm = normBlock(b.eng_bname);
          const bBase = normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
          return bNorm.includes(dNorm) || dNorm.includes(bBase) || bBase.includes(dNorm);
        });
        if (dMatches.length > 0) {
          matchedBlock = dMatches[0];
          candidateBlocks = dMatches;
        }
      }
    }

    // 3.5. Intelligent Fuzzy Search with Fuse.js for misspelled blocks / typos
    if (!matchedBlock && allBlocks.length > 0) {
      const fuse = this.getBlocksFuzzyIndex();
      if (fuse) {
        const reservedKeywords = new Set([
          'plot', 'dag', 'khatian', 'khotian', 'pdf', 'mouza', 'mouja', 'district', 'dist',
          'block', 'thana', 'ps', 'live', 'slip', 'parcha', 'porcha', 'print', 'jl', 'jel',
          'bb', 'no', 'num', 'number', 'name', 'father', 'village', 'pin'
        ]);

        const candidateTerms = [];
        if (blockCandidate) candidateTerms.push(blockCandidate);

        const tokens = lowerText.replace(/[^a-z0-9\u0980-\u09FF]/g, ' ')
          .split(/\s+/)
          .filter(t => t.length >= 3 && !reservedKeywords.has(t) && !/^\d+$/.test(t));

        candidateTerms.push(...tokens);

        for (const term of candidateTerms) {
          const results = fuse.search(term);
          if (results && results.length > 0) {
            let best = null;
            if (matchedDist && matchedDist.dcode) {
              const inDist = results.find(r => r.item.dcode === matchedDist.dcode && r.score <= 0.28);
              if (inDist) best = inDist;
            }
            if (!best && results[0].score <= 0.25) {
              best = results[0];
            }

            if (best && best.item && best.item.block) {
              matchedBlock = best.item.block;
              candidateBlocks = allBlocks.filter(b => b.dcode === matchedBlock.dcode && normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '')) === normBlock(matchedBlock.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '')));
              if (!matchedDist) {
                matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === matchedBlock.dcode) || { name: matchedBlock.districtName, dcode: matchedBlock.dcode };
              }
              logger.info(`[Banglarbhumi Fuzzy Match] "${term}" matched block: ${matchedBlock.eng_bname} (${matchedDist?.name}) with score: ${best.score.toFixed(3)}`);
              break;
            }
          }
        }
      }
    }

    // 4. Fallback defaults if no block found
    let matchedDistName = matchedDist ? matchedDist.name : null;
    let blockStr = matchedBlock ? matchedBlock.eng_bname : '';

    if (!matchedBlock) {
      if (lowerText.includes('pingla') || lowerText.includes('পিংলা')) {
        blockStr = 'Pingla';
        matchedDistName = 'Paschim Medinipur';
      } else if (lowerText.includes('sabang') || lowerText.includes('সবং')) {
        blockStr = 'Sabang';
        matchedDistName = 'Paschim Medinipur';
      } else if (lowerText.includes('jalchak') || lowerText.includes('জলচক')) {
        blockStr = 'Pingla';
        matchedDistName = 'Paschim Medinipur';
      } else if (!blockStr && !matchedDistName && (jlMatch || mouzaWord)) {
        // Only if NO other words were typed before JL/Mouza (e.g. pure "jl 15 khatian 110")
        const textBeforeJl = text.split(/(?:jl|জেল|জে\s*এল|jail|jeil|mouza|মৌজা)/i)[0].replace(/[^a-zA-Z\u0980-\u09FF]/g, '').trim();
        if (!textBeforeJl || textBeforeJl.length <= 1) {
          blockStr = 'Pingla';
          matchedDistName = 'Paschim Medinipur';
        }
      }
    }

    let mouzaStr = jlMatch ? jlMatch[1] : (mouzaWord || '');
    if (!mouzaStr && lowerText.includes('jalchak')) mouzaStr = 'Jalchak';

    let loc = null;
    if (mouzaStr && (matchedBlock || blockStr)) {
      loc = await this.resolveLocation(
        matchedDistName || (matchedBlock ? matchedBlock.districtName : 'Paschim Medinipur'),
        blockStr || (matchedBlock ? matchedBlock.eng_bname : 'Pingla'),
        mouzaStr,
        {
          blockObj: matchedBlock,
          candidates: candidateBlocks,
          dcode: matchedBlock?.dcode,
          bcode: matchedBlock?.cleanBcode || matchedBlock?.bcode
        }
      );
    }

    return {
      isKhatian,
      qNum,
      bataNum,
      loc,
      distStr: matchedDistName,
      blockStr: blockStr || (matchedBlock ? matchedBlock.eng_bname : ''),
      mouzaStr
    };
  }

  /**
   * Format Date and Time into localized Bengali string
   */
  formatBengaliDateTime(dateInput) {
    if (!dateInput) return '';
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);

    const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    const toBn = (num) => String(num).replace(/[0-9]/g, (w) => bnDigits[+w]);

    const monthsBn = [
      'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
      'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'
    ];

    const day = toBn(d.getDate());
    const month = monthsBn[d.getMonth()];
    const year = toBn(d.getFullYear());

    let hours = d.getHours();
    const minutes = toBn(String(d.getMinutes()).padStart(2, '0'));
    let period = 'AM';
    if (hours >= 12) {
      period = 'PM';
      if (hours > 12) hours -= 12;
    } else if (hours === 0) {
      hours = 12;
    }
    const hoursBn = toBn(hours);

    return `${day} ${month} ${year}, ${hoursBn}:${minutes} ${period}`;
  }

  /**
   * Retrieve saved land record from MySQL Database cache
   */
  async getSavedRecord(recordType, dcode, bcode, mcode, queryNumber, bataNumber = '') {
    try {
      const { query } = require('../config/database');
      const cleanB = String(bcode || '').split('_')[0];
      const qNum = String(queryNumber || '').trim();
      const bNum = String(bataNumber || '').trim();

      const rows = await query(
        `SELECT * FROM banglarbhumi_records 
         WHERE record_type = ? 
           AND dcode = ? 
           AND (bcode = ? OR bcode = ?) 
           AND mcode = ? 
           AND query_number = ? 
           AND bata_number = ? 
         ORDER BY updated_at DESC LIMIT 1`,
        [recordType, String(dcode), String(bcode), cleanB, String(mcode), qNum, bNum]
      );

      if (rows && rows.length > 0) {
        const row = rows[0];
        const data = typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json;
        const location = row.location_json ? (typeof row.location_json === 'string' ? JSON.parse(row.location_json) : row.location_json) : null;
        return {
          id: row.id,
          recordType: row.record_type,
          data,
          location,
          createdAt: row.created_at,
          savedAt: row.updated_at || row.created_at
        };
      }
      return null;
    } catch (err) {
      logger.warn(`[Banglarbhumi DB] getSavedRecord warning: ${err.message}`);
      return null;
    }
  }

  /**
   * Save or Update land record into MySQL Database cache
   */
  async saveRecord(recordType, dcode, bcode, mcode, queryNumber, bataNumber = '', data, location = null) {
    try {
      if (!data || !data.success) return false;
      const { query } = require('../config/database');
      const cleanB = String(bcode || '').split('_')[0];
      const qNum = String(queryNumber || '').trim();
      const bNum = String(bataNumber || '').trim();

      const dataJson = JSON.stringify(data);
      const locJson = location ? JSON.stringify(location) : null;

      await query(
        `INSERT INTO banglarbhumi_records 
           (record_type, dcode, bcode, mcode, query_number, bata_number, data_json, location_json, updated_at) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW()) 
         ON DUPLICATE KEY UPDATE 
           data_json = VALUES(data_json), 
           location_json = COALESCE(VALUES(location_json), location_json), 
           updated_at = NOW()`,
        [recordType, String(dcode), cleanB, String(mcode), qNum, bNum, dataJson, locJson]
      );
      logger.info(`[Banglarbhumi DB] Successfully cached ${recordType} ${qNum}${bNum ? '/' + bNum : ''} in DB (mcode: ${mcode})`);
      return true;
    } catch (err) {
      logger.error(`[Banglarbhumi DB] saveRecord error: ${err.message}`);
      return false;
    }
  }

  /**
   * Get List of Saved Land Records from Database Cache
   */
  async getSavedHistory(limit = 50, offset = 0, search = '') {
    try {
      const { query } = require('../config/database');
      const lmt = Math.max(1, Math.min(parseInt(limit, 10) || 50, 100));
      const off = Math.max(0, parseInt(offset, 10) || 0);

      let whereClause = '';
      let params = [];

      if (search && search.trim()) {
        const s = `%${search.trim()}%`;
        whereClause = ` WHERE query_number LIKE ? OR location_json LIKE ?`;
        params.push(s, s);
      }

      const rows = await query(
        `SELECT id, record_type, dcode, bcode, mcode, query_number, bata_number, data_json, location_json, created_at, updated_at 
         FROM banglarbhumi_records ${whereClause} 
         ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
        [...params, lmt, off]
      );

      const countRows = await query(
        `SELECT COUNT(*) as total FROM banglarbhumi_records ${whereClause}`,
        params
      );
      const total = countRows?.[0]?.total || 0;

      const records = (rows || []).map(r => {
        let data = {};
        let location = {};
        try { data = typeof r.data_json === 'string' ? JSON.parse(r.data_json) : r.data_json; } catch (_) { }
        try { location = typeof r.location_json === 'string' ? JSON.parse(r.location_json) : r.location_json; } catch (_) { }

        const cleanPlotNo = r.bata_number ? `${r.query_number}/${r.bata_number}` : r.query_number;
        const totalLandStr = data?.totalLand || (data?.totalAreaAcre ? `${data.totalAreaAcre} একর (${data.totalAreaSatak || (parseFloat(data.totalAreaAcre) * 100).toFixed(2)} শতক)` : '-');
        const ownerSummary = r.record_type === 'plot'
          ? (data?.ownerCount ? `${data.ownerCount} জন অংশীদার` : (data?.owners ? `${data.owners.length} জন অংশীদার` : '-'))
          : (data?.ownerName || '-');

        return {
          id: r.id,
          recordType: r.record_type,
          dcode: r.dcode,
          bcode: r.bcode,
          mcode: r.mcode,
          queryNumber: cleanPlotNo,
          rawQueryNumber: r.query_number,
          rawBataNumber: r.bata_number,
          districtName: location?.districtName || '',
          blockName: location?.blockName || '',
          mouzaName: location?.mouzaName || '',
          jlNo: location?.jlNo || '',
          classification: data?.classification || '-',
          totalLand: totalLandStr,
          creationDate: data?.creationDate || '',
          ownerSummary,
          updatedAt: r.updated_at || r.created_at,
          data,
          location
        };
      });

      return { total, records };
    } catch (err) {
      logger.error(`[Banglarbhumi DB] getSavedHistory error: ${err.message}`);
      return { total: 0, records: [] };
    }
  }

  /**
   * Delete saved land record from Database
   */
  async deleteSavedRecord(id) {
    try {
      const { query } = require('../config/database');
      await query(`DELETE FROM banglarbhumi_records WHERE id = ?`, [id]);
      logger.info(`[Banglarbhumi DB] Deleted saved record #${id}`);
      return true;
    } catch (err) {
      logger.error(`[Banglarbhumi DB] deleteSavedRecord error: ${err.message}`);
      return false;
    }
  }

  /**
   * Fetch Plot/Dag Information with Smart Database Caching
   * If forceLive is false: returns saved record from DB if available.
   * If not found or forceLive is true: fetches from Banglarbhumi portal and updates DB.
   */
  async fetchPlotWithCache(dcode, bcode, mcode, plotNo, bataPlotNo = '', forceLive = false, location = null) {
    let cleanPlot = String(plotNo || '').trim();
    let cleanBata = String(bataPlotNo || '').trim();
    if (cleanPlot.includes('/')) {
      const parts = cleanPlot.split('/');
      cleanPlot = parts[0].trim();
      cleanBata = parts[1].trim();
    }

    // 1. Check DB Cache if not forcing live
    if (!forceLive) {
      try {
        const saved = await this.getSavedRecord('plot', dcode, bcode, mcode, cleanPlot, cleanBata);
        if (saved && saved.data) {
          logger.info(`[Banglarbhumi Cache HIT] Plot ${cleanPlot}${cleanBata ? '/' + cleanBata : ''} for mcode ${mcode}`);
          const plotData = saved.data;
          plotData.isFromCache = true;
          plotData.isLive = false;
          plotData.savedAt = saved.savedAt;
          const resolvedLoc = location || saved.location || this.lastResolvedLocation;
          this.lastQueriedRecord = { type: 'plot', data: plotData, location: resolvedLoc };
          return plotData;
        }
      } catch (dbErr) {
        logger.warn(`[Banglarbhumi Cache Warning]: ${dbErr.message}`);
      }
    }

    // 2. Fetch Live from Banglarbhumi Portal
    logger.info(`[Banglarbhumi LIVE Portal Fetch] Plot ${cleanPlot}${cleanBata ? '/' + cleanBata : ''} (forceLive=${forceLive})`);
    const livePlot = await this.fetchPlot(dcode, bcode, mcode, cleanPlot, cleanBata, forceLive);
    if (!livePlot || !livePlot.success) {
      return livePlot;
    }

    livePlot.isFromCache = false;
    livePlot.isLive = true;
    livePlot.savedAt = new Date();

    const resolvedLoc = location || this.lastResolvedLocation;
    this.lastQueriedRecord = { type: 'plot', data: livePlot, location: resolvedLoc };

    // 3. Persist to DB asynchronously
    this.saveRecord('plot', dcode, bcode, mcode, cleanPlot, cleanBata, livePlot, resolvedLoc).catch(err => {
      logger.warn(`[Banglarbhumi Save DB Error]: ${err.message}`);
    });

    return livePlot;
  }

  /**
   * Fetch Khatian Information with Smart Database Caching
   * If forceLive is false: returns saved record from DB if available.
   * If not found or forceLive is true: fetches from Banglarbhumi portal and updates DB.
   */
  async fetchKhatianWithCache(dcode, bcode, mcode, khatianNo, bataKhatianNo = '', forceLive = false, location = null) {
    let cleanKhatian = String(khatianNo || '').trim();
    let cleanBata = String(bataKhatianNo || '').trim();
    if (cleanKhatian.includes('/')) {
      const parts = cleanKhatian.split('/');
      cleanKhatian = parts[0].trim();
      cleanBata = parts[1].trim();
    }
    const fullKhatianNo = cleanBata ? `${cleanKhatian}/${cleanBata}` : cleanKhatian;

    // 1. Check DB Cache if not forcing live
    if (!forceLive) {
      try {
        const saved = await this.getSavedRecord('khatian', dcode, bcode, mcode, cleanKhatian, cleanBata);
        if (saved && saved.data) {
          logger.info(`[Banglarbhumi Cache HIT] Khatian ${fullKhatianNo} for mcode ${mcode}`);
          const khatianData = saved.data;
          khatianData.isFromCache = true;
          khatianData.isLive = false;
          khatianData.savedAt = saved.savedAt;
          khatianData.khatianNo = fullKhatianNo;
          khatianData.khatianNoOnly = cleanKhatian;
          khatianData.bataNoOnly = cleanBata;
          const resolvedLoc = location || saved.location || this.lastResolvedLocation;
          this.lastQueriedRecord = { type: 'khatian', data: khatianData, location: resolvedLoc };
          return khatianData;
        }
      } catch (dbErr) {
        logger.warn(`[Banglarbhumi Cache Warning]: ${dbErr.message}`);
      }
    }

    // 2. Fetch Live from Banglarbhumi Portal
    logger.info(`[Banglarbhumi LIVE Portal Fetch] Khatian ${fullKhatianNo} (forceLive=${forceLive})`);
    const liveKhatian = await this.fetchKhatian(dcode, bcode, mcode, cleanKhatian, cleanBata, forceLive);
    if (!liveKhatian || !liveKhatian.success) {
      return liveKhatian;
    }

    liveKhatian.isFromCache = false;
    liveKhatian.isLive = true;
    liveKhatian.savedAt = new Date();
    liveKhatian.khatianNo = fullKhatianNo;
    liveKhatian.khatianNoOnly = cleanKhatian;
    liveKhatian.bataNoOnly = cleanBata;

    const resolvedLoc = location || this.lastResolvedLocation;
    this.lastQueriedRecord = { type: 'khatian', data: liveKhatian, location: resolvedLoc };

    // 3. Persist to DB asynchronously
    this.saveRecord('khatian', dcode, bcode, mcode, cleanKhatian, cleanBata, liveKhatian, resolvedLoc).catch(err => {
      logger.warn(`[Banglarbhumi Save DB Error]: ${err.message}`);
    });

    return liveKhatian;
  }

  /**
   * Generate Ground Truth Prompt for Gemini Grounding
   */
  async getBanglarbhumiLivePrompt(queryText) {
    if (!queryText || typeof queryText !== 'string') return null;

    const isForceLive = /\blive\b/i.test(queryText);
    const cleanQuery = queryText.replace(/\blive\b/gi, '').replace(/\s+/g, ' ').trim();
    const parsed = await this.parseQueryLocationAndDetails(cleanQuery);
    if (!parsed || !parsed.loc || !parsed.qNum) return null;

    const loc = parsed.loc;
    if (parsed.isKhatian) {
      const kh = await this.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, parsed.qNum, parsed.bataNum || '', isForceLive, loc);
      if (!kh || !kh.success) return null;
      this.lastQueriedRecord = { type: 'khatian', data: kh, location: loc };

      const timeStr = this.formatBengaliDateTime(kh.savedAt || new Date());
      const sourceNote = kh.isFromCache
        ? `[RECORD SOURCE: Saved in Local Database (Last updated: ${timeStr})]\n`
        : `[RECORD SOURCE: Fresh Real-Time Fetch from WB Govt Portal (${timeStr})]\n`;

      let feed = `[AUTHENTIC VERIFIED BANGLARBHUMI LAND RECORD DATA - WB GOVT RECORD]:\n${sourceNote}`;
      feed += `Type: Khatian Information (খতিয়ানের তথ্য)\n`;
      feed += `District: ${loc.districtName} | Block: ${loc.blockName} | Mouza: ${loc.mouzaName} (JL: ${kh.jlNo || loc.jlNo})\n`;
      feed += `Khatian No: ${kh.khatianNo}\n`;
      feed += `Owner/Rayat Name (রায়তের নাম): ${kh.ownerName}\n`;
      feed += `Father/Husband Name (পিতা/স্বামী): ${kh.fatherOrHusband}\n`;
      feed += `Owner Type: ${kh.ownerType} | Address: ${kh.address}\n`;
      feed += `Total Land in Khatian: ${kh.totalLand}\n`;
      feed += `Total Plots Count: ${kh.plotCount}\n`;
      if (kh.creationDate) {
        feed += `Khatian Creation Date (খতিয়ান তৈরির তারিখ): ${kh.creationDate}\n`;
      }
      if (kh.plots && kh.plots.length > 0) {
        feed += `Plots List under this Khatian:\n`;
        kh.plots.slice(0, 15).forEach((p, i) => {
          feed += `${i + 1}. Plot No: ${p.plotNo} | Class: ${p.classification} | Share: ${p.share} | Area: ${p.shareArea} Acre\n`;
        });
      }
      feed += `STRICT INSTRUCTION: Output ONLY the real data above. DO NOT invent names or plot areas. Reply politely in natural Bengali. Mention whether this is a saved record or live portal record. If user asked for a PDF or printout or slip, inform them warmly that the printable A4 computerized slip is generated and attached to this chat!`;
      return feed;
    } else {
      const pl = await this.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, parsed.qNum, parsed.bataNum || '', isForceLive, loc);
      if (!pl || !pl.success) return null;
      this.lastQueriedRecord = { type: 'plot', data: pl, location: loc };

      const timeStr = this.formatBengaliDateTime(pl.savedAt || new Date());
      const sourceNote = pl.isFromCache
        ? `[RECORD SOURCE: Saved in Local Database (Last updated: ${timeStr})]\n`
        : `[RECORD SOURCE: Fresh Real-Time Fetch from WB Govt Portal (${timeStr})]\n`;

      let feed = `[AUTHENTIC VERIFIED BANGLARBHUMI LAND RECORD DATA - WB GOVT RECORD]:\n${sourceNote}`;
      feed += `Type: Plot/Dag Information (দাগের তথ্য)\n`;
      feed += `District: ${loc.districtName} | Block: ${loc.blockName} | Mouza: ${loc.mouzaName} (JL: ${pl.jlNo || loc.jlNo})\n`;
      feed += `Plot No: ${pl.plotNo}\n`;
      feed += `Land Classification (জমির শ্রেণী): ${pl.classification}\n`;
      feed += `Total Land Area: ${pl.totalAreaAcre} Acre (${pl.totalAreaSatak} Satak / শতক)\n`;
      feed += `Total Co-Sharers (অংশীদার): ${pl.ownerCount} persons\n`;
      if (pl.owners && pl.owners.length > 0) {
        feed += `Co-Sharers List (অংশীদারদের তালিকা ও নিজ অংশ):\n`;
        pl.owners.slice(0, 15).forEach((o, i) => {
          feed += `${i + 1}. ${o.ownerName} (${o.fatherOrHusband}) - Khatian: ${o.khatianNo} | Share: ${o.share} | Share Area: ${o.shareArea} Acre\n`;
        });
      }
      feed += `STRICT INSTRUCTION: Output ONLY the real data above. DO NOT invent co-sharer names or areas. Reply politely in natural Bengali. Mention whether this is a saved record or live portal record. If user asked for a PDF or printout or slip, inform them warmly that the printable A4 computerized slip is generated and attached to this chat!`;
      return feed;
    }
  }

  /**
   * Schedule the next keep-alive heartbeat with random jitter (3.0 minutes ± 15 to 30 seconds)
   * Avoids rigid clockwork traffic patterns that can trigger government WAF bot detection.
   * @param {number} delayMs
   */
  scheduleNextKeepAlive(delayMs = 2000) {
    if (this._keepAliveTimer) {
      clearTimeout(this._keepAliveTimer);
      this._keepAliveTimer = null;
    }

    this._keepAliveTimer = setTimeout(async () => {
      try {
        if (this.isLoggedIn) {
          await this.keepAlive().catch(() => { });
        }
      } catch (_) { }

      // Dynamic Jitter: 3 minutes (180s) ± 15 to 30 seconds (Range: 150s - 210s)
      const baseSec = 180;
      const jitterSign = Math.random() < 0.5 ? -1 : 1;
      const jitterSec = (15 + Math.floor(Math.random() * 16)) * jitterSign; // ±15s to ±30s
      const nextDelayMs = Math.max(60000, (baseSec + jitterSec) * 1000);

      this.scheduleNextKeepAlive(nextDelayMs);
    }, delayMs);
  }

  /**
   * Keep-alive ping to maintain active citizen session
   * Pings Home.action to keep authenticated citizen session active on Tomcat
   * and verifies user identity in the portal HTML.
   */
  async keepAlive() {
    try {
      if (!this.cookies?.JSESSIONID) return false;
      const res = await this.request('Home.action', {
        method: 'GET'
      });
      if (res.statusCode === 200) {
        const body = res.bodyText || '';
        const userMatched = this.username ? (body.includes(`user = '${this.username}'`) || body.includes(this.username)) : false;
        const citizenLoggedIn = userMatched || body.includes("user_type = 'citizen'");

        if (citizenLoggedIn) {
          this.isLoggedIn = true;
          logger.debug(`[Banglarbhumi] Citizen keep-alive heartbeat successful (Home.action 200 OK, User: ${this.username || 'Citizen'})`);
          try {
            if (fs.existsSync(this.authFilePath)) {
              const raw = fs.readFileSync(this.authFilePath, 'utf8');
              const auth = JSON.parse(raw);
              auth.cookies = { ...auth.cookies, ...this.cookies };
              auth.lastActive = new Date().toISOString();
              fs.writeFileSync(this.authFilePath, JSON.stringify(auth, null, 2));
            }
          } catch (_) { }
          return true;
        } else {
          // Home returned 200 OK but citizen is not logged in (guest page)
          this.isLoggedIn = false;
          logger.warn('[Banglarbhumi Keep-alive] Citizen session has expired on government server (Home.action returned guest page).');
          return false;
        }
      }
      return false;
    } catch (e) {
      logger.warn(`[Banglarbhumi Keep-alive Warning]: ${e.message}`);
      return false;
    }
  }

  /**
   * Fetch West Bengal District List
   */
  async getDistricts() {
    if (this.districtsCache) return this.districtsCache;
    try {
      const res = await this.request('distPopulateAction_KUP.action', {
        body: 'ajax=true',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
      });
      const data = JSON.parse(res.bodyText);
      if (data && data.districtList) {
        this.districtsCache = data.districtList;
        return data.districtList;
      }
    } catch (err) {
      logger.error(`[Banglarbhumi] Error fetching districts: ${err.message}`);
    }
    return [];
  }

  /**
   * Ensure Block Code includes update_status (e.g. '16_NEW') required by Struts actions
   */
  async ensureFullBcode(dcode, bcode) {
    if (!bcode) return '';
    const bStr = String(bcode).trim();
    if (bStr.includes('_')) return bStr;
    try {
      const all = this.getAllWbBlocks();
      if (all && all.length > 0) {
        const found = all.find(b => (b.cleanBcode === bStr || b.bcode === bStr) && (!dcode || b.dcode === dcode));
        if (found) return `${bStr}_${found.update_status || 'NEW'}`;
      }
      const blocks = await this.getBlocks(dcode);
      const blk = blocks.find(b => (b.blockKey?.bcode || b.bcode) === bStr);
      const status = blk?.update_status || 'NEW';
      return `${bStr}_${status}`;
    } catch (_) {
      return `${bStr}_NEW`;
    }
  }

  /**
   * Fetch Blocks for a District
   */
  async getBlocks(dcode) {
    if (this.blocksCache.has(dcode)) return this.blocksCache.get(dcode);
    try {
      const res = await this.request('blockPopulate_KUP.action', {
        body: `lstDistrictCode1=${encodeURIComponent(dcode)}&ajax=true`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
      });
      const data = JSON.parse(res.bodyText);
      if (data && data.blockList) {
        this.blocksCache.set(dcode, data.blockList);
        return data.blockList;
      }
    } catch (err) {
      logger.error(`[Banglarbhumi] Error fetching blocks for dist ${dcode}: ${err.message}`);
    }
    return [];
  }

  /**
   * Fetch Mouzas for a District & Block
   */
  async getMouzas(dcode, bcode) {
    const cleanBcode = String(bcode).split('_')[0];
    const cacheKey = `${dcode}_${cleanBcode}`;
    if (this.mouzasCache.has(cacheKey)) return this.mouzasCache.get(cacheKey);

    try {
      const res = await this.request('mouzaPopulation_KUP.action', {
        body: `lstDistrictCode1=${encodeURIComponent(dcode)}&lstBlockCode1=${encodeURIComponent(cleanBcode)}&radioSelectionViewType=1&ajax=true`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
      });
      const data = JSON.parse(res.bodyText);
      if (data && data.mouzaList) {
        this.mouzasCache.set(cacheKey, data.mouzaList);
        return data.mouzaList;
      }
    } catch (err) {
      logger.error(`[Banglarbhumi] Error fetching mouzas for ${cacheKey}: ${err.message}`);
    }
    return [];
  }

  /**
   * Smart resolver for District, Block, and Mouza names across all West Bengal 349 blocks
   */
  async resolveLocation(districtName, blockName, mouzaQuery, options = {}) {
    if (!mouzaQuery) return null;

    let matchedBlock = options.blockObj || null;
    let candidateBlocks = (options.candidates && options.candidates.length > 0) ? options.candidates : (matchedBlock ? [matchedBlock] : []);
    let dcode = options.dcode || matchedBlock?.dcode || null;
    let matchedDistName = districtName || matchedBlock?.districtName || '';

    // If districtName was provided but dcode is not set, resolve dcode from WB_DISTRICT_MAP
    if (!dcode && districtName) {
      const distList = this.getWbDistricts();
      const lowerD = String(districtName).toLowerCase();
      const foundD = distList.find(d => d.name.toLowerCase() === lowerD || d.aliases.some(a => lowerD.includes(a.toLowerCase()) || a.toLowerCase().includes(lowerD)));
      if (foundD && foundD.dcode) {
        dcode = foundD.dcode;
        matchedDistName = foundD.name;
      }
    }

    const allBlocks = this.getAllWbBlocks();
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/gi, '');
    const normBlock = (s) => this.normBlock(s);

    // If block is not yet determined, search master index
    if (!matchedBlock && allBlocks.length > 0 && blockName) {
      const bNorm = normBlock(blockName);
      // If dcode is known, search within that district first
      const pool = dcode ? allBlocks.filter(b => b.dcode === dcode) : allBlocks;
      let bMatches = pool.filter(b => {
        const blkNorm = normBlock(b.eng_bname);
        const blkBase = normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
        return blkNorm === bNorm || blkBase === bNorm || blkNorm.includes(bNorm) || bNorm.includes(blkBase);
      });
      // Fallback to all blocks only if no match found in district pool
      if (bMatches.length === 0 && dcode) {
        bMatches = allBlocks.filter(b => {
          const blkNorm = normBlock(b.eng_bname);
          const blkBase = normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
          return blkNorm === bNorm || blkBase === bNorm || blkNorm.includes(bNorm) || bNorm.includes(blkBase);
        });
      }
      if (bMatches.length > 0) {
        matchedBlock = bMatches[0];
        candidateBlocks = bMatches;
        dcode = matchedBlock.dcode;
        matchedDistName = matchedBlock.districtName;
      } else {
        // Fuzzy search with Fuse.js
        const fuse = this.getBlocksFuzzyIndex();
        if (fuse) {
          const res = fuse.search(blockName);
          if (res && res.length > 0) {
            let best = null;
            if (dcode) {
              best = res.find(r => r.item.dcode === dcode && r.score <= 0.28);
            }
            if (!best && res[0].score <= 0.28) {
              best = res[0];
            }
            if (best && best.item && best.item.block) {
              matchedBlock = best.item.block;
              candidateBlocks = allBlocks.filter(b => b.dcode === matchedBlock.dcode && normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '')) === normBlock(matchedBlock.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, '')));
              dcode = matchedBlock.dcode;
              matchedDistName = matchedBlock.districtName;
              logger.info(`[Banglarbhumi resolveLocation Fuzzy] "${blockName}" matched to: ${matchedBlock.eng_bname} (${dcode}) with score: ${best.score.toFixed(3)}`);
            }
          }
        }
      }
    }

    // Fallback: search via live API getDistricts() if still not found
    if (!matchedBlock || !dcode) {
      const districts = await this.getDistricts();
      if (districts && districts.length > 0) {
        const dNorm = norm(districtName);
        let dist = districts.find(d => norm(d.eng_dname) === dNorm || norm(d.uni_dname) === dNorm);
        if (!dist) dist = districts.find(d => norm(d.eng_dname).includes(dNorm) || dNorm.includes(norm(d.eng_dname)));
        if (!dist && (norm(blockName).includes('pingla') || norm(mouzaQuery).includes('jalchak'))) {
          dist = districts.find(d => d.dcode === '10');
        }
        if (dist) {
          dcode = dist.dcode;
          matchedDistName = dist.eng_dname;
          const blocks = await this.getBlocks(dcode);
          const bNorm = normBlock(blockName);
          matchedBlock = blocks.find(b => normBlock(b.eng_bname) === bNorm || normBlock(b.uni_bname) === bNorm);
          if (!matchedBlock) matchedBlock = blocks.find(b => normBlock(b.eng_bname).includes(bNorm) || bNorm.includes(normBlock(b.eng_bname)));
          if (matchedBlock) candidateBlocks = [matchedBlock];
        }
      }
    }

    if (!matchedBlock || !dcode) return null;

    const numClean = mouzaQuery.trim().replace(/\D/g, '');
    const qNum = numClean ? parseInt(numClean, 10) : null;
    const mNorm = norm(mouzaQuery);

    // If multiple candidate blocks (e.g. CHANCHAL-I vs CHANCHAL-II), check which block has this mouza/JL
    if (candidateBlocks.length > 1 && (qNum !== null || mNorm)) {
      for (const cand of candidateBlocks) {
        const candBcode = cand.cleanBcode || cand.bcode || cand.blockKey?.bcode;
        const mList = await this.getMouzas(dcode, candBcode);
        const hasMouza = mList.some(m => {
          if (qNum !== null) {
            const jlInName = m.mouName && m.mouName.match(/\[\s*0*(\d+)\s*\]/);
            if (jlInName && parseInt(jlInName[1], 10) === qNum) return true;
            if (m.moucode && parseInt(m.moucode, 10) === qNum) return true;
            return false;
          }
          if (mNorm) {
            return norm(m.mouName).includes(mNorm) || (m.eng_mname && norm(m.eng_mname).includes(mNorm));
          }
          return false;
        });
        if (hasMouza) {
          matchedBlock = cand;
          break;
        }
      }
    }

    const bcode = matchedBlock.cleanBcode || matchedBlock.bcode || matchedBlock.blockKey?.bcode;
    const updateStatus = matchedBlock.update_status || 'NEW';
    const fullBcode = `${bcode}_${updateStatus}`;

    // Find Mouza in matched block
    const mouzas = await this.getMouzas(dcode, bcode);
    let matchedMouza = null;

    if (qNum !== null) {
      matchedMouza = mouzas.find(m => {
        const jlInName = m.mouName && m.mouName.match(/\[\s*0*(\d+)\s*\]/);
        if (jlInName && parseInt(jlInName[1], 10) === qNum) return true;
        if (m.moucode && parseInt(m.moucode, 10) === qNum) return true;
        return false;
      });
    } else if (mNorm) {
      const mEnNorm = norm(this.bengaliToEnglish(mouzaQuery));
      matchedMouza = mouzas.find(m => norm(m.eng_mname) === mNorm || norm(m.mouName) === mNorm);
      if (!matchedMouza && mEnNorm) {
        matchedMouza = mouzas.find(m => norm(m.eng_mname) === mEnNorm || norm(m.mouName) === mEnNorm || norm(m.mouName).includes(mEnNorm) || (m.eng_mname && norm(m.eng_mname).includes(mEnNorm)));
      }
      if (!matchedMouza) {
        matchedMouza = mouzas.find(m => norm(m.mouName).includes(mNorm) || (m.eng_mname && norm(m.eng_mname).includes(mNorm)));
      }
    }
    if (!matchedMouza) return null;

    const jlMatch = matchedMouza.mouName && matchedMouza.mouName.match(/\[\s*0*(\d+)\s*\]/);
    const jlNo = jlMatch ? jlMatch[1] : (matchedMouza.jl_no || matchedMouza.jlNo || matchedMouza.moucode || '');

    const resolved = {
      dcode: String(dcode),
      bcode: fullBcode,
      cleanBcode: String(bcode),
      mcode: matchedMouza.moucode,
      jlNo: jlNo,
      districtName: matchedDistName || matchedBlock.districtName || districtName,
      blockName: matchedBlock.eng_bname,
      mouzaName: matchedMouza.mouName
    };
    this.lastResolvedLocation = resolved;
    return resolved;
  }

  /**
   * Clean text helper
   */
  stripTags(html) {
    if (!html) return '';
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  /**
   * Helper to transliterate Bengali text to English characters
   */
  bengaliToEnglish(text) {
    if (!text) return '';
    const map = {
      'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri',
      'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
      'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
      'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
      'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
      'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
      'প': 'p', 'ফ': 'ph', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
      'য': 'y', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh', 'স': 's', 'হ': 'h',
      'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y',
      'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri',
      'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou', '্': '', 'ং': 'ng', 'ঃ': 'h', 'ঁ': ''
    };
    return String(text).split('').map(ch => map[ch] !== undefined ? map[ch] : ch).join('');
  }

  /**
   * Strictly sanitize text to alphanumeric ASCII and spaces for Banglarbhumi portal
   */
  sanitizeBanglarbhumiText(str, fallback = 'Local') {
    if (!str) return fallback;
    let s = String(str).replace(/\[\s*\d+\s*\]/g, ' '); // Strip bracketed JL/mouza numbers e.g. "[ 014 ]"
    s = this.bengaliToEnglish(s);
    s = s.replace(/[^a-zA-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    return s || fallback;
  }

  /**
   * Fetch Khatian Information (খতিয়ানের তথ্য)
   */
  async fetchKhatian(dcode, bcode, mcode, khatianNo, bataKhatianNo = '', forceLive = false) {
    let cleanKhatian = String(khatianNo || '').trim();
    let cleanBata = String(bataKhatianNo || '').trim();
    if (cleanKhatian.includes('/')) {
      const parts = cleanKhatian.split('/');
      cleanKhatian = parts[0].trim();
      cleanBata = parts[1].trim();
    }
    const fullKhatianNo = cleanBata ? `${cleanKhatian}/${cleanBata}` : cleanKhatian;

    const fullBcode = await this.ensureFullBcode(dcode, bcode);
    const cacheKey = `kh_${dcode}_${fullBcode}_${mcode}_${cleanKhatian}_${cleanBata}`;
    if (!forceLive) {
      const cached = this.queryCache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
        return cached.data;
      }
    }

    try {
      const postParams = new URLSearchParams({
        lstDistrictCode1: String(dcode),
        lstBlockCode1: fullBcode,
        lstMouzaList: String(mcode),
        txtKhatian1: cleanKhatian,
        txtKhatian2: cleanBata,
        radioKhatianDtlType: '0', // Normal Khatian
        yourLang: 'bn_in',
        ajax: 'true'
      }).toString();

      const res = await this.request('khDetailsAction_LandInfo.action', {
        body: postParams,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
      });

      if (res.statusCode === 302 || !res.bodyText || res.bodyText.trim() === '' || res.headers.location?.includes('/Home')) {
        this.isLoggedIn = false;
        logger.warn('[Banglarbhumi] Citizen session expired during Khatian fetch.');
        return {
          success: false,
          sessionExpired: true,
          message: 'বাংলার ভূমি সেশন এক্সপায়ার হয়ে গেছে। নতুন OTP পাঠানো হয়েছে, দয়া করে OTP দিন (bb otp <OTP>)।'
        };
      }

      const data = JSON.parse(res.bodyText);
      const html = data.msgShow || '';

      if (!html || html.includes('Record Not Found') || html.includes('not Allowed')) {
        return {
          success: false,
          message: html.includes('not Allowed') ? '১ নং খাস খতিয়ান অনুসন্ধান অনুমোদিত নয়।' : 'কোনো তথ্য পাওয়া যায়নি (Record Not Found)।'
        };
      }

      // Parse Khatian HTML
      const khatianData = this.parseKhatianHtml(html, fullKhatianNo, cleanBata);
      khatianData.khatianNo = fullKhatianNo;
      khatianData.khatianNoOnly = cleanKhatian;
      khatianData.bataNoOnly = cleanBata;
      this.queryCache.set(cacheKey, { data: khatianData, timestamp: Date.now() });
      if (khatianData.success) {
        this.lastQueriedRecord = { type: 'khatian', data: khatianData, location: this.lastResolvedLocation };
      }
      return khatianData;
    } catch (err) {
      logger.error(`[Banglarbhumi] Khatian fetch error: ${err.message}`);
      return { success: false, message: `সার্ভার এরর: ${err.message}` };
    }
  }

  /**
   * Parse HTML of Khatian Result
   */
  parseKhatianHtml(html, requestedKhatian, bataKhatianNo = '') {
    try {
      const jlMatch = html.match(/জে\.এল\s*নং[\s\S]*?([0-9]+)/i);
      const thanaMatch = html.match(/থানা[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>/i);
      const khatianMatch = html.match(/খতিয়ান\s*নং[\s\S]*?<th[^>]*>[\s\S]*?<font[^>]*>\s*([0-9]+)\s*<\/font>/i);
      const nameMatch = html.match(/(?:দখলকারের|রায়তের|রায়তের)\s*নাম[\s\S]*?<\/td>[\s\S]*?<td[^>]*>[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>/i);
      const fatherMatch = html.match(/(?:পিতা\/স্বামী|পিতা|স্বামী)[\s\S]*?<\/td>[\s\S]*?<td[^>]*>[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>/i);
      const typeMatch = html.match(/(?:রায়তের|রায়তের)\s*ধরণ[\s\S]*?<\/td>[\s\S]*?<td[^>]*>[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>/i);
      const addrMatch = html.match(/ঠিকানা[\s\S]*?<\/td>[\s\S]*?<td[^>]*>[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>/i);
      const landMatch = html.match(/(?:জমির\s*পরিমাণ|মোট\s*জমি)[\s\S]*?<\/td>[\s\S]*?<td[^>]*>[\s\S]*?([0-9.]+\s*[^<]*)/i);
      const plotCountMatch = html.match(/দাগের\s*সংখ্যা[\s\S]*?<\/td>[\s\S]*?<td[^>]*>[\s\S]*?([0-9]+)/i);

      // খতিয়ান তৈরীর তারিখ / প্রস্তুতের তারিখ (Creation / Finalization Date)
      let creationDate = '';
      const dateCellMatch = html.match(/(?:খতিয়ান|খতিয়ান)?\s*(?:তৈরীর|তৈরির|প্রস্তুতের)?\s*তারিখ[\s\S]*?<\/(?:td|th)>[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>/i);
      if (dateCellMatch) {
        const rawVal = dateCellMatch[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').trim();
        const dateOnly = rawVal.replace(/^[^0-9\u09E6-\u09EF]+/, '').replace(/[^0-9\u09E6-\u09EF\/\-\.]/g, '').trim();
        if (dateOnly && dateOnly.length >= 6) {
          creationDate = dateOnly;
        }
      }
      if (!creationDate) {
        const inlineMatch = html.match(/(?:খতিয়ান|খতিয়ান)?\s*(?:তৈরীর|তৈরির|প্রস্তুতের)?\s*তারিখ[\s\S]*?[:=-]?\s*([0-9\u09E6-\u09EF][0-9\u09E6-\u09EF\/\-\.]*)/i);
        if (inlineMatch) {
          const rawInline = inlineMatch[1].replace(/[^0-9\u09E6-\u09EF\/\-\.]/g, '').trim();
          if (rawInline.length >= 6) {
            creationDate = rawInline;
          }
        }
      }

      // Parse Plots Table
      const plots = [];
      const tbodies = html.split(/<tbody/i).slice(1);
      if (tbodies.length > 0) {
        const rows = tbodies[0].split(/<tr/i);
        for (const r of rows) {
          const cells = [];
          const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
          let c;
          while ((c = cellRegex.exec(r)) !== null) {
            cells.push(this.stripTags(c[1]));
          }
          if (cells.length >= 4 && /^\d+/.test(cells[0])) {
            plots.push({
              plotNo: cells[0],
              classification: cells[1] || 'অজ্ঞাত',
              share: cells[2] || '0',
              shareArea: cells[3] || '0.00',
              possessor: cells[4] || 'Nil',
              remarks: cells[5] ? cells[5].replace(/--\s*Remarks/i, '').trim() : 'Nil'
            });
          }
        }
      }

      if (!nameMatch && plots.length === 0 && !landMatch) {
        return {
          success: false,
          message: 'খতিয়ানের কোনো তথ্য পাওয়া যায়নি (Record Not Found)।'
        };
      }

      let displayKhatian = (requestedKhatian && String(requestedKhatian).includes('/'))
        ? String(requestedKhatian).trim()
        : (khatianMatch ? khatianMatch[1] : requestedKhatian);
      if (bataKhatianNo && !String(displayKhatian).includes('/')) {
        displayKhatian = `${displayKhatian}/${bataKhatianNo}`;
      }

      return {
        success: true,
        type: 'khatian',
        jlNo: jlMatch ? jlMatch[1] : '',
        thana: thanaMatch ? thanaMatch[1].trim() : '',
        khatianNo: displayKhatian,
        ownerName: nameMatch ? nameMatch[1].replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, ' ').replace(/\s+/g, ' ').trim() : '',
        fatherOrHusband: fatherMatch ? fatherMatch[1].trim() : '',
        ownerType: typeMatch ? typeMatch[1].trim() : '',
        address: addrMatch ? addrMatch[1].trim() : '',
        totalLand: landMatch ? landMatch[1].trim() : '',
        plotCount: plotCountMatch ? plotCountMatch[1].trim() : plots.length,
        creationDate: creationDate || '',
        plots: plots
      };
    } catch (e) {
      logger.error(`[Banglarbhumi] Parse Khatian error: ${e.message}`);
      return { success: false, message: 'HTML পার্সিং ব্যর্থ হয়েছে।' };
    }
  }

  /**
   * Fetch Plot/Dag Information (দাগের তথ্য)
   */
  async fetchPlot(dcode, bcode, mcode, plotNo, bataPlotNo = '', forceLive = false) {
    let cleanPlot = String(plotNo || '').trim();
    let cleanBata = String(bataPlotNo || '').trim();
    if (cleanPlot.includes('/')) {
      const parts = cleanPlot.split('/');
      cleanPlot = parts[0].trim();
      cleanBata = parts[1].trim();
    }
    const fullBcode = await this.ensureFullBcode(dcode, bcode);
    const cacheKey = `plot_${dcode}_${fullBcode}_${mcode}_${cleanPlot}_${cleanBata}`;
    if (!forceLive) {
      const cached = this.queryCache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
        return cached.data;
      }
    }

    try {
      const postParams = new URLSearchParams({
        lstDistrictCode1: String(dcode),
        lstBlockCode1: fullBcode,
        lstMouzaList: String(mcode),
        txtPlotNo: cleanPlot,
        txtBataPlotNo: cleanBata,
        radioKhatianDtlType: '0',
        yourLang: 'bn_in',
        ajax: 'true'
      }).toString();

      const res = await this.request('plotDetailsAction_LandInfo.action', {
        body: postParams,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
      });

      if (res.statusCode === 302 || !res.bodyText || res.bodyText.trim() === '' || res.headers.location?.includes('/Home')) {
        this.isLoggedIn = false;
        logger.warn('[Banglarbhumi] Citizen session expired during Plot fetch.');
        return {
          success: false,
          sessionExpired: true,
          message: 'বাংলার ভূমি সেশন এক্সপায়ার হয়ে গেছে। নতুন OTP পাঠানো হয়েছে, দয়া করে OTP দিন (bb otp <OTP>)।'
        };
      }

      const data = JSON.parse(res.bodyText);
      const html = data.msgShow || '';

      if (!html || html.includes('Record Not Found') || data.datacheck === 'N') {
        return {
          success: false,
          message: 'দাগের কোনো তথ্য পাওয়া যায়নি (Record Not Found)।'
        };
      }

      // Parse Plot HTML
      const fullPlotNo = cleanBata ? `${cleanPlot}/${cleanBata}` : cleanPlot;
      const plotData = this.parsePlotHtml(html, fullPlotNo);
      plotData.dcode = dcode;
      plotData.bcode = bcode;
      plotData.mcode = mcode;
      plotData.plotNoOnly = cleanPlot;
      plotData.bataNoOnly = cleanBata;
      plotData.mapFlag = data.mapFlag || 'N';

      // Auto-fetch Cadastral Map features (with parent plot fallback for bata plots without independent maps)
      try {
        const mapResult = await this.fetchPlotMap(dcode, bcode, mcode, cleanPlot, cleanBata, data.mapFlag);
        if (mapResult && mapResult.features && mapResult.features.length > 0) {
          plotData.mapFeatures = mapResult.features;
          plotData.mapTargetPlot = mapResult.mappedPtsr;
          plotData.isParentMapFallback = Boolean(mapResult.isParentFallback);
          logger.info(`[Banglarbhumi] Successfully fetched ${mapResult.features.length} cadastral map features for plot ${fullPlotNo} (target: ${mapResult.mappedPtsr}, fallback: ${plotData.isParentMapFallback})`);
        }
      } catch (mapErr) {
        logger.warn(`[Banglarbhumi] Cadastral map fetch failed for plot ${fullPlotNo}: ${mapErr.message}`);
      }

      this.queryCache.set(cacheKey, { data: plotData, timestamp: Date.now() });
      if (plotData.success) {
        this.lastQueriedRecord = { type: 'plot', data: plotData, location: this.lastResolvedLocation };
      }
      return plotData;
    } catch (err) {
      logger.error(`[Banglarbhumi] Plot fetch error: ${err.message}`);
      return { success: false, message: `সার্ভার এরর: ${err.message}` };
    }
  }

  /**
   * Parse HTML of Plot Result
   */
  parsePlotHtml(html, requestedPlot) {
    try {
      const jlMatch = html.match(/জে\.এল\s*নং<\/font><\/b>\s*([0-9]+)/i);
      const thanaMatch = html.match(/থানা<\/font><\/b><font[^>]*>\s*([^<]+)<\/font>/i);

      // Plot header table
      let classification = '';
      let totalArea = '';
      const plotRowMatch = html.match(/<tr[^>]*align="center"[^>]*>[\s\S]*?<td>\s*([0-9\\\/]+)\s*<\/td>[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>[\s\S]*?<\/td>[\s\S]*?<td>\s*([0-9.]+)\s*<\/td>/i) ||
        html.match(/<tr[^>]*align="center"[^>]*>[\s\S]*?<td>([\s\S]*?)<\/td>[\s\S]*?<font[^>]*>\s*([^<]+)\s*<\/font>[\s\S]*?<\/td>[\s\S]*?<td>\s*([0-9.]+)\s*<\/td>/i);
      if (plotRowMatch) {
        classification = plotRowMatch[2].trim();
        totalArea = plotRowMatch[3].trim();
      }

      // Parse Co-sharers (রায়তদের তালিকা)
      const owners = [];
      const tbodies = html.split(/<tbody/i).slice(1);
      if (tbodies.length > 0) {
        const rows = tbodies[0].split(/<tr/i);
        for (const r of rows) {
          const cells = [];
          const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
          let c;
          while ((c = cellRegex.exec(r)) !== null) {
            cells.push(this.stripTags(c[1]));
          }
          if (cells.length >= 4 && /^\d+(\/\d+)?$/.test(cells[0]) && cells[3] !== 'Click Here') {
            const rawOwner = cells[1] || '';
            const cleanOwner = rawOwner.replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, ' ').replace(/\s+/g, ' ').trim();
            const possessorVal = cells[5] ? this.stripTags(cells[5]).trim() : 'Nil';
            owners.push({
              khatianNo: cells[0],
              ownerName: cleanOwner || rawOwner,
              fatherOrHusband: cells[2] || '',
              share: cells[3] || '0',
              shareArea: cells[4] ? cells[4].split(' ')[0] : '0.00',
              possessor: possessorVal,
              remarks: cells[6] ? cells[6].replace(/--\s*Remarks/i, '').trim() : 'Nil'
            });
          }
        }
      }

      if (owners.length === 0 && !classification && !totalArea) {
        return {
          success: false,
          message: 'দাগের কোনো তথ্য পাওয়া যায়নি (Record Not Found)।'
        };
      }

      return {
        success: true,
        type: 'plot',
        jlNo: jlMatch ? jlMatch[1] : '',
        thana: thanaMatch ? thanaMatch[1].trim() : '',
        plotNo: requestedPlot,
        classification: classification || 'অজ্ঞাত',
        totalAreaAcre: totalArea,
        totalAreaSatak: totalArea ? (parseFloat(totalArea) * 100).toFixed(2) : '',
        ownerCount: owners.length,
        owners: owners
      };
    } catch (e) {
      logger.error(`[Banglarbhumi] Parse Plot error: ${e.message}`);
      return { success: false, message: 'HTML পার্সিং ব্যর্থ হয়েছে।' };
    }
  }

  /**
   * Format Khatian details into WhatsApp-friendly Bengali response
   */
  formatKhatianMessage(data, locationInfo = {}) {
    if (!data || !data.success) {
      return data?.message || 'খতিয়ানের তথ্য পাওয়া যায়নি।';
    }

    const timeStr = this.formatBengaliDateTime(data.savedAt || new Date());
    let badgeText = data.isFromCache
      ? `💾 *সংরক্ষিত রেকর্ড* • শেষ আপডেট: *${timeStr}*\n_(লাইভ দেখতে শেষে live লিখুন)_`
      : `🔴 *লাইভ রেকর্ড* • সংগ্রহ: *${timeStr}*`;

    let msg = `📋 *বাংলার ভূমি - খতিয়ানের তথ্য (ROR Details)*\n`;
    msg += `${badgeText}\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    if (locationInfo.mouzaName) msg += `📍 *মৌজা*: ${locationInfo.mouzaName} (জে.এল. নং ${data.jlNo || ''})\n`;
    if (locationInfo.blockName) msg += `🏛️ *থানা/ব্লক*: ${data.thana || locationInfo.blockName}\n`;
    msg += `📜 *খতিয়ান নম্বর*: ${data.khatianNo}\n`;
    const cleanKhOwner = (data.ownerName || '-').replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, ' ').replace(/\s+/g, ' ').trim() || '-';
    msg += `👤 *দখলকার/রায়তের নাম*: ${cleanKhOwner}\n`;
    if (data.fatherOrHusband) msg += `👨‍👦 *পিতা/স্বামী*: ${data.fatherOrHusband}\n`;
    if (data.ownerType) msg += `🏷️ *রায়তের ধরণ*: ${data.ownerType}\n`;
    if (data.address) msg += `🏠 *ঠিকানা*: ${data.address}\n`;
    msg += `📐 *খতিয়ানের মোট জমি*: ${data.totalLand}\n`;
    msg += `🔢 *মোট দাগের সংখ্যা*: ${data.plotCount}\n`;
    if (data.creationDate && data.creationDate !== '-' && data.creationDate.trim() !== '') {
      msg += `🗓️ *খতিয়ান তৈরির তারিখ*: ${data.creationDate}\n`;
    }
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;

    if (data.plots && data.plots.length > 0) {
      msg += `🌾 *দাগ ও অংশের বিবরণ (${data.plots.length}টি দাগ)*:\n`;
      data.plots.slice(0, 15).forEach((p, idx) => {
        const areaSatak = (parseFloat(p.shareArea) * 100).toFixed(2);
        msg += `${idx + 1}. *দাগ নং ${p.plotNo}* (${p.classification}) - অংশ: ${p.share} (${areaSatak} শতক)\n`;
      });
      if (data.plots.length > 15) {
        msg += `... এবং আরও ${data.plots.length - 15}টি দাগ রয়েছে।\n`;
      }
      msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    }

    msg += `🌐 *উৎস*: ডিরেক্টরেট অব ল্যান্ড রেকর্ডস অ্যান্ড সার্ভেস, পশ্চিমবঙ্গ সরকার`;
    return msg;
  }

  /**
   * Format Plot details into WhatsApp-friendly Bengali response
   */
  formatPlotMessage(data, locationInfo = {}) {
    if (!data || !data.success) {
      return data?.message || 'দাগের তথ্য পাওয়া যায়নি।';
    }

    const timeStr = this.formatBengaliDateTime(data.savedAt || new Date());
    let badgeText = data.isFromCache
      ? `💾 *সংরক্ষিত রেকর্ড* • শেষ আপডেট: *${timeStr}*\n_(লাইভ দেখতে শেষে live লিখুন)_`
      : `🔴 *লাইভ রেকর্ড* • সংগ্রহ: *${timeStr}*`;

    let msg = `📋 *বাংলার ভূমি - দাগের তথ্য (Plot/Dag Details)*\n`;
    msg += `${badgeText}\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    if (locationInfo.mouzaName) msg += `📍 *মৌজা*: ${locationInfo.mouzaName} (জে.এল. নং ${data.jlNo || ''})\n`;
    if (locationInfo.blockName) msg += `🏛️ *থানা/ব্লক*: ${data.thana || locationInfo.blockName}\n`;
    msg += `🏷️ *দাগ নম্বর*: ${data.plotNo}\n`;
    msg += `🌾 *জমির শ্রেণী*: ${data.classification}\n`;
    msg += `📐 *দাগের মোট পরিমাণ*: ${data.totalAreaAcre} একর (${data.totalAreaSatak} শতক)\n`;
    msg += `👥 *মোট অংশীদার/রায়ত*: ${data.ownerCount} জন\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;

    if (data.owners && data.owners.length > 0) {
      msg += `👥 *অংশীদারদের তালিকা ও নিজ অংশ*:\n`;
      data.owners.slice(0, 12).forEach((o, idx) => {
        const satak = (parseFloat(o.shareArea) * 100).toFixed(2);
        const fatherStr = o.fatherOrHusband ? ` (${o.fatherOrHusband})` : '';
        const borgaStr = (o.possessor && o.possessor !== 'Nil' && o.possessor !== '-') ? ` [দখলদার: ${o.possessor}]` : '';
        const cleanO = (o.ownerName || '-').replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, ' ').replace(/\s+/g, ' ').trim() || '-';
        msg += `${idx + 1}. *${cleanO}*${fatherStr} - খতিয়ান: ${o.khatianNo} | অংশ: ${o.share} (${satak} শতক)${borgaStr}\n`;
      });
      if (data.owners.length > 12) {
        msg += `... এবং আরও ${data.owners.length - 12} জন অংশীদার রয়েছে।\n`;
      }
      msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    }

    msg += `🌐 *উৎস*: ডিরেক্টরেট অব ল্যান্ড রেকর্ডস অ্যান্ড সার্ভেস, পশ্চিমবঙ্গ সরকার`;
    return msg;
  }

  /**
   * Check if user message requests a PDF or printout
   */
  isPdfRequested(text) {
    if (!text || typeof text !== 'string') return false;
    return /(?:pdf|print|printout|slip|parcha|পর্চা|রসিদ|রিসিট|স্লিপ|পিডিএফ|প্রিন্ট|কাগজ)/i.test(text);
  }

  /**
   * Get official Banglarbhumi header banner base64 data
   */
  getLogoBase64() {
    if (this._logoBase64Cache) return this._logoBase64Cache;
    const path = require('path');
    const fs = require('fs');
    const possiblePaths = [
      path.join(__dirname, '../public/assets/images/banglarbhumi_logo.png'),
      '/www/wwwroot/wa-main/public/assets/images/banglarbhumi_logo.png',
      '/tmp/bl.png'
    ];
    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        try {
          this._logoBase64Cache = fs.readFileSync(p).toString('base64');
          return this._logoBase64Cache;
        } catch (_) { }
      }
    }
    return '';
  }

  /**
   * Parse WKT geometry string into an array of polygon rings [ [x, y], ... ]
   */
  parseWktRings(wkt) {
    if (!wkt) return [];
    const rings = [];
    const ringRegex = /\(([0-9\.,\s]+)\)/g;
    let ringMatch;
    while ((ringMatch = ringRegex.exec(wkt)) !== null) {
      const rawCoords = ringMatch[1].trim();
      const coordPairs = rawCoords.split(',').map(s => s.trim()).filter(Boolean);
      const ring = [];
      for (const pair of coordPairs) {
        const parts = pair.split(/\s+/);
        if (parts.length >= 2) {
          ring.push([parseFloat(parts[0]), parseFloat(parts[1])]);
        }
      }
      if (ring.length >= 3) {
        rings.push(ring);
      }
    }
    return rings;
  }

  /**
   * Calculate polygon centroid for optimal label positioning
   */
  calculatePolygonCentroid(ring) {
    if (!ring || ring.length < 3) return [0, 0];
    let area = 0, cx = 0, cy = 0;
    const n = ring.length;
    for (let i = 0; i < n - 1; i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[i + 1][0], yj = ring[i + 1][1];
      const cross = (xi * yj - xj * yi);
      area += cross;
      cx += (xi + xj) * cross;
      cy += (yi + yj) * cross;
    }
    area = area / 2;
    if (Math.abs(area) < 1e-6) {
      let sx = 0, sy = 0;
      ring.forEach(p => { sx += p[0]; sy += p[1]; });
      return [sx / n, sy / n];
    }
    return [cx / (6 * area), cy / (6 * area)];
  }

  /**
   * Generate Cadastral GIS Vector SVG Map for Plot and adjoining survey plots
   */
  generateCadastralMapSvg(features, targetPtsr, width = 500, height = 300, isParentFallback = false) {
    if (!features || !features.length) return '';

    const parsed = [];
    let targetFeature = null;

    features.forEach(f => {
      const rings = this.parseWktRings(f.polygon);
      if (!rings.length) return;
      const isTarget = String(f.plotno).trim() === String(targetPtsr).trim() ||
        String(f.rend_plotno).trim() === String(targetPtsr).trim();

      const centroid = this.calculatePolygonCentroid(rings[0]);

      let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity;
      rings[0].forEach(([x, y]) => {
        if (x < fMinX) fMinX = x;
        if (x > fMaxX) fMaxX = x;
        if (y < fMinY) fMinY = y;
        if (y > fMaxY) fMaxY = y;
      });

      const item = {
        plotno: f.plotno,
        rend_plotno: f.rend_plotno || f.plotno,
        rings,
        centroid,
        bounds: { minX: fMinX, maxX: fMaxX, minY: fMinY, maxY: fMaxY },
        isTarget
      };
      parsed.push(item);
      if (isTarget) targetFeature = item;
    });

    if (!targetFeature) {
      return '';
    }

    const centerX = targetFeature ? targetFeature.centroid[0] : 0;
    const centerY = targetFeature ? targetFeature.centroid[1] : 0;

    const tW = targetFeature ? (targetFeature.bounds.maxX - targetFeature.bounds.minX) : 20;
    const tH = targetFeature ? (targetFeature.bounds.maxY - targetFeature.bounds.minY) : 20;

    const viewSpanX = Math.max(tW * 3.4, 28);
    const viewSpanY = Math.max(tH * 3.4, 30);

    const scaleX = width / viewSpanX;
    const scaleY = height / viewSpanY;
    const scale = Math.min(scaleX, scaleY);

    function toScreen(x, y) {
      const sx = (width / 2) + (x - centerX) * scale;
      const sy = (height / 2) - (y - centerY) * scale;
      return [sx.toFixed(1), sy.toFixed(1)];
    }

    let pathsSvg = '';
    let labelsSvg = '';

    parsed.filter(p => !p.isTarget).forEach(p => {
      let d = '';
      p.rings.forEach(ring => {
        ring.forEach((pt, i) => {
          const [sx, sy] = toScreen(pt[0], pt[1]);
          d += (i === 0 ? `M ${sx} ${sy}` : ` L ${sx} ${sy}`);
        });
        d += ' Z ';
      });
      pathsSvg += `    <path d="${d}" fill="#ffffff" fill-opacity="0.95" stroke="#1e293b" stroke-width="1.3" stroke-linejoin="round" />\n`;

      const [lx, ly] = toScreen(p.centroid[0], p.centroid[1]);
      if (lx >= 10 && lx <= width - 10 && ly >= 10 && ly <= height - 10) {
        labelsSvg += `    <text x="${lx}" y="${ly}" font-family="'Noto Sans Bengali', 'Segoe UI', Roboto, sans-serif" font-size="12px" font-weight="700" fill="#dc2626" text-anchor="middle" dominant-baseline="central">${p.rend_plotno}</text>\n`;
      }
    });

    if (targetFeature) {
      let d = '';
      targetFeature.rings.forEach(ring => {
        ring.forEach((pt, i) => {
          const [sx, sy] = toScreen(pt[0], pt[1]);
          d += (i === 0 ? `M ${sx} ${sy}` : ` L ${sx} ${sy}`);
        });
        d += ' Z ';
      });
      // Banglarbhumi official beige polygon #D8CA99
      pathsSvg += `    <path d="${d}" fill="#D8CA99" fill-opacity="0.9" stroke="#0f172a" stroke-width="2.2" stroke-linejoin="round" />\n`;

      const [lx, ly] = toScreen(targetFeature.centroid[0], targetFeature.centroid[1]);
      labelsSvg += `    <text x="${lx}" y="${ly}" font-family="'Noto Sans Bengali', 'Segoe UI', Roboto, sans-serif" font-size="15px" font-weight="900" fill="#dc2626" text-anchor="middle" dominant-baseline="central">${targetFeature.rend_plotno}</text>\n`;
    }

    const badgeWidth = isParentFallback ? 140 : 115;
    const badgeLabel = isParentFallback ? `চিহ্নিত মূল দাগ (${targetPtsr})` : `চিহ্নিত দাগ (${targetPtsr})`;

    return `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" style="background:#ffffff; display:inline-block; vertical-align:middle;">
  <defs>
    <clipPath id="mapClip">
      <rect x="0" y="0" width="${width}" height="${height}" />
    </clipPath>
  </defs>

  <g clip-path="url(#mapClip)">
${pathsSvg}
${labelsSvg}
  </g>

  <!-- Compass / North Arrow -->
  <g transform="translate(${width - 32}, 30)">
    <circle cx="0" cy="0" r="14" fill="#ffffff" fill-opacity="0.9" stroke="#cbd5e1" stroke-width="1" />
    <polygon points="0,-10 4,1 0,-1" fill="#dc2626" />
    <polygon points="0,-1 4,1 0,10" fill="#64748b" />
    <polygon points="0,-10 -4,1 0,-1" fill="#b91c1c" />
    <polygon points="0,-1 -4,1 0,10" fill="#94a3b8" />
    <text x="0" y="-13" font-family="sans-serif" font-size="9px" font-weight="900" fill="#dc2626" text-anchor="middle">N</text>
  </g>

  <!-- Legend Badge -->
  <g transform="translate(10, 10)">
    <rect width="${badgeWidth}" height="20" rx="3" fill="#ffffff" fill-opacity="0.95" stroke="#cbd5e1" stroke-width="1" />
    <rect x="5" y="4" width="12" height="12" rx="2" fill="#D8CA99" stroke="#0f172a" stroke-width="1.2" />
    <text x="22" y="12" font-family="'Segoe UI', Roboto, sans-serif" font-size="9px" font-weight="700" fill="#1e293b" dominant-baseline="central">${badgeLabel}</text>
  </g>
</svg>`;
  }

  /**
   * Fetch Cadastral GIS Map features for Plot from Banglarbhumi
   * Auto-falls back to parent plot if a bata plot has no independent map
   */
  async fetchPlotMap(dcode, bcode, mcode, plotNo, bataNo = '', mapFlag = 'Y') {
    const cleanPlot = String(plotNo || '').trim();
    const cleanBata = String(bataNo || '').trim();
    const numericBlock = String(bcode).replace(/[^0-9]/g, '');
    const idn = `${String(dcode).padStart(2, '0')}${numericBlock.padStart(2, '0')}${String(mcode).padStart(3, '0')}`;

    const tryFetch = async (ptsr) => {
      if (!ptsr) return null;
      try {
        await this.request('mapCountInsert.action', {
          method: 'POST',
          body: `lstDistrictCode1=${dcode}&ajax=true`,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
        }).catch(() => { });

        await this.request(`plotMapShowAction.action?idn=${idn}&ptsr=${ptsr}`).catch(() => { });

        const res = await this.request(`populatePlotMapInWebSide?idn=${idn}&ptsr=${ptsr}`, {
          method: 'POST'
        });

        if (res.statusCode === 200 && res.bodyText) {
          const json = JSON.parse(res.bodyText);
          if (json && json.features && json.features.length > 0) {
            const pStr = String(ptsr).trim();
            const hasExactPlot = json.features.some(f =>
              String(f.plotno).trim() === pStr ||
              String(f.rend_plotno).trim() === pStr
            );
            if (hasExactPlot) {
              return json.features;
            }
          }
        }
      } catch (err) {
        logger.warn(`[Banglarbhumi] populatePlotMapInWebSide failed for ptsr=${ptsr}: ${err.message}`);
      }
      return null;
    };

    // If it is a bata plot (e.g. 74/596), only look for the bata plot itself - DO NOT fallback to parent plot
    if (cleanBata) {
      const bataFeatures = await tryFetch(cleanBata);
      if (bataFeatures && bataFeatures.length > 0) {
        return { features: bataFeatures, mappedPtsr: cleanBata, isParentFallback: false };
      }
      logger.info(`[Banglarbhumi] No independent map for bata plot ${cleanPlot}/${cleanBata}. Skipping map.`);
      return null;
    }

    // For normal standalone plot (e.g. 74)
    if (cleanPlot) {
      const parentFeatures = await tryFetch(cleanPlot);
      if (parentFeatures && parentFeatures.length > 0) {
        return { features: parentFeatures, mappedPtsr: cleanPlot, isParentFallback: false };
      }
    }

    return null;
  }

  /**
   * Generate Printable A4 PDF for Banglarbhumi Plot (দাগের তথ্য)
   * @param {object} plotData
   * @param {object} location
   * @returns {string|null} path to generated PDF
   */
  generatePlotPdf(plotData, location = {}) {
    if (!plotData || !plotData.plotNo) return null;
    const path = require('path');
    const { execSync } = require('child_process');

    const {
      plotNo,
      classification,
      totalAreaAcre,
      totalAreaSatak,
      coSharers = [],
      owners = [],
      mapFeatures = [],
      mapTargetPlot = '',
      isParentMapFallback = false
    } = plotData;

    const list = (coSharers && coSharers.length > 0) ? coSharers : (owners || []);
    const { districtName = '', blockName = '', mouzaName = '', jlNo = '' } = location;

    const tmpDir = process.env.TEMP_DIR || '/tmp';
    const cleanPlotFile = String(plotNo).replace(/[\/\\]/g, '_');
    const outPdf = path.join(tmpDir, `Banglarbhumi_Dag_${cleanPlotFile}.pdf`);
    const outHtml = path.join(tmpDir, `Banglarbhumi_Dag_${cleanPlotFile}.html`);

    const displaySatak = totalAreaSatak || (parseFloat(totalAreaAcre || 0) * 100).toFixed(2);
    const logoB64 = this.getLogoBase64();

    // Map SVG generation if cadastral map features exist
    let mapSvg = '';
    let mapTitleText = `• দাগের নকশা (Cadastral Plot Map — দাগ নং ${plotNo}):`;
    let fallbackNotice = '';

    if (mapFeatures && mapFeatures.length > 0) {
      const targetPtsr = mapTargetPlot || plotData.bataNoOnly || (String(plotNo).includes('/') ? String(plotNo).split('/')[1].trim() : String(plotNo).trim());
      mapTitleText = `• দাগের ডিজিটাল ক্যাডাস্ট্রাল নকশা (দাগ নং ${plotNo}):`;
      fallbackNotice = '';
      mapSvg = this.generateCadastralMapSvg(mapFeatures, targetPtsr, 520, 280, false);
    }

    const totalShareSum = list.reduce((acc, c) => acc + (parseFloat(c.share) || 0), 0);

    const renderRow = (c, i) => {
      const rawOwner = c.name || c.ownerName || '-';
      const ownerName = rawOwner.replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, ' ').replace(/\s+/g, ' ').trim() || '-';
      const guardian = c.guardian || c.fatherOrHusband || '-';
      const khNo = c.khatianNo || '-';
      const share = c.share || '-';
      const areaAcre = c.areaAcre || c.shareArea || '0';
      const satak = (parseFloat(areaAcre) * 100).toFixed(2);
      const possessor = (c.possessor && c.possessor !== 'Nil') ? c.possessor : '-';
      const remarks = (c.remarks && c.remarks !== 'Nil') ? c.remarks : '-';
      return `
        <tr>
          <td style="text-align: center;">${i + 1}</td>
          <td style="text-align: center; font-weight: 700; color: #b91c1c;">${khNo}</td>
          <td style="font-weight: bold; color: #1e3a8a;">${ownerName}</td>
          <td>${guardian}</td>
          <td style="text-align: right;">${share}</td>
          <td style="text-align: right; font-weight: bold; color: #15803d;">${areaAcre} (${satak})</td>
          <td style="text-align: center; font-size: 10px; font-weight: 700; color: ${possessor === 'বর্গা' ? '#d97706' : '#64748b'};">${possessor}</td>
          <td style="text-align: center; font-size: 10px; color: #475569;">${remarks}</td>
        </tr>
      `;
    };

    const tableHeaderHtml = `
      <thead>
        <tr>
          <th style="width: 5%; text-align: center;">ক্র নং</th>
          <th style="width: 11%; text-align: center;">খতিয়ান নং</th>
          <th style="width: 25%;">দখলকার / রায়তের নাম</th>
          <th style="width: 20%;">পিতা / স্বামীর নাম</th>
          <th style="width: 10%; text-align: right;">অংশ (Share)</th>
          <th style="width: 13%; text-align: right;">পরিমাণ (শতক)</th>
          <th style="width: 9%; text-align: center;">দখলদার</th>
          <th style="width: 7%; text-align: center;">মন্তব্য</th>
        </tr>
      </thead>
    `;

    const page1Limit = 28;
    const pageNextLimit = 36;
    let tablesHtml = '';

    if (!list || list.length === 0) {
      tablesHtml = `
        <table class="co-table">
          ${tableHeaderHtml}
          <tbody>
            <tr><td colspan="8" style="text-align:center; padding:12px;">কোনো অংশীদার পাওয়া যায়নি</td></tr>
          </tbody>
        </table>
      `;
    } else {
      const page1List = list.slice(0, page1Limit);
      tablesHtml += `
        <table class="co-table">
          ${tableHeaderHtml}
          <tbody>
            ${page1List.map((c, i) => renderRow(c, i)).join('')}
          </tbody>
        </table>
      `;

      let remaining = list.slice(page1Limit);
      let pageNum = 1;
      let currentIndex = page1Limit;

      while (remaining.length > 0) {
        pageNum++;
        const chunk = remaining.slice(0, pageNextLimit);
        remaining = remaining.slice(pageNextLimit);
        tablesHtml += `
          <div style="page-break-before: always; margin-top: 0; padding-top: 0;">
            <div style="font-size: 11px; font-weight: bold; color: #1e3a8a; margin-bottom: 4px;">
              • অংশীদার ও মালিকদের তালিকা (চলমান — পৃষ্ঠা ${pageNum}):
            </div>
            <table class="co-table">
              ${tableHeaderHtml}
              <tbody>
                ${chunk.map((c, idx) => renderRow(c, currentIndex + idx)).join('')}
              </tbody>
            </table>
          </div>
        `;
        currentIndex += chunk.length;
      }
    }

    const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Banglarbhumi Dag - ${plotNo}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 8mm 8mm 8mm 8mm;
  }
  @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700;800;900&display=swap');
  body {
    font-family: 'Noto Sans Bengali', 'Mukti', 'Lohit Bengali', 'FreeSerif', sans-serif;
    color: #0f172a;
    margin: 0;
    padding: 0;
    background: #fff;
    -webkit-print-color-adjust: exact;
  }
  .record-container {
    border: 2.5px solid #1e3a8a;
    border-radius: 6px;
    padding: 8px;
    position: relative;
    background: #ffffff;
  }
  .inner-frame {
    border: 1px solid #94a3b8;
    border-radius: 4px;
    padding: 8px;
    background: #ffffff;
  }
  
  .top-meta-table { width: 100%; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; font-size: 9px; color: #475569; margin-bottom: 5px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .banner-img { width: 100%; height: auto; display: block; border-radius: 3px; border: 1px solid #e2e8f0; margin-bottom: 5px; page-break-inside: avoid !important; break-inside: avoid !important; }
  
  .sub-header-table { width: 100%; border-bottom: 2px solid #1e3a8a; padding: 4px 0; margin-bottom: 6px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .title-banner { background: #1e3a8a; border-radius: 4px; padding: 5px 8px; margin-bottom: 8px; text-align: center; color: #ffffff; page-break-inside: avoid !important; break-inside: avoid !important; }

  .loc-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .loc-table td { padding: 4px 8px; font-size: 11px; border: 1px solid #cbd5e1; }
  .loc-label { background: #f8fafc; font-weight: 700; color: #334155; width: 22%; }
  .loc-val { font-weight: 600; color: #0f172a; width: 28%; }

  .highlight-card { width: 100%; margin-bottom: 8px; border-collapse: collapse; page-break-inside: avoid !important; break-inside: avoid !important; }
  .highlight-card td { background: #f0fdf4; border: 1.5px solid #16a34a; border-radius: 5px; padding: 6px 10px; }

  /* Multipage Table Rules for wkhtmltopdf */
  table {
    border-collapse: collapse;
    page-break-inside: auto;
  }
  thead {
    display: table-header-group !important;
  }
  tfoot {
    display: table-footer-group !important;
  }
  tbody {
    display: table-row-group !important;
  }
  tr {
    page-break-inside: avoid !important;
    page-break-after: auto !important;
    break-inside: avoid !important;
  }
  td, th {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  .co-table { width: 100%; border-collapse: collapse; margin-top: 4px; margin-bottom: 8px; }
  .co-table th { background: #1e3a8a; color: #ffffff; padding: 6px 8px; font-size: 10px; text-align: left; font-weight: 700; border: 1px solid #1e3a8a; }
  .co-table td { padding: 5px 8px; font-size: 10px; border: 1px solid #cbd5e1; }
  .co-table tr:nth-child(even) { background: #f8fafc; }

  .cadastral-map-box { page-break-inside: avoid !important; break-inside: avoid !important; margin-top: 8px; margin-bottom: 6px; }
  .summary-card { page-break-inside: avoid !important; break-inside: avoid !important; width: 100%; border-collapse: collapse; margin-top: 4px; margin-bottom: 6px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 4px; }
  .footer { border-top: 1px dashed #94a3b8; padding-top: 6px; text-align: center; font-size: 9px; color: #475569; margin-top: 8px; line-height: 1.4; page-break-inside: avoid !important; break-inside: avoid !important; }
</style>
</head>
<body>
  <div class="record-container">
    <div class="inner-frame">
      <!-- Top Meta -->
      <table class="top-meta-table">
        <tr>
          <td style="text-align: left; font-weight: 600;">FORM NO. 5463 (DLRS-WB) • সাধারণ বিবরণী</td>
          <td style="text-align: center; font-weight: 700; color: #1e3a8a;">বাংলার ভূমি • নাগরিক সেবা ও লাইভ রেকর্ড পোর্টাল (banglarbhumi.gov.in)</td>
          <td style="text-align: right; font-weight: 600;">তারিখ: ${nowStr}</td>
        </tr>
      </table>

      <!-- Official Banglarbhumi Banner Image -->
      ${logoB64 ? `<img class="banner-img" src="data:image/png;base64,${logoB64}" alt="Government of West Bengal - Banglarbhumi" />` : ''}

      <!-- Sub Header with Directorate & Verified Status -->
      <table class="sub-header-table">
        <tr>
          <td style="vertical-align: middle; font-size: 9.5px; font-weight: 700; color: #1e3a8a;">
            ডিরেক্টরেট অব ল্যান্ড রেকর্ডস অ্যান্ড সার্ভেস • DIRECTORATE OF LAND RECORDS & SURVEYS (D.L.R.&S.)
          </td>
          <td style="text-align: right; vertical-align: middle;">
            ${plotData.isFromCache
        ? `<span style="background: #fef3c7; border: 1.5px solid #d97706; color: #92400e; font-size: 8px; font-weight: 800; padding: 2px 6px; border-radius: 3px; display: inline-block;">💾 SAVED DATABASE RECORD</span>`
        : `<span style="background: #ecfdf5; border: 1.5px solid #059669; color: #065f46; font-size: 8px; font-weight: 800; padding: 2px 6px; border-radius: 3px; display: inline-block;">✓ LIVE PORTAL RECORD</span>`
      }
          </td>
        </tr>
      </table>

      <!-- Official Title Banner -->
      <div class="title-banner">
        <div style="font-size: 13px; font-weight: 900; letter-spacing: 0.5px; color: #ffffff;">
          খতিয়ান-ভিত্তিক দাগের তথ্য ও অংশীদার বিবরণী
        </div>
        <div style="font-size: 8.5px; font-weight: 700; color: #bfdbfe; letter-spacing: 1px; margin-top: 2px; text-transform: uppercase;">
          PLOT INFORMATION & CO-SHARERS STATEMENT • FORM NO. KUP-01 (WBLR ACT, 1955)
        </div>
      </div>

      <!-- Administrative Location Details Table -->
      <table class="loc-table">
        <tr>
          <td class="loc-label">জেলা (District):</td>
          <td class="loc-val">${districtName}</td>
          <td class="loc-label">ব্লক / থানা (Block / P.S.):</td>
          <td class="loc-val">${blockName}</td>
        </tr>
        <tr>
          <td class="loc-label">মৌজা (Mouza):</td>
          <td class="loc-val">${mouzaName}</td>
          <td class="loc-label">জে.এল. নং (J.L. No):</td>
          <td class="loc-val"><b style="color: #1e3a8a; font-size: 12px;">${jlNo}</b></td>
        </tr>
      </table>

      <!-- Primary Highlight Card -->
      <table class="highlight-card">
        <tr>
          <td>
            <table style="width: 100%;">
              <tr>
                <td style="font-size: 12px; font-weight: bold; color: #14532d;">দাগ নম্বর (Plot No): <span style="font-size: 16px; color: #b91c1c; font-weight: 900;">${plotNo}</span></td>
                <td style="font-size: 12px; font-weight: bold; color: #14532d;">জমির শ্রেণী (Land Class): <span style="font-size: 13px; color: #1e3a8a; font-weight: 800;">${classification || '-'}</span></td>
                <td style="font-size: 12px; font-weight: bold; color: #14532d; text-align: right;">মোট জমি (Total Area): <span style="font-size: 14px; color: #047857; font-weight: 900;">${totalAreaAcre || '0'} একর (${displaySatak} শতক)</span></td>
              </tr>
            </table>
          </td>
        </tr>
      </table>

      <div style="font-size: 11px; font-weight: bold; color: #1e3a8a; margin-bottom: 4px;">
        • অংশীদার ও মালিকদের তালিকা (Co-sharers / Owners List — মোট ${list.length} জন):
      </div>

      <!-- Rendered Tables (Paginated with Repeating Headers on Subsequent Pages) -->
      ${tablesHtml}

      <!-- Cadastral Plot Map Section -->
      ${mapSvg ? `
      <div class="cadastral-map-box">
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 4px;">
          <tr>
            <td style="font-size: 11px; font-weight: 800; color: #1e3a8a; vertical-align: middle;">
              ${mapTitleText}
            </td>
            <td style="text-align: right; font-size: 9px; font-weight: 600; color: #64748b; vertical-align: middle;">
              স্কেল: ক্যাডাস্ট্রাল ডিজিটাল সার্ভে ম্যাপ
            </td>
          </tr>
        </table>
        <div style="text-align: center; background: #ffffff; padding: 4px; border: 1.5px solid #cbd5e1; border-radius: 4px;">
          ${mapSvg}
        </div>
        ${fallbackNotice}
      </div>
      ` : ''}

      <!-- Summary Total Share & Area Row -->
      <table class="summary-card">
        <tr>
          <td style="padding: 5px 10px; font-size: 10.5px; font-weight: 700; color: #1e3a8a;">
            মোট অংশ (Total Share): <span style="color: #b91c1c;">${totalShareSum.toFixed(4)}</span>
          </td>
          <td style="padding: 5px 10px; font-size: 10.5px; font-weight: 700; color: #1e3a8a; text-align: right;">
            মোট জমি (Total Area): <span style="color: #15803d;">${totalAreaAcre || '0'} একর (${displaySatak} শতক)</span>
          </td>
        </tr>
      </table>

      <!-- Footer -->
      <div class="footer">
        ⚠️ <i>এটি বাংলার ভূমি (banglarbhumi.gov.in) নাগরিক সেবা পোর্টাল থেকে সরাসরি সংগৃহীত কম্পিউটারাইজড তথ্য স্লিপ। আইনি দলিলের বিকল্প নয়।</i><br>
        প্রিন্ট প্রস্তুতের তারিখ: <b>${nowStr}</b> | Powered by <b>Avinandan eServices AI Assistant</b>
      </div>
    </div>
  </div>
</body>
</html>`;

    try {
      fs.writeFileSync(outHtml, html);
      execSync(`wkhtmltopdf --enable-local-file-access --page-size A4 --margin-top 8mm --margin-bottom 8mm --margin-left 8mm --margin-right 8mm "${outHtml}" "${outPdf}"`, { stdio: 'ignore' });
      if (fs.existsSync(outPdf) && fs.statSync(outPdf).size > 1000) {
        return outPdf;
      }
    } catch (err) {
      logger.error(`[Banglarbhumi Plot PDF Generation Error]: ${err.message}`);
    }
    return null;
  }

  generateKhatianPdf(khatianData, location = {}) {
    if (!khatianData || !khatianData.khatianNo) return null;
    const path = require('path');
    const { execSync } = require('child_process');

    const {
      khatianNo,
      ownerName: rawOwnerName,
      fatherOrHusband,
      ownerType,
      address,
      totalLand,
      creationDate = '',
      plots = []
    } = khatianData;

    const { districtName = '', blockName = '', mouzaName = '', jlNo = '' } = location;

    const tmpDir = process.env.TEMP_DIR || '/tmp';
    const ownerName = (rawOwnerName || '').replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, ' ').replace(/\s+/g, ' ').trim() || '-';
    const cleanKhatianFile = String(khatianNo).replace(/[\/\\]/g, '_');
    const outPdf = path.join(tmpDir, `Banglarbhumi_Khatian_${cleanKhatianFile}.pdf`);
    const outHtml = path.join(tmpDir, `Banglarbhumi_Khatian_${cleanKhatianFile}.html`);
    const logoB64 = this.getLogoBase64();

    const renderPlotRow = (p, i) => {
      const satak = (parseFloat(p.shareArea || 0) * 100).toFixed(2);
      const possessor = p.possessor || 'Nil';
      const remarks = (p.remarks && p.remarks !== 'Nil') ? p.remarks : '-';
      return `
        <tr>
          <td style="text-align: center;">${i + 1}</td>
          <td style="text-align: center; font-weight: 700; color: #b91c1c;">${p.plotNo}</td>
          <td style="text-align: center; color: #1e3a8a; font-weight: 600;">${p.classification || '-'}</td>
          <td style="text-align: right;">${p.share || '-'}</td>
          <td style="text-align: right; font-weight: bold; color: #15803d;">${p.shareArea} (${satak})</td>
          <td style="text-align: center; font-size: 11px;">${possessor}</td>
          <td style="text-align: center; font-size: 10px; color: #475569;">${remarks}</td>
        </tr>
      `;
    };

    const khatianHeaderHtml = `
      <thead>
        <tr>
          <th style="width: 6%; text-align: center;">ক্র নং</th>
          <th style="width: 14%; text-align: center;">দাগ নম্বর (Plot)</th>
          <th style="width: 18%; text-align: center;">জমির শ্রেণী</th>
          <th style="width: 14%; text-align: right;">অংশ (Share)</th>
          <th style="width: 20%; text-align: right;">অংশ পরিমাণ (শতক)</th>
          <th style="width: 14%; text-align: center;">দখলদার</th>
          <th style="width: 14%; text-align: center;">মন্তব্য</th>
        </tr>
      </thead>
    `;

    const page1Limit = 28;
    const pageNextLimit = 36;
    let plotsTableHtml = '';

    if (!plots || plots.length === 0) {
      plotsTableHtml = `
        <table class="plot-table">
          ${khatianHeaderHtml}
          <tbody>
            <tr><td colspan="7" style="text-align:center; padding:12px;">কোনো দাগ পাওয়া যায়নি</td></tr>
          </tbody>
        </table>
      `;
    } else {
      const page1Plots = plots.slice(0, page1Limit);
      plotsTableHtml += `
        <table class="plot-table">
          ${khatianHeaderHtml}
          <tbody>
            ${page1Plots.map((p, i) => renderPlotRow(p, i)).join('')}
          </tbody>
        </table>
      `;

      let remainingPlots = plots.slice(page1Limit);
      let pageNum = 1;
      let curIdx = page1Limit;

      while (remainingPlots.length > 0) {
        pageNum++;
        const chunk = remainingPlots.slice(0, pageNextLimit);
        remainingPlots = remainingPlots.slice(pageNextLimit);
        plotsTableHtml += `
          <div style="page-break-before: always; margin-top: 0; padding-top: 0;">
            <div style="font-size: 11px; font-weight: bold; color: #1e3a8a; margin-bottom: 4px;">
              • খতিয়ানভুক্ত দাগসমূহের তালিকা (চলমান — পৃষ্ঠা ${pageNum}):
            </div>
            <table class="plot-table">
              ${khatianHeaderHtml}
              <tbody>
                ${chunk.map((p, idx) => renderPlotRow(p, curIdx + idx)).join('')}
              </tbody>
            </table>
          </div>
        `;
        curIdx += chunk.length;
      }
    }

    const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Banglarbhumi Khatian - ${khatianNo}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 8mm 8mm 8mm 8mm;
  }
  @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700;800;900&display=swap');
  body {
    font-family: 'Noto Sans Bengali', 'Mukti', 'Lohit Bengali', 'FreeSerif', sans-serif;
    color: #0f172a;
    margin: 0;
    padding: 0;
    background: #fff;
    -webkit-print-color-adjust: exact;
  }
  .record-container {
    border: 2.5px solid #1e3a8a;
    border-radius: 6px;
    padding: 8px;
    position: relative;
    background: #ffffff;
  }
  .inner-frame {
    border: 1px solid #94a3b8;
    border-radius: 4px;
    padding: 8px;
    background: #ffffff;
  }
  
  .top-meta-table { width: 100%; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; font-size: 9px; color: #475569; margin-bottom: 6px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .banner-img { width: 100%; height: auto; display: block; border-radius: 3px; border: 1px solid #e2e8f0; margin-bottom: 6px; page-break-inside: avoid !important; break-inside: avoid !important; }
  
  .sub-header-table { width: 100%; border-bottom: 2px solid #1e3a8a; padding: 5px 0; margin-bottom: 8px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .title-banner { background: #1e3a8a; border-radius: 4px; padding: 6px 10px; margin-bottom: 10px; text-align: center; color: #ffffff; page-break-inside: avoid !important; break-inside: avoid !important; }

  .loc-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .loc-table td { padding: 5px 8px; font-size: 11px; border: 1px solid #cbd5e1; }
  .loc-label { background: #f8fafc; font-weight: 700; color: #334155; width: 22%; }
  .loc-val { font-weight: 600; color: #0f172a; width: 28%; }

  .owner-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; page-break-inside: avoid !important; break-inside: avoid !important; }
  .owner-table td { padding: 5px 8px; font-size: 11px; border: 1px solid #cbd5e1; }
  .owner-label { background: #f8fafc; font-weight: 700; color: #334155; width: 25%; }
  .owner-val { font-weight: 600; color: #0f172a; width: 25%; }

  /* Multipage Table Rules for wkhtmltopdf */
  table {
    border-collapse: collapse;
    page-break-inside: auto;
  }
  thead {
    display: table-header-group !important;
  }
  tfoot {
    display: table-footer-group !important;
  }
  tbody {
    display: table-row-group !important;
  }
  tr {
    page-break-inside: avoid !important;
    page-break-after: auto !important;
    break-inside: avoid !important;
  }
  td, th {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  .plot-table { width: 100%; border-collapse: collapse; margin-top: 6px; margin-bottom: 12px; }
  .plot-table th { background: #1e3a8a; color: #ffffff; padding: 6px 8px; font-size: 10.5px; text-align: left; font-weight: 700; border: 1px solid #1e3a8a; }
  .plot-table td { padding: 5px 8px; font-size: 10.5px; border: 1px solid #cbd5e1; }
  .plot-table tr:nth-child(even) { background: #f8fafc; }

  .footer { border-top: 1px dashed #94a3b8; padding-top: 8px; text-align: center; font-size: 9.5px; color: #475569; margin-top: 10px; line-height: 1.5; page-break-inside: avoid !important; break-inside: avoid !important; }
</style>
</head>
<body>
  <div class="record-container">
    <div class="inner-frame">
      <!-- Top Meta -->
      <table class="top-meta-table">
        <tr>
          <td style="text-align: left; font-weight: 600;">ওয়েস্ট বেঙ্গল ফর্ম নং ৫৪৬৩ • সাধারণ বিবরণী</td>
          <td style="text-align: center; font-weight: 700; color: #1e3a8a;">বাংলার ভূমি • নাগরিক সেবা ও লাইভ রেকর্ড পোর্টাল (banglarbhumi.gov.in)</td>
          <td style="text-align: right; font-weight: 600;">তারিখ: ${nowStr}</td>
        </tr>
      </table>

      <!-- Official Banglarbhumi Banner Image -->
      ${logoB64 ? `<img class="banner-img" src="data:image/jpeg;base64,${logoB64}" alt="Government of West Bengal - Banglarbhumi" />` : ''}

      <!-- Sub Header with Directorate & Verified Status -->
      <table class="sub-header-table">
        <tr>
          <td style="vertical-align: middle; font-size: 10px; font-weight: 700; color: #1e3a8a;">
            ডিরেক্টরেট অব ল্যান্ড রেকর্ডস অ্যান্ড সার্ভেস • DIRECTORATE OF LAND RECORDS & SURVEYS (D.L.R.&S.)
          </td>
          <td style="text-align: right; vertical-align: middle;">
            ${khatianData.isFromCache
        ? `<span style="background: #fef3c7; border: 1.5px solid #d97706; color: #92400e; font-size: 8.5px; font-weight: 800; padding: 2px 8px; border-radius: 3px; display: inline-block;">💾 SAVED DATABASE RECORD</span>`
        : `<span style="background: #ecfdf5; border: 1.5px solid #059669; color: #065f46; font-size: 8.5px; font-weight: 800; padding: 2px 8px; border-radius: 3px; display: inline-block;">✓ LIVE PORTAL RECORD</span>`
      }
          </td>
        </tr>
      </table>

      <!-- Official Title Banner -->
      <div class="title-banner">
        <div style="font-size: 14px; font-weight: 900; letter-spacing: 0.5px; color: #ffffff;">
          মৌজা-ভিত্তিক খতিয়ানের তথ্য ও দাগের বিবরণী
        </div>
        <div style="font-size: 9px; font-weight: 700; color: #bfdbfe; letter-spacing: 1px; margin-top: 2px; text-transform: uppercase;">
          RECORD OF RIGHTS (ROR) • KHATIAN INFORMATION SLIP • FORM NO. 5463 (DLRS-WB)
        </div>
      </div>

      <!-- Administrative Location Details Table -->
      <table class="loc-table">
        <tr>
          <td class="loc-label">জেলা (District):</td>
          <td class="loc-val">${districtName}</td>
          <td class="loc-label">ব্লক / থানা (Block / P.S.):</td>
          <td class="loc-val">${blockName}</td>
        </tr>
        <tr>
          <td class="loc-label">মৌজা (Mouza):</td>
          <td class="loc-val">${mouzaName}</td>
          <td class="loc-label">জে.এল. নং (J.L. No):</td>
          <td class="loc-val"><b style="color: #1e3a8a; font-size: 13px;">${jlNo}</b></td>
        </tr>
      </table>

      <!-- Owner / Rayat Details Table -->
      <table class="owner-table">
        <tr>
          <td class="owner-label">খতিয়ান নম্বর (Khatian No):</td>
          <td class="owner-val"><b style="font-size: 15px; color: #b91c1c; font-weight: 900;">${khatianNo}</b></td>
          <td class="owner-label">রায়ত / দখলকারের নাম (Owner):</td>
          <td class="owner-val"><b style="font-size: 13px; color: #1e3a8a; font-weight: 800;">${ownerName || '-'}</b></td>
        </tr>
        <tr>
          <td class="owner-label">পিতা / স্বামীর নাম (Guardian):</td>
          <td class="owner-val"><b>${fatherOrHusband || '-'}</b></td>
          <td class="owner-label">রায়তের ধরণ (Owner Type):</td>
          <td class="owner-val">${ownerType || 'দখলকার'}</td>
        </tr>
        <tr>
          <td class="owner-label">ঠিকানা (Address):</td>
          <td class="owner-val">${address || 'নিজ মৌজা'}</td>
          <td class="owner-label">খতিয়ানের মোট জমি (Total Land):</td>
          <td class="owner-val"><b style="color: #047857; font-size: 13px; font-weight: 800;">${totalLand}</b></td>
        </tr>
        <tr>
          <td class="owner-label">মোট দাগের সংখ্যা (Total Plots):</td>
          ${(creationDate && creationDate.trim() !== '' && creationDate.trim() !== '-') ? `
          <td class="owner-val"><b style="color: #b91c1c; font-size: 13px;">${plots.length}টি দাগ</b></td>
          <td class="owner-label">খতিয়ান তৈরির তারিখ (Creation Date):</td>
          <td class="owner-val"><b style="color: #1e3a8a; font-size: 12px; font-weight: 800;">${creationDate}</b></td>
          ` : `
          <td class="owner-val" colspan="3"><b style="color: #b91c1c; font-size: 13px;">${plots.length}টি দাগ</b></td>
          `}
        </tr>
      </table>

      <div style="font-size: 12px; font-weight: bold; color: #1e3a8a; margin-bottom: 6px;">
        • খতিয়ানভুক্ত দাগসমূহের তালিকা (Plots List Under Khatian — মোট ${plots.length}টি দাগ):
      </div>

      <!-- Rendered Tables (Paginated with Repeating Headers on Subsequent Pages) -->
      ${plotsTableHtml}

      <!-- Footer -->
      <div class="footer">
        ⚠️ <i>এটি বাংলার ভূমি (banglarbhumi.gov.in) নাগরিক সেবা পোর্টাল থেকে সরাসরি সংগৃহীত কম্পিউটারাইজড তথ্য স্লিপ। আইনি দলিলের বিকল্প নয়।</i><br>
        প্রিন্ট প্রস্তুতের তারিখ: <b>${nowStr}</b> | Powered by <b>Avinandan eServices AI Assistant</b>
      </div>
    </div>
  </div>
</body>
</html>`;

    try {
      fs.writeFileSync(outHtml, html);
      execSync(`wkhtmltopdf --enable-local-file-access --page-size A4 --margin-top 8mm --margin-bottom 8mm --margin-left 8mm --margin-right 8mm "${outHtml}" "${outPdf}"`, { stdio: 'ignore' });
      if (fs.existsSync(outPdf) && fs.statSync(outPdf).size > 1000) {
        return outPdf;
      }
    } catch (err) {
      logger.error(`[Banglarbhumi Khatian PDF Generation Error]: ${err.message}`);
    }
    return null;
  }

  /**
   * Download Official Signed ROR / PI / PLM Copy from Banglarbhumi
   * Citizen Service -> Service Delivery -> Signed ROR/PI/PLM Copy(s)
   * @param {string} appliNo Application number (e.g. ROR20261016022085, PI..., PLM...)
   * @param {object} options Optional { forceRefresh: false }
   * @returns {Promise<{ success: boolean, status: string, pdfPath?: string, data?: object, message: string }>}
   */
  async downloadSignedPdf(appliNo, options = {}) {
    const banglarbhumiRorPiService = require('./banglarbhumiRorPi.service');
    return await banglarbhumiRorPiService.downloadSignedPdf(appliNo, options);
  }

  /**
   * Apply for Signed RoR (Porcha) on Banglarbhumi
   * Delegated to dedicated banglarbhumiRorPi.service.js
   */
  async applyRor(params = {}) {
    const banglarbhumiRorPiService = require('./banglarbhumiRorPi.service');
    return await banglarbhumiRorPiService.applyRor(params);
  }

  /**
   * Apply for Signed PI (Plot Information) on Banglarbhumi
   * Delegated to dedicated banglarbhumiRorPi.services.js
   */
  async applyPi(params = {}) {
    const banglarbhumiRorPiService = require('./banglarbhumiRorPi.service');
    return await banglarbhumiRorPiService.applyPi(params);
  }
}

module.exports = new BanglarbhumiService();
