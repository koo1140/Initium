const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-chat-features-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;
process.env.OPENCODE_API_KEY = 'test-key';
process.env.INITIUM_SHELL_ENABLED = 'false';
process.env.INITIUM_FILE_TOOLS_ENABLED = 'false';
process.env.INITIUM_WEB_TOOL_ENABLED = 'false';

const db = require('../db/client');
const migrate = require('../db/migrate');

const SESSION_ID = 'features-session';
const USER_ID = 'features-user';
const originalFetch = globalThis.fetch;

function sseResponse(lines) {
  const body = lines.map((line) => `data: ${line}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function textReply(text) {
  return sseResponse([
    JSON.stringify({ choices: [{ delta: { content: text } }] }),
    JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 5 } }),
    '[DONE]',
  ]);
}

async function readEvents(response) {
  const text = await response.text();
  return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [USER_ID, 'features-user', 'x'],
  });
  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [SESSION_ID, USER_ID, new Date(Date.now() + 3600000).toISOString()],
  });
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

function captureCompletionRequests() {
  const requests = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      requests.push(JSON.parse(options.body));
      return textReply('Hello there.');
    }
    return originalFetch(url, options);
  };
  return requests;
}

test('effort levels change the tools and system prompt sent to the model', async () => {
  const requests = captureCompletionRequests();
  try {
    await withChatServer(async (base) => {
      const headers = { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` };
      for (const effort of ['chat', 'mini', 'agent']) {
        const response = await originalFetch(base + '/api/chat/message', {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'hello ' + effort, effort }),
        });
        assert.equal(response.status, 200);
        await response.text();
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(requests.length, 3);
  const [chatReq, miniReq, agentReq] = requests;
  assert.equal(chatReq.tools, undefined, 'chat effort sends no tools');
  assert.match(chatReq.messages[0].content, /chat mode/i);
  assert.match(chatReq.messages[0].content, /No tools are available in this turn/i);
  assert.ok(Array.isArray(miniReq.tools) && miniReq.tools.length > 0, 'mini agent has tools');
  assert.match(miniReq.messages[0].content, /Effort level: mini agent/i);
  assert.ok(Array.isArray(agentReq.tools) && agentReq.tools.length > 0, 'agent has tools');
  assert.doesNotMatch(agentReq.messages[0].content, /Effort level: mini agent/i);
});

test('model reasoning is streamed and saved as a trace entry', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { reasoning_content: 'First thought. ' } }] }),
        JSON.stringify({ choices: [{ delta: { reasoning_content: 'Second thought.' } }] }),
        JSON.stringify({ choices: [{ delta: { content: 'Final answer.' } }] }),
        JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 15, completion_tokens_details: { reasoning_tokens: 8 } } }),
        '[DONE]',
      ]);
    }
    return original(url, options);
  };
  let events;
  let conversation;
  try {
    await withChatServer(async (base) => {
      const response = await originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` },
        body: JSON.stringify({ message: 'think about this', effort: 'agent' }),
      });
      assert.equal(response.status, 200);
      events = await readEvents(response);
      const conversationId = events.find((event) => event.type === 'reply').conversationId;
      conversation = await originalFetch(base + '/api/chat/conversations/' + conversationId, {
        headers: { Cookie: `initium-session=${SESSION_ID}` },
      }).then((r) => r.json());
    });
  } finally {
    globalThis.fetch = original;
  }
  const reasoningEvents = events.filter((event) => event.type === 'reasoning_delta');
  assert.equal(reasoningEvents.map((event) => event.delta).join(''), 'First thought. Second thought.');
  const assistant = conversation.messages.find((message) => message.role === 'assistant');
  const thought = (assistant.trace || []).find((entry) => entry.type === 'reasoning');
  assert.ok(thought);
  assert.equal(thought.content, 'First thought. Second thought.');
});

test('think tags and alternate reasoning fields are extracted', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/chat/completions')) {
      return sseResponse([
        JSON.stringify({ choices: [{ delta: { thinking: 'Field thought. ' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '<think ' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '>Tag thought.' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '</think ' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '>Clean answer.' } }] }),
        '[DONE]',
      ]);
    }
    return original(url, options);
  };
  let events;
  let conversation;
  try {
    await withChatServer(async (base) => {
      const response = await originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` },
        body: JSON.stringify({ message: 'tagged reasoning test', effort: 'agent' }),
      });
      assert.equal(response.status, 200);
      events = await readEvents(response);
      const conversationId = events.find((event) => event.type === 'reply').conversationId;
      conversation = await originalFetch(base + '/api/chat/conversations/' + conversationId, {
        headers: { Cookie: `initium-session=${SESSION_ID}` },
      }).then((r) => r.json());
    });
  } finally {
    globalThis.fetch = original;
  }
  const reasoningText = events
    .filter((event) => event.type === 'reasoning_delta')
    .map((event) => event.delta)
    .join('');
  assert.equal(reasoningText, 'Field thought. Tag thought.');
  const reply = events.find((event) => event.type === 'reply');
  assert.equal(reply.reply, 'Clean answer.');
  assert.ok(!events.some((event) => event.type === 'token' && /<think/i.test(event.delta || '')));
  const assistant = conversation.messages.filter((message) => message.role === 'assistant').pop();
  const thought = (assistant.trace || []).find((entry) => entry.type === 'reasoning');
  assert.equal(thought.content, 'Field thought. Tag thought.');
});

test('image attachments are stored and sent as multimodal content', async () => {
  const requests = captureCompletionRequests();
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z2S8AAAAASUVORK5CYII=';
  let conversation;
  try {
    await withChatServer(async (base) => {
      const response = await originalFetch(base + '/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `initium-session=${SESSION_ID}` },
        body: JSON.stringify({ message: 'what is this?', images: [{ dataUrl, name: 'pixel.png' }] }),
      });
      assert.equal(response.status, 200);
      const events = await readEvents(response);
      const conversationId = events.find((event) => event.type === 'reply').conversationId;
      conversation = await originalFetch(base + '/api/chat/conversations/' + conversationId, {
        headers: { Cookie: `initium-session=${SESSION_ID}` },
      }).then((r) => r.json());
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  const userMessage = requests[0].messages.find((message) => message.role === 'user');
  assert.ok(Array.isArray(userMessage.content));
  assert.ok(userMessage.content.some((part) => part.type === 'image_url' && part.image_url.url === dataUrl));
  const savedUser = conversation.messages.find((message) => message.role === 'user');
  assert.equal(savedUser.images.length, 1);
  assert.equal(savedUser.images[0].dataUrl, dataUrl);
  assert.ok(conversation.context !== undefined);
});
