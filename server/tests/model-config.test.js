const test = require('node:test');
const assert = require('node:assert/strict');
const { deriveModelsUrl } = require('../services/model');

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
