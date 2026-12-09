/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

// Usage: npm run add:schools
// ADD-ONLY update from data/seed: adds vehicles that are missing from the catalogue and schools that are not in the database yet
// (e.g. Blue Division High School). Schools that already exist are skipped completely, so nothing is deleted, overwritten or reset
// - existing loadouts, quantities, camos, decals, matches and settings stay exactly as they are.
// The database is copied to ./backups first. STOP THE BOT BEFORE RUNNING THIS (SQLite file is shared), then start it again.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../config/config');
const { createServices } = require('../src/services');
const { SEED_DIR, importTanks, readTankFile } = require('../src/database/seed');
const { fileStamp } = require('../src/utils/formatters');

const config = loadConfig(process.env, { discord: false });
const file = config.databasePath;

if (file !== ':memory:' && fs.existsSync(file)) {
  fs.mkdirSync(config.backups.dir, { recursive: true });
  const dest = path.join(config.backups.dir, `pre-add-schools-${fileStamp()}.sqlite`);
  fs.copyFileSync(file, dest);
  console.log(`Database copied to ${dest}`);
}

const services = createServices(config);

// 1) Vehicles: importTanks only inserts names that do not exist yet.
const tanks = importTanks(services, readTankFile(path.join(SEED_DIR, 'tanks.txt')));
console.log('Vehicles  :', tanks);

// 2) Schools: only the ones whose name is not in the database yet.
const seed = JSON.parse(fs.readFileSync(path.join(SEED_DIR, 'schools.json'), 'utf8'));
const existing = new Set(services.db.prepare('SELECT name FROM schools').all().map((r) => r.name.toLowerCase()));
const fresh = seed.schools.filter((s) => !existing.has(s.name.toLowerCase()));
if (!fresh.length) {
  console.log('Schools   : nothing to add - every school in data/seed/schools.json already exists.');
} else {
  const res = services.loadouts.importData({ ...seed, schools: fresh }, { replace: false, actor: null });
  console.log('Schools   :', res);
  console.log('Added     :', fresh.map((s) => s.name).join(', '));
}

services.db.close();
