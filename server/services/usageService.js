const db = require('../db/client');
const { getProvider } = require('./model');

function estimateTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value == null ? '' : value);
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function normalizeModelKey(model) {
  const value = typeof model === 'string' ? model.trim() : '';
  return value || 'cloud';
}

async function addUsage(userId, model, inputTokens, outputTokens) {
  const modelKey = normalizeModelKey(model);
  const input = Math.max(0, Math.round(Number(inputTokens) || 0));
  const output = Math.max(0, Math.round(Number(outputTokens) || 0));
  if (!input && !output) return;

  await db.execute({
    sql: `INSERT INTO model_usage (user_id, model, input_tokens, output_tokens, updated_at)
          VALUES (?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))
          ON CONFLICT(user_id, model) DO UPDATE SET
            input_tokens = model_usage.input_tokens + excluded.input_tokens,
            output_tokens = model_usage.output_tokens + excluded.output_tokens,
            updated_at = excluded.updated_at`,
    args: [userId, modelKey, input, output],
  });
}

// Old rows were written before the model was part of the key. They are shown
// under a clear legacy label instead of disappearing or pretending to be a
// current model choice.
function describeModel(model) {
  const key = String(model == null ? '' : model).trim();
  if (!key || key === 'cloud') {
    return { model: key || 'cloud', provider: 'opencode', label: 'Legacy cloud' };
  }

  const separator = key.indexOf(':');
  if (separator > 0) {
    const providerId = key.slice(0, separator);
    const modelId = key.slice(separator + 1);
    const provider = getProvider(providerId);
    return {
      model: key,
      provider: providerId,
      label: provider
        ? `${provider.label}${modelId ? ` · ${modelId}` : ''}`
        : (modelId || providerId),
    };
  }

  return { model: key, provider: 'opencode', label: `Legacy · ${key}` };
}

async function getModelUsage(userId) {
  const result = await db.execute({
    sql: 'SELECT model, input_tokens, output_tokens, updated_at FROM model_usage WHERE user_id = ?',
    args: [userId],
  });

  let inputTokens = 0;
  let outputTokens = 0;
  let updatedAt = null;
  const byModel = result.rows.map((row) => {
    const input = Math.max(0, Number(row.input_tokens) || 0);
    const output = Math.max(0, Number(row.output_tokens) || 0);
    inputTokens += input;
    outputTokens += output;
    if (!updatedAt || row.updated_at > updatedAt) updatedAt = row.updated_at;
    return {
      ...describeModel(row.model),
      inputTokens: input,
      outputTokens: output,
      totalTokens: input + output,
    };
  });

  byModel.sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));
  return {
    byModel,
    totals: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    },
    updatedAt,
  };
}

async function getTaskUsage(userId) {
  const result = await db.execute({
    sql: `SELECT a.kind AS kind,
                 COUNT(*) AS count,
                 COALESCE(SUM(a.input_tokens), 0) AS input_tokens,
                 COALESCE(SUM(a.output_tokens), 0) AS output_tokens
          FROM activity a
          JOIN conversations c ON c.id = a.conversation_id
          WHERE c.user_id = ?
          GROUP BY a.kind
          ORDER BY count DESC, a.kind ASC`,
    args: [userId],
  });

  return result.rows.map((row) => {
    const input = Math.max(0, Number(row.input_tokens) || 0);
    const output = Math.max(0, Number(row.output_tokens) || 0);
    return {
      kind: row.kind,
      count: Math.max(0, Number(row.count) || 0),
      inputTokens: input,
      outputTokens: output,
      totalTokens: input + output,
    };
  });
}

// 53 weeks of daily rows: the widest GitHub-style calendar a year can span.
const CALENDAR_DAYS = 371;

async function getDailyUsage(userId, days = 30) {
  const span = Math.max(1, Math.min(CALENDAR_DAYS, Math.round(Number(days) || 30)));
  const result = await db.execute({
    sql: `SELECT date(a.started_at) AS day,
                 COUNT(*) AS count,
                 COALESCE(SUM(a.input_tokens), 0) AS input_tokens,
                 COALESCE(SUM(a.output_tokens), 0) AS output_tokens
          FROM activity a
          JOIN conversations c ON c.id = a.conversation_id
          WHERE c.user_id = ? AND date(a.started_at) >= date('now', ?)
          GROUP BY day
          ORDER BY day ASC`,
    args: [userId, `-${span - 1} days`],
  });

  const byDate = new Map();
  result.rows.forEach((row) => {
    if (!row.day) return;
    byDate.set(String(row.day), row);
  });

  const daily = [];
  const now = new Date();
  for (let offset = span - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset))
      .toISOString()
      .slice(0, 10);
    const row = byDate.get(date);
    const input = Math.max(0, Number(row && row.input_tokens) || 0);
    const output = Math.max(0, Number(row && row.output_tokens) || 0);
    daily.push({
      date,
      inputTokens: input,
      outputTokens: output,
      totalTokens: input + output,
      count: Math.max(0, Number(row && row.count) || 0),
    });
  }
  return daily;
}

async function getUsage(userId) {
  const modelUsage = await getModelUsage(userId);
  return {
    usage: {
      cloud: {
        inputTokens: modelUsage.totals.inputTokens,
        outputTokens: modelUsage.totals.outputTokens,
        totalTokens: modelUsage.totals.totalTokens,
      },
      byModel: modelUsage.byModel,
    },
    updatedAt: modelUsage.updatedAt,
  };
}

async function getUsageStats(userId) {
  const modelUsage = await getModelUsage(userId);
  const byTask = await getTaskUsage(userId);
  const activity = await getDailyUsage(userId, CALENDAR_DAYS);
  // The dashboard only needs the latest 30 days for its summary; reuse the
  // year-wide query instead of asking the database twice.
  const daily = activity.slice(-30);

  return {
    inputTokens: modelUsage.totals.inputTokens,
    outputTokens: modelUsage.totals.outputTokens,
    totalTokens: modelUsage.totals.totalTokens,
    updatedAt: modelUsage.updatedAt,
    byModel: modelUsage.byModel,
    byTask,
    daily,
    activity,
  };
}

module.exports = {
  addUsage,
  getUsage,
  getUsageStats,
  estimateTokens,
};
