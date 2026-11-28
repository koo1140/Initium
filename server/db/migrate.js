const db = require('./client');

async function addColumn(sql) {
  try {
    await db.execute(sql);
  } catch (error) {
    // Re-running a migration on an up-to-date database is expected; any
    // other failure (locked file, corrupt schema, permission problem) must
    // surface instead of being swallowed as "already migrated".
    const message = String((error && error.message) || error);
    if (/duplicate column name|already exists/i.test(message)) return;
    throw error;
  }
}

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

  await addColumn("ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'Standard basic'");
  await addColumn('ALTER TABLE users ADD COLUMN profile_image TEXT');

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

  await addColumn('ALTER TABLE messages ADD COLUMN generation_times TEXT');

  await addColumn('ALTER TABLE messages ADD COLUMN trace TEXT');

  // The ask_question payload, stored as JSON so a question card survives
  // a reload instead of degrading to the plain-text summary.
  await addColumn('ALTER TABLE messages ADD COLUMN question TEXT');

  // A client-generated id for one send attempt. The client reuses it when
  // it retries after a network failure, so the server can recognise the
  // turn it already saved instead of creating a second conversation.
  await addColumn('ALTER TABLE messages ADD COLUMN client_request_id TEXT');

  // 'auto' = generated from the first exchange, 'user' = typed by the user.
  // A generated title must never overwrite a title the user chose.
  await addColumn("ALTER TABLE conversations ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'");

  // How many operations the assistant has run for this chat: the answer
  // itself, the generated title, the highlight pass and the follow-up
  // suggestions. It belongs to the chat, not to the browser, so the header
  // pill shows the same number for a chat however it is opened.
  await addColumn('ALTER TABLE conversations ADD COLUMN operations INTEGER NOT NULL DEFAULT 0');

  // The activity log: one row per decision the assistant made for a chat -
  // the answer itself, the generated title, the highlight pass, the follow-up
  // suggestions and retries. It stores the tokens that decision cost, what it
  // chose, whether it succeeded and when it ran, so the header's activity menu
  // can explain the work long after the in-memory operation ends.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      message_id TEXT,
      kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      label TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      details TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    )
  `);

  await db.execute('CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_client_request ON messages(client_request_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_activity_conversation ON activity(conversation_id, started_at DESC)');
}

module.exports = migrate;
