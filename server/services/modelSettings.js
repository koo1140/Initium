const db = require('../db/client');
const {
  PROVIDER_IDS,
  getProvider,
  listProviders,
  resolveProviderConfig,
} = require('./model');

const JOBS = Object.freeze(['chat', 'title']);
const DEFAULT_PROVIDER = 'opencode';
const MAX_MODEL_LENGTH = 180;

const JOB_COLUMNS = Object.freeze({
  chat: { provider: 'chat_provider', model: 'chat_model' },
  title: { provider: 'title_provider', model: 'title_model' },
});

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function normalizeProvider(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return PROVIDER_IDS.includes(id) ? id : DEFAULT_PROVIDER;
}

function normalizeModel(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function defaultSettings() {
  const settings = {};
  for (const job of JOBS) {
    settings[job] = { provider: DEFAULT_PROVIDER, model: '' };
  }
  return settings;
}

// Reading never writes a row: an account that has never opened Settings gets
// the server defaults, and only a save creates its user_settings row.
async function getUserModelSettings(userId) {
  if (!userId) return defaultSettings();
  const result = await db.execute({
    sql: `SELECT chat_provider, chat_model, title_provider, title_model
          FROM user_settings WHERE user_id = ?`,
    args: [userId],
  });
  const row = result.rows[0];
  if (!row) return defaultSettings();

  const settings = {};
  for (const job of JOBS) {
    const columns = JOB_COLUMNS[job];
    settings[job] = {
      provider: normalizeProvider(row[columns.provider]),
      model: normalizeModel(row[columns.model]),
    };
  }
  return settings;
}

function resolveJob(provider, model) {
  const config = resolveProviderConfig(provider, model);
  const providerInfo = getProvider(provider);
  return {
    provider,
    // The raw override is what Settings edits; modelId is what a call uses.
    model,
    modelId: config.modelId,
    providerLabel: providerInfo ? providerInfo.label : provider,
    configured: config.configured,
    reason: config.reason,
  };
}

async function resolveUserModelSettings(userId) {
  const settings = await getUserModelSettings(userId);
  const jobs = {};
  for (const job of JOBS) {
    jobs[job] = resolveJob(settings[job].provider, settings[job].model);
  }
  return {
    jobs,
    providers: listProviders(),
  };
}

function parseProvider(value, job) {
  if (typeof value !== 'string') {
    throw badRequest(`The ${job} provider must be a provider id.`);
  }
  const id = value.trim();
  if (!PROVIDER_IDS.includes(id)) {
    throw badRequest(`Unknown ${job} model provider.`);
  }
  return id;
}

function parseModel(value, job) {
  if (typeof value !== 'string') {
    throw badRequest(`The ${job} model must be a string.`);
  }
  const model = value.trim();
  if (model.length > MAX_MODEL_LENGTH) {
    throw badRequest(`The ${job} model must be ${MAX_MODEL_LENGTH} characters or fewer.`);
  }
  return model;
}

function readJobUpdate(body, job, current) {
  const next = { provider: current.provider, model: current.model };
  const nested = hasOwn(body, job) ? body[job] : undefined;

  if (nested !== undefined) {
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) {
      throw badRequest(`The ${job} settings must be an object.`);
    }
    if (hasOwn(nested, 'provider')) next.provider = parseProvider(nested.provider, job);
    if (hasOwn(nested, 'model')) next.model = parseModel(nested.model, job);
    return next;
  }

  // Flat keys are accepted too so a simple form can PUT chatProvider /
  // chatModel without nesting. Only known keys are read; everything else in
  // the body is ignored rather than merged into a settings object.
  if (hasOwn(body, `${job}Provider`)) {
    next.provider = parseProvider(body[`${job}Provider`], job);
  }
  if (hasOwn(body, `${job}Model`)) {
    next.model = parseModel(body[`${job}Model`], job);
  }
  return next;
}

async function updateUserModelSettings(userId, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Settings must be an object.');
  }

  const current = await getUserModelSettings(userId);
  const next = {};
  for (const job of JOBS) {
    next[job] = readJobUpdate(body, job, current[job]);
  }

  await db.execute({
    sql: `INSERT INTO user_settings
            (user_id, chat_provider, chat_model, title_provider, title_model, updated_at)
          VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))
          ON CONFLICT(user_id) DO UPDATE SET
            chat_provider = excluded.chat_provider,
            chat_model = excluded.chat_model,
            title_provider = excluded.title_provider,
            title_model = excluded.title_model,
            updated_at = excluded.updated_at`,
    args: [
      userId,
      next.chat.provider,
      next.chat.model,
      next.title.provider,
      next.title.model,
    ],
  });

  return resolveUserModelSettings(userId);
}

module.exports = {
  JOBS,
  MAX_MODEL_LENGTH,
  getUserModelSettings,
  resolveUserModelSettings,
  updateUserModelSettings,
};
