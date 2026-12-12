const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

// Agent Habitat persistence tests (Subagent 4).
//
// Assumed interface (planned 'habitatStore') mapped to the implementation
// that actually landed: server/services/habitatService.js, a singleton
// module of async functions over the shared db client (server/db/client.js),
// exactly like storageService/conversationService. The adapter names below
// keep the planned-contract vocabulary; each binding is asserted up front so
// a rename fails with a message naming the missing contract.
//
//   planned getOrCreateHabitatForOwner(userId) -> ensureHabitatForUser(user{id,username})
//   planned getMembership(...)                 -> getHabitatAccess(userId).role
//   planned createInvitation/accept/decline    -> inviteUser({habitat, ownerUser, username})
//                                                 respondToInvitation({habitat, user, accept})
//   planned addParticle/listParticles          -> createParticle(options) / listParticles(options)
//   planned markParticleReadByAgent            -> markParticlesRead(agentId, particleIds, label)
//   planned listUnreadParticlesForAgent        -> listParticlesForAgent(agentId, {unreadOnly:true})
//   planned appendOutput/listOutputs           -> createOutput(options) / listOutputs(habitatId, options)
//   planned appendEvent/listEventsAfter        -> recordEvent(...) / listEvents(habitatId, {afterSeq})
//   planned listAgents/getAgent/createAgent    -> listAgents(habitatId) / getAgent(id)
//                                                 createAgentRecord({habitat, name, ...})
//   planned updateAgent                        -> configureAgent(agentId, patch, actor)
//   planned enqueueWakeJob                     -> createOrBringForwardWake({habitatId, agentId, ...})
//   planned claimDueWakeJobs/completeWakeJob   -> scheduler-owned in habitatScheduler.js
//                                                 (see habitat-scheduler.test.js).
//                                                 This layer exposes listWakes/cancelAgentWakes and
//                                                 start/stop/retry side effects, tested here.
//   planned getHabitatConfig                   -> getHabitat(habitatId) / habitatRowToHabitat(row)
//
// The habitat is a deployment singleton ('main'): the first operator to open
// it owns it; everyone else joins by invitation. Tests share that singleton
// and run in file order, mutating agent status/config explicitly.

delete process.env.HABITAT_MAX_ACTIVE_AGENTS;
delete process.env.HABITAT_MAX_WAKES_PER_HOUR;
delete process.env.HABITAT_DEFAULT_SLEEP_SECONDS;

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-habitat-store-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

const db = require('../db/client');
const migrate = require('../db/migrate');
const svc = require('../services/habitatService');

const OWNER = { id: 'habitat-store-owner', username: 'habitat-owner' };
const INVITEE = { id: 'habitat-store-invitee', username: 'habitat-invitee' };
const DECLINER = { id: 'habitat-store-decliner', username: 'habitat-decliner' };
const OUTSIDER = { id: 'habitat-store-outsider', username: 'habitat-outsider' };

let habitat = null;
let agentA = null; // the default agent
let agentB = null;
let particle1 = null;

async function pendingWakeCount(agentId) {
  const result = await db.execute({
    sql: "SELECT COUNT(*) AS total FROM habitat_wakes WHERE agent_id = ? AND state = 'pending'",
    args: [agentId],
  });
  return Number(result.rows[0].total) || 0;
}

async function freshHabitat() {
  return svc.getHabitat(habitat.id);
}

test.before(async () => {
  await migrate();
  for (const user of [OWNER, INVITEE, DECLINER, OUTSIDER]) {
    await db.execute({
      sql: 'INSERT INTO users (id, username, password_hash, account_type) VALUES (?, ?, ?, ?)',
      args: [user.id, user.username, 'x', 'Standard basic'],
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

test('habitatService exports the planned store surface', () => {
  for (const name of [
    'ensureHabitatForUser',
    'getHabitatAccess',
    'inviteUser',
    'respondToInvitation',
    'listInvitations',
    'listMembers',
    'createParticle',
    'listParticles',
    'listParticlesForAgent',
    'markParticlesRead',
    'countUnreadForAgent',
    'createOutput',
    'listOutputs',
    'recordEvent',
    'listEvents',
    'listAgents',
    'getAgent',
    'createAgentRecord',
    'configureAgent',
    'startAgent',
    'stopAgent',
    'retryAgent',
    'createOrBringForwardWake',
    'cancelAgentWakes',
    'listWakes',
    'executeAgentTool',
    'buildAgentTools',
    'getHabitatState',
    'updateHabitatConfig',
  ]) {
    assert.equal(
      typeof svc[name],
      'function',
      `habitatStore contract: expected ${name}() on server/services/habitatService.js`,
    );
  }
  assert.deepEqual([...svc.DEFAULT_CAPABILITIES].sort(), [
    'agent_communicate',
    'agent_create',
    'output_write',
    'particle_read',
    'particle_write',
  ]);
});

test('first operator founds the singleton habitat with a default agent', async () => {
  habitat = await svc.ensureHabitatForUser(OWNER);
  assert.ok(habitat.id);
  assert.equal(habitat.ownerUserId, OWNER.id);
  assert.equal(habitat.maxActiveAgents, 8);
  assert.equal(habitat.maxWakesPerHour, 10);

  const again = await svc.ensureHabitatForUser(OWNER);
  assert.equal(again.id, habitat.id, 'ensureHabitatForUser must not create a second habitat');

  const access = await svc.getHabitatAccess(OWNER.id);
  assert.equal(access.role, 'owner');
  assert.equal(access.isOwner, true);

  const agents = await svc.listAgents(habitat.id);
  assert.equal(agents.length, 1);
  [agentA] = agents;
  assert.equal(agentA.status, 'stopped', 'the default agent starts stopped until the operator starts it');
  assert.equal(agentA.model.model, 'muse-ember-1.1-free');
  assert.equal(agentA.model.transport, 'responses');
  assert.deepEqual([...agentA.capabilities].sort(), [...svc.DEFAULT_CAPABILITIES].sort());
  assert.equal(
    svc.CAPABILITIES.some((capability) => /shell|command|file|web|fetch/i.test(capability)),
    false,
    'no default (or owner-grantable) capability may enable shell/file/web access',
  );
});

test('habitat config defaults come from HABITAT_* env vars when unset in the row', () => {
  const previousMax = process.env.HABITAT_MAX_ACTIVE_AGENTS;
  const previousWakes = process.env.HABITAT_MAX_WAKES_PER_HOUR;
  try {
    process.env.HABITAT_MAX_ACTIVE_AGENTS = '3';
    process.env.HABITAT_MAX_WAKES_PER_HOUR = '4';
    const converted = svc.habitatRowToHabitat({
      id: 'h',
      owner_user_id: OWNER.id,
      // Non-numeric row values hit the env fallback in clampInt/envInt.
      // (null would coerce to 0 and clamp to the minimum instead.)
      max_active_agents: 'junk',
      max_wakes_per_hour: 'junk',
      allowed_agent_capabilities: '[]',
    });
    assert.equal(converted.maxActiveAgents, 3);
    assert.equal(converted.maxWakesPerHour, 4);
  } finally {
    if (previousMax === undefined) delete process.env.HABITAT_MAX_ACTIVE_AGENTS;
    else process.env.HABITAT_MAX_ACTIVE_AGENTS = previousMax;
    if (previousWakes === undefined) delete process.env.HABITAT_MAX_WAKES_PER_HOUR;
    else process.env.HABITAT_MAX_WAKES_PER_HOUR = previousWakes;
  }
});

test('non-members have no role and cannot see a pending-free habitat', async () => {
  const access = await svc.getHabitatAccess(OUTSIDER.id);
  assert.equal(access.exists, true);
  assert.equal(access.role, null);
  assert.equal(access.isOwner, false);
  assert.equal(access.pendingInvitation, null);
});

test('invitation lifecycle: invite, pending visibility, accept, member role', async () => {
  const before = await svc.getHabitatAccess(INVITEE.id);
  assert.equal(before.role, null);

  const invitation = await svc.inviteUser({
    habitat: await freshHabitat(),
    ownerUser: OWNER,
    username: INVITEE.username,
  });
  assert.equal(invitation.status, 'pending');
  assert.equal(invitation.inviteeUserId, INVITEE.id);
  assert.ok(invitation.id);

  const during = await svc.getHabitatAccess(INVITEE.id);
  assert.equal(during.role, null, 'a pending invitee is not yet a member');
  assert.equal(during.pendingInvitation.status, 'pending');
  assert.equal(during.pendingInvitation.id, invitation.id);

  await assert.rejects(
    svc.inviteUser({ habitat: await freshHabitat(), ownerUser: OWNER, username: INVITEE.username }),
    (error) => error.status === 409,
    'duplicate pending invitation must be rejected',
  );
  await assert.rejects(
    svc.inviteUser({ habitat: await freshHabitat(), ownerUser: OWNER, username: 'no-such-user-xyz' }),
    (error) => error.status === 404,
    'inviting an unknown username must be rejected',
  );

  const accepted = await svc.respondToInvitation({
    habitat: await freshHabitat(),
    user: INVITEE,
    accept: true,
  });
  assert.equal(accepted.status, 'accepted');

  const after = await svc.getHabitatAccess(INVITEE.id);
  assert.equal(after.role, 'member');
  assert.equal(after.isOwner, false);
  assert.equal(after.pendingInvitation, null);

  const memberHotels = await svc.listMembers(habitat.id);
  assert.ok(memberHotels.some((member) => member.userId === INVITEE.id && member.role === 'member'));

  await assert.rejects(
    svc.respondToInvitation({ habitat: await freshHabitat(), user: INVITEE, accept: true }),
    (error) => error.status === 404,
    'accepting twice must fail once no invitation is pending',
  );
  await assert.rejects(
    svc.inviteUser({ habitat: await freshHabitat(), ownerUser: OWNER, username: INVITEE.username }),
    (error) => error.status === 409,
    'inviting an existing member must be rejected',
  );
});

test('only the invitee can respond to their invitation', async () => {
  await svc.inviteUser({
    habitat: await freshHabitat(),
    ownerUser: OWNER,
    username: DECLINER.username,
  });
  await assert.rejects(
    svc.respondToInvitation({ habitat: await freshHabitat(), user: OUTSIDER, accept: true }),
    (error) => error.status === 404,
    'a user with no pending invitation must not be able to accept someone else\'s',
  );
  // The pending invitation survives the wrong-user attempt.
  const access = await svc.getHabitatAccess(DECLINER.id);
  assert.equal(access.pendingInvitation.status, 'pending');
});

test('declining keeps the user out, and a later re-invite is pending again', async () => {
  const declined = await svc.respondToInvitation({
    habitat: await freshHabitat(),
    user: DECLINER,
    accept: false,
  });
  assert.equal(declined.status, 'declined');

  const access = await svc.getHabitatAccess(DECLINER.id);
  assert.equal(access.role, null);
  assert.equal(access.pendingInvitation, null);
  const members = await svc.listMembers(habitat.id);
  assert.equal(members.some((member) => member.userId === DECLINER.id), false);

  const reinvited = await svc.inviteUser({
    habitat: await freshHabitat(),
    ownerUser: OWNER,
    username: DECLINER.username,
  });
  assert.equal(reinvited.status, 'pending');
});

test('particles persist, validate, and list for members', async () => {
  particle1 = await svc.createParticle({
    habitatId: habitat.id,
    authorType: 'user',
    authorUserId: OWNER.id,
    authorLabel: OWNER.username,
    source: 'composer',
    content: 'hello habitat',
  });
  assert.ok(particle1.id);
  assert.ok(particle1.seq > 0);
  assert.deepEqual(particle1.readByAgentIds, []);

  const listed = await svc.listParticles({ habitatId: habitat.id, viewerIsOwner: false });
  assert.ok(listed.some((particle) => particle.id === particle1.id && particle.content === 'hello habitat'));

  await assert.rejects(
    svc.createParticle({ habitatId: habitat.id, content: '   ' }),
    (error) => error.status === 400,
    'blank particle content must be rejected',
  );
  await assert.rejects(
    svc.createParticle({ habitatId: habitat.id, content: 'x'.repeat(svc.MAX_CONTENT_LENGTH + 1) }),
    (error) => error.status === 400,
    'oversized particle content must be rejected',
  );
});

// Regression note: markParticlesRead once always returned 0 because
// particleVisibleToAgent compared agent.habitat_id on the converted agent
// (whose field is habitatId), making every particle "invisible". The
// backend now accepts either field; these assertions pin the fixed
// contract behavior (per-agent isolation) so the bug cannot silently return.
test('per-agent read status is isolated', async () => {
  agentB = await svc.createAgentRecord({
    habitat: await freshHabitat(),
    name: 'Reader B',
    createdByUserId: OWNER.id,
  });
  assert.equal(agentB.status, 'stopped');
  assert.equal(agentB.model.model, 'muse-ember-1.1-free');
  assert.deepEqual([...agentB.capabilities].sort(), [...svc.DEFAULT_CAPABILITIES].sort());

  assert.equal(await svc.markParticlesRead(agentA.id, [particle1.id], agentA.name), 1);
  assert.equal(
    await svc.markParticlesRead(agentA.id, [particle1.id], agentA.name),
    0,
    're-marking an already-read particle is a no-op',
  );

  const unreadForA = await svc.listParticlesForAgent(agentA.id, { unreadOnly: true });
  assert.equal(unreadForA.some((particle) => particle.id === particle1.id), false);

  const unreadForB = await svc.listParticlesForAgent(agentB.id, { unreadOnly: true });
  assert.ok(
    unreadForB.some((particle) => particle.id === particle1.id),
    'agent A reading a particle must not mark it read for agent B',
  );

  const listed = await svc.listParticles({ habitatId: habitat.id, viewerIsOwner: true });
  const stored = listed.find((particle) => particle.id === particle1.id);
  assert.deepEqual(stored.readByAgentIds, [agentA.id]);
});

test('agent-targeted particles are private to the target agent', async () => {
  const targeted = await svc.createParticle({
    habitatId: habitat.id,
    authorType: 'agent',
    authorAgentId: agentA.id,
    authorLabel: agentA.name,
    source: 'agent-message',
    content: 'for B only',
    visibility: 'agent',
    targetAgentId: agentB.id,
  });

  const forA = await svc.listParticlesForAgent(agentA.id);
  assert.equal(forA.some((particle) => particle.id === targeted.id), false);

  const forB = await svc.listParticlesForAgent(agentB.id, { unreadOnly: true });
  assert.ok(forB.some((particle) => particle.id === targeted.id));

  const memberView = await svc.listParticles({ habitatId: habitat.id, viewerIsOwner: false });
  assert.equal(memberView.some((particle) => particle.id === targeted.id), false);

  const ownerView = await svc.listParticles({ habitatId: habitat.id, viewerIsOwner: true });
  assert.ok(ownerView.some((particle) => particle.id === targeted.id));

  assert.equal(
    await svc.markParticlesRead(agentA.id, [targeted.id], agentA.name),
    0,
    'an agent cannot mark a particle it cannot see as read',
  );
});

test('outputs are append-only with monotonic cursors', async () => {
  const first = await svc.createOutput({
    habitatId: habitat.id,
    agentId: agentA.id,
    authorLabel: agentA.name,
    content: '# First report\nbody text',
  });
  assert.equal(first.title, 'First report');
  assert.ok(first.seq > 0);

  const second = await svc.createOutput({
    habitatId: habitat.id,
    agentId: agentA.id,
    authorLabel: agentA.name,
    content: 'second output',
  });
  assert.ok(second.seq > first.seq);

  const all = await svc.listOutputs(habitat.id);
  assert.ok(all.some((output) => output.id === first.id));
  assert.ok(all.some((output) => output.id === second.id));

  const afterFirst = await svc.listOutputs(habitat.id, { afterSeq: first.seq });
  assert.equal(afterFirst.some((output) => output.id === first.id), false);
  assert.ok(afterFirst.some((output) => output.id === second.id));

  await assert.rejects(
    svc.createOutput({ habitatId: habitat.id, content: '   ' }),
    (error) => error.status === 400,
  );
});

test('events stream by cursor without duplicates or gaps', async () => {
  await svc.recordEvent(habitat.id, {
    kind: 'test_marker',
    actorType: 'system',
    message: 'cursor probe',
  });

  const page1 = await svc.listEvents(habitat.id, { afterSeq: 0, limit: 3 });
  assert.ok(page1.events.length > 0);
  assert.ok(page1.nextCursor > 0);
  for (let i = 1; i < page1.events.length; i += 1) {
    assert.ok(page1.events[i].seq > page1.events[i - 1].seq, 'event seqs ascend within a page');
  }

  const page2 = await svc.listEvents(habitat.id, { afterSeq: page1.nextCursor, limit: 500 });
  const page1Seqs = new Set(page1.events.map((event) => event.seq));
  assert.equal(
    page2.events.some((event) => page1Seqs.has(event.seq)),
    false,
    'pages must not overlap',
  );
  assert.ok([...page1.events, ...page2.events].some((event) => event.kind === 'particle_created'));
  assert.ok([...page1.events, ...page2.events].some((event) => event.kind === 'test_marker'));
});

test('wake scheduling dedupes and only brings a pending wake forward', async () => {
  const later = new Date(Date.now() + 3600 * 1000).toISOString();
  const sooner = new Date(Date.now() + 600 * 1000).toISOString();
  const latest = new Date(Date.now() + 7200 * 1000).toISOString();

  const created = await svc.createOrBringForwardWake({
    habitatId: habitat.id,
    agentId: agentB.id,
    reason: 'test_later',
    scheduledAt: later,
  });
  assert.equal(created.state, 'pending');
  assert.equal(created.scheduledAt, later);

  const broughtForward = await svc.createOrBringForwardWake({
    habitatId: habitat.id,
    agentId: agentB.id,
    reason: 'test_sooner',
    scheduledAt: sooner,
  });
  assert.equal(broughtForward.id, created.id, 'one pending wake per agent');
  assert.equal(broughtForward.scheduledAt, sooner);

  const unchanged = await svc.createOrBringForwardWake({
    habitatId: habitat.id,
    agentId: agentB.id,
    reason: 'test_latest',
    scheduledAt: latest,
  });
  assert.equal(unchanged.id, created.id);
  assert.equal(unchanged.scheduledAt, sooner, 'a later request must not push a wake back');
});

test('new input wakes sleeping agents, not stopped ones or the author', async () => {
  await svc.stopAgent(agentA.id, OWNER);
  await svc.startAgent(agentB.id, OWNER);
  assert.equal((await svc.getAgent(agentB.id)).status, 'sleeping');

  await svc.cancelAgentWakes(agentB.id);
  assert.equal(await pendingWakeCount(agentB.id), 0);

  await svc.createParticle({
    habitatId: habitat.id,
    authorType: 'user',
    authorUserId: OWNER.id,
    authorLabel: OWNER.username,
    content: 'wake up B',
  });
  assert.equal(await pendingWakeCount(agentB.id), 1, 'sleeping agent B gets a pending wake');
  assert.equal(await pendingWakeCount(agentA.id), 0, 'stopped agent A gets no wake');

  await svc.cancelAgentWakes(agentB.id);
  await svc.createParticle({
    habitatId: habitat.id,
    authorType: 'agent',
    authorAgentId: agentB.id,
    authorLabel: agentB.name,
    content: 'B talking to itself',
  });
  assert.equal(await pendingWakeCount(agentB.id), 0, 'an agent does not wake itself with its own particle');
});

test('stopping an agent cancels its pending wakes', async () => {
  assert.equal((await svc.getAgent(agentB.id)).status, 'sleeping');
  await svc.createOrBringForwardWake({
    habitatId: habitat.id,
    agentId: agentB.id,
    reason: 'test_stop',
    scheduledAt: new Date(Date.now() + 60 * 1000).toISOString(),
  });
  assert.equal(await pendingWakeCount(agentB.id), 1);

  const stopped = await svc.stopAgent(agentB.id, OWNER);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.nextWakeAt, null);
  assert.equal(await pendingWakeCount(agentB.id), 0);
});

test('retry requires a started agent and schedules an operator retry wake', async () => {
  await assert.rejects(
    svc.retryAgent(agentB.id, OWNER),
    (error) => error.status === 409,
    'a stopped agent cannot be retried',
  );

  await svc.startAgent(agentB.id, OWNER);
  const retried = await svc.retryAgent(agentB.id, OWNER);
  assert.equal(retried.status, 'sleeping');
  assert.equal(retried.retryCount, 1);

  const wakes = await svc.listWakes(habitat.id, 50);
  assert.ok(wakes.some((wake) => wake.agentId === agentB.id && wake.reason === 'operator_retry' && wake.state === 'pending'));
});

test('agent limits bind at create time and at start time', async () => {
  const agentC = await svc.createAgentRecord({
    habitat: await freshHabitat(),
    name: 'Agent C',
    createdByUserId: OWNER.id,
  });
  const agentD = await svc.createAgentRecord({
    habitat: await freshHabitat(),
    name: 'Agent D',
    createdByUserId: OWNER.id,
  });

  try {
    await svc.updateHabitatConfig(await freshHabitat(), { maxActiveAgents: 2 }, OWNER);

    await assert.rejects(
      svc.createAgentRecord({
        habitat: await freshHabitat(),
        name: 'One Too Many',
        createdByUserId: OWNER.id,
      }),
      (error) => error.status === 409 && error.code === 'AGENT_LIMIT',
      'creating beyond maxActiveAgents must be rejected',
    );

    await svc.stopAgent(agentA.id, OWNER);
    await svc.stopAgent(agentB.id, OWNER);
    await svc.stopAgent(agentC.id, OWNER);
    await svc.startAgent(agentA.id, OWNER);
    await svc.startAgent(agentB.id, OWNER);
    await assert.rejects(
      svc.startAgent(agentC.id, OWNER),
      (error) => error.status === 409 && error.code === 'AGENT_LIMIT',
      'starting beyond maxActiveAgents active agents must be rejected',
    );
    await svc.stopAgent(agentA.id, OWNER);
    await svc.stopAgent(agentB.id, OWNER);
    await svc.startAgent(agentC.id, OWNER);
    assert.equal((await svc.getAgent(agentC.id)).status, 'sleeping');
  } finally {
    await svc.stopAgent(agentA.id, OWNER).catch(() => {});
    await svc.stopAgent(agentB.id, OWNER).catch(() => {});
    await svc.stopAgent(agentC.id, OWNER).catch(() => {});
    await svc.stopAgent(agentD.id, OWNER).catch(() => {});
    await svc.updateHabitatConfig(await freshHabitat(), { maxActiveAgents: 8 }, OWNER);
  }
});

test('capabilities are validated against the known set', async () => {
  assert.equal(svc.validateCapabilitiesInput(['particle_read', 'output_write'], 'Capabilities').length, 2);
  assert.throws(
    () => svc.validateCapabilitiesInput(['shell'], 'Capabilities'),
    (error) => error.status === 400 && /Unknown capability: shell/.test(error.message),
  );
  await assert.rejects(
    svc.createAgentRecord({
      habitat: await freshHabitat(),
      name: 'Shell Seeker',
      capabilities: ['shell'],
      createdByUserId: OWNER.id,
    }),
    (error) => error.status === 400,
  );
});

test('agent tools enforce capabilities and offer no shell', async () => {
  const agents = await svc.listAgents(habitat.id);
  const agentC = agents.find((agent) => agent.name === 'Agent C');
  assert.ok(agentC, 'test ordering: Agent C from the limits test');

  await svc.configureAgent(
    agentC.id,
    { capabilities: ['particle_read'] },
    { actorType: 'user', userId: OWNER.id, label: OWNER.username },
  );
  await svc.startAgent(agentC.id, OWNER);
  const context = { habitatId: habitat.id };

  const read = await svc.executeAgentTool(agentC.id, 'read_particles', { limit: 5 }, context);
  assert.ok(Array.isArray(read.particles));

  const deniedWrite = await svc.executeAgentTool(
    agentC.id,
    'write_particle',
    { content: 'must not land' },
    context,
  );
  assert.match(deniedWrite.error, /particle_write/);

  const deniedShell = await svc.executeAgentTool(
    agentC.id,
    'run_command',
    { command: 'echo hi' },
    context,
  );
  assert.match(deniedShell.error, /Unknown tool/);

  const sleep = await svc.executeAgentTool(
    agentC.id,
    'sleep',
    { sleepSeconds: 120, summary: 'done for now' },
    context,
  );
  assert.equal(sleep.sleepSeconds, 120);
  assert.equal(sleep.finishCycle, true);

  await svc.stopAgent(agentC.id, OWNER);
  const whileStopped = await svc.executeAgentTool(agentC.id, 'read_particles', {}, context);
  assert.match(whileStopped.error, /not active/);
});

test('agent-created agents stay within owner-approved capabilities', async () => {
  await svc.startAgent(agentB.id, OWNER);
  const context = { habitatId: habitat.id };

  const tooGreedy = await svc.executeAgentTool(
    agentB.id,
    'create_agent',
    { name: 'Greedy', capabilities: ['memory_write'] },
    context,
  );
  assert.ok(tooGreedy.error, 'an agent cannot grant a capability it does not itself hold');

  const created = await svc.executeAgentTool(
    agentB.id,
    'create_agent',
    { name: 'ByAgent', capabilities: ['particle_read'] },
    context,
  );
  assert.ok(created.agentId, `expected agent-created agent, got ${JSON.stringify(created)}`);
  const child = await svc.getAgent(created.agentId);
  assert.equal(child.status, 'stopped', 'agent-created agents start stopped for the operator');
  assert.deepEqual(child.capabilities, ['particle_read']);
  assert.equal(child.createdByAgentId, agentB.id);

  await svc.stopAgent(agentB.id, OWNER);
});

test('habitat config updates validate and persist', async () => {
  await assert.rejects(
    svc.updateHabitatConfig(await freshHabitat(), { maxActiveAgents: 99 }, OWNER),
    (error) => error.status === 400,
  );
  await assert.rejects(
    svc.updateHabitatConfig(await freshHabitat(), { allowedAgentCapabilities: ['shell'] }, OWNER),
    (error) => error.status === 400,
  );

  const updated = await svc.updateHabitatConfig(
    await freshHabitat(),
    { name: 'Renamed Habitat', maxWakesPerHour: 12 },
    OWNER,
  );
  assert.equal(updated.name, 'Renamed Habitat');
  assert.equal(updated.maxWakesPerHour, 12);
  assert.equal((await freshHabitat()).name, 'Renamed Habitat');
});

test('getHabitatState assembles the dashboard shape with owner-only invitations', async () => {
  const ownerAccess = await svc.getHabitatAccess(OWNER.id);
  const ownerState = await svc.getHabitatState(ownerAccess);
  assert.equal(ownerState.role, 'owner');
  assert.equal(ownerState.habitat.id, habitat.id);
  assert.ok(ownerState.members.some((member) => member.userId === OWNER.id));
  assert.ok(
    ownerState.invitations.some((invitation) => invitation.inviteeUserId === DECLINER.id),
    'the owner sees invitations',
  );
  assert.ok(ownerState.particles.some((particle) => particle.id === particle1.id));
  assert.ok(Array.isArray(ownerState.agents) && ownerState.agents.length >= 1);
  assert.ok(Array.isArray(ownerState.wakes));
  assert.equal(typeof ownerState.cursors.events, 'number');
  assert.ok(ownerState.pendingParticleCount >= 0);

  const memberAccess = await svc.getHabitatAccess(INVITEE.id);
  const memberState = await svc.getHabitatState(memberAccess);
  assert.equal(memberState.role, 'member');
  assert.deepEqual(memberState.invitations, [], 'members do not see the invitation list');
});

test('data survives a store restart (fresh module, same database file)', async () => {
  const particle = await svc.createParticle({
    habitatId: habitat.id,
    authorType: 'user',
    authorUserId: OWNER.id,
    authorLabel: OWNER.username,
    content: 'survives restart',
  });
  const output = await svc.createOutput({
    habitatId: habitat.id,
    agentId: agentA.id,
    authorLabel: agentA.name,
    content: 'restart output',
  });
  const wake = await svc.createOrBringForwardWake({
    habitatId: habitat.id,
    agentId: agentB.id,
    reason: 'restart_probe',
    scheduledAt: new Date(Date.now() + 3600 * 1000).toISOString(),
  });
  assert.equal(wake.state, 'pending');

  // Simulate a process restart at the module level: drop the cached service
  // module and re-require it against the same database file.
  const servicePath = require.resolve('../services/habitatService');
  delete require.cache[servicePath];
  const freshSvc = require('../services/habitatService');
  assert.notEqual(freshSvc, svc);

  const particles = await freshSvc.listParticles({ habitatId: habitat.id, viewerIsOwner: true });
  assert.ok(particles.some((candidate) => candidate.id === particle.id));

  const unreadForB = await freshSvc.listParticlesForAgent(agentB.id, { unreadOnly: true });
  assert.ok(
    unreadForB.some((candidate) => candidate.id === particle.id),
    'an unprocessed particle is still unread for the agent after restart',
  );

  const outputs = await freshSvc.listOutputs(habitat.id);
  assert.ok(outputs.some((candidate) => candidate.id === output.id));

  const wakes = await freshSvc.listWakes(habitat.id, 50);
  const recoveredWake = wakes.find((candidate) => candidate.id === wake.id);
  assert.ok(recoveredWake, 'the pending wake job is recoverable after restart');
  assert.equal(recoveredWake.state, 'pending');

  // Ground truth at the SQL level, independent of the service API.
  const raw = await db.execute({
    sql: 'SELECT content FROM habitat_particles WHERE id = ?',
    args: [particle.id],
  });
  assert.equal(raw.rows[0].content, 'survives restart');
});

test('appendAgentMemory keeps the newest notes when full', async () => {
  await svc.updateAgentRow(agentB.id, { memory: 'OLD_MARKER_' + 'a'.repeat(7985) });
  const updated = await svc.appendAgentMemory(agentB.id, 'NEWEST_NOTE_MARKER');
  assert.ok(updated.memory.length <= 8000);
  assert.ok(updated.memory.includes('NEWEST_NOTE_MARKER'), 'newest memory note must not be dropped');
  assert.equal(updated.memory.includes('OLD_MARKER_'), false, 'oldest prefix should roll off');
});

test('private agent_message events never leak preview text to non-owners', async () => {
  await svc.createParticle({
    habitatId: habitat.id,
    authorType: 'agent',
    authorAgentId: agentA.id,
    authorLabel: agentA.name,
    source: 'agent-message',
    content: 'SECRET_AGENT_WHISPER',
    visibility: 'agent',
    targetAgentId: agentB.id,
  });
  const memberEvents = await svc.listEvents(habitat.id, { afterSeq: 0, limit: 200, viewerIsOwner: false });
  const privateEvent = [...memberEvents.events].reverse().find((event) => event.kind === 'agent_message');
  assert.ok(privateEvent);
  assert.equal(privateEvent.details.preview, undefined);
});

test('create_agent with omitted capabilities stays within creator held subset', async () => {
  const agents = await svc.listAgents(habitat.id);
  const subsetParent = await svc.createAgentRecord({
    habitat: await freshHabitat(),
    name: 'Subset Parent',
    capabilities: ['particle_read', 'agent_create'],
    createdByUserId: OWNER.id,
  });
  await svc.startAgent(subsetParent.id, OWNER);
  const res = await svc.executeAgentTool(
    subsetParent.id,
    'create_agent',
    { name: 'Subset Child' },
    { habitatId: habitat.id },
  );
  assert.ok(res.agentId, JSON.stringify(res));
  const child = await svc.getAgent(res.agentId);
  assert.deepEqual(child.capabilities, ['particle_read', 'agent_create']);
  await svc.stopAgent(subsetParent.id, OWNER);
  await svc.archiveAgent(subsetParent.id, OWNER);
  await svc.archiveAgent(child.id, OWNER);
  await assert.rejects(
    svc.configureAgent(child.id, { name: 'Revived' }, { actorType: 'user', userId: OWNER.id }),
    (error) => error.status === 409 && error.code === 'AGENT_ARCHIVED',
  );
  assert.ok(agents.length >= 1);
});
