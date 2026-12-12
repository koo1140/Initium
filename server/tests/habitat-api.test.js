const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

// Agent Habitat HTTP API tests (Subagent 4) covering the flows that
// habitat.test.js does not: unauthenticated rejection, invitation guard
// rails (wrong-user / double accept, member inviting), owner-only wake,
// the 8-agent cap through POST /agents, and particle persistence across
// an application restart. Companion files: habitat.test.js (happy-path
// API flows + SSE), habitat-store.test.js (service layer),
// habitat-wakejobs.test.js (store layer), habitat-scheduler.test.js
// (durable wakes). Assumed contract: authenticated /api/habitat prefix
// (see README "Habitat API"); unauthenticated requests get the repo-wide
// 401 from requireAuth. Denials that the contract leaves open (403 vs
// 404 vs 409) are asserted as memberships in that set, with messages.

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-habitat-api-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
// No real model calls in API tests (same approach as habitat.test.js).
process.env.OPENCODE_API_KEY = '';
process.env.HABITAT_RESPONSES_API_KEY = '';
process.env.OPENROUTER_API_KEY = '';

const db = require('../db/client');
const migrate = require('../db/migrate');
const createApp = require('../app');
const habitatService = require('../services/habitatService');

const OWNER = { id: 'habitat-api-owner', username: 'habitat-api-owner', session: 'habitat-api-owner-session' };
const MEMBER = { id: 'habitat-api-member', username: 'habitat-api-member', session: 'habitat-api-member-session' };
const OUTSIDER = { id: 'habitat-api-outsider', username: 'habitat-api-outsider', session: 'habitat-api-outsider-session' };
const USERS = [OWNER, MEMBER, OUTSIDER];

let apiAgentId = null;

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

test('unauthenticated habitat requests are rejected with 401', async () => {
  await withServer(async (base) => {
    const noCookie = await fetch(base + '/api/habitat/state');
    assert.equal(noCookie.status, 401, 'GET /state without a session must be 401');

    const noCookiePost = await fetch(base + '/api/habitat/particles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'intrusion' }),
    });
    assert.equal(noCookiePost.status, 401, 'POST /particles without a session must be 401');

    const bogusCookie = await fetch(base + '/api/habitat/state', {
      headers: { Cookie: 'initium-session=not-a-real-session' },
    });
    assert.equal(bogusCookie.status, 401, 'an unknown session id must be 401');

    const controller = new AbortController();
    const stream = await fetch(base + '/api/habitat/events/stream?after=0', {
      signal: controller.signal,
    });
    assert.equal(stream.status, 401, 'the SSE stream without a session must be 401');
    controller.abort();
  });
});

test('invitation guard rails: wrong-user and double accept denied, members cannot invite', async () => {
  await withServer(async (base) => {
    // Founder opens the habitat.
    const founded = await request(base, OWNER, 'GET', '/api/habitat/state');
    assert.equal(founded.status, 200);

    const invited = await request(base, OWNER, 'POST', '/api/habitat/invitations', { username: MEMBER.username });
    assert.equal(invited.status, 201);

    // Another signed-in user cannot accept an invitation that is not theirs.
    const wrongAccept = await request(base, OUTSIDER, 'POST', '/api/habitat/invitations/accept', {});
    assert.ok(
      [400, 403, 404, 409].includes(wrongAccept.status),
      `accepting someone else's invitation must be denied, got ${wrongAccept.status}`,
    );

    // A pending invitee is not a member and cannot invite others.
    const pendingInvite = await request(base, MEMBER, 'POST', '/api/habitat/invitations', { username: OUTSIDER.username });
    assert.equal(pendingInvite.status, 403, 'a non-member (pending invitee) must not be able to invite');

    const accepted = await request(base, MEMBER, 'POST', '/api/habitat/invitations/accept', {});
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).status, 'accepted');

    const doubleAccept = await request(base, MEMBER, 'POST', '/api/habitat/invitations/accept', {});
    assert.ok(
      [400, 403, 404, 409].includes(doubleAccept.status),
      `accepting twice must be denied, got ${doubleAccept.status}`,
    );

    // Even as a full member, only the owner invites.
    const memberInvite = await request(base, MEMBER, 'POST', '/api/habitat/invitations', { username: OUTSIDER.username });
    assert.equal(memberInvite.status, 403, 'members must not be able to invite (owner-only)');
  });
});

test('only the owner can wake an agent through the API', async () => {
  await withServer(async (base) => {
    const created = await request(base, OWNER, 'POST', '/api/habitat/agents', { name: 'Wake Target' });
    assert.equal(created.status, 201);
    apiAgentId = (await created.json()).agent.id;
    assert.ok(apiAgentId);

    // A stopped agent cannot be woken (409 AGENT_STOPPED): start it first.
    const stoppedWake = await request(base, OWNER, 'POST', `/api/habitat/agents/${apiAgentId}/wake`, {});
    assert.equal(stoppedWake.status, 409, 'waking a stopped agent must conflict, not silently start it');

    const started = await request(base, OWNER, 'POST', `/api/habitat/agents/${apiAgentId}/start`, {});
    assert.equal(started.status, 200);

    const memberWake = await request(base, MEMBER, 'POST', `/api/habitat/agents/${apiAgentId}/wake`, {});
    assert.equal(memberWake.status, 403, 'wake is operator run-control: members must be denied');

    const ownerWake = await request(base, OWNER, 'POST', `/api/habitat/agents/${apiAgentId}/wake`, {});
    assert.ok([200, 201, 202].includes(ownerWake.status), `owner wake should succeed, got ${ownerWake.status}`);
  });
});

test('POST /agents enforces the max-8-agents habitat cap', async () => {
  await withServer(async (base) => {
    const state = await (await request(base, OWNER, 'GET', '/api/habitat/state')).json();
    const existing = state.agents.length;
    assert.ok(existing >= 1 && existing <= 8, `sanity: ${existing} agents before cap-fill`);

    let deniedStatus = null;
    for (let attempt = existing; attempt < 12 && deniedStatus === null; attempt += 1) {
      const response = await request(base, OWNER, 'POST', '/api/habitat/agents', {
        name: `Cap Fill ${attempt}`,
      });
      if (response.status === 201) {
        // Filling toward the cap: fine.
      } else {
        deniedStatus = response.status;
      }
    }
    assert.ok(
      [400, 403, 409].includes(deniedStatus),
      `creating beyond 8 agents must eventually be denied (400/403/409), got ${deniedStatus}`,
    );

    const after = await (await request(base, OWNER, 'GET', '/api/habitat/state')).json();
    assert.ok(after.agents.length <= 8, `habitat must never exceed 8 agents, saw ${after.agents.length}`);
  });
});

test('members cannot address a private particle to an agent', async () => {
  await withServer(async (base) => {
    const state = await (await request(base, OWNER, 'GET', '/api/habitat/state')).json();
    const agentId = state.agents[0] && state.agents[0].id;
    assert.ok(agentId, 'the habitat has an agent to address');
    const denied = await request(base, MEMBER, 'POST', '/api/habitat/particles', {
      content: 'a private instruction',
      targetAgentId: agentId,
    });
    assert.equal(denied.status, 403, 'a member must not create an agent-private particle');
    const allowed = await request(base, OWNER, 'POST', '/api/habitat/particles', {
      content: 'an owner private instruction',
      targetAgentId: agentId,
    });
    assert.equal(allowed.status, 201, 'the owner may still create a private particle');
  });
});

test('submitted particles persist across an application restart', async () => {
  let particleId = null;  await withServer(async (base) => {
    const created = await request(base, MEMBER, 'POST', '/api/habitat/particles', {
      content: 'particle that must survive a restart',
    });
    assert.equal(created.status, 201);
    particleId = (await created.json()).particle.id;
    assert.ok(particleId);
  });

  // A brand-new Express app (the HTTP layer restarted) over the same
  // database file must still serve the particle, unread and intact.
  await withServer(async (base) => {
    const state = await (await request(base, OWNER, 'GET', '/api/habitat/state')).json();
    assert.ok(
      state.particles.some((entry) => entry.id === particleId && entry.content.includes('survive a restart')),
      'the particle must be visible in /state after restart',
    );

    const listed = await (await request(base, OWNER, 'GET', '/api/habitat/particles?after=0&limit=200')).json();
    const particles = listed.particles || listed;
    assert.ok(
      Array.isArray(particles) && particles.some((entry) => entry.id === particleId),
      'the particle must be listable via GET /particles after restart',
    );
  });

  // Ground truth at the service layer, independent of HTTP shaping.
  const access = await habitatService.getHabitatAccess(OWNER.id);
  const stored = await habitatService.listParticles({
    habitatId: access.habitat.id,
    viewerIsOwner: true,
    limit: 200,
  });
  assert.ok(stored.some((entry) => entry.id === particleId));
});
