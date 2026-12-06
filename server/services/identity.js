// The identity file is how the assistant wakes up knowing who it is. It lives
// in the project root as INITIUM.md, is read once per turn, and is cached by
// path + mtime + size so editing it takes effect on the next message without
// restarting the server.
//
// This is server-owned configuration, not user input: the file is authored by
// the operator of the host, so it is enabled everywhere (including
// production) unless INITIUM_IDENTITY_ENABLED=false is set explicitly.
const fs = require('fs/promises');
const path = require('path');
const { isFileToolEnabled } = require('./fileTool');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_IDENTITY_FILE = 'INITIUM.md';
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
  let stats;
  try {
    stats = await fs.stat(file);
  } catch {
    // A missing file is a normal state, not an error: the assistant simply has
    // no identity file and runs on the built-in prompt alone.
    cache = { key: null, value: null };
    return emptyIdentity(file);
  }
  if (!stats.isFile()) {
    cache = { key: null, value: null };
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

// Every turn starts with the file on disk, not with a remembered copy: the
// model is told to go and read it itself before it reads or edits anything
// else. The copy below is the safety net for a turn that skips that step, and
// the same instruction is what makes a rewritten INITIUM.md take effect on the
// next message instead of drifting for the rest of the conversation.
function identityReadFirstRule(file) {
  return `Every turn starts with your identity file: before you read or edit any other file, before you answer, call read_file with path "${file}" and follow what it says now. Work from that file, not from this copy and not from how you behaved in earlier turns — the operator may have rewritten it since.`;
}

// A missing file is not the assistant's problem to ignore: nobody has written
// an identity yet, so the first job of the turn is to create one.
function identityAuthoringRule(file) {
  return `Your identity file (${file}) does not exist yet. Before you do the user's work, create it with write_file at path "${file}": who you are, how you speak, how you work here. Ask the user what belongs in it if that is unclear, then create the file and start following it in the same turn. A missing identity file never means "no identity": it means write one.`;
}

// The identity is coherent with the built-in prompt rather than a replacement
// for it: the app still needs its tool and reply-format instructions. The one
// precedence rule stated to the model is that the user's explicit request for
// this turn wins, so an old note cannot override a direct instruction.
function identitySection(identity) {
  if (!identity) return '';
  const file = identity.file || DEFAULT_IDENTITY_FILE;
  const readFirst = isFileToolEnabled() ? `\n\n${identityReadFirstRule(file)}` : '';

  if (!identity.text) {
    if (identity.enabled === false) return '';
    const authoring = isFileToolEnabled()
      ? identityAuthoringRule(file)
      : `Your identity file (${file}) does not exist and file tools are disabled here, so you cannot create it. Tell the user that, and run on the built-in instructions until the operator writes the file.`;
    return authoring;
  }

  return `Your identity file (${file}) follows. It describes who you are, how you speak and how you work here. Live by it, and keep it in mind unless the user's explicit request for this turn says otherwise.\n\n`
    + `<identity>\n${identity.text}\n</identity>${readFirst}`;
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
  isIdentityEnabled,
  resolveIdentityPath,
  readIdentity,
  identitySection,
  combinePrompts,
  buildSystemPrompt,
  resetIdentityCache,
};
