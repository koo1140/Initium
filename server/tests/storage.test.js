const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-storage-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

const db = require('../db/client');
const migrate = require('../db/migrate');
const createApp = require('../app');
const storageService = require('../services/storageService');

const SESSION_ID = 'storage-test-session';
const USER_ID = 'storage-test-user';
const PROFILE_IMAGE = 'data:image/png;base64,AAAA';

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
    sql: 'INSERT INTO users (id, username, password_hash, account_type, profile_image) VALUES (?, ?, ?, ?, ?)',
    args: [USER_ID, 'storage-user', 'x', 'Standard basic', PROFILE_IMAGE],
  });
  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [SESSION_ID, USER_ID, new Date(Date.now() + 3600000).toISOString()],
  });
  await db.execute({
    sql: 'INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)',
    args: ['storage-conversation', USER_ID, 'Storage chat'],
  });
  await db.execute({
    sql: 'INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)',
    args: ['storage-small-chat', USER_ID, 'Small chat'],
  });
  await db.execute({
    sql: 'INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)',
    args: ['storage-message-1', 'storage-conversation', 'user', 'hello'],
  });
  await db.execute({
    sql: 'INSERT INTO messages (id, conversation_id, role, content, tool_calls) VALUES (?, ?, ?, ?, ?)',
    args: ['storage-message-2', 'storage-conversation', 'assistant', 'A longer response with an emoji 💾', '[{"tool":"x"}]'],
  });
  await db.execute({
    sql: 'INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)',
    args: ['storage-message-3', 'storage-small-chat', 'user', 'short'],
  });
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, kind, status, label, input_tokens, output_tokens, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'storage-activity',
      'storage-conversation',
      'answer',
      'success',
      'Answer',
      10,
      5,
      '{"summary":"stored"}',
      new Date().toISOString(),
      new Date().toISOString(),
    ],
  });
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash, account_type, profile_image) VALUES (?, ?, ?, ?, ?)',
    args: ['storage-other-user', 'other-user', 'x', 'Standard basic', 'data:image/png;base64,BBBBBBBBBBBBBBBBBBBB'],
  });
  await db.execute({
    sql: 'INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)',
    args: ['storage-other-conversation', 'storage-other-user', 'Not mine'],
  });
  await db.execute({
    sql: 'INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)',
    args: ['storage-other-message', 'storage-other-conversation', 'user', 'private data that must not count'],
  });
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, kind, status, label, input_tokens, output_tokens, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'storage-other-activity',
      'storage-other-conversation',
      'answer',
      'success',
      'Other',
      1,
      1,
      '{"private":true}',
      new Date().toISOString(),
      new Date().toISOString(),
    ],
  });
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('storage endpoint reports an estimated per-account breakdown', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/api/chat/storage', {
      headers: { Cookie: `initium-session=${SESSION_ID}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.ok(body.totalBytes > 0);
    assert.ok(body.generatedAt);
    assert.deepEqual(body.counts, {
      conversations: 2,
      messages: 3,
      activity: 1,
    });

    const categories = Object.fromEntries(body.breakdown.map((entry) => [entry.key, entry]));
    assert.ok(categories.messages.bytes > 0);
    assert.ok(categories.activity.bytes > 0);
    assert.ok(categories.conversations.bytes > 0);
    assert.equal(categories.profile.bytes, PROFILE_IMAGE.length);
    assert.equal(categories.messages.count, 3);

    assert.equal(body.breakdown.reduce((total, entry) => total + entry.bytes, 0), body.totalBytes);
    assert.equal(body.topConversations.length, 2);
    assert.equal(body.topConversations.some((entry) => entry.id === 'storage-other-conversation'), false);
    assert.equal(body.topConversations[0].id, 'storage-conversation');
    assert.equal(body.topConversations[0].title, 'Storage chat');
    assert.equal(body.topConversations[0].messageCount, 2);
    assert.ok(body.topConversations[0].totalBytes > body.topConversations[1].totalBytes);

    assert.equal(body.daily.length, 14);
    const today = body.daily[body.daily.length - 1];
    assert.equal(today.date, new Date().toISOString().slice(0, 10));
    assert.ok(today.messageBytes > 0);
    assert.ok(today.activityBytes > 0);
  });
});

test('storage stats handle an account with no data yet', async () => {
  const stats = await storageService.getStorageStats('missing-user');
  assert.equal(stats.totalBytes, 0);
  assert.deepEqual(stats.counts, { conversations: 0, messages: 0, activity: 0 });
  assert.deepEqual(stats.breakdown, [
    { key: 'messages', bytes: 0, count: 0 },
    { key: 'activity', bytes: 0, count: 0 },
    { key: 'conversations', bytes: 0, count: 0 },
    { key: 'profile', bytes: 0, count: 0 },
    { key: 'other', bytes: 0, count: 0 },
  ]);
  assert.deepEqual(stats.topConversations, []);
  assert.equal(stats.daily.length, 14);
});

test('storage details report component parts and honour range and chat filters', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/api/chat/storage?days=30&limit=1', {
      headers: { Cookie: `initium-session=${SESSION_ID}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.rangeDays, 30);
    assert.equal(body.daily.length, 30);
    assert.equal(body.topConversations.length, 1);
    assert.equal(body.topConversations[0].assistantMessageCount, 1);
    assert.equal(body.topConversations[0].userMessageCount, 1);
    assert.ok(body.topConversations[0].titleBytes > 0);

    const components = body.details.components;
    const messages = components.find((entry) => entry.key === 'messages');
    assert.equal(messages.parts.reduce((total, part) => total + part.bytes, 0), messages.bytes);
    assert.ok(messages.parts.some((part) => part.key === 'content' && part.bytes > 0));
    assert.ok(messages.parts.some((part) => part.key === 'toolCalls' && part.bytes > 0));
    const activity = components.find((entry) => entry.key === 'activity');
    assert.ok(activity.parts.some((part) => part.key === 'labels' && part.bytes > 0));
    assert.ok(activity.parts.some((part) => part.key === 'details' && part.bytes > 0));
    const profile = components.find((entry) => entry.key === 'profile');
    assert.equal(profile.bytes, PROFILE_IMAGE.length);
    const dailyToday = body.daily[body.daily.length - 1];
    assert.ok(dailyToday.conversationBytes > 0);
    assert.equal(
      dailyToday.totalBytes,
      dailyToday.messageBytes + dailyToday.activityBytes + dailyToday.conversationBytes,
    );
  });
});
