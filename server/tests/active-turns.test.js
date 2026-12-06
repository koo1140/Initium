const test = require('node:test');
const assert = require('node:assert/strict');
const activeTurns = require('../services/activeTurns');

test('a running turn replays its progress and then follows it live', () => {
  const userId = 'user-replay';
  const conversationId = 'conversation-replay';

  assert.equal(activeTurns.get(userId, conversationId), null);
  assert.equal(activeTurns.subscribe(userId, conversationId, () => {}), null);

  activeTurns.begin(userId, conversationId);
  activeTurns.publish(userId, conversationId, { type: 'thinking', phase: 1, label: 'Thinking' });
  activeTurns.publish(userId, conversationId, { type: 'token', delta: 'Hel' });
  activeTurns.publish(userId, conversationId, { type: 'token', delta: 'lo' });
  activeTurns.publish(userId, conversationId, { type: 'tool_start', name: 'get_time' });
  activeTurns.publish(userId, conversationId, { type: 'token', delta: '!' });

  const received = [];
  const subscription = activeTurns.subscribe(userId, conversationId, (event) => received.push(event));
  assert.ok(subscription, 'the active turn is available to a returning client');

  // The replay is the whole turn so far, with consecutive text pieces
  // coalesced into one event instead of one event per stream chunk.
  assert.deepEqual(subscription.events.map((event) => event.type), [
    'thinking',
    'token',
    'tool_start',
    'token',
  ]);
  assert.equal(subscription.events[1].delta, 'Hello');
  assert.equal(subscription.events[3].delta, '!');

  // Events emitted after subscribing arrive live.
  activeTurns.publish(userId, conversationId, { type: 'tool_done', name: 'get_time' });
  assert.deepEqual(received.map((event) => event.type), ['tool_done']);

  activeTurns.end(userId, conversationId);
  assert.deepEqual(received.map((event) => event.type), ['tool_done', 'turn_end']);
  assert.equal(activeTurns.subscribe(userId, conversationId, () => {}), null);
});

test('unsubscribing stops live delivery without ending the turn', () => {
  const userId = 'user-unsubscribe';
  const conversationId = 'conversation-unsubscribe';
  activeTurns.begin(userId, conversationId);

  const received = [];
  const subscription = activeTurns.subscribe(userId, conversationId, (event) => received.push(event));
  subscription.unsubscribe();
  activeTurns.publish(userId, conversationId, { type: 'token', delta: 'ignored' });

  assert.deepEqual(received, []);
  assert.ok(activeTurns.get(userId, conversationId), 'the turn still runs');

  activeTurns.end(userId, conversationId);
});

test('turns are isolated per account and conversation', () => {
  activeTurns.begin('user-a', 'shared-id');
  activeTurns.begin('user-b', 'shared-id');
  activeTurns.publish('user-a', 'shared-id', { type: 'token', delta: 'for a' });

  const a = activeTurns.subscribe('user-a', 'shared-id', () => {});
  const b = activeTurns.subscribe('user-b', 'shared-id', () => {});
  assert.equal(a.events.length, 1);
  assert.equal(b.events.length, 0);
  assert.equal(activeTurns.subscribe('user-a', 'other-id', () => {}), null);

  activeTurns.end('user-a', 'shared-id');
  activeTurns.end('user-b', 'shared-id');
});
