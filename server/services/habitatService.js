const crypto = require('crypto');
const db = require('../db/client');
const {
  defaultAgentModel,
  modelChoiceId,
  normalizeAgentModel,
} = require('./habitatModel');

// All habitat persistence lives here. Controllers and the scheduler go
// through these functions so permission, capability and limit checks happen
// in one place on every read and write.

const CAPABILITIES = Object.freeze([
  'particle_read',
  'particle_write',
  'output_write',
  'agent_communicate',
  'agent_create',
  'memory_write',
]);

// The default agent's capabilities are deliberately narrow: habitat particle
// read/write, output write, agent communication and agent creation. No shell,
// no file tools, no arbitrary external tools. `memory_write` exists only as an
// owner-granted extra.
const DEFAULT_CAPABILITIES = Object.freeze([
  'particle_read',
  'particle_write',
  'output_write',
  'agent_communicate',
  'agent_create',
]);

const AGENT_SHAPES = Object.freeze([
  'circle', 'square', 'triangle', 'diamond', 'hexagon', 'pentagon', 'ring', 'cross',
]);

const AGENT_STATUSES = Object.freeze(['stopped', 'running', 'sleeping', 'failed', 'archived']);

const MAX_CONTENT_LENGTH = 8000;
const MAX_OUTPUT_LENGTH = 12000;
const MAX_MEMORY_LENGTH = 8000;
const MAX_NAME_LENGTH = 80;
const MAX_IDENTITY_LENGTH = 4000;

function httpError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function nowIso(date) {
  return (date ? new Date(date) : new Date()).toISOString();
}

function clampInt(value, min, max, fallback) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function envInt(name, fallback, min, max) {
  const configured = Number(process.env[name]);
  if (!Number.isFinite(configured) || configured <= 0) return fallback;
  return clampInt(configured, min, max, fallback);
}

function defaultMaxActiveAgents() {
  return envInt('HABITAT_MAX_ACTIVE_AGENTS', 8, 1, 32);
}

function defaultMaxWakesPerHour() {
  return envInt('HABITAT_MAX_WAKES_PER_HOUR', 10, 1, 60);
}

function defaultSleepSeconds() {
  return envInt('HABITAT_DEFAULT_SLEEP_SECONDS', 300, 5, 86400);
}

function clip(text, max) {
  const value = String(text == null ? '' : text);
  return value.length <= max ? value : value.slice(0, max);
}

function normalizeAgentColor(value, fallback) {
  if (value === undefined) return fallback;
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text : fallback;
}

function parseJson(text, fallback) {
  if (!text) return fallback;
  if (typeof text === 'object') return text;
  try {
    const parsed = JSON.parse(text);
    return parsed == null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function parseCapabilities(text) {
  const parsed = parseJson(text, []);
  if (!Array.isArray(parsed)) return [];
  return CAPABILITIES.filter((capability) => parsed.includes(capability));
}

function validateCapabilitiesInput(input, label) {
  if (input == null) return null;
  if (!Array.isArray(input)) {
    throw httpError(`${label || 'Capabilities'} must be a list.`, 400);
  }
  for (const capability of input) {
    if (typeof capability !== 'string' || !CAPABILITIES.includes(capability)) {
      throw httpError(`Unknown capability: ${String(capability)}.`, 400);
    }
  }
  return CAPABILITIES.filter((capability) => input.includes(capability));
}

function boundDetails(value, depth) {
  if (value == null) return null;
  if (typeof value === 'string') return clip(value, 600);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth > 4) return null;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => boundDetails(item, depth + 1));
  if (typeof value === 'object') {
    const result = {};
    Object.keys(value).slice(0, 40).forEach((key) => {
      result[key] = boundDetails(value[key], depth + 1);
    });
    return result;
  }
  return null;
}

// ---- row transforms ---------------------------------------------------------

function rowInt(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return clampInt(number, min, max, fallback);
}

function habitatRowToHabitat(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || 'Habitat',
    ownerUserId: row.owner_user_id,
    maxActiveAgents: rowInt(row.max_active_agents, defaultMaxActiveAgents(), 1, 32),
    maxWakesPerHour: rowInt(row.max_wakes_per_hour, defaultMaxWakesPerHour(), 1, 60),
    agentCreateEnabled: Number(row.agent_create_enabled) !== 0,
    allowedAgentCapabilities: parseCapabilities(row.allowed_agent_capabilities),
    defaultSleepSeconds: rowInt(row.default_sleep_seconds, defaultSleepSeconds(), 5, 86400),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function agentRowToAgent(row) {
  if (!row) return null;
  const model = {
    transport: row.model_transport || 'responses',
    provider: row.model_provider || 'opencode-responses',
    model: row.model || 'muse-ember-1.1-free',
  };
  let modelChoice = null;
  try { modelChoice = modelChoiceId(model); } catch { modelChoice = `${model.transport}:${model.model}`; }
  return {
    id: row.id,
    habitatId: row.habitat_id,
    name: row.name || 'Agent',
    identity: row.identity || '',
    memory: row.memory || '',
    model,
    modelChoice,
    capabilities: parseCapabilities(row.capabilities),
    config: parseJson(row.config, {}),
    status: AGENT_STATUSES.includes(row.status) ? row.status : 'stopped',
    shape: AGENT_SHAPES.includes(row.shape) ? row.shape : 'circle',
    color: row.color || '',
    position: {
      x: clampInt(row.position_x, 0, 100, 50),
      y: clampInt(row.position_y, 0, 100, 50),
    },
    currentActivity: row.current_activity || '',
    lastError: row.last_error || '',
    retryCount: clampInt(row.retry_count, 0, 1000000, 0),
    createdByUserId: row.created_by_user_id || null,
    createdByAgentId: row.created_by_agent_id || null,
    nextWakeAt: row.next_wake_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function particleRowToParticle(row, readByAgentIds) {
  if (!row) return null;
  return {
    id: row.id,
    habitatId: row.habitat_id || null,
    seq: Number(row.seq) || 0,
    authorType: row.author_type || 'user',
    authorUserId: row.author_user_id || null,
    authorAgentId: row.author_agent_id || null,
    authorLabel: row.author_label || '',
    source: row.source || 'composer',
    content: row.content || '',
    visibility: row.visibility === 'agent' ? 'agent' : 'habitat',
    targetAgentId: row.target_agent_id || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    readByAgentIds: readByAgentIds || [],
  };
}

function outputRowToOutput(row) {
  if (!row) return null;
  return {
    id: row.id,
    seq: Number(row.seq) || 0,
    agentId: row.agent_id || null,
    particleId: row.particle_id || null,
    authorLabel: row.author_label || '',
    title: row.title || '',
    content: row.content || '',
    createdAt: row.created_at || null,
  };
}

function eventRowToEvent(row) {
  if (!row) return null;
  return {
    seq: Number(row.seq) || 0,
    id: row.id,
    kind: row.kind || '',
    actorType: row.actor_type || 'system',
    actorUserId: row.actor_user_id || null,
    actorAgentId: row.actor_agent_id || null,
    actorLabel: row.actor_label || '',
    agentId: row.agent_id || null,
    particleId: row.particle_id || null,
    outputId: row.output_id || null,
    message: row.message || '',
    details: parseJson(row.details, {}),
    createdAt: row.created_at || null,
  };
}

function wakeRowToWake(row) {
  if (!row) return null;
  return {
    id: row.id,
    habitatId: row.habitat_id,
    agentId: row.agent_id,
    reason: row.reason || 'scheduled',
    scheduledAt: row.scheduled_at || null,
    state: row.state || 'pending',
    attempts: clampInt(row.attempts, 0, 1000000, 0),
    lastError: row.last_error || '',
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

// ---- events -----------------------------------------------------------------

async function recordEvent(habitatId, event) {
  const id = event.id || crypto.randomUUID();
  const at = nowIso(event.at);
  const details = boundDetails(event.details || {}, 0);
  await db.execute({
    sql: `INSERT INTO habitat_events
            (id, habitat_id, kind, actor_type, actor_user_id, actor_agent_id, actor_label,
             agent_id, particle_id, output_id, message, details, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      habitatId,
      clip(event.kind || 'activity', 80),
      event.actorType || 'system',
      event.actorUserId || null,
      event.actorAgentId || null,
      clip(event.actorLabel || '', 120),
      event.agentId || null,
      event.particleId || null,
      event.outputId || null,
      clip(event.message || '', 500),
      details ? JSON.stringify(details) : null,
      at,
    ],
  });
  const result = await db.execute({
    sql: 'SELECT rowid AS seq, * FROM habitat_events WHERE id = ?',
    args: [id],
  });
  return eventRowToEvent(result.rows[0]);
}

function sanitizeEventForViewer(event, viewerIsOwner) {
  if (!event || viewerIsOwner) return event;
  if (event.kind === 'agent_message' && event.details && event.details.preview !== undefined) {
    const restDetails = { ...event.details };
    delete restDetails.preview;
    return { ...event, details: restDetails };
  }
  return event;
}

async function listEvents(habitatId, options = {}) {
  const limit = clampInt(options.limit, 1, 200, 100);
  const afterSeq = clampInt(options.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
  const beforeSeq = options.beforeSeq != null ? clampInt(options.beforeSeq, 0, Number.MAX_SAFE_INTEGER, 0) : null;
  const viewerIsOwner = options.viewerIsOwner !== false;
  let rows;
  if (beforeSeq !== null && afterSeq === 0) {
    const result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_events
             WHERE habitat_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT ?`,
      args: [habitatId, beforeSeq, limit],
    });
    rows = result.rows.slice().reverse();
  } else {
    const result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_events
             WHERE habitat_id = ? AND rowid > ? ORDER BY rowid ASC LIMIT ?`,
      args: [habitatId, afterSeq, limit],
    });
    rows = result.rows;
  }
  const events = rows.map((row) => sanitizeEventForViewer(eventRowToEvent(row), viewerIsOwner));
  const backwards = beforeSeq !== null && afterSeq === 0;
  // For a backward page the oldest row is the cursor that continues backward;
  // echoing the newest row would serve the same page again. Forward/empty
  // pages keep the existing after-cursor contract.
  const nextCursor = backwards
    ? (events.length ? events[0].seq : beforeSeq)
    : (events.length ? events[events.length - 1].seq : afterSeq);
  return { events, nextCursor };
}

async function latestEvents(habitatId, limit, options = {}) {
  const viewerIsOwner = options.viewerIsOwner !== false;
  const result = await db.execute({
    sql: `SELECT rowid AS seq, * FROM habitat_events
           WHERE habitat_id = ? ORDER BY rowid DESC LIMIT ?`,
    args: [habitatId, clampInt(limit, 1, 200, 100)],
  });
  return result.rows.slice().reverse().map((row) => sanitizeEventForViewer(eventRowToEvent(row), viewerIsOwner));
}

// ---- habitat lifecycle ------------------------------------------------------

async function getHabitatRow() {
  const result = await db.execute({
    sql: "SELECT * FROM habitats WHERE singleton_key = 'main' LIMIT 1",
  });
  return result.rows[0] || null;
}

async function getHabitat(habitatId) {
  const result = await db.execute({
    sql: 'SELECT * FROM habitats WHERE id = ?',
    args: [habitatId],
  });
  return result.rows[0] ? habitatRowToHabitat(result.rows[0]) : null;
}

function defaultPositionForIndex(index) {
  if (index <= 0) return { x: 50, y: 50 };
  const angle = (index * 137.508 * Math.PI) / 180;
  const radius = 30;
  return {
    x: Math.round(Math.min(92, Math.max(8, 50 + radius * Math.cos(angle))) * 10) / 10,
    y: Math.round(Math.min(92, Math.max(8, 50 + radius * Math.sin(angle))) * 10) / 10,
  };
}

async function insertAgentRow(fields) {
  const at = nowIso(fields.at);
  const id = fields.id || crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO habitat_agents
            (id, habitat_id, name, identity, memory, model_transport, model_provider, model,
             capabilities, config, status, shape, color, position_x, position_y,
             current_activity, last_error, retry_count, created_by_user_id, created_by_agent_id,
             next_wake_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      fields.habitatId,
      fields.name,
      fields.identity || '',
      clip(fields.memory || '', MAX_MEMORY_LENGTH),
      fields.model.transport,
      fields.model.provider,
      fields.model.model,
      JSON.stringify(fields.capabilities || []),
      JSON.stringify(fields.config || {}),
      fields.status || 'stopped',
      fields.shape || 'circle',
      normalizeAgentColor(fields.color, ''),
      clampInt(fields.position && fields.position.x, 0, 100, 50),
      clampInt(fields.position && fields.position.y, 0, 100, 50),
      clip(fields.currentActivity || '', 300),
      clip(fields.lastError || '', 500),
      clampInt(fields.retryCount, 0, 1000000, 0),
      fields.createdByUserId || null,
      fields.createdByAgentId || null,
      fields.nextWakeAt || null,
      at,
      at,
    ],
  });
  return getAgentRow(id);
}

async function getAgentRow(agentId) {
  const result = await db.execute({
    sql: 'SELECT * FROM habitat_agents WHERE id = ?',
    args: [agentId],
  });
  return result.rows[0] || null;
}

async function createAgentRecord(options) {
  const habitat = options.habitat;
  if (!habitat) throw httpError('Habitat not found.', 404, 'HABITAT_NOT_FOUND');
  const countResult = await db.execute({
    sql: "SELECT COUNT(*) AS total FROM habitat_agents WHERE habitat_id = ? AND status != 'archived'",
    args: [habitat.id],
  });
  const count = Number(countResult.rows[0] && countResult.rows[0].total) || 0;
  if (count >= habitat.maxActiveAgents) {
    throw httpError(
      `This habitat already has the maximum of ${habitat.maxActiveAgents} agents. Archive or stop using one before adding another.`,
      409,
      'AGENT_LIMIT',
    );
  }
  const name = String(options.name || '').trim();
  if (!name) throw httpError('Agent name is required.', 400);
  if (name.length > MAX_NAME_LENGTH) throw httpError(`Agent name must be ${MAX_NAME_LENGTH} characters or fewer.`, 400);

  let capabilities = DEFAULT_CAPABILITIES.slice();
  if (options.capabilities != null) {
    capabilities = validateCapabilitiesInput(options.capabilities, 'Capabilities');
  }

  const model = normalizeAgentModel(options.modelInput || options.model || defaultAgentModel());
  const position = options.position
    ? {
      x: clampInt(options.position.x, 0, 100, 50),
      y: clampInt(options.position.y, 0, 100, 50),
    }
    : defaultPositionForIndex(count);
  const shape = AGENT_SHAPES.includes(options.shape) ? options.shape : AGENT_SHAPES[count % AGENT_SHAPES.length];

  const row = await insertAgentRow({
    habitatId: habitat.id,
    name,
    identity: clip(options.identity || '', MAX_IDENTITY_LENGTH),
    memory: clip(options.memory || '', MAX_MEMORY_LENGTH),
    model,
    capabilities,
    config: options.config && typeof options.config === 'object' && !Array.isArray(options.config) ? options.config : {},
    shape,
    color: normalizeAgentColor(options.color, ''),
    position,
    status: options.status || 'stopped',
    currentActivity: options.currentActivity || '',
    createdByUserId: options.createdByUserId || null,
    createdByAgentId: options.createdByAgentId || null,
    at: options.at,
  });
  const agent = agentRowToAgent(row);
  await recordEvent(habitat.id, {
    kind: 'agent_created',
    actorType: options.createdByAgentId ? 'agent' : 'user',
    actorUserId: options.createdByUserId || null,
    actorAgentId: options.createdByAgentId || null,
    actorLabel: options.actorLabel || '',
    agentId: agent.id,
    message: `${agent.name} joined the habitat.`,
    details: { model: agent.model, capabilities: agent.capabilities, shape: agent.shape },
    at: options.at,
  });
  return agent;
}

async function createDefaultAgent(habitat, ownerUserId, at) {
  return createAgentRecord({
    habitat,
    name: 'First Agent',
    identity: 'You are the first agent living in this habitat. You notice what arrives, decide what is worth doing, and may simply watch and sleep.',
    modelInput: defaultAgentModel(),
    capabilities: DEFAULT_CAPABILITIES.slice(),
    position: { x: 50, y: 50 },
    shape: 'circle',
    createdByUserId: ownerUserId,
    actorLabel: '',
    at,
  });
}

// Creates the singleton habitat for the first operator who opens it, with
// exactly one default agent. Later callers never create a second habitat.
async function ensureHabitatForUser(user) {
  const existing = await getHabitatRow();
  if (existing) return habitatRowToHabitat(existing);

  const at = nowIso();
  const habitatId = crypto.randomUUID();
  const maxActiveAgents = defaultMaxActiveAgents();
  const maxWakesPerHour = defaultMaxWakesPerHour();
  try {
    await db.execute({
      sql: `INSERT INTO habitats
              (id, owner_user_id, singleton_key, name, max_active_agents, max_wakes_per_hour,
               agent_create_enabled, allowed_agent_capabilities, default_sleep_seconds, created_at, updated_at)
            VALUES (?, ?, 'main', 'Habitat', ?, ?, 1, ?, ?, ?, ?)`,
      args: [
        habitatId,
        user.id,
        maxActiveAgents,
        maxWakesPerHour,
        JSON.stringify(DEFAULT_CAPABILITIES),
        defaultSleepSeconds(),
        at,
        at,
      ],
    });
  } catch (error) {
    // Another request won the race to found the habitat: use theirs.
    const raced = await getHabitatRow();
    if (raced) return habitatRowToHabitat(raced);
    throw error;
  }
  await db.execute({
    sql: 'INSERT INTO habitat_members (habitat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
    args: [habitatId, user.id, 'owner', at],
  });
  const habitat = await getHabitat(habitatId);
  await recordEvent(habitatId, {
    kind: 'habitat_created',
    actorType: 'user',
    actorUserId: user.id,
    actorLabel: user.username || '',
    message: 'The habitat was created.',
    at,
  });
  await createDefaultAgent(habitat, user.id, at);
  return habitat;
}

async function getMemberRow(habitatId, userId) {
  const result = await db.execute({
    sql: 'SELECT * FROM habitat_members WHERE habitat_id = ? AND user_id = ?',
    args: [habitatId, userId],
  });
  return result.rows[0] || null;
}

async function getPendingInvitation(habitatId, userId) {
  const result = await db.execute({
    sql: "SELECT * FROM habitat_invitations WHERE habitat_id = ? AND invitee_user_id = ? AND status = 'pending'",
    args: [habitatId, userId],
  });
  return result.rows[0] || null;
}

// The one access check every habitat route runs. `role` is 'owner', 'member'
// or null; a pending invitation is reported separately so the invitee can be
// offered accept/decline without seeing the habitat itself.
async function getHabitatAccess(userId) {
  const row = await getHabitatRow();
  if (!row) {
    return { exists: false, habitat: null, role: null, isOwner: false, member: null, pendingInvitation: null };
  }
  const habitat = habitatRowToHabitat(row);
  const member = userId ? await getMemberRow(habitat.id, userId) : null;
  const isOwner = Boolean(userId && habitat.ownerUserId === userId);
  const pendingRow = member || !userId ? null : await getPendingInvitation(habitat.id, userId);
  return {
    exists: true,
    habitat,
    role: isOwner ? 'owner' : (member ? (member.role || 'member') : null),
    isOwner,
    member,
    pendingInvitation: pendingRow ? invitationRowToInvitation(pendingRow) : null,
  };
}

function invitationRowToInvitation(row, inviteeUsername) {
  if (!row) return null;
  return {
    id: row.id,
    habitatId: row.habitat_id,
    inviteeUserId: row.invitee_user_id,
    inviteeUsername: inviteeUsername || row.invitee_username || '',
    invitedByUserId: row.invited_by_user_id || null,
    status: row.status || 'pending',
    createdAt: row.created_at || null,
    respondedAt: row.responded_at || null,
  };
}

async function listMembers(habitatId) {
  const result = await db.execute({
    sql: `SELECT m.user_id, m.role, m.joined_at, u.username
            FROM habitat_members m JOIN users u ON u.id = m.user_id
           WHERE m.habitat_id = ?
           ORDER BY CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END, m.joined_at ASC`,
    args: [habitatId],
  });
  return result.rows.map((row) => ({
    userId: row.user_id,
    username: row.username || '',
    role: row.role || 'member',
    joinedAt: row.joined_at || null,
  }));
}

async function listInvitations(habitatId) {
  const result = await db.execute({
    sql: `SELECT i.*, u.username AS invitee_username
            FROM habitat_invitations i JOIN users u ON u.id = i.invitee_user_id
           WHERE i.habitat_id = ?
           ORDER BY i.created_at DESC`,
    args: [habitatId],
  });
  return result.rows.map((row) => invitationRowToInvitation(row, row.invitee_username));
}

async function findUserByUsername(username) {
  const result = await db.execute({
    sql: 'SELECT id, username FROM users WHERE lower(username) = lower(?) LIMIT 1',
    args: [String(username || '').trim()],
  });
  return result.rows[0] || null;
}

async function inviteUser({ habitat, ownerUser, username }) {
  const invitee = await findUserByUsername(username);
  if (!invitee) throw httpError('No Initium user has that username.', 404, 'USER_NOT_FOUND');
  if (invitee.id === habitat.ownerUserId) throw httpError('You already own this habitat.', 400);

  const member = await getMemberRow(habitat.id, invitee.id);
  if (member) throw httpError('That user is already in this habitat.', 409, 'ALREADY_MEMBER');

  const at = nowIso();
  const existingResult = await db.execute({
    sql: 'SELECT * FROM habitat_invitations WHERE habitat_id = ? AND invitee_user_id = ?',
    args: [habitat.id, invitee.id],
  });
  const existing = existingResult.rows[0];
  let invitationId;
  if (existing) {
    if (existing.status === 'pending') {
      throw httpError('That user already has a pending invitation.', 409, 'INVITATION_PENDING');
    }
    invitationId = existing.id;
    await db.execute({
      sql: `UPDATE habitat_invitations
               SET status = 'pending', invited_by_user_id = ?, responded_at = NULL, created_at = ?
             WHERE id = ?`,
      args: [ownerUser.id, at, invitationId],
    });
  } else {
    invitationId = crypto.randomUUID();
    await db.execute({
      sql: `INSERT INTO habitat_invitations
              (id, habitat_id, invitee_user_id, invited_by_user_id, status, created_at)
            VALUES (?, ?, ?, ?, 'pending', ?)`,
      args: [invitationId, habitat.id, invitee.id, ownerUser.id, at],
    });
  }
  await recordEvent(habitat.id, {
    kind: 'invitation_created',
    actorType: 'user',
    actorUserId: ownerUser.id,
    actorLabel: ownerUser.username || '',
    message: `${invitee.username} was invited to the habitat.`,
    details: { inviteeUserId: invitee.id, inviteeUsername: invitee.username, invitationId },
    at,
  });
  return { id: invitationId, inviteeUserId: invitee.id, inviteeUsername: invitee.username, status: 'pending', createdAt: at };
}

async function respondToInvitation({ habitat, user, accept }) {
  const pending = await getPendingInvitation(habitat.id, user.id);
  if (!pending) throw httpError('No pending invitation for this habitat.', 404, 'INVITATION_NOT_FOUND');
  const at = nowIso();
  const status = accept ? 'accepted' : 'declined';
  await db.execute({
    sql: 'UPDATE habitat_invitations SET status = ?, responded_at = ? WHERE id = ?',
    args: [status, at, pending.id],
  });
  if (accept) {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO habitat_members (habitat_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
      args: [habitat.id, user.id, 'member', at],
    });
  }
  await recordEvent(habitat.id, {
    kind: accept ? 'invitation_accepted' : 'invitation_declined',
    actorType: 'user',
    actorUserId: user.id,
    actorLabel: user.username || '',
    message: accept ? `${user.username} joined the habitat.` : `${user.username} declined the invitation.`,
    details: { invitationId: pending.id },
    at,
  });
  return { status, respondedAt: at };
}

async function revokeInvitation({ habitat, ownerUser, invitationId }) {
  const result = await db.execute({
    sql: "SELECT * FROM habitat_invitations WHERE id = ? AND habitat_id = ? AND status = 'pending'",
    args: [invitationId, habitat.id],
  });
  const invitation = result.rows[0];
  if (!invitation) throw httpError('Pending invitation not found.', 404, 'INVITATION_NOT_FOUND');
  const at = nowIso();
  await db.execute({
    sql: "UPDATE habitat_invitations SET status = 'revoked', responded_at = ? WHERE id = ?",
    args: [at, invitationId],
  });
  await recordEvent(habitat.id, {
    kind: 'invitation_revoked',
    actorType: 'user',
    actorUserId: ownerUser.id,
    actorLabel: ownerUser.username || '',
    message: 'An invitation was revoked.',
    details: { inviteeUserId: invitation.invitee_user_id },
    at,
  });
  return { id: invitationId, status: 'revoked' };
}

async function removeMember({ habitat, ownerUser, targetUserId }) {
  if (targetUserId === habitat.ownerUserId) throw httpError('The habitat owner cannot be removed.', 400);
  const member = await getMemberRow(habitat.id, targetUserId);
  if (!member) throw httpError('That user is not in this habitat.', 404, 'MEMBER_NOT_FOUND');
  const target = await db.execute({ sql: 'SELECT username FROM users WHERE id = ?', args: [targetUserId] });
  await db.execute({
    sql: 'DELETE FROM habitat_members WHERE habitat_id = ? AND user_id = ?',
    args: [habitat.id, targetUserId],
  });
  await recordEvent(habitat.id, {
    kind: 'member_removed',
    actorType: 'user',
    actorUserId: ownerUser.id,
    actorLabel: ownerUser.username || '',
    message: `${(target.rows[0] && target.rows[0].username) || 'A user'} was removed from the habitat.`,
    details: { userId: targetUserId },
  });
  return { removedUserId: targetUserId };
}

async function leaveHabitat({ habitat, user }) {
  if (user.id === habitat.ownerUserId) throw httpError('The habitat owner cannot leave their own habitat.', 400);
  const member = await getMemberRow(habitat.id, user.id);
  if (!member) throw httpError('You are not in this habitat.', 404, 'MEMBER_NOT_FOUND');
  await db.execute({
    sql: 'DELETE FROM habitat_members WHERE habitat_id = ? AND user_id = ?',
    args: [habitat.id, user.id],
  });
  await recordEvent(habitat.id, {
    kind: 'member_left',
    actorType: 'user',
    actorUserId: user.id,
    actorLabel: user.username || '',
    message: `${user.username || 'A user'} left the habitat.`,
  });
  return { left: true };
}

// ---- habitat config ---------------------------------------------------------

async function updateHabitatConfig(habitat, patch, actorUser) {
  const next = { ...habitat };
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name || name.length > 80) throw httpError('Habitat name must be 1-80 characters.', 400);
    next.name = name;
  }
  if (patch.maxActiveAgents !== undefined) {
    next.maxActiveAgents = clampInt(patch.maxActiveAgents, 1, 32, habitat.maxActiveAgents);
    if (Number(patch.maxActiveAgents) !== next.maxActiveAgents) {
      throw httpError('maxActiveAgents must be between 1 and 32.', 400);
    }
  }
  if (patch.maxWakesPerHour !== undefined) {
    next.maxWakesPerHour = clampInt(patch.maxWakesPerHour, 1, 60, habitat.maxWakesPerHour);
    if (Number(patch.maxWakesPerHour) !== next.maxWakesPerHour) {
      throw httpError('maxWakesPerHour must be between 1 and 60.', 400);
    }
  }
  if (patch.agentCreateEnabled !== undefined) {
    if (typeof patch.agentCreateEnabled !== 'boolean') {
      throw httpError('agentCreateEnabled must be true or false.', 400);
    }
    next.agentCreateEnabled = patch.agentCreateEnabled;
  }
  if (patch.allowedAgentCapabilities !== undefined) {
    if (!Array.isArray(patch.allowedAgentCapabilities)) {
      throw httpError('Allowed agent capabilities must be a list.', 400);
    }
    next.allowedAgentCapabilities = validateCapabilitiesInput(
      patch.allowedAgentCapabilities,
      'Allowed agent capabilities',
    );
  }
  if (patch.defaultSleepSeconds !== undefined) {
    next.defaultSleepSeconds = clampInt(patch.defaultSleepSeconds, 5, 86400, habitat.defaultSleepSeconds);
    if (Number(patch.defaultSleepSeconds) !== next.defaultSleepSeconds) {
      throw httpError('defaultSleepSeconds must be between 5 and 86400.', 400);
    }
  }
  const at = nowIso();
  await db.execute({
    sql: `UPDATE habitats
             SET name = ?, max_active_agents = ?, max_wakes_per_hour = ?,
                 agent_create_enabled = ?, allowed_agent_capabilities = ?,
                 default_sleep_seconds = ?, updated_at = ?
           WHERE id = ?`,
    args: [
      next.name,
      next.maxActiveAgents,
      next.maxWakesPerHour,
      next.agentCreateEnabled ? 1 : 0,
      JSON.stringify(next.allowedAgentCapabilities),
      next.defaultSleepSeconds,
      at,
      habitat.id,
    ],
  });
  await recordEvent(habitat.id, {
    kind: 'habitat_updated',
    actorType: 'user',
    actorUserId: actorUser ? actorUser.id : null,
    actorLabel: actorUser ? actorUser.username || '' : '',
    message: 'Habitat settings were updated.',
    details: {
      maxActiveAgents: next.maxActiveAgents,
      maxWakesPerHour: next.maxWakesPerHour,
      agentCreateEnabled: next.agentCreateEnabled,
      allowedAgentCapabilities: next.allowedAgentCapabilities,
      defaultSleepSeconds: next.defaultSleepSeconds,
    },
    at,
  });
  return getHabitat(habitat.id);
}

// ---- particles --------------------------------------------------------------

function validateParticleContent(content) {
  if (typeof content !== 'string' || !content.trim()) {
    throw httpError('Particle content is required.', 400);
  }
  const trimmed = content.trim();
  if (trimmed.length > MAX_CONTENT_LENGTH) {
    throw httpError(`Particle content must be ${MAX_CONTENT_LENGTH} characters or fewer.`, 400);
  }
  return trimmed;
}

async function getParticleRow(particleId) {
  const result = await db.execute({
    sql: 'SELECT rowid AS seq, * FROM habitat_particles WHERE id = ?',
    args: [particleId],
  });
  return result.rows[0] || null;
}

async function readAgentIdsForParticles(particleIds) {
  if (!particleIds.length) return new Map();
  const placeholders = particleIds.map(() => '?').join(', ');
  const result = await db.execute({
    sql: `SELECT particle_id, agent_id FROM habitat_particle_reads WHERE particle_id IN (${placeholders})`,
    args: particleIds,
  });
  const map = new Map();
  for (const row of result.rows) {
    if (!map.has(row.particle_id)) map.set(row.particle_id, []);
    map.get(row.particle_id).push(row.agent_id);
  }
  return map;
}

async function particleRowsToParticles(rows) {
  const reads = await readAgentIdsForParticles(rows.map((row) => row.id));
  return rows.map((row) => particleRowToParticle(row, reads.get(row.id) || []));
}

async function getParticleById(particleId) {
  const row = await getParticleRow(particleId);
  if (!row) return null;
  const [particle] = await particleRowsToParticles([row]);
  return particle;
}

function particleVisibleToAgent(row, agent) {
  if (!row || !agent) return false;
  if (row.habitat_id !== (agent.habitatId || agent.habitat_id)) return false;
  if (row.visibility === 'agent') return row.target_agent_id === agent.id;
  return true;
}

async function createParticle(options) {
  const content = validateParticleContent(options.content);
  const visibility = options.visibility === 'agent' ? 'agent' : 'habitat';
  const targetAgentId = visibility === 'agent' ? (options.targetAgentId || null) : null;
  if (visibility === 'agent') {
    if (!targetAgentId) throw httpError('A target agent is required for a private particle.', 400);
    const target = await getAgentRow(targetAgentId);
    if (!target || target.habitat_id !== options.habitatId || target.status === 'archived') {
      throw httpError('Target agent not found.', 404, 'AGENT_NOT_FOUND');
    }
  }
  const at = nowIso(options.at);
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO habitat_particles
            (id, habitat_id, author_type, author_user_id, author_agent_id, author_label,
             source, content, visibility, target_agent_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      options.habitatId,
      options.authorType || 'user',
      options.authorUserId || null,
      options.authorAgentId || null,
      clip(options.authorLabel || '', 120),
      clip(options.source || 'composer', 80),
      content,
      visibility,
      targetAgentId,
      at,
      at,
    ],
  });
  const particle = particleRowToParticle(await getParticleRow(id), []);
  await recordEvent(options.habitatId, {
    kind: particle.visibility === 'agent' ? 'agent_message' : 'particle_created',
    actorType: particle.authorType,
    actorUserId: particle.authorUserId,
    actorAgentId: particle.authorAgentId,
    actorLabel: particle.authorLabel,
    agentId: particle.authorAgentId,
    particleId: particle.id,
    message: particle.visibility === 'agent'
      ? `${particle.authorLabel || 'An agent'} sent a message to another agent.`
      : `${particle.authorLabel || 'Someone'} added a particle.`,
    details: {
      seq: particle.seq,
      visibility: particle.visibility,
      targetAgentId: particle.targetAgentId,
      ...(particle.visibility === 'agent' ? {} : { preview: clip(content, 200) }),
    },
    at: options.at,
  });
  // New accessible input may wake sleeping agents (subject to the hourly cap
  // enforced by the scheduler at claim time).
  await wakeAgentsForParticle(particle, options.at);
  return particle;
}

function escapeLikeTerm(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

async function listParticles(options = {}) {
  const habitatId = options.habitatId;
  const limit = clampInt(options.limit, 1, 200, 100);
  const args = [habitatId];
  let where = 'habitat_id = ?';

  // Members only see habitat-wide particles. The owner also sees agent-to-
  // agent messages; targeted particles are never shown to other members.
  if (options.viewerIsOwner) {
    if (options.visibility === 'habitat' || options.visibility === 'agent') {
      where += ' AND visibility = ?';
      args.push(options.visibility);
    }
  } else {
    where += " AND visibility = 'habitat'";
  }

  if (options.authorType && ['user', 'agent', 'system'].includes(options.authorType)) {
    where += ' AND author_type = ?';
    args.push(options.authorType);
  }
  if (options.targetAgentId) {
    where += ' AND target_agent_id = ?';
    args.push(options.targetAgentId);
  }
  if (typeof options.query === 'string' && options.query.trim()) {
    where += " AND content LIKE ? ESCAPE '\\'";
    args.push(`%${escapeLikeTerm(options.query.trim().slice(0, 200))}%`);
  }

  let rows;
  if (options.afterSeq != null) {
    const afterSeq = clampInt(options.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
    const result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_particles WHERE ${where} AND rowid > ?
             ORDER BY rowid ASC LIMIT ?`,
      args: [...args, afterSeq, limit],
    });
    rows = result.rows;
  } else if (options.beforeSeq != null) {
    const beforeSeq = clampInt(options.beforeSeq, 0, Number.MAX_SAFE_INTEGER, 0);
    const result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_particles WHERE ${where} AND rowid < ?
             ORDER BY rowid DESC LIMIT ?`,
      args: [...args, beforeSeq, limit],
    });
    rows = result.rows.slice().reverse();
  } else {
    const result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_particles WHERE ${where}
             ORDER BY rowid DESC LIMIT ?`,
      args: [...args, limit],
    });
    rows = result.rows.slice().reverse();
  }
  return particleRowsToParticles(rows);
}

async function listParticlesForAgent(agentId, options = {}) {
  const agent = agentRowToAgent(await getAgentRow(agentId));
  if (!agent) return [];
  const limit = clampInt(options.limit, 1, 100, 20);
  let rows;
  if (options.unreadOnly) {
    const result = await db.execute({
      sql: `SELECT p.rowid AS seq, p.*
              FROM habitat_particles p
             WHERE p.habitat_id = ?
               AND (p.visibility = 'habitat' OR p.target_agent_id = ?)
               AND NOT EXISTS (
                 SELECT 1 FROM habitat_particle_reads r
                  WHERE r.particle_id = p.id AND r.agent_id = ?
               )
             ORDER BY p.rowid ASC LIMIT ?`,
      args: [agent.habitatId, agent.id, agent.id, limit],
    });
    rows = result.rows;
  } else {
    const result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_particles
             WHERE habitat_id = ? AND (visibility = 'habitat' OR target_agent_id = ?)
             ORDER BY rowid DESC LIMIT ?`,
      args: [agent.habitatId, agent.id, limit],
    });
    rows = result.rows.slice().reverse();
  }
  return particleRowsToParticles(rows);
}

async function hasNewParticlesSince(agentId, afterSeq) {
  const agent = agentRowToAgent(await getAgentRow(agentId));
  if (!agent) return false;
  const seq = clampInt(afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
  const result = await db.execute({
    sql: `SELECT COUNT(*) AS total
            FROM habitat_particles p
            LEFT JOIN habitat_particle_reads r
                   ON r.particle_id = p.id AND r.agent_id = ?
           WHERE p.habitat_id = ? AND p.rowid > ? AND r.agent_id IS NULL
             AND (p.visibility = 'habitat' OR p.target_agent_id = ?)
             AND (p.author_agent_id IS NULL OR p.author_agent_id != ?)`,
    args: [agent.id, agent.habitatId, seq, agent.id, agent.id],
  });
  return (Number(result.rows[0] && result.rows[0].total) || 0) > 0;
}

async function countUnreadForAgent(agentId) {
  const agent = agentRowToAgent(await getAgentRow(agentId));
  if (!agent) return 0;
  const result = await db.execute({
    sql: `SELECT COUNT(*) AS total
            FROM habitat_particles p
            LEFT JOIN habitat_particle_reads r
                   ON r.particle_id = p.id AND r.agent_id = ?
           WHERE p.habitat_id = ? AND r.agent_id IS NULL
             AND (p.visibility = 'habitat' OR p.target_agent_id = ?)`,
    args: [agent.id, agent.habitatId, agent.id],
  });
  return Number(result.rows[0] && result.rows[0].total) || 0;
}

async function markParticlesRead(agentId, particleIds, actorLabel) {
  const agentRow = await getAgentRow(agentId);
  if (!agentRow) return 0;
  const agent = agentRowToAgent(agentRow);
  const unique = [...new Set((particleIds || []).filter((id) => typeof id === 'string' && id))];
  if (!unique.length) return 0;
  const placeholders = unique.map(() => '?').join(', ');
  const found = await db.execute({
    sql: `SELECT * FROM habitat_particles WHERE habitat_id = ? AND id IN (${placeholders})`,
    args: [agent.habitatId, ...unique],
  });
  const visible = found.rows.filter((row) => particleVisibleToAgent(row, agent));
  if (!visible.length) return 0;
  const at = nowIso();
  const values = visible.map(() => '(?, ?, ?)').join(', ');
  const args = [];
  visible.forEach((row) => args.push(row.id, agent.id, at));
  const inserted = await db.execute({
    sql: `INSERT OR IGNORE INTO habitat_particle_reads (particle_id, agent_id, read_at) VALUES ${values}`,
    args,
  });
  const marked = Number(inserted.rowsAffected) || 0;
  if (marked > 0) {
    await recordEvent(agent.habitatId, {
      kind: 'particle_read',
      actorType: 'agent',
      actorAgentId: agent.id,
      actorLabel: actorLabel || agent.name,
      agentId: agent.id,
      particleId: visible[0].id,
      message: `${agent.name} read ${marked} particle${marked === 1 ? '' : 's'}.`,
      details: { particleIds: visible.map((row) => row.id).slice(0, 20), marked },
      at,
    });
  }
  return marked;
}

async function countPendingParticles(habitatId, viewerIsOwner) {
  const where = viewerIsOwner ? '' : " AND p.visibility = 'habitat'";
  const result = await db.execute({
    sql: `SELECT COUNT(*) AS total
            FROM habitat_particles p
           WHERE p.habitat_id = ?${where}
             AND NOT EXISTS (
               SELECT 1 FROM habitat_particle_reads r WHERE r.particle_id = p.id
             )`,
    args: [habitatId],
  });
  return Number(result.rows[0] && result.rows[0].total) || 0;
}

// ---- outputs ----------------------------------------------------------------

function deriveTitle(content) {
  const firstLine = String(content || '').split('\n').map((line) => line.trim()).find(Boolean) || 'Output';
  const cleaned = firstLine.replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();
  return clip(cleaned.slice(0, 120) || 'Output', 200);
}

async function createOutput(options) {
  if (typeof options.content !== 'string' || !options.content.trim()) {
    throw httpError('Output content is required.', 400);
  }
  const content = options.content.trim();
  if (content.length > MAX_OUTPUT_LENGTH) {
    throw httpError(`Output content must be ${MAX_OUTPUT_LENGTH} characters or fewer.`, 400);
  }
  const at = nowIso(options.at);
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO habitat_outputs
            (id, habitat_id, agent_id, particle_id, author_label, title, content, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      options.habitatId,
      options.agentId || null,
      options.particleId || null,
      clip(options.authorLabel || '', 120),
      clip(options.title || deriveTitle(content), 200),
      content,
      at,
    ],
  });
  const result = await db.execute({
    sql: 'SELECT rowid AS seq, * FROM habitat_outputs WHERE id = ?',
    args: [id],
  });
  const output = outputRowToOutput(result.rows[0]);
  await recordEvent(options.habitatId, {
    kind: 'output_created',
    actorType: options.agentId ? 'agent' : 'user',
    actorAgentId: options.agentId || null,
    actorLabel: options.authorLabel || '',
    agentId: options.agentId || null,
    particleId: options.particleId || null,
    outputId: output.id,
    message: `${options.authorLabel || 'Someone'} produced an output: ${output.title}`,
    details: { title: output.title, seq: output.seq },
    at: options.at,
  });
  return output;
}

async function listOutputs(habitatId, options = {}) {
  const limit = clampInt(options.limit, 1, 200, 50);
  let result;
  if (options.afterSeq != null) {
    result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_outputs
             WHERE habitat_id = ? AND rowid > ? ORDER BY rowid ASC LIMIT ?`,
      args: [habitatId, clampInt(options.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0), limit],
    });
    return result.rows.map(outputRowToOutput);
  }
  if (options.beforeSeq != null) {
    result = await db.execute({
      sql: `SELECT rowid AS seq, * FROM habitat_outputs
             WHERE habitat_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT ?`,
      args: [habitatId, clampInt(options.beforeSeq, 0, Number.MAX_SAFE_INTEGER, 0), limit],
    });
    return result.rows.slice().reverse().map(outputRowToOutput);
  }
  result = await db.execute({
    sql: `SELECT rowid AS seq, * FROM habitat_outputs
           WHERE habitat_id = ? ORDER BY rowid DESC LIMIT ?`,
    args: [habitatId, limit],
  });
  return result.rows.slice().reverse().map(outputRowToOutput);
}

// ---- agents -----------------------------------------------------------------

async function listAgents(habitatId, options = {}) {
  const where = options.includeArchived
    ? 'a.habitat_id = ?'
    : "a.habitat_id = ? AND a.status != 'archived'";
  // One query carries the unread count for every agent. The old per-agent
  // COUNT (plus a redundant getAgentRow) made state loads O(agents × particles).
  const result = await db.execute({
    sql: `SELECT a.*, (
             SELECT COUNT(*)
               FROM habitat_particles p
              WHERE p.habitat_id = a.habitat_id
                AND (p.visibility = 'habitat' OR p.target_agent_id = a.id)
                AND NOT EXISTS (
                  SELECT 1 FROM habitat_particle_reads r
                   WHERE r.particle_id = p.id AND r.agent_id = a.id
                )
           ) AS unread_count
           FROM habitat_agents a
          WHERE ${where}
          ORDER BY a.created_at ASC, a.rowid ASC`,
    args: [habitatId],
  });
  return result.rows.map((row) => {
    const agent = agentRowToAgent(row);
    agent.unreadCount = Number(row.unread_count) || 0;
    return agent;
  });
}

async function getAgent(agentId) {
  const row = await getAgentRow(agentId);
  return row ? agentRowToAgent(row) : null;
}

async function updateAgentRow(agentId, fields) {
  const current = await getAgentRow(agentId);
  if (!current) return null;
  const at = nowIso(fields.at);
  const next = {
    name: fields.name !== undefined ? fields.name : current.name,
    identity: fields.identity !== undefined ? clip(fields.identity || '', MAX_IDENTITY_LENGTH) : current.identity,
    memory: fields.memory !== undefined ? clip(fields.memory || '', MAX_MEMORY_LENGTH) : current.memory,
    capabilities: fields.capabilities !== undefined ? fields.capabilities : parseCapabilities(current.capabilities),
    config: fields.config !== undefined ? fields.config : parseJson(current.config, {}),
    shape: fields.shape !== undefined ? fields.shape : current.shape,
    color: fields.color !== undefined ? normalizeAgentColor(fields.color, current.color) : current.color,
    positionX: fields.position && fields.position.x !== undefined
      ? clampInt(fields.position.x, 0, 100, current.position_x)
      : current.position_x,
    positionY: fields.position && fields.position.y !== undefined
      ? clampInt(fields.position.y, 0, 100, current.position_y)
      : current.position_y,
    status: fields.status !== undefined ? fields.status : current.status,
    currentActivity: fields.currentActivity !== undefined ? clip(fields.currentActivity || '', 300) : current.current_activity,
    lastError: fields.lastError !== undefined ? clip(fields.lastError || '', 500) : current.last_error,
    retryCount: fields.retryCount !== undefined ? clampInt(fields.retryCount, 0, 1000000, 0) : current.retry_count,
    nextWakeAt: fields.nextWakeAt !== undefined ? fields.nextWakeAt : current.next_wake_at,
  };
  let model = null;
  if (fields.modelInput || fields.model) {
    model = normalizeAgentModel(fields.modelInput || fields.model);
  }
  await db.execute({
    sql: `UPDATE habitat_agents
             SET name = ?, identity = ?, memory = ?,
                 model_transport = ?, model_provider = ?, model = ?,
                 capabilities = ?, config = ?, status = ?, shape = ?, color = ?,
                 position_x = ?, position_y = ?, current_activity = ?, last_error = ?,
                 retry_count = ?, next_wake_at = ?, updated_at = ?
           WHERE id = ?`,
    args: [
      next.name,
      next.identity,
      next.memory,
      model ? model.transport : current.model_transport,
      model ? model.provider : current.model_provider,
      model ? model.model : current.model,
      JSON.stringify(next.capabilities),
      JSON.stringify(next.config || {}),
      next.status,
      AGENT_SHAPES.includes(next.shape) ? next.shape : 'circle',
      next.color,
      next.positionX,
      next.positionY,
      next.currentActivity,
      next.lastError,
      next.retryCount,
      next.nextWakeAt || null,
      at,
      agentId,
    ],
  });
  return getAgent(agentId);
}

async function configureAgent(agentId, patch, actor) {
  const current = await getAgent(agentId);
  if (!current) throw httpError('Agent not found.', 404, 'AGENT_NOT_FOUND');
  if (current.status === 'archived') throw httpError('An archived agent cannot be configured.', 409, 'AGENT_ARCHIVED');
  const fields = { at: patch.at };
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name || name.length > MAX_NAME_LENGTH) throw httpError(`Agent name must be 1-${MAX_NAME_LENGTH} characters.`, 400);
    fields.name = name;
  }
  if (patch.identity !== undefined) fields.identity = patch.identity;
  if (patch.memory !== undefined) fields.memory = patch.memory;
  if (patch.capabilities !== undefined) {
    fields.capabilities = validateCapabilitiesInput(patch.capabilities, 'Capabilities');
  }
  if (patch.modelInput || patch.model || patch.modelChoice) {
    fields.modelInput = patch.modelInput || patch.model || patch.modelChoice;
  }
  if (patch.shape !== undefined) {
    if (!AGENT_SHAPES.includes(patch.shape)) throw httpError(`Unknown agent shape: ${patch.shape}.`, 400);
    fields.shape = patch.shape;
  }
  if (patch.color !== undefined) fields.color = patch.color;
  if (patch.position !== undefined) fields.position = patch.position;
  if (patch.config !== undefined) {
    if (!patch.config || typeof patch.config !== 'object' || Array.isArray(patch.config)) {
      throw httpError('Agent config must be an object.', 400);
    }
    fields.config = patch.config;
  }
  const updated = await updateAgentRow(agentId, fields);
  await recordEvent(current.habitatId, {
    kind: 'agent_updated',
    actorType: actor && actor.actorType ? actor.actorType : 'user',
    actorUserId: actor && actor.userId ? actor.userId : null,
    actorAgentId: actor && actor.agentId ? actor.agentId : null,
    actorLabel: actor && actor.label ? actor.label : '',
    agentId,
    message: `${updated.name} was configured.`,
    details: {
      model: updated.model,
      capabilities: updated.capabilities,
      shape: updated.shape,
      position: updated.position,
    },
    at: patch.at,
  });
  return updated;
}

async function appendAgentMemory(agentId, note, at) {
  const current = await getAgent(agentId);
  if (!current) return null;
  const line = `[${nowIso(at).slice(0, 19).replace('T', ' ')}] ${clip(note, 500)}`;
  const combined = `${current.memory ? `${current.memory}\n` : ''}${line}`;
  // Keep the most recent notes when the memory is full.
  const trimmed = combined.length > MAX_MEMORY_LENGTH
    ? combined.slice(combined.length - MAX_MEMORY_LENGTH)
    : combined;
  return updateAgentRow(agentId, { memory: trimmed, at });
}

// ---- wakes ------------------------------------------------------------------

async function getPendingWakeRow(agentId) {
  const result = await db.execute({
    sql: "SELECT * FROM habitat_wakes WHERE agent_id = ? AND state = 'pending' ORDER BY scheduled_at ASC LIMIT 1",
    args: [agentId],
  });
  return result.rows[0] || null;
}

async function syncSleepingAgentNextWake(agentId, when, at) {
  await db.execute({
    sql: `UPDATE habitat_agents
             SET next_wake_at = ?, updated_at = ?
           WHERE id = ? AND status = 'sleeping'
             AND (next_wake_at IS NULL OR next_wake_at > ?)`,
    args: [when, at, agentId, when],
  });
}

async function createOrBringForwardWake({ habitatId, agentId, reason, scheduledAt, at }) {
  const when = nowIso(scheduledAt || at);
  const stamp = nowIso(at);
  const pending = await getPendingWakeRow(agentId);
  if (pending) {
    if (when < pending.scheduled_at) {
      await db.execute({
        sql: "UPDATE habitat_wakes SET scheduled_at = ?, reason = ?, updated_at = ? WHERE id = ? AND state = 'pending'",
        args: [when, reason || pending.reason, stamp, pending.id],
      });
      await syncSleepingAgentNextWake(agentId, when, stamp);
      const updated = await db.execute({ sql: 'SELECT * FROM habitat_wakes WHERE id = ?', args: [pending.id] });
      return wakeRowToWake(updated.rows[0]);
    }
    return wakeRowToWake(pending);
  }
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO habitat_wakes
            (id, habitat_id, agent_id, reason, scheduled_at, state, attempts, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    args: [id, habitatId, agentId, reason || 'scheduled', when, stamp, stamp],
  });
  await syncSleepingAgentNextWake(agentId, when, stamp);
  const result = await db.execute({ sql: 'SELECT * FROM habitat_wakes WHERE id = ?', args: [id] });
  return wakeRowToWake(result.rows[0]);
}

async function wakeAgentsForParticle(particle, at) {
  const agentsResult = await db.execute({
    sql: "SELECT * FROM habitat_agents WHERE habitat_id = ? AND status = 'sleeping'",
    args: [particle.habitatId || particle.habitat_id],
  });
  const habitatId = particle.habitatId || particle.habitat_id;
  for (const row of agentsResult.rows) {
    const agent = agentRowToAgent(row);
    const visible = particle.visibility === 'agent'
      ? particle.targetAgentId === agent.id
      : !(particle.authorType === 'agent' && particle.authorAgentId === agent.id);
    if (!visible) continue;
    await createOrBringForwardWake({
      habitatId,
      agentId: agent.id,
      reason: 'new_input',
      scheduledAt: at || new Date(),
      at,
    });
  }
}

async function cancelAgentWakes(agentId, at) {
  const stamp = nowIso(at);
  await db.execute({
    sql: `UPDATE habitat_wakes
             SET state = 'cancelled', lease_owner = NULL, lease_expires_at = NULL,
                 completed_at = ?, updated_at = ?
           WHERE agent_id = ? AND state IN ('pending', 'leased')`,
    args: [stamp, stamp, agentId],
  });
}

async function listWakes(habitatId, limit = 20) {
  const result = await db.execute({
    sql: `SELECT * FROM habitat_wakes WHERE habitat_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    args: [habitatId, clampInt(limit, 1, 100, 20)],
  });
  return result.rows.map(wakeRowToWake);
}

async function startAgent(agentId, actor, at) {
  const agent = await getAgent(agentId);
  if (!agent) throw httpError('Agent not found.', 404, 'AGENT_NOT_FOUND');
  if (agent.status === 'archived') throw httpError('An archived agent cannot be started.', 409, 'AGENT_ARCHIVED');
  if (agent.status === 'running') {
    throw httpError('Agent is already running.', 409, 'AGENT_RUNNING');
  }
  // Active-agent bound: running + sleeping (+ failed, which still holds its
  // slot until retried or stopped) may not exceed the habitat limit. The
  // create-time bound keeps the total within the limit too.
  const activeResult = await db.execute({
    sql: "SELECT COUNT(*) AS total FROM habitat_agents WHERE habitat_id = ? AND status IN ('running', 'sleeping', 'failed')",
    args: [agent.habitatId],
  });
  const active = Number(activeResult.rows[0] && activeResult.rows[0].total) || 0;
  const habitat = await getHabitat(agent.habitatId);
  if (agent.status === 'stopped' && active >= habitat.maxActiveAgents) {
    throw httpError(`This habitat already has ${habitat.maxActiveAgents} active agents.`, 409, 'AGENT_LIMIT');
  }
  const stamp = nowIso(at);
  const updated = await updateAgentRow(agentId, {
    status: 'sleeping',
    currentActivity: 'Waiting to wake',
    lastError: '',
    nextWakeAt: stamp,
    at,
  });
  await createOrBringForwardWake({
    habitatId: agent.habitatId,
    agentId,
    reason: 'manual_start',
    scheduledAt: stamp,
    at,
  });
  await recordEvent(agent.habitatId, {
    kind: 'agent_started',
    actorType: 'user',
    actorUserId: actor ? actor.id : null,
    actorLabel: actor ? actor.username || '' : '',
    agentId,
    message: `${updated.name} was started.`,
    at,
  });
  return updated;
}

async function stopAgent(agentId, actor, at) {
  const agent = await getAgent(agentId);
  if (!agent) throw httpError('Agent not found.', 404, 'AGENT_NOT_FOUND');
  if (agent.status === 'archived') throw httpError('An archived agent cannot be stopped.', 409, 'AGENT_ARCHIVED');
  await cancelAgentWakes(agentId, at);
  const updated = await updateAgentRow(agentId, {
    status: 'stopped',
    currentActivity: '',
    lastError: '',
    nextWakeAt: null,
    at,
  });
  // A wake mid-cycle keeps its lease row until the cycle notices the stop;
  // clearing the agent lease here makes that notice immediate on completion.
  await db.execute({
    sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
    args: [agentId],
  });
  await db.execute({
    sql: "UPDATE habitat_wakes SET state = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, completed_at = ?, updated_at = ? WHERE agent_id = ? AND state = 'leased'",
    args: [nowIso(at), nowIso(at), agentId],
  });
  await recordEvent(agent.habitatId, {
    kind: 'agent_stopped',
    actorType: 'user',
    actorUserId: actor ? actor.id : null,
    actorLabel: actor ? actor.username || '' : '',
    agentId,
    message: `${updated.name} was stopped.`,
    at,
  });
  return updated;
}

async function archiveAgent(agentId, actor, at) {
  const agent = await getAgent(agentId);
  if (!agent) throw httpError('Agent not found.', 404, 'AGENT_NOT_FOUND');
  await cancelAgentWakes(agentId, at);
  const updated = await updateAgentRow(agentId, {
    status: 'archived',
    currentActivity: '',
    nextWakeAt: null,
    at,
  });
  await db.execute({
    sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
    args: [agentId],
  });
  await recordEvent(agent.habitatId, {
    kind: 'agent_archived',
    actorType: 'user',
    actorUserId: actor ? actor.id : null,
    actorLabel: actor ? actor.username || '' : '',
    agentId,
    message: `${updated.name} was archived. Its particles and outputs remain.`,
    at,
  });
  return updated;
}

async function retryAgent(agentId, actor, at) {
  const agent = await getAgent(agentId);
  if (!agent) throw httpError('Agent not found.', 404, 'AGENT_NOT_FOUND');
  if (agent.status === 'archived') throw httpError('An archived agent cannot be retried.', 409, 'AGENT_ARCHIVED');
  if (agent.status === 'stopped') throw httpError('Start the agent before retrying it.', 409, 'AGENT_STOPPED');
  const stamp = nowIso(at);
  await db.execute({
    sql: "UPDATE habitat_wakes SET state = 'cancelled', completed_at = ?, updated_at = ? WHERE agent_id = ? AND state = 'pending'",
    args: [stamp, stamp, agentId],
  });
  const updated = await updateAgentRow(agentId, {
    status: 'sleeping',
    currentActivity: 'Waiting to retry',
    lastError: '',
    retryCount: clampInt(agent.retryCount, 0, 1000000, 0) + 1,
    nextWakeAt: stamp,
    at,
  });
  await createOrBringForwardWake({
    habitatId: agent.habitatId,
    agentId,
    reason: 'operator_retry',
    scheduledAt: stamp,
    at,
  });
  await recordEvent(agent.habitatId, {
    kind: 'wake_retry_scheduled',
    actorType: 'user',
    actorUserId: actor ? actor.id : null,
    actorLabel: actor ? actor.username || '' : '',
    agentId,
    message: `${updated.name} will retry on the operator's request.`,
    at,
  });
  return updated;
}

// ---- state assembly ---------------------------------------------------------

async function getHabitatState(access, options = {}) {
  const habitat = access.habitat;
  const isOwner = access.isOwner;
  const [members, invitations, agents, particles, outputs, events, wakes, pendingCount] = await Promise.all([
    listMembers(habitat.id),
    isOwner ? listInvitations(habitat.id) : Promise.resolve([]),
    listAgents(habitat.id),
    listParticles({
      habitatId: habitat.id,
      viewerIsOwner: isOwner,
      limit: clampInt(options.particleLimit, 1, 200, 100),
    }),
    listOutputs(habitat.id, { limit: clampInt(options.outputLimit, 1, 200, 50) }),
    latestEvents(habitat.id, clampInt(options.eventLimit, 1, 200, 100), { viewerIsOwner: isOwner }),
    listWakes(habitat.id, 20),
    countPendingParticles(habitat.id, isOwner),
  ]);
  return {
    habitat,
    role: access.role,
    isOwner,
    members,
    invitations,
    agents,
    particles,
    outputs,
    events,
    wakes,
    pendingParticleCount: pendingCount,
    cursors: {
      events: events.length ? events[events.length - 1].seq : 0,
      particles: particles.length ? particles[particles.length - 1].seq : 0,
      outputs: outputs.length ? outputs[outputs.length - 1].seq : 0,
    },
  };
}

// ---- account cleanup --------------------------------------------------------

async function deleteHabitatDataForUser(userId) {
  const habitatRow = await getHabitatRow();
  if (habitatRow && habitatRow.owner_user_id === userId) {
    const habitatId = habitatRow.id;
    await db.execute({ sql: 'DELETE FROM habitat_wakes WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({ sql: 'DELETE FROM habitat_events WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({
      sql: 'DELETE FROM habitat_particle_reads WHERE particle_id IN (SELECT id FROM habitat_particles WHERE habitat_id = ?)',
      args: [habitatId],
    });
    await db.execute({ sql: 'DELETE FROM habitat_outputs WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({ sql: 'DELETE FROM habitat_particles WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({ sql: 'DELETE FROM habitat_agents WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({ sql: 'DELETE FROM habitat_invitations WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({ sql: 'DELETE FROM habitat_members WHERE habitat_id = ?', args: [habitatId] });
    await db.execute({ sql: 'DELETE FROM habitats WHERE id = ?', args: [habitatId] });
    return;
  }
  await db.execute({ sql: 'DELETE FROM habitat_members WHERE user_id = ?', args: [userId] });
  await db.execute({ sql: 'DELETE FROM habitat_invitations WHERE invitee_user_id = ?', args: [userId] });
  await db.execute({ sql: 'UPDATE habitat_particles SET author_user_id = NULL WHERE author_user_id = ?', args: [userId] });
  await db.execute({ sql: 'UPDATE habitat_events SET actor_user_id = NULL WHERE actor_user_id = ?', args: [userId] });
  await db.execute({ sql: 'UPDATE habitat_agents SET created_by_user_id = NULL WHERE created_by_user_id = ?', args: [userId] });
}

// ---- agent tools ------------------------------------------------------------

// Tool definitions the scheduler offers a model. Only tools whose capability
// the agent holds are included; the service re-validates on every execution
// regardless, so a model cannot talk its way into a tool it was not offered.
function buildAgentTools(capabilities) {
  const held = new Set(capabilities || []);
  const tools = [];
  const add = (capability, definition) => {
    if (!capability || held.has(capability)) tools.push(definition);
  };
  add('particle_read', {
    type: 'function',
    function: {
      name: 'read_particles',
      description: 'Read particles in the habitat (optionally only unread ones) and mark them read for you.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: 'Maximum particles to return (1-50).' },
          unreadOnly: { type: 'boolean', description: 'Only particles you have not read yet.' },
          markRead: { type: 'boolean', description: 'Mark returned particles read for you (default true).' },
        },
        required: [],
      },
    },
  });
  add('particle_write', {
    type: 'function',
    function: {
      name: 'write_particle',
      description: 'Add a particle to the shared habitat that every agent can see.',
      parameters: {
        type: 'object',
        properties: { content: { type: 'string', description: 'The particle text.' } },
        required: ['content'],
      },
    },
  });
  add('output_write', {
    type: 'function',
    function: {
      name: 'write_output',
      description: 'Publish an output (a finished piece of work) to the habitat outputs panel.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short output title.' },
          content: { type: 'string', description: 'The output text.' },
        },
        required: ['content'],
      },
    },
  });
  add('agent_communicate', {
    type: 'function',
    function: {
      name: 'send_agent_message',
      description: 'Send a particle visible only to one other agent.',
      parameters: {
        type: 'object',
        properties: {
          targetAgentId: { type: 'string', description: 'The receiving agent id.' },
          content: { type: 'string', description: 'The message text.' },
        },
        required: ['targetAgentId', 'content'],
      },
    },
  });
  add('agent_create', {
    type: 'function',
    function: {
      name: 'create_agent',
      description: 'Create a new agent in this habitat. It starts stopped; the operator starts it. Capabilities must stay within the habitat boundaries. No shell or external tools can be granted.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          identity: { type: 'string', description: 'Who the new agent is and how it should behave.' },
          modelChoice: { type: 'string', description: 'A supported model choice id, e.g. responses:muse-ember-1.1-free.' },
          capabilities: {
            type: 'array',
            items: { type: 'string' },
            description: 'Subset of particle_read, particle_write, output_write, agent_communicate, agent_create.',
          },
        },
        required: ['name'],
      },
    },
  });
  add('memory_write', {
    type: 'function',
    function: {
      name: 'remember',
      description: 'Replace your private memory with updated notes for your future cycles.',
      parameters: {
        type: 'object',
        properties: { memory: { type: 'string' } },
        required: ['memory'],
      },
    },
  });
  tools.push({
    type: 'function',
    function: {
      name: 'move',
      description: 'Move yourself within the Gray Box (x and y are percentages, 0-100).',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
        },
        required: ['x', 'y'],
      },
    },
  });
  tools.push({
    type: 'function',
    function: {
      name: 'sleep',
      description: 'Finish this wake cycle. Sleep for the given number of seconds (you may be woken earlier by new input), or omit it to use the habitat default.',
      parameters: {
        type: 'object',
        properties: {
          sleepSeconds: { type: 'integer', description: 'Seconds to sleep before your next scheduled wake.' },
          summary: { type: 'string', description: 'One-line summary of what you did this cycle.' },
        },
        required: [],
      },
    },
  });
  return tools;
}

function toolError(context, agent, toolName, message, details) {
  return recordEvent(context.habitatId, {
    kind: 'tool_failed',
    actorType: 'agent',
    actorAgentId: agent.id,
    actorLabel: agent.name,
    agentId: agent.id,
    message: `${agent.name}'s ${toolName} call failed: ${clip(message, 200)}`,
    details: { tool: toolName, error: clip(message, 300), ...(details || {}) },
  }).then(() => ({ error: message }));
}

async function requireCapability(context, agent, capability, toolName) {
  if (agent.capabilities.includes(capability)) return true;
  await toolError(context, agent, toolName, `This agent does not have the ${capability} capability.`);
  return false;
}

// Executes one agent tool call with fresh capability/limit validation. Tool
// failures are returned as {error} results (so the model can correct itself)
// and recorded as events; they never throw into the cycle.
async function executeAgentTool(agentId, toolName, rawArgs, context) {
  const habitat = await getHabitat(context.habitatId);
  const agent = await getAgent(agentId);
  if (!habitat || !agent) return { error: 'Agent or habitat not found.' };
  if (agent.status === 'archived' || agent.status === 'stopped') {
    return { error: 'This agent is not active.' };
  }
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  try {
    switch (toolName) {
      case 'read_particles': {
        if (!(await requireCapability(context, agent, 'particle_read', toolName))) {
          return { error: `This agent does not have the particle_read capability.` };
        }
        const limit = clampInt(args.limit, 1, 50, 20);
        const particles = args.unreadOnly
          ? await listParticlesForAgent(agent.id, { limit, unreadOnly: true })
          : await listParticlesForAgent(agent.id, { limit });
        const marked = args.markRead === false
          ? 0
          : await markParticlesRead(agent.id, particles.map((particle) => particle.id), agent.name);
        return {
          particles: particles.map((particle) => ({
            id: particle.id,
            seq: particle.seq,
            author: particle.authorLabel || particle.authorType,
            createdAt: particle.createdAt,
            content: clip(particle.content, 4000),
          })),
          markedRead: marked,
        };
      }
      case 'write_particle': {
        if (!agent.capabilities.includes('particle_write')) {
          await toolError(context, agent, toolName, 'This agent does not have the particle_write capability.');
          return { error: 'This agent does not have the particle_write capability.' };
        }
        const particle = await createParticle({
          habitatId: habitat.id,
          authorType: 'agent',
          authorAgentId: agent.id,
          authorLabel: agent.name,
          source: 'agent-particle',
          content: args.content,
        });
        return { particleId: particle.id, seq: particle.seq };
      }
      case 'send_agent_message': {
        if (!agent.capabilities.includes('agent_communicate')) {
          await toolError(context, agent, toolName, 'This agent does not have the agent_communicate capability.');
          return { error: 'This agent does not have the agent_communicate capability.' };
        }
        if (args.targetAgentId === agent.id) {
          await toolError(context, agent, toolName, 'An agent cannot message itself; use write_particle instead.');
          return { error: 'An agent cannot message itself; use write_particle instead.' };
        }
        const particle = await createParticle({
          habitatId: habitat.id,
          authorType: 'agent',
          authorAgentId: agent.id,
          authorLabel: agent.name,
          source: 'agent-message',
          content: args.content,
          visibility: 'agent',
          targetAgentId: args.targetAgentId,
        });
        return { particleId: particle.id, seq: particle.seq, targetAgentId: args.targetAgentId };
      }
      case 'write_output': {
        if (!agent.capabilities.includes('output_write')) {
          await toolError(context, agent, toolName, 'This agent does not have the output_write capability.');
          return { error: 'This agent does not have the output_write capability.' };
        }
        const output = await createOutput({
          habitatId: habitat.id,
          agentId: agent.id,
          authorLabel: agent.name,
          title: typeof args.title === 'string' ? args.title : '',
          content: args.content,
        });
        return { outputId: output.id, seq: output.seq, title: output.title };
      }
      case 'create_agent': {
        if (!agent.capabilities.includes('agent_create')) {
          await toolError(context, agent, toolName, 'This agent does not have the agent_create capability.');
          return { error: 'This agent does not have the agent_create capability.' };
        }
        if (!habitat.agentCreateEnabled) {
          await toolError(context, agent, toolName, 'The habitat owner has disabled agent creation by agents.');
          return { error: 'Agent creation by agents is disabled in this habitat.' };
        }
        const requested = args.capabilities == null
          ? DEFAULT_CAPABILITIES.filter((cap) => (
            agent.capabilities.includes(cap) && habitat.allowedAgentCapabilities.includes(cap)
          ))
          : validateCapabilitiesInput(args.capabilities, 'Capabilities');
        const outsideHabitat = requested.filter((cap) => !habitat.allowedAgentCapabilities.includes(cap));
        if (outsideHabitat.length) {
          const message = `Requested capabilities are outside the owner-approved habitat boundaries: ${outsideHabitat.join(', ')}.`;
          await toolError(context, agent, toolName, message);
          return { error: message };
        }
        const outsideCreator = requested.filter((cap) => !agent.capabilities.includes(cap));
        if (outsideCreator.length) {
          const message = `An agent cannot grant capabilities it does not hold: ${outsideCreator.join(', ')}.`;
          await toolError(context, agent, toolName, message);
          return { error: message };
        }
        let created;
        try {
          created = await createAgentRecord({
            habitat,
            name: args.name,
            identity: typeof args.identity === 'string' ? args.identity : '',
            modelInput: args.modelChoice || args.model || undefined,
            capabilities: requested,
            createdByAgentId: agent.id,
            actorLabel: agent.name,
          });
        } catch (error) {
          const message = error && error.message ? error.message : 'The agent could not be created.';
          await toolError(context, agent, toolName, message);
          return { error: message };
        }
        return {
          agentId: created.id,
          name: created.name,
          status: created.status,
          note: 'The new agent starts stopped; the habitat operator starts it.',
        };
      }
      case 'remember': {
        if (!agent.capabilities.includes('memory_write')) {
          await toolError(context, agent, toolName, 'This agent does not have the memory_write capability.');
          return { error: 'This agent does not have the memory_write capability.' };
        }
        if (typeof args.memory !== 'string') {
          await toolError(context, agent, toolName, 'remember needs a memory string.');
          return { error: 'remember needs a memory string.' };
        }
        await updateAgentRow(agent.id, { memory: args.memory });
        await recordEvent(habitat.id, {
          kind: 'agent_memory_updated',
          actorType: 'agent',
          actorAgentId: agent.id,
          actorLabel: agent.name,
          agentId: agent.id,
          message: `${agent.name} updated its memory.`,
        });
        return { remembered: true };
      }
      case 'move': {
        const x = Number(args.x);
        const y = Number(args.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          await toolError(context, agent, toolName, 'move needs numeric x and y positions.');
          return { error: 'move needs numeric x and y positions.' };
        }
        const position = { x: clampInt(x, 0, 100, agent.position.x), y: clampInt(y, 0, 100, agent.position.y) };
        await updateAgentRow(agent.id, { position });
        await recordEvent(habitat.id, {
          kind: 'agent_moved',
          actorType: 'agent',
          actorAgentId: agent.id,
          actorLabel: agent.name,
          agentId: agent.id,
          message: `${agent.name} moved within the Gray Box.`,
          details: { position },
        });
        return { position };
      }
      case 'sleep': {
        const requested = args.sleepSeconds == null ? habitat.defaultSleepSeconds : Number(args.sleepSeconds);
        const sleepSeconds = clampInt(requested, 1, 7 * 86400, habitat.defaultSleepSeconds);
        return {
          sleepSeconds,
          summary: typeof args.summary === 'string' ? clip(args.summary, 300) : '',
          finishCycle: true,
        };
      }
      default: {
        await toolError(context, agent, toolName, `Unknown tool: ${toolName}.`);
        return { error: `Unknown tool: ${toolName}.` };
      }
    }
  } catch (error) {
    const message = error && error.message ? error.message : 'The tool could not run.';
    await toolError(context, agent, toolName, message);
    return { error: message };
  }
}

module.exports = {
  AGENT_SHAPES,
  AGENT_STATUSES,
  CAPABILITIES,
  DEFAULT_CAPABILITIES,
  MAX_CONTENT_LENGTH,
  MAX_OUTPUT_LENGTH,
  appendAgentMemory,
  archiveAgent,
  buildAgentTools,
  cancelAgentWakes,
  countPendingParticles,
  countUnreadForAgent,
  createOrBringForwardWake,
  createOutput,
  createParticle,
  deleteHabitatDataForUser,
  deriveTitle,
  ensureHabitatForUser,
  executeAgentTool,
  findUserByUsername,
  getAgent,
  getAgentRow,
  getHabitat,
  getHabitatAccess,
  getHabitatRow,
  getHabitatState,
  getParticleById,
  getParticleRow,
  getPendingInvitation,
  habitatRowToHabitat,
  hasNewParticlesSince,
  httpError,
  inviteUser,
  leaveHabitat,
  listAgents,
  listEvents,
  latestEvents,
  listInvitations,
  listMembers,
  listOutputs,
  listParticles,
  listParticlesForAgent,
  listWakes,
  markParticlesRead,
  nowIso,
  recordEvent,
  removeMember,
  respondToInvitation,
  retryAgent,
  revokeInvitation,
  sanitizeEventForViewer,
  startAgent,
  stopAgent,
  updateAgentRow,
  updateHabitatConfig,
  validateCapabilitiesInput,
  validateParticleContent,
  wakeAgentsForParticle,
  // exported for the scheduler/tests
  agentRowToAgent,
  wakeRowToWake,
  createAgentRecord,
  configureAgent,
  particleVisibleToAgent,
};
