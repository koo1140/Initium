const crypto = require('crypto');
const db = require('../db/client');
const { hashPassword, verifyPassword } = require('../lib/passwords');
const { createSessionId, createExpiry } = require('../lib/sessionToken');
const { SESSION_COOKIE } = require('../middleware/session');
const conversations = require('../services/conversationService');

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;
const MIN_PASSWORD_LENGTH = 8;
const PROFILE_HISTORY_LIMIT = 5;
const PROFILE_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/;

function parseProfileHistory(value) {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => typeof item === 'string' && PROFILE_IMAGE_PATTERN.test(item))
      .slice(0, PROFILE_HISTORY_LIMIT);
  } catch (error) {
    return [];
  }
}

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};

function validateCredentials(username, password) {
  if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
    return 'Username must be 3-24 characters: letters, numbers, and underscores only.';
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

async function createSession(res, userId) {
  const sessionId = createSessionId();
  const expiresAt = createExpiry();

  await db.execute({
    sql: 'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    args: [sessionId, userId, expiresAt],
  });

  res.cookie(SESSION_COOKIE, sessionId, {
    ...COOKIE_OPTIONS,
    expires: new Date(expiresAt),
  });
}

async function register(req, res, next) {
  try {
    const { username, password } = req.body || {};
    const validationError = validateCredentials(username, password);
    if (validationError) return res.status(400).json({ error: validationError });

    const existing = await db.execute({
      sql: 'SELECT id FROM users WHERE username = ?',
      args: [username],
    });
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }

    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(password);

    await db.execute({
      sql: 'INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)',
      args: [id, username, passwordHash],
    });

    await createSession(res, id);
    res.status(201).json({ username });
  } catch (error) {
    next(error);
  }
}

async function login(req, res, next) {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const result = await db.execute({
      sql: 'SELECT id, username, password_hash FROM users WHERE username = ?',
      args: [username],
    });
    const user = result.rows[0];

    const genericError = { error: 'Incorrect username or password.' };
    if (!user) return res.status(401).json(genericError);

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) return res.status(401).json(genericError);

    await createSession(res, user.id);
    res.json({ username: user.username });
  } catch (error) {
    next(error);
  }
}

async function logout(req, res, next) {
  try {
    if (req.sessionId) {
      await db.execute({
        sql: 'DELETE FROM sessions WHERE id = ?',
        args: [req.sessionId],
      });
    }
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

async function me(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not authenticated.' });
  try {
    const result = await db.execute({
      sql: 'SELECT profile_image FROM users WHERE id = ?',
      args: [req.user.id],
    });
    res.json({
      username: req.user.username,
      profileImage: (result.rows[0] && result.rows[0].profile_image) || null,
      accountType: req.user.accountType || 'Standard basic',
    });
  } catch (error) {
    next(error);
  }
}

async function getProfileImageHistory(req, res, next) {
  try {
    const result = await db.execute({
      sql: 'SELECT profile_image_history FROM users WHERE id = ?',
      args: [req.user.id],
    });
    const row = result.rows[0] || {};
    res.json({ profileImageHistory: parseProfileHistory(row.profile_image_history) });
  } catch (error) {
    next(error);
  }
}

async function updateProfileImage(req, res, next) {
  try {
    const { profileImage, historyItem } = req.body || {};
    if (profileImage !== null && (typeof profileImage !== 'string' || !PROFILE_IMAGE_PATTERN.test(profileImage))) {
      return res.status(400).json({ error: 'Choose a PNG, JPEG, or WebP image.' });
    }
    if (profileImage && profileImage.length > 1400000) {
      return res.status(413).json({ error: 'Profile image must be smaller than 1 MB.' });
    }
    const result = await db.execute({
      sql: 'SELECT profile_image, profile_image_history FROM users WHERE id = ?',
      args: [req.user.id],
    });
    const row = result.rows[0] || {};
    const current = row.profile_image || null;
    let history = parseProfileHistory(row.profile_image_history);
    if (typeof historyItem === 'string' && PROFILE_IMAGE_PATTERN.test(historyItem)) {
      history = history.filter((item) => item !== historyItem);
    }
    if (profileImage !== current) {
      history = history.filter((item) => item !== profileImage && item !== current);
      if (current) history.unshift(current);
      history = history.slice(0, PROFILE_HISTORY_LIMIT);
    }
    await db.execute({
      sql: 'UPDATE users SET profile_image = ?, profile_image_history = ? WHERE id = ?',
      args: [profileImage, history.length ? JSON.stringify(history) : null, req.user.id],
    });
    res.json({ profileImage });
  } catch (error) {
    next(error);
  }
}

// Deleting an account removes it for good, so the password is confirmed
// first: a stolen session cookie alone must not be enough to destroy
// someone's chats and profile.
async function deleteAccount(req, res, next) {
  try {
    const { password } = req.body || {};
    if (typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    const result = await db.execute({
      sql: 'SELECT id, password_hash FROM users WHERE id = ?',
      args: [req.user.id],
    });
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Incorrect password.' });

    // Chats first: messages hang off conversations and conversations hang
    // off the user, so deleting the user row on its own would leave the
    // conversation history orphaned in the database.
    await conversations.deleteAllConversations(user.id);
    await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [user.id] });
    await db.execute({ sql: 'DELETE FROM model_usage WHERE user_id = ?', args: [user.id] });
    await db.execute({ sql: 'DELETE FROM user_settings WHERE user_id = ?', args: [user.id] });
    await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [user.id] });

    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

module.exports = { register, login, logout, me, getProfileImageHistory, updateProfileImage, deleteAccount };
