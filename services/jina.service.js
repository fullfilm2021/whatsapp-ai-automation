/**
 * Jina AI Reader & Live Web Search Service
 * Provides ultra-clean Markdown web content reading (r.jina.ai) and real-time web search (s.jina.ai)
 * Integrated with Gemini Decision 1 Router for zero-latency, token-efficient web grounding
 */

const https = require('https');
let logger = console;
try {
  logger = require('../utils/logger');
} catch (e) {
  logger = console;
}

class JinaService {
  constructor() {
    this.cache = new Map(); // url/query -> { data, timestamp }
    this.cacheTtlMs = 15 * 60 * 1000; // 15 minutes cache
    this.maxContentLength = 4000; // Clip markdown to 4000 characters to keep prompt compact
  }

  /**
   * Get active Jina API Key from environment
   * @returns {string}
   */
  getApiKey() {
    return process.env.JINA_API_KEY ? process.env.JINA_API_KEY.trim() : '';
  }

  /**
   * Fetch HTTPS GET request with Jina headers
   * @param {string} hostname - e.g. 'r.jina.ai' or 's.jina.ai'
   * @param {string} path - url or search query
   * @param {number} timeoutMs
   * @returns {Promise<string|null>}
   */
  _fetch(hostname, path, timeoutMs = 8000) {
    return new Promise((resolve) => {
      const apiKey = this.getApiKey();
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
        'Accept': 'text/plain, application/json, text/markdown, */*'
      };

      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const options = {
        hostname,
        path,
        method: 'GET',
        headers,
        timeout: timeoutMs
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            logger.warn(`[Jina Service] HTTP ${res.statusCode} from ${hostname}${path.substring(0, 50)}`);
            resolve(null);
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        logger.warn(`[Jina Service] Timeout after ${timeoutMs}ms from ${hostname}`);
        resolve(null);
      });

      req.on('error', (err) => {
        logger.warn(`[Jina Service] Request error: ${err.message}`);
        resolve(null);
      });

      req.end();
    });
  }

  /**
   * Read webpage content and convert to clean Markdown via r.jina.ai
   * @param {string} targetUrl - Webpage URL (http/https)
   * @returns {Promise<string|null>}
   */
  async readUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return null;
    const cleanUrl = targetUrl.trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) return null;

    // Check memory cache
    const cached = this.cache.get(cleanUrl);
    if (cached && (Date.now() - cached.timestamp < this.cacheTtlMs)) {
      return cached.data;
    }

    try {
      const startTime = Date.now();
      const rawData = await this._fetch('r.jina.ai', `/${cleanUrl}`, 9000);
      if (!rawData) return null;

      // Clean and clip markdown
      let text = rawData.trim();
      if (text.length > this.maxContentLength) {
        text = text.substring(0, this.maxContentLength) + '\n\n...[Content truncated for brevity]';
      }

      this.cache.set(cleanUrl, { data: text, timestamp: Date.now() });
      const latency = Date.now() - startTime;
      logger.info(`[Jina Reader] Successfully parsed ${cleanUrl} in ${latency}ms (${text.length} chars)`);
      return text;
    } catch (e) {
      logger.warn(`[Jina Reader Error]: ${e.message}`);
      return null;
    }
  }

  /**
   * Search the live web via s.jina.ai
   * @param {string} query - Search keywords
   * @returns {Promise<string|null>}
   */
  async search(query) {
    if (!query || typeof query !== 'string') return null;
    const cleanQuery = query.trim();
    if (cleanQuery.length === 0) return null;

    const cacheKey = `search:${cleanQuery.toLowerCase()}`;
    const cached = this.cache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < 10 * 60 * 1000)) { // 10 min cache for search
      return cached.data;
    }

    try {
      const startTime = Date.now();
      const rawData = await this._fetch('s.jina.ai', `/${encodeURIComponent(cleanQuery)}`, 9000);
      if (!rawData) return null;

      let text = rawData.trim();
      if (text.length > this.maxContentLength) {
        text = text.substring(0, this.maxContentLength) + '\n\n...[Search results truncated]';
      }

      this.cache.set(cacheKey, { data: text, timestamp: Date.now() });
      const latency = Date.now() - startTime;
      logger.info(`[Jina Search] Live search completed for "${cleanQuery}" in ${latency}ms`);
      return text;
    } catch (e) {
      logger.warn(`[Jina Search Error]: ${e.message}`);
      return null;
    }
  }

  /**
   * Check if a message contains a readable URL (excluding media/video sites handled by video service)
   * @param {string} text
   * @returns {string|null} - Extracted URL or null
   */
  extractReadableUrl(text) {
    if (!text || typeof text !== 'string') return null;
    const match = text.match(/https?:\/\/[^\s<>"'{}|\\^`\[\]]+/i);
    if (!match) return null;
    const url = match[0];

    // Exclude direct video/audio streaming platforms handled separately
    if (/youtube\.com|youtu\.be|facebook\.com\/reel|instagram\.com\/(?:reel|p)\/|tiktok\.com/i.test(url)) {
      return null;
    }

    return url;
  }
}

module.exports = new JinaService();
