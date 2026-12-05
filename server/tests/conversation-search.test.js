const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-search-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

const db = require('../db/client');
const migrate = require('../db/migrate');
const conversations = require('../services/conversationService');
const chatController = require('../controllers/chatController');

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

async function seedConversation(userId, title, message) {
  const id = await conversations.createConversation(userId, title);
  await conversations.saveMessage(id, 'user', message);
  return id;
}

function ids(result) {
  return result.rows.map((row) => row.id).sort();
}

function callListConversations(userId, query, mode) {
  return new Promise((resolve, reject) => {
    const req = {
      user: { id: userId },
      query: { limit: '100', offset: '0', q: query, mode },
    };
    const res = {
      json(payload) {
        resolve(payload);
        return this;
      },
    };
    chatController.listConversations(req, res, reject);
  });
}

test('title search only matches conversation titles', async () => {
  const titled = await seedConversation('user-a', 'Alpha roadmap', 'Nothing relevant here.');
  await seedConversation('user-a', 'Beta notes', 'Alpha is only in this message.');

  const result = await conversations.listConversations('user-a', {
    limit: 100,
    offset: 0,
    query: 'alpha',
    mode: 'title',
  });

  assert.deepEqual(ids(result), [titled]);
  assert.equal(result.rows[0].snippet, '');
});

test('content search finds message text and returns a snippet', async () => {
  const contentMatch = await seedConversation('user-a', 'Beta notes', 'The launch needle is hidden in this reply.');
  await seedConversation('user-a', 'Alpha roadmap', 'A title match without the search term in the body.');

  const result = await conversations.listConversations('user-a', {
    limit: 100,
    offset: 0,
    query: 'needle',
    mode: 'content',
  });

  assert.deepEqual(ids(result), [contentMatch]);
  assert.match(result.rows[0].snippet, /needle/);
});

test('both mode matches a title or a message, and never crosses accounts', async () => {
  const titleMatch = await seedConversation('user-b', 'Quasar plan', 'No match in the body.');
  const contentMatch = await seedConversation('user-b', 'Other plan', 'The quasar appears here.');
  await seedConversation('user-a', 'Quasar secret', 'Another account must stay invisible.');

  const result = await conversations.listConversations('user-b', {
    limit: 100,
    offset: 0,
    query: 'quasar',
    mode: 'both',
  });

  assert.deepEqual(ids(result), [titleMatch, contentMatch].sort());
});

test('the conversations endpoint carries content snippets and search modes', async () => {
  const id = await seedConversation('user-b', 'Pulsar checklist', 'The pulsar signal is definitive.');

  const contentPayload = await callListConversations('user-b', 'pulsar', 'content');
  assert.equal(contentPayload.conversations.length, 1);
  assert.equal(contentPayload.conversations[0].id, id);
  assert.match(contentPayload.conversations[0].snippet, /pulsar/i);

  const titlePayload = await callListConversations('user-b', 'pulsar', 'title');
  assert.equal(titlePayload.conversations.length, 1);
  assert.equal(titlePayload.conversations[0].id, id);
  assert.equal(titlePayload.conversations[0].snippet, '');
});

test('LIKE wildcards in a query are treated as literal text', async () => {
  const literal = await seedConversation('user-a', '100% complete', 'unrelated');
  await seedConversation('user-a', 'Alpha roadmap', 'Another chat that must not match a wildcard.');

  const result = await conversations.listConversations('user-a', {
    limit: 100,
    offset: 0,
    query: '%',
    mode: 'title',
  });

  assert.deepEqual(ids(result), [literal]);
});
