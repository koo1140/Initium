const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-live-turn-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.OPENCODE_API_KEY = 'test-key';
process.env.INITIUM_SHELL_ENABLED = 'false';
process.env.INITIUM_FILE_TOOLS_ENABLED = 'false';

const db = require('../db/client');
const migrate = require('../db/migrate');

const SESSION_ID = 'live-turn-session';
const USER_ID = 'live-turn-user';
const OTHER_SESSION_ID = 'live-turn-other-session';
const OTHER_USER_ID = 'live-turn-other-user';

const originalFetch = globalThis.fetch;

test.before(async () => {
  await migrate();
  for (const [id, name] of [[USER_ID, 'live-turn-user'], [OTHER_USER_ID, 'live-turn-other-user']]) {
    await db.execute({
      sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
      args: [id, name, 'x'],
    });
  }
  for (const [id, userId] of [[SESSION_ID, USER_ID], [OTHER_SESSION_ID, OTHER_USER_ID]]) {
    await db.execute({
      sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
      args: [id, userId, new Date(Date.now() + 3600000).toISOString()],
    });
  }
});

test.after(() => {
  globalThis.fetch = originalFetch;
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

// Reads newline-delimited JSON from a fetch response, one event at a time.
function eventReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let ended = false;
  return {
    async next() {
      while (true) {
        const newline = buffer.indexOf('\n');
        if (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.trim()) return JSON.parse(line);
          continue;
        }
        if (ended) return null;
        const part = await reader.read();
        if (part.done) {
          ended = true;
          if (buffer.trim()) {
            const line = buffer;
            buffer = '';
            return JSON.parse(line);
          }
          return null;
        }
        buffer += decoder.decode(part.value || new Uint8Array(), { stream: true });
      }
    },
  };
}

// A model response that sends one piece of prose, then waits for the test to
// release it, then finishes. The server turn stays alive across the gate,
// exactly like a long tool/model call a returning client would find running.
function gatedCompletion(gate) {
  const encoder = new TextEncoder();
  const send = (controller, payload) => {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
  };
  return new Response(new ReadableStream({
    async start(controller) {
      send(controller, { choices: [{ delta: { content: 'Working ' } }] });
      await gate;
      send(controller, { choices: [{ delta: { content: 'done.' } }] });
      send(controller, { choices: [], usage: { prompt_tokens: 120, completion_tokens: 6 } });
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

test('opening a chat mid-turn replays the work and then follows it live', async () => {
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });

  globalThis.fetch = (url, options) => {
    if (String(url).includes('/chat/completions')) return Promise.resolve(gatedCompletion(gate));
    return originalFetch(url, options);
  };

  try {
    await withChatServer(async (base) => {
      const headers = { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` };
      const messageController = new AbortController();
      const messageResponse = await originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: 'show me the progress' }),
        signal: messageController.signal,
      });
      assert.equal(messageResponse.status, 200);

      // Wait for the first streamed prose so the live replay has something
      // real to show, not just a header.
      const messageEvents = eventReader(messageResponse);
      let started;
      while ((started = await messageEvents.next())) {
        if (started.type === 'token') break;
      }
      assert.ok(started, 'the original connection streamed its first piece');
      assert.match(String(started.delta), /Working/);
      const conversationId = started.conversationId;
      assert.ok(conversationId);

      const liveResponse = await originalFetch(
        base + '/api/chat/conversations/' + conversationId + '/live',
        { headers: { Cookie: `initium-session=${SESSION_ID}` } },
      );
      assert.equal(liveResponse.status, 200);
      assert.match(liveResponse.headers.get('content-type') || '', /application\/x-ndjson/);

      const liveEvents = eventReader(liveResponse);
      const seen = [];
      let event;
      while ((event = await liveEvents.next())) {
        seen.push(event);
        if (event.type === 'token' && String(event.delta).includes('Working')) break;
      }

      // The first event tells the client this is a resumed turn, and the
      // replay already contains the round that started before it attached.
      assert.equal(seen[0].type, 'resume');
      assert.ok(seen[0].startedAt);
      assert.ok(seen.some((entry) => entry.type === 'thinking' && entry.phase === 1));
      assert.ok(seen.some((entry) => entry.type === 'token' && /Working/.test(String(entry.delta))));

      const foreign = await originalFetch(
        base + '/api/chat/conversations/' + conversationId + '/live',
        { headers: { Cookie: `initium-session=${OTHER_SESSION_ID}` } },
      );
      assert.equal(foreign.status, 404, 'live progress is not readable across accounts');

      // The browser that started the turn goes away: closing its connection
      // must not stop the work or the live feed another client is reading.
      messageController.abort();
      await new Promise((resolve) => setTimeout(resolve, 50));

      releaseGate();
      while ((event = await liveEvents.next())) {
        seen.push(event);
        if (event.type === 'turn_end') break;
      }

      const liveToken = seen.find((entry) => entry.type === 'token' && entry.delta === 'done.');
      assert.ok(liveToken, 'the rest of the prose arrives after the replay');
      const reply = seen.find((entry) => entry.type === 'reply');
      assert.ok(reply, 'the finished reply is delivered on the live stream');
      assert.equal(reply.reply, 'Working done.');
      assert.ok(seen.some((entry) => entry.type === 'done'));
      assert.equal(seen[seen.length - 1].type, 'turn_end');

      // The turn finished and saved its reply even though the browser that
      // started it disconnected before the model was released.
      const saved = await originalFetch(
        base + '/api/chat/conversations/' + conversationId,
        { headers: { Cookie: `initium-session=${SESSION_ID}` } },
      ).then((result) => result.json());
      const assistant = saved.messages.find((message) => message.role === 'assistant');
      assert.ok(assistant, 'the background turn saved its reply');
      assert.equal(assistant.content, 'Working done.');

      const after = await originalFetch(
        base + '/api/chat/conversations/' + conversationId + '/live',
        { headers: { Cookie: `initium-session=${SESSION_ID}` } },
      );
      assert.equal(after.status, 204, 'a finished turn has no live stream left');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
