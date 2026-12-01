const express = require('express');
const router = express.Router();
const paymentController = require('../controllers/payment.controller');
const { authenticateJwt, requireAdmin } = require('../middlewares/auth.middleware');
const upload = require('../middlewares/upload.middleware');

router.use(authenticateJwt);

// User endpoints (also accessible when subscription is expired via auth.middleware allowedPaths)
router.post('/request', upload.single('screenshot'), (req, res) => paymentController.submitRequest(req, res));
router.get('/my-requests', (req, res) => paymentController.getMyRequests(req, res));

// Admin endpoints
router.get('/admin/requests', requireAdmin, (req, res) => paymentController.listAllRequests(req, res));
router.post('/admin/requests/:id/approve', requireAdmin, (req, res) => paymentController.approveRequest(req, res));
router.post('/admin/requests/:id/reject', requireAdmin, (req, res) => paymentController.rejectRequest(req, res));

module.exports = router;
