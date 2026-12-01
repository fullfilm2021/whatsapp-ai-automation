const fs = require('fs');
const path = require('path');
const appConfig = require('../config/app');
const printOrderRepository = require('../repositories/printOrderRepository');
const logger = require('../utils/logger');

class PrintOrderService {
  /**
   * Create a new Print Order with auto-generated unique Order ID (e.g., PRINT-#1042)
   * @param {Object} fileData 
   */
  async createOrder(fileData) {
    let orderId = '';
    let attempts = 0;
    let created = null;

    while (attempts < 5) {
      attempts++;
      const timePart = Date.now().toString().slice(-4);
      const randPart = Math.floor(100 + Math.random() * 900);
      orderId = `PRINT-#${timePart}${randPart}`;

      const orderObj = {
        orderId,
        sessionId: fileData.sessionId,
        phoneNumber: fileData.phoneNumber,
        fileName: fileData.fileName,
        originalName: fileData.originalName || fileData.fileName,
        mimeType: fileData.mimeType,
        fileSize: fileData.fileSize || 0,
        publicUrl: fileData.publicUrl,
        storagePath: fileData.storagePath,
        notes: fileData.notes || null,
        status: 'PENDING'
      };

      try {
        created = await printOrderRepository.createOrder(orderObj);
        if (created) break;
      } catch (err) {
        if (attempts >= 5) throw err;
      }
    }

    return created;
  }

  /**
   * Get Print Orders list
   */
  async getOrders(status = null, limit = 100) {
    return await printOrderRepository.getOrders(status, limit);
  }

  /**
   * Get single order by ID
   */
  async getOrderById(idOrOrderId) {
    return await printOrderRepository.getOrderById(idOrOrderId);
  }

  /**
   * Update Order Status
   */
  async updateStatus(idOrOrderId, status) {
    return await printOrderRepository.updateStatus(idOrOrderId, status);
  }

  /**
   * Delete Order and remove associated physical files from disk
   */
  async deleteOrder(idOrOrderId) {
    try {
      const order = await printOrderRepository.getOrderById(idOrOrderId);
      if (order) {
        const pathsToDelete = new Set();

        if (order.storage_path) {
          pathsToDelete.add(path.resolve(order.storage_path));
        }

        if (order.file_name) {
          if (appConfig.paths?.uploads) {
            pathsToDelete.add(path.join(appConfig.paths.uploads, 'print-queue', order.file_name));
          }
          if (appConfig.paths?.public) {
            pathsToDelete.add(path.join(appConfig.paths.public, 'uploads/print-queue', order.file_name));
          }
        }

        for (const filePath of pathsToDelete) {
          try {
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
              logger.info(`[PrintOrderService] Deleted physical file: ${filePath}`);
            }
          } catch (fileErr) {
            logger.warn(`[PrintOrderService] Failed to delete file ${filePath}: ${fileErr.message}`);
          }
        }
      }
    } catch (lookupErr) {
      logger.warn(`[PrintOrderService] Error looking up order files before deletion: ${lookupErr.message}`);
    }

    return await printOrderRepository.deleteOrder(idOrOrderId);
  }

  /**
   * Get Statistics
   */
  async getStats() {
    return await printOrderRepository.getStats();
  }
}

module.exports = new PrintOrderService();
