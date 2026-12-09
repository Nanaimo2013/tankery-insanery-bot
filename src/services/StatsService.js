/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const { FINANCE } = require('../../config/prices');

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);

/** Everything /school stats shows: match record from the bot's own matches, money and prices from the sheet cache. */
class StatsService {
  constructor(db, { loadouts, schools, sheets }) {
    this.db = db;
    this.loadouts = loadouts;
    this.schools = schools;
    this.sheets = sheets;
  }

  /** What a school owns, priced from the cached sheet. Unpriced vehicles/equipment count as $0 and are listed separately. */
  valuation(schoolId) {
    const lo = this.loadouts.getLoadout(schoolId);
    const prices = new Map(this.db.prepare('SELECT * FROM tank_prices').all().map((r) => [r.tank_id, r]));
    const eqPrices = new Map(this.db.prepare("SELECT * FROM equipment_prices WHERE equipment_id IS NOT NULL").all().map((r) => [r.equipment_id, r]));
    const camo = this.db.prepare("SELECT * FROM equipment_prices WHERE key = 'camo'").get() ?? null;

    const holdings = lo.tanks
      .filter((t) => t.quantity > 0)
      .map((t) => {
        const p = prices.get(t.tank_id);
        return {
          tank: t, quantity: t.quantity, priced: Boolean(p), unit: p?.market_price ?? 0, isUpgrade: Boolean(p?.is_upgrade),
          value: p ? p.market_price * t.quantity : 0, resale: p ? (p.sell_price ?? 0) * t.quantity : 0,
        };
      });
    const fleetValue = holdings.reduce((a, h) => a + h.value, 0);
    const fleetResale = holdings.reduce((a, h) => a + h.resale, 0);

    const gear = lo.equipment.map((e) => ({ item: e, price: eqPrices.get(e.id) ?? null }));
    const equipmentValue = gear.reduce((a, g) => a + (g.price?.price ?? 0), 0);
    const equipmentResale = gear.reduce((a, g) => a + (g.price ? (g.price.sell_price ?? g.price.price) : 0), 0);
    const camoValue = camo ? lo.camos.length * camo.price : 0;
    const camoResale = camo ? lo.camos.length * (camo.sell_price ?? camo.price) : 0;

    const fin = this.sheets.finances(schoolId);
    const cash = fin?.balance ?? 0;
    return {
      holdings, gear, camoCount: lo.camos.length, camoPrice: camo?.price ?? null,
      fleetValue, equipmentValue, camoValue, cash, hasBalance: Boolean(fin),
      assets: fleetValue + equipmentValue + camoValue,
      netWorth: cash + fleetValue + equipmentValue + camoValue,
      resale: fleetResale + equipmentResale + camoResale,
      unpricedVehicles: holdings.filter((h) => !h.priced), unpricedEquipment: gear.filter((g) => !g.price),
    };
  }

  /**
   * Where the school stands among all enabled schools. Win rate only ranks schools that have at least one recorded match.
   * Ties share a rank (rank = 1 + schools strictly ahead).
   */
  rankings(schoolId, own) {
    const all = this.schools.list({ includeDisabled: false });
    const rows = all.map((x) =>
      x.id === schoolId
        ? { netWorth: own.netWorth, balance: own.balance, vehicles: own.vehicles, winRate: own.winRate }
        : (() => {
            const v = this.valuation(x.id);
            return { netWorth: v.netWorth, balance: v.hasBalance ? v.cash : null, vehicles: this.fleet(x.id).total, winRate: this.matchRecord(x.id).winRate };
          })(),
    );
    const rank = (key, mine) => {
      if (mine === null || mine === undefined) return null;
      const pool = rows.map((r) => r[key]).filter((n) => n !== null && n !== undefined);
      return { rank: 1 + pool.filter((n) => n > mine).length, of: pool.length };
    };
    return { netWorth: rank('netWorth', own.netWorth), balance: rank('balance', own.balance), vehicles: rank('vehicles', own.vehicles), winRate: rank('winRate', own.winRate) };
  }

  matchRecord(schoolId) {
    const rows = this.db
      .prepare(
        `SELECT m.id, m.winner, m.hawk_wins AS hw, m.eagle_wins AS ew, m.schwalben_wins AS sw, m.completed_at, MIN(mt.side) AS side
         FROM matches m JOIN match_teams mt ON mt.match_id = m.id
         WHERE mt.school_id = ? AND m.status = 'COMPLETED' AND m.winner IS NOT NULL AND (m.hawk_wins + m.eagle_wins) > 0
         GROUP BY m.id ORDER BY COALESCE(m.completed_at, m.created_at), m.id`,
      )
      .all(schoolId);
    const results = rows.map((r) => {
      const result = r.winner === 'DRAW' || !r.winner ? 'D' : r.winner === r.side ? 'W' : 'L';
      // Own team's round wins vs everyone else's (a free for all has two opposing teams).
      const own = { H: r.hw, E: r.ew, S: r.sw }[r.side] ?? 0;
      const roundsFor = own;
      const roundsAgainst = r.hw + r.ew + (r.sw ?? 0) - own;
      return { id: r.id, result, roundsFor, roundsAgainst, at: r.completed_at };
    });
    const count = (c) => results.filter((r) => r.result === c).length;
    const roundsFor = results.reduce((a, r) => a + r.roundsFor, 0);
    const roundsAgainst = results.reduce((a, r) => a + r.roundsAgainst, 0);

    let streak = { type: null, length: 0 };
    for (let i = results.length - 1; i >= 0; i--) {
      if (!streak.type) streak = { type: results[i].result, length: 1 };
      else if (results[i].result === streak.type) streak.length++;
      else break;
    }
    let bestWinStreak = 0;
    let run = 0;
    for (const r of results) {
      run = r.result === 'W' ? run + 1 : 0;
      bestWinStreak = Math.max(bestWinStreak, run);
    }

    // Opponents, per completed match.
    const byMatch = new Map(results.map((r) => [r.id, r.result]));
    const opp = this.db
      .prepare(
        `SELECT m.id AS match_id, mt2.school_id AS opp
         FROM matches m JOIN match_teams mt ON mt.match_id = m.id AND mt.school_id = ?
         JOIN match_teams mt2 ON mt2.match_id = m.id AND mt2.side <> mt.side
         WHERE m.status = 'COMPLETED' AND m.winner IS NOT NULL AND (m.hawk_wins + m.eagle_wins) > 0 GROUP BY m.id, mt2.school_id`,
      )
      .all(schoolId);
    const rivals = new Map();
    for (const o of opp) {
      const r = rivals.get(o.opp) ?? { played: 0, wins: 0, losses: 0, draws: 0 };
      r.played++;
      const res = byMatch.get(o.match_id);
      if (res === 'W') r.wins++;
      else if (res === 'L') r.losses++;
      else r.draws++;
      rivals.set(o.opp, r);
    }
    const top = [...rivals.entries()].sort((a, b) => b[1].played - a[1].played || a[0] - b[0])[0];
    const topSchool = top ? this.schools.get(top[0]) : null;
    const rival = topSchool ? { school: topSchool, ...top[1] } : null;

    const flawless = results.filter((r) => r.result === 'W' && r.roundsAgainst === 0).length;
    const lastRow = results[results.length - 1] ?? null;
    let last = null;
    if (lastRow) {
      const opponents = this.db
        .prepare(
          `SELECT DISTINCT mt2.school_id FROM match_teams mt JOIN match_teams mt2 ON mt2.match_id = mt.match_id AND mt2.side <> mt.side
           WHERE mt.match_id = ? AND mt.school_id = ?`,
        )
        .all(lastRow.id, schoolId)
        .map((o) => this.schools.get(o.school_id))
        .filter(Boolean);
      const ms = lastRow.at ? Date.parse(`${String(lastRow.at).replace(' ', 'T')}Z`) : NaN;
      last = { ...lastRow, opponents, at: Number.isFinite(ms) ? Math.floor(ms / 1000) : null };
    }

    const played = results.length;
    return {
      played, wins: count('W'), losses: count('L'), draws: count('D'), winRate: pct(count('W'), played),
      roundsFor, roundsAgainst, roundWinRate: pct(roundsFor, roundsFor + roundsAgainst), roundDiff: roundsFor - roundsAgainst,
      form: results.slice(-5).map((r) => r.result), streak, bestWinStreak, flawless, last, rival,
    };
  }

  fleet(schoolId) {
    const tanks = this.loadouts.getLoadout(schoolId).tanks.filter((t) => t.quantity > 0);
    const total = tanks.reduce((a, t) => a + t.quantity, 0);
    const tiers = new Map();
    const types = new Map();
    for (const t of tanks) {
      tiers.set(t.tier, (tiers.get(t.tier) ?? 0) + t.quantity);
      if (t.vehicle_type) types.set(t.vehicle_type, (types.get(t.vehicle_type) ?? 0) + t.quantity);
    }
    const highest = [...tanks].sort((a, b) => b.tier - a.tier || b.quantity - a.quantity)[0] ?? null;
    return {
      total, models: tanks.length, avgTier: total ? tanks.reduce((a, t) => a + t.tier * t.quantity, 0) / total : null,
      highest, tiers: [...tiers.entries()].sort((a, b) => a[0] - b[0]),
      types: [...types.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    };
  }

  /** Money-related status derived from the handbook rules. */
  standing(fin) {
    if (!fin) return null;
    return {
      rich: fin.balance > FINANCE.richTaxThreshold,
      buyTax: fin.balance > FINANCE.richTaxThreshold ? 50 : 10,
      belowBankruptcy: fin.balance < FINANCE.bankruptcyBelow,
      lowBalance: fin.balance < FINANCE.bankruptcyRecoverTo,
    };
  }

  schoolStats(schoolId) {
    const school = this.schools.get(schoolId);
    const value = this.valuation(schoolId);
    const fin = this.sheets.finances(schoolId);
    const record = this.matchRecord(schoolId);
    const fleet = this.fleet(schoolId);
    const ranks = this.rankings(schoolId, { netWorth: value.netWorth, balance: fin ? fin.balance : null, vehicles: fleet.total, winRate: record.winRate });
    return {
      school, record, fleet, value, ranks, rank: ranks.netWorth,
      balanceChange: fin && fin.past_balance != null ? fin.balance - fin.past_balance : null,
      finances: fin, standing: this.standing(fin), sync: this.sheets.status(),
    };
  }
}

module.exports = { StatsService };
