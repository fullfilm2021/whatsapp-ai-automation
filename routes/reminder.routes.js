/**
 * Smart Reminders Express Router
 */

const express = require('express');
const router = express.Router();
const reminderController = require('../controllers/reminder.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');

router.use(authenticateJwt);

// Authenticated Endpoints for Reminders
router.get('/', reminderController.list);
router.post('/', reminderController.create);
router.post('/:id/trigger', reminderController.trigger);
router.post('/:id/snooze', reminderController.snooze);
router.patch('/:id/status', reminderController.updateStatus);
router.delete('/:id', reminderController.delete);

module.exports = router;
