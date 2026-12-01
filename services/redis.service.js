/**
 * High-Performance Redis Service
 * In-Memory Data Store, Fast Key-Value Cache & Message Broker
 */

const Redis = require('ioredis');
const appConfig = require('../config/app');
const logger = require('../utils/logger');

class RedisService {
  constructor() {
    this.client = null;
    this.isConnected = false;
    this.init();
  }

  init() {
    if (!appConfig.redis || !appConfig.redis.enabled) {
      logger.info('[Redis] Disabled by configuration.');
      return;
    }

    try {
      this.client = new Redis({
        host: appConfig.redis.host || '127.0.0.1',
        port: appConfig.redis.port || 6379,
        password: appConfig.redis.password || undefined,
        db: appConfig.redis.db || 0,
        lazyConnect: true,
        connectTimeout: 5000,
        maxRetriesPerRequest: 1,
        retryStrategy: (times) => {
          if (times > 5) {
            logger.warn('[Redis] Max connection retries reached. Operating in memory fallback mode.');
            return null;
          }
          return Math.min(times * 1000, 3000);
        }
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        logger.info(`✓ [Redis Connected] In-memory cache & fast broker online at ${appConfig.redis.host}:${appConfig.redis.port}`);
      });

      this.client.on('error', (err) => {
        this.isConnected = false;
        logger.warn(`[Redis Notice] Connection issue (${err.message}). Using local fallback.`);
      });

      this.client.on('close', () => {
        this.isConnected = false;
      });

      // Connect asynchronously
      this.client.connect().catch((err) => {
        this.isConnected = false;
        logger.warn(`[Redis Init Notice] Could not connect to Redis: ${err.message}. Safe fallback active.`);
      });
    } catch (err) {
      this.isConnected = false;
      logger.warn(`[Redis Error]: ${err.message}`);
    }
  }

  /**
   * Get value from Redis cache
   * @param {string} key 
   * @returns {Promise<any|null>}
   */
  async get(key) {
    if (!this.isConnected || !this.client) return null;
    try {
      const data = await this.client.get(key);
      if (!data) return null;
      try {
        return JSON.parse(data);
      } catch (e) {
        return data;
      }
    } catch (err) {
      return null;
    }
  }

  /**
   * Set value in Redis with optional TTL in seconds
   * @param {string} key 
   * @param {any} value 
   * @param {number} ttlSeconds 
   */
  async set(key, value, ttlSeconds = 1800) {
    if (!this.isConnected || !this.client) return false;
    try {
      const valStr = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (ttlSeconds && ttlSeconds > 0) {
        await this.client.set(key, valStr, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, valStr);
      }
      return true;
    } catch (err) {
      return false;
    }
  }

  /**
   * Delete a key from Redis
   * @param {string} key 
   */
  async del(key) {
    if (!this.isConnected || !this.client) return false;
    try {
      await this.client.del(key);
      return true;
    } catch (err) {
      return false;
    }
  }

  /**
   * Check if Redis is actively online
   */
  isAvailable() {
    return this.isConnected && Boolean(this.client);
  }
}

module.exports = new RedisService();
