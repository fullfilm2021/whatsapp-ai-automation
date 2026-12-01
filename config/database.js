/**
 * Database Configuration & Connection Pool Management
 * MySQL pool using mysql2/promise for shared hosting compatibility
 */

const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config();

const poolConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '3306', 10),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'wa_platform',
  connectionLimit: parseInt(process.env.DB_CONNECTION_LIMIT || '20', 10),
  waitForConnections: true,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  connectTimeout: 10000,
  charset: 'utf8mb4',
  timezone: '+05:30',
  dateStrings: true
};

const pool = mysql.createPool(poolConfig);

pool.on('error', (err) => {
  console.error(`[DB Pool Connection Error]: ${err.message}`);
});

/**
 * Execute SQL Query with parameters
 * @param {string} sql - SQL Query string
 * @param {Array} params - Array of parameters
 * @returns {Promise<Array>} Query result rows
 */
async function query(sql, params = []) {
  try {
    const [rows] = await pool.query(sql, params);
    return rows;
  } catch (error) {
    console.error(`[DB Query Error] SQL: ${sql} | Error: ${error.message}`);
    throw error;
  }
}

/**
 * Execute Prepared Statement
 * @param {string} sql 
 * @param {Array} params 
 * @returns {Promise<Array>} Execution results
 */
async function execute(sql, params = []) {
  try {
    const [result] = await pool.execute(sql, params);
    return result;
  } catch (error) {
    console.error(`[DB Execute Error] SQL: ${sql} | Error: ${error.message}`);
    throw error;
  }
}

/**
 * Get a connection from pool for explicit transactions
 * @returns {Promise<PoolConnection>}
 */
async function getConnection() {
  return await pool.getConnection();
}

/**
 * Helper to ensure index exists on table
 */
async function ensureIndex(table, indexName, columnsSql, isUnique = false) {
  try {
    const [indexes] = await pool.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [indexName]);
    if (!indexes || indexes.length === 0) {
      const type = isUnique ? 'UNIQUE KEY' : 'INDEX';
      await pool.query(`ALTER TABLE \`${table}\` ADD ${type} \`${indexName}\` ${columnsSql}`);
      console.log(`[DB Auto-Migration] Added ${type} ${indexName} to table ${table}.`);
    }
  } catch (e) {
    // Non-fatal if table doesn't exist yet
  }
}

/**
 * Ensure database schema updates (migrations & performance indexes)
 */
async function ensureSchemaUpdates() {
  try {
    const [cols] = await pool.query("SHOW COLUMNS FROM sessions LIKE 'custom_prompt'");
    if (!cols || cols.length === 0) {
      await pool.query("ALTER TABLE sessions ADD COLUMN `custom_prompt` LONGTEXT NULL AFTER `gemini_enabled`");
      console.log('[DB Auto-Migration] Added custom_prompt column to sessions table.');
    }

    const [ttsCols] = await pool.query("SHOW COLUMNS FROM sessions LIKE 'tts_enabled'");
    if (!ttsCols || ttsCols.length === 0) {
      await pool.query("ALTER TABLE sessions ADD COLUMN `tts_enabled` TINYINT(1) NOT NULL DEFAULT 1 AFTER `gemini_enabled`");
      console.log('[DB Auto-Migration] Added tts_enabled column to sessions table.');
    }

    // Auto-migrate contacts to store WhatsApp LID for phone number mapping
    try {
      const [lidCols] = await pool.query("SHOW COLUMNS FROM contacts LIKE 'lid'");
      if (!lidCols || lidCols.length === 0) {
        await pool.query("ALTER TABLE contacts ADD COLUMN `lid` VARCHAR(128) NULL AFTER `jid`");
        await ensureIndex('contacts', 'idx_contacts_lid', '(`session_id`, `lid`)');
        console.log('[DB Auto-Migration] Added lid column to contacts table.');
      }
    } catch (lidErr) { }

    // Auto-migrate user_summaries to support Multi-Session isolation
    try {
      const [sumCols] = await pool.query("SHOW COLUMNS FROM user_summaries LIKE 'session_id'");
      if (!sumCols || sumCols.length === 0) {
        await pool.query("ALTER TABLE user_summaries ADD COLUMN `session_id` VARCHAR(64) NOT NULL DEFAULT '' AFTER `id`");
        console.log('[DB Auto-Migration] Added session_id column to user_summaries table.');
      }

      // Check and drop legacy standalone UNIQUE index on phone_number if it exists
      try {
        const [indices] = await pool.query("SHOW INDEX FROM user_summaries WHERE Column_name = 'phone_number' AND Non_unique = 0");
        if (Array.isArray(indices)) {
          for (const idx of indices) {
            // If the unique index is NOT the composite (session_id, phone_number) index
            const keyName = idx.Key_name;
            const [keyCols] = await pool.query("SHOW INDEX FROM user_summaries WHERE Key_name = ?", [keyName]);
            const colNames = keyCols.map(c => c.Column_name);
            if (colNames.length === 1 && colNames[0] === 'phone_number') {
              await pool.query(`ALTER TABLE user_summaries DROP INDEX \`${keyName}\``);
              console.log(`[DB Auto-Migration] Dropped legacy single-column unique index '${keyName}' from user_summaries.`);
            }
          }
        }
      } catch (dropIdxErr) { }

      // Ensure composite unique index exists on (session_id, phone_number)
      try {
        const [compIdx] = await pool.query("SHOW INDEX FROM user_summaries WHERE Key_name = 'uniq_session_phone'");
        if (!compIdx || compIdx.length === 0) {
          // Also check if uniq_sess_phone exists
          const [altIdx] = await pool.query("SHOW INDEX FROM user_summaries WHERE Key_name = 'uniq_sess_phone'");
          if (!altIdx || altIdx.length === 0) {
            await pool.query("ALTER TABLE user_summaries ADD UNIQUE KEY `uniq_session_phone` (`session_id`, `phone_number`)");
            console.log('[DB Auto-Migration] Added composite UNIQUE KEY uniq_session_phone to user_summaries.');
          }
        }
      } catch (uniqErr) { }

      await ensureIndex('user_summaries', 'idx_summary_phone', '(`phone_number`)');
    } catch (sumErr) { }

    // Auto-clean & normalize legacy phone numbers in chat_memory
    try {
      await pool.query("UPDATE chat_memory SET phone_number = SUBSTRING_INDEX(SUBSTRING_INDEX(phone_number, '@', 1), ':', 1) WHERE phone_number LIKE '%@%' OR phone_number LIKE '%:%'");
      await pool.query("UPDATE chat_memory SET phone_number = CONCAT('91', phone_number) WHERE LENGTH(phone_number) = 10 AND phone_number REGEXP '^[6-9]'");
    } catch (cleanErr) { }

    // Auto-migrate rich metadata columns in chat_memory for enhanced AI context
    try {
      const [memCols] = await pool.query("SHOW COLUMNS FROM chat_memory LIKE 'message_id'");
      if (!memCols || memCols.length === 0) {
        await pool.query(`
          ALTER TABLE chat_memory 
            ADD COLUMN \`message_id\` VARCHAR(128) NULL AFTER \`phone_number\`,
            ADD COLUMN \`message_timestamp\` BIGINT(20) NULL AFTER \`message_id\`,
            ADD COLUMN \`message_type\` VARCHAR(32) NOT NULL DEFAULT 'text' AFTER \`role\`,
            ADD COLUMN \`file_path\` TEXT NULL AFTER \`message\`,
            ADD COLUMN \`file_name\` VARCHAR(255) NULL AFTER \`file_path\`,
            ADD COLUMN \`mime_type\` VARCHAR(128) NULL AFTER \`file_name\`,
            ADD COLUMN \`file_size\` INT(11) NULL AFTER \`mime_type\`,
            ADD COLUMN \`quoted_message_id\` VARCHAR(128) NULL AFTER \`file_size\`
        `);
        console.log('[DB Auto-Migration] Enhanced chat_memory table with rich metadata columns.');
      }
      await ensureIndex('chat_memory', 'idx_msg_id', '(`message_id`)');
      await ensureIndex('chat_memory', 'idx_quoted_msg_id', '(`quoted_message_id`)');

      // Auto-clean duplicates and enforce unique (session_id, message_id) in chat_memory
      try {
        await pool.query(`
          DELETE c1 FROM chat_memory c1
          INNER JOIN chat_memory c2 
          WHERE c1.id > c2.id 
            AND c1.session_id = c2.session_id 
            AND c1.message_id = c2.message_id 
            AND c1.message_id IS NOT NULL 
            AND c1.message_id != ''
        `);
        await ensureIndex('chat_memory', 'uniq_sess_msg', '(`session_id`, `message_id`)', true);
      } catch (cleanDupErr) { }
    } catch (memAlterErr) { }

    // Auto-migrate Special Day / Festival Day Greetings
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS \`special_greetings\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`user_id\` INT NOT NULL DEFAULT 1,
          \`session_id\` VARCHAR(64) NOT NULL DEFAULT 'all',
          \`title\` VARCHAR(191) NOT NULL,
          \`target_date\` DATE NOT NULL,
          \`message_text\` TEXT NOT NULL,
          \`media_url\` VARCHAR(512) NULL,
          \`delay_minutes\` INT NOT NULL DEFAULT 0,
          \`status\` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
          \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX \`idx_target_date\` (\`target_date\`, \`status\`, \`session_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      try {
        const [delayCols] = await pool.query("SHOW COLUMNS FROM special_greetings LIKE 'delay_minutes'");
        if (!delayCols || delayCols.length === 0) {
          await pool.query("ALTER TABLE special_greetings ADD COLUMN `delay_minutes` INT NOT NULL DEFAULT 0 AFTER `media_url`");
          console.log('[DB Auto-Migration] Added delay_minutes column to special_greetings table.');
        }
      } catch (colErr) { }

      await pool.query(`
        CREATE TABLE IF NOT EXISTS \`special_greeting_logs\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`greeting_id\` INT NOT NULL,
          \`session_id\` VARCHAR(64) NOT NULL,
          \`phone_number\` VARCHAR(64) NOT NULL,
          \`sent_date\` DATE NOT NULL,
          \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY \`uniq_greeting_sess_phone_date\` (\`greeting_id\`, \`session_id\`, \`phone_number\`, \`sent_date\`),
          INDEX \`idx_lookup\` (\`session_id\`, \`phone_number\`, \`sent_date\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
    } catch (gTableErr) {
      console.warn('[DB Auto-Migration] special_greetings tables:', gTableErr.message);
    }

    // Auto-migrate Banglarbhumi land records cache table
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS \`banglarbhumi_records\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`record_type\` VARCHAR(20) NOT NULL,
          \`dcode\` VARCHAR(10) NOT NULL,
          \`bcode\` VARCHAR(20) NOT NULL,
          \`mcode\` VARCHAR(10) NOT NULL,
          \`query_number\` VARCHAR(50) NOT NULL,
          \`bata_number\` VARCHAR(50) NOT NULL DEFAULT '',
          \`data_json\` LONGTEXT NOT NULL,
          \`location_json\` TEXT,
          \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY \`uniq_rec\` (\`record_type\`, \`dcode\`, \`bcode\`, \`mcode\`, \`query_number\`, \`bata_number\`),
          KEY \`idx_search\` (\`record_type\`, \`dcode\`, \`bcode\`, \`mcode\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      console.log('[DB Auto-Migration] Ensured banglarbhumi_records table exists.');
    } catch (bbTableErr) {
      console.warn('[DB Auto-Migration] banglarbhumi_records table:', bbTableErr.message);
    }

    // Auto-migrate WhatsApp Status Saver tables (Incognito Vault)
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS \`whatsapp_statuses\` (
          \`id\` INT AUTO_INCREMENT PRIMARY KEY,
          \`session_id\` VARCHAR(64) NOT NULL,
          \`message_id\` VARCHAR(128) NOT NULL,
          \`sender_jid\` VARCHAR(128) NOT NULL,
          \`sender_phone\` VARCHAR(32) NOT NULL,
          \`sender_name\` VARCHAR(191) NULL,
          \`media_type\` ENUM('image', 'video', 'text') NOT NULL DEFAULT 'image',
          \`file_path\` VARCHAR(512) NULL,
          \`file_name\` VARCHAR(255) NULL,
          \`mime_type\` VARCHAR(128) NULL,
          \`file_size\` BIGINT NULL,
          \`caption\` TEXT NULL,
          \`timestamp\` BIGINT NOT NULL,
          \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX \`idx_session_sender\` (\`session_id\`, \`sender_phone\`),
          INDEX \`idx_created_at\` (\`created_at\`),
          INDEX \`idx_media_type\` (\`media_type\`),
          UNIQUE KEY \`uniq_session_msg\` (\`session_id\`, \`message_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS \`status_saver_settings\` (
          \`session_id\` VARCHAR(64) PRIMARY KEY,
          \`is_enabled\` TINYINT(1) NOT NULL DEFAULT 1,
          \`auto_download_images\` TINYINT(1) NOT NULL DEFAULT 1,
          \`auto_download_videos\` TINYINT(1) NOT NULL DEFAULT 1,
          \`target_mode\` ENUM('all', 'whitelist') NOT NULL DEFAULT 'all',
          \`whitelist_numbers\` TEXT NULL,
          \`incognito_mode\` TINYINT(1) NOT NULL DEFAULT 1,
          \`auto_delete_days\` INT NOT NULL DEFAULT 7,
          \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
    } catch (statusErr) {
      console.warn('[DB Auto-Migration] status_saver tables:', statusErr.message);
    }

    // High-performance Composite & Query Indexes
    await ensureIndex('messages', 'idx_session_jid_time', '(`session_id`, `jid`, `timestamp`)');
    await ensureIndex('messages', 'idx_timestamp', '(`timestamp`)');
    await ensureIndex('chat_memory', 'idx_memory_lookup', '(`session_id`, `phone_number`, `id`)');
    await ensureIndex('webhook_logs', 'idx_webhook_sess_time', '(`session_id`, `created_at`)');
    await ensureIndex('webhook_logs', 'idx_webhook_created', '(`created_at`)');
    await ensureIndex('media_history', 'idx_media_sess_time', '(`session_id`, `created_at`)');
    await ensureIndex('media_history', 'idx_media_created', '(`created_at`)');
    await ensureIndex('broadcast_history', 'idx_broadcast_queue', '(`status`, `scheduled_at`)');
    await ensureIndex('broadcast_history', 'idx_broadcast_sess', '(`session_id`, `created_at`)');
    await ensureIndex('special_greetings', 'idx_target_date_delay', '(`target_date`, `status`, `session_id`, `delay_minutes`)');
    await ensureIndex('special_greetings', 'idx_user_date', '(`user_id`, `target_date`)');
  } catch (e) {
    // If sessions table does not exist yet or alter fails, ignore non-fatal error
    if (!e.message.includes("Table 'wa_platform.sessions' doesn't exist")) {
      console.warn('[DB Auto-Migration] schema migration check:', e.message);
    }
  }
}

/**
 * Test Database Connection
 * @returns {Promise<boolean>}
 */
async function testConnection() {
  try {
    const conn = await pool.getConnection();
    await conn.ping();
    conn.release();
    await ensureSchemaUpdates();
    return true;
  } catch (error) {
    console.error(`[DB Connection Failure]: ${error.message}`);
    return false;
  }
}

module.exports = {
  pool,
  query,
  execute,
  getConnection,
  testConnection,
  ensureSchemaUpdates
};
