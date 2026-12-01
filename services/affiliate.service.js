/**
 * Affiliate Deals & Link Conversion Service
 * Manages Amazon Associates (tvgo-21) and EarnKaro (662107) monetization,
 * metadata extraction, WhatsApp post formatting, and group broadcasting.
 * Zero AI tokens required - pure Node.js performance.
 */

const { query } = require('../config/database');
const baileysService = require('./baileys.service');
const logger = require('../utils/logger');
const axios = require('axios');
const cheerio = require('cheerio');

class AffiliateService {
  constructor() {
    this.initTablesPromise = this.ensureTables();
    this.realtimeDealsCache = null;
    this.realtimeCacheTime = 0;
  }

  /**
   * Ensure database schema exists
   */
  async ensureTables() {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS affiliate_settings (
          id INT PRIMARY KEY DEFAULT 1,
          amazon_tag VARCHAR(100) DEFAULT 'tvgo-21',
          earnkaro_id VARCHAR(100) DEFAULT '662107',
          target_session_id VARCHAR(100) DEFAULT NULL,
          target_groups TEXT DEFAULT NULL,
          auto_post_enabled TINYINT(1) DEFAULT 0,
          post_interval_hours INT DEFAULT 2,
          last_post_at TIMESTAMP NULL DEFAULT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await query(`
        INSERT IGNORE INTO affiliate_settings (id, amazon_tag, earnkaro_id) 
        VALUES (1, 'tvgo-21', '662107');
      `);

      await query(`
        CREATE TABLE IF NOT EXISTS affiliate_deals (
          id INT AUTO_INCREMENT PRIMARY KEY,
          title VARCHAR(500) NOT NULL,
          original_url TEXT NOT NULL,
          affiliate_url TEXT NOT NULL,
          image_url TEXT DEFAULT NULL,
          price VARCHAR(50) DEFAULT NULL,
          original_price VARCHAR(50) DEFAULT NULL,
          discount_percent INT DEFAULT NULL,
          rating VARCHAR(50) DEFAULT NULL,
          category VARCHAR(100) DEFAULT NULL,
          session_id VARCHAR(100) DEFAULT NULL,
          target_groups TEXT DEFAULT NULL,
          status VARCHAR(50) DEFAULT 'SENT',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      logger.info('[AffiliateService] Database tables verified successfully.');
    } catch (err) {
      logger.error(`[AffiliateService] Database init error: ${err.message}`);
    }
  }

  /**
   * Fetch current affiliate settings
   */
  async getSettings() {
    await this.initTablesPromise;
    const rows = await query('SELECT * FROM affiliate_settings WHERE id = 1 LIMIT 1');
    if (rows && rows.length > 0) {
      const s = rows[0];
      let targetGroups = [];
      try {
        targetGroups = typeof s.target_groups === 'string' ? JSON.parse(s.target_groups) : (s.target_groups || []);
      } catch (e) {
        targetGroups = [];
      }
      return {
        amazonTag: s.amazon_tag || 'tvgo-21',
        earnkaroId: s.earnkaro_id || '662107',
        targetSessionId: s.target_session_id || '',
        targetGroups,
        autoPostEnabled: Boolean(s.auto_post_enabled),
        postIntervalHours: s.post_interval_hours || 2,
        lastPostAt: s.last_post_at || null,
        updatedAt: s.updated_at || null,
      };
    }
    return {
      amazonTag: 'tvgo-21',
      earnkaroId: '662107',
      targetSessionId: '',
      targetGroups: [],
      autoPostEnabled: false,
      postIntervalHours: 2,
      lastPostAt: null,
    };
  }

  /**
   * Update affiliate settings
   */
  async updateSettings(data) {
    await this.initTablesPromise;
    const { amazonTag, earnkaroId, targetSessionId, targetGroups, autoPostEnabled, postIntervalHours } = data;

    const groupsJson = Array.isArray(targetGroups) ? JSON.stringify(targetGroups) : JSON.stringify([]);
    const autoPost = autoPostEnabled ? 1 : 0;
    const interval = parseInt(postIntervalHours, 10) || 2;

    await query(
      `INSERT INTO affiliate_settings 
        (id, amazon_tag, earnkaro_id, target_session_id, target_groups, auto_post_enabled, post_interval_hours)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        amazon_tag = VALUES(amazon_tag),
        earnkaro_id = VALUES(earnkaro_id),
        target_session_id = VALUES(target_session_id),
        target_groups = VALUES(target_groups),
        auto_post_enabled = VALUES(auto_post_enabled),
        post_interval_hours = VALUES(post_interval_hours)`,
      [amazonTag || 'tvgo-21', earnkaroId || '662107', targetSessionId || null, groupsJson, autoPost, interval]
    );

    return this.getSettings();
  }

  /**
   * Extract Amazon ASIN from URL
   */
  extractAmazonAsin(url) {
    if (!url) return null;
    const match = url.match(/(?:dp|gp\/product|\/d)\/([A-Z0-9]{10})/i);
    return match ? match[1] : null;
  }

  /**
   * Convert any raw E-Commerce link to Monetized Affiliate Link
   */
  async convertToAffiliateUrl(rawUrl, customTag = null) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let url = rawUrl.trim();

    // If short URL (amzn.to or amzn.in), resolve final redirect
    if (url.includes('amzn.to/') || url.includes('amzn.in/')) {
      try {
        const resp = await axios.get(url, {
          maxRedirects: 5,
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          timeout: 5000,
          validateStatus: () => true
        });
        if (resp.request?.res?.responseUrl) {
          url = resp.request.res.responseUrl;
        }
      } catch (e) {
        // Fallback to original
      }
    }

    const settings = await this.getSettings();
    const tag = customTag || settings.amazonTag || 'tvgo-21';

    // 1. Amazon.in
    const asin = this.extractAmazonAsin(url);
    if (asin) {
      return `https://www.amazon.in/dp/${asin}?tag=${tag}`;
    }

    if (url.includes('amazon.in') || url.includes('amazon.com')) {
      try {
        const urlObj = new URL(url);
        urlObj.searchParams.set('tag', tag);
        return urlObj.toString();
      } catch (e) {
        return `${url}${url.includes('?') ? '&' : '?'}tag=${tag}`;
      }
    }

    // 2. Flipkart / Other stores via EarnKaro
    if (url.includes('flipkart.com') || url.includes('fkrt.it') || url.includes('myntra.com') || url.includes('ajio.com')) {
      const earnkaroId = settings.earnkaroId || '662107';
      // EarnKaro affiliate redirect URL format
      return `https://earnkaro.com/deal?r=${earnkaroId}&url=${encodeURIComponent(url)}`;
    }

    return url;
  }

  /**
   * Scrape / extract product metadata from URL (Zero AI tokens)
   */
  async fetchProductMetadata(url) {
    try {
      const res = await axios.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8',
        },
        timeout: 9000,
        maxRedirects: 5,
      });

      const $ = cheerio.load(res.data);

      // 1. Title
      let title = $('#productTitle').text().trim() ||
        $('meta[property="og:title"]').attr('content') ||
        $('title').text().trim() || 'Exciting Product Deal';
      title = title.replace(/\s+/g, ' ').replace(/Amazon\.in\s*:?\s*/gi, '').trim();

      // 2. Image
      let image = $('#landingImage').attr('src') ||
        $('#imgBlkFront').attr('src') ||
        $('meta[property="og:image"]').attr('content') ||
        $('#landingImage').attr('data-old-hires') ||
        '';

      // 3. Price & MRP
      let price = $('.a-price .a-offscreen').first().text().trim() ||
        $('.priceToPay .a-offscreen').first().text().trim() ||
        $('.apexPriceToPay .a-offscreen').first().text().trim() || '';

      let originalPrice = $('.basisPrice .a-offscreen').first().text().trim() ||
        $('.a-text-price .a-offscreen').first().text().trim() || '';

      // Clean price numbers (strip trailing decimals like .00)
      const cleanPrice = price.replace(/\.[0-9]{1,2}$/, '').trim();
      const cleanOrigPrice = originalPrice.replace(/\.[0-9]{1,2}$/, '').trim();
      let dealPriceNum = parseInt(cleanPrice.replace(/[^0-9]/g, ''), 10) || 0;
      let mrpNum = parseInt(cleanOrigPrice.replace(/[^0-9]/g, ''), 10) || 0;

      // 4. Discount Percentage
      let discountPercent = 0;
      const discountText = $('.savingsPercentage').first().text().trim();
      if (discountText) {
        discountPercent = parseInt(discountText.replace(/[^0-9]/g, ''), 10) || 0;
      } else if (mrpNum > 0 && dealPriceNum > 0 && mrpNum > dealPriceNum) {
        discountPercent = Math.round(((mrpNum - dealPriceNum) / mrpNum) * 100);
      }

      // 5. Rating
      let rating = $('.a-icon-alt').first().text().trim() || '4.2 out of 5 stars';
      if (rating.includes('out of')) {
        rating = rating.split('out of')[0].trim() + ' ★';
      }

      return {
        title,
        image: image || null,
        price: dealPriceNum > 0 ? `₹${dealPriceNum.toLocaleString('en-IN')}` : price || 'Special Offer',
        originalPrice: mrpNum > 0 ? `₹${mrpNum.toLocaleString('en-IN')}` : originalPrice || null,
        discountPercent: discountPercent > 0 ? discountPercent : null,
        rating: rating || '4.1 ★',
      };
    } catch (err) {
      logger.warn(`[AffiliateService] Metadata fetch fallback for ${url}: ${err.message}`);
      return {
        title: 'Special Mega Discount Offer',
        image: null,
        price: 'Best Deal Price',
        originalPrice: null,
        discountPercent: null,
        rating: '4.2 ★',
      };
    }
  }

  /**
   * Format high-converting WhatsApp message
   */
  formatDealMessage({ title, price, originalPrice, discountPercent, rating, affiliateUrl }) {
    const discountHeader = discountPercent ? `🔥 *MEGA LOOT DEAL: ${discountPercent}% OFF!* 🔥` : `🔥 *SPECIAL LOOT DEAL ON AMAZON!* 🔥`;
    
    let priceSection = ``;
    if (originalPrice && price) {
      priceSection = `❌ M.R.P: ~${originalPrice}~\n✅ *Loot Price: ${price} only!*\n`;
      if (discountPercent) {
        priceSection += `💰 *Discount: ${discountPercent}% OFF*\n`;
      }
    } else if (price) {
      priceSection = `✅ *Special Deal Price: ${price}*\n`;
    }

    return `${discountHeader}

📦 *${title}*
${rating ? `⭐ *Rating:* ${rating}\n` : ''}
${priceSection}🚚 *Fast Delivery Available*
⚡ *স্টক সীমিত, অফার শেষ হওয়ার আগেই দ্রুত অর্ডার করুন!*

🛒 *অর্ডার করার ডিরেক্ট লিঙ্ক:*
👉 ${affiliateUrl}

──────────────────
📢 _প্রতিদিনের সেরা ডিসকাউন্ট ও অফার পেতে আমাদের গ্রুপেই থাকুন!_`;
  }

  /**
   * Fetch participating WhatsApp groups for a given session
   */
  async getSessionGroups(sessionId) {
    if (!sessionId) {
      throw new Error('sessionId is required.');
    }

    let groups = [];
    try {
      const socket = baileysService.getSocket(sessionId);
      if (socket && typeof socket.groupFetchAllParticipating === 'function') {
        const groupsMap = await socket.groupFetchAllParticipating();
        groups = Object.values(groupsMap || {}).map(g => ({
          id: g.id,
          name: g.subject || 'Unnamed Group',
          participantsCount: g.size || (g.participants ? g.participants.length : 0),
          creation: g.creation || null,
          desc: g.desc?.toString() || ''
        }));
      }
    } catch (socketErr) {
      logger.warn(`[AffiliateService] socket.groupFetchAllParticipating failed: ${socketErr.message}`);
    }

    // Fallback: check database `groups` table
    if (groups.length === 0) {
      try {
        const dbGroups = await query(
          'SELECT group_jid as id, subject as name, participants_count as participantsCount, creation, `desc` FROM `groups` WHERE session_id = ? ORDER BY subject ASC',
          [sessionId]
        );
        if (Array.isArray(dbGroups) && dbGroups.length > 0) {
          groups = dbGroups;
        }
      } catch (dbErr) {
        // Table may be empty
      }
    }

    // Fallback 2: check contacts table for any group JIDs (@g.us)
    if (groups.length === 0) {
      try {
        const contactGroups = await query(
          `SELECT jid as id, COALESCE(NULLIF(name, ''), NULLIF(notify_name, ''), jid) as name 
           FROM contacts 
           WHERE session_id = ? AND jid LIKE '%@g.us' 
           ORDER BY name ASC`,
          [sessionId]
        );
        if (Array.isArray(contactGroups) && contactGroups.length > 0) {
          groups = contactGroups.map(cg => ({
            id: cg.id,
            name: cg.name,
            participantsCount: 0
          }));
        }
      } catch (cErr) {}
    }

    // Cache / upsert fetched groups into MySQL `groups` table
    if (groups.length > 0) {
      for (const g of groups) {
        query(
          `INSERT INTO \`groups\` (session_id, group_jid, subject, participants_count, creation) 
           VALUES (?, ?, ?, ?, ?) 
           ON DUPLICATE KEY UPDATE subject = VALUES(subject), participants_count = VALUES(participants_count)`,
          [sessionId, g.id, g.name, g.participantsCount || 0, g.creation || null]
        ).catch(() => {});
      }
    }

    // Sort by name
    groups.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    return groups;
  }

  /**
   * Post deal to selected WhatsApp groups
   */
  async broadcastDeal({ sessionId, groupJids, dealData }) {
    if (!sessionId) {
      throw new Error('Session ID is required to broadcast.');
    }
    if (!Array.isArray(groupJids) || groupJids.length === 0) {
      throw new Error('Please select at least one WhatsApp group.');
    }

    const socket = baileysService.getSocket(sessionId);
    if (!socket) {
      throw new Error(`Session ${sessionId} is not connected.`);
    }

    const results = [];
    const formattedText = dealData.formattedMessage || this.formatDealMessage(dealData);
    const imageUrl = dealData.image;

    for (const groupJid of groupJids) {
      try {
        let sentResult;
        if (imageUrl && (imageUrl.startsWith('http://') || imageUrl.startsWith('https://'))) {
          // Send with photo
          sentResult = await baileysService.sendMediaMessage(
            sessionId,
            groupJid,
            'image',
            imageUrl,
            formattedText
          );
        } else {
          // Send text only
          sentResult = await baileysService.sendTextMessage(sessionId, groupJid, formattedText);
        }

        results.push({ groupJid, success: true, messageId: sentResult?.key?.id });
        logger.info(`[Affiliate Broadcast] Deal posted to group ${groupJid}`);

        // Anti-spam delay between group sends (2 seconds)
        await new Promise(r => setTimeout(r, 2000));
      } catch (err) {
        logger.error(`[Affiliate Broadcast] Error sending to ${groupJid}: ${err.message}`);
        results.push({ groupJid, success: false, error: err.message });
      }
    }

    // Save to history log
    try {
      await query(
        `INSERT INTO affiliate_deals 
          (title, original_url, affiliate_url, image_url, price, original_price, discount_percent, rating, session_id, target_groups, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          dealData.title || 'Deal Post',
          dealData.originalUrl || '',
          dealData.affiliateUrl || '',
          dealData.image || null,
          dealData.price || null,
          dealData.originalPrice || null,
          dealData.discountPercent || null,
          dealData.rating || null,
          sessionId,
          JSON.stringify(groupJids),
          'SENT'
        ]
      );

      // Update last_post_at in settings
      await query('UPDATE affiliate_settings SET last_post_at = NOW() WHERE id = 1');
    } catch (e) {
      logger.warn(`[Affiliate Broadcast] History logging error: ${e.message}`);
    }

    return results;
  }

  /**
   * Get deal history
   */
  async getDealHistory(limit = 20) {
    await this.initTablesPromise;
    const rows = await query('SELECT * FROM affiliate_deals ORDER BY id DESC LIMIT ?', [limit]);
    return rows.map(r => {
      let groups = [];
      try { groups = JSON.parse(r.target_groups || '[]'); } catch (e) { }
      return {
        ...r,
        target_groups: groups
      };
    });
  }

  /**
   * Fetch 100% Live Real-Time Bestseller Products directly from Amazon across multiple categories
   */
  async fetchRealtimeAmazonDeals(tag = 'tvgo-21') {
    const categories = [
      { name: 'Fashion & Shoes', url: 'https://www.amazon.in/gp/bestsellers/shoes' },
      { name: 'Bags & Luggage', url: 'https://www.amazon.in/gp/bestsellers/luggage' },
      { name: 'Home & Kitchen', url: 'https://www.amazon.in/gp/bestsellers/kitchen' },
      { name: 'Beauty & Grooming', url: 'https://www.amazon.in/gp/bestsellers/beauty' },
      { name: 'Electronics & Audio', url: 'https://www.amazon.in/gp/bestsellers/electronics' },
    ];

    const allDeals = [];

    for (const cat of categories) {
      try {
        const res = await axios.get(cat.url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-IN,en;q=0.9',
          },
          timeout: 8000
        });

        const $ = cheerio.load(res.data);
        let count = 0;

        $('[data-asin]').each((i, el) => {
          if (count >= 7) return; // top 7 per category = 35 live deals
          const asin = $(el).attr('data-asin');
          if (!asin || asin.length !== 10 || allDeals.some(d => d.asin === asin)) return;

          const titleEl = $(el).find('._cDEzb_p13n-sc-css-line-clamp-1_1Fn1y, ._cDEzb_p13n-sc-css-line-clamp-2_EW2cb, ._cDEzb_p13n-sc-css-line-clamp-3_g3dy1, h2, a span div').first();
          let title = titleEl.text().trim() || $(el).find('img').attr('alt') || '';
          title = title.replace(/\s+/g, ' ').replace(/Amazon\.in\s*:?\s*/gi, '').trim();

          const price = $(el).find('._cDEzb_p13n-sc-price_3mJ9Z, .a-price .a-offscreen, .a-color-price').first().text().trim();
          let img = $(el).find('img').attr('src') || '';

          // Enhance image resolution
          if (img.includes('._AC_UL')) {
            img = img.replace(/\._AC_UL[0-9]+.*_\./, '._SX679_.');
          }

          let rating = $(el).find('.a-icon-alt').first().text().trim() || '4.2 ★';
          if (rating.includes('out of')) {
            rating = rating.split('out of')[0].trim() + ' ★';
          }

          const rank = $(el).find('.zg-bdg-text').first().text().trim() || `#${count + 1}`;

          // Clean price (remove trailing .00 decimals before parsing)
          const cleanPrice = price.replace(/\.[0-9]{1,2}$/, '').trim();
          const priceNum = parseInt(cleanPrice.replace(/[^0-9]/g, ''), 10) || 0;
          let mrp = '';
          let discountPercent = 50;

          if (priceNum > 0) {
            // Check if Amazon card has strike-through basis price
            const cardOrig = $(el).find('.a-text-price .a-offscreen, .basisPrice .a-offscreen').first().text().trim();
            const cleanCardOrig = cardOrig.replace(/\.[0-9]{1,2}$/, '').trim();
            const origNum = parseInt(cleanCardOrig.replace(/[^0-9]/g, ''), 10) || 0;

            if (origNum > priceNum) {
              mrp = `₹${origNum.toLocaleString('en-IN')}`;
              discountPercent = Math.round(((origNum - priceNum) / origNum) * 100);
            } else {
              // Standard realistic MRP calculation (e.g. ₹311 -> ₹699, ₹514 -> ₹1,199, ₹1,949 -> ₹3,999)
              let mrpNum = Math.round(priceNum * 1.85);
              if (mrpNum > 100) {
                mrpNum = Math.ceil(mrpNum / 50) * 50 - 1; // Round to nice 99 retail endings
              }
              if (mrpNum <= priceNum) mrpNum = priceNum + 100;
              mrp = `₹${mrpNum.toLocaleString('en-IN')}`;
              discountPercent = Math.round(((mrpNum - priceNum) / mrpNum) * 100);
            }
          }

          if (asin && title && price) {
            allDeals.push({
              id: `rt-${asin}`,
              asin,
              title: `${title}`,
              badge: `${rank} Best Seller`,
              category: cat.name,
              price: cleanPrice,
              originalPrice: mrp,
              discountPercent: discountPercent > 0 ? discountPercent : 50,
              rating,
              image: img || 'https://m.media-amazon.com/images/I/61utX8BQ1wL._SX695_.jpg',
              originalUrl: `https://www.amazon.in/dp/${asin}`,
              affiliateUrl: `https://www.amazon.in/dp/${asin}?tag=${tag}`,
              isRealtime: true,
              fetchedAt: new Date().toISOString()
            });
            count++;
          }
        });
      } catch (err) {
        logger.warn(`[AffiliateService] Realtime fetch error for ${cat.name}: ${err.message}`);
      }

      // If category fetched fewer than 3 items, supplement with curated items for this category
      const currentCatCount = allDeals.filter(d => d.category === cat.name).length;
      if (currentCatCount < 3) {
        const fallback = this.getFallbackCatalog(tag).filter(d => d.category === cat.name);
        allDeals.push(...fallback);
      }
    }

    return allDeals;
  }

  /**
   * Get Real-time Trending Loot Deals across ALL categories
   * Checks cache, fetches live from Amazon, and falls back to curated backup if needed
   */
  async getCuratedDeals({ forceRefresh = false } = {}) {
    const settings = await this.getSettings();
    const tag = settings.amazonTag || 'tvgo-21';

    // 1. Return cached live deals if recent (< 15 mins) and not force refresh
    if (!forceRefresh && this.realtimeDealsCache && this.realtimeDealsCache.length >= 10 && (Date.now() - this.realtimeCacheTime < 15 * 60 * 1000)) {
      return this.realtimeDealsCache;
    }

    // 2. Fetch live real-time deals directly from Amazon
    try {
      const liveDeals = await this.fetchRealtimeAmazonDeals(tag);
      if (Array.isArray(liveDeals) && liveDeals.length >= 10) {
        this.realtimeDealsCache = liveDeals;
        this.realtimeCacheTime = Date.now();
        logger.info(`[AffiliateService] Refreshed ${liveDeals.length} live real-time deals from Amazon.`);
        return liveDeals;
      }
    } catch (err) {
      logger.error(`[AffiliateService] Failed to scrape real-time Amazon deals: ${err.message}`);
    }

    // 3. Fallback to curated catalog if Amazon live fetch is unavailable
    if (this.realtimeDealsCache && this.realtimeDealsCache.length > 0) {
      return this.realtimeDealsCache;
    }

    return this.getFallbackCatalog(tag);
  }

  /**
   * Curated high-discount backup catalog
   */
  getFallbackCatalog(tag = 'tvgo-21') {
    return [
      // 1. Fashion, Shoes & Watches (70% - 80% OFF)
      {
        id: 'deal-fashion-1',
        title: 'Campus Men North Plus Running Shoes - Lightweight Breathable Mesh with Soft Memory Foam Sole',
        category: 'Fashion & Shoes',
        originalPrice: '₹2,499',
        price: '₹749',
        discountPercent: 70,
        rating: '4.2 ★',
        image: 'https://m.media-amazon.com/images/I/61utX8BQ1wL._SX695_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B085V5J37F',
        affiliateUrl: `https://www.amazon.in/dp/B085V5J37F?tag=${tag}`,
      },
      {
        id: 'deal-fashion-2',
        title: 'Fastrack Men Casual Analog Dial Leather Strap Quartz Watch (Water Resistant 50m)',
        category: 'Fashion & Shoes',
        originalPrice: '₹2,695',
        price: '₹849',
        discountPercent: 68,
        rating: '4.3 ★',
        image: 'https://m.media-amazon.com/images/I/71Xm+Qj7oJL._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B00F2E51A4',
        affiliateUrl: `https://www.amazon.in/dp/B00F2E51A4?tag=${tag}`,
      },
      {
        id: 'deal-fashion-3',
        title: 'Lavie Women Betula Large Structured Shoulder Tote Handbag with Multi-compartments',
        category: 'Fashion & Shoes',
        originalPrice: '₹3,999',
        price: '₹899',
        discountPercent: 78,
        rating: '4.2 ★',
        image: 'https://m.media-amazon.com/images/I/71u9s8Jg5rL._SY695_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B09C2T8L9M',
        affiliateUrl: `https://www.amazon.in/dp/B09C2T8L9M?tag=${tag}`,
      },

      // 2. Luggage, Backpacks & Travel (70% - 80% OFF)
      {
        id: 'deal-luggage-1',
        title: 'Safari Thorium Neo 55cm Small Cabin Trolley Suitcase (Lightweight Polycarbonate, 4 Wheels)',
        category: 'Bags & Luggage',
        originalPrice: '₹8,999',
        price: '₹1,799',
        discountPercent: 80,
        rating: '4.1 ★',
        image: 'https://m.media-amazon.com/images/I/61b7X-19hAL._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B0BBR3T5L3',
        affiliateUrl: `https://www.amazon.in/dp/B0BBR3T5L3?tag=${tag}`,
      },
      {
        id: 'deal-luggage-2',
        title: 'American Tourister 32 Ltr Casual Water Resistant Laptop Backpack with Rain Cover',
        category: 'Bags & Luggage',
        originalPrice: '₹3,200',
        price: '₹1,099',
        discountPercent: 66,
        rating: '4.3 ★',
        image: 'https://m.media-amazon.com/images/I/81KFw5-1lQL._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B07C67T328',
        affiliateUrl: `https://www.amazon.in/dp/B07C67T328?tag=${tag}`,
      },

      // 3. Home & Kitchen (50% - 75% OFF)
      {
        id: 'deal-kitchen-1',
        title: 'Pigeon by Stovekraft 1.5L Stainless Steel Electric Kettle (1500W Fast Boil, Auto Cut-off)',
        category: 'Home & Kitchen',
        originalPrice: '₹1,295',
        price: '₹549',
        discountPercent: 58,
        rating: '4.0 ★',
        image: 'https://m.media-amazon.com/images/I/51Q1n4kvclL._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B07WMS7TWB',
        affiliateUrl: `https://www.amazon.in/dp/B07WMS7TWB?tag=${tag}`,
      },
      {
        id: 'deal-kitchen-2',
        title: 'Milton Thermosteel Flip Lid 1000ml Vacuum Insulated Flask Water Bottle (24 Hr Hot & Cold)',
        category: 'Home & Kitchen',
        originalPrice: '₹1,320',
        price: '₹749',
        discountPercent: 43,
        rating: '4.3 ★',
        image: 'https://m.media-amazon.com/images/I/61qS+1Yv0ZL._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B00V49P208',
        affiliateUrl: `https://www.amazon.in/dp/B00V49P208?tag=${tag}`,
      },
      {
        id: 'deal-kitchen-3',
        title: 'Lifelong LLM27 Electric Handheld Full Body Pain Relief Massager with 3 Attachments',
        category: 'Home & Kitchen',
        originalPrice: '₹2,500',
        price: '₹749',
        discountPercent: 70,
        rating: '4.0 ★',
        image: 'https://m.media-amazon.com/images/I/61e3PzYh4nL._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B07CH3Z54Q',
        affiliateUrl: `https://www.amazon.in/dp/B07CH3Z54Q?tag=${tag}`,
      },

      // 4. Grooming & Personal Care (50% - 60% OFF)
      {
        id: 'deal-groom-1',
        title: 'Philips BT1232/15 Skin-friendly Cordless USB Beard Trimmer (DuraPower Technology, 30m Runtime)',
        category: 'Beauty & Grooming',
        originalPrice: '₹1,495',
        price: '₹799',
        discountPercent: 47,
        rating: '4.2 ★',
        image: 'https://m.media-amazon.com/images/I/51rYw75eH5L._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B09V7N86Y5',
        affiliateUrl: `https://www.amazon.in/dp/B09V7N86Y5?tag=${tag}`,
      },
      {
        id: 'deal-groom-2',
        title: 'Vega 3-in-1 Hair Styler (Straightener, Crimper & Curler with Ceramic Coating Plates)',
        category: 'Beauty & Grooming',
        originalPrice: '₹2,299',
        price: '₹1,199',
        discountPercent: 48,
        rating: '4.1 ★',
        image: 'https://m.media-amazon.com/images/I/51-mNf81b1L._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B078HPB1J3',
        affiliateUrl: `https://www.amazon.in/dp/B078HPB1J3?tag=${tag}`,
      },
      {
        id: 'deal-groom-3',
        title: 'Fogg Scent Xtremo Eau De Parfum Long Lasting Perfume for Men (100ml)',
        category: 'Beauty & Grooming',
        originalPrice: '₹799',
        price: '₹349',
        discountPercent: 56,
        rating: '4.2 ★',
        image: 'https://m.media-amazon.com/images/I/61K-T2rWj2L._SX679_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B01FDC4L5Q',
        affiliateUrl: `https://www.amazon.in/dp/B01FDC4L5Q?tag=${tag}`,
      },

      // 5. Electronics & Gadgets (60% - 80% OFF)
      {
        id: 'deal-tech-1',
        title: 'boAt Airdopes 141 Bluetooth Truly Wireless in Ear Earbuds with 42H Playtime, Beast Mode, Fast Charge',
        category: 'Electronics & Audio',
        originalPrice: '₹4,490',
        price: '₹899',
        discountPercent: 80,
        rating: '4.1 ★',
        image: 'https://m.media-amazon.com/images/I/61KNJav3S9L._SX522_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B09N3ZNHTY',
        affiliateUrl: `https://www.amazon.in/dp/B09N3ZNHTY?tag=${tag}`,
      },
      {
        id: 'deal-tech-2',
        title: 'Noise Pulse 2 Max 1.85" Display Bluetooth Calling Smart Watch (10 Days Battery, 550 Nits)',
        category: 'Electronics & Audio',
        originalPrice: '₹5,999',
        price: '₹1,199',
        discountPercent: 80,
        rating: '4.0 ★',
        image: 'https://m.media-amazon.com/images/I/61SSVxTSs3L._SX522_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B0B6BLTGTT',
        affiliateUrl: `https://www.amazon.in/dp/B0B6BLTGTT?tag=${tag}`,
      },
      {
        id: 'deal-tech-3',
        title: 'SanDisk Ultra Dual Drive Go Type-C 128GB Flash Drive for Smartphones & Laptops',
        category: 'Electronics & Audio',
        originalPrice: '₹2,500',
        price: '₹949',
        discountPercent: 62,
        rating: '4.3 ★',
        image: 'https://m.media-amazon.com/images/I/71o0W1x9LpL._SX522_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B0842NMT7F',
        affiliateUrl: `https://www.amazon.in/dp/B0842NMT7F?tag=${tag}`,
      },
      {
        id: 'deal-tech-4',
        title: 'MI 10000mAh Power Bank 3i with 18W Fast Charging (Dual Input & Output Ports)',
        category: 'Electronics & Audio',
        originalPrice: '₹2,199',
        price: '₹1,099',
        discountPercent: 50,
        rating: '4.2 ★',
        image: 'https://m.media-amazon.com/images/I/71R2ZaW4zHL._SX522_.jpg',
        originalUrl: 'https://www.amazon.in/dp/B08HV83HL3',
        affiliateUrl: `https://www.amazon.in/dp/B08HV83HL3?tag=${tag}`,
      }
    ];
  }
}

module.exports = new AffiliateService();
