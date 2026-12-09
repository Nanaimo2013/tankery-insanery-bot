'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, admin, nobody } = require('./helpers');
const { parseCsv, parseMoney, parseBool } = require('../src/utils/csv');
const { parseMarket, parseSchools, SheetError } = require('../src/services/SheetsService');

const fixture = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const MARKET = fixture('market-calculations.csv');
const SCHOOLS = fixture('school-calculations.csv');

/** A fetch() stand-in that serves the fixture CSVs by gid (export mode). */
function fakeFetch({ market = MARKET, schools = SCHOOLS, html = false, calls = [] } = {}) {
  return async (url) => {
    calls.push(String(url));
    const body = String(url).includes('gid=0') ? market : schools;
    return { ok: !html, status: html ? 200 : 200, headers: { get: () => (html ? 'text/html; charset=utf-8' : 'text/csv') }, text: async () => (html ? '<html>sign in</html>' : body) };
  };
}
const withSheets = (extra = {}, fetchImpl) => {
  const ctx = setup({ SHEET_SCHOOLS_GID: '123', ...extra });
  ctx.s.sheets.fetch = fetchImpl ?? fakeFetch();
  return ctx;
};

test('csv helpers: quotes, money and checkboxes', () => {
  assert.deepEqual(parseCsv('a,"b,c","d ""q"""\n1,2,3\n'), [['a', 'b,c', 'd "q"'], ['1', '2', '3']]);
  assert.equal(parseMoney('$1,245,085.00'), 1245085);
  assert.equal(parseMoney('$9,105,977.18'), 9105977.18);
  assert.equal(parseMoney('90,000'), 90000);
  assert.equal(parseMoney('-35%'), null);
  assert.equal(parseMoney(''), null);
  assert.equal(parseBool('TRUE'), true);
  assert.equal(parseBool(''), false);
});

test('market tab: standard rows, upgrade rows, equipment and unpriced rows', () => {
  const m = parseMarket(parseCsv(MARKET));
  assert.equal(m.tanks.length, 95);
  assert.deepEqual(m.skipped, ['Jagdpanzer 70/Lang (Sd.Kfz 162.)']);
  const tiger2 = m.tanks.find((t) => t.name.startsWith('Tiger II'));
  assert.equal(tiger2.marketPrice, 655000);
  assert.equal(tiger2.buyPrice, 720500);
  assert.equal(tiger2.sellPrice, 425750);
  assert.equal(tiger2.isUpgrade, false);
  const jumboPershing = m.tanks.find((t) => t.name.includes('Jumbo Pershing'));
  assert.equal(jumboPershing.isUpgrade, true);
  assert.equal(jumboPershing.marketPrice, 510000); // required tank 450,000 + upgrade 60,000
  assert.equal(jumboPershing.upgradeCost, 60000);
  assert.equal(jumboPershing.sellPrice, 331500);
  assert.equal(m.equipment.length, 6);
  const binos = m.equipment.find((e) => e.name === 'binoculars');
  assert.deepEqual([binos.price, binos.buyPrice, binos.sellPrice], [60000, 63000, 60000]);
  assert.equal(m.equipment.find((e) => e.name === 'camos').price, 20000);
});

test('school tab: balances, flags found by header, blank checkbox = false, block summaries', () => {
  const { schools } = parseSchools(parseCsv(SCHOOLS));
  assert.equal(schools.length, 9);
  const oarai = schools.find((s) => s.name.startsWith('Ōarai'));
  assert.equal(oarai.balance, 157585);
  assert.equal(oarai.pastBalance, 1245085);
  assert.equal(oarai.barredRestock, true);
  assert.equal(oarai.barredBetting, false);
  assert.equal(oarai.taxExempt, false);
  assert.equal(oarai.evadedTax, false);
  assert.equal(oarai.bettingProbability, 'Normal probability');
  assert.equal(oarai.periodSpent, 1519500);
  assert.equal(oarai.periodEarned, 432000);
  assert.equal(oarai.lastUpdate, '6 December');
  assert.equal(schools.find((s) => s.name.startsWith('Kuromorimine')).balance, 9105977.18);
  const none = schools.find((s) => s.name === 'no school');
  assert.equal(none.alias, 'zawisza'); // the block's own "Name of School" cell
  assert.equal(parseSchools([]).schools.length, 0);
});

test('alias map: the starter catalogue prices everything except vehicles the bot does not have', () => {
  const { s } = setup();
  require('../src/database/seed').seedDatabase(s);
  const out = s.sheets.apply(parseMarket(parseCsv(MARKET)), parseSchools(parseCsv(SCHOOLS)));
  // Only in your live database (added by hand) or not in the bot at all - they price once those vehicles exist.
  const allowed = ['Heavy Tank, T26E2', 'Heavy Tank, T1E1.', "Heavy Tank, T26E5 'Jumbo Pershing'.", '90mm GMC M36 (Jackson) w/ apcr', 'BM-21 Grad', 'IS-1 w/ 100mm', 'ISU-122 A-19C', 'Panzerwerfer (Sd.Kfz.4/1.)', 'Sd.Kfz. 171. "A" (Panther V)', 'Daimler Mk I, Armoured Car.', 'Daimler Mk I, Armoured Car w/AA', 'Tank, Cruiser, Mk VIII, Cromwell. (A27M) w/ Rocket Upgrades', 'Sherman VC Firefly w/ Trzyniec armour.'];
  assert.deepEqual(out.tanksUnmatched.filter((n) => !allowed.includes(n)), []);
  assert.ok(out.tanksPriced >= 80);
  assert.deepEqual(out.schoolsUnmatched, []);
});

test('sync: prices vehicles, equipment, camouflage and school balances; unknown rows are reported', async () => {
  const { s, tanks, schools } = withSheets();
  const r = await s.sheets.sync({ actor: { id: 'a', tag: 'a' } });
  assert.equal(r.schoolsMatched, 2); // BC Freedom (alias "BC Freedom Academy") + Kuromorimine
  assert.equal(r.equipmentPriced, 3); // binoculars, sandbags, camos (helper catalogue has no engineering tool / camo nets)
  assert.ok(r.equipmentUnmatched.includes('engineering tools'));
  assert.ok(r.tanksUnmatched.includes('Heavy Tank, T1E1.'));
  assert.equal(s.sheets.tankPrice(tanks.pershing.id).market_price, 450000);
  assert.equal(s.sheets.tankPrice(tanks.tiger.id).market_price, 375000);
  assert.equal(s.sheets.tankPrice(tanks.jumbo.id).market_price, 379500); // name matches without an alias
  assert.equal(s.sheets.tankPrice(tanks.ft.id), null);
  assert.equal(s.sheets.finances(schools.kuro.id).balance, 9105977.18);
  assert.equal(s.sheets.finances(schools.saun.id), null);
  assert.ok(s.sheets.status().lastSync > 0);
  assert.equal(s.sheets.status().lastError, null);
  assert.ok(s.audit.list({ category: 'SHEET' }).length >= 1);
});

test('sync: a sheet that is not shared, or looks wrong, never wipes the saved prices', async () => {
  const { s, tanks } = withSheets();
  await s.sheets.sync();
  s.sheets.fetch = fakeFetch({ html: true });
  await assert.rejects(() => s.sheets.sync(), (e) => e instanceof SheetError && /Anyone with the link/.test(e.message));
  assert.match(s.sheets.status().lastError, /Anyone with the link/);
  assert.equal(s.sheets.tankPrice(tanks.pershing.id).market_price, 450000);
  s.sheets.fetch = fakeFetch({ market: 'x\n,Last updated\n' });
  await assert.rejects(() => s.sheets.sync(), /looked wrong/);
  assert.equal(s.sheets.tankPrice(tanks.pershing.id).market_price, 450000);
});

test('sync: needs a tab gid (or an API key) and uses the Sheets API when a key is set', async () => {
  const noGid = setup(); // no SHEET_SCHOOLS_GID
  noGid.s.sheets.fetch = fakeFetch();
  await assert.rejects(() => noGid.s.sheets.sync(), /SHEET_SCHOOLS_GID/);

  const calls = [];
  const api = setup({ GOOGLE_API_KEY: 'k'.repeat(20) });
  api.s.sheets.fetch = async (url) => {
    calls.push(String(url));
    const rows = parseCsv(String(url).includes('Market') ? MARKET : SCHOOLS);
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ values: rows }) };
  };
  const r = await api.s.sheets.sync();
  assert.ok(r.tanksPriced > 0);
  assert.ok(calls.every((u) => u.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')));
  assert.ok(calls.some((u) => u.includes(encodeURIComponent("'Market calculations'"))));
});

test('default refresh is once a day', () => {
  assert.equal(setup().config.sheets.intervalMinutes, 1440);
});

test('ensureFresh: syncs when empty, skips when recent, and never throws', async () => {
  const calls = [];
  const { s } = withSheets({}, fakeFetch({ calls }));
  await s.sheets.ensureFresh();
  assert.equal(calls.length, 2);
  await s.sheets.ensureFresh();
  assert.equal(calls.length, 2); // still fresh
  const broken = withSheets({}, async () => { throw new Error('offline'); });
  await assert.doesNotReject(() => broken.s.sheets.ensureFresh());
  assert.match(broken.s.sheets.status().lastError, /offline/);
});

test('permissions: /school stats is public, /school sync is admin-only; /school stats is not in the viewer server', () => {
  const { s } = setup();
  assert.equal(s.permissions.can(nobody, 'school.stats'), true);
  assert.equal(s.permissions.can(nobody, 'school.sync'), false);
  assert.equal(s.permissions.can(admin, 'school.sync'), true);
});
