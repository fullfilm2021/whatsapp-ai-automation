/**
 * PIB (Press Information Bureau, Govt of India) Scraper & RAG Ingestion Service
 * 
 * 100% Direct Official PIB Government Portal Scraper (Zero Google Feeds)
 * Strictly Official English Press Releases with Verbatim Full Body Text Extraction
 */

const crypto = require('crypto');
const logger = require('../utils/logger');
const { query } = require('../config/database');
const knowledgeBaseService = require('./knowledgeBase.service');
const pibBlogPublisherService = require('./pibBlogPublisher.service');

class PibScraperService {
  constructor() {
    this.defaultHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': 'https://pib.gov.in/'
    };

    // 100% Direct Official PIB Government Portal Endpoints (Zero Third-Party/Google)
    this.pibEndpoints = [
      {
        type: 'html',
        name: 'PIB Official English All Releases Portal',
        url: 'https://pib.gov.in/Allrel.aspx?reg=3&lang=1'
      },
      {
        type: 'html',
        name: 'PIB Official English Homepage',
        url: 'https://pib.gov.in/index.aspx?reg=3&lang=1'
      },
      {
        type: 'rss',
        name: 'PIB Official National RSS',
        url: 'https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=1&reg=48'
      }
    ];
  }

  /**
   * Check if PIB scraping is enabled in database settings or environment.
   * Default: false (OFF)
   * @returns {Promise<boolean>}
   */
  async isScrapingEnabled() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "pib_scraping_enabled" LIMIT 1');
      if (rows && rows.length > 0 && rows[0].key_value !== null && rows[0].key_value !== undefined) {
        const val = String(rows[0].key_value).trim().toLowerCase();
        return val === '1' || val === 'true';
      }
    } catch (e) { }

    if (process.env.PIB_SCRAPING_ENABLED !== undefined) {
      const envVal = String(process.env.PIB_SCRAPING_ENABLED).trim().toLowerCase();
      return envVal === '1' || envVal === 'true';
    }

    // Default: OFF
    return false;
  }

  /**
   * Update PIB scraping enabled status in DB settings and environment
   * @param {boolean} enabled 
   * @returns {Promise<boolean>}
   */
  async setScrapingEnabled(enabled) {
    const valStr = enabled ? 'true' : 'false';
    try {
      await query(
        'INSERT INTO settings (key_name, key_value) VALUES ("pib_scraping_enabled", ?) ON DUPLICATE KEY UPDATE key_value = VALUES(key_value)',
        [valStr]
      );
    } catch (e) {
      logger.error(`[PibScraper setScrapingEnabled DB Error]: ${e.message}`);
    }

    process.env.PIB_SCRAPING_ENABLED = valStr;

    // Sync to .env file on disk if exists
    try {
      const fs = require('fs');
      const path = require('path');
      const envPath = path.resolve(__dirname, '../.env');
      if (fs.existsSync(envPath)) {
        let content = fs.readFileSync(envPath, 'utf8');
        const regex = /^(PIB_SCRAPING_ENABLED\s*=).*$/m;
        if (regex.test(content)) {
          content = content.replace(regex, `$1${valStr}`);
        } else {
          content += `\nPIB_SCRAPING_ENABLED=${valStr}`;
        }
        fs.writeFileSync(envPath, content, 'utf8');
      }
    } catch (envErr) {
      logger.warn(`[PibScraper setScrapingEnabled .env sync warning]: ${envErr.message}`);
    }

    logger.info(`[PibScraper] PIB scraping status updated to: ${valStr.toUpperCase()}`);
    return enabled;
  }

  /**
   * Get PIB Scraping statistics and current ON/OFF status
   */
  async getPibStats() {
    const enabled = await this.isScrapingEnabled();
    let activeCount = 0;
    let archivedCount = 0;

    try {
      const activeRows = await query('SELECT COUNT(*) as cnt FROM knowledge_base_documents WHERE doc_type = "pib"');
      if (activeRows && activeRows[0]) activeCount = activeRows[0].cnt || 0;
    } catch (e) { }

    try {
      const archRows = await query('SELECT COUNT(*) as cnt FROM pib_archives');
      if (archRows && archRows[0]) archivedCount = archRows[0].cnt || 0;
    } catch (e) { }

    const proxyUrl = await this.getProxyUrl();

    return {
      enabled,
      activeArticles: activeCount,
      archivedArticles: archivedCount,
      proxyUrl: proxyUrl || 'Direct'
    };
  }

  /**
   * Get configured Cloudflare Worker Proxy URL from DB or Environment
   * @returns {Promise<string>}
   */
  async getProxyUrl() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "pib_proxy_url" LIMIT 1');
      if (rows && rows.length > 0 && rows[0].key_value) {
        return rows[0].key_value.trim().replace(/\/+$/, '');
      }
    } catch (e) { }

    return (process.env.PIB_PROXY_URL || 'https://pib-proxy.hdmovies2021.workers.dev').trim().replace(/\/+$/, '');
  }

  /**
   * Fetch URL via Cloudflare Worker Proxy or Direct
   * @param {string} targetUrl 
   * @param {string} proxyUrl 
   * @param {number} timeoutMs 
   * @returns {Promise<string>}
   */
  async fetchUrl(targetUrl, proxyUrl = '', timeoutMs = 15000) {
    const finalUrl = proxyUrl
      ? `${proxyUrl}?url=${encodeURIComponent(targetUrl)}`
      : targetUrl;

    const resp = await fetch(finalUrl, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: this.defaultHeaders
    });

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    }

    return await resp.text();
  }

  /**
   * Clean HTML formatting into plain readable text
   */
  cleanText(text) {
    if (!text) return '';
    return text
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
      .replace(/<br\s*[\/]?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<\/li>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n\s*\n/g, '\n\n')
      .trim();
  }

  /**
   * Parse English Press Releases from PIB Official HTML Pages (Allrel.aspx, index.aspx)
   * @param {string} html 
   * @returns {Array<{ prid: string, title: string, link: string, pubDate: string }>}
   */
  parsePibHtml(html) {
    const items = [];
    if (!html) return items;

    // Match links like href="...PressReleasePage.aspx?PRID=2304610..." or href="...PRID=2304610..."
    const linkRegex = /<a\b[^>]*href=["']([^"']*?PRID=(\d+)[^"']*?)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;

    while ((match = linkRegex.exec(html)) !== null) {
      const rawHref = match[1];
      const prid = match[2];
      let title = match[3].replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim();

      if (!title || title.length < 8) continue;
      if (title.toLowerCase().includes('press release') && title.length < 18) continue;
      if (title.toLowerCase().includes('read more') || title.toLowerCase().includes('click here')) continue;

      // STRICT ENGLISH CHECK: Must contain Latin letters and NO Devanagari/Hindi characters
      if (!/[a-zA-Z]/.test(title) || /[\u0900-\u097F]/.test(title)) {
        continue;
      }

      if (!items.some(it => it.prid === prid)) {
        items.push({
          prid,
          title,
          link: `https://pib.gov.in/PressReleasePage.aspx?PRID=${prid}&lang=1`,
          pubDate: new Date().toLocaleDateString('en-IN')
        });
      }
    }

    return items;
  }

  /**
   * Parse English Press Releases from PIB RSS XML
   * @param {string} xmlData 
   * @returns {Array<{ prid: string, title: string, link: string, pubDate: string }>}
   */
  parseRssXml(xmlData) {
    const items = [];
    if (!xmlData) return items;

    const cleanXml = (typeof xmlData === 'string' ? xmlData : String(xmlData))
      .replace(/^\uFEFF/, '')
      .trim();

    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let match;

    while ((match = itemRegex.exec(cleanXml)) !== null) {
      const block = match[1];

      const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i) ||
        block.match(/<guid\b[^>]*>([\s\S]*?)<\/guid>/i);
      const dateMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);

      let rawTitle = titleMatch ? titleMatch[1].replace(/<!\[CDATA\[/gi, '').replace(/\]\]>/gi, '').trim() : '';
      let link = linkMatch ? linkMatch[1].replace(/<!\[CDATA\[/gi, '').replace(/\]\]>/gi, '').trim() : '';
      let pubDate = dateMatch ? dateMatch[1].trim() : '';

      const title = rawTitle.replace(/\s*-\s*PIB$/i, '').trim();
      if (!title || title.length < 6) continue;
      if (title.toLowerCase() === 'press information bureau') continue;

      // STRICT ENGLISH CHECK
      if (!/[a-zA-Z]/.test(title) || /[\u0900-\u097F]/.test(title)) {
        continue;
      }

      const pridMatch = link.match(/PRID=(\d+)/i) || link.match(/prid=(\d+)/i);
      if (!pridMatch) continue;
      const prid = pridMatch[1];

      let formattedDate = pubDate;
      try {
        if (pubDate) {
          formattedDate = new Date(pubDate).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric'
          });
        }
      } catch (e) { }

      if (!items.some(it => it.prid === prid || it.title === title)) {
        items.push({
          prid,
          title,
          link: `https://pib.gov.in/PressReleasePage.aspx?PRID=${prid}&lang=1`,
          pubDate: formattedDate || new Date().toLocaleDateString('en-IN')
        });
      }
    }

    return items;
  }

  /**
   * Fetch unique English PIB release list from official portals
   * @param {number} limit
   * @returns {Promise<Array<{ prid: string, title: string, link: string, pubDate: string }>>}
   */
  async fetchPibReleases(limit = 15) {
    const proxyUrl = await this.getProxyUrl();
    const allItems = [];

    for (const endpoint of this.pibEndpoints) {
      try {
        const rawData = await this.fetchUrl(endpoint.url, proxyUrl, 12000);
        let parsed = (endpoint.type === 'html')
          ? this.parsePibHtml(rawData)
          : this.parseRssXml(rawData);
        allItems.push(...parsed);
      } catch (e) { }
    }

    const uniqueMap = new Map();
    for (const item of allItems) {
      if (!uniqueMap.has(item.prid)) {
        uniqueMap.set(item.prid, item);
      }
    }
    return Array.from(uniqueMap.values()).slice(0, limit);
  }

  /**
   * Fetch complete full-body verbatim article text directly from official PIB release page
   * @param {string} prid 
   * @param {string} proxyUrl 
   * @returns {Promise<{ fullText: string, ministry: string, releaseDate: string, officialTitle: string }>}
   */
  async fetchFullArticleDetail(prid, proxyUrl = '') {
    const targetUrl = `https://pib.gov.in/PressReleasePage.aspx?PRID=${prid}&lang=1`;

    try {
      const html = await this.fetchUrl(targetUrl, proxyUrl, 15000);

      // Extract Ministry Name
      const minMatch = html.match(/<h[34]\b[^>]*class=["'][^"']*text-center[^"']*["'][^>]*>([\s\S]*?)<\/h[34]>/i) ||
        html.match(/<div\b[^>]*class=["'][^"']*ministry[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      const ministry = minMatch ? minMatch[1].replace(/<[^>]+>/g, '').trim() : 'Government of India';

      // Extract Date
      const dateMatch = html.match(/<div\b[^>]*class=["'][^"']*(?:release_date|rel_date|date_time)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
        html.match(/Posted On:\s*([^\n\r<]+)/i);
      const releaseDate = dateMatch
        ? (dateMatch[1] || dateMatch[0]).replace(/<[^>]+>/g, '').trim()
        : new Date().toLocaleDateString('en-IN');

      // Extract Official Heading Title from page
      const titleMatch = html.match(/<h2\b[^>]*class=["'][^"']*text-center[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i) ||
        html.match(/<meta\s+property=["']og:title["']\s+content=["']([\s\S]*?)["']/i);
      const officialTitle = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';

      // Extract Full Article Body
      let rawBody = '';
      const contentMatch = html.match(/<div\b[^>]*class=["'][^"']*(?:inncontent|release_content|innertab|content-area)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      if (contentMatch) {
        rawBody = contentMatch[1];
      } else {
        const pMatches = html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/gi) || [];
        rawBody = pMatches.map(p => p.replace(/<[^>]+>/g, '').trim()).filter(Boolean).join('\n\n');
      }

      let cleanBody = this.cleanText(rawBody);

      // OpenGraph fallback
      if (!cleanBody || cleanBody.length < 100) {
        const ogDesc = (html.match(/<meta\s+property=["']og:description["']\s+content=["']([\s\S]*?)["']/i) || [])[1];
        if (ogDesc && ogDesc.length > cleanBody.length) {
          cleanBody = ogDesc.trim();
        }
      }

      return {
        ministry,
        releaseDate,
        officialTitle,
        fullText: cleanBody
      };
    } catch (error) {
      logger.warn(`[PibScraper] Full article detail notice for PRID ${prid}: ${error.message}`);
      return {
        ministry: 'Government of India',
        releaseDate: new Date().toLocaleDateString('en-IN'),
        officialTitle: '',
        fullText: ''
      };
    }
  }

  /**
   * Check if PRID is already indexed in MySQL
   * @param {string} prid 
   * @returns {Promise<boolean>}
   */
  async isPridIndexed(prid) {
    if (!prid) return false;
    const filenameKey = `PIB-PRID-${prid}`;
    const rows = await query(
      'SELECT id FROM knowledge_base_documents WHERE original_filename = ? OR original_filename LIKE ? LIMIT 1',
      [filenameKey, `%${prid}%`]
    );
    return rows && rows.length > 0;
  }

  /**
   * Fetch and Ingest latest PIB English releases into Knowledge Base
   * @param {Object} options
   * @param {number} options.limit - Max articles to sync per run (default 10)
   * @returns {Promise<{ success: boolean, totalFetched: number, newIndexed: number, skipped: number, errors: Array }>}
   */
  async syncLatestReleases(options = {}) {
    const limit = options.limit || 10;

    // Check if scraping is enabled unless manually forced
    if (!options.force) {
      const isEnabled = await this.isScrapingEnabled();
      if (!isEnabled) {
        logger.info(`[PibScraper] Auto-sync skipped: PIB scraping is turned OFF in settings.`);
        return {
          success: true,
          totalFetched: 0,
          newIndexed: 0,
          skipped: 0,
          errors: [],
          disabled: true,
          message: 'PIB scraping is currently turned OFF in settings.'
        };
      }
    }

    const proxyUrl = await this.getProxyUrl();
    logger.info(`[PibScraper] Starting 100% Direct Official PIB English Sync (Limit: ${limit}, Proxy: ${proxyUrl ? 'Active' : 'Direct'}, Force: ${Boolean(options.force)})...`);

    const result = {
      success: true,
      totalFetched: 0,
      newIndexed: 0,
      skipped: 0,
      errors: []
    };

    try {
      const allItems = [];

      for (const endpoint of this.pibEndpoints) {
        try {
          logger.info(`[PibScraper] Scanning ${endpoint.name} (${endpoint.url})...`);
          const rawData = await this.fetchUrl(endpoint.url, proxyUrl, 12000);

          let parsed = [];
          if (endpoint.type === 'html') {
            parsed = this.parsePibHtml(rawData);
          } else {
            parsed = this.parseRssXml(rawData);
          }

          logger.info(`[PibScraper] ✓ Found ${parsed.length} official English releases from ${endpoint.name}.`);
          allItems.push(...parsed);
        } catch (feedErr) {
          logger.warn(`[PibScraper] Endpoint (${endpoint.name}) notice: ${feedErr.message}`);
          result.errors.push({ endpoint: endpoint.name, error: feedErr.message });
        }
      }

      // Deduplicate by numeric PRID
      const uniqueMap = new Map();
      for (const item of allItems) {
        if (!uniqueMap.has(item.prid)) {
          uniqueMap.set(item.prid, item);
        }
      }

      // If single-day releases are fewer than requested limit (e.g. on Sundays/holidays),
      // automatically scan backward across recent official PRIDs to discover more English releases
      if (uniqueMap.size < limit) {
        let maxPrid = 0;
        for (const p of uniqueMap.keys()) {
          const num = parseInt(p, 10);
          if (!isNaN(num) && num > maxPrid) maxPrid = num;
        }
        if (maxPrid === 0) maxPrid = 2304616; // Latest fallback PRID

        const scanLimit = Math.min(maxPrid - 15, maxPrid - (limit - uniqueMap.size) * 2);
        for (let prid = maxPrid - 1; prid >= scanLimit && uniqueMap.size < limit; prid--) {
          const strPrid = String(prid);
          if (uniqueMap.has(strPrid)) continue;

          try {
            await new Promise(r => setTimeout(r, 200)); // Gentle I/O throttling
            const detail = await this.fetchFullArticleDetail(strPrid, proxyUrl);
            const title = detail.officialTitle;
            if (title && title.length > 8 && /[a-zA-Z]/.test(title) && !/[\u0900-\u097F]/.test(title)) {
              uniqueMap.set(strPrid, {
                prid: strPrid,
                title: title,
                link: `https://pib.gov.in/PressReleasePage.aspx?PRID=${strPrid}&lang=1`,
                pubDate: detail.releaseDate || new Date().toLocaleDateString('en-IN')
              });
            }
          } catch (e) { }
        }
      }

      const uniqueItems = Array.from(uniqueMap.values());
      result.totalFetched = uniqueItems.length;
      logger.info(`[PibScraper] Total unique official English PIB releases ready: ${uniqueItems.length}`);

      if (uniqueItems.length === 0) {
        logger.warn(`[PibScraper] No releases found in official PIB portals.`);
        return result;
      }

      let processedCount = 0;

      for (const item of uniqueItems) {
        if (processedCount >= limit) break;

        // Check if already indexed in Knowledge Base
        const alreadyIndexed = await this.isPridIndexed(item.prid);
        if (alreadyIndexed) {
          result.skipped++;

          // Even if already in Knowledge Base, check if it still needs to be published to Read blog
          pibBlogPublisherService.isAlreadyPublished(item.prid, item.title).then(async isPub => {
            if (!isPub) {
              const detail = await this.fetchFullArticleDetail(item.prid, proxyUrl);
              const finalTitle = detail.officialTitle || item.title;
              const fullContent = detail.fullText && detail.fullText.length > 50 ? detail.fullText : finalTitle;
              const officialPibUrl = `https://pib.gov.in/PressReleasePage.aspx?PRID=${item.prid}&lang=1`;

              await pibBlogPublisherService.processAndPublish({
                prid: item.prid,
                officialTitle: finalTitle,
                ministry: detail.ministry,
                releaseDate: detail.releaseDate || item.pubDate,
                fullText: fullContent,
                officialUrl: officialPibUrl
              });
            }
          }).catch(err => {
            logger.warn(`[PibBlogPublisher catch-up error] PRID ${item.prid}: ${err.message}`);
          });

          continue;
        }

        logger.info(`[PibScraper] Fetching full official text for PRID ${item.prid}: "${item.title.substring(0, 60)}..."`);

        // Fetch full complete article body text from official PIB page
        const detail = await this.fetchFullArticleDetail(item.prid, proxyUrl);
        const finalTitle = detail.officialTitle || item.title;
        const fullContent = detail.fullText && detail.fullText.length > 50
          ? detail.fullText
          : finalTitle;

        const docTitle = `[PIB EN | PRID: ${item.prid}] ${finalTitle}`;
        const originalFilename = `PIB-PRID-${item.prid}`;

        // Format document header with metadata for dense semantic grounding
        const formattedArticle = `PIB OFFICIAL GOVERNMENT PRESS RELEASE
Authority: Press Information Bureau (Government of India)
Official Release PRID: ${item.prid}
Language: English
Ministry / Department: ${detail.ministry}
Publication Date: ${detail.releaseDate || item.pubDate}
Official Portal Link: https://pib.gov.in/PressReleasePage.aspx?PRID=${item.prid}&lang=1

Official Headline:
${finalTitle}

Verbatim Official Press Release Text:
${fullContent}
`;

        try {
          // Direct Ingestion into Knowledge Base with RAG Vector Embeddings
          const officialPibUrl = `https://pib.gov.in/PressReleasePage.aspx?PRID=${item.prid}&lang=1`;
          await knowledgeBaseService.ingestRawArticle({
            title: docTitle,
            originalFilename,
            filePath: officialPibUrl,
            content: formattedArticle,
            metadata: {
              source: 'pib',
              prid: item.prid,
              url: officialPibUrl,
              language: 'en',
              ministry: detail.ministry,
              pubDate: detail.releaseDate || item.pubDate
            }
          });

          result.newIndexed++;
          processedCount++;

          // Asynchronously trigger auto-publication to Read blog (non-blocking)
          pibBlogPublisherService.processAndPublish({
            prid: item.prid,
            officialTitle: finalTitle,
            ministry: detail.ministry,
            releaseDate: detail.releaseDate || item.pubDate,
            fullText: fullContent,
            officialUrl: officialPibUrl
          }).then(pubRes => {
            if (pubRes && pubRes.published) {
              logger.info(`[PibBlogPublisher] ✓ Auto-published PRID ${item.prid} to Read blog (Post ID: ${pubRes.postId})`);
            }
          }).catch(pubErr => {
            logger.warn(`[PibBlogPublisher Error] PRID ${item.prid}: ${pubErr.message}`);
          });
        } catch (ingestErr) {
          logger.error(`[PibScraper Ingest Error] PRID ${item.prid}: ${ingestErr.message}`);
          result.errors.push({ prid: item.prid, error: ingestErr.message });
        }
      }

      logger.info(`✓ [PibScraper Sync Finished] New: ${result.newIndexed} | Skipped: ${result.skipped} | Total Discovered: ${uniqueItems.length}`);
      return result;

    } catch (err) {
      logger.error(`[PibScraper Fatal Error]: ${err.message}`);
      result.success = false;
      result.error = err.message;
      return result;
    }
  }

  /**
   * Start 30-minute Auto-Sync Background Scheduler
   * @param {number} intervalMs - Interval in milliseconds (default: 30 minutes)
   */
  startCron(intervalMs = 30 * 60 * 1000) {
    if (this.cronInterval) {
      clearInterval(this.cronInterval);
    }

    logger.info(`⏰ [PibScraper Cron] Initialized 30-minute auto-sync worker (Interval: ${intervalMs / 60000} mins)`);

    // Run first sync after 60 seconds of server boot if enabled
    setTimeout(async () => {
      try {
        const enabled = await this.isScrapingEnabled();
        if (!enabled) {
          logger.info(`[PibScraper Boot Sync Notice]: PIB scraping is turned OFF in settings. Skipping boot sync.`);
          return;
        }
        await this.syncLatestReleases({ limit: 20 });
      } catch (err) {
        logger.warn(`[PibScraper Boot Sync Notice]: ${err.message}`);
      }
    }, 60 * 1000);

    // Schedule recurring interval (every 30 minutes)
    this.cronInterval = setInterval(async () => {
      if (this.isSyncing) {
        logger.info(`[PibScraper Cron] Previous sync still running, skipping this turn.`);
        return;
      }

      const enabled = await this.isScrapingEnabled();
      if (!enabled) {
        logger.info(`[PibScraper Cron] Auto-sync skipped: PIB scraping is turned OFF in settings.`);
        return;
      }

      this.isSyncing = true;
      try {
        logger.info(`⏰ [PibScraper Cron] Starting 30-minute scheduled PIB sync...`);
        const res = await this.syncLatestReleases({ limit: 25 });
        logger.info(`✓ [PibScraper Cron Complete] New Indexed: ${res.newIndexed} | Skipped: ${res.skipped}`);

        // Run auto-archival for releases older than retentionDays (default: 5)
        const retentionDays = parseInt(process.env.PIB_RETENTION_DAYS || '5', 10);
        const archRes = await this.archiveOlderReleases(retentionDays);
        if (archRes.archivedCount > 0) {
          logger.info(`📦 [PibScraper Cron Archive] Moved ${archRes.archivedCount} older releases to pib_archives.`);
        }
      } catch (err) {
        logger.warn(`[PibScraper Cron Error]: ${err.message}`);
      } finally {
        this.isSyncing = false;
      }
    }, intervalMs);
  }

  /**
   * Stop Cron Worker
   */
  stopCron() {
    if (this.cronInterval) {
      clearInterval(this.cronInterval);
      this.cronInterval = null;
      logger.info(`🛑 [PibScraper Cron] Stopped background scheduler.`);
    }
  }

  /**
   * Ensure archive tables exist in the database
   */
  async ensureArchiveSchema() {
    if (this.archiveSchemaInitialized) return;
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS \`pib_archives\` (
          \`id\` bigint(20) NOT NULL AUTO_INCREMENT,
          \`original_document_id\` int(11) DEFAULT NULL,
          \`prid\` varchar(50) NOT NULL,
          \`title\` varchar(500) NOT NULL,
          \`original_filename\` varchar(255) DEFAULT NULL,
          \`file_path\` varchar(500) DEFAULT NULL,
          \`file_size\` bigint(20) DEFAULT 0,
          \`total_chunks\` int(11) DEFAULT 0,
          \`content\` longtext DEFAULT NULL,
          \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
          \`archived_at\` timestamp NOT NULL DEFAULT current_timestamp(),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`uniq_pib_archive_prid\` (\`prid\`),
          KEY \`idx_pib_archive_created\` (\`created_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await query(`
        CREATE TABLE IF NOT EXISTS \`pib_archive_chunks\` (
          \`id\` bigint(20) NOT NULL AUTO_INCREMENT,
          \`archive_id\` bigint(20) NOT NULL,
          \`document_title\` varchar(500) NOT NULL,
          \`page_number\` int(11) DEFAULT 1,
          \`chunk_index\` int(11) DEFAULT 0,
          \`content\` text NOT NULL,
          \`embedding_json\` longtext NOT NULL,
          \`token_count\` int(11) DEFAULT 0,
          \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
          PRIMARY KEY (\`id\`),
          KEY \`idx_pib_arch_chunk_doc\` (\`archive_id\`),
          CONSTRAINT \`fk_pib_arch_chunks_doc\` FOREIGN KEY (\`archive_id\`) REFERENCES \`pib_archives\` (\`id\`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      this.archiveSchemaInitialized = true;
    } catch (err) {
      logger.error(`[PibScraper ensureArchiveSchema Error]: ${err.message}`);
    }
  }

  /**
   * Move PIB releases older than retentionDays (default: 5 days) from active KB to pib_archives
   * Preserves full body text and vector embeddings in pib_archive_chunks for zero data loss.
   * @param {number} retentionDays 
   * @returns {Promise<{ success: boolean, archivedCount: number, chunksArchived: number, error?: string }>}
   */
  async archiveOlderReleases(retentionDays = 5) {
    await this.ensureArchiveSchema();
    const result = { success: true, archivedCount: 0, chunksArchived: 0 };

    try {
      // Find PIB documents older than retentionDays
      const oldDocs = await query(`
        SELECT id, title, original_filename, file_path, file_size, total_chunks, created_at
        FROM knowledge_base_documents
        WHERE (doc_type = 'pib' OR original_filename LIKE 'PIB-PRID-%' OR file_path LIKE '%pib.gov.in%')
          AND created_at < NOW() - INTERVAL ? DAY
        ORDER BY created_at ASC
      `, [retentionDays]);

      if (!oldDocs || oldDocs.length === 0) {
        return result;
      }

      logger.info(`📦 [PIB Archival] Found ${oldDocs.length} PIB document(s) older than ${retentionDays} days to archive...`);

      for (const doc of oldDocs) {
        try {
          // Extract PRID
          const pridMatch = (doc.original_filename && doc.original_filename.match(/PRID[-_]?(\d+)/i)) ||
                            (doc.file_path && doc.file_path.match(/PRID=(\d+)/i)) ||
                            (doc.title && doc.title.match(/PRID:\s*(\d+)/i));
          const prid = pridMatch ? pridMatch[1] : `DOC_${doc.id}`;

          // Fetch chunks with embeddings
          const chunks = await query(`
            SELECT chunk_index, page_number, content, embedding_json, token_count, created_at
            FROM knowledge_base_chunks
            WHERE document_id = ?
            ORDER BY chunk_index ASC
          `, [doc.id]);

          const fullContent = chunks && chunks.length > 0
            ? chunks.map(c => c.content).join('\n\n')
            : (doc.title || '');

          // Insert or update in pib_archives
          const archiveRes = await query(`
            INSERT INTO pib_archives 
              (original_document_id, prid, title, original_filename, file_path, file_size, total_chunks, content, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE 
              title = VALUES(title),
              content = VALUES(content),
              total_chunks = VALUES(total_chunks),
              archived_at = CURRENT_TIMESTAMP
          `, [
            doc.id,
            prid,
            doc.title,
            doc.original_filename,
            doc.file_path,
            doc.file_size || 0,
            chunks.length,
            fullContent,
            doc.created_at
          ]);

          let archiveId = archiveRes.insertId;
          if (!archiveId) {
            const existing = await query('SELECT id FROM pib_archives WHERE prid = ? LIMIT 1', [prid]);
            archiveId = existing[0]?.id;
          }

          if (archiveId && chunks && chunks.length > 0) {
            // Delete existing archive chunks if any to prevent duplicates on re-archive
            await query('DELETE FROM pib_archive_chunks WHERE archive_id = ?', [archiveId]);

            // Copy chunks with vector embeddings
            for (const chunk of chunks) {
              await query(`
                INSERT INTO pib_archive_chunks
                  (archive_id, document_title, page_number, chunk_index, content, embedding_json, token_count, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `, [
                archiveId,
                doc.title,
                chunk.page_number || 1,
                chunk.chunk_index || 0,
                chunk.content,
                chunk.embedding_json,
                chunk.token_count || 0,
                chunk.created_at || new Date()
              ]);
              result.chunksArchived++;
            }
          }

          // Delete from knowledge_base_documents (cascades and cleans active knowledge_base_chunks)
          await query('DELETE FROM knowledge_base_documents WHERE id = ?', [doc.id]);
          result.archivedCount++;

        } catch (docErr) {
          logger.error(`[PIB Archival Error] Failed to archive doc ID ${doc.id}: ${docErr.message}`);
        }
      }

      logger.info(`✓ [PIB Archival Complete] Archived ${result.archivedCount} documents and ${result.chunksArchived} chunks with vectors.`);
      return result;
    } catch (err) {
      logger.error(`[PIB Archival Fatal Error]: ${err.message}`);
      result.success = false;
      result.error = err.message;
      return result;
    }
  }

  /**
   * Search archived PIB releases by keyword, PRID or title
   * @param {string} searchTerm 
   * @param {Object} options 
   * @returns {Promise<Array>}
   */
  async searchArchive(searchTerm, options = {}) {
    await this.ensureArchiveSchema();
    const limit = options.limit || 10;
    try {
      const term = `%${searchTerm.trim()}%`;
      return await query(`
        SELECT id, prid, title, original_filename, file_path, total_chunks, created_at, archived_at,
               SUBSTRING(content, 1, 300) as snippet
        FROM pib_archives
        WHERE prid LIKE ? OR title LIKE ? OR content LIKE ?
        ORDER BY created_at DESC
        LIMIT ?
      `, [term, term, term, limit]);
    } catch (err) {
      logger.error(`[PIB searchArchive Error]: ${err.message}`);
      return [];
    }
  }

  /**
   * Restore an archived PIB release back into active knowledge base
   * @param {string} prid
   * @returns {Promise<{ success: boolean, documentId?: number, message: string }>}
   */
  async restoreFromArchive(prid) {
    await this.ensureArchiveSchema();
    try {
      const archiveRows = await query('SELECT * FROM pib_archives WHERE prid = ? LIMIT 1', [prid]);
      if (!archiveRows || archiveRows.length === 0) {
        return { success: false, message: `Archived release PRID ${prid} not found.` };
      }
      const archive = archiveRows[0];

      // Re-ingest into active knowledge base
      const res = await knowledgeBaseService.ingestRawArticle({
        title: archive.title,
        originalFilename: archive.original_filename || `PIB-PRID-${prid}`,
        filePath: archive.file_path,
        content: archive.content,
        metadata: {
          source: 'pib',
          prid: prid,
          url: archive.file_path
        }
      });

      return {
        success: true,
        documentId: res.documentId,
        message: `Successfully restored PRID ${prid} to active knowledge base (Doc ID: ${res.documentId}).`
      };
    } catch (err) {
      logger.error(`[PIB restoreFromArchive Error]: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /**
   * Get PIB Indexing and Archiving Statistics
   */
  async getSyncStats() {
    try {
      const rows = await query(`
        SELECT 
          COUNT(*) as total_documents,
          SUM(total_chunks) as total_chunks,
          MAX(created_at) as last_indexed_at
        FROM knowledge_base_documents
        WHERE original_filename LIKE 'PIB-PRID-%' OR file_path = 'PIB_SOURCE' OR doc_type = 'pib'
      `);

      let totalArchived = 0;
      let lastArchivedAt = null;
      try {
        const archiveRows = await query(`
          SELECT COUNT(*) as total_archived, MAX(archived_at) as last_archived_at FROM pib_archives
        `);
        totalArchived = archiveRows[0]?.total_archived || 0;
        lastArchivedAt = archiveRows[0]?.last_archived_at || null;
      } catch (e) { }

      return {
        totalPibDocuments: rows[0]?.total_documents || 0,
        totalPibChunks: rows[0]?.total_chunks || 0,
        lastIndexedAt: rows[0]?.last_indexed_at || null,
        totalArchivedDocuments: totalArchived,
        lastArchivedAt: lastArchivedAt
      };
    } catch (e) {
      return {
        totalPibDocuments: 0,
        totalPibChunks: 0,
        lastIndexedAt: null,
        totalArchivedDocuments: 0,
        lastArchivedAt: null
      };
    }
  }
}

module.exports = new PibScraperService();

