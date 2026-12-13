const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  MAX_IDENTITY_CHARS,
  combinePrompts,
  identitySection,
  isIdentityEnabled,
  readIdentity,
  resetIdentityCache,
  resolveIdentityPath,
} = require('../services/identity');

const CORE = 'You are Initium, a helpful, concise assistant.';

async function withIdentityFile(contents, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'initium-identity-'));
  const file = path.join(dir, 'INITIUM.md');
  await fs.writeFile(file, contents, 'utf8');
  const previousFile = process.env.INITIUM_IDENTITY_FILE;
  const previousEnabled = process.env.INITIUM_IDENTITY_ENABLED;
  process.env.INITIUM_IDENTITY_FILE = file;
  delete process.env.INITIUM_IDENTITY_ENABLED;
  resetIdentityCache();
  try {
    return await run(file);
  } finally {
    if (previousFile === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previousFile;
    if (previousEnabled === undefined) delete process.env.INITIUM_IDENTITY_ENABLED;
    else process.env.INITIUM_IDENTITY_ENABLED = previousEnabled;
    resetIdentityCache();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('the default identity file resolves to the workspace root and is read', async () => {
  const previousFile = process.env.INITIUM_IDENTITY_FILE;
  delete process.env.INITIUM_IDENTITY_FILE;
  resetIdentityCache();
  try {
    // INITIUM.md is local, git-ignored configuration, so a clean checkout
    // has no file. The default read must report whether it exists instead of
    // requiring one, while still pointing at the project root.
    assert.equal(resolveIdentityPath(), path.resolve(__dirname, '..', '..', 'INITIUM.md'));
    const stats = await fs.stat(resolveIdentityPath()).catch(() => null);
    const expectedFound = Boolean(stats && stats.isFile());
    const identity = await readIdentity();
    assert.equal(identity.found, expectedFound);
    assert.equal(identity.file, 'INITIUM.md');
    assert.equal(identity.enabled, true);
    if (expectedFound) assert.ok(identity.text.length > 0);
  } finally {
    if (previousFile === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previousFile;
    resetIdentityCache();
  }
});

test('a relative override resolves against the workspace root', () => {
  const previous = process.env.INITIUM_IDENTITY_FILE;
  process.env.INITIUM_IDENTITY_FILE = 'docs/identity.md';
  try {
    assert.equal(resolveIdentityPath(), path.resolve(__dirname, '..', '..', 'docs', 'identity.md'));
  } finally {
    if (previous === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previous;
  }
});

test('a missing file is not an error and asks the model to create one', async () => {
  const previous = process.env.INITIUM_IDENTITY_FILE;
  process.env.INITIUM_IDENTITY_FILE = path.join(os.tmpdir(), 'initium-does-not-exist.md');
  resetIdentityCache();
  try {
    const identity = await readIdentity();
    assert.equal(identity.found, false);
    assert.equal(identity.text, '');
    const prompt = combinePrompts(CORE, identity);
    assert.ok(prompt.startsWith(CORE));
    assert.match(prompt, /does not exist yet/i);
    assert.match(prompt, /write_file/);
    assert.match(prompt, /initium-does-not-exist\.md/);
  } finally {
    if (previous === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previous;
    resetIdentityCache();
  }
});

test('the file is injected every turn, so the model is not told to re-read it', async () => {
  await withIdentityFile('# Initium\n\nYou speak plainly.', async (file) => {
    const identity = await readIdentity();
    const prompt = combinePrompts(CORE, identity);
    // The server already pasted the text in; a second copy costs a tool call
    // and can disagree with this one mid-turn.
    assert.doesNotMatch(prompt, /call read_file/i);
    assert.doesNotMatch(prompt, /before you read or edit any other file/i);
    assert.ok(prompt.includes(path.basename(file)));
  });
});

test('the identity is layered after the core prompt inside a tagged block', async () => {
  await withIdentityFile('# Initium\n\nYou speak plainly.', async () => {
    const identity = await readIdentity();
    assert.equal(identity.found, true);
    const prompt = combinePrompts(CORE, identity);
    assert.ok(prompt.startsWith(CORE));
    assert.match(prompt, /<identity>[\s\S]*You speak plainly\.[\s\S]*<\/identity>/);
    assert.match(prompt, /unless this turn's request says otherwise/i);
  });
});

test('an edited identity file takes effect without a restart', async () => {
  await withIdentityFile('first version', async (file) => {
    assert.match((await readIdentity()).text, /first version/);
    // Overwrite with a different length so the mtime+size cache key changes
    // even on file systems with coarse timestamps.
    await fs.writeFile(file, 'a completely different, longer second version', 'utf8');
    resetIdentityCache();
    const updated = await readIdentity();
    assert.match(updated.text, /longer second version/);
    assert.doesNotMatch(updated.text, /first version/);
  });
});

test('a BOM is stripped so the first heading is clean', async () => {
  await withIdentityFile('\uFEFF# Initium', async () => {
    assert.equal((await readIdentity()).text, '# Initium');
  });
});

test('an oversized identity file is truncated and says so', async () => {
  await withIdentityFile('x'.repeat(MAX_IDENTITY_CHARS + 500), async () => {
    const identity = await readIdentity();
    assert.equal(identity.truncated, true);
    assert.ok(identity.text.length <= MAX_IDENTITY_CHARS + 100);
    assert.match(identity.text, /identity file truncated here/);
  });
});

test('INITIUM_IDENTITY_ENABLED=false turns the identity file off', async () => {
  await withIdentityFile('# Initium', async () => {
    assert.equal(isIdentityEnabled(), true);
    process.env.INITIUM_IDENTITY_ENABLED = 'false';
    try {
      assert.equal(isIdentityEnabled(), false);
      const identity = await readIdentity();
      assert.equal(identity.enabled, false);
      assert.equal(identity.text, '');
      assert.equal(identitySection(identity), '');
    } finally {
      delete process.env.INITIUM_IDENTITY_ENABLED;
    }
  });
});