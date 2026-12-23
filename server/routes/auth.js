const express = require('express');
const authController = require('../controllers/authController');
const { authLimiter } = require('../middleware/rateLimit');
const { requireAuth, requireDatabase } = require('../middleware/session');

const router = express.Router();

router.use(requireDatabase);

router.post('/register', authLimiter, authController.register);
router.post('/login', authLimiter, authController.login);
router.post('/logout', authController.logout);
router.get('/me', authController.me);
router.get('/profile-image/history', requireAuth, authController.getProfileImageHistory);
router.put('/profile-image', requireAuth, authController.updateProfileImage);
// Auth-limited for the same reason the login route is: the handler
// compares a submitted password against the stored hash, and without a
// limit that comparison is a free password-guessing oracle.
router.delete('/account', requireAuth, authLimiter, authController.deleteAccount);

module.exports = router;
