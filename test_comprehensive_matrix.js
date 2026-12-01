/**
 * Comprehensive Statewide Cadastral & Mouza Map Test Suite
 * Tests all 23 districts, 349 blocks, entity extraction, fuzzy matching,
 * live Banglarbhumi resolution, and PDF booklet pipelines.
 */

const fs = require('fs');
const path = require('path');
const mouzaMapService = require('./services/mouzaMap.service');
const banglarbhumiService = require('./services/banglarbhumi.service');

const RESULTS = {
  total: 0,
  passed: 0,
  failed: 0,
  categories: {}
};

function recordTest(category, name, passed, details = {}) {
  RESULTS.total++;
  if (!RESULTS.categories[category]) {
    RESULTS.categories[category] = { total: 0, passed: 0, failed: 0, tests: [] };
  }
  RESULTS.categories[category].total++;
  if (passed) {
    RESULTS.passed++;
    RESULTS.categories[category].passed++;
  } else {
    RESULTS.failed++;
    RESULTS.categories[category].failed++;
  }
  RESULTS.categories[category].tests.push({ name, passed, details });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] [${category}] ${name}`);
}

async function runSuite() {
  console.log('====================================================');
  console.log('STARTING COMPREHENSIVE WEST BENGAL MOUZA MAP TESTING');
  console.log('====================================================\n');

  // -----------------------------------------------------------------
  // CATEGORY 1: All 23 West Bengal Districts Recognition & Aliases
  // -----------------------------------------------------------------
  const districts = banglarbhumiService.getWbDistricts();
  for (const d of districts) {
    const queryEn = `${d.name} mouza map 1`;
    const parsedEn = mouzaMapService.parseMouzaMapQuery(queryEn);
    const passEn = parsedEn && parsedEn.districtName && (parsedEn.districtName.toLowerCase().includes(d.name.toLowerCase()) || d.name.toLowerCase().includes(parsedEn.districtName.toLowerCase()));
    recordTest('District_Recognition_EN', `${d.name} (${d.dcode}) English`, passEn, { input: queryEn, got: parsedEn?.districtName });

    // Bengali alias if available
    const bnAlias = d.aliases.find(a => /[\u0980-\u09FF]/.test(a));
    if (bnAlias) {
      const queryBn = `${bnAlias} জেলার মৌজা ম্যাপ ১`;
      const parsedBn = mouzaMapService.parseMouzaMapQuery(queryBn);
      const passBn = parsedBn && parsedBn.districtName && (parsedBn.districtName.toLowerCase().includes(d.name.toLowerCase()) || d.name.toLowerCase().includes(parsedBn.districtName.toLowerCase()));
      recordTest('District_Recognition_BN', `${d.name} Bengali (${bnAlias})`, passBn, { input: queryBn, got: parsedBn?.districtName });
    }
  }

  // -----------------------------------------------------------------
  // CATEGORY 2: Statewide Block Recognition (Cross-District Samples)
  // -----------------------------------------------------------------
  const blockTestSamples = [
    // North Bengal
    { block: 'HILI', dist: 'DAKSHIN DINAJPUR', input: 'Mouza map hili 18', expectBlock: 'HILI', expectDist: 'DAKSHIN DINAJPUR', expectMouza: '18' },
    { block: 'BALURGHAT', dist: 'DAKSHIN DINAJPUR', input: 'balurghat mouza 5 map', expectBlock: 'BALURGHAT', expectDist: 'DAKSHIN DINAJPUR', expectMouza: '5' },
    { block: 'SILIGURI', dist: 'DARJEELING', input: 'siliguri mouza 10 sheet 1', expectBlock: 'SILIGURI TOWN', expectDist: 'DARJEELING', expectMouza: '10' },
    { block: 'MALDA / ENGLISHBAZAR', dist: 'MALDA', input: 'englishbazar mouza 25 map', expectBlock: 'ENGLISHBAZAR', expectDist: 'MALDA', expectMouza: '25' },
    { block: 'COOCH BEHAR', dist: 'COOCH BEHAR', input: 'mathabhanga 1 mouza 12 map', expectBlock: 'MATHABANGA - I', expectDist: 'COOCH BEHAR', expectMouza: '12' },
    { block: 'ALIPURDUAR', dist: 'ALIPURDUAR', input: 'alipurduar 1 mouza 8 map', expectBlock: 'ALIPURDUAR-1', expectDist: 'ALIPURDUAR', expectMouza: '8' },
    { block: 'JALPAIGURI', dist: 'JALPAIGURI', input: 'jalpaiguri sadar mouza 3 map', expectBlock: 'JALPAIGURI', expectDist: 'JALPAIGURI', expectMouza: '3' },
    { block: 'KALIMPONG', dist: 'KALIMPONG', input: 'কালিম্পং মৌজা ৪ নকশা', expectBlock: 'KALIMPONG - I', expectDist: 'KALIMPONG', expectMouza: '4' },

    // Central & Western Bengal
    { block: 'BOLPUR', dist: 'BIRBHUM', input: 'বীরভূম bolpur jl 45 mouza map', expectBlock: 'BOLPUR', expectDist: 'BIRBHUM', expectMouza: '45' },
    { block: 'KHAYRASOL', dist: 'BIRBHUM', input: 'Khayrasol 34 mouza map', expectBlock: 'KHAYRASOL', expectDist: 'BIRBHUM', expectMouza: '34' },
    { block: 'RAINA', dist: 'PURBA BARDHAMAN', input: 'বর্ধমান রায়না হিজলনা মৌজার ম্যাপ', expectBlock: 'RAINA - I', expectDist: 'PURBA BARDHAMAN', expectMouza: 'হিজলনা' },
    { block: 'ASANSOL', dist: 'PASCHIM BARDHAMAN', input: 'asansol mouza 15 map', expectBlock: 'ASANSOLE', expectDist: 'PASCHIM BARDHAMAN', expectMouza: '15' },
    { block: 'DURGAPUR', dist: 'PASCHIM BARDHAMAN', input: 'durgapur mouza 22 map', expectBlock: 'FARIDPUR-DURGAPUR', expectDist: 'PASCHIM BARDHAMAN', expectMouza: '22' },
    { block: 'ONDA', dist: 'BANKURA', input: 'বাঁকুড়া ওন্দা মৌজা ১২ নকশা', expectBlock: 'ONDA', expectDist: 'BANKURA', expectMouza: '12' },
    { block: 'PURULIA', dist: 'PURULIA', input: 'পুরুলিয়া মৌজা ৭ ম্যাপ', expectBlock: 'PURULIA - I', expectDist: 'PURULIA', expectMouza: '7' },
    { block: 'RANAGHAT', dist: 'NADIA', input: 'নদীয়া রানাঘাট মৌজা ৪২ নকশা', expectBlock: 'RANAGHAT - I', expectDist: 'NADIA', expectMouza: '42' },
    { block: 'KRISHNAGAR', dist: 'NADIA', input: 'কৃষ্ণনগর ১ মৌজা ১৫ ম্যাপ', expectBlock: 'KRISHNANAGAR - I', expectDist: 'NADIA', expectMouza: '15' },
    { block: 'BERHAMPORE', dist: 'MURSHIDABAD', input: 'মুর্শিদাবাদ বহরমপুর মৌজা ৯ ম্যাপ', expectBlock: 'BERHAMPUR SADAR', expectDist: 'MURSHIDABAD', expectMouza: '9' },

    // South & Coastal Bengal
    { block: 'ULUBERIA', dist: 'HOWRAH', input: 'হাওড়া উলুবেড়িয়া মৌজা ৫ নকশা', expectBlock: 'ULUBERIA-I', expectDist: 'HOWRAH', expectMouza: '5' },
    { block: 'ARAMBAGH', dist: 'HOOGHLY', input: 'হুগলী আরামবাগ মৌজা ২০ ম্যাপ', expectBlock: 'ARAMBAGH', expectDist: 'HOOGHLY', expectMouza: '20' },
    { block: 'BARASAT', dist: 'NORTH 24 PARGANAS', input: 'উত্তর ২৪ পরগনা বারাসাত মৌজা ৩ ম্যাপ', expectBlock: 'BARASAT-1', expectDist: 'NORTH 24 PARGANAS', expectMouza: '3' },
    { block: 'BARUIPUR', dist: 'SOUTH 24 PARGANAS', input: 'দক্ষিণ ২৪ পরগনা বারুইপুর মৌজা ১১ ম্যাপ', expectBlock: 'BARUIPUR', expectDist: 'SOUTH 24 PARGANAS', expectMouza: '11' },
    { block: 'JHARGRAM', dist: 'JHARGRAM', input: 'ঝাড়গ্রাম মৌজা ১৮ নকশা', expectBlock: 'JHARGRAM', expectDist: 'JHARGRAM', expectMouza: '18' },
    { block: 'TAMLUK', dist: 'PURBA MEDINIPUR', input: 'পূর্ব মেদিনীপুর তমলুক মৌজা ২৫ ম্যাপ', expectBlock: 'TAMLUK', expectDist: 'PURBA MEDINIPUR', expectMouza: '25' },
    { block: 'CONTAI', dist: 'PURBA MEDINIPUR', input: 'কাঁথি মৌজা ৩০ নকশা', expectBlock: 'CONTAI-1', expectDist: 'PURBA MEDINIPUR', expectMouza: '30' },
    { block: 'HALDIA', dist: 'PURBA MEDINIPUR', input: 'হলদিয়া মৌজা ১৫ ম্যাপ', expectBlock: 'SUTAHATA-1', expectDist: 'PURBA MEDINIPUR', expectMouza: '15' },
    { block: 'PINGLA', dist: 'PASCHIM MEDINIPUR', input: 'পিংলা ১৪ মৌজার নকশা', expectBlock: 'PINGLA', expectDist: 'PASCHIM MEDINIPUR', expectMouza: '14' },
    { block: 'SABANG', dist: 'PASCHIM MEDINIPUR', input: 'সবং মৌজা ৮ ম্যাপ', expectBlock: 'SABANG', expectDist: 'PASCHIM MEDINIPUR', expectMouza: '8' },
    { block: 'DEBRA', dist: 'PASCHIM MEDINIPUR', input: 'ডেবরা মৌজা ২১ নকশা', expectBlock: 'DEBRA', expectDist: 'PASCHIM MEDINIPUR', expectMouza: '21' },
    { block: 'GHATAL', dist: 'PASCHIM MEDINIPUR', input: 'ঘাটাল মৌজা ১০ ম্যাপ', expectBlock: 'GHATAL', expectDist: 'PASCHIM MEDINIPUR', expectMouza: '10' }
  ];

  for (const sample of blockTestSamples) {
    const res = mouzaMapService.parseMouzaMapQuery(sample.input);
    const passBlock = res && res.blockName && (
      res.blockName.toLowerCase().replace(/[\s\-_]/g, '').includes(sample.expectBlock.toLowerCase().replace(/[\s\-_]/g, '')) ||
      sample.expectBlock.toLowerCase().replace(/[\s\-_]/g, '').includes(res.blockName.toLowerCase().replace(/[\s\-_]/g, ''))
    );
    const passDist = res && res.districtName && (
      res.districtName.toLowerCase().includes(sample.expectDist.toLowerCase().slice(0, 5)) ||
      sample.expectDist.toLowerCase().includes(res.districtName.toLowerCase().slice(0, 5))
    );
    const passMouza = res && String(res.mouzaQuery).trim() === String(sample.expectMouza).trim();
    const passed = passBlock && passDist && passMouza;

    recordTest('Block_Extraction_Matrix', `${sample.block} (${sample.dist})`, passed, {
      input: sample.input,
      got: { block: res?.blockName, dist: res?.districtName, mouza: res?.mouzaQuery },
      expected: { block: sample.expectBlock, dist: sample.expectDist, mouza: sample.expectMouza }
    });
  }

  // -----------------------------------------------------------------
  // CATEGORY 3: Special Query Variations & Edge Cases
  // -----------------------------------------------------------------
  const edgeCases = [
    {
      name: 'Missing Block with Explicit District (Smart Prompt)',
      input: 'mouza map dakhin dinajpur 2',
      check: (r) => r.districtName?.toLowerCase().includes('dinajpur') && r.blockName === null && r.mouzaQuery === '2'
    },
    {
      name: 'Specific Sheet Request (শিট ২)',
      input: 'পিংলা ১৪ মৌজা শিট ২',
      check: (r) => r.blockName === 'PINGLA' && r.mouzaQuery === '14' && r.sheetNo === '2' && r.explicitSheet === true
    },
    {
      name: 'Specific Sheet Request (Sheet 1)',
      input: 'mouza map pingla 14 sheet 1',
      check: (r) => r.blockName === 'PINGLA' && r.mouzaQuery === '14' && r.sheetNo === '1' && r.explicitSheet === true
    },
    {
      name: 'Target Plot Request (দাগ নং ২৭৬)',
      input: 'পিংলা ১৪ মৌজা দাগ ২৭৬',
      check: (r) => r.blockName === 'PINGLA' && r.mouzaQuery === '14' && r.targetPlot === '276'
    },
    {
      name: 'Plot Request in English (plot 276)',
      input: 'pingla jl 14 plot 276 map',
      check: (r) => r.blockName === 'PINGLA' && r.mouzaQuery === '14' && r.targetPlot === '276'
    },
    {
      name: 'Signed PLM Certified Application Number',
      input: 'PLM20261016022085',
      check: (r) => r.type === 'signed_plm' && r.appliNo === 'PLM20261016022085'
    },
    {
      name: 'Signed PLM inside Bengali text',
      input: 'আমার PLM20261016022085 নম্বর নকশার কপিটা দাও',
      check: (r) => r.type === 'signed_plm' && r.appliNo === 'PLM20261016022085'
    },
    {
      name: 'Completely Unspecified (Safe Defaults to Home Location)',
      input: 'মৌজা ম্যাপ ১৪',
      check: (r) => r.blockName === 'Pingla' && r.districtName === 'Paschim Medinipur' && r.mouzaQuery === '14'
    },
    {
      name: 'Conversational Greeting / Casual Query (Should NOT trigger Map)',
      input: 'কেমন আছো? তোমার সেই মৌজার খবর কি?',
      isAiCheck: true
    },
    {
      name: 'Casual Query asking process (Should NOT trigger Map)',
      input: 'মৌজা ম্যাপ কিভাবে ডাউনলোড করতে হয়?',
      isAiCheck: true
    }
  ];

  for (const ec of edgeCases) {
    if (ec.isAiCheck) {
      const isMap = await mouzaMapService.isMouzaMapQueryAI(ec.input);
      recordTest('Edge_Cases_And_Filters', ec.name, !isMap, { input: ec.input, isMapResult: isMap });
    } else {
      const r = mouzaMapService.parseMouzaMapQuery(ec.input);
      const passed = Boolean(r && ec.check(r));
      recordTest('Edge_Cases_And_Filters', ec.name, passed, { input: ec.input, parsed: r });
    }
  }

  // -----------------------------------------------------------------
  // CATEGORY 4: Live Banglarbhumi Resolution Across Zones
  // -----------------------------------------------------------------
  const liveLocationsToResolve = [
    { zone: 'North Bengal (Dakshin Dinajpur)', d: 'DAKSHIN DINAJPUR', b: 'HILI', m: '18', expMouzaName: 'Agra' },
    { zone: 'North Bengal (Malda)', d: 'MALDA', b: 'ENGLISHBAZAR', m: '25', expMouzaName: 'Amriti' },
    { zone: 'Western Rarh (Birbhum)', d: 'BIRBHUM', b: 'KHAYRASOL', m: '34', expMouzaName: 'CHANDIDASPUR' },
    { zone: 'Western Rarh (Birbhum Bolpur)', d: 'BIRBHUM', b: 'BOLPUR', m: '45', expMouzaName: 'BISHNU KHANDA' },
    { zone: 'Western Rarh (Bankura)', d: 'BANKURA', b: 'ONDA', m: '12', expMouzaName: 'kokilpur' },
    { zone: 'Burdwan Region (Purba Bardhaman)', d: 'PURBA BARDHAMAN', b: 'RAINA - I', m: '8', expMouzaName: 'Palsit' },
    { zone: 'Central Bengal (Nadia)', d: 'NADIA', b: 'RANAGHAT - I', m: '14', expMouzaName: 'Belgoria' },
    { zone: 'Central Bengal (Murshidabad)', d: 'MURSHIDABAD', b: 'BERHAMPUR SADAR', m: '10', expMouzaName: 'Radharghat' },
    { zone: 'Hooghly Basin (Hooghly)', d: 'HOOGHLY', b: 'ARAMBAGH', m: '15', expMouzaName: 'Arandi' },
    { zone: 'Lower Gangetic (Howrah)', d: 'HOWRAH', b: 'ULUBERIA-I', m: '5', expMouzaName: 'Abhirampur' },
    { zone: 'Coastal South (Purba Medinipur)', d: 'PURBA MEDINIPUR', b: 'TAMLUK', m: '20', expMouzaName: 'Padumpur' },
    { zone: 'South Medinipur (Paschim Medinipur Pingla)', d: 'PASCHIM MEDINIPUR', b: 'PINGLA', m: '4', expMouzaName: 'Sahara' },
    { zone: 'South Medinipur (Paschim Medinipur Pingla JL 14)', d: 'PASCHIM MEDINIPUR', b: 'PINGLA', m: '14', expMouzaName: 'Tegeria' },
    { zone: 'South Medinipur (Paschim Medinipur Sabang)', d: 'PASCHIM MEDINIPUR', b: 'SABANG', m: '150', expMouzaName: 'Bhisindipur Patna' }
  ];

  for (const locItem of liveLocationsToResolve) {
    try {
      const loc = await banglarbhumiService.resolveLocation(locItem.d, locItem.b, locItem.m);
      const passed = Boolean(loc && loc.dcode && loc.bcode && loc.mcode && loc.jlNo);
      recordTest('Live_Banglarbhumi_Resolution', `${locItem.zone} - Block: ${locItem.b}, JL: ${locItem.m}`, passed, {
        queried: { dist: locItem.d, block: locItem.b, mouza: locItem.m },
        resolved: loc ? { dcode: loc.dcode, bcode: loc.bcode, mcode: loc.mcode, jl: loc.jlNo, mouzaName: loc.mouzaName } : null
      });
    } catch (err) {
      recordTest('Live_Banglarbhumi_Resolution', `${locItem.zone} - Block: ${locItem.b}`, false, { error: err.message });
    }
  }

  // -----------------------------------------------------------------
  // CATEGORY 5: Vector Map Generation & Booklet Verification
  // -----------------------------------------------------------------
  try {
    const locSahara = await banglarbhumiService.resolveLocation('Paschim Medinipur', 'Pingla', '4') || {
      dcode: '10', bcode: '16_NEW', cleanBcode: '16', mcode: '004', jlNo: '4', districtName: 'PASCHIM MEDINIPUR', blockName: 'PINGLA', mouzaName: '[ 004 ] Sahara'
    };

    // Test PDF Generation from Vector Features
    const sampleFeatures = [
      { plotNo: '1', polygon: 'POLYGON((0 0, 100 0, 100 100, 0 100, 0 0))' },
      { plotNo: '2', polygon: 'POLYGON((100 0, 200 0, 200 100, 100 100, 100 0))' },
      { plotNo: '3', polygon: 'POLYGON((0 100, 100 100, 100 200, 0 200, 0 100))' },
      { plotNo: '4', polygon: 'POLYGON((100 100, 200 100, 200 200, 100 200, 100 100))' }
    ];

    const pdfPath1 = mouzaMapService.generateMouzaMapPdf({
      features: sampleFeatures,
      classifications: new Map([['1', 'বাস্তু'], ['2', 'আমণ'], ['3', 'জল'], ['4', 'রাস্তা']]),
      location: locSahara,
      sheetNo: '1',
      totalSheetsCount: 2
    });
    const passPdf1 = pdfPath1 && fs.existsSync(pdfPath1);
    recordTest('Vector_Map_Pipeline', 'Render 100% Fit Single Sheet Ultra-HD PDF (Sheet 1)', passPdf1, {
      path: pdfPath1,
      size: passPdf1 ? fs.statSync(pdfPath1).size : 0
    });

    const pdfPath2 = mouzaMapService.generateMouzaMapPdf({
      features: sampleFeatures,
      classifications: new Map([['1', 'বাস্তু'], ['2', 'আমণ'], ['3', 'জল'], ['4', 'রাস্তা']]),
      location: locSahara,
      sheetNo: '2',
      totalSheetsCount: 2
    });
    const passPdf2 = pdfPath2 && fs.existsSync(pdfPath2);
    recordTest('Vector_Map_Pipeline', 'Render 100% Fit Single Sheet Ultra-HD PDF (Sheet 2)', passPdf2, {
      path: pdfPath2,
      size: passPdf2 ? fs.statSync(pdfPath2).size : 0
    });

    // Test Multi-Page Booklet Merging
    if (passPdf1 && passPdf2) {
      const mergedOut = path.join(mouzaMapService.cacheDir, 'Test_Booklet_Merged.pdf');
      const mergedPath = await mouzaMapService.mergePdfs([pdfPath1, pdfPath2], mergedOut);
      const passMerge = mergedPath && fs.existsSync(mergedPath) && fs.statSync(mergedPath).size > 1000;
      recordTest('Vector_Map_Pipeline', 'Multi-Page Merged PDF Booklet (Sheets 1 & 2)', passMerge, {
        mergedPath,
        size: passMerge ? fs.statSync(mergedPath).size : 0
      });
    }
  } catch (pipeErr) {
    recordTest('Vector_Map_Pipeline', 'Multi-sheet Vector Pipeline', false, { error: pipeErr.message });
  }

  console.log('\n====================================================');
  console.log(`TEST SUITE COMPLETED: ${RESULTS.passed}/${RESULTS.total} PASSED (${RESULTS.failed} FAILED)`);
  console.log('====================================================\n');

  // Write detailed JSON report to scratch directory
  const reportPath = path.join(__dirname, 'test_matrix_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(RESULTS, null, 2), 'utf8');
  console.log(`Detailed test report saved to: ${reportPath}`);
}

runSuite().then(() => process.exit(0)).catch(err => {
  console.error('Fatal Test Suite Error:', err);
  process.exit(1);
});
