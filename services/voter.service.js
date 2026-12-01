const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const qrcode = require('qrcode');
const logger = require('../utils/logger');
const geminiService = require('./gemini.service');

// Public Key & Decryption Key for ECI Portal (Reverse Engineered from main.aac590f9.js)
const ECI_PUBLIC_KEY_B64 = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArb7++BxL/YN8OIln+6FL9Gnw5DNmQ/VFZXss+J+TuQyJc891JbqbijxYQNEin2c2u+CnpXpoGQ/1gUSzDMJeNS3sNSlIUykp2dt7xIm/cmV4sZ/c769vCxVRosMfRaZJnBAah+m1X26lEhnOo0wpAB9Txr8RIyBe6h7PiQWykeJeh6UacOBBX28kgkq7+vJhW8HgB38lt32XRocznRYwS9LqR7ZweFmQhTr1+EGrqiEKCOCxMYgHR2SQckb96hZ9kWzfzeun4bUO5oXKJciLkiS1IgKieADEvYLgu129ZIpn1H+8H+8ikNNVETqEDDMtqcQcQmWppJvcWHaXAs+f8QIDAQAB";
const ECI_CAPTCHA_KEY_B64 = "SFfIO0YsOlOKawZe855n97lc4tcPkj7WWsi38yNWpalLBLZzQdkqHWYbZ0=GhSJk2raUo".slice(15, 59);

class VoterService {
  constructor() {
    this.captchaAesKey = Buffer.from(ECI_CAPTCHA_KEY_B64, 'base64');
    this.rsaPublicKeyBuf = Buffer.from(ECI_PUBLIC_KEY_B64, 'base64');
    this.slipsDir = path.join(process.cwd(), 'storage', 'voter_slips');
    if (!fs.existsSync(this.slipsDir)) {
      try {
        fs.mkdirSync(this.slipsDir, { recursive: true });
      } catch (_) {}
    }
  }

  /**
   * Extract EPIC Number from incoming text
   * Matches: "epic ABC1234567", "voter ABC1234567", or standalone "ABC1234567"
   */
  extractEpic(text) {
    if (!text || typeof text !== 'string') return null;
    const clean = text.trim();

    // Excluded common non-EPIC words that frequently follow "voter" or "epic"
    const isExcludedWord = (str) => /^(?:application|applcation|apply|form|slip|card|pdf|portal|online|status|info|help|service|list|check|karo|korun|dao|debe|er|theke|amar|details)$/i.test(str);

    // Direct command pattern: "epic ABC1234567", "voter ABC1234567", "ভোটার ABC1234567"
    const cmdMatch = clean.match(/(?:^|\s)(?:epic|voter|\u09AD\u09CB\u099F\u09BE\u09B0|voterslip|\u09AD\u09CB\u099F\u09BE\u09B0\u0995\u09BE\u09B0\u09CD\u09A1)\s*[:=]?\s*([A-Za-z0-9\/_-]{6,16})/i);
    if (cmdMatch && cmdMatch[1]) {
      const candidate = cmdMatch[1].trim().toUpperCase();
      // An authentic voter ID must NOT be an ordinary word and MUST contain digits (e.g. WBX1234567, WB/01/001/123456)
      if (!isExcludedWord(candidate) && /\d/.test(candidate)) {
        return candidate;
      }
    }

    // Standalone 10-char EPIC standard pattern: 3 uppercase letters followed by 7 digits (e.g. ABC1234567, WBX1234567)
    const standaloneMatch = clean.match(/^([A-Za-z]{3}\d{7})$/i);
    if (standaloneMatch && standaloneMatch[1]) {
      return standaloneMatch[1].trim().toUpperCase();
    }

    // Slash format EPIC pattern (e.g. WB/01/001/123456)
    const slashMatch = clean.match(/^([A-Za-z]{2,3}\/\d{2,3}\/\d{2,3}\/\d{5,7})$/i);
    if (slashMatch && slashMatch[1]) {
      return slashMatch[1].trim().toUpperCase();
    }

    return null;
  }

  /**
   * Decrypt AES-256-GCM encrypted captcha payload returned by ECI gateway
   */
  decryptCaptcha(encryptedBase64) {
    try {
      const buf = Buffer.from(encryptedBase64, 'base64');
      const iv = buf.subarray(0, 12);
      const dataAndTag = buf.subarray(12);
      const tag = dataAndTag.subarray(dataAndTag.length - 16);
      const ciphertext = dataAndTag.subarray(0, dataAndTag.length - 16);

      const decipher = crypto.createDecipheriv('aes-256-gcm', this.captchaAesKey, iv);
      decipher.setAuthTag(tag);
      let decrypted = decipher.update(ciphertext, null, 'utf8');
      decrypted += decipher.final('utf8');
      return JSON.parse(decrypted);
    } catch (err) {
      logger.error(`[VoterService] Captcha Decryption Error: ${err.message}`);
      return null;
    }
  }

  /**
   * Fetch a fresh Captcha from ECI microservice gateway
   */
  async fetchCaptcha() {
    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'gateway-voters.eci.gov.in',
        path: '/api/v1/captcha-service/getCaptcha/sir',
        method: 'GET',
        headers: {
          'appName': 'ELECTORAL-SEARCH',
          'applicationName': 'ELECTORAL-SEARCH',
          'channelidobo': 'ELECTORAL-SEARCH',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Origin': 'https://electoralsearch.eci.gov.in',
          'Referer': 'https://electoralsearch.eci.gov.in/'
        }
      }, res => {
        let body = '';
        const cookies = (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
        res.on('data', d => body += d);
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            if (!json || !json.data) {
              return reject(new Error('Invalid captcha response payload'));
            }
            const dec = this.decryptCaptcha(json.data);
            if (!dec || !dec.id || !dec.captcha) {
              return reject(new Error('Failed to decrypt captcha payload'));
            }
            resolve({ captchaId: dec.id, captchaBase64: dec.captcha, cookies });
          } catch (e) {
            reject(e);
          }
        });
      });

      req.on('error', reject);
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error('ECI Captcha request timed out'));
      });
      req.end();
    });
  }

  /**
   * Solve 6-character alphanumeric Captcha
   * Priority #1: Groq LPU Ultra-Fast Vision (qwen/qwen3.8-27b) [~380ms latency]
   * Priority #2 (Fallback): Google Gemini Multimodal Vision Rotation
   */
  async solveCaptcha(captchaBase64) {
    if (!captchaBase64) return null;
    const prompt = 'Read the exact 6-character alphanumeric captcha text in this image. Output ONLY the 6 characters, case-sensitive, no spaces, no punctuation, nothing else.';

    // ========================================================
    // PRIORITY #1: Groq Ultra-Fast LPU Vision (qwen/qwen3.8-27b) [~380ms]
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
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${captchaBase64}` } }
              ]
            }],
            temperature: 0.0,
            max_tokens: 20
          }),
          signal: AbortSignal.timeout(5000)
        });

        if (groqRes.ok) {
          const groqData = await groqRes.json();
          const rawText = groqData.choices?.[0]?.message?.content || '';
          const cleanText = rawText.trim().replace(/[^a-zA-Z0-9]/g, '');
          if (cleanText.length === 6) {
            logger.info(`[VoterService Captcha Solved via Groq #1] ✓ Answer: "${cleanText}" | Model: qwen/qwen3.8-27b (Ultra-Fast)`);
            return cleanText;
          } else {
            logger.warn(`[VoterService Captcha Groq Output Non-6] "${cleanText}" (Falling back to Gemini Vision)`);
          }
        } else {
          const errBody = await groqRes.json().catch(() => ({}));
          logger.warn(`[VoterService Captcha Groq Fail] Status: ${groqRes.status} | ${errBody?.error?.message || ''}`);
        }
      } catch (groqErr) {
        logger.warn(`[VoterService Captcha Groq Error] ${groqErr.message} (Falling back to Gemini Vision)`);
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

      let modelCandidates = [];
      try {
        modelCandidates = await geminiService.getModelCandidates('ocr');
      } catch (_) {}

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

      const models = [...(modelCandidates || []), ...defaultFallbacks]
        .filter(m => Boolean(m) && !m.includes('1.5'))
        .filter((v, i, a) => a.indexOf(v) === i);

      for (let i = 0; i < keys.length; i++) {
        const apiKey = keys[i];
        if (!apiKey || !apiKey.startsWith('AIza')) continue;
        const keyMasked = `${apiKey.substring(0, 8)}...${apiKey.substring(apiKey.length - 4)}`;

        for (const model of models) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType: 'image/jpeg', data: captchaBase64 } }
                  ]
                }],
                generationConfig: { temperature: 0.0, maxOutputTokens: 20 }
              })
            });

            if (!res.ok) {
              logger.warn(`[VoterService Gemini Captcha Status ${res.status}] Model: ${model} | Key: ${keyMasked}`);
              continue;
            }

            const data = await res.json();
            const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const cleanText = rawText.trim().replace(/[^a-zA-Z0-9]/g, '');
            if (cleanText.length === 6) {
              logger.info(`[VoterService Captcha Solved via Gemini #2] ✓ Answer: "${cleanText}" | Model: ${model} | Key: ${keyMasked}`);
              return cleanText;
            }
          } catch (errOne) {
            logger.warn(`[VoterService Captcha Try Error]: ${errOne.message}`);
          }
        }
      }
      return null;
    } catch (err) {
      logger.error(`[VoterService] Captcha solve error: ${err.message}`);
      return null;
    }
  }

  /**
   * Encrypt request body using WebCrypto AES-256-GCM + RSA-OAEP
   */
  async encryptPayload(payload) {
    const subtle = globalThis.crypto?.subtle || crypto.webcrypto?.subtle;
    if (!subtle) {
      throw new Error('WebCrypto SubtleCrypto not available in this Node runtime');
    }

    const rsaKey = await subtle.importKey(
      'spki',
      this.rsaPublicKeyBuf,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt']
    );

    const rawAes = crypto.randomBytes(32);
    const rawIv = crypto.randomBytes(12);
    const aesSubtleKey = await subtle.importKey('raw', rawAes, 'AES-GCM', false, ['encrypt']);

    const encodedPayload = new TextEncoder().encode(JSON.stringify(payload));
    const encryptedPayloadBuf = await subtle.encrypt({ name: 'AES-GCM', iv: rawIv }, aesSubtleKey, encodedPayload);
    const encryptedKeyBuf = await subtle.encrypt({ name: 'RSA-OAEP' }, rsaKey, rawAes);

    return {
      encryptedPayload: Buffer.from(encryptedPayloadBuf).toString('base64'),
      encryptedKey: Buffer.from(encryptedKeyBuf).toString('base64'),
      iv: Buffer.from(rawIv).toString('base64')
    };
  }

  /**
   * Search Voter Record by EPIC Number with automated captcha resolution & retry
   * @param {string} rawEpic 
   */
  async searchVoter(rawEpic) {
    const epic = (rawEpic || '').trim().toUpperCase();
    if (!epic) {
      return { success: false, message: 'সঠিক ভোটার কার্ড (EPIC) নম্বর প্রদান করুন।' };
    }

    logger.info(`[VoterService] Initiating voter search for EPIC: ${epic}`);

    // Try up to 3 times in case of captcha OCR mismatch
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { captchaId, captchaBase64, cookies } = await this.fetchCaptcha();
        const captchaText = await this.solveCaptcha(captchaBase64);

        if (!captchaText) {
          logger.warn(`[VoterService Attempt ${attempt}] Captcha solve returned null, retrying...`);
          continue;
        }

        logger.info(`[VoterService Attempt ${attempt}] Solved Captcha: "${captchaText}" for ID: ${captchaId}`);

        // Try with West Bengal S25 first, fallback to national if needed
        const rawPayload = {
          isPortal: true,
          epicNumber: epic,
          stateCd: 'S25',
          captchaId,
          captchaData: captchaText,
          securityKey: 'na',
          eSEARCHYNEFjd3S: '1021'
        };

        const encBody = await this.encryptPayload(rawPayload);
        const postData = JSON.stringify(encBody);

        const searchRes = await new Promise((resolve, reject) => {
          const sReq = https.request({
            hostname: 'gateway-voters.eci.gov.in',
            path: '/api/v1/elastic/search-by-epic-from-national-display-v1',
            method: 'POST',
            headers: {
              'channelidobo': 'ELECTORAL-SEARCH',
              'applicationName': 'ELECTORAL-SEARCH',
              'appName': 'ELECTORAL-SEARCH',
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(postData),
              'Cookie': cookies,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Origin': 'https://electoralsearch.eci.gov.in',
              'Referer': 'https://electoralsearch.eci.gov.in/'
            }
          }, sRes => {
            let b = '';
            sRes.on('data', chunk => b += chunk);
            sRes.on('end', () => resolve({ status: sRes.statusCode, body: b }));
          });

          sReq.on('error', reject);
          sReq.setTimeout(12000, () => {
            sReq.destroy();
            reject(new Error('Search request timed out'));
          });
          sReq.write(postData);
          sReq.end();
        });

        if (searchRes.status === 400) {
          logger.warn(`[VoterService Attempt ${attempt}] Gateway returned 400 (Captcha mismatch), retrying...`);
          continue;
        }

        if (searchRes.status === 200) {
          let records = [];
          try {
            records = JSON.parse(searchRes.body);
          } catch (_) {}

          // If no records found under West Bengal, try national search (without stateCd)
          if (!records || records.length === 0) {
            logger.info(`[VoterService] No record under S25, trying national query for ${epic}...`);
            const natResult = await this.executeNationalSearch(epic);
            if (natResult && natResult.success) {
              return natResult;
            }
            return {
              success: false,
              message: `ভোটার তালিকায় *${epic}* নম্বরের কোনো ভোটার রেকর্ড পাওয়া যায়নি। অনুগ্রহ করে ভোটার কার্ড নম্বরটি সঠিক কিনা পরীক্ষা করুন।`
            };
          }

          const voter = records[0]?.content;
          if (!voter) {
            return { success: false, message: `ভোটার রেকর্ড পাওয়া যায়নি।` };
          }

          logger.info(`[VoterService] Successfully found voter record for ${epic}: ${voter.fullName || voter.applicantFirstName}`);
          return { success: true, voter, raw: records[0] };
        }
      } catch (err) {
        logger.error(`[VoterService Attempt ${attempt} Error]: ${err.message}`);
      }
    }

    return {
      success: false,
      message: `সরকারি ভোটার পোর্টাল (ECI) থেকে তথ্য যাচাই করা সম্ভব হয়নি। অনুগ্রহ করে কিছুক্ষণ পর পুনরায় চেষ্টা করুন।`
    };
  }

  /**
   * Execute National Search without stateCd filter
   */
  async executeNationalSearch(epic) {
    try {
      const { captchaId, captchaBase64, cookies } = await this.fetchCaptcha();
      const captchaText = await this.solveCaptcha(captchaBase64);
      if (!captchaText) return null;

      const rawPayload = {
        isPortal: true,
        epicNumber: epic,
        captchaId,
        captchaData: captchaText,
        securityKey: 'na',
        eSEARCHYNEFjd3S: '1021'
      };

      const encBody = await this.encryptPayload(rawPayload);
      const postData = JSON.stringify(encBody);

      const searchRes = await new Promise((resolve, reject) => {
        const sReq = https.request({
          hostname: 'gateway-voters.eci.gov.in',
          path: '/api/v1/elastic/search-by-epic-from-national-display-v1',
          method: 'POST',
          headers: {
            'channelidobo': 'ELECTORAL-SEARCH',
            'applicationName': 'ELECTORAL-SEARCH',
            'appName': 'ELECTORAL-SEARCH',
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
            'Cookie': cookies,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Origin': 'https://electoralsearch.eci.gov.in',
            'Referer': 'https://electoralsearch.eci.gov.in/'
          }
        }, sRes => {
          let b = '';
          sRes.on('data', chunk => b += chunk);
          sRes.on('end', () => resolve({ status: sRes.statusCode, body: b }));
        });

        sReq.on('error', reject);
        sReq.setTimeout(12000, () => {
          sReq.destroy();
          reject(new Error('National search timed out'));
        });
        sReq.write(postData);
        sReq.end();
      });

      if (searchRes.status === 200) {
        const records = JSON.parse(searchRes.body);
        if (records && records.length > 0 && records[0].content) {
          return { success: true, voter: records[0].content, raw: records[0] };
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  /**
   * Format Voter Details into a clean, stylized WhatsApp message card
   */
  formatVoterCard(v) {
    if (!v) return '';

    const nameEn = `${v.applicantFirstName || ''} ${v.applicantLastName || ''}`.trim();
    const nameBn = v.fullNameL1 || `${v.applicantFirstNameL1 || ''} ${v.applicantLastNameL1 || ''}`.trim();
    const displayName = nameBn ? `${nameBn} (${nameEn})` : nameEn;

    const relEn = `${v.relationName || ''} ${v.relationLName || ''}`.trim();
    const relBn = v.relativeFullNameL1 || `${v.relationNameL1 || ''} ${v.relationLNameL1 || ''}`.trim();
    const relTypeBn = v.relationType === 'FTHR' ? 'পিতা' : v.relationType === 'HSBN' ? 'স্বামী' : v.relationType === 'MTHR' ? 'মাতা' : 'অভিভাবক';
    const displayRel = relBn ? `${relBn} (${relEn})` : relEn;

    const genderBn = v.gender === 'M' ? 'পুরুষ (Male)' : v.gender === 'F' ? 'মহিলা (Female)' : (v.gender || '-');
    const age = v.age ? `${v.age} বছর` : '-';

    const boothBuilding = v.psBuildingNameL1 || v.psbuildingName || '-';
    const boothAddress = v.buildingAddressL1 || v.buildingAddress || '';
    const boothFull = boothAddress && boothAddress !== boothBuilding ? `${boothBuilding}, ${boothAddress}` : boothBuilding;

    const acNameBn = v.asmblyNameL1 || v.asmblyName || '';
    const acText = v.acNumber ? `${v.acNumber} - ${acNameBn} (${v.asmblyName || ''})` : '-';

    const pcText = v.prlmntNo ? `${v.prlmntNo} - ${v.prlmntName || ''}` : '-';
    const partText = v.partNumber ? `ভাগ নং ${v.partNumber} - ${v.partNameL1 || v.partName || ''}` : '-';
    const serialNo = v.partSerialNumber || '-';

    const district = v.districtValueL1 || v.districtValue || '-';
    const state = v.stateName || 'West Bengal';

    let mapLink = '';
    if (v.partLatLong || v.part_lat_long) {
      const coords = (v.partLatLong || v.part_lat_long).replace('-', ',');
      mapLink = `\n🧭 *বুথের গুগল ম্যাপস লোকেশন:*\nhttps://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coords)}`;
    }

    return `🗳️ *কম্পিউটারাইজড ভোটার তথ্য ও বুথ স্লিপ*
━━━━━━━━━━━━━━━━━━━━━━
🆔 *ভোটার আইডি (EPIC):* \`${v.epicNumber}\`
👤 *ভোটারের নাম:* *${displayName}*
👨‍👦 *অভিভাবক (${relTypeBn}):* ${displayRel}
🎂 *বয়স:* ${age} | *লিঙ্গ:* ${genderBn}
🏛️ *রাজ্য ও জেলা:* ${state}, ${district}

📍 *ভোট গ্রহণ কেন্দ্র ও বুথ তথ্য:*
🏢 *বুথ / ভোট কেন্দ্র:* *${boothFull}*
🗳️ *অংশ / ভাগ নম্বর (Part No):* *${partText}*
🔢 *ভোটার তালিকায় ক্রমিক নং:* *${serialNo}*
🏛️ *বিধানসভা কেন্দ্র (AC):* ${acText}
🏛️ *লোকসভা কেন্দ্র (PC):* ${pcText}${mapLink}

🖨️ *A4 প্রিন্ট আউট:* নিম্নে কম্পিউটারাইজড ভোটার তথ্য স্লিপ (PDF) সংযুক্ত করা হলো।
━━━━━━━━━━━━━━━━━━━━━━
_তথ্যসূত্র: Election Commission of India (voters.eci.gov.in) অনুযায়ী জনস্বার্থে প্রস্তুত। এটি কোনো অফিশিয়াল পরিচয়পত্র নয়।_`;
  }

  /**
   * Generate an official, computerized Voter Information Slip PDF
   * Returns absolute path to the generated PDF
   */
  async generateVoterSlipPdf(v) {
    if (!v || !v.epicNumber) return null;

    const epic = v.epicNumber;
    const safeEpic = epic.replace(/[\/\\?%*:|"<>]/g, '_');
    const outPdfPath = path.join(this.slipsDir, `${safeEpic}_Voter_Slip.pdf`);

    // Prepare text fields
    const nameEn = `${v.applicantFirstName || ''} ${v.applicantLastName || ''}`.trim() || v.fullName || '';
    const nameBn = v.fullNameL1 || `${v.applicantFirstNameL1 || ''} ${v.applicantLastNameL1 || ''}`.trim() || nameEn;
    const relEn = `${v.relationName || ''} ${v.relationLName || ''}`.trim() || v.relativeFullName || '';
    const relBn = v.relativeFullNameL1 || `${v.relationNameL1 || ''} ${v.relationLNameL1 || ''}`.trim() || relEn;
    const relType = v.relationType === 'FTHR' ? 'Father / পিতা' : v.relationType === 'HSBN' ? 'Husband / স্বামী' : v.relationType === 'MTHR' ? 'Mother / মাতা' : 'Guardian';

    const genderStr = v.gender === 'M' ? 'M / পুরুষ' : v.gender === 'F' ? 'F / মহিলা' : (v.gender || '-');
    const ageStr = v.age ? `${v.age} Yrs` : '-';

    const boothBuilding = v.psBuildingNameL1 || v.psbuildingName || '-';
    const boothAddress = v.buildingAddressL1 || v.buildingAddress || '';
    const boothFull = boothAddress && boothAddress !== boothBuilding ? `${boothBuilding}, ${boothAddress}` : boothBuilding;

    const acStr = v.acNumber ? `${v.acNumber} - ${v.asmblyNameL1 || v.asmblyName} (${v.asmblyName || ''})` : '-';
    const pcStr = v.prlmntNo ? `${v.prlmntNo} - ${v.prlmntName || ''}` : '-';
    const partStr = v.partNumber ? `Part ${v.partNumber} - ${v.partNameL1 || v.partName || ''}` : '-';
    const serialStr = String(v.partSerialNumber || '-');

    const districtStr = `${v.districtValueL1 || v.districtValue || ''} (${v.districtValue || ''})`.trim();
    const stateStr = `${v.stateName || 'West Bengal'} (${v.stateCd || 'S25'})`;

    // Coordinates for QR code
    let qrTarget = `https://electoralsearch.eci.gov.in/`;
    if (v.partLatLong || v.part_lat_long) {
      const coords = (v.partLatLong || v.part_lat_long).replace('-', ',');
      qrTarget = `https://www.google.com/maps/search/?api=1&query=${coords}`;
    }
    const qrDataUrl = await qrcode.toDataURL(qrTarget, { margin: 1, width: 140 });

    const width = 1200;
    const height = 1680;

    const svg = `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="headerGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#0b3c61"/>
          <stop offset="100%" stop-color="#1a5276"/>
        </linearGradient>
        <linearGradient id="epicBoxGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#fdfefe"/>
          <stop offset="100%" stop-color="#ebf5fb"/>
        </linearGradient>
      </defs>

      <!-- Background -->
      <rect width="100%" height="100%" fill="#ffffff"/>
      
      <!-- Outer Double Borders -->
      <rect x="25" y="25" width="1150" height="1630" fill="none" stroke="#1a5276" stroke-width="4" rx="12"/>
      <rect x="33" y="33" width="1134" height="1614" fill="none" stroke="#d4ac0d" stroke-width="2" rx="10"/>

      <!-- Header Banner -->
      <rect x="42" y="42" width="1116" height="150" fill="url(#headerGrad)" rx="8"/>
      <text x="600" y="95" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="bold" fill="#ffffff" text-anchor="middle">VOTER INFORMATION SLIP</text>
      <text x="600" y="135" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="bold" fill="#f4d03f" text-anchor="middle">কম্পিউটারাইজড ভোটার তথ্য ও বুথ সহায়িকা স্লিপ</text>
      <text x="600" y="168" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" fill="#d5dbdb" text-anchor="middle">National Electoral Search Data | Source: voters.eci.gov.in</text>

      <!-- EPIC Headline Box -->
      <rect x="55" y="215" width="1090" height="100" fill="url(#epicBoxGrad)" stroke="#aed6f1" stroke-width="2" rx="8"/>
      <text x="80" y="260" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="bold" fill="#1b4f72">ভোটার কার্ড নং (EPIC NO):</text>
      <text x="420" y="265" font-family="DejaVu Sans, Arial, sans-serif" font-size="36" font-weight="bold" fill="#c0392b">${this.escapeXml(epic)}</text>
      <text x="80" y="295" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#7f8c8d">National Electoral Roll Verification Reference Code: ${this.escapeXml(v.id || epic)}</text>
      <image href="${qrDataUrl}" x="1000" y="222" width="85" height="85"/>

      <!-- Section 1: Voter Identity Table -->
      <rect x="55" y="340" width="1090" height="42" fill="#2980b9" rx="6"/>
      <text x="75" y="368" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="bold" fill="#ffffff">১. ভোটারের ব্যক্তিগত বিবরণ (VOTER PERSONAL DETAILS)</text>

      <g transform="translate(55, 395)">
        <!-- Row 1: Name -->
        <rect x="0" y="0" width="320" height="50" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="32" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">ভোটারের নাম / Name:</text>
        <rect x="320" y="0" width="770" height="50" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="32" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold" fill="#1a5276">${this.escapeXml(nameBn)} / ${this.escapeXml(nameEn)}</text>

        <!-- Row 2: Relative Name -->
        <rect x="0" y="50" width="320" height="50" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="82" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">অভিভাবকের নাম (${this.escapeXml(relType)}):</text>
        <rect x="320" y="50" width="770" height="50" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="82" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" fill="#2c3e50">${this.escapeXml(relBn)} / ${this.escapeXml(relEn)}</text>

        <!-- Row 3: Age & Gender -->
        <rect x="0" y="100" width="320" height="50" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="132" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">বয়স ও লিঙ্গ (Age / Gender):</text>
        <rect x="320" y="100" width="770" height="50" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="132" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" fill="#2c3e50">${this.escapeXml(ageStr)} | লিঙ্গ: ${this.escapeXml(genderStr)}</text>

        <!-- Row 4: State & District -->
        <rect x="0" y="150" width="320" height="50" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="182" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">রাজ্য ও জেলা (State / District):</text>
        <rect x="320" y="150" width="770" height="50" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="182" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" fill="#2c3e50">${this.escapeXml(stateStr)}, ${this.escapeXml(districtStr)}</text>
      </g>

      <!-- Section 2: Polling Station & Booth Details Table -->
      <rect x="55" y="630" width="1090" height="42" fill="#2980b9" rx="6"/>
      <text x="75" y="658" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="bold" fill="#ffffff">২. ভোট গ্রহণ কেন্দ্র ও বুথ বিবরণ (POLLING STATION &amp; BOOTH DETAILS)</text>

      <g transform="translate(55, 685)">
        <!-- Row 1: Booth Building -->
        <rect x="0" y="0" width="320" height="55" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="34" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">ভোট কেন্দ্র (Polling Station):</text>
        <rect x="320" y="0" width="770" height="55" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="34" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold" fill="#922b21">${this.escapeXml(boothFull)}</text>

        <!-- Row 2: Part No & Name -->
        <rect x="0" y="55" width="320" height="55" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="89" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">অংশ / ভাগ নং (Part No &amp; Name):</text>
        <rect x="320" y="55" width="770" height="55" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="89" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold" fill="#1b4f72">${this.escapeXml(partStr)}</text>

        <!-- Row 3: Serial No in Electoral Roll -->
        <rect x="0" y="110" width="320" height="55" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="144" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">ভোটার তালিকায় ক্রমিক নং (SL No):</text>
        <rect x="320" y="110" width="770" height="55" fill="#fff9e6" stroke="#f9e79f"/>
        <text x="340" y="147" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" font-weight="bold" fill="#d35400">${this.escapeXml(serialStr)}</text>

        <!-- Row 4: Assembly Constituency -->
        <rect x="0" y="165" width="320" height="55" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="199" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">বিধানসভা কেন্দ্র (AC):</text>
        <rect x="320" y="165" width="770" height="55" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="199" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="bold" fill="#2c3e50">${this.escapeXml(acStr)}</text>

        <!-- Row 5: Parliamentary Constituency -->
        <rect x="0" y="220" width="320" height="55" fill="#eaf2f8" stroke="#d4e6f1"/>
        <text x="20" y="254" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="bold" fill="#154360">লোকসভা কেন্দ্র (PC):</text>
        <rect x="320" y="220" width="770" height="55" fill="#ffffff" stroke="#d4e6f1"/>
        <text x="340" y="254" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="bold" fill="#2c3e50">${this.escapeXml(pcStr)}</text>
      </g>

      <!-- Section 3: Booth Navigation & Verification Box -->
      <rect x="55" y="1005" width="1090" height="150" fill="#fdfefe" stroke="#d5dbdb" stroke-width="2" rx="8"/>
      <image href="${qrDataUrl}" x="80" y="1020" width="120" height="120"/>
      <text x="230" y="1055" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="bold" fill="#154360">ভোট কেন্দ্রের গুগল ম্যাপস ও ডিজিটাল ভেরিফিকেশন</text>
      <text x="230" y="1085" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#34495e">মোবাইল ক্যামেরা দিয়ে QR কোডটি স্ক্যান করলে সরাসরি ভোট কেন্দ্রের সঠিক লোকেশন ও রুট ম্যাপ পাওয়া যাবে।</text>
      <text x="230" y="1115" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" fill="#7f8c8d">ভোট গ্রহণ কেন্দ্র কোর্ডিনেটস: ${this.escapeXml(v.partLatLong || v.part_lat_long || 'N/A')}</text>
      <text x="230" y="1140" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" fill="#27ae60">✓ Election Commission of India National Database Verified</text>

      <!-- Section 4: Polling Day Instructions & Statutory Notes -->
      <rect x="55" y="1185" width="1090" height="260" fill="#fcf3cf" stroke="#f9e79f" stroke-width="2" rx="8"/>
      <text x="80" y="1225" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold" fill="#7d6608">ভোটারদের জন্য জরুরি নির্দেশনাবলী (Important Instructions):</text>
      <text x="80" y="1260" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#4d5656">১. ভোট দিতে যাওয়ার সময় আপনার মূল ভোটার সচিত্র পরিচয়পত্র (Original EPIC) অথবা নির্বাচন কমিশন অনুমোদিত বিকল্প পরিচয়পত্র সাথে রাখুন।</text>
      <text x="80" y="1295" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#4d5656">২. আপনার ভোট কক্ষের প্রিসাইডিং অফিসারের সুবিধার্থে ভোটার তালিকায় আপনার ক্রমিক নম্বর (${this.escapeXml(serialStr)}) ও অংশ নম্বর (${this.escapeXml(v.partNumber || '-')}) প্রস্তুত রাখুন।</text>
      <text x="80" y="1330" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#4d5656">৩. ভোট কেন্দ্রের ১০০ মিটারের মধ্যে যেকোনো ধরণের প্রচার বা মোবাইল ফোন ব্যবহার কঠোরভাবে নিষিদ্ধ।</text>
      <text x="80" y="1365" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" font-weight="bold" fill="#b03a2e">Note 1: This output is computer generated and is provided only for the information of the voter.</text>
      <text x="80" y="1395" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" font-weight="bold" fill="#b03a2e">Note 2: This is an informational slip and not an official standalone identity document.</text>
      <text x="80" y="1425" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" fill="#7f8c8d">Generated via Automated WhatsApp Assistant Engine on ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</text>

      <!-- Footer Stamp -->
      <line x1="55" y1="1475" x2="1145" y2="1475" stroke="#bdc3c7" stroke-width="1.5"/>
      <text x="600" y="1515" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="bold" fill="#1a5276" text-anchor="middle">COMPUTERIZED VOTER INFORMATION SLIP (FOR VOTER ASSISTANCE ONLY)</text>
      <text x="600" y="1545" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" fill="#7f8c8d" text-anchor="middle">Data Source: voters.eci.gov.in | Toll-Free Voter Helpline: 1950 | Not an official identity document</text>
    </svg>
    `;

    try {
      const pngBuf = await sharp(Buffer.from(svg)).png().toBuffer();
      const pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([595.28, 841.89]); // Standard A4

      const pngImage = await pdfDoc.embedPng(pngBuf);
      page.drawImage(pngImage, {
        x: 0,
        y: 0,
        width: 595.28,
        height: 841.89
      });

      const pdfBytes = await pdfDoc.save();
      fs.writeFileSync(outPdfPath, pdfBytes);
      logger.info(`[VoterService] Generated printable A4 Voter Slip PDF: ${outPdfPath} (${pdfBytes.length} bytes)`);
      return outPdfPath;
    } catch (err) {
      logger.error(`[VoterService] PDF Generation Error: ${err.message}`);
      return null;
    }
  }

  escapeXml(unsafe) {
    if (unsafe == null) return '';
    return String(unsafe)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
}

module.exports = new VoterService();
