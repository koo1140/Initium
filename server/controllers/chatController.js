const { createChatCompletion } = require('../services/model');
const { TOOL_DEFINITIONS, runTool, isTerminalTool } = require('../services/tools');
const conversations = require('../services/conversationService');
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

async function generateTitle(userMessage, assistantReply, onUsage) {
  try {
    const reply = await createChatCompletion({
      messages: [
        { role: 'system', content: TITLE_SYSTEM_PROMPT },
        { role: 'user', content: `User: ${userMessage}\nAssistant: ${assistantReply}` },
      ],
      onUsage,
      // Some models (e.g. ling-3.0-flash-fin-free) emit an internal
      // "reasoning" pass before the final content — a small token budget
      // gets exhausted there and content ends up empty. 200 gives enough
      // headroom for that plus a short title.
      maxTokens: 200,
    });
    return reply.content ? reply.content.trim() : null;
  } catch (error) {
    console.error('Title generation failed:', error.message);
    return null;
  }
}

async function highlightReply(replyText, onUsage) {
  try {
    if (!replyText || replyText.length < 40) return null;
    const reply = await createChatCompletion({
      messages: [
        { role: 'system', content: HIGHLIGHT_SYSTEM_PROMPT },
        { role: 'user', content: replyText },
      ],
      onUsage,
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
    if (!reply.content) { console.log('[highlight] rejected: empty content from model'); return null; }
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
    if (sequenceMatch < 0.95) { console.log('[highlight] rejected: sequenceMatch', sequenceMatch.toFixed(3)); return null; }
    if (lengthRatio > 1.1 || lengthRatio < 0.95) { console.log('[highlight] rejected: lengthRatio', lengthRatio.toFixed(3)); return null; }
    if (stripped === highlighted) { console.log('[highlight] rejected: no markers added'); return null; }
    console.log('[highlight] accepted');
    return highlighted;
  } catch (error) {
    console.error('Highlight pass failed:', error.message);
    return null;
  }
}

async function generateSuggestions(userMessage, assistantReply, previousMessages, onUsage) {
  try {
    const context = (previousMessages || []).slice(-8).map((message) =>
      `${message.role === 'assistant' ? 'Assistant' : 'User'}: ${message.content}`
    ).join('\n');
    const reply = await createChatCompletion({
      messages: [
        { role: 'system', content: SUGGESTIONS_SYSTEM_PROMPT },
        { role: 'user', content: `${context ? `Recent conversation:\n${context}\n` : ''}Current exchange:\nUser: ${userMessage}\nAssistant: ${assistantReply}` },
      ],
      onUsage,
      // Same reasoning-budget concern as generateTitle above — this model's
      // reasoning-token usage varies per call, so leave extra headroom.
      maxTokens: 500,
    });
    if (!reply.content) return [];
    return reply.content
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
        if (line.length > MAX_SUGGESTION_CHARS) return false;
        if (line.split(/\s+/).length > MAX_SUGGESTION_WORDS) return false;
        if (/[\\{}$<>]/.test(line)) return false;
        const letters = line.replace(/[^a-zA-Z]/g, '').length;
        if (letters < 3 || letters / line.length <= 0.5) return false;
        return line.endsWith('?') || SUGGESTION_LEAD_WORDS.test(line);
      })
      .slice(0, MAX_SUGGESTIONS);
  } catch (error) {
    console.error('Suggestion generation failed:', error.message);
    return [];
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

  const { message, conversationId } = req.body || {};
  const validationError = validateMessage(message);
  if (validationError) return res.status(400).json({ error: validationError });

  const trimmedMessage = message.trim();
  let activeConversationId = conversationId;
  const generationTimes = [];
  const trace = [];
  let cloudInputTokens = 0;
  let cloudOutputTokens = 0;
  let usageSaved = false;
  const turnStartedAt = Date.now();

  function addCloudUsage(usage) {
    cloudInputTokens += Math.max(0, Number(usage && usage.inputTokens) || 0);
    cloudOutputTokens += Math.max(0, Number(usage && usage.outputTokens) || 0);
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
    await conversations.touchConversation(activeConversationId);
    await saveCloudUsage();

    sendEvent({
      type: 'reply',
      reply: replyText,
      toolCalls,
      generationTimes,
      conversationId: activeConversationId,
      assistantMessageId,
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

    await conversations.saveMessage(activeConversationId, 'assistant', replyText, toolCalls, generationTimes, trace);
    await conversations.touchConversation(activeConversationId);
    await saveCloudUsage();

    sendEvent({
      type: 'question',
      questions,
      toolCalls,
      conversationId: activeConversationId,
    });
    sendEvent({ type: 'done', conversationId: activeConversationId });
    return res.end();
  }

  try {
    if (activeConversationId) {
      const owns = await conversations.ownsConversation(req.user.id, activeConversationId);
      if (!owns) return res.status(404).json({ error: 'Conversation not found.' });
    } else {
      activeConversationId = await conversations.createConversation(req.user.id, trimmedMessage);
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const history = await conversations.getConversationHistory(activeConversationId);
    await conversations.saveMessage(activeConversationId, 'user', trimmedMessage, null);
    // The conversation is "used" from the moment the message is sent, not
    // when the answer comes back: the history is ordered by this stamp, and
    // the chat you just wrote in has to be the one on top of the list.
    await conversations.touchConversation(activeConversationId);

    const modelMessages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history,
      { role: 'user', content: trimmedMessage },
    ];

    const toolCalls = [];
    const seenCalls = new Set();
    let forceFinalAnswer = false;
    let lastSimplifiedAt = turnStartedAt;
    let reportedActionCount = 0;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      sendEvent({ type: 'thinking', phase: round + 1, label: 'Simplifying' });
      const reply = await createChatCompletion({
        messages: modelMessages,
        tools: forceFinalAnswer ? undefined : TOOL_DEFINITIONS,
        onUsage: addCloudUsage,
        onToken: (token, content) => sendEvent({ type: 'token', token, content, conversationId: activeConversationId }),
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
        const args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        const callKey = call.function.name + ':' + JSON.stringify(args);
        if (seenCalls.has(callKey)) sawRepeat = true;
        seenCalls.add(callKey);

        sendEvent({ type: 'tool_start', index, name: call.function.name, args, round: round + 1 });
        const toolStartedAt = Date.now();
        const result = await runTool(call.function.name, args);
        const toolCall = {
          name: call.function.name,
          args,
          result,
          durationMs: Date.now() - toolStartedAt,
        };
        toolCalls.push(toolCall);
        trace.push({ type: 'tool', call: toolCall });
        sendEvent({ type: 'tool_done', index, round: round + 1, ...toolCall });

        if (isTerminalTool(call.function.name)) {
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
      onUsage: addCloudUsage,
      onToken: (token, content) => sendEvent({ type: 'token', token, content, conversationId: activeConversationId }),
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
    // mask the original error.
    if (activeConversationId) {
      try {
        await conversations.saveMessage(activeConversationId, 'assistant', errorMessage, null);
        await conversations.touchConversation(activeConversationId);
      } catch (saveError) {
        console.error('Failed to save error reply:', saveError);
      }
    }

    if (res.headersSent) {
      sendEvent({ type: 'error', error: errorMessage, conversationId: activeConversationId || null });
      return res.end();
    }
    return res.status(statusCode).json({ error: errorMessage, conversationId: activeConversationId || null });
  }
}

// Initium Local support: the actual reply is generated client-side by
// WebLLM (in-browser inference), but persistence — conversations, messages,
// sidebar history, titles, suggestions — stays entirely server-side and
// identical to Cloud mode, per the user's explicit requirement ("everything
// remains the same, just the model changes"). These two endpoints split
// sendMessage's responsibilities so the client can drive inference itself
// while still reusing every bit of existing save/best-effort logic.

async function startLocalMessage(req, res, next) {
  const { message, conversationId } = req.body || {};
  const validationError = validateMessage(message);
  if (validationError) return res.status(400).json({ error: validationError });

  const trimmedMessage = message.trim();
  let activeConversationId = conversationId;
  const isNewConversation = !conversationId;

  try {
    if (activeConversationId) {
      const owns = await conversations.ownsConversation(req.user.id, activeConversationId);
      if (!owns) return res.status(404).json({ error: 'Conversation not found.' });
    } else {
      activeConversationId = await conversations.createConversation(req.user.id, trimmedMessage);
    }

    const history = await conversations.getConversationHistory(activeConversationId);
    await conversations.saveMessage(activeConversationId, 'user', trimmedMessage, null);
    // The conversation is "used" from the moment the message is sent, not
    // when the answer comes back: the history is ordered by this stamp, and
    // the chat you just wrote in has to be the one on top of the list.
    await conversations.touchConversation(activeConversationId);

    res.json({
      conversationId: activeConversationId,
      isNewConversation,
      history,
      systemPrompt: SYSTEM_PROMPT,
    });
  } catch (error) {
    next(error);
  }
}

async function finishLocalMessage(req, res, next) {
  const { conversationId, message, reply, toolCalls, generationTimes, trace, isNewConversation, clientTitle } = req.body || {};
  if (!conversationId || typeof reply !== 'string' || !reply.trim()) {
    return res.status(400).json({ error: 'conversationId and reply are required.' });
  }

  try {
    const owns = await conversations.ownsConversation(req.user.id, conversationId);
    if (!owns) return res.status(404).json({ error: 'Conversation not found.' });

    const replyText = reply.trim();
    const cleanToolCalls = Array.isArray(toolCalls) && toolCalls.length ? toolCalls : null;
    const cleanTrace = Array.isArray(trace) ? trace.map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      if (entry.type === 'tool' && Number.isInteger(entry.callIndex) && cleanToolCalls && cleanToolCalls[entry.callIndex]) {
        return { type: 'tool', call: cleanToolCalls[entry.callIndex] };
      }
      if (entry.type === 'simplified') {
        return {
          type: 'simplified',
          seconds: Math.max(1, Math.round(Number(entry.seconds) || 1)),
          actions: Math.max(0, Math.round(Number(entry.actions) || 0)),
        };
      }
      return null;
    }).filter(Boolean) : [];
    const assistantMessageId = await conversations.saveMessage(conversationId, 'assistant', replyText, cleanToolCalls, Array.isArray(generationTimes) ? generationTimes : null, cleanTrace.length ? cleanTrace : null);
    await conversations.touchConversation(conversationId);

    const trimmedMessage = typeof message === 'string' ? message.trim() : '';
    try {
      await usageService.addUsage(
        req.user.id,
        'local',
        usageService.estimateTokens(trimmedMessage),
        usageService.estimateTokens(replyText),
      );
    } catch (usageError) {
      console.error('Failed to save Local token usage:', usageError.message);
    }

    // Local-mode titles are generated client-side by the same WebLLM model
    // the user is chatting with (chat.html sends it as clientTitle) since
    // the server has no local model to call — generateTitle here would hit
    // the Cloud backend for a Local-mode conversation, which is wrong even
    // when that backend is healthy.
    let title;
    if (isNewConversation && typeof clientTitle === 'string' && clientTitle.trim()) {
      title = await conversations.updateTitle(conversationId, clientTitle, 'auto');
    }

    res.json({
      conversationId,
      title: title || undefined,
      assistantMessageId,
    });
  } catch (error) {
    next(error);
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

    jobs.forEach((job) => sendEvent({ type: 'op_start', kind: job.kind }));

    // The jobs run side by side, and each one says when it is done rather
    // than the whole batch announcing itself at the end - so the browser
    // can take a finished job's spinner out of the pill's menu the moment
    // that job is actually through, even while the others are still going.
    const results = await Promise.all(jobs.map((job) =>
      job.run()
        .then((value) => {
          sendEvent({ type: 'op_done', kind: job.kind });
          return { kind: job.kind, value };
        })
        .catch((error) => {
          console.error(`[${job.kind}] failed:`, error.message);
          sendEvent({ type: 'op_done', kind: job.kind });
          return { kind: job.kind, value: null };
        })
    ));

    const suggestions = (results.find((entry) => entry.kind === 'suggestions') || {}).value || [];
    const highlighted = (results.find((entry) => entry.kind === 'highlight') || {}).value || null;
    const title = (results.find((entry) => entry.kind === 'title') || {}).value || null;

    if (highlighted) await conversations.updateAssistantMessage(conversationId, assistantMessageId, highlighted);
    const savedTitle = title ? await conversations.updateTitle(conversationId, title) : null;

    sendEvent({
      type: 'enhance_done',
      suggestions: suggestions.length ? suggestions : undefined,
      highlighted: highlighted || undefined,
      title: savedTitle || undefined,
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
    const rows = await conversations.listConversations(req.user.id);
    res.json({
      conversations: rows.map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at, operations: Number(row.operations) || 0 })),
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
    const conversation = await conversations.getConversation(req.user.id, req.params.id);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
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

module.exports = { sendMessage, startLocalMessage, finishLocalMessage, enhanceReply, updateOperations, getUsage, listConversations, getConversation, deleteConversation, deleteAllConversations, updateConversationTitle };
