const crypto = require('crypto');
const db = require('../db/client');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_STRING = 4000;
const MAX_DETAILS = 24000;

const KIND_LABELS = {
  answer: 'AI response',
  title: 'Title generation',
  highlight: 'Highlight pass',
  suggestions: 'Follow-up suggestions',
  retry: 'Retry',
};

const STATUSES = new Set([
  'success',
  'failed',
  'rejected',
  'empty',
  'retried',
  'requested',
  'skipped',
  'question',
]);

function clampNumber(value) {
  const number = Math.round(Number(value) || 0);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

function clipString(value, max = MAX_STRING) {
  const text = String(value == null ? '' : value);
  if (text.length <= max) return text;
  return text.slice(0, max) + '\n…[truncated]';
}

// Details are stored as JSON and echoed back to the browser, so every value
// is bounded here rather than trusting each caller to remember. A runaway
// model response must not turn one activity row into a multi-megabyte event.
function boundValue(value, depth = 0) {
  if (value == null) return null;
  if (typeof value === 'string') return clipString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth > 6) return null;
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((item) => boundValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const result = {};
    Object.keys(value).slice(0, 80).forEach((key) => {
      result[key] = boundValue(value[key], depth + 1);
    });
    return result;
  }
  return null;
}

// The window snapshot is the one part of the details the header meter cannot
// live without. It is also tiny. When the rest of a long tool trace has to be
// cut to stay under the size budget, keep the snapshot and the short metadata
// needed by the activity menu instead of replacing everything with a preview.
function compactDetails(details, serialized) {
  const compact = {
    truncated: true,
    preview: clipString(serialized, 1000),
  };
  if (details.context && typeof details.context === 'object') {
    compact.context = details.context;
  }
  ['messageId', 'retry', 'question', 'toolTokens', 'statusCode'].forEach((key) => {
    if (details[key] !== undefined && details[key] !== null) compact[key] = details[key];
  });
  if (typeof details.reply === 'string') compact.reply = clipString(details.reply, 2000);
  if (typeof details.error === 'string') compact.error = clipString(details.error, 1000);
  if (typeof details.highlighted === 'string') compact.highlighted = clipString(details.highlighted, 1000);
  if (typeof details.title === 'string') compact.title = clipString(details.title, 200);
  if (Array.isArray(details.generationTimes)) {
    compact.generationTimes = details.generationTimes.slice(-20);
  }
  if (Array.isArray(details.suggestions)) {
    compact.suggestions = details.suggestions.slice(0, 5).map((item) => clipString(item, 300));
  }
  if (Array.isArray(details.questions)) {
    compact.questions = details.questions.slice(0, 5).map((question) => boundValue(question, 3));
  }
  if (Array.isArray(details.tools)) {
    compact.tools = details.tools.slice(-5).map((tool) => ({
      name: clipString(tool && tool.name, 80),
      durationMs: Number.isFinite(Number(tool && tool.durationMs)) ? Number(tool.durationMs) : null,
      result: tool && tool.result && typeof tool.result === 'object'
        ? { error: tool.result.error ? clipString(tool.result.error, 600) : undefined }
        : undefined,
    }));
  }
  const result = JSON.stringify(compact);
  if (result.length <= MAX_DETAILS) return result;
  // Even the compact form can overflow if a preserved value is unexpectedly
  // wide. The context column still carries the window reading, so this last
  // resort is allowed to be sparse.
  return JSON.stringify({
    truncated: true,
    context: details.context || undefined,
    preview: clipString(serialized, 1000),
  });
}

function serializeDetails(details) {
  const bounded = boundValue(details || {});
  let serialized;
  try {
    serialized = JSON.stringify(bounded);
  } catch (error) {
    serialized = JSON.stringify({ error: 'Activity details could not be serialized.' });
  }
  if (serialized.length <= MAX_DETAILS) return serialized;
  return compactDetails(bounded, serialized);
}

function normalizeTimestamp(value, fallback) {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function normalizeContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return boundValue(value);
}

function normalizeRecord(activity) {
  const startedAt = normalizeTimestamp(activity.startedAt);
  const finishedAt = normalizeTimestamp(activity.finishedAt, startedAt);
  const durationMs = activity.durationMs == null
    ? Math.max(0, new Date(finishedAt).getTime() - new Date(startedAt).getTime())
    : clampNumber(activity.durationMs);
  const kind = Object.prototype.hasOwnProperty.call(KIND_LABELS, activity.kind) ? activity.kind : 'answer';
  const status = STATUSES.has(activity.status) ? activity.status : 'success';
  const details = { ...(activity.details && typeof activity.details === 'object' ? activity.details : {}) };
  const context = normalizeContext(activity.context || details.context);
  if (context) details.context = context;
  const inputTokens = clampNumber(activity.inputTokens);
  const outputTokens = clampNumber(activity.outputTokens);
  const toolTokens = Math.min(inputTokens, clampNumber(activity.toolTokens));
  const thinkingTokens = Math.min(outputTokens, clampNumber(activity.thinkingTokens));
  return {
    id: activity.id || crypto.randomUUID(),
    conversationId: activity.conversationId,
    messageId: activity.messageId || null,
    kind,
    label: clipString(activity.label || KIND_LABELS[kind], 120),
    status,
    inputTokens,
    outputTokens,
    toolTokens,
    thinkingTokens,
    totalTokens: inputTokens + outputTokens,
    model: typeof activity.model === 'string' && activity.model.trim()
      ? clipString(activity.model.trim(), 180)
      : null,
    startedAt,
    finishedAt,
    durationMs,
    details,
    context,
  };
}

async function recordActivity(userId, conversationId, activity) {
  if (!userId || !conversationId) return null;
  const owns = await db.execute({
    sql: 'SELECT id FROM conversations WHERE id = ? AND user_id = ?',
    args: [conversationId, userId],
  });
  if (!owns.rows.length) return null;

  const record = normalizeRecord({
    ...activity,
    conversationId,
  });
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, message_id, kind, status, label,
             input_tokens, output_tokens, tool_tokens, thinking_tokens, model,
             details, context, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      record.id,
      conversationId,
      record.messageId,
      record.kind,
      record.status,
      record.label,
      record.inputTokens,
      record.outputTokens,
      record.toolTokens,
      record.thinkingTokens,
      record.model,
      serializeDetails(record.details),
      record.context ? JSON.stringify(record.context) : null,
      record.startedAt,
      record.finishedAt,
    ],
  });
  // Return the exact record the browser should archive: the same id means
  // the live copy and the database row cannot turn into two rows.
  return {
    ...record,
    details: boundValue(record.details || {}),
    context: record.context || null,
  };
}

function rowToRecord(row) {
  let details = {};
  if (row.details) {
    try {
      details = JSON.parse(row.details);
    } catch (error) {
      details = { error: 'Stored activity details could not be read.' };
    }
  }
  if (!details || typeof details !== 'object') details = {};
  let context = null;
  if (row.context) {
    try {
      const parsed = JSON.parse(row.context);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) context = parsed;
    } catch (error) {
      context = null;
    }
  }
  // Rows written before the column existed keep their snapshot in details.
  if (!context && details.context && typeof details.context === 'object') {
    context = details.context;
  }
  // The activity menu still reads details.context; put the preserved snapshot
  // back when details truncation dropped it.
  if (context && !details.context) details.context = context;
  const inputTokens = clampNumber(row.input_tokens);
  const outputTokens = clampNumber(row.output_tokens);
  const toolTokens = Math.min(inputTokens, clampNumber(row.tool_tokens));
  const thinkingTokens = Math.min(outputTokens, clampNumber(row.thinking_tokens));
  return {
    id: row.id,
    conversationId: row.conversation_id,
    messageId: row.message_id || null,
    kind: row.kind,
    label: row.label || KIND_LABELS[row.kind] || row.kind,
    status: row.status || 'success',
    inputTokens,
    outputTokens,
    toolTokens,
    thinkingTokens,
    totalTokens: inputTokens + outputTokens,
    model: row.model || null,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: clampNumber(row.duration_ms),
    details,
    context,
  };
}

async function listActivity(userId, conversationId, limit = DEFAULT_LIMIT) {
  const count = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT));
  const result = await db.execute({
    sql: `SELECT a.id, a.conversation_id, a.message_id, a.kind, a.status, a.label,
                 a.input_tokens, a.output_tokens, a.tool_tokens, a.thinking_tokens,
                 a.model, a.details, a.context, a.started_at,
                 a.finished_at,
                 (julianday(a.finished_at) - julianday(a.started_at)) * 86400000 AS duration_ms
          FROM activity a
          JOIN conversations c ON c.id = a.conversation_id
          WHERE a.conversation_id = ? AND c.user_id = ?
          ORDER BY a.started_at DESC, a.rowid DESC
          LIMIT ?`,
    args: [conversationId, userId, count],
  });
  return result.rows.map(rowToRecord);
}

async function deleteForConversation(conversationId) {
  await db.execute({ sql: 'DELETE FROM activity WHERE conversation_id = ?', args: [conversationId] });
}

async function deleteAllForConversations(conversationIds) {
  for (const conversationId of conversationIds) {
    await deleteForConversation(conversationId);
  }
}

module.exports = {
  recordActivity,
  listActivity,
  deleteForConversation,
  deleteAllForConversations,
  KIND_LABELS,
};
