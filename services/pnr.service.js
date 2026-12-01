/**
 * Real-Time Indian Railways PNR Status & Seat Confirmation Engine
 * 100% Free, Zero-Quota, Zero External API Key, Ultra-Fast Live Status
 * Powered by Live ConfirmTkt Engine + Gemini AI WhatsApp Integration
 */

const https = require('https');
let logger = console;
try {
  logger = require('../utils/logger');
} catch (e) {
  logger = console;
}

class PnrService {
  constructor() {
    this.cache = new Map(); // pnr -> { data, timestamp }
    this.cacheTtlMs = 60 * 1000; // 1 minute in-memory cache
  }

  /**
   * Helper to make HTTPS GET request with standard headers
   */
  _fetchJson(url) {
    return new Promise((resolve) => {
      try {
        const parsed = new URL(url);
        const req = https.get({
          hostname: parsed.hostname,
          path: parsed.pathname + parsed.search,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            'Accept': 'application/json, text/plain, */*',
            'Referer': 'https://www.confirmtkt.com/'
          },
          timeout: 8000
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
   * Extract 10-digit Indian Railway PNR from text
   * @param {string} text
   * @returns {string|null}
   */
  extractPnr(text) {
    if (!text || typeof text !== 'string') return null;

    // 1. Explicit PNR match: "pnr: 6509669962", "pnr 6509669962", "pnr status 6509669962"
    const explicitMatch = text.match(/(?:pnr|ticket|টিকিট|টকেট|পিএনআর)\s*(?:status|no|number|num)?[:\s-]*([1-9]\d{9})\b/i);
    if (explicitMatch && explicitMatch[1]) {
      return explicitMatch[1];
    }

    // 2. Exact 10-digit number standalone
    const trimmed = text.trim();
    if (/^[1-9]\d{9}$/.test(trimmed)) {
      return trimmed;
    }

    // 3. Isolated 10-digit number in sentence (excluding phone number formats like +91)
    if (!/(?:\+91|tel|phone|ph|mob|call|ফোন|কল|মোবাইল)/i.test(text)) {
      const match = text.match(/\b([1-9]\d{9})\b/);
      if (match && match[1]) {
        return match[1];
      }
    }

    return null;
  }

  /**
   * Check if text is a PNR status query
   * @param {string} text
   * @returns {boolean}
   */
  isPnrQuery(text) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.toLowerCase();
    if (this.extractPnr(text)) return true;
    return /(?:pnr|train\s*ticket|irctc|berth|coach|waiting\s*list|seat\s*status|পিএনআর|ট্রেন\s*টিকিট|সিট\s*কনফার্ম|বগিতে\s*সিট)/i.test(clean);
  }

  /**
   * Fetch live PNR data from Railway engine
   * @param {string} pnr
   * @returns {Promise<object|null>}
   */
  async getPnrStatus(pnr) {
    if (!pnr || !/^[1-9]\d{9}$/.test(pnr)) return null;

    // Check in-memory cache
    const cached = this.cache.get(pnr);
    if (cached && (Date.now() - cached.timestamp < this.cacheTtlMs)) {
      logger.info(`[PnrService] Returning cached PNR status for ${pnr}`);
      return cached.data;
    }

    const endpoints = [
      `https://api.confirmtkt.com/api/pnr/status/${pnr}`,
      `https://www.confirmtkt.com/api/pnr/status/${pnr}`
    ];

    for (const url of endpoints) {
      try {
        const data = await this._fetchJson(url);
        if (data && (data.TrainNo || data.TrainName)) {
          this.cache.set(pnr, { data, timestamp: Date.now() });
          logger.info(`✓ [PnrService] Successfully fetched live PNR for ${pnr} (Train: ${data.TrainNo} - ${data.TrainName})`);
          return data;
        }
      } catch (err) {
        logger.warn(`[PnrService Warning] Failed fetching from ${url}: ${err.message}`);
      }
    }

    return null;
  }

  /**
   * Format human-friendly WhatsApp message card
   * @param {object} data
   * @param {string} pnr
   * @returns {string}
   */
  formatPnrCard(data, pnr) {
    if (!data || !data.TrainNo) {
      return `❌ *রেলওয়ে সার্ভার থেকে PNR তথ্য পাওয়া যায়নি!*\n\nঅনুগ্রহ করে নিশ্চিত করুন যে *${pnr}* একটি সঠিক ও সক্রিয় ১০ ডিজিটের PNR নম্বর।`;
    }

    const trainNo = data.TrainNo || 'N/A';
    const trainName = data.TrainName || 'Express';
    const doj = data.Doj || 'N/A';
    const from = data.From || '';
    const to = data.To || '';
    const travelClass = data.Class || 'N/A';
    const chart = data.ChartPrepared ? '🟢 Chart Prepared' : '🟡 Chart Not Prepared';

    let passengersText = '';
    const passengers = data.PassengerStatus || [];
    if (passengers.length > 0) {
      passengersText = passengers.map((p, idx) => {
        const pNum = p.Number || (idx + 1);
        const status = p.CurrentStatus || p.BookingStatus || 'N/A';
        const isCnf = /cnf|confirm/i.test(status);
        const isWl = /wl|wait/i.test(status);
        const isRac = /rac/i.test(status);

        let icon = '🔴';
        if (isCnf) icon = '🟢';
        else if (isRac) icon = '🔵';
        else if (isWl) icon = '🟡';

        let seatInfo = '';
        if (p.Coach && p.Berth) {
          seatInfo = ` ➔ *Coach: ${p.Coach}, Seat: ${p.Berth}*`;
        } else if (p.CurrentCoachId && p.CurrentBerthNo) {
          seatInfo = ` ➔ *Coach: ${p.CurrentCoachId}, Seat: ${p.CurrentBerthNo}*`;
        }

        return `• *Passenger ${pNum}:* ${icon} ${status}${seatInfo}`;
      }).join('\n');
    } else {
      passengersText = '• কোনো প্যাসেঞ্জার তথ্য পাওয়া যায়নি';
    }

    return [
      '🚆 *Indian Railways Live PNR Status*',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `🎫 *PNR Number:* \`${pnr}\``,
      `🚂 *Train:* *${trainNo} - ${trainName}*`,
      `📅 *Journey Date:* ${doj}`,
      `📍 *Route:* *${from}* ➔ *${to}*`,
      `🏷️ *Class:* ${travelClass}`,
      '',
      '👥 *Passenger Details:*',
      passengersText,
      '',
      `📊 *Charting Status:* ${chart}`,
      '━━━━━━━━━━━━━━━━━━━━━━',
      '_⚡ Live railway updates via WhatsApp AI_'
    ].join('\n');
  }

  /**
   * Generate Gemini Prompt Ground Truth Feed for Natural AI Conversations
   * @param {string} pnr
   * @param {object} data
   * @returns {string}
   */
  getPnrFeedPrompt(pnr, data) {
    if (!data || !data.TrainNo) {
      return `[INDIAN RAILWAYS PNR LOOKUP: PNR ${pnr} could not be resolved or is invalid. Tell user politely in their language that this PNR number was not found on railway servers.]`;
    }

    const passengers = (data.PassengerStatus || []).map((p, idx) => {
      return `Passenger ${p.Number || idx + 1}: Status=${p.CurrentStatus || p.BookingStatus}, Coach=${p.Coach || p.CurrentCoachId || 'N/A'}, Berth=${p.Berth || p.CurrentBerthNo || 'N/A'}`;
    }).join('; ');

    return `[VERIFIED REAL-TIME INDIAN RAILWAYS PNR DATA | PNR: ${pnr} | Train: ${data.TrainNo} - ${data.TrainName} | Date: ${data.Doj} | Route: ${data.From} to ${data.To} | Class: ${data.Class} | Charting: ${data.ChartPrepared ? 'Prepared' : 'Not Prepared'} | Passengers: ${passengers} | Ground truth instructions: Answer the user's railway inquiry with absolute precision and warm natural tone. If their seat is confirmed, congratulate them. If in waiting list, explain clearly. Mention train name, coach and berth accurately.]`;
  }
}

module.exports = new PnrService();
