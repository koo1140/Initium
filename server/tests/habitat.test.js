const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-habitat-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
// No real model calls in the API tests: the scheduler notices the missing
// configuration and records a failed wake instead of touching the network.
process.env.OPENCODE_API_KEY = '';
process.env.HABITAT_RESPONSES_API_KEY = '';
process.env.OPENROUTER_API_KEY = '';

const db = require('../db/client');
const migrate = require('../db/migrate');
const createApp = require('../app');
const habitatService = require('../services/habitatService');

const OWNER = { id: 'habitat-owner', username: 'habitat-owner', session: 'habitat-owner-session' };
const MEMBER = { id: 'habitat-member', username: 'habitat-member', session: 'habitat-member-session' };
const DECLINER = { id: 'habitat-decliner', username: 'habitat-decliner', session: 'habitat-decliner-session' };
const OUTSIDER = { id: 'habitat-outsider', username: 'habitat-outsider', session: 'habitat-outsider-session' };
const USERS = [OWNER, MEMBER, DECLINER, OUTSIDER];

let habitatId = null;
let defaultAgentId = null;
let createdAgentId = null;
let memberParticleId = null;

async function withServer(run) {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function headers(user) {
  return { Cookie: `initium-session=${user.session}`, 'Content-Type': 'application/json' };
}

async function request(base, user, method, route, body) {
  return fetch(base + route, {
    method,
    headers: headers(user),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test.before(async () => {
  await migrate();
  for (const user of USERS) {
    await db.execute({
      sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
      args: [user.id, user.username, 'x'],
    });
    await db.execute({
      sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
      args: [user.session, user.id, new Date(Date.now() + 3600000).toISOString()],
    });
  }
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('the first operator founds one habitat with exactly one default agent', async () => {
  await withServer(async (base) => {
    const created = await request(base, OWNER, 'GET', '/api/habitat/state');
    assert.equal(created.status, 200);
    const body = await created.json();
    habitatId = body.habitat.id;
    assert.equal(body.role, 'owner');
    assert.equal(body.isOwner, true);
    assert.equal(body.habitat.maxActiveAgents, 8);
    assert.equal(body.habitat.maxWakesPerHour, 10);
    assert.equal(body.agents.length, 1);
    defaultAgentId = body.agents[0].id;
    assert.equal(body.agents[0].model.model, 'muse-ember-1.1-free');
    assert.equal(body.agents[0].model.transport, 'responses');
    assert.deepEqual(body.agents[0].capabilities, [
      'particle_read', 'particle_write', 'output_write', 'agent_communicate', 'agent_create',
    ]);
    assert.equal(body.agents[0].status, 'stopped');
    assert.deepEqual(body.members.map((member) => member.username), ['habitat-owner']);
    assert.ok(body.models.some((model) => model.id === 'responses:muse-ember-1.1-free'));
    assert.equal(JSON.stringify(body).includes('Bearer'), false);

    // A second visit never creates another habitat or agent.
    const again = await (await request(base, OWNER, 'GET', '/api/habitat/state')).json();
    assert.equal(again.habitat.id, habitatId);
    assert.equal(again.agents.length, 1);
  });
});

test('non-members cannot see or write the habitat', async () => {
  await withServer(async (base) => {
    const state = await request(base, OUTSIDER, 'GET', '/api/habitat/state');
    assert.equal(state.status, 403);
    assert.equal((await state.json()).code, 'NOT_MEMBER');

    const particle = await request(base, OUTSIDER, 'POST', '/api/habitat/particles', { content: 'intrusion' });
    assert.equal(particle.status, 403);

    const events = await request(base, OUTSIDER, 'GET', '/api/habitat/events?after=0');
    assert.equal(events.status, 403);
  });
});

test('invitations are explicit: pending invitees cannot use the habitat until they accept', async () => {
  await withServer(async (base) => {
    const missingUser = await request(base, OWNER, 'POST', '/api/habitat/invitations', { username: 'no-such-user' });
    assert.equal(missingUser.status, 404);

    const invited = await request(base, OWNER, 'POST', '/api/habitat/invitations', { username: MEMBER.username });
    assert.equal(invited.status, 201);
    assert.equal((await invited.json()).invitation.status, 'pending');

    // The invitee's state is only the invitation — no agents or particles leak.
    const pendingState = await request(base, MEMBER, 'GET', '/api/habitat/state');
    assert.equal(pendingState.status, 200);
    const pendingBody = await pendingState.json();
    assert.equal(pendingBody.role, null);
    assert.equal(pendingBody.pendingInvitation.status, 'pending');
    assert.deepEqual(pendingBody.agents, []);
    assert.deepEqual(pendingBody.particles, []);

    const earlyWrite = await request(base, MEMBER, 'POST', '/api/habitat/particles', { content: 'too soon' });
    assert.equal(earlyWrite.status, 403);
    assert.equal((await earlyWrite.json()).code, 'INVITATION_PENDING');

    // Members cannot invite anyone themselves (owner-only comes later too).
    const accepted = await request(base, MEMBER, 'POST', '/api/habitat/invitations/accept', {});
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).status, 'accepted');

    const memberState = await (await request(base, MEMBER, 'GET', '/api/habitat/state')).json();
    assert.equal(memberState.role, 'member');
    assert.deepEqual(memberState.members.map((member) => member.username).sort(), ['habitat-member', 'habitat-owner']);

    // A declined invitation leaves the user outside.
    await request(base, OWNER, 'POST', '/api/habitat/invitations', { username: DECLINER.username });
    const declined = await request(base, DECLINER, 'POST', '/api/habitat/invitations/decline', {});
    assert.equal(declined.status, 200);
    const declinerState = await request(base, DECLINER, 'GET', '/api/habitat/state');
    assert.equal(declinerState.status, 403);
  });
});

test('members submit persistent particles and read outputs; only the owner writes outputs', async () => {
  await withServer(async (base) => {
    const content = 'Please look at <script>alert(1)</script> and this idea.';
    const created = await request(base, MEMBER, 'POST', '/api/habitat/particles', { content });
    assert.equal(created.status, 201);
    const particle = (await created.json()).particle;
    memberParticleId = particle.id;
    assert.equal(particle.content, content);
    assert.equal(particle.authorType, 'user');
    assert.ok(particle.seq > 0);
    assert.deepEqual(particle.readByAgentIds, []);

    const memberOutput = await request(base, MEMBER, 'POST', '/api/habitat/outputs', { content: 'member output' });
    assert.equal(memberOutput.status, 403);

    const ownerOutput = await request(base, OWNER, 'POST', '/api/habitat/outputs', {
      title: 'Owner note', content: 'A short note for the habitat.', particleId: memberParticleId,
    });
    assert.equal(ownerOutput.status, 201);

    const memberView = await (await request(base, MEMBER, 'GET', '/api/habitat/state')).json();
    assert.equal(memberView.particles.some((entry) => entry.id === memberParticleId), true);
    assert.equal(memberView.outputs.some((entry) => entry.title === 'Owner note'), true);
    assert.equal(memberView.pendingParticleCount >= 1, true);

    const emptyParticle = await request(base, MEMBER, 'POST', '/api/habitat/particles', { content: '  ' });
    assert.equal(emptyParticle.status, 400);
  });
});

test('only the owner creates, configures and starts or stops agents', async () => {
  await withServer(async (base) => {
    const memberCreate = await request(base, MEMBER, 'POST', '/api/habitat/agents', { name: 'Nope' });
    assert.equal(memberCreate.status, 403);

    const shellCaps = await request(base, OWNER, 'POST', '/api/habitat/agents', {
      name: 'Shell-y', capabilities: ['particle_read', 'shell'],
    });
    assert.equal(shellCaps.status, 400);
    assert.match((await shellCaps.json()).error, /Unknown capability/);

    const badModel = await request(base, OWNER, 'POST', '/api/habitat/agents', {
      name: 'Bad model', modelChoice: 'responses:not-supported',
    });
    assert.equal(badModel.status, 400);

    const created = await request(base, OWNER, 'POST', '/api/habitat/agents', {
      name: 'Second Agent',
      identity: 'A second pair of eyes.',
      modelChoice: 'responses:muse-ember-1.1-free',
      shape: 'triangle',
      capabilities: ['particle_read', 'particle_write', 'output_write'],
      position: { x: 30, y: 70 },
    });
    assert.equal(created.status, 201);
    const agent = (await created.json()).agent;
    createdAgentId = agent.id;
    assert.equal(agent.status, 'stopped');
    assert.equal(agent.shape, 'triangle');

    const memberStart = await request(base, MEMBER, 'POST', `/api/habitat/agents/${createdAgentId}/start`, {});
    assert.equal(memberStart.status, 403);

    const started = await request(base, OWNER, 'POST', `/api/habitat/agents/${createdAgentId}/start`, {});
    assert.equal(started.status, 200);
    assert.equal((await started.json()).agent.status, 'sleeping');

    const memberConfigure = await request(base, MEMBER, 'PATCH', `/api/habitat/agents/${createdAgentId}`, { name: 'Hacked' });
    assert.equal(memberConfigure.status, 403);

    const configured = await request(base, OWNER, 'PATCH', `/api/habitat/agents/${createdAgentId}`, {
      name: 'Second Agent Renamed',
      position: { x: 40, y: 60 },
    });
    assert.equal(configured.status, 200);
    assert.equal((await configured.json()).agent.name, 'Second Agent Renamed');

    const stopped = await request(base, OWNER, 'POST', `/api/habitat/agents/${createdAgentId}/stop`, {});
    assert.equal(stopped.status, 200);
    assert.equal((await stopped.json()).agent.status, 'stopped');
  });
});

test('events are cursor based and the stream replays after a cursor', async () => {
  await withServer(async (base) => {
    const first = await (await request(base, OWNER, 'GET', '/api/habitat/events?after=0&limit=2')).json();
    assert.equal(first.events.length, 2);
    assert.ok(first.nextCursor > 0);
    const second = await (await request(base, OWNER, 'GET', `/api/habitat/events?after=${first.nextCursor}&limit=2`)).json();
    assert.equal(second.events[0].seq > first.events[1].seq, true);

    const controller = new AbortController();
    const stream = await fetch(base + '/api/habitat/events/stream?after=' + first.nextCursor, {
      headers: headers(OWNER),
      signal: controller.signal,
    });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type') || '', /text\/event-stream/);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const startedAt = Date.now();
    while (Date.now() - startedAt < 8000 && !received.includes('"kind":"particle_created"')) {
      const part = await reader.read();
      if (part.done) break;
      received += decoder.decode(part.value || new Uint8Array(), { stream: true });
      if (!received.includes('"kind":"particle_created"')) {
        // Produce a fresh event right after the cursor so the replay has work.
        await request(base, MEMBER, 'POST', '/api/habitat/particles', { content: 'stream-check particle' });
      }
    }
    controller.abort();
    await reader.cancel().catch(() => {});
    assert.match(received, /"type":"ready"/);
    assert.match(received, /"kind":"particle_created"/);
  });
});

test('agent tools enforce capabilities, boundaries and read tracking without deleting particles', async () => {
  const access = await habitatService.getHabitatAccess(OWNER.id);
  const habitat = access.habitat;
  // Make the default agent active so its tools run (the API start path is
  // covered above; here the service is the unit under test).
  await habitatService.startAgent(defaultAgentId, OWNER);

  // Shell / unknown capabilities cannot be granted by an agent, and unknown
  // tools are refused.
  const badCreate = await habitatService.executeAgentTool(defaultAgentId, 'create_agent', {
    name: 'Escapee', capabilities: ['particle_read', 'shell'],
  }, { habitatId: habitat.id });
  assert.match(badCreate.error, /Unknown capability|shell/);

  const unknownTool = await habitatService.executeAgentTool(defaultAgentId, 'run_command', {
    command: 'echo hi',
  }, { habitatId: habitat.id });
  assert.match(unknownTool.error, /Unknown tool/);

  // Reading marks per-agent state but the particle itself remains forever.
  const read = await habitatService.executeAgentTool(defaultAgentId, 'read_particles', {
    unreadOnly: true, limit: 10,
  }, { habitatId: habitat.id });
  assert.equal(Array.isArray(read.particles), true);
  assert.ok(read.particles.some((particle) => particle.id === memberParticleId));

  const memberParticles = await habitatService.listParticles({
    habitatId: habitat.id, viewerIsOwner: false, limit: 50,
  });
  const stillThere = memberParticles.find((particle) => particle.id === memberParticleId);
  assert.ok(stillThere, 'a read particle never disappears');
  assert.equal(stillThere.readByAgentIds.includes(defaultAgentId), true);

  // An agent-made agent respects the owner-approved boundary and starts stopped.
  const made = await habitatService.executeAgentTool(defaultAgentId, 'create_agent', {
    name: 'Agent-Made Agent',
    capabilities: ['particle_read', 'output_write'],
    modelChoice: 'responses:muse-ember-1.1-free',
  }, { habitatId: habitat.id });
  assert.ok(made.agentId, JSON.stringify(made));
  const madeAgent = await habitatService.getAgent(made.agentId);
  assert.equal(madeAgent.status, 'stopped');
  assert.deepEqual(madeAgent.capabilities, ['particle_read', 'output_write']);

  // The habitat agent cap is enforced at creation time.
  const tight = await habitatService.getHabitat(habitat.id);
  await habitatService.updateHabitatConfig(tight, { maxActiveAgents: 3 }, OWNER);
  const refreshedHabitat = await habitatService.getHabitat(habitat.id);
  await assert.rejects(
    () => habitatService.createAgentRecord({
      habitat: refreshedHabitat,
      name: 'One Too Many',
      createdByUserId: OWNER.id,
    }),
    (error) => error.status === 409 && error.code === 'AGENT_LIMIT',
  );
});

test('deleting a member account scrubs membership but keeps shared particles', async () => {
  await habitatService.deleteHabitatDataForUser(MEMBER.id);
  const access = await habitatService.getHabitatAccess(MEMBER.id);
  assert.equal(access.role, null);
  const particles = await habitatService.listParticles({
    habitatId, viewerIsOwner: true, limit: 50,
  });
  assert.ok(particles.some((particle) => particle.id === memberParticleId));
});
