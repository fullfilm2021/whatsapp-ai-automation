/**
 * Admin User Management API Routes
 */

const express = require('express');
const router = express.Router();
const userController = require('../controllers/user.controller');
const { authenticateJwt, requireAdmin } = require('../middlewares/auth.middleware');

// All user management routes require Admin JWT
router.use(authenticateJwt, requireAdmin);

router.get('/', (req, res) => userController.listUsers(req, res));
router.get('/:id', (req, res) => userController.getUser(req, res));
router.put('/:id/subscription', (req, res) => userController.updateSubscription(req, res));
router.patch('/:id/status', (req, res) => userController.updateStatus(req, res));
router.patch('/:id/role', (req, res) => userController.updateRole(req, res));
router.put('/:id/password', (req, res) => userController.resetPassword(req, res));
router.delete('/:id', (req, res) => userController.deleteUser(req, res));

module.exports = router;
