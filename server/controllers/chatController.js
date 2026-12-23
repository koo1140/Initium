const crypto = require('crypto');
const { createChatCompletion } = require('../services/model');
const modelSettings = require('../services/modelSettings');
const { REPLY_SYNTAX_PROMPT, parseReply, stripHighlights } = require('../services/replySyntax');
const { TOOL_DEFINITIONS, runTool, isTerminalTool, isShellToolEnabled, isWebToolEnabled, resolveToolName, parseToolArguments, normalizeToolArgs } = require('../services/tools');
const { isFileToolEnabled } = require('../services/fileTool');
const { readIdentity, resetIdentityFromArchive, combinePrompts } = require('../services/identity');
const activeTurns = require('../services/activeTurns');
const conversations = require('../services/conversationService');
const activityService = require('../services/activityService');
const usageService = require('../services/usageService');
const storageService = require('../services/storageService');
const db = require('../db/client');

// The built-in prompt describes the job and the app's tools. The identity file
// (INITIUM.md) is layered on top of it at the start of every turn, so who the
// assistant is can change without touching this code.
function buildCoreSystemPrompt(effort) {
  const mode = effort === 'chat' || effort === 'mini' ? effort : 'agent';
  const toolsEnabled = mode !== 'chat';
  let prompt = 'You are Initium, a helpful, concise assistant. Keep answers short and direct unless asked for detail. ';
  if (toolsEnabled) {
    prompt +=
      'Use the ask_question tool whenever you have questions or a decision to make that belongs to the user — missing details, a choice between options, clarification, or a preference only they can settle. Ask through the tool instead of listing questions as plain text. ' +
      'If you have more than one thing to ask, put every question in a single ask_question call as separate entries in the questions array — never ask one, wait, then call the tool again for the next one. ';
  } else {
    prompt += 'You are in chat mode: answer directly from your own knowledge without calling tools. No tools are available in this mode, so do not try to browse, run commands, or edit files. ';
  }
  prompt += 'You can format replies with standard markdown: bold, italic, `code`, fenced code blocks, links, lists, tables. ';
  if (toolsEnabled) {
    if (isFileToolEnabled()) {
      prompt += 'You have direct access to the project workspace through the list_files, read_file, grep, write_file, and edit_file tools. When the user asks you to create, change, fix, refactor, or delete code or files, actually make the change with those tools instead of only describing it or saying you cannot edit files. Do not ask for permission before making a change the user already asked for: make it, verify it, and report what changed. Read an existing file before editing it, use grep to find where something lives instead of reading whole files, use edit_file for targeted changes (by find text, or by start_line/end_line for a region you do not want to copy back), and write_file for new files or full rewrites. Verify the result with tests or a command when possible. ';
    }
    if (isWebToolEnabled()) {
      prompt += 'You can fetch pages and API responses from the web with the fetch_url tool when the answer depends on something outside this workspace (documentation, an RFC, an error message). Prefer a source you can name over guessing, and say which URL you used. Private and loopback addresses cannot be fetched. ';
    }
    if (isShellToolEnabled()) {
      prompt += 'You can run commands in the project workspace with the run_command tool when the user asks you to inspect, test, build, or change the project. Use it instead of guessing about files or command output. Commands are non-interactive, so never start a long-running server or a command that waits for input. ';
    }
  }
  if (mode === 'mini') {
    prompt += 'Effort level: mini agent. Work fast and keep it to the bare minimum: make as few tool calls and steps as possible, skip optional exploration and polish, and return a short, direct result. ';
  }
  return prompt + REPLY_SYNTAX_PROMPT;
}

// Agent effort levels:
//   chat       - plain conversation, no tool definitions are sent
//   mini       - all tools, plus instructions to finish fast with minimal work
//   agent      - the default behaviour, all tools with no extra instructions
function normalizeEffort(value) {
  return value === 'chat' || value === 'mini' ? value : 'agent';
}

const MAX_IMAGES = 4;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_IMAGE_DATA_URL_CHARS = 6 * 1024 * 1024;
const MAX_IMAGES_TOTAL_CHARS = 12 * 1024 * 1024;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

function sanitizeImages(raw) {
  if (raw == null) return { images: [] };
  if (!Array.isArray(raw)) return { error: 'Images must be an array.' };
  if (raw.length > MAX_IMAGES) return { error: `At most ${MAX_IMAGES} images can be attached.` };
  const images = [];
  let totalChars = 0;
  for (const item of raw) {
    if (!item || typeof item !== 'object' || typeof item.dataUrl !== 'string') {
      return { error: 'Invalid image attachment.' };
    }
    const dataUrl = item.dataUrl.trim();
    if (!IMAGE_DATA_URL.test(dataUrl)) {
      return { error: 'Images must be PNG, JPEG, WebP, or GIF data URLs.' };
    }
    if (dataUrl.length > MAX_IMAGE_DATA_URL_CHARS) {
      return { error: 'One of the attached images is too large.' };
    }
    totalChars += dataUrl.length;
    if (totalChars > MAX_IMAGES_TOTAL_CHARS) {
      return { error: 'The attached images are too large together.' };
    }
    const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(dataUrl);
    images.push({
      dataUrl,
      name: typeof item.name === 'string' ? item.name.trim().slice(0, 120) : '',
      type: match ? match[1].toLowerCase() : 'image/png',
    });
  }
  return { images };
}

function toModelMessage(message) {
  if (message && message.role === 'user' && Array.isArray(message.images) && message.images.length) {
    const parts = [{
      type: 'text',
      text: typeof message.content === 'string' && message.content.trim()
        ? message.content
        : 'Describe the attached image(s).',
    }];
    message.images.forEach((image) => {
      if (image && typeof image.dataUrl === 'string' && image.dataUrl) {
        parts.push({ type: 'image_url', image_url: { url: image.dataUrl } });
      }
    });
    return { role: 'user', content: parts };
  }
  return { role: message.role, content: message.content };
}

function estimateHistoryMessageTokens(message) {
  if (!message) return 0;
  if (Array.isArray(message.images) && message.images.length) {
    return usageService.estimateTokens(message.content) + message.images.length * 800;
  }
  return usageService.estimateTokens(message.content);
}

// Optional cap on tool-call rounds per turn. Unset (or 0) means no cap:
// the loop already ends when the model stops calling tools, a repeat call
// forces a final answer, or a terminal tool returns.
const MAX_TOOL_ROUNDS = (() => {
  const configured = Math.floor(Number(process.env.INITIUM_MAX_TOOL_ROUNDS));
  return Number.isFinite(configured) && configured > 0 ? configured : Infinity;
})();

// Older turns are dropped from the model request once the conversation
// grows past this budget. The reply and tool schemas need room too, so the
// cap sits below the model's full window. Override with
// INITIUM_MAX_CONTEXT_TOKENS when pointing the app at a model with a
// different window.
const MAX_CONTEXT_TOKENS = Math.max(2000, Number(process.env.INITIUM_MAX_CONTEXT_TOKENS) || 1000000);

// Keep the most recent messages that fit, and report how many were left
// out so the caller can tell the model why its memory starts mid-thread.
function trimHistoryToBudget(history, maxTokens) {
  const budget = Math.max(1, Number(maxTokens) || MAX_CONTEXT_TOKENS);
  const kept = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i];
    const tokens = estimateHistoryMessageTokens(message);
    if (kept.length && used + tokens > budget) break;
    kept.unshift(message);
    used += tokens;
  }
  return { messages: kept, omitted: history.length - kept.length };
}

const TITLE_SYSTEM_PROMPT = 'Summarize the following exchange as a short chat title: 3-6 words, no quotes, no trailing punctuation, no prefix like "Title:". Reply with only the title.';

// Token estimates used only to decide how a reported total is split between
// categories. The provider's number stays authoritative: the weights merely
// distribute it, so the parts always add back up to what was billed.
function estimateContextTokens(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'string') return value ? Math.max(1, Math.ceil(value.length / 4)) : 0;
  if (Array.isArray(value)) {
    return value.reduce((total, item) => total + estimateContextTokens(item), 0);
  }
  if (typeof value === 'object') {
    if (value.type === 'image_url') return 800;
    if (typeof value.dataUrl === 'string' && value.dataUrl.indexOf('data:image/') === 0) return 800;
    if (value.type === 'text' && typeof value.text === 'string') return estimateContextTokens(value.text);
    let total = 0;
    for (const item of Object.values(value)) total += estimateContextTokens(item);
    return total;
  }
  return estimateContextTokens(String(value));
}

// Weights for the categorized prompt of one model call. Previous model prose
// and tool calls belong to Output (the model generated both), tool results
// belong to Tools, and the system/user text is the actual Input. This is what
// keeps a later round's prompt from relabeling earlier assistant output as
// fresh input or as tool tokens.
function promptCategoryWeights(messages) {
  const weights = { inputTokens: 0, toolTokens: 0, outputTokens: 0 };
  for (const message of messages || []) {
    if (!message) continue;
    if (message.role === 'tool') {
      weights.toolTokens += estimateContextTokens(message.content);
    } else if (message.role === 'assistant') {
      if (message.content) weights.outputTokens += estimateContextTokens(message.content);
      if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
        weights.outputTokens += estimateContextTokens(message.tool_calls);
      }
    } else {
      weights.inputTokens += estimateContextTokens(message.content);
    }
  }
  return weights;
}

function allocateTokenParts(total, weights) {
  const safeTotal = Math.max(0, Math.round(Number(total) || 0));
  const keys = ['inputTokens', 'toolTokens', 'outputTokens'];
  const result = { inputTokens: 0, toolTokens: 0, outputTokens: 0 };
  if (!safeTotal) return result;
  const raw = keys.map((key) => Math.max(0, Number(weights && weights[key]) || 0));
  const sum = raw.reduce((acc, value) => acc + value, 0);
  if (sum <= 0) {
    result.inputTokens = safeTotal;
    return result;
  }
  const fractions = [];
  let allocated = 0;
  keys.forEach((key, index) => {
    const exact = (safeTotal * raw[index]) / sum;
    const base = Math.floor(exact);
    result[key] = base;
    allocated += base;
    fractions.push({ key, fraction: exact - base, index });
  });
  fractions.sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; allocated < safeTotal; i += 1, allocated += 1) {
    result[fractions[i % fractions.length].key] += 1;
  }
  return result;
}

function classifyCompletionParts(usage) {
  const total = Math.max(0, Math.round(Number(usage && usage.outputTokens) || 0));
  const reasoning = Math.min(total, Math.max(0, Math.round(Number(usage && usage.reasoningTokens) || 0)));
  // Reasoning is paid for as completion but is not resent as context, so it
  // gets its own slice instead of inflating Output.
  return { inputTokens: 0, toolTokens: 0, outputTokens: total - reasoning, thinkingTokens: reasoning };
}

function createUsageParts() {
  return { inputTokens: 0, toolTokens: 0, outputTokens: 0, thinkingTokens: 0 };
}

function addUsageParts(target, parts) {
  if (!target || !parts) return;
  ['inputTokens', 'toolTokens', 'outputTokens', 'thinkingTokens'].forEach((key) => {
    target[key] = Math.max(0, Number(target[key]) || 0) + Math.max(0, Number(parts[key]) || 0);
  });
}

function snapshotUsageParts(usage) {
  const snapshot = createUsageParts();
  addUsageParts(snapshot, usage);
  snapshot.totalTokens = snapshot.inputTokens + snapshot.toolTokens
    + snapshot.outputTokens + snapshot.thinkingTokens;
  return snapshot;
}

// The last real prompt reading stored with an answer row, in the simple shape
// the simplified context meter consumes.
function latestStoredContext(activityList, fallbackMaxTokens) {
  for (const entry of activityList || []) {
    if (!entry || entry.kind !== 'answer') continue;
    const context = entry.context || (entry.details && entry.details.context);
    if (!context || typeof context !== 'object') continue;
    const input = Number(context.windowInput);
    const tool = Number(context.windowTool);
    const output = Number(context.windowOutput);
    if (!Number.isFinite(input) && !Number.isFinite(tool)) continue;
    const maxTokens = Number(context.maxTokens);
    const session = context.session && typeof context.session === 'object'
      ? snapshotUsageParts(context.session)
      : null;
    return {
      input: Math.max(0, Number.isFinite(input) ? input : 0),
      tool: Math.max(0, Number.isFinite(tool) ? tool : 0),
      output: Number.isFinite(output) ? Math.max(0, output) : 0,
      maxTokens: Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : fallbackMaxTokens,
      real: true,
      session,
    };
  }
  return null;
}

function validateMessage(message) {
  if (typeof message !== 'string') return 'Message is required.';
  const trimmed = message.trim();
  if (!trimmed) return 'Message cannot be empty.';
  if (trimmed.length > MAX_MESSAGE_LENGTH) return `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).`;
  return null;
}

// One usage meter per decision. createChatCompletion reports the call's usage
// after the stream completes; the meter adds it to the decision's own totals
// before passing it on to the account-wide usage counter, so an activity row
// can say what that title call actually cost.
function createUsageMeter(onUsage) {
  const usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  return {
    usage,
    onUsage(value) {
      usage.inputTokens += Math.max(0, Number(value && value.inputTokens) || 0);
      usage.outputTokens += Math.max(0, Number(value && value.outputTokens) || 0);
      usage.reasoningTokens += Math.max(0, Number(value && value.reasoningTokens) || 0);
      if (typeof onUsage === 'function') return onUsage(value);
      return undefined;
    },
  };
}

function outcome(value, status, usage, startedAt, details) {
  return {
    value,
    status,
    usage,
    startedAt,
    finishedAt: new Date(),
    details: details || {},
  };
}

async function generateTitle(userMessage, assistantReply, onUsage, conversationId, modelOptions = {}) {
  const startedAt = new Date();
  const meter = createUsageMeter(onUsage);
  const source = { user: userMessage, assistant: assistantReply };
  if (modelOptions.configured === false) {
    // The activity row explains the failure without repeating server config
    // details (such as an environment variable name) in the browser.
    return outcome(null, 'failed', meter.usage, startedAt, {
      source,
      error: "The title model isn't configured on this server right now.",
    });
  }
  try {
    const reply = await createChatCompletion({
      provider: modelOptions.provider,
      model: modelOptions.modelId,
      messages: [
        { role: 'system', content: TITLE_SYSTEM_PROMPT },
        { role: 'user', content: `User: ${userMessage}\nAssistant: ${assistantReply}` },
      ],
      sessionId: conversationId ? `title:${conversationId}` : undefined,
      onUsage: meter.onUsage,
      // Leave room for the model's internal reasoning pass plus the short
      // title itself.
      maxTokens: 500,
    });
    const title = reply.content ? reply.content.trim() : null;
    return outcome(title, title ? 'success' : 'empty', meter.usage, startedAt, {
      title,
      modelOutput: reply.content || '',
      source,
      error: title ? null : 'The model returned an empty title.',
    });
  } catch (error) {
    console.error('Title generation failed:', error.message);
    const safeError = error && error.code === 'MODEL_UNAVAILABLE'
      ? "The title model isn't configured on this server right now."
      : 'Title generation failed. Please try again later.';
    return outcome(null, 'failed', meter.usage, startedAt, { source, error: safeError });
  }
}

function buildActivity({ id, kind, status, startedAt, finishedAt, usage, messageId, details, model }) {
  const inputTokens = Math.max(0, Number(usage && usage.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(usage && usage.outputTokens) || 0);
  const toolTokens = Math.min(inputTokens, Math.max(0, Number(usage && usage.toolTokens) || 0));
  const reportedThinking = usage && usage.thinkingTokens != null
    ? usage.thinkingTokens
    : (usage && usage.reasoningTokens);
  const thinkingTokens = Math.min(outputTokens, Math.max(0, Number(reportedThinking) || 0));
  return {
    id: id || crypto.randomUUID(),
    kind,
    status: status || 'success',
    label: activityService.KIND_LABELS[kind] || kind,
    inputTokens,
    outputTokens,
    toolTokens,
    thinkingTokens,
    model: typeof model === 'string' && model.trim() ? model.trim() : null,
    messageId: messageId || null,
    startedAt: startedAt instanceof Date ? startedAt.toISOString() : new Date(startedAt).toISOString(),
    finishedAt: finishedAt instanceof Date ? finishedAt.toISOString() : new Date(finishedAt).toISOString(),
    details: details || {},
  };
}

// An activity row is an audit trail, not part of the reply path: a database
// hiccup storing it must never turn a successful answer into an error. The
// same record still goes to the browser, where the live menu can show it.
async function saveActivity(userId, conversationId, record) {
  try {
    const saved = await activityService.recordActivity(userId, conversationId, record);
    return saved || { ...record, conversationId };
  } catch (error) {
    console.error('Failed to save activity:', error.message);
    return { ...record, conversationId };
  }
}

async function sendMessage(req, res, next) {
  // A generation belongs to the conversation, not to the browser tab. If the
  // client goes away (window closed, phone locked), stop writing events but
  // let the turn finish and save its reply.
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) clientGone = true;
  });
  res.on('error', () => {
    clientGone = true;
  });

  // Resolve the account's saved model choice before doing any work. An
  // unconfigured provider is a known, stable state, so the request can answer
  // immediately with a clean 503 — no conversation, no saved messages, no
  // partially flushed stream that only reports the problem as an event.
  // Runtime failures (provider unreachable mid-flight) still go through the
  // normal stream error handling below.
  let chatModel;
  try {
    const settings = await modelSettings.resolveUserModelSettings(req.user.id);
    chatModel = settings.jobs.chat;
  } catch (error) {
    return next(error);
  }
  if (!chatModel.configured) {
    console.error('Cloud chat is unavailable:', chatModel.reason);
    return res.status(503).json({
      error: "The cloud assistant isn't configured on this server right now.",
      conversationId: null,
    });
  }

  const { message, conversationId, retryOf } = req.body || {};
  const rawClientRequestId = req.body && req.body.clientRequestId;
  const clientRequestId = typeof rawClientRequestId === 'string' && rawClientRequestId.length <= 100
    ? rawClientRequestId
    : null;
  const effort = normalizeEffort(req.body && req.body.effort);
  const requestedRetry = Boolean(retryOf) || Boolean(req.body && req.body.retry === true);
  const isEdit = !requestedRetry && Boolean(req.body && req.body.edit === true);
  let isRetry = requestedRetry;
  let trimmedMessage = '';
  let images = [];
  if (!isRetry) {
    const sanitized = sanitizeImages(req.body && req.body.images);
    if (sanitized.error) return res.status(400).json({ error: sanitized.error });
    images = sanitized.images;
    if (images.length) {
      if (message != null && typeof message !== 'string') {
        return res.status(400).json({ error: 'Message must be text.' });
      }
      trimmedMessage = typeof message === 'string' ? message.trim() : '';
      if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).` });
      }
    } else {
      const validationError = validateMessage(message);
      if (validationError) return res.status(400).json({ error: validationError });
      trimmedMessage = message.trim();
    }
  }
  if (isEdit && !conversationId) {
    return res.status(400).json({ error: 'conversationId is required to edit a message.' });
  }

  let activeConversationId = conversationId;
  const generationTimes = [];
  const trace = [];
  let cloudInputTokens = 0;
  let cloudOutputTokens = 0;
  let usageSaved = false;
  const turnStartedAt = Date.now();
  const turnStartedDate = new Date(turnStartedAt);
  const answerActivityId = crypto.randomUUID();
  const answerUsage = { inputTokens: 0, outputTokens: 0 };
  const answerContext = { messages: 0, omitted: 0, maxTokens: MAX_CONTEXT_TOKENS };
  // Two views of the same calls: `turnUsage` is the categorized breakdown
  // saved on the assistant message, and `sessionUsage` is its running total
  // across the whole chat. `answerUsage` stays the provider's billed sum for
  // the activity log and account usage counters.
  const turnUsage = createUsageParts();
  let sessionUsage = createUsageParts();
  let pendingPromptWeights = null;
  // The window reading is how the latest request was composed, not a sum of
  // every round. Previous output, tool calls and thinking each keep their own
  // category so none of them is counted as Input again.
  let promptReadingGeneration = 0;
  let lastPromptReading = null;
  let answerMessageId = null;
  // Usage is keyed by provider and effective model so the account page can
  // show exactly which model spent the tokens. Existing `cloud` rows keep
  // working as legacy entries.
  const answerUsageKey = `${chatModel.provider}:${chatModel.modelId}`;

  function addCloudUsage(usage) {
    cloudInputTokens += Math.max(0, Number(usage && usage.inputTokens) || 0);
    cloudOutputTokens += Math.max(0, Number(usage && usage.outputTokens) || 0);
  }

  function addAnswerUsage(usage) {
    const inputTokens = Math.max(0, Number(usage && usage.inputTokens) || 0);
    const outputTokens = Math.max(0, Number(usage && usage.outputTokens) || 0);
    // Split the provider-reported prompt by what each message was: actual
    // input text, earlier assistant output, or tool calls/results. The
    // provider total is authoritative; the estimates only allocate it.
    const promptParts = allocateTokenParts(inputTokens, pendingPromptWeights || { inputTokens: 1 });
    const completionParts = classifyCompletionParts(usage);
    promptReadingGeneration += 1;
    lastPromptReading = {
      inputTokens: promptParts.inputTokens,
      toolTokens: promptParts.toolTokens,
      outputTokens: promptParts.outputTokens + completionParts.outputTokens,
      generation: promptReadingGeneration,
    };
    addUsageParts(turnUsage, promptParts);
    addUsageParts(turnUsage, completionParts);
    addUsageParts(sessionUsage, promptParts);
    addUsageParts(sessionUsage, completionParts);
    answerUsage.inputTokens += inputTokens;
    answerUsage.outputTokens += outputTokens;
    addCloudUsage(usage);

    // Push the categorized prompt and the running session breakdown to the
    // live context meter. It arrives as soon as the round ends, which is the
    // earliest moment the provider has told us the real prompt size.
    sendEvent({
      type: 'context',
      conversationId: activeConversationId,
      context: {
        inputTokens: lastPromptReading.inputTokens,
        toolTokens: lastPromptReading.toolTokens,
        outputTokens: lastPromptReading.outputTokens,
        maxTokens: MAX_CONTEXT_TOKENS,
        real: !usage || !usage.estimated,
        session: snapshotUsageParts(sessionUsage),
      },
    });
  }

  // Tool arguments and results are prompt material on the next round, so the
  // context chart shows them as their own slice. Storing the estimate with
  // the row keeps older and newer records comparable even though the details
  // are bounded before they reach the browser. The window snapshot uses the
  // same count, so the meter does not jump when the row is saved.
  function traceToolTokens() {
    return trace.reduce((total, entry) => (
      entry.type === 'tool' && entry.call
        ? total + usageService.estimateTokens({ args: entry.call.args, result: entry.call.result })
        : total
    ), 0);
  }

  // Copy the last live reading onto the row the meter falls back to. The
  // usage totals stay the sum of every round (that is what the turn cost);
  // these fields are the window, so clearing the live reading does not jump
  // the pill from "the prompt just sent" to "every prompt this turn".
  function stampContextWindow() {
    if (lastPromptReading) {
      answerContext.windowInput = lastPromptReading.inputTokens;
      answerContext.windowTool = lastPromptReading.toolTokens;
      answerContext.windowOutput = lastPromptReading.outputTokens;
    }
    answerContext.session = snapshotUsageParts(sessionUsage);
  }

  function answerActivityDetails(extra) {
    stampContextWindow();
    const tools = trace
      .filter((entry) => entry.type === 'tool' && entry.call)
      .map((entry) => ({
        name: entry.call.name,
        args: entry.call.args,
        result: entry.call.result,
        durationMs: entry.call.durationMs,
      }));
    const toolTokens = traceToolTokens();
    return {
      messageId: answerMessageId,
      retry: requestedRetry
        ? { requested: true, of: retryOf || null }
        : null,
      context: answerContext,
      tools,
      toolTokens,
      generationTimes,
      ...extra,
    };
  }

  function answerActivityUsage() {
    return {
      inputTokens: answerUsage.inputTokens,
      outputTokens: answerUsage.outputTokens,
      toolTokens: turnUsage.toolTokens,
      thinkingTokens: turnUsage.thinkingTokens,
    };
  }

  async function saveCloudUsage() {
    if (usageSaved || (!cloudInputTokens && !cloudOutputTokens)) return;
    usageSaved = true;
    try {
      await usageService.addUsage(req.user.id, answerUsageKey, cloudInputTokens, cloudOutputTokens, {
        toolTokens: turnUsage.toolTokens,
        thinkingTokens: turnUsage.thinkingTokens,
      });
    } catch (error) {
      console.error('Failed to save Cloud token usage:', error.message);
    }
  }

  function sendEvent(event) {
    // The turn is shared, not owned by this response. Record the event for
    // clients that open the chat mid-turn even after this connection dies.
    activeTurns.publish(req.user.id, activeConversationId, event);
    if (clientGone || res.writableEnded || res.destroyed) return;
    try {
      res.write(JSON.stringify(event) + '\n');
      if (typeof res.flush === 'function') res.flush();
    } catch {
      // The socket died between the check and the write. The model loop must
      // keep going: the reply is still saved for the conversation.
      clientGone = true;
    }
  }

  // Every context reading comes from the provider's usage report for the
  // round that just finished (see addAnswerUsage). The prompt for a round is
  // only known after the API responds, so there is no pre-call estimate here.

  function endResponse() {
    if (clientGone || res.writableEnded) return;
    try {
      res.end();
    } catch {
      clientGone = true;
    }
  }

  // A steer sent during the final answer is already saved for the next turn
  // but was never in this prompt. Keep its place in the timeline so a reload
  // can still show the user's message before the rest of the answer.
  function recordQueuedSteers() {
    if (!activeConversationId) return 0;
    const pending = activeTurns.drainMessages(req.user.id, activeConversationId);
    for (const msg of pending) {
      trace.push({ type: 'steer', messageId: msg.id, content: msg.content, queued: true });
    }
    return pending.length;
  }

  async function finishTurn(rawReplyText, toolCalls) {
    recordQueuedSteers();
    // Highlight and follow-up metadata arrive inside the same answer, so the
    // stored text and the client both get the clean version. The model may
    // mark a few ==highlight== passages and one trailing >> suggestions
    // line; parseReply stays tolerant if it sends neither.
    const parsed = parseReply(rawReplyText);
    const replyText = parsed.text || "I don't have a response for that.";
    const assistantMessageId = await conversations.saveMessage(
      activeConversationId, 'assistant', replyText, toolCalls.length ? toolCalls : null,
      generationTimes, trace, null, null, null, snapshotUsageParts(turnUsage),
    );
    answerMessageId = assistantMessageId;
    await conversations.touchConversation(activeConversationId);
    await saveCloudUsage();
    const activity = await saveActivity(req.user.id, activeConversationId, buildActivity({
      id: answerActivityId,
      kind: 'answer',
      status: 'success',
      startedAt: turnStartedDate,
      finishedAt: new Date(),
      usage: answerActivityUsage(),
      model: answerUsageKey,
      messageId: assistantMessageId,
      details: answerActivityDetails({
        reply: replyText,
        question: false,
        highlighted: parsed.highlighted || null,
        suggestions: parsed.suggestions,
      }),
    }));

    sendEvent({
      type: 'reply',
      reply: replyText,
      highlighted: parsed.highlighted || undefined,
      suggestions: parsed.suggestions,
      toolCalls,
      generationTimes,
      conversationId: activeConversationId,
      assistantMessageId,
      activity,
      sessionUsage: snapshotUsageParts(sessionUsage),
    });
    sendEvent({
      type: 'done',
      conversationId: activeConversationId,
    });
    endResponse();
  }

  async function finishWithQuestion(questionCall, toolCalls) {
    recordQueuedSteers();
    const questions = questionCall.result.questions;
    const summary = questions.map((q) => '- ' + q.question).join('\n');
    const replyText = 'I need a bit more information before I continue:\n' + summary;

    const assistantMessageId = await conversations.saveMessage(
      activeConversationId, 'assistant', replyText, toolCalls, generationTimes, trace, questions,
      null, null, snapshotUsageParts(turnUsage));
    answerMessageId = assistantMessageId;
    await conversations.touchConversation(activeConversationId);
    await saveCloudUsage();
    const activity = await saveActivity(req.user.id, activeConversationId, buildActivity({
      id: answerActivityId,
      kind: 'answer',
      status: 'question',
      startedAt: turnStartedDate,
      finishedAt: new Date(),
      usage: answerActivityUsage(),
      model: answerUsageKey,
      messageId: assistantMessageId,
      details: answerActivityDetails({
        reply: replyText,
        question: true,
        questions,
      }),
    }));

    sendEvent({
      type: 'question',
      questions,
      toolCalls,
      conversationId: activeConversationId,
      assistantMessageId,
      activity,
      sessionUsage: snapshotUsageParts(sessionUsage),
    });
    sendEvent({ type: 'done', conversationId: activeConversationId });
    endResponse();
  }

  try {
    // A retried send (the client's first attempt lost its response) carries
    // the same client-generated id. If that turn is already in the database,
    // continue it instead of creating a second conversation and a duplicate
    // user message.
    if (!isRetry && clientRequestId) {
      const existing = await conversations.findUserMessageByClientRequestId(req.user.id, clientRequestId);
      if (existing) {
        activeConversationId = existing.conversation_id;
        isRetry = true;
        trimmedMessage = existing.content;
      }
    }

    if (activeConversationId) {
      const owns = await conversations.ownsConversation(req.user.id, activeConversationId);
      if (!owns) return res.status(404).json({ error: 'Conversation not found.' });
    } else {
      if (isRetry) return res.status(400).json({ error: 'conversationId is required to retry a reply.' });
      activeConversationId = await conversations.createConversation(
        req.user.id,
        trimmedMessage || (images.length ? 'Image' : ''),
      );
    }

    // Publish the turn before the first model call so a client that switches
    // chats (or reloads) can tell that this conversation is still working.
    activeTurns.begin(req.user.id, activeConversationId);

    // Retry works on the turn that is already in the database: the trailing
    // assistant message is removed, the user message that produced it is
    // reused, and nothing is inserted twice. An edit rewrites that same user
    // message in place and drops the old reply, so the next answer starts
    // from the corrected wording. A normal send still saves the user message
    // before the model call.
    let modelHistory;
    if (isRetry) {
      const retry = await conversations.prepareRetry(activeConversationId, retryOf || null);
      if (!retry) return res.status(409).json({ error: 'This reply can no longer be retried.' });
      trimmedMessage = retry.userMessage;
      modelHistory = await conversations.getConversationHistory(activeConversationId);
    } else if (isEdit) {
      const edited = await conversations.prepareEdit(activeConversationId, trimmedMessage);
      if (!edited) return res.status(409).json({ error: 'This message can no longer be edited.' });
      await conversations.touchConversation(activeConversationId);
      modelHistory = await conversations.getConversationHistory(activeConversationId);
    } else {
      modelHistory = await conversations.getConversationHistory(activeConversationId);
      await conversations.saveMessage(
        activeConversationId,
        'user',
        trimmedMessage,
        null,
        null,
        null,
        null,
        clientRequestId,
        images,
      );
      // The conversation is "used" from the moment the message is sent, not
      // when the answer comes back: the history is ordered by this stamp, and
      // the chat you just wrote in has to be the one on top of the list.
      await conversations.touchConversation(activeConversationId);
      modelHistory = modelHistory.concat([{ role: 'user', content: trimmedMessage, images }]);
    }

    // The chat's cumulative breakdown comes from the assistant messages that
    // are still in it. Retries and edits removed their replaced replies above,
    // so those costs cannot linger in the session total.
    sessionUsage = await conversations.getConversationUsage(activeConversationId);

    // Read the identity file now, once per turn: editing INITIUM.md changes
    // who answers the very next message without a server restart. A missing
    // or unreadable file just leaves the built-in prompt in place.
    const identity = await readIdentity();
    const bounded = trimHistoryToBudget(modelHistory, MAX_CONTEXT_TOKENS);
    answerContext.messages = bounded.messages.length;
    answerContext.omitted = bounded.omitted;
    const chatModeRule = effort === 'chat'
      ? '\n\nNo tools are available in this turn. Ignore any instruction to use tools, do not call tools or write tool-call markup, and answer directly in plain text.'
      : '';
    const modelMessages = [{ role: 'system', content: combinePrompts(buildCoreSystemPrompt(effort), identity) + chatModeRule }];
    if (bounded.omitted > 0) {
      modelMessages.push({
        role: 'system',
        content: `The first ${bounded.omitted} message(s) of this conversation were omitted to fit the context window. Continue from the recent messages below.`,
      });
    }
    modelMessages.push(...bounded.messages.map(toModelMessage));

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    // A retry is itself a decision worth keeping: it explains why the chat
    // suddenly has two answer records, and which reply the user asked to
    // replace. The record is sent live so the activity menu lists it before
    // the replacement answer has even started streaming.
    if (requestedRetry) {
      const retryActivity = await saveActivity(req.user.id, activeConversationId, buildActivity({
        kind: 'retry',
        status: 'requested',
        startedAt: turnStartedDate,
        finishedAt: new Date(),
        usage: { inputTokens: 0, outputTokens: 0 },
        messageId: retryOf || null,
        details: {
          retryOf: retryOf || null,
          message: trimmedMessage,
        },
      }));
      sendEvent({ type: 'activity', activity: retryActivity, conversationId: activeConversationId });
    }

    const toolCalls = [];
    const seenCalls = new Set();
    const toolsEnabled = effort !== 'chat';
    let forceFinalAnswer = false;
    let reportedActionCount = 0;

    // A paused turn stays alive on the server: the wait parks between model
    // rounds and between tool calls until the user resumes or the turn ends.
    // There is no deadline; a pause lasts as long as the user needs.
    const waitWhilePaused = async () => {
      while (activeTurns.isPaused(req.user.id, activeConversationId)) {
        await activeTurns.waitIfPaused(req.user.id, activeConversationId);
      }
    };

    // Elapsed running time for this turn, with paused stretches excluded.
    const currentActiveElapsedMs = () => {
      const elapsed = activeTurns.elapsedMs(req.user.id, activeConversationId);
      return elapsed == null ? Date.now() - turnStartedAt : elapsed;
    };
    let lastSimplifiedActiveMs = currentActiveElapsedMs();

    const injectSteeredMessages = () => {
      const pending = activeTurns.drainMessages(req.user.id, activeConversationId);
      for (const msg of pending) {
        modelMessages.push(toModelMessage({ role: 'user', content: msg.content, images: msg.images }));
        trace.push({ type: 'steer', messageId: msg.id, content: msg.content });
        sendEvent({ type: 'steer', messageId: msg.id, content: msg.content, conversationId: activeConversationId });
      }
      // One marker after the batch: the browser can now cut the assistant's
      // timeline once, below the last injected message, instead of guessing
      // where the batch ends from the next round boundary.
      if (pending.length) {
        sendEvent({ type: 'steer_ready', count: pending.length, conversationId: activeConversationId });
      }
      return pending.length;
    };

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      await waitWhilePaused();
      injectSteeredMessages();
      sendEvent({
        type: 'thinking',
        phase: round + 1,
        label: round === 0 ? 'Thinking' : 'Working through results',
        conversationId: activeConversationId,
      });
      const roundTools = toolsEnabled && !forceFinalAnswer ? TOOL_DEFINITIONS : undefined;
      // Remember how this round's prompt is composed so its reported
      // prompt_tokens can be split by source as soon as it arrives.
      pendingPromptWeights = promptCategoryWeights(modelMessages);
      const reply = await createChatCompletion({
        provider: chatModel.provider,
        model: chatModel.modelId,
        messages: modelMessages,
        tools: roundTools,
        sessionId: activeConversationId,
        onUsage: addAnswerUsage,
        onReasoning: (delta) => sendEvent({ type: 'reasoning_delta', delta, conversationId: activeConversationId }),
        onToken: (token) => sendEvent({ type: 'token', delta: token, conversationId: activeConversationId }),
        waitWhilePaused,
      });
      await waitWhilePaused();
      const activeNow = currentActiveElapsedMs();
      const seconds = Math.max(1, Math.round((activeNow - lastSimplifiedActiveMs) / 1000));
      const replyToolCalls = toolsEnabled ? (reply.tool_calls || []) : [];
      const pendingActions = replyToolCalls.length;
      const actions = toolCalls.length - reportedActionCount + pendingActions;
      lastSimplifiedActiveMs = activeNow;
      reportedActionCount = toolCalls.length + pendingActions;
      // Reasoning comes before the round's tools/prose in the timeline, so
      // the saved trace puts it ahead of the simplified label and tool calls.
      if (reply.reasoning) {
        trace.push({ type: 'reasoning', content: reply.reasoning, round: round + 1 });
      }
      // Prose the model wrote alongside a tool call is part of the turn and
      // must stay in order with the tools. The browser streams it live; this
      // trace entry is what lets a reloaded chat put it back between the
      // calls instead of dropping it or moving it to the bottom.
      generationTimes.push(seconds);
      trace.push({ type: 'simplified', seconds, actions });
      if (reply.content && replyToolCalls.length) {
        trace.push({ type: 'text', content: reply.content, round: round + 1 });
      }
      sendEvent({ type: 'simplified', seconds, actions, conversationId: activeConversationId });

      if (!replyToolCalls.length) {
        const replyText = reply.content || "I don't have a response for that.";
        return await finishTurn(replyText, toolCalls);
      }
      reply.tool_calls = replyToolCalls;

      modelMessages.push({
        role: 'assistant',
        content: reply.content || null,
        tool_calls: reply.tool_calls,
      });

      let sawRepeat = false;
      for (const [index, call] of reply.tool_calls.entries()) {
        await waitWhilePaused();
        // Malformed arguments are repaired where possible. Anything still
        // unusable goes back to the model as the tool result so it can send
        // the call again, instead of failing the turn.
        const name = resolveToolName(call.function.name);
        let args = {};
        let argsError = null;
        const parsed = parseToolArguments(call.function.arguments);
        if (parsed.error) argsError = parsed.error;
        else args = normalizeToolArgs(name, parsed.args);

        const callKey = name + ':' + JSON.stringify(args) + (argsError ? ':invalid' : '');
        if (seenCalls.has(callKey)) sawRepeat = true;
        seenCalls.add(callKey);

        sendEvent({ type: 'tool_start', index, name, args, round: round + 1, invalid: Boolean(argsError), conversationId: activeConversationId });
        const toolStartedAt = Date.now();
        let result;
        if (argsError) {
          result = { error: argsError };
        } else {
          try {
            result = await runTool(name, args);
          } catch (toolError) {
            result = { error: toolError.message || 'The tool could not run.' };
          }
        }
        const toolCall = {
          name,
          args,
          result,
          durationMs: Date.now() - toolStartedAt,
        };
        toolCalls.push(toolCall);
        trace.push({ type: 'tool', call: toolCall });
        sendEvent({ type: 'tool_done', index, round: round + 1, ...toolCall, conversationId: activeConversationId });

        modelMessages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });

        if (!argsError && isTerminalTool(name)) {
          return await finishWithQuestion(toolCall, toolCalls);
        }
      }

      if (sawRepeat) {
        forceFinalAnswer = true;
        modelMessages.push({
          role: 'system',
          content: "You already have the result of that tool call above. Answer the user's question now using it.",
        });
      }
    }

    // Pull in any messages the user sent while the tool rounds were running
    // so the final answer can account for them too.
    await waitWhilePaused();
    injectSteeredMessages();
    sendEvent({
      type: 'thinking',
      phase: MAX_TOOL_ROUNDS + 1,
      label: 'Writing the answer',
      conversationId: activeConversationId,
    });
    const finalMessages = [...modelMessages, {
      role: 'system',
      content: 'You have reached the tool call limit for this turn. Answer the user now in plain text from the tool results above. Do not call any tools.',
    }];
    pendingPromptWeights = promptCategoryWeights(finalMessages);
    const finalReply = await createChatCompletion({
      provider: chatModel.provider,
      model: chatModel.modelId,
      messages: finalMessages,
      tools: undefined,
      sessionId: activeConversationId,
      onUsage: addAnswerUsage,
      onReasoning: (delta) => sendEvent({ type: 'reasoning_delta', delta, conversationId: activeConversationId }),
      onToken: (token) => sendEvent({ type: 'token', delta: token, conversationId: activeConversationId }),
      waitWhilePaused,
    });
    await waitWhilePaused();
    const seconds = Math.max(1, Math.round((currentActiveElapsedMs() - lastSimplifiedActiveMs) / 1000));
    const actions = toolCalls.length - reportedActionCount;
    if (finalReply.reasoning) {
      trace.push({ type: 'reasoning', content: finalReply.reasoning, round: MAX_TOOL_ROUNDS + 1 });
    }
    generationTimes.push(seconds);
    trace.push({ type: 'simplified', seconds, actions });
    sendEvent({ type: 'simplified', seconds, actions, conversationId: activeConversationId });
    const fallbackReply = finalReply.content || "I wasn't able to finish that — could you try asking again?";
    return await finishTurn(fallbackReply, toolCalls);
  } catch (error) {
    await saveCloudUsage();
    let statusCode = 500;
    let errorMessage = 'Something went wrong.';

    if (error && error.code === 'MODEL_UNAVAILABLE') {
      // An optional integration (the cloud model) is not configured. The
      // server is otherwise fine: answer with a specific, honest message —
      // logs keep the variable name, clients get a human explanation.
      statusCode = 503;
      errorMessage = "The cloud assistant isn't configured on this server right now.";
      console.error('Cloud chat is unavailable:', error.reason || error.message);
    } else if (error.upstreamStatus === 401 || error.upstreamStatus === 403) {
      // The provider rejected our credentials: a server configuration
      // problem, not something the user can retry their way out of.
      statusCode = 503;
      errorMessage = 'The assistant is unavailable because of a server configuration issue.';
      console.error('The model provider rejected the configured credentials:', error.message);
    } else if (error.upstreamStatus === 429 || error.upstreamStatus === 503) {
      statusCode = 503;
      errorMessage = 'The assistant is busy right now. Please try again in a moment.';
    } else if (error.upstreamStatus >= 400 && error.upstreamStatus < 500) {
      statusCode = 502;
      errorMessage = 'The assistant could not process that message.';
    } else if (error.upstreamStatus >= 500) {
      statusCode = 502;
      errorMessage = 'The assistant is temporarily unavailable. Please try again shortly.';
    } else {
      console.error(error);
    }

    // The user's message may already be saved by this point (it's saved before
    // the model call). Leaving it with no reply makes the conversation look
    // like it silently lost data on reload, so always pair it with something,
    // even on failure. This save is best-effort: a DB hiccup here must not
    // mask the original error. The id is returned so the client can retry
    // this exact turn instead of sending the user message again.
    let errorAssistantMessageId = null;
    if (activeConversationId) {
      try {
        errorAssistantMessageId = await conversations.saveMessage(
          activeConversationId, 'assistant', errorMessage, null,
          null, null, null, null, null, snapshotUsageParts(turnUsage),
        );
        answerMessageId = errorAssistantMessageId;
        await conversations.touchConversation(activeConversationId);
      } catch (saveError) {
        console.error('Failed to save error reply:', saveError);
      }
    }

    let errorActivity = null;
    if (activeConversationId) {
      errorActivity = await saveActivity(req.user.id, activeConversationId, buildActivity({
        id: answerActivityId,
        kind: 'answer',
        status: 'failed',
        startedAt: turnStartedDate,
        finishedAt: new Date(),
        usage: answerActivityUsage(),
        model: answerUsageKey,
        messageId: errorAssistantMessageId,
        details: answerActivityDetails({
          reply: errorMessage,
          error: (error && error.message) || errorMessage,
          statusCode,
        }),
      }));
    }

    if (res.headersSent) {
      sendEvent({
        type: 'error',
        error: errorMessage,
        conversationId: activeConversationId || null,
        assistantMessageId: errorAssistantMessageId,
        activity: errorActivity,
      });
      endResponse();
      return;
    }
    // A client that joined this turn through /live is not on this request's
    // response. It still deserves the failure, so publish the same event the
    // streamed path would have written before answering this request with JSON.
    if (activeConversationId) {
      activeTurns.publish(req.user.id, activeConversationId, {
        type: 'error',
        error: errorMessage,
        conversationId: activeConversationId,
        assistantMessageId: errorAssistantMessageId,
        activity: errorActivity,
      });
    }
    return res.status(statusCode).json({
      error: errorMessage,
      conversationId: activeConversationId || null,
      assistantMessageId: errorAssistantMessageId,
      activity: errorActivity,
    });
  } finally {
    if (activeConversationId) activeTurns.end(req.user.id, activeConversationId);
  }
}

// The only post-answer job left is the chat title (for a brand-new chat). It
// uses the title job's provider and model from Settings (OpenCode Go by
// default), so answers and titles can be assigned to different providers.
// Highlights and follow-ups are already part of the answer, so this stream
// announces a single job and the browser's pill still finishes it the moment
// the title lands.
async function enhanceReply(req, res, next) {
  const { conversationId, assistantMessageId, message, generateTitle: shouldGenerateTitle } = req.body || {};
  if (!conversationId || !assistantMessageId || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'conversationId, assistantMessageId, and message are required.' });
  }

  let titleModel = null;
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) clientGone = true;
  });
  res.on('error', () => {
    clientGone = true;
  });

  function sendEvent(event) {
    if (clientGone || res.writableEnded || res.destroyed) return;
    try {
      res.write(JSON.stringify(event) + '\n');
      if (typeof res.flush === 'function') res.flush();
    } catch {
      clientGone = true;
    }
  }

  function endResponse() {
    if (clientGone || res.writableEnded) return;
    try {
      res.end();
    } catch {
      clientGone = true;
    }
  }

  function recordEnhancementUsage(usage) {
    if (!titleModel) return Promise.resolve();
    const modelKey = `${titleModel.provider}:${titleModel.modelId}`;
    const outputTokens = Math.max(0, Number(usage && usage.outputTokens) || 0);
    const thinkingTokens = Math.min(outputTokens, Math.max(0, Number(usage && usage.reasoningTokens) || 0));
    return usageService.addUsage(req.user.id, modelKey, usage.inputTokens, outputTokens, {
      thinkingTokens,
    })
      .catch((error) => console.error('Failed to save title token usage:', error.message));
  }

  try {
    const context = await conversations.getAssistantMessageContext(req.user.id, conversationId, assistantMessageId);
    if (!context) return res.status(404).json({ error: 'Assistant message not found.' });
    // The title summarizes prose, not UI markup.
    const replyText = stripHighlights(context.content);
    // A title the user typed wins over a generated one, even if the rename
    // landed while this turn was still streaming. Checking before the call
    // also skips a model round trip that would only be thrown away.
    const titleSource = await conversations.getTitleSource(conversationId);
    const canGenerateTitle = titleSource !== 'user';

    const jobs = [];
    if (canGenerateTitle && shouldGenerateTitle) {
      const settings = await modelSettings.resolveUserModelSettings(req.user.id);
      titleModel = settings.jobs.title;
      jobs.push({
        kind: 'title',
        run: () => generateTitle(message.trim(), replyText, recordEnhancementUsage, conversationId, {
          provider: titleModel.provider,
          modelId: titleModel.modelId,
          configured: titleModel.configured,
        }),
      });
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    // The job writes its own activity row before reporting completion: the
    // row carries the tokens that call cost, the title it chose, its
    // timestamps and any failure reason. The same record travels on op_done,
    // so the live menu and the reloaded chat show the identical entry.
    const results = await Promise.all(jobs.map(async (job) => {
      const activityId = crypto.randomUUID();
      const startedAt = new Date();
      sendEvent({
        type: 'op_start',
        kind: job.kind,
        activityId,
        startedAt: startedAt.toISOString(),
      });

      let result;
      try {
        result = await job.run();
      } catch (error) {
        console.error(`[${job.kind}] failed:`, error.message);
        result = {
          value: null,
          status: 'failed',
          usage: { inputTokens: 0, outputTokens: 0 },
          startedAt,
          finishedAt: new Date(),
          details: { error: error.message || 'The operation could not finish.' },
        };
      }

      // Apply the result before recording it, so the activity row shows what
      // was actually stored rather than what the model proposed.
      try {
        if (job.kind === 'title' && result.value) {
          const savedTitle = await conversations.updateTitle(conversationId, result.value);
          result.value = savedTitle;
          result.details = { ...(result.details || {}), title: savedTitle };
        }
      } catch (saveError) {
        console.error(`[${job.kind}] could not be saved:`, saveError.message);
        result.value = null;
        result.status = 'failed';
        result.details = {
          ...(result.details || {}),
          error: saveError.message || 'The result could not be saved.',
        };
      }

      const activity = await saveActivity(req.user.id, conversationId, buildActivity({
        id: activityId,
        kind: job.kind,
        status: result.status,
        startedAt: result.startedAt || startedAt,
        finishedAt: result.finishedAt || new Date(),
        usage: result.usage,
        model: titleModel ? `${titleModel.provider}:${titleModel.modelId}` : null,
        messageId: assistantMessageId,
        details: result.details || {},
      }));

      sendEvent({
        type: 'op_done',
        kind: job.kind,
        activityId,
        activity,
      });
      return { kind: job.kind, value: result.value, outcome: result, activity };
    }));

    const title = (results.find((entry) => entry.kind === 'title') || {}).value || null;

    sendEvent({
      type: 'enhance_done',
      title: title || undefined,
    });
    endResponse();
  } catch (error) {
    if (res.headersSent) {
      sendEvent({ type: 'error', error: 'The reply could not be enhanced.' });
      endResponse();
      return;
    }
    next(error);
  }
}

// The browser counts the operations it runs for a chat (the answer and the
// generated title) and stores the running total here, so every chat keeps its
// own count and the pill can restore it on load.
async function updateOperations(req, res, next) {
  const { conversationId, operations } = req.body || {};
  if (!conversationId || !Number.isFinite(Number(operations))) {
    return res.status(400).json({ error: 'conversationId and operations are required.' });
  }

  try {
    const owns = await conversations.ownsConversation(req.user.id, conversationId);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });

    const saved = await conversations.setOperations(conversationId, Number(operations));
    res.json({ operations: saved });
  } catch (error) {
    next(error);
  }
}

async function listConversations(req, res, next) {
  try {
    const limit = req.query.limit ? Math.min(100, Math.max(1, Number(req.query.limit) || 1)) : null;
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const mode = req.query.mode === 'title' || req.query.mode === 'content' || req.query.mode === 'both'
      ? req.query.mode
      : 'both';
    const { rows, total } = await conversations.listConversations(req.user.id, { limit, offset, query, mode });
    res.json({
      conversations: rows.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        operations: Number(row.operations) || 0,
        snippet: row.snippet || '',
        // The sidebar marks the chats that are still being worked on, and
        // the list is the first thing it draws - so carry the state with it
        // instead of waiting for the first poll to fill it in.
        working: Boolean(activeTurns.get(req.user.id, row.id)),
      })),
      total,
      hasMore: limit ? offset + rows.length < total : false,
    });
  } catch (error) {
    next(error);
  }
}

// Which of this account's chats have a turn running right now. The sidebar
// polls this so a chat that is working - here or in another tab - keeps its
// pulsing dot without re-reading the whole list.
async function listActiveTurns(req, res) {
  res.json({
    conversationIds: activeTurns.listConversationIds(req.user.id),
  });
}

async function getUsage(req, res, next) {
  try {
    const result = await usageService.getUsage(req.user.id);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function getModelSettings(req, res, next) {
  try {
    res.json(await modelSettings.resolveUserModelSettings(req.user.id));
  } catch (error) {
    next(error);
  }
}

async function updateModelSettings(req, res, next) {
  try {
    const resolved = await modelSettings.updateUserModelSettings(req.user.id, req.body);
    res.json(resolved);
  } catch (error) {
    if (error && error.status === 400) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
}

async function resetIdentity(req, res, next) {
  try {
    const identity = await resetIdentityFromArchive();
    res.json({
      ok: true,
      identity: {
        file: identity.file,
        path: identity.path,
        bytes: identity.bytes,
      },
    });
  } catch (error) {
    if (error && (error.code === 'IDENTITY_DISABLED' || error.code === 'IDENTITY_ARCHIVE_MISSING')) {
      return res.status(error.code === 'IDENTITY_DISABLED' ? 409 : 404).json({ error: error.message });
    }
    next(error);
  }
}

async function getStats(req, res, next) {
  try {
    const userId = req.user.id;
    const userResult = await db.execute({
      sql: 'SELECT username, account_type, created_at FROM users WHERE id = ?',
      args: [userId],
    });
    const user = userResult.rows[0] || {};

    const countsResult = await db.execute({
      sql: `SELECT
              (SELECT COUNT(*) FROM conversations WHERE user_id = ?) AS conversation_count,
              (SELECT COUNT(*) FROM messages m
                 JOIN conversations c ON c.id = m.conversation_id
                WHERE c.user_id = ?) AS message_count,
              (SELECT COUNT(*) FROM activity a
                 JOIN conversations c ON c.id = a.conversation_id
                WHERE c.user_id = ?) AS activity_count,
              (SELECT COALESCE(SUM(operations), 0) FROM conversations WHERE user_id = ?) AS operation_count`,
      args: [userId, userId, userId, userId],
    });
    const counts = countsResult.rows[0] || {};
    const requestedDays = req.query.days === undefined
      ? 30
      : Math.max(1, Math.min(371, Math.round(Number(req.query.days) || 30)));
    const usage = await usageService.getUsageStats(userId, { days: requestedDays });

    res.json({
      account: {
        username: user.username || req.user.username,
        accountType: user.account_type || req.user.accountType || 'Standard basic',
        memberSince: user.created_at || null,
        conversationCount: Math.max(0, Number(counts.conversation_count) || 0),
        messageCount: Math.max(0, Number(counts.message_count) || 0),
        activityCount: Math.max(0, Number(counts.activity_count) || 0),
        operationCount: Math.max(0, Number(counts.operation_count) || 0),
      },
      usage,
    });
  } catch (error) {
    next(error);
  }
}

async function getStorage(req, res, next) {
  try {
    const days = req.query.days === undefined
      ? 14
      : Math.max(1, Math.min(371, Math.round(Number(req.query.days) || 14)));
    const limit = req.query.limit === undefined
      ? 8
      : Math.max(1, Math.min(100, Math.round(Number(req.query.limit) || 8)));
    res.json(await storageService.getStorageStats(req.user.id, { days, limit }));
  } catch (error) {
    next(error);
  }
}

async function getActiveTurn(req, res, next) {
  try {
    const owns = await conversations.ownsConversation(req.user.id, req.params.id);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });
    const turn = activeTurns.get(req.user.id, req.params.id);
    res.json({
      active: Boolean(turn),
      paused: Boolean(turn && turn.paused),
      startedAt: turn ? new Date(turn.startedAt).toISOString() : null,
      elapsedMs: turn ? turn.elapsedMs : null,
    });
  } catch (error) {
    next(error);
  }
}

// Live view of a running turn. Returns 204 when nothing is in flight; when a
// turn is running, the response is an NDJSON stream that first replays every
// event already emitted (thinking rounds, tool steps, streamed text) and then
// follows the turn live until its final done event. This is what makes opening
// a chat mid-turn show the actual work instead of a generic "still working".
async function streamActiveTurn(req, res, next) {
  let cleanupStream = null;
  try {
    const owns = await conversations.ownsConversation(req.user.id, req.params.id);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });

    let clientGone = false;
    let finished = false;
    let heartbeat = null;
    let subscription = null;

    function writeEvent(event) {
      if (clientGone || res.writableEnded || res.destroyed) return;
      try {
        res.write(JSON.stringify(event) + '\n');
        if (typeof res.flush === 'function') res.flush();
      } catch {
        clientGone = true;
      }
    }

    function cleanup() {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (subscription) {
        subscription.unsubscribe();
        subscription = null;
      }
    }

    function finish() {
      if (finished) return;
      finished = true;
      cleanup();
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // The client is already gone; nothing to flush.
        }
      }
    }
    cleanupStream = cleanup;

    // Snapshot and subscription happen together (no await between them), so
    // the replay cannot miss or duplicate an event that lands right now.
    subscription = activeTurns.subscribe(req.user.id, req.params.id, function (event) {
      if (event && event.type === 'turn_end') {
        // The turn's own reply/error/done events were published before end().
        writeEvent(event);
        finish();
        return;
      }
      writeEvent(event);
    });
    if (!subscription) return res.status(204).end();

    res.on('close', function () {
      clientGone = true;
      cleanup();
    });
    res.on('error', function () {
      clientGone = true;
      cleanup();
    });

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Some reverse proxies buffer by default; this opts the response out.
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    writeEvent({
      type: 'resume',
      conversationId: req.params.id,
      startedAt: new Date(subscription.startedAt).toISOString(),
      elapsedMs: subscription.elapsedMs,
      paused: subscription.paused,
      replayed: subscription.events.length,
      truncated: subscription.truncated,
    });
    subscription.events.forEach(writeEvent);

    if (clientGone || res.destroyed || res.writableEnded) {
      cleanup();
      return;
    }
    // A turn can spend minutes inside one model call or tool. Keep the
    // connection from looking idle to proxies without inventing progress.
    heartbeat = setInterval(function () {
      writeEvent({ type: 'heartbeat', at: Date.now() });
    }, 15000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
  } catch (error) {
    if (cleanupStream) cleanupStream();
    // A failure after the headers went out can only close the stream; a JSON
    // error response is no longer possible at that point.
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        // The client is already gone.
      }
      return;
    }
    next(error);
  }
}

// Pause or resume the running turn. The turn itself stays in flight; the
// loop parks between rounds/tool calls and picks up where it left off.
async function pauseTurn(req, res, next) {
  try {
    const { conversationId } = req.body || {};
    if (!conversationId) return res.status(400).json({ error: 'conversationId is required.' });
    const owns = await conversations.ownsConversation(req.user.id, conversationId);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });

    const wantPaused = req.body && req.body.paused !== undefined ? Boolean(req.body.paused) : true;
    const state = activeTurns.setPaused(req.user.id, conversationId, wantPaused);
    if (!state) {
      return res.status(409).json({ error: 'No active turn to pause.', active: false });
    }
    activeTurns.publish(req.user.id, conversationId, {
      type: 'paused',
      paused: state.paused,
      conversationId,
    });
    res.json({ ok: true, conversationId, paused: state.paused, elapsedMs: state.elapsedMs, active: true });
  } catch (error) {
    next(error);
  }
}

// Steer a running turn: save the user's message and queue it so the active
// tool loop injects it into the model context before the next round.
async function steerMessage(req, res, next) {
  try {
    const { conversationId, message } = req.body || {};
    if (!conversationId) return res.status(400).json({ error: 'conversationId is required.' });
    const sanitized = sanitizeImages(req.body && req.body.images);
    if (sanitized.error) return res.status(400).json({ error: sanitized.error });
    const images = sanitized.images;
    if (!images.length) {
      const validationError = validateMessage(message);
      if (validationError) return res.status(400).json({ error: validationError });
    }
    const trimmedMessage = typeof message === 'string' ? message.trim() : '';
    if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).` });
    }

    const owns = await conversations.ownsConversation(req.user.id, conversationId);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });

    const turn = activeTurns.get(req.user.id, conversationId);
    if (!turn) {
      return res.status(409).json({ error: 'No active turn to steer.', active: false });
    }

    const userMessageId = await conversations.saveMessage(
      conversationId, 'user', trimmedMessage, null, null, null, null, null, images,
    );
    await conversations.touchConversation(conversationId);

    const queued = activeTurns.pushMessage(req.user.id, conversationId, {
      id: userMessageId,
      content: trimmedMessage,
      images,
    });
    if (!queued) {
      // Turn ended between the check and the push: tell the client to send normally.
      return res.status(409).json({ error: 'No active turn to steer.', active: false });
    }

    res.json({ ok: true, conversationId, messageId: userMessageId, active: true });
  } catch (error) {
    next(error);
  }
}

async function getConversation(req, res, next) {
  try {
    const limit = req.query.limit ? Math.min(200, Math.max(1, Number(req.query.limit) || 0)) : null;
    let beforeCreatedAt = null;
    let beforeSeq = null;
    if (typeof req.query.before === 'string') {
      const split = req.query.before.lastIndexOf('|');
      if (split > 0) {
        beforeCreatedAt = req.query.before.slice(0, split);
        beforeSeq = Number(req.query.before.slice(split + 1));
        if (!Number.isFinite(beforeSeq)) beforeSeq = null;
      }
    }
    const conversation = await conversations.getConversation(req.user.id, req.params.id, {
      limit,
      beforeCreatedAt,
      beforeSeq,
    });
    if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
    // The activity log travels with the chat, so a reload shows the same
    // decisions (and their token counts) the header menu showed live. The
    // current window size goes with it so the context meter has the right
    // denominator even before the first activity row is rendered.
    conversation.activity = await activityService.listActivity(req.user.id, conversation.id);
    conversation.contextWindow = MAX_CONTEXT_TOKENS;
    conversation.context = latestStoredContext(conversation.activity, MAX_CONTEXT_TOKENS);
    // The session breakdown is summed from the saved assistant messages, so
    // reloading or continuing the chat shows the same cumulative totals.
    const savedSessionUsage = await conversations.getConversationUsage(conversation.id);
    conversation.sessionUsage = savedSessionUsage.totalTokens > 0 || !conversation.context || !conversation.context.session
      ? savedSessionUsage
      : snapshotUsageParts(conversation.context.session);
    res.json(conversation);
  } catch (error) {
    next(error);
  }
}

async function deleteConversation(req, res, next) {
  try {
    const deleted = await conversations.deleteConversation(req.user.id, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Conversation not found.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

async function updateConversationTitle(req, res, next) {
  try {
    const { title } = req.body || {};
    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'Title is required.' });
    }
    const owns = await conversations.ownsConversation(req.user.id, req.params.id);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });

    const newTitle = title.trim();
    const savedTitle = await conversations.updateTitle(req.params.id, newTitle, 'user');
    res.json({ id: req.params.id, title: savedTitle });
  } catch (error) {
    next(error);
  }
}

async function deleteAllConversations(req, res, next) {
  try {
    await conversations.deleteAllConversations(req.user.id);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

module.exports = {
  sendMessage,
  pauseTurn,
  steerMessage,
  enhanceReply,
  updateOperations,
  getUsage,
  getModelSettings,
  updateModelSettings,
  resetIdentity,
  getStats,
  getStorage,
  listConversations,
  listActiveTurns,
  getActiveTurn,
  streamActiveTurn,
  getConversation,
  deleteConversation,
  deleteAllConversations,
  updateConversationTitle,
  trimHistoryToBudget,
  MAX_CONTEXT_TOKENS,
};
