/**
 * Pino-based Logging Utility for High-Performance Async Logging
 */

const fs = require('fs');
const path = require('path');
const appConfig = require('../config/app');

const logDir = appConfig.paths.logs;
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

const appLogStream = fs.createWriteStream(path.join(logDir, 'app.log'), { flags: 'a' });
const errorLogStream = fs.createWriteStream(path.join(logDir, 'error.log'), { flags: 'a' });

let pino = null;
try {
  pino = require('pino');
} catch (e) { }

let logger;

if (pino) {
  logger = pino(
    {
      level: process.env.LOG_LEVEL || 'info',
      timestamp: pino.stdTimeFunctions.isoTime,
      base: { env: appConfig.env }
    },
    pino.multistream([
      { stream: process.stdout },
      { stream: appLogStream },
      { level: 'error', stream: errorLogStream }
    ])
  );
} else {
  logger = {
    info: (...args) => console.log('[INFO]', ...args),
    warn: (...args) => console.warn('[WARN]', ...args),
    error: (...args) => console.error('[ERROR]', ...args),
    debug: (...args) => console.log('[DEBUG]', ...args)
  };
}

module.exports = logger;
