const express = require('express');
const router = express.Router();
const broadcastController = require('../controllers/broadcast.controller');
const { authenticateApiKey } = require('../middlewares/auth.middleware');
const upload = require('../middlewares/upload.middleware');

router.use(authenticateApiKey);

const broadcastUpload = upload.fields([
  { name: 'contactsFile', maxCount: 1 },
  { name: 'mediaFiles', maxCount: 10 }
]);

router.post('/create', broadcastUpload, broadcastController.createBroadcast);
router.post('/send', broadcastUpload, broadcastController.createBroadcast);
router.get('/history', broadcastController.listCampaigns);
router.get('/:id/report', broadcastController.getCampaignReport);
router.post('/:id/pause', broadcastController.pauseBroadcast);
router.post('/:id/resume', broadcastController.resumeBroadcast);
router.post('/:id/cancel', broadcastController.cancelBroadcast);

module.exports = router;
