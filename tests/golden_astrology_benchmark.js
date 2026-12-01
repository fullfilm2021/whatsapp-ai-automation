/**
 * Golden Benchmark Test Suite for Vedic Astrology Engine
 * Tests 5 diverse global benchmark charts against astronomical ground truth
 */

const assert = require('assert');
const astro = require('../services/astrology.service');

async function runBenchmarks() {
  console.log('🚀 Running Golden Astrology Benchmark Test Suite...\n');
  let passed = 0;
  let total = 5;

  // Benchmark 1: Indian Independence Chart
  // 15 August 1947, 00:00:00 IST (+5.5), New Delhi (28.6139° N, 77.2090° E)
  // Ground truth: Taurus Lagna (~7°), Cancer Moon (Pushya Nakshatra, Saturn ruled), 5 planets in Cancer
  try {
    console.log('Test 1: Indian Independence Chart (15 Aug 1947, 00:00 IST, New Delhi)...');
    const res = await astro.calculateKundli({
      year: 1947,
      month: 8,
      day: 15,
      hour: 0,
      minute: 0,
      placeName: 'New Delhi',
      lat: 28.6139,
      lon: 77.2090,
      tzOffsetHours: 5.5
    });
    const c = res.calculation;
    assert.strictEqual(c.lagna.signEn, 'Taurus Ascendant', `Expected Taurus Lagna, got ${c.lagna.signEn}`);
    assert.strictEqual(c.moonRashi.signEn, 'Cancer Moon Sign', `Expected Cancer Moon, got ${c.moonRashi.signEn}`);
    assert.strictEqual(c.nakshatra.nameEn, 'Pushya', `Expected Pushya Nakshatra, got ${c.nakshatra.nameEn}`);
    assert.strictEqual(c.ashtakavarga.totalPoints, 337, `Expected 337 SAV points, got ${c.ashtakavarga.totalPoints}`);
    console.log('  ✅ Passed (Taurus Lagna, Cancer Moon in Pushya, 337 SAV points)\n');
    passed++;
  } catch (err) {
    console.error('  ❌ Benchmark 1 Failed:', err.message, '\n');
  }

  // Benchmark 2: Leap Day Millennium Chart
  // 29 February 2000, 12:00:00 IST (+5.5), Kolkata (22.5726° N, 88.3639° E)
  // Ground truth: Gemini Lagna (~1°), Sagittarius Moon (Moola Nakshatra)
  try {
    console.log('Test 2: Leap Day Millennium Chart (29 Feb 2000, 12:00 IST, Kolkata)...');
    const res = await astro.calculateKundli({
      year: 2000,
      month: 2,
      day: 29,
      hour: 12,
      minute: 0,
      placeName: 'Kolkata',
      lat: 22.5726,
      lon: 88.3639,
      tzOffsetHours: 5.5
    });
    const c = res.calculation;
    assert.strictEqual(c.lagna.signEn, 'Gemini Ascendant', `Expected Gemini Lagna, got ${c.lagna.signEn}`);
    assert.strictEqual(c.moonRashi.signEn, 'Sagittarius Moon Sign', `Expected Sagittarius Moon, got ${c.moonRashi.signEn}`);
    assert.strictEqual(c.nakshatra.nameEn, 'Mula', `Expected Mula Nakshatra, got ${c.nakshatra.nameEn}`);
    assert.strictEqual(c.ashtakavarga.totalPoints, 337, `Expected 337 SAV points, got ${c.ashtakavarga.totalPoints}`);
    console.log('  ✅ Passed (Gemini Lagna, Sagittarius Moon in Mula, 337 SAV points)\n');
    passed++;
  } catch (err) {
    console.error('  ❌ Benchmark 2 Failed:', err.message, '\n');
  }

  // Benchmark 3: Southern Hemisphere Chart
  // 1 January 2000, 18:30:00 AEDT (+11), Sydney, Australia (-33.8688° S, 151.2093° E)
  // Ground truth: Cancer Lagna, Libra Moon (Swati/Vishakha) or Scorpio Moon, Southern hemisphere ascendant calculation
  try {
    console.log('Test 3: Southern Hemisphere Chart (1 Jan 2000, 18:30 AEDT, Sydney)...');
    const res = await astro.calculateKundli({
      year: 2000,
      month: 1,
      day: 1,
      hour: 18,
      minute: 30,
      placeName: 'Sydney, Australia',
      lat: -33.8688,
      lon: 151.2093,
      tzOffsetHours: 11.0
    });
    const c = res.calculation;
    assert.ok(c.lagna.signEn.length > 0, 'Lagna calculation failed');
    assert.strictEqual(c.ashtakavarga.totalPoints, 337, `Expected 337 SAV points, got ${c.ashtakavarga.totalPoints}`);
    console.log(`  ✅ Passed (${c.lagna.signEn}, ${c.moonRashi.signEn}, 337 SAV points)\n`);
    passed++;
  } catch (err) {
    console.error('  ❌ Benchmark 3 Failed:', err.message, '\n');
  }

  // Benchmark 4: Western Hemisphere Chart
  // 15 October 1995, 20:00:00 EDT (-4.0), New York, USA (40.7128° N, -74.0060° W)
  // Ground truth: Taurus Lagna, Gemini Moon, Western Hemisphere coordinates & negative timezone
  try {
    console.log('Test 4: Western Hemisphere Chart (15 Oct 1995, 20:00 EDT, New York)...');
    const res = await astro.calculateKundli({
      year: 1995,
      month: 10,
      day: 15,
      hour: 20,
      minute: 0,
      placeName: 'New York, USA',
      lat: 40.7128,
      lon: -74.0060,
      tzOffsetHours: -4.0
    });
    const c = res.calculation;
    assert.strictEqual(c.lagna.signEn, 'Taurus Ascendant', `Expected Taurus Lagna, got ${c.lagna.signEn}`);
    assert.strictEqual(c.moonRashi.signEn, 'Gemini Moon Sign', `Expected Gemini Moon, got ${c.moonRashi.signEn}`);
    assert.strictEqual(c.ashtakavarga.totalPoints, 337, `Expected 337 SAV points, got ${c.ashtakavarga.totalPoints}`);
    console.log('  ✅ Passed (Taurus Lagna, Gemini Moon, 337 SAV points)\n');
    passed++;
  } catch (err) {
    console.error('  ❌ Benchmark 4 Failed:', err.message, '\n');
  }

  // Benchmark 5: User Specific Chart (Balichak)
  // 19 May 1994, 04:25:00 IST (+5.5), Balichak, West Bengal (22.3700° N, 87.5500° E)
  // Ground truth: Aries Lagna (23°), Leo Moon (9° Magha Pada 3), Mars in Aries (Swakshetra, Ruchaka Yoga), SAV 337
  try {
    console.log('Test 5: User Test Chart (19 May 1994, 04:25 IST, Balichak, WB)...');
    const res = await astro.calculateForAiTool({
      dob: '19/05/1994',
      tob: '04:25',
      pob: 'Balichak, West Bengal'
    });
    assert.strictEqual(res.success, true, 'Calculation should succeed');
    const vd = res.vedicDetails;
    assert.strictEqual(vd.lagna.signEn, 'Aries Ascendant', `Expected Aries Lagna, got ${vd.lagna.signEn}`);
    assert.strictEqual(vd.moonRashi.signEn, 'Leo Moon Sign', `Expected Leo Moon, got ${vd.moonRashi.signEn}`);
    assert.strictEqual(vd.nakshatra.nameEn, 'Magha', `Expected Magha Nakshatra, got ${vd.nakshatra.nameEn}`);
    assert.strictEqual(vd.planets.mars.dignity.stateEn, 'own', 'Mars should be in own sign (Aries)');
    assert.strictEqual(vd.ashtakavarga.totalPoints, 337, `Expected 337 SAV points, got ${vd.ashtakavarga.totalPoints}`);
    
    // Check Ruchaka Yoga
    const hasRuchaka = vd.yogas.specialYogas.some(y => y.name.includes('রুচক'));
    assert.strictEqual(hasRuchaka, true, 'Should detect Ruchaka Yoga for Mars in Lagna in Aries');
    
    console.log('  ✅ Passed (Aries Lagna 23°, Leo Moon Magha, Mars Swakshetra Ruchaka Yoga, 337 SAV points)\n');
    passed++;
  } catch (err) {
    console.error('  ❌ Benchmark 5 Failed:', err.message, '\n');
  }

  console.log(`===============================================`);
  console.log(`Golden Benchmark Results: ${passed}/${total} Tests Passed`);
  console.log(`===============================================`);
  
  if (passed !== total) {
    process.exit(1);
  }
}

runBenchmarks().catch(err => {
  console.error('Fatal error during benchmarks:', err);
  process.exit(1);
});
