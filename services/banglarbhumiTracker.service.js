/**
 * Banglarbhumi RoR & PI Application Tracker & Auto-Delivery Service
 * Periodically polls BL&LRO digital signature status and auto-delivers signed PDFs to WhatsApp
 */

const { query } = require('../config/database');
const logger = require('../utils/logger');
const fs = require('fs');
const path = require('path');

class BanglarbhumiTrackerService {
  constructor() {
    this.cronInterval = null;
    this.isChecking = false;
    this.checkIntervalMs = 4 * 60 * 60 * 1000; // 4 hours default
    this.tableInitialized = false;
  }

  /**
   * Auto-create database table if not exists
   */
  async initTable() {
    if (this.tableInitialized) return;
    try {
      const sql = `
        CREATE TABLE IF NOT EXISTS banglarbhumi_applications (
          id INT AUTO_INCREMENT PRIMARY KEY,
          urn VARCHAR(100) NOT NULL UNIQUE,
          service_type VARCHAR(20) NOT NULL DEFAULT 'ROR',
          customer_phone VARCHAR(50) NOT NULL,
          primary_jid VARCHAR(100) NOT NULL,
          session_id VARCHAR(100) DEFAULT NULL,
          applicant_name VARCHAR(150) DEFAULT NULL,
          guardian_name VARCHAR(150) DEFAULT NULL,
          district_name VARCHAR(100) DEFAULT NULL,
          block_name VARCHAR(100) DEFAULT NULL,
          mouza_name VARCHAR(150) DEFAULT NULL,
          jl_no VARCHAR(50) DEFAULT NULL,
          khatian_or_plot VARCHAR(50) DEFAULT NULL,
          status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
          fee VARCHAR(50) DEFAULT '0',
          pdf_path TEXT DEFAULT NULL,
          applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_checked_at DATETIME DEFAULT NULL,
          delivered_at DATETIME DEFAULT NULL,
          check_count INT DEFAULT 0,
          last_error TEXT DEFAULT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_status (status),
          INDEX idx_customer (customer_phone),
          INDEX idx_urn (urn)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `;
      await query(sql);
      this.tableInitialized = true;
      logger.info('✓ [Banglarbhumi Tracker] Table `banglarbhumi_applications` ready.');
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker initTable Error]: ${err.message}`);
    }
  }

  /**
   * Register or update an application in the tracker
   */
  async registerApplication(data = {}) {
    await this.initTable();
    try {
      const {
        urn,
        serviceType = 'ROR',
        customerPhone,
        primaryJid,
        sessionId,
        applicantName,
        guardianName,
        districtName,
        blockName,
        mouzaName,
        jlNo,
        khatianOrPlot,
        fee = '0'
      } = data;

      if (!urn) return { success: false, message: 'URN is required' };

      const cleanUrn = urn.trim().toUpperCase();
      const cleanPhone = String(customerPhone || '').replace(/\D/g, '');
      const cleanJid = primaryJid || (cleanPhone ? `${cleanPhone}@s.whatsapp.net` : '');

      const sql = `
        INSERT INTO banglarbhumi_applications (
          urn, service_type, customer_phone, primary_jid, session_id,
          applicant_name, guardian_name, district_name, block_name, mouza_name,
          jl_no, khatian_or_plot, fee, status, applied_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NOW())
        ON DUPLICATE KEY UPDATE
          session_id = VALUES(session_id),
          customer_phone = VALUES(customer_phone),
          primary_jid = VALUES(primary_jid),
          applicant_name = IF(VALUES(applicant_name) IS NOT NULL, VALUES(applicant_name), applicant_name),
          status = IF(status = 'DELIVERED', 'DELIVERED', 'PENDING'),
          updated_at = NOW();
      `;

      await query(sql, [
        cleanUrn,
        serviceType.toUpperCase(),
        cleanPhone,
        cleanJid,
        sessionId || null,
        applicantName || null,
        guardianName || null,
        districtName || null,
        blockName || null,
        mouzaName || null,
        jlNo || null,
        khatianOrPlot || null,
        String(fee || '0')
      ]);

      logger.info(`[Banglarbhumi Tracker] Successfully registered application ${cleanUrn} for +${cleanPhone}`);
      return { success: true, urn: cleanUrn };
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker register Error]: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /**
   * Check all pending applications and deliver signed PDFs
   */
  async checkPendingApplications(options = {}) {
    if (this.isChecking) {
      logger.info('[Banglarbhumi Tracker] Check cycle already running, skipping.');
      return { running: true };
    }
    this.isChecking = true;

    const summary = {
      totalPending: 0,
      checked: 0,
      delivered: 0,
      rejected: 0,
      stillPending: 0,
      errors: 0
    };

    try {
      await this.initTable();
      const pendingApps = await query(
        `SELECT * FROM banglarbhumi_applications WHERE status = 'PENDING' ORDER BY applied_at ASC LIMIT 25`
      );

      summary.totalPending = pendingApps.length;
      if (pendingApps.length === 0) {
        logger.info('[Banglarbhumi Tracker] No pending applications to check.');
        this.isChecking = false;
        return summary;
      }

      logger.info(`[Banglarbhumi Tracker] Starting check cycle for ${pendingApps.length} pending applications...`);
      const banglarbhumiService = require('./banglarbhumi.service');
      const baileysService = require('./baileys.service');

      for (const app of pendingApps) {
        summary.checked++;
        try {
          // Polite rate limit delay (3.5s) between portal requests to protect citizen account
          await new Promise(r => setTimeout(r, 3500));

          logger.info(`[Banglarbhumi Tracker] Checking status for URN: ${app.urn} (+${app.customer_phone})...`);
          const res = await banglarbhumiService.downloadSignedPdf(app.urn, { forceRefresh: true });

          if (res.sessionExpired) {
            logger.warn('[Banglarbhumi Tracker] Citizen session expired during check cycle. Triggering login OTP...');
            await banglarbhumiService.triggerLoginOtp().catch(() => {});
            summary.errors++;
            break; // Stop current batch if session expired
          }

          if (res.success && res.status === 'SIGNED' && res.pdfPath && fs.existsSync(res.pdfPath)) {
            // Document digitally signed by BL&LRO! Auto-deliver to customer
            const d = res.data || {};
            const docTitle = app.service_type === 'PI'
              ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ইনফরমেশন (Signed PI)'
              : (app.service_type === 'PLM' ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ম্যাপ (Signed PLM)' : 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত পর্চা (Signed RoR)');

            const applicantText = (app.applicant_name || d.applicant_name) ? `👤 আবেদনকারী: *${app.applicant_name || d.applicant_name}*\n` : '';
            const locText = (app.mouza_name || d.mouza_name) ? `📍 মৌজা: *${app.mouza_name || d.mouza_name}* (জে.এল. ${app.jl_no || d.jl_no || '-'})\n🏢 ব্লক: *${app.block_name || d.block_name || '-'}* | জেলা: *${app.district_name || d.dist_name || '-'}\n` : '';
            const propText = app.khatian_or_plot ? (app.service_type === 'PI' ? `🏷️ দাগ নং: *${app.khatian_or_plot}*\n` : `📜 খতিয়ান নং: *${app.khatian_or_plot}*\n`) : '';
            const appliedDate = app.applied_at ? new Date(app.applied_at).toLocaleDateString('bn-BD') : '';
            const appliedDateText = appliedDate ? `🗓️ আবেদনের তারিখ: *${appliedDate}*\n` : '';

            const caption = `📄 *বাংলার ভূমি - ${docTitle}*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: BL&LRO অফিস কর্তৃক সফলভাবে স্বাক্ষরিত ও অনুমোদিত\n📋 আবেদন নম্বর (URN): *${app.urn}*\n${applicantText}${locText}${propText}${appliedDateText}\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য মূল ডিজিটাল স্বাক্ষরিত অফিসিয়াল কপি সংযুক্ত করা হলো।_\n\nPowered by *Avinandan eServices*`;

            const activeSock = baileysService.getAnyActiveSocket(app.session_id);
            const activeSessionId = activeSock ? activeSock.sessionId : null;
            if (!activeSessionId) {
              logger.warn(`[Banglarbhumi Tracker] No connected WhatsApp session found to deliver ${app.urn}. Will retry next cycle.`);
              summary.errors++;
              continue;
            }
            const fileName = `${app.urn}_Signed.pdf`;

            await baileysService.sendMediaMessage(
              activeSessionId,
              app.primary_jid,
              'document',
              res.pdfPath,
              caption,
              fileName
            );

            // Update database record to DELIVERED
            await query(
              `UPDATE banglarbhumi_applications SET status = 'DELIVERED', delivered_at = NOW(), pdf_path = ?, check_count = check_count + 1 WHERE id = ?`,
              [res.pdfPath, app.id]
            );

            logger.info(`✓ [Banglarbhumi Tracker Delivered] ${app.urn} successfully delivered to ${app.primary_jid}`);
            summary.delivered++;

            // Send Real-Time Notification to Admin (918016181551)
            try {
              const adminCaption = `🔔 *[স্বয়ংক্রিয় পর্চা ডেলিভারি সম্পন্ন]*\n━━━━━━━━━━━━━━━━━━━━━\n👤 গ্রাহক: +${app.customer_phone}\n📋 URN: *${app.urn}*\n📍 মৌজা: ${app.mouza_name || '-'} (JL ${app.jl_no || '-'})\n📜 খতিয়ান/দাগ: ${app.khatian_or_plot || '-'}\n\nগ্রাহকের হোয়াটসঅ্যাপে অফিসিয়াল সই করা PDF সফলভাবে পাঠিয়ে দেওয়া হয়েছে।`;
              await baileysService.sendTextMessage(activeSessionId, '918016181551@s.whatsapp.net', adminCaption);
            } catch (_) {}

          } else if (res.status === 'REJECTED') {
            await query(
              `UPDATE banglarbhumi_applications SET status = 'REJECTED', check_count = check_count + 1, last_checked_at = NOW() WHERE id = ?`,
              [app.id]
            );
            const rejSock = baileysService.getAnyActiveSocket(app.session_id);
            const rejSessionId = rejSock ? rejSock.sessionId : null;
            const rejMsg = `⚠️ *বাংলার ভূমি নোটিফিকেশন*\n━━━━━━━━━━━━━━━━━━━━━\nআপনার আবেদনটি (URN: *${app.urn}*) BL&LRO অফিস থেকে বাতিল (Rejected) করা হয়েছে।\n\nঅনুগ্রহ করে সংশ্লিষ্ট BL&LRO অফিসে যোগাযোগ করুন অথবা তথ্যের সংশোধন করে পুনরায় আবেদন করুন।`;
            if (rejSessionId) { await baileysService.sendTextMessage(rejSessionId, app.primary_jid, rejMsg); }
            logger.info(`[Banglarbhumi Tracker] ${app.urn} was REJECTED by BL&LRO office.`);
            summary.rejected++;

          } else {
            // Still Pending ('N')
            await query(
              `UPDATE banglarbhumi_applications SET last_checked_at = NOW(), check_count = check_count + 1 WHERE id = ?`,
              [app.id]
            );
            summary.stillPending++;
          }

        } catch (itemErr) {
          logger.error(`[Banglarbhumi Tracker Item Error ${app.urn}]: ${itemErr.message}`);
          await query(
            `UPDATE banglarbhumi_applications SET last_checked_at = NOW(), last_error = ? WHERE id = ?`,
            [itemErr.message.substring(0, 500), app.id]
          ).catch(() => {});
          summary.errors++;
        }
      }
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker Fatal Error]: ${err.message}`);
    } finally {
      this.isChecking = false;
    }

    logger.info(`[Banglarbhumi Tracker] Check cycle complete: Checked ${summary.checked}, Delivered: ${summary.delivered}, Still Pending: ${summary.stillPending}`);
    return summary;
  }

  /**
   * Start recurring background cron watcher
   */
  startCron(intervalMs = 4 * 60 * 60 * 1000) {
    if (this.cronInterval) clearInterval(this.cronInterval);
    this.checkIntervalMs = intervalMs;
    this.initTable().catch(() => {});

    // Initial check 3 minutes after server boot
    setTimeout(() => {
      this.checkPendingApplications().catch(() => {});
    }, 3 * 60 * 1000);

    // Periodic schedule
    this.cronInterval = setInterval(() => {
      this.checkPendingApplications().catch(() => {});
    }, this.checkIntervalMs);

    logger.info(`⏰ [Banglarbhumi Tracker Cron] Initialized background watcher (Interval: ${(intervalMs / (1000 * 60 * 60)).toFixed(1)} hrs)`);
  }

  /**
   * Get Tracker summary statistics for admin reporting
   */
  async getTrackerSummary() {
    await this.initTable();
    try {
      const rows = await query(`
        SELECT 
          COUNT(*) as total,
          COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) as pending,
          COALESCE(SUM(CASE WHEN status = 'DELIVERED' THEN 1 ELSE 0 END), 0) as delivered,
          COALESCE(SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END), 0) as rejected,
          COALESCE(SUM(CASE WHEN status = 'DELIVERED' AND DATE(delivered_at) = CURDATE() THEN 1 ELSE 0 END), 0) as delivered_today
        FROM banglarbhumi_applications
      `);
      return rows[0] || {};
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker Summary Error]: ${err.message}`);
      return {};
    }
  }

  /**
   * List recent applications
   */
  async getRecentApplications(limit = 10) {
    await this.initTable();
    try {
      const rows = await query(`
        SELECT id, urn, service_type, customer_phone, applicant_name,
               mouza_name, block_name, khatian_or_plot, status, applied_at, delivered_at, check_count
        FROM banglarbhumi_applications
        ORDER BY id DESC
        LIMIT ?
      `, [limit]);
      return rows || [];
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker getRecent Error]: ${err.message}`);
      return [];
    }
  }

  /**
   * Get paginated applications with search, status filtering, and stats summary
   */
  async getApplications({ limit = 50, offset = 0, search = '', status = '' } = {}) {
    await this.initTable();
    try {
      const lmt = Math.max(1, Math.min(parseInt(limit, 10) || 50, 100));
      const off = Math.max(0, parseInt(offset, 10) || 0);

      const conditions = [];
      const params = [];

      if (search && search.trim()) {
        const s = `%${search.trim()}%`;
        conditions.push(`(urn LIKE ? OR customer_phone LIKE ? OR applicant_name LIKE ? OR mouza_name LIKE ? OR khatian_or_plot LIKE ?)`);
        params.push(s, s, s, s, s);
      }

      if (status && status.trim() && status.toUpperCase() !== 'ALL') {
        conditions.push(`status = ?`);
        params.push(status.trim().toUpperCase());
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const rows = await query(
        `SELECT id, urn, service_type, customer_phone, primary_jid, session_id,
                applicant_name, guardian_name, district_name, block_name, mouza_name,
                jl_no, khatian_or_plot, status, fee, pdf_path,
                applied_at, last_checked_at, delivered_at, check_count, last_error, created_at, updated_at
         FROM banglarbhumi_applications
         ${whereClause}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`,
        [...params, lmt, off]
      );

      const countRows = await query(
        `SELECT COUNT(*) as total FROM banglarbhumi_applications ${whereClause}`,
        params
      );
      const total = countRows?.[0]?.total || 0;
      const summary = await this.getTrackerSummary();

      const applications = (rows || []).map(r => {
        const hasPdf = Boolean(r.pdf_path && fs.existsSync(r.pdf_path));
        return {
          ...r,
          hasPdf,
          pdfDownloadUrl: `/api/banglarbhumi/signed-pdf?appliNo=${encodeURIComponent(r.urn)}&download=true`
        };
      });

      return { total, summary, applications };
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker getApplications Error]: ${err.message}`);
      return { total: 0, summary: {}, applications: [] };
    }
  }

  /**
   * Delete an application by ID
   */
  async deleteApplication(id) {
    await this.initTable();
    try {
      await query(`DELETE FROM banglarbhumi_applications WHERE id = ?`, [id]);
      return true;
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker delete Error]: ${err.message}`);
      return false;
    }
  }

  /**
   * Check a single application immediately
   */
  async checkSingleApplication(urnOrId) {
    await this.initTable();
    try {
      const rows = await query(
        `SELECT * FROM banglarbhumi_applications WHERE urn = ? OR id = ? LIMIT 1`,
        [urnOrId, urnOrId]
      );
      if (rows.length === 0) return { success: false, message: 'Application not found' };

      const app = rows[0];
      const banglarbhumiService = require('./banglarbhumi.service');
      const res = await banglarbhumiService.downloadSignedPdf(app.urn, { forceRefresh: true });

      if (res.success && res.status === 'SIGNED' && res.pdfPath && fs.existsSync(res.pdfPath)) {
        await query(
          `UPDATE banglarbhumi_applications SET status = 'SIGNED', pdf_path = ?, check_count = check_count + 1, last_checked_at = NOW() WHERE id = ?`,
          [res.pdfPath, app.id]
        );
        return { success: true, status: 'SIGNED', message: 'ডকুমেন্টটি ডিজিটাল সাইন করা হয়েছে!', pdfPath: res.pdfPath };
      } else if (res.status === 'REJECTED') {
        await query(
          `UPDATE banglarbhumi_applications SET status = 'REJECTED', check_count = check_count + 1, last_checked_at = NOW() WHERE id = ?`,
          [app.id]
        );
        return { success: true, status: 'REJECTED', message: 'আবেদনটি বাতিল (Rejected) করা হয়েছে।' };
      } else {
        await query(
          `UPDATE banglarbhumi_applications SET last_checked_at = NOW(), check_count = check_count + 1 WHERE id = ?`,
          [app.id]
        );
        return { success: true, status: 'PENDING', message: res.message || 'এখনও সাইন সম্পন্ন হয়নি (Pending)।' };
      }
    } catch (err) {
      logger.error(`[Banglarbhumi Tracker checkSingle Error]: ${err.message}`);
      return { success: false, message: err.message };
    }
  }
}

module.exports = new BanglarbhumiTrackerService();

