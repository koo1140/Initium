const express = require('express');
const chatController = require('../controllers/chatController');
const { requireAuth } = require('../middleware/session');
const { chatLimiter, enhanceLimiter } = require('../middleware/rateLimit');

const router = express.Router();

router.post('/message', requireAuth, chatLimiter, chatController.sendMessage);
router.post('/pause', requireAuth, chatLimiter, chatController.pauseTurn);
router.post('/steer', requireAuth, chatLimiter, chatController.steerMessage);
router.post('/enhance', requireAuth, enhanceLimiter, chatController.enhanceReply);
router.post('/operations', requireAuth, chatController.updateOperations);
router.get('/usage', requireAuth, chatController.getUsage);
router.get('/model-settings', requireAuth, chatController.getModelSettings);
router.put('/model-settings', requireAuth, chatController.updateModelSettings);
router.post('/identity/reset', requireAuth, chatController.resetIdentity);
router.get('/stats', requireAuth, chatController.getStats);
router.get('/storage', requireAuth, chatController.getStorage);
router.get('/conversations', requireAuth, chatController.listConversations);
router.get('/active-turns', requireAuth, chatController.listActiveTurns);
router.get('/conversations/:id/active', requireAuth, chatController.getActiveTurn);
router.get('/conversations/:id/live', requireAuth, chatController.streamActiveTurn);
router.get('/conversations/:id', requireAuth, chatController.getConversation);
router.patch('/conversations/:id/title', requireAuth, chatController.updateConversationTitle);
router.delete('/conversations', requireAuth, chatController.deleteAllConversations);
router.delete('/conversations/:id', requireAuth, chatController.deleteConversation);

module.exports = router;
