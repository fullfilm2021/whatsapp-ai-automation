const { query } = require('../config/database');
const baileysService = require('../services/baileys.service');
const { formatJid } = require('../utils/helpers');
const ApiResponse = require('../utils/response');

/**
 * Helper to verify whether a given sessionId belongs to the user
 */
async function verifySessionOwnership(sessionId, user) {
  if (!user || user.role === 'admin') return true;
  if (!sessionId) return false;
  const [row] = await query('SELECT id FROM sessions WHERE (session_id = ? OR id = ?) AND user_id = ? LIMIT 1', [sessionId, sessionId, user.id]);
  return Boolean(row);
}

class ContactController {
  /**
   * Get contacts list with search, filter, and pagination (Strictly Isolated by User)
   */
  async getContacts(req, res) {
    try {
      const { sessionId, search, isBusiness, page = 1, limit = 20 } = req.query;
      const offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id;

      let effectiveSessionId = sessionId;
      if (effectiveSessionId && effectiveSessionId !== 'all') {
        if (/^\d+$/.test(effectiveSessionId)) {
          const [sessRow] = await query('SELECT session_id FROM sessions WHERE id = ? LIMIT 1', [effectiveSessionId]);
          if (sessRow?.session_id) effectiveSessionId = sessRow.session_id;
        }
      }

      if (effectiveSessionId && effectiveSessionId !== 'all') {
        let sql = `SELECT c.id, c.session_id, c.jid, c.lid, c.name, c.notify_name, c.verified_name, c.img_url, c.status_text, c.is_business, c.updated_at FROM contacts c`;
        let countSql = `SELECT COUNT(*) as total FROM contacts c`;
        const params = [];
        const countParams = [];

        if (!isAdmin) {
          sql += ` INNER JOIN sessions s ON c.session_id = s.session_id WHERE s.user_id = ? AND c.session_id = ? AND c.jid NOT LIKE '%@lid'`;
          countSql += ` INNER JOIN sessions s ON c.session_id = s.session_id WHERE s.user_id = ? AND c.session_id = ? AND c.jid NOT LIKE '%@lid'`;
          params.push(userId, effectiveSessionId);
          countParams.push(userId, effectiveSessionId);
        } else {
          sql += ` WHERE c.session_id = ? AND c.jid NOT LIKE '%@lid'`;
          countSql += ` WHERE c.session_id = ? AND c.jid NOT LIKE '%@lid'`;
          params.push(effectiveSessionId);
          countParams.push(effectiveSessionId);
        }

        if (isBusiness === '1' || isBusiness === 'true') {
          sql += ` AND c.is_business = 1`;
          countSql += ` AND c.is_business = 1`;
        } else if (isBusiness === '0' || isBusiness === 'false') {
          sql += ` AND c.is_business = 0`;
          countSql += ` AND c.is_business = 0`;
        }

        if (search && search.trim()) {
          const term = `%${search.trim()}%`;
          sql += ` AND (c.name LIKE ? OR c.notify_name LIKE ? OR c.verified_name LIKE ? OR c.jid LIKE ? OR c.lid LIKE ? OR c.status_text LIKE ?)`;
          countSql += ` AND (c.name LIKE ? OR c.notify_name LIKE ? OR c.verified_name LIKE ? OR c.jid LIKE ? OR c.lid LIKE ? OR c.status_text LIKE ?)`;
          params.push(term, term, term, term, term, term);
          countParams.push(term, term, term, term, term, term);
        }

        sql += ` ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`;
        params.push(parseInt(limit, 10), parseInt(offset, 10));

        const rows = await query(sql, params);
        const [totalCount] = await query(countSql, countParams);

        return ApiResponse.paginate(res, rows || [], totalCount?.total || 0, parseInt(page, 10), parseInt(limit, 10), 'Contacts retrieved successfully.');
      } else {
        // Group by JID to ensure strict deduplication across sessions
        let sql = `
          SELECT 
            MAX(c.id) as id,
            GROUP_CONCAT(DISTINCT c.session_id ORDER BY c.session_id SEPARATOR ', ') as session_id,
            c.jid,
            MAX(c.lid) as lid,
            COALESCE(NULLIF(MAX(c.name), ''), NULLIF(MAX(c.notify_name), ''), NULLIF(MAX(c.verified_name), '')) as name,
            MAX(c.notify_name) as notify_name,
            MAX(c.verified_name) as verified_name,
            MAX(c.img_url) as img_url,
            MAX(c.status_text) as status_text,
            MAX(c.is_business) as is_business,
            MAX(c.updated_at) as updated_at
          FROM contacts c
        `;
        let wherePart = !isAdmin 
          ? ` INNER JOIN sessions s ON c.session_id = s.session_id WHERE s.user_id = ? AND c.jid NOT LIKE '%@lid'` 
          : ` WHERE c.jid NOT LIKE '%@lid'`;
        const baseParams = !isAdmin ? [userId] : [];

        if (isBusiness === '1' || isBusiness === 'true') {
          wherePart += ` AND c.is_business = 1`;
        } else if (isBusiness === '0' || isBusiness === 'false') {
          wherePart += ` AND c.is_business = 0`;
        }

        if (search && search.trim()) {
          const term = `%${search.trim()}%`;
          wherePart += ` AND (c.name LIKE ? OR c.notify_name LIKE ? OR c.verified_name LIKE ? OR c.jid LIKE ? OR c.lid LIKE ? OR c.status_text LIKE ?)`;
          baseParams.push(term, term, term, term, term, term);
        }

        const countSql = `SELECT COUNT(DISTINCT c.jid) as total FROM contacts c ${wherePart}`;
        sql += `${wherePart} GROUP BY c.jid ORDER BY MAX(c.updated_at) DESC LIMIT ? OFFSET ?`;

        const queryParams = [...baseParams, parseInt(limit, 10), parseInt(offset, 10)];
        const countQueryParams = [...baseParams];

        const rows = await query(sql, queryParams);
        const [totalCount] = await query(countSql, countQueryParams);

        return ApiResponse.paginate(res, rows || [], totalCount?.total || 0, parseInt(page, 10), parseInt(limit, 10), 'Contacts retrieved successfully.');
      }
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch contacts: ' + err.message, 500);
    }
  }

  /**
   * Get Contact Statistics (Strictly Isolated by User and Deduplicated)
   */
  async getStats(req, res) {
    try {
      const { sessionId } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id;

      let joinSql = '';
      let whereConditions = [];
      const params = [];

      if (!isAdmin) {
        joinSql = 'INNER JOIN sessions s ON contacts.session_id = s.session_id';
        whereConditions.push('s.user_id = ?');
        params.push(userId);
      }

      if (sessionId && sessionId !== 'all') {
        whereConditions.push('contacts.session_id = ?');
        params.push(sessionId);
      }

      const whereClause = whereConditions.length > 0 
        ? `WHERE ${whereConditions.join(' AND ')} AND contacts.jid NOT LIKE '%@lid'` 
        : `WHERE contacts.jid NOT LIKE '%@lid'`;

      const rows = await query(`
        SELECT 
          COUNT(DISTINCT contacts.jid) as totalContacts,
          COUNT(DISTINCT CASE WHEN contacts.is_business = 1 THEN contacts.jid END) as businessContacts,
          COUNT(DISTINCT CASE WHEN contacts.verified_name IS NOT NULL AND contacts.verified_name != '' THEN contacts.jid END) as verifiedContacts,
          COUNT(DISTINCT CASE WHEN contacts.lid IS NOT NULL AND contacts.lid != '' THEN contacts.jid END) as lidMappedContacts
        FROM contacts
        ${joinSql}
        ${whereClause}
      `, params);

      const stats = rows && rows.length > 0 ? rows[0] : {};

      return ApiResponse.success(res, {
        total: stats.totalContacts || 0,
        business: stats.businessContacts || 0,
        verified: stats.verifiedContacts || 0,
        lidMapped: stats.lidMappedContacts || 0
      }, 'Contact stats retrieved.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch stats: ' + err.message, 500);
    }
  }

  /**
   * Check if Phone Number exists on WhatsApp
   */
  async checkNumber(req, res) {
    try {
      const { sessionId } = req.body;
      const number = req.body.number || req.body.phoneNumber || req.body.phone;
      if (!sessionId || !number) {
        return ApiResponse.error(res, 'sessionId and number (or phoneNumber) are required.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or unauthorized.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      if (!socket) {
        return ApiResponse.error(res, 'WhatsApp session is not connected.', 400);
      }
      const cleanNum = String(number).replace(/[^0-9]/g, '');
      const [result] = await socket.onWhatsApp(cleanNum);

      if (!result || !result.exists) {
        return ApiResponse.success(res, { exists: false, number }, 'Number does not exist on WhatsApp.');
      }

      const targetJid = result.jid;

      // Concurrently fetch profile picture (DP), about/status bio, and business profile
      const [imgUrl, statusObj, businessProfile] = await Promise.all([
        socket.profilePictureUrl(targetJid, 'image').catch(() => null),
        socket.fetchStatus(targetJid).catch(() => null),
        socket.getBusinessProfile(targetJid).catch(() => null)
      ]);

      const statusText = statusObj?.status || null;
      const isBusiness = businessProfile ? 1 : 0;
      const verifiedName = businessProfile?.verified_name || null;

      // Update contacts table if contact already exists
      try {
        await query(
          `UPDATE contacts SET 
             img_url = COALESCE(?, img_url),
             status_text = COALESCE(?, status_text),
             is_business = CASE WHEN ? = 1 THEN 1 ELSE is_business END,
             verified_name = COALESCE(?, verified_name)
           WHERE session_id = ? AND (jid = ? OR jid LIKE ?)`,
          [imgUrl, statusText, isBusiness, verifiedName, sessionId, targetJid, `%${cleanNum}%`]
        );
      } catch (dbErr) {
        // Silently continue if update fails
      }

      return ApiResponse.success(res, {
        exists: true,
        jid: targetJid,
        number,
        img_url: imgUrl,
        status_text: statusText,
        is_business: !!isBusiness,
        verified_name: verifiedName
      }, 'Number exists on WhatsApp.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to check WhatsApp number', 500, err.message);
    }
  }

  /**
   * Public WhatsApp CDN Avatar Proxy (bypasses browser hotlink & CORS blocks)
   */
  async proxyAvatar(req, res) {
    try {
      const { url } = req.query;
      if (!url) return res.status(400).send('Missing url parameter');

      const parsed = new URL(url);
      const isAllowed = parsed.hostname.endsWith('.whatsapp.net') || parsed.hostname.endsWith('.fbcdn.net');
      if (!isAllowed) {
        return res.status(403).send('Forbidden hostname');
      }

      const axios = require('axios');
      const response = await axios.get(url, {
        responseType: 'stream',
        timeout: 9000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
        }
      });

      res.setHeader('Content-Type', response.headers['content-type'] || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      return response.data.pipe(res);
    } catch (err) {
      return res.status(404).send('Avatar unavailable');
    }
  }

  /**
   * Get Contact Profile Picture URL & Auto-Save to Database
   */
  async getProfilePicture(req, res) {
    try {
      let { sessionId, jid } = req.params;
      const targetJid = formatJid(jid);
      if (!targetJid) {
        return ApiResponse.error(res, 'Valid WhatsApp number or JID is required.', 400);
      }

      if (sessionId && sessionId !== 'all') {
        if (/^\d+$/.test(sessionId)) {
          const [sessRow] = await query('SELECT session_id FROM sessions WHERE id = ? LIMIT 1', [sessionId]);
          if (sessRow?.session_id) sessionId = sessRow.session_id;
        }
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Access denied. You do not own this session.', 403);
        }
      }

      const cleanNum = targetJid.split('@')[0].split(':')[0].replace(/\D/g, '');

      // Check database cache first
      let cachedUrl = null;
      try {
        const cached = await query(
          `SELECT img_url, session_id FROM contacts 
           WHERE (jid = ? OR jid LIKE ? OR (LENGTH(?) = 10 AND jid LIKE ?)) 
             AND img_url IS NOT NULL AND img_url != '' 
           ORDER BY id DESC LIMIT 1`,
          [targetJid, `%${cleanNum}%`, cleanNum, `%${cleanNum}%`]
        );
        if (cached && cached.length > 0) cachedUrl = cached[0].img_url;
      } catch (cErr) { }

      // Find an active socket strictly belonging to caller (or any if admin)
      let activeSession = null;
      if (sessionId && sessionId !== 'all') {
        const s = baileysService.sessions ? baileysService.sessions.get(sessionId) : null;
        if (s && s.socket && s.status === 'CONNECTED') {
          activeSession = { socket: s.socket, sessionId };
        }
      } else if (req.user?.role === 'admin') {
        activeSession = baileysService.getAnyActiveSocket(null);
      } else if (req.user?.id) {
        const userSessRows = await query('SELECT session_id FROM sessions WHERE user_id = ?', [req.user.id]);
        for (const row of userSessRows) {
          const s = baileysService.sessions ? baileysService.sessions.get(row.session_id) : null;
          if (s && s.status === 'CONNECTED' && s.socket) {
            activeSession = { socket: s.socket, sessionId: row.session_id };
            break;
          }
        }
      }
      
      let url = null;
      if (activeSession?.socket) {
        url = await activeSession.socket.profilePictureUrl(targetJid, 'image').catch(() => null);
        if (!url) {
          url = await activeSession.socket.profilePictureUrl(targetJid, 'preview').catch(() => null);
        }
      }

      if (url) {
        const updateSessionId = (sessionId && sessionId !== 'all') ? sessionId : (activeSession?.sessionId || 'default');
        query(
          `INSERT INTO contacts (session_id, jid, img_url)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE img_url = VALUES(img_url)`,
          [updateSessionId, targetJid, url]
        ).catch(() => {});
        query(
          `UPDATE contacts SET img_url = ? WHERE session_id = ? AND (jid = ? OR jid LIKE ?)`,
          [url, updateSessionId, targetJid, `%${cleanNum}%`]
        ).catch(() => {});
      } else if (cachedUrl) {
        url = cachedUrl;
      }

      return ApiResponse.success(res, { jid: targetJid, profilePictureUrl: url }, url ? 'Profile picture retrieved and saved.' : 'No profile picture found.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to fetch profile picture: ' + err.message, 500);
    }
  }

  /**
   * Sync single contact's Avatar (img_url), About/Bio (status_text), and Business Profile
   */
  async syncContactInfo(req, res) {
    try {
      let { sessionId, jid } = req.body;
      if (!jid) {
        return ApiResponse.error(res, 'jid is required.', 400);
      }

      if (sessionId && sessionId !== 'all') {
        if (/^\d+$/.test(sessionId)) {
          const [sessRow] = await query('SELECT session_id FROM sessions WHERE id = ? LIMIT 1', [sessionId]);
          if (sessRow?.session_id) sessionId = sessRow.session_id;
        }
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Access denied. You do not own this session.', 403);
        }
      }

      let activeSession = null;
      if (sessionId && sessionId !== 'all') {
        const s = baileysService.sessions ? baileysService.sessions.get(sessionId) : null;
        if (s && s.socket && s.status === 'CONNECTED') {
          activeSession = { socket: s.socket, sessionId };
        }
      } else if (req.user?.role === 'admin') {
        activeSession = baileysService.getAnyActiveSocket(null);
      } else if (req.user?.id) {
        const userSessRows = await query('SELECT session_id FROM sessions WHERE user_id = ?', [req.user.id]);
        for (const row of userSessRows) {
          const s = baileysService.sessions ? baileysService.sessions.get(row.session_id) : null;
          if (s && s.status === 'CONNECTED' && s.socket) {
            activeSession = { socket: s.socket, sessionId: row.session_id };
            break;
          }
        }
      }

      if (!activeSession?.socket) {
        return ApiResponse.error(res, 'No connected WhatsApp session available.', 400);
      }

      const socket = activeSession.socket;
      const targetJid = formatJid(jid);

      // Fetch avatar URL and about/status text concurrently (high-res with preview fallback)
      const [imgUrlImage, statusObj, businessProfile] = await Promise.all([
        socket.profilePictureUrl(targetJid, 'image').catch(() => null),
        socket.fetchStatus(targetJid).catch(() => null),
        socket.getBusinessProfile(targetJid).catch(() => null)
      ]);

      const imgUrl = imgUrlImage || await socket.profilePictureUrl(targetJid, 'preview').catch(() => null);
      const statusText = statusObj?.status || null;
      const isBusiness = businessProfile ? 1 : 0;
      const verifiedName = businessProfile?.verified_name || null;
      const useSessionId = (sessionId && sessionId !== 'all') ? sessionId : activeSession.sessionId;

      await query(
        `UPDATE contacts SET 
           img_url = COALESCE(?, img_url),
           status_text = COALESCE(?, status_text),
           is_business = CASE WHEN ? = 1 THEN 1 ELSE is_business END,
           verified_name = COALESCE(?, verified_name)
         WHERE session_id = ? AND (jid = ? OR jid LIKE ?)`,
        [imgUrl, statusText, isBusiness, verifiedName, useSessionId, targetJid, `%${targetJid.split('@')[0]}%`]
      );

      return ApiResponse.success(res, {
        jid: targetJid,
        img_url: imgUrl,
        status_text: statusText,
        is_business: isBusiness,
        verified_name: verifiedName
      }, 'Contact avatar and info synced and saved to database.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to sync contact info: ' + err.message, 500);
    }
  }

  /**
   * Batch sync avatars, verified business names, and bio status for contacts in a session
   */
  async syncAllContacts(req, res) {
    try {
      let { sessionId } = req.body;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');

      if (sessionId && sessionId !== 'all') {
        if (/^\d+$/.test(sessionId)) {
          const [sessRow] = await query('SELECT session_id FROM sessions WHERE id = ? LIMIT 1', [sessionId]);
          if (sessRow?.session_id) sessionId = sessRow.session_id;
        }
        const isOwner = await verifySessionOwnership(sessionId, req.user);
        if (!isOwner) {
          return ApiResponse.error(res, 'Access denied. You do not own this session.', 403);
        }
      }

      let activeSession = null;
      if (sessionId && sessionId !== 'all') {
        const s = baileysService.sessions ? baileysService.sessions.get(sessionId) : null;
        if (s && s.socket && s.status === 'CONNECTED') {
          activeSession = { socket: s.socket, sessionId };
        }
      } else if (isAdmin) {
        activeSession = baileysService.getAnyActiveSocket(null);
      } else if (req.user?.id) {
        const userSessRows = await query('SELECT session_id FROM sessions WHERE user_id = ?', [req.user.id]);
        for (const row of userSessRows) {
          const s = baileysService.sessions ? baileysService.sessions.get(row.session_id) : null;
          if (s && s.status === 'CONNECTED' && s.socket) {
            activeSession = { socket: s.socket, sessionId: row.session_id };
            break;
          }
        }
      }

      if (!activeSession?.socket) {
        return ApiResponse.error(res, 'WhatsApp session is offline or not connected.', 400);
      }

      const socket = activeSession.socket;
      let contactRows = [];
      if (sessionId && sessionId !== 'all') {
        contactRows = await query(
          `SELECT jid, session_id FROM contacts WHERE session_id = ? AND (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@c.us')`,
          [sessionId]
        );
      } else if (isAdmin) {
        contactRows = await query(
          `SELECT DISTINCT jid, session_id FROM contacts WHERE (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@c.us') LIMIT 150`
        );
      } else {
        contactRows = await query(
          `SELECT DISTINCT jid, session_id FROM contacts WHERE session_id IN (SELECT session_id FROM sessions WHERE user_id = ?) AND (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@c.us') LIMIT 150`,
          [req.user.id]
        );
      }

      if (!contactRows || contactRows.length === 0) {
        return ApiResponse.success(res, { totalQueued: 0 }, 'No contacts found to sync.');
      }

      // Trigger background sync without blocking HTTP response
      (async () => {
        for (const row of contactRows) {
          try {
            const targetJid = row.jid;
            const rowSession = row.session_id || activeSession.sessionId;
            let imgUrl = await socket.profilePictureUrl(targetJid, 'image').catch(() => null);
            if (!imgUrl) {
              imgUrl = await socket.profilePictureUrl(targetJid, 'preview').catch(() => null);
            }
            const statusObj = await socket.fetchStatus(targetJid).catch(() => null);
            const businessProfile = await socket.getBusinessProfile(targetJid).catch(() => null);

            const statusText = statusObj?.status || null;
            const isBusiness = businessProfile ? 1 : 0;
            const verifiedName = businessProfile?.verified_name || null;

            if (imgUrl || statusText || verifiedName || isBusiness) {
              await query(
                `UPDATE contacts SET 
                   img_url = COALESCE(?, img_url), 
                   status_text = COALESCE(?, status_text),
                   is_business = CASE WHEN ? = 1 THEN 1 ELSE is_business END,
                   verified_name = COALESCE(?, verified_name)
                 WHERE session_id = ? AND jid = ?`,
                [imgUrl, statusText, isBusiness, verifiedName, rowSession, targetJid]
              );
            }
            await new Promise(r => setTimeout(r, 250));
          } catch (e) { }
        }
      })().catch(() => {});

      return ApiResponse.success(res, { totalQueued: contactRows.length }, `Contact sync started in background for ${contactRows.length} contacts.`);
    } catch (err) {
      return ApiResponse.error(res, 'Failed to start contact sync: ' + err.message, 500);
    }
  }

  /**
   * Block / Unblock Contact
   */
  async updateBlockStatus(req, res) {
    try {
      const { sessionId, jid, action } = req.body;
      if (!['block', 'unblock'].includes(action)) {
        return ApiResponse.error(res, 'Action must be block or unblock.', 400);
      }

      const isOwner = await verifySessionOwnership(sessionId, req.user);
      if (!isOwner) {
        return ApiResponse.error(res, 'Session not found or unauthorized.', 403);
      }

      const socket = baileysService.getSocket(sessionId);
      const targetJid = formatJid(jid);
      await socket.updateBlockStatus(targetJid, action);

      return ApiResponse.success(res, null, `Contact ${action}ed successfully.`);
    } catch (err) {
      return ApiResponse.error(res, `Failed to ${req.body.action} contact`, 500, err.message);
    }
  }

  /**
   * Delete contact by ID or JID (Strictly isolated by user permissions)
   */
  async deleteContact(req, res) {
    try {
      const { id } = req.params;
      const { jid, sessionId } = req.query;
      const isAdmin = Boolean(req.user && req.user.role === 'admin');
      const userId = req.user?.id;

      if (!id && !jid) {
        return ApiResponse.error(res, 'Contact ID or JID is required.', 400);
      }

      // Check ownership if regular user
      if (!isAdmin) {
        if (id) {
          const [row] = await query(`
            SELECT c.id FROM contacts c
            INNER JOIN sessions s ON c.session_id = s.session_id
            WHERE c.id = ? AND s.user_id = ?
            LIMIT 1
          `, [id, userId]);

          if (!row) {
            return ApiResponse.error(res, 'Access denied. You do not have permission to delete this contact.', 403);
          }

          await query('DELETE FROM contacts WHERE id = ?', [id]);
        } else if (jid) {
          await query(`
            DELETE c FROM contacts c
            INNER JOIN sessions s ON c.session_id = s.session_id
            WHERE c.jid = ? AND s.user_id = ?
          `, [jid, userId]);
        }
      } else {
        // Admin
        if (id) {
          await query('DELETE FROM contacts WHERE id = ?', [id]);
        } else if (jid) {
          if (sessionId && sessionId !== 'all') {
            await query('DELETE FROM contacts WHERE jid = ? AND session_id = ?', [jid, sessionId]);
          } else {
            await query('DELETE FROM contacts WHERE jid = ?', [jid]);
          }
        }
      }

      return ApiResponse.success(res, { deleted: true }, 'Contact deleted successfully.');
    } catch (err) {
      return ApiResponse.error(res, 'Failed to delete contact: ' + err.message, 500);
    }
  }
}

module.exports = new ContactController();
