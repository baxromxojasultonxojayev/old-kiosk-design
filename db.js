const Database = require("better-sqlite3");
const path = require("path");

const dbPath = path.join(__dirname, "db", "database.sqlite");
const db = new Database(dbPath);

db.prepare(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL
  )
`).run();

module.exports = db;