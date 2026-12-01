/**
 * Banglarbhumi Land Records Web & API Routes
 */

const express = require('express');
const router = express.Router();
const banglarbhumiController = require('../controllers/banglarbhumi.controller');
const { authenticateApiKey, requireAdmin } = require('../middlewares/auth.middleware');

// Apply authentication middleware (Supports API Key and Panel JWT Bearer token)
router.use(authenticateApiKey);
// Restrict all Banglarbhumi operations strictly to Admin role
router.use(requireAdmin);

// Session & OTP
router.get('/status', (req, res) => banglarbhumiController.getStatus(req, res));
router.post('/login/otp', (req, res) => banglarbhumiController.triggerOtp(req, res));
router.post('/login/verify', (req, res) => banglarbhumiController.verifyOtp(req, res));

// Hierarchical Location Dropdowns
router.get('/districts', (req, res) => banglarbhumiController.getDistricts(req, res));
router.get('/blocks/:dcode', (req, res) => banglarbhumiController.getBlocks(req, res));
router.get('/mouzas/:dcode/:bcode', (req, res) => banglarbhumiController.getMouzas(req, res));

// Search & PDF
router.post('/search', (req, res) => banglarbhumiController.search(req, res));
router.post('/pdf', (req, res) => banglarbhumiController.generatePdf(req, res));
router.post('/send-whatsapp', (req, res) => banglarbhumiController.sendToWhatsApp(req, res));

// Signed RoR / PI / PLM Copy Delivery & Application
router.get('/signed-pdf', (req, res) => banglarbhumiController.getSignedPdf(req, res));
router.post('/signed-pdf/download', (req, res) => banglarbhumiController.getSignedPdf(req, res));
router.post('/signed-pdf/send-whatsapp', (req, res) => banglarbhumiController.sendSignedPdfToWhatsApp(req, res));
router.post('/ror/apply', (req, res) => banglarbhumiController.applyRor(req, res));
router.post('/pi/apply', (req, res) => banglarbhumiController.applyPi(req, res));

// Saved Records History & Single PDF Stream
router.get('/history', (req, res) => banglarbhumiController.getHistory(req, res));
router.get('/history/:id/pdf', (req, res) => banglarbhumiController.getRecordPdfById(req, res));
router.delete('/history/:id', (req, res) => banglarbhumiController.deleteHistory(req, res));

// RoR & PI Applications & Auto-Delivery Tracker
router.get('/applications', (req, res) => banglarbhumiController.getApplications(req, res));
router.post('/tracker/run', (req, res) => banglarbhumiController.runTrackerCycle(req, res));
router.get('/tracker/check/:urn', (req, res) => banglarbhumiController.checkSingleApplication(req, res));
router.post('/tracker/register', (req, res) => banglarbhumiController.registerApplication(req, res));
router.delete('/tracker/applications/:id', (req, res) => banglarbhumiController.deleteApplication(req, res));

module.exports = router;

