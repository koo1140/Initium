const test = require('node:test');
const assert = require('node:assert/strict');
const { isShellToolEnabled, runShellCommand } = require('../services/shellTool');

function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('shell tool is enabled outside production and off in production by default', () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.INITIUM_SHELL_ENABLED,
  };
  try {
    delete process.env.INITIUM_SHELL_ENABLED;

    process.env.NODE_ENV = 'production';
    assert.equal(isShellToolEnabled(), false);

    process.env.NODE_ENV = 'development';
    assert.equal(isShellToolEnabled(), true);

    process.env.INITIUM_SHELL_ENABLED = 'false';
    assert.equal(isShellToolEnabled(), false);

    process.env.INITIUM_SHELL_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    assert.equal(isShellToolEnabled(), true);
  } finally {
    restoreEnv('NODE_ENV', original.nodeEnv);
    restoreEnv('INITIUM_SHELL_ENABLED', original.enabled);
  }
});

test('runShellCommand captures stdout and the exit code', async () => {
  process.env.INITIUM_SHELL_ENABLED = 'true';
  try {
    const result = await runShellCommand({ command: 'node -e "console.log(\'shell-ok\')"' });
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /shell-ok/);
    assert.equal(result.cwd, '.');
  } finally {
    delete process.env.INITIUM_SHELL_ENABLED;
  }
});

test('runShellCommand rejects a working directory outside the workspace', async () => {
  process.env.INITIUM_SHELL_ENABLED = 'true';
  try {
    const result = await runShellCommand({ command: 'echo hi', cwd: '..' });
    assert.match(result.error, /inside the project workspace/);
  } finally {
    delete process.env.INITIUM_SHELL_ENABLED;
  }
});

test('runShellCommand returns ordinary command output in full', async () => {
  process.env.INITIUM_SHELL_ENABLED = 'true';
  try {
    const result = await runShellCommand({
      command: 'node -e "console.log(\'x\'.repeat(10000))"',
      timeout_ms: 10000,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.truncated, false);
    assert.equal(result.stdout.length, 10000);
  } finally {
    delete process.env.INITIUM_SHELL_ENABLED;
  }
});

test('runShellCommand caps very large captured output', async () => {
  process.env.INITIUM_SHELL_ENABLED = 'true';
  try {
    const result = await runShellCommand({
      command: 'node -e "console.log(\'x\'.repeat(120000))"',
      timeout_ms: 10000,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.truncated, true);
    assert.ok(result.stdout.length <= 100000);
  } finally {
    delete process.env.INITIUM_SHELL_ENABLED;
  }
});

test('runShellCommand stops a command that exceeds its timeout', async () => {
  process.env.INITIUM_SHELL_ENABLED = 'true';
  try {
    const result = await runShellCommand({
      command: 'node -e "setTimeout(() => {}, 60000)"',
      timeout_ms: 250,
    });
    assert.equal(result.timedOut, true);
    assert.match(result.error, /timed out/i);
  } finally {
    delete process.env.INITIUM_SHELL_ENABLED;
  }
});
