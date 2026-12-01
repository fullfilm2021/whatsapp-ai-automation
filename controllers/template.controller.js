/**
 * Message Template & Variables Controller
 */

const { query } = require('../config/database');
const ApiResponse = require('../utils/response');

class TemplateController {
  /**
   * List Message Templates
   */
  async listTemplates(req, res) {
    try {
      const templates = await query(
        'SELECT * FROM message_templates WHERE user_id = ? ORDER BY id DESC',
        [req.user.id]
      );
      return ApiResponse.success(res, templates, 'Templates retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch templates', 500, err.message);
    }
  }

  /**
   * Create Message Template
   */
  async createTemplate(req, res) {
    try {
      const { name, content, variables } = req.body;
      if (!name || !content) {
        return ApiResponse.error(res, 'Template name and content are required.', 400);
      }

      const result = await query(
        'INSERT INTO message_templates (user_id, name, content, variables) VALUES (?, ?, ?, ?)',
        [req.user.id, name, content, variables ? JSON.stringify(variables) : null]
      );

      return ApiResponse.success(res, { id: result.insertId, name, content }, 'Template created.', 201);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to create template', 500, err.message);
    }
  }

  /**
   * Delete Message Template
   */
  async deleteTemplate(req, res) {
    try {
      const { id } = req.params;
      await query('DELETE FROM message_templates WHERE id = ? AND user_id = ?', [id, req.user.id]);
      return ApiResponse.success(res, null, 'Template deleted.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete template', 500, err.message);
    }
  }
}

module.exports = new TemplateController();
