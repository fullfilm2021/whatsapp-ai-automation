/**
 * AI Image Generation Service
 * Supports Multi-Model Hugging Face Pool (FLUX.1, SDXL, SDXL-Turbo, SDXL-Lightning,
 * Playground v2.5, Animagine XL, OpenJourney, SD 1.5) with Gemini Prompt Engineering
 * and zero-cost high-speed fallback for 100% reliability on shared hosting.
 */

const https = require('https');
const http = require('http');
const appConfig = require('../config/app');
const { query } = require('../config/database');
const logger = require('../utils/logger');
const geminiService = require('./gemini.service');

// Curated pool of 100% free serverless inference models on Hugging Face
const MODEL_ALIASES = {
  'flux': 'black-forest-labs/FLUX.1-schnell',
  'flux-schnell': 'black-forest-labs/FLUX.1-schnell',
  'sdxl': 'stabilityai/stable-diffusion-xl-base-1.0',
  'sdxl-turbo': 'stabilityai/sdxl-turbo',
  'turbo': 'stabilityai/sdxl-turbo',
  'sdxl-lightning': 'ByteDance/SDXL-Lightning',
  'lightning': 'ByteDance/SDXL-Lightning',
  'playground': 'playgroundai/playground-v2.5-1024px-aesthetic',
  'aesthetic': 'playgroundai/playground-v2.5-1024px-aesthetic',
  'anime': 'cagliostrolab/animagine-xl-3.1',
  'animagine': 'cagliostrolab/animagine-xl-3.1',
  'manga': 'cagliostrolab/animagine-xl-3.1',
  'openjourney': 'prompthero/openjourney-v4',
  'midjourney': 'prompthero/openjourney-v4',
  'sd15': 'runwayml/stable-diffusion-v1-5',
  'sd-1.5': 'runwayml/stable-diffusion-v1-5'
};

const DEFAULT_MODEL_CASCADE = [
  'black-forest-labs/FLUX.1-schnell',
  'stabilityai/stable-diffusion-xl-base-1.0',
  'ByteDance/SDXL-Lightning',
  'stabilityai/sdxl-turbo',
  'playgroundai/playground-v2.5-1024px-aesthetic',
  'cagliostrolab/animagine-xl-3.1',
  'prompthero/openjourney-v4',
  'runwayml/stable-diffusion-v1-5'
];

class ImageService {
  /**
   * Get Hugging Face API key from DB settings or app config
   * @returns {Promise<string>}
   */
  async getApiKey() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "huggingface_api_key" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value && rows[0].key_value.trim()) {
        return rows[0].key_value.trim();
      }
    } catch (e) { }

    return (appConfig.huggingface && appConfig.huggingface.apiKey)
      ? appConfig.huggingface.apiKey.trim()
      : (process.env.HUGGINGFACE_API_KEY || '').trim();
  }

  /**
   * Get default image model from DB settings or config
   * @returns {Promise<string>}
   */
  async getModel() {
    try {
      const rows = await query('SELECT key_value FROM settings WHERE key_name = "hf_image_model" LIMIT 1');
      if (rows.length > 0 && rows[0].key_value && rows[0].key_value.trim()) {
        const raw = rows[0].key_value.trim();
        return MODEL_ALIASES[raw.toLowerCase()] || raw;
      }
    } catch (e) { }

    const cfgModel = (appConfig.huggingface && appConfig.huggingface.model)
      ? appConfig.huggingface.model.trim()
      : 'black-forest-labs/FLUX.1-schnell';

    return MODEL_ALIASES[cfgModel.toLowerCase()] || cfgModel;
  }

  /**
   * Get Cloudflare Workers AI config from DB settings or config/env
   * @returns {Promise<{ accountId: string, apiToken: string, imageModel: string }>}
   */
  async getCloudflareConfig() {
    try {
      const rows = await query(
        'SELECT key_name, key_value FROM settings WHERE key_name IN ("cloudflare_account_id", "cloudflare_api_token", "cloudflare_image_model")'
      );
      const map = {};
      if (rows && rows.length > 0) {
        rows.forEach(r => { map[r.key_name] = (r.key_value || '').trim(); });
      }

      const accountId = map.cloudflare_account_id || (appConfig.cloudflare && appConfig.cloudflare.accountId) || (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
      const apiToken = map.cloudflare_api_token || (appConfig.cloudflare && appConfig.cloudflare.apiToken) || (process.env.CLOUDFLARE_API_TOKEN || '').trim();
      const imageModel = map.cloudflare_image_model || (appConfig.cloudflare && appConfig.cloudflare.imageModel) || (process.env.CLOUDFLARE_IMAGE_MODEL || '@cf/black-forest-labs/flux-1-schnell').trim();

      return { accountId, apiToken, imageModel };
    } catch (e) {
      return {
        accountId: (appConfig.cloudflare && appConfig.cloudflare.accountId) || (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
        apiToken: (appConfig.cloudflare && appConfig.cloudflare.apiToken) || (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
        imageModel: (appConfig.cloudflare && appConfig.cloudflare.imageModel) || (process.env.CLOUDFLARE_IMAGE_MODEL || '@cf/black-forest-labs/flux-1-schnell').trim()
      };
    }
  }

  /**
   * Detect requested style from prompt and return matching specialized model
   * @param {string} prompt 
   * @returns {string|null}
   */
  detectStyleModel(prompt) {
    if (!prompt) return null;
    const lower = prompt.toLowerCase();

    if (/\b(anime|manga|waifu|chibi|ghibli|otaku|kawaii)\b/.test(lower)) {
      return 'cagliostrolab/animagine-xl-3.1';
    }
    if (/\b(midjourney|openjourney|fantasy art|digital painting|oil painting|surreal)\b/.test(lower)) {
      return 'prompthero/openjourney-v4';
    }
    if (/\b(aesthetic|vibrant portrait|artistic portrait|glamour)\b/.test(lower)) {
      return 'playgroundai/playground-v2.5-1024px-aesthetic';
    }
    if (/\b(turbo|instant|fast|quick)\b/.test(lower)) {
      return 'stabilityai/sdxl-turbo';
    }
    return null;
  }

  /**
   * Get optimal parameters based on model architecture
   * @param {string} model 
   * @returns {object}
   */
  /**
   * Get optimal parameters based on model architecture
   * @param {string} model 
   * @returns {object}
   */
  getModelParameters(model) {
    const defaultNegative = 'blurry, low quality, deformed hands, extra fingers, missing limbs, distorted text, ugly face, bad anatomy, bad proportions, watermark, signature, jpeg artifacts';

    if (model.includes('FLUX.1')) {
      return { num_inference_steps: 4, guidance_scale: 3.5 };
    }
    if (model.includes('sdxl-turbo')) {
      return { num_inference_steps: 2, guidance_scale: 0.0 };
    }
    if (model.includes('SDXL-Lightning')) {
      return { num_inference_steps: 4, guidance_scale: 0.0 };
    }
    if (model.includes('playground-v2.5')) {
      return { num_inference_steps: 28, guidance_scale: 7.0, negative_prompt: defaultNegative };
    }
    if (model.includes('animagine')) {
      return { num_inference_steps: 28, guidance_scale: 7.0, negative_prompt: 'lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, blurry' };
    }
    return { num_inference_steps: 25, guidance_scale: 7.5, negative_prompt: defaultNegative };
  }

  /**
   * Use Gemini AI with DALL-E 3 & Imagen 3 Master Prompt Architecture
   * Translates Bengali/Banglish/Hindi/English and creates ultra-precise, highly-aesthetic prompts
   * with explicit spatial composition, exact typography handling, and cinematic optical parameters.
   * @param {string} userPrompt - User input in Bengali, Banglish, Hindi, English, etc.
   * @returns {Promise<string>} - Enhanced English prompt
   */
  async enhancePromptWithGemini(userPrompt) {
    if (!userPrompt || !userPrompt.trim()) return 'a breathtaking cinematic landscape, 8k ultra detailed';
    const cleanInput = userPrompt.trim();

    const systemInstruction = `You are the world's foremost AI Image Prompt Architecture Specialist (equivalent to DALL-E 3, Imagen 3, and Midjourney v6 Master Prompt Engineer).
Your task: Take the user's raw input (which may be in Bengali, Banglish, Hindi, or English) and expand it into a single, breathtaking, ultra-precise English text-to-image prompt.

MANDATORY ARCHITECTURAL RULES:
1. TYPOGRAPHY & POSTER TEXT RULES:
   - If the user provides a title, phrase, or word in quotes or indicates a title (e.g. "SHADOW", "TOXIC", "HAPPY BIRTHDAY"):
     Explicitly specify: "bold stylized typographic title text centered at the top reading exactly \\"[WORD]\\", crisp legible graphic font, perfectly spelled, high contrast".
2. SPATIAL & COMPOSITIONAL DEPTH:
   - Structure layers: Foreground focal subject -> Midground atmospheric action -> Background setting and depth of field.
3. OPTICAL & LIGHTING FIDELITY:
   - Use photographic precision: (e.g. "shot on 85mm f/1.4 prime lens", "dramatic volumetric rim lighting", "cinematic anamorphic glow", "octane render 8k IMAX fidelity").
4. ANATOMICAL & AESTHETIC INTEGRITY:
   - Specify "anatomically perfect hands, expressive eyes, flawless natural skin texture, razor-sharp details".
5. OUTPUT FORMAT:
   - Output ONLY the raw enhanced prompt. No prefixes (like "Prompt:"), no markdown, no quotes around the entire block, no explanations.
   - Word count: 35 to 80 words for peak diffusion adherence.`;

    const promptText = `User image request: "${cleanInput}"\nGenerate the DALL-E 3 grade enhanced English image prompt:`;

    try {
      const enhanced = await geminiService.generateUtilityResponse(promptText, systemInstruction);
      if (enhanced && enhanced.trim().length > 10) {
        return enhanced.replace(/^["'`]|["'`]$/g, '').trim();
      }
    } catch (err) {
      logger.warn(`[ImageService] Gemini prompt enhancement fallback: ${err.message}`);
    }

    return cleanInput;
  }

  /**
   * Request an image from Hugging Face Router / Serverless Inference
   * @param {string} prompt 
   * @param {string} token 
   * @param {string} model 
   * @returns {Promise<{ buffer: Buffer, contentType: string }>}
   */
  async _fetchFromHuggingFace(prompt, token, model) {
    return new Promise((resolve, reject) => {
      const parameters = this.getModelParameters(model);
      const payload = JSON.stringify({
        inputs: prompt,
        parameters
      });

      const options = {
        hostname: 'router.huggingface.co',
        path: `/hf-inference/models/${model}`,
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': 'WhatsApp-AI-Bot/1.0'
        },
        timeout: 35000
      };

      const req = https.request(options, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const contentType = res.headers['content-type'] || 'image/jpeg';

          if (res.statusCode >= 200 && res.statusCode < 300 && buffer.length > 2000) {
            resolve({ buffer, contentType });
          } else {
            let errorText = buffer.toString('utf8');
            try {
              const parsed = JSON.parse(errorText);
              errorText = parsed.error || errorText;
            } catch (e) { }
            reject(new Error(`[${model}] HTTP ${res.statusCode}: ${errorText}`));
          }
        });
      });

      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`[${model}] HuggingFace API request timeout (35s)`));
      });

      req.write(payload);
      req.end();
    });
  }

  /**
   * Request high-res image from Cloudflare Workers AI (FLUX.1-schnell)
   * 100% Free Tier includes 10,000 neurons/day
   * @param {string} prompt 
   * @param {string} accountId 
   * @param {string} apiToken 
   * @param {string} model 
   * @returns {Promise<{ buffer: Buffer, contentType: string }>}
   */
  async _fetchFromCloudflareWorkersAI(prompt, accountId, apiToken, model = '@cf/black-forest-labs/flux-1-schnell') {
    return new Promise((resolve, reject) => {
      const cleanModel = model.startsWith('@') ? model : `@cf/black-forest-labs/${model}`;
      const payload = JSON.stringify({
        prompt
      });

      const options = {
        hostname: 'api.cloudflare.com',
        path: `/client/v4/accounts/${accountId}/ai/run/${cleanModel}`,
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': 'WhatsApp-AI-Engine/1.0'
        },
        timeout: 40000
      };

      const req = https.request(options, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const rawBuffer = Buffer.concat(chunks);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const json = JSON.parse(rawBuffer.toString('utf8'));
              if (json && json.result && json.result.image) {
                const imgBuffer = Buffer.from(json.result.image, 'base64');
                return resolve({ buffer: imgBuffer, contentType: 'image/jpeg' });
              }
            } catch (jsonErr) {
              // If raw binary image stream was returned
              if (rawBuffer.length > 2000) {
                const contentType = res.headers['content-type'] || 'image/jpeg';
                return resolve({ buffer: rawBuffer, contentType });
              }
            }
          }

          let errorText = rawBuffer.toString('utf8');
          try {
            const parsed = JSON.parse(errorText);
            errorText = (parsed.errors && parsed.errors[0]?.message) || parsed.error || errorText;
          } catch (e) { }
          reject(new Error(`[Cloudflare Workers AI] HTTP ${res.statusCode}: ${errorText}`));
        });
      });

      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('[Cloudflare Workers AI] Request timed out (40s)'));
      });

      req.write(payload);
      req.end();
    });
  }

  /**
   * High-speed reliable fallback image engine (FLUX.1 / Turbo / Dreamshaper)
   * Automatically selects optimal aspect ratio (Vertical for posters/portraits, Square, Landscape)
   * @param {string} prompt 
   * @returns {Promise<{ buffer: Buffer, contentType: string }>}
   */
  async _fetchFromFallbackEngine(prompt) {
    const seed = Math.floor(Math.random() * 1000000);
    const encodedPrompt = encodeURIComponent(prompt);
    const lower = (prompt || '').toLowerCase();

    // Determine smart aspect ratio
    let width = 1024;
    let height = 1024;
    if (/\b(poster|portrait|standing|vertical|wallpaper|mobile|story)\b/.test(lower)) {
      width = 768;
      height = 1024;
    } else if (/\b(landscape|banner|wide|panoramic|horizon)\b/.test(lower)) {
      width = 1024;
      height = 768;
    }
    
    // Multiple public free high-res rendering gateways
    const endpoints = [
      `https://image.pollinations.ai/prompt/${encodedPrompt}?model=flux&width=${width}&height=${height}&nologo=true&seed=${seed}`,
      `https://image.pollinations.ai/prompt/${encodedPrompt}?model=turbo&width=${width}&height=${height}&nologo=true&seed=${seed}`,
      `https://image.pollinations.ai/prompt/${encodedPrompt}?model=dreamshaper&width=${width}&height=${height}&nologo=true&seed=${seed}`
    ];

    for (const url of endpoints) {
      try {
        const result = await this._httpGetBuffer(url, 30000);
        if (result && result.buffer && result.buffer.length > 3000) {
          return result;
        }
      } catch (e) {
        logger.warn(`[ImageService] Fallback gateway error: ${e.message}`);
      }
    }

    throw new Error('All image generation engines were unavailable');
  }

  /**
   * Helper to perform HTTP/HTTPS GET returning binary Buffer
   * Follows standard redirects (301, 302, 307)
   */
  async _httpGetBuffer(targetUrl, timeoutMs = 30000, maxRedirects = 3) {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(targetUrl);
      const client = parsedUrl.protocol === 'https:' ? https : http;

      const req = client.get(targetUrl, { timeout: timeoutMs, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, (res) => {
        // Handle Redirects
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
          return resolve(this._httpGetBuffer(res.headers.location, timeoutMs, maxRedirects - 1));
        }

        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP Status ${res.statusCode}`));
        }

        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const contentType = res.headers['content-type'] || 'image/jpeg';
          resolve({ buffer, contentType });
        });
      });

      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Request timeout (${timeoutMs}ms)`));
      });
    });
  }

  /**
   * Primary Image Generation Entrypoint
   * 1. Translates & enhances prompt with Gemini
   * 2. Tries smart cascade of all top Hugging Face models (FLUX.1 -> SDXL -> Lightning -> Turbo -> Animagine -> etc.)
   * 3. Seamlessly falls back to multi-model open engines if HF is busy/cold/unauthenticated
   * @param {string} userPrompt 
   * @returns {Promise<{ success: boolean, buffer?: Buffer, mimeType?: string, enhancedPrompt?: string, modelUsed?: string, error?: string }>}
   */
  async generateImage(userPrompt) {
    if (!userPrompt || !userPrompt.trim()) {
      return { success: false, error: 'Empty prompt provided' };
    }

    logger.info(`[ImageService] Received raw user prompt: "${userPrompt}"`);

    // 1. Enhance prompt with Gemini
    const enhancedPrompt = await this.enhancePromptWithGemini(userPrompt);
    logger.info(`[ImageService] Gemini Enhanced Prompt: "${enhancedPrompt}"`);

    // 2. Try Cloudflare Workers AI (Priority 1: FLUX.1 Schnell - 10,000 Free Neurons/Day)
    try {
      const cf = await this.getCloudflareConfig();
      if (cf.accountId && cf.apiToken) {
        logger.info(`[ImageService] Generating with Cloudflare Workers AI (${cf.imageModel})...`);
        const cfResult = await this._fetchFromCloudflareWorkersAI(enhancedPrompt, cf.accountId, cf.apiToken, cf.imageModel);
        if (cfResult && cfResult.buffer && cfResult.buffer.length > 2000) {
          logger.info(`[ImageService] Cloudflare Workers AI success! Image bytes: ${cfResult.buffer.length}`);
          return {
            success: true,
            buffer: cfResult.buffer,
            mimeType: cfResult.contentType,
            enhancedPrompt,
            modelUsed: `Cloudflare Workers AI (${cf.imageModel})`
          };
        }
      }
    } catch (cfErr) {
      logger.warn(`[ImageService] Cloudflare Workers AI attempt error: ${cfErr.message}. Continuing to fallback cascade...`);
    }

    const token = await this.getApiKey();
    const primaryModel = await this.getModel();
    const styleModel = this.detectStyleModel(userPrompt + ' ' + enhancedPrompt);

    // Build intelligent cascade list without duplicates
    const modelCascade = [];
    if (styleModel) modelCascade.push(styleModel);
    if (!modelCascade.includes(primaryModel)) modelCascade.push(primaryModel);
    for (const m of DEFAULT_MODEL_CASCADE) {
      if (!modelCascade.includes(m)) modelCascade.push(m);
    }

    // 2. Try Hugging Face cascade if token exists
    if (token) {
      for (const model of modelCascade) {
        try {
          logger.info(`[ImageService] Trying Hugging Face model: ${model}`);
          const hfResult = await this._fetchFromHuggingFace(enhancedPrompt, token, model);
          if (hfResult && hfResult.buffer && hfResult.buffer.length > 2000) {
            logger.info(`[ImageService] Hugging Face success with model: ${model} (${hfResult.buffer.length} bytes)`);
            return {
              success: true,
              buffer: hfResult.buffer,
              mimeType: hfResult.contentType.split(';')[0],
              enhancedPrompt,
              modelUsed: model
            };
          }
        } catch (hfErr) {
          logger.warn(`[ImageService] Model ${model} failed: ${hfErr.message}. Trying next candidate in cascade...`);
          // If HF serverless endpoints are deprecated (HTTP 410/400/404), skip remaining cascade to avoid delay
          if (/HTTP (?:410|404|400)/.test(hfErr.message)) {
            logger.info(`[ImageService] Hugging Face free tier endpoints deprecated/incompatible. Immediately switching to High-Res Open Engine...`);
            break;
          }
        }
      }
    }

    // 3. High-speed multi-gateway open fallback engine
    try {
      logger.info(`[ImageService] Switching to High-Res Open Fallback Engine...`);
      const fallbackResult = await this._fetchFromFallbackEngine(enhancedPrompt);
      if (fallbackResult && fallbackResult.buffer) {
        logger.info(`[ImageService] Fallback engine success! Image bytes: ${fallbackResult.buffer.length}`);
        return {
          success: true,
          buffer: fallbackResult.buffer,
          mimeType: fallbackResult.contentType.split(';')[0],
          enhancedPrompt,
          modelUsed: 'Open FLUX/Turbo Fallback'
        };
      }
    } catch (fbErr) {
      logger.error(`[ImageService] Image generation completely failed: ${fbErr.message}`);
      return { success: false, error: fbErr.message, enhancedPrompt };
    }

    return { success: false, error: 'Could not generate image' };
  }

  /**
   * Transform an uploaded photo into a stylized artwork (e.g. @ghibli, @anime, @pixar, @cyberpunk)
   * 1. Inspects photo features with Gemini Vision and builds an identity-preserving prompt
   * 2. Runs the prompt through our Multi-Model Cascade (FLUX.1 / Animagine XL / SDXL)
   * @param {string} imageBase64 
   * @param {string} mimeType 
   * @param {string} styleCaption 
   * @returns {Promise<{ success: boolean, buffer?: Buffer, mimeType?: string, enhancedPrompt?: string, styleName?: string, error?: string }>}
   */
  async transformPhotoToStyle(imageBase64, mimeType = 'image/jpeg', styleCaption = '@ghibli') {
    try {
      logger.info(`[ImageService] Transforming photo to style: "${styleCaption}"`);

      // 1. Generate identity-preserving style prompt with Gemini Vision
      let stylePrompt = await geminiService.generateStylePromptFromImage(imageBase64, mimeType, styleCaption);

      if (!stylePrompt) {
        // Fallback prompt if vision failed
        stylePrompt = `Studio Ghibli anime style illustration of a person, Hayao Miyazaki aesthetic, beautiful watercolor landscape, nostalgic, 8k resolution`;
      }

      logger.info(`[ImageService] Vision Generated Style Prompt: "${stylePrompt}"`);

      // 2. Generate the styled image with our robust multi-model engine
      const genResult = await this.generateImage(stylePrompt);

      // Determine human-readable style name for the caption
      let styleName = 'Studio Ghibli Anime';
      if (/@?anime\b/i.test(styleCaption)) styleName = 'Anime Animation';
      else if (/@?(pixar|cartoon|disney|3d)\b/i.test(styleCaption)) styleName = '3D Pixar Animation';
      else if (/@?cyberpunk\b/i.test(styleCaption)) styleName = 'Cyberpunk';
      else if (/@?(painting|oilpaint)\b/i.test(styleCaption)) styleName = 'Oil Painting';
      else if (/@?sketch\b/i.test(styleCaption)) styleName = 'Pencil Sketch';

      return {
        ...genResult,
        styleName,
        enhancedPrompt: stylePrompt
      };
    } catch (err) {
      logger.error(`[ImageService] transformPhotoToStyle error: ${err.message}`);
      return { success: false, error: err.message };
    }
  }
}

module.exports = new ImageService();
