/**
 * Standalone One-Shot PIB to Read Blog Test Script
 * 
 * Usage:
 *   node scripts/test-pib-publish.js
 */

const dotenv = require('dotenv');
dotenv.config();

const pibScraperService = require('../services/pibScraper.service');
const pibBlogPublisherService = require('../services/pibBlogPublisher.service');
const logger = require('../utils/logger');

async function testPibPublish() {
  logger.info('🚀 [PIB Publisher Test] Starting one-shot test for Read blog...');

  try {
    // 1. Fetch latest official releases from PIB
    logger.info('[PIB Publisher Test] Fetching latest official English releases from PIB...');
    const releases = await pibScraperService.fetchPibReleases();
    logger.info(`[PIB Publisher Test] Found ${releases.length} releases.`);

    if (releases.length === 0) {
      logger.warn('[PIB Publisher Test] No releases found.');
      process.exit(1);
    }

    const proxyUrl = await pibScraperService.getProxyUrl();

    // 2. Find a qualified release
    let targetRelease = null;
    for (const rel of releases) {
      logger.info(`[PIB Publisher Test] Checking PRID ${rel.prid}: "${rel.title.substring(0, 50)}..."`);
      const detail = await pibScraperService.fetchFullArticleDetail(rel.prid, proxyUrl);
      
      const candidate = {
        prid: rel.prid,
        officialTitle: detail.officialTitle || rel.title,
        ministry: detail.ministry,
        releaseDate: detail.releaseDate || rel.pubDate,
        fullText: detail.fullText || rel.title,
        officialUrl: `https://pib.gov.in/PressReleasePage.aspx?PRID=${rel.prid}&lang=1`
      };

      if (pibBlogPublisherService.shouldPublishRelease(candidate)) {
        targetRelease = candidate;
        logger.info(`✓ [PIB Publisher Test] Selected qualified scheme/policy: PRID ${rel.prid} (${candidate.ministry})`);
        break;
      }
    }

    if (!targetRelease) {
      // Fallback: take the first release with sufficient content
      logger.info('[PIB Publisher Test] No strictly matched ministry found; using first release with content...');
      const firstRel = releases[0];
      const detail = await pibScraperService.fetchFullArticleDetail(firstRel.prid, proxyUrl);
      targetRelease = {
        prid: firstRel.prid,
        officialTitle: detail.officialTitle || firstRel.title,
        ministry: detail.ministry,
        releaseDate: detail.releaseDate || firstRel.pubDate,
        fullText: detail.fullText || firstRel.title,
        officialUrl: `https://pib.gov.in/PressReleasePage.aspx?PRID=${firstRel.prid}&lang=1`
      };
    }

    logger.info(`[PIB Publisher Test] Generating article & thumbnail for PRID ${targetRelease.prid}...`);
    
    // Temporarily bypass duplicate and qualification check for this explicit test
    const postData = await pibBlogPublisherService.generateBlogPostWithGemini(targetRelease);
    if (!postData) {
      logger.error('✗ [PIB Publisher Test] Failed to generate post content from Gemini.');
      process.exit(1);
    }

    logger.info(`✓ [PIB Publisher Test] Generated Title: "${postData.title}"`);
    logger.info(`✓ [PIB Publisher Test] Category: "${postData.category}"`);
    logger.info(`✓ [PIB Publisher Test] Fetching & generating 1200x675 thumbnail with watermark...`);

    const imgBuffer = await pibBlogPublisherService.fetchThumbnailBuffer(postData.image_query || postData.title);
    const imagePath = await pibBlogPublisherService.processAndSaveThumbnail(imgBuffer, postData.title, postData.category);
    logger.info(`✓ [PIB Publisher Test] Thumbnail saved: ${imagePath}`);

    // Insert into database
    const pool = await pibBlogPublisherService.getDbPool();
    if (!pool) {
      logger.error('✗ [PIB Publisher Test] Could not connect to database.');
      process.exit(1);
    }

    const [insertResult] = await pool.execute(
      `INSERT INTO news_post (title, content, meta_description, category, image, status, views, comments_enabled, created_at)
       VALUES (?, ?, ?, ?, ?, 'published', 0, 1, NOW())`,
      [
        postData.title,
        postData.content,
        postData.meta_description || '',
        postData.category || 'Government Schemes',
        imagePath || 'images/default_thumbnail.jpg'
      ]
    );

    const postId = insertResult.insertId;
    logger.info(`\n🎉 [PIB Publisher Test SUCCESS]!`);
    logger.info(`Post ID: ${postId}`);
    logger.info(`Title: "${postData.title}"`);
    logger.info(`Category: ${postData.category}`);
    logger.info(`Thumbnail: ${imagePath}`);
    logger.info(`Check your Post Management admin panel or blog now!`);

    // Save JSON backup
    pibBlogPublisherService.saveJsonBackup(postId, postData.category, postData);

    process.exit(0);
  } catch (err) {
    logger.error(`✗ [PIB Publisher Test Fatal Error]: ${err.message}`);
    process.exit(1);
  }
}

testPibPublish();
