const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-profile-history-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.OPENCODE_API_KEY = '';
process.env.INITIUM_FILE_TOOLS_ENABLED = 'false';
process.env.INITIUM_SHELL_ENABLED = 'false';
process.env.INITIUM_WEB_TOOL_ENABLED = 'false';

const db = require('../db/client');
const migrate = require('../db/migrate');
const createApp = require('../app');

const SESSION_ID = 'profile-history-session';
const USER_ID = 'profile-history-user';
const COOKIE = `initium-session=${SESSION_ID}`;

function image(index) {
  return 'data:image/png;base64,AAAA' + index;
}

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
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [USER_ID, 'profile-history-user', 'x'],
  });
  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [SESSION_ID, USER_ID, new Date(Date.now() + 3600000).toISOString()],
  });
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('profile photo history keeps the five previous photos and supports switching back', async () => {
  await withServer(async (base) => {
    const put = (profileImage, historyItem) => fetch(base + '/api/auth/profile-image', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: COOKIE },
      body: JSON.stringify(historyItem ? { profileImage, historyItem } : { profileImage }),
    });
    const getHistory = async () => {
      const response = await fetch(base + '/api/auth/profile-image/history', { headers: { Cookie: COOKIE } });
      assert.equal(response.status, 200);
      return (await response.json()).profileImageHistory;
    };

    assert.deepEqual(await getHistory(), []);

    for (let index = 1; index <= 7; index += 1) {
      const response = await put(image(index));
      assert.equal(response.status, 200);
    }
    assert.deepEqual(await getHistory(), [image(6), image(5), image(4), image(3), image(2)]);

    const switched = await put(image(4), image(4));
    assert.equal(switched.status, 200);
    assert.deepEqual(await getHistory(), [image(7), image(6), image(5), image(3), image(2)]);

    const removed = await put(null);
    assert.equal(removed.status, 200);
    assert.deepEqual(await getHistory(), [image(4), image(7), image(6), image(5), image(3)]);
  });
});
