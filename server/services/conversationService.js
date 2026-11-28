const crypto = require('crypto');
const db = require('../db/client');

// Titles hold the first message (or a user rename). Nothing truncates a
// title here: the chat-top pill lets a long title overflow and scrolls it
// sideways, and the sidebar listing ellipsizes it with CSS on its own.
function deriveTitle(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    // Surrounding quotes are decoration, not part of the title — and the
    // spaces they leave behind have to go too.
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  return cleaned || 'New chat';
}

async function listConversations(userId) {
  const result = await db.execute({
    // Newest first, and "newest" means the chat that was used last: the
    // one you just sent a message in belongs on top. updated_at carries
    // millisecond precision (see touchConversation), so the order is
    // strict; the extra columns only break a tie that should not happen.
    sql: 'SELECT id, title, created_at, updated_at, operations FROM conversations WHERE user_id = ? ORDER BY updated_at DESC, created_at DESC, id DESC',
    args: [userId],
  });
  return result.rows;
}

async function getConversation(userId, conversationId) {
  const convResult = await db.execute({
    sql: 'SELECT id, title, created_at, operations FROM conversations WHERE id = ? AND user_id = ?',
    args: [conversationId, userId],
  });
  const conversation = convResult.rows[0];
  if (!conversation) return null;

  const messagesResult = await db.execute({
    sql: 'SELECT id, role, content, tool_calls, generation_times, trace, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC',
    args: [conversationId],
  });

  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.created_at,
    operations: Number(conversation.operations) || 0,
    messages: messagesResult.rows.map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      toolCalls: row.tool_calls ? JSON.parse(row.tool_calls) : null,
      generationTimes: row.generation_times ? JSON.parse(row.generation_times) : null,
      trace: row.trace ? JSON.parse(row.trace) : null,
      createdAt: row.created_at,
    })),
  };
}

async function createConversation(userId, firstMessage) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: 'INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)',
    args: [id, userId, deriveTitle(firstMessage)],
  });
  return id;
}

async function touchConversation(conversationId) {
  await db.execute({
    // strftime's %f gives milliseconds, datetime('now') only whole seconds.
    // Two chats used within the same second would tie, and the history
    // would then order them by whatever the database felt like - the chat
    // you just wrote in would not reliably be the one on top. The
    // comparison keeps the stamp from ever moving backwards, so the
    // newest chat is always the first row.
    sql: "UPDATE conversations SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ? AND updated_at <= strftime('%Y-%m-%d %H:%M:%f', 'now')",
    args: [conversationId],
  });
}

// How many operations the assistant has run for this chat. The browser owns
// the counter (it is the side that knows when the answer, the title, the
// highlight and the suggestions start and stop) and writes the running
// total here, so the number survives a reload and comes back with the chat.
async function setOperations(conversationId, count) {
  const total = Math.max(0, Math.round(Number(count) || 0));
  await db.execute({
    sql: 'UPDATE conversations SET operations = ? WHERE id = ?',
    args: [total, conversationId],
  });
  return total;
}

async function updateTitle(conversationId, title, source) {
  const derived = deriveTitle(title);
  const nextSource = source === 'user' ? 'user' : 'auto';
  try {
    await db.execute({
      sql: 'UPDATE conversations SET title = ?, title_source = ? WHERE id = ?',
      args: [derived, nextSource, conversationId],
    });
  } catch (error) {
    // Database predates the title_source column: the title still has to be
    // saved, only the "was this a user rename" flag is lost.
    console.error('Failed to set title source:', error.message);
    await db.execute({
      sql: 'UPDATE conversations SET title = ? WHERE id = ?',
      args: [derived, conversationId],
    });
  }
  // Return what was actually stored: callers hand this straight back to the
  // client, and a title that differs from the stored one (stray quotes,
  // doubled spaces) would show up in the UI until the next reload.
  return derived;
}

// 'user' once the user has named the chat by hand. A generated title is then
// never applied, so a rename made while the first reply was still streaming
// survives instead of being overwritten a few seconds later.
async function getTitleSource(conversationId) {
  try {
    const result = await db.execute({
      sql: 'SELECT title_source FROM conversations WHERE id = ?',
      args: [conversationId],
    });
    return result.rows.length ? result.rows[0].title_source : null;
  } catch (error) {
    // A database that predates the column must not break the endpoint that
    // asks for it: fall back to "not user-set" and keep generating titles.
    console.error('Failed to read title source:', error.message);
    return null;
  }
}

async function getConversationHistory(conversationId) {
  const result = await db.execute({
    sql: 'SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC',
    args: [conversationId],
  });
  return result.rows.map((row) => ({ role: row.role, content: row.content }));
}

async function getAssistantMessageContext(userId, conversationId, messageId) {
  const result = await db.execute({
    sql: 'SELECT m.id, m.role, m.content FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.conversation_id = ? AND c.user_id = ? ORDER BY m.created_at ASC, m.id ASC',
    args: [conversationId, userId],
  });
  const rows = result.rows;
  const index = rows.findIndex((row) => row.id === messageId && row.role === 'assistant');
  if (index === -1) return null;
  return {
    content: rows[index].content,
    previousMessages: rows.slice(Math.max(0, index - 8), index).map((row) => ({ role: row.role, content: row.content })),
  };
}

async function saveMessage(conversationId, role, content, toolCalls, generationTimes, trace) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: 'INSERT INTO messages (id, conversation_id, role, content, tool_calls, generation_times, trace) VALUES (?, ?, ?, ?, ?, ?, ?)',
    args: [id, conversationId, role, content, toolCalls ? JSON.stringify(toolCalls) : null, generationTimes ? JSON.stringify(generationTimes) : null, trace ? JSON.stringify(trace) : null],
  });
  return id;
}

async function updateLastAssistantMessage(conversationId, content) {
  const result = await db.execute({
    sql: "SELECT id FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1",
    args: [conversationId],
  });
  const message = result.rows[0];
  if (!message) return;
  await db.execute({
    sql: 'UPDATE messages SET content = ? WHERE id = ?',
    args: [content, message.id],
  });
}

async function updateAssistantMessage(conversationId, messageId, content) {
  await db.execute({
    sql: "UPDATE messages SET content = ? WHERE id = ? AND conversation_id = ? AND role = 'assistant'",
    args: [content, messageId, conversationId],
  });
}

async function deleteConversation(userId, conversationId) {
  const result = await db.execute({
    sql: 'SELECT id FROM conversations WHERE id = ? AND user_id = ?',
    args: [conversationId, userId],
  });
  if (!result.rows[0]) return false;

  await db.execute({ sql: 'DELETE FROM messages WHERE conversation_id = ?', args: [conversationId] });
  await db.execute({ sql: 'DELETE FROM conversations WHERE id = ?', args: [conversationId] });
  return true;
}

async function deleteAllConversations(userId) {
  const convs = await db.execute({
    sql: 'SELECT id FROM conversations WHERE user_id = ?',
    args: [userId],
  });
  for (const row of convs.rows) {
    await db.execute({ sql: 'DELETE FROM messages WHERE conversation_id = ?', args: [row.id] });
  }
  await db.execute({ sql: 'DELETE FROM conversations WHERE user_id = ?', args: [userId] });
  return true;
}

async function ownsConversation(userId, conversationId) {
  const result = await db.execute({
    sql: 'SELECT id FROM conversations WHERE id = ? AND user_id = ?',
    args: [conversationId, userId],
  });
  return Boolean(result.rows[0]);
}

module.exports = {
  listConversations,
  getConversation,
  createConversation,
  touchConversation,
  setOperations,
  updateTitle,
  getTitleSource,
  getConversationHistory,
  getAssistantMessageContext,
  saveMessage,
  updateLastAssistantMessage,
  updateAssistantMessage,
  deleteConversation,
  deleteAllConversations,
  ownsConversation,
};
