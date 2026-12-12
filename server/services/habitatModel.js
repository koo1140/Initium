const {
  callOpenCodeResponses,
  createChatCompletion,
  getProvider,
  resolveChatModelConfig,
  resolveProviderConfig,
} = require('./model');

// Habitat agents run on a separate transport from chat. The default agent
// model (muse-ember-1.1-free) is served by OpenCode's Responses API at
// https://opencode.ai/inference/openai/v1/responses, while chat uses the Go
// Chat Completions endpoint. Credentials are read only here, on the server,
// and are never returned to a client or written into habitat history.

const RESPONSES_PROVIDER_ID = 'opencode-responses';
const RESPONSES_DEFAULT_BASE_URL = 'https://opencode.ai/inference/openai/v1';
const RESPONSES_DEFAULT_MODEL = 'muse-ember-1.1-free';
function modelTimeoutMs() {
  return Math.max(5000, Number(process.env.HABITAT_MODEL_TIMEOUT_MS) || 60000);
}
const MAX_MODEL_LENGTH = 180;

function responsesBaseUrl() {
  const configured = (process.env.HABITAT_RESPONSES_BASE_URL || '').trim().replace(/\/+$/, '');
  return configured || RESPONSES_DEFAULT_BASE_URL;
}

function responsesUrl() {
  // OPENCODE_RESPONSES_URL is the full-endpoint override (used by the
  // habitat runtime contract); HABITAT_RESPONSES_BASE_URL stays as the
  // base-URL override. Both fall back to the documented default endpoint.
  const full = (process.env.OPENCODE_RESPONSES_URL || '').trim().replace(/\/+$/, '');
  if (full) return full.endsWith('/responses') ? full : `${full}/responses`;
  const base = responsesBaseUrl();
  return base.endsWith('/responses') ? base : `${base}/responses`;
}

function responsesApiKey() {
  return (process.env.OPENCODE_RESPONSES_API_KEY
    || process.env.HABITAT_RESPONSES_API_KEY
    || process.env.OPENCODE_API_KEY || '').trim();
}

// The supported Responses models: the documented default plus any extra ids
// the operator lists in HABITAT_ALLOWED_MODELS (comma separated). A model id
// outside this set cannot be assigned to an agent.
function allowedResponsesModels() {
  const fromEnv = (process.env.HABITAT_ALLOWED_MODELS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 20);
  const models = [RESPONSES_DEFAULT_MODEL, ...fromEnv];
  // An explicit HABITAT_RESPONSES_MODEL replaces the default slot's label but
  // the documented default always stays supported. HABITAT_AGENT_MODEL is
  // accepted as an alias (runtime contract env name).
  const configuredDefault = (process.env.HABITAT_RESPONSES_MODEL
    || process.env.HABITAT_AGENT_MODEL || '').trim();
  if (configuredDefault && !models.includes(configuredDefault)) models.unshift(configuredDefault);
  return [...new Set(models)];
}

function defaultResponsesModel() {
  const configured = (process.env.HABITAT_RESPONSES_MODEL
    || process.env.HABITAT_AGENT_MODEL || '').trim();
  return configured || RESPONSES_DEFAULT_MODEL;
}

function isSupportedResponsesModel(model) {
  return allowedResponsesModels().includes(String(model || '').trim());
}

function resolveResponsesConfig(modelOverride) {
  const apiKey = responsesApiKey();
  const modelId = String(modelOverride == null ? '' : modelOverride).trim() || defaultResponsesModel();
  let reason = null;
  if (!apiKey) {
    reason = 'HABITAT_RESPONSES_API_KEY or OPENCODE_API_KEY is not set.';
  } else {
    try {
      const parsed = new URL(responsesBaseUrl());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        reason = 'HABITAT_RESPONSES_BASE_URL must be an http(s) URL.';
      }
    } catch {
      reason = 'HABITAT_RESPONSES_BASE_URL is not a valid URL.';
    }
  }
  return {
    provider: RESPONSES_PROVIDER_ID,
    transport: 'responses',
    apiKey,
    baseUrl: responsesBaseUrl(),
    url: responsesUrl(),
    modelId,
    reason,
    configured: reason === null,
  };
}

// Public metadata for the dashboard. Deliberately carries no keys or URLs:
// the browser only needs the choices it may assign to an agent.
function listHabitatModels() {
  const choices = [];
  const responsesConfigured = resolveResponsesConfig().configured;
  for (const model of allowedResponsesModels()) {
    choices.push({
      id: `responses:${model}`,
      transport: 'responses',
      provider: RESPONSES_PROVIDER_ID,
      model,
      label: model === RESPONSES_DEFAULT_MODEL ? 'Muse Ember 1.1 Free (Responses)' : `${model} (Responses)`,
      configured: responsesConfigured,
    });
  }
  for (const providerId of ['opencode', 'openrouter']) {
    let config = null;
    try { config = resolveProviderConfig(providerId); } catch { config = null; }
    if (!config) continue;
    const provider = getProvider(providerId);
    choices.push({
      id: `chat:${providerId}:${config.modelId}`,
      transport: 'chat',
      provider: providerId,
      model: config.modelId,
      label: `${provider ? provider.label : providerId} · ${config.modelId}`,
      configured: config.configured,
    });
  }
  return choices;
}

function defaultAgentModel() {
  return {
    transport: 'responses',
    provider: RESPONSES_PROVIDER_ID,
    model: defaultResponsesModel(),
  };
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

// Normalizes every accepted agent-model shape into the stored triple
// {transport, provider, model}. Accepts a choice id from listHabitatModels()
// ("responses:<model>" / "chat:<provider>:<model>"), an object
// {transport, provider, model}, or {modelChoice}/{modelId} aliases. Anything
// outside the supported choices is a 400, never a silent fallback.
function normalizeAgentModel(input) {
  let transport = '';
  let provider = '';
  let model = '';

  if (typeof input === 'string') {
    const text = input.trim();
    if (text.startsWith('responses:')) {
      transport = 'responses';
      provider = RESPONSES_PROVIDER_ID;
      model = text.slice('responses:'.length).trim();
    } else if (text.startsWith('chat:')) {
      const rest = text.slice('chat:'.length);
      const split = rest.indexOf(':');
      if (split <= 0) throw badRequest('Unknown habitat model choice.');
      transport = 'chat';
      provider = rest.slice(0, split).trim();
      model = rest.slice(split + 1).trim();
    } else if (text) {
      // A bare model id means the default Responses transport.
      transport = 'responses';
      provider = RESPONSES_PROVIDER_ID;
      model = text;
    }
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    transport = String(input.transport || '').trim();
    provider = String(input.provider || '').trim();
    model = String(input.model || input.modelId || input.model_id || '').trim();
    const choice = typeof input.modelChoice === 'string' ? input.modelChoice.trim() : '';
    if (!transport && !provider && !model && choice) return normalizeAgentModel(choice);
    if (!transport && provider === RESPONSES_PROVIDER_ID) transport = 'responses';
    if (!transport && (provider === 'opencode' || provider === 'openrouter')) transport = 'chat';
    if (!transport && model) {
      transport = 'responses';
      provider = RESPONSES_PROVIDER_ID;
    }
    if (transport === 'responses' && !provider) provider = RESPONSES_PROVIDER_ID;
  }

  if (transport === 'responses') {
    if (!model) model = defaultResponsesModel();
    if (model.length > MAX_MODEL_LENGTH) throw badRequest('The habitat model is too long.');
    if (!isSupportedResponsesModel(model)) {
      throw badRequest(`Unsupported habitat model: ${model}.`);
    }
    return { transport, provider: RESPONSES_PROVIDER_ID, model };
  }

  if (transport === 'chat') {
    if (!provider || !getProvider(provider)) {
      throw badRequest(`Unknown habitat model provider: ${provider || '(missing)'}.`);
    }
    if (!model) {
      try { model = resolveProviderConfig(provider).modelId; } catch { model = ''; }
    }
    if (!model || model.length > MAX_MODEL_LENGTH) {
      throw badRequest('The habitat model must be set.');
    }
    return { transport, provider, model };
  }

  throw badRequest('A supported habitat model is required.');
}

function modelChoiceId(modelConfig) {
  const normalized = normalizeAgentModel(modelConfig);
  return normalized.transport === 'responses'
    ? `responses:${normalized.model}`
    : `chat:${normalized.provider}:${normalized.model}`;
}

// ---- request/response translation ------------------------------------------

function convertToolsForResponses(tools) {
  if (!Array.isArray(tools) || !tools.length) return undefined;
  return tools.map((tool) => {
    const fn = tool && tool.function ? tool.function : tool;
    return {
      type: 'function',
      name: fn.name,
      description: fn.description || '',
      parameters: fn.parameters || { type: 'object', properties: {} },
    };
  });
}

function convertToolsForChat(tools) {
  if (!Array.isArray(tools) || !tools.length) return undefined;
  return tools.map((tool) => {
    if (tool && tool.type === 'function' && tool.function) return tool;
    const fn = tool && tool.function ? tool.function : tool;
    return {
      type: 'function',
      function: {
        name: fn.name,
        description: fn.description || '',
        parameters: fn.parameters || { type: 'object', properties: {} },
      },
    };
  });
}

// Internal conversation entries:
//   {role:'system'|'user', content}
//   {role:'assistant', content, toolCalls:[{id,name,args}]}
//   {role:'tool', toolCallId, content}
// Both transports are built from this one shape so a cycle can change model
// between rounds without losing its tool history.
function convertMessagesForResponses(messages) {
  const instructions = [];
  const input = [];
  for (const message of messages || []) {
    if (!message) continue;
    if (message.role === 'system' || message.role === 'developer') {
      instructions.push(String(message.content || ''));
      continue;
    }
    if (message.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: message.toolCallId || message.tool_call_id || '',
        output: typeof message.content === 'string' ? message.content : JSON.stringify(message.content == null ? '' : message.content),
      });
      continue;
    }
    if (message.role === 'assistant') {
      if (message.content) input.push({ role: 'assistant', content: String(message.content) });
      for (const call of message.toolCalls || message.tool_calls || []) {
        const fn = call.function || call;
        const args = call.args != null ? call.args : parseArguments(fn.arguments);
        input.push({
          type: 'function_call',
          call_id: call.id || call.call_id || '',
          name: fn.name || call.name || '',
          arguments: typeof args === 'string' ? args : JSON.stringify(args || {}),
        });
      }
      continue;
    }
    input.push({ role: message.role || 'user', content: String(message.content || '') });
  }
  return { instructions: instructions.join('\n\n'), input };
}

function convertMessagesForChat(messages) {
  const output = [];
  for (const message of messages || []) {
    if (!message) continue;
    if (message.role === 'tool') {
      output.push({
        role: 'tool',
        tool_call_id: message.toolCallId || message.tool_call_id || '',
        content: typeof message.content === 'string' ? message.content : JSON.stringify(message.content == null ? '' : message.content),
      });
      continue;
    }
    if (message.role === 'assistant') {
      const calls = (message.toolCalls || message.tool_calls || []).map((call) => {
        const fn = call.function || call;
        const args = call.args != null ? call.args : parseArguments(fn.arguments);
        return {
          id: call.id || call.call_id || `call_${output.length}`,
          type: 'function',
          function: {
            name: fn.name || call.name || '',
            arguments: typeof args === 'string' ? args : JSON.stringify(args || {}),
          },
        };
      });
      output.push({
        role: 'assistant',
        content: message.content || null,
        ...(calls.length ? { tool_calls: calls } : {}),
      });
      continue;
    }
    output.push({ role: message.role || 'user', content: message.content == null ? '' : String(message.content) });
  }
  return output;
}

function parseArguments(raw) {
  if (raw == null) return {};
  if (typeof raw === 'object') return raw;
  const text = String(raw).trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseArgumentsWithError(raw) {
  if (raw == null || (typeof raw === 'object')) return { args: raw || {}, argsError: null };
  const text = String(raw).trim();
  if (!text) return { args: {}, argsError: null };
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { args: parsed, argsError: null };
    return { args: {}, argsError: 'Tool arguments were not a JSON object.' };
  } catch {
    return { args: {}, argsError: 'Tool arguments were not valid JSON.' };
  }
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const inputRaw = usage.inputTokens != null
    ? usage.inputTokens
    : (usage.input_tokens != null ? usage.input_tokens : usage.prompt_tokens);
  const outputRaw = usage.outputTokens != null
    ? usage.outputTokens
    : (usage.output_tokens != null ? usage.output_tokens : usage.completion_tokens);
  const inputTokens = Number(inputRaw);
  const outputTokens = Number(outputRaw);
  const reasoningRaw = usage.reasoningTokens != null
    ? usage.reasoningTokens
    : (usage.output_tokens_details && usage.output_tokens_details.reasoning_tokens)
      || (usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens)
      || (usage.outputTokensDetails && usage.outputTokensDetails.reasoningTokens);
  const reasoningTokens = Number(reasoningRaw);
  if (!Number.isFinite(inputTokens) && !Number.isFinite(outputTokens)) return null;
  return {
    inputTokens: Number.isFinite(inputTokens) ? Math.max(0, Math.round(inputTokens)) : 0,
    outputTokens: Number.isFinite(outputTokens) ? Math.max(0, Math.round(outputTokens)) : 0,
    reasoningTokens: Number.isFinite(reasoningTokens) ? Math.max(0, Math.round(reasoningTokens)) : 0,
    estimated: Boolean(usage.estimated),
  };
}

// Parses one Responses API payload (non-streaming) into the normalized
// habitat shape. Also tolerates a Chat-Completions-shaped payload, which
// some OpenCode compatibility paths still return.
function parseResponsesPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    const error = new Error('Model response was not a valid payload.');
    error.code = 'EMPTY_RESPONSE';
    throw error;
  }

  if (payload.error) {
    const detail = payload.error.message || payload.error.code || 'provider error';
    const error = new Error(`Model request failed: ${String(detail).slice(0, 300)}`);
    error.upstreamStatus = Number(payload.error.status) || 502;
    if (error.upstreamStatus >= 400 && error.upstreamStatus < 500) error.upstreamStatus = 502;
    throw error;
  }
  if (payload.status === 'failed') {
    const error = new Error('Model request failed: the provider reported a failed response.');
    error.code = 'MODEL_FAILED';
    error.upstreamStatus = 502;
    throw error;
  }

  const toolCalls = [];
  let content = '';
  let refusal = '';

  // output_text is a convenience copy of the same text output[] carries;
  // when present it wins and the parts below are not concatenated again.
  const hasOutputText = typeof payload.output_text === 'string' && payload.output_text.length > 0;
  if (hasOutputText) {
    content = payload.output_text;
  }

  if (Array.isArray(payload.output)) {
    for (const item of payload.output) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (typeof part === 'string') {
            if (!hasOutputText) content += part;
          } else if (part && typeof part === 'object') {
            if (part.type === 'refusal' && typeof part.refusal === 'string') {
              refusal += part.refusal;
            } else if (typeof part.text === 'string' && !hasOutputText) {
              content += part.text;
            }
          }
        }
        if (typeof item.text === 'string' && !hasOutputText && !content) content += item.text;
      } else if (item.type === 'message' && typeof item.content === 'string') {
        if (!hasOutputText) content += item.content;
      } else if (item.type === 'function_call') {
        const { args, argsError } = parseArgumentsWithError(item.arguments);
        toolCalls.push({
          id: item.call_id || item.id || `call_${toolCalls.length}`,
          name: item.name || '',
          args,
          rawArguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(args || {}),
          ...(argsError ? { argsError } : {}),
        });
      }
    }
  }

  // Chat-shaped fallback (choices[0].message).
  const choice = Array.isArray(payload.choices) && payload.choices[0];
  if (choice && choice.message) {
    if (!content && typeof choice.message.content === 'string') content = choice.message.content;
    if (!toolCalls.length && Array.isArray(choice.message.tool_calls)) {
      for (const call of choice.message.tool_calls) {
        const fn = call.function || {};
        const { args, argsError } = parseArgumentsWithError(fn.arguments);
        toolCalls.push({
          id: call.id || `call_${toolCalls.length}`,
          name: fn.name || '',
          args,
          rawArguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(args || {}),
          ...(argsError ? { argsError } : {}),
        });
      }
    }
  }

  const usage = normalizeUsage(payload.usage);
  const modelId = typeof payload.model === 'string' && payload.model ? payload.model : null;

  if (!content && !toolCalls.length && refusal) {
    const error = new Error('Model refused the request.');
    error.code = 'MODEL_REFUSAL';
    error.upstreamStatus = 502;
    throw error;
  }
  if (!content && !toolCalls.length) {
    const error = new Error('Model response had no message content or tool calls.');
    error.code = 'EMPTY_RESPONSE';
    throw error;
  }

  return {
    content: content || null,
    toolCalls,
    usage,
    modelId,
    status: typeof payload.status === 'string' ? payload.status : null,
    refusal: refusal || null,
  };
}

function unavailableError(reason, config) {
  const error = new Error(`Cloud model unavailable: ${reason}`);
  error.code = 'MODEL_UNAVAILABLE';
  error.reason = reason;
  if (config) {
    error.provider = config.provider;
    error.modelId = config.modelId;
    error.transport = config.transport;
  }
  return error;
}

async function runResponsesCompletion(config, { messages, tools, maxTokens }) {
  const { instructions, input } = convertMessagesForResponses(messages);
  // Transport (fetch, timeout, HTTP/provider error shapes) lives in
  // model.js callOpenCodeResponses; this module keeps config resolution,
  // message/tool conversion, and payload parsing. The url/apiKey from
  // resolveResponsesConfig are passed explicitly so the credentials gate in
  // runAgentModel stays the single place that decides availability.
  const result = await callOpenCodeResponses({
    model: config.modelId,
    url: config.url,
    apiKey: config.apiKey,
    instructions,
    input,
    tools,
    maxOutputTokens: maxTokens || 2000,
    timeoutMs: modelTimeoutMs(),
  });
  const parsed = parseResponsesPayload(result.payload);
  return {
    ...parsed,
    usage: parsed.usage || {
      inputTokens: Math.ceil(JSON.stringify({ instructions, input }).length / 4),
      outputTokens: Math.ceil((parsed.content || '').length / 4),
      reasoningTokens: 0,
      estimated: true,
    },
  };
}

async function runChatCompletion(config, { messages, tools, maxTokens, sessionId }) {
  const usageHolder = { value: null };
  const reply = await createChatCompletion({
    provider: config.provider,
    model: config.modelId,
    messages: convertMessagesForChat(messages),
    tools: convertToolsForChat(tools),
    maxTokens: maxTokens || 2000,
    sessionId,
    onUsage: (usage) => { usageHolder.value = usage; },
  });
  const toolCalls = (reply.tool_calls || []).map((call) => {
    const fn = call.function || {};
    const { args, argsError } = parseArgumentsWithError(fn.arguments);
    return {
      id: call.id || '',
      name: fn.name || '',
      args,
      rawArguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(args || {}),
      ...(argsError ? { argsError } : {}),
    };
  });
  return {
    content: reply.content || null,
    toolCalls,
    usage: normalizeUsage(usageHolder.value) || {
      inputTokens: Math.ceil(JSON.stringify(messages).length / 4),
      outputTokens: Math.ceil((reply.content || '').length / 4),
      reasoningTokens: 0,
      estimated: true,
    },
    modelId: config.modelId,
    status: null,
  };
}

// One model call for an agent cycle, on whichever transport the agent is
// configured for. Returns the normalized {content, toolCalls, usage} shape;
// throws with .code/.upstreamStatus/.provider/.modelId for the scheduler's
// bounded-retry handling. Provider detail (URLs, keys) never rides along.
async function runAgentModel({ modelConfig, messages, tools, maxTokens, sessionId } = {}) {
  const normalized = normalizeAgentModel(modelConfig || defaultAgentModel());
  if (normalized.transport === 'responses') {
    const config = resolveResponsesConfig(normalized.model);
    if (config.reason) throw unavailableError(config.reason, config);
    const result = await runResponsesCompletion(config, { messages, tools, maxTokens });
    return { ...result, transport: 'responses', provider: RESPONSES_PROVIDER_ID, modelId: normalized.model };
  }
  const config = resolveProviderConfig(normalized.provider, normalized.model);
  if (config.reason) throw unavailableError(config.reason, config);
  const result = await runChatCompletion(config, { messages, tools, maxTokens, sessionId });
  return { ...result, transport: 'chat', provider: normalized.provider, modelId: normalized.model };
}

function getHabitatModelStatus() {
  const responses = resolveResponsesConfig();
  const chat = resolveChatModelConfig();
  return {
    responses: { configured: responses.configured, reason: responses.reason, model: responses.modelId },
    chat: { configured: chat.configured, reason: chat.reason, model: chat.modelId },
  };
}

module.exports = {
  MAX_MODEL_LENGTH,
  RESPONSES_PROVIDER_ID,
  RESPONSES_DEFAULT_MODEL,
  RESPONSES_DEFAULT_BASE_URL,
  allowedResponsesModels,
  convertMessagesForChat,
  convertMessagesForResponses,
  convertToolsForChat,
  convertToolsForResponses,
  defaultAgentModel,
  defaultResponsesModel,
  getHabitatModelStatus,
  isSupportedResponsesModel,
  listHabitatModels,
  modelChoiceId,
  normalizeAgentModel,
  normalizeUsage,
  parseResponsesPayload,
  responsesUrl,
  resolveResponsesConfig,
  runAgentModel,
};
