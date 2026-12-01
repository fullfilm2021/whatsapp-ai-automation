/**
 * Rate Limiter Middleware Engine
 */

const rateLimit = require('express-rate-limit');
const ApiResponse = require('../utils/response');

/**
 * Global IP Rate Limiter
 */
const globalRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  handler: (req, res) => {
    return ApiResponse.error(res, 'Too many requests from this IP. Please try again later.', 429);
  }
});

/**
 * Auth Endpoints Limiter (Prevent Brute Force)
 */
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  handler: (req, res) => {
    return ApiResponse.error(res, 'Too many authentication attempts. Please try again in 15 minutes.', 429);
  }
});

/**
 * Dynamic API Key Rate Limiter
 * Throttles requests based on each API key's configured rate limit
 */
const apiKeyRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: (req) => req.apiKey?.rate_limit || 200,
  validate: { xForwardedForHeader: false },
  keyGenerator: (req) => req.apiKey?.api_key || req.ip,
  handler: (req, res) => {
    const maxRequests = req.apiKey?.rate_limit || 200;
    return ApiResponse.error(res, `API Key Rate Limit Exceeded (${maxRequests} req/min).`, 429);
  }
});

function createApiKeyRateLimiter() {
  return apiKeyRateLimiter;
}

module.exports = {
  globalRateLimiter,
  authRateLimiter,
  apiKeyRateLimiter,
  createApiKeyRateLimiter
};
