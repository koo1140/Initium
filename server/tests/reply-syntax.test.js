const test = require('node:test');
const assert = require('node:assert/strict');
const { parseReply, sanitizeSuggestions, REPLY_SYNTAX_PROMPT, stripHighlights } = require('../services/replySyntax');

test('parseReply strips the trailing follow-up line and keeps one highlight', () => {
  const parsed = parseReply([
    'TCP guarantees delivery while UDP does not.',
    '',
    '==TCP trades speed for reliability; UDP trades reliability for speed.==',
    '',
    '>> When should I use UDP? | What is the TCP handshake? | Is QUIC better?',
  ].join('\n'));

  assert.match(parsed.text, /TCP guarantees delivery/);
  assert.match(parsed.text, /==TCP trades speed/);
  assert.doesNotMatch(parsed.text, /^>>/m);
  assert.equal(parsed.highlighted, 'TCP trades speed for reliability; UDP trades reliability for speed.');
  assert.deepEqual(parsed.suggestions, [
    'When should I use UDP?',
    'What is the TCP handshake?',
    'Is QUIC better?',
  ]);
});

test('parseReply leaves a >> line alone when it is inside a fenced code block', () => {
  const parsed = parseReply([
    'Run this:',
    '```sh',
    'printf ">> not suggestions"',
    '```',
  ].join('\n'));

  assert.match(parsed.text, />> not suggestions/);
  assert.deepEqual(parsed.suggestions, []);
});

test('parseReply removes extra highlight markers and keeps the longest passage', () => {
  const parsed = parseReply('A ==short== note and a ==much longer key takeaway sentence== here.\n\n>> What next?');

  assert.equal(parsed.highlighted, 'much longer key takeaway sentence');
  assert.match(parsed.text, /A short note/);
  assert.match(parsed.text, /==much longer key takeaway sentence==/);
  assert.doesNotMatch(parsed.text, /==short==/);
});

test('parseReply does not treat == inside inline code as a highlight', () => {
  const parsed = parseReply('Use `a == b` for comparison, then read ==the real answer==.');

  assert.equal(parsed.highlighted, 'the real answer');
  assert.match(parsed.text, /`a == b`/);
});

test('a highlight may wrap inline code without leaving placeholders behind', () => {
  const parsed = parseReply('==Use `npm test` before pushing.==');

  assert.equal(parsed.highlighted, 'Use `npm test` before pushing.');
  assert.equal(parsed.text, '==Use `npm test` before pushing.==');
});

test('suggestions are filtered and capped', () => {
  const { suggestions, discarded } = sanitizeSuggestions([
    'What is the next step?',
    'How does caching work?',
    'This sentence is far too long to be a sensible follow-up prompt for the user to click?',
    '\\boxed{not a suggestion}',
    'Why does it matter?',
    'What is the next step?',
  ].join(' | '));

  assert.deepEqual(suggestions, [
    'What is the next step?',
    'How does caching work?',
    'Why does it matter?',
  ]);
  assert.ok(discarded.some((entry) => /longer/i.test(entry.reason)));
  assert.ok(discarded.some((entry) => /code|math/i.test(entry.reason)));
  assert.ok(discarded.some((entry) => /duplicate/i.test(entry.reason)));
});

test('stripHighlights removes markers without touching the words', () => {
  assert.equal(stripHighlights('A ==key sentence== here.'), 'A key sentence here.');
});

test('the shared syntax prompt names both markers', () => {
  assert.match(REPLY_SYNTAX_PROMPT, /==/);
  assert.match(REPLY_SYNTAX_PROMPT, />>/);
});
