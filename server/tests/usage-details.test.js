const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'initium-usage-details-test-'));
process.env.INITIUM_DATABASE_URL = pathToFileURL(path.join(tempDir, 'test.db')).href;

const db = require('../db/client');
const migrate = require('../db/migrate');
const usageService = require('../services/usageService');
const conversations = require('../services/conversationService');

const USER_ID = 'usage-details-user';

test.before(async () => {
  await migrate();
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [USER_ID, 'usage-details-user', 'x'],
  });
  await db.execute({
    sql: 'INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)',
    args: ['usage-details-chat', USER_ID, 'Usage categories'],
  });
  await db.execute({
    sql: `INSERT INTO model_usage
            (user_id, model, input_tokens, output_tokens, tool_tokens, thinking_tokens)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [USER_ID, 'opencode:deepseek-v4.1-flash', 1000, 300, 250, 80],
  });
  await db.execute({
    sql: `INSERT INTO model_usage
            (user_id, model, input_tokens, output_tokens, tool_tokens, thinking_tokens)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [USER_ID, 'cloud', 50, 20, 0, 0],
  });
  const now = new Date().toISOString();
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, kind, status, label, input_tokens, output_tokens,
             tool_tokens, thinking_tokens, model, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'usage-answer-today', 'usage-details-chat', 'answer', 'success', 'AI response',
      1000, 300, 250, 80, 'opencode:deepseek-v4.1-flash', '{}', now, now,
    ],
  });
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, kind, status, label, input_tokens, output_tokens,
             tool_tokens, thinking_tokens, model, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'usage-title-yesterday', 'usage-details-chat', 'title', 'success', 'Title generation',
      50, 20, 0, 5, 'opencode:deepseek-v4.1-flash', '{}', yesterday, yesterday,
    ],
  });
});

test.after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    // The local libSQL client can still hold the file on Windows.
  }
});

test('usage stats expose cumulative input, tools, output and thinking slices', async () => {
  const stats = await usageService.getUsageStats(USER_ID);
  // Model usage is 1000 input (250 tools -> 750 input + 250 tools) and
  // 300 output (80 thinking -> 220 output + 80 thinking), plus legacy 50/20.
  assert.equal(stats.inputTokens, 800);
  assert.equal(stats.toolTokens, 250);
  assert.equal(stats.outputTokens, 240);
  assert.equal(stats.thinkingTokens, 80);
  assert.equal(stats.totalTokens, 1370);

  const model = stats.byModel.find((entry) => entry.model === 'opencode:deepseek-v4.1-flash');
  assert.equal(model.inputTokens, 750);
  assert.equal(model.toolTokens, 250);
  assert.equal(model.outputTokens, 220);
  assert.equal(model.thinkingTokens, 80);
  assert.equal(model.totalTokens, 1300);

  // The old byTask shape stays prompt/completion; byTaskDetailed carries the
  // same four slices used by the context popover.
  const answer = stats.byTask.find((entry) => entry.kind === 'answer');
  assert.equal(answer.inputTokens, 1000);
  assert.equal(answer.outputTokens, 300);
  const answerDetail = stats.byTaskDetailed.find((entry) => entry.kind === 'answer');
  assert.equal(answerDetail.inputTokens, 750);
  assert.equal(answerDetail.toolTokens, 250);
  assert.equal(answerDetail.outputTokens, 220);
  assert.equal(answerDetail.thinkingTokens, 80);
  assert.equal(answerDetail.totalTokens, 1300);

  const today = stats.activity[stats.activity.length - 1];
  assert.equal(today.toolTokens, 250);
  assert.equal(today.thinkingTokens, 80);
  assert.equal(today.totalTokens, 1300);
  assert.equal(stats.daily.length, 30);
});

test('usage stats accept a shorter daily window', async () => {
  const stats = await usageService.getUsageStats(USER_ID, { days: 7 });
  assert.equal(stats.daily.length, 7);
  assert.equal(stats.activity.length, 371);
});

test('addUsage accepts categorized subsets and keeps legacy rows readable', async () => {
  const userId = 'usage-add-user';
  await db.execute({
    sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
    args: [userId, userId, 'x'],
  });
  await usageService.addUsage(userId, 'opencode:test', 40, 20, { toolTokens: 10, thinkingTokens: 5 });
  await usageService.addUsage(userId, 'opencode:test', { inputTokens: 60, outputTokens: 30, toolTokens: 15, thinkingTokens: 10 });
  const stats = await usageService.getUsageStats(userId);
  assert.equal(stats.inputTokens, 75);
  assert.equal(stats.toolTokens, 25);
  assert.equal(stats.outputTokens, 35);
  assert.equal(stats.thinkingTokens, 15);
  assert.equal(stats.totalTokens, 150);
});

test('session usage reconstructs legacy replies and keeps thinking cumulative', async () => {
  const conversationId = await conversations.createConversation(USER_ID, 'legacy');
  const reasoning = 'Thinking about the earlier reply before answering.';
  await conversations.saveMessage(conversationId, 'user', 'hello', null, null, null, null, null, null);
  const legacyId = await conversations.saveMessage(
    conversationId,
    'assistant',
    'The first answer.',
    null,
    [1],
    [{ type: 'reasoning', content: reasoning, round: 1 }, { type: 'simplified', seconds: 1, actions: 0 }],
    null,
    null,
    null,
    null,
  );
  const started = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO activity
            (id, conversation_id, message_id, kind, status, label,
             input_tokens, output_tokens, details, started_at, finished_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'legacy-answer-activity', conversationId, legacyId, 'answer', 'success', 'AI response',
      400, 60, '{}', started, started,
    ],
  });
  await conversations.saveMessage(
    conversationId,
    'assistant',
    'The second answer.',
    null,
    [1],
    null,
    null,
    null,
    null,
    { inputTokens: 100, toolTokens: 20, outputTokens: 30, thinkingTokens: 12 },
  );

  const session = await conversations.getConversationUsage(conversationId);
  const expectedThinking = Math.ceil(reasoning.length / 4) + 12;
  assert.ok(session.thinkingTokens >= expectedThinking, 'thinking from legacy and saved replies adds up');
  assert.equal(session.thinkingTokens, Math.ceil(reasoning.length / 4) + 12);
  assert.equal(session.inputTokens, 400 + 100);
  assert.equal(session.toolTokens, 20);
  const legacyThinking = Math.ceil(reasoning.length / 4);
  assert.equal(session.outputTokens, (60 - legacyThinking) + 30);
  assert.equal(
    session.totalTokens,
    session.inputTokens + session.toolTokens + session.outputTokens + session.thinkingTokens,
  );
});
