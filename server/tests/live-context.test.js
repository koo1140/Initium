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

function windowSize(reading) {
  return reading.context.inputTokens + reading.context.toolTokens + reading.context.outputTokens;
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
      // Round 1 prompt 1000 + 12 visible output; round 2 prompt 1150 + 20
      // visible output (the 10 reasoning tokens are not folded into context).
      assert.equal(windowSize(readings[0]), 1012);
      assert.equal(windowSize(readings[1]), 1170);
      assert.ok(readings[0].context.real, 'the provider reported these counts');
      assert.ok(readings[1].context.real, 'the provider reported these counts');
      assert.equal(readings[0].context.maxTokens, require('../controllers/chatController').MAX_CONTEXT_TOKENS);
      // The second prompt carries the first round's tool call and the tool
      // result, so the whole window - previous conversation included - is larger.
      assert.ok(
        windowSize(readings[1]) > windowSize(readings[0]),
        'the window grows once the tool result is in it',
      );
      assert.equal(readings[0].context.toolTokens, 0, 'no tool result ran before the first prompt');
      assert.ok(readings[1].context.toolTokens > 0, 'the tool result has its own slice');
      // The last call billed 30 output tokens, 10 of them reasoning. Only the
      // 20 visible tokens are added, while the earlier tool call stays Output.
      assert.ok(readings[1].context.outputTokens > 20, 'previous tool calls are Output, not Tools or Input');
      assert.ok(
        readings[1].context.inputTokens + readings[1].context.toolTokens < 1150,
        'the previous tool call is carved out of Input/Tools',
      );
      assert.equal(events.find((event) => event.type === 'reply').activity.outputTokens, 42);
      assert.equal(events.find((event) => event.type === 'reply').activity.thinkingTokens, 10);
      assert.ok(events.find((event) => event.type === 'reply').activity.toolTokens > 0);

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

      // The second prompt contains the assistant's first-round prose. That
      // prose belongs to Output, not Input, so the prompt's Input slice must
      // be smaller than the full prompt total.
      const readings = events.filter((event) => event.type === 'context');
      assert.equal(readings[0].context.outputTokens, 14);
      assert.equal(readings[0].context.inputTokens + readings[0].context.toolTokens, 950);
      assert.ok(readings[1].context.outputTokens > 25, 'previous output is still Output, plus the new reply');
      assert.ok(
        readings[1].context.inputTokens + readings[1].context.toolTokens < 1100,
        'previous output is not folded into Input on the next round',
      );
      assert.equal(
        readings[1].context.inputTokens + readings[1].context.toolTokens + readings[1].context.outputTokens,
        1125,
        'the window slices still add up to the prompt plus the new visible output',
      );
      const session = reply.sessionUsage;
      assert.ok(session, 'the reply carries the session breakdown');
      assert.equal(session.totalTokens, reply.activity.inputTokens + reply.activity.outputTokens);
      assert.equal(session.thinkingTokens, 0);
      assert.ok(session.inputTokens < reply.activity.inputTokens, 'tool payloads in the prompt are carved out of Input');
      assert.ok(session.outputTokens >= 39, 'visible completions are counted as Output');
      assert.equal(session.toolTokens > 0, true);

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
      assert.deepEqual(conversation.sessionUsage, session, 'the session breakdown survives a reload');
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
      assert.ok(windowSize(readings[1]) > windowSize(readings[0]));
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

test('thinking tokens are estimated when the provider omits the reasoning breakdown', async () => {
  const originalFetch = globalThis.fetch;
  const reasoningText = 'Let me reason about this carefully before answering.';

  globalThis.fetch = async (url) => {
    if (!String(url).includes('/chat/completions')) return originalFetch(url);
    return sseResponse([
      JSON.stringify({ choices: [{ delta: { reasoning_content: reasoningText } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'The answer.' } }] }),
      // No completion_tokens_details.reasoning_tokens: many compatible
      // gateways send only the plain completion total.
      usageChunk(120, 30),
      '[DONE]',
    ]);
  };

  try {
    await withChatServer(async (base) => {
      const response = await originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` },
        body: JSON.stringify({ message: 'think first' }),
      });
      assert.equal(response.status, 200);
      const events = await readEvents(response);
      const reply = events.find((event) => event.type === 'reply');
      const reading = events.find((event) => event.type === 'context');
      const session = reply.sessionUsage;
      const expectedThinking = Math.ceil(reasoningText.length / 4);

      assert.equal(session.thinkingTokens, expectedThinking);
      assert.ok(session.thinkingTokens > 0, 'thinking is not left at zero');
      assert.equal(session.outputTokens + session.thinkingTokens, 30);
      assert.equal(reading.context.outputTokens, session.outputTokens);
      assert.equal(session.totalTokens, 150);
      assert.equal(reply.activity.outputTokens, 30);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('session usage accumulates across replies and drops a retried reply', async () => {
  const originalFetch = globalThis.fetch;
  let modelCalls = 0;

  globalThis.fetch = async (url) => {
    if (!String(url).includes('/chat/completions')) return originalFetch(url);
    modelCalls += 1;
    if (modelCalls === 1) {
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'First answer.' } }] }),
        usageChunk(500, 45, 5),
        '[DONE]',
      ]);
    }
    if (modelCalls === 2) {
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'Second answer.' } }] }),
        usageChunk(700, 20),
        '[DONE]',
      ]);
    }
    return sseResponse([
      JSON.stringify({ choices: [{ delta: { content: 'Replacement answer.' } }] }),
      usageChunk(800, 10, 2),
      '[DONE]',
    ]);
  };

  try {
    await withChatServer(async (base) => {
      const headers = { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` };
      const message = (body) => originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }).then(async (response) => {
        assert.equal(response.status, 200);
        return readEvents(response);
      });

      const firstEvents = await message({ message: 'first question' });
      const firstReply = firstEvents.find((event) => event.type === 'reply');
      assert.deepEqual(firstReply.sessionUsage, {
        inputTokens: 500,
        toolTokens: 0,
        outputTokens: 40,
        thinkingTokens: 5,
        totalTokens: 545,
      });
      const conversationId = firstReply.conversationId;

      const secondEvents = await message({ message: 'second question', conversationId });
      const secondReadings = secondEvents.filter((event) => event.type === 'context');
      const secondReply = secondEvents.find((event) => event.type === 'reply');
      // The second prompt contains the first answer. It stays under Output
      // instead of being counted as fresh Input, while the new reply adds 20
      // visible tokens and the old 40 remain from the first turn.
      assert.ok(secondReadings[0].context.outputTokens > 20);
      assert.equal(
        secondReadings[0].context.inputTokens + secondReadings[0].context.toolTokens + secondReadings[0].context.outputTokens,
        720,
      );
      assert.ok(secondReply.sessionUsage.inputTokens < 500 + 700, 'the prior answer is not counted as Input');
      assert.ok(secondReply.sessionUsage.outputTokens > 40 + 20, 'prior output is reprocessed under Output');
      assert.equal(secondReply.sessionUsage.thinkingTokens, 5);
      assert.equal(secondReply.sessionUsage.totalTokens, 545 + 720);
      assert.deepEqual(secondReply.sessionUsage, secondReadings[0].context.session);

      const reloaded = await originalFetch(base + '/api/chat/conversations/' + conversationId, { headers })
        .then((result) => result.json());
      assert.deepEqual(reloaded.sessionUsage, secondReply.sessionUsage);
      assert.equal(reloaded.context.output, secondReadings[0].context.outputTokens);

      // Retrying the last reply removes that assistant message. Its tokens
      // must leave the session total before the replacement reply is added.
      const retryEvents = await message({
        conversationId,
        retryOf: secondReply.assistantMessageId,
      });
      const retryReply = retryEvents.find((event) => event.type === 'reply');
      assert.equal(modelCalls, 3);
      assert.equal(retryReply.sessionUsage.totalTokens, 545 + (800 + 10));
      assert.equal(retryReply.sessionUsage.thinkingTokens, 5 + 2);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
