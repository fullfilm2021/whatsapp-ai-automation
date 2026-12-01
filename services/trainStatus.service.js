/**
 * Real-Time Indian Railways Live Train Running Status Engine
 * 100% Free, Zero-Quota, Zero External API Key, Ultra-Fast Live Status
 * Powered by Live ConfirmTkt Railway Engine + Gemini AI WhatsApp Integration
 */

const https = require('https');
const crypto = require('crypto');
let logger = console;
try {
  logger = require('../utils/logger');
} catch (e) {
  logger = console;
}

class TrainStatusService {
  constructor() {
    this.cache = new Map(); // trainNo_doj -> { data, timestamp }
    this.cacheTtlMs = 60 * 1000; // 1 minute in-memory cache
    this.nameCache = new Map(); // trainNo -> trainName
  }

  /**
   * Convert Bengali numerals (০-৯) to standard English numerals (0-9)
   */
  convertBengaliNumerals(str) {
    if (!str || typeof str !== 'string') return '';
    const bengaliNums = {
      '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
      '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
    };
    return str.replace(/[০-৯]/g, char => bengaliNums[char] || char);
  }

  /**
   * Helper to make HTTPS GET request with JSON response
   */
  _fetchJson(url, customHeaders = {}) {
    return new Promise((resolve) => {
      try {
        const parsed = new URL(url);
        const req = https.get({
          hostname: parsed.hostname,
          path: parsed.pathname + parsed.search,
          headers: {
            'User-Agent': 'okhttp/4.9.2',
            'Accept': 'application/json, text/plain, */*',
            ...customHeaders
          },
          timeout: 9000
        }, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve(JSON.parse(data));
              } catch (e) {
                resolve(null);
              }
            } else {
              resolve(null);
            }
          });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
      } catch (err) {
        resolve(null);
      }
    });
  }

  /**
   * Extract 5-digit Indian Railway train number from text
   * Handles English and Bengali digits, prefixes like "train", "status", etc.
   * Excludes 10-digit PNRs and phone numbers.
   * @param {string} text
   * @returns {string|null}
   */
  extractTrainNumber(text) {
    if (!text || typeof text !== 'string') return null;
    const normalized = this.convertBengaliNumerals(text);

    // 1. Explicit Train prefix: "train 12301", "train no 12301", "ট্রেন 12301", "ট্রেন নম্বর 12301"
    const explicitMatch = normalized.match(/(?:train|ট্রেন|গাডী|গাড়ি)(?:টি|টা|টির|টার|এর|র)?\s*(?:no|number|num|নম্বর|নং)?[:\s-]*([0-9]{5})\b/i);
    if (explicitMatch && explicitMatch[1]) {
      return explicitMatch[1];
    }

    // 2. Status prefix: "live status 12301", "running status 12301", "status 12301", "spot 12301"
    const statusMatch = normalized.match(/(?:live|running|spot|status|স্ট্যাটাস|অবস্থান|খোঁজ)\s*(?:of|train)?[:\s-]*([0-9]{5})\b/i);
    if (statusMatch && statusMatch[1]) {
      return statusMatch[1];
    }

    // 3. Suffix match: "12301 train", "12301 live status", "12301 ট্রেন", "12301 ট্রেনটা"
    const suffixMatch = normalized.match(/\b([0-9]{5})\s*(?:train|status|live|running|স্ট্যাটাস|ট্রেন|গাডী|গাড়ি)(?:টি|টা|টির|টার|এর|র)?\b/i);
    if (suffixMatch && suffixMatch[1]) {
      return suffixMatch[1];
    }

    // 4. Exact 5-digit standalone number
    const trimmed = normalized.trim();
    if (/^[0-9]{5}$/.test(trimmed)) {
      return trimmed;
    }

    // 5. Standalone 5-digit number in sentence (ensure not part of a longer number like 10-digit PNR or phone)
    if (!/(?:pnr|ticket|টিকিট|টকেট|\+91|tel|phone|ph|mob|call|ফোন|মোবাইল)/i.test(normalized)) {
      const generalMatch = normalized.match(/(?<!\d)([0-9]{5})(?!\d)/);
      if (generalMatch && generalMatch[1]) {
        // Also check if text contains railway intent or train mention
        if (this.isTrainStatusQuery(normalized)) {
          return generalMatch[1];
        }
      }
    }

    return null;
  }

  /**
   * Check if text is a train live status / location query
   * @param {string} text
   * @returns {boolean}
   */
  isTrainStatusQuery(text) {
    if (!text || typeof text !== 'string') return false;
    const clean = this.convertBengaliNumerals(text).toLowerCase();

    // If PNR keyword is present with 10 digits, it's a PNR query, not a live train status query
    if (/(?:pnr|পিএনআর)/i.test(clean) && /\b[1-9]\d{9}\b/.test(clean)) {
      return false;
    }

    return /(?:live\s*status|running\s*status|spot\s*train|train\s*status|train\s*running|train\s*location|(?:ট্রেন|গাডী|গাড়ি)(?:টি|টা|টির|টার|এর|র)?\s*(?:এখন)?\s*কোথায়|ট্রেন|স্ট্যাটাস|রানিং\s*স্ট্যাটাস|লাইভ\s*স্ট্যাটাস|কখন\s*আসবে|কত\s*লেট|লেট\s*চলছে|প্ল্যাটফর্ম|platform\s*no|ট্রেন\s*নম্বর|ট্রেন\s*শিডিউল|train\s*schedule)/i.test(clean);
  }

  /**
   * Format today's date in DD-MM-YYYY format for IRCTC/ConfirmTkt
   */
  getTodayDoj() {
    // Return current Indian Standard Time (IST) date
    const now = new Date();
    const istOffset = 5.5 * 60 * 60 * 1000;
    const istDate = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + istOffset);
    const day = String(istDate.getDate()).padStart(2, '0');
    const month = String(istDate.getMonth() + 1).padStart(2, '0');
    const year = istDate.getFullYear();
    return `${day}-${month}-${year}`;
  }

  /**
   * Fetch train name by 5-digit train number
   */
  async getTrainName(trainNo) {
    if (!trainNo) return 'Express';
    if (this.nameCache.has(trainNo)) {
      return this.nameCache.get(trainNo);
    }

    try {
      const url = `https://api.confirmtkt.com/api/trains/search?text=${trainNo}`;
      const results = await this._fetchJson(url);
      if (Array.isArray(results) && results.length > 0) {
        const found = results.find(r => r.Key === trainNo) || results[0];
        if (found && found.Value) {
          const name = found.Value.trim();
          this.nameCache.set(trainNo, name);
          return name;
        }
      }
    } catch (e) { }

    return 'Express';
  }

  /**
   * Fetch live train running status from Railway engine
   * @param {string} trainNo 5-digit train number
   * @param {string} [doj] Optional date in DD-MM-YYYY
   * @returns {Promise<object|null>}
   */
  async getTrainLiveStatus(trainNo, doj) {
    if (!trainNo || !/^[0-9]{5}$/.test(trainNo)) return null;
    const targetDoj = doj || this.getTodayDoj();
    const cacheKey = `${trainNo}_${targetDoj}`;

    // Check in-memory cache (1 minute TTL)
    const cached = this.cache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < this.cacheTtlMs)) {
      logger.info(`[TrainStatusService] Returning cached live status for Train ${trainNo}`);
      return cached.data;
    }

    const session = crypto.randomBytes(16).toString('hex');
    const primaryUrl = `https://api.confirmtkt.com/api/trains/livestatusall?trainno=${trainNo}&doj=${targetDoj}&locale=en&session=${session}`;

    try {
      const data = await this._fetchJson(primaryUrl);
      if (data && (data.trainNo || data.curStn || data.stations)) {
        // Enrich trainName if null
        if (!data.trainName) {
          data.trainName = await this.getTrainName(trainNo);
        } else {
          this.nameCache.set(trainNo, data.trainName);
        }

        this.cache.set(cacheKey, { data, timestamp: Date.now() });
        logger.info(`✓ [TrainStatusService] Successfully fetched live status for Train ${trainNo} (${data.trainName})`);
        return data;
      }
    } catch (err) {
      logger.warn(`[TrainStatusService Warning] Failed fetching live status for ${trainNo}: ${err.message}`);
    }

    return null;
  }

  /**
   * Format human-friendly WhatsApp message card
   * @param {object} data
   * @param {string} trainNo
   * @returns {string}
   */
  formatTrainStatusCard(data, trainNo) {
    if (!data || !data.stations || data.stations.length === 0) {
      return `❌ *রেলওয়ে সার্ভার থেকে ট্রেনের লাইভ স্ট্যাটাস পাওয়া যায়নি!*\n\nঅনুগ্রহ করে নিশ্চিত করুন যে *${trainNo}* একটি সঠিক ৫ ডিজিটের ট্রেন নম্বর।`;
    }

    const trainName = data.trainName || 'Express';
    const stations = data.stations || [];
    const source = stations[0];
    const destination = stations[stations.length - 1];

    const curStnCode = data.curStn || (source ? source.stnCode : 'N/A');
    const curStnName = data.curStnName || (source ? source.stnCodeName : 'N/A');
    const totalLateMins = typeof data.totalLateMins === 'number' ? data.totalLateMins : (parseInt(data.totalLateMins, 10) || 0);

    // Delay badge
    let punctualityBadge = '🟢 *On-Time (Right Time)*';
    if (totalLateMins > 0) {
      punctualityBadge = `🔴 *Late by ${totalLateMins} mins*`;
    }

    // Status description
    let statusText = '';
    const curIdx = stations.findIndex(s => s.stnCode === curStnCode);
    const curStationObj = curIdx >= 0 ? stations[curIdx] : null;

    if (data.terminated) {
      statusText = `🏁 *গন্তব্যে পৌঁছে গেছে (Trip Completed at ${destination.stnCodeName})*`;
    } else if (!data.departed && curIdx === 0) {
      statusText = `🟡 *যাত্রা শুরু করেনি (Not Started Yet - Departure: ${source.schDepTime || source.actDep})*`;
    } else if (curStationObj && curStationObj.arr && !curStationObj.dep) {
      statusText = `📍 *বর্তমানে ${curStnName} স্টেশনে অবস্থান করছে (Halted)*`;
    } else {
      statusText = `🚂 *${curStnName} স্টেশন অতিক্রম করেছে (Departed)*`;
    }

    // Platform info
    let platformInfo = '';
    if (curStationObj && curStationObj.ExpectedPlatformNo) {
      platformInfo = `🏢 *প্ল্যাটফর্ম নম্বর:* Platform ${curStationObj.ExpectedPlatformNo}\n`;
    }

    // Next upcoming station details
    let nextStationText = '';
    let nextStn = null;
    if (curIdx >= 0 && curIdx + 1 < stations.length) {
      nextStn = stations[curIdx + 1];
    } else if (curIdx === -1 && stations.length > 1) {
      nextStn = stations.find(s => !s.travelled) || stations[1];
    }

    if (nextStn && !data.terminated) {
      const arrTime = nextStn.actArr || nextStn.schArrTime || 'N/A';
      const pf = nextStn.ExpectedPlatformNo ? ` (PF ${nextStn.ExpectedPlatformNo})` : '';
      const nextDelay = nextStn.delayArr > 0 ? ` [${nextStn.delayArr}m Late]` : ' [Right Time]';
      nextStationText = `⏭️ *পরবর্তী স্টপ:* *${nextStn.stnCodeName} (${nextStn.stnCode})*${pf}\n• *পৌঁছানোর সময়:* ${arrTime}${nextDelay}\n`;
    }

    // Last updated note
    const lastUpdated = data.lastUpdated ? data.lastUpdated.split(',')[0].trim() : 'Live';

    return [
      '🚆 *Indian Railways Live Train Status*',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `🚂 *Train:* *${trainNo} - ${trainName}*`,
      `📍 *রুট:* *${source.stnCodeName}* ➔ *${destination.stnCodeName}*`,
      `⏱️ *অবস্থা:* ${punctualityBadge}`,
      `📌 *বর্তমান লোকেশন:* *${curStnName} (${curStnCode})*`,
      platformInfo.trim(),
      `📊 *স্ট্যাটাস:* ${statusText}`,
      '',
      nextStationText.trim(),
      '━━━━━━━━━━━━━━━━━━━━━━',
      `🕒 *আপডেট:* ${lastUpdated} | _⚡ Powered by WhatsApp AI_`
    ].filter(Boolean).join('\n');
  }

  /**
   * Generate Gemini Prompt Ground Truth Feed for Natural AI Conversations
   * @param {string} trainNo
   * @param {object} data
   * @returns {string}
   */
  getTrainStatusFeedPrompt(trainNo, data) {
    if (!data || !data.stations || data.stations.length === 0) {
      return `[INDIAN RAILWAYS LIVE TRAIN STATUS: Train ${trainNo} status could not be resolved or train number is invalid. Inform user politely in their language that real-time running status is currently not available for Train ${trainNo}.]`;
    }

    const trainName = data.trainName || 'Express';
    const stations = data.stations || [];
    const source = stations[0]?.stnCodeName || 'Source';
    const dest = stations[stations.length - 1]?.stnCodeName || 'Destination';
    const curStn = data.curStnName || data.curStn || 'Unknown';
    const totalLateMins = typeof data.totalLateMins === 'number' ? data.totalLateMins : (parseInt(data.totalLateMins, 10) || 0);

    const curIdx = stations.findIndex(s => s.stnCode === data.curStn);
    const nextStn = (curIdx >= 0 && curIdx + 1 < stations.length) ? stations[curIdx + 1] : null;
    const curStationObj = curIdx >= 0 ? stations[curIdx] : null;

    let nextInfo = 'N/A';
    if (nextStn) {
      nextInfo = `${nextStn.stnCodeName} (${nextStn.stnCode}) ETA: ${nextStn.actArr || nextStn.schArrTime || 'N/A'}, Expected PF: ${nextStn.ExpectedPlatformNo || 'TBD'}, Delay: ${nextStn.delayArr || 0}m`;
    }

    return `[VERIFIED REAL-TIME INDIAN RAILWAYS LIVE TRAIN STATUS | Train: ${trainNo} - ${trainName} | Route: ${source} to ${dest} | Current Location: ${curStn} (${data.curStn}) | Delay: ${totalLateMins} minutes | Departed Source: ${data.departed} | Trip Terminated: ${data.terminated} | Current Platform: ${curStationObj?.ExpectedPlatformNo || 'N/A'} | Next Upcoming Station: ${nextInfo} | Last Updated: ${data.lastUpdated || 'Realtime'} | Ground Truth Instructions: Answer the passenger's inquiry with absolute real-time accuracy and warm natural tone. If train is on time, state Right Time. If delayed, state the delay in minutes. State current location, next stoppage with arrival time, and platform number if available.]`;
  }
}

module.exports = new TrainStatusService();
