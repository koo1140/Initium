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

function serializeDetails(details) {
  const bounded = boundValue(details || {});
  let serialized;
  try {
    serialized = JSON.stringify(bounded);
  } catch (error) {
    serialized = JSON.stringify({ error: 'Activity details could not be serialized.' });
  }
  if (serialized.length <= MAX_DETAILS) return serialized;
  return JSON.stringify({
    truncated: true,
    preview: clipString(serialized, 2000),
  });
}

function normalizeTimestamp(value, fallback) {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function normalizeRecord(activity) {
  const startedAt = normalizeTimestamp(activity.startedAt);
  const finishedAt = normalizeTimestamp(activity.finishedAt, startedAt);
  const durationMs = activity.durationMs == null
    ? Math.max(0, new Date(finishedAt).getTime() - new Date(startedAt).getTime())
    : clampNumber(activity.durationMs);
  const kind = Object.prototype.hasOwnProperty.call(KIND_LABELS, activity.kind) ? activity.kind : 'answer';
  const status = STATUSES.has(activity.status) ? activity.status : 'success';
  return {
    id: activity.id || crypto.randomUUID(),
    conversationId: activity.conversationId,
    messageId: activity.messageId || null,
    kind,
    label: clipString(activity.label || KIND_LABELS[kind], 120),
    status,
    inputTokens: clampNumber(activity.inputTokens),
    outputTokens: clampNumber(activity.outputTokens),
    totalTokens: clampNumber(activity.inputTokens) + clampNumber(activity.outputTokens),
    startedAt,
    finishedAt,
    durationMs,
    details: activity.details || {},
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
             input_tokens, output_tokens, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      record.id,
      conversationId,
      record.messageId,
      record.kind,
      record.status,
      record.label,
      record.inputTokens,
      record.outputTokens,
      serializeDetails(record.details),
      record.startedAt,
      record.finishedAt,
    ],
  });
  // Return the exact record the browser should archive: the same id means
  // the live copy and the database row cannot turn into two rows.
  return {
    ...record,
    details: boundValue(record.details || {}),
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
  return {
    id: row.id,
    conversationId: row.conversation_id,
    messageId: row.message_id || null,
    kind: row.kind,
    label: row.label || KIND_LABELS[row.kind] || row.kind,
    status: row.status || 'success',
    inputTokens: clampNumber(row.input_tokens),
    outputTokens: clampNumber(row.output_tokens),
    totalTokens: clampNumber(row.input_tokens) + clampNumber(row.output_tokens),
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: clampNumber(row.duration_ms),
    details,
  };
}

async function listActivity(userId, conversationId, limit = DEFAULT_LIMIT) {
  const count = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT));
  const result = await db.execute({
    sql: `SELECT a.id, a.conversation_id, a.message_id, a.kind, a.status, a.label,
                 a.input_tokens, a.output_tokens, a.details, a.started_at,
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
