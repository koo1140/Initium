const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  isFileToolEnabled,
  readFile,
  writeFile,
  editFile,
  listFiles,
} = require('../services/fileTool');

const TEST_DIR = 'data/.file-tool-test-' + process.pid;

function cleanup() {
  try {
    fs.rmSync(path.resolve(__dirname, '..', '..', TEST_DIR), { recursive: true, force: true });
  } catch {
    // Best effort.
  }
}

function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('file tools are enabled outside production and off in production by default', () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.INITIUM_FILE_TOOLS_ENABLED,
  };
  try {
    delete process.env.INITIUM_FILE_TOOLS_ENABLED;

    process.env.NODE_ENV = 'production';
    assert.equal(isFileToolEnabled(), false);

    process.env.NODE_ENV = 'development';
    assert.equal(isFileToolEnabled(), true);

    process.env.INITIUM_FILE_TOOLS_ENABLED = 'false';
    assert.equal(isFileToolEnabled(), false);

    process.env.INITIUM_FILE_TOOLS_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    assert.equal(isFileToolEnabled(), true);
  } finally {
    restoreEnv('NODE_ENV', original.nodeEnv);
    restoreEnv('INITIUM_FILE_TOOLS_ENABLED', original.enabled);
  }
});

test('write_file creates parent directories and read_file returns the content', async () => {
  cleanup();
  try {
    const written = await writeFile({
      path: `${TEST_DIR}/nested/example.js`,
      content: 'const answer = 42;\n',
    });
    assert.equal(written.created, true);
    assert.equal(written.path, `${TEST_DIR}/nested/example.js`);

    const read = await readFile({ path: `${TEST_DIR}/nested/example.js` });
    assert.equal(read.content, 'const answer = 42;\n');
    assert.equal(read.truncated, false);
    assert.equal(read.lines, 2);

    const rewritten = await writeFile({
      path: `${TEST_DIR}/nested/example.js`,
      content: 'const answer = 43;\n',
    });
    assert.equal(rewritten.created, false);
  } finally {
    cleanup();
  }
});

test('edit_file replaces exact text and reports ambiguous matches', async () => {
  cleanup();
  try {
    await writeFile({
      path: `${TEST_DIR}/example.js`,
      content: 'function one() {\n  return 1;\n}\nfunction two() {\n  return 1;\n}\n',
    });

    const edited = await editFile({
      path: `${TEST_DIR}/example.js`,
      find: 'function one() {\n  return 1;\n}',
      replace: 'function one() {\n  return 2;\n}',
    });
    assert.equal(edited.replacements, 1);
    assert.match((await readFile({ path: `${TEST_DIR}/example.js` })).content, /return 2/);

    await assert.rejects(
      () => editFile({ path: `${TEST_DIR}/example.js`, find: 'function', replace: 'fn' }),
      /appears 2 times/,
    );
    await assert.rejects(
      () => editFile({ path: `${TEST_DIR}/example.js`, find: 'does not exist', replace: 'x' }),
      /not found/,
    );
  } finally {
    cleanup();
  }
});

test('edit_file can replace every occurrence with all=true', async () => {
  cleanup();
  try {
    await writeFile({ path: `${TEST_DIR}/all.txt`, content: 'cat cat cat' });
    const edited = await editFile({
      path: `${TEST_DIR}/all.txt`,
      find: 'cat',
      replace: 'dog',
      all: true,
    });
    assert.equal(edited.replacements, 3);
    assert.equal((await readFile({ path: `${TEST_DIR}/all.txt` })).content, 'dog dog dog');
  } finally {
    cleanup();
  }
});

test('edit_file works on a file larger than the write cap', async () => {
  cleanup();
  try {
    // A file over MAX_WRITE_BYTES used to be uneditable: the size check ran
    // against the resulting file instead of the text being written.
    const filler = 'x'.repeat(500 * 1024);
    // Written with fs directly: write_file caps the text it accepts, which is
    // not the point of this test.
    fs.mkdirSync(path.resolve(__dirname, '..', '..', TEST_DIR), { recursive: true });
    fs.writeFileSync(path.resolve(__dirname, '..', '..', TEST_DIR, 'big.txt'), `head\n${filler}\ntail\n`, 'utf8');
    const edited = await editFile({
      path: `${TEST_DIR}/big.txt`,
      find: 'tail',
      replace: 'tail edited',
    });
    assert.equal(edited.replacements, 1);
    // read_file only returns the first window of a file this size, so the
    // check goes to the file itself.
    const raw = fs.readFileSync(path.resolve(__dirname, '..', '..', TEST_DIR, 'big.txt'), 'utf8');
    assert.match(raw, /\ntail edited\n$/);
    assert.equal(raw.length, 500 * 1024 + 'head\n\ntail edited\n'.length);
  } finally {
    cleanup();
  }
});

test('edit_file matches a CRLF file with LF text and keeps its line endings', async () => {
  cleanup();
  try {
    fs.mkdirSync(path.resolve(__dirname, '..', '..', TEST_DIR), { recursive: true });
    fs.writeFileSync(
      path.resolve(__dirname, '..', '..', TEST_DIR, 'crlf.js'),
      'const a = 1;\r\nconst b = 2;\r\nconst c = 3;\r\n',
      'utf8',
    );
    const edited = await editFile({
      path: `${TEST_DIR}/crlf.js`,
      find: 'const b = 2;\nconst c = 3;',
      replace: 'const b = 20;\nconst c = 30;',
    });
    assert.equal(edited.replacements, 1);
    assert.match(edited.note, /CRLF/);
    const raw = fs.readFileSync(path.resolve(__dirname, '..', '..', TEST_DIR, 'crlf.js'), 'utf8');
    // The edit applied and the file is still uniformly CRLF.
    assert.equal(raw, 'const a = 1;\r\nconst b = 20;\r\nconst c = 30;\r\n');
    assert.doesNotMatch(raw.replace(/\r\n/g, ''), /\n/);
  } finally {
    cleanup();
  }
});

test('read_file can read a large file in line windows', async () => {
  cleanup();
  try {
    const lines = Array.from({ length: 30 }, (unused, index) => `line ${index + 1}`);
    await writeFile({ path: `${TEST_DIR}/window.txt`, content: lines.join('\n') });

    const first = await readFile({ path: `${TEST_DIR}/window.txt`, offset: 1, limit: 10 });
    assert.equal(first.content, lines.slice(0, 10).join('\n'));
    assert.equal(first.lines, 30);
    assert.equal(first.truncated, true);
    assert.match(first.note, /offset=11/);

    const last = await readFile({ path: `${TEST_DIR}/window.txt`, offset: 21 });
    assert.equal(last.content, lines.slice(20).join('\n'));
    assert.equal(last.truncated, false);
  } finally {
    cleanup();
  }
});

test('read_file honours a larger max_bytes and keeps offsets honest', async () => {
  cleanup();
  try {
    const lines = Array.from({ length: 30 }, (unused, index) => `line ${index + 1}`);
    await writeFile({ path: `${TEST_DIR}/bytes.txt`, content: lines.join('\n') });

    // The default cap cuts the window short; the reported end line must match
    // the bytes actually returned, or the next offset would skip lines.
    const narrow = await readFile({ path: `${TEST_DIR}/bytes.txt`, offset: 1, limit: 30, max_bytes: 40 });
    assert.ok(Buffer.byteLength(narrow.content, 'utf8') <= 40);
    assert.equal(narrow.maxBytes, 40);
    assert.equal(narrow.endLine, 1 + narrow.content.split('\n').length - 1);
    assert.equal(narrow.truncated, true);

    // A window cut in the middle of a line still has to report truncation,
    // otherwise the rest of that line disappears silently.
    const midLine = await readFile({ path: `${TEST_DIR}/bytes.txt`, offset: 1, limit: 1, max_bytes: 3 });
    assert.equal(midLine.content, 'lin');
    assert.equal(midLine.endLine, 1);
    assert.equal(midLine.truncated, true);
    assert.match(midLine.note, /cut at 3 bytes mid-line/);

    const wide = await readFile({ path: `${TEST_DIR}/bytes.txt`, offset: 1, limit: 30, max_bytes: 5000 });
    assert.equal(wide.content, lines.join('\n'));
    assert.equal(wide.truncated, false);
    assert.equal(wide.maxBytes, 5000);

    await assert.rejects(
      () => readFile({ path: `${TEST_DIR}/bytes.txt`, max_bytes: 500 * 1024 * 1024 }),
      /ceiling/,
    );
  } finally {
    cleanup();
  }
});

test('list_files honours a larger limit and rejects an unreasonable one', async () => {
  cleanup();
  try {
    for (let index = 1; index <= 5; index += 1) {
      await writeFile({ path: `${TEST_DIR}/many/file-${index}.txt`, content: String(index) });
    }

    const narrow = await listFiles({ path: `${TEST_DIR}/many`, limit: 2 });
    assert.equal(narrow.entries.length, 2);
    assert.equal(narrow.truncated, true);
    assert.equal(narrow.limit, 2);
    assert.match(narrow.note, /raise limit/);

    const wide = await listFiles({ path: `${TEST_DIR}/many`, limit: 10 });
    assert.equal(wide.entries.length, 5);
    assert.equal(wide.truncated, false);

    await assert.rejects(
      () => listFiles({ path: `${TEST_DIR}/many`, limit: 100000 }),
      /ceiling/,
    );
  } finally {
    cleanup();
  }
});

test('file tools reject paths outside the workspace', async () => {
  await assert.rejects(
    () => writeFile({ path: '../outside.txt', content: 'nope' }),
    /inside the project workspace/,
  );
  await assert.rejects(
    () => readFile({ path: '../../etc/passwd' }),
    /inside the project workspace/,
  );
});

test('list_files reports directories and files without walking node_modules', async () => {
  cleanup();
  try {
    await writeFile({ path: `${TEST_DIR}/src/app.js`, content: 'app' });
    await writeFile({ path: `${TEST_DIR}/README.md`, content: 'readme' });
    fs.mkdirSync(path.resolve(__dirname, '..', '..', TEST_DIR, 'node_modules'), { recursive: true });

    const listing = await listFiles({ path: TEST_DIR });
    const paths = listing.entries.map((entry) => entry.path);
    assert.ok(paths.includes(`${TEST_DIR}/src/`));
    assert.ok(paths.includes(`${TEST_DIR}/README.md`));
    assert.ok(!paths.some((entry) => entry.includes('node_modules')));
  } finally {
    cleanup();
  }
});
