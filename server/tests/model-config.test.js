const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createChatCompletion,
  deriveModelsUrl,
  listProviders,
  resolveChatModelConfig,
  resolveProviderConfig,
} = require('../services/model');

test('OpenCode Go models URL is derived one level above the OpenAI path', () => {
  assert.equal(
    deriveModelsUrl('https://opencode.ai/inference/go/openai/v1'),
    'https://opencode.ai/inference/go/v1/models'
  );
  assert.equal(
    deriveModelsUrl('https://opencode.ai/inference/openai/v1'),
    'https://opencode.ai/inference/v1/models'
  );
});

test('a generic OpenAI-compatible base URL appends /models', () => {
  assert.equal(
    deriveModelsUrl('https://example.com/api/v1/'),
    'https://example.com/api/v1/models'
  );
  assert.equal(
    deriveModelsUrl('http://127.0.0.1:1234/v1'),
    'http://127.0.0.1:1234/v1/models'
  );
});

test('providers resolve their defaults plus an optional model override', async () => {
  const saved = {};
  const keys = ['OPENCODE_API_KEY', 'OPENCODE_BASE_URL', 'OPENCODE_MODEL', 'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'OPENROUTER_BASE_URL'];
  for (const key of keys) {
    saved[key] = process.env[key];
    process.env[key] = '';
  }

  try {
    const opencode = resolveChatModelConfig();
    assert.equal(opencode.provider, 'opencode');
    assert.equal(opencode.baseUrl, 'https://opencode.ai/inference/go/openai/v1');
    assert.equal(opencode.modelId, 'deepseek-v4.1-flash');
    assert.equal(opencode.configured, false);

    const openrouter = resolveProviderConfig('openrouter', '  meta-llama/llama-3  ');
    assert.equal(openrouter.provider, 'openrouter');
    assert.equal(openrouter.baseUrl, 'https://openrouter.ai/api/v1');
    assert.equal(openrouter.modelId, 'meta-llama/llama-3');
    assert.equal(openrouter.modelsUrl, 'https://openrouter.ai/api/v1/models');
    assert.equal(openrouter.configured, false);

    assert.deepEqual(listProviders().map((provider) => provider.id), ['opencode', 'openrouter']);
    assert.deepEqual(listProviders().map((provider) => provider.defaultModel), ['deepseek-v4.1-flash', 'openrouter/auto']);
    assert.throws(
      () => resolveProviderConfig('not-a-provider'),
      (error) => error.status === 400 && error.code === 'UNKNOWN_PROVIDER'
    );

    await assert.rejects(
      () => createChatCompletion({ messages: [] }),
      (error) => error.code === 'MODEL_UNAVAILABLE' && error.provider === 'opencode'
    );
    await assert.rejects(
      () => createChatCompletion({ provider: 'openrouter', messages: [] }),
      (error) => error.code === 'MODEL_UNAVAILABLE' && error.provider === 'openrouter'
    );
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
