const db = require('../db/client');

// The account storage panel shows a payload estimate rather than the raw
// database file size: a shared libSQL database cannot attribute pages or
// indexes to one account. Every text value that belongs to the account is
// measured as UTF-8 bytes, which is what the row actually stores.
const STORAGE_DAYS = 14;
const TOP_CONVERSATIONS = 8;
const MAX_DAYS = 371;
const MAX_CONVERSATIONS = 100;

const MESSAGE_BYTES_SQL = `(
  COALESCE(length(CAST(m.content AS BLOB)), 0) +
  COALESCE(length(CAST(m.images AS BLOB)), 0) +
  COALESCE(length(CAST(m.tool_calls AS BLOB)), 0) +
  COALESCE(length(CAST(m.generation_times AS BLOB)), 0) +
  COALESCE(length(CAST(m.trace AS BLOB)), 0) +
  COALESCE(length(CAST(m.question AS BLOB)), 0)
)`;

const ACTIVITY_BYTES_SQL = `(
  COALESCE(length(CAST(a.label AS BLOB)), 0) +
  COALESCE(length(CAST(a.details AS BLOB)), 0)
)`;

const CONVERSATION_BYTES_SQL = `(
  COALESCE(length(CAST(c.title AS BLOB)), 0) +
  COALESCE(length(CAST(c.title_source AS BLOB)), 0)
)`;

function bytes(value) {
  return Math.max(0, Math.round(Number(value) || 0));
}

function dateKey(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function clampInt(value, fallback, min, max) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

async function getBreakdown(userId) {
  const [messageResult, activityResult, conversationResult, userResult, sessionResult, usageResult, settingsResult] = await Promise.all([
    db.execute({
      sql: `SELECT
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(length(CAST(m.content AS BLOB)), 0)), 0) AS content_bytes,
              COALESCE(SUM(COALESCE(length(CAST(m.images AS BLOB)), 0)), 0) AS images_bytes,
              COALESCE(SUM(COALESCE(length(CAST(m.tool_calls AS BLOB)), 0)), 0) AS tool_calls_bytes,
              COALESCE(SUM(COALESCE(length(CAST(m.generation_times AS BLOB)), 0)), 0) AS generation_times_bytes,
              COALESCE(SUM(COALESCE(length(CAST(m.trace AS BLOB)), 0)), 0) AS trace_bytes,
              COALESCE(SUM(COALESCE(length(CAST(m.question AS BLOB)), 0)), 0) AS question_bytes
            FROM messages m
            JOIN conversations c ON c.id = m.conversation_id
           WHERE c.user_id = ?`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(length(CAST(a.label AS BLOB)), 0)), 0) AS label_bytes,
              COALESCE(SUM(COALESCE(length(CAST(a.details AS BLOB)), 0)), 0) AS details_bytes
            FROM activity a
            JOIN conversations c ON c.id = a.conversation_id
           WHERE c.user_id = ?`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(length(CAST(c.title AS BLOB)), 0)), 0) AS title_bytes,
              COALESCE(SUM(COALESCE(length(CAST(c.title_source AS BLOB)), 0)), 0) AS title_source_bytes
            FROM conversations c
           WHERE c.user_id = ?`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT
              u.username,
              u.account_type,
              COALESCE(length(CAST(u.profile_image AS BLOB)), 0) AS profile_bytes,
              COALESCE(length(CAST(u.username AS BLOB)), 0) AS username_bytes,
              COALESCE(length(CAST(u.password_hash AS BLOB)), 0) AS password_hash_bytes,
              COALESCE(length(CAST(u.account_type AS BLOB)), 0) AS account_type_bytes
            FROM users u
           WHERE u.id = ?`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(length(CAST(s.id AS BLOB)), 0)), 0) AS id_bytes,
              COALESCE(SUM(COALESCE(length(CAST(s.expires_at AS BLOB)), 0)), 0) AS expires_bytes
            FROM sessions s
           WHERE s.user_id = ?`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(length(CAST(mu.model AS BLOB)), 0)), 0) AS model_bytes,
              COALESCE(SUM(COALESCE(length(CAST(mu.updated_at AS BLOB)), 0)), 0) AS updated_bytes
            FROM model_usage mu
           WHERE mu.user_id = ?`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(length(CAST(us.chat_provider AS BLOB)), 0)), 0) AS chat_provider_bytes,
              COALESCE(SUM(COALESCE(length(CAST(us.chat_model AS BLOB)), 0)), 0) AS chat_model_bytes,
              COALESCE(SUM(COALESCE(length(CAST(us.title_provider AS BLOB)), 0)), 0) AS title_provider_bytes,
              COALESCE(SUM(COALESCE(length(CAST(us.title_model AS BLOB)), 0)), 0) AS title_model_bytes
            FROM user_settings us
           WHERE us.user_id = ?`,
      args: [userId],
    }),
  ]);

  const message = messageResult.rows[0] || {};
  const activity = activityResult.rows[0] || {};
  const conversation = conversationResult.rows[0] || {};
  const user = userResult.rows[0] || {};
  const session = sessionResult.rows[0] || {};
  const usage = usageResult.rows[0] || {};
  const settings = settingsResult.rows[0] || {};

  const messageParts = [
    { key: 'content', bytes: bytes(message.content_bytes) },
    { key: 'images', bytes: bytes(message.images_bytes) },
    { key: 'toolCalls', bytes: bytes(message.tool_calls_bytes) },
    { key: 'generationTimes', bytes: bytes(message.generation_times_bytes) },
    { key: 'trace', bytes: bytes(message.trace_bytes) },
    { key: 'question', bytes: bytes(message.question_bytes) },
  ];
  const activityParts = [
    { key: 'labels', bytes: bytes(activity.label_bytes) },
    { key: 'details', bytes: bytes(activity.details_bytes) },
  ];
  const conversationParts = [
    { key: 'title', bytes: bytes(conversation.title_bytes) },
    { key: 'titleSource', bytes: bytes(conversation.title_source_bytes) },
  ];
  const accountParts = [
    { key: 'username', bytes: bytes(user.username_bytes) },
    { key: 'passwordHash', bytes: bytes(user.password_hash_bytes) },
    { key: 'accountType', bytes: bytes(user.account_type_bytes) },
  ];
  const sessionParts = [
    { key: 'sessionId', bytes: bytes(session.id_bytes) },
    { key: 'sessionExpiry', bytes: bytes(session.expires_bytes) },
  ];
  const usageParts = [
    { key: 'modelUsage', bytes: bytes(usage.model_bytes) + bytes(usage.updated_bytes) },
  ];
  const settingsParts = [
    {
      key: 'settings',
      bytes: bytes(settings.chat_provider_bytes) + bytes(settings.chat_model_bytes)
        + bytes(settings.title_provider_bytes) + bytes(settings.title_model_bytes),
    },
  ];

  const sumParts = (parts) => parts.reduce((total, part) => total + part.bytes, 0);
  const messageBytes = sumParts(messageParts);
  const activityBytes = sumParts(activityParts);
  const conversationBytes = sumParts(conversationParts);
  const profileBytes = bytes(user.profile_bytes);
  const accountBytes = sumParts(accountParts);
  const sessionBytes = sumParts(sessionParts);
  const usageBytes = sumParts(usageParts);
  const settingsBytes = sumParts(settingsParts);
  const otherBytes = accountBytes + sessionBytes + usageBytes + settingsBytes;
  const messageCount = bytes(message.count);
  const activityCount = bytes(activity.count);
  const conversationCount = bytes(conversation.count);

  const components = [
    { key: 'messages', bytes: messageBytes, count: messageCount, parts: messageParts },
    { key: 'activity', bytes: activityBytes, count: activityCount, parts: activityParts },
    { key: 'conversations', bytes: conversationBytes, count: conversationCount, parts: conversationParts },
    { key: 'profile', bytes: profileBytes, count: profileBytes > 0 ? 1 : 0, parts: [{ key: 'profileImage', bytes: profileBytes }] },
    { key: 'account', bytes: accountBytes, count: user.username ? 1 : 0, parts: accountParts },
    { key: 'sessions', bytes: sessionBytes, count: bytes(session.count), parts: sessionParts },
    { key: 'usage', bytes: usageBytes, count: bytes(usage.count), parts: usageParts },
    { key: 'settings', bytes: settingsBytes, count: bytes(settings.count), parts: settingsParts },
  ];

  return {
    counts: {
      conversations: conversationCount,
      messages: messageCount,
      activity: activityCount,
    },
    breakdown: [
      { key: 'messages', bytes: messageBytes, count: messageCount },
      { key: 'activity', bytes: activityBytes, count: activityCount },
      { key: 'conversations', bytes: conversationBytes, count: conversationCount },
      { key: 'profile', bytes: profileBytes, count: profileBytes > 0 ? 1 : 0 },
      { key: 'other', bytes: otherBytes, count: 0 },
    ],
    details: { components },
  };
}

async function getTopConversations(userId, limit = TOP_CONVERSATIONS) {
  const safeLimit = clampInt(limit, TOP_CONVERSATIONS, 1, MAX_CONVERSATIONS);
  const result = await db.execute({
    sql: `SELECT c.id,
                 c.title,
                 c.created_at,
                 c.updated_at,
                 COALESCE((SELECT COUNT(*)
                             FROM messages m
                            WHERE m.conversation_id = c.id), 0) AS message_count,
                 COALESCE((SELECT COUNT(*)
                             FROM messages m
                            WHERE m.conversation_id = c.id AND m.role = 'assistant'), 0) AS assistant_count,
                 COALESCE((SELECT COUNT(*)
                             FROM messages m
                            WHERE m.conversation_id = c.id AND m.role = 'user'), 0) AS user_count,
                 COALESCE((SELECT SUM(${MESSAGE_BYTES_SQL})
                             FROM messages m
                            WHERE m.conversation_id = c.id), 0) AS message_bytes,
                 COALESCE((SELECT COUNT(*)
                             FROM activity a
                            WHERE a.conversation_id = c.id), 0) AS activity_count,
                 COALESCE((SELECT SUM(${ACTIVITY_BYTES_SQL})
                             FROM activity a
                            WHERE a.conversation_id = c.id), 0) AS activity_bytes,
                 ${CONVERSATION_BYTES_SQL} AS title_bytes
            FROM conversations c
           WHERE c.user_id = ?
           ORDER BY (message_bytes + activity_bytes + title_bytes) DESC
           LIMIT ?`,
    args: [userId, safeLimit],
  });

  return result.rows.map((row) => {
    const messageBytes = bytes(row.message_bytes);
    const activityBytes = bytes(row.activity_bytes);
    const titleBytes = bytes(row.title_bytes);
    return {
      id: String(row.id || ''),
      title: String(row.title || ''),
      createdAt: row.created_at || null,
      updatedAt: row.updated_at || null,
      messageCount: bytes(row.message_count),
      assistantMessageCount: bytes(row.assistant_count),
      userMessageCount: bytes(row.user_count),
      activityCount: bytes(row.activity_count),
      messageBytes,
      activityBytes,
      titleBytes,
      totalBytes: messageBytes + activityBytes + titleBytes,
    };
  });
}

async function getDailyAdditions(userId, days = STORAGE_DAYS) {
  const spanDays = clampInt(days, STORAGE_DAYS, 1, MAX_DAYS);
  const span = `-${spanDays - 1} days`;
  const [messageResult, activityResult, conversationResult] = await Promise.all([
    db.execute({
      sql: `SELECT date(m.created_at) AS day,
                   COALESCE(SUM(${MESSAGE_BYTES_SQL}), 0) AS bytes,
                   COUNT(*) AS count
              FROM messages m
              JOIN conversations c ON c.id = m.conversation_id
             WHERE c.user_id = ? AND date(m.created_at) >= date('now', ?)
             GROUP BY day
             ORDER BY day ASC`,
      args: [userId, span],
    }),
    db.execute({
      sql: `SELECT date(a.started_at) AS day,
                   COALESCE(SUM(${ACTIVITY_BYTES_SQL}), 0) AS bytes,
                   COUNT(*) AS count
              FROM activity a
              JOIN conversations c ON c.id = a.conversation_id
             WHERE c.user_id = ? AND date(a.started_at) >= date('now', ?)
             GROUP BY day
             ORDER BY day ASC`,
      args: [userId, span],
    }),
    db.execute({
      sql: `SELECT date(c.created_at) AS day,
                   COALESCE(SUM(${CONVERSATION_BYTES_SQL}), 0) AS bytes,
                   COUNT(*) AS count
              FROM conversations c
             WHERE c.user_id = ? AND date(c.created_at) >= date('now', ?)
             GROUP BY day
             ORDER BY day ASC`,
      args: [userId, span],
    }),
  ]);

  const messageDays = new Map();
  messageResult.rows.forEach((row) => {
    const day = dateKey(row.day);
    if (day) messageDays.set(day, row);
  });
  const activityDays = new Map();
  activityResult.rows.forEach((row) => {
    const day = dateKey(row.day);
    if (day) activityDays.set(day, row);
  });
  const conversationDays = new Map();
  conversationResult.rows.forEach((row) => {
    const day = dateKey(row.day);
    if (day) conversationDays.set(day, row);
  });

  const daily = [];
  const now = new Date();
  for (let offset = spanDays - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset))
      .toISOString()
      .slice(0, 10);
    const message = messageDays.get(date);
    const activity = activityDays.get(date);
    const conversation = conversationDays.get(date);
    const messageBytes = bytes(message && message.bytes);
    const activityBytes = bytes(activity && activity.bytes);
    const conversationBytes = bytes(conversation && conversation.bytes);
    daily.push({
      date,
      messageBytes,
      activityBytes,
      conversationBytes,
      totalBytes: messageBytes + activityBytes + conversationBytes,
      messageCount: bytes(message && message.count),
      activityCount: bytes(activity && activity.count),
      conversationCount: bytes(conversation && conversation.count),
    });
  }
  return daily;
}

async function getStorageStats(userId, options = {}) {
  const days = clampInt(options.days, STORAGE_DAYS, 1, MAX_DAYS);
  const limit = clampInt(options.limit, TOP_CONVERSATIONS, 1, MAX_CONVERSATIONS);
  const breakdown = await getBreakdown(userId);
  const topConversations = await getTopConversations(userId, limit);
  const daily = await getDailyAdditions(userId, days);
  const totalBytes = breakdown.breakdown.reduce((total, entry) => total + entry.bytes, 0);

  return {
    totalBytes,
    counts: breakdown.counts,
    breakdown: breakdown.breakdown,
    details: breakdown.details,
    topConversations,
    daily,
    rangeDays: days,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getStorageStats,
};
