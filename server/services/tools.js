const {
  SHELL_TOOL_DEFINITION,
  isShellToolEnabled,
  runShellCommand,
} = require('./shellTool');
const {
  FILE_TOOL_DEFINITIONS,
  FILE_TOOL_NAMES,
  isFileToolEnabled,
  runFileTool,
} = require('./fileTool');
const {
  WEB_TOOL_DEFINITION,
  fetchUrl,
  isWebToolEnabled,
} = require('./webTool');

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'get_time',
      description: "Get the current server time. Use this when the user asks what time it is.",
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_question',
      description: "Ask the user one or more clarifying questions before continuing. Use this instead of guessing, and instead of listing questions as plain text, when you need information only the user has. If you have several things to ask, include ALL of them in ONE call as separate entries in the questions array — do not call this tool multiple times in a row for separate questions. Each question can offer multiple-choice options; the user can always type a custom answer instead of picking one. Calling this ends your turn — the user's answer(s) will come back as their next message.",
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            description: 'One or more questions to ask, in the order they should be shown.',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string', description: 'The question text.' },
                description: { type: 'string', description: 'Optional explanation shown with the question.' },
                options: {
                  type: 'array',
                  description: 'Optional multiple-choice options. Omit or leave empty for a free-text-only question. The user can always type their own answer even when options are given.',
                  items: {
                    anyOf: [
                      { type: 'string' },
                      {
                        type: 'object',
                        properties: { label: { type: 'string' }, description: { type: 'string' } },
                        required: ['label'],
                      },
                    ],
                  },
                },
                multiple: { type: 'boolean', description: 'Allow selecting more than one option.' },
                required: { type: 'boolean', description: 'Whether an answer is required.' },
              },
              required: ['question'],
            },
          },
        },
        required: ['questions'],
      },
    },
  },
];

// The terminal tool is feature-gated: in production it stays hidden from the
// model unless the operator opts in, because it executes commands as the
// server user.
if (isShellToolEnabled()) {
  TOOL_DEFINITIONS.push(SHELL_TOOL_DEFINITION);
}

// The file tools are gated the same way. They are scoped to the project
// workspace, but they still let anyone who can chat read and change code.
if (isFileToolEnabled()) {
  TOOL_DEFINITIONS.push(...FILE_TOOL_DEFINITIONS);
}

// The web tool makes outbound requests, so it is opt-in in production like the
// other two.
if (isWebToolEnabled()) {
  TOOL_DEFINITIONS.push(WEB_TOOL_DEFINITION);
}

// Tools marked terminal end the tool loop immediately instead of feeding a
// result back to the model: the "result" is a UI element the user has to act
// on (e.g. answering a question), which can't resolve within one request.
const TERMINAL_TOOLS = new Set(['ask_question']);

const TOOL_EXECUTORS = {
  get_time: async () => {
    const now = new Date();
    return {
      time: now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      iso: now.toISOString(),
    };
  },
  run_command: async (args) => {
    if (!isShellToolEnabled()) {
      throw new Error('The terminal tool is disabled on this server.');
    }
    return runShellCommand(args);
  },
  list_files: async (args) => runFileTool('list_files', args),
  read_file: async (args) => runFileTool('read_file', args),
  write_file: async (args) => runFileTool('write_file', args),
  edit_file: async (args) => runFileTool('edit_file', args),
  grep: async (args) => runFileTool('grep', args),
  fetch_url: async (args) => {
    if (!isWebToolEnabled()) {
      throw new Error('The web tool is disabled on this server.');
    }
    return fetchUrl(args);
  },
  ask_question: async (args) => {
    const raw = Array.isArray(args.questions) ? args.questions : [args.questions];
    const questions = raw
      .map((q) => (typeof q === 'string' ? { question: q } : q))
      .filter((q) => q && typeof q.question === 'string' && q.question.trim());
    if (!questions.length) throw new Error('ask_question needs at least one question in questions.');
    return {
      questions: questions
        .filter((q) => q && typeof q.question === 'string' && q.question.trim())
        .map((q) => ({
          question: q.question.trim(),
          description: typeof q.description === 'string' ? q.description.trim() : '',
          options: Array.isArray(q.options) ? q.options.map((option) => {
            if (typeof option === 'string') return { label: option.trim(), description: '' };
            return {
              label: option && typeof option.label === 'string' ? option.label.trim() : '',
              description: option && typeof option.description === 'string' ? option.description.trim() : '',
            };
          }).filter((option) => option.label) : [],
          multiple: q.multiple === true,
          required: q.required !== false,
        })),
    };
  },
};

function isTerminalTool(name) {
  return TERMINAL_TOOLS.has(name);
}

function availableToolNames() {
  return Object.keys(TOOL_EXECUTORS).filter((name) => {
    if (name === 'run_command') return isShellToolEnabled();
    if (name === 'fetch_url') return isWebToolEnabled();
    if (FILE_TOOL_NAMES.has(name)) return isFileToolEnabled();
    return true;
  });
}

// Models sometimes wrap a valid name ("functions.get_time", "Get-Time",
// "run-command"). Map those back to the real tool instead of failing the call.
function resolveToolName(raw) {
  const name = String(raw || '').trim();
  if (TOOL_EXECUTORS[name]) return name;
  const candidates = [name.toLowerCase(), name.toLowerCase().split(/[.:/]/).pop().replace(/-/g, '_')];
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/[^a-z0-9_]/g, '');
    if (TOOL_EXECUTORS[cleaned]) return cleaned;
  }
  return name;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Turns the raw argument string of a tool call into an object. Common model
// slips are repaired: code fences, leading prose, trailing commas and a
// missing closing brace. Anything still unreadable returns an error the model
// can act on.
function parseToolArguments(raw) {
  if (raw == null) return { args: {} };
  if (isPlainObject(raw)) return { args: raw };
  const text = String(raw).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if (!text) return { args: {} };

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  const attempts = [text];
  if (start !== -1 && end > start) attempts.push(text.slice(start, end + 1));
  if (start !== -1) attempts.push(`${text.slice(start)}}`);

  for (const attempt of attempts) {
    for (const variant of [attempt, attempt.replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const parsed = JSON.parse(variant);
        if (isPlainObject(parsed)) return { args: parsed };
      } catch {
        // Try the next repair.
      }
    }
  }
  return { error: 'The tool arguments were not a valid JSON object. Send the arguments again as a JSON object.' };
}

// Coerces values to the types declared in the tool schema ("5000" -> 5000,
// "true" -> true, a single string -> ["..."]) so a type slip does not fail
// the call.
function normalizeToolArgs(name, args) {
  const definition = TOOL_DEFINITIONS.find((tool) => tool.function.name === name);
  const properties = definition && definition.function.parameters.properties;
  if (!properties || !isPlainObject(args)) return args;
  const normalized = { ...args };
  for (const [key, schema] of Object.entries(properties)) {
    const value = normalized[key];
    if (value === undefined || value === null) continue;
    if (schema.type === 'integer' || schema.type === 'number') {
      if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) normalized[key] = Number(value);
    } else if (schema.type === 'boolean') {
      if (value === 'true') normalized[key] = true;
      else if (value === 'false') normalized[key] = false;
    } else if (schema.type === 'string') {
      if (typeof value === 'number' || typeof value === 'boolean') normalized[key] = String(value);
    } else if (schema.type === 'array' && !Array.isArray(value)) {
      if (typeof value === 'string' && value.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(value);
          if (Array.isArray(parsed)) normalized[key] = parsed;
        } catch {
          normalized[key] = [value];
        }
      } else {
        normalized[key] = [value];
      }
    }
  }
  return normalized;
}

async function runTool(name, args) {
  const executor = TOOL_EXECUTORS[name];
  if (!executor) {
    throw new Error(`Unknown tool: ${name}. Available tools: ${availableToolNames().join(', ')}.`);
  }
  return executor(args);
}

module.exports = {
  TOOL_DEFINITIONS,
  runTool,
  isTerminalTool,
  isShellToolEnabled,
  isWebToolEnabled,
  resolveToolName,
  parseToolArguments,
  normalizeToolArgs,
};
