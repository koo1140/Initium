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
  resetIdentityFromArchive,
  resolveArchivePath,
  resolveIdentityPath,
} = require('../services/identity');

const CORE = 'You are Initium, a helpful, concise assistant.';
const DEFAULT_TEXT = '# Initium\n\nYou are **Initium**.\n\n## Notes\n\n- (nothing recorded yet)\n';

// Every test gets its own working identity and archive. The archive is only
// written when a test passes one, so a missing archive stays missing instead
// of quietly picking up the repo's real archive.
async function withIdentityEnv(options, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'initium-identity-'));
  const file = path.join(dir, 'INITIUM.md');
  const archive = path.join(dir, 'archive', 'INITIUM.md');
  if (typeof options.identity === 'string') await fs.writeFile(file, options.identity, 'utf8');
  if (typeof options.archive === 'string') {
    await fs.mkdir(path.dirname(archive), { recursive: true });
    await fs.writeFile(archive, options.archive, 'utf8');
  }

  const previous = {
    file: process.env.INITIUM_IDENTITY_FILE,
    archive: process.env.INITIUM_IDENTITY_ARCHIVE,
    enabled: process.env.INITIUM_IDENTITY_ENABLED,
  };
  process.env.INITIUM_IDENTITY_FILE = file;
  process.env.INITIUM_IDENTITY_ARCHIVE = archive;
  delete process.env.INITIUM_IDENTITY_ENABLED;
  resetIdentityCache();
  try {
    return await run({ dir, file, archive });
  } finally {
    if (previous.file === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previous.file;
    if (previous.archive === undefined) delete process.env.INITIUM_IDENTITY_ARCHIVE;
    else process.env.INITIUM_IDENTITY_ARCHIVE = previous.archive;
    if (previous.enabled === undefined) delete process.env.INITIUM_IDENTITY_ENABLED;
    else process.env.INITIUM_IDENTITY_ENABLED = previous.enabled;
    resetIdentityCache();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('the default identity and archive paths resolve to the workspace root', () => {
  const previousFile = process.env.INITIUM_IDENTITY_FILE;
  const previousArchive = process.env.INITIUM_IDENTITY_ARCHIVE;
  delete process.env.INITIUM_IDENTITY_FILE;
  delete process.env.INITIUM_IDENTITY_ARCHIVE;
  try {
    assert.equal(resolveIdentityPath(), path.resolve(__dirname, '..', '..', 'INITIUM.md'));
    assert.equal(resolveArchivePath(), path.resolve(__dirname, '..', '..', 'archive', 'INITIUM.md'));
  } finally {
    if (previousFile === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previousFile;
    if (previousArchive === undefined) delete process.env.INITIUM_IDENTITY_ARCHIVE;
    else process.env.INITIUM_IDENTITY_ARCHIVE = previousArchive;
  }
});

test('a relative override resolves against the workspace root', () => {
  const previousFile = process.env.INITIUM_IDENTITY_FILE;
  const previousArchive = process.env.INITIUM_IDENTITY_ARCHIVE;
  process.env.INITIUM_IDENTITY_FILE = 'docs/identity.md';
  process.env.INITIUM_IDENTITY_ARCHIVE = 'docs/default-identity.md';
  try {
    assert.equal(resolveIdentityPath(), path.resolve(__dirname, '..', '..', 'docs', 'identity.md'));
    assert.equal(resolveArchivePath(), path.resolve(__dirname, '..', '..', 'docs', 'default-identity.md'));
  } finally {
    if (previousFile === undefined) delete process.env.INITIUM_IDENTITY_FILE;
    else process.env.INITIUM_IDENTITY_FILE = previousFile;
    if (previousArchive === undefined) delete process.env.INITIUM_IDENTITY_ARCHIVE;
    else process.env.INITIUM_IDENTITY_ARCHIVE = previousArchive;
  }
});

test('a missing working copy starts from the archived identity', async () => {
  await withIdentityEnv({ archive: DEFAULT_TEXT }, async ({ file }) => {
    const identity = await readIdentity();
    assert.equal(identity.found, true);
    assert.equal(identity.file, 'INITIUM.md');
    assert.match(identity.text, /You are \*\*Initium\*\*/);
    assert.equal(await fs.readFile(file, 'utf8'), DEFAULT_TEXT);
  });
});

test('an existing working copy is never overwritten by the archive', async () => {
  await withIdentityEnv({ identity: '# Mine\n\nSpeak like a pirate.', archive: DEFAULT_TEXT }, async () => {
    const identity = await readIdentity();
    assert.equal(identity.text, '# Mine\n\nSpeak like a pirate.');
  });
});

test('a missing file with no archive is not an error and asks the model to create one', async () => {
  await withIdentityEnv({}, async () => {
    const identity = await readIdentity();
    assert.equal(identity.found, false);
    assert.equal(identity.text, '');
    const prompt = combinePrompts(CORE, identity);
    assert.ok(prompt.startsWith(CORE));
    assert.match(prompt, /does not exist yet/i);
    assert.match(prompt, /write_file/);
    assert.match(prompt, /INITIUM\.md/);
  });
});

test('the file is injected every turn, so the model is not told to re-read it', async () => {
  await withIdentityEnv({ identity: '# Initium\n\nYou speak plainly.' }, async ({ file }) => {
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
  await withIdentityEnv({ identity: '# Initium\n\nYou speak plainly.' }, async () => {
    const identity = await readIdentity();
    assert.equal(identity.found, true);
    const prompt = combinePrompts(CORE, identity);
    assert.ok(prompt.startsWith(CORE));
    assert.match(prompt, /<identity>[\s\S]*You speak plainly\.[\s\S]*<\/identity>/);
    assert.match(prompt, /unless this turn's request says otherwise/i);
  });
});

test('an edited identity file takes effect without a restart', async () => {
  await withIdentityEnv({ identity: 'first version' }, async ({ file }) => {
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
  await withIdentityEnv({ identity: '\uFEFF# Initium' }, async () => {
    assert.equal((await readIdentity()).text, '# Initium');
  });
});

test('an oversized identity file is truncated and says so', async () => {
  await withIdentityEnv({ identity: 'x'.repeat(MAX_IDENTITY_CHARS + 500) }, async () => {
    const identity = await readIdentity();
    assert.equal(identity.truncated, true);
    assert.ok(identity.text.length <= MAX_IDENTITY_CHARS + 100);
    assert.match(identity.text, /identity file truncated here/);
  });
});

test('INITIUM_IDENTITY_ENABLED=false turns the identity file off', async () => {
  await withIdentityEnv({ identity: '# Initium', archive: DEFAULT_TEXT }, async () => {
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

test('a reset replaces the working identity with the archived default', async () => {
  await withIdentityEnv({ identity: '# Mine\n\nPersonal notes.', archive: DEFAULT_TEXT }, async ({ file }) => {
    assert.match((await readIdentity()).text, /Personal notes/);
    const restored = await resetIdentityFromArchive();
    assert.equal(restored.found, true);
    assert.equal(restored.text, DEFAULT_TEXT.trim());
    assert.equal(await fs.readFile(file, 'utf8'), DEFAULT_TEXT);
    // The cache was dropped, so the next read is the restored text too.
    assert.equal((await readIdentity()).text, DEFAULT_TEXT.trim());
  });
});

test('a reset without an archive fails cleanly', async () => {
  await withIdentityEnv({ identity: '# Mine\n\nPersonal notes.' }, async () => {
    await assert.rejects(resetIdentityFromArchive(), (error) => {
      assert.equal(error.code, 'IDENTITY_ARCHIVE_MISSING');
      return true;
    });
  });
});

test('a reset is refused while the identity file is disabled', async () => {
  await withIdentityEnv({ identity: '# Mine\n\nPersonal notes.', archive: DEFAULT_TEXT }, async () => {
    process.env.INITIUM_IDENTITY_ENABLED = 'false';
    await assert.rejects(resetIdentityFromArchive(), (error) => {
      assert.equal(error.code, 'IDENTITY_DISABLED');
      return true;
    });
  });
});
