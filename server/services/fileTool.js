const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

// SECURITY: the file tools are scoped to the project workspace. They are
// enabled outside production by default, like the terminal tool, and can be
// turned off explicitly with INITIUM_FILE_TOOLS_ENABLED=false. Anyone who can
// chat with the server can read and change project files while they are on.
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_MAX_READ_BYTES = 200000;
const MAX_WRITE_BYTES = 500000;
const MAX_LIST_ENTRIES = 400;
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules']);

function isFileToolEnabled() {
  const raw = String(process.env.INITIUM_FILE_TOOLS_ENABLED || '').trim().toLowerCase();
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true;
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false;
  return process.env.NODE_ENV !== 'production';
}

function relativeToRoot(target) {
  const relative = path.relative(PROJECT_ROOT, target);
  return relative ? relative.split(path.sep).join('/') : '.';
}

function resolveWorkspacePath(value, fallback) {
  const requested = value == null || value === '' ? fallback : value;
  if (typeof requested !== 'string') throw new Error('path must be a string.');
  const target = path.resolve(PROJECT_ROOT, requested);
  const relative = path.relative(PROJECT_ROOT, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('path must stay inside the project workspace.');
  }
  return target;
}

function assertNotBinary(buffer, displayPath) {
  if (buffer.includes(0)) {
    throw new Error(`${displayPath} looks like a binary file; the file tools only handle text.`);
  }
}

async function readFile(args = {}) {
  const target = resolveWorkspacePath(args.path);
  const displayPath = relativeToRoot(target);
  let stat;
  try {
    stat = await fsp.stat(target);
  } catch {
    throw new Error(`File not found: ${displayPath}`);
  }
  if (stat.isDirectory()) throw new Error(`${displayPath} is a directory; use list_files.`);
  if (!stat.isFile()) throw new Error(`${displayPath} is not a regular file.`);

  const configured = Math.floor(Number(process.env.INITIUM_FILE_MAX_READ_BYTES));
  const maxBytes = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_MAX_READ_BYTES;
  const length = Math.min(stat.size, maxBytes);
  const buffer = Buffer.alloc(length);
  const handle = await fsp.open(target, 'r');
  try {
    await handle.read(buffer, 0, length, 0);
  } finally {
    await handle.close();
  }
  assertNotBinary(buffer, displayPath);
  const content = buffer.toString('utf8');
  return {
    path: displayPath,
    bytes: stat.size,
    lines: content ? content.split('\n').length : 0,
    truncated: stat.size > maxBytes,
    content,
    ...(stat.size > maxBytes
      ? { note: `File is ${stat.size} bytes; only the first ${maxBytes} were returned. Read a smaller file or use run_command to inspect the rest.` }
      : {}),
  };
}

async function writeFile(args = {}) {
  const target = resolveWorkspacePath(args.path);
  const displayPath = relativeToRoot(target);
  if (typeof args.content !== 'string') throw new Error('content must be a string.');
  const bytes = Buffer.byteLength(args.content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) {
    throw new Error(`content is too large (${bytes} bytes; max ${MAX_WRITE_BYTES}). Split the change into smaller files or edits.`);
  }
  let existed = false;
  try {
    const stat = await fsp.stat(target);
    if (stat.isDirectory()) throw new Error(`${displayPath} is a directory; choose a file path.`);
    existed = true;
  } catch (error) {
    if (error && error.message.includes('is a directory')) throw error;
  }
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, args.content, 'utf8');
  return {
    path: displayPath,
    bytes,
    lines: args.content ? args.content.split('\n').length : 0,
    created: !existed,
  };
}

async function editFile(args = {}) {
  const target = resolveWorkspacePath(args.path);
  const displayPath = relativeToRoot(target);
  const find = typeof args.find === 'string' ? args.find : '';
  const replace = typeof args.replace === 'string' ? args.replace : '';
  if (!find) {
    throw new Error('find is required: pass the exact text to replace (include enough surrounding context to make it unique).');
  }

  let original;
  try {
    original = await fsp.readFile(target, 'utf8');
  } catch {
    throw new Error(`File not found: ${displayPath}`);
  }

  const parts = original.split(find);
  const matches = parts.length - 1;
  if (!matches) {
    throw new Error(`The text to replace was not found in ${displayPath}. Read the file again and copy the exact text, including indentation.`);
  }
  const replaceAll = args.all === true;
  if (matches > 1 && !replaceAll) {
    throw new Error(`The text to replace appears ${matches} times in ${displayPath}. Include more surrounding context, or set all=true to replace every occurrence.`);
  }

  const updated = replaceAll ? parts.join(replace) : original.replace(find, () => replace);
  const bytes = Buffer.byteLength(updated, 'utf8');
  if (bytes > MAX_WRITE_BYTES) {
    throw new Error(`The edited file would be too large (${bytes} bytes; max ${MAX_WRITE_BYTES}).`);
  }
  await fsp.writeFile(target, updated, 'utf8');
  return {
    path: displayPath,
    replacements: replaceAll ? matches : 1,
    bytes,
  };
}

async function listFiles(args = {}) {
  const base = resolveWorkspacePath(args.path, '.');
  const baseDisplay = relativeToRoot(base);
  const recursive = args.recursive === true;
  const entries = [];
  let truncated = false;

  async function walk(directory, depth) {
    if (entries.length >= MAX_LIST_ENTRIES) {
      truncated = true;
      return;
    }
    let list;
    try {
      list = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      throw new Error(`Directory not found: ${relativeToRoot(directory)}`);
    }
    list.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    for (const entry of list) {
      if (entries.length >= MAX_LIST_ENTRIES) {
        truncated = true;
        return;
      }
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const target = path.join(directory, entry.name);
      const display = relativeToRoot(target);
      if (entry.isDirectory()) {
        entries.push({ path: display + '/', type: 'directory' });
        if (recursive) await walk(target, depth + 1);
      } else {
        let bytes = null;
        try {
          bytes = (await fsp.stat(target)).size;
        } catch {
          // A file can disappear between readdir and stat; still list it.
        }
        entries.push({ path: display, type: 'file', bytes });
      }
    }
  }

  await walk(base, 0);
  return {
    path: baseDisplay,
    entries,
    truncated,
    ...(truncated ? { note: `Listing stopped at ${MAX_LIST_ENTRIES} entries. List a subdirectory to see the rest.` } : {}),
  };
}

const FILE_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories in the project workspace. Use it to discover the project structure before reading or editing. The .git and node_modules directories are skipped.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory to list, relative to the workspace root. Defaults to the root.' },
          recursive: { type: 'boolean', description: 'List subdirectories recursively. Defaults to false.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text file from the project workspace. Always read an existing file before editing it so the edit matches the real content.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to the workspace root.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create a file, or replace a file\'s entire contents. Use this for new files or full rewrites; use edit_file for small changes to an existing file. Parent directories are created automatically.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to the workspace root.' },
          content: { type: 'string', description: 'The complete new contents of the file.' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace exact text inside an existing file. Read the file first and copy the text to replace exactly, including indentation. When the text occurs more than once, include more context or set all=true.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to the workspace root.' },
          find: { type: 'string', description: 'The exact text to replace.' },
          replace: { type: 'string', description: 'The replacement text. Use an empty string to delete the matched text.' },
          all: { type: 'boolean', description: 'Replace every occurrence instead of failing when the text appears more than once.' },
        },
        required: ['path', 'find', 'replace'],
      },
    },
  },
];

const FILE_TOOL_NAMES = new Set(FILE_TOOL_DEFINITIONS.map((tool) => tool.function.name));

async function runFileTool(name, args = {}) {
  if (!isFileToolEnabled()) throw new Error('File tools are disabled on this server.');
  switch (name) {
    case 'list_files':
      return listFiles(args);
    case 'read_file':
      return readFile(args);
    case 'write_file':
      return writeFile(args);
    case 'edit_file':
      return editFile(args);
    default:
      throw new Error(`Unknown file tool: ${name}`);
  }
}

module.exports = {
  FILE_TOOL_DEFINITIONS,
  FILE_TOOL_NAMES,
  PROJECT_ROOT,
  isFileToolEnabled,
  runFileTool,
  // Exported for tests.
  readFile,
  writeFile,
  editFile,
  listFiles,
};
