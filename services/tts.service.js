/**
 * Natural Human Text-to-Speech (TTS) & WhatsApp Audio OGG Converter Service
 * Powered by Google Gemini Flash TTS & Microsoft Edge Neural TTS + FFmpeg WhatsApp Opus Encoding
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { exec, spawn } = require('child_process');
const { Readable } = require('stream');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const aiTelemetryService = require('./aiTelemetry.service');
require('dotenv').config();

class TtsService {
  constructor() {
    this.tempDir = path.join(__dirname, '../uploads/tts_temp');
    if (!fs.existsSync(this.tempDir)) {
      fs.mkdirSync(this.tempDir, { recursive: true });
    }
    // Multi-Key Round-Robin Index across all 20+ API keys
    this.keyIndex = 0;
  }

  /**
   * Add 44-byte standard RIFF WAV header to raw PCM 16-bit Little Endian data
   * @param {Buffer} pcmBuffer - Raw PCM data
   * @param {number} sampleRate - e.g. 24000
   * @param {number} numChannels - e.g. 1 (mono)
   * @param {number} bitDepth - e.g. 16
   * @returns {Buffer} - Valid WAV file buffer
   */
  addWavHeader(pcmBuffer, sampleRate = 24000, numChannels = 1, bitDepth = 16) {
    const dataSize = pcmBuffer.length;
    const byteRate = sampleRate * numChannels * (bitDepth / 8);
    const blockAlign = numChannels * (bitDepth / 8);
    const header = Buffer.alloc(44);

    // RIFF chunk
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);

    // fmt sub-chunk
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);          // Subchunk1Size (16 for PCM)
    header.writeUInt16LE(1, 20);           // AudioFormat (1 for PCM)
    header.writeUInt16LE(numChannels, 22); // NumChannels
    header.writeUInt32LE(sampleRate, 24);  // SampleRate
    header.writeUInt32LE(byteRate, 28);    // ByteRate
    header.writeUInt16LE(blockAlign, 32);  // BlockAlign
    header.writeUInt16LE(bitDepth, 34);    // BitsPerSample

    // data sub-chunk
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);

    return Buffer.concat([header, pcmBuffer]);
  }

  /**
   * Clean markdown formatting & prepare text for TTS audio synthesis
   * Strips internal action tags, JSON signals & metadata while preserving expressive emotion tags
   */
  cleanText(text, keepEmotionTags = true) {
    if (!text) return '';
    let cleaned = text
      // 1. Strip internal structured actions, tags & signals
      .replace(/\[REMINDER_ACTION:[\s\S]*?\]/gi, '')
      .replace(/\[IMAGE_GENERATION:[\s\S]*?\]/gi, '')
      .replace(/\[BOT_LOOP_DETECTED:[^\]]*?\]/gi, '')
      .replace(/\[VOICE_NOTE_REQUESTED\]/gi, '')
      .replace(/---MSG_BREAK---/g, ' ')
      .replace(/\[PHOTO_SUMMARY\][\s\S]*?\[REPLY\]/gi, '')
      .replace(/\[TRANSCRIPTION\][\s\S]*?\[REPLY\]/gi, '')
      .replace(/\[(?:PHOTO_SUMMARY|TRANSCRIPTION|REPLY)\]/gi, '')
      // 2. Strip code blocks, csv tables & URLs
      .replace(/```[\s\S]*?```/g, '')
      .replace(/https?:\/\/\S+/g, '')
      // 3. Strip markdown syntax characters
      .replace(/[*#_~`]/g, '')
      .replace(/[\n\r]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // 4. Strip expressive emotion tags if requested (e.g. for Edge TTS)
    if (!keepEmotionTags) {
      cleaned = cleaned
        .replace(/\[(laughs?|laughing|giggles?|giggling|sighs?|sighing|whispers?|whispering|chuckles?|chuckling|crying?|cries|cry|sobs?|sad|excited|happy|stern|angry|smiling?|smile|gasp|curious|surprised|thoughtful|pause|silence|clearing throat|applause|cheer|cheering|gentle|warm|softly?|calm|proud|confused|hesitant|shouting|breathes?|breathing)\]/gi, '')
        .replace(/\[[a-zA-Z\s_-]{2,30}\]/g, '')
        .replace(/<(?:laughs?|giggles?|sighs?|whispers?|chuckles?|gasp|snicker|yawn|cough|throat-clearing|crying?|cry|sobs?|sad|excited|happy|smiling?|applause|pause)[^>]*>/gi, '')
        .replace(/<[a-zA-Z\s_-]{2,30}>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    return cleaned;
  }


  /**
   * Primary: Generate Ultra-Realistic Voice with Emotion using Google Gemini Flash TTS
   * @param {string} text - Text to synthesize
   * @param {string|null} [emotionOverride] - Optional emotion override: 'happy', 'laugh', 'sad', 'empathetic', 'angry', 'whisper'
   * @param {string|null} [sessionId] - WhatsApp session ID to resolve API key ownership
   * @returns {Promise<{ buffer: Buffer, ext: string }|null>}
   */
  async generateGeminiFlashTtsVoice(text, emotionOverride = null, sessionId = null, lang = 'auto') {
    let keys = [];
    try {
      const geminiService = require('./gemini.service');
      keys = await geminiService.getApiKeys(sessionId);
    } catch (e) { }

    if (!keys || keys.length === 0) return null;

    // True Round-Robin Key Rotation across all 20+ API keys
    const startIndex = this.keyIndex % keys.length;
    this.keyIndex = (this.keyIndex + 1) % keys.length;
    const rotatedKeys = [
      ...keys.slice(startIndex),
      ...keys.slice(0, startIndex)
    ];

    const ttsModels = [
      'gemini-3.8-flash-tts',
      'gemini-3.8-flash-lite-tts',
      'gemini-3.1-flash-tts-preview'
    ];

    const voiceNames = ['Kore', 'Aoede', 'Puck', 'Fenrir', 'Charon'];
    const chosenVoice = voiceNames[0]; // Kore: expressive, warm, highly natural

    // Dynamic Emotion & Prosody Detection (12 Expressive Multi-Modal Acoustic Styles)
    let styleInstruction = 'warm, natural, friendly, human-like expressive tone';
    const lowerText = text.toLowerCase();

    if (emotionOverride === 'laugh' || emotionOverride === 'happy' || /\[laughs?\]|\[giggles?\]|<laughs?>|<giggles?>|hahaha|হিহি|হাহা|খুব মজা|দারুণ হাসির|হাসি|हँसी|मजा/i.test(lowerText)) {
      styleInstruction = 'funny, laughing, cheerful, energetic';
    } else if (emotionOverride === 'sad' || emotionOverride === 'empathetic' || emotionOverride === 'cry' || /\[crying?\]|\[sad\]|\[sighs?\]|<sighs?>|<cry>|<crying>|<sob>|দুঃখজনক|খারাপ লাগলো|কষ্ট|দুঃখ|কান্না|চোখের জল|হায় ঈশ্বর|দুঃখের খবর|বিপদ|दुख|उदास/i.test(lowerText)) {
      styleInstruction = 'sad, deeply emotional, crying, soft empathetic tone';
    } else if (emotionOverride === 'whisper' || emotionOverride === 'secret' || /\[whispers?\]|<whispers?>|আস্তে কথা|গোপন কথা|ফিসফিস|ফুসফুসা|কাউকে বলবেন না|secret|shh/i.test(lowerText)) {
      styleInstruction = 'intimate, quiet whisper, secretive';
    } else if (emotionOverride === 'excited' || emotionOverride === 'celebration' || /\[excited\]|<excited>|<cheer>|<applause>|অভিনন্দন|awesome|great|দারুণ খবর|হুররে|হুররেই|সাবাশ|ধামাকা|ধামাকা অফার|बधाई|शानदार/i.test(lowerText)) {
      styleInstruction = 'extremely energetic, joyful celebration, shouting with excitement';
    } else if (emotionOverride === 'calm' || emotionOverride === 'soothing' || /\[calm\]|\[soothing\]|<calm>|চিন্তা করবেন না|শান্ত হন|ভয় নেই|সব ঠিক হয়ে যাবে|ভরসা রাখুন|একদম চিন্তা করবেন না|আশ্বস্ত|ধৈর্য ধরুন/i.test(lowerText)) {
      styleInstruction = 'calm, gentle, peaceful, soothing, reassuring tone';
    } else if (emotionOverride === 'news' || emotionOverride === 'anchor' || /ব্রেকিং নিউজ|তাজা খবর|তাজা আপডেট|লাইভ স্কোর|জরুরি খবর|লাইভ ধারাভাষ্য|সংবাদ বুলেটিন|লাইভ ম্যাচ/i.test(lowerText)) {
      styleInstruction = 'urgent, fast-paced, energetic, breaking news anchor style';
    } else if (emotionOverride === 'story' || emotionOverride === 'narrator' || /এক যে ছিল|গল্পটা শুনুন|অনেক দিন আগের কথা|রূপকথা|শুনুন এক আশ্চর্য কাহিনী|গল্প বলি|এক রাজার গল্প/i.test(lowerText)) {
      styleInstruction = 'storytelling, dramatic, enchanting, warm bedtime narrator';
    } else if (emotionOverride === 'sweet' || emotionOverride === 'affectionate' || /বাচ্চা|বাবু|সোনা|লক্ষ্মীটি|স্নেহপূর্ণ|আদুরে|খুব মিষ্টি|আমার সোনা/i.test(lowerText)) {
      styleInstruction = 'extremely sweet, affectionate, tender, warm caring tone';
    } else if (emotionOverride === 'warning' || emotionOverride === 'stern' || emotionOverride === 'angry' || /\[angry\]|\[stern\]|\[warning\]|<angry>|<stern>|রেগে|সাবধান|কঠোর|হুঁশিয়ারি|সতর্কবার্তা|ফ্রড|প্রতারণা|আইনত দণ্ডনীয়|আইন|নিয়ম লঙ্ঘন|গুন্ডা|गुस्सा|सावधान/i.test(lowerText)) {
      styleInstruction = 'serious, firm, authoritative, strict warning tone';
    } else if (emotionOverride === 'teasing' || emotionOverride === 'sarcastic' || /\[teasing\]|<snicker>|<chuckle>|দুষ্টুমি|চালাকি|খুনসুটি|ঠাট্টা|মজা করছ|আপনিও না|দারুণ চালাক/i.test(lowerText)) {
      styleInstruction = 'playful, witty, teasing, cheeky, sarcastic tone';
    } else if (emotionOverride === 'shocked' || emotionOverride === 'surprised' || /\[shocked\]|<gasp>|অবিশ্বাস্য|চমকে|হায় ভগবান|কী বলছেন|বলো কী|তাজ্জব/i.test(lowerText)) {
      styleInstruction = 'utterly shocked, stunned, wide-eyed disbelief';
    } else if (emotionOverride === 'sleepy' || /\[sleepy\]|<yawn>|ঘুম পাচ্ছে|ক্লান্ত|অনেক রাত হলো|শুভরাত্রি|ঘুমিয়ে পড়ুন|বিশ্রাম নিন/i.test(lowerText)) {
      styleInstruction = 'sleepy, drowsy, tired, low energy, peaceful night';
    }

    const targetLang = (lang && lang !== 'auto') ? lang : this.detectLanguage(text);

    // Dynamic Inline Style Directive:
    // Gemini 3.1 & 2.5 TTS natively parse "[Style: ...]\n" to steer prosody, laughter, sighs, and whispers
    // without reading the style directive aloud.
    const cleanSpeechText = text.trim();
    const speechPayload = cleanSpeechText.startsWith('[Style:')
      ? cleanSpeechText
      : `[Style: ${styleInstruction}]\n${cleanSpeechText}`;

    for (let i = 0; i < keys.length; i++) {
      const currentKeyIdx = (this.keyIndex + i) % keys.length;
      const key = keys[currentKeyIdx];
      const keyMasked = `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;

      for (const model of ttsModels) {
        const startTime = Date.now();
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
          const response = await axios.post(
            endpoint,
            {
              contents: [
                {
                  parts: [
                    {
                      text: speechPayload
                    }
                  ]
                }
              ],
              generationConfig: {
                responseModalities: ['AUDIO'],
                maxOutputTokens: 16384,
                temperature: 1.0,
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: chosenVoice
                    }
                  }
                }
              }
            },
            {
              headers: { 'Content-Type': 'application/json' },
              timeout: 30000
            }
          );

          const parts = response.data?.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            const inlineData = part.inlineData || part.inline_data;
            if (inlineData && inlineData.data) {
              const rawMime = inlineData.mimeType || inlineData.mime_type || 'audio/wav';
              const mime = rawMime.toLowerCase();
              let buffer = Buffer.from(inlineData.data, 'base64');
              let ext = 'wav';

              // If Gemini returns raw PCM audio (e.g. audio/l16; rate=24000; channels=1)
              const isPcm = mime.includes('l16') || mime.includes('pcm') || !mime.includes('mp3');
              const hasRiff = buffer.length >= 4 && buffer.toString('ascii', 0, 4) === 'RIFF';
              let rawPcm = null;
              let sampleRate = 24000;
              let channels = 1;

              if (isPcm && !hasRiff) {
                const rateMatch = mime.match(/rate=(\d+)/);
                if (rateMatch && rateMatch[1]) {
                  sampleRate = parseInt(rateMatch[1], 10);
                }

                const chanMatch = mime.match(/channels=(\d+)/);
                if (chanMatch && chanMatch[1]) {
                  channels = parseInt(chanMatch[1], 10);
                }

                rawPcm = buffer;
                buffer = this.addWavHeader(rawPcm, sampleRate, channels, 16);
              } else if (mime.includes('mp3')) {
                ext = 'mp3';
              } else if (mime.includes('ogg')) {
                ext = 'ogg';
              }

              // Update next start key to the one immediately following the successful key
              this.keyIndex = (currentKeyIdx + 1) % keys.length;
              const latencyMs = Date.now() - startTime;

              aiTelemetryService.logUsage({
                taskType: 'TTS_SPEECH',
                modelName: model,
                apiKey: key,
                voiceName: chosenVoice,
                promptTokens: text.length,
                totalTokens: text.length,
                latencyMs,
                status: 'SUCCESS'
              });

              logger.info(`✓ [Gemini Flash TTS Success] Key (${keyMasked} #${currentKeyIdx + 1}) | Model: ${model} | Voice: ${chosenVoice} | Latency: ${latencyMs}ms | Bytes: ${buffer.length}`);
              return {
                buffer,
                ext,
                rawPcm,
                sampleRate,
                channels
              };
            }
          }
        } catch (err) {
          const errMsg = err.response?.data?.error?.message || err.message;
          const latencyMs = Date.now() - startTime;
          const is429 = errMsg && (/429|resource_exhausted|quota/i.test(String(errMsg)));

          aiTelemetryService.logUsage({
            taskType: 'TTS_SPEECH',
            modelName: model,
            apiKey: key,
            voiceName: chosenVoice,
            latencyMs,
            status: is429 ? 'RATE_LIMITED' : 'FAILED',
            errorMessage: errMsg
          });

          logger.warn(`[Gemini Flash TTS Fail] Key (${keyMasked}) Model (${model}): ${errMsg}`);
        }
      }
    }

    return null;
  }



  /**
   * Convert raw Audio (WAV/MP3/OGG) to WhatsApp Voice Note OGG Opus format with Humanizer Filter
   */
  convertAudioToOgg(inputFilePath, oggFilePath) {
    return new Promise((resolve) => {
      const filter = 'atempo=0.98,highpass=f=80,lowpass=f=7500,volume=1.05';
      const cmd = `ffmpeg -y -i "${inputFilePath}" -af "${filter}" -c:a libopus -b:a 32k -vbr on -ar 48000 -ac 1 "${oggFilePath}"`;

      exec(cmd, (error) => {
        if (error) {
          logger.warn(`[FFmpeg Filter Fail]: ${error.message}. Retrying simple conversion...`);
          const simpleCmd = `ffmpeg -y -i "${inputFilePath}" -c:a libopus -b:a 32k -vbr on -ar 48000 -ac 1 "${oggFilePath}"`;
          exec(simpleCmd, (err2) => {
            if (err2) {
              logger.error(`[FFmpeg Convert Error]: ${err2.message}`);
              return resolve(null);
            }
            if (fs.existsSync(oggFilePath) && fs.statSync(oggFilePath).size > 100) {
              return resolve(oggFilePath);
            }
            resolve(null);
          });
          return;
        }
        if (fs.existsSync(oggFilePath) && fs.statSync(oggFilePath).size > 100) {
          return resolve(oggFilePath);
        }
        resolve(null);
      });
    });
  }

  /**
   * Resolve TTS engine and voice settings from database or .env
   * @returns {Promise<{ engine: string, voice: string }>}
   */
  async getTtsSettings() {
    let engine = process.env.TTS_ENGINE || 'gemini';
    let voice = process.env.EDGE_TTS_VOICE || 'bn-IN-TanishaaNeural';

    try {
      const rows = await query('SELECT key_name, key_value FROM settings WHERE key_name IN ("tts_engine", "edge_tts_voice")');
      rows.forEach(r => {
        if (r.key_name === 'tts_engine' && r.key_value) engine = r.key_value;
        if (r.key_name === 'edge_tts_voice' && r.key_value) voice = r.key_value;
      });
    } catch (e) { }

    return { engine: engine.toLowerCase(), voice };
  }

  /**
   * Auto-detect text language: Bengali ('bn'), Hindi ('hi'), or English ('en')
   * @param {string} text
   * @returns {'bn'|'hi'|'en'}
   */
  detectLanguage(text) {
    if (!text || typeof text !== 'string') return 'en';
    // 1. Bengali script (India & Bangladesh) - Check first because Indic danda (।) U+0964 falls in Devanagari range
    if (/[\u0980-\u09FF]/.test(text)) {
      return 'bn';
    }
    // 2. Devanagari script for Hindi, Marathi, etc. (excluding shared Indic punctuation U+0964, U+0965)
    if (/[\u0900-\u0963\u0966-\u097F]/.test(text)) {
      return 'hi';
    }
    // 3. Default: English / Latin
    return 'en';
  }

  /**
   * High-Quality Neural TTS using Microsoft Edge TTS (Free, Unlimited, Natural Human Voice)
   * Supports Hindi (hi-IN-SwaraNeural), Bengali (bn-IN-TanishaaNeural, bn-BD-NabanitaNeural), English (en-IN-NeerjaNeural)
   * @param {string} text - Text to synthesize
   * @param {string} lang - Language code ('bn', 'hi', 'en', or 'auto')
   * @returns {Promise<{ buffer: Buffer, ext: string }|null>}
   */
  async generateMsEdgeTtsVoice(text, lang = 'auto') {
    try {
      let MsEdgeTTS, OUTPUT_FORMAT;
      try {
        const edgeModule = require('msedge-tts');
        MsEdgeTTS = edgeModule.MsEdgeTTS;
        OUTPUT_FORMAT = edgeModule.OUTPUT_FORMAT;
      } catch (err) {
        logger.warn(`[Edge TTS] msedge-tts package not loaded: ${err.message}`);
        return null;
      }

      const tts = new MsEdgeTTS();
      const settings = await this.getTtsSettings();

      const effectiveLang = (lang && lang !== 'auto') ? lang.toLowerCase() : this.detectLanguage(text);

      // Voice selection based on database settings, language and environment config
      let voice = settings.voice;
      if (!voice || voice === 'auto' || lang === 'auto') {
        if (effectiveLang === 'hi' || effectiveLang.startsWith('hi')) {
          voice = 'hi-IN-SwaraNeural'; // Natural female Hindi voice
        } else if (effectiveLang === 'bn-bd') {
          voice = 'bn-BD-NabanitaNeural'; // Natural female Bangladesh Bengali voice
        } else if (effectiveLang === 'bn' || effectiveLang.startsWith('bn')) {
          voice = 'bn-IN-TanishaaNeural'; // Natural female Indian Bengali voice
        } else if (effectiveLang.startsWith('en')) {
          voice = 'en-IN-NeerjaNeural'; // Natural Indian English voice
        } else {
          voice = 'bn-IN-TanishaaNeural';
        }
      }

      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

      // Escape XML characters and clean bracketed emotion tags for Edge TTS
      let textWithoutTags = this.cleanText(text, false);
      textWithoutTags = (textWithoutTags || '')
        .replace(/\[[a-zA-Z\s_-]{2,30}\]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const safeText = (textWithoutTags || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

      const streamResult = tts.toStream(safeText);
      const audioStream = streamResult?.audioStream || (typeof streamResult?.on === 'function' ? streamResult : null);

      if (!audioStream) {
        logger.warn('[Edge TTS] Failed to acquire valid audioStream');
        return null;
      }

      const chunks = [];
      return new Promise((resolve) => {
        let isResolved = false;

        audioStream.on('data', (chunk) => {
          if (chunk) chunks.push(chunk);
        });

        const handleDone = () => {
          if (isResolved) return;
          isResolved = true;
          const buffer = Buffer.concat(chunks);
          if (buffer && buffer.length > 0) {
            logger.info(`✓ [Edge TTS Success] Generated neural voice with ${voice} (${buffer.length} bytes)`);
            resolve({ buffer, ext: 'mp3' });
          } else {
            logger.warn('[Edge TTS] Audio stream ended with empty buffer');
            resolve(null);
          }
        };

        audioStream.on('close', handleDone);
        audioStream.on('end', handleDone);
        audioStream.on('finish', handleDone);

        audioStream.on('error', (err) => {
          if (isResolved) return;
          isResolved = true;
          logger.warn(`[Edge TTS Stream Error]: ${err.message}`);
          resolve(null);
        });
      });
    } catch (err) {
      logger.warn(`[Edge TTS Error]: ${err.message}`);
      return null;
    }
  }

  /**
   * Split long text into smart sentence chunks without breaking words or thoughts
   * @param {string} text - Cleaned text
   * @param {number} maxChunkLength - Max chars per chunk (default: 2500)
   * @returns {string[]} Array of chunked text
   */
  splitTextIntoSmartChunks(text, maxChunkLength = 2500) {
    if (!text || text.length <= maxChunkLength) return [text];

    const chunks = [];
    // Split by paragraphs or sentence terminators (।, ?, !, \n, .)
    const sentences = text.match(/[^।?!.\n]+[।?!.\n]+|[^।?!.\n]+$/g) || [text];

    let currentChunk = '';
    for (const sentence of sentences) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;

      if ((currentChunk + ' ' + trimmed).length <= maxChunkLength) {
        currentChunk = currentChunk ? currentChunk + ' ' + trimmed : trimmed;
      } else {
        if (currentChunk) chunks.push(currentChunk);
        // If a single sentence is exceptionally long, force split it on spaces
        if (trimmed.length > maxChunkLength) {
          const words = trimmed.split(/\s+/);
          let subChunk = '';
          for (const word of words) {
            if ((subChunk + ' ' + word).length <= maxChunkLength) {
              subChunk = subChunk ? subChunk + ' ' + word : word;
            } else {
              if (subChunk) chunks.push(subChunk);
              subChunk = word;
            }
          }
          currentChunk = subChunk;
        } else {
          currentChunk = trimmed;
        }
      }
    }
    if (currentChunk) chunks.push(currentChunk);

    return chunks.length > 0 ? chunks : [text];
  }

  /**
   * Convert an in-memory Audio Buffer directly into WhatsApp Voice Note OGG Opus format
   * Streams the buffer through FFmpeg stdin pipe (Zero intermediate disk I/O writes!)
   * @param {Buffer} inputBuffer - Audio buffer in RAM (WAV or MP3)
   * @param {string} oggFilePath - Output destination .ogg path
   * @returns {Promise<string|null>}
   */
  convertBufferToOgg(inputBuffer, oggFilePath) {
    return new Promise((resolve) => {
      if (!inputBuffer || !Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
        return resolve(null);
      }

      const filter = 'atempo=0.98,highpass=f=80,lowpass=f=7500,volume=1.05';
      const ffmpeg = spawn('ffmpeg', [
        '-y',
        '-i', 'pipe:0',
        '-af', filter,
        '-c:a', 'libopus',
        '-b:a', '32k',
        '-vbr', 'on',
        '-ar', '48000',
        '-ac', '1',
        oggFilePath
      ]);

      ffmpeg.stdin.on('error', () => {
        // Prevent unhandled EPIPE error on early process exit
      });

      Readable.from(inputBuffer).pipe(ffmpeg.stdin);

      ffmpeg.on('close', (code) => {
        if (code === 0 && fs.existsSync(oggFilePath) && fs.statSync(oggFilePath).size > 100) {
          return resolve(oggFilePath);
        }

        // Fallback without audio filters if complex filter fails
        const fallback = spawn('ffmpeg', [
          '-y',
          '-i', 'pipe:0',
          '-c:a', 'libopus',
          '-b:a', '32k',
          '-vbr', 'on',
          '-ar', '48000',
          '-ac', '1',
          oggFilePath
        ]);

        fallback.stdin.on('error', () => { });
        Readable.from(inputBuffer).pipe(fallback.stdin);

        fallback.on('close', (fCode) => {
          if (fCode === 0 && fs.existsSync(oggFilePath) && fs.statSync(oggFilePath).size > 100) {
            return resolve(oggFilePath);
          }
          resolve(null);
        });
      });

      ffmpeg.on('error', (err) => {
        logger.error(`[FFmpeg Buffer Stream Error]: ${err.message}`);
        resolve(null);
      });
    });
  }

  /**
   * Automatic housekeeping: purge orphan temp files older than 15 minutes
   */
  cleanupOrphanTempFiles(maxAgeMs = 15 * 60 * 1000) {
    try {
      if (!fs.existsSync(this.tempDir)) return;
      const now = Date.now();
      const files = fs.readdirSync(this.tempDir);
      for (const file of files) {
        const fullPath = path.join(this.tempDir, file);
        try {
          const stats = fs.statSync(fullPath);
          if (now - stats.mtimeMs > maxAgeMs) {
            fs.unlinkSync(fullPath);
          }
        } catch (e) { }
      }
    } catch (e) { }
  }

  /**
   * Concat multiple disk audio chunks into a single seamless WhatsApp Voice Note (OGG Opus)
   * (Fallback method for mixed audio formats e.g. MP3 + WAV)
   * @param {string[]} chunkPaths - Array of absolute file paths to chunk audio files
   * @param {string} finalOggPath - Output .ogg file path
   * @returns {Promise<string|null>}
   */
  mergeAudioChunksToOgg(chunkPaths, finalOggPath) {
    return new Promise((resolve) => {
      if (!chunkPaths || chunkPaths.length === 0) return resolve(null);

      // If only 1 chunk, standard single file conversion
      if (chunkPaths.length === 1) {
        return resolve(this.convertAudioToOgg(chunkPaths[0], finalOggPath));
      }

      const listFilePath = path.join(this.tempDir, `filelist_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.txt`);
      const fileContent = chunkPaths.map(p => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
      fs.writeFileSync(listFilePath, fileContent, 'utf8');

      const filter = 'atempo=0.98,highpass=f=80,lowpass=f=7500,volume=1.05';
      const cmd = `ffmpeg -y -f concat -safe 0 -i "${listFilePath}" -af "${filter}" -c:a libopus -b:a 32k -vbr on -ar 48000 -ac 1 "${finalOggPath}"`;

      exec(cmd, (error) => {
        try { fs.unlinkSync(listFilePath); } catch (e) { }

        if (error) {
          logger.warn(`[FFmpeg Concat Filter Fail]: ${error.message}. Retrying simple concat...`);
          const simpleCmd = `ffmpeg -y -f concat -safe 0 -i "${listFilePath}" -c:a libopus -b:a 32k -vbr on -ar 48000 -ac 1 "${finalOggPath}"`;
          exec(simpleCmd, (err2) => {
            if (err2) {
              logger.error(`[FFmpeg Concat Error]: ${err2.message}`);
              return resolve(null);
            }
            if (fs.existsSync(finalOggPath) && fs.statSync(finalOggPath).size > 100) {
              logger.info(`✓ [FFmpeg Concat Success] Merged ${chunkPaths.length} chunks into ${finalOggPath}`);
              return resolve(finalOggPath);
            }
            resolve(null);
          });
          return;
        }

        if (fs.existsSync(finalOggPath) && fs.statSync(finalOggPath).size > 100) {
          logger.info(`✓ [FFmpeg Concat Success] Merged ${chunkPaths.length} audio chunks into single seamless WhatsApp voice note`);
          return resolve(finalOggPath);
        }
        resolve(null);
      });
    });
  }

  /**
   * Main Method: Generate Natural WhatsApp Voice Note OGG
   * Supports unlimited text length via Smart Sentence Chunking + 100% In-Memory RAM Stream Pipeline + FFmpeg Concat
   * Engine Pipeline:
   * 1. Google Gemini Flash TTS (Primary: Expressive Emotion Voice in detected Hindi/Bengali/English)
   * 2. Microsoft Edge TTS (Fallback: 100% Free, Instant & Natural Human Neural Voice in Hindi/Bengali/English)
   * @param {string} text - Text to synthesize into natural voice
   * @param {string} lang - Language code: 'auto' (detects bn, hi, en), or explicit 'bn', 'hi', 'en'
   * @param {string|null} [sessionId] - WhatsApp session ID to resolve user/admin API key
   * @param {string|null} [emotionOverride] - Optional emotion override
   * @returns {Promise<string|null>} Path to created .ogg file
   */
  async generateVoiceNote(text, lang = 'auto', sessionId = null, emotionOverride = null) {
    const tempFilesToCleanup = [];
    try {
      const cleaned = this.cleanText(text);
      if (!cleaned) return null;

      const targetLang = (lang && lang !== 'auto') ? lang : this.detectLanguage(cleaned);
      const chunks = this.splitTextIntoSmartChunks(cleaned, 2500);
      const timestamp = Date.now();
      const chunkResults = [];

      const settings = await this.getTtsSettings();
      const preferredEngine = settings.engine;

      logger.info(`[Voice Note Pipeline] Synthesizing ${chunks.length} text chunk(s) (Language: ${targetLang}) in Memory`);

      for (let i = 0; i < chunks.length; i++) {
        const chunkText = chunks[i];
        let chunkResult = null;

        // 1. If user explicitly configured Edge TTS as primary
        if (preferredEngine === 'edge' || preferredEngine === 'msedge') {
          chunkResult = await this.generateMsEdgeTtsVoice(chunkText, targetLang);
        }

        // 2. Primary Engine: Google Gemini Flash TTS with Round-Robin API Keys
        if (!chunkResult || !chunkResult.buffer) {
          chunkResult = await this.generateGeminiFlashTtsVoice(chunkText, emotionOverride, sessionId, targetLang);
        }

        // 3. Fallback Engine: Microsoft Edge Neural TTS (100% free fallback so chunk never fails)
        if (!chunkResult || !chunkResult.buffer) {
          chunkResult = await this.generateMsEdgeTtsVoice(chunkText, targetLang);
        }

        if (chunkResult && chunkResult.buffer && chunkResult.buffer.length > 0) {
          chunkResults.push(chunkResult);
        } else {
          logger.warn(`[Voice Note Pipeline] Failed to synthesize chunk #${i + 1}/${chunks.length}`);
        }

        // Brief delay between multi-chunk iterations to pace API calls
        if (chunks.length > 1 && i < chunks.length - 1) {
          await new Promise(r => setTimeout(r, 500));
        }
      }

      if (chunkResults.length === 0) return null;

      const finalOggPath = path.join(this.tempDir, `voice_${timestamp}.ogg`);

      // =========================================================================
      // CASE A: Single Chunk (Over 90% of requests) -> 100% In-Memory Stream Pipe!
      // =========================================================================
      if (chunkResults.length === 1) {
        logger.info(`✓ [Voice Note Pipeline] Streaming single audio chunk directly via RAM pipe (Zero disk writes)...`);
        const res = await this.convertBufferToOgg(chunkResults[0].buffer, finalOggPath);
        if (res) return res;
      }

      // =========================================================================
      // CASE B: Multiple Chunks with PCM audio -> Merge 100% in RAM via Buffer.concat!
      // =========================================================================
      const allPcm = chunkResults.every(c => c && c.rawPcm && c.ext === 'wav');
      if (allPcm) {
        logger.info(`✓ [Voice Note Pipeline] Merging ${chunkResults.length} PCM audio chunks 100% in RAM memory (Zero disk writes)...`);
        const mergedRawPcm = Buffer.concat(chunkResults.map(c => c.rawPcm));
        const sampleRate = chunkResults[0].sampleRate || 24000;
        const channels = chunkResults[0].channels || 1;
        const mergedWavBuffer = this.addWavHeader(mergedRawPcm, sampleRate, channels, 16);

        const res = await this.convertBufferToOgg(mergedWavBuffer, finalOggPath);
        if (res) return res;
      }

      // =========================================================================
      // CASE C: Mixed formats fallback (e.g. Edge MP3 + Gemini WAV) -> Concat demuxer with GUARANTEED cleanup
      // =========================================================================
      logger.info(`[Voice Note Pipeline] Using demuxer fallback for mixed format chunks with guaranteed cleanup...`);
      const chunkPaths = [];
      for (let i = 0; i < chunkResults.length; i++) {
        const cPath = path.join(this.tempDir, `chunk_${timestamp}_${i}.${chunkResults[i].ext || 'wav'}`);
        fs.writeFileSync(cPath, chunkResults[i].buffer);
        chunkPaths.push(cPath);
        tempFilesToCleanup.push(cPath);
      }

      const listFilePath = path.join(this.tempDir, `filelist_${timestamp}.txt`);
      tempFilesToCleanup.push(listFilePath);
      const fileContent = chunkPaths.map(p => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
      fs.writeFileSync(listFilePath, fileContent, 'utf8');

      const filter = 'atempo=0.98,highpass=f=80,lowpass=f=7500,volume=1.05';
      const cmd = `ffmpeg -y -f concat -safe 0 -i "${listFilePath}" -af "${filter}" -c:a libopus -b:a 32k -vbr on -ar 48000 -ac 1 "${finalOggPath}"`;

      await new Promise((resolve) => {
        exec(cmd, (err) => {
          if (err) {
            const simpleCmd = `ffmpeg -y -f concat -safe 0 -i "${listFilePath}" -c:a libopus -b:a 32k -vbr on -ar 48000 -ac 1 "${finalOggPath}"`;
            exec(simpleCmd, () => resolve());
          } else {
            resolve();
          }
        });
      });

      if (fs.existsSync(finalOggPath) && fs.statSync(finalOggPath).size > 100) {
        return finalOggPath;
      }
      return null;
    } catch (err) {
      logger.error(`[TTS Service Error]: ${err.message}`);
      return null;
    } finally {
      // 100% Guaranteed Cleanup Block: cleans all intermediate files even on crash or throw!
      for (const p of tempFilesToCleanup) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch (e) { }
      }
      // Routine Housekeeping: purge orphan temp files older than 15 minutes
      this.cleanupOrphanTempFiles();
    }
  }
}

module.exports = new TtsService();
