/**
 * First Run Setup & Environment Installer
 */

const migrate = require('./database/migrate');
const logger = require('./utils/logger');

async function runInstaller() {
  logger.info('Starting WhatsApp API Platform Installation Engine...');
  try {
    await migrate();
    logger.info('✓ Platform installation completed successfully!');
  } catch (err) {
    logger.error(`Installation failed: ${err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  runInstaller();
}

module.exports = runInstaller;
