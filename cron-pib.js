/**
 * Standalone PIB Auto-Sync Cron CLI Script
 * Run every 30 minutes in cPanel or Linux Crontab:
 * /usr/local/bin/node /home/avinanda/wa/cron-pib.js >/dev/null 2>&1
 */

const dotenv = require('dotenv');
dotenv.config();

const pibScraperService = require('./services/pibScraper.service');
const logger = require('./utils/logger');

async function runPibSync() {
  const startTime = Date.now();
  logger.info('⏰ [Standalone PIB Cron] Starting scheduled 30-minute PIB press release sync...');

  try {
    const isEnabled = await pibScraperService.isScrapingEnabled();
    if (!isEnabled) {
      logger.info('🛑 [Standalone PIB Cron] PIB auto-scraping is currently turned OFF in settings. Skipping sync.');
      process.exit(0);
    }

    const result = await pibScraperService.syncLatestReleases({ limit: 30 });
    const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);

    if (result.success) {
      logger.info(`✓ [Standalone PIB Cron Finished in ${durationSec}s] New Indexed: ${result.newIndexed} | Skipped: ${result.skipped} | Errors: ${result.errors.length}`);

      // Auto-archive releases older than 5 days to keep active KB lean, fast & zero data loss
      try {
        const retentionDays = parseInt(process.env.PIB_RETENTION_DAYS || '5', 10);
        const archRes = await pibScraperService.archiveOlderReleases(retentionDays);
        if (archRes.archivedCount > 0) {
          logger.info(`📦 [Standalone PIB Archive] Moved ${archRes.archivedCount} older releases (${archRes.chunksArchived} vector chunks) to pib_archives.`);
        } else {
          logger.info(`📦 [Standalone PIB Archive] Retention check complete. No releases older than ${retentionDays} days to archive.`);
        }
      } catch (archErr) {
        logger.warn(`[Standalone PIB Archive Warning]: ${archErr.message}`);
      }

      process.exit(0);
    } else {
      logger.error(`✗ [Standalone PIB Cron Failed in ${durationSec}s]: ${result.error}`);
      process.exit(1);
    }
  } catch (err) {
    logger.error(`✗ [Standalone PIB Cron Fatal Error]: ${err.message}`);
    process.exit(1);
  }
}

runPibSync();
