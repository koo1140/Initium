// Tracks the turns that are still being generated on the server. A turn is
// not tied to the browser connection: closing the window or switching chats
// must not stop it. This registry lets a returning client ask whether the
// conversation still has work in flight, and lets a new message steer it.
const turns = new Map();

function turnKey(userId, conversationId) {
  return `${userId}:${conversationId}`;
}

function begin(userId, conversationId) {
  const key = turnKey(userId, conversationId);
  const existing = turns.get(key);
  if (existing) return { ...existing, pending: undefined };
  const turn = { startedAt: Date.now(), pending: [] };
  turns.set(key, turn);
  return { startedAt: turn.startedAt };
}

function end(userId, conversationId) {
  turns.delete(turnKey(userId, conversationId));
}

function get(userId, conversationId) {
  const turn = turns.get(turnKey(userId, conversationId));
  return turn ? { startedAt: turn.startedAt } : null;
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
  pushMessage,
  drainMessages,
};
