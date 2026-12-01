/**
 * Bulk Broadcast Campaign Management Service
 */

const path = require('path');
const { query } = require('../config/database');
const queueService = require('./queue.service');
const { parseTemplateVariables, parseSpintext } = require('../utils/helpers');
const logger = require('../utils/logger');

class BroadcastService {
  /**
   * Create and enqueue a new broadcast campaign
   * @param {number} userId 
   * @param {string|string[]} sessionIds - Single sessionId or array of sessionIds for random rotation
   * @param {string} title 
   * @param {Array<{ phone: string, [key: string]: string }>} recipients 
   * @param {string} messageTemplate 
   * @param {string} [scheduledAt] - Optional ISO scheduled timestamp
   * @param {Object} [options] - Optional settings (e.g. checkWhatsApp)
   */
  async createBroadcast(userId, sessionIds, title, recipients, messageTemplate, scheduledAt = null, options = {}) {
    const totalRecipients = recipients.length;
    const sessionList = Array.isArray(sessionIds) ? sessionIds.filter(Boolean) : [sessionIds].filter(Boolean);

    if (sessionList.length === 0) {
      throw new Error('At least one valid WhatsApp session is required for broadcast.');
    }

    const sessionSummary = sessionList.length > 1 ? `MULTI (${sessionList.length} Sessions)` : sessionList[0];

    // Create Broadcast record in MySQL
    const result = await query(
      `INSERT INTO broadcast_history (session_id, user_id, title, total_recipients, status, scheduled_at)
       VALUES (?, ?, ?, ?, 'PROCESSING', COALESCE(?, NOW()))`,
      [sessionSummary.slice(0, 64), userId, title, totalRecipients, scheduledAt]
    );

    const broadcastId = result.insertId;

    try {
      const mediaPool = Array.isArray(options.mediaPaths) ? options.mediaPaths.filter(Boolean) : [];
      const hasMedia = mediaPool.length > 0;

      // Enqueue each recipient as a job on MySQL Queue with variable interpolation, spintext & session rotation
      for (const item of recipients) {
        // Randomly assign one of the active sessions to this recipient
        const chosenSession = sessionList[Math.floor(Math.random() * sessionList.length)];

        // Interpolate template variables e.g. {{name}} first
        const interpolatedText = parseTemplateVariables(messageTemplate, item);
        // Then resolve spintext {A|B|C} so every recipient receives a unique randomized variation
        const parsedText = parseSpintext(interpolatedText);

        if (hasMedia) {
          // Anti-Ban & Creative Variety: Pick exactly 1 random image from the pool for this recipient
          const chosenMedia = mediaPool[Math.floor(Math.random() * mediaPool.length)];
          const fileName = path.basename(chosenMedia);

          await queueService.enqueue(
            chosenSession,
            'send_media',
            {
              to: item.phone,
              type: 'image',
              mediaUrl: chosenMedia,
              filePath: chosenMedia,
              caption: parsedText,
              fileName: fileName,
              broadcastId,
              candidateSessions: sessionList,
              checkWhatsApp: true,
              minDelayMs: options.minDelayMs || null,
              maxDelayMs: options.maxDelayMs || null,
              batchSize: options.batchSize || 0,
              batchCooldownSec: options.batchCooldownSec || 0
            },
            1, // Priority
            scheduledAt
          );
        } else {
          await queueService.enqueue(
            chosenSession,
            'send_text',
            {
              to: item.phone,
              text: parsedText,
              broadcastId,
              candidateSessions: sessionList,
              checkWhatsApp: true,
              minDelayMs: options.minDelayMs || null,
              maxDelayMs: options.maxDelayMs || null,
              batchSize: options.batchSize || 0,
              batchCooldownSec: options.batchCooldownSec || 0
            },
            1, // Priority
            scheduledAt
          );
        }
      }

      logger.info(`Broadcast campaign #${broadcastId} created with ${totalRecipients} recipients across ${sessionList.length} session(s).`);
      return { broadcastId, totalRecipients, status: 'PROCESSING', sessionsCount: sessionList.length };
    } catch (err) {
      logger.error(`Failed enqueueing jobs for broadcast #${broadcastId}: ${err.message}`);
      await query('UPDATE broadcast_history SET status = "FAILED" WHERE id = ?', [broadcastId]);
      throw err;
    }
  }

  /**
   * Pause an active broadcast campaign
   */
  async pauseBroadcast(broadcastId, userId, isAdmin = false) {
    const [b] = await query('SELECT * FROM broadcast_history WHERE id = ?', [broadcastId]);
    if (!b) throw new Error('Broadcast campaign not found.');
    if (!isAdmin && b.user_id !== userId) throw new Error('Access denied.');
    if (b.status === 'COMPLETED' || b.status === 'CANCELLED') {
      throw new Error(`Cannot pause a campaign that is already ${b.status}.`);
    }

    await query('UPDATE broadcast_history SET status = "PAUSED" WHERE id = ?', [broadcastId]);
    await query(
      'UPDATE queue_jobs SET status = "PAUSED" WHERE status = "PENDING" AND JSON_UNQUOTE(JSON_EXTRACT(payload, "$.broadcastId")) = ?',
      [broadcastId]
    );
    logger.info(`Broadcast campaign #${broadcastId} paused by user #${userId}.`);
    return { broadcastId, status: 'PAUSED' };
  }

  /**
   * Resume / Start a paused broadcast campaign
   */
  async resumeBroadcast(broadcastId, userId, isAdmin = false) {
    const [b] = await query('SELECT * FROM broadcast_history WHERE id = ?', [broadcastId]);
    if (!b) throw new Error('Broadcast campaign not found.');
    if (!isAdmin && b.user_id !== userId) throw new Error('Access denied.');
    if (b.status !== 'PAUSED' && b.status !== 'SCHEDULED') {
      throw new Error(`Campaign is currently ${b.status}, cannot resume.`);
    }

    await query('UPDATE broadcast_history SET status = "PROCESSING" WHERE id = ?', [broadcastId]);
    await query(
      'UPDATE queue_jobs SET status = "PENDING" WHERE status = "PAUSED" AND JSON_UNQUOTE(JSON_EXTRACT(payload, "$.broadcastId")) = ?',
      [broadcastId]
    );
    logger.info(`Broadcast campaign #${broadcastId} resumed by user #${userId}.`);
    return { broadcastId, status: 'PROCESSING' };
  }

  /**
   * Cancel an active or paused broadcast campaign
   */
  async cancelBroadcast(broadcastId, userId, isAdmin = false) {
    const [b] = await query('SELECT * FROM broadcast_history WHERE id = ?', [broadcastId]);
    if (!b) throw new Error('Broadcast campaign not found.');
    if (!isAdmin && b.user_id !== userId) throw new Error('Access denied.');
    if (b.status === 'COMPLETED' || b.status === 'CANCELLED') {
      throw new Error(`Campaign is already ${b.status}.`);
    }

    await query('UPDATE broadcast_history SET status = "CANCELLED" WHERE id = ?', [broadcastId]);
    await query(
      'UPDATE queue_jobs SET status = "CANCELLED", error_message = "Cancelled by user", processed_at = NOW() WHERE status IN ("PENDING", "PAUSED") AND JSON_UNQUOTE(JSON_EXTRACT(payload, "$.broadcastId")) = ?',
      [broadcastId]
    );
    logger.info(`Broadcast campaign #${broadcastId} cancelled by user #${userId}.`);
    return { broadcastId, status: 'CANCELLED' };
  }

  /**
   * Update broadcast counts and check for completion
   */
  async updateBroadcastStats(broadcastId, isSuccess) {
    if (!broadcastId) return;
    const col = isSuccess ? 'success_count' : 'fail_count';
    await query(
      `UPDATE broadcast_history SET ${col} = ${col} + 1 WHERE id = ?`,
      [broadcastId]
    );

    try {
      const [b] = await query('SELECT total_recipients, success_count, fail_count, status FROM broadcast_history WHERE id = ?', [broadcastId]);
      if (b && (b.success_count + b.fail_count) >= b.total_recipients && b.status !== 'CANCELLED' && b.status !== 'PAUSED') {
        await query('UPDATE broadcast_history SET status = "COMPLETED" WHERE id = ?', [broadcastId]);
        logger.info(`Broadcast campaign #${broadcastId} marked COMPLETED (${b.success_count} success, ${b.fail_count} failed).`);
      }
    } catch (chkErr) { }
  }
}

module.exports = new BroadcastService();
