// The identity file is how the assistant wakes up knowing who it is. It lives
// in the project root as INITIUM.md, is read once per turn, and is cached by
// path + mtime + size so editing it takes effect on the next message without
// restarting the server. A missing working copy is restored from the shipped
// archive/INITIUM.md, which is also what "reset personality" copies back.
//
// This is server-owned configuration, not user input: the file is authored by
// the operator of the host, so it is enabled everywhere (including
// production) unless INITIUM_IDENTITY_ENABLED=false is set explicitly.
const fs = require('fs/promises');
const path = require('path');
const { isFileToolEnabled } = require('./fileTool');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_IDENTITY_FILE = 'INITIUM.md';
// The default identity ships with the repo; the working copy is git-ignored so
// personal notes never conflict on a pull. The archive is the base to start
// from and the source for "reset personality".
const DEFAULT_ARCHIVE_FILE = path.join('archive', 'INITIUM.md');
// An identity is meant to be read, not to eat the context window. Anything
// longer is cut, and the model is told that it was.
const MAX_IDENTITY_CHARS = 24000;

let cache = { key: null, value: null };

function isIdentityEnabled() {
  const configured = String(process.env.INITIUM_IDENTITY_ENABLED || '').trim().toLowerCase();
  return configured !== 'false' && configured !== '0' && configured !== 'off';
}

// A relative path is resolved against the workspace root so the default
// (INITIUM.md) needs no configuration at all.
function resolveIdentityPath() {
  const configured = String(process.env.INITIUM_IDENTITY_FILE || '').trim();
  if (!configured) return path.join(WORKSPACE_ROOT, DEFAULT_IDENTITY_FILE);
  return path.resolve(WORKSPACE_ROOT, configured);
}

// The archive is server-owned as well. It is only a template: editing the
// working identity never touches it, so a reset stays predictable.
function resolveArchivePath() {
  const configured = String(process.env.INITIUM_IDENTITY_ARCHIVE || '').trim();
  if (!configured) return path.join(WORKSPACE_ROOT, DEFAULT_ARCHIVE_FILE);
  return path.resolve(WORKSPACE_ROOT, configured);
}

async function statsIfFile(file) {
  try {
    const stats = await fs.stat(file);
    return stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

// A fresh checkout has no working identity, so restore the archived default
// before the turn reads it. "wx" makes the write a no-op if another turn won
// the race and created the file first; a read-only host simply keeps running
// on the built-in prompt.
async function seedFromArchive(file) {
  const archive = resolveArchivePath();
  if (path.resolve(file) === path.resolve(archive)) return false;
  if (!await statsIfFile(archive)) return false;
  try {
    const text = await fs.readFile(archive, 'utf8');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text, { encoding: 'utf8', flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

function emptyIdentity(file, overrides) {
  return {
    text: '',
    file: file ? path.basename(file) : null,
    path: file,
    found: false,
    bytes: 0,
    truncated: false,
    enabled: true,
    ...overrides,
  };
}

async function readIdentity() {
  if (!isIdentityEnabled()) {
    return emptyIdentity(resolveIdentityPath(), { enabled: false });
  }

  const file = resolveIdentityPath();
  let stats = await statsIfFile(file);
  if (!stats) {
    // A missing working copy is the normal first run, not an error: start from
    // the archived default. If there is no archive either, the assistant runs
    // on the built-in prompt alone.
    cache = { key: null, value: null };
    if (await seedFromArchive(file)) stats = await statsIfFile(file);
  }
  if (!stats) {
    return emptyIdentity(file);
  }

  const key = `${file}|${stats.mtimeMs}|${stats.size}`;
  if (cache.key === key && cache.value) return cache.value;

  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch {
    return emptyIdentity(file);
  }

  // Editors on Windows like to add a BOM; it would otherwise sit in the prompt
  // as a stray character before the first heading.
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  const truncated = cleaned.length > MAX_IDENTITY_CHARS;
  const text = truncated
    ? `${cleaned.slice(0, MAX_IDENTITY_CHARS).trimEnd()}\n\n(identity file truncated here)`
    : cleaned;

  const value = {
    text,
    file: path.basename(file),
    path: file,
    found: true,
    bytes: stats.size,
    truncated,
    enabled: true,
  };
  cache = { key, value };
  return value;
}

// Reset is deliberately a plain overwrite: whatever the user wrote in the
// working file is replaced by the shipped default, and the next turn reads it
// immediately because the cache is dropped here.
async function resetIdentityFromArchive() {
  if (!isIdentityEnabled()) {
    const error = new Error('The identity file is turned off, so it cannot be reset.');
    error.code = 'IDENTITY_DISABLED';
    throw error;
  }

  const archive = resolveArchivePath();
  const archiveStats = await statsIfFile(archive);
  if (!archiveStats) {
    const error = new Error('The archived identity file is missing, so there is nothing to restore.');
    error.code = 'IDENTITY_ARCHIVE_MISSING';
    throw error;
  }

  const file = resolveIdentityPath();
  const text = await fs.readFile(archive, 'utf8');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text, 'utf8');
  resetIdentityCache();
  return readIdentity();
}

// A missing file is not the assistant's problem to ignore: nobody has written
// an identity yet, so the first job of the turn is to create one.
function identityAuthoringRule(file) {
  return `Your identity file (${file}) does not exist yet. Create it with write_file before doing the user's work: who you are, how you speak, how you work here. Ask the user what belongs in it if that is unclear, then create it and follow it in the same turn. A missing file never means "no identity": it means write one.`;
}

// The identity is layered on top of the built-in prompt, not instead of it:
// the app still needs its tool and reply-format instructions. The one
// precedence rule stated to the model is that this turn's request wins, so an
// old note cannot override a direct instruction.
function identitySection(identity) {
  if (!identity) return '';
  const file = identity.file || DEFAULT_IDENTITY_FILE;

  if (!identity.text) {
    if (identity.enabled === false) return '';
    return isFileToolEnabled()
      ? identityAuthoringRule(file)
      : `Your identity file (${file}) does not exist and file tools are disabled, so you cannot create it. Tell the user, and run on the built-in instructions until the operator writes the file.`;
  }

  return `Your identity file (${file}) follows: who you are, how you speak, how you work here. Live by it unless this turn's request says otherwise.\n\n`
    + `<identity>\n${identity.text}\n</identity>`;
}

function combinePrompts(corePrompt, identity) {
  const section = identitySection(identity);
  const core = String(corePrompt || '').trim();
  if (!section) return core;
  return core ? `${core}\n\n${section}` : section;
}

// Convenience for callers that only want the finished prompt.
async function buildSystemPrompt(corePrompt) {
  const identity = await readIdentity();
  return combinePrompts(corePrompt, identity);
}

// Test hook: drops the mtime cache so a rewritten file is definitely re-read.
function resetIdentityCache() {
  cache = { key: null, value: null };
}

module.exports = {
  MAX_IDENTITY_CHARS,
  DEFAULT_IDENTITY_FILE,
  DEFAULT_ARCHIVE_FILE,
  isIdentityEnabled,
  resolveIdentityPath,
  resolveArchivePath,
  readIdentity,
  resetIdentityFromArchive,
  identitySection,
  combinePrompts,
  buildSystemPrompt,
  resetIdentityCache,
};
