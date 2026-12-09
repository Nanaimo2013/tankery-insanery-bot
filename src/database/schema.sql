-- Tankery Insanery - MTC Match Manager
-- Copyright © Nan's Studio's
-- All rights reserved.

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bot_config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tanks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  display_name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name_id         TEXT NOT NULL,
  nation          TEXT,
  era             TEXT NOT NULL CHECK (era IN ('WWI','WWII','COLD_WAR','MODERN')),
  vehicle_type    TEXT,
  tier            INTEGER NOT NULL DEFAULT 1 CHECK (tier >= 0),
  year_introduced INTEGER,
  is_ww1          INTEGER NOT NULL DEFAULT 0,
  is_ww2          INTEGER NOT NULL DEFAULT 0,
  is_cold_war     INTEGER NOT NULL DEFAULT 0,
  is_modern       INTEGER NOT NULL DEFAULT 0,
  enabled         INTEGER NOT NULL DEFAULT 1,
  needs_review    INTEGER NOT NULL DEFAULT 0,
  aliases         TEXT NOT NULL DEFAULT '[]',
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tanks_name_id ON tanks(name_id);
CREATE INDEX IF NOT EXISTS idx_tanks_era ON tanks(era);

CREATE TABLE IF NOT EXISTS equipment (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  name_id      TEXT NOT NULL,
  class_name   TEXT NOT NULL CHECK (class_name IN ('Infantry','Crewman','Engineer')),
  slot         TEXT NOT NULL CHECK (slot IN ('Primary','Secondary','Tertiary','PassiveTools')),
  tier         INTEGER NOT NULL DEFAULT 1 CHECK (tier >= 0),
  enabled      INTEGER NOT NULL DEFAULT 1,
  needs_review INTEGER NOT NULL DEFAULT 0,
  aliases      TEXT NOT NULL DEFAULT '[]',
  notes        TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (name_id, class_name, slot)
);

CREATE TABLE IF NOT EXISTS schools (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  name                 TEXT NOT NULL UNIQUE COLLATE NOCASE,
  short_name           TEXT,
  country              TEXT,
  description          TEXT,
  discord_role_id      TEXT,
  enabled              INTEGER NOT NULL DEFAULT 1,
  decals               TEXT NOT NULL DEFAULT '[]',
  special_requirements TEXT NOT NULL DEFAULT '[]',
  notes                TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS school_tanks (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id               INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  tank_id                 INTEGER NOT NULL REFERENCES tanks(id) ON DELETE RESTRICT,
  quantity                INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  quantity_needs_review   INTEGER NOT NULL DEFAULT 0,
  special_requirements    TEXT,
  notes                   TEXT,
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (school_id, tank_id)
);

CREATE TABLE IF NOT EXISTS school_equipment (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id    INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  UNIQUE (school_id, equipment_id)
);

CREATE TABLE IF NOT EXISTS school_camos (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  camo_name TEXT NOT NULL COLLATE NOCASE,
  UNIQUE (school_id, camo_name)
);

CREATE TABLE IF NOT EXISTS matches (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  status               TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','READY','ACTIVE','COMPLETED','CANCELLED')),
  referee_id           TEXT NOT NULL,
  hawk_count           INTEGER NOT NULL CHECK (hawk_count >= 1),
  eagle_count          INTEGER NOT NULL CHECK (eagle_count >= 1),
  tier_cap             INTEGER CHECK (tier_cap IS NULL OR tier_cap >= 1),   -- NULL = no tier limit
  full_loadout         INTEGER NOT NULL DEFAULT 0,                          -- 1 = every school brings its whole (tier-limited) loadout
  hawk_players         INTEGER,                                             -- players fighting for Hawk Republic (NULL = not set)
  eagle_players        INTEGER,                                             -- players fighting for Eagle Federation (NULL = not set)
  volunteers_mode      TEXT,                                                -- OFF | LIMITED | ALL (NULL = not specified, older matches)
  volunteers_max       INTEGER,                                             -- per-school cap when volunteers_mode = LIMITED
  night_battles        INTEGER,                                             -- 1 = night battles, 0 = day only (NULL = not specified, older matches)
  no_player_cap        INTEGER NOT NULL DEFAULT 0,                          -- 1 = any number of players may join; the tanks are the limit
  banned_maps          TEXT NOT NULL DEFAULT '[]',                          -- JSON array of MTC map keys that must not be played
  volunteer_blocked_schools TEXT NOT NULL DEFAULT '[]',                     -- JSON array of school ids that may not send volunteers
  terms_notes          TEXT,                                                -- free-text terms / notes for the match
  scheduled_at         INTEGER,                                             -- unix seconds (UTC); Discord renders it per viewer
  timezone             TEXT,                                                -- zone the referee typed the time in (informational)
  hawk_wins            INTEGER NOT NULL DEFAULT 0 CHECK (hawk_wins >= 0),
  eagle_wins           INTEGER NOT NULL DEFAULT 0 CHECK (eagle_wins >= 0),
  winner               TEXT CHECK (winner IS NULL OR winner IN ('H','E','S','DRAW')),
  lending_allowed      INTEGER NOT NULL DEFAULT 0,                          -- may schools lend tanks to each other in this match? (default: no)
  round_mode           TEXT NOT NULL DEFAULT 'MIXED',                       -- MIXED (elimination + 1 flag round) | ELIMINATION | FLAG
  soft_lock            INTEGER NOT NULL DEFAULT 0,                          -- tanks per side may grow up to the soft-lock maximum
  mode                 TEXT NOT NULL DEFAULT 'STANDARD',                    -- STANDARD | FFA (free for all: Hawk vs Eagle vs Schwalbenheim, Dustbowl II only)
  schwalben_count      INTEGER NOT NULL DEFAULT 0,
  schwalben_players    INTEGER,
  schwalben_wins       INTEGER NOT NULL DEFAULT 0,
  announce_channel_id  TEXT,
  announce_message_id  TEXT,
  loadout_channel_id   TEXT,
  loadout_message_id   TEXT,
  loadout_json         TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
  finalized_at         TEXT,
  started_at           TEXT,
  completed_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
CREATE INDEX IF NOT EXISTS idx_matches_referee ON matches(referee_id);

CREATE TABLE IF NOT EXISTS match_teams (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id  INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  side      TEXT NOT NULL CHECK (side IN ('H','E','S')),
  slot      INTEGER NOT NULL,
  school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  UNIQUE (match_id, side, slot)
);

CREATE TABLE IF NOT EXISTS match_vehicles (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id  INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id   INTEGER NOT NULL REFERENCES match_teams(id) ON DELETE CASCADE,
  school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  tank_id   INTEGER NOT NULL REFERENCES tanks(id) ON DELETE RESTRICT,
  name_id   TEXT NOT NULL,
  tier      INTEGER NOT NULL DEFAULT 1,
  quantity  INTEGER NOT NULL CHECK (quantity >= 1),
  UNIQUE (match_id, team_id, tank_id)
);

-- scope 'ALL' = overall equipment (everyone); otherwise a team key such as 'H0' or 'E1'.
CREATE TABLE IF NOT EXISTS match_equipment (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id     INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  scope        TEXT NOT NULL DEFAULT 'ALL',
  equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE RESTRICT,
  name_id      TEXT NOT NULL,
  class_name   TEXT NOT NULL,
  slot         TEXT NOT NULL,
  tier         INTEGER NOT NULL DEFAULT 1,
  UNIQUE (match_id, scope, equipment_id)
);

CREATE TABLE IF NOT EXISTS user_prefs (
  user_id    TEXT PRIMARY KEY,
  timezone   TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   TEXT,
  actor_tag  TEXT,
  category   TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT,
  details    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

-- /bite (owner-only): how many times one user has bitten another.
CREATE TABLE IF NOT EXISTS bites (
  biter_id   TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (biter_id, target_id)
);

-- ---------------------------------------------------------------------------------------------------------------
-- Google Sheet sync (v1.2): prices and school finances. These tables are a cache of the sheet - they are
-- replaced wholesale on every sync, so nothing here is ever edited by hand.
-- ---------------------------------------------------------------------------------------------------------------

-- One row per bot vehicle that could be matched to a row of the "Market calculations" tab.
CREATE TABLE IF NOT EXISTS tank_prices (
  tank_id        INTEGER PRIMARY KEY REFERENCES tanks(id) ON DELETE CASCADE,
  sheet_name     TEXT NOT NULL,
  market_price   REAL NOT NULL,          -- what the vehicle is worth: base price, or required tank + upgrade for upgrade vehicles
  buy_price      REAL,                   -- price to buy from the JSF with the normal 10% tax (upgrade vehicles: base + upgrade, no tax)
  sell_price     REAL,                   -- what the JSF pays when a school sells it (after the 15% / 35% cut)
  is_upgrade     INTEGER NOT NULL DEFAULT 0,
  required_tank  TEXT,                   -- upgrade vehicles: the vehicle that has to be owned first
  upgrade_cost   REAL,
  in_stock       TEXT,                   -- number, 'always', 'not available'...
  sheet_tier     TEXT,
  sheet_updated  TEXT,                   -- the "Last updated" cell
  synced_at      INTEGER NOT NULL
);

-- Equipment prices; equipment_id NULL + key 'camo' is the price of one camouflage.
CREATE TABLE IF NOT EXISTS equipment_prices (
  key          TEXT PRIMARY KEY,
  equipment_id INTEGER REFERENCES equipment(id) ON DELETE CASCADE,
  sheet_name   TEXT NOT NULL,
  price        REAL NOT NULL,
  buy_price    REAL,
  sell_price   REAL,
  synced_at    INTEGER NOT NULL
);

-- One row per school from the "School calculations" tab.
CREATE TABLE IF NOT EXISTS school_finances (
  school_id          INTEGER PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
  sheet_name         TEXT NOT NULL,
  balance            REAL NOT NULL,      -- "new Budget": the money the school has right now
  past_balance       REAL,               -- "past Budget": before the latest update
  period_spent       REAL,               -- "Total cost" in the school's own block
  period_earned      REAL,               -- "Total earning" in the school's own block
  last_update        TEXT,               -- date text from the school's block
  barred_restock     INTEGER NOT NULL DEFAULT 0,
  barred_betting     INTEGER NOT NULL DEFAULT 0,
  tax_exempt         INTEGER NOT NULL DEFAULT 0,
  evaded_tax         INTEGER NOT NULL DEFAULT 0,
  betting_probability TEXT,
  synced_at          INTEGER NOT NULL
);
