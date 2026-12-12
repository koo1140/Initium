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
      details TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    )
  `);

  // The context window snapshot is tiny but important: the header meter reads
  // it to show how full the model's window is. It used to live only inside
  // `details`, which is truncated when a long tool trace exceeds its size
  // budget - and then the meter fell back to the turn's cumulative token cost.
  // Keeping the snapshot in its own column means a long turn can never erase
  // the reading the meter depends on.
  await addColumn('ALTER TABLE activity ADD COLUMN context TEXT');

  // ---- Agent Habitat -------------------------------------------------------
  // One persistent habitat per deployment (singleton_key) owned by the first
  // operator who opens it. Members only join by an explicit invitation the
  // recipient accepts. Particles, outputs, agents and the append-only event
  // history live here; old particles are never deleted by the habitat code.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitats (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(id),
      singleton_key TEXT NOT NULL UNIQUE DEFAULT 'main',
      name TEXT NOT NULL DEFAULT 'Habitat',
      max_active_agents INTEGER NOT NULL DEFAULT 8,
      max_wakes_per_hour INTEGER NOT NULL DEFAULT 10,
      agent_create_enabled INTEGER NOT NULL DEFAULT 1,
      allowed_agent_capabilities TEXT NOT NULL DEFAULT '["particle_read","particle_write","output_write","agent_communicate","agent_create"]',
      default_sleep_seconds INTEGER NOT NULL DEFAULT 300,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_members (
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL DEFAULT 'member',
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (habitat_id, user_id)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_invitations (
      id TEXT PRIMARY KEY,
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      invitee_user_id TEXT NOT NULL REFERENCES users(id),
      invited_by_user_id TEXT REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      responded_at TEXT
    )
  `);
  await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_habitat_invite_pair ON habitat_invitations(habitat_id, invitee_user_id)');

  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_agents (
      id TEXT PRIMARY KEY,
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      name TEXT NOT NULL,
      identity TEXT NOT NULL DEFAULT '',
      memory TEXT NOT NULL DEFAULT '',
      model_transport TEXT NOT NULL DEFAULT 'responses',
      model_provider TEXT NOT NULL DEFAULT 'opencode-responses',
      model TEXT NOT NULL DEFAULT 'muse-ember-1.1-free',
      capabilities TEXT NOT NULL DEFAULT '["particle_read","particle_write","output_write","agent_communicate","agent_create"]',
      config TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'stopped',
      shape TEXT NOT NULL DEFAULT 'circle',
      color TEXT NOT NULL DEFAULT '',
      position_x REAL NOT NULL DEFAULT 50,
      position_y REAL NOT NULL DEFAULT 50,
      current_activity TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_by_user_id TEXT REFERENCES users(id),
      created_by_agent_id TEXT,
      next_wake_at TEXT,
      last_run_at TEXT,
      last_run_count INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_particles (
      id TEXT PRIMARY KEY,
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      author_type TEXT NOT NULL DEFAULT 'user',
      author_user_id TEXT REFERENCES users(id),
      author_agent_id TEXT REFERENCES habitat_agents(id),
      author_label TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'composer',
      content TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'habitat',
      target_agent_id TEXT REFERENCES habitat_agents(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_particle_reads (
      particle_id TEXT NOT NULL REFERENCES habitat_particles(id),
      agent_id TEXT NOT NULL REFERENCES habitat_agents(id),
      read_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (particle_id, agent_id)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_outputs (
      id TEXT PRIMARY KEY,
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      agent_id TEXT REFERENCES habitat_agents(id),
      particle_id TEXT REFERENCES habitat_particles(id),
      author_label TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      metadata TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Run accounting and output classification live on rows the habitat code
  // appends to; additive columns so databases that already created these
  // tables gain them without a rebuild (habitatService's explicit column
  // lists are unaffected either way).
  await addColumn('ALTER TABLE habitat_agents ADD COLUMN last_run_at TEXT');
  await addColumn('ALTER TABLE habitat_agents ADD COLUMN last_run_count INTEGER NOT NULL DEFAULT 0');
  await addColumn("ALTER TABLE habitat_outputs ADD COLUMN kind TEXT NOT NULL DEFAULT ''");
  await addColumn('ALTER TABLE habitat_outputs ADD COLUMN metadata TEXT');

  // Append-only history. `rowid` is the cursor clients poll/stream against,
  // so a reconnect asks for seq > last seen and never misses (or repeats
  // without dedupe) an event.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_events (
      id TEXT PRIMARY KEY,
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      kind TEXT NOT NULL,
      actor_type TEXT NOT NULL DEFAULT 'system',
      actor_user_id TEXT REFERENCES users(id),
      actor_agent_id TEXT,
      actor_label TEXT NOT NULL DEFAULT '',
      agent_id TEXT,
      particle_id TEXT,
      output_id TEXT,
      message TEXT NOT NULL DEFAULT '',
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Durable scheduled wakes. A wake is claimed under a lease so two server
  // processes (or a restart mid-cycle) cannot run the same cycle twice;
  // an expired lease is reclaimed and the wake runs again within its
  // bounded attempt budget.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS habitat_wakes (
      id TEXT PRIMARY KEY,
      habitat_id TEXT NOT NULL REFERENCES habitats(id),
      agent_id TEXT NOT NULL REFERENCES habitat_agents(id),
      reason TEXT NOT NULL DEFAULT 'scheduled',
      scheduled_at TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      lease_owner TEXT,
      lease_expires_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_members_user ON habitat_members(user_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_agents_habitat ON habitat_agents(habitat_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_particles_habitat ON habitat_particles(habitat_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_particle_reads_agent ON habitat_particle_reads(agent_id, read_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_outputs_habitat ON habitat_outputs(habitat_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_events_habitat ON habitat_events(habitat_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_wakes_agent ON habitat_wakes(agent_id, scheduled_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_habitat_wakes_due ON habitat_wakes(state, scheduled_at)');

  await db.execute('CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_messages_client_request ON messages(client_request_id)');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_activity_conversation ON activity(conversation_id, started_at DESC)');
}

module.exports = migrate;
