const db = require('../db/client');

function estimateTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value == null ? '' : value);
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

async function addUsage(userId, model, inputTokens, outputTokens) {
  const modelKey = 'cloud';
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

async function getUsage(userId) {
  const result = await db.execute({
    sql: 'SELECT model, input_tokens, output_tokens, updated_at FROM model_usage WHERE user_id = ?',
    args: [userId],
  });
  const usage = {
    cloud: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  };
  let updatedAt = null;

  result.rows.forEach((row) => {
    // Rows written before Local mode was removed are folded into the
    // cloud total so no historical usage silently disappears.
    const inputTokens = Math.max(0, Number(row.input_tokens) || 0);
    const outputTokens = Math.max(0, Number(row.output_tokens) || 0);
    usage.cloud.inputTokens += inputTokens;
    usage.cloud.outputTokens += outputTokens;
    usage.cloud.totalTokens += inputTokens + outputTokens;
    if (!updatedAt || row.updated_at > updatedAt) updatedAt = row.updated_at;
  });

  return { usage, updatedAt };
}

module.exports = { addUsage, getUsage, estimateTokens };
