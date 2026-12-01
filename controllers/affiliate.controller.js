/**
 * Affiliate Management Controller (Admin Only)
 */

const affiliateService = require('../services/affiliate.service');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');

class AffiliateController {
  /**
   * GET /api/affiliate/settings
   */
  async getSettings(req, res) {
    try {
      const settings = await affiliateService.getSettings();
      return ApiResponse.success(res, settings, 'Affiliate settings retrieved.');
    } catch (err) {
      logger.error(`[AffiliateController] getSettings error: ${err.message}`);
      return ApiResponse.error(res, 'Failed to fetch affiliate settings', 500, err.message);
    }
  }

  /**
   * POST /api/affiliate/settings
   */
  async updateSettings(req, res) {
    try {
      const updated = await affiliateService.updateSettings(req.body);
      return ApiResponse.success(res, updated, 'Affiliate settings updated successfully.');
    } catch (err) {
      logger.error(`[AffiliateController] updateSettings error: ${err.message}`);
      return ApiResponse.error(res, 'Failed to update affiliate settings', 500, err.message);
    }
  }

  /**
   * POST /api/affiliate/convert
   * Extract product metadata & convert to monetized affiliate link
   */
  async convertUrl(req, res) {
    try {
      const { url } = req.body;
      if (!url || typeof url !== 'string') {
        return ApiResponse.error(res, 'Product URL is required.', 400);
      }

      const affiliateUrl = await affiliateService.convertToAffiliateUrl(url);
      const metadata = await affiliateService.fetchProductMetadata(url);
      const dealData = {
        ...metadata,
        originalUrl: url,
        affiliateUrl,
      };
      const formattedMessage = affiliateService.formatDealMessage(dealData);

      return ApiResponse.success(res, {
        ...dealData,
        formattedMessage,
      }, 'Product converted to affiliate deal successfully.');
    } catch (err) {
      logger.error(`[AffiliateController] convertUrl error: ${err.message}`);
      return ApiResponse.error(res, 'Failed to convert product URL', 500, err.message);
    }
  }

  /**
   * GET /api/affiliate/groups/:sessionId
   * List participating WhatsApp groups for selected session
   */
  async getSessionGroups(req, res) {
    try {
      const { sessionId } = req.params;
      const groups = await affiliateService.getSessionGroups(sessionId);
      return ApiResponse.success(res, groups, 'Session WhatsApp groups retrieved.');
    } catch (err) {
      logger.error(`[AffiliateController] getSessionGroups error: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to fetch session groups', 400, err.message);
    }
  }

  /**
   * POST /api/affiliate/broadcast
   * Broadcast deal to selected WhatsApp groups
   */
  async broadcastDeal(req, res) {
    try {
      const { sessionId, groupJids, dealData } = req.body;
      if (!sessionId || !groupJids || !Array.isArray(groupJids) || groupJids.length === 0) {
        return ApiResponse.error(res, 'sessionId and an array of groupJids are required.', 400);
      }
      if (!dealData || !dealData.affiliateUrl) {
        return ApiResponse.error(res, 'Valid deal data with affiliateUrl is required.', 400);
      }

      const results = await affiliateService.broadcastDeal({ sessionId, groupJids, dealData });
      return ApiResponse.success(res, results, `Deal broadcasted to ${results.length} group(s).`);
    } catch (err) {
      logger.error(`[AffiliateController] broadcastDeal error: ${err.message}`);
      return ApiResponse.error(res, err.message || 'Failed to broadcast deal', 500, err.message);
    }
  }

  /**
   * GET /api/affiliate/history
   */
  async getDealHistory(req, res) {
    try {
      const history = await affiliateService.getDealHistory();
      return ApiResponse.success(res, history, 'Deal broadcast history retrieved.');
    } catch (err) {
      logger.error(`[AffiliateController] getDealHistory error: ${err.message}`);
      return ApiResponse.error(res, 'Failed to fetch deal history', 500, err.message);
    }
  }

  /**
   * GET /api/affiliate/curated
   */
  async getCuratedDeals(req, res) {
    try {
      const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';
      const deals = await affiliateService.getCuratedDeals({ forceRefresh });
      return ApiResponse.success(res, {
        deals,
        count: deals.length,
        isRealtime: Boolean(deals[0]?.isRealtime),
        lastUpdated: affiliateService.realtimeCacheTime 
          ? new Date(affiliateService.realtimeCacheTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) 
          : 'Just now'
      }, 'Trending real-time deals retrieved.');
    } catch (err) {
      logger.error(`[AffiliateController] getCuratedDeals error: ${err.message}`);
      return ApiResponse.error(res, 'Failed to fetch curated deals', 500, err.message);
    }
  }
}

module.exports = new AffiliateController();
