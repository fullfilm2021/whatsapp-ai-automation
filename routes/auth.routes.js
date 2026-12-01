const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');
const { authRateLimiter } = require('../middlewares/rateLimiter.middleware');

router.post('/login', authRateLimiter, authController.login);
router.post('/register', authRateLimiter, authController.register);
router.post('/refresh', authRateLimiter, authController.refreshToken);
router.get('/profile', authenticateJwt, authController.getProfile);
router.put('/profile', authenticateJwt, authController.updateProfile);
router.put('/change-password', authenticateJwt, authController.changePassword);
router.put('/ai-key', authenticateJwt, authController.updateAiKey);

module.exports = router;
