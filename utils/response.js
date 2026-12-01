/**
 * Standardized API Response Helper
 */

class ApiResponse {
  /**
   * Send Success Response
   * @param {Object} res - Express Response
   * @param {any} data - Response Payload
   * @param {string} message - User-friendly message
   * @param {number} statusCode - HTTP Status Code
   */
  static success(res, data = null, message = 'Success', statusCode = 200) {
    return res.status(statusCode).json({
      status: true,
      success: true,
      message,
      data,
      timestamp: new Date().toISOString()
    });
  }

  /**
   * Send Error Response
   * @param {Object} res - Express Response
   * @param {string} message - Error description
   * @param {number} statusCode - HTTP Status Code
   * @param {any} errors - Additional error context
   */
  static error(res, message = 'An error occurred', statusCode = 500, errors = null) {
    const response = {
      status: false,
      success: false,
      message,
      timestamp: new Date().toISOString()
    };

    if (errors) {
      response.errors = errors;
    }

    return res.status(statusCode).json(response);
  }

  /**
   * Send Paginated Response
   */
  static paginate(res, items = [], total = 0, page = 1, limit = 10, message = 'Success') {
    return res.status(200).json({
      status: true,
      message,
      data: items,
      meta: {
        total,
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        totalPages: Math.ceil(total / limit) || 1
      },
      timestamp: new Date().toISOString()
    });
  }
}

module.exports = ApiResponse;
