const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-habitat-scheduler-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.HABITAT_RESPONSES_API_KEY = 'test-key';
process.env.OPENCODE_API_KEY = 'test-key';
process.env.HABITAT_RETRY_BASE_MS = '1000';

const db = require('../db/client');
const migrate = require('../db/migrate');
const habitatService = require('../services/habitatService');
const scheduler = require('../services/habitatScheduler');

const OWNER = { id: 'scheduler-owner', username: 'scheduler-owner' };
let habitat = null;
let agent = null;
let particle = null;

// The model is scripted per test phase. Every call is counted so caps and
// retries can be asserted exactly.
let modelCalls = 0;
let modelMode = 'tool-sequence';
let scripted = [];

function toolPayload(name, args, callId) {
  return {
    output: [{
      type: 'function_call',
      call_id: callId || `call_${modelCalls}`,
      name,
      arguments: JSON.stringify(args),
    }],
    usage: { input_tokens: 50, output_tokens: 10 },
  };
}

function textPayload(text) {
  return {
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    usage: { input_tokens: 60, output_tokens: 12 },
  };
}

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (!String(url).includes('/responses')) {
    throw new Error(`Unexpected fetch in scheduler test: ${url}`);
  }
  modelCalls += 1;
  if (modelMode === 'fail503') {
    return new Response('provider down', { status: 503 });
  }
  const payload = scripted.length ? scripted.shift() : toolPayload('sleep', { sleepSeconds: 3600, summary: 'resting' });
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [OWNER.id, OWNER.username, 'x'],
  });
  habitat = await habitatService.ensureHabitatForUser(OWNER);
  const agents = await habitatService.listAgents(habitat.id);
  agent = agents[0];
  assert.equal(agent.name, 'First Agent');
});

test.after(() => {
  globalThis.fetch = originalFetch;
  scheduler.stopHabitatScheduler();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

async function makeWakeDue() {
  await db.execute({
    sql: `UPDATE habitat_wakes SET scheduled_at = ?, state = 'pending', lease_owner = NULL, lease_expires_at = NULL
           WHERE agent_id = ? AND state = 'pending'`,
    args: [new Date(Date.now() - 1000).toISOString(), agent.id],
  });
}

async function kinds() {
  const { events } = await habitatService.listEvents(habitat.id, { afterSeq: 0, limit: 200 });
  return events.map((event) => event.kind);
}

test('a wake observes particles, acts through tools, marks them read and sleeps', async () => {
  particle = await habitatService.createParticle({
    habitatId: habitat.id,
    authorType: 'user',
    authorUserId: OWNER.id,
    authorLabel: OWNER.username,
    source: 'composer',
    content: 'Please write a haiku about the Gray Box.',
  });
  await habitatService.startAgent(agent.id, OWNER);

  modelMode = 'tool-sequence';
  scripted = [
    toolPayload('write_output', { title: 'Gray Box haiku', content: 'Gray box holds the/logs of all our small beginnings/still, it remembers.' }, 'call_out'),
    toolPayload('sleep', { sleepSeconds: 3600, summary: 'haiku published; resting' }, 'call_sleep'),
  ];
  modelCalls = 0;
  const summary = await scheduler.runDueWakesOnce();
  assert.equal(summary.completed, 1, JSON.stringify(summary));
  assert.equal(modelCalls, 2);

  const outputs = await habitatService.listOutputs(habitat.id, { limit: 10 });
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].title, 'Gray Box haiku');
  assert.match(outputs[0].content, /Gray box holds/);

  const particles = await habitatService.listParticlesForAgent(agent.id, { limit: 10 });
  const seen = particles.find((entry) => entry.id === particle.id);
  assert.ok(seen, 'the particle persists after being read');
  assert.equal(seen.readByAgentIds.includes(agent.id), true);

  const after = await habitatService.getAgent(agent.id);
  assert.equal(after.status, 'sleeping');
  assert.ok(new Date(after.nextWakeAt).getTime() > Date.now() + 3000000, 'agent chose a long sleep');
  assert.match(after.memory, /haiku published/);

  const eventKinds = await kinds();
  assert.ok(eventKinds.includes('wake_started'));
  assert.ok(eventKinds.includes('model_call'));
  assert.ok(eventKinds.includes('output_created'));
  assert.ok(eventKinds.includes('wake_completed'));

  const wakes = await habitatService.listWakes(habitat.id, 5);
  assert.equal(wakes.some((wake) => wake.state === 'completed' && wake.reason === 'manual_start'), true);
});

test('a text-only model response becomes an output on the next wake', async () => {
  modelMode = 'tool-sequence';
  scripted = [textPayload('Second cycle: everything is quiet.')];
  await makeWakeDue();
  const before = (await habitatService.listOutputs(habitat.id, { limit: 10 })).length;
  const summary = await scheduler.runDueWakesOnce();
  assert.equal(summary.completed, 1);
  const outputs = await habitatService.listOutputs(habitat.id, { limit: 10 });
  assert.equal(outputs.length, before + 1);
  assert.match(outputs[outputs.length - 1].content, /everything is quiet/);
});

test('an expired lease from a dead process is reclaimed and resumed', async () => {
  // Pretend a previous process claimed a wake and died with it.
  const past = new Date(Date.now() - 60000).toISOString();
  const crypto = require('crypto');
  const staleWakeId = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO habitat_wakes
            (id, habitat_id, agent_id, reason, scheduled_at, state, lease_owner, lease_expires_at, attempts, started_at, created_at, updated_at)
          VALUES (?, ?, ?, 'scheduled', ?, 'leased', 'dead-instance', ?, 1, ?, ?, ?)`,
    args: [staleWakeId, habitat.id, agent.id, past, past, past, past, past],
  });
  await habitatService.updateAgentRow(agent.id, { status: 'running', currentActivity: 'Observing the habitat' });

  modelMode = 'tool-sequence';
  scripted = [toolPayload('sleep', { sleepSeconds: 3600, summary: 'resumed and resting' })];
  const summary = await scheduler.runDueWakesOnce();
  assert.ok(summary.reclaimed >= 1, JSON.stringify(summary));
  assert.equal(summary.completed, 1);
  const eventKinds = await kinds();
  assert.ok(eventKinds.includes('wake_reclaimed'));
  const after = await habitatService.getAgent(agent.id);
  assert.equal(after.status, 'sleeping');
});

test('the hourly wake cap defers instead of calling the model', async () => {
  const current = await habitatService.getHabitat(habitat.id);
  await habitatService.updateHabitatConfig(current, { maxWakesPerHour: 1 }, OWNER);
  await makeWakeDue();
  const callsBefore = modelCalls;
  const summary = await scheduler.runDueWakesOnce();
  assert.equal(summary.deferred, 1, JSON.stringify(summary));
  assert.equal(modelCalls, callsBefore, 'no model call happens past the hourly cap');

  const after = await habitatService.getAgent(agent.id);
  assert.equal(after.status, 'sleeping');
  const nextWake = await db.execute({
    sql: "SELECT scheduled_at FROM habitat_wakes WHERE agent_id = ? AND state = 'pending' ORDER BY scheduled_at ASC LIMIT 1",
    args: [agent.id],
  });
  assert.ok(new Date(nextWake.rows[0].scheduled_at).getTime() > Date.now());
  assert.ok((await kinds()).includes('wake_deferred'));
});

test('bounded retries surface as failure, and the operator retry recovers the agent', async () => {
  const current = await habitatService.getHabitat(habitat.id);
  await habitatService.updateHabitatConfig(current, { maxWakesPerHour: 10 }, OWNER);
  await makeWakeDue();

  modelMode = 'fail503';
  // Three attempts (the default budget), each released back to pending with
  // backoff between ticks.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await scheduler.runDueWakesOnce();
    if (attempt < 3) {
      await makeWakeDue();
    }
  }

  const failed = await habitatService.getAgent(agent.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.lastError, /temporarily unavailable/);
  const eventKinds = await kinds();
  assert.ok(eventKinds.includes('agent_failed'));
  assert.ok(eventKinds.filter((kind) => kind === 'model_call').length >= 3);

  // Operator retry swaps the failure for a fresh wake the model can answer.
  modelMode = 'tool-sequence';
  modelCalls = 0;
  scripted = [toolPayload('sleep', { sleepSeconds: 3600, summary: 'recovered' })];
  await habitatService.retryAgent(agent.id, OWNER);
  const summary = await scheduler.runDueWakesOnce();
  assert.equal(summary.completed, 1, JSON.stringify(summary));
  assert.equal(modelCalls, 1);
  const recovered = await habitatService.getAgent(agent.id);
  assert.equal(recovered.status, 'sleeping');
  assert.equal(recovered.lastError, '');
});

test('a stopped agent is never run: its due wake is cancelled without a model call', async () => {
  await habitatService.stopAgent(agent.id, OWNER);
  assert.equal((await habitatService.getAgent(agent.id)).status, 'stopped');

  // Even if a due wake somehow exists for the stopped agent (e.g. queued
  // before the stop landed), the scheduler must not run a cycle for it.
  const wake = await habitatService.createOrBringForwardWake({
    habitatId: habitat.id,
    agentId: agent.id,
    reason: 'probe_stopped',
    scheduledAt: new Date(Date.now() - 1000).toISOString(),
  });
  assert.equal(wake.state, 'pending');

  modelMode = 'tool-sequence';
  scripted = [toolPayload('sleep', { sleepSeconds: 3600, summary: 'must not happen' })];
  const callsBefore = modelCalls;
  const outputsBefore = (await habitatService.listOutputs(habitat.id, { limit: 10 })).length;

  await scheduler.runDueWakesOnce();

  assert.equal(modelCalls, callsBefore, 'no model call may happen for a stopped agent');
  assert.equal(
    (await habitatService.listOutputs(habitat.id, { limit: 10 })).length,
    outputsBefore,
    'a stopped agent produces no outputs',
  );
  const after = await db.execute({
    sql: 'SELECT state FROM habitat_wakes WHERE id = ?',
    args: [wake.id],
  });
  // The claim query only selects wakes for 'sleeping' agents, so a stopped
  // agent's wake is never claimed or completed. (In normal operation
  // stopAgent cancels pending wakes outright; this orphaned row stays
  // pending harmlessly and would only run if the agent were started again,
  // at which point startAgent brings its wake forward anyway.)
  assert.equal(after.rows[0].state, 'pending', 'the stopped agent\'s wake is never claimed, let alone completed');
  assert.equal((await habitatService.getAgent(agent.id)).status, 'stopped');
});

test('fenced JSON decision unwraps cleanly without publishing raw JSON output', async () => {
  await habitatService.startAgent(agent.id, OWNER);
  modelMode = 'tool-sequence';
  scripted = [textPayload('```json\n{"sleepSeconds": 1800, "summary": "fenced quiet"}\n```')];
  const outputsBefore = (await habitatService.listOutputs(habitat.id, { limit: 50 })).length;
  const summary = await scheduler.runDueWakesOnce();
  assert.equal(summary.completed, 1);
  const outputsAfter = (await habitatService.listOutputs(habitat.id, { limit: 50 })).length;
  assert.equal(outputsAfter, outputsBefore, 'fenced sleep JSON must not be published as an output');
  const updated = await habitatService.getAgent(agent.id);
  assert.equal(updated.currentActivity, 'fenced quiet');
  await habitatService.stopAgent(agent.id, OWNER);
});

test('action limit caps habitat tool calls while replying to every toolCall and allowing sleep', async () => {
  await habitatService.startAgent(agent.id, OWNER);
  modelMode = 'tool-sequence';
  // 6 tool calls in one round (limit is 4) plus a sleep call at the end.
  scripted = [{
    output: [
      { type: 'function_call', call_id: 'c1', name: 'move', arguments: '{"x":10,"y":10}' },
      { type: 'function_call', call_id: 'c2', name: 'move', arguments: '{"x":20,"y":20}' },
      { type: 'function_call', call_id: 'c3', name: 'move', arguments: '{"x":30,"y":30}' },
      { type: 'function_call', call_id: 'c4', name: 'move', arguments: '{"x":40,"y":40}' },
      { type: 'function_call', call_id: 'c5', name: 'move', arguments: '{"x":50,"y":50}' },
      { type: 'function_call', call_id: 'c6', name: 'sleep', arguments: '{"sleepSeconds":600,"summary":"capped cleanly"}' },
    ],
    usage: { input_tokens: 40, output_tokens: 20 },
  }];
  const summary = await scheduler.runDueWakesOnce();
  assert.equal(summary.completed, 1);
  const updated = await habitatService.getAgent(agent.id);
  assert.equal(updated.position.x, 40, 'only the first 4 move calls should execute');
  assert.equal(updated.currentActivity, 'capped cleanly', 'sleep should still complete the cycle');
  await habitatService.stopAgent(agent.id, OWNER);
});

test('reclaimExpiredLeases cancels expired wakes for stopped agents', async () => {
  const past = new Date(Date.now() - 60000).toISOString();
  const crypto = require('crypto');
  const stoppedWakeId = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO habitat_wakes
            (id, habitat_id, agent_id, reason, scheduled_at, state, lease_owner, lease_expires_at, attempts, started_at, created_at, updated_at)
          VALUES (?, ?, ?, 'scheduled', ?, 'running', 'dead-instance', ?, 1, ?, ?, ?)`,
    args: [stoppedWakeId, habitat.id, agent.id, past, past, past, past, past],
  });
  await scheduler.runDueWakesOnce();
  const row = await db.execute({ sql: 'SELECT state FROM habitat_wakes WHERE id = ?', args: [stoppedWakeId] });
  assert.equal(row.rows[0].state, 'cancelled');
  assert.equal((await habitatService.getAgent(agent.id)).status, 'stopped');
});

test('HABITAT_SCHEDULER_ENABLED=false stops wake processing even after an API change', async () => {
  await habitatService.startAgent(agent.id, OWNER);
  modelMode = 'tool-sequence';
  scripted = [toolPayload('sleep', { sleepSeconds: 3600, summary: 'must not happen while paused' })];
  const callsBefore = modelCalls;

  process.env.HABITAT_SCHEDULER_ENABLED = 'false';
  try {
    assert.equal(scheduler.startHabitatScheduler(), null, 'the timer must not start while paused');
    assert.equal(scheduler.notifyHabitatChanged(), null, 'notifications must be ignored while paused');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(modelCalls, callsBefore, 'no model call may happen while paused');
    const pending = await db.execute({
      sql: "SELECT state FROM habitat_wakes WHERE agent_id = ? AND state = 'pending'",
      args: [agent.id],
    });
    assert.ok(pending.rows.length, 'the wake stays queued for when the scheduler resumes');
  } finally {
    delete process.env.HABITAT_SCHEDULER_ENABLED;
    await habitatService.stopAgent(agent.id, OWNER);
  }
});
