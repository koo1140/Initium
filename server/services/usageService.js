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

function positive(value) {
  return Math.max(0, Math.round(Number(value) || 0));
}

// Both model_usage and activity store the provider's gross prompt/completion
// counts plus the categorized subsets (tools are part of the prompt, thinking
// is part of the completion). The dashboard shows the same four slices as the
// context popover: Input, Tools, Output and Thinking. Rows written before the
// subsets existed simply read as Input + Output with the other two at zero.
function splitTokenCounts(row) {
  const inputTotal = positive(row && (row.input_tokens != null ? row.input_tokens : row.inputTokens));
  const outputTotal = positive(row && (row.output_tokens != null ? row.output_tokens : row.outputTokens));
  const tool = Math.min(inputTotal, positive(row && (row.tool_tokens != null ? row.tool_tokens : row.toolTokens)));
  const thinking = Math.min(outputTotal, positive(row && (row.thinking_tokens != null ? row.thinking_tokens : row.thinkingTokens)));
  return {
    inputTokens: inputTotal - tool,
    toolTokens: tool,
    outputTokens: outputTotal - thinking,
    thinkingTokens: thinking,
    totalTokens: inputTotal + outputTotal,
  };
}

async function addUsage(userId, model, inputTokens, outputTokens, extra) {
  const modelKey = normalizeModelKey(model);
  let input;
  let output;
  let toolTokens = 0;
  let thinkingTokens = 0;

  if (inputTokens && typeof inputTokens === 'object') {
    // Object form: addUsage(userId, model, { inputTokens, outputTokens, ... }).
    input = positive(inputTokens.inputTokens);
    output = positive(inputTokens.outputTokens);
    toolTokens = positive(inputTokens.toolTokens);
    thinkingTokens = positive(inputTokens.thinkingTokens);
  } else {
    input = positive(inputTokens);
    output = positive(outputTokens);
    const options = extra && typeof extra === 'object' ? extra : {};
    toolTokens = positive(options.toolTokens);
    thinkingTokens = positive(options.thinkingTokens);
  }

  toolTokens = Math.min(input, toolTokens);
  thinkingTokens = Math.min(output, thinkingTokens);
  if (!input && !output) return;

  await db.execute({
    sql: `INSERT INTO model_usage
            (user_id, model, input_tokens, output_tokens, tool_tokens, thinking_tokens, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))
          ON CONFLICT(user_id, model) DO UPDATE SET
            input_tokens = model_usage.input_tokens + excluded.input_tokens,
            output_tokens = model_usage.output_tokens + excluded.output_tokens,
            tool_tokens = model_usage.tool_tokens + excluded.tool_tokens,
            thinking_tokens = model_usage.thinking_tokens + excluded.thinking_tokens,
            updated_at = excluded.updated_at`,
    args: [userId, modelKey, input, output, toolTokens, thinkingTokens],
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
    sql: `SELECT model, input_tokens, output_tokens, tool_tokens, thinking_tokens, updated_at
          FROM model_usage WHERE user_id = ?`,
    args: [userId],
  });

  const totals = {
    inputTokens: 0,
    toolTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
  };
  let updatedAt = null;
  const byModel = result.rows.map((row) => {
    const counts = splitTokenCounts(row);
    totals.inputTokens += counts.inputTokens;
    totals.toolTokens += counts.toolTokens;
    totals.outputTokens += counts.outputTokens;
    totals.thinkingTokens += counts.thinkingTokens;
    totals.totalTokens += counts.totalTokens;
    if (!updatedAt || row.updated_at > updatedAt) updatedAt = row.updated_at;
    return {
      ...describeModel(row.model),
      ...counts,
      updatedAt: row.updated_at || null,
    };
  });

  byModel.sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));
  return {
    byModel,
    totals,
    updatedAt,
  };
}

async function getTaskUsage(userId) {
  const result = await db.execute({
    sql: `SELECT a.kind AS kind,
                 COUNT(*) AS count,
                 COALESCE(SUM(a.input_tokens), 0) AS input_tokens,
                 COALESCE(SUM(a.output_tokens), 0) AS output_tokens,
                 COALESCE(SUM(a.tool_tokens), 0) AS tool_tokens,
                 COALESCE(SUM(a.thinking_tokens), 0) AS thinking_tokens
          FROM activity a
          JOIN conversations c ON c.id = a.conversation_id
          WHERE c.user_id = ?
          GROUP BY a.kind
          ORDER BY count DESC, a.kind ASC`,
    args: [userId],
  });

  return result.rows.map((row) => {
    const input = positive(row.input_tokens);
    const output = positive(row.output_tokens);
    const categories = splitTokenCounts(row);
    return {
      kind: row.kind,
      count: positive(row.count),
      // Legacy prompt/completion totals stay available for older clients.
      inputTokens: input,
      outputTokens: output,
      totalTokens: input + output,
      categories,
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
                 COALESCE(SUM(a.output_tokens), 0) AS output_tokens,
                 COALESCE(SUM(a.tool_tokens), 0) AS tool_tokens,
                 COALESCE(SUM(a.thinking_tokens), 0) AS thinking_tokens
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
    const counts = splitTokenCounts(row || {});
    daily.push({
      date,
      ...counts,
      count: positive(row && row.count),
    });
  }
  return daily;
}

async function getUsage(userId) {
  const modelUsage = await getModelUsage(userId);
  return {
    usage: {
      cloud: {
        // The legacy endpoint keeps its prompt/completion shape.
        inputTokens: modelUsage.totals.inputTokens + modelUsage.totals.toolTokens,
        outputTokens: modelUsage.totals.outputTokens + modelUsage.totals.thinkingTokens,
        totalTokens: modelUsage.totals.totalTokens,
      },
      byModel: modelUsage.byModel,
    },
    updatedAt: modelUsage.updatedAt,
  };
}

async function getUsageStats(userId, options = {}) {
  const requestedDays = Math.max(1, Math.min(CALENDAR_DAYS, Math.round(Number(options.days) || 30)));
  const modelUsage = await getModelUsage(userId);
  const taskUsage = await getTaskUsage(userId);
  const activity = await getDailyUsage(userId, CALENDAR_DAYS);
  // The dashboard only needs the latest window for its summary; reuse the
  // year-wide query instead of asking the database twice.
  const daily = activity.slice(-requestedDays);
  const byTask = taskUsage.map((entry) => ({
    kind: entry.kind,
    count: entry.count,
    inputTokens: entry.inputTokens,
    outputTokens: entry.outputTokens,
    totalTokens: entry.totalTokens,
  }));
  const byTaskDetailed = taskUsage.map((entry) => ({
    kind: entry.kind,
    count: entry.count,
    ...entry.categories,
  }));

  return {
    inputTokens: modelUsage.totals.inputTokens,
    toolTokens: modelUsage.totals.toolTokens,
    outputTokens: modelUsage.totals.outputTokens,
    thinkingTokens: modelUsage.totals.thinkingTokens,
    totalTokens: modelUsage.totals.totalTokens,
    updatedAt: modelUsage.updatedAt,
    byModel: modelUsage.byModel,
    byTask,
    byTaskDetailed,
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
