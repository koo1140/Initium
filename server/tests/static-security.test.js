const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.NODE_ENV = 'test';

const createApp = require('../app');
const migrate = require('../db/migrate');

async function withServer(run) {
  await migrate();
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

test('only the public tree is reachable', async () => {
  await withServer(async (base) => {
    for (const blocked of [
      '/data/initium.db',
      '/%64ata/initium.db',
      '/server/app.js',
      '//server/app.js',
      '/package.json',
      '/.env',
      '/%2eenv',
      '/node_modules/express/package.json',
    ]) {
      const response = await fetch(base + blocked, { redirect: 'manual' });
      assert.notEqual(response.status, 200, blocked + ' should not be served');
    }

    const css = await fetch(base + '/style.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') || '', /text\/css/);

    const chat = await fetch(base + '/chat.html', { redirect: 'manual' });
    assert.equal(chat.status, 302);
    assert.match(chat.headers.get('location') || '', /login/);
  });
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});
