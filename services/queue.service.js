/**
 * Reliable MySQL-Backed Queue System
 * Processes asynchronous jobs (messages, webhooks, broadcast campaigns) without Redis or PM2
 */

const { query } = require('../config/database');
const appConfig = require('../config/app');
const logger = require('../utils/logger');
const { getRandomInt, sleep, getKolkataDateTime } = require('../utils/helpers');

class QueueService {
  constructor() {
    this.isProcessing = false;
    this.timer = null;
    this.broadcastBatchCounters = new Map();
  }

  /**
   * Start Queue Polling Interval Worker
   */
  start() {
    if (this.timer) return;
    logger.info('Starting MySQL Queue Worker...');
    this.timer = setInterval(() => this.processNextBatch(), appConfig.queue.pollIntervalMs);
  }

  /**
   * Stop Queue Worker
   */
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Push a new job onto the MySQL Queue
   */
  async enqueue(sessionId, jobType, payload, priority = 0, scheduledAt = null) {
    const jsonPayload = JSON.stringify(payload);
    let finalScheduledAt = scheduledAt;
    if (scheduledAt instanceof Date) {
      finalScheduledAt = getKolkataDateTime(scheduledAt);
    }
    const nowKolkata = getKolkataDateTime();
    const sql = `
      INSERT INTO queue_jobs (session_id, job_type, payload, priority, status, max_attempts, scheduled_at)
      VALUES (?, ?, ?, ?, 'PENDING', ?, COALESCE(?, ?))
    `;
    const res = await query(sql, [sessionId, jobType, jsonPayload, priority, appConfig.queue.maxAttempts, finalScheduledAt, nowKolkata]);
    return res.insertId;
  }

  /**
   * Process next batch of pending queue jobs
   */
  async processNextBatch() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      // Reconcile jobs stuck in PROCESSING for more than 5 minutes (due to server restart/crash)
      await query(
        `UPDATE queue_jobs 
         SET status = IF(attempts >= max_attempts, 'FAILED', 'PENDING'),
             error_message = IF(attempts >= max_attempts, 'Timed out in processing', 'Recovered from unexpected interruption')
         WHERE status = 'PROCESSING' AND updated_at < DATE_SUB(NOW(), INTERVAL 5 MINUTE)`
      ).catch(() => {});

      const nowKolkata = getKolkataDateTime();
      const jobs = await query(
        `SELECT * FROM queue_jobs 
         WHERE status = 'PENDING' AND (scheduled_at <= ? OR scheduled_at <= NOW()) 
         ORDER BY priority DESC, id ASC 
         LIMIT ?`,
        [nowKolkata, appConfig.queue.concurrency]
      );

      if (jobs.length > 0) {
        // Process jobs sequentially so the anti-ban random delay applies between every message
        for (const job of jobs) {
          await this.processJob(job);
        }
      }
    } catch (err) {
      logger.error(`Queue processing error: ${err.message}`);
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Process an individual job record
   */
  async processJob(job) {
    const { id, session_id, job_type, payload, attempts, max_attempts } = job;

    let parsedPayload;
    try {
      parsedPayload = typeof payload === 'string' ? JSON.parse(payload) : payload;
    } catch (parseErr) {
      logger.error(`[QueueWorker] Corrupt payload for Job #${id}: ${parseErr.message}`);
      await query(
        'UPDATE queue_jobs SET status = "FAILED", error_message = ?, processed_at = NOW() WHERE id = ?',
        [`Invalid JSON payload: ${parseErr.message}`, id]
      );
      return;
    }

    try {
      const baileysService = require('./baileys.service');

      // 1. Check if parent broadcast campaign was paused or cancelled while in queue (before consuming attempt)
      if (parsedPayload?.broadcastId) {
        const [bCheck] = await query('SELECT status FROM broadcast_history WHERE id = ?', [parsedPayload.broadcastId]);
        if (bCheck) {
          if (bCheck.status === 'CANCELLED') {
            await query('UPDATE queue_jobs SET status = "CANCELLED", error_message = "Campaign cancelled by user", processed_at = NOW() WHERE id = ?', [id]);
            return;
          }
          if (bCheck.status === 'PAUSED') {
            await query('UPDATE queue_jobs SET status = "PAUSED" WHERE id = ?', [id]);
            return;
          }
        }
      }

      // Mark as PROCESSING and increment attempts now that campaign is active and running
      await query('UPDATE queue_jobs SET status = "PROCESSING", attempts = attempts + 1 WHERE id = ?', [id]);

      // 2. Resolve active session with candidate session failover
      let targetSessionId = session_id;
      const getStatus = (sId) => {
        if (!sId) return 'DISCONNECTED';
        if (typeof baileysService.getSessionStatus === 'function') {
          return baileysService.getSessionStatus(sId);
        }
        const s = baileysService.sessions ? baileysService.sessions.get(sId) : null;
        return s?.status || 'DISCONNECTED';
      };

      let sessionStatus = getStatus(targetSessionId);
      if (sessionStatus !== 'CONNECTED' && Array.isArray(parsedPayload?.candidateSessions)) {
        const altSession = parsedPayload.candidateSessions.find(sId => getStatus(sId) === 'CONNECTED');
        if (altSession) {
          logger.info(`[QueueWorker] Session ${targetSessionId} (${sessionStatus}) unavailable. Failing over to ${altSession}.`);
          targetSessionId = altSession;
          sessionStatus = 'CONNECTED';
        }
      }

      // 3. Pre-check: Always verify if recipient number exists on WhatsApp (mandatory anti-ban guard)
      if (job_type === 'send_text' || job_type === 'send_media') {
        const rawRecipient = String(parsedPayload.to || '');
        const cleanPhone = rawRecipient.replace(/[^0-9]/g, '');

        if (cleanPhone && !rawRecipient.includes('@g.us') && !rawRecipient.includes('status@broadcast')) {
          try {
            const socket = baileysService.getSocket(targetSessionId);
            if (socket && typeof socket.onWhatsApp === 'function') {
              const checkRes = await socket.onWhatsApp(cleanPhone);
              const waItem = Array.isArray(checkRes) ? checkRes[0] : null;

              if (!waItem || !waItem.exists) {
                logger.warn(`[QueueWorker] Recipient +${cleanPhone} is NOT registered on WhatsApp. Skipping send.`);
                await query(
                  'UPDATE queue_jobs SET status = "FAILED", error_message = "Number not registered on WhatsApp", processed_at = NOW() WHERE id = ?',
                  [id]
                );
                if (parsedPayload?.broadcastId) {
                  try {
                    const broadcastService = require('./broadcast.service');
                    await broadcastService.updateBroadcastStats(parsedPayload.broadcastId, false);
                  } catch (bErr) {}
                }
                return; // Safely skip sending
              }
            }
          } catch (waErr) {
            logger.warn(`[QueueWorker] onWhatsApp check warning for +${cleanPhone}: ${waErr.message}`);
          }
        }
      }

      // Random delay anti-ban window (supports per-campaign custom delay with safe clamping)
      const customMin = Number(parsedPayload?.minDelayMs);
      const customMax = Number(parsedPayload?.maxDelayMs);
      const minDelay = (Number.isFinite(customMin) && customMin >= 2000)
        ? Math.min(customMin, 120000)
        : appConfig.baileys.minMessageDelayMs;
      const maxDelay = (Number.isFinite(customMax) && customMax >= minDelay)
        ? Math.min(customMax, 120000)
        : Math.max(minDelay, appConfig.baileys.maxMessageDelayMs);
      const delayMs = getRandomInt(minDelay, maxDelay);
      await sleep(delayMs);

      if (job_type === 'send_text') {
        await baileysService.sendTextMessage(targetSessionId, parsedPayload.to, parsedPayload.text, parsedPayload.options);
      } else if (job_type === 'send_media') {
        await baileysService.sendMediaMessage(
          targetSessionId,
          parsedPayload.to,
          parsedPayload.type,
          parsedPayload.mediaUrl || parsedPayload.filePath,
          parsedPayload.caption,
          parsedPayload.fileName
        );
      }

      // Mark as COMPLETED
      await query('UPDATE queue_jobs SET status = "COMPLETED", processed_at = NOW() WHERE id = ?', [id]);

      // Update broadcast campaign statistics if applicable
      if (parsedPayload?.broadcastId) {
        try {
          const broadcastService = require('./broadcast.service');
          await broadcastService.updateBroadcastStats(parsedPayload.broadcastId, true);
        } catch (bErr) {}

        // Batch Cooldown (Smart Pause): pause after every N messages in a campaign
        const bSize = parseInt(parsedPayload.batchSize || 0, 10);
        const bCooldown = parseInt(parsedPayload.batchCooldownSec || 0, 10);
        if (bSize > 0 && bCooldown > 0) {
          const bId = String(parsedPayload.broadcastId);
          const sentCount = (this.broadcastBatchCounters.get(bId) || 0) + 1;
          this.broadcastBatchCounters.set(bId, sentCount);
          if (sentCount % bSize === 0) {
            logger.info(`[QueueWorker] Batch Cooldown for Broadcast #${bId}: sent ${sentCount} messages, pausing ${bCooldown}s...`);
            await sleep(bCooldown * 1000);
          }
        }
      }
    } catch (error) {
      const nextAttempt = attempts + 1;
      const finalStatus = nextAttempt >= max_attempts ? 'FAILED' : 'PENDING';
      
      await query(
        'UPDATE queue_jobs SET status = ?, error_message = ? WHERE id = ?',
        [finalStatus, error.message, id]
      );
      logger.error(`Job [${id}] failed (Attempt ${nextAttempt}/${max_attempts}): ${error.message}`);

      // Update broadcast failure statistics if job permanently failed
      if (finalStatus === 'FAILED' && parsedPayload?.broadcastId) {
        try {
          const broadcastService = require('./broadcast.service');
          await broadcastService.updateBroadcastStats(parsedPayload.broadcastId, false);
        } catch (bErr) {}
      }
    }
  }
}

module.exports = new QueueService();
