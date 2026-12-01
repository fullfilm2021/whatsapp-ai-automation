/**
 * CLI Runner for Office Customer Files Multimodal Embedding & Smart Auto-Sync
 * Usage:
 *   node scripts/embed_office_docs.js                   (Runs daily batch of 10 files with auto-sync)
 *   node scripts/embed_office_docs.js --stats           (Shows current indexing & sync statistics)
 *   node scripts/embed_office_docs.js --clean           (Cleans up deleted/missing document vectors)
 *   node scripts/embed_office_docs.js --customer 106    (Embeds/syncs all docs for a specific customer)
 *   node scripts/embed_office_docs.js --limit 20        (Embeds batch of 20 files)
 */

const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const officeEmbeddingService = require('../services/officeEmbedding.service');
const logger = require('../utils/logger');

async function run() {
  const args = process.argv.slice(2);
  const isStatsOnly = args.includes('--stats');
  const isCleanOnly = args.includes('--clean');

  const custIdx = args.indexOf('--customer');
  const customerId = (custIdx !== -1 && args[custIdx + 1])
    ? parseInt(args[custIdx + 1], 10)
    : null;

  const limitArgIdx = args.indexOf('--limit');
  const limit = (limitArgIdx !== -1 && args[limitArgIdx + 1])
    ? parseInt(args[limitArgIdx + 1], 10)
    : (customerId ? 50 : 10);

  try {
    if (isCleanOnly) {
      console.log('\n🧹 Cleaning up orphan / deleted office document vectors...');
      const cleanRes = await officeEmbeddingService.cleanupOrphans();
      console.log(`✓ Cleaned up ${cleanRes.deletedCount} orphan records.\n`);
      process.exit(0);
    }

    if (isStatsOnly) {
      const stats = await officeEmbeddingService.getStats();
      console.log('\n======================================================');
      console.log('       Office Customer Document Embedding Stats       ');
      console.log('======================================================');
      console.log(`Total Active Applications    : ${stats.totalApplications}`);
      console.log(`Total Files Indexed in Vector: ${stats.totalIndexed}`);
      console.log(`Modified Files Pending Update: ${stats.modifiedPending}`);
      console.log(`New Files Pending Embed      : ${stats.newPending}`);
      console.log(`Titles Out of Sync           : ${stats.titlesOutOfSync}`);
      console.log(`Orphans Pending Cleanup      : ${stats.orphansPendingCleanup}`);
      console.log(`Total Pending Remaining      : ${stats.pendingRemaining}`);
      console.log(`Overall Indexing Progress    : ${stats.progressPercent}`);
      console.log(`Model Used                   : ${stats.modelName} (Multimodal, Direct Binary)`);
      console.log(`Vector Dimension             : ${stats.outputDimensionality} (MRL)`);
      console.log('======================================================\n');
      process.exit(0);
    }

    logger.info(`🚀 Starting Office Document Embedding (Batch Limit: ${limit}${customerId ? `, Customer: #${customerId}` : ''})...`);
    const results = await officeEmbeddingService.processDailyBatch(limit, { customerId });

    console.log('\n=== Batch Execution Summary ===');
    console.log(`Total Processed        : ${results.processed}`);
    console.log(`- Modified/Replaced    : ${results.modifiedUpdated}`);
    console.log(`- Newly Indexed        : ${results.newEmbedded}`);
    console.log(`Document Titles Synced : ${results.titlesSynced}`);
    console.log(`Orphan Vectors Cleaned : ${results.orphansCleaned}`);
    console.log(`Skipped (0-byte/Corrupt): ${results.skipped}`);
    console.log(`Failed / Missing Files : ${results.failed}`);
    console.log(`Remaining to Process   : ${results.totalPendingRemaining}`);
    console.log('===============================\n');

    process.exit(0);
  } catch (error) {
    logger.error(`[Office Embed CLI Fatal Error]: ${error.message}`);
    process.exit(1);
  }
}

run();
