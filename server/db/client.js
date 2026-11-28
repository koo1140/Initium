const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { createClient } = require('@libsql/client');

// Initium stores accounts, sessions, conversations and messages locally.
// INITIUM_DATABASE_URL may point at another libSQL database when needed.
const databasePath = path.join(__dirname, '..', '..', 'data', 'initium.db');
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const url = (process.env.INITIUM_DATABASE_URL || pathToFileURL(databasePath).href).trim();
const db = createClient({ url });
db.isConfigured = true;
module.exports = db;
