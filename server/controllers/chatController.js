const crypto = require('crypto');
const { createChatCompletion } = require('../services/model');
const { TOOL_DEFINITIONS, runTool, isTerminalTool } = require('../services/tools');
const conversations = require('../services/conversationService');
const activityService = require('../services/activityService');
const usageService = require('../services/usageService');

const SYSTEM_PROMPT = 'You are Initium, a helpful, concise assistant. Keep answers short and direct unless asked for detail. ' +
  'When you need information only the user can provide before you can proceed (missing details, a choice between options, clarification), call the ask_question tool instead of listing questions as plain text. ' +
  'If you have more than one thing to ask, put every question in a single ask_question call as separate entries in the questions array — never ask one, wait, then call the tool again for the next one. ' +
  'You can format replies with standard markdown: bold, italic, `code`, fenced code blocks, links, lists, tables.';

const HIGHLIGHT_SYSTEM_PROMPT = 'You will be given a chat reply written in markdown. Your only job is to re-emit it with the single most important line, sentence, or short passage wrapped in ==double equals== — do not change, add, remove, rephrase, or reformat anything else, not even punctuation or whitespace. ' +
  'Pick the one part the user most needs to walk away with: the main takeaway, the correct answer, or the most important warning/caveat — whichever matters most in this specific reply. Wrap ONLY that one passage (a sentence or two, never a whole paragraph, never the entire reply). If the reply is short/simple with nothing that stands out as clearly most important (e.g. a greeting, a one-line factual answer), return it completely unchanged. ' +
  'Reply with ONLY the full modified text, no preamble, no explanation, no code fences around it.';

const MAX_MESSAGE_LENGTH = 4000;
const MAX_TOOL_ROUNDS = 3;

// Older turns are dropped from the model request once the conversation
// grows past this budget. The reply and tool schemas need room too, so the
// cap is deliberately below a typical 32k context window. Override with
// INITIUM_MAX_CONTEXT_TOKENS when pointing the app at a model with a
// different window.
const MAX_CONTEXT_TOKENS = Math.max(2000, Number(process.env.INITIUM_MAX_CONTEXT_TOKENS) || 24000);

// Keep the most recent messages that fit, and report how many were left
// out so the caller can tell the model why its memory starts mid-thread.
function trimHistoryToBudget(history, maxTokens) {
  const budget = Math.max(1, Number(maxTokens) || MAX_CONTEXT_TOKENS);
  const kept = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i];
    const tokens = usageService.estimateTokens(message.content);
    if (kept.length && used + tokens > budget) break;
    kept.unshift(message);
    used += tokens;
  }
  return { messages: kept, omitted: history.length - kept.length };
}

const TITLE_SYSTEM_PROMPT = 'Summarize the following exchange as a short chat title: 3-6 words, no quotes, no trailing punctuation, no prefix like "Title:". Reply with only the title.';

const SUGGESTIONS_SYSTEM_PROMPT = 'Based on this exchange, suggest up to 3 short, specific follow-up questions the user might want to ask next. Each must be under 8 words and phrased as something the user would say — never a question, explanation, apology, or comment addressed to the user. Reply with ONLY the questions, one per line, no numbering, no bullets, no quotes, nothing else. If there is truly nothing sensible to suggest (e.g. the exchange is just a greeting), reply with nothing at all — not even a sentence explaining why.';
const MAX_SUGGESTIONS = 3;
const MAX_SUGGESTION_WORDS = 10;
const MAX_SUGGESTION_CHARS = 80;
// A real follow-up reads as something the user would type: a question, or a
// request starting with one of these. Meta-commentary like "No follow-up
// questions are warranted here" fails this — it's a statement ABOUT
// suggestions, not one, and slips past length checks since it's short.
const SUGGESTION_LEAD_WORDS = /^(what|how|why|when|where|who|which|whose|can|could|would|should|will|shall|is|are|do|does|did|tell|show|explain|give|list|help|walk|compare|describe|suggest|recommend|find|make|create|write|summarize|translate|calculate)\b/i;

function validateMessage(message) {
  if (typeof message !== 'string') return 'Message is required.';
  const trimmed = message.trim();
  if (!trimmed) return 'Message cannot be empty.';
  if (trimmed.length > MAX_MESSAGE_LENGTH) return `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).`;
  return null;
}

// One usage meter per decision. createChatCompletion reports a single
// estimate after a stream completes; the meter adds it to the decision's own
// totals before passing it on to the account-wide usage counter, so an
// activity row can say what that title/highlight/suggestion call actually
// cost instead of only the turn's combined total.
function createUsageMeter(onUsage) {
  const usage = { inputTokens: 0, outputTokens: 0 };
  return {
    usage,
    onUsage(value) {
      usage.inputTokens += Math.max(0, Number(value && value.inputTokens) || 0);
      usage.outputTokens += Math.max(0, Number(value && value.outputTokens) || 0);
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

function extractedHighlights(text) {
  const passages = [];
  const pattern = /==([\s\S]+?)==/g;
  let match;
  while ((match = pattern.exec(String(text || ''))) !== null) {
    const passage = match[1].trim();
    if (passage) passages.push(passage);
  }
  return passages;
}

async function generateTitle(userMessage, assistantReply, onUsage) {
  const startedAt = new Date();
  const meter = createUsageMeter(onUsage);
  const source = { user: userMessage, assistant: assistantReply };
  try {
    const reply = await createChatCompletion({
      messages: [
        { role: 'system', content: TITLE_SYSTEM_PROMPT },
        { role: 'user', content: `User: ${userMessage}\nAssistant: ${assistantReply}` },
      ],
      onUsage: meter.onUsage,
      // Some models (e.g. ling-3.0-flash-fin-free) emit an internal
      // "reasoning" pass before the final content — a small token budget
      // gets exhausted there and content ends up empty. 200 gives enough
      // headroom for that plus a short title.
      maxTokens: 200,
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
    return outcome(null, 'failed', meter.usage, startedAt, { source, error: error.message });
  }
}

async function highlightReply(replyText, onUsage) {
  const startedAt = new Date();
  const meter = createUsageMeter(onUsage);
  if (!replyText || replyText.length < 40) {
    return outcome(null, 'skipped', meter.usage, startedAt, {
      reason: 'The reply is too short to need a highlight.',
    });
  }
  try {
    const reply = await createChatCompletion({
      messages: [
        { role: 'system', content: HIGHLIGHT_SYSTEM_PROMPT },
        { role: 'user', content: replyText },
      ],
      onUsage: meter.onUsage,
      // This model's internal reasoning pass alone has been observed to run
      // to ~10,000 characters (~3000+ tokens) for a single moderate-length
      // reply — far more than the reply itself — and that reasoning is
      // billed against maxTokens before any content is emitted. Title/
      // suggestion generation get away with a small budget because they
      // only need a short output; this pass echoes the whole reply back
      // (often 500-1500+ chars), so it needs enough room for both the
      // reasoning AND the full echo, or content silently comes back empty.
      maxTokens: 8000,
    });
    if (!reply.content) {
      console.log('[highlight] rejected: empty content from model');
      return outcome(null, 'rejected', meter.usage, startedAt, {
        reason: 'The model returned an empty response.',
        output: '',
        candidatePassage: null,
      });
    }
    const highlighted = reply.content.trim();
    // Sanity check: this call must only ADD == markers, never rewrite the
    // reply. If stripping the markers doesn't reproduce the original text
    // (near enough), the model deviated from the instruction, so discard
    // the result rather than risk showing altered content to the user.
    const stripped = highlighted.replace(/==([\s\S]+?)==/g, '$1');
    // This model can't reliably echo long text back byte-for-byte — it
    // tends to drop a stray punctuation mark, or occasionally add/reword a
    // clause, even when told not to. An exact-match check rejects almost
    // every attempt, so this compares word-set OVERLAP instead: if most of
    // the original's words are still present and few new ones were
    // introduced, treat it as "annotated," not "rewritten." A wholesale
    // rewrite or fabricated addition drops the overlap ratio enough to
    // still get caught.
    const wordsOf = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const originalWords = wordsOf(replyText);
    const strippedWords = wordsOf(stripped);
    // Word-COUNT closeness catches duplication (the model repeating the
    // highlighted sentence as an extra block instead of marking it in
    // place) and fabrication — both inflate the word count. Kept tight
    // since a correct "wrap only" pass changes length by ~0.
    // Sequence match against the ORIGINAL length (not the shorter of the
    // two) — this catches both truncation (dropped an ending) and the more
    // common failure mode with this model, appending extra sentences after
    // the real content (which a shared-prefix-only check would miss, since
    // everything up to the original's length still lines up).
    let inOrder = 0;
    for (let i = 0; i < originalWords.length; i++) {
      if (originalWords[i] === strippedWords[i]) inOrder++;
    }
    const sequenceMatch = originalWords.length ? inOrder / originalWords.length : 0;
    const lengthRatio = originalWords.length ? strippedWords.length / originalWords.length : 1;
    const passages = extractedHighlights(highlighted);
    const details = {
      output: highlighted,
      candidatePassage: passages.join('\n\n') || null,
      checks: {
        sequenceMatch,
        lengthRatio,
        markersAdded: stripped !== highlighted,
      },
    };
    if (sequenceMatch < 0.95) {
      console.log('[highlight] rejected: sequenceMatch', sequenceMatch.toFixed(3));
      return outcome(null, 'rejected', meter.usage, startedAt, {
        ...details,
        reason: 'The model changed too much of the original reply.',
      });
    }
    if (lengthRatio > 1.1 || lengthRatio < 0.95) {
      console.log('[highlight] rejected: lengthRatio', lengthRatio.toFixed(3));
      return outcome(null, 'rejected', meter.usage, startedAt, {
        ...details,
        reason: 'The highlighted reply was noticeably longer or shorter than the original.',
      });
    }
    if (stripped === highlighted) {
      console.log('[highlight] rejected: no markers added');
      return outcome(null, 'rejected', meter.usage, startedAt, {
        ...details,
        reason: 'The model did not add highlight markers.',
      });
    }
    console.log('[highlight] accepted');
    return outcome(highlighted, 'success', meter.usage, startedAt, {
      ...details,
      selectedPassage: details.candidatePassage,
    });
  } catch (error) {
    console.error('Highlight pass failed:', error.message);
    return outcome(null, 'failed', meter.usage, startedAt, { error: error.message });
  }
}

async function generateSuggestions(userMessage, assistantReply, previousMessages, onUsage) {
  const startedAt = new Date();
  const meter = createUsageMeter(onUsage);
  const source = { user: userMessage, assistant: assistantReply };
  try {
    const context = (previousMessages || []).slice(-8).map((message) =>
      `${message.role === 'assistant' ? 'Assistant' : 'User'}: ${message.content}`
    ).join('\n');
    const reply = await createChatCompletion({
      messages: [
        { role: 'system', content: SUGGESTIONS_SYSTEM_PROMPT },
        { role: 'user', content: `${context ? `Recent conversation:\n${context}\n` : ''}Current exchange:\nUser: ${userMessage}\nAssistant: ${assistantReply}` },
      ],
      onUsage: meter.onUsage,
      // Same reasoning-budget concern as generateTitle above — this model's
      // reasoning-token usage varies per call, so leave extra headroom.
      maxTokens: 500,
    });
    if (!reply.content) {
      return outcome([], 'empty', meter.usage, startedAt, {
        rawOutput: '',
        suggestions: [],
        discarded: [],
        source,
        previousMessages: (previousMessages || []).length,
      });
    }
    const discarded = [];
    const suggestions = reply.content
      .split('\n')
      .map((line) => line.replace(/^[-*\d.)\s]+/, '').replace(/^["']|["']$/g, '').trim())
      .filter(Boolean)
      // A real follow-up is a short conversational phrase. Filter out:
      // - anything longer than that (the model explaining itself instead of
      //   following the "reply with nothing" instruction), and
      // - LaTeX/code/notation artifacts (e.g. "\boxed{}") that have
      //   occasionally leaked out of this model's reasoning — no genuine
      //   follow-up question contains backslashes, braces, or math delimiters.
      .filter((line) => {
        let reason = null;
        if (line.length > MAX_SUGGESTION_CHARS) {
          reason = 'Longer than ' + MAX_SUGGESTION_CHARS + ' characters';
        } else if (line.split(/\s+/).length > MAX_SUGGESTION_WORDS) {
          reason = 'Longer than ' + MAX_SUGGESTION_WORDS + ' words';
        } else if (/[\\{}$<>]/.test(line)) {
          reason = 'Contains code, math or notation';
        } else {
          const letters = line.replace(/[^a-zA-Z]/g, '').length;
          if (letters < 3 || letters / line.length <= 0.5) {
            reason = 'Not enough readable words';
          } else if (!line.endsWith('?') && !SUGGESTION_LEAD_WORDS.test(line)) {
            reason = 'Not phrased as a follow-up question';
          }
        }
        if (reason) {
          discarded.push({ text: line, reason });
          return false;
        }
        return true;
      })
      .slice(0, MAX_SUGGESTIONS);
    return outcome(suggestions, suggestions.length ? 'success' : 'empty', meter.usage, startedAt, {
      rawOutput: reply.content,
      suggestions,
      discarded,
      source,
      previousMessages: (previousMessages || []).length,
    });
  } catch (error) {
    console.error('Suggestion generation failed:', error.message);
    return outcome([], 'failed', meter.usage, startedAt, { source, error: error.message });
  }
}

function buildActivity({ id, kind, status, startedAt, finishedAt, usage, messageId, details }) {
  return {
    id: id || crypto.randomUUID(),
    kind,
    status: status || 'success',
    label: activityService.KIND_LABELS[kind] || kind,
    inputTokens: Math.max(0, Number(usage && usage.inputTokens) || 0),
    outputTokens: Math.max(0, Number(usage && usage.outputTokens) || 0),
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
  // Check the optional cloud integration before doing any work: an
  // unconfigured model is a known, stable state, so the request can answer
  // immediately with a clean 503 — no conversation, no saved messages, no
  // partially flushed stream that only reports the problem as an event.
  // Runtime failures (provider unreachable mid-flight) still go through the
  // normal stream error handling below.
  const { getCloudModelStatus } = require('../services/model');
  const modelStatus = getCloudModelStatus();
  if (!modelStatus.available) {
    console.error('Cloud chat is unavailable:', modelStatus.reason);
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
  const requestedRetry = Boolean(retryOf) || Boolean(req.body && req.body.retry === true);
  let isRetry = requestedRetry;
  let trimmedMessage = '';
  if (!isRetry) {
    const validationError = validateMessage(message);
    if (validationError) return res.status(400).json({ error: validationError });
    trimmedMessage = message.trim();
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
  let answerMessageId = null;

  function addCloudUsage(usage) {
    cloudInputTokens += Math.max(0, Number(usage && usage.inputTokens) || 0);
    cloudOutputTokens += Math.max(0, Number(usage && usage.outputTokens) || 0);
  }

  function addAnswerUsage(usage) {
    answerUsage.inputTokens += Math.max(0, Number(usage && usage.inputTokens) || 0);
    answerUsage.outputTokens += Math.max(0, Number(usage && usage.outputTokens) || 0);
    addCloudUsage(usage);
  }

  function answerActivityDetails(extra) {
    return {
      messageId: answerMessageId,
      retry: requestedRetry
        ? { requested: true, of: retryOf || null }
        : null,
      context: answerContext,
      tools: trace
        .filter((entry) => entry.type === 'tool' && entry.call)
        .map((entry) => ({
          name: entry.call.name,
          args: entry.call.args,
          result: entry.call.result,
          durationMs: entry.call.durationMs,
        })),
      generationTimes,
      ...extra,
    };
  }

  async function saveCloudUsage() {
    if (usageSaved || (!cloudInputTokens && !cloudOutputTokens)) return;
    usageSaved = true;
    try {
      await usageService.addUsage(req.user.id, 'cloud', cloudInputTokens, cloudOutputTokens);
    } catch (error) {
      console.error('Failed to save Cloud token usage:', error.message);
    }
  }

  function sendEvent(event) {
    if (res.writableEnded) return;
    res.write(JSON.stringify(event) + '\n');
    if (typeof res.flush === 'function') res.flush();
  }

  async function finishTurn(replyText, toolCalls) {
    const assistantMessageId = await conversations.saveMessage(activeConversationId, 'assistant', replyText, toolCalls.length ? toolCalls : null, generationTimes, trace);
    answerMessageId = assistantMessageId;
    await conversations.touchConversation(activeConversationId);
    await saveCloudUsage();
    const activity = await saveActivity(req.user.id, activeConversationId, buildActivity({
      id: answerActivityId,
      kind: 'answer',
      status: 'success',
      startedAt: turnStartedDate,
      finishedAt: new Date(),
      usage: answerUsage,
      messageId: assistantMessageId,
      details: answerActivityDetails({
        reply: replyText,
        question: false,
      }),
    }));

    sendEvent({
      type: 'reply',
      reply: replyText,
      toolCalls,
      generationTimes,
      conversationId: activeConversationId,
      assistantMessageId,
      activity,
    });
    sendEvent({
      type: 'done',
      conversationId: activeConversationId,
    });
    return res.end();
  }

  async function finishWithQuestion(questionCall, toolCalls) {
    const questions = questionCall.result.questions;
    const summary = questions.map((q) => '- ' + q.question).join('\n');
    const replyText = 'I need a bit more information before I continue:\n' + summary;

    const assistantMessageId = await conversations.saveMessage(
      activeConversationId, 'assistant', replyText, toolCalls, generationTimes, trace, questions);
    answerMessageId = assistantMessageId;
    await conversations.touchConversation(activeConversationId);
    await saveCloudUsage();
    const activity = await saveActivity(req.user.id, activeConversationId, buildActivity({
      id: answerActivityId,
      kind: 'answer',
      status: 'question',
      startedAt: turnStartedDate,
      finishedAt: new Date(),
      usage: answerUsage,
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
    });
    sendEvent({ type: 'done', conversationId: activeConversationId });
    return res.end();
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
      activeConversationId = await conversations.createConversation(req.user.id, trimmedMessage);
    }

    // Retry works on the turn that is already in the database: the trailing
    // assistant message is removed, the user message that produced it is
    // reused, and nothing is inserted twice. A normal send still saves the
    // user message before the model call.
    let modelHistory;
    if (isRetry) {
      const retry = await conversations.prepareRetry(activeConversationId, retryOf || null);
      if (!retry) return res.status(409).json({ error: 'This reply can no longer be retried.' });
      trimmedMessage = retry.userMessage;
      modelHistory = await conversations.getConversationHistory(activeConversationId);
    } else {
      modelHistory = await conversations.getConversationHistory(activeConversationId);
      await conversations.saveMessage(activeConversationId, 'user', trimmedMessage, null, null, null, null, clientRequestId);
      // The conversation is "used" from the moment the message is sent, not
      // when the answer comes back: the history is ordered by this stamp, and
      // the chat you just wrote in has to be the one on top of the list.
      await conversations.touchConversation(activeConversationId);
      modelHistory = modelHistory.concat([{ role: 'user', content: trimmedMessage }]);
    }

    const bounded = trimHistoryToBudget(modelHistory, MAX_CONTEXT_TOKENS);
    answerContext.messages = bounded.messages.length;
    answerContext.omitted = bounded.omitted;
    const modelMessages = [{ role: 'system', content: SYSTEM_PROMPT }];
    if (bounded.omitted > 0) {
      modelMessages.push({
        role: 'system',
        content: `The first ${bounded.omitted} message(s) of this conversation were omitted to fit the context window. Continue from the recent messages below.`,
      });
    }
    modelMessages.push(...bounded.messages);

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
      sendEvent({ type: 'activity', activity: retryActivity });
    }

    const toolCalls = [];
    const seenCalls = new Set();
    let forceFinalAnswer = false;
    let lastSimplifiedAt = turnStartedAt;
    let reportedActionCount = 0;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      sendEvent({ type: 'thinking', phase: round + 1, label: 'Existing' });
      const reply = await createChatCompletion({
        messages: modelMessages,
        tools: forceFinalAnswer ? undefined : TOOL_DEFINITIONS,
        onUsage: addAnswerUsage,
        onToken: (token) => sendEvent({ type: 'token', delta: token, conversationId: activeConversationId }),
      });
      const now = Date.now();
      const seconds = Math.max(1, Math.round((now - lastSimplifiedAt) / 1000));
      const pendingActions = (reply.tool_calls || []).length;
      const actions = toolCalls.length - reportedActionCount + pendingActions;
      lastSimplifiedAt = now;
      reportedActionCount = toolCalls.length + pendingActions;
      generationTimes.push(seconds);
      trace.push({ type: 'simplified', seconds, actions });
      sendEvent({ type: 'simplified', seconds, actions, conversationId: activeConversationId });

      if (!reply.tool_calls || reply.tool_calls.length === 0) {
        const replyText = reply.content || "I don't have a response for that.";
        return await finishTurn(replyText, toolCalls);
      }

      modelMessages.push({
        role: 'assistant',
        content: reply.content || null,
        tool_calls: reply.tool_calls,
      });

      let sawRepeat = false;
      for (const [index, call] of reply.tool_calls.entries()) {
        // A model can emit a tool call whose arguments are not valid JSON,
        // or not an object at all. That is a model mistake, not a server
        // failure: report it back to the model as the tool result and let
        // it try again or answer without the tool.
        let args = {};
        let argsError = null;
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch (error) {
          argsError = 'The model sent malformed JSON for this tool call.';
        }
        if (!argsError && (!args || typeof args !== 'object' || Array.isArray(args))) {
          argsError = 'The model sent tool arguments that were not an object.';
          args = {};
        }

        const callKey = call.function.name + ':' + JSON.stringify(args) + (argsError ? ':invalid' : '');
        if (seenCalls.has(callKey)) sawRepeat = true;
        seenCalls.add(callKey);

        sendEvent({ type: 'tool_start', index, name: call.function.name, args, round: round + 1, invalid: Boolean(argsError) });
        const toolStartedAt = Date.now();
        let result;
        if (argsError) {
          result = { error: argsError };
        } else {
          try {
            result = await runTool(call.function.name, args);
          } catch (toolError) {
            result = { error: toolError.message || 'The tool could not run.' };
          }
        }
        const toolCall = {
          name: call.function.name,
          args,
          result,
          durationMs: Date.now() - toolStartedAt,
        };
        toolCalls.push(toolCall);
        trace.push({ type: 'tool', call: toolCall });
        sendEvent({ type: 'tool_done', index, round: round + 1, ...toolCall });

        if (!argsError && isTerminalTool(call.function.name)) {
          return await finishWithQuestion(toolCall, toolCalls);
        }

        modelMessages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      }

      if (sawRepeat) {
        forceFinalAnswer = true;
        modelMessages.push({
          role: 'system',
          content: "You already have the result of that tool call above. Answer the user's question now using it.",
        });
      }
    }

    const finalReply = await createChatCompletion({
      messages: modelMessages,
      tools: undefined,
      onUsage: addAnswerUsage,
      onToken: (token) => sendEvent({ type: 'token', delta: token, conversationId: activeConversationId }),
    });
    const now = Date.now();
    const seconds = Math.max(1, Math.round((now - lastSimplifiedAt) / 1000));
    const actions = toolCalls.length - reportedActionCount;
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
        errorAssistantMessageId = await conversations.saveMessage(activeConversationId, 'assistant', errorMessage, null);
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
        usage: answerUsage,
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
      return res.end();
    }
    return res.status(statusCode).json({
      error: errorMessage,
      conversationId: activeConversationId || null,
      assistantMessageId: errorAssistantMessageId,
      activity: errorActivity,
    });
  }
}

// The enhancement pass runs three separate jobs on the reply the user is
// already looking at: the follow-up suggestions, the ==highlight== pass and
// (for a brand-new chat) the chat title. It streams rather than answering
// with one JSON blob so the browser can follow the jobs as they come and go -
// the header pill lists what the assistant is working on, and it can only
// show a job leaving again if it is told when that job finishes.
async function enhanceReply(req, res, next) {
  const { conversationId, assistantMessageId, message, generateTitle: shouldGenerateTitle } = req.body || {};
  if (!conversationId || !assistantMessageId || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'conversationId, assistantMessageId, and message are required.' });
  }

  function sendEvent(event) {
    if (res.writableEnded) return;
    res.write(JSON.stringify(event) + '\n');
    if (typeof res.flush === 'function') res.flush();
  }

  function recordEnhancementUsage(usage) {
    return usageService.addUsage(req.user.id, 'cloud', usage.inputTokens, usage.outputTokens)
      .catch((error) => console.error('Failed to save Cloud token usage:', error.message));
  }

  try {
    const context = await conversations.getAssistantMessageContext(req.user.id, conversationId, assistantMessageId);
    if (!context) return res.status(404).json({ error: 'Assistant message not found.' });
    const replyText = context.content;
    // A title the user typed wins over a generated one, even if the rename
    // landed while this turn was still streaming. Checking before the call
    // also skips a model round trip that would only be thrown away.
    const titleSource = await conversations.getTitleSource(conversationId);
    const canGenerateTitle = titleSource !== 'user';

    // The job list is settled before anything runs, so each job can announce
    // itself the moment it starts instead of after it finishes.
    const jobs = [
      { kind: 'suggestions', run: () => generateSuggestions(message.trim(), replyText, context.previousMessages, recordEnhancementUsage) },
      { kind: 'highlight', run: () => highlightReply(replyText, recordEnhancementUsage) },
    ];
    if (canGenerateTitle && shouldGenerateTitle) {
      jobs.push({ kind: 'title', run: () => generateTitle(message.trim(), replyText, recordEnhancementUsage) });
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    // The jobs run side by side, and each one says when it is done rather
    // than the whole batch announcing itself at the end - so the browser
    // can take a finished job's spinner out of the pill's menu the moment
    // that job is actually through, even while the others are still going.
    //
    // Each job also writes its own activity row before it reports completion:
    // the row carries the tokens that call cost, the title/highlight/prompts
    // it chose, its timestamps and any failure or rejection reason. The same
    // record travels on op_done, so the live menu and the reloaded chat show
    // the identical entry.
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
          value: job.kind === 'suggestions' ? [] : null,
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
        if (job.kind === 'highlight' && result.value) {
          await conversations.updateAssistantMessage(conversationId, assistantMessageId, result.value);
        }
        if (job.kind === 'title' && result.value) {
          const savedTitle = await conversations.updateTitle(conversationId, result.value);
          result.value = savedTitle;
          result.details = { ...(result.details || {}), title: savedTitle };
        }
      } catch (saveError) {
        console.error(`[${job.kind}] could not be saved:`, saveError.message);
        result.value = job.kind === 'suggestions' ? [] : null;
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

    const suggestions = (results.find((entry) => entry.kind === 'suggestions') || {}).value || [];
    const highlighted = (results.find((entry) => entry.kind === 'highlight') || {}).value || null;
    const title = (results.find((entry) => entry.kind === 'title') || {}).value || null;

    sendEvent({
      type: 'enhance_done',
      suggestions: suggestions.length ? suggestions : undefined,
      highlighted: highlighted || undefined,
      title: title || undefined,
    });
    return res.end();
  } catch (error) {
    if (res.headersSent) {
      sendEvent({ type: 'error', error: 'The reply could not be enhanced.' });
      return res.end();
    }
    next(error);
  }
}

// The browser counts the operations it runs for a chat (the answer, the
// title, the highlight, the suggestions) and stores the running total here,
// so every chat keeps its own count and the pill can restore it on load.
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
    const { rows, total } = await conversations.listConversations(req.user.id, { limit, offset });
    res.json({
      conversations: rows.map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at, operations: Number(row.operations) || 0 })),
      total,
      hasMore: limit ? offset + rows.length < total : false,
    });
  } catch (error) {
    next(error);
  }
}

async function getUsage(req, res, next) {
  try {
    const result = await usageService.getUsage(req.user.id);
    res.json(result);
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
    // decisions (and their token counts) the header menu showed live.
    conversation.activity = await activityService.listActivity(req.user.id, conversation.id);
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
  enhanceReply,
  updateOperations,
  getUsage,
  listConversations,
  getConversation,
  deleteConversation,
  deleteAllConversations,
  updateConversationTitle,
  trimHistoryToBudget,
  MAX_CONTEXT_TOKENS,
};
