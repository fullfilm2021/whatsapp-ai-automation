/**
 * Global Error Handler Middleware
 */

const logger = require('../utils/logger');
const ApiResponse = require('../utils/response');

/**
 * 404 Not Found Middleware
 */
function notFoundHandler(req, res, next) {
  return ApiResponse.error(res, `Endpoint not found: ${req.method} ${req.originalUrl}`, 404);
}

/**
 * Central Error Handling Middleware
 */
function globalErrorHandler(err, req, res, next) {
  logger.error({
    message: err.message,
    stack: err.stack,
    url: req.originalUrl,
    method: req.method,
    ip: req.ip
  });

  // Handle Multer Upload Errors
  if (err.code === 'LIMIT_FILE_SIZE') {
    return ApiResponse.error(res, 'File size exceeds allowed upload limit.', 400);
  }

  // Handle Syntax / JSON parse errors
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return ApiResponse.error(res, 'Malformed JSON payload provided in request body.', 400);
  }

  const statusCode = err.statusCode || err.status || 500;
  const message = process.env.APP_ENV === 'production' && statusCode === 500 
    ? 'Internal Server Error. Please contact system administrator.' 
    : err.message;

  return ApiResponse.error(res, message, statusCode, process.env.APP_ENV === 'development' ? err.stack : null);
}

module.exports = {
  notFoundHandler,
  globalErrorHandler
};
