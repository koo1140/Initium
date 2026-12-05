// Tracks the turns that are still being generated on the server. A turn is
// not tied to the browser connection: closing the window or switching chats
// must not stop it. This registry lets a returning client ask whether the
// conversation still has work in flight.
const turns = new Map();

function turnKey(userId, conversationId) {
  return `${userId}:${conversationId}`;
}

function begin(userId, conversationId) {
  const key = turnKey(userId, conversationId);
  const existing = turns.get(key);
  if (existing) return { ...existing };
  const turn = { startedAt: Date.now() };
  turns.set(key, turn);
  return { ...turn };
}

function end(userId, conversationId) {
  turns.delete(turnKey(userId, conversationId));
}

function get(userId, conversationId) {
  const turn = turns.get(turnKey(userId, conversationId));
  return turn ? { ...turn } : null;
}

module.exports = {
  begin,
  end,
  get,
};
