const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-activity-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

const db = require('../db/client');
const migrate = require('../db/migrate');
const conversations = require('../services/conversationService');
const activity = require('../services/activityService');

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: ['user-a', 'user-a', 'x'],
  });
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: ['user-b', 'user-b', 'x'],
  });
});

test('activity records keep tokens, details, status and timestamps', async () => {
  const conversationId = await conversations.createConversation('user-a', 'hello');
  const startedAt = new Date(Date.now() - 2000).toISOString();
  const finishedAt = new Date().toISOString();
  const saved = await activity.recordActivity('user-a', conversationId, {
    kind: 'title',
    status: 'success',
    startedAt,
    finishedAt,
    inputTokens: 120,
    outputTokens: 8,
    messageId: 'message-1',
    details: {
      title: 'A generated title',
      modelOutput: 'A generated title',
    },
  });

  assert.equal(saved.kind, 'title');
  assert.equal(saved.totalTokens, 128);
  assert.equal(saved.details.title, 'A generated title');

  const list = await activity.listActivity('user-a', conversationId);
  assert.equal(list.length, 1);
  assert.equal(list[0].inputTokens, 120);
  assert.equal(list[0].outputTokens, 8);
  assert.equal(list[0].status, 'success');
  assert.equal(list[0].startedAt, startedAt);
  assert.equal(list[0].finishedAt, finishedAt);
  assert.ok(list[0].durationMs >= 1900);
});

test('failed and rejected decisions stay in the history', async () => {
  const conversationId = await conversations.createConversation('user-a', 'hello again');
  await activity.recordActivity('user-a', conversationId, {
    kind: 'highlight',
    status: 'rejected',
    startedAt: new Date(Date.now() - 1000).toISOString(),
    finishedAt: new Date().toISOString(),
    inputTokens: 50,
    outputTokens: 40,
    details: { reason: 'The model added too much text.', candidatePassage: 'A candidate' },
  });
  await activity.recordActivity('user-a', conversationId, {
    kind: 'answer',
    status: 'failed',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    details: { error: 'The provider timed out.' },
  });

  const list = await activity.listActivity('user-a', conversationId);
  assert.equal(list.length, 2);
  assert.equal(list[0].kind, 'answer');
  assert.equal(list[0].status, 'failed');
  assert.equal(list[0].details.error, 'The provider timed out.');
  assert.equal(list[1].status, 'rejected');
  assert.equal(list[1].details.candidatePassage, 'A candidate');
});

test('activity cannot be recorded for another account\'s chat', async () => {
  const conversationId = await conversations.createConversation('user-a', 'private');
  const saved = await activity.recordActivity('user-b', conversationId, {
    kind: 'answer',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  });
  assert.equal(saved, null);
  assert.equal((await activity.listActivity('user-a', conversationId)).length, 0);
});

test('deleting a conversation removes its activity', async () => {
  const conversationId = await conversations.createConversation('user-a', 'delete me');
  await activity.recordActivity('user-a', conversationId, {
    kind: 'suggestions',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    details: { suggestions: ['What next?'] },
  });
  await conversations.deleteConversation('user-a', conversationId);
  assert.equal((await activity.listActivity('user-a', conversationId)).length, 0);
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});
