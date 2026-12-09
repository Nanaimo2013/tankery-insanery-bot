'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, draftFor, member, REF } = require('./helpers');
const { createEmbeds } = require('../src/utils/embeds');

const fixture = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const referee = member(REF);
const pick = (d, key, tank, qty) => (d.vehicles[key] ??= {})[tank.id] = qty;

async function synced() {
  const ctx = setup({ SHEET_SCHOOLS_GID: '123' });
  ctx.s.sheets.fetch = async (url) => ({ ok: true, status: 200, headers: { get: () => 'text/csv' }, text: async () => fixture(String(url).includes('gid=0') ? 'market-calculations.csv' : 'school-calculations.csv') });
  await ctx.s.sheets.sync();
  return ctx;
}

/** BC (Hawk) beat Kuromorimine (Eagle) 2-1, then lost 0-2. */
function playTwo({ s, schools, tanks }) {
  const results = [[2, 1], [0, 2]];
  for (const [h, e] of results) {
    const d = draftFor(s, 1, 1, [schools.bc.id], [schools.kuro.id]);
    pick(d, 'H0', tanks.pershing, 2); pick(d, 'E0', tanks.tiger, 1);
    const ref = { id: d.refereeId, member: referee };
    const m = s.matches.finalize(s.matches.save(d, {}).id, ref);
    s.matches.start(m.id, ref);
    s.matches.setRounds(m.id, { hawk: h, eagle: e }, ref);
    s.matches.complete(m.id, ref);
  }
}

test('net worth = cash + fleet + equipment + camouflage, priced from the sheet', async () => {
  const ctx = await synced();
  const { s, schools } = ctx;
  s.loadouts.addCamo(schools.kuro.id, 'Gray', null);
  s.loadouts.addCamo(schools.kuro.id, 'Snow', null);
  const v = s.stats.valuation(schools.kuro.id);
  assert.equal(v.fleetValue, 2 * 375000); // 2x Tiger I
  assert.equal(v.equipmentValue, 60000); // binoculars
  assert.equal(v.camoValue, 2 * 20000);
  assert.equal(v.cash, 9105977.18);
  assert.equal(v.netWorth, 9105977.18 + 750000 + 60000 + 40000);
  assert.equal(v.resale, 2 * 243750 + 60000 + 40000); // what the JSF would pay: Tiger I sells at 243,750 each
  assert.equal(v.unpricedVehicles.length, 0);

  const bc = s.stats.valuation(schools.bc.id);
  assert.equal(bc.fleetValue, 5 * 450000 + 379500);
  assert.equal(bc.unpricedEquipment.length, 1); // Repair Torch has no price on the sheet
});

test('schools without sheet data still get stats; unpriced vehicles count as $0 and are listed', async () => {
  const ctx = setup();
  const st = ctx.s.stats.schoolStats(ctx.schools.bc.id);
  assert.equal(st.value.hasBalance, false);
  assert.equal(st.value.netWorth, 0);
  assert.equal(st.value.unpricedVehicles.length, 2);
  assert.equal(st.finances, null);
  const e = createEmbeds(ctx.config).schoolStats(st).toJSON();
  assert.ok(!e.fields.some((f) => /synced/i.test(f.name)));
  assert.ok(e.fields.some((f) => /not on the sheet yet/i.test(f.value)));
});

test('rank orders schools by net worth', async () => {
  const ctx = await synced();
  const { s, schools } = ctx;
  const ranks = [schools.kuro, schools.bc, schools.saun].map((x) => s.stats.schoolStats(x.id).ranks.netWorth.rank);
  assert.deepEqual(ranks, [1, 2, 3]);
});

test('match record: wins, losses, round totals, streaks, and rival', async () => {
  const ctx = await synced();
  playTwo(ctx);
  const r = ctx.s.stats.matchRecord(ctx.schools.bc.id);
  assert.deepEqual([r.played, r.wins, r.losses, r.draws], [2, 1, 1, 0]);
  assert.equal(r.winRate, 50);
  assert.deepEqual([r.roundsFor, r.roundsAgainst, r.roundDiff], [2, 3, -1]);
  assert.equal(r.roundWinRate, 40);
  assert.deepEqual(r.form, ['W', 'L']);
  assert.deepEqual(r.streak, { type: 'L', length: 1 });
  assert.equal(r.bestWinStreak, 1);
  assert.equal(r.rival.school.id, ctx.schools.kuro.id);
  assert.deepEqual([r.rival.played, r.rival.wins, r.rival.losses], [2, 1, 1]);
  assert.equal(r.brought, undefined); // no invented per-vehicle usage stats
  // Seen from the other side everything is mirrored.
  const k = ctx.s.stats.matchRecord(ctx.schools.kuro.id);
  assert.deepEqual([k.wins, k.losses, k.roundsFor, k.roundsAgainst], [1, 1, 3, 2]);
  assert.equal(ctx.s.stats.matchRecord(ctx.schools.saun.id).played, 0);
});

test('market standing: rich tax above 2.5M, bankruptcy line below 30k', async () => {
  const ctx = await synced();
  const { s, schools } = ctx;
  assert.equal(s.stats.schoolStats(schools.kuro.id).standing.buyTax, 50);
  assert.equal(s.stats.standing({ balance: 2500000 }).rich, false);
  assert.equal(s.stats.standing({ balance: 20000 }).belowBankruptcy, true);
  assert.equal(s.stats.standing({ balance: 80000 }).lowBalance, true);
});

test('/school stats embed fits Discord limits and shows record, balance and net worth', async () => {
  const ctx = await synced();
  playTwo(ctx);
  const embeds = createEmbeds(ctx.config);
  const e = embeds.schoolStats(ctx.s.stats.schoolStats(ctx.schools.bc.id)).toJSON();
  const text = [e.title, e.description, ...e.fields.flatMap((f) => [f.name, f.value])].join('\n');
  assert.ok(e.fields.length <= 25);
  assert.ok(text.length < 6000);
  for (const f of e.fields) assert.ok(f.value.length <= 1024 && f.name.length <= 256);
  assert.match(e.description, /\$5,803,542/);
  assert.match(text, /1W · 1L/);
  assert.match(text, /\$3,174,042/); // BC Freedom's balance from the sheet
  assert.ok(!/synced/i.test(text));
  assert.match(text, /Counted as \$0: Repair Torch/);
});

test('/tank info shows the market price', async () => {
  const ctx = await synced();
  const embeds = createEmbeds(ctx.config);
  const withPrice = embeds.tank(ctx.tanks.tiger, ctx.s.sheets.tankPrice(ctx.tanks.tiger.id)).toJSON();
  assert.match(JSON.stringify(withPrice.fields), /\$375,000/);
  const without = embeds.tank(ctx.tanks.ft, null).toJSON();
  assert.ok(!JSON.stringify(without.fields).includes('Market price'));
});

test('matches without a recorded result (0-0, never scored) are not counted', async () => {
  const ctx = await synced();
  playTwo(ctx);
  const { s, schools, tanks } = ctx;
  const d = draftFor(s, 1, 1, [schools.bc.id], [schools.kuro.id]);
  pick(d, 'H0', tanks.pershing, 1); pick(d, 'E0', tanks.tiger, 1);
  const ref = { id: d.refereeId, member: referee };
  const m = s.matches.finalize(s.matches.save(d, {}).id, ref);
  s.matches.start(m.id, ref);
  s.matches.complete(m.id, ref); // finished with no round wins entered
  assert.equal(s.stats.matchRecord(schools.bc.id).played, 2);
  assert.equal(s.stats.matchRecord(schools.kuro.id).played, 2);
});

test('new real-data stats: last match, flawless wins, vehicle types, balance change, rankings', async () => {
  const ctx = await synced();
  playTwo(ctx);
  const st = ctx.s.stats.schoolStats(ctx.schools.bc.id);
  assert.equal(st.record.last.result, 'L');
  assert.deepEqual([st.record.last.roundsFor, st.record.last.roundsAgainst], [0, 2]);
  assert.deepEqual(st.record.last.opponents.map((o) => o.id), [ctx.schools.kuro.id]);
  assert.equal(st.record.flawless, 0);
  assert.equal(ctx.s.stats.matchRecord(ctx.schools.kuro.id).flawless, 1); // beat BC 2-0 in match two
  assert.equal(st.balanceChange, 3174042 - 3264042); // new minus past budget from the sheet
  assert.ok(st.fleet.types.length > 0 && st.fleet.types.every(([t, n]) => t && n > 0));
  assert.deepEqual(Object.keys(st.ranks).sort(), ['balance', 'netWorth', 'vehicles', 'winRate']);
  assert.equal(st.ranks.winRate.of, 2); // only schools with a recorded match are ranked
  const none = ctx.s.stats.schoolStats(ctx.schools.saun.id);
  assert.equal(none.ranks.winRate, null);
  assert.equal(none.ranks.balance, null); // not on the sheet -> no balance rank
  for (const sc of [ctx.schools.bc, ctx.schools.kuro, ctx.schools.saun]) {
    const e = createEmbeds(ctx.config).schoolStats(ctx.s.stats.schoolStats(sc.id)).toJSON();
    const text = [e.title, e.description, ...e.fields.flatMap((f) => [f.name, f.value])].join('\n');
    assert.ok(e.fields.length <= 25 && text.length < 6000);
    for (const f of e.fields) assert.ok(f.value.length <= 1024);
  }
});
