/**
 * Import Geo Places SQL Dump into MySQL
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const sqlGzPath = path.join(__dirname, '..', 'storage', 'geo', 'geo_places.sql.gz');
if (!fs.existsSync(sqlGzPath)) {
  console.error(`Error: ${sqlGzPath} not found.`);
  process.exit(1);
}

const user = process.env.DB_USER || 'root';
const pass = process.env.DB_PASSWORD || '';
const host = process.env.DB_HOST || 'localhost';
const port = process.env.DB_PORT || '3306';
const name = process.env.DB_NAME || 'wa_platform';

console.log(`Starting import of ${sqlGzPath} into database ${name} on ${host}:${port}...`);
const t0 = Date.now();

try {
  const isWindows = process.platform === 'win32';
  if (isWindows) {
    console.log('Running on Windows via node stream decompression...');
    const zlib = require('zlib');
    const mysql = require('mysql2/promise');
    
    (async () => {
      const conn = await mysql.createConnection({
        host,
        port: parseInt(port, 10),
        user,
        password: pass,
        database: name,
        multipleStatements: true
      });
      console.log('Connected to MySQL, reading and executing stream...');
      
      const readline = require('readline');
      const rl = readline.createInterface({
        input: fs.createReadStream(sqlGzPath).pipe(zlib.createGunzip()),
        crlfDelay: Infinity
      });

      let currentQuery = '';
      let statements = 0;

      for await (const line of rl) {
        currentQuery += line + '\n';
        if (line.endsWith(';')) {
          await conn.query(currentQuery);
          statements++;
          currentQuery = '';
          if (statements % 50 === 0) {
            console.log(`Executed ${statements} statement batches...`);
          }
        }
      }
      if (currentQuery.trim()) {
        await conn.query(currentQuery);
      }
      await conn.end();
      console.log(`Completed in ${((Date.now() - t0) / 1000).toFixed(1)}s!`);
    })().catch(e => {
      console.error('Import error:', e.message);
      process.exit(1);
    });
  } else {
    // Linux VPS - fastest native import via gunzip & mysql client
    console.log('Running on Linux via native gunzip pipe...');
    const cmd = `gunzip -c "${sqlGzPath}" | mysql -h "${host}" -P "${port}" -u "${user}" -p"${pass}" "${name}"`;
    execSync(cmd, { stdio: 'inherit' });
    const duration = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`GeoPlaces table import completed successfully in ${duration}s!`);
  }
} catch (e) {
  console.error('Import error:', e.message);
  process.exit(1);
}
