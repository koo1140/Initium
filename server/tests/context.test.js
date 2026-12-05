const test = require('node:test');
const assert = require('node:assert/strict');
const { trimHistoryToBudget, MAX_CONTEXT_TOKENS } = require('../controllers/chatController');

function message(content) {
  return { role: 'user', content };
}

test('trimHistoryToBudget keeps recent turns and reports omissions', () => {
  const history = [
    message('a'.repeat(4000)),
    message('b'.repeat(4000)),
    message('c'.repeat(4000)),
  ];
  const result = trimHistoryToBudget(history, 2100);
  assert.equal(result.messages.length, 2);
  assert.equal(result.omitted, 1);
  assert.match(result.messages[result.messages.length - 1].content, /^c/);
});

test('trimHistoryToBudget keeps the newest turn even when it exceeds the budget', () => {
  const history = [message('x'.repeat(40000))];
  const result = trimHistoryToBudget(history, 100);
  assert.equal(result.messages.length, 1);
  assert.equal(result.omitted, 0);
});

test('the configured default budget is sane', () => {
  assert.ok(MAX_CONTEXT_TOKENS >= 2000);
  assert.ok(MAX_CONTEXT_TOKENS <= 2000000);
});
