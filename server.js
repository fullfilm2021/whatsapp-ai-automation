/**
 * WhatsApp REST API Platform - Primary Server Entry Point
 * Production-ready for Linux Shared Hosting (cPanel / Phusion Passenger / PM2 / Docker)
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const dotenv = require('dotenv');

dotenv.config();

const appConfig = require('./config/app');
const database = require('./config/database');
const logger = require('./utils/logger');
const baileysService = require('./services/baileys.service');
const websocketService = require('./services/websocket.service');
const apiRoutes = require('./routes/index');
const queueService = require('./services/queue.service');
const pibScraperService = require('./services/pibScraper.service');
const nsouScraperService = require('./services/nsouScraper.service');
const reminderService = require('./services/reminder.service');
const specialGreetingService = require('./services/specialGreeting.service');
const banglarbhumiTrackerService = require('./services/banglarbhumiTracker.service');
const cricketAlertService = require('./services/cricketAlert.service');
const envBackupService = require('./services/envBackup.service');
const setupSwagger = require('./utils/swagger');
const { notFoundHandler, globalErrorHandler } = require('./middlewares/errorHandler.middleware');
const { globalRateLimiter } = require('./middlewares/rateLimiter.middleware');

const app = express();
const server = http.createServer(app);

// Ensure essential storage directories exist
[
  appConfig.paths.sessions,
  appConfig.paths.uploads,
  appConfig.paths.knowledgeBaseUploads || path.join(appConfig.paths.uploads, 'knowledge_base'),
  path.join(appConfig.paths.uploads, 'media'),
  path.join(appConfig.paths.uploads, 'statuses'),
  appConfig.paths.logs,
  path.join(appConfig.paths.uploads, 'print-queue'),
  path.join(appConfig.paths.public, 'uploads/print-queue')
].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Enable CORS (tightened for dashboard/auth routes; public /api & /api/v1 endpoints stay open for external integrations)
const allowedOrigins = new Set([
  appConfig.url,
  'https://wa.tvgo.buzz',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000'
].filter(Boolean));

const DASHBOARD_CORS_PREFIXES = [
  '/api/auth', '/api/users', '/api/settings', '/api/apikeys', '/api/payment', '/api/affiliate',
  '/api/v1/auth', '/api/v1/users', '/api/v1/settings', '/api/v1/apikeys', '/api/v1/payment', '/api/v1/affiliate'
];

app.use((req, res, next) => {
  const origin = req.headers.origin;
  const isDashboardApi = DASHBOARD_CORS_PREFIXES.some(p => req.path.startsWith(p));
  if (req.path.startsWith('/api') && !isDashboardApi) {
    res.header('Access-Control-Allow-Origin', origin || '*');
  } else if (origin && allowedOrigins.has(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
  } else if (!origin) {
    res.header('Access-Control-Allow-Origin', appConfig.url || 'https://wa.tvgo.buzz');
  }
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-api-key');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Request Body Parsers (10mb safe limit for JSON/form-data; media/files streamed via Multer)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Static Asset & Frontend View Routes
app.use('/public', express.static(appConfig.paths.public));
app.use('/uploads', express.static(appConfig.paths.uploads));

// Smart backward-compatibility fallback: if an old/unprefixed file URL is requested as /uploads/:filename
// but the file is organized in a subfolder (chat, broadcast, payments, etc.), serve it seamlessly
app.get('/uploads/:filename', (req, res, next) => {
  const filename = req.params.filename;
  if (!filename || filename.includes('..') || filename.includes('/')) return next();
  const subDirs = ['chat', 'broadcast', 'payments', 'media', 'knowledge_base', 'print-queue', 'statuses', 'temp'];
  for (const dir of subDirs) {
    const candidate = path.join(appConfig.paths.uploads, dir, filename);
    if (fs.existsSync(candidate)) {
      return res.sendFile(candidate);
    }
  }
  next();
});
app.use('/assets', express.static(path.join(appConfig.paths.public, 'assets')));
// 301 Permanent Redirect for any legacy /views/... requests to modern /v2/...
app.all(/^\/views(?:\/(.*))?$/, (req, res) => {
  const subPath = (req.params[0] || '').trim();
  const cleanPage = subPath.replace(/\.html$/, '').replace(/^\/+/, '');
  const target = (cleanPage === 'landing' || !cleanPage) ? '/v2/landing' : `/v2/${cleanPage}`;
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `${target}${query}`);
});

app.use('/dist', express.static(path.join(__dirname, 'dist')));

// Mount New World-Class React + Vite Frontend for isolated testing under /v2
const frontendDist = path.join(__dirname, 'frontend', 'dist');
if (fs.existsSync(frontendDist)) {
  app.use('/v2', express.static(frontendDist));
  app.get(['/v2', '/v2/*'], (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}


// Favicon Endpoints
app.get(['/favicon.ico', '/favicon.svg', '/favicon.png'], (req, res) => {
  let file = 'favicon.ico';
  if (req.path.endsWith('.svg')) file = 'favicon.svg';
  else if (req.path.endsWith('.png')) file = 'favicon.png';
  const filePath = path.join(appConfig.paths.public, file);
  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }
  res.status(204).end();
});

// Direct Promotional Catalogue PDF Endpoints
app.get(['/catalogue.pdf', '/catalog.pdf', '/TVGO_WhatsApp_AI_Platform_Catalogue.pdf'], (req, res) => {
  const cataloguePath = path.join(appConfig.paths.public, 'TVGO_WhatsApp_AI_Platform_Catalogue.pdf');
  if (fs.existsSync(cataloguePath)) {
    return res.sendFile(cataloguePath);
  }
  res.status(404).send('Catalogue PDF not found');
});

// Direct Public Changelog JSON Endpoints
app.get(['/changelog.json', '/v2/changelog.json'], (req, res) => {
  const changelogPath = path.join(appConfig.paths.public, 'changelog.json');
  if (fs.existsSync(changelogPath)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.sendFile(changelogPath);
  }
  res.status(404).json({ error: 'Changelog not found' });
});

// Modern v2 Auth Routes (Direct Login & Registration in React v2 App)
app.get(['/login', '/login.html'], (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(302, `/v2/login${query}`);
});

app.get(['/register', '/register.html'], (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(302, `/v2/register${query}`);
});

app.get(['/changelog', '/changelog.html'], (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/v2/changelog${query}`);
});

// Root Landing & Clean Page Routes -> Seamless Redirect to Modern React v2 SPA
app.get(['/landing', '/landing.html'], (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/v2/landing${query}`);
});

app.get('/', (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(302, `/v2/landing${query}`);
});

// Universal Clean Frontend Page Routes (Redirect all legacy v1 pages directly to modern v2 SPA)
const CLEAN_PAGES = [
  'dashboard', 'users', 'sessions',
  'whatsapp-web', 'live-chat', 'contacts', 'print-queue', 'reminders',
  'messages', 'broadcast', 'office-alerts', 'apikeys', 'special-greetings',
  'sync-hub', 'knowledge-base', 'ai-analytics', 'templates', 'webhooks',
  'ignored-numbers', 'chat-memory', 'settings', 'api-docs', 'installer', 'guide', 'status-saver', 'banglarbhumi', 'changelog'
];

CLEAN_PAGES.forEach(page => {
  const handleRedirect = (req, res) => {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    if (page === 'whatsapp-web') return res.redirect(301, `/v2/live-chat${query}`);
    if (page === 'sync-hub') return res.redirect(301, `/v2/dashboard${query}`);
    if (page === 'installer') return res.redirect(301, `/v2/guide${query}`);
    if (page === 'changelog') return res.redirect(301, `/v2/changelog${query}`);
    return res.redirect(301, `/v2/${page}${query}`);
  };

  // 301 redirect legacy .html extension to clean v2 URL
  app.get(`/${page}.html`, handleRedirect);

  // Clean page endpoint redirect for browser/HTML requests
  app.get(`/${page}`, (req, res, next) => {
    const acceptsHtml = req.accepts('html') || req.headers.accept?.includes('text/html');
    if (acceptsHtml) {
      return handleRedirect(req, res);
    }
    next();
  });
});

// Mount Swagger Documentation
setupSwagger(app);

// Mount Global Rate Limiter on API Endpoints (DDoS & Brute-Force Protection)
app.use(['/api/v1', '/api', '/apikeys'], globalRateLimiter);

// Mount Central API Routes (/api/v1 and /api)
app.use('/api/v1', apiRoutes);
app.use('/api', apiRoutes);
app.use('/apikeys', require('./routes/apiKey.routes'));

// Mount 404 & Global Error Middleware
app.use(notFoundHandler);
app.use(globalErrorHandler);

// Initialize Real-Time WebSocket Engine on HTTP Server
websocketService.init(server);

// Server Boot Sequence
async function startServer() {
  const PORT = process.env.PORT || appConfig.port || 3000;

  // Start HTTP Server listening immediately
  server.listen(PORT, () => {
    logger.info(`🚀 WhatsApp REST API Platform Server running on port ${PORT} (${appConfig.env} mode)`);
    logger.info(`📱 Dashboard UI: ${appConfig.url}/dashboard`);
    logger.info(`📄 API Documentation: ${appConfig.url}/api-docs`);
  });

  try {
    logger.info('Connecting to MySQL Database...');
    const dbConnected = await database.testConnection();
    if (dbConnected) {
      logger.info('✓ MySQL Database Connected Successfully.');
    } else {
      logger.warn('⚠️ Could not connect to MySQL Database. Check DB credentials in .env');
    }

    // Auto-restore active WhatsApp Baileys multi-sessions
    try {
      await baileysService.restoreSessions();
    } catch (sessErr) {
      logger.error(`[Session Restore Warning]: ${sessErr.message}`);
    }

    // Initialize Redis In-Memory Store & Cache Broker
    try {
      require('./services/redis.service');
    } catch (e) { }

    // Start Self-Healing Connection Health Watchdog
    try {
      baileysService.startHealthCheckWatchdog();
    } catch (e) { }

    // Start MySQL Queue Processing Worker
    try {
      queueService.start();
    } catch (e) { }

    // Start 30-minute Auto PIB Knowledge Base Sync Cron
    try {
      pibScraperService.startCron(30 * 60 * 1000);
    } catch (e) { }

    // Start 5-hour Auto NSOU Knowledge Base Sync Cron (Runs every 5 hrs)
    try {
      nsouScraperService.startCron(5 * 60 * 60 * 1000);
    } catch (e) { }

    // Start High-Precision Background Reminder Ticker (Poll every 15s)
    try {
      reminderService.startTicker(15000);
    } catch (e) { }

    // Start Banglarbhumi RoR & PI Signed Delivery Tracker Cron (Runs every 4 hours)
    try {
      banglarbhumiTrackerService.startCron(4 * 60 * 60 * 1000);
    } catch (e) { }

    // Start Real-Time Live Cricket Alert Engine (Checks live matches every 25s)
    try {
      cricketAlertService.setBaileysService(baileysService);
      cricketAlertService.startWatcher(25000);
    } catch (e) { }

    // Start .env Real-Time On-Change Auto-Backup Guardian
    try {
      envBackupService.init();
    } catch (e) {
      logger.error(`[EnvBackup] Failed to start watcher: ${e.message}`);
    }

    // Start Daily Festival Banner WhatsApp Status Scheduler (Checks 9:00 AM IST)
    const runStatusScheduler = async () => {
      try {
        const kolkataTime = new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: 'numeric',
          minute: 'numeric',
          hourCycle: 'h23'
        }).format(new Date());
        const [hour] = kolkataTime.split(':').map(Number);
        if (hour >= 9) {
          await specialGreetingService.checkAndPostDailyStatus(baileysService);
        }
      } catch (err) { }
    };
    setTimeout(runStatusScheduler, 15000);
    setInterval(runStatusScheduler, 15 * 60 * 1000);

    // Periodic Auto-Cleanup for Expired WhatsApp Status Media (Runs every 6 hours)
    const runStatusCleanup = async () => {
      try {
        const statusSaverService = require('./services/statusSaver.service');
        await statusSaverService.runAutoCleanup();
      } catch (err) { }
    };
    setTimeout(runStatusCleanup, 30000);
    setInterval(runStatusCleanup, 6 * 60 * 60 * 1000);

    // Daily 2:00 AM IST Auto-Embedding for Office Customer Documents (10 files per day)
    let lastOfficeEmbedDate = '';
    const runDailyOfficeEmbed = async () => {
      try {
        const kolkataDateStr = new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: 'numeric',
          minute: 'numeric',
          hourCycle: 'h23'
        }).format(new Date());

        const [datePart, timePart] = kolkataDateStr.split(', ');
        const [hour] = (timePart || '').split(':').map(Number);

        if (hour === 2 && lastOfficeEmbedDate !== datePart) {
          lastOfficeEmbedDate = datePart;
          logger.info('[Daily Office Embed] Triggering automated batch of 10 customer documents...');
          const officeEmbeddingService = require('./services/officeEmbedding.service');
          await officeEmbeddingService.processDailyBatch(10);
        }
      } catch (embErr) {
        logger.warn(`[Daily Office Embed Worker Error]: ${embErr.message}`);
      }
    };
    setTimeout(runDailyOfficeEmbed, 45000);
    setInterval(runDailyOfficeEmbed, 30 * 60 * 1000);

    // Automated Data & Temp Media Retention Cleanup (Runs 2m after boot, then every 12 hours)
    const runDataRetention = async () => {
      try {
        const mediaService = require('./services/media.service');
        await mediaService.runRetentionCleanup();
      } catch (retErr) {
        logger.warn(`[Retention Cleanup Warning]: ${retErr.message}`);
      }
    };
    setTimeout(runDataRetention, 120000);
    setInterval(runDataRetention, 12 * 60 * 60 * 1000);

  } catch (error) {
    logger.error(`Non-fatal startup background error: ${error.message}`);
  }
}

startServer();

// Graceful Process Termination for Linux Shared Hosting (cPanel / CloudLinux Passenger / PM2)
let isShuttingDown = false;
const gracefulShutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Received ${signal}. Gracefully terminating Baileys WhatsApp sockets...`);
  try {
    await baileysService.shutdown();
  } catch (e) { }

  server.close(() => {
    logger.info('HTTP server closed cleanly.');
    process.exit(0);
  });

  // Force exit after 3.5s if keep-alive connections linger
  setTimeout(() => {
    process.exit(0);
  }, 3500).unref();
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Guard against fatal process crashes on Linux Shared Hosting / Passenger
process.on('uncaughtException', (err) => {
  logger.error(`[Uncaught Exception]: ${err.message}`, { stack: err.stack });
});

process.on('unhandledRejection', (reason) => {
  logger.error(`[Unhandled Rejection]: ${reason?.message || reason}`);
});

module.exports = { app, server };
