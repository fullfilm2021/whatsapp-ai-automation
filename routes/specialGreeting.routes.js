/**
 * Special Greetings API Routes
 */

const express = require('express');
const router = express.Router();
const upload = require('../middlewares/upload.middleware');
const specialGreetingController = require('../controllers/specialGreeting.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');


router.use(authenticateJwt);

router.get('/', specialGreetingController.list);
router.post('/', upload.single('media'), specialGreetingController.createOrUpdate);
router.post('/:id/post-status', specialGreetingController.postStatusNow);
router.patch('/:id/toggle', specialGreetingController.toggle);
router.delete('/:id', specialGreetingController.delete);

module.exports = router;
