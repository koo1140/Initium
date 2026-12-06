const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  readFile,
  writeFile,
  editFile,
  listFiles,
  grep,
} = require('../services/fileTool');

const TEST_DIR = 'data/.file-tool-extra-' + process.pid;
const root = (relative) => path.resolve(__dirname, '..', '..', relative);

function cleanup() {
  try {
    fs.rmSync(root(TEST_DIR), { recursive: true, force: true });
  } catch {
    // Best effort.
  }
}

function writeRaw(name, content) {
  fs.mkdirSync(root(TEST_DIR), { recursive: true });
  fs.writeFileSync(root(`${TEST_DIR}/${name}`), content, 'utf8');
  return `${TEST_DIR}/${name}`;
}

test('read_file around reads one region with context instead of the file from the top', async () => {
  cleanup();
  try {
    const lines = Array.from({ length: 500 }, (unused, index) => `line ${index + 1}`);
    await writeFile({ path: `${TEST_DIR}/big.txt`, content: lines.join('\n') });

    const window = await readFile({ path: `${TEST_DIR}/big.txt`, around: 250 });
    assert.equal(window.around, 250);
    assert.equal(window.offset, 247);
    assert.equal(window.endLine, 253);
    assert.equal(window.content.split('\n')[0], 'line 247');
    assert.equal(window.content.split('\n').at(-1), 'line 253');
    assert.equal(window.truncated, true);

    // A window near the top does not produce a negative offset, and one past
    // the end is clamped rather than pretending the file is longer.
    const top = await readFile({ path: `${TEST_DIR}/big.txt`, around: 2 });
    assert.equal(top.offset, 1);

    const explicit = await readFile({ path: `${TEST_DIR}/big.txt`, around: 100, context: 1 });
    assert.equal(explicit.content, 'line 99\nline 100\nline 101');

    await assert.rejects(
      () => readFile({ path: `${TEST_DIR}/big.txt`, around: 10, context: 100000 }),
      /ceiling/,
    );
  } finally {
    cleanup();
  }
});

test('edit_file replaces a line range without needing the old text', async () => {
  cleanup();
  try {
    const lines = Array.from({ length: 400 }, (unused, index) => `line ${index + 1}`);
    const target = writeRaw('range.txt', lines.join('\n'));

    // A file too big to read back comfortably is still editable by line.
    const edited = await editFile({ path: target, start_line: 200, end_line: 201, replace: 'new 200\nnew 201' });
    assert.equal(edited.replacements, 1);
    assert.deepEqual(edited.replacedRange, { startLine: 200, endLine: 201, removedLines: 2, addedLines: 2 });
    const raw = fs.readFileSync(root(target), 'utf8').split('\n');
    assert.equal(raw[199], 'new 200');
    assert.equal(raw[200], 'new 201');
    assert.equal(raw.length, 400);

    // An empty replace deletes the named lines; end_line defaults to start_line.
    await editFile({ path: target, start_line: 1, replace: '' });
    const deleted = fs.readFileSync(root(target), 'utf8').split('\n');
    assert.equal(deleted.length, 399);
    assert.equal(deleted[0], 'line 2');
    assert.equal(deleted[198], 'new 200');

    // Out-of-range and inverted ranges are refused instead of silently doing
    // something surprising.
    await assert.rejects(
      () => editFile({ path: target, start_line: 500, end_line: 501, replace: 'x' }),
      /past the end/,
    );
    await assert.rejects(
      () => editFile({ path: target, start_line: 10, end_line: 5, replace: 'x' }),
      /must not be before/,
    );
    await assert.rejects(
      () => editFile({ path: target, replace: 'x' }),
      /find is required/,
    );
  } finally {
    cleanup();
  }
});

test('edit_file range edits keep CRLF line endings', async () => {
  cleanup();
  try {
    const target = writeRaw('crlf-range.js', 'const a = 1;\r\nconst b = 2;\r\nconst c = 3;\r\n');
    await editFile({ path: target, start_line: 2, replace: 'const b = 20;\nconst b2 = 21;' });
    const raw = fs.readFileSync(root(target), 'utf8');
    assert.equal(raw, 'const a = 1;\r\nconst b = 20;\r\nconst b2 = 21;\r\nconst c = 3;\r\n');
    assert.doesNotMatch(raw.replace(/\r\n/g, ''), /\n/);
  } finally {
    cleanup();
  }
});

test('edit_file still works when indentation in find does not match the file', async () => {
  cleanup();
  try {
    const target = writeRaw('indent.js', 'function outer() {\n    if (ready) {\n        run();\n    }\n}\n');
    // The find text has the wrong leading indentation. Fixing a missing
    // space by hand used to mean re-reading the file until it matched.
    const edited = await editFile({
      path: target,
      find: '  if (ready) {\n      run();\n  }',
      replace: '    if (ready) {\n        runTwice();\n    }',
    });
    assert.equal(edited.replacements, 1);
    assert.match(edited.note, /ignoring leading whitespace/);
    assert.equal(
      fs.readFileSync(root(target), 'utf8'),
      'function outer() {\n    if (ready) {\n        runTwice();\n    }\n}\n',
    );

    // Indentation-insensitive matching must not become a way to edit the
    // wrong region: two regions that differ only in indentation are refused.
    const ambiguous = writeRaw('ambiguous.js', 'if (a) {\n  x();\n}\n    if (a) {\n    x();\n    }\n');
    await assert.rejects(
      () => editFile({ path: ambiguous, find: '  if (a) {\n    x();\n  }', replace: 'y();' }),
      /appears in more than one place|not found/,
    );
  } finally {
    cleanup();
  }
});

test('grep finds matching lines with numbers, filters by include and caps matches', async () => {
  cleanup();
  try {
    await writeFile({ path: `${TEST_DIR}/src/one.js`, content: 'const a = 1;\nneedle();\n' });
    await writeFile({ path: `${TEST_DIR}/src/two.js`, content: '// needle in a comment\n' });
    await writeFile({ path: `${TEST_DIR}/src/three.md`, content: 'needle in markdown\n' });
    fs.writeFileSync(root(`${TEST_DIR}/src/binary.bin`), Buffer.from([0, 1, 2, 3]));

    const all = await grep({ path: `${TEST_DIR}/src`, pattern: 'needle' });
    assert.equal(all.matchCount, 3);
    assert.equal(all.files.length, 3);
    assert.ok(all.files.includes(`${TEST_DIR}/src/one.js`));
    const one = all.matches.find((match) => match.path.endsWith('one.js'));
    assert.equal(one.line, 2);
    assert.equal(one.text, 'needle();');
    assert.equal(all.truncated, false);

    const jsOnly = await grep({ path: `${TEST_DIR}/src`, pattern: 'needle', include: '*.js' });
    assert.equal(jsOnly.matchCount, 2);
    assert.ok(jsOnly.matches.every((match) => match.path.endsWith('.js')));

    const capped = await grep({ path: `${TEST_DIR}/src`, pattern: 'needle', max_matches: 1 });
    assert.equal(capped.matchCount, 1);
    assert.equal(capped.truncated, true);
    assert.match(capped.note, /max_matches/);

    const insensitive = await grep({ path: `${TEST_DIR}/src`, pattern: 'NEEDLE', ignore_case: true });
    assert.equal(insensitive.matchCount, 3);

    // A bad pattern and an impossible request are errors the model can fix.
    await assert.rejects(() => grep({ path: `${TEST_DIR}/src`, pattern: '(' }), /not a valid regular expression/);
    await assert.rejects(() => grep({ path: `${TEST_DIR}/src` }), /pattern is required/);
    await assert.rejects(
      () => grep({ path: `${TEST_DIR}/src`, pattern: 'needle', max_matches: 99999 }),
      /ceiling/,
    );
    // A binary file is skipped rather than scanned as text.
    const binaryHit = await grep({ path: `${TEST_DIR}/src/binary.bin`, pattern: '.' });
    assert.equal(binaryHit.matchCount, 0);
  } finally {
    cleanup();
  }
});

test('grep can search a single file and refuses a path outside the workspace', async () => {
  cleanup();
  try {
    const target = writeRaw('single.txt', 'alpha\nbeta\ngamma\n');
    const found = await grep({ path: target, pattern: '^b' });
    assert.equal(found.matchCount, 1);
    assert.equal(found.matches[0].line, 2);

    await assert.rejects(() => grep({ path: '../', pattern: 'x' }), /inside the project workspace/);
    await assert.rejects(() => grep({ path: 'no-such-dir-here', pattern: 'x' }), /not found/);
  } finally {
    cleanup();
  }
});

test('list_files and read_file still refuse paths outside the workspace', async () => {
  await assert.rejects(() => listFiles({ path: '..' }), /inside the project workspace/);
  await assert.rejects(() => readFile({ path: '../package.json' }), /inside the project workspace/);
});
