const db = require('../db/client');

// The account storage panel shows a payload estimate rather than the raw
// database file size: a shared libSQL database cannot attribute pages or
// indexes to one account. Every text value that belongs to the account is
// measured as UTF-8 bytes, which is what the row actually stores.
const STORAGE_DAYS = 14;
const TOP_CONVERSATIONS = 8;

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

function bytes(value) {
  return Math.max(0, Math.round(Number(value) || 0));
}

function dateKey(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

async function getBreakdown(userId) {
  const result = await db.execute({
    sql: `SELECT
            COALESCE((SELECT SUM(${MESSAGE_BYTES_SQL})
                        FROM messages m
                        JOIN conversations c ON c.id = m.conversation_id
                       WHERE c.user_id = ?), 0) AS message_bytes,
            COALESCE((SELECT COUNT(*)
                        FROM messages m
                        JOIN conversations c ON c.id = m.conversation_id
                       WHERE c.user_id = ?), 0) AS message_count,
            COALESCE((SELECT SUM(${ACTIVITY_BYTES_SQL})
                        FROM activity a
                        JOIN conversations c ON c.id = a.conversation_id
                       WHERE c.user_id = ?), 0) AS activity_bytes,
            COALESCE((SELECT COUNT(*)
                        FROM activity a
                        JOIN conversations c ON c.id = a.conversation_id
                       WHERE c.user_id = ?), 0) AS activity_count,
            COALESCE((SELECT SUM(
                        COALESCE(length(CAST(c.title AS BLOB)), 0) +
                        COALESCE(length(CAST(c.title_source AS BLOB)), 0))
                        FROM conversations c
                       WHERE c.user_id = ?), 0) AS conversation_bytes,
            COALESCE((SELECT COUNT(*)
                        FROM conversations c
                       WHERE c.user_id = ?), 0) AS conversation_count,
            COALESCE((SELECT length(CAST(u.profile_image AS BLOB))
                        FROM users u
                       WHERE u.id = ?), 0) AS profile_bytes,
            COALESCE((SELECT SUM(
                        COALESCE(length(CAST(u.username AS BLOB)), 0) +
                        COALESCE(length(CAST(u.password_hash AS BLOB)), 0) +
                        COALESCE(length(CAST(u.account_type AS BLOB)), 0))
                        FROM users u
                       WHERE u.id = ?), 0) AS account_bytes,
            COALESCE((SELECT SUM(
                        COALESCE(length(CAST(s.id AS BLOB)), 0) +
                        COALESCE(length(CAST(s.expires_at AS BLOB)), 0))
                        FROM sessions s
                       WHERE s.user_id = ?), 0) AS session_bytes,
            COALESCE((SELECT SUM(
                        COALESCE(length(CAST(mu.model AS BLOB)), 0) +
                        COALESCE(length(CAST(mu.updated_at AS BLOB)), 0))
                        FROM model_usage mu
                       WHERE mu.user_id = ?), 0) AS usage_bytes,
            COALESCE((SELECT SUM(
                        COALESCE(length(CAST(us.chat_provider AS BLOB)), 0) +
                        COALESCE(length(CAST(us.chat_model AS BLOB)), 0) +
                        COALESCE(length(CAST(us.title_provider AS BLOB)), 0) +
                        COALESCE(length(CAST(us.title_model AS BLOB)), 0))
                        FROM user_settings us
                       WHERE us.user_id = ?), 0) AS settings_bytes`,
    args: [userId, userId, userId, userId, userId, userId, userId, userId, userId, userId, userId],
  });

  const row = result.rows[0] || {};
  const messageBytes = bytes(row.message_bytes);
  const activityBytes = bytes(row.activity_bytes);
  const conversationBytes = bytes(row.conversation_bytes);
  const profileBytes = bytes(row.profile_bytes);
  const otherBytes = bytes(row.account_bytes) + bytes(row.session_bytes) +
    bytes(row.usage_bytes) + bytes(row.settings_bytes);

  return {
    counts: {
      conversations: bytes(row.conversation_count),
      messages: bytes(row.message_count),
      activity: bytes(row.activity_count),
    },
    breakdown: [
      { key: 'messages', bytes: messageBytes, count: bytes(row.message_count) },
      { key: 'activity', bytes: activityBytes, count: bytes(row.activity_count) },
      { key: 'conversations', bytes: conversationBytes, count: bytes(row.conversation_count) },
      { key: 'profile', bytes: profileBytes, count: profileBytes > 0 ? 1 : 0 },
      { key: 'other', bytes: otherBytes, count: 0 },
    ],
  };
}

async function getTopConversations(userId) {
  const result = await db.execute({
    sql: `SELECT c.id,
                 c.title,
                 c.updated_at,
                 COALESCE((SELECT COUNT(*)
                             FROM messages m
                            WHERE m.conversation_id = c.id), 0) AS message_count,
                 COALESCE((SELECT SUM(${MESSAGE_BYTES_SQL})
                             FROM messages m
                            WHERE m.conversation_id = c.id), 0) AS message_bytes,
                 COALESCE((SELECT COUNT(*)
                             FROM activity a
                            WHERE a.conversation_id = c.id), 0) AS activity_count,
                 COALESCE((SELECT SUM(${ACTIVITY_BYTES_SQL})
                             FROM activity a
                            WHERE a.conversation_id = c.id), 0) AS activity_bytes,
                 COALESCE(length(CAST(c.title AS BLOB)), 0) +
                 COALESCE(length(CAST(c.title_source AS BLOB)), 0) AS title_bytes
            FROM conversations c
           WHERE c.user_id = ?
           ORDER BY (message_bytes + activity_bytes + title_bytes) DESC
           LIMIT ${TOP_CONVERSATIONS}`,
    args: [userId],
  });

  return result.rows.map((row) => {
    const messageBytes = bytes(row.message_bytes);
    const activityBytes = bytes(row.activity_bytes);
    const titleBytes = bytes(row.title_bytes);
    return {
      id: String(row.id || ''),
      title: String(row.title || ''),
      updatedAt: row.updated_at || null,
      messageCount: bytes(row.message_count),
      activityCount: bytes(row.activity_count),
      messageBytes,
      activityBytes,
      titleBytes,
      totalBytes: messageBytes + activityBytes + titleBytes,
    };
  });
}

async function getDailyAdditions(userId) {
  const span = `-${STORAGE_DAYS - 1} days`;
  const [messageResult, activityResult] = await Promise.all([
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

  const daily = [];
  const now = new Date();
  for (let offset = STORAGE_DAYS - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset))
      .toISOString()
      .slice(0, 10);
    const message = messageDays.get(date);
    const activity = activityDays.get(date);
    const messageBytes = bytes(message && message.bytes);
    const activityBytes = bytes(activity && activity.bytes);
    daily.push({
      date,
      messageBytes,
      activityBytes,
      totalBytes: messageBytes + activityBytes,
      messageCount: bytes(message && message.count),
      activityCount: bytes(activity && activity.count),
    });
  }
  return daily;
}

async function getStorageStats(userId) {
  const breakdown = await getBreakdown(userId);
  const topConversations = await getTopConversations(userId);
  const daily = await getDailyAdditions(userId);
  const totalBytes = breakdown.breakdown.reduce((total, entry) => total + entry.bytes, 0);

  return {
    totalBytes,
    counts: breakdown.counts,
    breakdown: breakdown.breakdown,
    topConversations,
    daily,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getStorageStats,
};
