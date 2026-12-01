/**
 * cPanel Compatible Cron Job Runner CLI Script
 * Run in cPanel Cron Jobs: /usr/local/bin/node /home/avinanda/wa/cron.js
 */

const dotenv = require('dotenv');
dotenv.config();

const queueService = require('./services/queue.service');
const mediaService = require('./services/media.service');
const baileysService = require('./services/baileys.service');
const pibScraperService = require('./services/pibScraper.service');
const logger = require('./utils/logger');

async function runCronTasks() {
  logger.info('[cPanel Cron] Executing background maintenance tasks...');
  try {
    // 1. Process pending queued jobs
    await queueService.processNextBatch();

    // 2. Clean up media older than retention period
    await mediaService.runRetentionCleanup();

    // 3. Restore disconnected active sessions
    await baileysService.restoreSessions();

    // 4. Auto-sync latest PIB press releases & knowledge base (if enabled)
    try {
      const isPibEnabled = await pibScraperService.isScrapingEnabled();
      if (isPibEnabled) {
        await pibScraperService.syncLatestReleases({ limit: 20 });
      } else {
        logger.info('[cPanel Cron PIB Sync]: Skipped because PIB auto-scraping is turned OFF in settings.');
      }
    } catch (pibErr) {
      logger.warn(`[cPanel Cron PIB Sync Warning]: ${pibErr.message}`);
    }

    // 5. Auto-sync latest NSOU notices & admission circulars into Knowledge Base
    try {
      const nsouScraperService = require('./services/nsouScraper.service');
      await nsouScraperService.syncLatestNoticesToKnowledgeBase({ limit: 6 });
    } catch (nsouErr) {
      logger.warn(`[cPanel Cron NSOU Sync Warning]: ${nsouErr.message}`);
    }

    // 6. Auto-archive older NSOU notices (> 60 days) to keep active RAG fast and fresh
    try {
      const nsouScraperService = require('./services/nsouScraper.service');
      const archRes = await nsouScraperService.archiveOlderNotices(60);
      if (archRes && archRes.archivedCount > 0) {
        logger.info(`📦 [cPanel Cron NSOU Archive] Moved ${archRes.archivedCount} notices to nsou_archives.`);
      }
    } catch (archErr) {
      logger.warn(`[cPanel Cron NSOU Archive Warning]: ${archErr.message}`);
    }

    logger.info('[cPanel Cron] Maintenance tasks completed successfully.');

    // 7. Auto-embed daily batch of 10 office customer documents using gemini-embedding-2 (Zero PDF parser)
    try {
      const officeEmbeddingService = require('./services/officeEmbedding.service');
      const embedRes = await officeEmbeddingService.processDailyBatch(10);
      if (embedRes && embedRes.processed > 0) {
        logger.info(`📁 [cPanel Cron Office Embed] Successfully embedded ${embedRes.processed} documents (${embedRes.totalPendingRemaining} remaining).`);
      }
    } catch (embErr) {
      logger.warn(`[cPanel Cron Office Embed Warning]: ${embErr.message}`);
    }
    process.exit(0);
  } catch (error) {
    logger.error(`[cPanel Cron Error]: ${error.message}`);
    process.exit(1);
  }
}

runCronTasks();
