/**
 * Auth Controller - Login, JWT Refresh, Profile & Passwords
 */

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../config/database');
const appConfig = require('../config/app');
const ApiResponse = require('../utils/response');

class AuthController {
  /**
   * Admin / User Login
   */
  async login(req, res) {
    try {
      const { username, password } = req.body;
      if (!username || !password) {
        return ApiResponse.error(res, 'Username and password are required.', 400);
      }

      const users = await query('SELECT * FROM users WHERE username = ? OR email = ? LIMIT 1', [username, username]);
      if (users.length === 0) {
        return ApiResponse.error(res, 'Invalid username or password.', 401);
      }

      const user = users[0];
      if (user.status !== 'active') {
        return ApiResponse.error(res, 'Account is inactive or suspended.', 403);
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return ApiResponse.error(res, 'Invalid username or password.', 401);
      }

      const accessToken = jwt.sign(
        { id: user.id, username: user.username, role: user.role },
        appConfig.jwt.secret,
        { expiresIn: appConfig.jwt.expiresIn }
      );

      const refreshToken = jwt.sign(
        { id: user.id },
        appConfig.jwt.refreshSecret,
        { expiresIn: appConfig.jwt.refreshExpiresIn }
      );

      return ApiResponse.success(res, {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          country: user.country || 'IN',
          currency: user.currency || 'INR',
          phone_number: user.phone_number || null,
          subscription_plan: user.subscription_plan || 'trial',
          trial_ends_at: user.trial_ends_at || null,
          subscription_ends_at: user.subscription_ends_at || null,
          gemini_api_key: user.gemini_api_key || null
        },
        token: accessToken,
        refreshToken
      }, 'Login successful.');
    } catch (error) {
      return ApiResponse.error(res, 'Login failed', 500, error.message);
    }
  }

  /**
   * Public User Registration
   */
  async register(req, res) {
    try {
      const { username, email, password, geminiApiKey, country, phoneNumber } = req.body;
      if (!username || !email || !password) {
        return ApiResponse.error(res, 'Username, email, and password are required.', 400);
      }

      const cleanUsername = String(username).trim().toLowerCase();
      const cleanEmail = String(email).trim().toLowerCase();

      if (cleanUsername.length < 3 || cleanUsername.length > 32) {
        return ApiResponse.error(res, 'Username must be between 3 and 32 characters.', 400);
      }

      if (!/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)) {
        return ApiResponse.error(res, 'Username may only contain letters, numbers, dots, and underscores.', 400);
      }

      if (password.length < 6) {
        return ApiResponse.error(res, 'Password must be at least 6 characters.', 400);
      }

      // Check existing username or email
      const existing = await query('SELECT id, username, email FROM users WHERE username = ? OR email = ? LIMIT 1', [cleanUsername, cleanEmail]);
      if (existing.length > 0) {
        if (existing[0].username.toLowerCase() === cleanUsername) {
          return ApiResponse.error(res, 'Username is already taken. Please choose another.', 400);
        }
        return ApiResponse.error(res, 'Email is already registered. Please login.', 400);
      }

      const { normalizePhoneNumber } = require('../utils/helpers');
      const userCountry = (country && String(country).toUpperCase() === 'BD') ? 'BD' : 'IN';
      const userCurrency = userCountry === 'BD' ? 'BDT' : 'INR';
      const cleanPhone = phoneNumber ? normalizePhoneNumber(phoneNumber) : null;
      const trialEndsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(password, salt);
      const cleanKey = geminiApiKey && String(geminiApiKey).trim().length > 10 ? String(geminiApiKey).trim() : null;

      let insertResult;
      try {
        insertResult = await query(
          'INSERT INTO users (username, email, password, role, country, phone_number, subscription_plan, trial_ends_at, currency, gemini_api_key, status) VALUES (?, ?, ?, "user", ?, ?, "trial", ?, ?, ?, "active")',
          [cleanUsername, cleanEmail, hashedPassword, userCountry, cleanPhone, trialEndsAt, userCurrency, cleanKey]
        );
      } catch (dbColErr) {
        insertResult = await query(
          'INSERT INTO users (username, email, password, role, gemini_api_key, status) VALUES (?, ?, ?, "user", ?, "active")',
          [cleanUsername, cleanEmail, hashedPassword, cleanKey]
        );
      }

      const userId = insertResult.insertId;

      const accessToken = jwt.sign(
        { id: userId, username: cleanUsername, role: 'user', country: userCountry },
        appConfig.jwt.secret,
        { expiresIn: appConfig.jwt.expiresIn }
      );

      const refreshToken = jwt.sign(
        { id: userId },
        appConfig.jwt.refreshSecret,
        { expiresIn: appConfig.jwt.refreshExpiresIn }
      );

      return ApiResponse.success(res, {
        user: {
          id: userId,
          username: cleanUsername,
          email: cleanEmail,
          role: 'user',
          country: userCountry,
          currency: userCurrency,
          subscription_plan: 'trial',
          trial_ends_at: trialEndsAt,
          phone_number: cleanPhone,
          gemini_api_key: cleanKey
        },
        token: accessToken,
        refreshToken
      }, 'Registration successful! Your 7-day free trial has been activated.');
    } catch (error) {
      return ApiResponse.error(res, 'Registration failed', 500, error.message);
    }
  }

  /**
   * Refresh JWT Token
   */
  async refreshToken(req, res) {
    try {
      const { refreshToken } = req.body;
      if (!refreshToken) {
        return ApiResponse.error(res, 'Refresh token required.', 400);
      }

      const decoded = jwt.verify(refreshToken, appConfig.jwt.refreshSecret);
      const users = await query('SELECT id, username, role, status FROM users WHERE id = ? LIMIT 1', [decoded.id]);

      if (users.length === 0 || users[0].status !== 'active') {
        return ApiResponse.error(res, 'Invalid refresh token or user inactive.', 401);
      }

      const user = users[0];
      const newAccessToken = jwt.sign(
        { id: user.id, username: user.username, role: user.role },
        appConfig.jwt.secret,
        { expiresIn: appConfig.jwt.expiresIn }
      );

      const newRefreshToken = jwt.sign(
        { id: user.id },
        appConfig.jwt.refreshSecret,
        { expiresIn: appConfig.jwt.refreshExpiresIn }
      );

      return ApiResponse.success(res, { token: newAccessToken, refreshToken: newRefreshToken }, 'Token refreshed.');
    } catch (error) {
      return ApiResponse.error(res, 'Invalid or expired refresh token.', 401);
    }
  }

  /**
   * Get Current Authenticated User Profile
   */
  async getProfile(req, res) {
    try {
      let users;
      try {
        users = await query('SELECT id, username, email, role, country, phone_number, subscription_plan, trial_ends_at, subscription_ends_at, currency, gemini_api_key, status, created_at FROM users WHERE id = ? LIMIT 1', [req.user.id]);
      } catch (colErr) {
        users = await query('SELECT id, username, email, role, gemini_api_key, status, created_at FROM users WHERE id = ? LIMIT 1', [req.user.id]);
      }
      if (users.length === 0) return ApiResponse.error(res, 'User not found', 404);
      return ApiResponse.success(res, users[0], 'Profile retrieved.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to retrieve profile', 500, error.message);
    }
  }

  /**
   * Update Personal Gemini API Key
   */
  async updateAiKey(req, res) {
    try {
      const { geminiApiKey } = req.body;
      const cleanKey = geminiApiKey ? String(geminiApiKey).trim() : null;

      await query('UPDATE users SET gemini_api_key = ? WHERE id = ?', [cleanKey, req.user.id]);

      return ApiResponse.success(res, { gemini_api_key: cleanKey }, 'Gemini AI API Key updated successfully.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to update Gemini API Key', 500, error.message);
    }
  }

  /**
   * Update Own Profile (Phone, Country, Gemini API Key)
   */
  async updateProfile(req, res) {
    try {
      const { phoneNumber, country, geminiApiKey } = req.body;
      const { normalizePhoneNumber } = require('../utils/helpers');
      const userCountry = (country && String(country).toUpperCase() === 'BD') ? 'BD' : 'IN';
      const userCurrency = userCountry === 'BD' ? 'BDT' : 'INR';
      const cleanPhone = phoneNumber ? normalizePhoneNumber(phoneNumber) : null;
      const cleanKey = geminiApiKey !== undefined
        ? (geminiApiKey && String(geminiApiKey).trim().length > 5 ? String(geminiApiKey).trim() : null)
        : undefined;

      if (cleanKey !== undefined) {
        await query(
          'UPDATE users SET phone_number = ?, country = ?, currency = ?, gemini_api_key = ? WHERE id = ?',
          [cleanPhone, userCountry, userCurrency, cleanKey, req.user.id]
        );
      } else {
        await query(
          'UPDATE users SET phone_number = ?, country = ?, currency = ? WHERE id = ?',
          [cleanPhone, userCountry, userCurrency, req.user.id]
        );
      }

      const [updated] = await query(
        'SELECT id, username, email, role, country, phone_number, subscription_plan, trial_ends_at, subscription_ends_at, currency, gemini_api_key, status, created_at FROM users WHERE id = ? LIMIT 1',
        [req.user.id]
      );
      return ApiResponse.success(res, updated, 'Profile updated successfully.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to update profile', 500, error.message);
    }
  }

  /**
   * Change Own Password
   */
  async changePassword(req, res) {
    try {
      const { currentPassword, newPassword } = req.body;
      if (!currentPassword || !newPassword) {
        return ApiResponse.error(res, 'Current password and new password are required.', 400);
      }
      if (String(newPassword).length < 6) {
        return ApiResponse.error(res, 'New password must be at least 6 characters.', 400);
      }

      const [user] = await query('SELECT id, password FROM users WHERE id = ? LIMIT 1', [req.user.id]);
      if (!user) return ApiResponse.error(res, 'User not found.', 404);

      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return ApiResponse.error(res, 'Current password is incorrect.', 400);
      }

      const salt = await bcrypt.genSalt(10);
      const hashed = await bcrypt.hash(newPassword, salt);
      await query('UPDATE users SET password = ? WHERE id = ?', [hashed, req.user.id]);

      return ApiResponse.success(res, null, 'Password changed successfully.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to change password', 500, error.message);
    }
  }
}

module.exports = new AuthController();
