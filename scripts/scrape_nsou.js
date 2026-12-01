#!/usr/bin/env node
/**
 * NSOU Notice & Admission Scraper CLI Script
 * Usage:
 *   node scripts/scrape_nsou.js
 *   node scripts/scrape_nsou.js --download
 *   node scripts/scrape_nsou.js --category=admission
 *   node scripts/scrape_nsou.js --category=examination
 */

const fs = require('fs');
const path = require('path');
const nsouScraper = require('../services/nsouScraper.service');

async function main() {
  const args = process.argv.slice(2);
  const shouldDownload = args.includes('--download');
  const catArg = args.find(a => a.startsWith('--category='));
  const category = catArg ? catArg.split('=')[1] : 'all';

  console.log('=================================================================');
  console.log(' 🎓 Netaji Subhas Open University (NSOU) Notice Scraper');
  console.log(' 🌐 Source: https://www.wbnsou.ac.in/index_web.shtml');
  console.log('=================================================================\n');

  try {
    const notices = await nsouScraper.getLatestNotices({ limit: 35, category });
    
    // Group by category
    const admissions = notices.filter(n => n.category === 'Admission');
    const exams = notices.filter(n => n.category === 'Examination');
    const schedules = notices.filter(n => n.category === 'Schedule');

    console.log(`📌 Found Total ${notices.length} relevant notices on portal.\n`);

    if (admissions.length > 0) {
      console.log('🎓 --- LATEST ADMISSION NOTICES (ভর্তি সংক্রান্ত নোটিশ) ---');
      admissions.slice(0, 8).forEach((n, idx) => {
        console.log(`[${idx + 1}] Date: ${n.date}`);
        console.log(`    Title: ${n.title}`);
        console.log(`    PDF:   ${n.pdfUrl}\n`);
      });
    }

    if (exams.length > 0) {
      console.log('📝 --- LATEST EXAMINATION & ASSIGNMENT NOTICES (পরীক্ষার নোটিশ) ---');
      exams.slice(0, 8).forEach((n, idx) => {
        console.log(`[${idx + 1}] Date: ${n.date}`);
        console.log(`    Title: ${n.title}`);
        console.log(`    PDF:   ${n.pdfUrl}\n`);
      });
    }

    if (schedules.length > 0) {
      console.log('🗓️ --- LATEST PCP & CLASS ROUTINES (ক্লাস ও PCP শিডিউল) ---');
      schedules.slice(0, 8).forEach((n, idx) => {
        console.log(`[${idx + 1}] Date: ${n.date}`);
        console.log(`    Title: ${n.title}`);
        console.log(`    PDF:   ${n.pdfUrl}\n`);
      });
    }

    // Save output JSON
    const outputDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    const jsonPath = path.join(outputDir, 'nsou_latest_notices.json');
    fs.writeFileSync(jsonPath, JSON.stringify(notices, null, 2), 'utf8');
    console.log(`💾 Saved structured notices JSON to: uploads/nsou_latest_notices.json`);

    // Download top files if requested
    if (shouldDownload) {
      console.log('\n📥 Downloading top 5 latest PDFs to uploads/nsou_pdfs/...');
      const downloaded = await nsouScraper.downloadBatch(notices, 5);
      console.log('\n✅ Download Summary:');
      downloaded.forEach((d, i) => {
        if (d.downloaded) {
          console.log(` [${i + 1}] ✓ Saved: ${path.basename(d.localPath)}`);
        } else {
          console.log(` [${i + 1}] ✗ Failed: ${d.title} (${d.error})`);
        }
      });
    } else {
      console.log('\n💡 Tip: Run with "--download" to automatically save PDF files locally:');
      console.log('   node scripts/scrape_nsou.js --download\n');
    }

  } catch (err) {
    console.error('✗ Execution error:', err.message);
  }
}

main();
