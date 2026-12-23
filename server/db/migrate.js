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
  // The five most recent previous profile photos as a JSON array of data URLs,
  // so the crop dialog can offer a short history to switch back to.
  await addColumn('ALTER TABLE users ADD COLUMN profile_image_history TEXT');

  await db.execute(`
    CREATE TABLE IF NOT EXISTS model_usage (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      tool_tokens INTEGER NOT NULL DEFAULT 0,
      thinking_tokens INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, model)
    )
  `);

  // Categorized subsets of the prompt/completion totals. Older rows keep
  // their provider totals and read as Input + Output with these at zero.
  await addColumn('ALTER TABLE model_usage ADD COLUMN tool_tokens INTEGER NOT NULL DEFAULT 0');
  await addColumn('ALTER TABLE model_usage ADD COLUMN thinking_tokens INTEGER NOT NULL DEFAULT 0');

  // One row per account, created the first time the user saves Settings.
  // An empty model means "use the provider's server default".
  await db.execute(`
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      chat_provider TEXT NOT NULL DEFAULT 'opencode',
      chat_model TEXT NOT NULL DEFAULT '',
      title_provider TEXT NOT NULL DEFAULT 'opencode',
      title_model TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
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

  // Image attachments for a user message, stored as a JSON array of
  // { dataUrl, name, type } objects. The model receives them as image_url
  // content parts on the turns that follow.
  await addColumn('ALTER TABLE messages ADD COLUMN images TEXT');

  // Categorized token usage for one assistant turn
  // ({ inputTokens, toolTokens, outputTokens, thinkingTokens }). Summing
  // these over a chat gives its cumulative session breakdown without
  // counting previous replies or tool payloads as fresh input.
  await addColumn('ALTER TABLE messages ADD COLUMN usage TEXT');

  // 'auto' = generated from the first exchange, 'user' = typed by the user.
  // A generated title must never overwrite a title the user chose.
  await addColumn("ALTER TABLE conversations ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'");

  // How many operations the assistant has run for this chat: the answer
  // itself and the generated title. It belongs to the chat, not to the
  // browser, so the header pill shows the same number for a chat however it
  // is opened.
  await addColumn('ALTER TABLE conversations ADD COLUMN operations INTEGER NOT NULL DEFAULT 0');

  // The activity log: one row per decision the assistant made for a chat -
  // the answer itself, the generated title, retries, and historical
  // highlight/follow-up rows from before those moved into the answer. It
  // stores the tokens that decision cost, what it chose, whether it succeeded
  // and when it ran, so the header's activity menu can explain the work long
  // after the in-memory operation ends.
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
      tool_tokens INTEGER NOT NULL DEFAULT 0,
      thinking_tokens INTEGER NOT NULL DEFAULT 0,
      model TEXT,
      details TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    )
  `);

  await addColumn('ALTER TABLE activity ADD COLUMN tool_tokens INTEGER NOT NULL DEFAULT 0');
  await addColumn('ALTER TABLE activity ADD COLUMN thinking_tokens INTEGER NOT NULL DEFAULT 0');
  await addColumn('ALTER TABLE activity ADD COLUMN model TEXT');

  // The context window snapshot is tiny but important: the header meter reads
  // it to show how full the model's window is. It used to live only inside
  // `details`, which is truncated when a long tool trace exceeds its size
  // budget - and then the meter fell back to the turn's cumulative token cost.
  // Keeping the snapshot in its own column means a long turn can never erase
  // the reading the meter depends on.
  await addColumn('ALTER TABLE activity ADD COLUMN context TEXT');

  await db.execute('CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_client_request ON messages(client_request_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_activity_conversation ON activity(conversation_id, started_at DESC)');
}

module.exports = migrate;
