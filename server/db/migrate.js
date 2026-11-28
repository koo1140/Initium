const db = require('./client');

async function migrate() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT 'Standard basic',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  try {
    await db.execute("ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'Standard basic'");
  } catch (error) {
    // Existing databases already have this account type field.
  }

  try {
    await db.execute('ALTER TABLE users ADD COLUMN profile_image TEXT');
  } catch (error) {
    // Existing databases already have this profile field.
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS model_usage (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, model)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL DEFAULT 'New chat',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  try {
    await db.execute('ALTER TABLE messages ADD COLUMN generation_times TEXT');
  } catch (error) {
    // The column already exists on databases that have been migrated.
  }

  try {
    await db.execute('ALTER TABLE messages ADD COLUMN trace TEXT');
  } catch (error) {
    // The column already exists on databases that have been migrated.
  }

  try {
    // 'auto' = generated from the first exchange, 'user' = typed by the user.
    // A generated title must never overwrite a title the user chose.
    await db.execute("ALTER TABLE conversations ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'");
  } catch (error) {
    // The column already exists on databases that have been migrated.
  }

  try {
    // How many operations the assistant has run for this chat: the answer
    // itself, the generated title, the highlight pass and the follow-up
    // suggestions. It belongs to the chat, not to the browser, so the header
    // pill shows the same number for a chat however it is opened.
    await db.execute('ALTER TABLE conversations ADD COLUMN operations INTEGER NOT NULL DEFAULT 0');
  } catch (error) {
    // The column already exists on databases that have been migrated.
  }

  await db.execute('CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at)');
}

module.exports = migrate;
