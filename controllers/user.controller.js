/**
 * Admin User Management Controller
 * Handles user listings, subscription management (₹299 INR / ৳399 BDT renewals & trials),
 * account status, role changes, and administrative controls.
 */

const bcrypt = require('bcryptjs');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');
const { normalizePhoneNumber, formatDisplayPhone } = require('../utils/helpers');

class UserController {
  /**
   * List all users with statistics, search, and filters (Admin only)
   */
  async listUsers(req, res) {
    try {
      const { search, country, status, plan, page = 1, limit = 50 } = req.query;
      const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
      const parsedPage = Math.max(1, parseInt(page, 10) || 1);
      const offset = (parsedPage - 1) * parsedLimit;

      let whereClauses = [];
      let params = [];

      if (search && String(search).trim()) {
        const s = `%${String(search).trim().toLowerCase()}%`;
        whereClauses.push('(LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR u.phone_number LIKE ?)');
        params.push(s, s, s);
      }

      if (country && ['IN', 'BD', 'OTHER'].includes(String(country).toUpperCase())) {
        whereClauses.push('u.country = ?');
        params.push(String(country).toUpperCase());
      }

      if (status && ['active', 'inactive', 'suspended', 'banned'].includes(String(status).toLowerCase())) {
        whereClauses.push('u.status = ?');
        params.push(String(status).toLowerCase());
      }

      if (plan && ['trial', 'pro', 'free', 'expired'].includes(String(plan).toLowerCase())) {
        whereClauses.push('u.subscription_plan = ?');
        params.push(String(plan).toLowerCase());
      }

      const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

      // Main Users Query
      const usersQuery = `
        SELECT 
          u.id, u.username, u.email, u.role, u.country, u.phone_number,
          u.subscription_plan, u.trial_ends_at, u.subscription_ends_at,
          u.currency, u.status, u.created_at, u.updated_at,
          (SELECT s.phone_number FROM sessions s WHERE s.user_id = u.id AND s.phone_number IS NOT NULL AND s.phone_number != '' ORDER BY s.id DESC LIMIT 1) AS session_phone,
          (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS total_sessions,
          (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.status = 'CONNECTED') AS connected_sessions,
          (SELECT COUNT(*) FROM api_keys k WHERE k.user_id = u.id) AS total_api_keys
        FROM users u
        ${whereSql}
        ORDER BY u.id DESC
        LIMIT ? OFFSET ?
      `;

      const users = await query(usersQuery, [...params, parsedLimit, offset]);

      // Count Query for pagination
      const [countResult] = await query(`SELECT COUNT(*) as total FROM users u ${whereSql}`, params);
      const totalUsers = countResult ? countResult.total : 0;

      // Overview KPI stats
      const [kpi] = await query(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_count,
          SUM(CASE WHEN status IN ('inactive', 'suspended', 'banned') THEN 1 ELSE 0 END) as suspended_count,
          SUM(CASE WHEN country = 'IN' THEN 1 ELSE 0 END) as in_count,
          SUM(CASE WHEN country = 'BD' THEN 1 ELSE 0 END) as bd_count,
          SUM(CASE WHEN subscription_plan = 'pro' AND (subscription_ends_at IS NULL OR subscription_ends_at >= NOW()) THEN 1 ELSE 0 END) as pro_active_count,
          SUM(CASE WHEN subscription_plan = 'trial' AND (trial_ends_at IS NULL OR trial_ends_at >= NOW()) THEN 1 ELSE 0 END) as trial_active_count,
          SUM(CASE WHEN (subscription_plan = 'pro' AND subscription_ends_at < NOW()) OR (subscription_plan = 'trial' AND trial_ends_at < NOW()) THEN 1 ELSE 0 END) as expired_count
        FROM users
      `);

      // Enrich users with formatted phone and subscription status
      const enrichedUsers = users.map(u => {
        const now = new Date();
        let subStatus = 'unknown';
        let daysLeft = 0;
        let expiresAt = null;

        if (u.subscription_plan === 'pro') {
          expiresAt = u.subscription_ends_at ? new Date(u.subscription_ends_at) : null;
          if (expiresAt) {
            daysLeft = Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24));
            subStatus = daysLeft > 0 ? 'pro_active' : 'pro_expired';
          } else {
            subStatus = 'pro_active';
            daysLeft = 999;
          }
        } else if (u.subscription_plan === 'trial') {
          expiresAt = u.trial_ends_at ? new Date(u.trial_ends_at) : null;
          if (expiresAt) {
            daysLeft = Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24));
            subStatus = daysLeft > 0 ? 'trial_active' : 'trial_expired';
          } else {
            subStatus = 'trial_active';
            daysLeft = 7;
          }
        } else {
          subStatus = u.subscription_plan || 'free';
        }

        const rawPhone = (u.phone_number && String(u.phone_number).trim()) ? u.phone_number : (u.session_phone || null);
        return {
          ...u,
          phone_number: rawPhone,
          display_phone: formatDisplayPhone(rawPhone),
          sub_status: subStatus,
          days_left: daysLeft,
          expires_at: expiresAt
        };
      });

      return ApiResponse.success(res, {
        users: enrichedUsers,
        pagination: {
          total: totalUsers,
          page: parseInt(page, 10),
          limit: parsedLimit,
          totalPages: Math.ceil(totalUsers / parsedLimit)
        },
        kpi: kpi || {}
      }, 'Users retrieved successfully.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to fetch users.', 500, error.message);
    }
  }

  /**
   * Get single user details
   */
  async getUser(req, res) {
    try {
      const { id } = req.params;
      const users = await query(
        `SELECT id, username, email, role, country, phone_number,
                subscription_plan, trial_ends_at, subscription_ends_at,
                currency, gemini_api_key, status, created_at, updated_at
         FROM users WHERE id = ? LIMIT 1`,
        [id]
      );

      if (users.length === 0) {
        return ApiResponse.error(res, 'User not found.', 404);
      }

      const user = users[0];
      const sessions = await query('SELECT id, session_id, name, phone_number, status, created_at FROM sessions WHERE user_id = ? ORDER BY id DESC', [id]);
      const apiKeys = await query('SELECT id, name, api_key, status, rate_limit, created_at, last_used_at FROM api_keys WHERE user_id = ? ORDER BY id DESC', [id]);

      return ApiResponse.success(res, {
        user: {
          ...user,
          display_phone: formatDisplayPhone(user.phone_number),
          has_gemini_key: Boolean(user.gemini_api_key && user.gemini_api_key.trim().length > 10)
        },
        sessions,
        apiKeys
      }, 'User details retrieved.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to retrieve user details.', 500, error.message);
    }
  }

  /**
   * Extend or Update Subscription (e.g. +30 days on ₹299 / ৳399 payment)
   */
  async updateSubscription(req, res) {
    try {
      const { id } = req.params;
      const { days, plan = 'pro', customEndDate, note } = req.body;

      const users = await query('SELECT id, username, country, subscription_plan, subscription_ends_at, trial_ends_at, status FROM users WHERE id = ? LIMIT 1', [id]);
      if (users.length === 0) {
        return ApiResponse.error(res, 'User not found.', 404);
      }

      const user = users[0];
      const cleanPlan = ['pro', 'trial', 'free', 'expired'].includes(plan) ? plan : 'pro';
      const now = new Date();
      let newEndDate = null;

      if (cleanPlan === 'pro') {
        if (customEndDate) {
          newEndDate = new Date(customEndDate);
          if (isNaN(newEndDate.getTime())) {
            return ApiResponse.error(res, 'Invalid customEndDate format.', 400);
          }
        } else {
          const addDays = parseInt(days, 10) || 30;
          // Only extend from existing date if user is ALREADY on an active pro plan with future expiry
          const baseDate = (user.subscription_plan === 'pro' && user.subscription_ends_at && new Date(user.subscription_ends_at) > now)
            ? new Date(user.subscription_ends_at)
            : now;
          newEndDate = new Date(baseDate.getTime() + addDays * 24 * 60 * 60 * 1000);
        }

        await query(
          'UPDATE users SET subscription_plan = "pro", subscription_ends_at = ?, trial_ends_at = NULL, status = "active" WHERE id = ?',
          [newEndDate, id]
        );
      } else if (cleanPlan === 'trial') {
        if (customEndDate) {
          newEndDate = new Date(customEndDate);
          if (isNaN(newEndDate.getTime())) {
            return ApiResponse.error(res, 'Invalid customEndDate format.', 400);
          }
        } else {
          const addDays = parseInt(days, 10) || 7;
          // Only extend from existing trial date if user is ALREADY on an active trial with future expiry
          const baseDate = (user.subscription_plan === 'trial' && user.trial_ends_at && new Date(user.trial_ends_at) > now)
            ? new Date(user.trial_ends_at)
            : now;
          newEndDate = new Date(baseDate.getTime() + addDays * 24 * 60 * 60 * 1000);
        }

        await query(
          'UPDATE users SET subscription_plan = "trial", trial_ends_at = ?, subscription_ends_at = NULL, status = "active" WHERE id = ?',
          [newEndDate, id]
        );
      } else if (cleanPlan === 'free') {
        await query(
          'UPDATE users SET subscription_plan = "free", subscription_ends_at = NULL, trial_ends_at = NULL, status = "active" WHERE id = ?',
          [id]
        );
      } else if (cleanPlan === 'expired') {
        // Revoke pro / trial access by setting subscription_plan to 'expired'
        // Keep status as 'active' so the user is NOT suspended/blocked from logging in
        await query(
          'UPDATE users SET subscription_plan = "expired", subscription_ends_at = NULL, trial_ends_at = NULL, status = "active" WHERE id = ?',
          [id]
        );
      }

      const msg = newEndDate
        ? `Subscription updated successfully! Plan set to ${cleanPlan.toUpperCase()} until ${newEndDate.toLocaleDateString()}.`
        : `Subscription updated successfully! Plan set to ${cleanPlan.toUpperCase()}.`;

      return ApiResponse.success(res, {
        userId: id,
        plan: cleanPlan,
        expiresAt: newEndDate,
        note: note || null
      }, msg);
    } catch (error) {
      return ApiResponse.error(res, 'Failed to update subscription.', 500, error.message);
    }
  }

  /**
   * Toggle User Status (active / suspended)
   */
  async updateStatus(req, res) {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!status || !['active', 'suspended', 'inactive', 'banned'].includes(status)) {
        return ApiResponse.error(res, 'Valid status is required (active, suspended, inactive, banned).', 400);
      }

      // Prevent admin from suspending themselves
      if (parseInt(id, 10) === req.user.id && status !== 'active') {
        return ApiResponse.error(res, 'You cannot suspend your own admin account.', 400);
      }

      await query('UPDATE users SET status = ? WHERE id = ?', [status, id]);

      // Automatically disconnect active WhatsApp sessions if user is suspended or banned
      if (status !== 'active') {
        try {
          const baileysService = require('../services/baileys.service');
          const userSessions = await query('SELECT session_id FROM sessions WHERE user_id = ?', [id]);
          if (Array.isArray(userSessions)) {
            for (const s of userSessions) {
              await baileysService.disconnectSession(s.session_id);
            }
            logger.info(`[Auto-Suspend] Disconnected ${userSessions.length} active sessions for suspended user #${id}`);
          }
        } catch (sessErr) {
          logger.warn(`[Auto-Suspend Session Error]: ${sessErr.message}`);
        }
      }

      return ApiResponse.success(res, { id, status }, `User status updated to ${status}.`);
    } catch (error) {
      return ApiResponse.error(res, 'Failed to update user status.', 500, error.message);
    }
  }

  /**
   * Change User Role (user / admin)
   */
  async updateRole(req, res) {
    try {
      const { id } = req.params;
      const { role } = req.body;

      if (!role || !['user', 'admin'].includes(role)) {
        return ApiResponse.error(res, 'Valid role is required (user or admin).', 400);
      }

      if (parseInt(id, 10) === req.user.id && role !== 'admin') {
        return ApiResponse.error(res, 'You cannot remove admin role from your own account.', 400);
      }

      await query('UPDATE users SET role = ? WHERE id = ?', [role, id]);

      return ApiResponse.success(res, { id, role }, `User role changed to ${role}.`);
    } catch (error) {
      return ApiResponse.error(res, 'Failed to update user role.', 500, error.message);
    }
  }

  /**
   * Admin Password Reset for User
   */
  async resetPassword(req, res) {
    try {
      const { id } = req.params;
      const { newPassword } = req.body;

      if (!newPassword || String(newPassword).length < 6) {
        return ApiResponse.error(res, 'Password must be at least 6 characters.', 400);
      }

      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(newPassword, salt);

      await query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, id]);

      return ApiResponse.success(res, { id }, 'User password reset successfully.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to reset user password.', 500, error.message);
    }
  }

  /**
   * Delete User (Admin only)
   */
  async deleteUser(req, res) {
    try {
      const { id } = req.params;

      if (parseInt(id, 10) === req.user.id) {
        return ApiResponse.error(res, 'You cannot delete your own admin account.', 400);
      }

      // Check user exists
      const users = await query('SELECT id, username FROM users WHERE id = ? LIMIT 1', [id]);
      if (users.length === 0) {
        return ApiResponse.error(res, 'User not found.', 404);
      }

      // Terminate any live Baileys sockets for user's sessions before deletion
      try {
        const userSessions = await query('SELECT session_id FROM sessions WHERE user_id = ?', [id]);
        const baileysService = require('../services/baileys.service');
        for (const s of userSessions) {
          try {
            await baileysService.logoutSession(s.session_id);
          } catch (sessErr) {}
        }
      } catch (logoutErr) {}

      // Delete associated user data (sessions, api keys, messages)
      await query('DELETE FROM api_keys WHERE user_id = ?', [id]);
      await query('DELETE FROM sessions WHERE user_id = ?', [id]);
      await query('DELETE FROM users WHERE id = ?', [id]);

      return ApiResponse.success(res, { id }, `User @${users[0].username} deleted permanently.`);
    } catch (error) {
      return ApiResponse.error(res, 'Failed to delete user.', 500, error.message);
    }
  }
}

module.exports = new UserController();
