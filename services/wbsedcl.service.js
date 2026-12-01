/**
 * WBSEDCL (West Bengal State Electricity Distribution Company Limited)
 * Automated Live Bill Fetching & Payment Inspection Service
 * 
 * Features:
 * - 100% automated captcha resolution via Google Gemini Vision
 * - Reverse-engineered AES-128-CBC payload decryption
 * - Supports all 9-digit WBSEDCL consumer IDs across West Bengal
 * - Formats Bengali & English WhatsApp response cards with due dates & rebate amounts
 */

const crypto = require('crypto');
const { execSync } = require('child_process');
const logger = require('../utils/logger');

// Official WBSEDCL Portal AES keys from onlinepay portal
const AES_KEY_B64 = 'w5h5yPKnzC02hiUVRbNdEw==';
const AES_IV_B64 = 'RV3MkBNWkjE4nhPWArgmjg==';

class WbsedclService {
  constructor() {
    this.cache = new Map(); // consumerId -> { data, timestamp }
    this.cacheTtlMs = 5 * 60 * 1000; // 5-minute in-memory cache
    this.lastQueriedBill = null;
  }

  /**
   * Extract 9-digit WBSEDCL Consumer ID from text
   */
  extractConsumerId(text) {
    if (!text || typeof text !== 'string') return null;
    const match = text.match(/\b([1-3]\d{8})\b/);
    return match ? match[1] : null;
  }

  /**
   * Determine if message is related to WBSEDCL electricity bill
   */
  isWbsedclQuery(text) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.toLowerCase();
    if (this.extractConsumerId(text)) return true;
    return /(?:wbsedcl|electricity\s*bill|electric\s*bill|current\s*bill|consumer\s*id|কারেন্ট\s*বিল|বিদ্যুৎ\s*বিল|ইলেকট্রিক\s*বিল|কনজিউমার\s*আইডি)/i.test(clean);
  }

  /**
   * Generate Ground Truth Prompt for Gemini Grounding
   */
  async getWbsedclLivePrompt(queryText) {
    const consumerId = this.extractConsumerId(queryText);
    if (!consumerId) return null;
    const res = await this.fetchBill(consumerId);
    if (!res || !res.success) return null;

    let feed = `[AUTHENTIC VERIFIED REAL-TIME WBSEDCL LIVE BILL DATA - GROUND TRUTH DIRECT FROM WBSEDCL SERVER]:\n`;
    feed += `Consumer ID: ${res.consumerId}\n`;
    feed += `Consumer Name: ${res.consumerName}\n`;
    feed += `Customer Care Center (CCC): ${res.cccName}\n`;
    feed += `Installation Number: ${res.installationNo}\n`;
    feed += `Mobile Number: ${res.mobileNo}\n`;
    feed += `Bill Cycle: ${res.billCycle}\n`;
    feed += `Total Unpaid Months: ${res.bills.length}\n`;
    if (res.bills.length > 0) {
      feed += `Unpaid Bills Breakdown:\n`;
      res.bills.forEach(b => {
        feed += `- Month: ${b.month} | Due Date: ${b.dueDate} | Amount: Rs. ${b.amount} | With Rebate: Rs. ${b.rebateAmount}\n`;
      });
      feed += `Total Amount Payable with Online Rebate: Rs. ${res.totalPayable}\n`;
    } else {
      feed += `Status: All previous bills are paid! Zero outstanding bills.\n`;
    }
    feed += `Payment Portal Link: https://portal.wbsedcl.in/onlinepay/OnlineBillPay.jsp\n\n`;
    feed += `STRICT INSTRUCTION: Output ONLY the real data above. You MUST use the exact Consumer Name "${res.consumerName}" and exact amounts above. DO NOT invent or change names or amounts. Reply politely in natural Bengali (or English if user asked in English). If user asked for a PDF, printout, or slip, warmly confirm that the official A4 printable PDF bill slip is generated and attached to this chat for printout!`;
    return feed;
  }
  /**
   * Decrypt WBSEDCL AES-128-CBC payload
   */
  decryptPayload(cipherTextB64) {
    if (!cipherTextB64 || typeof cipherTextB64 !== 'string') return '';
    try {
      const key = Buffer.from(AES_KEY_B64, 'base64');
      const iv = Buffer.from(AES_IV_B64, 'base64');
      const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
      let decrypted = decipher.update(cipherTextB64, 'base64', 'utf8');
      decrypted += decipher.final('utf8');
      return decrypted;
    } catch (err) {
      logger.error(`[WBSEDCL Decrypt Error]: ${err.message}`);
      return '';
    }
  }

  /**
   * Download captcha image buffer using curl to bypass SAP KM keep-alive issues
   */
  async downloadCaptchaBuffer(cpath) {
    for (let p = 0; p < 8; p++) {
      try {
        const buf = execSync(`curl -s "https://portal.wbsedcl.in${cpath}"`, { timeout: 4000 });
        if (buf && buf.length > 1000) {
          return buf;
        }
      } catch (e) { }
      await new Promise(r => setTimeout(r, 600));
    }
    return null;
  }

  /**
   * Solve 6-digit WBSEDCL Captcha using Gemini Vision
   */
  async solveCaptcha(imgBuf, apiKey = null) {
    try {
      const geminiService = require('./gemini.service');
      let keys = [];
      if (apiKey) {
        keys = [apiKey];
      } else if (typeof geminiService.getRotatedApiKeys === 'function') {
        keys = await geminiService.getRotatedApiKeys();
      } else if (typeof geminiService.getGlobalAdminKeys === 'function') {
        keys = await geminiService.getGlobalAdminKeys();
      }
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
        const key = keys[i];
        if (!key || !key.startsWith('AIza')) continue;
        const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;

        for (const model of models) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{
                  role: 'user',
                  parts: [
                    { text: 'Read the exact 6 digits in this captcha image. Output ONLY the 6 digits, nothing else. No spaces, no letters.' },
                    { inlineData: { mimeType: 'image/jpeg', data: imgBuf.toString('base64') } }
                  ]
                }],
                generationConfig: { temperature: 0.0, maxOutputTokens: 20 }
              })
            });

            if (!res.ok) {
              const errJson = await res.json().catch(() => ({}));
              logger.warn(`[WBSEDCL Captcha Gemini Status ${res.status}] Model: ${model} | Key: ${keyMasked}: ${JSON.stringify(errJson)}`);
              continue;
            }

            const data = await res.json();
            const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const digitsOnly = rawText.trim().replace(/\D/g, '');
            if (digitsOnly.length === 6) {
              logger.info(`[WBSEDCL Captcha Solved] ✓ Answer: "${digitsOnly}" | Model: ${model} | Key: ${keyMasked}`);
              return digitsOnly;
            }
          } catch (errOne) {
            logger.warn(`[WBSEDCL Captcha Try Error]: ${errOne.message}`);
          }
        }
      }
      return null;
    } catch (err) {
      logger.error(`[WBSEDCL Captcha Solve Error]: ${err.message}`);
      return null;
    }
  }

  /**
   * Fetch Live WBSEDCL Electricity Bill Details for any 9-digit Consumer ID
   * @param {string|number} consumerId
   * @param {number} maxAttempts
   * @returns {Promise<object>}
   */
  async fetchBill(consumerId, maxAttempts = 3) {
    const cleanId = String(consumerId || '').trim().replace(/\D/g, '');
    if (!cleanId || cleanId.length !== 9) {
      return {
        success: false,
        error: 'Invalid Consumer ID. WBSEDCL Consumer ID must be strictly 9 digits (যেমন: 203006038).'
      };
    }

    // Check in-memory cache (5-minute TTL)
    const cached = this.cache.get(cleanId);
    if (cached && (Date.now() - cached.timestamp < this.cacheTtlMs)) {
      logger.info(`[WBSEDCL Service] Returning cached bill details for Consumer ID: ${cleanId}`);
      this.lastQueriedBill = cached.data;
      return cached.data;
    }

    logger.info(`[WBSEDCL Service] Starting live bill lookup for Consumer ID: ${cleanId}`);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        // Step 1: Session Init
        const initRes = await fetch('https://portal.wbsedcl.in/onlinepay/OnlineBillPay.jsp', {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          }
        });
        const rawCookies = initRes.headers.getSetCookie();
        const cookieHeader = rawCookies.map(c => c.split(';')[0]).join('; ');

        // Step 2: Request Captcha
        const captchaRes = await fetch('https://portal.wbsedcl.in/onlinepay/BillPayment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'Cookie': cookieHeader,
            'Referer': 'https://portal.wbsedcl.in/onlinepay/OnlineBillPay.jsp',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: 'mode=CAPTCHA'
        });
        const cpath = (await captchaRes.text()).trim();
        if (!cpath || !cpath.includes('.jpg')) {
          logger.warn(`[WBSEDCL Attempt ${attempt}] Invalid captcha path returned: "${cpath}"`);
          continue;
        }

        // Step 3: Download Captcha Image
        const imgBuf = await this.downloadCaptchaBuffer(cpath);
        if (!imgBuf) {
          logger.warn(`[WBSEDCL Attempt ${attempt}] Captcha download timed out`);
          continue;
        }

        // Step 4: Solve Captcha via Gemini Vision
        const captchaText = await this.solveCaptcha(imgBuf);
        if (!captchaText) {
          logger.warn(`[WBSEDCL Attempt ${attempt}] Gemini failed to resolve 6 digits`);
          continue;
        }

        // Step 5: Post VERIFY with Consumer ID and Solved Captcha
        const verifyRes = await fetch('https://portal.wbsedcl.in/onlinepay/BillPayment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'Cookie': cookieHeader,
            'Referer': 'https://portal.wbsedcl.in/onlinepay/OnlineBillPay.jsp',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: `conId=${cleanId}&captcha=${encodeURIComponent(captchaText)}&mode=VERIFY`
        });

        const encResponse = (await verifyRes.text()).trim();
        const decrypted = this.decryptPayload(encResponse);

        if (!decrypted || decrypted.includes('Invalid Captcha')) {
          logger.info(`[WBSEDCL Attempt ${attempt}] Captcha rejected by server ("${captchaText}"), retrying...`);
          continue;
        }

        if (decrypted.includes('This is an invalid Consumer ID')) {
          return {
            success: false,
            error: `WBSEDCL রেকর্ড অনুযায়ী Consumer ID: ${cleanId} পাওয়া যায়নি অথবা এই নম্বরটিতে কোনো অনলাইন তথ্য উপলব্ধ নেই।`
          };
        }

        // Successfully fetched & decrypted!
        logger.info(`[WBSEDCL Success] Successfully fetched bill details for Consumer ID: ${cleanId}`);

        const parts = decrypted.split('&');
        const billsRaw = parts[0] ? parts[0].split('#') : [];
        const metaParts = parts[1] ? parts[1].split('#') : [];
        const contactParts = parts[5] ? parts[5].split('#') : [];

        const consumerName = metaParts[6] || 'N/A';
        const cccName = metaParts[9] || 'N/A';
        const installationNo = metaParts[3] || 'N/A';
        const mobileNo = contactParts[0] || 'N/A';
        const emailId = contactParts[1] || 'N/A';
        const billCycle = metaParts[7] === 'Q' ? 'Quarterly (ত্রৈমাসিক)' : (metaParts[7] || 'Monthly');

        const outstandingBills = [];
        let totalPayable = 0;
        let totalRebate = 0;

        billsRaw.forEach((bStr, idx) => {
          const cols = bStr.split('*');
          if (cols.length >= 4) {
            const rebateAmt = parseFloat(cols[0]) || 0;
            const grossAmt = Math.ceil(rebateAmt);
            const dueDate = cols[1];
            const invoiceNo = cols[2];
            const month = cols[3];
            totalPayable += grossAmt;
            totalRebate += rebateAmt;

            outstandingBills.push({
              billNumber: idx + 1,
              month,
              dueDate,
              invoiceNo,
              amount: grossAmt,
              rebateAmount: rebateAmt
            });
          }
        });

        // The WBSEDCL server calculates the exact total discounted payable amount in metaParts[1] or parts[3]
        const serverOnlinePayable = parseFloat(metaParts[1]) || parseFloat(parts[3]) || 0;
        const finalPayable = serverOnlinePayable > 0 ? serverOnlinePayable : totalPayable;

        // Generate friendly formatted summary for WhatsApp
        let formattedText = `⚡ *WBSEDCL ইলেকট্রিসিটি বিল বিবরণী*\n\n`;
        formattedText += `👤 *গ্রাহকের নাম:* ${consumerName}\n`;
        formattedText += `🔢 *কনজিউমার আইডি:* ${cleanId}\n`;
        formattedText += `🏢 *কাস্টমার কেয়ার সেন্টার (CCC):* ${cccName}\n`;
        formattedText += `⚙️ *ইনস্টলেশন নম্বর:* ${installationNo}\n`;
        formattedText += `📱 *রেজিস্টার্ড মোবাইল:* ${mobileNo}\n`;
        formattedText += `📅 *বিল টাইপ:* ${billCycle}\n`;
        formattedText += `──────────────────────\n`;

        if (outstandingBills.length === 0) {
          formattedText += `✅ *কোনো বকেয়া বিল নেই!* আপনার সমস্ত পূর্ববর্তী বিল পরিশোধিত আছে।\n`;
        } else {
          formattedText += `📋 *বকেয়া বিলের তালিকা (${outstandingBills.length} টি মাস):*\n\n`;
          outstandingBills.forEach(b => {
            formattedText += `🔹 *মাস:* ${b.month}\n`;
            formattedText += `   • *পরিশোধের শেষ তারিখ (Due Date):* ${b.dueDate}\n`;
            formattedText += `   • *নির্ধারিত বিল:* ₹${b.amount}\n`;
            if (b.rebateAmount && b.rebateAmount < b.amount) {
              formattedText += `   • *রিবেট সহ প্রদেয়:* ₹${b.rebateAmount.toFixed(2)}\n`;
            }
            formattedText += `\n`;
          });
          formattedText += `──────────────────────\n`;
          formattedText += `💰 *সর্বমোট প্রদেয় বিল:* ₹${Math.round(finalPayable)}\n`;
          formattedText += `ℹ️ _(অনলাইন রিবেট সহ সর্বমোট প্রদেয় পরিমাণ)_\n`;
        }

        formattedText += `\n🔗 *অনলাইন পেমেন্ট লিঙ্ক:* https://portal.wbsedcl.in/onlinepay/OnlineBillPay.jsp`;

        const billDataResult = {
          success: true,
          consumerId: cleanId,
          consumerName,
          cccName,
          installationNo,
          mobileNo,
          emailId,
          billCycle,
          bills: outstandingBills,
          totalPayable: Math.round(finalPayable),
          grossPayable: totalPayable,
          totalRebate: Math.round(totalRebate),
          formattedText
        };

        // Cache the result for 5 minutes
        this.cache.set(cleanId, {
          data: billDataResult,
          timestamp: Date.now()
        });
        this.lastQueriedBill = billDataResult;

        return billDataResult;
      } catch (err) {
        logger.error(`[WBSEDCL Service Attempt ${attempt} Error]: ${err.message}`);
      }
    }

    return {
      success: false,
      error: 'WBSEDCL সার্ভার ব্যস্ত থাকায় সাময়িকভাবে বিলের তথ্য পাওয়া যায়নি। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
    };
  }

  /**
   * Check if user message requests a PDF / printout
   */
  isPdfRequested(text) {
    if (!text || typeof text !== 'string') return false;
    return /(?:pdf|print|printout|slip|receipt|রসিদ|রিসিট|স্লিপ|পিডিএফ|প্রিন্ট|কাগজ)/i.test(text);
  }

  /**
   * Generate Printable A4 PDF for WBSEDCL Electricity Bill
   * @param {object} billData
   * @returns {string|null} path to generated PDF
   */
  generateBillPdf(billData) {
    if (!billData || !billData.consumerId) return null;
    const path = require('path');
    const { execSync } = require('child_process');

    const {
      consumerId,
      consumerName,
      cccName,
      installationNo,
      mobileNo,
      billCycle,
      bills = [],
      totalPayable,
      grossPayable
    } = billData;

    const tmpDir = process.env.TEMP_DIR || '/tmp';
    const outPdf = path.join(tmpDir, `WBSEDCL_Bill_${consumerId}.pdf`);
    const outHtml = path.join(tmpDir, `WBSEDCL_Bill_${consumerId}.html`);

    const rows = (bills && bills.length > 0) ? bills.map((b, i) => `
      <tr>
        <td style="text-align: center;">${i + 1}</td>
        <td style="font-weight: bold; color: #0056b3;">${b.month}</td>
        <td style="text-align: center;">${b.dueDate}</td>
        <td style="text-align: right;">₹${b.amount ? b.amount.toFixed(2) : '0.00'}</td>
        <td style="text-align: right; color: #166534; font-weight: bold;">₹${b.rebateAmount ? b.rebateAmount.toFixed(2) : (b.amount ? b.amount.toFixed(2) : '0.00')}</td>
      </tr>
    `).join('') : '<tr><td colspan="5" style="text-align:center; padding:15px; color:#166534; font-weight:bold;">সকল বিল পরিশোধিত (No Outstanding Bills)</td></tr>';

    const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>WBSEDCL Bill - ${consumerId}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Mukti', 'Lohit Bengali', sans-serif; color: #1e293b; margin: 0; padding: 0; background: #fff; }
  .bill-container { border: 2px solid #0284c7; border-radius: 8px; padding: 20px; }
  .header { border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 16px; text-align: center; }
  .company-title { font-size: 18px; font-weight: 800; color: #0369a1; text-transform: uppercase; letter-spacing: 0.5px; }
  .sub-title { font-size: 13px; font-weight: 600; color: #475569; margin-top: 4px; }
  .shop-banner { background: #f0fdf4; border: 1px solid #86efac; border-radius: 4px; padding: 4px 10px; display: inline-block; font-size: 11px; font-weight: bold; color: #166534; margin-top: 8px; }
  
  .grid-table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  .grid-table td { padding: 8px 12px; font-size: 12px; border: 1px solid #e2e8f0; }
  .grid-label { background: #f8fafc; font-weight: bold; color: #475569; width: 25%; }
  .grid-value { font-weight: 600; color: #0f172a; width: 25%; }

  .bill-table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 16px; }
  .bill-table th { background: #0284c7; color: #ffffff; padding: 10px 8px; font-size: 12px; text-align: left; font-weight: 700; border: 1px solid #0284c7; }
  .bill-table td { padding: 9px 8px; font-size: 12px; border: 1px solid #cbd5e1; }
  .bill-table tr:nth-child(even) { background: #f8fafc; }

  .instructions { background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; padding: 10px 14px; font-size: 11px; color: #92400e; margin-bottom: 16px; line-height: 1.5; }
  .footer { border-top: 1px dashed #cbd5e1; padding-top: 10px; text-align: center; font-size: 10px; color: #64748b; }
</style>
</head>
<body>
  <div class="bill-container">
    <div class="header">
      <div class="company-title">WEST BENGAL STATE ELECTRICITY DISTRIBUTION COMPANY LIMITED</div>
      <div class="sub-title">ইলেকট্রিসিটি বিল পেমেন্ট স্লিপ ও বিবরণী (ONLINE BILL PAYMENT ADVICE)</div>
      <div class="shop-banner">Digital CSC & Customer Helpdesk: Avinandan eServices</div>
    </div>

    <table class="grid-table">
      <tr>
        <td class="grid-label">গ্রাহকের নাম (Name):</td>
        <td class="grid-value" style="font-size: 13px; color: #0369a1;">${consumerName}</td>
        <td class="grid-label">কনজিউমার আইডি (Con ID):</td>
        <td class="grid-value" style="font-size: 14px; color: #b91c1c;">${consumerId}</td>
      </tr>
      <tr>
        <td class="grid-label">কাস্টমার কেয়ার সেন্টার (CCC):</td>
        <td class="grid-value">${cccName}</td>
        <td class="grid-label">ইনস্টলেশন নম্বর:</td>
        <td class="grid-value">${installationNo}</td>
      </tr>
      <tr>
        <td class="grid-label">মোবাইল নম্বর:</td>
        <td class="grid-value">${mobileNo}</td>
        <td class="grid-label">বিলিং টাইপ (Bill Cycle):</td>
        <td class="grid-value">${billCycle}</td>
      </tr>
    </table>

    <div style="font-size: 13px; font-weight: bold; color: #0284c7; margin-bottom: 6px;">
      • বকেয়া বিলের তালিকা ও মাসওয়ারি বিবরণ (Outstanding Unpaid Bills):
    </div>

    <table class="bill-table">
      <thead>
        <tr>
          <th style="width: 8%; text-align: center;">ক্র নং</th>
          <th style="width: 24%;">বিল মাস (Billing Month)</th>
          <th style="width: 26%; text-align: center;">পরিশোধের শেষ তারিখ (Due Date)</th>
          <th style="width: 20%; text-align: right;">সাধারণ বিল</th>
          <th style="width: 22%; text-align: right;">অনলাইন রিবেট সহ</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>

    <table style="width: 100%; margin-bottom: 16px;">
      <tr>
        <td style="background: #f0fdf4; border: 2px solid #22c55e; border-radius: 6px; padding: 12px 18px;">
          <div style="font-size: 12px; font-weight: bold; color: #166534;">
            সর্বমোট প্রদেয় বিল (Net Payable Amount with Online Rebate):
          </div>
          <div style="font-size: 26px; font-weight: 800; color: #15803d; margin-top: 2px;">
            ₹${totalPayable}.00
          </div>
          <div style="font-size: 11px; color: #475569; margin-top: 3px;">
            ধার্যকৃত বিল: ₹${grossPayable || totalPayable}.00 | 
            সময়মত অনলাইন পরিশোধে রিবেট সাশ্রয়: <b style="color: #0369a1;">₹${(grossPayable - totalPayable) > 0 ? (grossPayable - totalPayable) : 0}.00</b>
          </div>
        </td>
      </tr>
    </table>

    <div class="instructions">
      <b>অনলাইন পেমেন্ট সংক্রান্ত জরুরি তথ্য:</b><br>
      • উক্ত বিলের অর্থ WBSEDCL অনলাইন পোর্টাল (portal.wbsedcl.in) অথবা নিকটবর্তী গ্রাহক সেবা কেন্দ্র / CSC-র মাধ্যমে পরিশোধ করা যাবে।<br>
      • প্রদেয় তারিখের (Due Date) মধ্যে পরিশোধ করলে প্রতি মাসের বিলে নির্দিষ্ট অনলাইন রিবেট সুবিধা প্রযোজ্য থাকবে।<br>
      • অফিসিয়াল পোর্টাল লিঙ্ক: https://portal.wbsedcl.in/onlinepay/OnlineBillPay.jsp
    </div>

    <div class="footer">
      ⚠️ <i>এটি WBSEDCL সার্ভার থেকে সরাসরি সংগৃহীত কম্পিউটারাইজড বিল তথ্য স্লিপ। প্রিন্ট ও রেফারেন্সের জন্য তৈরি।</i><br>
      প্রিন্ট প্রস্তুতের তারিখ: <b>${nowStr}</b> | Powered by <b>Avinandan eServices AI Assistant</b>
    </div>
  </div>
</body>
</html>`;

    try {
      fs.writeFileSync(outHtml, html);
      execSync(`wkhtmltopdf --enable-local-file-access --page-size A4 --margin-top 10mm --margin-bottom 10mm --margin-left 10mm --margin-right 10mm "${outHtml}" "${outPdf}"`, { stdio: 'ignore' });
      if (fs.existsSync(outPdf) && fs.statSync(outPdf).size > 1000) {
        return outPdf;
      }
    } catch (err) {
      logger.error(`[WBSEDCL PDF Generation Error]: ${err.message}`);
    }
    return null;
  }
}

module.exports = new WbsedclService();

