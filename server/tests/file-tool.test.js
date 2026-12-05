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
