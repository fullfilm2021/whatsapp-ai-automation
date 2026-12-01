/**
 * Multer File Upload Middleware
 * Categorized storage architecture:
 * - /uploads/chat/            -> Live chat and messaging attachments (images, voice, video, docs)
 * - /uploads/broadcast/       -> Bulk campaign media, contacts files, and office alerts
 * - /uploads/payments/        -> Subscription renewal payment receipts & screenshots
 * - /uploads/knowledge_base/  -> Indexed PDF documents for RAG AI
 * - /uploads/print-queue/     -> Documents submitted for print orders
 * - /uploads/statuses/        -> WhatsApp status media
 * - /uploads/media/           -> Incoming WhatsApp media downloads
 * - /uploads/temp/            -> Temporary session imports, zip extractions, etc.
 */

const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const appConfig = require('../config/app');

const uploadDir = appConfig.paths.uploads;
const subDirs = [
  'chat',
  'broadcast',
  'payments',
  'knowledge_base',
  'print-queue',
  'statuses',
  'media',
  'temp'
];

// Ensure root and all categorized subdirectories exist
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
for (const sub of subDirs) {
  const d = path.join(uploadDir, sub);
  if (!fs.existsSync(d)) {
    fs.mkdirSync(d, { recursive: true });
  }
}

/**
 * Determine upload category directory from request endpoint
 */
function resolveUploadCategory(req) {
  const url = (req.originalUrl || req.baseUrl || req.url || '').toLowerCase();
  if (url.includes('/chat') || url.includes('/live') || url.includes('/message')) {
    return 'chat';
  }
  if (url.includes('/broadcast') || url.includes('/office-alert') || url.includes('/greeting')) {
    return 'broadcast';
  }
  if (url.includes('/payment')) {
    return 'payments';
  }
  if (url.includes('/status')) {
    return 'statuses';
  }
  if (url.includes('/print')) {
    return 'print-queue';
  }
  if (url.includes('/session') || url.includes('/import')) {
    return 'temp';
  }
  return '';
}

const fileFilter = (req, file, cb) => {
  // Allow common media, documents, CSV, and Excel spreadsheets
  const allowedExtensions = [
    '.jpg', '.jpeg', '.png', '.webp', '.gif',
    '.mp4', '.avi', '.mov', '.mkv', '.3gp',
    '.mp3', '.ogg', '.opus', '.wav', '.aac',
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.zip', '.txt'
  ];

  const ext = path.extname(file.originalname).toLowerCase();
  if (allowedExtensions.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error(`File extension ${ext} is not supported.`), false);
  }
};

/**
 * Dynamic Storage: Automatically routes files to categorized subdirectory
 */
const dynamicStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const category = req._uploadCategory || resolveUploadCategory(req);
    const targetDir = category ? path.join(uploadDir, category) : uploadDir;
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    cb(null, targetDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueName = `${Date.now()}-${uuidv4()}${ext}`;
    cb(null, uniqueName);
  }
});

/**
 * Factory helper for explicitly pinned category storage
 */
function createCategoryStorage(category) {
  const targetDir = path.join(uploadDir, category);
  return multer.diskStorage({
    destination: (req, file, cb) => {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      cb(null, targetDir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const uniqueName = `${Date.now()}-${uuidv4()}${ext}`;
      cb(null, uniqueName);
    }
  });
}

// Knowledge Base PDF uploads directory (/uploads/knowledge_base)
const kbUploadDir = appConfig.paths.knowledgeBaseUploads || path.join(uploadDir, 'knowledge_base');
const kbStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!fs.existsSync(kbUploadDir)) {
      fs.mkdirSync(kbUploadDir, { recursive: true });
    }
    cb(null, kbUploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const cleanBase = path.basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .substring(0, 60) || 'doc';
    const uniqueName = `${cleanBase}_${Date.now()}_${uuidv4().substring(0, 8)}${ext}`;
    cb(null, uniqueName);
  }
});

const kbFileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (ext === '.pdf' || file.mimetype === 'application/pdf') {
    cb(null, true);
  } else {
    cb(new Error('Only PDF documents (.pdf) are supported in Knowledge Base.'), false);
  }
};

const defaultLimits = {
  fileSize: (appConfig.maxUploadSizeMb || 50) * 1024 * 1024,
  fieldSize: 50 * 1024 * 1024
};

// Default dynamic upload middleware
const upload = multer({
  storage: dynamicStorage,
  fileFilter,
  limits: defaultLimits
});

// Explicit category upload middlewares
const uploadKnowledgeBase = multer({
  storage: kbStorage,
  fileFilter: kbFileFilter,
  limits: defaultLimits
});

const uploadChat = multer({
  storage: createCategoryStorage('chat'),
  fileFilter,
  limits: defaultLimits
});

const uploadBroadcast = multer({
  storage: createCategoryStorage('broadcast'),
  fileFilter,
  limits: defaultLimits
});

const uploadPayments = multer({
  storage: createCategoryStorage('payments'),
  fileFilter,
  limits: defaultLimits
});

const uploadTemp = multer({
  storage: createCategoryStorage('temp'),
  fileFilter,
  limits: defaultLimits
});

upload.knowledgeBase = uploadKnowledgeBase;
upload.chat = uploadChat;
upload.broadcast = uploadBroadcast;
upload.payments = uploadPayments;
upload.temp = uploadTemp;
upload.kbUploadDir = kbUploadDir;
upload.uploadDir = uploadDir;
upload.subDirs = subDirs;

module.exports = upload;
module.exports.uploadKnowledgeBase = uploadKnowledgeBase;
module.exports.uploadChat = uploadChat;
module.exports.uploadBroadcast = uploadBroadcast;
module.exports.uploadPayments = uploadPayments;
module.exports.uploadTemp = uploadTemp;
module.exports.kbUploadDir = kbUploadDir;
module.exports.uploadDir = uploadDir;
module.exports.subDirs = subDirs;
