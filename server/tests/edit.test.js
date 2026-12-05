const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-edit-test-'));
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

test('editing the latest user message rewrites it and removes its old reply', async () => {
  await createUser('user-1');
  const conversationId = await conversations.createConversation('user-1', 'old wording');
  await conversations.saveMessage(conversationId, 'user', 'old wording');
  await conversations.saveMessage(conversationId, 'assistant', 'Reply to the old wording.');

  const edited = await conversations.prepareEdit(conversationId, 'new wording');
  assert.equal(edited.previousContent, 'old wording');
  assert.equal(edited.removedMessageIds.length, 1);

  const history = await conversations.getConversationHistory(conversationId);
  assert.equal(history.length, 1);
  assert.equal(history[0].role, 'user');
  assert.equal(history[0].content, 'new wording');
});

test('editing leaves the earlier turns of the conversation alone', async () => {
  await createUser('user-2');
  const conversationId = await conversations.createConversation('user-2', 'first');
  await conversations.saveMessage(conversationId, 'user', 'first');
  await conversations.saveMessage(conversationId, 'assistant', 'First reply.');
  await conversations.saveMessage(conversationId, 'user', 'second');
  await conversations.saveMessage(conversationId, 'assistant', 'Second reply.');

  await conversations.prepareEdit(conversationId, 'second, corrected');

  const history = await conversations.getConversationHistory(conversationId);
  assert.deepEqual(history, [
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'First reply.' },
    { role: 'user', content: 'second, corrected' },
  ]);
});

test('there is nothing to edit when the conversation has no user message', async () => {
  await createUser('user-3');
  const conversationId = await conversations.createConversation('user-3', 'assistant only');
  await conversations.saveMessage(conversationId, 'assistant', 'A reply without a prompt.');

  const edited = await conversations.prepareEdit(conversationId, 'new wording');
  assert.equal(edited, null);
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});
