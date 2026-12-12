const test = require('node:test');
const assert = require('node:assert/strict');
const {
  convertMessagesForResponses,
  convertToolsForResponses,
  defaultAgentModel,
  isSupportedResponsesModel,
  listHabitatModels,
  normalizeAgentModel,
  parseResponsesPayload,
  runAgentModel,
} = require('../services/habitatModel');

const originalFetch = globalThis.fetch;
const savedEnv = {};
for (const key of [
  'HABITAT_RESPONSES_API_KEY', 'HABITAT_RESPONSES_BASE_URL', 'HABITAT_RESPONSES_MODEL',
  'HABITAT_ALLOWED_MODELS', 'OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'OPENCODE_MODEL',
  'OPENROUTER_API_KEY',
]) {
  savedEnv[key] = process.env[key];
  delete process.env[key];
}

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('the default habitat model is muse-ember-1.1-free over Responses', () => {
  assert.deepEqual(defaultAgentModel(), {
    transport: 'responses',
    provider: 'opencode-responses',
    model: 'muse-ember-1.1-free',
  });
  assert.equal(isSupportedResponsesModel('muse-ember-1.1-free'), true);
  assert.equal(isSupportedResponsesModel('not-a-supported-model'), false);
  assert.deepEqual(normalizeAgentModel('responses:muse-ember-1.1-free'), defaultAgentModel());
  assert.deepEqual(normalizeAgentModel({ model: 'muse-ember-1.1-free' }), defaultAgentModel());
  assert.deepEqual(
    normalizeAgentModel({ transport: 'chat', provider: 'opencode', model: 'deepseek-v4.1-flash' }),
    { transport: 'chat', provider: 'opencode', model: 'deepseek-v4.1-flash' },
  );
  assert.throws(
    () => normalizeAgentModel('responses:unsupported-model'),
    (error) => error.status === 400 && /Unsupported habitat model/.test(error.message),
  );
  assert.throws(
    () => normalizeAgentModel({ transport: 'chat', provider: 'shell', model: 'x' }),
    (error) => error.status === 400,
  );
});

test('parseResponsesPayload reads output text, function calls and usage', () => {
  const parsed = parseResponsesPayload({
    model: 'muse-ember-1.1-free',
    status: 'completed',
    output: [
      {
        type: 'message',
        content: [{ type: 'output_text', text: 'Looking at the habitat. ' }],
      },
      {
        type: 'function_call',
        call_id: 'call_1',
        name: 'write_output',
        arguments: '{"title":"Note","content":"Hello habitat"}',
      },
    ],
    usage: { input_tokens: 120, output_tokens: 30, output_tokens_details: { reasoning_tokens: 10 } },
  });
  assert.equal(parsed.content, 'Looking at the habitat. ');
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].id, 'call_1');
  assert.equal(parsed.toolCalls[0].name, 'write_output');
  assert.deepEqual(parsed.toolCalls[0].args, { title: 'Note', content: 'Hello habitat' });
  assert.deepEqual(parsed.usage, {
    inputTokens: 120, outputTokens: 30, reasoningTokens: 10, estimated: false,
  });
});

test('parseResponsesPayload tolerates chat-shaped payloads and rejects errors and empties', () => {
  const parsed = parseResponsesPayload({
    choices: [{
      message: {
        content: 'plain text',
        tool_calls: [{ id: 'c1', function: { name: 'sleep', arguments: '{"sleepSeconds":60}' } }],
      },
    }],
    usage: { prompt_tokens: 5, completion_tokens: 2 },
  });
  assert.equal(parsed.content, 'plain text');
  assert.equal(parsed.toolCalls[0].name, 'sleep');
  assert.deepEqual(parsed.toolCalls[0].args, { sleepSeconds: 60 });
  assert.deepEqual(parsed.usage, { inputTokens: 5, outputTokens: 2, reasoningTokens: 0, estimated: false });

  assert.throws(
    () => parseResponsesPayload({ error: { message: 'nope', status: 401 } }),
    (error) => error.upstreamStatus === 502,
  );
  assert.throws(
    () => parseResponsesPayload({ output: [], usage: {} }),
    (error) => error.code === 'EMPTY_RESPONSE',
  );
});

test('responses conversion puts system text in instructions and tools in function shape', () => {
  const { instructions, input } = convertMessagesForResponses([
    { role: 'system', content: 'Be habitat.' },
    { role: 'user', content: 'Look.' },
    { role: 'assistant', content: null, toolCalls: [{ id: 'c1', name: 'move', args: { x: 10, y: 20 } }] },
    { role: 'tool', toolCallId: 'c1', content: '{"ok":true}' },
  ]);
  assert.equal(instructions, 'Be habitat.');
  assert.deepEqual(input[0], { role: 'user', content: 'Look.' });
  assert.equal(input[1].type, 'function_call');
  assert.equal(input[1].call_id, 'c1');
  assert.deepEqual(JSON.parse(input[1].arguments), { x: 10, y: 20 });
  assert.deepEqual(input[2], { type: 'function_call_output', call_id: 'c1', output: '{"ok":true}' });

  assert.deepEqual(
    convertToolsForResponses([{
      type: 'function',
      function: { name: 'move', description: 'Move', parameters: { type: 'object', properties: {} } },
    }]),
    [{ type: 'function', name: 'move', description: 'Move', parameters: { type: 'object', properties: {} } }],
  );
});

test('runAgentModel posts to the Responses endpoint with the server-only key', async () => {
  process.env.HABITAT_RESPONSES_API_KEY = 'server-secret-key';
  let seenUrl = null;
  let seenHeaders = null;
  let seenBody = null;
  globalThis.fetch = async (url, options) => {
    seenUrl = String(url);
    seenHeaders = options.headers;
    seenBody = JSON.parse(options.body);
    return new Response(JSON.stringify({
      output: [{
        type: 'function_call',
        call_id: 'call_9',
        name: 'sleep',
        arguments: '{"sleepSeconds":120}',
      }],
      usage: { input_tokens: 40, output_tokens: 8 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const result = await runAgentModel({
      modelConfig: defaultAgentModel(),
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'observe' },
      ],
      tools: [{
        type: 'function',
        function: { name: 'sleep', description: 'Sleep', parameters: { type: 'object', properties: {} } },
      }],
    });
    assert.equal(seenUrl, 'https://opencode.ai/inference/openai/v1/responses');
    assert.equal(seenHeaders.Authorization, 'Bearer server-secret-key');
    assert.equal(seenBody.model, 'muse-ember-1.1-free');
    assert.equal(seenBody.instructions, 'sys');
    assert.equal(seenBody.tools[0].name, 'sleep');
    assert.equal(result.transport, 'responses');
    assert.equal(result.toolCalls[0].name, 'sleep');
    assert.equal(JSON.stringify(result).includes('server-secret-key'), false);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.HABITAT_RESPONSES_API_KEY;
  }
});

test('parseResponsesPayload reads the output_text shorthand and joins text parts', () => {
  assert.equal(parseResponsesPayload({ output_text: 'shorthand' }).content, 'shorthand');

  const multi = parseResponsesPayload({
    output: [{
      type: 'message',
      content: [
        { type: 'output_text', text: 'one ' },
        { type: 'output_text', text: 'two' },
      ],
    }],
  });
  assert.equal(multi.content, 'one two');

  // output_text is a convenience copy of the same text output[] carries
  // (see habitatModel), so it must win WITHOUT duplicating the structured
  // parts: appending would double every reply that includes both.
  const both = parseResponsesPayload({
    output_text: 'A',
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'B' }] }],
  });
  assert.equal(both.content, 'A');
});

test('invalid tool-call JSON yields empty args with an argsError instead of crashing', () => {
  const parsed = parseResponsesPayload({
    output: [{ type: 'function_call', call_id: 'c', name: 'sleep', arguments: 'not json' }],
  });
  assert.equal(parsed.toolCalls.length, 1);
  assert.deepEqual(parsed.toolCalls[0].args, {});
  assert.match(parsed.toolCalls[0].argsError, /not valid JSON/);
});

test('fenced JSON and incomplete statuses pass through payload parsing untouched', () => {
  const fenced = '```json\n{"sleepSeconds": 60}\n```';
  const parsed = parseResponsesPayload({
    status: 'incomplete',
    output: [{ type: 'message', content: [{ type: 'output_text', text: fenced }] }],
  });
  // Fence unwrapping (if any) belongs to a decision layer above transport
  // parsing; pin the pass-through so changing it is a deliberate decision.
  assert.equal(parsed.content, fenced);
  assert.equal(parsed.status, 'incomplete');
});

test('provider error payloads keep their detail message', () => {
  assert.throws(
    () => parseResponsesPayload({ error: { message: 'boom', status: 500 } }),
    /Model request failed: boom/,
  );
  assert.throws(
    () => parseResponsesPayload(null),
    (error) => error.code === 'EMPTY_RESPONSE',
  );
});

test('listHabitatModels offers the default Responses choice without leaking keys', () => {
  process.env.HABITAT_RESPONSES_API_KEY = 'server-secret-key';
  try {
    const choices = listHabitatModels();
    assert.ok(
      choices.some((choice) => choice.id === 'responses:muse-ember-1.1-free'),
      'expected a muse-ember-1.1-free Responses choice',
    );
    assert.equal(JSON.stringify(choices).includes('server-secret-key'), false);
    assert.equal(JSON.stringify(choices).includes('Bearer'), false);
  } finally {
    delete process.env.HABITAT_RESPONSES_API_KEY;
  }
});

test('runAgentModel surfaces upstream HTTP failures with their status', async () => {
  process.env.HABITAT_RESPONSES_API_KEY = 'server-secret-key';
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    text: async () => 'slow down',
    json: async () => ({}),
  });
  try {
    await assert.rejects(
      () => runAgentModel({
        modelConfig: defaultAgentModel(),
        messages: [{ role: 'user', content: 'hi' }],
      }),
      (error) => error.upstreamStatus === 429 && /429/.test(error.message),
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.HABITAT_RESPONSES_API_KEY;
  }
});

test('runAgentModel maps network failures to an unavailable-style 503', async () => {
  process.env.HABITAT_RESPONSES_API_KEY = 'server-secret-key';
  globalThis.fetch = async () => {
    throw new Error('socket hang up');
  };
  try {
    await assert.rejects(
      () => runAgentModel({
        modelConfig: defaultAgentModel(),
        messages: [{ role: 'user', content: 'hi' }],
      }),
      (error) => error.upstreamStatus === 503,
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.HABITAT_RESPONSES_API_KEY;
  }
});

test('runAgentModel fails cleanly when the Responses key is missing', async () => {
  delete process.env.HABITAT_RESPONSES_API_KEY;
  delete process.env.OPENCODE_API_KEY;
  await assert.rejects(
    () => runAgentModel({
      modelConfig: defaultAgentModel(),
      messages: [{ role: 'user', content: 'x' }],
    }),
    (error) => error.code === 'MODEL_UNAVAILABLE' && error.transport === 'responses',
  );
});
