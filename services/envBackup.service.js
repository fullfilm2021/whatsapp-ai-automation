const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const logger = require('../utils/logger') || require('../config/logger');

class EnvBackupService {
  constructor() {
    this.envPath = path.resolve(process.cwd(), '.env');
    this.statePath = path.resolve(process.cwd(), 'storage', 'env_backup_state.json');
    this.receiverEmail = process.env.BACKUP_RECEIVER_EMAIL || 'theavinandanjana@gmail.com';
    this.debounceTimer = null;
    this.isChecking = false;
  }

  /**
   * Initialize file watcher and periodic health checker
   */
  init() {
    try {
      if (!fs.existsSync(this.envPath)) {
        logger.warn('[EnvBackup] .env file not found. Auto-backup watcher idle.');
        return;
      }

      // 1. Initial State Check
      this.checkAndBackup(false).catch(err => {
        logger.warn(`[EnvBackup] Initial check failed: ${err.message}`);
      });

      // 2. Setup Native fs.watch on .env
      try {
        fs.watch(this.envPath, (eventType) => {
          if (eventType === 'change' || eventType === 'rename') {
            this.triggerDebouncedCheck();
          }
        });
        logger.info('[EnvBackup] Real-time .env file watcher activated.');
      } catch (watchErr) {
        logger.warn(`[EnvBackup] fs.watch setup error: ${watchErr.message}. Fallback to periodic ticker.`);
      }

      // 3. Fallback Ticker (every 60 seconds) in case atomic writes bypass fs.watch
      setInterval(() => {
        this.checkAndBackup(false).catch(() => {});
      }, 60000);

    } catch (e) {
      logger.error(`[EnvBackup] Failed to initialize service: ${e.message}`);
    }
  }

  /**
   * Debounce rapid multi-write events
   */
  triggerDebouncedCheck() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.checkAndBackup(true).catch(err => {
        logger.error(`[EnvBackup] Debounced backup error: ${err.message}`);
      });
    }, 3000); // 3-second debounce
  }

  /**
   * Calculate SHA-256 hash of file content
   */
  getHash(content) {
    return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  }

  /**
   * Load last saved state from disk
   */
  loadState() {
    try {
      if (fs.existsSync(this.statePath)) {
        const raw = fs.readFileSync(this.statePath, 'utf8');
        return JSON.parse(raw);
      }
    } catch {
      // Ignore parse error
    }
    return { lastHash: null, lastBackupAt: null, totalBackups: 0 };
  }

  /**
   * Save state to disk
   */
  saveState(state) {
    try {
      const dir = path.dirname(this.statePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf8');
    } catch (e) {
      logger.warn(`[EnvBackup] Could not save state: ${e.message}`);
    }
  }

  /**
   * Inspect .env and trigger email if modified
   */
  async checkAndBackup(isExplicitChange = false) {
    if (this.isChecking) return;
    this.isChecking = true;

    try {
      if (!fs.existsSync(this.envPath)) return;

      const content = fs.readFileSync(this.envPath, 'utf8');
      if (!content || content.trim().length === 0) return;

      const currentHash = this.getHash(content);
      const state = this.loadState();

      // If hash matches last backup, no change detected
      if (state.lastHash === currentHash && !isExplicitChange) {
        return;
      }

      // If state is empty (first run) and not explicit, save baseline
      if (!state.lastHash && !isExplicitChange) {
        logger.info(`[EnvBackup] Baseline .env registered (SHA: ${currentHash.substring(0, 10)}...).`);
        state.lastHash = currentHash;
        state.lastBackupAt = new Date().toISOString();
        this.saveState(state);
        return;
      }

      // Hash has changed or first explicit backup requested!
      logger.info(`[EnvBackup] 🔔 .env modification detected! (New SHA: ${currentHash.substring(0, 10)}...). Dispatching email to ${this.receiverEmail}...`);

      const sent = await this.sendEmail(content, currentHash);
      if (sent) {
        state.lastHash = currentHash;
        state.lastBackupAt = new Date().toISOString();
        state.totalBackups = (state.totalBackups || 0) + 1;
        this.saveState(state);
        logger.info(`✓ [EnvBackup] Backup email successfully delivered to ${this.receiverEmail}! Total backups: ${state.totalBackups}`);
      }
    } finally {
      this.isChecking = false;
    }
  }

  /**
   * Create Nodemailer transporter with priority to aaPanel Mail Server & local Postfix
   */
  createTransporter() {
    const host = process.env.SMTP_HOST || '127.0.0.1';
    const port = parseInt(process.env.SMTP_PORT, 10) || 587;
    const user = process.env.SMTP_USER || 'no-reply@avinandan.com';
    const pass = process.env.SMTP_PASS || 'Kolkata99@';
    const secure = (port === 465 || process.env.SMTP_SECURE === 'true');

    return nodemailer.createTransport({
      host: host,
      port: port,
      secure: secure,
      auth: {
        user: user.trim(),
        pass: pass.trim()
      },
      tls: {
        rejectUnauthorized: false
      }
    });
  }

  /**
   * Send backup email via Nodemailer
   */
  async sendEmail(content, hash) {
    const smtpUser = process.env.SMTP_USER || 'no-reply@avinandan.com';
    const receiver = process.env.BACKUP_RECEIVER_EMAIL || this.receiverEmail || 'theavinandanjana@gmail.com';

    try {
      const transporter = this.createTransporter();

      const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      const dateFileStr = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `.env_backup_${dateFileStr}.txt`;

      const lineCount = content.split('\n').length;
      const byteSize = Buffer.byteLength(content, 'utf8');

      const mailOptions = {
        from: `"Avinandan eServices" <${smtpUser}>`,
        to: receiver,
        subject: `🔒 [wa-main] .env Auto-Backup Alert - (${nowStr})`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 650px; margin: 0 auto; background: #0f172a; color: #f8fafc; border-radius: 12px; overflow: hidden; border: 1px solid #334155;">
            <div style="background: linear-gradient(135deg, #2563eb, #7c3aed); padding: 24px; text-align: center;">
              <h2 style="margin: 0; color: #ffffff; font-size: 20px; font-weight: 700; letter-spacing: -0.5px;">⚡ wa-main Production Security Hub</h2>
              <p style="margin: 6px 0 0 0; color: #e2e8f0; font-size: 14px;">Automated .env On-Change Backup Notification</p>
            </div>
            
            <div style="padding: 24px;">
              <div style="background: rgba(30, 41, 59, 0.7); border-radius: 8px; padding: 16px; border: 1px solid #334155; margin-bottom: 20px;">
                <p style="margin: 0 0 10px 0; color: #94a3b8; font-size: 13px; text-transform: uppercase; font-weight: 600; letter-spacing: 0.5px;">Change Metadata</p>
                <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #f1f5f9;">
                  <tr>
                    <td style="padding: 6px 0; color: #94a3b8; width: 140px;">Timestamp (IST):</td>
                    <td style="padding: 6px 0; font-weight: 600;">${nowStr}</td>
                  </tr>
                  <tr>
                    <td style="padding: 6px 0; color: #94a3b8;">SHA-256 Hash:</td>
                    <td style="padding: 6px 0; font-family: monospace; color: #38bdf8;">${hash}</td>
                  </tr>
                  <tr>
                    <td style="padding: 6px 0; color: #94a3b8;">File Statistics:</td>
                    <td style="padding: 6px 0;">${lineCount} lines (${(byteSize / 1024).toFixed(2)} KB)</td>
                  </tr>
                  <tr>
                    <td style="padding: 6px 0; color: #94a3b8;">Target Email:</td>
                    <td style="padding: 6px 0; color: #4ade80;">${receiver}</td>
                  </tr>
                </table>
              </div>

              <div style="background: #1e293b; border-left: 4px solid #10b981; padding: 14px 18px; border-radius: 0 8px 8px 0; margin-bottom: 20px;">
                <p style="margin: 0; font-size: 14px; color: #e2e8f0; line-height: 1.5;">
                  <strong>✓ Backup Attached:</strong> আপনার সংশোধিত <code>.env</code> ফাইলটির সম্পূর্ণ কপি এই ইমেলের সাথে <strong><code>${filename}</code></strong> হিসেবে অ্যাটাচ করা হয়েছে।
                </p>
              </div>

              <p style="margin: 0 0 8px 0; color: #94a3b8; font-size: 12px;">Security Notice: This automated notification was generated by the wa-main real-time configuration guardian on server <code>129.121.133.24</code>.</p>
            </div>
            
            <div style="background: #020617; padding: 14px 24px; text-align: center; border-top: 1px solid #1e293b;">
              <p style="margin: 0; color: #64748b; font-size: 12px;">Avinandan eServices • WhatsApp Automation & AI Platform</p>
            </div>
          </div>
        `,
        attachments: [
          {
            filename: filename,
            content: content,
            contentType: 'text/plain'
          }
        ]
      };

      const info = await transporter.sendMail(mailOptions);
      logger.info(`[EnvBackup] Email sent successfully: ${info.messageId}`);
      return true;
    } catch (err) {
      logger.error(`[EnvBackup] Failed to send email via SMTP: ${err.message}`);
      return false;
    }
  }

  /**
   * Force manual backup test
   */
  async forceBackupNow() {
    return this.checkAndBackup(true);
  }
}

module.exports = new EnvBackupService();
