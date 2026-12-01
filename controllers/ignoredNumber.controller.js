/**
 * Ignored Numbers Controller
 * Handles REST API endpoints for managing blocked numbers
 */

const ignoredNumberService = require('../services/ignoredNumber.service');
const ApiResponse = require('../utils/response');

class IgnoredNumberController {
  /**
   * POST /api/ignore-number
   * Body: { "phone_number": "919876543210", "note": "Do not reply" }
   */
  async addNumber(req, res) {
    try {
      const phoneNumber = req.body.phone_number || req.body.phoneNumber;
      const note = req.body.note || '';
      const userId = req.user?.id || 1;

      if (!phoneNumber) {
        return ApiResponse.error(res, 'phone_number is required.', 400);
      }

      const record = await ignoredNumberService.addIgnoredNumber(phoneNumber, note, userId);
      return ApiResponse.success(res, record, 'Phone number added to ignore list successfully.', 201);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to add ignored number', 500, err.message);
    }
  }

  /**
   * DELETE /api/ignore-number/:phone_number
   */
  async deleteNumber(req, res) {
    try {
      const phoneNumber = req.params.phone_number || req.params.phoneNumber;
      const userId = req.user?.id || 1;

      if (!phoneNumber) {
        return ApiResponse.error(res, 'phone_number parameter is required.', 400);
      }

      const result = await ignoredNumberService.removeIgnoredNumber(phoneNumber, userId);
      return ApiResponse.success(res, result, 'Phone number removed from ignore list successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to remove ignored number', 500, err.message);
    }
  }

  /**
   * GET /api/ignore-number
   */
  async getNumbers(req, res) {
    try {
      const search = req.query.search || '';
      const userId = req.user?.id || 1;
      const result = await ignoredNumberService.getIgnoredNumbers(search, userId);

      return res.status(200).json({
        status: true,
        message: 'Ignored numbers retrieved successfully.',
        data: result.numbers,
        total: result.total,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch ignored numbers', 500, err.message);
    }
  }
}

module.exports = new IgnoredNumberController();
