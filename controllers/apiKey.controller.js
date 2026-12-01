/**
 * API Key Controller - 15-Character Unique Alphanumeric Key Manager
 */

const { query } = require('../config/database');
const { generateApiKey } = require('../utils/helpers');
const ApiResponse = require('../utils/response');

class ApiKeyController {
  /**
   * List all API Keys for current user
   */
  async listKeys(req, res) {
    try {
      const keys = await query(
        'SELECT id, name, api_key, rate_limit, status, last_used_at, created_at FROM api_keys WHERE user_id = ? ORDER BY id DESC',
        [req.user.id]
      );
      return ApiResponse.success(res, keys, 'API Keys retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch API keys', 500, err.message);
    }
  }

  /**
   * Create a new 15-character Alphanumeric API Key (e.g. AB8X91QW7K2M4ZT)
   */
  async createKey(req, res) {
    try {
      const { name, rateLimit = 100 } = req.body;
      if (!name) {
        return ApiResponse.error(res, 'Key name is required.', 400);
      }

      const apiKey = generateApiKey();

      const result = await query(
        'INSERT INTO api_keys (user_id, name, api_key, rate_limit, permissions, status) VALUES (?, ?, ?, ?, "*", "active")',
        [req.user.id, name, apiKey, rateLimit]
      );

      return ApiResponse.success(res, {
        id: result.insertId,
        name,
        apiKey,
        rateLimit,
        status: 'active'
      }, 'API Key created successfully.', 201);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to create API key', 500, err.message);
    }
  }

  /**
   * Revoke API Key
   */
  async revokeKey(req, res) {
    try {
      const { id } = req.params;
      await query('UPDATE api_keys SET status = "revoked" WHERE id = ? AND user_id = ?', [id, req.user.id]);
      return ApiResponse.success(res, null, 'API Key revoked.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to revoke API key', 500, err.message);
    }
  }

  /**
   * Delete API Key
   */
  async deleteKey(req, res) {
    try {
      const { id } = req.params;
      await query('DELETE FROM api_keys WHERE id = ? AND user_id = ?', [id, req.user.id]);
      return ApiResponse.success(res, null, 'API Key deleted.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete API key', 500, err.message);
    }
  }
}

module.exports = new ApiKeyController();
