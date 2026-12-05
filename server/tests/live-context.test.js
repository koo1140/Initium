const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-live-context-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.OPENCODE_API_KEY = 'test-key';
process.env.INITIUM_SHELL_ENABLED = 'false';
process.env.INITIUM_FILE_TOOLS_ENABLED = 'false';

const db = require('../db/client');
const migrate = require('../db/migrate');

const SESSION_ID = 'live-context-session';
const USER_ID = 'live-context-user';

function sseResponse(lines) {
  const body = lines.map((line) => `data: ${line}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

// Reads the newline-delimited event stream the chat endpoint writes.
async function readEvents(response) {
  const text = await response.text();
  return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [USER_ID, 'live-context-user', 'x'],
  });
  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [SESSION_ID, USER_ID, new Date(Date.now() + 3600000).toISOString()],
  });
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

async function withChatServer(run) {
  const createApp = require('../app');
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function promptSize(reading) {
  return reading.context.inputTokens + reading.context.toolTokens;
}

test('the context reading arrives before every model round, between tool calls', async () => {
  const originalFetch = globalThis.fetch;
  let modelCalls = 0;

  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      modelCalls += 1;
      if (modelCalls === 1) {
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'get_time', arguments: '{}' } }] } }] }),
          '[DONE]',
        ]);
      }
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'It is noon.' } }] }),
        '[DONE]',
      ]);
    }
    return originalFetch(url, options);
  };

  try {
    await withChatServer(async (base) => {
    const response = await originalFetch(base + '/api/chat/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` },
      body: JSON.stringify({ message: 'what time is it?' }),
    });
    assert.equal(response.status, 200);
    const events = await readEvents(response);

    const readings = events.filter((event) => event.type === 'context');
    // One before the first round, one after the tool (the start of the second
    // round is the same prompt, so it is not sent again). The meter has a real
    // number to show while the tool call is the only thing between them.
    assert.equal(readings.length, 2, 'a context reading per model round');
    assert.ok(readings[0].context.inputTokens > 0);
    assert.equal(readings[0].context.maxTokens, require('../controllers/chatController').MAX_CONTEXT_TOKENS);
    // The second prompt carries the tool call and its result, so it is
    // strictly larger - that growth is what the meter shows between calls.
    assert.ok(
      readings[1].context.inputTokens + readings[1].context.toolTokens >
        readings[0].context.inputTokens + readings[0].context.toolTokens,
      'the prompt grows once the tool result is in it',
    );
    assert.ok(readings[1].context.toolTokens > 0, 'the tool payload has its own slice');

    // The reading precedes the round it describes: the reply only lands at
    // the end of the turn, but the meter was already right before it.
    const contextIndexes = events
      .map((event, index) => (event.type === 'context' ? index : -1))
      .filter((index) => index >= 0);
    const toolDoneIndex = events.findIndex((event) => event.type === 'tool_done');
    const replyIndex = events.findIndex((event) => event.type === 'reply');
    assert.ok(contextIndexes[1] > toolDoneIndex && contextIndexes[1] < replyIndex);

    // The saved row keeps that last prompt, not the sum of both rounds.
    // Usage stays the sum (what the turn cost); the window fields are what
    // the meter falls back to, so the pill does not jump when the reply lands.
    const reply = events.find((event) => event.type === 'reply');
    const saved = reply && reply.activity && reply.activity.details && reply.activity.details.context;
    assert.ok(saved, 'the reply carries the window snapshot');
    assert.equal(saved.windowInput, readings[1].context.inputTokens);
    assert.equal(saved.windowTool, readings[1].context.toolTokens);
    assert.ok(saved.windowOutput > 0, 'the last round\'s reply is the output slice');
    assert.ok(
      reply.activity.inputTokens > saved.windowInput + saved.windowTool,
      'usage stays a sum across rounds and is not what the meter settles to',
    );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('each finished tool call grows the reading before the next call starts', async () => {
  const originalFetch = globalThis.fetch;
  let modelCalls = 0;

  globalThis.fetch = async (url) => {
    if (String(url).includes('/chat/completions')) {
      modelCalls += 1;
      if (modelCalls === 1) {
        // Different arguments so the second call is not treated as a repeat
        // (a repeat would force a final answer and add another prompt).
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { tool_calls: [
            { index: 0, id: 'call-1', function: { name: 'get_time', arguments: '{}' } },
            { index: 1, id: 'call-2', function: { name: 'get_time', arguments: '{"note":"again"}' } },
          ] } }] }),
          '[DONE]',
        ]);
      }
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'Both clocks agree.' } }] }),
        '[DONE]',
      ]);
    }
    return originalFetch(url);
  };

  try {
    await withChatServer(async (base) => {
      const response = await originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` },
        body: JSON.stringify({ message: 'what time is it, twice?' }),
      });
      assert.equal(response.status, 200);
      const events = await readEvents(response);
      const readings = events.filter((event) => event.type === 'context');
      // Start of the round, then one after each tool. The next round's prompt
      // matches the second tool's reading, so it is not sent again.
      assert.equal(readings.length, 3, 'a reading after every tool, not only at the next round');
      assert.ok(promptSize(readings[1]) > promptSize(readings[0]));
      assert.ok(promptSize(readings[2]) > promptSize(readings[1]));
      assert.ok(readings[1].context.toolTokens > 0);
      assert.ok(readings[2].context.toolTokens > readings[1].context.toolTokens);

      const toolDoneIndexes = events
        .map((event, index) => (event.type === 'tool_done' ? index : -1))
        .filter((index) => index >= 0);
      const contextIndexes = events
        .map((event, index) => (event.type === 'context' ? index : -1))
        .filter((index) => index >= 0);
      assert.equal(toolDoneIndexes.length, 2);
      assert.ok(contextIndexes[1] > toolDoneIndexes[0] && contextIndexes[1] < toolDoneIndexes[1]);
      assert.ok(contextIndexes[2] > toolDoneIndexes[1]);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
