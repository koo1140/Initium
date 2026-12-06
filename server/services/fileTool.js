const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

// SECURITY: the file tools are scoped to the project workspace. They are
// enabled outside production by default, like the terminal tool, and can be
// turned off explicitly with INITIUM_FILE_TOOLS_ENABLED=false. Anyone who can
// chat with the server can read and change project files while they are on.
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_MAX_READ_BYTES = 200000;
// Guards how much text the model may hand back in one call (a full rewrite, or
// the replacement half of an edit). It is deliberately NOT a cap on the size
// of the file being edited: a small change to a large file writes a large
// result, and refusing that would make big files uneditable.
const MAX_WRITE_BYTES = 500000;
// These two are defaults, not walls: a call can raise them with max_bytes
// (read_file) or limit (list_files). The ceilings exist only so a single call
// cannot pull an unbounded amount into memory.
const MAX_READ_BYTES_CEILING = 20 * 1024 * 1024;
const MAX_LIST_ENTRIES = 400;
const MAX_LIST_ENTRIES_CEILING = 5000;
// read_file around= defaults: a couple of lines above and below is usually
// enough to see the shape of the code being changed.
const DEFAULT_CONTEXT_LINES = 3;
const MAX_CONTEXT_LINES_CEILING = 200;
// grep: how many matches and how many files one call may return.
const DEFAULT_GREP_MATCHES = 100;
const MAX_GREP_MATCHES_CEILING = 2000;
const MAX_GREP_FILE_BYTES = 2 * 1024 * 1024;
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules']);

function requestedCount(value) {
  if (value == null || value === '') return null;
  const count = Math.floor(Number(value));
  return Number.isFinite(count) && count > 0 ? count : null;
}

function resolveReadLimit(value) {
  const configured = requestedCount(process.env.INITIUM_FILE_MAX_READ_BYTES);
  const limit = requestedCount(value) ?? configured ?? DEFAULT_MAX_READ_BYTES;
  if (limit > MAX_READ_BYTES_CEILING) {
    throw new Error(`max_bytes is too large (${limit}; the ceiling is ${MAX_READ_BYTES_CEILING}). Read the file in line windows with offset and limit instead.`);
  }
  return limit;
}

function resolveListLimit(value) {
  const limit = requestedCount(value) ?? MAX_LIST_ENTRIES;
  if (limit > MAX_LIST_ENTRIES_CEILING) {
    throw new Error(`limit is too large (${limit}; the ceiling is ${MAX_LIST_ENTRIES_CEILING}). List a subdirectory instead.`);
  }
  return limit;
}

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

  // A large file cannot be returned in one call by default, so it can be
  // walked in windows one line at a time instead of being cut off with no way
  // to see the rest. max_bytes raises the per-call cap when a caller really
  // does want the whole file.
  const maxBytes = resolveReadLimit(args.max_bytes);
  const aroundLine = requestedLine(args.around);
  const wantsWindow = aroundLine != null
    || Number.isFinite(Number(args.offset))
    || Number.isFinite(Number(args.limit));

  if (wantsWindow) {
    const text = await fsp.readFile(target, 'utf8');
    assertNotBinary(Buffer.from(text, 'utf8'), displayPath);
    const allLines = text.split('\n');
    let contextLines = Math.floor(Number(args.context));
    if (!Number.isFinite(contextLines) || contextLines < 0) contextLines = DEFAULT_CONTEXT_LINES;
    if (contextLines > MAX_CONTEXT_LINES_CEILING) {
      throw new Error(`context is too large (${contextLines}; the ceiling is ${MAX_CONTEXT_LINES_CEILING} lines). Read a wider window with offset and limit instead.`);
    }
    // around is the surgical read: one named line plus its neighbourhood, so
    // a huge file can be inspected where the change belongs instead of from
    // the first line.
    const startLine = aroundLine != null
      ? Math.max(1, aroundLine - contextLines)
      : Math.max(1, Math.floor(Number(args.offset)) || 1);
    const lineCount = aroundLine != null
      ? (aroundLine + contextLines) - startLine + 1
      : Math.floor(Number(args.limit));
    const windowLines = Number.isFinite(lineCount) && lineCount > 0
      ? allLines.slice(startLine - 1, startLine - 1 + lineCount)
      : allLines.slice(startLine - 1);
    let content = windowLines.join('\n');
    const cutByBytes = Buffer.byteLength(content, 'utf8') > maxBytes;
    if (cutByBytes) content = content.slice(0, maxBytes);
    let endLine = startLine + windowLines.length - 1;
    // When the byte cap cuts a window short, the reported end line must match
    // what was actually returned or the next offset would skip lines.
    if (cutByBytes) endLine = startLine + content.split('\n').length - 1;
    const more = endLine < allLines.length;
    return {
      path: displayPath,
      bytes: stat.size,
      lines: allLines.length,
      content,
      truncated: more || cutByBytes,
      offset: startLine,
      endLine,
      maxBytes,
      ...(aroundLine != null ? { around: aroundLine, context: contextLines } : {}),
      ...(more || cutByBytes
        ? {
          // A byte cut is reported first: the same offset with a smaller limit
          // would never make progress, so the next step is more bytes.
          note: cutByBytes
            ? `Line ${endLine} was cut at ${maxBytes} bytes mid-line. Read again with offset=${endLine} and a larger max_bytes; lines ${endLine + 1}-${allLines.length} follow it.`
            : `Lines ${startLine}-${endLine} of ${allLines.length}. Read again with offset=${endLine + 1} for the rest, or raise max_bytes.`,
        }
        : {}),
    };
  }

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
    maxBytes,
    truncated: stat.size > maxBytes,
    content,
    ...(stat.size > maxBytes
      ? {
        note: `File is ${stat.size} bytes; only the first ${maxBytes} were returned. `
          + 'Read the rest in line windows with offset (1-based first line) and limit (line count), '
          + 'or call again with a larger max_bytes.',
      }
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

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

// Models cannot see line endings, and a file written on Windows is CRLF while
// the text they copy back is LF. Comparing raw strings turns that invisible
// difference into "the text was not found". So an exact match is tried first,
// then a match after normalising line endings - and the replacement is
// written in whichever convention the file already uses.
//
// Before giving up, a line-by-line comparison ignores indentation as well:
// a model that copied a block with the wrong leading whitespace still gets
// the right region, and the replacement brings its own indentation with it.
// Trailing spaces are never treated as significant either way.
function matchByLines(lines, find) {
  const wanted = find.replace(/\r\n/g, '\n').replace(/[ \t]+$/, '').split('\n');
  if (!wanted.length || wanted.length > lines.length) return null;
  const target = wanted.map((line) => line.trimStart());
  const starts = [];
  for (let start = 0; start + wanted.length <= lines.length; start += 1) {
    let matched = true;
    for (let index = 0; index < wanted.length; index += 1) {
      if (lines[start + index].replace(/[ \t]+$/, '').trimStart() !== target[index]) {
        matched = false;
        break;
      }
    }
    if (matched) starts.push(start);
  }
  return starts.length ? { starts, wanted } : null;
}

function findMatch(original, find) {
  if (original.includes(find)) {
    return { text: find, lineEnding: null, normalized: false, loose: false };
  }
  const hasCrlf = original.includes('\r\n');
  const usesCrlf = hasCrlf && find.includes('\n') && !find.includes('\r\n');
  const lineEnding = usesCrlf ? '\r\n' : null;
  const searchText = usesCrlf ? original.replace(/\r\n/g, '\n') : original;
  const searchFind = usesCrlf ? find.replace(/\r\n/g, '\n') : find;

  if (!searchFind.includes('\n')) return null;
  if (searchText.includes(searchFind)) {
    return { text: searchFind, lineEnding, normalized: usesCrlf, loose: false };
  }

  const byLines = matchByLines(searchText.split('\n'), searchFind);
  if (!byLines) return null;
  const lineText = byLines.starts
    .map((start) => searchText.split('\n').slice(start, start + byLines.wanted.length).join('\n'))
    .filter((text) => countOccurrences(searchText, text) === 1);
  if (lineText.length !== 1) {
    // Several regions differ only by indentation: replacing the first one
    // would be a guess. Report it instead, and let the caller add context.
    if (lineText.length > 1) {
      return { text: null, lineEnding, normalized: usesCrlf, loose: true, ambiguous: true };
    }
    return null;
  }
  return { text: lineText[0], lineEnding, normalized: usesCrlf, loose: true };
}

function requestedLine(value) {
  const line = Math.floor(Number(value));
  return Number.isFinite(line) && line > 0 ? line : null;
}

// The surgical path: name the lines instead of copying them. Indentation,
// line endings and surrounding context all stay untouched because only the
// named range is rewritten, which is what makes a one-line change to a big
// file safe without reading the whole thing back first.
async function replaceLineRange({ target, displayPath, original, replace, startLine, endLine }) {
  const lineEnding = original.includes('\r\n') ? '\r\n' : null;
  const lines = lineEnding ? original.split('\r\n') : original.split('\n');
  if (startLine > lines.length) {
    throw new Error(`${displayPath} has ${lines.length} lines; start_line ${startLine} is past the end.`);
  }
  if (endLine < startLine) {
    throw new Error(`end_line (${endLine}) must not be before start_line (${startLine}).`);
  }
  if (endLine > lines.length) {
    throw new Error(`${displayPath} has ${lines.length} lines; end_line ${endLine} is past the end.`);
  }

  const replacementLines = replace === '' ? [] : replace.replace(/\r\n/g, '\n').split('\n');
  const removedLines = endLine - startLine + 1;
  lines.splice(startLine - 1, removedLines, ...replacementLines);
  const updated = lines.join(lineEnding || '\n');

  const bytes = Buffer.byteLength(updated, 'utf8');
  await fsp.writeFile(target, updated, 'utf8');
  return {
    path: displayPath,
    replacements: 1,
    replacedRange: { startLine, endLine, removedLines, addedLines: replacementLines.length },
    bytes,
    lines: lines.length,
    ...(lineEnding ? { note: 'Only the named lines changed; the file kept its CRLF line endings.' } : {}),
  };
}

async function editFile(args = {}) {
  const target = resolveWorkspacePath(args.path);
  const displayPath = relativeToRoot(target);
  const find = typeof args.find === 'string' ? args.find : '';
  const replace = typeof args.replace === 'string' ? args.replace : '';
  const rangeStart = requestedLine(args.start_line);
  const rangeEnd = requestedLine(args.end_line) || rangeStart;
  if (!find && !rangeStart) {
    throw new Error('find is required: pass the exact text to replace (include enough surrounding context to make it unique), or start_line (and optionally end_line) to replace a line range.');
  }

  let original;
  try {
    original = await fsp.readFile(target, 'utf8');
  } catch {
    throw new Error(`File not found: ${displayPath}`);
  }

  // The size cap applies to the text the model supplied, not to the file it
  // is changing: a small edit to a large file is a perfectly normal edit.
  const findBytes = Buffer.byteLength(find, 'utf8');
  const replaceBytes = Buffer.byteLength(replace, 'utf8');
  if (findBytes > MAX_WRITE_BYTES || replaceBytes > MAX_WRITE_BYTES) {
    throw new Error(`The find or replace text is too large (max ${MAX_WRITE_BYTES} bytes each). Split the change into smaller edits.`);
  }

  if (rangeStart && !find) {
    return replaceLineRange({ target, displayPath, original, replace, startLine: rangeStart, endLine: rangeEnd });
  }

  const match = findMatch(original, find);
  if (match && match.ambiguous) {
    throw new Error(`The text to replace appears in more than one place in ${displayPath} when indentation is ignored. Include more surrounding context, pass start_line with end_line, or set all=true.`);
  }
  if (!match) {
    throw new Error(`The text to replace was not found in ${displayPath}. Read the file again and copy the exact text, or pass start_line and end_line to edit by line number.`);
  }

  // The search runs on the normalised text when the file is CRLF, so the
  // replacement is normalised too: it goes back into the file with that
  // file's own line endings.
  const searchText = match.normalized ? original.replace(/\r\n/g, '\n') : original;
  const matches = countOccurrences(searchText, match.text);
  const replaceAll = args.all === true;
  if (matches > 1 && !replaceAll) {
    throw new Error(`The text to replace appears ${matches} times in ${displayPath}. Include more surrounding context, or set all=true to replace every occurrence.`);
  }

  const replacedText = replace.replace(/\r\n/g, '\n');
  const edited = replaceAll
    ? searchText.split(match.text).join(replacedText)
    : searchText.replace(match.text, () => replacedText);
  // A normalized search ran on an all-LF copy of the file, so the result is
  // put back the way the file came: same endings everywhere, or the whole
  // file would silently flip to LF on a one-line edit.
  const updated = match.lineEnding ? edited.replace(/\n/g, match.lineEnding) : edited;

  const bytes = Buffer.byteLength(updated, 'utf8');
  await fsp.writeFile(target, updated, 'utf8');
  const notes = [];
  if (match.normalized) notes.push('Matched across CRLF/LF line endings; the file kept its own line endings.');
  if (match.loose) notes.push('Matched ignoring leading whitespace; the replacement text supplied its own indentation.');
  return {
    path: displayPath,
    replacements: replaceAll ? matches : 1,
    bytes,
    ...(notes.length ? { note: notes.join(' ') } : {}),
  };
}

async function listFiles(args = {}) {
  const base = resolveWorkspacePath(args.path, '.');
  const baseDisplay = relativeToRoot(base);
  const recursive = args.recursive === true;
  const limit = resolveListLimit(args.limit);
  const entries = [];
  let truncated = false;

  async function walk(directory, depth) {
    if (entries.length >= limit) {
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
      if (entries.length >= limit) {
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
    limit,
    ...(truncated
      ? { note: `Listing stopped at ${limit} entries. List a subdirectory, or raise limit (max ${MAX_LIST_ENTRIES_CEILING}), to see the rest.` }
      : {}),
  };
}

function resolveGrepLimit(value) {
  const requested = requestedCount(value);
  const limit = requested ?? DEFAULT_GREP_MATCHES;
  if (limit > MAX_GREP_MATCHES_CEILING) {
    throw new Error(`max_matches is too large (${limit}; the ceiling is ${MAX_GREP_MATCHES_CEILING}). Narrow the search with include or path instead.`);
  }
  return limit;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A grep call is how the model finds the exact text it wants to edit without
// pulling whole files into the context: match only, with line numbers, and
// enough of each line to recognise it.
async function grep(args = {}) {
  const pattern = typeof args.pattern === 'string' ? args.pattern : '';
  if (!pattern) throw new Error('pattern is required: a regular expression to search for.');
  let expression;
  try {
    expression = new RegExp(pattern, args.ignore_case === true ? 'i' : '');
  } catch (error) {
    throw new Error(`pattern is not a valid regular expression: ${error.message}`);
  }

  const maxMatches = resolveGrepLimit(args.max_matches);
  const include = typeof args.include === 'string' && args.include.trim() ? args.include.trim() : null;
  // include takes a glob-ish name: "*.js", or a fragment like "chat.".
  const includeGlob = include
    ? new RegExp('^' + include.split('*').map(escapeRegExp).join('.*') + '$', args.ignore_case === true ? 'i' : '')
    : null;
  const base = resolveWorkspacePath(args.path, '.');
  const baseDisplay = relativeToRoot(base);

  const matches = [];
  const matchingFiles = [];
  let truncated = false;
  let unreadable = 0;

  async function scanFile(target) {
    const display = relativeToRoot(target);
    let stat;
    try {
      stat = await fsp.stat(target);
    } catch {
      return;
    }
    // Skip what cannot be text, and anything too large to scan cheaply: a
    // match inside a 40 MB artefact is not worth reading every time.
    if (!stat.isFile() || stat.size > MAX_GREP_FILE_BYTES) {
      if (stat.isFile()) unreadable += 1;
      return;
    }
    let text;
    try {
      text = await fsp.readFile(target, 'utf8');
    } catch {
      return;
    }
    if (text.includes('\0')) return;
    const lines = text.split('\n');
    let found = false;
    for (let index = 0; index < lines.length; index += 1) {
      if (!expression.test(lines[index])) continue;
      if (!found) {
        matchingFiles.push(display);
        found = true;
      }
      matches.push({ path: display, line: index + 1, text: lines[index].slice(0, 400) });
      if (matches.length >= maxMatches) {
        truncated = true;
        return true;
      }
    }
    return false;
  }

  async function walk(directory) {
    let list;
    try {
      list = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      throw new Error(`Directory not found: ${relativeToRoot(directory)}`);
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of list) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
        if (await walk(target)) return true;
        continue;
      }
      if (includeGlob && !includeGlob.test(entry.name)) continue;
      if (await scanFile(target)) return true;
    }
    return false;
  }

  let stat;
  try {
    stat = await fsp.stat(base);
  } catch {
    throw new Error(`Path not found: ${baseDisplay}`);
  }
  if (stat.isDirectory()) await walk(base);
  else if (includeGlob && !includeGlob.test(path.basename(base))) {
    throw new Error(`${baseDisplay} does not match include (${include}).`);
  } else {
    await scanFile(base);
  }

  return {
    pattern,
    path: baseDisplay,
    ...(include ? { include } : {}),
    matchCount: matches.length,
    files: matchingFiles,
    matches,
    truncated,
    ...(truncated
      ? { note: `Stopped at ${maxMatches} matches. Narrow the search with include, path or a tighter pattern, or raise max_matches (max ${MAX_GREP_MATCHES_CEILING}).` }
      : {}),
    ...(unreadable ? { skippedLargeFiles: unreadable } : {}),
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
          limit: { type: 'integer', description: `Maximum number of entries to return. Defaults to ${MAX_LIST_ENTRIES}; raise it (max ${MAX_LIST_ENTRIES_CEILING}) for a large listing.` },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text file from the project workspace. Always read an existing file before editing it so the edit matches the real content. Large files come back in windows: check the returned note, then read the next window with offset and limit, or ask for more bytes with max_bytes.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to the workspace root.' },
          offset: { type: 'integer', description: 'Optional 1-based line to start reading from. Use it to read past the first window of a large file.' },
          limit: { type: 'integer', description: 'Optional number of lines to return, counted from offset.' },
          max_bytes: { type: 'integer', description: `Optional cap on how many bytes this call returns. Defaults to ${DEFAULT_MAX_READ_BYTES}; raise it (max ${MAX_READ_BYTES_CEILING}) to pull more of a file in one go.` },
          around: { type: 'integer', description: 'Optional 1-based line to centre the window on, with context lines on either side (see context). Use it to look at exactly one region of a large file instead of reading it from the top.' },
          context: { type: 'integer', description: `Optional number of lines to include before and after the around line. Defaults to ${DEFAULT_CONTEXT_LINES}, max ${MAX_CONTEXT_LINES_CEILING}.` },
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
      description: 'Change part of an existing file, whatever the file size. Two ways to aim it: pass find with the text to replace (line endings are matched automatically and leading indentation is tolerated), or pass start_line and end_line to rewrite exactly those lines without copying them — the surgical option for a file too big to read back in full. Pass replace even when editing by line range; use an empty string to delete. When the text occurs more than once, include more context, name the lines, or set all=true.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to the workspace root.' },
          find: { type: 'string', description: 'The text to replace. Exact match first, then ignoring line endings and leading indentation. Omit it to edit by line range.' },
          replace: { type: 'string', description: 'The replacement text. Use an empty string to delete the matched text or the named lines.' },
          all: { type: 'boolean', description: 'Replace every occurrence instead of failing when the text appears more than once.' },
          start_line: { type: 'integer', description: 'Optional 1-based first line of a range to replace when find is omitted.' },
          end_line: { type: 'integer', description: 'Optional 1-based last line of that range (inclusive). Defaults to start_line.' },
        },
        required: ['path', 'replace'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep',
      description: 'Search file contents in the project workspace with a regular expression and return matching lines with their line numbers. Use it to find where something lives before reading or editing, instead of reading whole files. Binary files and files over 2 MB are skipped.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression to search for (JavaScript syntax).' },
          path: { type: 'string', description: 'File or directory to search, relative to the workspace root. Defaults to the whole workspace.' },
          include: { type: 'string', description: 'Optional file-name filter such as "*.js". A fragment like "chat." works too, and * stands for any run of characters.' },
          ignore_case: { type: 'boolean', description: 'Match case-insensitively. Defaults to false.' },
          max_matches: { type: 'integer', description: `Maximum number of matching lines to return. Defaults to ${DEFAULT_GREP_MATCHES}; raise it (max ${MAX_GREP_MATCHES_CEILING}) for a broad search.` },
        },
        required: ['pattern'],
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
    case 'grep':
      return grep(args);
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
  grep,
};
