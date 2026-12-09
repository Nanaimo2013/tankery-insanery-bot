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
const { MTC_MAPS } = require('../config/maps');
const wizard = require('../src/ui/wizard');
const matchUI = require('../src/ui/matchUI');

const pick = (d, key, tank, qty) => { (d.vehicles[key] ??= {})[tank.id] = qty; };
const ready = (s, schools, tanks) => {
  const d = draftFor(s, 1, 1, [schools.bc.id], [schools.kuro.id]);
  pick(d, 'H0', tanks.pershing, 2); pick(d, 'E0', tanks.tiger, 1);
  return d;
};
const desc = (config, s, d, opts = {}) => createEmbeds(config).match(s.matches.hydrate(d), { title: 't', ...opts });

test('night battles, no player cap, banned maps, volunteer-blocked schools and notes are saved and loaded', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  assert.deepEqual([d.nightBattles, d.noPlayerCap, d.bannedMaps, d.volunteerBlocked, d.notes], [false, false, [], [], null]);
  Object.assign(d, { nightBattles: true, noPlayerCap: true, bannedMaps: ['chernobyl', 'zone-11'], volunteersMode: 'ALL', volunteerBlocked: [schools.kuro.id], notes: '  No premium ammo.  ' });
  const saved = s.matches.save(d, {});
  assert.deepEqual([saved.nightBattles, saved.noPlayerCap, saved.bannedMaps, saved.volunteerBlocked, saved.notes], [true, true, ['chernobyl', 'zone-11'], [schools.kuro.id], 'No premium ammo.']);
  // volunteers switched off -> the blocked list is dropped; night battles can be turned back off
  Object.assign(saved, { volunteersMode: 'OFF', nightBattles: false });
  const again = s.matches.save(saved, {});
  assert.deepEqual([again.nightBattles, again.volunteerBlocked], [false, []]);
});

test('invalid maps and over-long notes are rejected', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  d.bannedMaps = ['not-a-map'];
  assert.match(s.matches.validate(d).errors.join('\n'), /Unknown map/);
  assert.throws(() => s.matches.save(d, {}), /Unknown map/);
  d.bannedMaps = [];
  d.notes = 'x'.repeat(1001);
  assert.match(s.matches.validate(d).errors.join('\n'), /at most 1000/);
});

test('no player cap: no warning without a tank count; warns when a side brings fewer vehicles than the tank count', () => {
  const { s, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  assert.match(s.matches.validate(d).warnings.join('\n'), /Tanks per side is not set/);
  d.noPlayerCap = true;
  assert.doesNotMatch(s.matches.validate(d).warnings.join('\n'), /Tanks per side is not set/);
  Object.assign(d, { hawkPlayers: 5, eaglePlayers: 5 });
  const w = s.matches.validate(d).warnings.join('\n');
  assert.match(w, /Hawk Republic brings only 2 vehicle\(s\) but the match is set to 5 tanks per side/);
  assert.match(w, /Eagle Federation brings only 1 vehicle/);
});

test('announcement: match info only (no vehicles/equipment); full embed still has them', () => {
  const { s, config, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  Object.assign(d, { nightBattles: true, noPlayerCap: true, bannedMaps: ['chernobyl'], volunteersMode: 'LIMITED', volunteersMax: 1, volunteerBlocked: [schools.bc.id], notes: 'Be nice.' });
  const compact = desc(config, s, d, { compact: true });
  assert.equal(compact.length, 1, 'only the info embed');
  const text = compact[0].toJSON().description;
  assert.match(text, /NIGHT BATTLES\*\*\nYes/);
  assert.match(text, /No player cap/);
  assert.match(text, /TANKS\*\*\n2 vs 1 tanks fighting \(from the loadouts\)/);
  assert.match(text, /BANNED MAPS\*\*\nChernobyl/);
  assert.match(text, /No volunteers from: .*BC Freedom/);
  assert.match(text, /TERMS & NOTES\*\*\nBe nice\./);
  const json = JSON.stringify(compact[0].toJSON());
  assert.doesNotMatch(json, /Pershing|Tiger/);
  assert.ok(!(compact[0].toJSON().fields ?? []).some((f) => /EQUIPMENT/.test(f.name)));

  const full = desc(config, s, d);
  assert.equal(full.length, 3);
  assert.match(JSON.stringify(full.map((e) => e.toJSON())), /Pershing/);
});

test('an explicit tank count wins over the loadout count; night battles = No is shown', () => {
  const { s, config, schools, tanks } = setup();
  const d = ready(s, schools, tanks);
  Object.assign(d, { noPlayerCap: true, hawkPlayers: 5, eaglePlayers: 5 });
  const text = desc(config, s, d, { compact: true })[0].toJSON().description;
  assert.match(text, /TANKS\*\*\n5 vs 5 tanks fighting\n/);
  assert.match(text, /NIGHT BATTLES\*\*\nNo/);
});

test('an old database gets the new match columns and keeps working', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ti-upgrade2-'));
  const file = path.join(dir, 'old.sqlite');
  const cols = /night_battles|no_player_cap|banned_maps|volunteer_blocked_schools|terms_notes/;
  const schema = fs.readFileSync(path.join(__dirname, '../src/database/schema.sql'), 'utf8').split('\n').filter((l) => !cols.test(l)).join('\n');
  const old = new Database(file);
  old.exec(schema);
  old.prepare("INSERT INTO matches (status, referee_id, hawk_count, eagle_count) VALUES ('COMPLETED','555555555555555555',1,1)").run();
  old.close();
  const db = openDatabase(file);
  const names = db.prepare("PRAGMA table_info('matches')").all().map((c) => c.name);
  for (const c of ['night_battles', 'no_player_cap', 'banned_maps', 'volunteer_blocked_schools', 'terms_notes']) assert.ok(names.includes(c), c);
  const row = db.prepare('SELECT * FROM matches').get();
  assert.equal(row.night_battles, null); // older matches: not specified
  assert.equal(row.no_player_cap, 0);
  assert.equal(row.banned_maps, '[]');
  db.close();
  assert.doesNotThrow(() => openDatabase(file).close());
  fs.rmSync(dir, { recursive: true, force: true });
});

// ------------------------------------------------------------------ wizard
test('wizard: night battles, no player cap, banned maps, volunteer-blocked schools and notes', async () => {
  const { s, config, schools } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  let last;
  const mk = (extra) => ({ user: { id: '555555555555555555' }, member: referee, isStringSelectMenu: () => false, update: async (p) => { last = p; }, reply: async (p) => { last = p; }, deferUpdate: async () => {}, replied: false, deferred: false, isMessageComponent: () => true, isModalSubmit: () => false, ...extra });
  const check = (p) => { assert.ok(p.components.length <= 5, `rows ${p.components.length}`); for (const r of p.components) { const c = r.toJSON().components; assert.ok(c.length <= 5); for (const x of c) if (x.options) assert.ok(x.options.length <= 25); } };
  await wizard.start(ctx, mk({}));
  const sid = [...wizard.sessions.keys()].at(-1);
  const st = wizard.sessions.get(sid).state;
  const act = async (action, extra = {}, args = '') => { await wizard.handle(ctx, mk(extra), ['wz', sid, action, ...(args ? [args] : [])]); check(last); return last; };
  const sel = (...v) => ({ values: v });
  await act('fmt', sel('1'));
  await act('sch', sel(String(schools.bc.id)), '0'); await act('next');
  await act('sch', sel(String(schools.kuro.id)), '0'); await act('next');
  assert.equal(st.step, 'rules');

  await act('night'); assert.equal(st.draft.nightBattles, true);
  await act('night'); assert.equal(st.draft.nightBattles, false);
  await act('nocap'); assert.equal(st.draft.noPlayerCap, true);

  await act('next');
  assert.equal(st.step, 'combat');
  await act('next');
  assert.equal(st.step, 'restrictions');
  // volunteers off: no school menu
  let ids = last.components.map((r) => r.toJSON().components[0].custom_id.split(':')[2]);
  assert.ok(ids.includes('maps') && !ids.includes('volblock'));
  await act('maps', sel('chernobyl', 'zone-11', 'bogus'));
  assert.deepEqual(st.draft.bannedMaps, ['chernobyl', 'zone-11']);
  const mapMenu = last.components[0].toJSON().components[0];
  assert.equal(mapMenu.options.length, MTC_MAPS.length);
  assert.deepEqual(mapMenu.options.filter((o) => o.default).map((o) => o.value), ['chernobyl', 'zone-11']);

  // volunteers on -> school menu appears
  st.step = 'rules';
  await act('vol', sel('all'));
  st.step = 'restrictions';
  await act('page', {}, '0');
  ids = last.components.map((r) => r.toJSON().components[0].custom_id.split(':')[2]);
  assert.ok(ids.includes('volblock'));
  await act('volblock', sel(String(schools.bc.id)), '0');
  assert.deepEqual(st.draft.volunteerBlocked, [schools.bc.id]);
  assert.match(JSON.stringify(last.embeds[0].toJSON().fields), /BC Freedom/);
  // switching volunteers off clears the list
  st.step = 'rules'; await act('vol', sel('off')); assert.deepEqual(st.draft.volunteerBlocked, []);
  st.step = 'restrictions';

  // notes
  let modal;
  await act('notes', { showModal: async (m) => { modal = m; } });
  assert.match(modal.data.custom_id, /notesmodal/);
  const fields = (o) => ({ fields: { getTextInputValue: (k) => o[k] } });
  await act('notesmodal', fields({ text: '  No premium ammo  ' })); assert.equal(st.draft.notes, 'No premium ammo');
  await assert.rejects(act('notesmodal', fields({ text: 'x'.repeat(1001) })), /at most 1000/);
  await act('clearnotes'); assert.equal(st.draft.notes, null);

  // any school can be blocked, also ones that are not playing in this match; the list survives a format change
  st.draft.volunteersMode = 'ALL'; st.draft.volunteerBlocked = [];
  st.step = 'restrictions';
  const menu = (await act('page', {}, '0')).components.map((r) => r.toJSON().components[0]).find((c) => c.custom_id.includes(':volblock'));
  const offered = menu.options.map((o) => Number(o.value));
  assert.ok(offered.includes(schools.saun.id) && offered.includes(schools.bc.id) && offered.includes(schools.kuro.id));
  await act('volblock', sel(String(schools.saun.id)), '0');
  assert.deepEqual(st.draft.volunteerBlocked, [schools.saun.id]); // Saunders is not one of the two playing schools
  await act('fmt', sel('1')); assert.deepEqual(st.draft.volunteerBlocked, [schools.saun.id]);

  // review has a shortcut to the new step
  st.step = 'review';
  await act('editrestr'); assert.equal(st.step, 'restrictions'); assert.equal(st.returnTo, 'review');
  await act('next'); assert.equal(st.step, 'review');
});

// ------------------------------------------------------------------ send full match
function fakeInteraction({ member, canSee = true, botCanPost = true, channels = {} } = {}) {
  const sent = [];
  const channel = {
    id: '123456789012345678', isTextBased: () => true, isDMBased: () => false, isThread: () => true, archived: false,
    permissionsFor: (who) => ({ has: () => (who === 'BOT' ? botCanPost : canSee) }),
    send: async (p) => { sent.push(p); return { id: '9', url: 'https://discord.test/m', channelId: '123456789012345678' }; },
    ...channels,
  };
  return {
    sent,
    i: { user: { id: '555555555555555555', username: 'ref' }, member: member ?? referee, guild: { channels: { fetch: async (id) => (id === channel.id ? channel : null) }, members: { me: 'BOT' } } },
  };
}

test('send full match: posts loadouts + equipment to the chosen channel and never before finalize', async () => {
  const { s, config, schools, tanks } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  const saved = s.matches.save(ready(s, schools, tanks), {});
  const fake = fakeInteraction();
  fake.i.member = Object.assign({}, referee);
  const channel = await fake.i.guild.channels.fetch('123456789012345678');
  channel.permissionsFor = () => ({ has: () => true });

  await assert.rejects(matchUI.sendFullMatch(ctx, fake.i, saved.id, '123456789012345678'), /Finalize the match first/);
  s.matches.finalize(saved.id, { id: saved.refereeId, member: referee });

  await assert.rejects(matchUI.sendFullMatch(ctx, fake.i, saved.id, 'hello'), /not a thread ID/);
  await assert.rejects(matchUI.sendFullMatch(ctx, fake.i, saved.id, '999999999999999999'), /could not find a thread/);

  const msg = await matchUI.sendFullMatch(ctx, fake.i, saved.id, '<#123456789012345678>'); // thread mention is accepted
  assert.equal(msg.channelId, '123456789012345678');
  assert.equal(fake.sent.length, 1);
  assert.equal(fake.sent[0].embeds.length, 3);
  assert.match(JSON.stringify(fake.sent[0].embeds.map((e) => e.toJSON())), /Pershing/);
  assert.deepEqual(fake.sent[0].allowedMentions, { parse: [] });
});

test('send full match: refuses threads the sender cannot post in, or the bot cannot post in', async () => {
  const { s, config, schools, tanks } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  const saved = s.matches.save(ready(s, schools, tanks), {});
  s.matches.finalize(saved.id, { id: saved.refereeId, member: referee });
  const mk = (senderOk, botOk) => {
    const sent = [];
    const channel = { id: '123456789012345678', isTextBased: () => true, isDMBased: () => false, isThread: () => true, permissionsFor: (who) => ({ has: () => (who === 'BOT' ? botOk : senderOk) }), send: async (p) => { sent.push(p); return { url: 'u', channelId: '1' }; } };
    return { sent, i: { user: { id: '555555555555555555' }, member: referee, guild: { channels: { fetch: async () => channel }, members: { me: 'BOT' } } } };
  };
  const a = mk(false, true);
  await assert.rejects(matchUI.sendFullMatch(ctx, a.i, saved.id, '123456789012345678'), /cannot send messages in that thread yourself/);
  const b = mk(true, false);
  await assert.rejects(matchUI.sendFullMatch(ctx, b.i, saved.id, '123456789012345678'), /missing permission/);
  assert.equal(a.sent.length + b.sent.length, 0);
});

test('send full match: a normal channel ID is refused, an archived thread is reopened', async () => {
  const { s, config, schools, tanks } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  const saved = s.matches.save(ready(s, schools, tanks), {});
  s.matches.finalize(saved.id, { id: saved.refereeId, member: referee });
  const sent = []; let unarchived = 0;
  const base = { id: '123456789012345678', isTextBased: () => true, isDMBased: () => false, permissionsFor: () => ({ has: () => true }), send: async (p) => { sent.push(p); return { url: 'u', channelId: '123456789012345678' }; } };
  const mk = (ch) => ({ user: { id: '555555555555555555' }, member: referee, guild: { channels: { fetch: async () => ch }, members: { me: 'BOT' } } });
  await assert.rejects(matchUI.sendFullMatch(ctx, mk({ ...base, isThread: () => false }), saved.id, '123456789012345678'), /channel, not a thread/);
  assert.equal(sent.length, 0);
  await matchUI.sendFullMatch(ctx, mk({ ...base, isThread: () => true, archived: true, setArchived: async () => { unarchived++; } }), saved.id, '123456789012345678');
  assert.equal(unarchived, 1);
  assert.equal(sent.length, 1);
});

test('referee panel: Send full match appears only once the match is finalized', () => {
  const { s, config, schools, tanks } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  const saved = s.matches.save(ready(s, schools, tanks), {});
  const ids = (id) => matchUI.viewPayload(ctx, id, referee, '555555555555555555').components.flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
  assert.ok(!ids(saved.id).some((x) => x.startsWith('mt:sendfull:')));
  s.matches.finalize(saved.id, { id: saved.refereeId, member: referee });
  assert.ok(ids(saved.id).includes(`mt:sendfull:${saved.id}`));
  const out = matchUI.viewPayload(ctx, saved.id, referee, '555555555555555555');
  assert.ok(out.components.length <= 5);
});

test('public announcement embeds contain no vehicles or equipment', () => {
  const { s, config, schools, tanks } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  const saved = s.matches.save(ready(s, schools, tanks), {});
  s.matches.finalize(saved.id, { id: saved.refereeId, member: referee });
  const ann = matchUI.announceEmbeds(ctx, saved.id);
  assert.equal(ann.length, 1);
  assert.doesNotMatch(JSON.stringify(ann.map((e) => e.toJSON())), /Pershing|Tiger|Binoculars|RemoveVehicle/);
  assert.equal(matchUI.fullMatchEmbeds(ctx, saved.id).length, 3);
});
