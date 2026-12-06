const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// SECURITY: this tool gives the model a real shell on the machine running
// Initium. Anyone who can chat with the server can ask the assistant to run
// commands. It is therefore enabled by default only outside production; a
// deployed instance must opt in explicitly with INITIUM_SHELL_ENABLED=true.
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_TIMEOUT_MS = 30000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 120000;
const MAX_COMMAND_LENGTH = 4000;
// Cap each stream separately so one flood of output cannot push the other
// (usually the useful error text) out of the tool result. The default is high
// enough for real command output; operators can change it with
// INITIUM_SHELL_MAX_OUTPUT_CHARS, and a single call can raise or lower it with
// max_output_chars. The ceiling only stops one call pulling unbounded text
// into the model context.
const DEFAULT_MAX_STREAM_CHARS = (() => {
  const configured = Math.floor(Number(process.env.INITIUM_SHELL_MAX_OUTPUT_CHARS));
  return Number.isFinite(configured) && configured >= 1000 ? configured : 100000;
})();
const MAX_STREAM_CHARS_CEILING = 2000000;
const IS_WINDOWS = process.platform === 'win32';
const WINDOWS_SHELL_HINT = 'This server runs Windows cmd.exe. Linux commands such as ls, pwd, grep, head, cat and 2>/dev/null do not exist here. Use dir, cd, type, findstr, where, or powershell -NoProfile -Command "...".';
const WINDOWS_MISSING_COMMAND = /is not recognized as an internal or external command|cannot find the path specified/i;

const SHELL_TOOL_DEFINITION = {
  type: 'function',
  function: {
    name: 'run_command',
    description: 'Run a shell command on the server and return its output. Commands run non-interactively in the project workspace with a timeout; stdin is not connected, so do not use this for commands that prompt for input or for long-running servers. Use it to inspect files, run tests or builds, and make the changes the user asked for. When a file tool can make the change, prefer it; the terminal is there for commands a file tool cannot run.'
      + (IS_WINDOWS ? ` ${WINDOWS_SHELL_HINT}` : ''),
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'The shell command to run. Use the platform shell (cmd.exe on Windows, /bin/sh elsewhere).',
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory, relative to the project workspace root. Defaults to the workspace root and must stay inside it.',
        },
        timeout_ms: {
          type: 'integer',
          description: `Optional timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}).`,
        },
        max_output_chars: {
          type: 'integer',
          description: `Optional cap on how many characters of each stream (stdout and stderr are capped separately) this call returns. Defaults to ${DEFAULT_MAX_STREAM_CHARS}; raise it (max ${MAX_STREAM_CHARS_CEILING}) when a command's real output is being cut off.`,
        },
      },
      required: ['command'],
    },
  },
};

function resolveStreamLimit(value) {
  const requested = Math.floor(Number(value));
  const limit = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_MAX_STREAM_CHARS;
  if (limit > MAX_STREAM_CHARS_CEILING) {
    throw new Error(`max_output_chars is too large (${limit}; the ceiling is ${MAX_STREAM_CHARS_CEILING}). Redirect the output to a file and read it with read_file instead.`);
  }
  return limit;
}

function isShellToolEnabled() {
  const raw = String(process.env.INITIUM_SHELL_ENABLED || '').trim().toLowerCase();
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true;
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false;
  return process.env.NODE_ENV !== 'production';
}

function relativeToRoot(target) {
  const relative = path.relative(PROJECT_ROOT, target);
  return relative ? relative.split(path.sep).join('/') : '.';
}

function resolveWorkingDirectory(value) {
  if (value == null || value === '') return PROJECT_ROOT;
  if (typeof value !== 'string') throw new Error('cwd must be a string.');
  const target = path.resolve(PROJECT_ROOT, value);
  const relative = path.relative(PROJECT_ROOT, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('cwd must stay inside the project workspace.');
  }
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    throw new Error(`Working directory not found: ${value}`);
  }
  if (!stat.isDirectory()) throw new Error(`Not a directory: ${value}`);
  return target;
}

// Commands inherit the server environment so PATH and normal tooling work,
// but obvious credentials are removed so a casual `env`/`set` dump does not
// hand the model every secret the server holds.
function buildChildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|DATABASE_URL)/i.test(key)) {
      delete env[key];
    }
  }
  return env;
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    let killer;
    try {
      killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      killer = null;
    }
    if (killer) {
      killer.on('error', () => {
        try { child.kill(); } catch { /* already gone */ }
      });
    } else {
      try { child.kill(); } catch { /* already gone */ }
    }
    return;
  }
  // The command runs in its own process group on POSIX, so the whole tree
  // goes away rather than just the shell wrapper.
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

function formatTimeout(ms) {
  return Number.isInteger(ms / 1000) ? `${ms / 1000}` : (ms / 1000).toFixed(1);
}

function runShellCommand(args = {}) {
  return new Promise((resolve) => {
    if (!isShellToolEnabled()) {
      return resolve({ error: 'The terminal tool is disabled on this server.' });
    }

    const command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!command) return resolve({ error: 'command is required.' });
    if (command.length > MAX_COMMAND_LENGTH) {
      return resolve({ error: `command is too long (max ${MAX_COMMAND_LENGTH} characters).` });
    }

    let timeoutMs = Number(args.timeout_ms);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = DEFAULT_TIMEOUT_MS;
    timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(timeoutMs)));

    let maxStreamChars;
    try {
      maxStreamChars = resolveStreamLimit(args.max_output_chars);
    } catch (error) {
      return resolve({ command, error: error.message });
    }

    let cwd;
    try {
      cwd = resolveWorkingDirectory(args.cwd);
    } catch (error) {
      return resolve({ command, error: error.message });
    }

    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let settled = false;
    let timer = null;
    let killTimer = null;

    let child;
    try {
      child = spawn(command, {
        cwd,
        env: buildChildEnv(),
        shell: true,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      return resolve({ command, cwd: relativeToRoot(cwd), error: error.message || 'The command could not be started.' });
    }

    function finish(exitCode, signal, spawnError) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      const result = {
        command,
        cwd: relativeToRoot(cwd),
        exitCode: typeof exitCode === 'number' ? exitCode : null,
        signal: signal || null,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
        timedOut,
        truncated,
        maxOutputChars: maxStreamChars,
        durationMs: Date.now() - startedAt,
      };
      if (truncated) {
        result.note = `Output was cut at ${maxStreamChars} characters per stream. Call again with a larger max_output_chars (max ${MAX_STREAM_CHARS_CEILING}), or redirect the output to a file and read it with read_file.`;
      }
      if (timedOut) result.error = `Command timed out after ${formatTimeout(timeoutMs)} seconds.`;
      if (spawnError) result.error = spawnError;
      if (IS_WINDOWS && result.exitCode !== 0 && WINDOWS_MISSING_COMMAND.test(stderr)) {
        result.hint = WINDOWS_SHELL_HINT;
      }
      resolve(result);
    }

    function capture(stream, chunk) {
      const current = stream === 'stdout' ? stdout : stderr;
      if (current.length >= maxStreamChars) {
        truncated = true;
        return;
      }
      const text = chunk.toString('utf8');
      const room = maxStreamChars - current.length;
      const next = current + text.slice(0, room);
      if (text.length > room) truncated = true;
      if (stream === 'stdout') stdout = next;
      else stderr = next;
    }

    child.stdout.on('data', (chunk) => capture('stdout', chunk));
    child.stderr.on('data', (chunk) => capture('stderr', chunk));
    child.on('error', (error) => finish(null, null, error.message || 'The command could not be started.'));
    child.on('close', (code, signal) => finish(code, signal));

    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      // Do not leave the turn hanging if the platform fails to reap the
      // process (for example taskkill is unavailable): report what we have.
      killTimer = setTimeout(() => finish(null, null), 3000);
    }, timeoutMs);
  });
}

module.exports = {
  DEFAULT_MAX_STREAM_CHARS,
  DEFAULT_TIMEOUT_MS,
  MAX_STREAM_CHARS_CEILING,
  MAX_TIMEOUT_MS,
  PROJECT_ROOT,
  SHELL_TOOL_DEFINITION,
  isShellToolEnabled,
  runShellCommand,
};
