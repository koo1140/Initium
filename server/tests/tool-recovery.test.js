const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDsmlToolCalls, stripDsml, createChatCompletion } = require('../services/model');
const { runShellCommand } = require('../services/shellTool');
const { resolveToolName, parseToolArguments, normalizeToolArgs } = require('../services/tools');

test('parseToolArguments repairs common model slips', () => {
  assert.deepEqual(parseToolArguments('```json\n{"command": "dir"}\n```').args, { command: 'dir' });
  assert.deepEqual(parseToolArguments('{"command": "dir",}').args, { command: 'dir' });
  assert.deepEqual(parseToolArguments('Here you go: {"command": "dir"}').args, { command: 'dir' });
  assert.deepEqual(parseToolArguments('{"command": "dir"').args, { command: 'dir' });
  assert.deepEqual(parseToolArguments('').args, {});
  assert.equal(parseToolArguments('not json at all').error !== undefined, true);
});

test('resolveToolName maps prefixed and differently cased names back to real tools', () => {
  assert.equal(resolveToolName('functions.get_time'), 'get_time');
  assert.equal(resolveToolName('Get-Time'), 'get_time');
  assert.equal(resolveToolName(' ask_question '), 'ask_question');
  assert.equal(resolveToolName('nope'), 'nope');
});

test('normalizeToolArgs coerces values to the declared schema types', () => {
  const args = normalizeToolArgs('run_command', { command: 'dir', timeout_ms: '5000', cwd: 3 });
  assert.deepEqual(args, { command: 'dir', timeout_ms: 5000, cwd: '3' });
});

test('stream tool calls without an index stay separate calls', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENCODE_API_KEY;
  process.env.OPENCODE_API_KEY = 'test-key';
  globalThis.fetch = async () => sseResponse([
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: 'a', function: { name: 'get_time', arguments: '{}' } }] } }] }),
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: 'b', function: { name: 'get_time', arguments: '{}' } }] } }] }),
    '[DONE]',
  ]);
  try {
    const reply = await createChatCompletion({ messages: [], tools: [], maxTokens: 10 });
    assert.equal(reply.tool_calls.length, 2);
    assert.deepEqual(reply.tool_calls.map((call) => call.id), ['a', 'b']);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = originalKey;
  }
});

test('a malformed stream line is skipped instead of failing the reply', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENCODE_API_KEY;
  process.env.OPENCODE_API_KEY = 'test-key';
  globalThis.fetch = async () => new Response(
    'data: {"choices":[{"delta":{"content":"hel"}}]}\n\ndata: {broken\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
  try {
    const reply = await createChatCompletion({ messages: [], tools: [], maxTokens: 10 });
    assert.equal(reply.content, 'hello');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = originalKey;
  }
});

test('an empty reply is retried once', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENCODE_API_KEY;
  process.env.OPENCODE_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return sseResponse(['[DONE]']);
    return sseResponse([JSON.stringify({ choices: [{ delta: { content: 'second try' } }] }), '[DONE]']);
  };
  try {
    const reply = await createChatCompletion({ messages: [], tools: [], maxTokens: 10 });
    assert.equal(reply.content, 'second try');
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = originalKey;
  }
});

const DSML_REPLY = 'Let me check.\n\n<｜DSML｜ calls>\n'
  + '<｜DSML｜ invoke name="run_command">\n'
  + '<｜DSML｜ parameter name="command" string="true">dir /b</｜DSML｜ parameter>\n'
  + '<｜DSML｜ parameter name="timeout_ms" string="false">5000</｜DSML｜ parameter>\n'
  + '</｜DSML｜ invoke>\n'
  + '</｜DSML｜ calls>';

test('parseDsmlToolCalls recovers invoke blocks and typed parameters', () => {
  const calls = parseDsmlToolCalls(DSML_REPLY);
  assert.deepEqual(calls, [{ name: 'run_command', args: { command: 'dir /b', timeout_ms: 5000 } }]);
});

test('parseDsmlToolCalls accepts blocks with missing closing tags', () => {
  const calls = parseDsmlToolCalls('<｜DSML｜ invoke name="run_command">\n<｜DSML｜ parameter name="command" string="true">dir /b\n<｜DSML｜ invoke name="get_time">\n');
  assert.deepEqual(calls, [
    { name: 'run_command', args: { command: 'dir /b' } },
    { name: 'get_time', args: {} },
  ]);
});

test('DSML calls run alongside structured calls and never appear in the reply text', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENCODE_API_KEY;
  process.env.OPENCODE_API_KEY = 'test-key';
  globalThis.fetch = async () => sseResponse([
    JSON.stringify({ choices: [{ delta: { content: 'Checking.\n' + DSML_REPLY } }] }),
    JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'real', function: { name: 'get_time', arguments: '{}' } }] } }] }),
    '[DONE]',
  ]);
  try {
    const reply = await createChatCompletion({ messages: [], tools: [], maxTokens: 10 });
    assert.equal(reply.content, 'Checking.\nLet me check.');
    assert.deepEqual(reply.tool_calls.map((call) => call.function.name), ['get_time', 'run_command']);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = originalKey;
  }
});

test('stripDsml keeps the prose before the markup', () => {
  assert.equal(stripDsml(DSML_REPLY), 'Let me check.');
});

test('stripDsml and parseDsmlToolCalls leave plain text alone', () => {
  assert.deepEqual(parseDsmlToolCalls('just words'), []);
  assert.equal(stripDsml('just words'), 'just words');
});

function sseResponse(lines) {
  const body = lines.map((line) => `data: ${line}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

test('createChatCompletion turns DSML text into tool_calls and hides the markup from the stream', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENCODE_API_KEY;
  process.env.OPENCODE_API_KEY = 'test-key';
  const streamed = [];
  globalThis.fetch = async () => sseResponse([
    JSON.stringify({ choices: [{ delta: { content: DSML_REPLY } }] }),
    '[DONE]',
  ]);
  try {
    const reply = await createChatCompletion({
      messages: [{ role: 'user', content: 'list files' }],
      tools: [],
      maxTokens: 100,
      onToken: (delta) => streamed.push(delta),
    });
    assert.equal(reply.content, 'Let me check.');
    assert.equal(reply.tool_calls.length, 1);
    assert.equal(reply.tool_calls[0].function.name, 'run_command');
    assert.deepEqual(JSON.parse(reply.tool_calls[0].function.arguments), { command: 'dir /b', timeout_ms: 5000 });
    assert.ok(!streamed.join('').includes('DSML'));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = originalKey;
  }
});

test('createChatCompletion retries once after a 429 and then succeeds', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENCODE_API_KEY;
  process.env.OPENCODE_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return new Response('{"error":{"message":"Rate limit"}}', { status: 429 });
    return sseResponse([JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }), '[DONE]']);
  };
  try {
    const reply = await createChatCompletion({ messages: [], tools: undefined, maxTokens: 10 });
    assert.equal(reply.content, 'ok');
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = originalKey;
  }
});

test('runShellCommand explains Windows-only command failures', { skip: process.platform !== 'win32' }, async () => {
  process.env.INITIUM_SHELL_ENABLED = 'true';
  try {
    const result = await runShellCommand({ command: 'pwd' });
    assert.notEqual(result.exitCode, 0);
    assert.match(result.hint, /cmd\.exe/);
  } finally {
    delete process.env.INITIUM_SHELL_ENABLED;
  }
});
