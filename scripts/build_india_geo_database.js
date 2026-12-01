/**
 * Build India Geolocation Database from GeoNames IN.txt dump
 * Generates:
 * 1. storage/geo/west_bengal_places.json (All ~5,800 villages, towns, blocks, stations in WB)
 * 2. storage/geo/india_cities_major.json (All ~22,000 cities, towns, district HQs, tehsils across India)
 * 3. storage/geo/geo_places.sql.gz (SQL batch inserts for all 570,000+ villages for MySQL)
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const zlib = require('zlib');

const IN_TXT_PATH = process.env.IN_TXT_PATH || 'C:/Users/avina/Downloads/IN.txt';
const OUTPUT_DIR = path.join(__dirname, '..', 'storage', 'geo');

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

const ADMIN1_MAP = {
  '01': 'Andaman and Nicobar Islands',
  '02': 'Andhra Pradesh',
  '03': 'Assam',
  '04': 'Chandigarh',
  '05': 'Chandigarh',
  '06': 'Haryana',
  '07': 'Delhi',
  '09': 'Gujarat',
  '10': 'Haryana',
  '11': 'Himachal Pradesh',
  '12': 'Jammu and Kashmir',
  '13': 'Kerala',
  '14': 'Lakshadweep',
  '16': 'Maharashtra',
  '17': 'Manipur',
  '18': 'Meghalaya',
  '19': 'Karnataka',
  '20': 'Nagaland',
  '21': 'Odisha',
  '22': 'Puducherry',
  '23': 'Punjab',
  '24': 'Rajasthan',
  '25': 'Tamil Nadu',
  '26': 'Tripura',
  '28': 'West Bengal',
  '29': 'Sikkim',
  '30': 'Arunachal Pradesh',
  '31': 'Mizoram',
  '32': 'Daman and Diu',
  '33': 'Goa',
  '34': 'Bihar',
  '35': 'Madhya Pradesh',
  '36': 'Uttar Pradesh',
  '37': 'Chhattisgarh',
  '38': 'Jharkhand',
  '39': 'Uttarakhand',
  '40': 'Telangana',
  '41': 'Ladakh',
  '52': 'Dadra and Nagar Haveli and Daman and Diu'
};

const FEATURE_WEIGHTS = {
  PPLC: 100000000, // Capital of country
  PPLA: 50000000,  // State capital
  PPLA2: 20000000, // District HQ
  PPLA3: 10000000, // Sub-division / Tehsil
  ADM2: 8000000,   // District
  ADM3: 5000000,   // Sub-district / Tehsil
  PPLA4: 3000000,
  PPLX: 2000000,   // Urban section / metro area
  RSTN: 1500000,   // Railway Station
  PPL: 1000000,    // Populated place
  PPLL: 500000     // Locality
};

function calculateScore(fCode, pop) {
  const baseWeight = FEATURE_WEIGHTS[fCode] || 100000;
  return baseWeight + (pop || 0);
}

async function processGeoNames() {
  if (!fs.existsSync(IN_TXT_PATH)) {
    console.error(`Error: IN.txt not found at ${IN_TXT_PATH}`);
    process.exit(1);
  }

  console.log(`Starting GeoNames processing from ${IN_TXT_PATH}...`);
  const startTime = Date.now();

  const fileStream = fs.createReadStream(IN_TXT_PATH, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

  const westBengalPlaces = {};
  const wbScores = {};

  const majorCities = {};
  const majorScores = {};
  
  const sqlGzPath = path.join(OUTPUT_DIR, 'geo_places.sql.gz');
  const sqlGzStream = fs.createWriteStream(sqlGzPath);
  const gzip = zlib.createGzip({ level: 9 });
  gzip.pipe(sqlGzStream);

  // Write SQL Table Schema Header
  const sqlHeader = `-- Automated GeoNames India Geolocation Dump
CREATE TABLE IF NOT EXISTS geo_places (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  ascii_name VARCHAR(120) NOT NULL,
  state VARCHAR(80) NOT NULL,
  latitude DECIMAL(9, 6) NOT NULL,
  longitude DECIMAL(9, 6) NOT NULL,
  feature_code VARCHAR(10) DEFAULT 'PPL',
  population INT DEFAULT 0,
  INDEX idx_name (name),
  INDEX idx_ascii (ascii_name),
  INDEX idx_state_ascii (state, ascii_name),
  INDEX idx_ascii_pop (ascii_name, population)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO geo_places (name, ascii_name, state, latitude, longitude, feature_code, population) VALUES\n`;
  gzip.write(sqlHeader);

  let totalLines = 0;
  let totalPopulated = 0;
  let wbCount = 0;
  let majorCount = 0;
  let sqlBatch = [];
  const BATCH_SIZE = 1000;

  for await (const line of rl) {
    totalLines++;
    const parts = line.split('\t');
    if (parts.length < 15) continue;

    const name = parts[1]?.trim();
    const ascii = parts[2]?.trim() || name;
    const lat = parseFloat(parts[4]);
    const lon = parseFloat(parts[5]);
    const fClass = parts[6];
    const fCode = parts[7];
    const admin1 = parts[10];
    const pop = parseInt(parts[14] || '0', 10);

    if (isNaN(lat) || isNaN(lon)) continue;

    // Filter populated places, administrative centers, and railway stations
    const isPopulated = fClass === 'P' || ['PPLC', 'PPLA', 'PPLA2', 'PPLA3', 'ADM2', 'ADM3', 'RSTN'].includes(fCode) || (fClass === 'S' && fCode === 'RSTN');
    if (!isPopulated) continue;

    totalPopulated++;
    const stateName = ADMIN1_MAP[admin1] || 'India';
    const score = calculateScore(fCode, pop);

    // 1. West Bengal places (include all villages, towns, blocks)
    if (admin1 === '28') {
      wbCount++;
      const normKey = ascii.toLowerCase();
      if (!westBengalPlaces[normKey] || score > (wbScores[normKey] || 0)) {
        westBengalPlaces[normKey] = {
          name,
          ascii,
          lat,
          lon,
          state: 'West Bengal',
          type: fCode,
          population: pop
        };
        wbScores[normKey] = score;
      }

      // Also index original name if different
      if (name && name.toLowerCase() !== normKey) {
        const nameKey = name.toLowerCase();
        if (!westBengalPlaces[nameKey] || score > (wbScores[nameKey] || 0)) {
          westBengalPlaces[nameKey] = westBengalPlaces[normKey];
          wbScores[nameKey] = score;
        }
      }
    }

    // 2. Major Cities & Administrative Centers across India
    const isMajor = ['PPLC', 'PPLA', 'PPLA2', 'PPLA3', 'ADM2', 'ADM3', 'RSTN', 'PPLX'].includes(fCode) || pop >= 5000;
    if (isMajor) {
      majorCount++;
      const bareKey = ascii.toLowerCase();
      const stateKey = `${bareKey}__${stateName.toLowerCase()}`;

      const placeObj = {
        name,
        ascii,
        lat,
        lon,
        state: stateName,
        type: fCode,
        population: pop
      };

      // State specific entry
      if (!majorCities[stateKey] || score > (majorScores[stateKey] || 0)) {
        majorCities[stateKey] = placeObj;
        majorScores[stateKey] = score;
      }

      // Bare city entry (highest score wins, e.g. Mumbai capital wins over smaller places)
      if (!majorCities[bareKey] || score > (majorScores[bareKey] || 0)) {
        majorCities[bareKey] = placeObj;
        majorScores[bareKey] = score;
      }
    }

    // 3. Format for SQL Batch Insert (All 570k+ places)
    const escapeSql = (str) => (str || '').replace(/['\\]/g, "\\$&").slice(0, 115);
    sqlBatch.push(`('${escapeSql(name)}', '${escapeSql(ascii)}', '${escapeSql(stateName)}', ${lat}, ${lon}, '${fCode}', ${pop || 0})`);

    if (sqlBatch.length >= BATCH_SIZE) {
      gzip.write(sqlBatch.join(',\n') + ';\nINSERT INTO geo_places (name, ascii_name, state, latitude, longitude, feature_code, population) VALUES\n');
      sqlBatch = [];
    }

    if (totalLines % 100000 === 0) {
      console.log(`Processed ${totalLines} records... (Populated: ${totalPopulated}, WB Places: ${wbCount})`);
    }
  }

  if (sqlBatch.length > 0) {
    gzip.write(sqlBatch.join(',\n') + ';\n');
  }

  gzip.end();

  // Save West Bengal Places JSON
  const wbPath = path.join(OUTPUT_DIR, 'west_bengal_places.json');
  fs.writeFileSync(wbPath, JSON.stringify(westBengalPlaces, null, 2), 'utf8');
  console.log(`Saved West Bengal places (${Object.keys(westBengalPlaces).length} indexed keys) to ${wbPath}`);

  // Save India Major Cities JSON
  const majorPath = path.join(OUTPUT_DIR, 'india_cities_major.json');
  fs.writeFileSync(majorPath, JSON.stringify(majorCities, null, 2), 'utf8');
  console.log(`Saved India Major Cities (${Object.keys(majorCities).length} indexed keys) to ${majorPath}`);

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\nProcessing complete in ${durationSec}s!`);
  console.log(`Total lines read: ${totalLines}`);
  console.log(`Total populated places: ${totalPopulated}`);
  console.log(`SQL Dump created: ${sqlGzPath}`);
}

processGeoNames().catch(err => {
  console.error('Error during GeoNames processing:', err);
  process.exit(1);
});
