/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const { normalize } = require('../utils/formatters');
const { ValidationError } = require('../utils/validators');
const { parseCsv, parseMoney, parseBool } = require('../utils/csv');
const { getLogger } = require('../utils/logger');
const { TANK_ALIASES, EQUIPMENT_ALIASES, CAMO_ROW, SCHOOL_ALIASES } = require('../../config/prices');

/** A problem reading the sheet - the message is written for admins and is shown to them as-is. */
class SheetError extends ValidationError {}

const cell = (r, i) => String(r?.[i] ?? '').trim();
const isBlank = (r) => !r || r.every((c) => !String(c ?? '').trim());

/*
 * ---------------------------------------------------------------------------------------------------------------
 *  Parsing (pure functions - they only look at the rows, so they are easy to test)
 * ---------------------------------------------------------------------------------------------------------------
 */

/**
 * "Market calculations" tab.
 * Columns (0-based): 1 Last updated · 2 In stock · 3 Tier · 4 Name · 7 Required tank · 9 Required base price · 11 Upgrade cost ·
 * 12 Upgrade total · 15 Market price · 18 Buy total (10% tax) · 24 Sell total. Equipment block: 4 Name · 6 Price · 9 Buy total · 11 Sell total.
 */
function parseMarket(rows) {
  const tanks = [];
  const equipment = [];
  const skipped = [];
  let inEquipment = false;
  for (const r of rows) {
    const name = cell(r, 4);
    if (!name) continue;
    if (/^equipment$/i.test(name)) {
      inEquipment = true;
      continue;
    }
    if (inEquipment) {
      const price = parseMoney(r[6]);
      if (price != null) equipment.push({ name, price, buyPrice: parseMoney(r[9]), sellPrice: parseMoney(r[11]) ?? price });
      continue;
    }
    // Nation headings ("American", "Russia"…) and the column-title row have no "Last updated" cell.
    if (!cell(r, 1) || /^last updated$/i.test(cell(r, 1))) continue;
    const base = { name, updated: cell(r, 1), inStock: cell(r, 2), tier: cell(r, 3), sellPrice: parseMoney(r[24]) };
    const market = parseMoney(r[15]);
    const upgradeTotal = parseMoney(r[12]);
    if (market != null) tanks.push({ ...base, marketPrice: market, buyPrice: parseMoney(r[18]), isUpgrade: false });
    else if (upgradeTotal != null) {
      tanks.push({
        ...base, marketPrice: upgradeTotal, buyPrice: upgradeTotal, isUpgrade: true,
        requiredTank: cell(r, 7), upgradeCost: parseMoney(r[11]),
      });
    } else skipped.push(name); // e.g. a vehicle with no price filled in yet
  }
  return { tanks, equipment, skipped };
}

/**
 * "School calculations" tab: the overview table at the top (balances + flags) and, for each school, its own block whose
 * summary row gives the money spent / earned in the latest update. Columns are found by their header text so a moved
 * column does not silently read the wrong cell. Blank checkbox = false.
 */
function parseSchools(rows) {
  const head = rows.findIndex((r) => cell(r, 1).toLowerCase() === 'schools');
  if (head < 0) return { schools: [] };

  let labels = null;
  for (let k = head - 1; k >= Math.max(0, head - 4) && !labels; k--) if (rows[k]?.some((c) => /barred from next market/i.test(String(c)))) labels = rows[k];
  const col = (re) => (labels ? labels.findIndex((c) => re.test(String(c ?? ''))) : -1);
  const cols = {
    restock: col(/barred from next market/i), betting: col(/barred betting/i), exempt: col(/tax exempt/i),
    evaded: col(/evaded/i), probability: col(/betting probab/i),
  };
  const pick = (r, i) => (i >= 0 ? cell(r, i) : '');

  // Per-school blocks: a title row, then "Date of transaction" headings, then the summary row.
  const blocks = new Map();
  for (let i = 0; i < rows.length - 2; i++) {
    const r = rows[i];
    if (!cell(r, 1) || !r.slice(2).every((c) => !String(c ?? '').trim())) continue;
    const h = rows[i + 1];
    if (cell(h, 1).toLowerCase() !== 'date of transaction') continue;
    const labelsOf = h.map((c) => String(c ?? '').trim().toLowerCase());
    const last = (re) => labelsOf.map((l, k) => (re.test(l) ? k : -1)).filter((k) => k >= 0).pop() ?? -1;
    const s = rows[i + 2] ?? [];
    const get = (re) => {
      const k = last(re);
      return k >= 0 ? parseMoney(s[k]) : null;
    };
    blocks.set(normalize(cell(r, 1)), {
      date: cell(s, 1), spent: get(/^total cost$/), earned: get(/^total earning$/), total: get(/^total amount$/),
      alias: normalize(pick(s, last(/^name of school$/))),
    });
  }

  const schools = [];
  for (let i = head + 1; i < rows.length && cell(rows[i], 1); i++) {
    const r = rows[i];
    const name = cell(r, 1);
    const block = blocks.get(normalize(name)) ?? null;
    const balance = parseMoney(r[5]) ?? block?.total ?? null;
    if (balance == null) continue;
    schools.push({
      name, alias: block?.alias || null, pastBalance: parseMoney(r[3]), balance,
      periodSpent: block?.spent ?? null, periodEarned: block?.earned ?? null, lastUpdate: block?.date || null,
      barredRestock: parseBool(pick(r, cols.restock)), barredBetting: parseBool(pick(r, cols.betting)),
      taxExempt: parseBool(pick(r, cols.exempt)), evadedTax: parseBool(pick(r, cols.evaded)),
      bettingProbability: pick(r, cols.probability).replace(/probablity/i, 'probability') || null,
    });
  }
  return { schools };
}

/*
 * ---------------------------------------------------------------------------------------------------------------
 *  Service
 * ---------------------------------------------------------------------------------------------------------------
 */

class SheetsService {
  constructor(db, { config, tanks, equipment, schools, settings, audit, fetchImpl } = {}) {
    this.db = db;
    this.config = config;
    this.tanks = tanks;
    this.equipment = equipment;
    this.schools = schools;
    this.settings = settings;
    this.audit = audit;
    this.fetch = fetchImpl ?? globalThis.fetch;
    this.timer = null;
    this.inflight = null;
  }

  get cfg() {
    return this.config.sheets;
  }

  /** Download one tab as rows of strings. Uses the Sheets API when GOOGLE_API_KEY is set, else the public CSV export. */
  async fetchTab(kind) {
    const { spreadsheetId: id, apiKey } = this.cfg;
    const tab = this.cfg[kind];
    if (!this.fetch) throw new SheetError('This Node.js version has no fetch() - use Node 18 or newer.');
    const signal = AbortSignal.timeout(20_000);
    let res;
    try {
      if (apiKey) {
        const url = `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(`'${tab.tab}'`)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE&key=${encodeURIComponent(apiKey)}`;
        res = await this.fetch(url, { signal });
        if (!res.ok) throw new SheetError(`Google Sheets API said ${res.status} for the “${tab.tab}” tab. ${res.status === 403 ? 'Check that the API key may use the Sheets API and that the sheet is shared as “Anyone with the link – Viewer”.' : res.status === 400 || res.status === 404 ? 'Check GOOGLE_SHEET_ID and the tab name (SHEET_MARKET_TAB / SHEET_SCHOOLS_TAB).' : ''}`.trim());
        return (await res.json()).values ?? [];
      }
      if (!tab.gid) throw new SheetError(`Set ${kind === 'schools' ? 'SHEET_SCHOOLS_GID' : 'SHEET_MARKET_GID'} (the number after “gid=” in the tab's address) or set GOOGLE_API_KEY.`);
      res = await this.fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${encodeURIComponent(tab.gid)}`, { signal, redirect: 'follow' });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || /html/i.test(type)) throw new SheetError('Google would not hand over the sheet. Share it as “Anyone with the link – Viewer” (or set GOOGLE_API_KEY).');
      return parseCsv(await res.text());
    } catch (err) {
      if (err instanceof SheetError) throw err;
      throw new SheetError(`Could not reach Google Sheets: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
    }
  }

  /** Read both tabs, validate, and replace the cached prices/balances. Concurrent calls share one run. */
  sync({ actor = null } = {}) {
    if (!this.inflight) {
      this.inflight = this.run(actor).finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  async run(actor) {
    const started = Date.now();
    try {
      const [marketRows, schoolRows] = await Promise.all([this.fetchTab('market'), this.fetchTab('schools')]);
      const market = parseMarket(marketRows);
      const schools = parseSchools(schoolRows);
      // A sheet that suddenly parses to (almost) nothing means the layout changed - keep the old data instead of wiping it.
      if (market.tanks.length < 10) throw new SheetError(`The “${this.cfg.market.tab}” tab looked wrong (found ${market.tanks.length} priced vehicles) - kept the previous prices.`);
      if (!schools.schools.length) throw new SheetError(`The “${this.cfg.schools.tab}” tab looked wrong (no school balances found) - kept the previous balances.`);
      const summary = { ...this.apply(market, schools), skipped: market.skipped, ms: Date.now() - started };
      this.settings.write('sheet_last_sync', String(Math.floor(Date.now() / 1000)));
      this.settings.write('sheet_last_error', '');
      this.audit?.log(actor, { category: 'SHEET', action: 'SYNC', target: 'Google Sheet', details: { targetLabel: 'Source', vehicles: summary.tanksPriced, schools: summary.schoolsMatched, equipment: summary.equipmentPriced } });
      return summary;
    } catch (err) {
      this.settings.write('sheet_last_error', String(err.message ?? err));
      throw err;
    }
  }

  /** Match sheet rows to bot rows and rewrite the cache tables in one transaction. */
  apply(market, schoolData) {
    const now = Math.floor(Date.now() / 1000);

    const tankIndex = new Map();
    for (const t of this.tanks.list()) for (const n of [t.display_name, t.name_id, ...t.aliases]) if (!tankIndex.has(normalize(n))) tankIndex.set(normalize(n), t);
    const tankAlias = new Map(Object.entries(TANK_ALIASES).map(([k, v]) => [normalize(k), [].concat(v)]));
    const resolveTanks = (sheetName) => {
      const n = normalize(sheetName);
      const viaAlias = (tankAlias.get(n) ?? []).map((x) => tankIndex.get(normalize(x))).filter(Boolean);
      if (viaAlias.length) return viaAlias;
      const direct = tankIndex.get(n);
      return direct ? [direct] : [];
    };

    const equipIndex = new Map();
    for (const e of this.equipment.list()) for (const n of [e.name, e.name_id]) if (!equipIndex.has(normalize(n))) equipIndex.set(normalize(n), e);

    const schoolAlias = new Map(Object.entries(SCHOOL_ALIASES).map(([k, v]) => [normalize(k), v]));
    const resolveSchool = (...names) => {
      for (const n of names.filter(Boolean)) {
        const hit = this.schools.find(schoolAlias.get(normalize(n)) ?? n);
        if (hit) return hit;
      }
      return null;
    };

    const out = { tanksPriced: 0, tanksUnmatched: [], equipmentPriced: 0, equipmentUnmatched: [], schoolsMatched: 0, schoolsUnmatched: [], catalogueWithoutPrice: [] };

    this.db.transaction(() => {
      this.db.exec('DELETE FROM tank_prices; DELETE FROM equipment_prices; DELETE FROM school_finances;');

      const putTank = this.db.prepare(
        `INSERT OR IGNORE INTO tank_prices (tank_id, sheet_name, market_price, buy_price, sell_price, is_upgrade, required_tank, upgrade_cost, in_stock, sheet_tier, sheet_updated, synced_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const r of market.tanks) {
        const targets = resolveTanks(r.name);
        if (!targets.length) {
          out.tanksUnmatched.push(r.name);
          continue;
        }
        for (const t of targets) {
          const res = putTank.run(t.id, r.name, r.marketPrice, r.buyPrice, r.sellPrice, r.isUpgrade ? 1 : 0, r.requiredTank ?? null, r.upgradeCost ?? null, r.inStock, r.tier, r.updated, now);
          out.tanksPriced += res.changes;
        }
      }

      const putEq = this.db.prepare('INSERT OR REPLACE INTO equipment_prices (key, equipment_id, sheet_name, price, buy_price, sell_price, synced_at) VALUES (?,?,?,?,?,?,?)');
      for (const r of market.equipment) {
        const lower = r.name.toLowerCase();
        if (lower === CAMO_ROW) {
          putEq.run('camo', null, r.name, r.price, r.buyPrice, r.sellPrice, now);
          out.equipmentPriced++;
          continue;
        }
        const e = equipIndex.get(normalize(EQUIPMENT_ALIASES[lower] ?? r.name));
        if (!e) {
          out.equipmentUnmatched.push(r.name);
          continue;
        }
        putEq.run(`eq:${e.id}`, e.id, r.name, r.price, r.buyPrice, r.sellPrice, now);
        out.equipmentPriced++;
      }

      const putSchool = this.db.prepare(
        `INSERT OR REPLACE INTO school_finances (school_id, sheet_name, balance, past_balance, period_spent, period_earned, last_update,
           barred_restock, barred_betting, tax_exempt, evaded_tax, betting_probability, synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const s of schoolData.schools) {
        const school = resolveSchool(s.name, s.alias);
        if (!school) {
          out.schoolsUnmatched.push(s.name);
          continue;
        }
        putSchool.run(school.id, s.name, s.balance, s.pastBalance, s.periodSpent, s.periodEarned, s.lastUpdate, s.barredRestock ? 1 : 0, s.barredBetting ? 1 : 0, s.taxExempt ? 1 : 0, s.evadedTax ? 1 : 0, s.bettingProbability, now);
        out.schoolsMatched++;
      }
    })();

    const priced = new Set(this.db.prepare('SELECT tank_id FROM tank_prices').all().map((r) => r.tank_id));
    out.catalogueWithoutPrice = this.tanks.list().filter((t) => t.enabled && !priced.has(t.id)).map((t) => t.display_name);
    return out;
  }

  /** Sync if there is no data yet or it is older than one refresh interval (so a daily setup never shows data older than a day). Never throws - stats still work from the cache. */
  async ensureFresh() {
    if (!this.cfg.enabled) return;
    const last = this.status().lastSync;
    const maxAge = this.cfg.intervalMinutes * 60;
    if (last && Math.floor(Date.now() / 1000) - last < maxAge) return;
    try {
      await this.sync();
    } catch (err) {
      getLogger().warn({ err: err.message }, 'Sheet sync failed - using the last saved data');
    }
  }

  start() {
    if (!this.cfg.enabled || this.timer) return;
    const tick = () => this.sync().catch((err) => getLogger().warn({ err: err.message }, 'Scheduled sheet sync failed - keeping the last saved data'));
    setTimeout(tick, 5_000).unref?.();
    this.timer = setInterval(tick, this.cfg.intervalMinutes * 60_000);
    this.timer.unref?.();
    getLogger().info({ everyMinutes: this.cfg.intervalMinutes, mode: this.cfg.apiKey ? 'Sheets API' : 'CSV export' }, 'Google Sheet sync enabled');
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status() {
    const n = Number(this.settings.raw('sheet_last_sync'));
    return { lastSync: Number.isFinite(n) && n > 0 ? n : null, lastError: this.settings.raw('sheet_last_error') || null, enabled: this.cfg.enabled, intervalMinutes: this.cfg.intervalMinutes };
  }

  tankPrice(tankId) {
    const r = this.db.prepare('SELECT * FROM tank_prices WHERE tank_id = ?').get(tankId);
    return r ? { ...r, is_upgrade: Boolean(r.is_upgrade) } : null;
  }

  finances(schoolId) {
    const r = this.db.prepare('SELECT * FROM school_finances WHERE school_id = ?').get(schoolId);
    return r
      ? { ...r, barred_restock: Boolean(r.barred_restock), barred_betting: Boolean(r.barred_betting), tax_exempt: Boolean(r.tax_exempt), evaded_tax: Boolean(r.evaded_tax) }
      : null;
  }
}

module.exports = { SheetsService, SheetError, parseMarket, parseSchools };
