const CHAT_DEFAULT_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';
const CHAT_DEFAULT_MODEL_ID = 'deepseek-v4.1-flash';
const OPENROUTER_DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_DEFAULT_MODEL_ID = 'openrouter/auto';

// Every selectable model provider lives here. The job defaults are still
// OpenCode Go, so installs that never touch Settings keep their old config.
const PROVIDERS = Object.freeze({
  opencode: Object.freeze({
    id: 'opencode',
    label: 'OpenCode Go',
    apiKeyName: 'OPENCODE_API_KEY',
    baseUrlName: 'OPENCODE_BASE_URL',
    modelName: 'OPENCODE_MODEL',
    defaultBaseUrl: CHAT_DEFAULT_BASE_URL,
    defaultModelId: CHAT_DEFAULT_MODEL_ID,
  }),
  openrouter: Object.freeze({
    id: 'openrouter',
    label: 'OpenRouter',
    apiKeyName: 'OPENROUTER_API_KEY',
    baseUrlName: 'OPENROUTER_BASE_URL',
    modelName: 'OPENROUTER_MODEL',
    defaultBaseUrl: OPENROUTER_DEFAULT_BASE_URL,
    defaultModelId: OPENROUTER_DEFAULT_MODEL_ID,
  }),
});
const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS));

// Chat answers and chat titles both run on the OpenCode Go plan by default.
// The title call is just a small, separate completion against the same
// provider unless the user picked another one in Settings.
const CHAT_TIMEOUT_MS = 120000;

// OpenCode Go asks clients to identify themselves and to send a stable
// session id per conversation so routing and prompt caching can work.
const CHAT_USER_AGENT = 'initium-chat/1.0';

function deriveModelsUrl(baseUrl) {
  const trimmed = String(baseUrl || '').replace(/\/+$/, '');
  // OpenCode serves models one level up from its OpenAI-compatible paths:
  //   /inference/go/openai/v1 -> /inference/go/v1/models
  //   /inference/openai/v1    -> /inference/v1/models
  if (/\/inference\/(?:go\/)?openai\/v1$/.test(trimmed)) {
    return trimmed.replace(/\/openai\/v1$/, '/v1/models');
  }
  return `${trimmed}/models`;
}

function resolveConfig(provider, modelOverride) {
  const apiKey = (process.env[provider.apiKeyName] || '').trim();
  const baseUrl = (process.env[provider.baseUrlName] || '').trim() || provider.defaultBaseUrl;
  const modelId = String(modelOverride == null ? '' : modelOverride).trim()
    || (process.env[provider.modelName] || '').trim()
    || provider.defaultModelId;

  let reason = null;
  if (!apiKey) {
    reason = `${provider.apiKeyName} is not set.`;
  } else {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        reason = `${provider.baseUrlName} must be an http(s) URL.`;
      }
    } catch {
      reason = `${provider.baseUrlName} is not a valid URL (it must start with http:// or https://).`;
    }
  }

  return {
    apiKey,
    baseUrl,
    modelId,
    modelsUrl: deriveModelsUrl(baseUrl),
    reason,
    configured: reason === null,
    provider: provider.id,
  };
}

function getProvider(providerId) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, providerId) ? PROVIDERS[providerId] : null;
}

// Resolves one provider plus an optional per-user model override into the
// exact values a completion needs. Unknown provider ids are a caller mistake,
// so they fail with a 400-friendly error instead of silently using OpenCode.
function resolveProviderConfig(providerId = 'opencode', modelOverride = '') {
  const id = typeof providerId === 'string' && providerId.trim() ? providerId.trim() : 'opencode';
  const provider = getProvider(id);
  if (!provider) {
    const error = new Error(`Unknown model provider: ${id}.`);
    error.status = 400;
    error.code = 'UNKNOWN_PROVIDER';
    throw error;
  }
  return resolveConfig(provider, modelOverride);
}

function resolveChatModelConfig(modelOverride) {
  return resolveProviderConfig('opencode', modelOverride);
}

// Public provider metadata for Settings. Deliberately never returns API keys
// or base URLs: the browser only needs to know what it may select and whether
// the server can currently use it.
function listProviders() {
  return PROVIDER_IDS.map((id) => {
    const provider = PROVIDERS[id];
    const config = resolveProviderConfig(id);
    return {
      id,
      label: provider.label,
      configured: config.configured,
      defaultModel: provider.defaultModelId,
    };
  });
}

// Availability is config-level only: presence and shape of the values. It
// deliberately makes no network calls, so "available" means "will be tried",
// not "verified healthy" — runtime failures surface as per-request errors.
function getCloudModelStatus() {
  const { reason } = resolveChatModelConfig();
  return { available: reason === null, reason };
}

function estimateTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value == null ? '' : value);
  return text ? Math.max(1, Math.ceil(text.length / 4)) : 0;
}

// Some models write their tool calls into the reply text as DSML markup
// (<｜DSML｜ invoke ...>) instead of sending structured tool_calls. Those calls
// would otherwise never run, so the markup is turned back into tool calls.
const DSML_START = /<[｜|]DSML[｜|]/;
// Closing tags are optional: models often drop them, and the next tag or the
// end of the text then ends the block.
const DSML_INVOKE = /<[｜|]DSML[｜|]\s*invoke\s+name="([^"]+)"\s*>([\s\S]*?)(?=<\/?[｜|]DSML[｜|]\s*(?:invoke|calls)\b|$)/g;
const DSML_PARAMETER = /<[｜|]DSML[｜|]\s*parameter\s+name="([^"]+)"([^>]*)>([\s\S]*?)(?=<\/?[｜|]DSML[｜|]|$)/g;

function parseDsmlToolCalls(text) {
  const calls = [];
  for (const invoke of text.matchAll(DSML_INVOKE)) {
    const args = {};
    for (const parameter of invoke[2].matchAll(DSML_PARAMETER)) {
      const isString = !/string="false"/.test(parameter[2]);
      const raw = parameter[3].trim();
      let value = raw;
      if (!isString) {
        try { value = JSON.parse(raw); } catch { value = raw; }
      }
      args[parameter[1]] = value;
    }
    calls.push({ name: invoke[1], args });
  }
  return calls;
}

function stripDsml(text) {
  const match = DSML_START.exec(text);
  return (match ? text.slice(0, match.index) : text).trimEnd();
}

const RATE_LIMIT_RETRY_DELAYS_MS = [1500, 4000];
const TRANSIENT_RETRY_DELAYS_MS = [1000, 3000];
const TRANSIENT_STATUSES = new Set([500, 502, 503, 504]);

// Decides whether a failed attempt is worth repeating and how long to wait.
// Timeouts are not retried: each attempt can take two minutes.
function retryDelayFor(error, attempt) {
  if (error.code === 'TIMEOUT' || error.code === 'MODEL_UNAVAILABLE') return null;
  if (error.upstreamStatus === 429) return RATE_LIMIT_RETRY_DELAYS_MS[attempt] ?? null;
  if (error.code === 'EMPTY_RESPONSE' || TRANSIENT_STATUSES.has(error.upstreamStatus)) {
    return TRANSIENT_RETRY_DELAYS_MS[attempt] ?? null;
  }
  return null;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function unavailableError(reason, config) {
  const unavailable = new Error(`Cloud model unavailable: ${reason}`);
  unavailable.code = 'MODEL_UNAVAILABLE';
  unavailable.reason = reason;
  if (config) {
    unavailable.provider = config.provider;
    unavailable.modelId = config.modelId;
  }
  return unavailable;
}

async function runCompletion(config, { messages, tools, maxTokens, onToken, onUsage, timeoutMs, headers }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
        ...headers,
      },
      body: JSON.stringify({
        model: config.modelId,
        messages,
        tools,
        max_tokens: maxTokens,
        stream: true,
        // Ask for the usage chunk at the end of the stream. Without this,
        // OpenAI-compatible providers omit token counts in streaming mode
        // and the app can only guess how full the context window is.
        stream_options: { include_usage: true },
      }),
      signal: controller.signal,
    });
  } catch (fetchError) {
    if (fetchError.name === 'AbortError') {
      const timeoutError = new Error('Model request timed out.');
      timeoutError.upstreamStatus = 503;
      timeoutError.code = 'TIMEOUT';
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
  let reportedUsage = null;
  const toolCalls = [];
  let dsmlSeen = false;

  // Providers normally send an index per tool call. When it is missing, a new
  // id starts a new call; otherwise the fragment continues the latest call.
  // Without this, two calls with no index get concatenated into broken JSON.
  function toolCallIndex(toolCall) {
    if (Number.isInteger(toolCall.index)) return toolCall.index;
    if (toolCall.id) {
      const existing = toolCalls.findIndex((call) => call && call.id === toolCall.id);
      return existing === -1 ? toolCalls.length : existing;
    }
    return Math.max(0, toolCalls.length - 1);
  }

  function processLine(line) {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      // One malformed chunk should not cost the whole reply; the rest of the
      // stream still carries the answer or the tool calls.
      return;
    }

    if (chunk.usage && typeof chunk.usage === 'object') {
      const inputTokens = Number(chunk.usage.prompt_tokens);
      const outputTokens = Number(chunk.usage.completion_tokens);
      // Ignore an all-zero usage object: some gateways send one as a
      // placeholder. Treating it as real would flatten the context meter to
      // zero, so fall back to the estimate unless the provider reported
      // something a completion actually consumed.
      const reportedSomething = (Number.isFinite(inputTokens) && inputTokens > 0)
        || (Number.isFinite(outputTokens) && outputTokens > 0);
      if (reportedSomething) {
        // Reasoning tokens are billed as output but are not sent back in the
        // assistant message, so they are not part of the next prompt's
        // context. Keep them separately so the meter can exclude them.
        const reasoning = Number(chunk.usage.completion_tokens_details
          && chunk.usage.completion_tokens_details.reasoning_tokens);
        reportedUsage = {
          inputTokens: Number.isFinite(inputTokens) ? inputTokens : 0,
          outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
          reasoningTokens: Number.isFinite(reasoning) ? Math.max(0, reasoning) : 0,
          estimated: false,
        };
      }
    }

    const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
    if (!delta) return;

    if (delta.content) {
      content += delta.content;
      if (!dsmlSeen && DSML_START.test(content)) dsmlSeen = true;
      if (onToken && !dsmlSeen) onToken(delta.content, content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const toolCall of delta.tool_calls) {
        const index = toolCallIndex(toolCall);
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

  // Calls written as DSML text are real intent even when the model also sent
  // structured calls. They run as tool steps, and the markup never reaches
  // the reply text.
  if (dsmlSeen) {
    for (const recovered of parseDsmlToolCalls(content)) {
      const argumentsText = JSON.stringify(recovered.args);
      const duplicate = toolCalls.some((call) => call && call.function.name === recovered.name
        && call.function.arguments === argumentsText);
      if (duplicate) continue;
      toolCalls.push({
        id: `text-call-${toolCalls.length}`,
        type: 'function',
        function: { name: recovered.name, arguments: argumentsText },
      });
    }
    content = stripDsml(content);
  }

  if (!content && !toolCalls.length) {
    const empty = new Error('Model response had no message in choices.');
    empty.code = 'EMPTY_RESPONSE';
    throw empty;
  }
  const compacted = toolCalls.filter(Boolean);
  toolCalls.length = 0;
  toolCalls.push(...compacted);
  toolCalls.forEach((toolCall, position) => {
    if (!toolCall.id) toolCall.id = `call_${position}_${Date.now()}`;
  });
  if (onUsage) {
    await onUsage(reportedUsage || {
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

async function createChatCompletion(options = {}) {
  // `provider` and `model` belong to the caller's selection, not to the
  // OpenAI-compatible request body, so strip them before passing the rest on.
  const { provider, model, ...completionOptions } = options;
  const config = resolveProviderConfig(provider || 'opencode', model);
  if (config.reason) throw unavailableError(config.reason, config);

  for (let attempt = 0; ; attempt++) {
    try {
      return await runCompletion(config, {
        ...completionOptions,
        timeoutMs: CHAT_TIMEOUT_MS,
        headers: {
          'User-Agent': CHAT_USER_AGENT,
          ...(config.provider === 'opencode' && completionOptions.sessionId
            ? { 'x-opencode-session': completionOptions.sessionId }
            : {}),
        },
      });
    } catch (error) {
      const delay = retryDelayFor(error, attempt);
      if (delay === null) throw error;
      await wait(delay);
    }
  }
}

module.exports = {
  PROVIDER_IDS,
  createChatCompletion,
  getCloudModelStatus,
  getProvider,
  listProviders,
  resolveChatModelConfig,
  resolveProviderConfig,
  deriveModelsUrl,
  parseDsmlToolCalls,
  stripDsml,
};
