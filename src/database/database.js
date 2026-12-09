/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { DEFAULT_ALLOWED_ERAS } = require('../../config/mtc');

const SCHEMA_FILE = path.join(__dirname, 'schema.sql');
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

class DatabaseVersionError extends Error {}

/** Databases made by v1.0 (Side A/B matches) cannot be upgraded in place - they must be re-seeded. */
function assertCompatible(db) {
  const cols = db.prepare("PRAGMA table_info('matches')").all().map((c) => c.name);
  if (cols.length && !cols.includes('hawk_count')) {
    throw new DatabaseVersionError(
      'This database was created by an older version of Tankery Insanery (Side A/B matches).\n' +
        'Run `npm run reseed` once: it backs the old file up, then rebuilds the database with the correct schools and loadouts.',
    );
  }
}

/** Open (and create/upgrade) the SQLite database. Pass ':memory:' for tests. */
function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  if (file !== ':memory:') db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  try {
    assertCompatible(db);
  } catch (err) {
    db.close();
    throw err;
  }
  allowThirdSide(db);
  db.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  ensureColumns(db);
  runMigrations(db);
  seedDefaultConfig(db);
  return db;
}

/** Columns added after v1.1 - CREATE TABLE IF NOT EXISTS never adds them to an existing database, so do it here (idempotent). */
const ADDED_COLUMNS = [
  ['matches', 'hawk_players', 'INTEGER'],
  ['matches', 'eagle_players', 'INTEGER'],
  ['matches', 'volunteers_mode', 'TEXT'],
  ['matches', 'volunteers_max', 'INTEGER'],
  ['matches', 'night_battles', 'INTEGER'],
  ['matches', 'no_player_cap', 'INTEGER NOT NULL DEFAULT 0'],
  ['matches', 'banned_maps', "TEXT NOT NULL DEFAULT '[]'"],
  ['matches', 'volunteer_blocked_schools', "TEXT NOT NULL DEFAULT '[]'"],
  ['matches', 'terms_notes', 'TEXT'],
  ['matches', 'lending_allowed', 'INTEGER NOT NULL DEFAULT 0'],
  ['matches', 'round_mode', "TEXT NOT NULL DEFAULT 'MIXED'"],
  ['matches', 'soft_lock', 'INTEGER NOT NULL DEFAULT 0'],
  ['matches', 'mode', "TEXT NOT NULL DEFAULT 'STANDARD'"],
  ['matches', 'schwalben_count', 'INTEGER NOT NULL DEFAULT 0'],
  ['matches', 'schwalben_players', 'INTEGER'],
  ['matches', 'schwalben_wins', 'INTEGER NOT NULL DEFAULT 0'],
];

/**
 * Free-for-all matches add a third team ('S'). Databases made before that have CHECK constraints that only allow 'H'/'E'
 * (match_teams.side, matches.winner) and SQLite cannot change a CHECK in place, so those two tables are rebuilt once with the
 * wider constraints. Every row (and id) is copied unchanged. Runs before schema.sql; a brand-new database needs nothing.
 */
function allowThirdSide(db) {
  const create = (name) => db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)?.sql ?? '';
  const need = ['match_teams', 'matches'].filter((t) => create(t) && !create(t).includes("'S'"));
  if (!need.length) return;
  db.pragma('foreign_keys = OFF'); // so dropping the old table does not cascade into match_vehicles / match_equipment
  try {
    db.transaction(() => {
      for (const t of need) {
        const cols = db.prepare(`PRAGMA table_info('${t}')`).all().map((c) => `"${c.name}"`).join(', ');
        const widened = create(t)
          .replace("IN ('H','E','DRAW')", "IN ('H','E','S','DRAW')")
          .replace("IN ('H','E')", "IN ('H','E','S')")
          .replace(new RegExp(`^CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?["\`]?${t}["\`]?`, 'i'), `CREATE TABLE ${t}__new`);
        db.exec(widened);
        db.exec(`INSERT INTO ${t}__new (${cols}) SELECT ${cols} FROM ${t}`);
        db.exec(`DROP TABLE ${t}`);
        db.exec(`ALTER TABLE ${t}__new RENAME TO ${t}`);
      }
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`Upgrading the match tables left ${broken.length} broken reference(s); nothing was changed.`);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

function ensureColumns(db) {
  for (const [table, column, type] of ADDED_COLUMNS) {
    const have = db.prepare(`PRAGMA table_info('${table}')`).all().some((c) => c.name === column);
    if (!have) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

function runMigrations(db) {
  if (!fs.existsSync(MIGRATIONS_DIR)) return;
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(f);
    })();
  }
}

function seedDefaultConfig(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO bot_config (key, value) VALUES (?, ?)');
  ins.run('allowed_eras', JSON.stringify(DEFAULT_ALLOWED_ERAS));
}

module.exports = { openDatabase, DatabaseVersionError };
