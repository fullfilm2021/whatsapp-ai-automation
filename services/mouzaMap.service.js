/**
 * Banglarbhumi Mouza Map (ডিজিটাল মৌজা নকশা) Service
 * Dedicated service for:
 * 1. Generating high-resolution Cadastral Mouza Map sheets in PDF format
 * 2. Breadth-First Cluster Expansion for contiguous multi-plot cadastral mapping
 * 3. Accurate session-isolated location & mouza resolution from Banglarbhumi
 * 4. Downloading digitally signed PLM (Plot Map / Mouza Map) certified copies
 * 
 * Government of West Bengal - Directorate of Land Records & Surveys
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const logger = require('../utils/logger');
const banglarbhumiService = require('./banglarbhumi.service');
const banglarbhumiRorPiService = require('./banglarbhumiRorPi.service');

const ACTION_STOP_WORDS = new Set([
  'patha', 'pathao', 'pathan', 'send', 'dao', 'de', 'debe', 'chai', 'dekhaw', 'dekhao', 'dikhau',
  'bhejo', 'bhej', 'দিন', 'দেবে', 'পাঠান', 'পাঠাও', 'পাঠা', 'দাও', 'দে', 'চাই', 'দেখান',
  'mouz', 'mouza', 'mouja', 'মৌজা', 'মৌজার', 'map', 'maps', 'ম্যাপ', 'ম্যাপটা', 'ম্যাপটি',
  'cadastral', 'sheet', 'শিট', 'সিট', 'plot', 'dag', 'দাগ', 'দাগের', 'plm', 'khatian', 'khotian',
  'ta', 'টা', 'ti', 'টি', 'te', 'তে', 'er', 'এর', 'the', 'please', 'plz', 'dada', 'দাদা', 'bhai', 'ভাই'
]);

class MouzaMapService {
  constructor() {
    this.cacheDir = path.join(__dirname, '..', 'storage', 'pdf_cache', 'mouza_maps');
    if (!fs.existsSync(this.cacheDir)) {
      try { fs.mkdirSync(this.cacheDir, { recursive: true }); } catch (_) { }
    }
  }

  /**
   * Parse user query into location, sheet, target plot, or PLM application number
   * e.g. "mouza map pingla 14 sheet 1", "মৌজা ম্যাপ ১৪", "নকশা পিংলা ১৪ দাগ ২৭৬", "PLM20261016022085"
   * @param {string} text
   * @returns {object}
   */
  parseMouzaMapQuery(text) {
    if (!text || typeof text !== 'string') return null;

    // Convert Bengali numerals (০-৯) to English digits (0-9)
    const bnToEnMap = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    let cleanText = text.replace(/[০-৯]/g, d => bnToEnMap[d]);

    // Strip command prefixes (@mouzamap, !mouza, @mouza, !mouzamap, #mouza, /mouza, etc.)
    cleanText = cleanText.replace(/^[@!#\/]mouza(?:map)?\s*/i, '');

    // 1. Check for PLM application number (e.g. PLM20261016022085)
    const plmMatch = cleanText.match(/\b(PLM\d{14})\b/i);
    if (plmMatch) {
      return {
        type: 'signed_plm',
        appliNo: plmMatch[1].toUpperCase(),
        rawText: text
      };
    }

    // 2. Extract Sheet Number (e.g. "sheet 1", "শিট ১", "sheet no 2", "১ নম্বর শিট")
    const sheetMatch = cleanText.match(/(?:sheet|শিট|সিট)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+)/i) ||
      cleanText.match(/([0-9]+)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*(?:sheet|শিট|সিট)/i);
    const sheetNo = sheetMatch ? sheetMatch[1] : null;
    const explicitSheet = !!sheetMatch;

    // 3. Extract Target Plot if user requested specific plot map (e.g. "dag 276", "দাগ নং ২৭৬")
    const plotMatch = cleanText.match(/(?:\bdag\b|\bplot\b|দাগ|দাগের|প্লট)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+[A-Za-z\/\-_0-9]*)/i) ||
      cleanText.match(/([0-9]+[A-Za-z\/\-_0-9]*)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*(?:দাগ|দাগের|\bdag\b|\bplot\b|প্লট)/i);
    const targetPlot = plotMatch ? plotMatch[1] : null;

    // 4. Extract District & Block FIRST using official 349 WB Blocks database (wb_all_blocks.json)
    const WB_DISTRICT_MAP = banglarbhumiService.getWbDistricts();
    const allBlocks = banglarbhumiService.getAllWbBlocks();
    const BLOCK_ALIASES = banglarbhumiService.getBlockAliases();

    let districtName = null;
    let blockName = null;
    let matchedDist = null;
    let matchedBlock = null;

    const lower = cleanText.toLowerCase();

    // 4.1 Detect District from all 23 districts of West Bengal
    for (const d of WB_DISTRICT_MAP) {
      if (d.aliases.some(alias => lower.includes(alias.toLowerCase()))) {
        districtName = d.name;
        matchedDist = d;
        break;
      }
    }

    // 4.2 Extract candidate block word if user wrote "xyz block", "block xyz", "থানা xyz"
    const blockMatch = cleanText.match(/([a-zA-Z\u0980-\u09FF0-9\-]+)\s*(?:block|ব্লকের|ব্লক|থানা)/i) ||
      cleanText.match(/(?:block|ব্লকের|ব্লক|থানা)\s*[:=#\-]?\s*([a-zA-Z\u0980-\u09FF0-9\-]+)/i);
    const candidateBlockStr = blockMatch ? blockMatch[1].trim() : null;

    // 4.3 Match against BLOCK_ALIASES (sorted longest first)
    const sortedAliases = Object.entries(BLOCK_ALIASES).sort((a, b) => b[0].length - a[0].length);
    for (const [alias, info] of sortedAliases) {
      const reg = new RegExp('(?:^|\\s|[^a-z0-9\u0980-\u09FF])' + alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|\\s|[^a-z0-9\u0980-\u09FF])', 'i');
      if (reg.test(cleanText) || lower.includes(alias.toLowerCase())) {
        const found = allBlocks.find(b => b.dcode === info.dcode && banglarbhumiService.normBlock(b.eng_bname) === banglarbhumiService.normBlock(info.eng_bname));
        if (found) {
          matchedBlock = found;
          blockName = found.eng_bname;
          if (!districtName) {
            districtName = found.districtName;
            matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === found.dcode);
          }
          break;
        }
      }
    }

    // 4.4 Match against 349 WB Blocks master database
    if (!matchedBlock && allBlocks.length > 0) {
      let pool = allBlocks;
      if (matchedDist && matchedDist.dcode) {
        pool = allBlocks.filter(b => b.dcode === matchedDist.dcode);
      }

      if (candidateBlockStr) {
        const cNorm = banglarbhumiService.normBlock(candidateBlockStr);
        const found = pool.find(b => {
          const bNorm = banglarbhumiService.normBlock(b.eng_bname);
          const bBase = banglarbhumiService.normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
          return bNorm === cNorm || bBase === cNorm || bNorm.includes(cNorm) || cNorm.includes(bBase);
        });
        if (found) {
          matchedBlock = found;
          blockName = found.eng_bname;
          if (!districtName) {
            districtName = found.districtName;
            matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === found.dcode);
          }
        }
      }

      // Check words/tokens against pool of blocks
      if (!matchedBlock) {
        const words = cleanText.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
        for (const w of words) {
          const wNorm = banglarbhumiService.normBlock(w);
          if (ACTION_STOP_WORDS.has(wNorm) || ACTION_STOP_WORDS.has(w.toLowerCase())) continue;
          if (['plot', 'dag', 'khatian', 'khotian', 'pdf', 'mouza', 'mouja', 'district', 'dist', 'block', 'thana', 'map', 'sheet'].includes(wNorm)) continue;
          if (matchedDist && matchedDist.aliases && matchedDist.aliases.some(a => a.toLowerCase().includes(wNorm))) continue;

          const found = pool.find(b => {
            const bNorm = banglarbhumiService.normBlock(b.eng_bname);
            const bBase = banglarbhumiService.normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
            return bNorm === wNorm || bBase === wNorm;
          });
          if (found) {
            matchedBlock = found;
            blockName = found.eng_bname;
            if (!districtName) {
              districtName = found.districtName;
              matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === found.dcode);
            }
            break;
          }
        }
      }

      // 4.5 Fuzzy matching with Fuse.js across all 349 blocks
      if (!matchedBlock) {
        const fuse = banglarbhumiService.getBlocksFuzzyIndex();
        if (fuse) {
          const candidateTerms = [];
          if (candidateBlockStr && !ACTION_STOP_WORDS.has(candidateBlockStr.toLowerCase())) candidateTerms.push(candidateBlockStr);
          const words = cleanText.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, ' ').split(/\s+/).filter(w => {
            const wNorm = banglarbhumiService.normBlock(w);
            return w.length >= 4 && !/^\d+$/.test(w) && !ACTION_STOP_WORDS.has(wNorm) && !ACTION_STOP_WORDS.has(w.toLowerCase());
          });
          candidateTerms.push(...words);

          for (const term of candidateTerms) {
            const results = fuse.search(term);
            if (results && results.length > 0) {
              let best = null;
              if (matchedDist && matchedDist.dcode) {
                best = results.find(r => r.item.dcode === matchedDist.dcode && r.score <= 0.28);
              }
              if (!best && results[0].score <= 0.25) {
                best = results[0];
              }
              if (best && best.item && best.item.block) {
                matchedBlock = best.item.block;
                blockName = matchedBlock.eng_bname;
                if (!districtName) {
                  districtName = matchedBlock.districtName;
                  matchedDist = WB_DISTRICT_MAP.find(d => d.dcode === matchedBlock.dcode);
                }
                break;
              }
            }
          }
        }
      }
    }

    // 4.6 Fallback ONLY when both block and district are completely unspecified
    if (!blockName && !districtName) {
      districtName = 'Paschim Medinipur';
      blockName = 'Pingla';
    } else if (!districtName && blockName) {
      districtName = matchedBlock?.districtName || 'Paschim Medinipur';
    }

    // 5. Clean text for JL & Mouza Extraction:
    // Strip matched District, District Aliases, Block, and Block Aliases so their numbers (e.g. 24 in "24 পরগনা", 1 in "mathabhanga 1") don't get misidentified as JL
    let textForMouza = cleanText;
    if (districtName) {
      textForMouza = textForMouza.replace(new RegExp(`\\b${districtName}\\b|\\bজেলা\\b|\\bdist\\b`, 'gi'), ' ');
    }
    if (matchedDist && matchedDist.aliases) {
      for (const al of matchedDist.aliases) {
        textForMouza = textForMouza.replace(new RegExp(al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
      }
    }
    if (blockName) {
      textForMouza = textForMouza.replace(new RegExp(`\\b${blockName}\\b|\\bব্লক\\b|\\bblock\\b`, 'gi'), ' ');
      const bBase = blockName.replace(/\s*-\s*[IVXLCDM\d]+$/i, '').trim();
      if (bBase.length >= 3) {
        textForMouza = textForMouza.replace(new RegExp(`\\b${bBase}\\b`, 'gi'), ' ');
      }
    }
    // Also remove any alias that matched this block
    for (const [alias, info] of sortedAliases) {
      if (matchedBlock && info.dcode === matchedBlock.dcode && banglarbhumiService.normBlock(info.eng_bname) === banglarbhumiService.normBlock(matchedBlock.eng_bname)) {
        textForMouza = textForMouza.replace(new RegExp(alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
      }
    }

    // Strip sheet and plot references so their numbers don't get misidentified as JL
    if (sheetMatch) {
      textForMouza = textForMouza.replace(new RegExp(`(?:sheet|শিট|সিট)?\\s*(?:no\\.?)?\\s*${sheetNo}\\b`, 'gi'), ' ');
    }
    if (targetPlot) {
      textForMouza = textForMouza.replace(new RegExp(`(?:dag|plot|দাগ)?\\s*(?:no\\.?)?\\s*${targetPlot}\\b`, 'gi'), ' ');
    }

    // 6. Extract JL Number from the cleaned text
    const jlMatch = textForMouza.match(/(?:jl\s*no|jl\s*নং|\bjl\b|জে\.?এল\.?|জেল|জে\s*এল|\bjail\b|\bjeil\b)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+)/i) ||
      textForMouza.match(/(?:মৌজা|মৌজার|mouza|mouja)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*[:=#\-]?\s*([0-9]+)/i) ||
      textForMouza.match(/([0-9]+)\s*(?:no\.?|num(?:ber)?|নং|নম্বর|নাম্বার)?\s*(?:মৌজা|মৌজার|mouza|mouja|জেলের|জেল|জে\.?এল\.?|জে\s*এল|\bjl\b)/i);

    let mouzaQuery = jlMatch ? jlMatch[1] : '';

    // 7. If mouzaQuery is not yet found, look for any remaining standalone number or mouza name
    if (!mouzaQuery) {
      let remainder = textForMouza
        .replace(/(?:mouza\s*map|মৌজা\s*ম্যাপ|নকশা|মৌজার\s*নকশা|sheet\s*map|cadastral\s*map|ম্যাপ|map)/gi, ' ');

      const numMatch = remainder.match(/\b(\d+)\b/);
      if (numMatch) {
        mouzaQuery = numMatch[1];
      } else {
        // Look for Bengali/English Mouza name word (filtering out common stopwords & pronouns)
        const STOPWORDS = new Set([
          'তোমার', 'আপনার', 'আমার', 'আমাদের', 'তাদের', 'তার', 'সেটা', 'সেই', 'কোন', 'কোনো',
          'খবর', 'কেমন', 'কি', 'কী', 'বলো', 'বলুন', 'দাদা', 'ভাই', 'স্যার', 'একটু', 'দাও',
          'দিন', 'পাঠাও', 'পাঠান', 'দেখাও', 'দেখান', 'করুন', 'করো', 'হবে', 'আছে', 'ছিল',
          'কথা', 'জিনিস', 'ম্যাপের', 'মাপের', 'নকশার', 'মৌজার', 'নকশা', 'মৌজা', 'ম্যাপ', 'মাপ',
          'অবস্থা', 'জানাও', 'জানান', 'নিয়ম', 'পদ্ধতি',
          'tomar', 'apnar', 'amar', 'amader', 'tader', 'tar', 'seta', 'sei', 'kono', 'khabar',
          'kemon', 'ki', 'bolo', 'bolun', 'dada', 'bhai', 'sir', 'ektu', 'dao', 'din',
          'pathao', 'pathan', 'dekhao', 'dekhan', 'korun', 'koro', 'hobe', 'ache', 'chilo',
          'katha', 'map', 'mouza', 'naksha', 'sheet', 'plot', 'dag', 'obostha', 'janao',
          'janan', 'rules', 'process', 'status', 'update', 'news', 'help', 'info', 'kobe',
          'please', 'pls', 'bhaiya', 'bro', 'vai'
        ]);
        const words = remainder.match(/([a-zA-Z\u0980-\u09FF]{3,})/g) || [];
        for (const w of words) {
          const wLower = w.trim().toLowerCase();
          if (!STOPWORDS.has(wLower) && !ACTION_STOP_WORDS.has(wLower)) {
            mouzaQuery = w.trim();
            break;
          }
        }
      }
    }

    if (!mouzaQuery && !targetPlot && !sheetMatch) {
      if (/^[@!#\/]mouza(?:map)?\b/i.test(text.trim())) {
        return {
          type: 'cadastral_mouza_map',
          districtName: null,
          blockName: null,
          mouzaQuery: null,
          sheetNo: null,
          explicitSheet: false,
          targetPlot: null,
          isMouzaMap: true,
          rawText: text
        };
      }
      return null;
    }

    return {
      type: 'cadastral_mouza_map',
      districtName,
      blockName,
      mouzaQuery: mouzaQuery || null,
      sheetNo,
      explicitSheet,
      targetPlot,
      isMouzaMap: true,
      rawText: text
    };
  }

  /**
   * Fetch recent conversation messages for contextual AI resolution
   * @param {string} callerJid 
   * @param {number} limit 
   * @returns {Promise<Array<{from_me: boolean, content: string}>>}
   */
  async getRecentChatHistory(callerJid, limit = 5) {
    if (!callerJid) return [];
    try {
      const db = require('../config/database');
      const rows = await db.query(
        'SELECT from_me, content FROM messages WHERE jid = ? ORDER BY id DESC LIMIT ?',
        [callerJid, limit]
      );
      if (!rows || rows.length === 0) return [];
      return rows.reverse().map(r => ({
        from_me: Boolean(r.from_me),
        content: String(r.content || '').slice(0, 300)
      }));
    } catch (e) {
      return [];
    }
  }

  /**
   * Fast & AI-driven check if a user query (text or transcribed voice) is requesting a Mouza Map
   * @param {string} text User text or voice note transcript
   * @param {string|null} sessionId
   * @param {string|null} callerJid
   * @returns {Promise<boolean>}
   */
  async isMouzaMapQueryAI(text, sessionId = null, callerJid = null) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.trim();
    if (!clean) return false;

    // Fast-path for explicit command prefixes (@mouza, !mouza, @mouzamap, !mouzamap, #mouza, /mouza)
    const hasExplicitPrefix = /^[@!#\/]mouza(?:map)?\b/i.test(clean);
    if (hasExplicitPrefix) {
      return true;
    }

    // Fast-path for PLM application number
    if (/PLM\d{14}/i.test(clean)) return true;

    // Conversational question check: phrases like "tomar mouza map er khabar ta ki", "খবর কি", "কেমন আছো", "কিভাবে ডাউনলোড করতে হয়"
    const isConversationalQuestion = /(?:খবর\s*(?:কি|কী|টা\s*কি|টা\s*কী)|কি\s*খবর|কী\s*খবর|কেমন\s*(?:চলছে|আছে|আছো|হচ্ছে)|কিভাবে\s*হবে|কবে\s*হবে|কিভাবে|কীভাবে|কি\s*করে|কী\s*করে|করতে\s*হয়|পদ্ধতি|নিয়ম|জানতে\s*চাই|কি\s*অবস্থা|কী\s*অবস্থা)/i.test(clean) ||
      /\b(?:khabar\s*(?:ta\s*)?ki|ki\s*khabar|kemon\s*(?:cholche|acho|ache|hocche)|ki\s*obostha|how\s*are\s*you|what(?:\s*is)?\s*the\s*(?:update|news|status)|how\s*to\s*download|rules?|process|kobe\s*hobe|kaj\s*korche|cholche\s*ki)\b/i.test(clean) ||
      /\b(?:tomar|apnar)\s+(?:mouza\s*map|map)\b/i.test(clean) ||
      /\b(?:mouza\s*map|map)\s+(?:er\s+)?(?:khabar|update|news|status)\b/i.test(clean);

    if (isConversationalQuestion) {
      return false;
    }

    // Exclude Banglarbhumi ROR / Parcha / Plot Information slip requests (e.g. "Pingla jl 15 plot 545 bb pdf")
    const hasBbPdfKeywords = /\b(?:bb\s+pdf|bb\s+live|parcha|porcha|slip|পর্চা|স্লিপ)\b/i.test(clean) ||
      (/\b(?:pdf|slip|parcha|print|স্লিপ|পর্চা|পিডিএফ|প্রিন্ট)\b/i.test(clean) && /\b(?:dag|plot|khatian|খতিয়ান|দাগ)\b/i.test(clean));
    const hasMapKeywords = /\b(?:map|maps|ম্যাপ|ম্যাপটা|ম্যাপটি|নকশা|cadastral|sheet|শিট|সিট|mouza|mouja|মৌজা|মৌজার)\b/i.test(clean);

    if (hasBbPdfKeywords && !hasMapKeywords) {
      return false;
    }

    // Direct command fast-path ONLY IF blockName AND mouzaQuery are cleanly found
    const isDirectCommand = /^(?:mouza\s*map|মৌজা\s*ম্যাপ|মৌজার\s*নকশা|মৌজা\s*নকশা|cadastral\s*map|নকশা\s*ম্যাপ)/i.test(clean) ||
      (/\b(?:jl|জেল|জে\s*এল)\s*\d+/i.test(clean) && /(?:নকশা|ম্যাপ|map)/i.test(clean));

    if (isDirectCommand) {
      const fastParsed = this.parseMouzaMapQuery(clean);
      if (fastParsed && fastParsed.blockName && fastParsed.mouzaQuery) return true;
    }

    // 100% AI Natural Language Extraction (with caller chat history)
    try {
      const parsed = await this.parseMouzaMapQueryAI(clean, sessionId, callerJid);
      return Boolean(parsed && parsed.isMouzaMap);
    } catch (_) { }

    return false;
  }

  /**
   * 100% AI-Driven Mouza Map query parser with Gemini Multimodal/NLP extraction & History Continuity
   * Accurately extracts district, block, mouza name/JL, sheet, and target plot from colloquial Bengali voice notes & text
   * @param {string} text Spoken transcription or typed text
   * @param {string|null} sessionId
   * @param {string|null} callerJid
   * @returns {Promise<object|null>}
   */
  async parseMouzaMapQueryAI(text, sessionId = null, callerJid = null) {
    if (!text || typeof text !== 'string') return null;
    const clean = text.trim();
    if (!clean) return null;

    // Fast-path for PLM application number
    const plmMatch = clean.match(/\b(PLM\d{14})\b/i);
    if (plmMatch) {
      return {
        type: 'signed_plm',
        appliNo: plmMatch[1].toUpperCase(),
        isMouzaMap: true,
        rawText: text
      };
    }

    // Fast-path for explicit command prefixes (@mouza, !mouza, @mouzamap, !mouzamap, #mouza, /mouza)
    const hasExplicitPrefix = /^[@!#\/]mouza(?:map)?\b/i.test(clean);

    if (!hasExplicitPrefix) {
      // Conversational check: casual status questions or generic procedure inquiries are NOT map requests
      const isConversationalQuestion = /(?:খবর\s*(?:কি|কী|টা\s*কি|টা\s*কী)|কি\s*খবর|কী\s*খবর|কেমন\s*(?:চলছে|আছে|আছো|হচ্ছে)|কিভাবে\s*হবে|কবে\s*হবে|কিভাবে|কীভাবে|কি\s*করে|কী\s*করে|করতে\s*হয়|পদ্ধতি|নিয়ম|জানতে\s*চাই|কি\s*অবস্থা|কী\s*অবস্থা)/i.test(clean) ||
        /\b(?:khabar\s*(?:ta\s*)?ki|ki\s*khabar|kemon\s*(?:cholche|acho|ache|hocche)|ki\s*obostha|how\s*are\s*you|what(?:\s*is)?\s*the\s*(?:update|news|status)|how\s*to\s*download|rules?|process|kobe\s*hobe|kaj\s*korche|cholche\s*ki)\b/i.test(clean) ||
        /\b(?:tomar|apnar)\s+(?:mouza\s*map|map)\b/i.test(clean) ||
        /\b(?:mouza\s*map|map)\s+(?:er\s+)?(?:khabar|update|news|status)\b/i.test(clean);

      if (isConversationalQuestion) {
        return null;
      }
    }

    // Exclude Banglarbhumi ROR / Parcha / Plot Information slip requests (e.g. "Pingla jl 15 plot 545 bb pdf")
    const hasBbPdfKeywords = /\b(?:bb\s+pdf|bb\s+live|parcha|porcha|slip|পর্চা|স্লিপ)\b/i.test(clean) ||
      (/\b(?:pdf|slip|parcha|print|স্লিপ|পর্চা|পিডিএফ|প্রিন্ট)\b/i.test(clean) && /\b(?:dag|plot|khatian|খতিয়ান|দাগ)\b/i.test(clean));
    const hasMapKeywords = /\b(?:map|maps|ম্যাপ|ম্যাপটা|ম্যাপটি|নকশা|cadastral|sheet|শিট|সিট|mouza|mouja|মৌজা|মৌজার)\b/i.test(clean);

    if (hasBbPdfKeywords && !hasMapKeywords) {
      return null;
    }

    // Try fast deterministic parser ONLY IF user gave explicit @mouza prefix AND both block and mouza are explicitly found
    if (hasExplicitPrefix) {
      const fastParsed = this.parseMouzaMapQuery(clean);
      if (fastParsed && fastParsed.blockName && fastParsed.mouzaQuery) {
        return { ...fastParsed, isMouzaMap: true };
      }
    }

    // Fetch recent chat history for this user to enable follow-ups and conversational continuity
    let recentHistory = [];
    if (callerJid) {
      recentHistory = await this.getRecentChatHistory(callerJid, 4);
    }

    // 2. 100% AI-Driven Extraction via Gemini
    try {
      const geminiService = require('./gemini.service');
      const historyText = recentHistory.length > 0
        ? recentHistory.map(h => `${h.from_me ? 'Bot' : 'User'}: ${h.content}`).join('\n')
        : '(No previous messages in current session)';

      const prompt = `Analyze this WhatsApp user message in the context of recent chat history:

--- RECENT CONVERSATION HISTORY ---
${historyText}

--- CURRENT USER MESSAGE ---
"${clean}"

TASK:
1. Determine if the user is asking for a West Bengal Cadastral Mouza Map (মৌজা ম্যাপ / জমি বা দাগের সরকারি ভেক্টর নকশা), OR requesting an official signed PLM copy (e.g., PLM2026...), OR if they are following up on a previously requested map (e.g., "map ta patha", "mouz map ta patha", "sheet 2 dao", "pathan na", "boro kore dao", "ম্যাপটা পাঠান", "মৌজা ম্যাপটা দাও").
2. CRITICAL BENGALI LANGUAGE RULE:
   - Words like "patha", "pathao", "pathan", "dao", "de", "send", "পাঠা", "পাঠাও", "দিন", "দাও", "দে" are ACTION VERBS (ক্রিয়াপদ) meaning "send / give". They are NEVER place names or blocks (e.g. "patha" is NOT Patharpratima).
   - "mouz", "mouza", "মৌজা", "ম্যাপ" mean "mouza map".
   - If the user says "mouz map ta patha" or "map ta patha" after previously requesting a map (e.g. Pingla 15), resolve the missing block/mouza from the conversation history!
   - If there is NO history and NO block/mouza specified, mark missing_params: ["block", "mouza"]. DO NOT invent or hallucinate a district or block!
3. Output MUST be valid JSON adhering strictly to this schema:
{
  "is_mouza_map": boolean,
  "is_followup": boolean,
  "district": string or null,
  "block": string or null,
  "mouza": string or null,
  "sheet": string or null,
  "plot": string or null,
  "appli_no": string or null,
  "missing_params": string[],
  "reasoning": string
}`;

      const res = await geminiService.generateUtilityResponse(prompt, 'You are an accurate intent & entity extraction AI for West Bengal land records and WhatsApp conversations.', {
        responseMimeType: 'application/json',
        modelCandidates: ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'],
        sessionId
      });

      if (res) {
        const json = JSON.parse(res);
        if (json && json.is_mouza_map) {
          if (json.appli_no) {
            return {
              type: 'signed_plm',
              appliNo: String(json.appli_no).toUpperCase(),
              isMouzaMap: true,
              rawText: text
            };
          }

          let dName = json.district || null;
          let bName = json.block || null;
          let mQuery = json.mouza || null;

          // If AI extracted a block name, verify and enrich against 349 WB Blocks
          if (bName) {
            const allBlocks = banglarbhumiService.getAllWbBlocks();
            const bNorm = banglarbhumiService.normBlock(bName);
            const found = allBlocks.find(b => {
              const blkNorm = banglarbhumiService.normBlock(b.eng_bname);
              const blkBase = banglarbhumiService.normBlock(b.eng_bname.replace(/\s*-\s*[IVXLCDM\d]+$/i, ''));
              return blkNorm === bNorm || blkBase === bNorm;
            });
            if (found) {
              bName = found.eng_bname;
              if (!dName) dName = found.districtName;
            }
          }

          const sNo = json.sheet ? String(json.sheet).replace(/[^0-9]/g, '') : null;
          const explicitS = Boolean(sNo);
          const tPlot = json.plot ? String(json.plot).trim() : null;

          return {
            type: 'cadastral_mouza_map',
            districtName: dName,
            blockName: bName,
            mouzaQuery: mQuery,
            sheetNo: sNo,
            explicitSheet: explicitS,
            targetPlot: tPlot,
            isMouzaMap: true,
            isFollowup: Boolean(json.is_followup),
            missingParams: Array.isArray(json.missing_params) ? json.missing_params : [],
            rawText: text
          };
        }
      }
    } catch (aiErr) {
      logger.warn(`[MouzaMap] AI query extraction failed: ${aiErr.message}`);
    }

    return null;
  }

  /**
   * Fetch Cadastral GIS Vector Map features and plot classifications from Banglarbhumi
   * Attempts official full mouza sheet vector endpoints first; falls back to BFS cluster expansion
   * @param {object} loc Location details { dcode, bcode, mcode, jlNo, mouzaName, ... }
   * @param {string|null} targetPlot Optional target plot
   * @param {string} sheetNo Sheet number (default '0' or '1')
   * @returns {Promise<{ features: Array, classifications: Map, location: object, targetPlot: string|null, idn: string }>}
   */
  async fetchCadastralMapData(loc, targetPlot = null, sheetNo = '0') {
    if (!loc || !loc.dcode || !loc.bcode || !loc.mcode) {
      throw new Error('অবস্থান (District, Block, Mouza) সঠিকভাবে পাওয়া যায়নি।');
    }

    const dcode = String(loc.dcode);
    const bcode = String(loc.cleanBcode || loc.bcode).replace(/[^0-9]/g, '');
    const mcode = String(loc.mcode).padStart(3, '0');
    const idn = `${dcode.padStart(2, '0')}${bcode.padStart(2, '0')}${mcode}`;

    // 1. Check local persistent disk cache for full official sheet vector data
    const requestedSheet = sheetNo && sheetNo !== '0' ? String(sheetNo).trim() : null;
    const possibleSheetKeys = requestedSheet ? [requestedSheet] : ['1', '0'];
    for (const sh of possibleSheetKeys) {
      const cachePath = path.join(this.cacheDir, `data_${dcode}_${bcode}_${mcode}_sheet_${sh}.json`);
      if (fs.existsSync(cachePath)) {
        try {
          const cachedData = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
          if (cachedData && cachedData.features && cachedData.features.length > 0) {
            logger.info(`[MouzaMap] Loaded official full-sheet cache for ${loc.mouzaName} (${cachedData.features.length} plots, Sheet ${sh}).`);
            const classMap = new Map();
            if (cachedData.centroids) {
              for (const c of cachedData.centroids) {
                if (c.rend_plotno && c.rend_plotno !== c.plotno) {
                  classMap.set(String(c.plotno).trim(), String(c.rend_plotno).trim());
                }
              }
            }
            return {
              features: cachedData.features,
              classifications: classMap,
              location: loc,
              targetPlot,
              sheetNo: sh,
              idn
            };
          }
        } catch (_) { }
      }
    }

    // 2. Attempt official 7-step Banglarbhumi Mouza Map Request flow
    try {
      const officialData = await this.fetchOfficialSheetMap(loc, sheetNo);
      if (officialData && officialData.features && officialData.features.length > 0) {
        const classMap = new Map();
        if (officialData.centroids) {
          for (const c of officialData.centroids) {
            if (c.rend_plotno && c.rend_plotno !== c.plotno) {
              classMap.set(String(c.plotno).trim(), String(c.rend_plotno).trim());
            }
          }
        }
        return {
          features: officialData.features,
          classifications: classMap,
          location: loc,
          targetPlot,
          sheetNo: officialData.sheetNo || sheetNo,
          idn
        };
      }
    } catch (err) {
      logger.warn(`[MouzaMap] Official sheet fetch failed: ${err.message}. Falling back to BFS cluster expansion.`);
    }

    // 3. Fallback: Breadth-First Cluster Expansion for contiguous plot mapping
    logger.info(`[MouzaMap] Assembling cadastral map cluster via BFS for Mouza: ${loc.mouzaName} (JL: ${loc.jlNo}, IDN: ${idn}, Target: ${targetPlot || 'Sheet'})...`);

    const allFeatures = new Map();
    const classMap = new Map();
    const visitedPlots = new Set();
    const queue = [];

    if (targetPlot) {
      queue.push(String(targetPlot).trim());
    } else {
      queue.push('1', '10', '50', '100', '200');
    }

    let hopsCompleted = 0;
    while (queue.length > 0 && hopsCompleted < 6 && allFeatures.size < 45) {
      const currentPlot = queue.shift();
      if (visitedPlots.has(currentPlot)) continue;
      visitedPlots.add(currentPlot);

      try {
        const plotRes = await banglarbhumiService.fetchPlot(dcode, bcode, mcode, currentPlot, '', true);
        if (plotRes && plotRes.success && plotRes.mapFeatures && plotRes.mapFeatures.length > 0) {
          hopsCompleted++;
          for (const f of plotRes.mapFeatures) {
            const pNo = String(f.plotno || f.rend_plotno || '').trim();
            if (pNo && !allFeatures.has(pNo)) {
              allFeatures.set(pNo, f);
              if (!visitedPlots.has(pNo) && !queue.includes(pNo)) {
                queue.push(pNo);
              }
            }
          }

          try {
            const classRes = await banglarbhumiService.request(`plotClassificationPointLayer?idn=${idn}&ptsr=${currentPlot}`, {
              method: 'POST'
            });
            if (classRes.statusCode === 200 && classRes.bodyText) {
              const classJson = JSON.parse(classRes.bodyText);
              if (classJson && classJson.features && Array.isArray(classJson.features)) {
                for (const cf of classJson.features) {
                  const p = String(cf.plotno || '').trim();
                  const cls = String(cf.rend_plotno || '').trim();
                  if (p && cls) classMap.set(p, cls);
                }
              }
            }
          } catch (_) { }
        }
      } catch (err) {
        logger.warn(`[MouzaMap] Plot ${currentPlot} fetch failed: ${err.message}`);
      }
    }

    const finalFeatures = Array.from(allFeatures.values());
    logger.info(`[MouzaMap] Assembled ${finalFeatures.length} unique cadastral plot polygons across ${hopsCompleted} hops for ${loc.mouzaName}.`);

    return {
      features: finalFeatures,
      classifications: classMap,
      location: loc,
      targetPlot,
      sheetNo,
      idn
    };
  }

  /**
   * Execute official 7-step Banglarbhumi Mouza Map Request flow to fetch full-sheet vector polygons & centroids
   * @param {object} loc Location object { dcode, bcode, mcode, ... }
   * @param {string} sheetNo Sheet number
   * @returns {Promise<{ features: Array, centroids: Array, sheetNo: string }|null>}
   */
  async fetchOfficialSheetMap(loc, sheetNo = '0') {
    const dcode = String(loc.dcode);
    const bcode = String(loc.cleanBcode || loc.bcode).replace(/[^0-9]/g, '');
    const mcode = String(loc.mcode).padStart(3, '0');

    const commonHeaders = {
      'Accept': 'application/json, text/javascript, */*; q=0.01',
      'Accept-Language': 'en-GB,en-US;q=0.9,en;q=0.8',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'Origin': 'https://banglarbhumi.gov.in',
      'Referer': 'https://banglarbhumi.gov.in/BanglarBhumi/MouzaMapReq.action',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
      'X-Requested-With': 'XMLHttpRequest'
    };

    try {
      // Step 1: Initialize form context
      await banglarbhumiService.request('MouzaMapReq.action', {
        method: 'POST',
        headers: { ...commonHeaders, 'Referer': 'https://banglarbhumi.gov.in/BanglarBhumi/Home.action' }
      }).catch(() => { });

      // Step 2: District -> Block
      await banglarbhumiService.request('blockPopulate_mutation.action', {
        method: 'POST',
        body: `lstDistrictCode1=${dcode}&ajax=true`,
        headers: commonHeaders
      }).catch(() => { });

      // Step 3: Block -> Mouza
      await banglarbhumiService.request('mouzaPopulation_mutation.action', {
        method: 'POST',
        body: `lstDistrictCode1=${dcode}&lstBlockCode1=${bcode}&ajax=true`,
        headers: commonHeaders
      }).catch(() => { });

      // Step 4: Mouza selection
      await banglarbhumiService.request('convMouzaSelection.action', {
        method: 'POST',
        body: `lstDistrictCode1=${dcode}&lstBlockCode1=${bcode}&lstMouzaCode=${mcode}&ajax=true`,
        headers: commonHeaders
      }).catch(() => { });

      // Step 5: Check sheets
      let activeSheet = sheetNo && sheetNo !== '0' ? String(sheetNo).trim() : '';
      try {
        const sheetRes = await banglarbhumiService.request(`populateSheetNoList_mapInfo.action?lstDistrictCode1=${dcode}&lstBlockCode1=${bcode}&lstMouzaCode=${mcode}&lstMapType=LR&ajax=true`, {
          headers: commonHeaders
        });
        if (sheetRes && sheetRes.bodyText) {
          const sj = JSON.parse(sheetRes.bodyText);
          if (sj.sheetNoList && sj.sheetNoList.length > 0) {
            const list = sj.sheetNoList.map(s => String(s).trim());
            if (activeSheet && list.includes(activeSheet)) {
              // Requested sheet is valid
            } else if (activeSheet && list.includes(String(parseInt(activeSheet, 10)))) {
              activeSheet = String(parseInt(activeSheet, 10));
            } else {
              activeSheet = list[0];
            }
          }
        }
      } catch (_) { }
      if (!activeSheet) activeSheet = '1';

      // Step 6: Check restricted
      await banglarbhumiService.request('CheckRestrictedMouza_mapInfo.action', {
        method: 'POST',
        body: `lstDistrictCode1=${dcode}&lstBlockCode1=${bcode}&lstMouzaCode=${mcode}&lstMapType=LR&lstSheetNo=${activeSheet}&ajax=true`,
        headers: commonHeaders
      }).catch(() => { });

      // Step 7: Generate sheet map session context (Official Banglarbhumi Payload)
      await banglarbhumiService.request('sheetMap_GenAction.action', {
        method: 'POST',
        body: `lstDistrictCode1=${dcode}&lstBlockCode1=${bcode}&lstMouzaCode=${mcode}&lstMapType=LR&lstSheetNo=${activeSheet}&ajax=true`,
        headers: commonHeaders
      }).catch(() => { });

      // Step 8: Fetch Layer Data
      const layerRes = await banglarbhumiService.request(`sheetMap_populateLayerData?lstSheetNo=${activeSheet}`, {
        method: 'POST',
        headers: { ...commonHeaders, 'Referer': `https://banglarbhumi.gov.in/BanglarBhumi/SheetMapViewAction.action?lstSheetNo=${activeSheet}` }
      });

      // Step 9: Fetch Centroid Data
      const cenRes = await banglarbhumiService.request(`sheetMap_populateCentroidData?lstSheetNo=${activeSheet}`, {
        method: 'POST',
        headers: { ...commonHeaders, 'Referer': `https://banglarbhumi.gov.in/BanglarBhumi/SheetMapViewAction.action?lstSheetNo=${activeSheet}` }
      });

      if (layerRes && layerRes.statusCode === 200 && layerRes.bodyText) {
        const lJson = JSON.parse(layerRes.bodyText);
        if (lJson && lJson.features && lJson.features.length > 0) {
          let cenFeatures = [];
          try {
            const cJson = JSON.parse(cenRes.bodyText);
            if (cJson && cJson.features) cenFeatures = cJson.features;
          } catch (_) { }

          const cacheData = {
            features: lJson.features,
            centroids: cenFeatures,
            location: loc,
            sheetNo: activeSheet,
            totalPlots: lJson.features.length
          };
          const cacheFile = path.join(this.cacheDir, `data_${dcode}_${bcode}_${mcode}_sheet_${activeSheet}.json`);
          try { fs.writeFileSync(cacheFile, JSON.stringify(cacheData)); } catch (_) { }
          return cacheData;
        }
      }
    } catch (err) {
      logger.warn(`[MouzaMap] Official sheet map fetch failed: ${err.message}`);
    }
    return null;
  }

  /**
   * Generate Full-Sheet Cadastral Vector SVG Map with official blueprint styling
   * Supports dynamic aspect ratio and max-zoom scaling
   * @param {Array} features Vector polygon features
   * @param {Map} classifications Plot classifications
   * @param {object} loc Location metadata
   * @param {string|null} targetPlot Optional target plot to highlight
   * @param {number} width SVG width (default 2400)
   * @param {number|null} height SVG height (null for auto aspect-ratio calculation)
   * @returns {string} SVG code
   */
  generateMouzaMapSvg(features, classifications = new Map(), loc = {}, targetPlot = null, width = 2400, height = null) {
    if (!features || features.length === 0) {
      return `
        <svg width="${width || 980}" height="${height || 540}" viewBox="0 0 ${width || 980} ${height || 540}" xmlns="http://www.w3.org/2000/svg">
          <rect width="100%" height="100%" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2" />
          <text x="${(width || 980) / 2}" y="${(height || 540) / 2}" font-family="'Segoe UI', Roboto, sans-serif" font-size="16px" fill="#64748b" text-anchor="middle">
            মৌজা ম্যাপের ডিজিটাল ক্যাডাস্ট্রাল ডাটা উপলব্ধ হয়নি
          </text>
        </svg>
      `;
    }

    const parsed = [];
    let globalMinX = Infinity, globalMaxX = -Infinity;
    let globalMinY = Infinity, globalMaxY = -Infinity;
    let targetItem = null;

    for (const f of features) {
      const rings = banglarbhumiService.parseWktRings(f.polygon);
      if (!rings || !rings.length) continue;

      const pNo = String(f.plotno || f.rend_plotno || '').trim();
      const rendPlotNo = String(f.rend_plotno || f.plotno || '').trim();
      const isTarget = targetPlot && (pNo === String(targetPlot).trim() || rendPlotNo === String(targetPlot).trim());
      const centroid = banglarbhumiService.calculatePolygonCentroid(rings[0]);
      const classification = classifications.get(pNo) || '';

      let fMinX = Infinity, fMaxX = -Infinity;
      let fMinY = Infinity, fMaxY = -Infinity;

      for (const ring of rings) {
        for (const [x, y] of ring) {
          if (x < fMinX) fMinX = x;
          if (x > fMaxX) fMaxX = x;
          if (y < fMinY) fMinY = y;
          if (y > fMaxY) fMaxY = y;

          if (x < globalMinX) globalMinX = x;
          if (x > globalMaxX) globalMaxX = x;
          if (y < globalMinY) globalMinY = y;
          if (y > globalMaxY) globalMaxY = y;
        }
      }

      const item = {
        plotno: pNo,
        rend_plotno: rendPlotNo,
        classification,
        rings,
        centroid,
        bounds: { minX: fMinX, maxX: fMaxX, minY: fMinY, maxY: fMaxY },
        isTarget
      };

      parsed.push(item);
      if (isTarget) targetItem = item;
    }

    if (parsed.length === 0) return '';

    // Bounding Box calculations with tight max-zoom padding
    const spanX = Math.max(globalMaxX - globalMinX, 10);
    const spanY = Math.max(globalMaxY - globalMinY, 10);
    const aspect = spanX / spanY;
    const canvasWidth = width || 2400;
    const canvasHeight = height || Math.max(Math.round(canvasWidth / aspect), 800);

    const centerX = (globalMinX + globalMaxX) / 2;
    const centerY = (globalMinY + globalMaxY) / 2;

    // Minimal 1.5% padding so mouza fills 97-98% of canvas (Max Zoom Tight Bounding Box)
    const pad = Math.min(canvasWidth, canvasHeight) * 0.015;
    const availW = canvasWidth - (pad * 2);
    const availH = canvasHeight - (pad * 2);

    const scale = Math.min(availW / spanX, availH / spanY);

    function toScreen(x, y) {
      const sx = (canvasWidth / 2) + (x - centerX) * scale;
      const sy = (canvasHeight / 2) - (y - centerY) * scale; // Invert Y
      return [sx.toFixed(1), sy.toFixed(1)];
    }

    // Build SVG paths & labels
    let pathsSvg = '';
    let labelsSvg = '';

    for (const p of parsed) {
      let d = '';
      for (const ring of p.rings) {
        ring.forEach((pt, i) => {
          const [sx, sy] = toScreen(pt[0], pt[1]);
          d += (i === 0 ? `M ${sx} ${sy}` : ` L ${sx} ${sy}`);
        });
        d += ' Z ';
      }

      // Determine styling based on target & classification (Authentic Banglarbhumi Cadastral Colors)
      const isDenseMap = parsed.length > 80;
      const isLargeCanvas = canvasWidth > 1500;
      let fill = '#ffdf9e'; // Authentic Banglarbhumi Cadastral Amber (#ffcc66 / #fed7aa)
      let stroke = '#c2410c'; // Warm cadastral boundary line
      let strokeWidth = isLargeCanvas ? (isDenseMap ? '1.5' : '2.0') : (isDenseMap ? '0.7' : '1.2');
      let fillOpacity = '0.95';

      if (p.isTarget) {
        fill = '#8aeeef'; // Banglarbhumi cyan selection highlight
        stroke = '#0284c7';
        strokeWidth = isLargeCanvas ? '4.0' : '2.8';
        fillOpacity = '1';
      } else if (p.classification === 'জল' || p.classification.includes('পুকুর') || p.classification.includes('খাল')) {
        fill = '#bae6fd'; // Water blue
        stroke = '#0284c7';
      } else if (p.classification === 'বাস্তু') {
        fill = '#fef08a'; // Warm soft yellow
        stroke = '#ca8a04';
      } else if (p.classification === 'পথ' || p.classification.includes('রাস্তা')) {
        fill = '#e2e8f0'; // Road light grey
        stroke = '#64748b';
      }

      pathsSvg += `    <path d="${d}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round" />\n`;

      // Label Positioning
      const [lx, ly] = toScreen(p.centroid[0], p.centroid[1]);
      const plotFontSize = p.isTarget
        ? (isLargeCanvas ? '22px' : '15px')
        : (isLargeCanvas ? (isDenseMap ? '13px' : '16px') : (isDenseMap ? '6.5px' : '10px'));
      const plotFontWeight = p.isTarget ? '900' : '800';
      const plotColor = p.isTarget ? '#0369a1' : '#1e3a8a'; // Official Banglarbhumi blue
      const haloWidth = isLargeCanvas ? (isDenseMap ? '2.5' : '3.0') : (isDenseMap ? '0.3' : '0.5');

      labelsSvg += `    <text x="${lx}" y="${ly}" font-family="'Segoe UI', Roboto, 'Noto Sans Bengali', sans-serif" font-size="${plotFontSize}" font-weight="${plotFontWeight}" fill="${plotColor}" text-anchor="middle" dominant-baseline="central" stroke="#ffffff" stroke-width="${haloWidth}" paint-order="stroke">${p.rend_plotno}</text>\n`;

      if (p.classification && !isDenseMap && isLargeCanvas) {
        const clsY = parseFloat(ly) + 14;
        labelsSvg += `    <text x="${lx}" y="${clsY}" font-family="'Segoe UI', Roboto, 'Noto Sans Bengali', sans-serif" font-size="11px" font-weight="700" fill="#047857" text-anchor="middle" dominant-baseline="central" stroke="#ffffff" stroke-width="1.5" paint-order="stroke">${p.classification}</text>\n`;
      }
    }

    return `
<svg width="100%" height="100%" viewBox="0 0 ${canvasWidth} ${canvasHeight}" xmlns="http://www.w3.org/2000/svg" style="background: #e0f2fe; display: block; width: 100%; height: 100%;">
  <defs>
    <!-- Blueprint Coordinate Grid Pattern -->
    <pattern id="cadastralGrid" width="60" height="60" patternUnits="userSpaceOnUse">
      <path d="M 60 0 L 0 0 0 60" fill="none" stroke="#dbeafe" stroke-width="1" />
      <path d="M 30 0 L 30 60 M 0 30 L 60 30" fill="none" stroke="#eff6ff" stroke-width="0.6" stroke-dasharray="3,3" />
    </pattern>

    <!-- Compass Drop Shadow -->
    <filter id="compassShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="1" dy="1" stdDeviation="2" flood-color="#0f172a" flood-opacity="0.15" />
    </filter>
  </defs>

  <!-- Background Grid (Soft sky blue matching Banglarbhumi #C9EBFF canvas) -->
  <rect width="100%" height="100%" fill="#e0f2fe" />
  <rect width="100%" height="100%" fill="url(#cadastralGrid)" />

  <!-- Cadastral Outer Border Frame -->
  <rect x="6" y="6" width="${canvasWidth - 12}" height="${canvasHeight - 12}" fill="none" stroke="#0f172a" stroke-width="3" rx="4" />
  <rect x="10" y="10" width="${canvasWidth - 20}" height="${canvasHeight - 20}" fill="none" stroke="#64748b" stroke-width="1" stroke-dasharray="6,6" />

  <!-- Plot Polygons -->
  <g id="plotPolygons">
${pathsSvg}
  </g>

  <!-- Plot Number & Classification Labels -->
  <g id="plotLabels">
${labelsSvg}
  </g>

  <!-- Ultra-HD Surveyor North Compass (দিকনির্দেশক) -->
  <g id="northArrow" transform="translate(${canvasWidth - 140}, 45)" filter="url(#compassShadow)">
    <!-- Dial Ring Background -->
    <circle cx="50" cy="50" r="44" fill="#ffffff" fill-opacity="0.95" stroke="#0f172a" stroke-width="2.5" />
    <circle cx="50" cy="50" r="38" fill="none" stroke="#64748b" stroke-width="1" stroke-dasharray="3,3" />
    <circle cx="50" cy="50" r="41" fill="none" stroke="#94a3b8" stroke-width="0.8" />
    
    <!-- Cardinal Compass Needle (3D Faceted) -->
    <!-- North Pointer - Left facet (Bright Red) -->
    <polygon points="50,12 50,50 38,50" fill="#ef4444" stroke="#dc2626" stroke-width="0.8" />
    <!-- North Pointer - Right facet (Dark Red 3D Bevel) -->
    <polygon points="50,12 62,50 50,50" fill="#b91c1c" stroke="#991b1b" stroke-width="0.8" />
    
    <!-- South Pointer - Left facet (Light Slate) -->
    <polygon points="50,88 50,50 38,50" fill="#e2e8f0" stroke="#cbd5e1" stroke-width="0.8" />
    <!-- South Pointer - Right facet (Dark Slate) -->
    <polygon points="50,88 62,50 50,50" fill="#64748b" stroke="#475569" stroke-width="0.8" />

    <!-- East/West Mini Wings (Surveyor Star Accents) -->
    <polygon points="18,50 50,47 50,50" fill="#94a3b8" />
    <polygon points="18,50 50,53 50,50" fill="#cbd5e1" />
    <polygon points="82,50 50,47 50,50" fill="#cbd5e1" />
    <polygon points="82,50 50,53 50,50" fill="#94a3b8" />

    <!-- Center Pivot Jewel -->
    <circle cx="50" cy="50" r="7" fill="#ffffff" stroke="#0f172a" stroke-width="2" />
    <circle cx="50" cy="50" r="3.5" fill="#b91c1c" />

    <!-- Pure HD 'N' Label -->
    <text x="50" y="-8" font-family="'Segoe UI', Roboto, 'Arial Black', sans-serif" font-size="24px" font-weight="900" fill="#dc2626" text-anchor="middle" dominant-baseline="central" stroke="#ffffff" stroke-width="3" paint-order="stroke">N</text>
  </g>
</svg>
`;
  }

  /**
   * Fetch all available cadastral sheet numbers for a given mouza
   * @param {object} loc Location metadata
   * @returns {Promise<string[]>} Array of sheet numbers (e.g. ['1', '2'])
   */
  async fetchAvailableSheets(loc) {
    if (!loc) return ['1'];
    const dcode = String(loc.dcode);
    const bcode = String(loc.cleanBcode || loc.bcode).replace(/[^0-9]/g, '');
    const mcode = String(loc.mcode).padStart(3, '0');

    // First check local disk cache for any existing sheets for this mouza
    const cachedSheets = new Set();
    try {
      const files = fs.readdirSync(this.cacheDir);
      const prefix = `data_${dcode}_${bcode}_${mcode}_sheet_`;
      for (const f of files) {
        if (f.startsWith(prefix) && f.endsWith('.json')) {
          const sh = f.slice(prefix.length, f.length - 5);
          if (sh) cachedSheets.add(sh);
        }
      }
    } catch (_) { }

    const commonHeaders = {
      'Accept': 'application/json, text/javascript, */*; q=0.01',
      'Origin': 'https://banglarbhumi.gov.in',
      'Referer': 'https://banglarbhumi.gov.in/BanglarBhumi/MouzaMapReq.action',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
      'X-Requested-With': 'XMLHttpRequest'
    };

    try {
      const sheetRes = await banglarbhumiService.request(
        `populateSheetNoList_mapInfo.action?lstDistrictCode1=${dcode}&lstBlockCode1=${bcode}&lstMouzaCode=${mcode}&lstMapType=LR&ajax=true`,
        { headers: commonHeaders }
      );
      if (sheetRes && sheetRes.bodyText) {
        const sj = JSON.parse(sheetRes.bodyText);
        if (sj && Array.isArray(sj.sheetNoList) && sj.sheetNoList.length > 0) {
          const liveSheets = sj.sheetNoList.map(s => String(s).trim()).filter(Boolean);
          if (liveSheets.length > 0) return liveSheets;
        }
      }
    } catch (e) {
      logger.warn(`[MouzaMap] Failed to fetch live sheet list for ${mcode}: ${e.message}`);
    }

    if (cachedSheets.size > 0) {
      return Array.from(cachedSheets).sort();
    }
    return ['1'];
  }

  /**
   * Merge multiple single-page PDFs into a single Multi-Page PDF document
   * Uses native pdfunite if available, with pdf-lib as robust fallback
   * @param {string[]} pdfPaths Array of PDF file paths
   * @param {string} outputPath Target merged PDF path
   * @returns {Promise<string|null>} Path to merged PDF
   */
  async mergePdfs(pdfPaths, outputPath) {
    if (!pdfPaths || pdfPaths.length === 0) return null;
    const validPaths = pdfPaths.filter(p => p && fs.existsSync(p));
    if (validPaths.length === 0) return null;
    if (validPaths.length === 1) return validPaths[0];

    // Method 1: pdfunite (Ultra-fast native binary, ~50ms)
    try {
      const quoted = validPaths.map(p => `"${p}"`).join(' ');
      execSync(`pdfunite ${quoted} "${outputPath}"`, { stdio: 'ignore' });
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1000) {
        logger.info(`[MouzaMap] Successfully merged ${validPaths.length} sheets via pdfunite into: ${outputPath}`);
        return outputPath;
      }
    } catch (_) { }

    // Method 2: pdf-lib (Pure JS fallback)
    try {
      const { PDFDocument } = require('pdf-lib');
      const mergedDoc = await PDFDocument.create();
      for (const p of validPaths) {
        const bytes = fs.readFileSync(p);
        const doc = await PDFDocument.load(bytes);
        const pages = await mergedDoc.copyPages(doc, doc.getPageIndices());
        for (const page of pages) {
          mergedDoc.addPage(page);
        }
      }
      const mergedBytes = await mergedDoc.save();
      fs.writeFileSync(outputPath, mergedBytes);
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1000) {
        logger.info(`[MouzaMap] Successfully merged ${validPaths.length} sheets via pdf-lib into: ${outputPath}`);
        return outputPath;
      }
    } catch (err) {
      logger.error(`[MouzaMap] PDF merge with pdf-lib failed: ${err.message}`);
    }

    return validPaths[0];
  }

  /**
   * Generate Ultra HD Max Zoom Surveyor Blueprint PDF (A0 Format) for Mouza Map
   * Dynamically selects Portrait or Landscape based on mouza aspect ratio
   * @param {object} mapData { features, classifications, location, targetPlot, sheetNo, idn }
   * @returns {string|null} Path to generated PDF
   */
  generateMouzaMapPdf(mapData) {
    if (!mapData || !mapData.location) return null;

    const {
      features = [],
      classifications = new Map(),
      location = {},
      targetPlot = null,
      sheetNo = '1',
      totalSheetsCount = 1,
      idn = ''
    } = mapData;

    const {
      districtName = 'Paschim Medinipur',
      blockName = 'Pingla',
      mouzaName = 'Tegeria',
      jlNo = '14'
    } = location;

    const cleanMouzaFile = String(mouzaName).replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '_').slice(0, 30);
    const cleanPlotTag = targetPlot ? `_Dag_${targetPlot}` : '';
    const outPdf = path.join(this.cacheDir, `Mouza_Map_${cleanMouzaFile}_JL_${jlNo}_Sheet_${sheetNo}${cleanPlotTag}.pdf`);
    const outHtml = path.join(this.cacheDir, `Mouza_Map_${cleanMouzaFile}_JL_${jlNo}_Sheet_${sheetNo}${cleanPlotTag}.html`);

    // Calculate aspect ratio of mouza geometry to choose Portrait vs Landscape
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const f of features) {
      const rings = banglarbhumiService.parseWktRings(f.polygon);
      if (rings && rings.length) {
        for (const ring of rings) {
          for (const [x, y] of ring) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    }
    const spanX = Math.max(maxX - minX, 10);
    const spanY = Math.max(maxY - minY, 10);
    const aspect = spanX / spanY;
    const isPortrait = aspect < 1;
    const orientation = isPortrait ? 'Portrait' : 'Landscape';

    // Calculate dynamic high-res canvas tightly bound to mouza aspect ratio
    let canvasW, canvasH;
    if (aspect < 1) {
      canvasW = 2400;
      canvasH = Math.round(2400 / aspect);
    } else {
      canvasH = 2400;
      canvasW = Math.round(2400 * aspect);
    }

    // Ultra Large Canvas with Tight Bounding Box (Max Zoom, Zero Dead Space)
    const svgContent = this.generateMouzaMapSvg(features, classifications, location, targetPlot, canvasW, canvasH);
    const generationDate = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

    // Custom exact frame dimensions in mm (PDF size fits frame size exactly at 96 DPI)
    const totalWidthPx = canvasW;
    const totalHeightPx = canvasH + 240;
    const pageWMm = (totalWidthPx * 0.264583).toFixed(2);
    const pageHMm = (totalHeightPx * 0.264583).toFixed(2);

    const html = `
<!DOCTYPE html>
<html lang="bn">
<head>
<meta charset="utf-8">
<title>মৌজা নকশা (MAX ZOOM ULTRA-HD) — ${mouzaName} (JL: ${jlNo})</title>
<style>
  @page {
    size: ${pageWMm}mm ${pageHMm}mm;
    margin: 0;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    height: 100%;
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, 'Noto Sans Bengali', sans-serif;
    background: #ffffff;
    color: #0f172a;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    overflow: hidden;
  }
  /* PDF frame size = PDF document size (Zero outer margins, 100% corner-to-corner) */
  .page-container {
    width: 100%;
    height: 100%;
    margin: 0;
    border: 4px solid #0f766e;
    padding: 8px 12px;
    background: #ffffff;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  /* Header Table */
  .header-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
    border-bottom: 3px solid #0f766e;
    padding-bottom: 8px;
  }
  .title-td {
    text-align: center;
    vertical-align: middle;
  }
  .gov-title {
    font-size: 26px;
    font-weight: 800;
    color: #0f766e;
    letter-spacing: 0.8px;
    text-transform: uppercase;
  }
  .dept-title {
    font-size: 17px;
    font-weight: 700;
    color: #334155;
    margin-top: 2px;
  }
  .map-title {
    font-size: 28px;
    font-weight: 900;
    color: #b91c1c;
    margin-top: 4px;
  }
  .qr-td {
    width: 250px;
    text-align: right;
    vertical-align: middle;
    font-size: 16px;
    color: #475569;
    line-height: 1.3;
  }
  /* Location Meta Bar */
  .meta-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
    background: #f0fdf4;
    border: 2px solid #86efac;
    border-radius: 6px;
    padding: 6px 12px;
  }
  .meta-table td {
    padding: 6px 12px;
    font-size: 18px;
    color: #1e293b;
  }
  .meta-label {
    font-weight: 700;
    color: #166534;
  }
  .meta-value {
    font-weight: 900;
    color: #0f172a;
  }
  .meta-highlight {
    font-weight: 900;
    color: #b91c1c;
  }
  /* Map Viewport Frame */
  .map-frame {
    width: 100%;
    border: 3px solid #0284c7;
    border-radius: 6px;
    background: #e0f2fe;
    overflow: hidden;
  }
  .map-frame svg {
    display: block;
    width: 100%;
    height: auto;
  }
  /* Footer */
  .footer-table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 6px;
    border-top: 2px solid #cbd5e1;
    padding-top: 4px;
    font-size: 15px;
    color: #64748b;
  }
</style>
</head>
<body>
  <div class="page-container">
    <!-- Header -->
    <table class="header-table">
      <tr>
        <td class="title-td">
          <div class="gov-title">DIRECTORATE OF LAND RECORDS &amp; SURVEYS, WEST BENGAL</div>
          <div class="dept-title">ভূমি ও ভূমি সংস্কার এবং উদ্বাস্তু ত্রাণ ও পুনর্বাসন দপ্তর</div>
          <div class="map-title">ডিজিটাল ক্যাডাস্ট্রাল মৌজা নকশা (MAX ZOOM ULTRA-HD SURVEYOR SHEET)</div>
        </td>
        <td class="qr-td">
          <b>রেভিনিউ সার্ভে</b><br>
          রেকর্ড: <b>LR (হাল)</b><br>
          স্কেল: <b>16" = 1 মাইল</b><br>
          IDN: <b>${idn || '-'}</b>
        </td>
      </tr>
    </table>

    <!-- Metadata Bar -->
    <table class="meta-table">
      <tr>
        <td><span class="meta-label">জেলা:</span> <span class="meta-value">${districtName}</span></td>
        <td><span class="meta-label">ব্লক:</span> <span class="meta-value">${blockName}</span></td>
        <td><span class="meta-label">মৌজা:</span> <span class="meta-value">${mouzaName}</span></td>
        <td><span class="meta-label">জে.এল. নং:</span> <span class="meta-highlight">${jlNo}</span></td>
        <td><span class="meta-label">শিট নং:</span> <span class="meta-value">${totalSheetsCount > 1 ? `${sheetNo} (মোট শিট: ${totalSheetsCount} টি)` : sheetNo}</span></td>
        ${targetPlot ? `<td><span class="meta-label">চিহ্নিত দাগ:</span> <span class="meta-highlight">${targetPlot}</span></td>` : `<td><span class="meta-label">প্রদর্শিত দাগ:</span> <span class="meta-value">${features.length} টি</span></td>`}
      </tr>
    </table>

    <!-- Map Canvas -->
    <div class="map-frame">
      ${svgContent}
    </div>

    <!-- Footer -->
    <table class="footer-table">
      <tr>
        <td style="width: 70%;">
          ⚠️ <i>পশ্চিমবঙ্গ সরকারের 'বাংলার ভূমি' পোর্টালের ক্যাডাস্ট্রাল ডাটাবেস থেকে সংগৃহীত ডিজিটাল মৌজা নকশা।</i><br>
          <i>ম্যাক্স-জুম ব্লুপ্রিন্ট — কোনো ম্যানুয়াল সিল বা স্বাক্ষরের প্রয়োজন নেই।</i>
        </td>
        <td style="width: 30%; text-align: right;">
          প্রস্তুত: <b>${generationDate}</b><br>
          Powered by <b>Avinandan eServices</b>
        </td>
      </tr>
    </table>
  </div>
</body>
</html>
    `;

    try {
      fs.writeFileSync(outHtml, html, 'utf8');
      execSync(`wkhtmltopdf --dpi 96 --zoom 1 --page-width ${pageWMm}mm --page-height ${pageHMm}mm --margin-top 0 --margin-bottom 0 --margin-left 0 --margin-right 0 --enable-local-file-access "${outHtml}" "${outPdf}"`, {
        stdio: 'ignore'
      });

      if (fs.existsSync(outPdf) && fs.statSync(outPdf).size > 1000) {
        logger.info(`[MouzaMap] Successfully generated Ultra HD Mouza Map PDF: ${outPdf} (Size: ${fs.statSync(outPdf).size} bytes, Orientation: ${orientation})`);
        return outPdf;
      }
    } catch (err) {
      logger.error(`[MouzaMap] wkhtmltopdf generation failed: ${err.message}`);
    }

    return null;
  }

  /**
   * Main Controller: Handle incoming WhatsApp user request for Mouza Map
   * @param {string} sessionId
   * @param {string} primaryJid
   * @param {string} messageText
   * @param {object} baileysService
   * @param {object|null} quotedMsg
   * @returns {Promise<boolean>}
   */
  /**
   * Main Controller: Handle incoming WhatsApp user request for Mouza Map
   * Supports 100% AI-Driven Voice Notes & Natural Language Text queries
   * @param {string} sessionId
   * @param {string} primaryJid
   * @param {string} messageText
   * @param {object} baileysService
   * @param {object|null} quotedMsg
   * @param {boolean} isVoice Whether query was triggered from a spoken voice note
   * @returns {Promise<boolean>}
   */
  async handleMouzaMapRequest(sessionId, primaryJid, messageText, baileysService, quotedMsg = null, isVoice = false) {
    if (!messageText || !baileysService) return false;

    const parsed = await this.parseMouzaMapQueryAI(messageText, sessionId, primaryJid);
    if (!parsed || !parsed.isMouzaMap) return false;

    // Case 1: Digitally signed PLM copy request
    if (parsed.type === 'signed_plm') {
      const waitMsg = `⏳ *স্বাক্ষরিত মৌজা নকশা (PLM) অনুসন্ধান চলছে...*\n📋 আবেদন নম্বর: *${parsed.appliNo}*\n\nঅনুগ্রহ করে অপেক্ষা করুন, পোর্টাল থেকে কপি ডাউনলোড করা হচ্ছে...`;
      await baileysService.sendTextMessage(sessionId, primaryJid, waitMsg, quotedMsg);

      const res = await banglarbhumiRorPiService.downloadSignedPdf(parsed.appliNo, { forceRefresh: true });
      if (res.success && res.status === 'SIGNED' && res.pdfPath && fs.existsSync(res.pdfPath)) {
        const d = res.data || {};
        const caption = `🗺️ *বাংলার ভূমি - অফিশিয়াল স্বাক্ষরিত মৌজা নকশা (PLM)*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: ডিজিটালি স্বাক্ষরিত ও প্রস্তুত\n📋 আবেদন নং: *${d.appli_no || parsed.appliNo}*\n🔖 URN: *${d.urn || '-'}*\n\n🖨️ _অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF কপি সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
        await baileysService.sendMediaMessage(sessionId, primaryJid, 'document', res.pdfPath, caption, `${parsed.appliNo}_Signed_Map.pdf`);
        return true;
      } else {
        await baileysService.sendTextMessage(sessionId, primaryJid, `⚠️ *${parsed.appliNo}* আবেদন নম্বরের স্বাক্ষরিত মৌজা নকশা এখনও প্রস্তুত হয়নি অথবা সার্ভারে পাওয়া যায়নি।\nস্ট্যাটাস: ${res.message || 'Under Process'}`, quotedMsg);
        return true;
      }
    }

    // Case 2: On-the-fly Cadastral Mouza Map PDF generation
    const { districtName, blockName, mouzaQuery, sheetNo, explicitSheet, targetPlot } = parsed;

    if (!blockName || !mouzaQuery || /^(?:help|info|rules?|নির্দেশিকা|মেনু|menu)$/i.test(mouzaQuery)) {
      if (!blockName && districtName) {
        const WB_DISTRICT_MAP = banglarbhumiService.getWbDistricts();
        const distObj = WB_DISTRICT_MAP.find(d => d.name.toLowerCase() === districtName.toLowerCase());
        const blocksInDist = banglarbhumiService.getAllWbBlocks().filter(b => (distObj && b.dcode === distObj.dcode) || b.districtName?.toLowerCase() === districtName.toLowerCase());
        const sampleBlocks = blocksInDist.slice(0, 8).map(b => b.eng_bname).join(', ');
        const askBlockMsg = `⚠️ আপনি *${districtName}* জেলা উল্লেখ করেছেন, কিন্তু ব্লকের নাম দেননি।\n\nঅনুগ্রহ করে ব্লকের নামসহ লিখে পাঠান। যেমন:\n*${districtName} [ব্লকের নাম] মৌজা ${mouzaQuery || ''} ম্যাপ*\n(এই জেলার কিছু ব্লক: ${sampleBlocks})`;
        await baileysService.sendTextMessage(sessionId, primaryJid, askBlockMsg, quotedMsg);
        return true;
      }

      const helpMsg = `🗺️ *বাংলার ভূমি - ডিজিটাল মৌজা নকশা (Mouza Map) সেবা নির্দেশিকা* 🗺️\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `পশ্চিমবঙ্গের যেকোনো ব্লকের মৌজা ম্যাপ ডাউনলোড করতে নিচের নির্দেশিকা অনুযায়ী মেসেজ পাঠান:\n\n` +
        `👉 *কমান্ড ফরম্যাট:*\n` +
        `• *@mouza <ব্লক> jl <JL নং>*\n` +
        `• *!mouza <ব্লক> jl <JL নং> plot <দাগ নং>*\n` +
        `• *@mouzamap <জেলা> <ব্লক> jl <JL নং> sheet <শিট নং>*\n\n` +
        `💡 *বাস্তব উদাহরণসমূহ:*\n` +
        `• \`@mouza pingla jl 14\`\n` +
        `• \`!mouza pingla jl 15 plot 545\`\n` +
        `• \`@mouza Debra jl 45 sheet 2\`\n` +
        `• \`PLM20261016022085\` _(ডিজিটাল সাইনড সার্টিফাইড কপির জন্য)_\n\n` +
        `📌 *টিপস:*\n` +
        `১. সম্পূর্ণ মৌজার সকল শিট একসাথে পেতে শুধু JL নম্বর দিন (যেমন: \`@mouza pingla jl 14\`)। সবগুলো শিট আলাদা আলাদা পেজে মার্জ হয়ে ১টি সম্পূর্ণ বুকলেট PDF তৈরি হবে।\n` +
        `২. নির্দিষ্ট কোনো দাগ দেখতে দাগ নম্বর দিন (যেমন: \`!mouza pingla jl 15 plot 545\`)—ম্যাপের ওপর দাগটি লাল রঙে হাইলাইট করা থাকবে।`;
      await baileysService.sendTextMessage(sessionId, primaryJid, helpMsg, quotedMsg);
      return true;
    }

    // Send preliminary progress acknowledgment
    const targetPlotHint = targetPlot ? ` (দাগ নং: *${targetPlot}*)` : '';
    const sheetHint = explicitSheet && sheetNo ? `\n📑 শিট: *${sheetNo}*` : '\n📑 শিট: *মৌজার সকল শিট একীভূত (Multi-Page PDF)*';
    const voicePrefix = isVoice ? `🎙️ *ভয়েস নির্দেশ গৃহীত হয়েছে:* "${messageText}"\n\n` : '';
    const initialAck = `${voicePrefix}🔍 *ডিজিটাল মৌজা নকশা প্রস্তুত করা হচ্ছে...*\n🏛️ ব্লক: *${blockName}*\n📍 মৌজা / JL: *${mouzaQuery}*${targetPlotHint}${sheetHint}\n\n_ক্যাডাস্ট্রাল সার্ভে ডাটাবেস থেকে আল্ট্রা-এইচডি নকশা প্রস্তুত হচ্ছে, অনুগ্রহ করে অপেক্ষা করুন..._`;
    await baileysService.sendTextMessage(sessionId, primaryJid, initialAck, quotedMsg).catch(() => { });

    try {
      // 1. Resolve Location
      const loc = await banglarbhumiService.resolveLocation(districtName, blockName, mouzaQuery);
      if (!loc) {
        await baileysService.sendTextMessage(sessionId, primaryJid, `⚠️ *${districtName}* জেলার *${blockName}* ব্লকে *${mouzaQuery}* মৌজা বা জে.এল. নম্বর খুঁজে পাওয়া যায়নি। অনুগ্রহ করে সঠিক তথ্য দিয়ে পুনরায় চেষ্টা করুন।`, quotedMsg);
        return true;
      }

      // 2. Fetch Available Sheets for this mouza
      const availableSheets = await this.fetchAvailableSheets(loc);
      logger.info(`[MouzaMap] Available sheets for ${loc.mouzaName} (JL ${loc.jlNo}): ${availableSheets.join(', ')}`);

      let targetSheets = [];
      if (explicitSheet && sheetNo && availableSheets.includes(String(sheetNo))) {
        // User explicitly asked for a specific single sheet (e.g. "শিট ২")
        targetSheets = [String(sheetNo)];
      } else {
        // Default: Multi-page auto-merge of all available sheets in the mouza
        targetSheets = availableSheets.length > 0 ? availableSheets : ['1'];
      }

      // 3. Process each sheet and generate per-sheet PDF
      const generatedPdfs = [];
      const sheetDetails = [];
      let totalPlots = 0;
      let foundPlotSheet = null;
      let foundPlotPage = null;

      for (let i = 0; i < targetSheets.length; i++) {
        const sh = targetSheets[i];
        const sheetMapData = await this.fetchCadastralMapData(loc, targetPlot, sh);
        if (sheetMapData && sheetMapData.features && sheetMapData.features.length > 0) {
          totalPlots += sheetMapData.features.length;
          sheetDetails.push({ sheet: sh, plots: sheetMapData.features.length, page: i + 1 });

          // Check if target plot is present in this sheet
          if (targetPlot && !foundPlotSheet) {
            const hasTarget = sheetMapData.features.some(f => {
              const p = String(f.plotno || f.rend_plotno || '').trim();
              const rend = String(f.rend_plotno || f.plotno || '').trim();
              const tp = String(targetPlot).trim();
              return p === tp || rend === tp;
            });
            if (hasTarget) {
              foundPlotSheet = sh;
              foundPlotPage = i + 1;
            }
          }

          sheetMapData.sheetNo = sh;
          sheetMapData.totalSheetsCount = targetSheets.length;
          const sPdf = this.generateMouzaMapPdf(sheetMapData);
          if (sPdf && fs.existsSync(sPdf)) {
            generatedPdfs.push(sPdf);
          }
        }
      }

      if (generatedPdfs.length === 0) {
        await baileysService.sendTextMessage(sessionId, primaryJid, `ℹ️ *${loc.mouzaName}* (JL: ${loc.jlNo}) মৌজার ডিজিটাল ক্যাডাস্ট্রাল ভেক্টর নকশা এখনও সরকারি জিআইএস সার্ভারে ডিজিটাইজড হয়নি।`, quotedMsg);
        return true;
      }

      // 4. Merge PDFs if multiple sheets
      const cleanMName = (loc.mouzaName || '').replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '_').slice(0, 30);
      const cleanPlotTag = targetPlot ? `_Dag_${targetPlot}` : '';
      let finalPdfPath = generatedPdfs[0];
      let fileName = '';

      if (generatedPdfs.length === 1) {
        fileName = `Mouza_Map_${cleanMName}_JL_${loc.jlNo}_Sheet_${targetSheets[0]}${cleanPlotTag}.pdf`;
      } else {
        const multiPdfName = `Mouza_Map_${cleanMName}_JL_${loc.jlNo}_All_Sheets${cleanPlotTag}.pdf`;
        const multiPdfPath = path.join(this.cacheDir, multiPdfName);
        finalPdfPath = await this.mergePdfs(generatedPdfs, multiPdfPath);
        fileName = multiPdfName;
      }

      if (finalPdfPath && fs.existsSync(finalPdfPath)) {
        let sheetInfoStr = '';
        if (targetSheets.length > 1) {
          const breakdown = sheetDetails.map(d => `📄 পেজ ${d.page}: শিট ${d.sheet} (${d.plots} টি দাগ)`).join('\n');
          sheetInfoStr = `📑 শিট: *মোট ${targetSheets.length} টি শিট একীভূত (Multi-Page PDF Booklet)*\n${breakdown}`;
        } else {
          sheetInfoStr = `📑 শিট নং: *${targetSheets[0]}*`;
        }

        let plotNotice = '';
        if (targetPlot) {
          if (foundPlotSheet) {
            plotNotice = `\n🎯 চিহ্নিত দাগ: *${targetPlot}* (পেজ ${foundPlotPage} / শিট ${foundPlotSheet}-এ লাল রঙে হাইলাইট করা হয়েছে)`;
          } else {
            plotNotice = `\n🎯 চিহ্নিত দাগ: *${targetPlot}* (মৌজার শিটগুলোতে দাগটি সার্চ করা হয়েছে)`;
          }
        }

        const voiceNotice = isVoice ? '\n🎙️ _আপনার ভয়েস নির্দেশ অনুযায়ী স্বয়ংক্রিয় AI প্রসেসিং দ্বারা সম্পূর্ণ নকশা প্রস্তুত করা হয়েছে।_' : '';
        const caption = `🗺️ *বাংলার ভূমি - ডিজিটাল ক্যাডাস্ট্রাল মৌজা নকশা*\n━━━━━━━━━━━━━━━━━━━━━\n🏛️ জেলা: *${loc.districtName}*\n🏢 ব্লক: *${loc.blockName}*\n📍 মৌজা: *${loc.mouzaName}* (JL: *${loc.jlNo}*)\n${sheetInfoStr}\n📏 স্কেল: *16" = 1 মাইল*\n🔢 প্রদর্শিত মোট দাগ: *${totalPlots} টি*${plotNotice}${voiceNotice}\n\n🖨️ _Ultra-HD Max Zoom ব্লুপ্রিন্ট ফরম্যাটে সম্পূর্ণ মৌজার সকল শিট আলাদা আলাদা পেজে মার্জ করে সংযুক্ত করা হলো। প্রতিটি পেজে এক একটি শিট দেখতে পাবেন।_\nPowered by *Avinandan eServices*`;

        await baileysService.sendMediaMessage(sessionId, primaryJid, 'document', finalPdfPath, caption, fileName);
        return true;
      } else {
        await baileysService.sendTextMessage(sessionId, primaryJid, `❌ মৌজা নকশা PDF জেনারেট করতে সমস্যা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।`, quotedMsg);
        return true;
      }
    } catch (err) {
      logger.error(`[MouzaMap] handleMouzaMapRequest error: ${err.message}`, { stack: err.stack });
      await baileysService.sendTextMessage(sessionId, primaryJid, `⚠️ মৌজা নকশা প্রসেসিংয়ে সমস্যা: ${err.message}`, quotedMsg);
      return true;
    }
  }
}

module.exports = new MouzaMapService();
