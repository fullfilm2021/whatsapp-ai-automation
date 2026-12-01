/**
 * Helper Utility Functions
 */

const crypto = require('crypto');

/**
 * Format Phone Number into Baileys WhatsApp JID
 * @param {string} number - e.g. "15551234567" or "+15551234567"
 * @param {boolean} isGroup - Is group JID
 * @returns {string} JID e.g. "15551234567@s.whatsapp.net" or "1203630123@g.us"
 */
function formatJid(number, isGroup = false) {
  if (!number) return null;
  if (number.includes('@s.whatsapp.net') || number.includes('@g.us') || number.includes('@newsletter') || number.includes('@lid')) {
    return number;
  }
  let cleanNumber = number.replace(/[^0-9]/g, '');
  // Bangladeshi 11-digit starting with 01 e.g. 01712345678 -> 8801712345678
  if (cleanNumber.length === 11 && /^01[3-9]\d{8}$/.test(cleanNumber)) {
    cleanNumber = '880' + cleanNumber.substring(1);
  }
  // Bangladeshi 10-digit without leading 0 e.g. 1712345678 -> 8801712345678
  else if (cleanNumber.length === 10 && /^1[3-9]\d{8}$/.test(cleanNumber)) {
    cleanNumber = '880' + cleanNumber;
  }
  // Indian 10-digit starting with [6-9] e.g. 9876543210 -> 919876543210
  else if (cleanNumber.length === 10 && /^[6-9]\d{9}$/.test(cleanNumber)) {
    cleanNumber = '91' + cleanNumber;
  }
  if (isGroup) {
    return `${cleanNumber}@g.us`;
  }
  return `${cleanNumber}@s.whatsapp.net`;
}

/**
 * Clean Phone Number (numeric string only)
 */
function cleanPhoneNumber(number) {
  if (!number) return '';
  return number.replace(/[^0-9]/g, '');
}

/**
 * Generate 15-character Alphanumeric Unique Random API Key
 * Example: AB8X91QW7K2M4ZT
 */
function generateApiKey() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let key = '';
  const randomBytes = crypto.randomBytes(15);
  for (let i = 0; i < 15; i++) {
    key += chars[randomBytes[i] % chars.length];
  }
  return key;
}

/**
 * Generate Random String of length
 */
function generateRandomString(length = 16) {
  return crypto.randomBytes(length).toString('hex').substring(0, length);
}

/**
 * Sleep Delay Promise
 * @param {number} ms 
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Get Random Integer within range (inclusive)
 */
function getRandomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Parse Template Variables in String
 * Example: "Hello {{name}}, your OTP is {{otp}}" with { name: "Alex", otp: "1234" }
 */
function parseTemplateVariables(template, data = {}) {
  if (!template) return '';
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
    return data[key] !== undefined ? data[key] : match;
  });
}

/**
 * Parse and resolve Spintax / Spintext format {option1|option2|option3}
 * Supports nested spintax like {Hello|Hi {there|friend}}
 * Leaves template variables like {{name}} or {variable} untouched if no pipe delimiter exists.
 * @param {string} text 
 * @returns {string}
 */
function parseSpintext(text) {
  if (!text || typeof text !== 'string') return '';
  const spinRegex = /\{([^{}]+)\}/g;
  let prev;
  let result = text;
  let iterations = 0;
  // Repeat while there are innermost spin groups containing '|'
  do {
    prev = result;
    result = result.replace(spinRegex, (match, choices) => {
      if (choices.includes('|')) {
        const parts = choices.split('|');
        return parts[Math.floor(Math.random() * parts.length)];
      }
      return match;
    });
    iterations++;
  } while (result !== prev && iterations < 15);
  return result;
}

/**
 * Convert standard Markdown formatting to Native WhatsApp Formatting
/**
 * Strip AI audio emotion & stage direction tags (e.g. [thinking], [sad], [excited], [laugh], [pause], [sigh])
 * Ensures clean text for WhatsApp chat delivery and persistent chat memory.
 * @param {string} text 
 * @returns {string}
 */
function cleanEmotionTags(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\[OFFICE_PORTAL_ACTION:[\s\S]*?\]/gi, '')
    // Strip specific known audio emotion & speech direction markers
    .replace(/\[(?:thinking|thought|thoughts|sad|excited|happy|angry|stern|curious|warm|empathetic|confused|cheerful|pensive|worried|surprised|neutral|frustrated|joyful|friendly|laugh|laughs|laughter|giggle|giggles|sigh|sighs|chuckle|chuckles|gasp|gasps|whisper|whispers|clears throat|cough|coughs|pause|applause|cheering|screams|crying|cries|groan|groans|music|silence|inaudible|static|snort|humming|yawn|yawns|smiles|smile|relieved|hopeful|nervous|disappointed|proud|grateful)\]\s*/gi, '')
    // Strip any leading standalone bracketed emotion tag (e.g. ^[thinking], ^[excited])
    .replace(/^\[[a-zA-Z\s_-]{2,20}\]\s*/g, '')
    // Strip any trailing standalone bracketed emotion tag (e.g. [sad]$, [happy]$)
    .replace(/\s*\[[a-zA-Z\s_-]{2,20}\]$/g, '')
    .trim();
}

// Comprehensive Unicode Maps for Mathematical Superscripts and Subscripts
// Comprehensive Unicode Maps for Mathematical Superscripts and Subscripts
const SUPERSCRIPT_MAP = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', ' ': ' ',
  'a': 'ᵃ', 'b': 'ᵇ', 'c': 'ᶜ', 'd': 'ᵈ', 'e': 'ᵉ', 'f': 'ᶠ', 'g': 'ᵍ',
  'h': 'ʰ', 'i': 'ⁱ', 'j': 'ʲ', 'k': 'ᵏ', 'l': 'ˡ', 'm': 'ᵐ', 'n': 'ⁿ',
  'o': 'ᵒ', 'p': 'ᵖ', 'r': 'ʳ', 's': 'ˢ', 't': 'ᵗ', 'u': 'ᵘ', 'v': 'ᵛ',
  'w': 'ʷ', 'x': 'ˣ', 'y': 'ʸ', 'z': 'ᶻ',
  'A': 'ᴬ', 'B': 'ᴮ', 'D': 'ᴰ', 'E': 'ᴱ', 'G': 'ᴳ', 'H': 'ᴴ', 'I': 'ᴵ',
  'J': 'ᴶ', 'K': 'ᴷ', 'L': 'ᴸ', 'M': 'ᴹ', 'N': 'ᴺ', 'O': 'ᴼ', 'P': 'ᴾ',
  'R': 'ᴿ', 'T': 'ᵀ', 'U': 'ᵁ', 'V': 'ⱽ', 'W': 'ᵂ',
  'β': 'ᵝ', 'γ': 'ᵞ', 'δ': 'ᵟ', 'θ': 'ᶿ', 'φ': 'ᵠ', 'χ': 'ᵡ'
};

const SUBSCRIPT_MAP = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', ' ': ' ',
  'a': 'ₐ', 'e': 'ₑ', 'h': 'ₕ', 'i': 'ᵢ', 'j': 'ⱼ', 'k': 'ₖ', 'l': 'ₗ',
  'm': 'ₘ', 'n': 'ₙ', 'o': 'ₒ', 'p': 'ₚ', 'r': 'ᵣ', 's': 'ₛ', 't': 'ₜ',
  'u': 'ᵤ', 'v': 'ᵥ', 'x': 'ₓ',
  'β': 'ᵦ', 'γ': 'ᵧ', 'ρ': 'ᵨ', 'φ': 'ᵩ', 'χ': 'ᵪ'
};

function formatSuperscriptString(p) {
  if (p.trim() === '∞') return '^∞';
  if (p.includes('/')) {
    const parts = p.split('/');
    if (parts.length === 2) {
      const num = parts[0].split('').map(c => SUPERSCRIPT_MAP[c] || c).join('');
      const den = parts[1].split('').map(c => SUPERSCRIPT_MAP[c] || c).join('');
      return num + '/' + den;
    }
  }
  return p.split('').map(c => SUPERSCRIPT_MAP[c] || c).join('');
}

function formatSubscriptString(p) {
  return p.split('').map(c => SUBSCRIPT_MAP[c] || c).join('');
}

/**
 * Format raw Gemini LLM markdown/LaTeX response into clean, WhatsApp-compliant formatting:
 * - **bold** -> *bold*
 * - ### Headers -> *Headers*
 * - [Link](url) -> url (direct clickable link)
 */
function formatWhatsAppText(text) {
  if (!text) return '';
  let cleanedText = cleanEmotionTags(text);

  // 1. Convert HTML anchor tags <a href="url"...>text</a> to text: url
  cleanedText = cleanedText.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2: $1');
  // 2. Convert [link text](url) directly to text: url
  cleanedText = cleanedText.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1: $2');

  // 3. Stash & protect Code Blocks, Inline Code, and URLs from LaTeX & Math transformations
  const placeholders = [];
  const stash = (regex, prefix) => {
    cleanedText = cleanedText.replace(regex, (match) => {
      const token = `⟦⟦⟦${prefix}${placeholders.length}⟧⟧⟧`;
      placeholders.push({ token, val: match });
      return token;
    });
  };

  // Stash multiline code blocks
  stash(/```[\s\S]*?```/g, 'FENCEDCODE');
  // Stash inline code
  stash(/`[^`\n]+`/g, 'INLINECODE');
  // Stash all URLs (http:// or https://)
  stash(/https?:\/\/[^\s<>"'{}|\\^`\[\]]+/gi, 'SAFEURL');

  let result = cleanedText
    // Convert Headers # Header -> *Header*
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    // Convert Markdown **bold** to WhatsApp *bold*
    .replace(/\*\*(.*?)\*\*/g, '*$1*')

    // 0. LaTeX Matrix & Multiline Math Environments
    .replace(/\\begin\{(?:pmatrix|bmatrix|vmatrix|matrix)\}([\s\S]*?)\\end\{(?:pmatrix|bmatrix|vmatrix|matrix)\}/gi, (_, body) => {
      const rows = body.trim().split(/\\\\|\n/).map(r => r.trim()).filter(Boolean);
      return '[\n  ' + rows.map(r => r.replace(/&/g, '  ').trim()).join('\n  ') + '\n]';
    })
    .replace(/\\begin\{(?:align\*?|equation\*?|gather\*?)\}([\s\S]*?)\\end\{(?:align\*?|equation\*?|gather\*?)\}/gi, (_, body) => {
      return body.replace(/&/g, '').replace(/\\\\/g, '\n').trim();
    })

    // 1. LaTeX accents & vector decorations
    .replace(/\\vec\{([a-zA-Z])\}/g, '$1\u20D7')
    .replace(/\\hat\{([a-zA-Z])\}/g, '$1\u0302')
    .replace(/\\(?:bar|overline)\{([a-zA-Z0-9])\}/g, '$1\u0304')
    .replace(/\\dot\{([a-zA-Z])\}/g, '$1\u0307')
    .replace(/\\ddot\{([a-zA-Z])\}/g, '$1\u0308')

    // 2. Greek Uppercase (Case-Sensitive, lookahead preserves underscores & subscripts)
    .replace(/\\Gamma(?![a-zA-Z])/g, 'Γ')
    .replace(/\\Delta(?![a-zA-Z])/g, 'Δ')
    .replace(/\\Theta(?![a-zA-Z])/g, 'Θ')
    .replace(/\\Lambda(?![a-zA-Z])/g, 'Λ')
    .replace(/\\Xi(?![a-zA-Z])/g, 'Ξ')
    .replace(/\\Pi(?![a-zA-Z])/g, 'Π')
    .replace(/\\Sigma(?![a-zA-Z])/g, 'Σ')
    .replace(/\\Upsilon(?![a-zA-Z])/g, 'Υ')
    .replace(/\\Phi(?![a-zA-Z])/g, 'Φ')
    .replace(/\\Psi(?![a-zA-Z])/g, 'Ψ')
    .replace(/\\Omega(?![a-zA-Z])/g, 'Ω')

    // 3. Greek Lowercase (Case-Sensitive)
    .replace(/\\alpha(?![a-zA-Z])/g, 'α')
    .replace(/\\beta(?![a-zA-Z])/g, 'β')
    .replace(/\\gamma(?![a-zA-Z])/g, 'γ')
    .replace(/\\delta(?![a-zA-Z])/g, 'δ')
    .replace(/\\(?:epsilon|varepsilon)(?![a-zA-Z])/g, 'ε')
    .replace(/\\zeta(?![a-zA-Z])/g, 'ζ')
    .replace(/\\eta(?![a-zA-Z])/g, 'η')
    .replace(/\\(?:theta|vartheta)(?![a-zA-Z])/g, 'θ')
    .replace(/\\iota(?![a-zA-Z])/g, 'ι')
    .replace(/\\(?:kappa|varkappa)(?![a-zA-Z])/g, 'κ')
    .replace(/\\lambda(?![a-zA-Z])/g, 'λ')
    .replace(/\\mu(?![a-zA-Z])/g, 'μ')
    .replace(/\\nu(?![a-zA-Z])/g, 'ν')
    .replace(/\\xi(?![a-zA-Z])/g, 'ξ')
    .replace(/\\(?:pi|varpi)(?![a-zA-Z])/g, 'π')
    .replace(/\\(?:rho|varrho)(?![a-zA-Z])/g, 'ρ')
    .replace(/\\(?:sigma|varsigma)(?![a-zA-Z])/g, 'σ')
    .replace(/\\tau(?![a-zA-Z])/g, 'τ')
    .replace(/\\upsilon(?![a-zA-Z])/g, 'υ')
    .replace(/\\(?:phi|varphi)(?![a-zA-Z])/g, 'φ')
    .replace(/\\chi(?![a-zA-Z])/g, 'χ')
    .replace(/\\psi(?![a-zA-Z])/g, 'ψ')
    .replace(/\\omega(?![a-zA-Z])/g, 'ω')

    // 4. Degree, Physics & Mathematical Constants
    .replace(/\\(?:degree|\^\\circ|\^\{\\circ\})(?![a-zA-Z])/gi, '°')
    .replace(/\^\\circ(?![a-zA-Z])/gi, '°')
    .replace(/\\infty(?![a-zA-Z])/gi, '∞')
    .replace(/\\hbar(?![a-zA-Z])/gi, 'ℏ')
    .replace(/\\prime(?![a-zA-Z])/gi, '′')
    .replace(/\\ell(?![a-zA-Z])/gi, 'ℓ')
    .replace(/\\aleph(?![a-zA-Z])/gi, 'ℵ')
    .replace(/\\beth(?![a-zA-Z])/gi, 'ℶ')
    .replace(/\\wp(?![a-zA-Z])/gi, '℘')
    .replace(/\\Re(?![a-zA-Z])/g, 'ℜ')
    .replace(/\\Im(?![a-zA-Z])/g, 'ℑ')

    // 5. Blackboard Bold Number Sets (R, N, Z, Q, C, P, H)
    .replace(/\\(?:mathbb|mathbf)\{R\}/g, 'ℝ')
    .replace(/\\(?:mathbb|mathbf)\{N\}/g, 'ℕ')
    .replace(/\\(?:mathbb|mathbf)\{Z\}/g, 'ℤ')
    .replace(/\\(?:mathbb|mathbf)\{Q\}/g, 'ℚ')
    .replace(/\\(?:mathbb|mathbf)\{C\}/g, 'ℂ')
    .replace(/\\(?:mathbb|mathbf)\{P\}/g, 'ℙ')
    .replace(/\\(?:mathbb|mathbf)\{H\}/g, 'ℍ')

    // 6. Mathematical Operators
    .replace(/\\times(?![a-zA-Z])/gi, '×')
    .replace(/\\div(?![a-zA-Z])/gi, '÷')
    .replace(/\\pm(?![a-zA-Z])/gi, '±')
    .replace(/\\mp(?![a-zA-Z])/gi, '∓')
    .replace(/\\cdot(?![a-zA-Z])/gi, '·')
    .replace(/\\bullet(?![a-zA-Z])/gi, '•')
    .replace(/\\(?:dots|cdots|ldots)(?![a-zA-Z])/gi, '...')
    .replace(/\\(?:vdots)(?![a-zA-Z])/gi, '⋮')
    .replace(/\\(?:ddots)(?![a-zA-Z])/gi, '⋱')
    .replace(/\\(?:udots)(?![a-zA-Z])/gi, '⋰')
    .replace(/\\(?:circ)(?![a-zA-Z])/gi, '°')
    .replace(/\\(?:ast|star)(?![a-zA-Z])/gi, '★')
    .replace(/\\dagger(?![a-zA-Z])/gi, '†')
    .replace(/\\ddagger(?![a-zA-Z])/gi, '‡')
    .replace(/\\oplus(?![a-zA-Z])/gi, '⊕')
    .replace(/\\ominus(?![a-zA-Z])/gi, '⊖')
    .replace(/\\otimes(?![a-zA-Z])/gi, '⊗')
    .replace(/\\oslash(?![a-zA-Z])/gi, '⊘')
    .replace(/\\odot(?![a-zA-Z])/gi, '⊙')
    .replace(/\\circledast(?![a-zA-Z])/gi, '⊛')
    .replace(/\\circledcirc(?![a-zA-Z])/gi, '⊚')
    .replace(/\\boxplus(?![a-zA-Z])/gi, '⊞')
    .replace(/\\boxminus(?![a-zA-Z])/gi, '⊟')
    .replace(/\\boxtimes(?![a-zA-Z])/gi, '⊠')
    .replace(/\\boxdot(?![a-zA-Z])/gi, '⊡')
    .replace(/\\amalg(?![a-zA-Z])/gi, '⨿')

    // 7. Comparison & Relations
    .replace(/\\not\s*=/g, '≠')
    .replace(/\\not\s*</g, '≮')
    .replace(/\\not\s*>/g, '≯')
    .replace(/\\not\s*\\in(?![a-zA-Z])/g, '∉')
    .replace(/\\not\s*\\equiv(?![a-zA-Z])/g, '≢')
    .replace(/\\(?:ge|geq|geqq)(?![a-zA-Z])/gi, '≥')
    .replace(/\\(?:le|leq|leqq)(?![a-zA-Z])/gi, '≤')
    .replace(/\\(?:neq|ne)(?![a-zA-Z])/gi, '≠')
    .replace(/\\approx(?![a-zA-Z])/gi, '≈')
    .replace(/\\(?:equiv)(?![a-zA-Z])/gi, '≡')
    .replace(/\\(?:cong)(?![a-zA-Z])/gi, '≅')
    .replace(/\\sim(?![a-zA-Z])/gi, '∼')
    .replace(/\\simeq(?![a-zA-Z])/gi, '≃')
    .replace(/\\asymp(?![a-zA-Z])/gi, '≍')
    .replace(/\\doteq(?![a-zA-Z])/gi, '≐')
    .replace(/\\approxeq(?![a-zA-Z])/gi, '≊')
    .replace(/\\propto(?![a-zA-Z])/gi, '∝')
    .replace(/\\ll(?![a-zA-Z])/gi, '≪')
    .replace(/\\gg(?![a-zA-Z])/gi, '≫')
    .replace(/\\lll(?![a-zA-Z])/gi, '⋘')
    .replace(/\\ggg(?![a-zA-Z])/gi, '⋙')
    .replace(/\\parallel(?![a-zA-Z])/gi, '∥')
    .replace(/\\nparallel(?![a-zA-Z])/gi, '∦')
    .replace(/\\perp(?![a-zA-Z])/gi, '⊥')
    .replace(/\\nmid(?![a-zA-Z])/gi, '∤')
    .replace(/\\mid(?![a-zA-Z])/gi, '|')
    .replace(/\\prec(?![a-zA-Z])/gi, '≺')
    .replace(/\\succ(?![a-zA-Z])/gi, '≻')
    .replace(/\\preceq(?![a-zA-Z])/gi, '⪯')
    .replace(/\\succeq(?![a-zA-Z])/gi, '⪰')

    // 8. Arrows & Directional Indicators
    .replace(/\\(?:Rightarrow|implies|Longrightarrow)(?![a-zA-Z])/g, '⇒')
    .replace(/\\(?:rightarrow|to|longrightarrow)(?![a-zA-Z])/gi, '→')
    .replace(/\\(?:Leftarrow|Longleftarrow)(?![a-zA-Z])/g, '⇐')
    .replace(/\\(?:leftarrow|gets|longleftarrow)(?![a-zA-Z])/gi, '←')
    .replace(/\\(?:leftrightarrow|longleftrightarrow)(?![a-zA-Z])/gi, '↔')
    .replace(/\\(?:Leftrightarrow|iff|Longleftrightarrow)(?![a-zA-Z])/g, '⇔')
    .replace(/\\uparrow(?![a-zA-Z])/gi, '↑')
    .replace(/\\downarrow(?![a-zA-Z])/gi, '↓')
    .replace(/\\updownarrow(?![a-zA-Z])/gi, '↕')
    .replace(/\\Uparrow(?![a-zA-Z])/g, '⇑')
    .replace(/\\Downarrow(?![a-zA-Z])/g, '⇓')
    .replace(/\\Updownarrow(?![a-zA-Z])/g, '⇕')
    .replace(/\\nearrow(?![a-zA-Z])/gi, '↗')
    .replace(/\\searrow(?![a-zA-Z])/gi, '↘')
    .replace(/\\swarrow(?![a-zA-Z])/gi, '↙')
    .replace(/\\nwarrow(?![a-zA-Z])/gi, '↖')
    .replace(/\\(?:mapsto|longmapsto)(?![a-zA-Z])/gi, '↦')
    .replace(/\\hookleftarrow(?![a-zA-Z])/gi, '↩')
    .replace(/\\hookrightarrow(?![a-zA-Z])/gi, '↪')
    .replace(/\\rightharpoonup(?![a-zA-Z])/gi, '⇀')
    .replace(/\\leftharpoonup(?![a-zA-Z])/gi, '↼')
    .replace(/\\rightleftharpoons(?![a-zA-Z])/gi, '⇌')

    // 9. Logic & Set Theory
    .replace(/\\forall(?![a-zA-Z])/gi, '∀')
    .replace(/\\exists(?![a-zA-Z])/gi, '∃')
    .replace(/\\nexists(?![a-zA-Z])/gi, '∄')
    .replace(/\\therefore(?![a-zA-Z])/gi, '∴')
    .replace(/\\because(?![a-zA-Z])/gi, '∵')
    .replace(/\\(?:neg|lnot)(?![a-zA-Z])/gi, '¬')
    .replace(/\\(?:land|wedge)(?![a-zA-Z])/gi, '∧')
    .replace(/\\(?:lor|vee)(?![a-zA-Z])/gi, '∨')
    .replace(/\\top(?![a-zA-Z])/gi, '⊤')
    .replace(/\\bot(?![a-zA-Z])/gi, '⊥')
    .replace(/\\in(?![a-zA-Z])/gi, '∈')
    .replace(/\\notin(?![a-zA-Z])/gi, '∉')
    .replace(/\\(?:ni|owns)(?![a-zA-Z])/gi, '∋')
    .replace(/\\subset(?![a-zA-Z])/gi, '⊂')
    .replace(/\\supset(?![a-zA-Z])/gi, '⊃')
    .replace(/\\subseteq(?![a-zA-Z])/gi, '⊆')
    .replace(/\\supseteq(?![a-zA-Z])/gi, '⊇')
    .replace(/\\subsetneq(?![a-zA-Z])/gi, '⊊')
    .replace(/\\supsetneq(?![a-zA-Z])/gi, '⊋')
    .replace(/\\nsubseteq(?![a-zA-Z])/gi, '⊈')
    .replace(/\\nsupseteq(?![a-zA-Z])/gi, '⊉')
    .replace(/\\cup(?![a-zA-Z])/gi, '∪')
    .replace(/\\cap(?![a-zA-Z])/gi, '∩')
    .replace(/\\uplus(?![a-zA-Z])/gi, '⊎')
    .replace(/\\sqcap(?![a-zA-Z])/gi, '⊓')
    .replace(/\\sqcup(?![a-zA-Z])/gi, '⊔')
    .replace(/\\(?:emptyset|empty)(?![a-zA-Z])/gi, '∅')
    .replace(/\\(?:setminus|smallsetminus)(?![a-zA-Z])/gi, '\\')
    .replace(/\\vdash(?![a-zA-Z])/gi, '⊢')
    .replace(/\\dashv(?![a-zA-Z])/gi, '⊣')
    .replace(/\\models(?![a-zA-Z])/gi, '⊨')

    // 10. Calculus, Sums, Integrals & Vectors
    .replace(/\\sum(?![a-zA-Z])/gi, '∑')
    .replace(/\\prod(?![a-zA-Z])/gi, '∏')
    .replace(/\\coprod(?![a-zA-Z])/gi, '∐')
    .replace(/\\oint(?![a-zA-Z])/gi, '∮')
    .replace(/\\iiint(?![a-zA-Z])/gi, '∭')
    .replace(/\\iint(?![a-zA-Z])/gi, '∬')
    .replace(/\\int(?![a-zA-Z])/gi, '∫')
    .replace(/\\partial(?![a-zA-Z])/gi, '∂')
    .replace(/\\nabla(?![a-zA-Z])/gi, '∇')

    // 11. Geometry, Units & Symbols
    .replace(/\\angle(?![a-zA-Z])/gi, '∠')
    .replace(/\\measuredangle(?![a-zA-Z])/gi, '∡')
    .replace(/\\sphericalangle(?![a-zA-Z])/gi, '∢')
    .replace(/\\triangle(?![a-zA-Z])/gi, '△')
    .replace(/\\square(?![a-zA-Z])/gi, '□')
    .replace(/\\(?:Diamond|diamond)(?![a-zA-Z])/gi, '◇')
    .replace(/\\checkmark(?![a-zA-Z])/gi, '✓')
    .replace(/\\angstrom(?![a-zA-Z])/gi, 'Å')
    .replace(/\\micro(?![a-zA-Z])/gi, 'µ')
    .replace(/\\celsius(?![a-zA-Z])/gi, '℃')
    .replace(/\\fahrenheit(?![a-zA-Z])/gi, '℉')
    .replace(/\\permil(?![a-zA-Z])/gi, '‰')
    .replace(/\\%/g, '%')

    // 12. Brackets, Norms & Delimiters
    .replace(/\\langle(?![a-zA-Z])/gi, '⟨')
    .replace(/\\rangle(?![a-zA-Z])/gi, '⟩')
    .replace(/\\lceil(?![a-zA-Z])/gi, '⌈')
    .replace(/\\rceil(?![a-zA-Z])/gi, '⌉')
    .replace(/\\lfloor(?![a-zA-Z])/gi, '⌊')
    .replace(/\\rfloor(?![a-zA-Z])/gi, '⌋')
    .replace(/\\(?:Vert|\|)(?![a-zA-Z])/g, '‖')
    .replace(/\\left\s*([(\[{|])/gi, '$1')
    .replace(/\\right\s*([)\]}|])/gi, '$1')
    .replace(/\\left\./gi, '')
    .replace(/\\right\./gi, '')

    // 13. Combinatorics & Special Functions
    .replace(/\\binom\{([^}]*)\}\{([^}]*)\}/gi, 'C($1, $2)')
    .replace(/\\pmod\{([^}]*)\}/gi, '(mod $1)')
    .replace(/\\bmod(?![a-zA-Z])/gi, 'mod')
    .replace(/\\lim_\{([^}]+)\}/gi, 'lim ($1)')
    .replace(/\\(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|lg|exp|lim|det|gcd|max|min|sup|inf|dim|ker|deg|arg)(?![a-zA-Z])/gi, '$1')

    // 14. Convert LaTeX ^{...} and _{...} (Runs after symbol resolution)
    .replace(/\^{([^}]+)}/g, (_, p) => formatSuperscriptString(p))
    .replace(/_{([^}]+)}/g, (_, p) => formatSubscriptString(p))

    // 15. N-th root: \sqrt[3]{x} -> ³√(x), \sqrt[n]{x} -> ⁿ√(x)
    .replace(/\\sqrt\[([^\]]+)\]\{([^}]*)\}/gi, (_, root, val) => {
      const supRoot = root.split('').map(c => SUPERSCRIPT_MAP[c] || c).join('');
      return `${supRoot}√(${val})`;
    })
    // Square root: \sqrt{x} -> √(x)
    .replace(/\\sqrt\{([^}]*)\}/gi, '√($1)')

    // 16. LaTeX fractions: \frac{a}{b}, \dfrac{a}{b}, \tfrac{a}{b} -> (a/b)
    .replace(/\\(?:frac|dfrac|tfrac)\{([^}]*)\}\{([^}]*)\}/gi, '($1/$2)')
    // Strip LaTeX display math: $$...$$ or \[...\]
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    // Strip LaTeX inline math: $...$ or \(...\)
    .replace(/\$([^$\n]+?)\$/g, '$1')
    .replace(/\\\((.+?)\\\)/g, '$1')
    .replace(/\$/g, '')
    // Convert LaTeX bold/italics/text wrappers (handles both \text{...} and un-backslashed text{...})
    .replace(/\\textbf\{([^}]*)\}/gi, '*$1*')
    .replace(/\\textit\{([^}]*)\}/gi, '_$1_')
    .replace(/\\?(?:text|mathrm|mathbf|mathit|operatorname|cancel)\{([^}]*)\}/gi, '$1')
    // Convert standard unbraced ^ superscripts (e.g. 50^50 -> 50⁵⁰, x^2 -> x², (r/100)^2 -> (r/100)²)
    .replace(/(?<=[a-zA-Z0-9\u0370-\u03FF)\]}])\^([0-9]+|[a-zA-Z\u0370-\u03FF+-]+)/g, (_, p) => p ? p.split('').map(c => SUPERSCRIPT_MAP[c] || c).join('') : '')
    // Convert parenthesized powers (e.g. ^(1/4) -> ¹/⁴, ^(2) -> ², ^(n+1) -> ⁿ⁺¹)
    .replace(/(?<=[a-zA-Z0-9\u0370-\u03FF)\]}])\^\(([^)]+)\)/g, (_, p) => formatSuperscriptString(p))
    // Clean redundant double parentheses: ((5)²) -> (5²), ((r/100))² -> (r/100)², ((168/100)) -> (168/100)
    .replace(/\(\(([0-9a-zA-Z\u0370-\u03FF]+)\)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)\)/g, '($1$2)')
    .replace(/\(\(([a-zA-Z0-9\u0370-\u03FF+\-*\/.,\s]+)\)\)/g, '($1)')
    // Convert unbraced subscripts (e.g. H_2O -> H₂O, a_10 -> a₁₀, λ_0 -> λ₀, ∫_0 -> ∫₀) - capped at max 4 digits to prevent timestamp/hash mutilation
    .replace(/(?<=[a-zA-Z0-9\u0370-\u03FF)\]}∫∬∭∮∑∏])_([0-9]{1,4}|[a-zA-Z\u0370-\u03FF](?![a-zA-Z0-9\u0370-\u03FF]))/g, (_, p) => p ? p.split('').map(c => SUBSCRIPT_MAP[c] || c).join('') : '')
    // Remove remaining lone backslashes or wrappers from specific LaTeX math commands
    .replace(/\\(?:frac|dfrac|tfrac|sqrt|text|mathrm|mathbf|mathit|left|right|begin|end|limits|over|quad|qquad)\{([^}]*)\}/gi, '$1')
    .replace(/\\(?:frac|dfrac|tfrac|sqrt|text|mathrm|mathbf|mathit|left|right|begin|end|limits|over|quad|qquad)(?![a-zA-Z])/gi, '')
    // Auto-correct common Bengali LLM token fusion glitches (e.g. জানালেন্দনন্দনকে -> জানালে অভিনন্দনকে)
    .replace(/(জানালে|জানিয়ে|বললে|মেলালে|পাঠালে)ন্দনন্দনকে/g, '$1 অভিনন্দনকে')
    .replace(/জানালেন্দনন্দন/g, 'জানালে অভিনন্দন')
    // Auto-correct LLM Bengali spelling hallucinations for owner name (e.g. অমিন্ন্দনকে, অবিনন্দন -> অভিনন্দন)
    .replace(/অমিন্ন্দন([কে|র|য়ের|দা|বাবু]*)/g, 'অভিনন্দন$1')
    .replace(/অমিনন্দন([কে|র|য়ের|দা|বাবু]*)/g, 'অভিনন্দন$1')
    .replace(/অবিনন্দন([কে|র|য়ের|দা|বাবু]*)/g, 'অভিনন্দন$1')
    .replace(/অবিন্দন([কে|র|য়ের|দা|বাবু]*)/g, 'অভিনন্দন$1')
    // Collapse excessive blank lines (3+ into max 2)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 4. Restore stashed URLs, inline code, and code blocks in reverse order
  for (let i = placeholders.length - 1; i >= 0; i--) {
    result = result.replace(placeholders[i].token, placeholders[i].val);
  }

  return result;
}


/**
 * Normalize any phone number input to strict E.164 format WITHOUT a leading plus sign.
 * Examples:
 *   "+1 (234) 567-8901"  -> "12345678901"
 *   "+919876543210"      -> "919876543210"
 *   "9876543210"         -> "919876543210"  (10-digit Indian auto-prefixed with 91)
 *   "9198765@s.whatsapp.net" -> "9198765"
 *   "@lid" JIDs          -> "" (rejected)
 *   14+ digit LID IDs    -> "" (rejected)
 * @param {string|number} number
 * @returns {string} E.164 digits without '+', or '' if invalid/LID
 */
function normalizePhoneNumber(number) {
  if (!number) return '';
  let str = String(number).trim();

  // If input explicitly contains @lid domain, it is a WhatsApp Linked Identity ID, not a phone number
  if (str.includes('@lid')) {
    return '';
  }

  // Strip WhatsApp domain suffix (@s.whatsapp.net, @c.us, etc.)
  if (str.includes('@')) {
    str = str.split('@')[0];
  }

  // Strip Baileys device identifier suffix (:0, :1, etc.)
  if (str.includes(':')) {
    str = str.split(':')[0];
  }

  // Strip ALL non-digit characters (covers +, spaces, dashes, dots, parentheses, etc.)
  const cleanDigits = str.replace(/[^0-9]/g, '');

  if (!cleanDigits) return '';

  // WhatsApp LIDs (Linked Identity IDs) are internal identifiers with 14 or more digits that are not phone numbers.
  // Genuine E.164 numbers without '+' are max 15 digits per ITU-T E.164, but realistically max 13 in practice.
  if (cleanDigits.length >= 14) {
    return '';
  }

  // 1. Normalize 13-digit Bangladeshi numbers with '880' (e.g. 8801712345678)
  if (cleanDigits.length === 13 && /^8801[3-9]\d{8}$/.test(cleanDigits)) {
    return cleanDigits;
  }

  // 2. Auto-prefix 11-digit Bangladeshi numbers with '01' (e.g. 01712345678 -> 8801712345678)
  if (cleanDigits.length === 11 && /^01[3-9]\d{8}$/.test(cleanDigits)) {
    return '880' + cleanDigits.substring(1);
  }

  // 3. Auto-prefix 10-digit Bangladeshi numbers starting with '1' (e.g. 1712345678 -> 8801712345678)
  if (cleanDigits.length === 10 && /^1[3-9]\d{8}$/.test(cleanDigits)) {
    return '880' + cleanDigits;
  }

  // 4. Normalize 12-digit Indian numbers with '91' country code (e.g. 919876543210)
  if (cleanDigits.length === 12 && /^91[6-9]\d{9}$/.test(cleanDigits)) {
    return cleanDigits;
  }

  // 5. Auto-prefix 10-digit Indian numbers with '91' country code (e.g. 9876543210 -> 919876543210)
  if (cleanDigits.length === 10 && /^[6-9]\d{9}$/.test(cleanDigits)) {
    return '91' + cleanDigits;
  }

  // All other cases: return the clean digit string as-is (already E.164 without '+')
  return cleanDigits;
}

/**
 * Format Phone Number into display format: +91 / +880
 * @param {string|number} number
 * @returns {string} e.g. "+91 98765 43210" or "+880 1712-345678"
 */
function formatDisplayPhone(number) {
  if (!number) return '';
  let str = String(number).trim();

  // Extract clean digits
  if (str.includes('@')) str = str.split('@')[0];
  if (str.includes(':')) str = str.split(':')[0];
  const digits = str.replace(/[^0-9]/g, '');

  if (!digits) return str;

  // 13-digit Bangladeshi number starting with 8801: e.g. 8801712345678 -> +880 1712-345678
  if (digits.length === 13 && /^8801[3-9]\d{8}$/.test(digits)) {
    return `+880 ${digits.substring(3, 7)}-${digits.substring(7)}`;
  }

  // 11-digit Bangladeshi number starting with 01: e.g. 01712345678 -> +880 1712-345678
  if (digits.length === 11 && /^01[3-9]\d{8}$/.test(digits)) {
    return `+880 ${digits.substring(1, 5)}-${digits.substring(5)}`;
  }

  // 10-digit Indian number: e.g. 9876543210 -> +91 98765 43210
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `+91 ${digits.substring(0, 5)} ${digits.substring(5)}`;
  }

  // 12-digit Indian number starting with 91: e.g. 919876543210 -> +91 98765 43210
  if (digits.length === 12 && /^91[6-9]\d{9}$/.test(digits)) {
    const local = digits.substring(2);
    return `+91 ${local.substring(0, 5)} ${local.substring(5)}`;
  }

  // General fallback: add '+' if missing
  if (str.startsWith('+')) return str;
  return '+' + digits;
}

/**
 * Get formatted Kolkata (Asia/Kolkata) datetime string: YYYY-MM-DD HH:mm:ss
 * @param {Date|string|number} [date]
 * @returns {string} e.g. "2026-08-18 11:48:36"
 */
function getKolkataDateTime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).replace('T', ' ');
}

/**
 * Check if a user's account is active and subscription plan is valid
 * @param {object} user - Object with { role, status, subscription_plan, subscription_ends_at, trial_ends_at }
 * @returns {{ isValid: boolean, isSuspended: boolean, isExpired: boolean, reason: string }}
 */
function checkUserSubscriptionAndStatus(user) {
  if (!user) {
    return { isValid: false, isSuspended: false, isExpired: false, reason: 'User not found' };
  }

  // Admin is always unrestricted
  if (user.role === 'admin') {
    return { isValid: true, isSuspended: false, isExpired: false, reason: 'Admin account' };
  }

  // 1. Check Account Status (banned, suspended, inactive)
  if (user.status === 'suspended' || user.status === 'banned') {
    return { isValid: false, isSuspended: true, isExpired: false, reason: 'Account has been suspended or banned' };
  }
  if (user.status !== 'active') {
    return { isValid: false, isSuspended: true, isExpired: false, reason: 'Account is inactive' };
  }

  // 2. Check Subscription / Trial Validity Expiration
  const now = new Date();
  if (user.subscription_plan === 'expired') {
    return { isValid: false, isSuspended: false, isExpired: true, reason: 'Subscription plan has expired' };
  }
  if (user.subscription_plan === 'free') {
    return { isValid: true, isSuspended: false, isExpired: false, reason: 'Lifetime free plan' };
  }
  if (user.subscription_plan === 'pro') {
    if (user.subscription_ends_at) {
      const endsAt = new Date(user.subscription_ends_at);
      if (endsAt < now) {
        return { isValid: false, isSuspended: false, isExpired: true, reason: 'Pro subscription has expired' };
      }
    }
  } else if (user.subscription_plan === 'trial') {
    if (user.trial_ends_at) {
      const trialEndsAt = new Date(user.trial_ends_at);
      if (trialEndsAt < now) {
        return { isValid: false, isSuspended: false, isExpired: true, reason: 'Free trial has expired' };
      }
    }
  }

  return { isValid: true, isSuspended: false, isExpired: false, reason: 'Account active and valid' };
}

/**
 * Check if a message is a trivial acknowledgment, greeting, or emoji-only filler
 * where heavy RAG (PDF chunks) and live-feed injections should be skipped.
 * @param {string} text
 * @returns {boolean}
 */
function isTrivialConversationalMessage(text) {
  if (!text || typeof text !== 'string') return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  // Never treat questions or messages containing digits (IDs, PNR, plot no, phone) as trivial
  if (trimmed.includes('?') || /\d/.test(trimmed)) return false;

  const clean = trimmed
    .toLowerCase()
    .replace(/[.,!?;:'"()\[\]{}\-_~`|/\\*#@&^%$+=<>।॥]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean || !/[\p{L}\p{N}]/u.test(clean)) return true;

  const trivialPattern = /^(?:hm+|hmm+|acha|achha|accha|achchha|ok|okay|okey|okk+|k|kk|na|naa+|na\s+na+|no|nope|yes|yep|yeah|ha|haa+|haan+|hyan|thik\s*ache|thik\s*achhe|theek\s*hai|thik\s*hai|thx|thanks|thank\s*you|tysm|ty|dhonnobad|dhanyawad|dhanyabad|hi+|hello+|hlw|helo|hey+|namaskar|nomoskar|namaste|good\s*morning|good\s*afternoon|good\s*evening|good\s*night|gm|gn|bye+|tata|see\s*you|seen|noted|buji|bujhlam|bujhechi|oh+|o+|oo+|আচ্ছা|হুম+|হুঁ|ওকে|ঠিক\s*আছে|ঠিক|না|হ্যাঁ|হ্যা|ধন্যবাদ|নমস্কার|হ্যালো|হাই|বাই|বুঝলাম|বুঝেছি)(?:\s+(?:dada|da|di|didi|bro|bhai|sir|madam|mam|ji))?$/i;

  return trivialPattern.test(clean);
}

module.exports = {
  formatJid,
  cleanPhoneNumber,
  normalizePhoneNumber,
  formatDisplayPhone,
  getKolkataDateTime,
  generateApiKey,
  generateRandomString,
  sleep,
  delay: sleep,
  getRandomInt,
  parseTemplateVariables,
  parseSpintext,
  formatWhatsAppText,
  cleanEmotionTags,
  checkUserSubscriptionAndStatus,
  isTrivialConversationalMessage
};


