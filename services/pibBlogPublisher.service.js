/**
 * PIB to Read Blog Auto-Publisher Service
 * 
 * Automatically transforms official Press Information Bureau (PIB) releases into
 * high-quality, SEO-optimized, AdSense-ready articles with 1200x675 thumbnails and
 * official "Avinandan eServices" watermarking for the blog site (avinandan.site/read).
 */

const fs = require('fs');
const path = require('path');
let axios = null;
try {
  axios = require('axios');
} catch (e) { }

let sharp = null;
try {
  sharp = require('sharp');
} catch (e) { }

let mysql = null;
try {
  mysql = require('mysql2/promise');
} catch (e) { }

const logger = require('../utils/logger');
let geminiService = null;
try {
  geminiService = require('./gemini.service');
} catch (e) { }

class PibBlogPublisherService {
  constructor() {
    this.readPool = null;
    this.resolvedReadDir = null;
    this.readConfig = null;
    this.apiKeysConfig = null;
    this.isInitialized = false;
    this.geminiKeyIndex = 0;
  }

  /**
   * Universal HTTP fetch helper (axios with native fetch fallback)
   */
  async httpFetch(url, options = {}) {
    if (axios) {
      return await axios({ url, ...options });
    }
    const fetchOptions = {
      method: options.method || 'GET',
      headers: options.headers || {},
      signal: options.timeout ? AbortSignal.timeout(options.timeout) : undefined
    };
    if (options.data) {
      fetchOptions.body = typeof options.data === 'string' ? options.data : JSON.stringify(options.data);
      if (!fetchOptions.headers['Content-Type']) {
        fetchOptions.headers['Content-Type'] = 'application/json';
      }
    }
    const resp = await fetch(url, fetchOptions);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    }
    if (options.responseType === 'arraybuffer') {
      const buffer = await resp.arrayBuffer();
      return { status: resp.status, data: Buffer.from(buffer) };
    }
    const data = await resp.json().catch(() => null);
    return { status: resp.status, data };
  }

  /**
   * Resolve and verify read directory on filesystem (Windows XAMPP or Linux VPS)
   */
  resolveReadDir() {
    if (this.resolvedReadDir && fs.existsSync(this.resolvedReadDir)) {
      return this.resolvedReadDir;
    }

    const candidatePaths = [
      process.env.READ_SITE_DIR,
      'C:\\xampp\\htdocs\\public_html\\read',
      '/home/avinanda/public_html/read',
      path.resolve(__dirname, '../../public_html/read'),
      path.resolve(__dirname, '../public_html/read'),
      path.resolve(process.cwd(), '../public_html/read')
    ].filter(Boolean);

    for (const p of candidatePaths) {
      if (fs.existsSync(p) && fs.existsSync(path.join(p, 'config.php'))) {
        this.resolvedReadDir = p;
        logger.info(`[PibBlogPublisher] Auto-discovered Read blog directory: ${p}`);
        return p;
      }
    }

    // Fallback to first non-empty candidate if dir exists
    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        this.resolvedReadDir = p;
        return p;
      }
    }

    return null;
  }

  /**
   * Parse config.php and api_keys.json from read site directory
   */
  loadSiteConfig() {
    const readDir = this.resolveReadDir();
    if (!readDir) return;

    // 1. Parse config.php
    const configPhpPath = path.join(readDir, 'config.php');
    if (fs.existsSync(configPhpPath)) {
      try {
        const content = fs.readFileSync(configPhpPath, 'utf8');
        const getDef = (key) => {
          const match = content.match(new RegExp(`define\\s*\\(\\s*['"]${key}['"]\\s*,\\s*['"]([^'"]+)['"]\\s*\\)`, 'i'));
          return match ? match[1] : null;
        };

        this.readConfig = {
          dbHost: process.env.READ_DB_HOST || getDef('DB_HOST') || 'localhost',
          dbUser: process.env.READ_DB_USER || getDef('DB_USER') || 'avinanda_read',
          dbPass: process.env.READ_DB_PASSWORD || getDef('DB_PASS') || 'avinanda_read',
          dbName: process.env.READ_DB_NAME || getDef('DB_NAME') || 'avinanda_read',
          baseUrl: process.env.READ_BASE_URL || getDef('BASE_URL') || 'https://avinandan.site/read',
          siteName: getDef('SITE_NAME') || 'Avinandan eServices'
        };
      } catch (err) {
        logger.warn(`[PibBlogPublisher] Error parsing read config.php: ${err.message}`);
      }
    }

    // 2. Parse api_keys.json
    const apiKeysPath = path.join(readDir, 'api_keys.json');
    if (fs.existsSync(apiKeysPath)) {
      try {
        const rawJson = fs.readFileSync(apiKeysPath, 'utf8');
        this.apiKeysConfig = JSON.parse(rawJson);
      } catch (e) { }
    }
  }

  /**
   * Get or create dedicated MySQL connection pool for the Read blog database
   */
  async getDbPool() {
    if (this.readPool) return this.readPool;

    this.loadSiteConfig();

    const host = this.readConfig?.dbHost || process.env.READ_DB_HOST || process.env.DB_HOST || 'localhost';
    const port = parseInt(process.env.READ_DB_PORT || process.env.DB_PORT || '3306', 10);
    const user = this.readConfig?.dbUser || process.env.READ_DB_USER || process.env.DB_USER || 'root';
    const password = (this.readConfig && typeof this.readConfig.dbPass !== 'undefined')
      ? this.readConfig.dbPass
      : (process.env.READ_DB_PASSWORD || process.env.DB_PASSWORD || '');
    const database = this.readConfig?.dbName || process.env.READ_DB_NAME || 'avinanda_read';

    try {
      this.readPool = mysql.createPool({
        host,
        port,
        user,
        password,
        database,
        connectionLimit: 5,
        waitForConnections: true,
        connectTimeout: 10000,
        charset: 'utf8mb4'
      });

      // Test connectivity
      const conn = await this.readPool.getConnection();
      conn.release();
      logger.info(`✓ [PibBlogPublisher] Successfully connected to Read database: ${database}@${host}`);
      return this.readPool;
    } catch (err) {
      logger.warn(`[PibBlogPublisher DB Warning]: Could not connect to dedicated DB (${database}): ${err.message}. Falling back to default app connection.`);
      this.readPool = null;
      return null;
    }
  }

  /**
   * Check if a PIB release with given PRID or title has already been published to news_post
   * @param {string} prid 
   * @param {string} title 
   * @returns {Promise<boolean>}
   */
  async isAlreadyPublished(prid, title) {
    try {
      const pool = await this.getDbPool();
      if (!pool) return false;

      const [rows] = await pool.query(
        `SELECT id FROM news_post 
         WHERE content LIKE ? OR title LIKE ? 
         LIMIT 1`,
        [`%PRID: ${prid}%`, `%${title.substring(0, 40)}%`]
      );

      return rows && rows.length > 0;
    } catch (err) {
      logger.warn(`[PibBlogPublisher Check Error]: ${err.message}`);
      return false;
    }
  }

  /**
   * Check how many posts were published today to avoid overwhelming the blog
   * @returns {Promise<number>}
   */
  async getTodayPostCount() {
    try {
      const pool = await this.getDbPool();
      if (!pool) return 0;

      const [rows] = await pool.query(
        `SELECT COUNT(*) as count FROM news_post 
         WHERE DATE(created_at) = CURDATE() AND category IN ('Government Schemes', 'PIB Updates', 'Current Affairs')`
      );

      return rows[0]?.count || 0;
    } catch (e) {
      return 0;
    }
  }

  /**
   * Decide if a PIB press release qualifies for automated blog publication
   * @param {object} release 
   * @returns {boolean}
   */
  shouldPublishRelease(release) {
    const { officialTitle = '', ministry = '', fullText = '' } = release;
    const textLength = fullText.length;

    // Minimum substance threshold (at least 150 words / ~600 chars)
    if (textLength < 600) return false;

    // Filter out ceremonial/tribute releases that are not public policies/schemes
    const lowerTitle = officialTitle.toLowerCase();
    const ceremonialKeywords = [
      'condoles', 'condolence', 'greets', 'greeting', 'birth anniversary',
      'death anniversary', 'wishes on the eve', 'tributes to', 'calls on'
    ];
    if (ceremonialKeywords.some(kw => lowerTitle.includes(kw))) {
      return false;
    }

    // High priority target ministries and topics
    const highPriorityMinistries = [
      'Cabinet', 'Prime Minister', 'Finance', 'Agriculture', 'Education',
      'Health', 'Railways', 'Electronics & IT', 'Commerce', 'Social Justice',
      'Rural Development', 'Skill Development', 'Renewable Energy', 'Science',
      'Youth Affairs & Sports', 'Housing and Urban Affairs', 'Defence'
    ];

    const matchMinistry = highPriorityMinistries.some(m => 
      ministry.toLowerCase().includes(m.toLowerCase())
    );

    const highPriorityTerms = [
      'scheme', 'yojana', 'approved', 'cabinet', 'policy', 'guidelines',
      'portal', 'subsidy', 'fund', 'mission', 'exam', 'recruitment', 'launch',
      'beneficiary', 'farmers', 'students', 'women', 'railway', 'vande bharat',
      'budget', 'incentive', 'amendment', 'initiative', 'pension'
    ];

    const matchTerm = highPriorityTerms.some(term => 
      lowerTitle.includes(term) || fullText.substring(0, 500).toLowerCase().includes(term)
    );

    return matchMinistry || matchTerm;
  }

  /**
   * Format and generate a comprehensive SEO blog post using Gemini
   * @param {object} release 
   * @returns {Promise<{ title: string, content: string, meta_description: string, category: string, image_query: string }|null>}
   */
  async generateBlogPostWithGemini(release) {
    const { prid, officialTitle, ministry, releaseDate, fullText, officialUrl } = release;

    const prompt = `Act as an expert Indian governance journalist and professional SEO content creator.
Transform the following official Press Information Bureau (PIB) press release into a comprehensive, highly accurate, engaging, and AdSense-friendly blog article (1200 - 1800 words).

OFFICIAL PIB DETAILS:
- PRID: ${prid}
- Headline: ${officialTitle}
- Ministry / Department: ${ministry}
- Release Date: ${releaseDate}
- Official PIB URL: ${officialUrl}

VERBATIM OFFICIAL PRESS RELEASE CONTENT:
${fullText.substring(0, 6000)}

INSTRUCTIONS:
1. 'title': Create a compelling, professional, high-CTR journalistic headline that clearly and accurately reports the announcement.
2. 'meta_description': Exactly 150-160 characters summarizing the core news, importance, and impact for search engines.
3. 'category': Dynamically classify into the most appropriate category: 'Government Schemes', 'Tech', 'Science', 'Finance', 'Career Guide', or 'General'.
4. 'image_query': A clean 2-4 word English search query for a high-quality relevant thumbnail (e.g., 'solar energy plant india', 'railway track modern', 'agriculture technology harvest').
5. 'content': Professional, long-form (1200 - 1800 words), high-ranking editorial HTML article designed for high AdSense RPM, reader retention, and search engine authority.
   
   EDITORIAL STRUCTURE (Follow standard journalism best practices):
   - Lead Paragraph: Start directly with an authoritative journalistic lead explaining the core announcement, the authority who released it, and its immediate significance.
   - <h2>Key Highlights & Major Announcements</h2>: Structured summary of key decisions, facts, and figures using <ul> and <strong> tags.
   - Contextual Analysis (Use dynamic, topic-specific <h2> and <h3> headings):
     * If policy/scheme: Explain scope, features, target beneficiaries, financial outlay, and execution strategy.
     * If infrastructure/economy/science: Explain technical specifications, economic significance, milestone timeline, and strategic advantage.
   - <blockquote>: Include at least one prominent official quote from the Minister or official press release highlighting the core vision.
   - <h2>Significance & National Impact</h2>: Thorough analytical explanation of how this development impacts the sector, public welfare, or Indian economy.
   - <h2>Frequently Asked Questions (FAQs)</h2>: 3 to 4 high-value, highly searched questions with clear, direct answers formatted with <h3> and <p> (essential for Google Rich Snippets & featured FAQs).
   - <h2>Official Source & Verification</h2>: A clean verification box stating: "This article is grounded on the official press release issued by the Press Information Bureau (PIB), Government of India (Release ID: ${prid}, ${ministry}). Access the official document: <a href=\"${officialUrl}\" target=\"_blank\" rel=\"noopener noreferrer\">${officialUrl}</a>."

Output strictly a single valid JSON object with keys:
"title", "meta_description", "category", "image_query", "content"
No markdown codeblocks or extra text. Escape any double quotes in JSON strings.`;

    try {
      let keys = (geminiService && typeof geminiService.getGlobalAdminKeys === 'function')
        ? await geminiService.getGlobalAdminKeys()
        : [];

      // Fallback: Check process.env.GEMINI_API_KEY
      if (keys.length === 0 && process.env.GEMINI_API_KEY) {
        keys = process.env.GEMINI_API_KEY.split(/[\n,]+/).map(k => k.trim()).filter(k => k.length > 5);
      }

      if (keys.length === 0) {
        logger.warn('[PibBlogPublisher] No Gemini API keys found.');
        return null;
      }

      // Candidate models for article generation (prioritize gemini-4-hydrogen deep reasoning & high-quota flash fallbacks)
      let modelCandidates = (geminiService && typeof geminiService.getModelCandidates === 'function')
        ? await geminiService.getModelCandidates('blog')
        : [];

      if (!modelCandidates || modelCandidates.length === 0) {
        modelCandidates = [
          'gemini-4-hydrogen',
          'gemini-3.5-flash-lite',
          'gemini-3.1-flash-lite',
          'gemini-3.8-flash',
          'gemini-3.7-flash',
          'gemini-3.6-flash',
          'gemini-3.5-flash'
        ];
      }

      const totalKeys = keys.length;
      const startIndex = this.geminiKeyIndex % totalKeys;
      let lastError = null;

      // True Round-Robin loop over all available Gemini keys
      for (let i = 0; i < totalKeys; i++) {
        const currentKeyIdx = (startIndex + i) % totalKeys;
        const key = keys[currentKeyIdx];
        const keyMasked = key.substring(0, 6) + '...' + key.substring(key.length - 4);

        // Fallback cascade across models for the current key
        for (const model of modelCandidates) {
          try {
            logger.info(`[PibBlogPublisher Gemini] Round-Robin Key #${currentKeyIdx + 1}/${totalKeys} (${keyMasked}) | Model: ${model}`);
            
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
            const resp = await this.httpFetch(endpoint, {
              method: 'POST',
              data: {
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                  temperature: 0.2,
                  maxOutputTokens: 8192,
                  responseMimeType: 'application/json'
                }
              },
              timeout: 60000
            });
            const rawText = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;

            if (rawText) {
              const cleanJson = rawText.trim().replace(/^```json\s*/i, '').replace(/\s*```$/i, '');
              const parsed = JSON.parse(cleanJson);

              if (parsed.title && parsed.content) {
                // Advance round-robin pointer for next execution
                this.geminiKeyIndex = (currentKeyIdx + 1) % totalKeys;
                logger.info(`✓ [PibBlogPublisher Gemini] SUCCESS with Key (${keyMasked}) | Model: ${model}`);
                return parsed;
              }
            }
          } catch (modelErr) {
            lastError = modelErr.message;
            logger.warn(`[PibBlogPublisher Gemini Fail] Key (${keyMasked}) Model (${model}): ${lastError}`);
          }
        }
      }

      logger.error(`[PibBlogPublisher] All ${totalKeys} Gemini keys & models exhausted. Last error: ${lastError}`);
      return null;
    } catch (err) {
      logger.error(`[PibBlogPublisher Gemini Error]: ${err.message}`);
      return null;
    }
  }

  /**
   * Fetch image buffer from Unsplash or Pollinations FLUX AI
   * @param {string} query 
   * @returns {Promise<Buffer|null>}
   */
  /**
   * Helper to wrap text into multiple lines for SVG rendering
   */
  wrapText(text, maxChars = 34) {
    const words = (text || 'Featured Update').split(/\s+/);
    const lines = [];
    let currentLine = '';
    for (const word of words) {
      if ((currentLine + ' ' + word).trim().length > maxChars) {
        if (currentLine) lines.push(currentLine.trim());
        currentLine = word;
      } else {
        currentLine = currentLine ? `${currentLine} ${word}` : word;
      }
    }
    if (currentLine) lines.push(currentLine.trim());
    return lines.slice(0, 4); // max 4 lines
  }

  /**
   * Fetch image buffer from Unsplash, Hugging Face FLUX, or Pollinations FLUX AI
   * @param {string} query 
   * @returns {Promise<Buffer|null>}
   */
  async fetchThumbnailBuffer(query) {
    this.loadSiteConfig();
    const cleanQuery = (query || 'Indian government scheme').trim();

    // 1. Unsplash Stock Photos API
    const unsplashKey = process.env.UNSPLASH_ACCESS_KEY || this.apiKeysConfig?.UNSPLASH_ACCESS_KEY;
    if (unsplashKey && unsplashKey.length > 10) {
      try {
        const searchUrl = `https://api.unsplash.com/photos/random?query=${encodeURIComponent(cleanQuery)}&orientation=landscape&client_id=${unsplashKey}`;
        const unsplashResp = await this.httpFetch(searchUrl, { timeout: 10000 });
        const imgUrl = unsplashResp.data?.urls?.regular || unsplashResp.data?.urls?.full;
        if (imgUrl) {
          const imgData = await this.httpFetch(imgUrl, { responseType: 'arraybuffer', timeout: 20000 });
          if (imgData.status === 200 && imgData.data) {
            logger.info(`✓ [PibBlogPublisher] Downloaded Unsplash photo for "${cleanQuery}"`);
            return Buffer.from(imgData.data);
          }
        }
      } catch (err) {
        logger.warn(`[PibBlogPublisher] Unsplash fetch notice: ${err.message}`);
      }
    }

    // 2. Hugging Face FLUX.1 Serverless AI
    const hfKey = process.env.HUGGINGFACE_API_KEY || this.apiKeysConfig?.HUGGINGFACE_API_KEY;
    if (hfKey && hfKey.length > 10) {
      try {
        logger.info(`[PibBlogPublisher] Requesting Hugging Face FLUX image for: "${cleanQuery}"`);
        const hfModel = process.env.HF_IMAGE_MODEL || 'black-forest-labs/FLUX.1-schnell';
        const hfUrl = `https://router.huggingface.co/hf-inference/models/${hfModel}`;
        const promptInput = `${cleanQuery}, 3d illustration, detailed educational banner, cinematic lighting, 4k quality, high resolution, no text watermark`;

        const hfResp = await this.httpFetch(hfUrl, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${hfKey}`,
            'Content-Type': 'application/json'
          },
          data: { inputs: promptInput },
          responseType: 'arraybuffer',
          timeout: 40000
        });

        if (hfResp.status === 200 && hfResp.data && hfResp.data.length > 2000) {
          logger.info(`✓ [PibBlogPublisher] Generated Hugging Face FLUX image for "${cleanQuery}"`);
          return Buffer.from(hfResp.data);
        }
      } catch (hfErr) {
        logger.warn(`[PibBlogPublisher] Hugging Face FLUX notice: ${hfErr.message}`);
      }
    }

    // 3. Pollinations.ai FLUX AI Generator
    try {
      const seed = Math.floor(Math.random() * 900000) + 100000;
      const enhancedPrompt = `${cleanQuery}, 3d illustration, detailed educational banner, cinematic lighting, 4k quality, high resolution, no text watermark`;
      const fluxUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(enhancedPrompt)}?width=1200&height=675&nologo=true&model=flux&seed=${seed}`;

      const fluxResp = await this.httpFetch(fluxUrl, { responseType: 'arraybuffer', timeout: 30000 });
      if (fluxResp.status === 200 && fluxResp.data) {
        logger.info(`✓ [PibBlogPublisher] Generated Pollinations FLUX thumbnail for "${cleanQuery}"`);
        return Buffer.from(fluxResp.data);
      }
    } catch (err) {
      logger.warn(`[PibBlogPublisher] Pollinations FLUX notice: ${err.message}`);
    }

    return null;
  }

  /**
   * Process thumbnail with Sharp: resize to 1200x675, crop, and overlay the official
   * "Avinandan eServices" watermark banner at the bottom matching read's aesthetics.
   * @param {Buffer|null} imageBuffer 
   * @param {string} title 
   * @param {string} category
   * @returns {Promise<string|null>} Relative path e.g. "post_images/post_img_12345.jpg"
   */
  async processAndSaveThumbnail(imageBuffer, title = '', category = 'Government Schemes') {
    const readDir = this.resolveReadDir();
    if (!readDir) {
      logger.warn('[PibBlogPublisher] Read directory not found. Cannot save thumbnail.');
      return null;
    }

    const postImagesDir = path.join(readDir, 'post_images');
    if (!fs.existsSync(postImagesDir)) {
      fs.mkdirSync(postImagesDir, { recursive: true });
    }

    const filename = `post_img_${Date.now()}_${Math.floor(Math.random() * 10000)}.jpg`;
    const absoluteSavePath = path.join(postImagesDir, filename);
    const relativePath = `post_images/${filename}`;

    const width = 1200;
    const height = 675;
    const bannerHeight = 60;
    const bannerY = height - bannerHeight;

    // Load exact Alkatra-Medium.ttf font used by read/ for pixel-perfect brand fidelity
    let alkatraBase64 = '';
    const fontCandidates = [
      path.join(__dirname, '../fonts/Alkatra-Medium.ttf'),
      path.join(readDir, 'fonts/Alkatra-Medium.ttf')
    ];
    for (const fontPath of fontCandidates) {
      if (fs.existsSync(fontPath)) {
        try {
          alkatraBase64 = fs.readFileSync(fontPath).toString('base64');
          break;
        } catch (e) { }
      }
    }

    const fontStyleBlock = alkatraBase64 ? `
      <style>
        @font-face {
          font-family: 'Alkatra';
          src: url('data:font/truetype;charset=utf-8;base64,${alkatraBase64}') format('truetype');
          font-weight: 500;
          font-style: normal;
        }
        .alkatra-brand {
          font-family: 'Alkatra', cursive, sans-serif;
          font-size: 26px;
          fill: #ffffff;
        }
      </style>
    ` : `
      <style>
        .alkatra-brand {
          font-family: 'Alkatra', 'Segoe UI', Arial, sans-serif;
          font-size: 22px;
          font-weight: bold;
          fill: #ffffff;
        }
      </style>
    `;

    // SVG Watermark matching exact brand standards of Avinandan eServices with Alkatra font
    const svgWatermark = `
      <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          ${fontStyleBlock}
        </defs>
        <!-- Translucent dark bottom bar -->
        <rect x="0" y="${bannerY}" width="${width}" height="${bannerHeight}" fill="#0f172a" fill-opacity="0.8" />
        
        <!-- Subtle accent separator line -->
        <line x1="0" y1="${bannerY}" x2="${width}" y2="${bannerY}" stroke="#6366f1" stroke-width="2" stroke-opacity="0.9" />
        
        <!-- Left Badge / Source Indicator -->
        <rect x="30" y="${bannerY + 16}" width="165" height="28" rx="4" fill="#6366f1" fill-opacity="0.25" />
        <text x="42" y="${bannerY + 35}" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#a5b4fc">
          PIB OFFICIAL UPDATE
        </text>

        <!-- Right-Aligned Official Brand Watermark in exact Alkatra font -->
        <text x="${width - 30}" y="${bannerY + 41}" class="alkatra-brand" text-anchor="end">
          Avinandan eServices
        </text>
      </svg>
    `;

    try {
      if (!sharp) {
        // Safe fallback if sharp is not installed
        if (imageBuffer && imageBuffer.length > 1000) {
          fs.writeFileSync(absoluteSavePath, imageBuffer);
          logger.info(`✓ [PibBlogPublisher] Saved thumbnail without watermark (Sharp module not active): ${relativePath}`);
          return relativePath;
        }
        return 'images/default_thumbnail.jpg';
      }

      let sharpPipeline;

      if (imageBuffer && imageBuffer.length > 1000) {
        // Resize downloaded/generated image to 1200x675
        sharpPipeline = sharp(imageBuffer)
          .resize(width, height, { fit: 'cover', position: 'center' });
      } else {
        // Dynamic sleek gradient banner with dynamic multi-line title and category
        const cleanTitle = (title || 'Official Government Announcement').replace(/<[^>]+>/g, '').trim();
        const lines = this.wrapText(cleanTitle, 36);
        const titleTspans = lines.map((line, i) => {
          const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          return `<tspan x="80" dy="${i === 0 ? 0 : 54}">${escaped}</tspan>`;
        }).join('');
        const badgeCategory = (category || 'OFFICIAL RELEASE').toUpperCase().replace(/&/g, '&amp;');
        const badgeWidth = Math.max(160, badgeCategory.length * 11 + 35);

        const fallbackSvg = `
          <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#080c14" />
                <stop offset="50%" stop-color="#0f172a" />
                <stop offset="100%" stop-color="#1e1b4b" />
              </linearGradient>
              ${fontStyleBlock}
            </defs>
            <rect width="${width}" height="${height}" fill="url(#grad)" />
            <circle cx="${width - 120}" cy="180" r="320" fill="#6366f1" fill-opacity="0.12" />
            <circle cx="120" cy="${height - 120}" r="220" fill="#38bdf8" fill-opacity="0.08" />
            <rect x="0" y="0" width="${width}" height="8" fill="#6366f1" />
            
            <!-- Category Badge -->
            <rect x="80" y="90" width="${badgeWidth}" height="38" rx="6" fill="#6366f1" fill-opacity="0.35" />
            <text x="96" y="115" font-family="'Segoe UI', Roboto, sans-serif" font-size="14" font-weight="bold" fill="#a5b4fc">
              ${badgeCategory}
            </text>
            
            <!-- Multi-line Dynamic Post Title -->
            <text x="80" y="210" font-family="'Segoe UI', Roboto, sans-serif" font-size="38" font-weight="bold" fill="#ffffff">
              ${titleTspans}
            </text>
          </svg>
        `;
        sharpPipeline = sharp(Buffer.from(fallbackSvg));
      }

      await sharpPipeline
        .composite([{ input: Buffer.from(svgWatermark), top: 0, left: 0 }])
        .jpeg({ quality: 90, progressive: true })
        .toFile(absoluteSavePath);

      logger.info(`✓ [PibBlogPublisher] Processed & saved watermarked thumbnail: ${relativePath}`);
      return relativePath;
    } catch (err) {
      logger.error(`[PibBlogPublisher Sharp Error]: ${err.message}`);
      return 'images/default_thumbnail.jpg';
    }
  }

  /**
   * Save JSON file to read/json/YYYY-MM-DD/ matching read's archival pattern
   */
  saveJsonBackup(postId, category, postData) {
    const readDir = this.resolveReadDir();
    if (!readDir) return;

    try {
      const today = new Date().toISOString().split('T')[0];
      const jsonDir = path.join(readDir, 'json', today);
      if (!fs.existsSync(jsonDir)) {
        fs.mkdirSync(jsonDir, { recursive: true });
      }

      const safeCategory = (category || 'General').replace(/[^a-zA-Z0-9\-_.]/g, '_');
      const jsonFilePath = path.join(jsonDir, `${postId}_${safeCategory}.json`);
      fs.writeFileSync(jsonFilePath, JSON.stringify(postData, null, 2), 'utf8');
      logger.info(`[PibBlogPublisher] Saved JSON snapshot: ${jsonFilePath}`);
    } catch (e) { }
  }

  /**
   * Main Pipeline: Process a single PIB release and auto-publish to read blog
   * @param {object} release - { prid, officialTitle, ministry, releaseDate, fullText, officialUrl }
   * @returns {Promise<{ published: boolean, postId?: number, reason?: string }>}
   */
  async processAndPublish(release) {
    if (process.env.READ_AUTO_PUBLISH_ENABLED === 'false') {
      return { published: false, reason: 'Auto-publish disabled via env' };
    }

    const { prid, officialTitle } = release;

    // 1. Check if release meets criteria
    if (!this.shouldPublishRelease(release)) {
      return { published: false, reason: 'Does not qualify high-priority scheme/policy filter' };
    }

    // 2. Check duplicate
    const alreadyPublished = await this.isAlreadyPublished(prid, officialTitle);
    if (alreadyPublished) {
      return { published: false, reason: `PRID ${prid} already published` };
    }

    // 3. Daily limit check (default: 6 posts per day)
    const dailyLimit = parseInt(process.env.READ_DAILY_POST_LIMIT || '6', 10);
    const todayCount = await this.getTodayPostCount();
    if (todayCount >= dailyLimit) {
      return { published: false, reason: `Daily limit of ${dailyLimit} posts reached for today` };
    }

    logger.info(`📰 [PibBlogPublisher] Processing PIB release PRID ${prid} for Read blog: "${officialTitle.substring(0, 50)}..."`);

    // 4. Generate post with Gemini
    const postData = await this.generateBlogPostWithGemini(release);
    if (!postData) {
      return { published: false, reason: 'Gemini post generation failed' };
    }

    // 5. Generate and watermark 1200x675 thumbnail
    const imgBuffer = await this.fetchThumbnailBuffer(postData.image_query || officialTitle);
    const relativeImagePath = await this.processAndSaveThumbnail(imgBuffer, postData.title);

    // 6. Insert into news_post table
    try {
      const pool = await this.getDbPool();
      if (!pool) {
        return { published: false, reason: 'Could not connect to Read database' };
      }

      const [insertResult] = await pool.execute(
        `INSERT INTO news_post (title, content, meta_description, category, image, status, views, comments_enabled, created_at)
         VALUES (?, ?, ?, ?, ?, 'published', 0, 1, NOW())`,
        [
          postData.title,
          postData.content,
          postData.meta_description || '',
          postData.category || 'Government Schemes',
          relativeImagePath || 'images/default_thumbnail.jpg'
        ]
      );

      const postId = insertResult.insertId;
      logger.info(`🎉 [PibBlogPublisher] SUCCESS! Published post ID ${postId}: "${postData.title}"`);

      // 7. Save JSON backup
      this.saveJsonBackup(postId, postData.category, postData);

      // 8. Ping sitemap.php if possible
      try {
        if (this.readConfig?.baseUrl) {
          axios.get(`${this.readConfig.baseUrl}/sitemap.php`, { timeout: 5000 }).catch(() => { });
        }
      } catch (e) { }

      return { published: true, postId, title: postData.title };
    } catch (dbErr) {
      logger.error(`[PibBlogPublisher DB Insert Error]: ${dbErr.message}`);
      return { published: false, reason: dbErr.message };
    }
  }
}

module.exports = new PibBlogPublisherService();
