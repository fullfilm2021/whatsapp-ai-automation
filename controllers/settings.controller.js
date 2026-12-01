const fs = require('fs');
const path = require('path');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');

/**
 * Automatically sync updated settings to .env file on disk
 * @param {object} settings 
 */
function syncToEnvFile(settings) {
  try {
    const envPath = path.resolve(__dirname, '../.env');
    if (!fs.existsSync(envPath)) return;

    let content = fs.readFileSync(envPath, 'utf8');

    const mapping = {
      gemini_api_key: 'GEMINI_API_KEY',
      gemini_model: 'GEMINI_MODEL',
      gemini_auto_reply: 'GEMINI_AUTO_REPLY_ENABLED',
      gemini_search_grounding: 'GEMINI_SEARCH_GROUNDING_ENABLED',
      gemini_maps_grounding: 'GEMINI_MAPS_GROUNDING_ENABLED',
      pib_scraping_enabled: 'PIB_SCRAPING_ENABLED',
      tts_engine: 'TTS_ENGINE',
      edge_tts_voice: 'EDGE_TTS_VOICE',
      app_name: 'APP_NAME',
      app_port: 'APP_PORT',
      app_url: 'APP_URL',
      media_retention_days: 'MEDIA_RETENTION_DAYS',
      timezone: 'TZ',
      cloudflare_account_id: 'CLOUDFLARE_ACCOUNT_ID',
      cloudflare_api_token: 'CLOUDFLARE_API_TOKEN',
      cloudflare_image_model: 'CLOUDFLARE_IMAGE_MODEL'
    };

    for (const [key, val] of Object.entries(settings)) {
      const envKey = mapping[key] || (key.toUpperCase().startsWith('DB_') || key.toUpperCase().startsWith('JWT_') ? key.toUpperCase() : null);
      if (!envKey) continue;

      let formattedVal = String(val).trim();
      if (key === 'gemini_api_key') {
        const keysArr = formattedVal.split(/[\n,]+/).map(k => k.trim()).filter(Boolean);
        formattedVal = `"${keysArr.join(', ')}"`;
      } else if (key === 'gemini_model') {
        const modelsArr = formattedVal.split(/[\n,]+/).map(m => m.trim()).filter(Boolean);
        formattedVal = `"${modelsArr.join(', ')}"`;
      } else if (formattedVal.includes(' ') || formattedVal.includes('#') || formattedVal.includes('"')) {
        formattedVal = `"${formattedVal.replace(/"/g, '\\"')}"`;
      }

      const regex = new RegExp(`^(${envKey}\\s*=).*$`, 'm');
      if (regex.test(content)) {
        content = content.replace(regex, `$1${formattedVal}`);
      } else {
        content += `\n${envKey}=${formattedVal}`;
      }
    }

    fs.writeFileSync(envPath, content, 'utf8');
  } catch (err) {
    console.error('[Settings .env Sync Error]:', err.message);
  }
}

class SettingsController {
  /**
   * Get All Settings
   */
  async getSettings(req, res) {
    try {
      const rows = await query('SELECT key_name, key_value FROM settings');
      const settingsMap = {
        pib_scraping_enabled: process.env.PIB_SCRAPING_ENABLED || 'false'
      };
      rows.forEach(r => { settingsMap[r.key_name] = r.key_value; });
      return ApiResponse.success(res, settingsMap, 'Settings retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch settings', 500, err.message);
    }
  }

  /**
   * Update Settings & Sync to .env
   */
  async updateSettings(req, res) {
    try {
      const settings = req.body; // Key-Value pair object
      if (typeof settings !== 'object') {
        return ApiResponse.error(res, 'Invalid settings format.', 400);
      }

      for (const [key, val] of Object.entries(settings)) {
        await query(
          'INSERT INTO settings (key_name, key_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE key_value = VALUES(key_value)',
          [key, String(val)]
        );
      }

      // Automatically sync to .env file on disk
      syncToEnvFile(settings);

      return ApiResponse.success(res, settings, 'Settings updated and synced to .env successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to update settings', 500, err.message);
    }
  }

  /**
   * Test Gemini AI Integration
   */
  async testGemini(req, res) {
    try {
      const geminiService = require('../services/gemini.service');
      const testPrompt = req.body?.prompt || 'Hello Gemini! Reply in 1 short sentence confirming you are working.';
      const result = await geminiService.generateResponseWithDetails(testPrompt);

      if (!result.success) {
        return ApiResponse.error(res, `Gemini API Error: ${result.error}`, 400);
      }

      return ApiResponse.success(res, { prompt: testPrompt, response: result.reply }, 'Gemini AI is working perfectly!');
    } catch (err) {
      return ApiResponse.error(res, 'Gemini test error: ' + err.message, 500);
    }
  }

  /**
   * Get Gemini Key Metrics
   */
  async getKeyMetrics(req, res) {
    try {
      const geminiService = require('../services/gemini.service');
      const metrics = await geminiService.getKeyMetrics();
      return ApiResponse.success(res, metrics, 'Key metrics retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch key metrics: ' + err.message, 500);
    }
  }

  /**
   * Reset Gemini Key Metrics
   */
  async resetKeyMetrics(req, res) {
    try {
      const geminiService = require('../services/gemini.service');
      await geminiService.resetKeyMetrics();
      return ApiResponse.success(res, null, 'Key metrics reset successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to reset key metrics: ' + err.message, 500);
    }
  }

  /**
   * Test Cloudflare Workers AI FLUX.1 Schnell
   */
  async testCloudflare(req, res) {
    try {
      const imageService = require('../services/image.service');
      const accountId = (req.body?.accountId || '').trim();
      const apiToken = (req.body?.apiToken || '').trim();
      const model = (req.body?.model || '@cf/black-forest-labs/flux-1-schnell').trim();

      const cf = await imageService.getCloudflareConfig();
      const targetAccId = accountId || cf.accountId;
      const targetToken = apiToken || cf.apiToken;
      const targetModel = model || cf.imageModel;

      if (!targetAccId || !targetToken) {
        return ApiResponse.error(res, 'Cloudflare Account ID and API Token are required to test.', 400);
      }

      const t0 = Date.now();
      const result = await imageService._fetchFromCloudflareWorkersAI(
        'A cute baby robot holding a glowing crystal, photorealistic 8k, cinematic lighting',
        targetAccId,
        targetToken,
        targetModel
      );

      const duration = Date.now() - t0;
      return ApiResponse.success(res, {
        durationMs: duration,
        imageBytes: result.buffer?.length || 0,
        model: targetModel
      }, `Cloudflare Workers AI connected successfully! Image generated in ${duration}ms (${result.buffer?.length || 0} bytes).`);
    } catch (err) {
      return ApiResponse.error(res, 'Cloudflare Workers AI test error: ' + err.message, 500);
    }
  }
}

module.exports = new SettingsController();
