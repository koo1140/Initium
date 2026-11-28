const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-retry-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

const db = require('../db/client');
const migrate = require('../db/migrate');
const conversations = require('../services/conversationService');

test.before(async () => {
  await migrate();
});

async function createUser(id) {
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [id, id, 'x'],
  });
}

test('a retried send reuses the saved user message and removes the failed reply', async () => {
  await createUser('user-1');
  const conversationId = await conversations.createConversation('user-1', 'hello');
  await conversations.saveMessage(conversationId, 'user', 'hello', null, null, null, null, 'request-1');
  await conversations.saveMessage(conversationId, 'assistant', 'Something went wrong.');

  const found = await conversations.findUserMessageByClientRequestId('user-1', 'request-1');
  assert.equal(found.conversation_id, conversationId);

  const retry = await conversations.prepareRetry(conversationId, null);
  assert.equal(retry.userMessage, 'hello');

  const history = await conversations.getConversationHistory(conversationId);
  assert.equal(history.length, 1);
  assert.equal(history[0].role, 'user');
  assert.equal(history[0].content, 'hello');
});

test('conversation messages can be paged from the newest end', async () => {
  await createUser('user-2');
  const conversationId = await conversations.createConversation('user-2', 'first');
  for (const text of ['first', 'second', 'third']) {
    await conversations.saveMessage(conversationId, 'user', text);
  }

  const page = await conversations.getConversation('user-2', conversationId, { limit: 2 });
  assert.equal(page.messages.length, 2);
  assert.equal(page.messages[0].content, 'second');
  assert.equal(page.messages[1].content, 'third');
  assert.equal(page.hasMore, true);
  assert.ok(page.nextBefore);
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});
