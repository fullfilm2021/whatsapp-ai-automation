const express = require('express');
const router = express.Router();
const templateController = require('../controllers/template.controller');
const { authenticateJwt } = require('../middlewares/auth.middleware');

router.use(authenticateJwt);

router.get('/', templateController.listTemplates);
router.post('/', templateController.createTemplate);
router.delete('/:id', templateController.deleteTemplate);

module.exports = router;
