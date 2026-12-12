const habitatService = require('../services/habitatService');
const { listHabitatModels } = require('../services/habitatModel');
const scheduler = require('../services/habitatScheduler');

// Every handler resolves habitat access fresh: membership and ownership are
// validated on each call, never trusted from the client. Errors keep the
// shape the rest of the app uses ({error} with a status).

function sendError(res, error) {
  const status = Number(error && error.status);
  if (status >= 400 && status < 600) {
    return res.status(status).json({
      error: error.message || 'Request failed.',
      ...(error.code ? { code: error.code } : {}),
    });
  }
  console.error('Habitat request failed:', error && error.message ? error.message : error);
  return res.status(500).json({ error: 'Something went wrong.' });
}

function parseSeq(value, name) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || Math.floor(number) !== number) {
    const error = new Error(`${name} must be a non-negative integer cursor.`);
    error.status = 400;
    throw error;
  }
  return number;
}

function parseLimit(value, fallback, max) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number < 1) {
    const error = new Error('limit must be a positive integer.');
    error.status = 400;
    throw error;
  }
  return Math.min(max || 200, number);
}

// Resolves access for a route. Returns the access object, or null after
// sending the error response. opts.owner restricts to the habitat owner.
async function resolveAccess(req, res, opts = {}) {
  const access = await habitatService.getHabitatAccess(req.user.id);
  if (!access.exists) {
    res.status(404).json({ error: 'Habitat not found.', code: 'HABITAT_NOT_FOUND' });
    return null;
  }
  if (!access.role) {
    if (access.pendingInvitation) {
      res.status(403).json({
        error: 'Accept your invitation before using this habitat.',
        code: 'INVITATION_PENDING',
      });
    } else {
      res.status(403).json({ error: 'You are not a member of this habitat.', code: 'NOT_MEMBER' });
    }
    return null;
  }
  if (opts.owner && !access.isOwner) {
    res.status(403).json({ error: 'Only the habitat owner can do that.', code: 'OWNER_ONLY' });
    return null;
  }
  req.habitatAccess = access;
  return access;
}

// A habitat is a singleton today, but every mutation still scopes its agent to
// the caller's habitat. The read path already did; this keeps the write paths
// from becoming a cross-habitat IDOR if the singleton ever changes.
async function resolveAgentTarget(req, res, access) {
  const agent = await habitatService.getAgent(req.params.id);
  if (!agent || agent.habitatId !== access.habitat.id) {
    res.status(404).json({ error: 'Agent not found.', code: 'AGENT_NOT_FOUND' });
    return null;
  }
  return agent;
}

// A signed-in member should not be able to turn every dashboard tab into an
// unbounded set of one-second database pollers. Four live streams per account
// is generous for real use and cheap to reason about.
const MAX_STREAMS_PER_USER = 4;
const activeStreams = new Map();

function releaseStream(userId) {
  const current = activeStreams.get(userId) || 0;
  if (current <= 1) activeStreams.delete(userId);
  else activeStreams.set(userId, current - 1);
}

async function getState(req, res, next) {
  try {
    let access = await habitatService.getHabitatAccess(req.user.id);
    if (!access.exists) {
      // The first operator to open the habitat founds it (with one default
      // agent). Everyone after that is owner, member, invitee or outsider.
      await habitatService.ensureHabitatForUser(req.user);
      access = await habitatService.getHabitatAccess(req.user.id);
    }
    if (!access.role) {
      if (access.pendingInvitation) {
        return res.json({
          habitat: { id: access.habitat.id, name: access.habitat.name },
          role: null,
          isOwner: false,
          pendingInvitation: access.pendingInvitation,
          members: [],
          invitations: [],
          agents: [],
          particles: [],
          outputs: [],
          events: [],
          wakes: [],
          pendingParticleCount: 0,
          cursors: { events: 0, particles: 0, outputs: 0 },
          models: listHabitatModels(),
          capabilities: habitatService.CAPABILITIES,
          defaultCapabilities: habitatService.DEFAULT_CAPABILITIES,
          shapes: habitatService.AGENT_SHAPES,
        });
      }
      return res.status(403).json({
        error: 'You are not a member of this habitat. Ask the owner to invite your username.',
        code: 'NOT_MEMBER',
      });
    }
    const state = await habitatService.getHabitatState(access, {
      particleLimit: parseLimit(req.query.particleLimit, 100, 200),
      outputLimit: parseLimit(req.query.outputLimit, 50, 200),
      eventLimit: parseLimit(req.query.eventLimit, 100, 200),
    });
    return res.json({
      ...state,
      pendingInvitation: null,
      models: listHabitatModels(),
      capabilities: habitatService.CAPABILITIES,
      defaultCapabilities: habitatService.DEFAULT_CAPABILITIES,
      shapes: habitatService.AGENT_SHAPES,
    });
  } catch (error) {
    if (res.headersSent) return undefined;
    return sendError(res, error);
  }
}

async function listParticles(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const limit = parseLimit(req.query.limit) || 100;
    const afterSeq = parseSeq(req.query.after, 'after');
    const beforeSeq = parseSeq(req.query.before, 'before');
    const particles = await habitatService.listParticles({
      habitatId: access.habitat.id,
      viewerIsOwner: access.isOwner,
      limit,
      afterSeq,
      beforeSeq,
      authorType: typeof req.query.authorType === 'string' ? req.query.authorType : undefined,
      visibility: typeof req.query.visibility === 'string' ? req.query.visibility : undefined,
      targetAgentId: typeof req.query.targetAgentId === 'string' ? req.query.targetAgentId : undefined,
      query: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    const backwards = beforeSeq != null && afterSeq == null;
    const nextCursor = backwards
      ? (particles.length ? particles[0].seq : beforeSeq)
      : (particles.length ? particles[particles.length - 1].seq : (afterSeq || 0));
    return res.json({ particles, nextCursor, hasMore: particles.length >= limit });
  } catch (error) {
    if (res.headersSent) return undefined;
    return sendError(res, error);
  }
}

async function createParticle(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const body = req.body || {};
    if (body.targetAgentId && !access.isOwner) {
      return res.status(403).json({
        error: 'Only the habitat owner can send a particle to one agent.',
        code: 'OWNER_ONLY',
      });
    }
    const particle = await habitatService.createParticle({
      habitatId: access.habitat.id,
      authorType: 'user',
      authorUserId: req.user.id,
      authorLabel: req.user.username,
      source: 'composer',
      content: body.content,
      visibility: body.targetAgentId ? 'agent' : 'habitat',
      targetAgentId: typeof body.targetAgentId === 'string' ? body.targetAgentId : undefined,
    });
    scheduler.notifyHabitatChanged();
    return res.status(201).json({ particle });
  } catch (error) {
    return sendError(res, error);
  }
}

async function getParticle(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const particle = await habitatService.getParticleById(req.params.id);
    if (!particle || particle.habitatId !== access.habitat.id) {
      return res.status(404).json({ error: 'Particle not found.', code: 'PARTICLE_NOT_FOUND' });
    }
    if (!access.isOwner && particle.visibility === 'agent') {
      return res.status(404).json({ error: 'Particle not found.', code: 'PARTICLE_NOT_FOUND' });
    }
    return res.json({ particle });
  } catch (error) {
    return sendError(res, error);
  }
}

async function listOutputs(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const limit = parseLimit(req.query.limit) || 50;
    const afterSeq = parseSeq(req.query.after, 'after');
    const beforeSeq = parseSeq(req.query.before, 'before');
    const outputs = await habitatService.listOutputs(access.habitat.id, {
      limit,
      afterSeq,
      beforeSeq,
    });
    const backwards = beforeSeq != null && afterSeq == null;
    const nextCursor = backwards
      ? (outputs.length ? outputs[0].seq : beforeSeq)
      : (outputs.length ? outputs[outputs.length - 1].seq : (afterSeq || 0));
    return res.json({ outputs, nextCursor });
  } catch (error) {
    return sendError(res, error);
  }
}

async function createOutput(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const body = req.body || {};
    let particleId = null;
    if (body.particleId) {
      const particleRow = await habitatService.getParticleRow(body.particleId);
      if (!particleRow || particleRow.habitat_id !== access.habitat.id) {
        return res.status(404).json({ error: 'Particle not found.', code: 'PARTICLE_NOT_FOUND' });
      }
      particleId = body.particleId;
    }
    const output = await habitatService.createOutput({
      habitatId: access.habitat.id,
      authorLabel: req.user.username,
      title: typeof body.title === 'string' ? body.title : '',
      content: body.content,
      particleId,
    });
    return res.status(201).json({ output });
  } catch (error) {
    return sendError(res, error);
  }
}

async function listAgents(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const agents = await habitatService.listAgents(access.habitat.id, {
      includeArchived: req.query.includeArchived === 'true',
    });
    return res.json({ agents });
  } catch (error) {
    return sendError(res, error);
  }
}

async function createAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const body = req.body || {};
    const agent = await habitatService.createAgentRecord({
      habitat: access.habitat,
      name: body.name,
      identity: typeof body.identity === 'string' ? body.identity : '',
      memory: typeof body.memory === 'string' ? body.memory : '',
      modelInput: body.modelChoice || body.model || undefined,
      capabilities: body.capabilities,
      config: body.config,
      shape: typeof body.shape === 'string' ? body.shape : undefined,
      color: typeof body.color === 'string' ? body.color : '',
      position: body.position,
      createdByUserId: req.user.id,
      actorLabel: req.user.username,
    });
    return res.status(201).json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function getAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const agent = await habitatService.getAgent(req.params.id);
    if (!agent || agent.habitatId !== access.habitat.id) {
      return res.status(404).json({ error: 'Agent not found.', code: 'AGENT_NOT_FOUND' });
    }
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function updateAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    if (!(await resolveAgentTarget(req, res, access))) return undefined;
    const body = req.body || {};
    const agent = await habitatService.configureAgent(req.params.id, body, {
      userId: req.user.id,
      label: req.user.username,
      actorType: 'user',
    });
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function deleteAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    if (!(await resolveAgentTarget(req, res, access))) return undefined;
    const agent = await habitatService.archiveAgent(req.params.id, req.user);
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function startAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    if (!(await resolveAgentTarget(req, res, access))) return undefined;
    const agent = await habitatService.startAgent(req.params.id, req.user);
    scheduler.notifyHabitatChanged();
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function stopAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    if (!(await resolveAgentTarget(req, res, access))) return undefined;
    const agent = await habitatService.stopAgent(req.params.id, req.user);
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function retryAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    if (!(await resolveAgentTarget(req, res, access))) return undefined;
    const agent = await habitatService.retryAgent(req.params.id, req.user);
    scheduler.notifyHabitatChanged();
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function wakeAgent(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const agent = await habitatService.getAgent(req.params.id);
    if (!agent || agent.habitatId !== access.habitat.id) {
      return res.status(404).json({ error: 'Agent not found.', code: 'AGENT_NOT_FOUND' });
    }
    if (agent.status === 'archived') {
      return res.status(409).json({ error: 'An archived agent cannot be woken.', code: 'AGENT_ARCHIVED' });
    }
    if (agent.status === 'stopped') {
      return res.status(409).json({ error: 'Start the agent before waking it.', code: 'AGENT_STOPPED' });
    }
    if (agent.status === 'running') {
      return res.status(409).json({ error: 'Agent is already running this cycle.', code: 'AGENT_RUNNING' });
    }
    if (agent.status === 'failed') {
      const retried = await habitatService.retryAgent(agent.id, req.user);
      scheduler.notifyHabitatChanged();
      return res.json({ agent: retried });
    }
    const wake = await habitatService.createOrBringForwardWake({
      habitatId: access.habitat.id,
      agentId: agent.id,
      reason: 'manual',
      scheduledAt: new Date(),
    });
    if (wake) {
      await habitatService.recordEvent(access.habitat.id, {
        kind: 'wake_scheduled',
        actorType: 'user',
        actorUserId: req.user.id,
        actorLabel: req.user.username,
        agentId: agent.id,
        message: `${agent.name} was woken by the operator.`,
        details: { wakeId: wake.id, reason: 'manual' },
      });
    }
    scheduler.notifyHabitatChanged();
    return res.json({ agent: await habitatService.getAgent(agent.id), wake });
  } catch (error) {
    return sendError(res, error);
  }
}

async function listWakes(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const wakes = await habitatService.listWakes(
      access.habitat.id,
      parseLimit(req.query.limit) || 20,
    );
    return res.json({ wakes });
  } catch (error) {
    return sendError(res, error);
  }
}

async function retryWake(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const wakes = await habitatService.listWakes(access.habitat.id, 100);
    const wake = wakes.find((entry) => entry.id === req.params.id);
    if (!wake) return res.status(404).json({ error: 'Wake not found.', code: 'WAKE_NOT_FOUND' });
    const agent = await habitatService.retryAgent(wake.agentId, req.user);
    scheduler.notifyHabitatChanged();
    return res.json({ agent });
  } catch (error) {
    return sendError(res, error);
  }
}

async function updateHabitat(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const body = req.body || {};
    const habitat = await habitatService.updateHabitatConfig(access.habitat, {
      name: body.name,
      maxActiveAgents: body.maxActiveAgents,
      maxWakesPerHour: body.maxWakesPerHour,
      agentCreateEnabled: body.agentCreateEnabled,
      allowedAgentCapabilities: body.allowedAgentCapabilities,
      defaultSleepSeconds: body.defaultSleepSeconds,
    }, req.user);
    return res.json({ habitat });
  } catch (error) {
    return sendError(res, error);
  }
}

async function listInvitations(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const invitations = await habitatService.listInvitations(access.habitat.id);
    return res.json({ invitations });
  } catch (error) {
    return sendError(res, error);
  }
}

async function createInvitation(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const username = req.body && typeof req.body.username === 'string' ? req.body.username : '';
    if (!username.trim()) {
      return res.status(400).json({ error: 'A username is required.' });
    }
    const invitation = await habitatService.inviteUser({
      habitat: access.habitat,
      ownerUser: req.user,
      username,
    });
    return res.status(201).json({ invitation });
  } catch (error) {
    return sendError(res, error);
  }
}

async function resolveInvitationHabitat(req, res) {
  const access = await habitatService.getHabitatAccess(req.user.id);
  if (!access.exists) {
    res.status(404).json({ error: 'Habitat not found.', code: 'HABITAT_NOT_FOUND' });
    return null;
  }
  return access;
}

// The no-id routes answer the caller's pending invitation in the habitat.
// The contract's /invitations/:id/accept|decline routes name it explicitly:
// a mismatched id is a 404, never a response to a different invitation.
async function resolveInvitationAction(req, res) {
  const access = await resolveInvitationHabitat(req, res);
  if (!access) return null;
  if (req.params.id) {
    const pending = await habitatService.getPendingInvitation(access.habitat.id, req.user.id);
    if (!pending || pending.id !== req.params.id) {
      res.status(404).json({ error: 'Invitation not found.', code: 'INVITATION_NOT_FOUND' });
      return null;
    }
  }
  return access;
}

async function acceptInvitation(req, res, next) {
  try {
    const access = await resolveInvitationAction(req, res);
    if (!access) return undefined;
    const result = await habitatService.respondToInvitation({
      habitat: access.habitat,
      user: req.user,
      accept: true,
    });
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
}

async function declineInvitation(req, res, next) {
  try {
    const access = await resolveInvitationAction(req, res);
    if (!access) return undefined;
    const result = await habitatService.respondToInvitation({
      habitat: access.habitat,
      user: req.user,
      accept: false,
    });
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
}

async function revokeInvitation(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const result = await habitatService.revokeInvitation({
      habitat: access.habitat,
      ownerUser: req.user,
      invitationId: req.params.id,
    });
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
}

async function listMembers(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const members = await habitatService.listMembers(access.habitat.id);
    return res.json({ members });
  } catch (error) {
    return sendError(res, error);
  }
}

async function removeMember(req, res, next) {
  try {
    const access = await resolveAccess(req, res, { owner: true });
    if (!access) return undefined;
    const result = await habitatService.removeMember({
      habitat: access.habitat,
      ownerUser: req.user,
      targetUserId: req.params.userId,
    });
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
}

async function leaveHabitat(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const result = await habitatService.leaveHabitat({ habitat: access.habitat, user: req.user });
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
}

async function listEvents(req, res, next) {
  try {
    const access = await resolveAccess(req, res);
    if (!access) return undefined;
    const afterSeq = parseSeq(req.query.after, 'after') || 0;
    const { events, nextCursor } = await habitatService.listEvents(access.habitat.id, {
      afterSeq,
      beforeSeq: parseSeq(req.query.before, 'before'),
      limit: parseLimit(req.query.limit) || 100,
      viewerIsOwner: access.isOwner,
    });
    return res.json({ events, nextCursor });
  } catch (error) {
    return sendError(res, error);
  }
}

// Live event stream (SSE). The client passes its last seen event cursor; the
// server first replays everything after it, then polls the append-only log
// and pushes new rows. A reconnect with the updated cursor loses nothing.
async function streamEvents(req, res, next) {
  let access;
  let afterSeq;
  try {
    access = await resolveAccess(req, res);
    if (!access) return undefined;
    afterSeq = parseSeq(req.query.after, 'after') || 0;
  } catch (error) {
    if (res.headersSent) return undefined;
    return sendError(res, error);
  }

  const streamCount = activeStreams.get(req.user.id) || 0;
  if (streamCount >= MAX_STREAMS_PER_USER) {
    return res.status(429).json({ error: 'Too many live habitat streams.', code: 'STREAM_LIMIT' });
  }
  activeStreams.set(req.user.id, streamCount + 1);
  let released = false;
  function release() {
    if (released) return;
    released = true;
    releaseStream(req.user.id);
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  let polling = false;
  let blocked = false;
  let ticks = 0;
  let lastSeq = afterSeq;

  function write(text) {
    if (closed || blocked || res.writableEnded || res.destroyed) return;
    try {
      // Respect backpressure: a slow reader must not make the server buffer
      // an unbounded event backlog. The next poll resumes from lastSeq.
      if (res.write(text) === false) blocked = true;
      if (typeof res.flush === 'function') res.flush();
    } catch {
      closed = true;
    }
  }

  res.on('drain', () => { blocked = false; });

  async function poll() {
    if (closed || polling || blocked) return;
    polling = true;
    try {
      ticks += 1;
      // Membership is not immutable for the lifetime of a long-lived stream.
      // Re-check every few polls so a removed or departed member stops
      // receiving new habitat events promptly.
      if (ticks % 5 === 0) {
        const fresh = await habitatService.getHabitatAccess(req.user.id);
        if (!fresh.exists || !fresh.role || fresh.habitat.id !== access.habitat.id) {
          closed = true;
          clearInterval(timer);
          try { res.end(); } catch { /* socket already gone */ }
          return;
        }
        access = fresh;
      }
      const { events } = await habitatService.listEvents(access.habitat.id, {
        afterSeq: lastSeq,
        limit: 200,
        viewerIsOwner: access.isOwner,
      });
      for (const event of events) {
        if (closed || blocked) break;
        write(`data: ${JSON.stringify({ type: 'event', event })}\n\n`);
        lastSeq = event.seq;
      }
      if (!events.length && !blocked && ticks % 15 === 0) write(': ping\n\n');
    } catch (error) {
      console.error('Habitat event stream poll failed:', error && error.message ? error.message : error);
    } finally {
      polling = false;
    }
  }

  write(`data: ${JSON.stringify({ type: 'ready', after: lastSeq })}\n\n`);
  poll();
  const timer = setInterval(poll, 1000);
  if (typeof timer.unref === 'function') timer.unref();
  res.on('close', () => {
    closed = true;
    clearInterval(timer);
    release();
  });
  res.on('error', () => {
    closed = true;
    clearInterval(timer);
    release();
  });
  return undefined;
}

module.exports = {
  acceptInvitation,
  createAgent,
  createInvitation,
  createOutput,
  createParticle,
  declineInvitation,
  deleteAgent,
  getAgent,
  getParticle,
  getState,
  leaveHabitat,
  listAgents,
  listEvents,
  listInvitations,
  listMembers,
  listOutputs,
  listParticles,
  listWakes,
  removeMember,
  retryAgent,
  retryWake,
  revokeInvitation,
  startAgent,
  stopAgent,
  streamEvents,
  updateAgent,
  updateHabitat,
  wakeAgent,
};
