const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-model-api-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.OPENCODE_API_KEY = '';
process.env.OPENROUTER_API_KEY = 'test-key';

const db = require('../db/client');
const migrate = require('../db/migrate');
const createApp = require('../app');

const SESSION_ID = 'model-settings-test-session';
const USER_ID = 'model-settings-user';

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

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash, account_type) VALUES (?, ?, ?, ?)',
    args: [USER_ID, 'stats-user', 'x', 'Pro'],
  });
  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [SESSION_ID, USER_ID, new Date(Date.now() + 3600000).toISOString()],
  });
  await db.execute({
    sql: 'INSERT INTO conversations (id, user_id, title, operations) VALUES (?, ?, ?, ?)',
    args: ['stats-conversation', USER_ID, 'Stats chat', 3],
  });
  await db.execute({
    sql: 'INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)',
    args: ['stats-message', 'stats-conversation', 'user', 'hello'],
  });
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, kind, status, label, input_tokens, output_tokens, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'stats-activity',
      'stats-conversation',
      'answer',
      'success',
      'AI response',
      100,
      50,
      '{}',
      new Date().toISOString(),
      new Date().toISOString(),
    ],
  });
  await db.execute({
    sql: 'INSERT INTO model_usage (user_id, model, input_tokens, output_tokens) VALUES (?, ?, ?, ?)',
    args: [USER_ID, 'opencode:deepseek-v4.1-flash', 100, 50],
  });
  await db.execute({
    sql: 'INSERT INTO model_usage (user_id, model, input_tokens, output_tokens) VALUES (?, ?, ?, ?)',
    args: [USER_ID, 'cloud', 10, 5],
  });
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('model settings can be read and updated through the chat API', async () => {
  await withServer(async (base) => {
    const headers = { Cookie: `initium-session=${SESSION_ID}` };

    const initial = await fetch(base + '/api/chat/model-settings', { headers });
    assert.equal(initial.status, 200);
    const initialBody = await initial.json();
    assert.equal(initialBody.jobs.chat.provider, 'opencode');
    assert.equal(initialBody.jobs.chat.modelId, 'deepseek-v4.1-flash');
    assert.equal(initialBody.jobs.chat.configured, false);
    assert.deepEqual(initialBody.providers.map((provider) => provider.id), ['opencode', 'openrouter']);

    const update = await fetch(base + '/api/chat/model-settings', {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat: { provider: 'openrouter', model: 'openai/gpt-4o-mini' } }),
    });
    assert.equal(update.status, 200);
    const updated = await update.json();
    assert.equal(updated.jobs.chat.provider, 'openrouter');
    assert.equal(updated.jobs.chat.model, 'openai/gpt-4o-mini');
    assert.equal(updated.jobs.chat.configured, true);
    assert.equal(updated.jobs.title.provider, 'opencode');

    const rejected = await fetch(base + '/api/chat/model-settings', {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat: { provider: 'unknown' } }),
    });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /Unknown chat model provider/);
  });
});

test('stats report account counts and a usage breakdown', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/api/chat/stats', {
      headers: { Cookie: `initium-session=${SESSION_ID}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.deepEqual(body.account, {
      username: 'stats-user',
      accountType: 'Pro',
      memberSince: body.account.memberSince,
      conversationCount: 1,
      messageCount: 1,
      activityCount: 1,
      operationCount: 3,
    });
    assert.ok(body.account.memberSince);

    assert.equal(body.usage.inputTokens, 110);
    assert.equal(body.usage.outputTokens, 55);
    assert.equal(body.usage.toolTokens, 0);
    assert.equal(body.usage.thinkingTokens, 0);
    assert.equal(body.usage.totalTokens, 165);
    assert.equal(body.usage.byModel.length, 2);
    assert.equal(body.usage.byModel[0].toolTokens, 0);
    assert.equal(body.usage.byModel[0].thinkingTokens, 0);
    const current = body.usage.byModel.find((entry) => entry.model === 'opencode:deepseek-v4.1-flash');
    assert.equal(current.provider, 'opencode');
    assert.equal(current.label, 'OpenCode Go · deepseek-v4.1-flash');
    const legacy = body.usage.byModel.find((entry) => entry.model === 'cloud');
    assert.equal(legacy.label, 'Legacy cloud');

    assert.deepEqual(body.usage.byTask, [{
      kind: 'answer',
      count: 1,
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
    }]);
    assert.deepEqual(body.usage.byTaskDetailed, [{
      kind: 'answer',
      count: 1,
      inputTokens: 100,
      toolTokens: 0,
      outputTokens: 50,
      thinkingTokens: 0,
      totalTokens: 150,
    }]);
    assert.equal(body.usage.daily.length, 30);
    const today = body.usage.daily[body.usage.daily.length - 1];
    assert.equal(today.date, new Date().toISOString().slice(0, 10));
    assert.equal(today.totalTokens, 150);
    assert.equal(today.count, 1);

    assert.equal(body.usage.activity.length, 371);
    const calendarToday = body.usage.activity[body.usage.activity.length - 1];
    assert.equal(calendarToday.date, today.date);
    assert.equal(calendarToday.totalTokens, 150);
    assert.equal(calendarToday.count, 1);
  });
});

test('legacy usage endpoint keeps usage.cloud and gains byModel', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/api/chat/usage', {
      headers: { Cookie: `initium-session=${SESSION_ID}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.usage.cloud, { inputTokens: 110, outputTokens: 55, totalTokens: 165 });
    assert.equal(body.usage.byModel.length, 2);
    assert.ok(body.updatedAt);
  });
});
