/**
 * Subscription Renewal Request Controller (UPI / PayPal)
 */

const path = require('path');
const { query } = require('../config/database');
const ApiResponse = require('../utils/response');

let tableInitialized = false;

async function ensureSubscriptionRequestsTable() {
  if (tableInitialized) return;
  await query(`
    CREATE TABLE IF NOT EXISTS subscription_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      plan VARCHAR(32) NOT NULL DEFAULT 'pro',
      payment_method ENUM('upi', 'paypal') NOT NULL DEFAULT 'upi',
      amount VARCHAR(32) NOT NULL,
      currency VARCHAR(16) NOT NULL DEFAULT 'INR',
      transaction_id VARCHAR(128) NOT NULL,
      screenshot_path VARCHAR(255) NULL DEFAULT NULL,
      note TEXT NULL,
      status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
      admin_note VARCHAR(255) NULL DEFAULT NULL,
      reviewed_by INT NULL DEFAULT NULL,
      reviewed_at DATETIME NULL DEFAULT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_user_status (user_id, status),
      INDEX idx_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  tableInitialized = true;
}

class PaymentController {
  /**
   * User submits a renewal payment request (UPI or PayPal)
   */
  async submitRequest(req, res) {
    try {
      await ensureSubscriptionRequestsTable();
      const { paymentMethod, payment_method, transactionId, transaction_id, amount, currency, note } = req.body;
      const method = (paymentMethod || payment_method || 'upi').toLowerCase() === 'paypal' ? 'paypal' : 'upi';
      const txnId = String(transactionId || transaction_id || '').trim();

      if (!txnId || txnId.length < 4) {
        return ApiResponse.error(res, 'Valid Transaction / UTR ID is required.', 400);
      }

      const defaultCurrency = method === 'paypal' ? 'USD' : 'INR';
      const defaultAmount = method === 'paypal' ? '5' : '299';
      const finalCurrency = String(currency || defaultCurrency).trim().slice(0, 16);
      const finalAmount = String(amount || defaultAmount).trim().slice(0, 32);
      const parsedAmount = parseFloat(finalAmount);
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return ApiResponse.error(res, 'Valid positive payment amount is required.', 400);
      }

      const [existingTxn] = await query(
        'SELECT id, status FROM subscription_requests WHERE transaction_id = ? AND status IN ("pending", "approved") LIMIT 1',
        [txnId]
      );
      if (existingTxn) {
        return ApiResponse.error(res, `This Transaction / UTR ID has already been submitted (${existingTxn.status}).`, 400);
      }

      let screenshotPath = null;
      if (req.file && req.file.path) {
        const rel = req.file.path.replace(/\\/g, '/');
        const uploadsIdx = rel.indexOf('uploads/');
        screenshotPath = uploadsIdx !== -1 ? '/' + rel.slice(uploadsIdx) : `/uploads/${path.basename(req.file.path)}`;
      }

      const result = await query(
        `INSERT INTO subscription_requests (user_id, plan, payment_method, amount, currency, transaction_id, screenshot_path, note, status)
         VALUES (?, 'pro', ?, ?, ?, ?, ?, ?, 'pending')`,
        [req.user.id, method, finalAmount, finalCurrency, txnId, screenshotPath, note ? String(note).trim() : null]
      );

      return ApiResponse.success(res, { id: result.insertId, status: 'pending' }, 'Renewal request submitted! Admin will review and activate your Pro plan shortly.', 201);
    } catch (error) {
      return ApiResponse.error(res, 'Failed to submit renewal request.', 500, error.message);
    }
  }

  /**
   * Get current user's renewal requests
   */
  async getMyRequests(req, res) {
    try {
      await ensureSubscriptionRequestsTable();
      const rows = await query(
        'SELECT * FROM subscription_requests WHERE user_id = ? ORDER BY id DESC LIMIT 20',
        [req.user.id]
      );
      return ApiResponse.success(res, rows, 'Renewal requests retrieved.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to fetch renewal requests.', 500, error.message);
    }
  }

  /**
   * Admin: List all renewal requests
   */
  async listAllRequests(req, res) {
    try {
      await ensureSubscriptionRequestsTable();
      const rows = await query(`
        SELECT sr.*, u.username, u.email, u.country, u.subscription_plan
        FROM subscription_requests sr
        JOIN users u ON sr.user_id = u.id
        ORDER BY FIELD(sr.status, 'pending', 'approved', 'rejected'), sr.id DESC
        LIMIT 100
      `);
      return ApiResponse.success(res, rows, 'All renewal requests retrieved.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to fetch renewal requests.', 500, error.message);
    }
  }

  /**
   * Admin: Approve renewal request (+30 days Pro Plan)
   */
  async approveRequest(req, res) {
    try {
      await ensureSubscriptionRequestsTable();
      const { id } = req.params;
      const days = Math.max(1, Math.min(3650, parseInt(req.body?.days || '30', 10) || 30));
      const adminNote = req.body?.adminNote ? String(req.body.adminNote).trim() : 'Approved by Admin';

      const [reqRow] = await query('SELECT * FROM subscription_requests WHERE id = ? LIMIT 1', [id]);
      if (!reqRow) return ApiResponse.error(res, 'Renewal request not found.', 404);
      if (reqRow.status !== 'pending') return ApiResponse.error(res, `Request is already ${reqRow.status}.`, 400);

      const [user] = await query('SELECT id, subscription_plan, subscription_ends_at FROM users WHERE id = ? LIMIT 1', [reqRow.user_id]);
      if (!user) return ApiResponse.error(res, 'User not found.', 404);

      const now = new Date();
      // Only extend existing expiry when user is already on an active Pro plan; Trial/Expired starts from today
      const baseDate = (user.subscription_plan === 'pro' && user.subscription_ends_at && new Date(user.subscription_ends_at) > now)
        ? new Date(user.subscription_ends_at)
        : now;
      const newEndDate = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);

      // Atomic lock: Only proceed if row is still 'pending' to prevent concurrent race condition approvals
      const updateReqResult = await query(
        'UPDATE subscription_requests SET status = "approved", admin_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ? AND status = "pending"',
        [adminNote, req.user.id, id]
      );
      if (!updateReqResult || updateReqResult.affectedRows === 0) {
        return ApiResponse.error(res, 'Request has already been processed or status changed.', 409);
      }

      try {
        await query(
          'UPDATE users SET subscription_plan = "pro", subscription_ends_at = ?, status = "active" WHERE id = ?',
          [newEndDate, reqRow.user_id]
        );
      } catch (userUpdErr) {
        // Rollback request approval so admin can re-process
        await query('UPDATE subscription_requests SET status = "pending", reviewed_by = NULL, reviewed_at = NULL WHERE id = ?', [id]).catch(() => {});
        throw userUpdErr;
      }

      return ApiResponse.success(res, { id, userId: reqRow.user_id, expiresAt: newEndDate }, `Approved! Pro plan extended by ${days} days.`);
    } catch (error) {
      return ApiResponse.error(res, 'Failed to approve request.', 500, error.message);
    }
  }

  /**
   * Admin: Reject renewal request
   */
  async rejectRequest(req, res) {
    try {
      await ensureSubscriptionRequestsTable();
      const { id } = req.params;
      const adminNote = req.body?.adminNote ? String(req.body.adminNote).trim() : 'Payment verification failed';

      const [reqRow] = await query('SELECT id, status FROM subscription_requests WHERE id = ? LIMIT 1', [id]);
      if (!reqRow) return ApiResponse.error(res, 'Renewal request not found.', 404);

      await query(
        'UPDATE subscription_requests SET status = "rejected", admin_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
        [adminNote, req.user.id, id]
      );

      return ApiResponse.success(res, { id, status: 'rejected' }, 'Renewal request rejected.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to reject request.', 500, error.message);
    }
  }
}

module.exports = new PaymentController();
