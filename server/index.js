require('dotenv').config();

// Accounts and chat history use the local SQLite database. Cloud model access
// is optional; the server runs without cloud credentials.

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

function logStartupStatus(databaseConfigured) {
  console.log(databaseConfigured
    ? '[startup] Database: connected, migrations applied'
    : '[startup] Database: unavailable — local SQLite database could not be initialized');

  // Optional integrations are reported honestly at boot: their unavailability
  // is a server-side diagnostic here (never a secret, never on a public
  // endpoint) so an operator can see what to fix, while the server stays up.
  const { getCloudModelStatus, resolveChatModelConfig } = require('./services/model');
  const cloud = getCloudModelStatus();
  if (cloud.available) {
    console.log(`[startup] Cloud chat: available (OpenCode Go, ${resolveChatModelConfig().modelId})`);
    console.log(`[startup] Chat titles: available (OpenCode Go, ${resolveChatModelConfig().modelId})`);
  } else {
    console.log(`[startup] Cloud chat: unavailable — ${cloud.reason}`);
    console.log('[startup] Messages to /api/chat will answer with a clear error instead of failing.');
  }

  // Habitat status is diagnostic only: if the module cannot load (or its
  // config throws), that is reported and the server still boots.
  try {
    const { getHabitatModelStatus } = require('./services/habitatModel');
    const habitatModel = getHabitatModelStatus();
    console.log(habitatModel.responses.configured
      ? `[startup] Habitat agents: available (Responses, ${habitatModel.responses.model})`
      : '[startup] Habitat agents: model not configured — agents will report failures in their history until HABITAT_RESPONSES_API_KEY or OPENCODE_API_KEY is set.');
  } catch (error) {
    console.log(`[startup] Habitat agents: unavailable — ${error.message}`);
  }

  const { isShellToolEnabled, PROJECT_ROOT } = require('./services/shellTool');
  console.log(isShellToolEnabled()
    ? `[startup] Terminal tool: enabled — the assistant can run shell commands in ${PROJECT_ROOT}`
    : '[startup] Terminal tool: disabled (set INITIUM_SHELL_ENABLED=true to enable).');
}

// Exactly one habitat scheduler runs per process: the tool-call scheduler
// over durable wake rows (habitatScheduler + habitatService). It is loaded
// lazily inside a guard so a habitat problem — missing model config, syntax
// error in a sibling module — can never prevent the server from booting.
// HABITAT_SCHEDULER_ENABLED=false turns the scheduler off entirely (the
// HTTP API keeps serving; persisted wakes resume on the next enabled boot).
function startHabitatSchedulerOnBoot(databaseConfigured) {
  if (!databaseConfigured) return null;
  if (process.env.HABITAT_SCHEDULER_ENABLED === 'false') {
    console.log('[startup] Habitat scheduler: disabled (HABITAT_SCHEDULER_ENABLED=false).');
    return null;
  }

  try {
    const { startHabitatScheduler } = require('./services/habitatScheduler');
    startHabitatScheduler();
    console.log('[startup] Habitat scheduler: started; recovery scan queued');
    return null;
  } catch (error) {
    console.error('[startup] Habitat scheduler unavailable — server continues:', error.message);
    return null;
  }
}

async function start() {
  const db = require('./db/client');
  if (db.isConfigured) {
    try {
      const migrate = require('./db/migrate');
      const { startSessionCleanup } = require('./db/sessionCleanup');
      await migrate();
      startSessionCleanup();
    } catch (error) {
      // A configured database that cannot be initialized is reported as
      // unavailable; the public site and health endpoint can still serve.
      console.error('Database initialization failed:', error.message);
      db.isConfigured = false;
      db.execute = async function () {
        const unavailable = new Error('Database service is unavailable.');
        unavailable.code = 'DATABASE_UNAVAILABLE';
        throw unavailable;
      };
    }
  }

  logStartupStatus(db.isConfigured);

  startHabitatSchedulerOnBoot(db.isConfigured);

  const createApp = require('./app');
  const app = createApp();
  const server = app.listen(PORT, () => {
    const boundPort = server.address() ? server.address().port : PORT;
    console.log(`Initium server listening on http://localhost:${boundPort}`);
  });
  return server;
}

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
