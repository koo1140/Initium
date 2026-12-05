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

// The usage chunk the provider sends when stream_options.include_usage is on.
function usageChunk(promptTokens, completionTokens, reasoningTokens) {
  const usage = { prompt_tokens: promptTokens, completion_tokens: completionTokens };
  if (reasoningTokens) {
    usage.completion_tokens_details = { reasoning_tokens: reasoningTokens };
  }
  return JSON.stringify({ choices: [], usage });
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

test('the meter takes each reading from the prompt the API actually billed', async () => {
  const originalFetch = globalThis.fetch;
  let modelCalls = 0;

  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      modelCalls += 1;
      if (modelCalls === 1) {
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'get_time', arguments: '{}' } }] } }] }),
          usageChunk(1000, 12),
          '[DONE]',
        ]);
      }
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'It is noon.' } }] }),
        usageChunk(1150, 30, 10),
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
      // One reading per model round, sent as soon as that round reports its
      // usage. No estimate is invented before a round has actually run.
      assert.equal(readings.length, 2, 'a real reading for every model round');
      assert.equal(promptSize(readings[0]), 1000);
      assert.equal(promptSize(readings[1]), 1150);
      assert.ok(readings[0].context.real, 'the provider reported these counts');
      assert.ok(readings[1].context.real, 'the provider reported these counts');
      assert.equal(readings[0].context.maxTokens, require('../controllers/chatController').MAX_CONTEXT_TOKENS);
      // The second prompt carries the first round's text and the tool result,
      // so the whole window - previous conversation included - is larger.
      assert.ok(
        promptSize(readings[1]) > promptSize(readings[0]),
        'the prompt grows once the tool result is in it',
      );
      assert.equal(readings[0].context.toolTokens, 0, 'no tool ran before the first prompt');
      assert.ok(readings[1].context.toolTokens > 0, 'the tool payload has its own slice');
      // The last call billed 30 output tokens, 10 of them reasoning. Only the
      // 20 visible/tool tokens go back into the next prompt, so the window
      // slice excludes the reasoning tokens while the cost keeps them.
      assert.equal(readings[1].context.outputTokens, 20);
      assert.equal(events.find((event) => event.type === 'reply').activity.outputTokens, 42);

      const contextIndexes = events
        .map((event, index) => (event.type === 'context' ? index : -1))
        .filter((index) => index >= 0);
      const toolDoneIndex = events.findIndex((event) => event.type === 'tool_done');
      const replyIndex = events.findIndex((event) => event.type === 'reply');
      assert.ok(contextIndexes[1] > toolDoneIndex && contextIndexes[1] < replyIndex);

      // The saved row keeps the last real prompt, not the sum of both rounds.
      // Usage stays the sum (what the turn cost); the window fields are what
      // the meter settles on, so the pill does not jump when the reply lands.
      const reply = events.find((event) => event.type === 'reply');
      const saved = reply && reply.activity && reply.activity.details && reply.activity.details.context;
      assert.ok(saved, 'the reply carries the window snapshot');
      assert.equal(saved.windowInput, readings[1].context.inputTokens);
      assert.equal(saved.windowTool, readings[1].context.toolTokens);
      assert.equal(saved.windowOutput, readings[1].context.outputTokens);
      assert.ok(
        reply.activity.inputTokens > saved.windowInput + saved.windowTool,
        'usage stays a sum across rounds and is not what the meter settles to',
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('prose written with a tool call is kept in order in the saved trace', async () => {
  const originalFetch = globalThis.fetch;
  let modelCalls = 0;

  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      modelCalls += 1;
      if (modelCalls === 1) {
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { content: 'Let me check the clock.' } }] }),
          JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'get_time', arguments: '{}' } }] } }] }),
          usageChunk(950, 14),
          '[DONE]',
        ]);
      }
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'It is noon.' } }] }),
        usageChunk(1100, 25),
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
      const reply = events.find((event) => event.type === 'reply');
      assert.ok(reply && reply.conversationId);

      const conversation = await originalFetch(base + '/api/chat/conversations/' + reply.conversationId, {
        headers: { Cookie: `initium-session=${SESSION_ID}` },
      }).then((result) => result.json());
      const assistant = conversation.messages.find((message) => message.role === 'assistant');
      assert.ok(assistant, 'the turn saved one assistant message');
      assert.equal(assistant.content, 'It is noon.');
      const trace = assistant.trace || [];
      const textIndex = trace.findIndex((entry) => entry.type === 'text' && entry.content === 'Let me check the clock.');
      const simplifiedIndex = trace.findIndex((entry) => entry.type === 'simplified');
      const toolIndex = trace.findIndex((entry) => entry.type === 'tool');
      assert.ok(textIndex >= 0, 'the prose between rounds is in the trace');
      assert.ok(simplifiedIndex < textIndex, 'the round label precedes its prose');
      assert.ok(textIndex < toolIndex, 'the prose precedes its tool call');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a second tool round replaces the first reading with a bigger prompt', async () => {
  const originalFetch = globalThis.fetch;
  let modelCalls = 0;

  globalThis.fetch = async (url) => {
    if (String(url).includes('/chat/completions')) {
      modelCalls += 1;
      if (modelCalls === 1) {
        // Different arguments so the second call is not treated as a repeat.
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { tool_calls: [
            { index: 0, id: 'call-1', function: { name: 'run_command', arguments: '{"command":"dir"}' } },
            { index: 1, id: 'call-2', function: { name: 'get_time', arguments: '{}' } },
          ] } }] }),
          usageChunk(800, 10),
          '[DONE]',
        ]);
      }
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'Both finished.' } }] }),
        usageChunk(900, 20),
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
        body: JSON.stringify({ message: 'run two things' }),
      });
      assert.equal(response.status, 200);
      const events = await readEvents(response);
      const readings = events.filter((event) => event.type === 'context');
      // One per model round. The tool results land in the next prompt, which
      // is exactly what the second reading reports.
      assert.equal(readings.length, 2, 'a real reading for every model round');
      assert.ok(promptSize(readings[1]) > promptSize(readings[0]));
      assert.equal(readings[1].context.toolTokens > 0, true);

      const toolDoneIndexes = events
        .map((event, index) => (event.type === 'tool_done' ? index : -1))
        .filter((index) => index >= 0);
      const contextIndexes = events
        .map((event, index) => (event.type === 'context' ? index : -1))
        .filter((index) => index >= 0);
      assert.equal(toolDoneIndexes.length, 2);
      assert.ok(contextIndexes[0] < toolDoneIndexes[0], 'the first reading belongs to the prompt that asked for the tools');
      assert.ok(contextIndexes[1] > toolDoneIndexes[1], 'the second reading includes both tool results');

      const reply = events.find((event) => event.type === 'reply');
      const saved = reply && reply.activity && reply.activity.details && reply.activity.details.context;
      assert.ok(saved, 'the reply carries the window snapshot');
      assert.equal(saved.windowInput, readings[1].context.inputTokens);
      assert.equal(saved.windowTool, readings[1].context.toolTokens);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
