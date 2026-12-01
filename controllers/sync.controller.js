const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const { formatJid, normalizePhoneNumber } = require('../utils/helpers');
const ApiResponse = require('../utils/response');

/**
 * Helper to verify whether a given sessionId belongs to the user
 */
async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId || sessionId === 'all') return true;
  const [row] = await query('SELECT id FROM sessions WHERE session_id = ? AND user_id = ? LIMIT 1', [sessionId, user.id]);
  return Boolean(row);
}

class SyncController {
  /**
   * Get High-Level Sync Overview & Statistics
   */
  async getSyncOverview(req, res) {
    try {
      const { sessionId } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      if (sessionId && sessionId !== 'all') {
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Session not found or access denied.', 403);
        }
      }

      const sessionClauses = [];
      const params = [];

      if (!isAdmin) {
        sessionClauses.push('session_id IN (SELECT session_id FROM sessions WHERE user_id = ?)');
        params.push(req.user.id);
      }

      if (sessionId && sessionId !== 'all') {
        sessionClauses.push('session_id = ?');
        params.push(sessionId);
      }

      const sessionFilterSql = sessionClauses.length > 0 ? 'WHERE ' + sessionClauses.join(' AND ') : '';

      // 1. Total Contacts Synced
      const [contactCount] = await query(
        `SELECT 
           COUNT(*) as totalContacts,
           SUM(CASE WHEN img_url IS NOT NULL AND img_url != '' THEN 1 ELSE 0 END) as syncedAvatars,
           SUM(CASE WHEN status_text IS NOT NULL AND status_text != '' THEN 1 ELSE 0 END) as syncedBios,
           SUM(CASE WHEN is_business = 1 THEN 1 ELSE 0 END) as businessContacts
         FROM contacts ${sessionFilterSql}`,
        params
      );

      // 2. Total Conversations in Chat Memory
      const [chatCount] = await query(
        `SELECT 
           COUNT(DISTINCT phone_number) as totalThreads,
           COUNT(*) as totalMessages
         FROM chat_memory ${sessionFilterSql}`,
        params
      );

      // 3. Message Delivery Receipts Status Breakdown
      const statusRows = await query(
        `SELECT status, COUNT(*) as count 
         FROM messages ${sessionFilterSql} 
         GROUP BY status`,
        params
      );

      const deliveryStats = {
        sent: 0,
        delivered: 0,
        read: 0,
        pending: 0,
        failed: 0
      };

      if (Array.isArray(statusRows)) {
        statusRows.forEach(r => {
          const s = (r.status || '').toLowerCase();
          if (deliveryStats.hasOwnProperty(s)) {
            deliveryStats[s] = r.count;
          }
        });
      }

      // 4. Active Sessions List
      const activeSessions = await query(
        `SELECT session_id, phone_number, name, status, updated_at 
         FROM sessions WHERE status = 'CONNECTED' ${isAdmin ? '' : 'AND user_id = ?'}`,
        isAdmin ? [] : [req.user.id]
      );

      // 5. Active Live Presence Records in Memory
      let presenceCount = 0;
      if (baileysService.presenceStore) {
        presenceCount = baileysService.presenceStore.size;
      }

      return ApiResponse.success(res, {
        contacts: contactCount || {},
        threads: chatCount?.totalThreads || 0,
        messages: chatCount?.totalMessages || 0,
        delivery: deliveryStats,
        presenceMonitored: presenceCount,
        activeSessions: activeSessions || []
      }, 'Sync overview retrieved successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch sync overview: ' + err.message, 500);
    }
  }

  /**
   * Get Synced Inbox & Threads with DPs, Bio, Presence & Delivery status
   */
  async getSyncedInbox(req, res) {
    try {
      const { sessionId, search, filter = 'all', page = 1, limit = 20 } = req.query;
      const offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      if (sessionId && sessionId !== 'all') {
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Session not found or access denied.', 403);
        }
      }

      const sessionClauses = [];
      const params = [];

      if (!isAdmin) {
        sessionClauses.push('session_id IN (SELECT session_id FROM sessions WHERE user_id = ?)');
        params.push(req.user.id);
      }

      if (sessionId && sessionId !== 'all') {
        sessionClauses.push('session_id = ?');
        params.push(sessionId);
      }

      const sessionFilterSql = sessionClauses.length > 0 ? 'WHERE ' + sessionClauses.join(' AND ') : '';

      // 1. Fetch Distinct Phone Threads from chat_memory
      const distinctPhones = await query(
        `SELECT phone_number, MAX(id) AS last_id, COUNT(*) AS message_count
         FROM chat_memory
         ${sessionFilterSql}
         GROUP BY phone_number
         ORDER BY last_id DESC`,
        params
      );

      if (!distinctPhones || distinctPhones.length === 0) {
        return ApiResponse.paginate(res, [], 0, parseInt(page, 10), parseInt(limit, 10), 'No synced conversations found.');
      }

      const lastIds = distinctPhones.map(d => d.last_id);

      // 2. Fetch Latest Message details for those threads
      const lastMessages = await query(
        `SELECT id, phone_number, session_id, message, role, created_at
         FROM chat_memory 
         WHERE id IN (${lastIds.map(() => '?').join(',')})`,
        lastIds
      );

      const msgMap = {};
      if (Array.isArray(lastMessages)) {
        lastMessages.forEach(m => { msgMap[m.phone_number] = m; });
      }

      // 3. Fetch Contacts Map for Name, DP, Bio, Business
      const contacts = await query(
        `SELECT jid, lid, name, notify_name, verified_name, img_url, status_text, is_business, updated_at 
         FROM contacts ${isAdmin ? '' : 'WHERE session_id IN (SELECT session_id FROM sessions WHERE user_id = ?)'}`,
        isAdmin ? [] : [req.user.id]
      );

      const contactMap = {};
      if (Array.isArray(contacts)) {
        contacts.forEach(c => {
          const rawJid = c.jid ? c.jid.split('@')[0] : null;
          const rawLid = c.lid ? c.lid.split('@')[0] : null;
          const name = c.verified_name || c.name || c.notify_name || null;
          const data = {
            displayName: name,
            imgUrl: c.img_url || null,
            statusText: c.status_text || null,
            isBusiness: !!c.is_business,
            verifiedName: c.verified_name || null,
            lid: c.lid || null,
            updatedAt: c.updated_at
          };

          if (rawJid && !contactMap[rawJid]) contactMap[rawJid] = data;
          if (c.jid && !contactMap[c.jid]) contactMap[c.jid] = data;
          if (rawLid && !contactMap[rawLid]) contactMap[rawLid] = data;
        });
      }

      // 4. Ignored / Paused Numbers
      let pausedSet = new Set();
      try {
        const pausedRows = await query(
          `SELECT phone_number FROM ignored_numbers ${isAdmin ? '' : 'WHERE user_id = ?'}`,
          isAdmin ? [] : [req.user.id]
        );
        if (Array.isArray(pausedRows)) {
          pausedRows.forEach(p => pausedSet.add(p.phone_number));
        }
      } catch (e) { }

      // 5. Build enriched conversation threads
      let threads = distinctPhones.map(dp => {
        const phone = dp.phone_number;
        const lastMsg = msgMap[phone] || {};
        const contactInfo = contactMap[phone] || {};
        const sess = lastMsg.session_id || sessionId || 'default';

        // Check Live Presence from memory store
        const livePresence = baileysService.getPresence(sess, phone);

        return {
          phoneNumber: phone,
          sessionId: sess,
          displayName: contactInfo.displayName || phone,
          imgUrl: contactInfo.imgUrl || null,
          statusText: contactInfo.statusText || null,
          isBusiness: contactInfo.isBusiness || false,
          verifiedName: contactInfo.verifiedName || null,
          lastMessage: lastMsg.message || '',
          lastRole: lastMsg.role || 'user',
          lastTime: lastMsg.created_at || new Date(),
          totalMessages: dp.message_count || 0,
          isAiPaused: pausedSet.has(phone),
          presence: livePresence ? {
            status: livePresence.lastKnownPresence,
            lastSeen: livePresence.lastSeen,
            updatedAt: livePresence.updatedAt
          } : { status: 'offline', lastSeen: null }
        };
      });

      // Filter by Search Query
      if (search && search.trim()) {
        const q = search.trim().toLowerCase();
        threads = threads.filter(t => 
          t.phoneNumber.toLowerCase().includes(q) ||
          t.displayName.toLowerCase().includes(q) ||
          (t.statusText && t.statusText.toLowerCase().includes(q)) ||
          t.lastMessage.toLowerCase().includes(q)
        );
      }

      // Filter by Tab/Chip
      if (filter === 'business') {
        threads = threads.filter(t => t.isBusiness);
      } else if (filter === 'online') {
        threads = threads.filter(t => t.presence.status === 'available' || t.presence.status === 'composing' || t.presence.status === 'recording');
      } else if (filter === 'ai_paused') {
        threads = threads.filter(t => t.isAiPaused);
      }

      const total = threads.length;
      const paginatedItems = threads.slice(offset, offset + parseInt(limit, 10));

      return ApiResponse.paginate(res, paginatedItems, total, parseInt(page, 10), parseInt(limit, 10), 'Inbox threads retrieved successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch synced inbox: ' + err.message, 500);
    }
  }

  /**
   * Subscribe to Live Presence updates for a contact
   */
  async subscribePresence(req, res) {
    try {
      const { sessionId, jid } = req.body;
      if (!sessionId || !jid) {
        return ApiResponse.error(res, 'sessionId and jid are required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Access denied. You do not own this session.', 403);
      }

      await baileysService.subscribePresence(sessionId, jid);
      const presence = baileysService.getPresence(sessionId, jid);

      return ApiResponse.success(res, { jid, presence }, 'Subscribed to live presence updates.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to subscribe presence: ' + err.message, 500);
    }
  }

  /**
   * Get Live Presence status for a contact
   */
  async getLivePresence(req, res) {
    try {
      const { sessionId, jid } = req.params;
      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Access denied. You do not own this session.', 403);
      }

      const presence = baileysService.getPresence(sessionId, jid);
      return ApiResponse.success(res, presence || { status: 'offline', lastSeen: null }, 'Presence retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get presence: ' + err.message, 500);
    }
  }

  /**
   * Get list of all actively monitored presences with contact details
   */
  async getPresenceList(req, res) {
    try {
      const { sessionId } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      if (sessionId) {
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Access denied. You do not own this session.', 403);
        }
      }

      let userSessionIds = null;
      if (!isAdmin) {
        const userSessRows = await query('SELECT session_id FROM sessions WHERE user_id = ?', [req.user.id]);
        userSessionIds = new Set(userSessRows.map(r => r.session_id));
      }

      let list = baileysService.getAllPresences(sessionId);
      if (!isAdmin && !sessionId) {
        list = list.filter(item => userSessionIds.has(item.sessionId));
      }

      // Enrich with contact names, real phone numbers & DPs from contacts table (isolated to tenant)
      const contactsSql = isAdmin
        ? `SELECT jid, lid, name, notify_name, verified_name, img_url FROM contacts`
        : `SELECT jid, lid, name, notify_name, verified_name, img_url FROM contacts WHERE session_id IN (SELECT session_id FROM sessions WHERE user_id = ?)`;
      const contactsParams = isAdmin ? [] : [req.user.id];
      const contacts = await query(contactsSql, contactsParams);
      const contactMap = {};
      if (Array.isArray(contacts)) {
        contacts.forEach(c => {
          const num = c.jid ? c.jid.split('@')[0] : '';
          const lidNum = c.lid ? c.lid.split('@')[0] : '';
          const data = {
            name: c.verified_name || c.name || c.notify_name || null,
            phone: num || null,
            lid: lidNum || null,
            imgUrl: c.img_url || null
          };
          if (num) contactMap[num] = data;
          if (lidNum) contactMap[lidNum] = data;
        });
      }

      const enriched = list.map(item => {
        const rawKey = item.phoneNumber;
        const c = contactMap[rawKey] || contactMap[item.jid?.split('@')[0]] || {};
        const realPhone = c.phone || baileysService.lidPhoneCache.get(rawKey) || rawKey;
        const displayName = c.name || (realPhone !== rawKey ? `+${realPhone}` : rawKey);

        return {
          ...item,
          displayName,
          phoneNumber: realPhone,
          rawLid: c.lid || (item.jid?.endsWith('@lid') ? rawKey : null),
          imgUrl: c.imgUrl || null
        };
      });

      return ApiResponse.success(res, enriched, 'Presence monitoring list retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch presence list: ' + err.message, 500);
    }
  }

  /**
   * On-Demand Live WhatsApp Profile & Bio Fetcher
   */
  async fetchContactProfileAndBio(req, res) {
    try {
      const { sessionId, jid } = req.body;
      if (!sessionId || !jid) {
        return ApiResponse.error(res, 'sessionId and jid are required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const targetJid = formatJid(jid);

      // Concurrent live fetch from WhatsApp
      const [imgUrl, statusObj, businessProfile] = await Promise.all([
        socket.profilePictureUrl(targetJid, 'image').catch(() => socket.profilePictureUrl(targetJid, 'preview').catch(() => null)),
        socket.fetchStatus(targetJid).catch(() => null),
        socket.getBusinessProfile(targetJid).catch(() => null)
      ]);

      const statusText = statusObj?.status || null;
      const isBusiness = businessProfile ? 1 : 0;
      const verifiedName = businessProfile?.verified_name || null;
      const cleanPhone = targetJid.split('@')[0];

      // Update / Upsert in contacts table
      await query(
        `INSERT INTO contacts (session_id, jid, img_url, status_text, is_business, verified_name)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           img_url = COALESCE(VALUES(img_url), img_url),
           status_text = COALESCE(VALUES(status_text), status_text),
           is_business = VALUES(is_business),
           verified_name = COALESCE(VALUES(verified_name), verified_name)`,
        [sessionId, targetJid, imgUrl, statusText, isBusiness, verifiedName]
      );

      return ApiResponse.success(res, {
        jid: targetJid,
        phoneNumber: cleanPhone,
        imgUrl,
        statusText,
        isBusiness: !!isBusiness,
        verifiedName,
        businessProfile: businessProfile ? {
          description: businessProfile.description || null,
          email: businessProfile.email || null,
          websites: businessProfile.website || [],
          category: businessProfile.category || null
        } : null
      }, 'Live WhatsApp Profile & Bio fetched and saved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch live profile: ' + err.message, 500);
    }
  }

  /**
   * Mark Chat as Read / Send Blue Ticks
   */
  async markChatAsRead(req, res) {
    try {
      const { sessionId, jid, messageId } = req.body;
      if (!sessionId || !jid) {
        return ApiResponse.error(res, 'sessionId and jid are required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const targetJid = formatJid(jid);

      if (messageId) {
        await socket.readMessages([{ remoteJid: targetJid, id: messageId }]);
      } else {
        // Mark conversation presence as available/read
        await socket.sendPresenceUpdate('available', targetJid);
      }

      return ApiResponse.success(res, null, 'Chat marked as read / blue ticks sent.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to mark chat as read: ' + err.message, 500);
    }
  }

  /**
   * On-Demand Batch Contact Names, Bios & DPs Sync
   */
  async syncAllContacts(req, res) {
    try {
      const { sessionId } = req.body;
      if (!sessionId) {
        return ApiResponse.error(res, 'sessionId is required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or access denied.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      if (!socket) {
        return ApiResponse.error(res, 'WhatsApp session is offline or not connected.', 400);
      }

      // Fetch distinct phone numbers from chat_memory and contacts
      const rows = await query(`
        SELECT DISTINCT phone_number FROM chat_memory WHERE session_id = ?
        UNION
        SELECT DISTINCT REPLACE(REPLACE(jid, '@s.whatsapp.net', ''), '@c.us', '') as phone_number 
        FROM contacts WHERE session_id = ? AND jid NOT LIKE '%@g.us'
      `, [sessionId, sessionId]);

      if (!rows || rows.length === 0) {
        return ApiResponse.success(res, { syncedCount: 0 }, 'No contacts found to sync.');
      }

      // Background async worker without blocking HTTP response
      (async () => {
        for (const r of rows) {
          const phone = r.phone_number;
          if (!phone || phone.length < 8) continue;
          const targetJid = `${phone}@s.whatsapp.net`;
          try {
            const [imgUrl, statusObj, businessProfile] = await Promise.all([
              socket.profilePictureUrl(targetJid, 'image').catch(() => socket.profilePictureUrl(targetJid, 'preview').catch(() => null)),
              socket.fetchStatus(targetJid).catch(() => null),
              socket.getBusinessProfile(targetJid).catch(() => null)
            ]);

            const statusText = statusObj?.status || null;
            const isBusiness = businessProfile ? 1 : 0;
            const verifiedName = businessProfile?.verified_name || null;

            await query(
              `INSERT INTO contacts (session_id, jid, img_url, status_text, is_business, verified_name)
               VALUES (?, ?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 img_url = COALESCE(VALUES(img_url), img_url),
                 status_text = COALESCE(VALUES(status_text), status_text),
                 is_business = VALUES(is_business),
                 verified_name = COALESCE(VALUES(verified_name), verified_name)`,
              [sessionId, targetJid, imgUrl, statusText, isBusiness, verifiedName]
            );
            await new Promise(resolve => setTimeout(resolve, 200));
          } catch (e) { }
        }
      })().catch(() => { });

      return ApiResponse.success(res, { totalQueued: rows.length }, `Started on-demand contact sync for ${rows.length} contacts.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to trigger contact sync: ' + err.message, 500);
    }
  }

  /**
   * Get Office Customer Files Embedding Statistics
   */
  async getOfficeEmbedStats(req, res) {
    try {
      const officeEmbeddingService = require('../services/officeEmbedding.service');
      const stats = await officeEmbeddingService.getStats();
      return ApiResponse.success(res, stats, 'Office customer document embedding statistics retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to get office embedding stats: ' + err.message, 500);
    }
  }

  /**
   * Process a Batch of Office Customer Files Embedding (Default 10)
   */
  async processOfficeEmbedBatch(req, res) {
    try {
      const limit = req.query.limit || req.body?.limit ? parseInt(req.query.limit || req.body?.limit, 10) : 10;
      const customerId = req.query.customerId || req.body?.customerId || null;
      const officeEmbeddingService = require('../services/officeEmbedding.service');
      const result = await officeEmbeddingService.processDailyBatch(limit, { customerId });
      return ApiResponse.success(res, result, `Processed ${result.processed} customer files.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to process office embedding batch: ' + err.message, 500);
    }
  }

  /**
   * Semantic Search across Customer Embedded Documents
   */
  async searchOfficeCustomerDocs(req, res) {
    try {
      const { phoneNumber, customerId, queryText, limit } = req.body || {};
      const targetIdentifier = customerId || phoneNumber;
      if (!targetIdentifier || !queryText) {
        return ApiResponse.error(res, 'phoneNumber (or customerId) and queryText are required.', 400);
      }
      const officeEmbeddingService = require('../services/officeEmbedding.service');
      const maxResults = limit ? parseInt(limit, 10) : 5;
      const results = await officeEmbeddingService.searchCustomerDocuments(targetIdentifier, queryText, maxResults);
      return ApiResponse.success(res, results, `Found ${results.length} matching customer documents.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to search customer documents: ' + err.message, 500);
    }
  }
}

module.exports = new SyncController();
