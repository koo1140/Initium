const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-model-settings-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

// Keep provider availability deterministic even if the developer's shell has
// credentials configured. Individual tests opt back in when needed.
const PROVIDER_ENV = [
  'OPENCODE_API_KEY',
  'OPENCODE_BASE_URL',
  'OPENCODE_MODEL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_BASE_URL',
  'OPENROUTER_MODEL',
];
const originalEnv = {};
for (const key of PROVIDER_ENV) {
  originalEnv[key] = process.env[key];
  process.env[key] = '';
}

const db = require('../db/client');
const migrate = require('../db/migrate');
const modelSettings = require('../services/modelSettings');
const usageService = require('../services/usageService');

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: ['settings-user', 'settings-user', 'x'],
  });
});

test.after(() => {
  for (const key of PROVIDER_ENV) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('an account without settings gets OpenCode Go defaults and no row is written', async () => {
  const settings = await modelSettings.getUserModelSettings('settings-user');
  assert.deepEqual(settings, {
    chat: { provider: 'opencode', model: '' },
    title: { provider: 'opencode', model: '' },
  });

  const stored = await db.execute({
    sql: 'SELECT COUNT(*) AS count FROM user_settings WHERE user_id = ?',
    args: ['settings-user'],
  });
  assert.equal(Number(stored.rows[0].count), 0);

  const resolved = await modelSettings.resolveUserModelSettings('settings-user');
  assert.equal(resolved.jobs.chat.provider, 'opencode');
  assert.equal(resolved.jobs.chat.model, '');
  assert.equal(resolved.jobs.chat.modelId, 'deepseek-v4.1-flash');
  assert.equal(resolved.jobs.chat.providerLabel, 'OpenCode Go');
  assert.equal(resolved.jobs.chat.configured, false);
  assert.equal(resolved.jobs.title.modelId, 'deepseek-v4.1-flash');
  assert.deepEqual(resolved.providers, [
    { id: 'opencode', label: 'OpenCode Go', configured: false, defaultModel: 'deepseek-v4.1-flash' },
    { id: 'openrouter', label: 'OpenRouter', configured: false, defaultModel: 'openrouter/auto' },
  ]);

  const serialized = JSON.stringify(resolved);
  assert.ok(!serialized.includes('apiKey'));
  assert.ok(!serialized.includes('baseUrl'));
});

test('updates validate, persist and keep the other job untouched', async () => {
  const updated = await modelSettings.updateUserModelSettings('settings-user', {
    chat: { provider: 'openrouter', model: '  openai/gpt-4o-mini  ' },
  });
  assert.equal(updated.jobs.chat.provider, 'openrouter');
  assert.equal(updated.jobs.chat.model, 'openai/gpt-4o-mini');
  assert.equal(updated.jobs.chat.modelId, 'openai/gpt-4o-mini');
  assert.equal(updated.jobs.chat.providerLabel, 'OpenRouter');
  assert.equal(updated.jobs.title.provider, 'opencode');
  assert.equal(updated.jobs.title.model, '');

  const flat = await modelSettings.updateUserModelSettings('settings-user', {
    titleProvider: 'opencode',
    titleModel: 'deepseek-chat',
  });
  assert.equal(flat.jobs.chat.provider, 'openrouter');
  assert.equal(flat.jobs.chat.model, 'openai/gpt-4o-mini');
  assert.equal(flat.jobs.title.model, 'deepseek-chat');

  const stored = await db.execute({
    sql: 'SELECT chat_provider, chat_model, title_provider, title_model FROM user_settings WHERE user_id = ?',
    args: ['settings-user'],
  });
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0].chat_provider, 'openrouter');
  assert.equal(stored.rows[0].chat_model, 'openai/gpt-4o-mini');
  assert.equal(stored.rows[0].title_model, 'deepseek-chat');
});

test('usage stats handle an account with no usage yet', async () => {
  const stats = await usageService.getUsageStats('settings-user');
  assert.equal(stats.inputTokens, 0);
  assert.equal(stats.outputTokens, 0);
  assert.equal(stats.totalTokens, 0);
  assert.equal(stats.updatedAt, null);
  assert.deepEqual(stats.byModel, []);
  assert.deepEqual(stats.byTask, []);
  assert.equal(stats.daily.length, 30);
  assert.ok(stats.daily.every((day) => day.totalTokens === 0 && day.count === 0));
  assert.equal(stats.activity.length, 371);
  assert.ok(stats.activity.every((day) => day.totalTokens === 0 && day.count === 0));
});

test('provider availability reflects the server environment', async () => {
  process.env.OPENROUTER_API_KEY = 'test-key';
  try {
    const resolved = await modelSettings.resolveUserModelSettings('settings-user');
    const openrouter = resolved.providers.find((provider) => provider.id === 'openrouter');
    assert.equal(openrouter.configured, true);
    assert.equal(resolved.jobs.chat.configured, true);
  } finally {
    process.env.OPENROUTER_API_KEY = '';
  }
});

test('unknown providers, oversized models and non-object bodies are rejected', async () => {
  await assert.rejects(
    () => modelSettings.updateUserModelSettings('settings-user', { chat: { provider: 'not-a-provider' } }),
    (error) => error.status === 400 && /Unknown chat model provider/.test(error.message)
  );
  await assert.rejects(
    () => modelSettings.updateUserModelSettings('settings-user', { title: { model: 'x'.repeat(181) } }),
    (error) => error.status === 400 && /180 characters/.test(error.message)
  );
  await assert.rejects(
    () => modelSettings.updateUserModelSettings('settings-user', { chat: 'not-an-object' }),
    (error) => error.status === 400
  );
  await assert.rejects(
    () => modelSettings.updateUserModelSettings('settings-user', null),
    (error) => error.status === 400
  );

  const stored = await db.execute({
    sql: 'SELECT chat_provider, chat_model FROM user_settings WHERE user_id = ?',
    args: ['settings-user'],
  });
  assert.equal(stored.rows[0].chat_provider, 'openrouter');
  assert.equal(stored.rows[0].chat_model, 'openai/gpt-4o-mini');
});

test('unknown body keys and prototype keys cannot change or pollute settings', async () => {
  const before = await modelSettings.getUserModelSettings('settings-user');
  const body = JSON.parse('{"__proto__":{"chat":{"provider":"evil"}},"constructor":{"prototype":{"title":{"provider":"evil"}}},"chat_provider":"evil"}');
  const after = await modelSettings.updateUserModelSettings('settings-user', body);

  assert.deepEqual(after.jobs.chat.provider, before.chat.provider);
  assert.deepEqual(after.jobs.chat.model, before.chat.model);
  assert.deepEqual(after.jobs.title.provider, before.title.provider);
  assert.equal({}.chat, undefined);
  assert.equal({}.title, undefined);
});
