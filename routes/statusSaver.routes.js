/**
 * Status Saver & Incognito Vault Routes
 */

const express = require('express');
const router = express.Router();
const statusSaverController = require('../controllers/statusSaver.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');

router.use(authenticateJwt);

router.get('/list', statusSaverController.getStatuses);
router.get('/stats', statusSaverController.getStats);
router.get('/settings', statusSaverController.getSettings);
router.post('/settings', statusSaverController.updateSettings);
router.delete('/:id', statusSaverController.deleteStatus);
router.post('/bulk-delete', statusSaverController.bulkDelete);

module.exports = router;
