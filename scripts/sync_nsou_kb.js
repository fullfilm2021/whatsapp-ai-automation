#!/usr/bin/env node
/**
 * NSOU Notices to Knowledge Base Vector RAG Sync CLI Script
 * Usage:
 *   node scripts/sync_nsou_kb.js
 *   node scripts/sync_nsou_kb.js --limit=5
 *   node scripts/sync_nsou_kb.js --category=admission
 */

const dotenv = require('dotenv');
dotenv.config();

const nsouScraperService = require('../services/nsouScraper.service');
const knowledgeBaseService = require('../services/knowledgeBase.service');

async function main() {
  const args = process.argv.slice(2);
  const limitArg = args.find(a => a.startsWith('--limit='));
  const limit = limitArg ? parseInt(limitArg.split('=')[1], 10) : 3;

  const catArg = args.find(a => a.startsWith('--category='));
  const category = catArg ? catArg.split('=')[1] : 'all';

  const shouldArchive = args.includes('--archive');
  const daysArg = args.find(a => a.startsWith('--archive-days='));
  const retentionDays = daysArg ? parseInt(daysArg.split('=')[1], 10) : 60;

  console.log('=================================================================');
  console.log(' 🎓 NSOU Knowledge Base (Vector RAG) Sync Worker');
  console.log(` ⚙️  Limit: ${limit} | Category: ${category} | Archive Old: ${shouldArchive ? 'YES (' + retentionDays + ' days)' : 'NO'}`);
  console.log('=================================================================\n');

  try {
    await knowledgeBaseService.ensureSchema();
    await nsouScraperService.ensureArchiveSchema();

    const beforeStats = await nsouScraperService.getNsouStats();
    console.log('📊 Current NSOU Documents in KB:', beforeStats);

    if (shouldArchive) {
      console.log(`\n📦 Checking for notices older than ${retentionDays} days to move to nsou_archives...`);
      const archRes = await nsouScraperService.archiveOlderNotices(retentionDays);
      console.log(`   - Archived Notices Moved: ${archRes.archivedCount}`);
      console.log(`   - Archived Chunks: ${archRes.chunksArchived}`);
    }

    console.log('\n🚀 Starting NSOU sync and OCR indexing...');
    const result = await nsouScraperService.syncLatestNoticesToKnowledgeBase({ limit, category });

    console.log('\n✅ Sync Result:');
    console.log(`   - Discovered: ${result.totalDiscovered}`);
    console.log(`   - New Indexed: ${result.newIndexed}`);
    console.log(`   - Skipped (Already up-to-date): ${result.skipped}`);

    if (result.errors && result.errors.length > 0) {
      console.log('⚠️ Errors encountered:');
      result.errors.forEach(e => console.log(`   - ${e.title}: ${e.error}`));
    }

    const afterStats = await nsouScraperService.getNsouStats();
    console.log('\n📊 Updated NSOU Stats in KB:', afterStats);

    // Test a sample user question retrieval
    console.log('\n🔍 Testing Gemini RAG Intent Grounding with user query:');
    const testQuery = 'NSOU admission form fill up last date';
    const context = await knowledgeBaseService.getRelevantKnowledgeContext(testQuery);
    console.log(`Query: "${testQuery}"`);
    console.log(`Grounded Context Length: ${context ? context.length : 0} chars`);
    if (context) {
      console.log('Sample Excerpt Generated for Gemini:\n');
      console.log(context.substring(0, 500) + '...\n');
    }

    process.exit(0);
  } catch (err) {
    console.error('❌ Fatal error during NSOU KB sync:', err.message);
    process.exit(1);
  }
}

main();
