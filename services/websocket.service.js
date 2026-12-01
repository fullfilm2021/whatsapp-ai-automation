/**
 * Real-Time WebSocket Service Engine
 * Attaches to HTTP server for real-time QR streaming, live pairing codes & status updates
 * Strictly authenticated via JWT / API Key with session-level isolation
 */

const { Server: WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const appConfig = require('../config/app');
const { query } = require('../config/database');
const logger = require('../utils/logger');

class WebSocketService {
  constructor() {
    /** @type {WebSocketServer|null} */
    this.wss = null;
    /** @type {Map<any, { user: { id: number, role: string }|null, subscriptions: Set<string>, authenticated: boolean }>} */
    this.clients = new Map();
    /** In-memory cache for session -> user_id to prevent redundant DB queries */
    this.sessionOwnerCache = new Map();
  }

  /**
   * Initialize WebSocket Server on top of HTTP Server
   * @param {import('http').Server} server 
   */
  init(server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws, req) => {
      const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'client';
      logger.info(`WebSocket client connected from ${clientIp}`);

      // Default client state: unauthenticated
      const clientState = {
        user: null,
        subscriptions: new Set(),
        authenticated: false
      };
      this.clients.set(ws, clientState);

      // Attempt immediate authentication via URL query params (?token=... or ?apiKey=...)
      try {
        const fullUrl = `http://localhost${req.url || '/ws'}`;
        const parsedUrl = new URL(fullUrl);
        const token = parsedUrl.searchParams.get('token') || parsedUrl.searchParams.get('jwt_token');
        const apiKey = parsedUrl.searchParams.get('apiKey') || parsedUrl.searchParams.get('api_key');

        if (token || apiKey) {
          await this.authenticateClient(ws, token || apiKey);
        }
      } catch (err) {
        logger.warn(`[WS Auth] URL query parse error: ${err.message}`);
      }

      ws.on('message', async (message) => {
        try {
          const payload = JSON.parse(message.toString());
          await this.handleClientMessage(ws, payload);
        } catch (err) {
          logger.error(`Malformed WebSocket message received: ${err.message}`);
        }
      });

      ws.on('close', () => {
        this.clients.delete(ws);
        logger.info('WebSocket client disconnected.');
      });

      ws.on('error', (error) => {
        logger.error(`WebSocket error: ${error.message}`);
      });

      // Send initial handshake
      ws.send(JSON.stringify({
        event: 'connected',
        message: 'WebSocket real-time server connected.',
        authenticated: clientState.authenticated
      }));
    });

    logger.info('✓ WebSocket Server Initialized on /ws (Secured with Session Isolation)');
  }

  /**
   * Authenticate a WebSocket client using JWT or API Key
   */
  async authenticateClient(ws, tokenOrApiKey) {
    if (!tokenOrApiKey || typeof tokenOrApiKey !== 'string') return false;
    const clientState = this.clients.get(ws);
    if (!clientState) return false;

    const trimmed = tokenOrApiKey.trim();

    // 1. Try JWT verification
    try {
      const decoded = jwt.verify(trimmed, appConfig.jwt.secret);
      if (decoded && decoded.id) {
        clientState.user = { id: decoded.id, role: decoded.role || 'user' };
        clientState.authenticated = true;
        try {
          ws.send(JSON.stringify({ event: 'authenticated', user: clientState.user }));
        } catch (e) {}
        logger.info(`[WS Auth] User ID ${decoded.id} (${decoded.role}) authenticated via JWT.`);
        return true;
      }
    } catch (jwtErr) {
      // Not a valid JWT, proceed to check API Key
    }

    // 2. Try API Key verification
    try {
      const keys = await query(
        `SELECT k.user_id, u.role, k.status 
         FROM api_keys k 
         JOIN users u ON k.user_id = u.id 
         WHERE k.api_key = ? AND k.status = 'active' LIMIT 1`,
        [trimmed]
      );
      if (keys.length > 0) {
        clientState.user = { id: keys[0].user_id, role: keys[0].role || 'user' };
        clientState.authenticated = true;
        try {
          ws.send(JSON.stringify({ event: 'authenticated', user: clientState.user }));
        } catch (e) {}
        logger.info(`[WS Auth] User ID ${keys[0].user_id} authenticated via API Key.`);
        return true;
      }
    } catch (dbErr) {
      logger.error(`[WS Auth] DB lookup error: ${dbErr.message}`);
    }

    try {
      ws.send(JSON.stringify({ event: 'auth_error', message: 'Invalid or expired token / API Key.' }));
    } catch (e) {}
    return false;
  }

  /**
   * Verify if a user owns a specific session
   */
  async doesUserOwnSession(userId, role, sessionId) {
    if (!sessionId || !userId) return false;
    if (role === 'admin') return true;

    // Check memory cache first (expires after 60s)
    const cached = this.sessionOwnerCache.get(sessionId);
    if (cached && Date.now() - cached.cachedAt < 60000) {
      return cached.userId === userId;
    }

    try {
      const rows = await query('SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1', [sessionId]);
      if (rows && rows.length > 0) {
        const ownerId = rows[0].user_id;
        this.sessionOwnerCache.set(sessionId, { userId: ownerId, cachedAt: Date.now() });
        return ownerId === userId;
      }
    } catch (err) {
      logger.error(`[WS] Session ownership lookup failed: ${err.message}`);
    }
    return false;
  }

  /**
   * Handle incoming WebSocket client payload
   */
  async handleClientMessage(ws, payload) {
    const { action, sessionId, token, apiKey } = payload || {};
    const clientState = this.clients.get(ws);
    if (!clientState) return;

    if (action === 'ping') {
      try {
        ws.send(JSON.stringify({ event: 'pong', time: Date.now() }));
      } catch (err) {}
      return;
    }

    if (action === 'auth') {
      await this.authenticateClient(ws, token || apiKey);
      return;
    }

    // Any subsequent actions require authentication
    if (!clientState.authenticated) {
      try {
        ws.send(JSON.stringify({ event: 'unauthorized', message: 'Authentication required. Send { action: "auth", token: "..." }.' }));
      } catch (e) {}
      return;
    }

    if (action === 'subscribe' && sessionId) {
      // Verify ownership before subscribing
      const hasAccess = await this.doesUserOwnSession(clientState.user.id, clientState.user.role, sessionId);
      if (hasAccess) {
        clientState.subscriptions.add(sessionId);
        ws.send(JSON.stringify({ event: 'subscribed', sessionId }));
      } else {
        ws.send(JSON.stringify({ event: 'error', message: `Access denied for session: ${sessionId}` }));
      }
      return;
    }

    if (action === 'unsubscribe' && sessionId) {
      clientState.subscriptions.delete(sessionId);
      ws.send(JSON.stringify({ event: 'unsubscribed', sessionId }));
    }
  }

  /**
   * Broadcast real-time event to clients with verified access to the specific sessionId
   */
  async broadcastToSession(sessionId, event, data) {
    if (!this.wss) return;

    const message = JSON.stringify({ event, sessionId, data, timestamp: new Date().toISOString() });

    for (const [client, state] of this.clients.entries()) {
      if (client.readyState === 1 && state.authenticated && state.user) {
        // Admin gets all events; regular users only get events for sessions they own
        const hasAccess = await this.doesUserOwnSession(state.user.id, state.user.role, sessionId);
        if (hasAccess) {
          try {
            client.send(message);
          } catch (e) {}
        }
      }
    }
  }

  /**
   * Broadcast real-time event to specific user (or admin) to preserve tenant isolation
   */
  broadcastToUser(userId, event, data) {
    if (!this.wss) return;

    const message = JSON.stringify({ event, data, timestamp: new Date().toISOString() });

    for (const [client, state] of this.clients.entries()) {
      if (client.readyState === 1 && state.authenticated && state.user) {
        if (state.user.role === 'admin' || (userId && state.user.id === userId)) {
          try {
            client.send(message);
          } catch (e) {}
        }
      }
    }
  }

  /**
   * Broadcast real-time event to all authenticated clients
   */
  broadcastAll(event, data) {
    if (!this.wss) return;

    const message = JSON.stringify({ event, data, timestamp: new Date().toISOString() });

    for (const [client, state] of this.clients.entries()) {
      if (client.readyState === 1 && state.authenticated) {
        try {
          client.send(message);
        } catch (e) {}
      }
    }
  }
}

module.exports = new WebSocketService();
