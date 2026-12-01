/**
 * Authentication Middleware Layer (JWT & 15-Char Alphanumeric API Key)
 */

const jwt = require('jsonwebtoken');
const appConfig = require('../config/app');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');

const { checkUserSubscriptionAndStatus } = require('../utils/helpers');

/**
 * Authenticate JWT Bearer Token (Dashboard & Admin APIs)
 */
async function authenticateJwt(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    let token = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.query && req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return ApiResponse.error(res, 'Unauthorized. Missing or invalid Authorization header.', 401);
    }

    const decoded = jwt.verify(token, appConfig.jwt.secret);

    const users = await query(
      'SELECT id, username, email, role, status, subscription_plan, trial_ends_at, subscription_ends_at FROM users WHERE id = ? LIMIT 1',
      [decoded.id]
    );
    if (users.length === 0) {
      return ApiResponse.error(res, 'Unauthorized. User account not found.', 401);
    }

    const user = users[0];
    const check = checkUserSubscriptionAndStatus(user);

    // If account is suspended/banned/inactive, deny immediately
    if (check.isSuspended) {
      return ApiResponse.error(res, 'Your account has been suspended or banned. Please contact administrator.', 401, {
        isSuspended: true,
        reason: check.reason
      });
    }

    req.user = user;
    req.user.isExpired = check.isExpired;
    req.user.subscriptionCheck = check;

    // If regular user's subscription has expired, block action requests (POST, PUT, PATCH, DELETE)
    // allowing GET views/dashboard so user can view expiration alert and renew
    if (check.isExpired && req.method !== 'GET') {
      const allowedPrefixes = [
        '/api/auth', '/api/v1/auth',
        '/api/users/profile', '/api/v1/users/profile',
        '/api/payment', '/api/v1/payment'
      ];
      const isAllowed = allowedPrefixes.some(p => req.originalUrl.startsWith(p));
      if (!isAllowed) {
        return ApiResponse.error(res, 'Your subscription plan or trial has expired. Please renew your plan to perform this action.', 403, {
          isExpired: true,
          reason: check.reason
        });
      }
    }

    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return ApiResponse.error(res, 'Unauthorized. Token has expired.', 401);
    }
    return ApiResponse.error(res, 'Unauthorized. Invalid JWT token.', 401);
  }
}

/**
 * Authenticate API Key Header or Query Param (REST Endpoints)
 * Validates 15-char alphanumeric key e.g. AB8X91QW7K2M4ZT
 */
async function authenticateApiKey(req, res, next) {
  try {
    const apiKey = req.headers['x-api-key'] || req.query.apiKey || req.body?.apiKey;

    if (!apiKey) {
      // Fallback check if valid JWT bearer or query token is provided
      if (req.headers.authorization || (req.query && req.query.token)) {
        return authenticateJwt(req, res, next);
      }
      return ApiResponse.error(res, 'Forbidden. Missing API Key (x-api-key header or apiKey param required).', 403);
    }

    const keys = await query(
      `SELECT k.id, k.user_id, k.name, k.api_key, k.rate_limit, k.status, 
              u.username, u.role, u.status as user_status, u.subscription_plan,
              u.trial_ends_at, u.subscription_ends_at
       FROM api_keys k 
       JOIN users u ON k.user_id = u.id 
       WHERE k.api_key = ? LIMIT 1`,
      [apiKey]
    );

    if (keys.length === 0 || keys[0].status !== 'active') {
      return ApiResponse.error(res, 'Forbidden. Invalid or revoked API Key.', 403);
    }

    const keyRecord = keys[0];
    const check = checkUserSubscriptionAndStatus({
      role: keyRecord.role,
      status: keyRecord.user_status,
      subscription_plan: keyRecord.subscription_plan,
      subscription_ends_at: keyRecord.subscription_ends_at,
      trial_ends_at: keyRecord.trial_ends_at
    });

    if (!check.isValid) {
      return ApiResponse.error(res, `Forbidden. ${check.reason}.`, 403, {
        isSuspended: check.isSuspended,
        isExpired: check.isExpired
      });
    }

    // Update last used timestamp asynchronously
    query('UPDATE api_keys SET last_used_at = NOW() WHERE id = ?', [keyRecord.id]).catch(() => {});

    req.apiKey = keyRecord;
    req.user = {
      id: keyRecord.user_id,
      username: keyRecord.username,
      role: keyRecord.role
    };

    next();
  } catch (error) {
    return ApiResponse.error(res, 'Authentication Error', 500, error.message);
  }
}

/**
 * Require Admin Role Guard
 */
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return ApiResponse.error(res, 'Forbidden. Admin privileges required.', 403);
  }
  next();
}

module.exports = {
  authenticateJwt,
  authenticateApiKey,
  requireAdmin
};
