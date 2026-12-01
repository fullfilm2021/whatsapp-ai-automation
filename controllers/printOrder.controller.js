const printOrderService = require('../services/printOrderService');
const baileysService = require('../services/baileys.service');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');

class PrintOrderController {
  /**
   * GET /api/v1/print-orders
   * Retrieve list of print orders
   */
  async getOrders(req, res) {
    try {
      const status = req.query.status || null;
      const limit = req.query.limit || 100;
      const orders = await printOrderService.getOrders(status, limit);

      return res.status(200).json({
        status: true,
        message: 'Print orders retrieved successfully.',
        data: orders,
        total: orders.length,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch print orders', 500, err.message);
    }
  }

  /**
   * POST /api/v1/print-orders
   * Create a new print order manually (supports optional base64 file upload)
   */
  async createOrder(req, res) {
    try {
      const { phoneNumber, fileName, notes, fileBase64, mimeType, sessionId } = req.body;
      if (!phoneNumber || !fileName) {
        return ApiResponse.error(res, 'phoneNumber and fileName are required.', 400);
      }

      const activeSessions = (typeof baileysService.getAllSessions === 'function') ? baileysService.getAllSessions() : [];
      const defaultSessionId = sessionId || activeSessions[0]?.sessionId || 'sess_default';

      const path = require('path');
      const appConfig = require('../config/app');

      let savedFileName = fileName;
      let publicUrl = `/uploads/print-queue/${fileName}`;
      let storagePath = path.join(appConfig.paths.uploads, 'print-queue', fileName);
      let fileSize = 0;

      if (fileBase64) {
        const fs = require('fs');

        const uploadDir = path.join(appConfig.paths.uploads, 'print-queue');
        const publicUploadDir = path.join(appConfig.paths.public, 'uploads/print-queue');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
        if (!fs.existsSync(publicUploadDir)) fs.mkdirSync(publicUploadDir, { recursive: true });

        const ext = path.extname(fileName) || '.pdf';
        const cleanBase = path.basename(fileName, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
        savedFileName = `print_${Date.now()}_${cleanBase}${ext}`;

        const buffer = Buffer.from(fileBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
        fileSize = buffer.length;

        storagePath = path.join(uploadDir, savedFileName);
        const publicFilePath = path.join(publicUploadDir, savedFileName);

        fs.writeFileSync(storagePath, buffer);
        try { fs.writeFileSync(publicFilePath, buffer); } catch (e) {}

        publicUrl = `/uploads/print-queue/${savedFileName}`;
      }

      const order = await printOrderService.createOrder({
        sessionId: defaultSessionId,
        phoneNumber,
        fileName: savedFileName,
        originalName: fileName,
        mimeType: mimeType || 'application/pdf',
        fileSize,
        publicUrl,
        storagePath,
        notes: notes || null
      });

      return ApiResponse.success(res, order, 'Print order created successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to create print order', 500, err.message);
    }
  }

  /**
   * GET /api/v1/print-orders/stats
   * Retrieve print queue statistics
   */
  async getStats(req, res) {
    try {
      const stats = await printOrderService.getStats();
      return ApiResponse.success(res, stats, 'Print queue statistics retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch print stats', 500, err.message);
    }
  }

  /**
   * GET /api/v1/print-orders/:id
   */
  async getOrderById(req, res) {
    try {
      const id = req.params.id;
      const order = await printOrderService.getOrderById(id);
      if (!order) {
        return ApiResponse.error(res, 'Print order not found.', 404);
      }
      return ApiResponse.success(res, order, 'Print order details retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch print order', 500, err.message);
    }
  }

  /**
   * PUT /api/v1/print-orders/:id/status
   * Update Order Status (PENDING -> PRINTED -> COMPLETED -> CANCELLED)
   */
  async updateStatus(req, res) {
    try {
      const id = req.params.id;
      const { status } = req.body;

      if (!status) {
        return ApiResponse.error(res, 'Status field is required.', 400);
      }

      const updated = await printOrderService.updateStatus(id, status);
      if (!updated) {
        return ApiResponse.error(res, 'Print order not found.', 404);
      }

      // Auto-notify customer on WhatsApp if marked as PRINTED or COMPLETED
      if (status === 'PRINTED' || status === 'COMPLETED') {
        try {
          const notifyMsg = status === 'PRINTED' 
            ? `🖨️ *Print Order Ready for Pickup!*\n\n📋 *Order ID*: ${updated.order_id}\n📁 *File*: ${updated.original_name}\n📍 *Pickup Location*: Dujpur Bazar (Opposite Durga Mandir)\n\nYour printout is ready! Please visit the shop to pick it up.`
            : `✅ *Print Order Completed!*\n\nThank you for choosing Avinandan eServices at Dujpur Bazar.`;

          await baileysService.sendTextMessage(updated.session_id, updated.phone_number, notifyMsg);
          logger.info(`Sent WhatsApp print status notification to ${updated.phone_number}`);
        } catch (notifErr) {
          logger.warn(`Failed to send WhatsApp print notification: ${notifErr.message}`);
        }
      }

      return ApiResponse.success(res, updated, `Print order status updated to ${status}.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to update print order status', 500, err.message);
    }
  }

  /**
   * DELETE /api/v1/print-orders/:id
   */
  async deleteOrder(req, res) {
    try {
      const id = req.params.id;
      const result = await printOrderService.deleteOrder(id);
      return ApiResponse.success(res, result, 'Print order deleted successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete print order', 500, err.message);
    }
  }
}

module.exports = new PrintOrderController();
