const crypto = require('crypto');
const db = require('../db/client');
const activityService = require('./activityService');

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

async function listConversations(userId, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : null;
  const offset = Number.isInteger(options.offset) && options.offset > 0 ? options.offset : 0;
  const args = [userId];
  let sql = 'SELECT id, title, created_at, updated_at, operations FROM conversations WHERE user_id = ? ORDER BY updated_at DESC, created_at DESC, id DESC';
  if (limit) {
    sql += ' LIMIT ? OFFSET ?';
    args.push(limit, offset);
  }
  const result = await db.execute({ sql, args });
  if (!limit) return { rows: result.rows, total: result.rows.length };
  const count = await db.execute({
    sql: 'SELECT COUNT(*) AS total FROM conversations WHERE user_id = ?',
    args: [userId],
  });
  return { rows: result.rows, total: Number(count.rows[0] && count.rows[0].total) || 0 };
}

async function getConversation(userId, conversationId, options = {}) {
  const convResult = await db.execute({
    sql: 'SELECT id, title, created_at, operations FROM conversations WHERE id = ? AND user_id = ?',
    args: [conversationId, userId],
  });
  const conversation = convResult.rows[0];
  if (!conversation) return null;

  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(200, options.limit) : null;
  const beforeCreatedAt = typeof options.beforeCreatedAt === 'string' ? options.beforeCreatedAt : null;
  const beforeSeq = options.beforeSeq === undefined || options.beforeSeq === null
    ? null
    : (Number.isFinite(Number(options.beforeSeq)) ? Number(options.beforeSeq) : null);
  const columns = 'rowid AS seq, id, role, content, tool_calls, generation_times, trace, question, created_at';
  let messagesResult;
  let rows;
  let hasMore = false;

  if (limit) {
    const args = [conversationId];
    let sql = `SELECT ${columns} FROM messages WHERE conversation_id = ?`;
    if (beforeCreatedAt && beforeSeq !== null) {
      sql += ' AND (created_at < ? OR (created_at = ? AND rowid < ?))';
      args.push(beforeCreatedAt, beforeCreatedAt, beforeSeq);
    }
    sql += ' ORDER BY created_at DESC, rowid DESC LIMIT ?';
    args.push(limit + 1);
    messagesResult = await db.execute({ sql, args });
    if (messagesResult.rows.length > limit) {
      hasMore = true;
      rows = messagesResult.rows.slice(0, limit);
    } else {
      rows = messagesResult.rows.slice();
    }
    rows.reverse();
  } else {
    messagesResult = await db.execute({
      sql: `SELECT ${columns} FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`,
      args: [conversationId],
    });
    rows = messagesResult.rows;
  }

  const messages = rows.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    toolCalls: row.tool_calls ? JSON.parse(row.tool_calls) : null,
    generationTimes: row.generation_times ? JSON.parse(row.generation_times) : null,
    trace: row.trace ? JSON.parse(row.trace) : null,
    question: row.question ? JSON.parse(row.question) : null,
    createdAt: row.created_at,
  }));

  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.created_at,
    operations: Number(conversation.operations) || 0,
    messages,
    hasMore,
    nextBefore: hasMore && messages.length
      ? messages[0].createdAt + '|' + rows[0].seq
      : null,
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
    sql: 'SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC',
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

async function saveMessage(conversationId, role, content, toolCalls, generationTimes, trace, question, clientRequestId) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO messages (id, conversation_id, role, content, tool_calls, generation_times, trace, question, client_request_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))`,
    args: [id, conversationId, role, content, toolCalls ? JSON.stringify(toolCalls) : null, generationTimes ? JSON.stringify(generationTimes) : null, trace ? JSON.stringify(trace) : null, question ? JSON.stringify(question) : null, clientRequestId || null],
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

async function prepareRetry(conversationId, assistantMessageId) {
  const result = await db.execute({
    sql: 'SELECT id, role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC',
    args: [conversationId],
  });
  const rows = result.rows;
  if (!rows.length) return null;

  // With an id, retry that exact reply. Without one, retry the trailing
  // assistant message. Either way only the last message can be replaced:
  // deleting an older reply would orphan the turns that came after it.
  // A turn whose assistant row was never written (the server failed before
  // saving the error reply) ends on the user message; that user message is
  // reused as-is.
  const index = assistantMessageId
    ? rows.findIndex((row) => row.id === assistantMessageId)
    : rows.length - 1;
  if (index === -1 || index !== rows.length - 1) return null;

  let userIndex;
  let removedAssistantId = null;
  if (rows[index].role === 'assistant') {
    userIndex = index - 1;
    removedAssistantId = rows[index].id;
  } else if (!assistantMessageId && rows[index].role === 'user') {
    userIndex = index;
  } else {
    return null;
  }
  while (userIndex >= 0 && rows[userIndex].role !== 'user') userIndex--;
  if (userIndex === -1) return null;

  if (removedAssistantId) {
    await db.execute({
      sql: "DELETE FROM messages WHERE id = ? AND conversation_id = ? AND role = 'assistant'",
      args: [removedAssistantId, conversationId],
    });
  }

  return { userMessage: rows[userIndex].content, assistantMessageId: removedAssistantId };
}

// A send that failed after the server had already saved it is retried with
// the same client-generated id. Finding the row means the turn exists, so
// the conversation is reused instead of a second one being created.
async function findUserMessageByClientRequestId(userId, clientRequestId) {
  if (!clientRequestId) return null;
  const result = await db.execute({
    sql: `SELECT messages.id, messages.conversation_id, messages.content
          FROM messages
          JOIN conversations ON conversations.id = messages.conversation_id
          WHERE conversations.user_id = ? AND messages.role = 'user' AND messages.client_request_id = ?
          LIMIT 1`,
    args: [userId, clientRequestId],
  });
  return result.rows[0] || null;
}

async function deleteConversation(userId, conversationId) {
  const result = await db.execute({
    sql: 'SELECT id FROM conversations WHERE id = ? AND user_id = ?',
    args: [conversationId, userId],
  });
  if (!result.rows[0]) return false;

  await db.execute({ sql: 'DELETE FROM messages WHERE conversation_id = ?', args: [conversationId] });
  await activityService.deleteForConversation(conversationId);
  await db.execute({ sql: 'DELETE FROM conversations WHERE id = ?', args: [conversationId] });
  return true;
}

async function deleteAllConversations(userId) {
  const convs = await db.execute({
    sql: 'SELECT id FROM conversations WHERE user_id = ?',
    args: [userId],
  });
  await activityService.deleteAllForConversations(convs.rows.map((row) => row.id));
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
  prepareRetry,
  findUserMessageByClientRequestId,
  deleteConversation,
  deleteAllConversations,
  ownsConversation,
};
