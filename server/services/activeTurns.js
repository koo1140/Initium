// Tracks the turns that are still being generated on the server. A turn is
// not tied to the browser connection: closing the window or switching chats
// must not stop it. This registry lets a returning client ask whether the
// conversation still has work in flight, replay everything that has happened
// so far, and subscribe to the rest of the turn as it happens.
const turns = new Map();

// The replay log is what a client that opens the chat mid-turn sees. It has
// to hold the whole turn so the rebuilt timeline starts at the first round,
// not at whatever happened after the page loaded. Token deltas are coalesced
// below, so the log stays proportional to the visible work rather than to the
// number of stream chunks. The caps are a last-resort guard against a runaway
// turn; when they hit, the replay is marked truncated but live delivery
// continues.
const MAX_REPLAY_EVENTS = 5000;
const MAX_REPLAY_CHARS = 4000000;

function turnKey(userId, conversationId) {
  return `${userId}:${conversationId}`;
}

function begin(userId, conversationId) {
  const key = turnKey(userId, conversationId);
  const existing = turns.get(key);
  if (existing) return { startedAt: existing.startedAt };
  const turn = {
    startedAt: Date.now(),
    pending: [],
    events: [],
    replayChars: 0,
    replayTruncated: false,
    subscribers: new Set(),
  };
  turns.set(key, turn);
  return { startedAt: turn.startedAt };
}

function end(userId, conversationId) {
  const key = turnKey(userId, conversationId);
  const turn = turns.get(key);
  if (!turn) return;
  // Remove the turn first: a listener that reacts to turn_end by reconnecting
  // must get "no active turn", not a fresh subscription to a dead log.
  turns.delete(key);
  const event = { type: 'turn_end', conversationId };
  for (const listener of Array.from(turn.subscribers)) {
    try {
      listener(event);
    } catch {
      // A broken subscriber must not keep the turn from closing.
    }
  }
  turn.subscribers.clear();
  turn.events.length = 0;
}

function get(userId, conversationId) {
  const turn = turns.get(turnKey(userId, conversationId));
  return turn ? { startedAt: turn.startedAt } : null;
}

function replayEvent(turn, event) {
  if (turn.replayTruncated || !event || typeof event !== 'object') return;
  const last = turn.events[turn.events.length - 1];
  // Consecutive text pieces are one visible change as far as a replay is
  // concerned. Keeping them separate would make a long answer huge and gain
  // nothing: the client appends them exactly the same way.
  if (event.type === 'token' && last && last.type === 'token'
      && event.delta != null && last.delta != null) {
    const delta = String(event.delta);
    if (turn.replayChars + delta.length > MAX_REPLAY_CHARS) {
      turn.replayTruncated = true;
      return;
    }
    last.delta += delta;
    turn.replayChars += delta.length;
    return;
  }

  const copy = { ...event };
  let size;
  try {
    size = JSON.stringify(copy).length;
  } catch {
    return;
  }
  if (turn.events.length >= MAX_REPLAY_EVENTS || turn.replayChars + size > MAX_REPLAY_CHARS) {
    turn.replayTruncated = true;
    return;
  }
  turn.events.push(copy);
  turn.replayChars += size;
}

// Record one event for returning clients and, when the event loop yields,
// hand it to every live subscriber. Publishing happens even when the original
// browser connection is gone: that connection is not the turn.
function publish(userId, conversationId, event) {
  const turn = turns.get(turnKey(userId, conversationId));
  if (!turn) return;
  replayEvent(turn, event);
  for (const listener of Array.from(turn.subscribers)) {
    try {
      listener(event);
    } catch {
      turn.subscribers.delete(listener);
    }
  }
}

// Attach to a running turn. The snapshot and the subscription are taken in
// the same synchronous step, so no event can fall between them. Returns null
// when the turn has already finished (caller should reload the transcript).
function subscribe(userId, conversationId, listener) {
  const turn = turns.get(turnKey(userId, conversationId));
  if (!turn) return null;
  turn.subscribers.add(listener);
  return {
    startedAt: turn.startedAt,
    events: turn.events.slice(),
    truncated: turn.replayTruncated,
    unsubscribe() {
      turn.subscribers.delete(listener);
    },
  };
}

// Queue a user message for a running turn. Returns false if there is no
// active turn to steer (caller should fall back to a normal send).
function pushMessage(userId, conversationId, message) {
  const turn = turns.get(turnKey(userId, conversationId));
  if (!turn) return false;
  if (!Array.isArray(turn.pending)) turn.pending = [];
  turn.pending.push(message);
  return true;
}

// Drain and return any messages queued for a running turn.
function drainMessages(userId, conversationId) {
  const turn = turns.get(turnKey(userId, conversationId));
  if (!turn || !Array.isArray(turn.pending) || turn.pending.length === 0) return [];
  const messages = turn.pending.slice();
  turn.pending.length = 0;
  return messages;
}

module.exports = {
  begin,
  end,
  get,
  publish,
  subscribe,
  pushMessage,
  drainMessages,
};
