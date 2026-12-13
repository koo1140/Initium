const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-identity-api-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.OPENCODE_API_KEY = '';
process.env.INITIUM_FILE_TOOLS_ENABLED = 'false';
process.env.INITIUM_SHELL_ENABLED = 'false';
process.env.INITIUM_WEB_TOOL_ENABLED = 'false';

const DEFAULT_TEXT = '# Initium\n\nYou are **Initium**.\n\n- (nothing recorded yet)\n';
const identityFile = path.join(tempDir, 'INITIUM.md');
const archiveFile = path.join(tempDir, 'archive', 'INITIUM.md');
fs.mkdirSync(path.dirname(archiveFile), { recursive: true });
fs.writeFileSync(archiveFile, DEFAULT_TEXT, 'utf8');
process.env.INITIUM_IDENTITY_FILE = identityFile;
process.env.INITIUM_IDENTITY_ARCHIVE = archiveFile;

const db = require('../db/client');
const migrate = require('../db/migrate');
const createApp = require('../app');
const { resetIdentityCache } = require('../services/identity');

const SESSION_ID = 'identity-reset-session';
const USER_ID = 'identity-reset-user';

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
    args: [USER_ID, 'identity-user', 'x'],
  });
  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [SESSION_ID, USER_ID, new Date(Date.now() + 3600000).toISOString()],
  });
  fs.writeFileSync(identityFile, '# Mine\n\nPersonal notes.\n', 'utf8');
  resetIdentityCache();
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('resetting the identity requires a session and restores the archive', async () => {
  await withServer(async (base) => {
    const anonymous = await fetch(base + '/api/chat/identity/reset', { method: 'POST' });
    assert.equal(anonymous.status, 401);

    const response = await fetch(base + '/api/chat/identity/reset', {
      method: 'POST',
      headers: { Cookie: `initium-session=${SESSION_ID}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.identity.file, 'INITIUM.md');
    assert.equal(fs.readFileSync(identityFile, 'utf8'), DEFAULT_TEXT);
  });
});

test('a missing archive answers 404 and a disabled identity answers 409', async () => {
  await withServer(async (base) => {
    const headers = { Cookie: `initium-session=${SESSION_ID}` };
    const previousArchive = process.env.INITIUM_IDENTITY_ARCHIVE;
    process.env.INITIUM_IDENTITY_ARCHIVE = path.join(tempDir, 'missing-archive.md');
    try {
      const missing = await fetch(base + '/api/chat/identity/reset', { method: 'POST', headers });
      assert.equal(missing.status, 404);
      assert.match((await missing.json()).error, /archived identity file is missing/i);
    } finally {
      process.env.INITIUM_IDENTITY_ARCHIVE = previousArchive;
    }

    process.env.INITIUM_IDENTITY_ENABLED = 'false';
    try {
      const disabled = await fetch(base + '/api/chat/identity/reset', { method: 'POST', headers });
      assert.equal(disabled.status, 409);
      assert.match((await disabled.json()).error, /turned off/i);
    } finally {
      delete process.env.INITIUM_IDENTITY_ENABLED;
    }
  });
});
