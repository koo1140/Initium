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

// A LIKE term is the user's text, not a pattern: %, _ and the escape
// character itself have to be escaped so a query like "100%" only finds the
// chats that actually contain those three characters.
function escapeLikeTerm(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

// The exact place a message matched can be far down a long reply. Keep a
// short window around it so the history navigator can show why the chat is
// in the results without shipping the whole message to the browser.
function buildSearchSnippet(content, query) {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const needle = String(query || '');
  if (!needle) return text.length > 160 ? text.slice(0, 160) + '…' : text;
  const index = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase());
  const start = index > 36 ? index - 36 : 0;
  const end = Math.min(
    text.length,
    Math.max(start + 160, index >= 0 ? index + needle.length : 0)
  );
  let snippet = text.slice(start, end);
  if (start > 0) snippet = '…' + snippet;
  if (end < text.length) snippet += '…';
  return snippet;
}

async function listConversations(userId, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : null;
  const offset = Number.isInteger(options.offset) && options.offset > 0 ? options.offset : 0;
  const query = typeof options.query === 'string' ? options.query.trim().slice(0, 200) : '';
  const mode = options.mode === 'title' || options.mode === 'content' ? options.mode : 'both';
  const like = query ? `%${escapeLikeTerm(query)}%` : null;
  const selectArgs = [];

  let sql = 'SELECT c.id, c.title, c.created_at, c.updated_at, c.operations';
  if (like && mode !== 'title') {
    // The first matching message is enough to explain a content hit.
    sql += ", (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\' ORDER BY m.created_at ASC, m.rowid ASC LIMIT 1) AS match_content";
    selectArgs.push(like);
  }

  let where = 'c.user_id = ?';
  const whereArgs = [userId];
  if (like) {
    if (mode === 'title') {
      where += " AND c.title LIKE ? ESCAPE '\\'";
      whereArgs.push(like);
    } else if (mode === 'content') {
      where += " AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\')";
      whereArgs.push(like);
    } else {
      where += " AND (c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\'))";
      whereArgs.push(like, like);
    }
  }

  sql += ' FROM conversations c WHERE ' + where + ' ORDER BY c.updated_at DESC, c.created_at DESC, c.id DESC';
  const args = selectArgs.concat(whereArgs);
  if (limit) {
    sql += ' LIMIT ? OFFSET ?';
    args.push(limit, offset);
  }

  const result = await db.execute({ sql, args });
  const rows = result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    created_at: row.created_at,
    updated_at: row.updated_at,
    operations: row.operations,
    snippet: like && mode !== 'title' && row.match_content
      ? buildSearchSnippet(row.match_content, query)
      : '',
  }));

  if (!limit) return { rows, total: rows.length };
  const count = await db.execute({
    sql: 'SELECT COUNT(*) AS total FROM conversations c WHERE ' + where,
    args: whereArgs,
  });
  return { rows, total: Number(count.rows[0] && count.rows[0].total) || 0 };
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
  const columns = 'rowid AS seq, id, role, content, images, tool_calls, generation_times, trace, question, created_at';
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
    images: row.images ? JSON.parse(row.images) : null,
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
// the counter (it is the side that knows when the answer and the generated
// title start and stop) and writes the running total here, so the number
// survives a reload and comes back with the chat.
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
    sql: 'SELECT role, content, images FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC',
    args: [conversationId],
  });
  return result.rows.map((row) => {
    const message = { role: row.role, content: row.content };
    if (row.role === 'user' && row.images) {
      try {
        const images = JSON.parse(row.images);
        if (Array.isArray(images) && images.length) message.images = images;
      } catch {
        // A malformed attachment column must not break the conversation.
      }
    }
    return message;
  });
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

async function saveMessage(conversationId, role, content, toolCalls, generationTimes, trace, question, clientRequestId, images, usage) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO messages (id, conversation_id, role, content, images, tool_calls, generation_times, trace, question, client_request_id, usage, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))`,
    args: [
      id,
      conversationId,
      role,
      content,
      Array.isArray(images) && images.length ? JSON.stringify(images) : null,
      toolCalls ? JSON.stringify(toolCalls) : null,
      generationTimes ? JSON.stringify(generationTimes) : null,
      trace ? JSON.stringify(trace) : null,
      question ? JSON.stringify(question) : null,
      clientRequestId || null,
      usage && typeof usage === 'object' ? JSON.stringify(usage) : null,
    ],
  });
  return id;
}

// Sum the categorized usage saved on every assistant message of a chat. It is
// the authoritative session total: retries and edits delete the assistant
// messages they replace, so their cost drops out automatically instead of
// being counted a second time.
//
// Older replies predate the `usage` column. Their activity row still knows
// the provider's prompt/completion counts and their trace still holds any
// reasoning text, so reconstruct a best-effort categorized row from those
// instead of dropping the turn from the cumulative session total.
function estimateStoredTokens(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'string') return value ? Math.max(1, Math.ceil(value.length / 4)) : 0;
  if (typeof value === 'object') {
    try {
      const text = JSON.stringify(value);
      return text && text !== '{}' ? Math.max(1, Math.ceil(text.length / 4)) : 0;
    } catch {
      return 0;
    }
  }
  return estimateStoredTokens(String(value));
}

function traceReasoningText(trace) {
  if (!Array.isArray(trace)) return '';
  return trace
    .filter((entry) => entry && entry.type === 'reasoning' && typeof entry.content === 'string')
    .map((entry) => entry.content)
    .join('\n');
}

function traceToolEstimate(trace) {
  if (!Array.isArray(trace)) return 0;
  return trace.reduce((total, entry) => {
    if (!entry || entry.type !== 'tool' || !entry.call) return total;
    return total + estimateStoredTokens({
      args: entry.call.args,
      result: entry.call.result,
    });
  }, 0);
}

function reconstructLegacyUsage(row) {
  let trace = null;
  if (row.trace) {
    try {
      trace = JSON.parse(row.trace);
    } catch {
      trace = null;
    }
  }
  const reasoningText = traceReasoningText(trace);
  const reasoningEstimate = reasoningText.trim()
    ? Math.max(1, Math.ceil(reasoningText.length / 4))
    : 0;
  const toolEstimate = traceToolEstimate(trace);
  const inputTotal = Math.max(0, Number(row.activity_input) || 0);
  const outputTotal = Math.max(0, Number(row.activity_output) || 0);
  const hasActivity = inputTotal > 0 || outputTotal > 0;
  if (hasActivity) {
    const toolTokens = Math.min(inputTotal, toolEstimate);
    const thinkingTokens = Math.min(outputTotal, reasoningEstimate);
    return {
      inputTokens: inputTotal - toolTokens,
      toolTokens,
      outputTokens: outputTotal - thinkingTokens,
      thinkingTokens,
    };
  }
  let toolCalls = null;
  if (row.tool_calls) {
    try {
      toolCalls = JSON.parse(row.tool_calls);
    } catch {
      toolCalls = null;
    }
  }
  const visibleEstimate = estimateStoredTokens(row.content)
    + (Array.isArray(toolCalls) && toolCalls.length ? estimateStoredTokens(toolCalls) : 0);
  if (!visibleEstimate && !reasoningEstimate) return null;
  return {
    inputTokens: 0,
    toolTokens: 0,
    outputTokens: visibleEstimate,
    thinkingTokens: reasoningEstimate,
  };
}

async function getConversationUsage(conversationId) {
  const result = await db.execute({
    sql: `SELECT m.usage, m.trace, m.content, m.tool_calls,
                 a.input_tokens AS activity_input, a.output_tokens AS activity_output
          FROM messages m
          LEFT JOIN activity a ON a.id = (
            SELECT a2.id FROM activity a2
             WHERE a2.message_id = m.id AND a2.kind = 'answer'
             ORDER BY a2.started_at DESC, a2.rowid DESC
             LIMIT 1
          )
          WHERE m.conversation_id = ? AND m.role = 'assistant'
          ORDER BY m.created_at ASC, m.rowid ASC`,
    args: [conversationId],
  });
  const total = { inputTokens: 0, toolTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  for (const row of result.rows) {
    let parsed = null;
    try {
      parsed = JSON.parse(row.usage);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object') {
      parsed = reconstructLegacyUsage(row);
    }
    if (!parsed || typeof parsed !== 'object') continue;
    // Replies saved before providers without a reasoning-token breakdown were
    // handled have thinkingTokens at 0 even though their trace holds the
    // streamed reasoning. Recover that slice from the trace on read instead
    // of making the session total stay at zero forever.
    const thinking = Math.max(0, Number(parsed.thinkingTokens) || 0);
    const output = Math.max(0, Number(parsed.outputTokens) || 0);
    if (!thinking && output > 0 && row.trace) {
      let trace = null;
      try {
        trace = JSON.parse(row.trace);
      } catch {
        trace = null;
      }
      const reasoningText = traceReasoningText(trace);
      if (reasoningText.trim()) {
        const estimate = Math.max(1, Math.ceil(reasoningText.length / 4));
        const moved = Math.min(output, estimate);
        parsed.thinkingTokens = moved;
        parsed.outputTokens = output - moved;
      }
    }
    ['inputTokens', 'toolTokens', 'outputTokens', 'thinkingTokens'].forEach((key) => {
      total[key] += Math.max(0, Number(parsed[key]) || 0);
    });
  }
  total.totalTokens = total.inputTokens + total.toolTokens + total.outputTokens + total.thinkingTokens;
  return total;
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

// Editing always works on the trailing user turn: only that message is
// still coupled to a reply nobody has built on yet. The message keeps its
// id, time and place in the transcript; the assistant reply it produced is
// removed so the edited message can be answered again from a clean history.
async function prepareEdit(conversationId, content) {
  const result = await db.execute({
    sql: 'SELECT id, role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC',
    args: [conversationId],
  });
  const rows = result.rows;
  let userIndex = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].role === 'user') {
      userIndex = i;
      break;
    }
  }
  if (userIndex === -1) return null;

  const userMessageId = rows[userIndex].id;
  const previousContent = rows[userIndex].content;
  // Anything after the latest user message is the reply (or a failed reply)
  // that belonged to the old wording. Leaving it in place would make the
  // model answer the edited turn twice in a row.
  const removedMessageIds = rows.slice(userIndex + 1).map((row) => row.id);

  await db.execute({
    sql: 'UPDATE messages SET content = ? WHERE id = ? AND conversation_id = ?',
    args: [content, userMessageId, conversationId],
  });

  if (removedMessageIds.length) {
    const placeholders = removedMessageIds.map(() => '?').join(', ');
    await db.execute({
      sql: `DELETE FROM messages WHERE conversation_id = ? AND id IN (${placeholders})`,
      args: [conversationId, ...removedMessageIds],
    });
  }

  return { userMessageId, previousContent, removedMessageIds };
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
  getConversationUsage,
  getAssistantMessageContext,
  saveMessage,
  updateLastAssistantMessage,
  updateAssistantMessage,
  prepareEdit,
  prepareRetry,
  findUserMessageByClientRequestId,
  deleteConversation,
  deleteAllConversations,
  ownsConversation,
};
