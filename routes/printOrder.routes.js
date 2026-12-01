/**
 * Print Orders REST API Routes
 * Protected with Authentication & Admin Role
 */

const express = require('express');
const router = express.Router();
const printOrderController = require('../controllers/printOrder.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');

router.use(authenticateApiKey, requireAdmin);

router.get('/stats', (req, res) => printOrderController.getStats(req, res));
router.get('/', (req, res) => printOrderController.getOrders(req, res));
router.post('/', (req, res) => printOrderController.createOrder(req, res));
router.get('/:id', (req, res) => printOrderController.getOrderById(req, res));
router.put('/:id/status', (req, res) => printOrderController.updateStatus(req, res));
router.delete('/:id', (req, res) => printOrderController.deleteOrder(req, res));

module.exports = router;
