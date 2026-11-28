const db = require('../db/client');

const SESSION_COOKIE = 'initium-session';

// A database hiccup must not turn every request from a signed-in user into a
// 500 — unrelated functionality (static pages, login, register) has to keep
// working, and protected features fail downstream as "not authenticated"
// instead of crashing. The log is throttled so an outage doesn't spam one
// line per request.
const SESSION_DB_ERROR_LOG_INTERVAL_MS = 60 * 1000;
let lastSessionDbErrorAt = 0;

async function attachSession(req, res, next) {
  req.user = null;
  req.sessionId = null;

  const sessionId = req.cookies[SESSION_COOKIE];
  if (!sessionId) return next();

  try {
    const result = await db.execute({
      // The profile image can be up to ~1.4 MB of base64. It is fetched
      // only by /api/auth/me, not on every authenticated request.
      sql: `SELECT users.id, users.username, users.account_type, sessions.expires_at
            FROM sessions
            JOIN users ON users.id = sessions.user_id
            WHERE sessions.id = ?`,
      args: [sessionId],
    });

    const row = result.rows[0];
    if (!row) return next();

    if (new Date(row.expires_at) < new Date()) {
      await db.execute({ sql: 'DELETE FROM sessions WHERE id = ?', args: [sessionId] });
      return next();
    }

    req.user = { id: row.id, username: row.username, accountType: row.account_type || 'Standard basic' };
    req.sessionId = sessionId;
    next();
  } catch (error) {
    if (Date.now() - lastSessionDbErrorAt > SESSION_DB_ERROR_LOG_INTERVAL_MS) {
      lastSessionDbErrorAt = Date.now();
      console.error('Session lookup failed, continuing unauthenticated:', error.message);
    }
    // Treat as anonymous rather than erroring the whole request: protected
    // routes then answer with their own auth errors, and the rest of the
    // site stays usable until the database comes back.
    next();
  }
}

function requireAuth(req, res, next) {
  if (!db.isConfigured) return res.status(503).json({ error: 'Unavailable' });
  if (!req.user) return res.status(401).json({ error: 'Not authenticated.' });
  next();
}

function requireDatabase(req, res, next) {
  if (!db.isConfigured) return res.status(503).json({ error: 'Unavailable' });
  next();
}

module.exports = { attachSession, requireAuth, requireDatabase, SESSION_COOKIE };
