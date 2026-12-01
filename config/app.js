/**
 * Main Application Central Configuration
 */

const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

const isProduction = (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production');
if (isProduction) {
  const missingSecrets = ['APP_SECRET', 'JWT_SECRET', 'JWT_REFRESH_SECRET'].filter(
    key => !process.env[key] || !String(process.env[key]).trim()
  );
  if (missingSecrets.length > 0) {
    throw new Error(`[FATAL] Missing required production secrets in .env: ${missingSecrets.join(', ')}`);
  }
}

module.exports = {
  name: process.env.APP_NAME || 'WhatsApp REST API Platform',
  env: process.env.APP_ENV || 'production',
  port: parseInt(process.env.APP_PORT || '3000', 10),
  url: process.env.APP_URL || 'http://localhost:3000',
  secret: process.env.APP_SECRET || 'dev-only-app-secret-change-me',

  jwt: {
    secret: process.env.JWT_SECRET || 'dev-only-jwt-secret-change-me',
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-only-jwt-refresh-secret-change-me',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d'
  },

  paths: {
    root: path.resolve(__dirname, '..'),
    sessions: path.resolve(__dirname, '..', process.env.SESSIONS_DIR || 'storage/sessions'),
    uploads: path.resolve(__dirname, '..', process.env.UPLOADS_DIR || 'uploads'),
    knowledgeBaseUploads: path.resolve(__dirname, '..', process.env.UPLOADS_DIR || 'uploads', 'knowledge_base'),
    logs: path.resolve(__dirname, '..', process.env.LOGS_DIR || 'logs'),
    public: path.resolve(__dirname, '..', 'public'),
    views: path.resolve(__dirname, '..', 'views')
  },

  maxUploadSizeMb: parseInt(process.env.MAX_UPLOAD_SIZE_MB || '50', 10),

  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-flash-latest',
    autoReply: process.env.GEMINI_AUTO_REPLY_ENABLED === 'true'
  },

  huggingface: {
    apiKey: process.env.HUGGINGFACE_API_KEY || '',
    model: process.env.HF_IMAGE_MODEL || 'black-forest-labs/FLUX.1-schnell'
  },

  cloudflare: {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID || '',
    apiToken: process.env.CLOUDFLARE_API_TOKEN || '',
    imageModel: process.env.CLOUDFLARE_IMAGE_MODEL || '@cf/black-forest-labs/flux-1-schnell'
  },

  baileys: {
    qrExpirySeconds: parseInt(process.env.QR_EXPIRY_SECONDS || '60', 10),
    pairingCodeExpirySeconds: parseInt(process.env.PAIRING_CODE_EXPIRY_SECONDS || '120', 10),
    minMessageDelayMs: parseInt(process.env.MIN_MESSAGE_DELAY_MS || '8000', 10),
    maxMessageDelayMs: parseInt(process.env.MAX_MESSAGE_DELAY_MS || '18000', 10)
  },

  queue: {
    concurrency: parseInt(process.env.QUEUE_CONCURRENCY || '5', 10),
    pollIntervalMs: parseInt(process.env.QUEUE_POLL_INTERVAL_MS || '3000', 10),
    maxAttempts: parseInt(process.env.MAX_RETRY_ATTEMPTS || '3', 10)
  },

  redis: {
    enabled: process.env.REDIS_ENABLED === 'true',
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || '',
    db: parseInt(process.env.REDIS_DB || '0', 10)
  },

  adminDefaults: {
    username: process.env.ADMIN_USERNAME || 'admin',
    email: process.env.ADMIN_EMAIL || 'admin@example.com',
    password: process.env.ADMIN_PASSWORD || 'ChangeMeOnFirstLogin123!',
    apiKey: process.env.ADMIN_API_KEY || 'AB8X91QW7K2M4ZT'
  }
};
