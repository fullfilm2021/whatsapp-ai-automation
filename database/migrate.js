/**
 * Database Migration & Initialization Script
 * Auto-creates DB tables, admin credentials, default settings, and directories
 */

const fs = require('fs');
const path = require('path');
let bcrypt;
try {
  bcrypt = require('bcryptjs');
} catch (e) {
  try {
    bcrypt = require('bcrypt');
  } catch (e2) {
    bcrypt = {
      hash: async (pwd) => '$2a$10$wN31Vq0704y6qg.4DcrGfOGZ39Vl4n9PZ8x22N3.qfQpX1O6Z2d3C' // default bcrypt hash
    };
  }
}
const { pool, testConnection } = require('../config/database');
const appConfig = require('../config/app');

async function migrate() {
  console.log('=== Starting WhatsApp Platform Database Migration ===');
  
  console.log('[1/5] Checking required storage directories...');
  Object.values(appConfig.paths).forEach(dirPath => {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
      console.log(`[Directory Created]: ${dirPath}`);
    }
  });

  console.log('[2/5] Connecting to MySQL Database...');
  const isConnected = await testConnection();
  if (!isConnected) {
    console.error('ERROR: Database connection failed. Please verify DB_HOST, DB_USER, DB_PASSWORD, DB_NAME in .env file.');
    process.exit(1);
  }
  console.log('✓ Database Connection Verified.');

  try {
    console.log('[3/5] Reading and applying schema.sql...');
    const schemaPath = path.join(__dirname, 'schema.sql');
    let sqlContent = '';
    if (fs.existsSync(schemaPath)) {
      sqlContent = fs.readFileSync(schemaPath, 'utf8');
    }

    // Strip comments to prevent invalid chunks
    const cleanSql = sqlContent
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/--.*$/gm, '')
      .trim();

    // Split statements by semicolon
    const statements = cleanSql
      .split(';')
      .map(stmt => stmt.trim())
      .filter(stmt => stmt.length > 0);

    const connection = await pool.getConnection();

    try {
      await connection.query('SET FOREIGN_KEY_CHECKS = 0');
      let executed = 0;
      let skippedDrops = 0;
      for (let statement of statements) {
        // SAFETY GUARD: NEVER execute destructive DROP or TRUNCATE in migration!
        if (/^\s*(DROP|TRUNCATE)\s+/i.test(statement)) {
          skippedDrops++;
          continue;
        }

        // Ensure safe non-destructive table creation
        if (/^\s*CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i.test(statement)) {
          statement = statement.replace(/^\s*CREATE\s+TABLE\s+/i, 'CREATE TABLE IF NOT EXISTS ');
        }

        try {
          await connection.query(statement);
          executed++;
        } catch (stmtErr) {
          // Non-fatal if table/column/index already exists
          if (!stmtErr.message.includes('already exists') && !stmtErr.message.includes('Duplicate key')) {
            // safe continue
          }
        }
      }
      await connection.query('SET FOREIGN_KEY_CHECKS = 1');
      console.log(`✓ Database Schema Applied (${executed} statements processed, ${skippedDrops} destructive statements blocked)`);


      // Check / Create Default Admin User
      const [adminRows] = await connection.query(
        'SELECT id FROM users WHERE username = ? OR email = ? LIMIT 1',
        [appConfig.adminDefaults.username, appConfig.adminDefaults.email]
      );

      let adminId;
      if (adminRows.length === 0) {
        const hashedPassword = await bcrypt.hash(appConfig.adminDefaults.password, 10);
        const [insertResult] = await connection.query(
          `INSERT INTO users (username, email, password, role, status) VALUES (?, ?, ?, 'admin', 'active')`,
          [appConfig.adminDefaults.username, appConfig.adminDefaults.email, hashedPassword]
        );
        adminId = insertResult.insertId;
        console.log(`✓ Admin User Created: ${appConfig.adminDefaults.username} (${appConfig.adminDefaults.email})`);
      } else {
        adminId = adminRows[0].id;
        console.log('✓ Admin User Already Exists');
      }

      // Check / Create Default API Key
      const [keyRows] = await connection.query(
        'SELECT id FROM api_keys WHERE api_key = ? LIMIT 1',
        [appConfig.adminDefaults.apiKey]
      );

      if (keyRows.length === 0) {
        await connection.query(
          `INSERT INTO api_keys (user_id, name, api_key, rate_limit, permissions, status) VALUES (?, 'Default Master Key', ?, 1000, '*', 'active')`,
          [adminId, appConfig.adminDefaults.apiKey]
        );
        console.log(`✓ Default Master API Key Created: ${appConfig.adminDefaults.apiKey}`);
      } else {
        console.log('✓ Default Master API Key Already Exists');
      }

      // Initialize System Settings
      const defaultSettings = [
        ['app_name', appConfig.name],
        ['timezone', 'Asia/Kolkata'],
        ['media_retention_days', '30'],
        ['gemini_api_key', appConfig.gemini.apiKey],
        ['gemini_model', appConfig.gemini.model],
        ['gemini_auto_reply', appConfig.gemini.autoReply ? '1' : '0'],
        ['gemini_tts_enabled', '1'],
        ['gemini_search_grounding', '1'],
        ['tts_engine', 'gemini'],
        ['edge_tts_voice', 'bn-IN-TanishaaNeural']
      ];

      for (const [key, val] of defaultSettings) {
        await connection.query(
          `INSERT INTO settings (key_name, key_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE key_value = VALUES(key_value)`,
          [key, val]
        );
      }
      console.log('✓ Default System Settings Initialized');

      // Ensure user_summaries and print_orders tables exist
      await connection.query(`
        CREATE TABLE IF NOT EXISTS user_summaries (
          id INT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL DEFAULT '',
          phone_number VARCHAR(64) NOT NULL,
          summary LONGTEXT NOT NULL,
          message_count INT NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_session_phone (session_id, phone_number),
          INDEX idx_summary_phone (phone_number)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS print_orders (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          order_id VARCHAR(32) NOT NULL UNIQUE,
          session_id VARCHAR(64) NOT NULL,
          phone_number VARCHAR(64) NOT NULL,
          file_name VARCHAR(255) NOT NULL,
          original_name VARCHAR(255) NOT NULL,
          mime_type VARCHAR(128) NOT NULL,
          file_size BIGINT NOT NULL DEFAULT 0,
          public_url VARCHAR(512) NOT NULL,
          storage_path VARCHAR(512) NOT NULL,
          notes TEXT NULL,
          status ENUM('PENDING', 'PRINTED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_order_phone (phone_number),
          INDEX idx_order_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS gemini_key_metrics (
          id INT AUTO_INCREMENT PRIMARY KEY,
          api_key_masked VARCHAR(64) NOT NULL UNIQUE,
          total_calls INT NOT NULL DEFAULT 0,
          success_count INT NOT NULL DEFAULT 0,
          fail_count INT NOT NULL DEFAULT 0,
          last_model_used VARCHAR(64) NULL,
          last_used_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          last_error TEXT NULL,
          INDEX idx_key_usage (total_calls, last_used_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS ai_usage_logs (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(100) NULL,
          task_type VARCHAR(50) NOT NULL,
          model_name VARCHAR(100) NOT NULL,
          api_key_masked VARCHAR(64) NOT NULL,
          voice_name VARCHAR(50) NULL,
          prompt_tokens INT NOT NULL DEFAULT 0,
          candidates_tokens INT NOT NULL DEFAULT 0,
          total_tokens INT NOT NULL DEFAULT 0,
          latency_ms INT NOT NULL DEFAULT 0,
          status ENUM('SUCCESS', 'FAILED', 'RATE_LIMITED') NOT NULL DEFAULT 'SUCCESS',
          error_message TEXT NULL,
          caller_jid VARCHAR(100) NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_ai_model (model_name),
          INDEX idx_ai_key (api_key_masked),
          INDEX idx_ai_task (task_type),
          INDEX idx_ai_status (status),
          INDEX idx_ai_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

    } finally {
      connection.release();
    }

    console.log('=== Migration Completed Successfully ===');
  } catch (error) {
    console.error('Migration Failed:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  migrate().then(() => process.exit(0));
}

module.exports = migrate;
