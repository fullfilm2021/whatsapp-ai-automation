/**
 * Dashboard & Realtime System Stats Controller
 */

const os = require('os');
const fs = require('fs');
const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const ApiResponse = require('../utils/response');
const { checkUserSubscriptionAndStatus, getKolkataDateTime } = require('../utils/helpers');
const logger = require('../utils/logger');

let lastBandwidthCheck = { time: Date.now(), rxBytes: 0, txBytes: 0 };
let currentBandwidthSpeed = { rxSpeed: '0 B/s', txSpeed: '0 B/s' };

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 MB';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s';
  const k = 1024;
  const sizes = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytesPerSec) / Math.log(k)));
  return parseFloat((bytesPerSec / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatUptime(seconds) {
  const sec = Math.floor(seconds);
  const d = Math.floor(sec / (3600 * 24));
  const h = Math.floor((sec % (3600 * 24)) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

class DashboardController {
  /**
   * Get Live System & WhatsApp Metrics
   */
  async getStats(req, res) {
    try {
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id || 1;

      let userCount, sessionCount, connectedCount, msgCount, webhookCount, pendingQueueCount;

      if (isAdmin) {
        [userCount] = await query('SELECT COUNT(*) as count FROM users');
        [sessionCount] = await query('SELECT COUNT(*) as count FROM sessions');
        [connectedCount] = await query('SELECT COUNT(*) as count FROM sessions WHERE status = "CONNECTED"');
        [msgCount] = await query('SELECT COUNT(*) as count FROM messages');
        [webhookCount] = await query('SELECT COUNT(*) as count FROM webhook_logs');
        [pendingQueueCount] = await query('SELECT COUNT(*) as count FROM queue_jobs WHERE status = "PENDING"');
      } else {
        userCount = { count: 1 };
        [sessionCount] = await query('SELECT COUNT(*) as count FROM sessions WHERE user_id = ?', [userId]);
        [connectedCount] = await query('SELECT COUNT(*) as count FROM sessions WHERE user_id = ? AND status = "CONNECTED"', [userId]);
        [msgCount] = await query(
          'SELECT COUNT(*) as count FROM messages m INNER JOIN sessions s ON m.session_id = s.session_id WHERE s.user_id = ?',
          [userId]
        );
        [webhookCount] = await query(
          'SELECT COUNT(*) as count FROM webhook_logs w INNER JOIN sessions s ON w.session_id = s.session_id WHERE s.user_id = ?',
          [userId]
        );
        [pendingQueueCount] = await query(
          'SELECT COUNT(*) as count FROM queue_jobs q INNER JOIN sessions s ON q.session_id = s.session_id WHERE s.user_id = ? AND q.status = "PENDING"',
          [userId]
        );
      }

      // 1. Memory Metrics
      const memoryUsage = process.memoryUsage();
      const freeMem = os.freemem();
      const totalMem = os.totalmem();
      let availableMem = freeMem;

      // Check Linux /proc/meminfo for true available memory
      try {
        if (fs.existsSync('/proc/meminfo')) {
          const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
          const match = meminfo.match(/MemAvailable:\s+(\d+)\s+kB/i);
          if (match && match[1]) {
            availableMem = parseInt(match[1], 10) * 1024;
          }
        }
      } catch (e) {}

      const totalMb = Math.round(totalMem / 1024 / 1024);
      const freeMb = Math.round(availableMem / 1024 / 1024);
      const usedMb = Math.max(0, totalMb - freeMb);
      const memPercent = Math.min(100, Math.max(0, Math.round((usedMb / totalMb) * 100)));

      // 2. Disk Storage Metrics
      let disk = { totalGb: 0, usedGb: 0, freeGb: 0, percent: 0 };
      try {
        const checkPath = process.platform === 'win32' ? process.cwd() : '/';
        if (typeof fs.statfsSync === 'function') {
          const stat = fs.statfsSync(checkPath);
          const totalBytes = Number(stat.blocks) * Number(stat.bsize);
          const freeBytes = Number(stat.bavail) * Number(stat.bsize);
          const usedBytes = Math.max(0, totalBytes - freeBytes);
          disk = {
            totalGb: parseFloat((totalBytes / 1024 / 1024 / 1024).toFixed(1)),
            usedGb: parseFloat((usedBytes / 1024 / 1024 / 1024).toFixed(1)),
            freeGb: parseFloat((freeBytes / 1024 / 1024 / 1024).toFixed(1)),
            percent: totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0
          };
        }
      } catch (e) {}

      // 3. Network Bandwidth Metrics
      let rxBytes = 0;
      let txBytes = 0;
      try {
        if (fs.existsSync('/proc/net/dev')) {
          const lines = fs.readFileSync('/proc/net/dev', 'utf8').split('\n');
          for (const line of lines) {
            if (!line.includes(':')) continue;
            const [iface, data] = line.split(':');
            if (iface.trim() === 'lo') continue;
            const parts = data.trim().split(/\s+/);
            rxBytes += parseInt(parts[0], 10) || 0;
            txBytes += parseInt(parts[8], 10) || 0;
          }
        }
      } catch (e) {}

      // Calculate speed delta
      const now = Date.now();
      const elapsedSec = (now - lastBandwidthCheck.time) / 1000;
      if (elapsedSec >= 2 && lastBandwidthCheck.rxBytes > 0) {
        const deltaRx = Math.max(0, rxBytes - lastBandwidthCheck.rxBytes);
        const deltaTx = Math.max(0, txBytes - lastBandwidthCheck.txBytes);
        currentBandwidthSpeed = {
          rxSpeed: formatSpeed(deltaRx / elapsedSec),
          txSpeed: formatSpeed(deltaTx / elapsedSec)
        };
        lastBandwidthCheck = { time: now, rxBytes, txBytes };
      } else if (lastBandwidthCheck.rxBytes === 0 && rxBytes > 0) {
        lastBandwidthCheck = { time: now, rxBytes, txBytes };
      }

      const cpus = os.cpus();
      const uptimeSec = Math.floor(process.uptime());

      // CPU Load Percentage
      let cpuPercent = 0;
      try {
        const load = os.loadavg();
        if (load && load.length > 0 && cpus.length > 0) {
          cpuPercent = Math.min(100, Math.max(0, Math.round((load[0] / cpus.length) * 100)));
        }
      } catch (e) {}

      const stats = {
        users: userCount?.count || 0,
        totalSessions: sessionCount?.count || 0,
        activeSessions: connectedCount?.count || 0,
        totalMessages: msgCount?.count || 0,
        webhookEvents: webhookCount?.count || 0,
        pendingQueueJobs: pendingQueueCount?.count || 0,
        activeMemorySessions: baileysService.sessions.size,
        sessions: {
          total: sessionCount?.count || 0,
          connected: connectedCount?.count || 0
        },
        messages: {
          total: msgCount?.count || 0
        },
        queue: {
          pending: pendingQueueCount?.count || 0
        },
        system: {
          nodeVersion: process.version,
          platform: process.platform,
          uptimeSeconds: uptimeSec,
          uptimeFormatted: formatUptime(uptimeSec),
          cpuUsage: cpuPercent,
          cpuPercent,
          memory: {
            totalMb,
            usedMb,
            freeMb,
            percent: memPercent,
            usagePercent: memPercent,
            rssMb: Math.round(memoryUsage.rss / 1024 / 1024),
            heapUsedMb: Math.round(memoryUsage.heapUsed / 1024 / 1024),
            systemFreeMb: freeMb,
            systemTotalMb: totalMb
          },
          disk: {
            totalGb: disk.totalGb,
            usedGb: disk.usedGb,
            freeGb: disk.freeGb,
            percent: disk.percent,
            usagePercent: disk.percent
          },
          network: {
            rxTotal: formatBytes(rxBytes),
            txTotal: formatBytes(txBytes),
            rxBytes,
            txBytes,
            rxSpeed: currentBandwidthSpeed.rxSpeed,
            txSpeed: currentBandwidthSpeed.txSpeed
          },
          cpusCount: cpus.length,
          cpuModel: cpus[0]?.model || 'Generic Processor'
        }
      };

      if (!isAdmin) {
        delete stats.system;
      }

      // Fetch user subscription details
      let subscription = null;
      try {
        const [userRow] = await query(
          'SELECT id, username, email, role, status, country, phone_number, subscription_plan, trial_ends_at, subscription_ends_at, created_at FROM users WHERE id = ? LIMIT 1',
          [userId]
        );

        if (userRow) {
          const subCheck = checkUserSubscriptionAndStatus(userRow);
          const isUserAdmin = userRow.role === 'admin';
          const plan = userRow.subscription_plan || 'trial';
          const now = new Date();

          let expiresAt = null;
          let daysLeft = null;
          let hoursLeft = null;
          let totalHoursLeft = null;
          let isExpired = false;

          if (!isUserAdmin) {
            if (plan === 'pro') {
              expiresAt = userRow.subscription_ends_at;
            } else {
              expiresAt = userRow.trial_ends_at;
            }

            if (expiresAt) {
              const expDate = new Date(expiresAt);
              const diffMs = expDate.getTime() - now.getTime();
              if (diffMs <= 0) {
                isExpired = true;
                daysLeft = 0;
                hoursLeft = 0;
                totalHoursLeft = 0;
              } else {
                totalHoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
                daysLeft = Math.floor(totalHoursLeft / 24);
                hoursLeft = totalHoursLeft % 24;
              }
            }
          }

          let planDisplayName = '7-Day Free Trial';
          if (isUserAdmin) {
            planDisplayName = 'Administrator (Enterprise Lifetime)';
          } else if (plan === 'pro') {
            planDisplayName = 'Pro Plan (Full Access)';
          } else if (plan === 'free') {
            planDisplayName = 'Free Tier';
          } else if (plan === 'trial') {
            planDisplayName = '7-Day Free Trial';
          } else {
            planDisplayName = plan.toUpperCase() + ' Plan';
          }

          let formattedExp = 'Lifetime Access';
          if (!isUserAdmin) {
            if (expiresAt) {
              formattedExp = getKolkataDateTime(expiresAt);
            } else {
              formattedExp = 'Unlimited / None';
            }
          }

          subscription = {
            userId: userRow.id,
            username: userRow.username,
            email: userRow.email,
            role: userRow.role,
            country: userRow.country,
            plan,
            planName: planDisplayName,
            isAdmin: isUserAdmin,
            status: userRow.status,
            isValid: subCheck.isValid,
            isSuspended: subCheck.isSuspended,
            isExpired: subCheck.isExpired || isExpired,
            reason: subCheck.reason,
            expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
            formattedExpiry: formattedExp,
            daysLeft,
            hoursLeft,
            totalHoursLeft,
            trialStartedAt: userRow.created_at ? getKolkataDateTime(userRow.created_at) : null,
            features: [
              { name: 'WhatsApp Multi-Device Sessions', enabled: true, desc: isUserAdmin ? 'Unlimited Sessions' : (plan === 'pro' ? 'Multi-session' : '1 Session QR Pairing') },
              { name: 'AI Voice & Text Automation (Gemini TTS)', enabled: !isExpired && !subCheck.isSuspended, desc: 'Smart AI Auto-reply & Voice Notes' },
              { name: 'Automated Reminders & Scheduling', enabled: !isExpired && !subCheck.isSuspended, desc: 'Background Cron Scheduler' },
              { name: 'Bulk Broadcast & Live Messaging', enabled: !isExpired && !subCheck.isSuspended, desc: 'Campaign Delivery & Status Sync' },
              { name: '15-Char Alphanumeric REST API & Webhooks', enabled: !isExpired && !subCheck.isSuspended, desc: 'Full External Developer Access' }
            ]
          };
        }
      } catch (subErr) {
        console.error('Error fetching subscription details for dashboard:', subErr);
      }

      stats.subscription = subscription;

      return ApiResponse.success(res, stats, 'Dashboard stats retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch dashboard stats', 500, err.message);
    }
  }

  /**
   * Get list of queue jobs (Pending, Processing, Failed)
   */
  async getQueueJobs(req, res) {
    try {
      const { status = 'PENDING', limit = 50 } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      let sql = 'SELECT * FROM queue_jobs';
      const params = [];
      const whereClauses = [];

      if (!isAdmin) {
        whereClauses.push('session_id IN (SELECT session_id FROM sessions WHERE user_id = ?)');
        params.push(req.user.id);
      }

      if (status && status !== 'ALL') {
        whereClauses.push('status = ?');
        params.push(status);
      }

      if (whereClauses.length > 0) {
        sql += ' WHERE ' + whereClauses.join(' AND ');
      }

      const parsedLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 50));
      sql += ' ORDER BY scheduled_at ASC, priority DESC, id ASC LIMIT ?';
      params.push(parsedLimit);

      const rows = await query(sql, params);
      return ApiResponse.success(res, rows, 'Queue jobs retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch queue jobs: ' + err.message, 500);
    }
  }

  /**
   * Delete or Cancel a specific queue job
   */
  async deleteQueueJob(req, res) {
    try {
      const { id } = req.params;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      if (isAdmin) {
        await query('DELETE FROM queue_jobs WHERE id = ?', [id]);
      } else {
        await query(`
          DELETE q FROM queue_jobs q
          INNER JOIN sessions s ON q.session_id = s.session_id
          WHERE q.id = ? AND s.user_id = ?
        `, [id, req.user.id]);
      }
      return ApiResponse.success(res, null, 'Queue job deleted.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete queue job: ' + err.message, 500);
    }
  }

  /**
   * Clear all completed or failed jobs
   */
  async clearOldJobs(req, res) {
    try {
      const { status = 'COMPLETED' } = req.body;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      if (isAdmin) {
        await query('DELETE FROM queue_jobs WHERE status = ?', [status]);
      } else {
        await query(`
          DELETE q FROM queue_jobs q
          INNER JOIN sessions s ON q.session_id = s.session_id
          WHERE q.status = ? AND s.user_id = ?
        `, [status, req.user.id]);
      }
      return ApiResponse.success(res, null, `Cleared all ${status} jobs.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to clear old jobs: ' + err.message, 500);
    }
  }

  /**
   * Reboot / Restart wa-main server process (Admin only)
   */
  async rebootServer(req, res) {
    try {
      logger.info(`[System Reboot] Admin user "${req.user?.username}" (ID: ${req.user?.id}) initiated server reboot.`);

      // Send response immediately before restarting process
      ApiResponse.success(res, {
        rebooting: true,
        message: 'Application reboot command received. Restarting in 1 second...'
      }, 'Server reboot initiated.');

      // Schedule restart via PM2 / process exit
      setTimeout(() => {
        try {
          const { exec } = require('child_process');
          exec('pm2 restart wa-main', (err) => {
            if (err) {
              logger.warn(`[System Reboot] PM2 exec failed (${err.message}), falling back to process.exit(0)`);
              process.exit(0);
            }
          });
        } catch (e) {
          process.exit(0);
        }
      }, 800);
    } catch (error) {
      logger.error(`[System Reboot Error] ${error.message}`);
      return ApiResponse.error(res, 'Failed to reboot server', 500, error.message);
    }
  }

  /**
   * Get 7-Day User/Admin Usage Analytics (Messages, AI Replies & Broadcast Delivery Rate)
   */
  async getUsageStats(req, res) {
    try {
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id || 1;

      const msgRows = isAdmin
        ? await query(`
            SELECT DATE(created_at) as dt,
                   SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END) as sent_count,
                   SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END) as received_count
            FROM messages
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
            GROUP BY DATE(created_at)
            ORDER BY dt ASC
          `)
        : await query(`
            SELECT DATE(m.created_at) as dt,
                   SUM(CASE WHEN m.from_me = 1 THEN 1 ELSE 0 END) as sent_count,
                   SUM(CASE WHEN m.from_me = 0 THEN 1 ELSE 0 END) as received_count
            FROM messages m
            INNER JOIN sessions s ON m.session_id = s.session_id
            WHERE s.user_id = ? AND m.created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
            GROUP BY DATE(m.created_at)
            ORDER BY dt ASC
          `, [userId]);

      const aiRows = isAdmin
        ? await query(`
            SELECT DATE(created_at) as dt, COUNT(*) as ai_count
            FROM chat_memory
            WHERE role = 'model' AND created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
            GROUP BY DATE(created_at)
          `)
        : await query(`
            SELECT DATE(cm.created_at) as dt, COUNT(*) as ai_count
            FROM chat_memory cm
            INNER JOIN sessions s ON cm.session_id = s.session_id
            WHERE s.user_id = ? AND cm.role = 'model' AND cm.created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
            GROUP BY DATE(cm.created_at)
          `, [userId]);

      const [bStats] = isAdmin
        ? await query(`
            SELECT COUNT(*) as total_campaigns,
                   COALESCE(SUM(total_recipients), 0) as total_recipients,
                   COALESCE(SUM(success_count), 0) as total_sent,
                   COALESCE(SUM(fail_count), 0) as total_failed
            FROM broadcast_history
          `)
        : await query(`
            SELECT COUNT(*) as total_campaigns,
                   COALESCE(SUM(total_recipients), 0) as total_recipients,
                   COALESCE(SUM(success_count), 0) as total_sent,
                   COALESCE(SUM(fail_count), 0) as total_failed
            FROM broadcast_history
            WHERE user_id = ?
          `, [userId]);

      const msgMap = new Map();
      for (const r of msgRows || []) {
        const key = r.dt instanceof Date ? r.dt.toISOString().slice(0, 10) : String(r.dt).slice(0, 10);
        msgMap.set(key, { sent: Number(r.sent_count || 0), received: Number(r.received_count || 0) });
      }
      const aiMap = new Map();
      for (const r of aiRows || []) {
        const key = r.dt instanceof Date ? r.dt.toISOString().slice(0, 10) : String(r.dt).slice(0, 10);
        aiMap.set(key, Number(r.ai_count || 0));
      }

      const daily = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10);
        const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const m = msgMap.get(key) || { sent: 0, received: 0 };
        daily.push({
          date: key,
          label,
          sent: m.sent,
          received: m.received,
          aiReplies: aiMap.get(key) || 0
        });
      }

      const totalSent = Number(bStats?.total_sent || 0);
      const totalFailed = Number(bStats?.total_failed || 0);
      const totalProcessed = totalSent + totalFailed;
      const deliveryRate = totalProcessed > 0 ? Math.round((totalSent / totalProcessed) * 100) : 100;

      return ApiResponse.success(res, {
        daily,
        broadcast: {
          totalCampaigns: Number(bStats?.total_campaigns || 0),
          totalRecipients: Number(bStats?.total_recipients || 0),
          totalSent,
          totalFailed,
          deliveryRate
        }
      }, 'Usage stats retrieved.');
    } catch (error) {
      return ApiResponse.error(res, 'Failed to fetch usage stats', 500, error.message);
    }
  }
}

module.exports = new DashboardController();
