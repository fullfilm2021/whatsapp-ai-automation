/**
 * Media Processing & Storage Service
 * Handles image optimization, thumbnail generation, media history DB tracking, and file cleanup
 */

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { query } = require('../config/database');
const appConfig = require('../config/app');
const logger = require('../utils/logger');

class MediaService {
  /**
   * Save upload metadata & generate image thumbnail if applicable
   */
  async processAndSaveMedia(sessionId, file) {
    const filePath = file.path;
    const fileName = file.filename;
    const originalName = file.originalname;
    const mimeType = file.mimetype;
    const fileSize = file.size;
    const relPath = path.relative(appConfig.paths.uploads, filePath).replace(/\\/g, '/');
    const publicUrl = `${appConfig.url}/uploads/${relPath}`;

    let effectiveFilePath = filePath;
    let effectiveFileSize = fileSize;

    // Compress image if PNG/JPG/WEBP
    if (mimeType.startsWith('image/') && !mimeType.includes('gif')) {
      try {
        const fileDir = path.dirname(filePath);
        const compressedPath = path.join(fileDir, `compressed-${fileName}`);
        await sharp(filePath)
          .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toFile(compressedPath);

        const compStat = fs.statSync(compressedPath);
        if (compStat.size < fileSize) {
          // Replace original with optimized version safely without data loss
          try {
            fs.copyFileSync(compressedPath, filePath);
            try { fs.unlinkSync(compressedPath); } catch (_) {}
            effectiveFileSize = compStat.size;
          } catch (cErr) {
            logger.warn(`Could not overwrite original with compressed image: ${cErr.message}`);
          }
        } else {
          // If compression was larger, remove temporary compressed file
          try { fs.unlinkSync(compressedPath); } catch (_) {}
        }
      } catch (err) {
        logger.error(`Image compression failed: ${err.message}`);
      }
    }

    // Insert record in media_history table
    const result = await query(
      `INSERT INTO media_history (session_id, file_name, original_name, mime_type, file_size, storage_path, public_url)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [sessionId, fileName, originalName, mimeType, effectiveFileSize, effectiveFilePath, publicUrl]
    );

    return {
      id: result.insertId,
      fileName,
      originalName,
      mimeType,
      fileSize: effectiveFileSize,
      publicUrl,
      storagePath: filePath
    };
  }

  /**
   * Auto-cleanup temporary upload files older than retention days
   */
  async cleanupOldMedia(retentionDays = 30) {
    try {
      const sql = `SELECT id, storage_path FROM media_history WHERE created_at < NOW() - INTERVAL ? DAY`;
      const records = await query(sql, [retentionDays]);

      for (const rec of records) {
        if (fs.existsSync(rec.storage_path)) {
          fs.unlinkSync(rec.storage_path);
        }
      }

      if (records.length > 0) {
        await query(`DELETE FROM media_history WHERE created_at < NOW() - INTERVAL ? DAY`, [retentionDays]);
        logger.info(`Cleaned up ${records.length} expired media files older than ${retentionDays} days.`);
      }
    } catch (err) {
      logger.error(`Media cleanup failed: ${err.message}`);
    }
  }

  /**
   * Delete files inside a directory older than maxAgeDays (skips .gitkeep and subdirectories)
   */
  cleanupDirectoryOlderThan(dirPath, maxAgeDays) {
    let deletedCount = 0;
    try {
      if (!fs.existsSync(dirPath)) return 0;
      const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name === '.gitkeep') continue;
        const fullPath = path.join(dirPath, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          if (stat.mtimeMs < cutoffMs) {
            fs.unlinkSync(fullPath);
            deletedCount++;
          }
        } catch (_) {}
      }
    } catch (err) {
      logger.warn(`[Retention] Directory cleanup warning (${dirPath}): ${err.message}`);
    }
    return deletedCount;
  }

  /**
   * Automated data & temporary storage retention cleanup
   */
  async runRetentionCleanup() {
    await this.cleanupOldMedia(30);

    const dirRules = [
      { dir: path.join(appConfig.paths.uploads, 'temp'), days: 3 },
      { dir: path.join(appConfig.paths.uploads, 'tts_temp'), days: 3 },
      { dir: path.join(appConfig.paths.uploads, 'ai_generated'), days: 14 }
    ];

    let totalFilesDeleted = 0;
    for (const rule of dirRules) {
      totalFilesDeleted += this.cleanupDirectoryOlderThan(rule.dir, rule.days);
    }

    const dbRules = [
      { name: 'ai_usage_logs', sql: 'DELETE FROM ai_usage_logs WHERE created_at < NOW() - INTERVAL 90 DAY' },
      { name: 'queue_jobs', sql: "DELETE FROM queue_jobs WHERE status IN ('completed', 'failed') AND created_at < NOW() - INTERVAL 30 DAY" },
      { name: 'webhook_logs', sql: 'DELETE FROM webhook_logs WHERE created_at < NOW() - INTERVAL 30 DAY' }
    ];

    let totalRowsDeleted = 0;
    for (const rule of dbRules) {
      try {
        const res = await query(rule.sql);
        if (res && res.affectedRows) totalRowsDeleted += res.affectedRows;
      } catch (_) {}
    }

    if (totalFilesDeleted > 0 || totalRowsDeleted > 0) {
      logger.info(`🧹 [Retention Cleanup] Removed ${totalFilesDeleted} expired temp/cache files and ${totalRowsDeleted} old log/job rows.`);
    }
  }
}

module.exports = new MediaService();
