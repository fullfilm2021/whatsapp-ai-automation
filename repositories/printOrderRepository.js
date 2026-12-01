const { query } = require('../config/database');
const logger = require('../utils/logger');
const { normalizePhoneNumber } = require('../utils/helpers');

class PrintOrderRepository {
  /**
   * Create a new Print Order
   * @param {Object} data 
   */
  async createOrder(data) {
    try {
      const phoneNumber = normalizePhoneNumber(data.phoneNumber) || data.phoneNumber;
      const sql = `
        INSERT INTO print_orders 
        (order_id, session_id, phone_number, file_name, original_name, mime_type, file_size, public_url, storage_path, notes, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;

      const params = [
        data.orderId,
        data.sessionId,
        phoneNumber,
        data.fileName,
        data.originalName,
        data.mimeType || 'application/octet-stream',
        data.fileSize || 0,
        data.publicUrl,
        data.storagePath,
        data.notes || null,
        data.status || 'PENDING'
      ];

      await query(sql, params);
      return await this.getOrderById(data.orderId);
    } catch (err) {
      logger.error(`[PrintOrderRepository] Create failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Get all Print Orders with optional status filter
   * @param {string|null} status 
   * @param {number} limit 
   */
  async getOrders(status = null, limit = 100) {
    try {
      let sql = 'SELECT * FROM print_orders';
      const params = [];

      if (status && status !== 'ALL') {
        sql += ' WHERE status = ?';
        params.push(status);
      }

      const safeLimit = Math.max(1, Math.min(500, parseInt(limit, 10) || 100));
      sql += ' ORDER BY id DESC LIMIT ?';
      params.push(safeLimit);

      return await query(sql, params);
    } catch (err) {
      logger.error(`[PrintOrderRepository] Get orders failed: ${err.message}`);
      return [];
    }
  }

  /**
   * Get Order by Unique Order ID or ID
   * @param {string|number} idOrOrderId 
   */
  async getOrderById(idOrOrderId) {
    try {
      const sql = 'SELECT * FROM print_orders WHERE order_id = ? OR id = ? LIMIT 1';
      const rows = await query(sql, [idOrOrderId, idOrOrderId]);
      return rows[0] || null;
    } catch (err) {
      logger.error(`[PrintOrderRepository] Get order by ID failed: ${err.message}`);
      return null;
    }
  }

  /**
   * Update Order Status
   * @param {string|number} idOrOrderId 
   * @param {string} status 
   */
  async updateStatus(idOrOrderId, status) {
    try {
      const sql = 'UPDATE print_orders SET status = ? WHERE order_id = ? OR id = ?';
      await query(sql, [status, idOrOrderId, idOrOrderId]);
      return await this.getOrderById(idOrOrderId);
    } catch (err) {
      logger.error(`[PrintOrderRepository] Update status failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Delete Order
   * @param {string|number} idOrOrderId 
   */
  async deleteOrder(idOrOrderId) {
    try {
      const sql = 'DELETE FROM print_orders WHERE order_id = ? OR id = ?';
      const result = await query(sql, [idOrOrderId, idOrOrderId]);
      return { affectedRows: result.affectedRows || 0 };
    } catch (err) {
      logger.error(`[PrintOrderRepository] Delete failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Get Print Order Statistics
   */
  async getStats() {
    try {
      const pendingRows = await query("SELECT COUNT(*) as count FROM print_orders WHERE status = 'PENDING'");
      const printedRows = await query("SELECT COUNT(*) as count FROM print_orders WHERE status = 'PRINTED'");
      const completedRows = await query("SELECT COUNT(*) as count FROM print_orders WHERE status = 'COMPLETED'");
      const totalRows = await query('SELECT COUNT(*) as count FROM print_orders');

      return {
        pending: pendingRows[0]?.count || 0,
        printed: printedRows[0]?.count || 0,
        completed: completedRows[0]?.count || 0,
        total: totalRows[0]?.count || 0
      };
    } catch (err) {
      return { pending: 0, printed: 0, completed: 0, total: 0 };
    }
  }
}

module.exports = new PrintOrderRepository();
