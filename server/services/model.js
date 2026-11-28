const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';
const DEFAULT_MODEL_ID = 'meta-llama/llama-3.3-70b-instruct:free';

const REQUEST_TIMEOUT_MS = 30000;

// The cloud model is an optional integration: Initium Local (in-browser
// WebLLM), authentication and everything else in the app run without it, so a
// missing or invalid OPENROUTER_* value must NOT stop the server from
// starting. Configuration is therefore validated lazily, per use, instead of
// throwing at module load, and the current state is reported through
// getCloudModelStatus() for the startup log and /api/health.
//
// Secrets are never part of logs or statuses: a missing key is reported by
// variable name only, never by value; the base URL is described but never
// echoed (it could contain credentials someone pasted in by mistake).
function resolveCloudModelConfig() {
  const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const baseUrl = (process.env.OPENROUTER_BASE_URL || '').trim() || DEFAULT_BASE_URL;
  const modelId = (process.env.OPENROUTER_MODEL || '').trim() || DEFAULT_MODEL_ID;

  let reason = null;
  if (!apiKey) {
    reason = 'OPENROUTER_API_KEY is not set.';
  } else {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        reason = 'OPENROUTER_BASE_URL must be an http(s) URL.';
      }
    } catch {
      reason = 'OPENROUTER_BASE_URL is not a valid URL (it must start with http:// or https://).';
    }
  }

  return { apiKey, baseUrl, modelId, reason };
}

// Availability is config-level only: presence and shape of the values. It
// deliberately makes no network calls, so "available" means "will be tried",
// not "verified healthy" — runtime failures surface as per-request errors.
function getCloudModelStatus() {
  const { reason } = resolveCloudModelConfig();
  return { available: reason === null, reason };
}

function estimateTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value == null ? '' : value);
  return text ? Math.max(1, Math.ceil(text.length / 4)) : 0;
}

async function createChatCompletion({ messages, tools, maxTokens, onToken, onUsage }) {
  const { apiKey, baseUrl, modelId, reason } = resolveCloudModelConfig();

  if (reason) {
    // A caller misconfigured integration, not a failed chat: the controller
    // maps this marker to a clear 503 instead of a generic 500, and the
    // enhance jobs already discard such errors individually.
    const unavailable = new Error(`Cloud model unavailable: ${reason}`);
    unavailable.code = 'MODEL_UNAVAILABLE';
    unavailable.reason = reason;
    throw unavailable;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        messages,
        tools,
        max_tokens: maxTokens,
        stream: true,
      }),
      signal: controller.signal,
    });
  } catch (fetchError) {
    if (fetchError.name === 'AbortError') {
      const timeoutError = new Error('Model request timed out.');
      timeoutError.upstreamStatus = 503;
      throw timeoutError;
    }
    // A DNS failure or refused connection (provider down, wrong host) is the
    // same practical situation as an upstream 503 — tag it so requests fail
    // as "assistant temporarily unavailable" rather than a generic 500.
    const unreachable = new Error(`Model provider unreachable: ${(fetchError.cause && fetchError.cause.message) || fetchError.message}`);
    unreachable.upstreamStatus = 503;
    throw unreachable;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '');
    const error = new Error(`Model request failed (${response.status}): ${errorBody.slice(0, 500)}`);
    error.upstreamStatus = response.status;
    throw error;
  }

  const reader = response.body && response.body.getReader();
  if (!reader) throw new Error('Model response did not provide a stream.');

  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  const toolCalls = [];

  function processLine(line) {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch (error) {
      throw new Error('Model stream contained invalid JSON.');
    }

    const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
    if (!delta) return;

    if (delta.content) {
      content += delta.content;
      if (onToken) onToken(delta.content, content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const toolCall of delta.tool_calls) {
        const index = toolCall.index || 0;
        if (!toolCalls[index]) {
          toolCalls[index] = {
            id: toolCall.id || '',
            type: toolCall.type || 'function',
            function: { name: '', arguments: '' },
          };
        }
        const current = toolCalls[index];
        if (toolCall.id) current.id = toolCall.id;
        if (toolCall.function && toolCall.function.name) current.function.name += toolCall.function.name;
        if (toolCall.function && toolCall.function.arguments) current.function.arguments += toolCall.function.arguments;
      }
    }
  }

  while (true) {
    const part = await reader.read();
    buffer += decoder.decode(part.value || new Uint8Array(), { stream: !part.done });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) processLine(line.trimEnd());
    if (part.done) break;
  }
  if (buffer.trim()) processLine(buffer.trimEnd());

  if (!content && !toolCalls.length) {
    throw new Error('Model response had no message in choices.');
  }
  if (onUsage) {
    await onUsage({
      inputTokens: estimateTokens({ messages, tools }),
      outputTokens: estimateTokens({ content, toolCalls }),
      estimated: true,
    });
  }
  return {
    role: 'assistant',
    content: content || null,
    tool_calls: toolCalls.length ? toolCalls : undefined,
  };
}

module.exports = { createChatCompletion, getCloudModelStatus, resolveCloudModelConfig };
