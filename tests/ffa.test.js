'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setup, member, admin, REF } = require('./helpers');
const { createEmbeds } = require('../src/utils/embeds');
const { MatchService, winnerOf } = require('../src/services/MatchService');
const { openDatabase } = require('../src/database/database');
const { SIDES } = require('../config/matches');

const referee = member(REF);

/** Free-for-all draft: Hawk = BC, Eagle = Kuromorimine, Schwalbenheim = Saunders. */
function ffaDraft({ s, schools, tanks }) {
  const d = s.matches.newFfaDraft(REF);
  d.hawk = [schools.bc.id];
  d.eagle = [schools.kuro.id];
  d.schwalben = [schools.saun.id];
  d.vehicles = { H0: { [tanks.pershing.id]: 1 }, E0: { [tanks.tiger.id]: 1 }, S0: { [tanks.t60.id]: 1 } };
  d.hawkPlayers = d.eaglePlayers = d.schwalbenPlayers = 1;
  return d;
}
const ref = (d) => ({ id: REF, member: referee });

test('winnerOf: most round wins takes it, a tie for the most is a draw', () => {
  assert.equal(winnerOf({ h: 2, e: 1, s: 0 }, true), 'H');
  assert.equal(winnerOf({ h: 0, e: 1, s: 3 }, true), 'S');
  assert.equal(winnerOf({ h: 2, e: 2, s: 1 }, true), 'DRAW');
  assert.equal(winnerOf({ h: 1, e: 1, s: 1 }, true), 'DRAW');
  assert.equal(winnerOf({ h: 0, e: 0, s: 5 }, false), 'DRAW'); // standard matches never look at Schwalbenheim
});

test('a free-for-all draft is 1v1v1 on Dustbowl II and validates', () => {
  const ctx = setup();
  const d = ffaDraft(ctx);
  assert.equal(d.mode, 'FFA');
  assert.deepEqual([d.hawkCount, d.eagleCount, d.schwalbenCount], [1, 1, 1]);
  const v = ctx.s.matches.validate(d, { member: referee });
  assert.deepEqual(v.errors, []);
  assert.equal(ctx.s.matches.hydrate(d).mapKey, 'dustbowl-ii');
  assert.match(ctx.s.matches.title(d), /vs .* vs /);
});

test('free for all rules: three different schools, a school for every team, no banned maps, no custom sizes', () => {
  const ctx = setup();
  const { s, schools } = ctx;
  let d = ffaDraft(ctx);
  d.schwalben = [schools.bc.id]; // same school as Hawk
  assert.ok(s.matches.validate(d, { member: referee }).errors.some((e) => /more than once/.test(e)));
  d = ffaDraft(ctx);
  d.schwalben = [];
  assert.ok(s.matches.validate(d, { member: referee }).errors.some((e) => /Schwalbenheim Kingdom has no school/.test(e)));
  d = ffaDraft(ctx);
  d.bannedMaps = ['chernobyl'];
  assert.ok(s.matches.validate(d, { member: referee }).errors.some((e) => /only played on Dustbowl II/.test(e)));
  assert.throws(() => s.matches.validateTeamCounts(2, 1, 1, true), /1 school each/);
  const std = s.matches.newDraft(REF, 1, 1);
  std.schwalben = [schools.saun.id];
  assert.ok(s.matches.validate(std, { member: referee }).errors.some((e) => /only plays in free-for-all/.test(e)));
});

test('save/load round-trips a free for all, and a draft can switch back to standard', () => {
  const ctx = setup();
  const { s, schools } = ctx;
  const saved = s.matches.save(ffaDraft(ctx), {});
  assert.equal(saved.mode, 'FFA');
  assert.deepEqual([saved.hawk, saved.eagle, saved.schwalben], [[schools.bc.id], [schools.kuro.id], [schools.saun.id]]);
  assert.equal(saved.schwalbenPlayers, 1);
  assert.deepEqual(saved.bannedMaps, []);
  assert.deepEqual(Object.keys(saved.vehicles).sort(), ['E0', 'H0', 'S0']);
  const back = s.matches.load(saved.id);
  Object.assign(back, { mode: 'STANDARD', schwalben: [], schwalbenCount: 0, schwalbenPlayers: null, vehicles: { H0: back.vehicles.H0, E0: back.vehicles.E0 } });
  const again = s.matches.save(back, {});
  assert.equal(again.mode, 'STANDARD');
  assert.deepEqual(again.schwalben, []);
});

test('MTC JSON has a third team section for a free for all and is unchanged for standard matches', () => {
  const ctx = setup();
  const { s } = ctx;
  const d = ffaDraft(ctx);
  const json = s.matches.buildLoadout(d);
  assert.ok(s.mtc.validateShape(json).valid, JSON.stringify(s.mtc.validateShape(json).errors));
  assert.deepEqual(Object.keys(json.Vehicles.TeamSpecificLoadout).sort(), [SIDES.E.name, SIDES.H.name, SIDES.S.name].sort());
  assert.ok(json.WeaponClasses[SIDES.S.name]);
  const std = s.matches.newDraft(REF, 1, 1);
  Object.assign(std, { hawk: d.hawk, eagle: d.eagle, vehicles: { H0: d.vehicles.H0, E0: d.vehicles.E0 } });
  const sj = s.matches.buildLoadout(std);
  assert.deepEqual(Object.keys(sj.WeaponClasses).filter((k) => k.includes('Schwalben')), []);
  assert.equal(sj.Vehicles.TeamSpecificLoadout[SIDES.S.name], undefined);
  assert.ok(s.mtc.validateShape(sj).valid);
});

test('lifecycle: three-way rounds, winner and draw', () => {
  const ctx = setup();
  const { s } = ctx;
  const play = (rounds) => {
    const saved = s.matches.save(ffaDraft(ctx), {});
    const m = s.matches.finalize(saved.id, ref());
    s.matches.start(m.id, ref());
    s.matches.setRounds(m.id, rounds, ref());
    return s.matches.complete(m.id, ref());
  };
  const a = play({ hawk: 1, eagle: 0, schwalben: 3 });
  assert.equal(a.winner, 'S');
  assert.deepEqual([a.hawkWins, a.eagleWins, a.schwalbenWins], [1, 0, 3]);
  assert.match(s.matches.result(a).text, /won 1 - 0 - 3/);
  assert.equal(play({ hawk: 2, eagle: 2, schwalben: 1 }).winner, 'DRAW');
  // the +1 / −1 buttons and a score correction after completion
  const b = s.matches.adjustRound(a.id, 'S', -1, ref());
  assert.equal(b.schwalbenWins, 2);
  assert.equal(b.winner, 'S');
  assert.equal(s.matches.adjustRound(a.id, 'H', 5, ref()).winner, 'H');
  // Schwalbenheim cannot score in a standard match
  const std = s.matches.newDraft(REF, 1, 1);
  Object.assign(std, { hawk: [ctx.schools.bc.id], eagle: [ctx.schools.kuro.id], vehicles: { H0: { [ctx.tanks.pershing.id]: 1 }, E0: { [ctx.tanks.tiger.id]: 1 } } });
  const sm = s.matches.finalize(s.matches.save(std, {}).id, ref());
  s.matches.start(sm.id, ref());
  assert.throws(() => s.matches.setRounds(sm.id, { schwalben: 1 }, ref()), /only plays in free-for-all/);
  // re-opening a running match resets all three scores
  const live = s.matches.finalize(s.matches.save(ffaDraft(ctx), {}).id, ref());
  s.matches.start(live.id, ref());
  s.matches.setRounds(live.id, { hawk: 1, eagle: 1, schwalben: 1 }, ref());
  const r = s.matches.reopen(live.id, { id: REF, member: admin });
  assert.deepEqual([r.hawkWins, r.eagleWins, r.schwalbenWins, r.winner], [0, 0, 0, null]);
});

test('embed: free for all shows the format, the fixed map and three team sections', () => {
  const ctx = setup();
  const d = s2(ctx);
  const embeds = createEmbeds(ctx.config).match(ctx.s.matches.hydrate(d), { title: ctx.s.matches.titleRich(d) });
  assert.equal(embeds.length, 4);
  const text = embeds.map((e) => JSON.stringify(e.toJSON())).join(' ');
  assert.match(text, /Free for all \(1v1v1\)/);
  assert.match(text, /Dustbowl II/);
  assert.match(text, /1 vs 1 vs 1 tanks fighting/);
  assert.match(text, /SCHWALBENHEIM KINGDOM/);
  assert.ok(embeds.every((e) => JSON.stringify(e.toJSON()).length < 6000));
});
function s2(ctx) {
  return ffaDraft(ctx);
}

test('stats: a free-for-all win counts for the winner with the other two teams as opponents', () => {
  const ctx = setup();
  const { s, schools } = ctx;
  const saved = s.matches.save(ffaDraft(ctx), {});
  const m = s.matches.finalize(saved.id, ref());
  s.matches.start(m.id, ref());
  s.matches.setRounds(m.id, { hawk: 1, eagle: 2, schwalben: 3 }, ref());
  s.matches.complete(m.id, ref());
  const sch = s.stats.matchRecord(schools.saun.id);
  assert.deepEqual([sch.played, sch.wins, sch.losses, sch.roundsFor, sch.roundsAgainst], [1, 1, 0, 3, 3]);
  assert.deepEqual(sch.last.opponents.map((o) => o.id).sort(), [schools.bc.id, schools.kuro.id].sort());
  const hawk = s.stats.matchRecord(schools.bc.id);
  assert.deepEqual([hawk.wins, hawk.losses, hawk.roundsFor, hawk.roundsAgainst], [0, 1, 1, 5]);
});

test('an existing database is upgraded in place: nothing lost, third team accepted, safe to open again', () => {
  const file = path.join(os.tmpdir(), `ti-ffa-${process.pid}.sqlite`);
  fs.rmSync(file, { force: true });
  // Build a database that has the OLD constraints and one finished match.
  const db = openDatabase(file);
  db.close();
  const Database = require('better-sqlite3');
  const raw = new Database(file);
  raw.pragma('foreign_keys = OFF');
  for (const t of ['match_teams', 'matches']) {
    const sql = raw.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(t).sql.replace("'H','E','S','DRAW'", "'H','E','DRAW'").replace("'H','E','S'", "'H','E'");
    const cols = raw.prepare(`PRAGMA table_info('${t}')`).all().map((c) => c.name).join(',');
    raw.exec(sql.replace(new RegExp(`^CREATE TABLE ${t}`), `CREATE TABLE ${t}_old`));
    raw.exec(`INSERT INTO ${t}_old (${cols}) SELECT ${cols} FROM ${t}; DROP TABLE ${t}; ALTER TABLE ${t}_old RENAME TO ${t};`);
  }
  raw.exec("INSERT INTO schools (name, short_name) VALUES ('A','A'),('B','B')");
  raw.exec("INSERT INTO matches (id, referee_id, hawk_count, eagle_count, status, winner) VALUES (7,'1',1,1,'COMPLETED','H')");
  raw.exec("INSERT INTO match_teams (match_id, side, slot, school_id) VALUES (7,'H',0,1),(7,'E',0,2)");
  assert.throws(() => raw.exec("INSERT INTO match_teams (match_id, side, slot, school_id) VALUES (7,'S',0,1)"), /CHECK/);
  raw.close();

  const up = openDatabase(file);
  assert.equal(up.prepare('SELECT COUNT(*) n FROM match_teams WHERE match_id = 7').get().n, 2);
  assert.equal(up.prepare('SELECT winner FROM matches WHERE id = 7').get().winner, 'H');
  assert.equal(up.prepare('SELECT mode FROM matches WHERE id = 7').get().mode, 'STANDARD');
  up.prepare("INSERT INTO match_teams (match_id, side, slot, school_id) VALUES (7,'S',0,1)").run();
  up.prepare("UPDATE matches SET winner = 'S' WHERE id = 7").run();
  assert.equal(up.pragma('foreign_key_check').length, 0);
  up.close();
  openDatabase(file).close(); // second start: nothing to do
  fs.rmSync(file, { force: true });
});

// ------------------------------------------------------------------ wizard
const wizard = require('../src/ui/wizard');
test('wizard: Free for all picks three different schools, fixes the map and lists gear for all three teams', async () => {
  const { s, config, schools, tanks } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  let last;
  const mk = (extra) => ({ user: { id: '555555555555555555' }, member: referee, isStringSelectMenu: () => false, update: async (p) => { last = p; }, reply: async (p) => { last = p; }, deferUpdate: async () => {}, replied: false, deferred: false, isMessageComponent: () => true, isModalSubmit: () => false, ...extra });
  const check = (p) => { assert.ok(p.components.length <= 5, `rows ${p.components.length}`); for (const r of p.components) { const c = r.toJSON().components; assert.ok(c.length <= 5); for (const x of c) if (x.options) assert.ok(x.options.length <= 25); } };
  await wizard.start(ctx, mk({}));
  const sid = [...wizard.sessions.keys()].at(-1);
  const st = wizard.sessions.get(sid).state;
  const act = async (action, extra = {}, args = '') => { await wizard.handle(ctx, mk(extra), ['wz', sid, action, ...(args ? [args] : [])]); check(last); return last; };
  const sel = (...v) => ({ values: v });
  const fmtMenu = last.components[0].toJSON().components[0];
  assert.equal(fmtMenu.options[0].value, 'ffa');
  assert.match(fmtMenu.options[0].label, /Free for all/);

  await act('fmt', sel('ffa'));
  assert.equal(st.draft.mode, 'FFA');
  assert.deepEqual([st.draft.hawkCount, st.draft.eagleCount, st.draft.schwalbenCount], [1, 1, 1]);
  assert.equal(st.step, 'hawk');
  await act('sch', sel(String(schools.bc.id)), '0'); await act('next');
  assert.equal(st.step, 'eagle');
  await act('sch', sel(String(schools.kuro.id)), '0'); await act('next');
  assert.equal(st.step, 'schwalben');
  // schools already chosen for Hawk/Eagle are not offered again
  const offered = last.components[0].toJSON().components[0].options.map((o) => o.value);
  assert.ok(!offered.includes(String(schools.bc.id)) && !offered.includes(String(schools.kuro.id)));
  await act('sch', sel(String(schools.saun.id)), '0'); await act('next');
  assert.equal(st.step, 'rules');

  await act('players', sel('5'));
  assert.deepEqual([st.draft.hawkPlayers, st.draft.eaglePlayers, st.draft.schwalbenPlayers], [5, 5, 5]);
  assert.match(JSON.stringify(last.embeds[0].toJSON().fields), /5 vs 5 vs 5/);
  let modal;
  await act('players', { ...sel('custom'), showModal: async (m) => { modal = m; } });
  assert.equal(modal.toJSON().components.length, 3); // Hawk, Eagle and Schwalbenheim tanks
  const f = (o) => ({ fields: { getTextInputValue: (k) => o[k] } });
  await act('playersmodal', f({ h: '3', e: '4', s: '5' }));
  assert.deepEqual([st.draft.hawkPlayers, st.draft.eaglePlayers, st.draft.schwalbenPlayers], [3, 4, 5]);

  await act('next');
  assert.equal(st.step, 'combat');
  await act('next');
  assert.equal(st.step, 'restrictions');
  const ids = last.components.map((r) => r.toJSON().components[0].custom_id.split(':')[2]);
  assert.ok(!ids.includes('maps'), 'no map menu in a free for all');
  assert.match(JSON.stringify(last.embeds[0].toJSON().fields), /Dustbowl II/);

  // gear step: one menu per team + the shared one
  st.step = 'tanks';
  await act('next');
  assert.equal(st.step, 'equipment');
  const eq = last.components.map((r) => r.toJSON().components[0].custom_id.split(':')[2]);
  assert.deepEqual(eq.filter((x) => ['eqall', 'eqh', 'eqe', 'eqs'].includes(x)).sort(), ['eqall', 'eqe', 'eqh', 'eqs']);
  await act('eqs', sel());
  assert.deepEqual(st.draft.teamEquipment.S0 ?? [], []);

  // switching to a normal format drops Schwalbenheim again
  st.step = 'format';
  await act('fmt', sel('2'));
  assert.equal(st.draft.mode, 'STANDARD');
  assert.deepEqual([st.draft.schwalben, st.draft.schwalbenCount, st.draft.schwalbenPlayers], [[], 0, null]);
  assert.ok(!['schwalben'].includes(st.step));
});

// ------------------------------------------------------------------ MTC loadout shape (sample supplied by the league)
const SAMPLE_FFA_LOADOUT = '{"WeaponClasses":{"Infantry":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Crewman":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Engineer":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Eagle Federation":{"Infantry":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Crewman":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Engineer":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]}},"Hawk Republic":{"Infantry":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Crewman":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Engineer":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]}},"Schwalbenheim Kingdom":{"Infantry":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Crewman":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]},"Engineer":{"Primary":[],"Secondary":[],"Tertiary":[],"PassiveTools":[]}}},"Vehicles":{"GeneralLoadout":[],"TeamSpecificLoadout":{"Eagle Federation":[{"NameID":"M4A1 Sherman","Tier":1}],"Hawk Republic":[{"NameID":"T-34-85","Tier":1}],"Schwalbenheim Kingdom":[{"NameID":"Pz.III M","Tier":1}]}}}';

test('free-for-all MTC loadout is byte-for-byte the shape MTC produced (one tank per team, no gear)', () => {
  const ctx = setup();
  const { s, schools } = ctx;
  const add = (display, id) => s.tanks.add({ display_name: display, name_id: id, era: 'WWII', nation: 'X', vehicle_type: 'Tank' }, null);
  const m4 = add('M4A1 Sherman', 'M4A1 Sherman');
  const t34 = add('T-34-85', 'T-34-85');
  const pz3 = add('Pz.III M', 'Pz.III M');
  const d = s.matches.newFfaDraft(REF);
  Object.assign(d, {
    hawk: [schools.bc.id], eagle: [schools.kuro.id], schwalben: [schools.saun.id], equipment: [], teamEquipment: {},
    vehicles: { H0: { [t34.id]: 1 }, E0: { [m4.id]: 1 }, S0: { [pz3.id]: 1 } },
  });
  const built = s.matches.buildLoadout(d);
  const shape = s.mtc.validateShape(built);
  assert.ok(shape.valid, JSON.stringify(shape.errors));
  // The bot always adds the mandatory RemoveVehicle tool and a LimitPerTeam on every vehicle (so a "1 tank" entry really is 1 tank);
  // the sample has neither. Apart from those two, the JSON must be identical down to the key order.
  const stripped = JSON.parse(JSON.stringify(built));
  stripped.WeaponClasses.Engineer.Primary = stripped.WeaponClasses.Engineer.Primary.filter((e) => e.NameID !== 'RemoveVehicle');
  for (const list of Object.values(stripped.Vehicles.TeamSpecificLoadout)) for (const v of list) delete v.LimitPerTeam;
  assert.equal(JSON.stringify(stripped), SAMPLE_FFA_LOADOUT);
});

test('a normal match never gets a Schwalbenheim team: no section, no buttons, no embed', () => {
  const ctx = setup();
  const { s, schools, tanks } = ctx;
  const d = s.matches.newDraft(REF, 1, 1);
  Object.assign(d, { hawk: [schools.bc.id], eagle: [schools.kuro.id], vehicles: { H0: { [tanks.pershing.id]: 1 }, E0: { [tanks.tiger.id]: 1 } } });
  assert.ok(!JSON.stringify(s.matches.buildLoadout(d)).includes('Schwalbenheim'));
  const saved = s.matches.save(d, {});
  const embeds = createEmbeds(ctx.config).match(s.matches.hydrate(saved), { title: s.matches.titleRich(saved) });
  assert.equal(embeds.length, 3);
  assert.ok(!JSON.stringify(embeds.map((e) => e.toJSON())).includes('Schwalbenheim'));
  assert.ok(!JSON.stringify(embeds.map((e) => e.toJSON())).includes('Free for all'));
  assert.equal(s.matches.hydrate(saved).isFfa, false);
});

// ------------------------------------------------------------------ lending, round type, soft lock
test('new match options default to: no lending, elimination rounds + 1 flag round, soft lock off', () => {
  const ctx = setup();
  const d = ctx.s.matches.newDraft(REF, 1, 1);
  assert.deepEqual([d.lendingAllowed, d.roundMode, d.softLock], [false, 'MIXED', false]);
  Object.assign(d, { hawk: [ctx.schools.bc.id], eagle: [ctx.schools.kuro.id], vehicles: { H0: { [ctx.tanks.pershing.id]: 1 }, E0: { [ctx.tanks.tiger.id]: 1 } } });
  const saved = ctx.s.matches.save(d, {});
  assert.deepEqual([saved.lendingAllowed, saved.roundMode, saved.softLock], [false, 'MIXED', false]);
  const text = createEmbeds(ctx.config).match(ctx.s.matches.hydrate(saved), { title: 't' }).map((e) => JSON.stringify(e.toJSON())).join(' ');
  assert.match(text, /Elimination rounds \+ 1 flag round/);
  assert.match(text, /wipe out the whole enemy team to win/);
  assert.match(text, /kill the flag tank/);
  assert.match(text, /Lending tanks is not allowed/);
});

test('round types, lending and soft lock are saved and shown', () => {
  const ctx = setup();
  const { s, schools, tanks } = ctx;
  const mk = (extra) => {
    const d = s.matches.newDraft(REF, 1, 1);
    Object.assign(d, { hawk: [schools.bc.id], eagle: [schools.kuro.id], vehicles: { H0: { [tanks.pershing.id]: 1 }, E0: { [tanks.tiger.id]: 1 } } }, extra);
    return s.matches.save(d, {});
  };
  const el = mk({ roundMode: 'ELIMINATION', lendingAllowed: true });
  assert.deepEqual([el.roundMode, el.lendingAllowed], ['ELIMINATION', true]);
  const embedText = (m) => createEmbeds(ctx.config).match(s.matches.hydrate(m), { title: 't' }).map((e) => JSON.stringify(e.toJSON())).join(' ');
  assert.match(embedText(el), /Elimination rounds only/);
  assert.ok(!/kill the flag tank/.test(embedText(el)));
  assert.match(embedText(el), /Lending tanks is allowed/);
  const flag = mk({ roundMode: 'FLAG' });
  assert.match(embedText(flag), /Flag rounds only/);
  assert.match(embedText(flag), /kill the flag tank/);
  assert.ok(!/Elimination round: wipe/.test(embedText(flag)));
  assert.ok(s.matches.validate({ ...s.matches.newDraft(REF, 1, 1), roundMode: 'NOPE' }, { member: referee }).errors.includes('Unknown round type.'));
});

test('soft lock: 5 tanks per side may grow up to 8; beyond that is refused; off = unchanged behaviour', () => {
  const ctx = setup();
  const { s, schools, tanks } = ctx;
  const draft = (bring, extra = {}) => {
    const d = s.matches.newDraft(REF, 1, 1);
    Object.assign(d, { hawk: [schools.bc.id], eagle: [schools.kuro.id], hawkPlayers: 5, eaglePlayers: 5, vehicles: { H0: { [tanks.pershing.id]: bring }, E0: { [tanks.tiger.id]: 5 } } }, extra);
    return d;
  };
  const errs = (d) => s.matches.validate(d, { member: referee }).errors.filter((e) => /soft lock/i.test(e));
  assert.deepEqual(errs(draft(8, { softLock: true })), []);
  assert.equal(errs(draft(9, { softLock: true })).length, 1);
  assert.match(errs(draft(9, { softLock: true }))[0], /at most 8 per side/);
  assert.deepEqual(errs(draft(9)), []); // soft lock off: not checked
  const big = draft(5, { softLock: true, hawkPlayers: 9, eaglePlayers: 9 });
  assert.ok(errs(big).some((e) => /allows at most 8 tanks per side/.test(e)));
  assert.ok(s.matches.validate(draft(5, { softLock: true, hawkPlayers: null, eaglePlayers: null }), { member: referee }).warnings.some((w) => /Soft lock is on but tanks per side is not set/.test(w)));
  const saved = s.matches.save(draft(8, { softLock: true }), {});
  assert.equal(saved.softLock, true);
  const text = createEmbeds(ctx.config).match(s.matches.hydrate(saved), { title: 't' }).map((e) => JSON.stringify(e.toJSON())).join(' ');
  assert.match(text, /Soft lock: each side may grow up to 8 tanks/);
});

test('wizard: Rounds, lending & soft lock step toggles and shows the rules', async () => {
  const { s, config, schools } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
  let last;
  const mk = (extra) => ({ user: { id: '555555555555555555' }, member: referee, isStringSelectMenu: () => false, update: async (p) => { last = p; }, reply: async (p) => { last = p; }, deferUpdate: async () => {}, replied: false, deferred: false, isMessageComponent: () => true, isModalSubmit: () => false, ...extra });
  await wizard.start(ctx, mk({}));
  const sid = [...wizard.sessions.keys()].at(-1);
  const st = wizard.sessions.get(sid).state;
  const act = async (action, extra = {}) => { await wizard.handle(ctx, mk(extra), ['wz', sid, action]); assert.ok(last.components.length <= 5); return last; };
  st.step = 'combat';
  await act('noop').catch(() => {});
  await wizard.handle(ctx, mk({}), ['wz', sid, 'back']).catch(() => {});
  st.step = 'combat';
  await act('lend');
  assert.equal(st.draft.lendingAllowed, true);
  await act('lend');
  assert.equal(st.draft.lendingAllowed, false); // default is no
  await act('soft');
  assert.equal(st.draft.softLock, true);
  await act('rmode', { values: ['FLAG'] });
  assert.equal(st.draft.roundMode, 'FLAG');
  assert.match(JSON.stringify(last.embeds[0].toJSON().fields), /kill the flag tank/);
  await assert.rejects(act('rmode', { values: ['NOPE'] }), /Unknown round type/);
  assert.equal(st.draft.roundMode, 'FLAG');
  void schools;
});
