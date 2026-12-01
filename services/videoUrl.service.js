/**
 * Video URL Detection, Fetcher & Gemini Multimodal Analyzer Service
 * Automatically detects YouTube, Facebook & Instagram video/reel URLs in WhatsApp messages,
 * downloads short video/audio clips using yt-dlp, sends them to Gemini for multimodal visual & auditory analysis,
 * and rigorously guarantees temporary file cleanup from the server after processing.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const axios = require('axios');
const logger = require('../utils/logger');
const geminiService = require('./gemini.service');

class VideoUrlService {
  constructor() {
    this.youtubeRegex = /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})(?:[^\s]*)/i;
    this.facebookRegex = /(?:https?:\/\/)?(?:www\.|m\.|web\.)?(?:facebook\.com\/(?:reel\/|watch\/\?v=|videos\/|[^/]+\/videos\/|share\/[vr]\/|story\.php\?)|fb\.watch\/|fb\.com\/(?:reel\/|share\/))([a-zA-Z0-9_.-]+)(?:[^\s]*)/i;
    this.instagramRegex = /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:reel|p|tv)\/([a-zA-Z0-9_.-]+)(?:[^\s]*)/i;
  }

  /**
   * Check if a message contains a supported video URL
   * @param {string} text 
   * @returns {boolean}
   */
  isVideoUrl(text) {
    if (!text || typeof text !== 'string') return false;
    return this.youtubeRegex.test(text) || this.facebookRegex.test(text) || this.instagramRegex.test(text);
  }

  /**
   * Extract video URL and clean user query from text
   * @param {string} text 
   * @returns {{ url: string, platform: string, id: string|null, cleanPrompt: string } | null}
   */
  extractVideoInfo(text) {
    if (!text || typeof text !== 'string') return null;

    let match = text.match(this.youtubeRegex);
    let platform = 'youtube';
    let videoId = match ? match[1] : null;

    if (!match) {
      match = text.match(this.facebookRegex);
      platform = 'facebook';
      videoId = match ? match[1] : null;
    }

    if (!match) {
      match = text.match(this.instagramRegex);
      platform = 'instagram';
      videoId = match ? match[1] : null;
    }

    if (!match) return null;

    let rawUrl = match[0];
    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
      rawUrl = 'https://' + rawUrl;
    }

    // Clean user query by removing the URL
    let cleanPrompt = text.replace(match[0], '').replace(/\s+/g, ' ').trim();
    if (!cleanPrompt || cleanPrompt.length < 2) {
      cleanPrompt = 'অনুগ্রহ করে এই ভিডিওটি মনোযোগ দিয়ে দেখে ও শুনে বিস্তারিত বুঝিয়ে বলুন এবং কী ঘটেছে তার একটি সুন্দর সারাংশ দিন।';
    }

    return {
      url: rawUrl,
      platform,
      id: videoId,
      cleanPrompt
    };
  }

  /**
   * Safe execution wrapper for yt-dlp CLI
   * @param {Array<string>} args 
   * @param {number} timeoutMs 
   * @returns {Promise<{ stdout: string, stderr: string }>}
   */
  execYtDlp(args, timeoutMs = 35000) {
    return new Promise((resolve, reject) => {
      execFile('yt-dlp', args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(err.message || stderr));
        }
        resolve({ stdout, stderr });
      });
    });
  }

  /**
   * Download video or audio using yt-dlp to a temporary file
   * @param {string} url 
   * @returns {Promise<{ type: 'video'|'audio', filePath: string, mimeType: string } | null>}
   */
  async downloadMedia(url) {
    const timestamp = Date.now();
    const randomSuffix = Math.random().toString(36).substring(2, 7);
    const tempVideoPath = path.join(os.tmpdir(), `wa_vid_${timestamp}_${randomSuffix}.mp4`);
    const tempAudioPath = path.join(os.tmpdir(), `wa_aud_${timestamp}_${randomSuffix}.mp3`);

    const cookiePath = path.join(__dirname, '../config/youtube_cookies.txt');
    const hasCookies = fs.existsSync(cookiePath);

    // 1. Attempt Low-Resolution Video Download (360p / worst mp4, capped at 180s and 18MB)
    try {
      logger.info(`[VideoUrl Service] Attempting video download for: ${url} (Cookies: ${hasCookies ? 'ACTIVE' : 'NONE'})`);
      const videoArgs = [
        '--no-playlist',
        '--max-filesize', '18M',
        '-f', 'worst[ext=mp4]/w[ext=mp4]/worst',
        '--downloader', 'ffmpeg',
        '--downloader-args', 'ffmpeg_i:-t 180',
        '-o', tempVideoPath
      ];

      if (hasCookies) {
        videoArgs.push('--cookies', cookiePath);
      }

      videoArgs.push(url);

      await this.execYtDlp(videoArgs, 35000);

      if (fs.existsSync(tempVideoPath) && fs.statSync(tempVideoPath).size > 1024) {
        const stats = fs.statSync(tempVideoPath);
        logger.info(`[VideoUrl Service] Video downloaded successfully (${(stats.size / 1024 / 1024).toFixed(2)} MB): ${tempVideoPath}`);
        return {
          type: 'video',
          filePath: tempVideoPath,
          mimeType: 'video/mp4'
        };
      }
    } catch (vidErr) {
      logger.warn(`[VideoUrl Service] Video download failed/skipped: ${vidErr.message}. Falling back to audio...`);
      try { if (fs.existsSync(tempVideoPath)) fs.unlinkSync(tempVideoPath); } catch (_) {}
    }

    // 2. Fallback: Download Lightweight Audio (64kbps MP3)
    try {
      logger.info(`[VideoUrl Service] Attempting audio download fallback for: ${url}`);
      const audioArgs = [
        '--no-playlist',
        '-x',
        '--audio-format', 'mp3',
        '--audio-quality', '64K',
        '--max-filesize', '12M',
        '-o', tempAudioPath
      ];

      if (hasCookies) {
        audioArgs.push('--cookies', cookiePath);
      }

      audioArgs.push(url);

      await this.execYtDlp(audioArgs, 30000);

      if (fs.existsSync(tempAudioPath) && fs.statSync(tempAudioPath).size > 1024) {
        const stats = fs.statSync(tempAudioPath);
        logger.info(`[VideoUrl Service] Audio fallback downloaded (${(stats.size / 1024 / 1024).toFixed(2)} MB): ${tempAudioPath}`);
        return {
          type: 'audio',
          filePath: tempAudioPath,
          mimeType: 'audio/mp3'
        };
      }
    } catch (audErr) {
      logger.warn(`[VideoUrl Service] Audio fallback also failed: ${audErr.message}`);
      try { if (fs.existsSync(tempAudioPath)) fs.unlinkSync(tempAudioPath); } catch (_) {}
      if (/format|signature|po token|token|challenge|unavailable/i.test(audErr.message)) {
        this.updateYtDlp();
      }
    }

    return null;
  }

  /**
   * Auto-update yt-dlp binary in background
   */
  updateYtDlp() {
    if (this._isUpdating) return;
    this._isUpdating = true;
    const { exec } = require('child_process');
    logger.info('[VideoUrl Service] Triggering automated background update for yt-dlp...');
    exec('pip3 install -U yt-dlp --break-system-packages', (err, stdout, stderr) => {
      this._isUpdating = false;
      if (!err) {
        logger.info('[VideoUrl Service] ✓ yt-dlp updated successfully in background.');
      } else {
        logger.warn(`[VideoUrl Service] yt-dlp background update notice: ${err.message}`);
      }
    });
  }

  /**
   * Fallback for YouTube when datacenter IPs are bot-blocked:
   * Fetches official oEmbed metadata + thumbnail image for Gemini Multimodal Vision analysis
   * @param {string} videoId 
   * @returns {Promise<{ title: string, author: string, thumbnailPath: string } | null>}
   */
  async fetchYouTubeVisualMetadata(videoId) {
    if (!videoId) return null;
    const tempThumbPath = path.join(os.tmpdir(), `yt_thumb_${videoId}_${Date.now()}.jpg`);
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`;
      const res = await axios.get(oembedUrl, { timeout: 8000 });
      const data = res.data || {};

      const thumbUrl = data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      const imgRes = await axios.get(thumbUrl, { responseType: 'arraybuffer', timeout: 10000 });
      if (imgRes.data) {
        fs.writeFileSync(tempThumbPath, Buffer.from(imgRes.data));
        return {
          title: data.title || 'YouTube Video',
          author: data.author_name || 'YouTube Creator',
          thumbnailPath: tempThumbPath
        };
      }
    } catch (e) {
      logger.warn(`[VideoUrl Service] YouTube oEmbed fallback error: ${e.message}`);
      try { if (fs.existsSync(tempThumbPath)) fs.unlinkSync(tempThumbPath); } catch (_) {}
    }
    return null;
  }

  /**
   * Process incoming message containing a video URL and generate Gemini Multimodal analysis
   * Strictly cleans up all temporary files in a guaranteed finally block!
   * @param {string} text 
   * @param {Array} history 
   * @param {string|null} userSummaryText 
   * @param {object} options 
   * @returns {Promise<{ reply: string, videoSummary?: string } | null>}
   */
  async processAndAnalyzeVideo(text, history = [], userSummaryText = null, options = {}) {
    const info = this.extractVideoInfo(text);
    if (!info) return null;

    logger.info(`[VideoUrl Service] Detected ${info.platform} video URL: ${info.url}`);
    let downloadedMedia = null;
    let thumbMeta = null;

    try {
      downloadedMedia = await this.downloadMedia(info.url);

      // Path 1: Video or Audio stream downloaded successfully (e.g. Facebook reels / videos)
      if (downloadedMedia && downloadedMedia.filePath && fs.existsSync(downloadedMedia.filePath)) {
        const fileBuffer = fs.readFileSync(downloadedMedia.filePath);
        const base64Data = fileBuffer.toString('base64');

        if (downloadedMedia.type === 'video') {
          logger.info(`[VideoUrl Service] Dispatching video (${(fileBuffer.length / 1024 / 1024).toFixed(2)} MB) to Gemini Multimodal Video Analyzer...`);
          const result = await geminiService.generateResponseWithVideo(
            info.cleanPrompt,
            base64Data,
            downloadedMedia.mimeType,
            history,
            userSummaryText,
            options
          );

          if (result && result.reply) {
            return {
              reply: result.reply,
              videoSummary: result.videoSummary || null,
              type: 'video'
            };
          }
        } else if (downloadedMedia.type === 'audio') {
          logger.info(`[VideoUrl Service] Dispatching audio (${(fileBuffer.length / 1024 / 1024).toFixed(2)} MB) to Gemini Multimodal Audio Analyzer...`);
          const result = await geminiService.generateResponseWithAudio(
            base64Data,
            downloadedMedia.mimeType,
            history,
            userSummaryText,
            options
          );

          if (result && result.reply) {
            return {
              reply: result.reply,
              videoSummary: result.audioSummary || null,
              type: 'audio'
            };
          }
        }
      }

      // Path 2: If stream download failed (e.g. YouTube datacenter IP challenge), fetch official visual metadata & thumbnail
      if (info.platform === 'youtube' && info.id) {
        logger.info(`[VideoUrl Service] Activating YouTube Visual Metadata & Thumbnail Analyzer for ${info.id}...`);
        thumbMeta = await this.fetchYouTubeVisualMetadata(info.id);

        if (thumbMeta && thumbMeta.thumbnailPath && fs.existsSync(thumbMeta.thumbnailPath)) {
          const thumbBuffer = fs.readFileSync(thumbMeta.thumbnailPath);
          const thumbBase64 = thumbBuffer.toString('base64');

          const promptWithVisuals = `[YOUTUBE VIDEO INFORMATION]
📌 ভিডিওর শিরোনাম: ${thumbMeta.title}
👤 চ্যানেল / ক্রিয়েটর: ${thumbMeta.author}
🔗 লিঙ্ক: ${info.url}
🖼️ সংযুক্ত ফাইল: এই ভিডিওটির অফিসিয়াল থাম্বনেইল ছবি।

[ব্যবহারকারীর নির্দেশ / প্রশ্ন]
${info.cleanPrompt}

নির্দেশনা:
1. থাম্বনেইল ছবি এবং শিরোনাম দেখে ভিডিওটির বিষয়বস্তু, ব্যক্তি বা ঘটনা বিশ্লেষণ করুন।
2. ব্যবহারকারীকে জানান যে এটি "${thumbMeta.author}"-এর "${thumbMeta.title}" সম্পর্কিত ভিডিও এবং থাম্বনেইল ও তথ্যের ভিত্তিতে সুন্দর, গোছানো বাংলায় উত্তর দিন। কখনোই বলবেন না যে আপনি দেখতে পাচ্ছেন না।`;

          logger.info(`[VideoUrl Service] Sending YouTube visual metadata to Gemini Vision for: "${thumbMeta.title}"`);
          const visionRes = await geminiService.generateResponseWithImage(
            promptWithVisuals,
            thumbBase64,
            'image/jpeg',
            history,
            userSummaryText,
            options
          );

          if (visionRes && visionRes.reply) {
            return {
              reply: visionRes.reply,
              videoSummary: thumbMeta.title,
              type: 'youtube_visual_meta'
            };
          }
        }
      }

      return null;
    } catch (err) {
      logger.error(`[VideoUrl Service Processing Error]: ${err.message}`);
      return null;
    } finally {
      // Rigorous Guarantee: Wipe temporary video, audio, or thumbnail files from server immediately!
      if (downloadedMedia && downloadedMedia.filePath) {
        try {
          if (fs.existsSync(downloadedMedia.filePath)) {
            fs.unlinkSync(downloadedMedia.filePath);
            logger.info(`✓ [VideoUrl Service] Cleaned up temporary media file: ${downloadedMedia.filePath}`);
          }
        } catch (cleanErr) {
          logger.warn(`[VideoUrl Service Cleanup Warning]: Could not unlink ${downloadedMedia.filePath}: ${cleanErr.message}`);
        }
      }

      if (thumbMeta && thumbMeta.thumbnailPath) {
        try {
          if (fs.existsSync(thumbMeta.thumbnailPath)) {
            fs.unlinkSync(thumbMeta.thumbnailPath);
            logger.info(`✓ [VideoUrl Service] Cleaned up temporary thumbnail: ${thumbMeta.thumbnailPath}`);
          }
        } catch (cleanErr) {
          logger.warn(`[VideoUrl Service Cleanup Warning]: Could not unlink thumbnail: ${cleanErr.message}`);
        }
      }
    }
  }
}

module.exports = new VideoUrlService();
