// Actual health of Initium Cloud's relevant dependencies, derived from the
// startup-resilience primitives (missing optional integrations, essential
// configuration, runtime availability) rather than from configuration alone.
//
// Design notes:
//  - "Configured" is never "operational": the model provider is probed with a
//    small, bounded network request, and the database with a one-row query.
//  - Every probe is bounded (timeouts) and failures are isolated: a probe
//    error can never crash the caller or the server, it only degrades the
//    reported state.
//  - Probes are cached (single-flight, short TTL) so one status page refresh
//    or monitoring poll does one bounded check, not a storm of them, and
//    nothing is probed at startup — the server never slows down or fails
//    because of health reporting.
//  - The module NEVER returns or logs raw exception text, URLs, hostnames or
//    credential material; component messages are fixed, user-safe phrases
//    (the diagnostic detail lives in the server's own startup/per-request
//    logs, which keep it server-side).
//
// Status vocabulary for components and the overall state:
//   operational      - checked and working.
//   degraded         - impaired or could not be verified (honest uncertainty).
//   not_operational  - checked and conclusively unavailable.
//
// Criticality: the database is core to the service (without it nothing
// works). The model provider is essential to cloud chat specifically — if it
// is unavailable the service degrades (accounts, history and Initium Local
// still work), but the picture is reported honestly either way.

const db = require('../db/client');
const { getCloudModelStatus } = require('./model');

const STATUS = {
  OPERATIONAL: 'operational',
  DEGRADED: 'degraded',
  NOT_OPERATIONAL: 'not_operational',
};

const OVERALL = {
  OPERATIONAL: 'operational',
  DEGRADED: 'degraded',
  NOT_OPERATIONAL: 'not_operational',
};

// User-safe explanations. These are the only strings the status data ever
// carries — no variable names that could double as configuration hints, no
// URLs, no exception text.
const MESSAGES = {
  database: {
    ok: 'All user data is accessible.',
    unreachable: 'The database is not reachable right now.',
    slow: 'The database is responding slowly or not at all.',
  },
  model: {
    ok: 'The cloud model provider is reachable and accepts our credentials.',
    unconfigured: 'No cloud model is configured on this server.',
    credentialsRejected: 'The model provider did not accept the server\'s credentials.',
    unreachable: 'The model provider could not be reached.',
    unusual: 'The model provider answered a status check unusually.',
    slow: 'The model provider did not respond to a status check in time.',
  },
  unknown: 'The status could not be verified right now.',
};

// One snapshot is shared by all consumers within its TTL, and only one probe
// runs at a time. Public status page requests outside the cache window still
// cost at most one bounded check.
const CHECK_TTL_MS = 30 * 1000;
const DATABASE_CHECK_TIMEOUT_MS = 3000;
const MODEL_CHECK_TIMEOUT_MS = 2500;

let snapshotCache = null; // { snapshot, expiresAt }
let snapshotInFlight = null;

// Resolves to the promise value, or to { timedOut: true } after ms. The
// original task keeps running in the background (it is detached and cannot
// crash anything, see the wrappers below); only the wait is bounded.
function withinTime(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  timer.unref();
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function operationalAfterProbe(result, messages) {
  if (result && result.timedOut) {
    return { status: STATUS.DEGRADED, message: messages.slow };
  }
  return { status: STATUS.OPERATIONAL, message: messages.ok };
}

async function checkDatabase() {
  const base = { id: 'database', label: 'Database Service', critical: true };
  try {
    const result = await withinTime(db.execute('SELECT 1'), DATABASE_CHECK_TIMEOUT_MS);
    return { ...base, ...operationalAfterProbe(result, MESSAGES.database) };
  } catch {
    // Failure detail (connection errors may carry server details) stays out
    // of the returned data by design.
    return { ...base, status: STATUS.NOT_OPERATIONAL, message: MESSAGES.database.unreachable };
  }
}

async function checkModelProvider() {
  const base = { id: 'model', label: 'Inference Service', critical: false };
  // Missing or malformed configuration is a conclusive, stable state —
  // reusing the startup-resilience check instead of reaching for the network.
  const configured = getCloudModelStatus();
  if (!configured.available) {
    return { ...base, status: STATUS.NOT_OPERATIONAL, message: MESSAGES.model.unconfigured };
  }

  const { apiKey, baseUrl } = require('./model').resolveCloudModelConfig();
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(MODEL_CHECK_TIMEOUT_MS),
    });
    if (response.ok) {
      return { ...base, status: STATUS.OPERATIONAL, message: MESSAGES.model.ok };
    }
    if (response.status === 401 || response.status === 403) {
      return { ...base, status: STATUS.NOT_OPERATIONAL, message: MESSAGES.model.credentialsRejected };
    }
    // The provider is demonstrably up but behaving unusually (rate limits,
    // upstream trouble); cloud chat may still work for a real request.
    return { ...base, status: STATUS.DEGRADED, message: MESSAGES.model.unusual };
  } catch (error) {
    if (error && error.name === 'TimeoutError') {
      return { ...base, status: STATUS.DEGRADED, message: MESSAGES.model.slow };
    }
    return { ...base, status: STATUS.NOT_OPERATIONAL, message: MESSAGES.model.unreachable };
  }
}

// Overall state from the components: the critical database decides whether
// the service is not_operational; anything else that is conclusively down,
// or merely impaired, degrades the picture without hiding that the core
// still works.

function buildOverall(components) {
  const byId = new Map(components.map((component) => [component.id, component]));
  if (byId.get('database').status === STATUS.NOT_OPERATIONAL) {
    return OVERALL.NOT_OPERATIONAL;
  }
  if (byId.get('model').status === STATUS.NOT_OPERATIONAL) {
    return OVERALL.DEGRADED;
  }
  const anyDegraded = components.some((component) => component.status === STATUS.DEGRADED);
  if (anyDegraded) {
    return OVERALL.DEGRADED;
  }
  return OVERALL.OPERATIONAL;
}

function describeFailure() {
  return {
    checkedAt: new Date().toISOString(),
    overall: OVERALL.DEGRADED,
    components: [
      { id: 'database', label: 'Database Service', critical: true, status: STATUS.DEGRADED, message: MESSAGES.unknown },
      { id: 'model', label: 'Inference Service', critical: false, status: STATUS.DEGRADED, message: MESSAGES.unknown },
    ],
  };
}

// Returns the shared snapshot: { checkedAt, overall, components }.
async function getCloudStatus({ force = false } = {}) {
  const now = Date.now();
  if (!force && snapshotCache && snapshotCache.expiresAt > now) {
    return snapshotCache.snapshot;
  }
  if (snapshotInFlight) {
    return snapshotInFlight;
  }
  snapshotInFlight = Promise.all([checkDatabase(), checkModelProvider()])
    .then(([database, model]) => {
      const components = [database, model];
      const snapshot = {
        checkedAt: new Date().toISOString(),
        overall: buildOverall(components),
        components,
      };
      snapshotCache = { snapshot, expiresAt: Date.now() + CHECK_TTL_MS };
      snapshotInFlight = null;
      return snapshot;
    })
    .catch(() => {
      // Nothing in a health check may break the server or the responder:
      // report honestly that the state could not be verified.
      snapshotInFlight = null;
      return describeFailure();
    });
  return snapshotInFlight;
}

// Test/monitoring helper: drop the shared cache so the next call re-probes.
function resetCloudStatusCache() {
  snapshotCache = null;
  snapshotInFlight = null;
}

module.exports = {
  STATUS,
  OVERALL,
  getCloudStatus,
  resetCloudStatusCache,
};
