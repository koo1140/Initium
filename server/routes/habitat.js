const express = require('express');
const habitatController = require('../controllers/habitatController');
const { requireAuth, requireDatabase } = require('../middleware/session');
const { habitatLimiter, habitatAgentLimiter } = require('../middleware/rateLimit');

const router = express.Router();

router.use(requireDatabase, requireAuth);

router.get('/state', habitatController.getState);
router.patch('/', habitatAgentLimiter, habitatController.updateHabitat);
router.put('/', habitatAgentLimiter, habitatController.updateHabitat);

// Inputs (particles)
router.get('/particles', habitatController.listParticles);
router.post('/particles', habitatLimiter, habitatController.createParticle);
// Contract alias: POST /inputs is the same durable input creation.
router.post('/inputs', habitatLimiter, habitatController.createParticle);
router.get('/particles/:id', habitatController.getParticle);

// Outputs
router.get('/outputs', habitatController.listOutputs);
router.post('/outputs', habitatLimiter, habitatController.createOutput);

// Agents and run control
router.get('/agents', habitatController.listAgents);
router.post('/agents', habitatAgentLimiter, habitatController.createAgent);
router.get('/agents/:id', habitatController.getAgent);
router.patch('/agents/:id', habitatAgentLimiter, habitatController.updateAgent);
router.delete('/agents/:id', habitatAgentLimiter, habitatController.deleteAgent);
router.post('/agents/:id/start', habitatAgentLimiter, habitatController.startAgent);
router.post('/agents/:id/stop', habitatAgentLimiter, habitatController.stopAgent);
router.post('/agents/:id/retry', habitatAgentLimiter, habitatController.retryAgent);
router.post('/agents/:id/wake', habitatAgentLimiter, habitatController.wakeAgent);
router.get('/wakes', habitatController.listWakes);
router.post('/wakes/:id/retry', habitatAgentLimiter, habitatController.retryWake);

// Invitations and membership
router.get('/invitations', habitatController.listInvitations);
router.post('/invitations', habitatAgentLimiter, habitatController.createInvitation);
router.post('/invitations/accept', habitatController.acceptInvitation);
router.post('/invitations/decline', habitatController.declineInvitation);
// Contract aliases taking the invitation id explicitly.
router.post('/invitations/:id/accept', habitatController.acceptInvitation);
router.post('/invitations/:id/decline', habitatController.declineInvitation);
router.delete('/invitations/:id', habitatAgentLimiter, habitatController.revokeInvitation);
router.get('/members', habitatController.listMembers);
router.delete('/members/:userId', habitatAgentLimiter, habitatController.removeMember);
router.post('/leave', habitatController.leaveHabitat);

// History and live events (cursor based)
router.get('/events/stream', habitatController.streamEvents);
router.get('/events', habitatController.listEvents);

module.exports = router;
