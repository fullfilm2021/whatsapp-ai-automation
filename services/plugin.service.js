/**
 * Extensible Plugin & Hook Event Service
 * Allows adding event listeners for beforeSend, onMessageReceived, and onConnectionChange
 */

const logger = require('../utils/logger');

class PluginService {
  constructor() {
    /** @type {Map<string, Array<Function>>} */
    this.hooks = new Map([
      ['beforeSend', []],
      ['onMessageReceived', []],
      ['onConnectionChange', []]
    ]);
  }

  /**
   * Register a custom hook listener
   * @param {string} hookName - 'beforeSend' | 'onMessageReceived' | 'onConnectionChange'
   * @param {Function} callback 
   */
  registerHook(hookName, callback) {
    if (!this.hooks.has(hookName)) {
      this.hooks.set(hookName, []);
    }
    this.hooks.get(hookName).push(callback);
    logger.info(`[Plugin Service] Registered hook: ${hookName}`);
  }

  /**
   * Trigger registered hooks asynchronously
   * @param {string} hookName 
   * @param {Object} data 
   */
  async triggerHook(hookName, data) {
    const callbacks = this.hooks.get(hookName) || [];
    for (const fn of callbacks) {
      try {
        await fn(data);
      } catch (err) {
        logger.error(`[Plugin Hook Error] ${hookName}: ${err.message}`);
      }
    }
  }
}

module.exports = new PluginService();
