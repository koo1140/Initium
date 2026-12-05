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

  const { isShellToolEnabled, PROJECT_ROOT } = require('./services/shellTool');
  console.log(isShellToolEnabled()
    ? `[startup] Terminal tool: enabled — the assistant can run shell commands in ${PROJECT_ROOT}`
    : '[startup] Terminal tool: disabled (set INITIUM_SHELL_ENABLED=true to enable).');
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
