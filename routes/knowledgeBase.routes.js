/**
 * Knowledge Base (Official Notification PDF & RAG) Routes
 */

const express = require('express');
const router = express.Router();
const knowledgeBaseController = require('../controllers/knowledgeBase.controller');
const upload = require('../middlewares/upload.middleware');
const kbUpload = upload.knowledgeBase || upload;
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');

router.use(authenticateApiKey);

// Upload & Index PDF (Stores in /uploads/knowledge_base) - Scoped to user or admin
router.post('/upload', kbUpload.single('file'), (req, res) => knowledgeBaseController.uploadDocument(req, res));

// List Documents - Users only see their own PDFs; Admin sees all
router.get('/documents', (req, res) => knowledgeBaseController.listDocuments(req, res));

// Test Semantic Search - Uses user's key for users, admin key for admin
router.post('/test-search', (req, res) => knowledgeBaseController.testSearch(req, res));
router.post('/query', (req, res) => knowledgeBaseController.testSearch(req, res));

// Reindex Document - Scoped to owner or admin
router.post('/documents/:id/reindex', (req, res) => knowledgeBaseController.reindexDocument(req, res));

// Delete Document - Scoped to owner or admin
router.delete('/documents/:id', (req, res) => knowledgeBaseController.deleteDocument(req, res));

// Toggle Admin AI Access for User's Document (ADMIN ONLY)
router.patch('/documents/:id/toggle-admin-access', requireAdmin, (req, res) => knowledgeBaseController.toggleAdminAccess(req, res));

// PIB News Auto-Sync, Status, Toggle & Purge (ADMIN ONLY)
router.post('/pib/sync', requireAdmin, (req, res) => knowledgeBaseController.syncPib(req, res));
router.get('/pib/status', requireAdmin, (req, res) => knowledgeBaseController.getPibStatus(req, res));
router.post('/pib/toggle', requireAdmin, (req, res) => knowledgeBaseController.togglePibScraping(req, res));
router.post('/pib/purge', requireAdmin, (req, res) => knowledgeBaseController.purgeOldPib(req, res));

// NSOU Notices Auto-Sync, Status & Archive (ADMIN ONLY)
router.post('/nsou/sync', requireAdmin, (req, res) => knowledgeBaseController.syncNsou(req, res));
router.get('/nsou/status', requireAdmin, (req, res) => knowledgeBaseController.getNsouStatus(req, res));
router.post('/nsou/archive', requireAdmin, (req, res) => knowledgeBaseController.archiveOldNsou(req, res));

module.exports = router;
