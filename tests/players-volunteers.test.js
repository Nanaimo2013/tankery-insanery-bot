'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { setup, draftFor, referee } = require('./helpers');
const { createEmbeds } = require('../src/utils/embeds');
const { openDatabase } = require('../src/database/database');
const { VOLUNTEER_MODES, volunteerLabel, playersLabel } = require('../config/matches');

function pick(d, key, tank, qty) { (d.vehicles[key] ??= {})[tank.id] = qty; }
const ready = (s, schools, tanks) => {
  const d = draftFor(s, 1, 1, [schools.bc.id], [schools.kuro.id]);
  pick(d, 'H0', tanks.pershing, 2); pick(d, 'E0', tanks.tiger, 1);
  return d;
};

test('players per side: 5v5, 1v1, uneven and big matches are valid; 0 and over the cap are not', () => {
  const { s } = setup();
  for (const [a, b] of [[5, 5], [1, 1], [4, 6], [10, 10], [50, 50]]) assert.doesNotThrow(() => s.matches.validatePlayers(a, b), `${a}v${b}`);
  assert.throws(() => s.matches.validatePlayers(0, 5), /Hawk Republic must have between 1 and 50/);
  assert.throws(() => s.matches.validatePlayers(5, 51), /Eagle Federation must have between 1 and 50/);
  assert.throws(() => s.matches.validatePlayers(2.5, 5), /player/);
});

test('MAX_PLAYERS_PER_SIDE is configurable', () => {
  const { s } = setup({ MAX_PLAYERS_PER_SIDE: '8' });
  assert.doesNotThrow(() => s.matches.validatePlayers(8, 8));
  assert.throws(() => s.matches.validatePlayers(9, 8), /between 1 and 8/);
});

test('players and volunteers are saved and loaded (OFF / LIMITED / ALL)', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  assert.equal(d.volunteersMode, VOLUNTEER_MODES.OFF); // new drafts: volunteers not allowed
  assert.equal(d.hawkPlayers, null);

  Object.assign(d, { hawkPlayers: 5, eaglePlayers: 5, volunteersMode: 'LIMITED', volunteersMax: 1 });
  let saved = s.matches.save(d, {});
  assert.deepEqual([saved.hawkPlayers, saved.eaglePlayers, saved.volunteersMode, saved.volunteersMax], [5, 5, 'LIMITED', 1]);

  Object.assign(saved, { hawkPlayers: 4, eaglePlayers: 6, volunteersMode: 'ALL', volunteersMax: 3 });
  saved = s.matches.save(saved, {});
  assert.deepEqual([saved.hawkPlayers, saved.eaglePlayers, saved.volunteersMode, saved.volunteersMax], [4, 6, 'ALL', null]); // cap is dropped when not LIMITED

  Object.assign(saved, { volunteersMode: 'OFF' });
  saved = s.matches.save(saved, {});
  assert.deepEqual([saved.volunteersMode, saved.volunteersMax], ['OFF', null]);
});

test('volunteer rules are validated', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  Object.assign(d, { hawkPlayers: 5, eaglePlayers: 5, volunteersMode: 'LIMITED', volunteersMax: null });
  assert.match(s.matches.validate(d).errors.join('\n'), /volunteer limit/);
  assert.throws(() => s.matches.save(d, {}), /volunteer limit/);
  d.volunteersMax = 1;
  assert.deepEqual(s.matches.validate(d).errors, []);
  d.volunteersMode = 'SOMETHING';
  assert.match(s.matches.validate(d).errors.join('\n'), /off, limited or open to all/);
});

test('players not set is only a warning; fewer players than schools is a warning', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  let v = s.matches.validate(d);
  assert.deepEqual(v.errors, []);
  assert.match(v.warnings.join('\n'), /Players per side is not set/);

  const two = draftFor(s, 2, 1, [schools.bc.id, schools.saun.id], [schools.kuro.id]);
  pick(two, 'H0', tanks.pershing, 1); pick(two, 'H1', tanks.pershing, 1); pick(two, 'E0', tanks.tiger, 1);
  Object.assign(two, { hawkPlayers: 1, eaglePlayers: 1 });
  v = s.matches.validate(two);
  assert.deepEqual(v.errors, []);
  assert.match(v.warnings.join('\n'), /Hawk Republic has 2 schools but only 1 player/);
});

test('players and volunteers never change the MTC JSON', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  const before = JSON.stringify(s.matches.buildLoadout(d));
  Object.assign(d, { hawkPlayers: 5, eaglePlayers: 5, volunteersMode: 'ALL' });
  assert.equal(JSON.stringify(s.matches.buildLoadout(d)), before);
  const saved = s.matches.save(d, {});
  assert.equal(s.matches.finalize(saved.id, { id: d.refereeId, member: referee }).status, 'READY');
});

test('the announcement shows players and volunteers', () => {
  const { s, config, schools, tanks } = setup();
  const embeds = createEmbeds(config);
  const d = ready(s, schools, tanks);
  const text = (x) => embeds.match(s.matches.hydrate(x), { title: 't' })[0].toJSON().description;

  assert.doesNotMatch(text(d), /PLAYERS/); // not set yet
  Object.assign(d, { hawkPlayers: 5, eaglePlayers: 5, volunteersMode: 'LIMITED', volunteersMax: 1 });
  assert.match(text(d), /PLAYERS\*\*\n5 vs 5 fighting/);
  assert.match(text(d), /VOLUNTEERS\*\*\nUp to 1 per school/);
  Object.assign(d, { volunteersMode: 'ALL' });
  assert.match(text(d), /Open to all/);
  Object.assign(d, { volunteersMode: 'OFF' });
  assert.match(text(d), /Not allowed/);
});

test('labels', () => {
  assert.equal(volunteerLabel('OFF'), 'Not allowed');
  assert.equal(volunteerLabel('LIMITED', 2), 'Up to 2 per school');
  assert.equal(volunteerLabel('ALL'), 'Open to all (no limit)');
  assert.equal(playersLabel(5, 5), '5 vs 5');
  assert.equal(playersLabel(null, null), 'Not set');
});

test('an existing database from before this update is upgraded in place (matches keep working)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ti-upgrade-'));
  const file = path.join(dir, 'old.sqlite');
  const schema = fs.readFileSync(path.join(__dirname, '../src/database/schema.sql'), 'utf8')
    .split('\n').filter((l) => !/hawk_players|eagle_players|volunteers_mode|volunteers_max/.test(l)).join('\n');
  const old = new Database(file);
  old.exec(schema);
  old.prepare("INSERT INTO matches (status, referee_id, hawk_count, eagle_count) VALUES ('COMPLETED','555555555555555555',1,1)").run();
  assert.ok(!old.prepare("PRAGMA table_info('matches')").all().some((c) => c.name === 'hawk_players'));
  old.close();

  const db = openDatabase(file);
  const cols = db.prepare("PRAGMA table_info('matches')").all().map((c) => c.name);
  for (const c of ['hawk_players', 'eagle_players', 'volunteers_mode', 'volunteers_max']) assert.ok(cols.includes(c), c);
  const row = db.prepare('SELECT * FROM matches').get();
  assert.equal(row.hawk_players, null);
  assert.equal(row.volunteers_mode, null); // older matches: not specified
  db.close();
  assert.doesNotThrow(() => openDatabase(file).close()); // idempotent
  fs.rmSync(dir, { recursive: true, force: true });
});
