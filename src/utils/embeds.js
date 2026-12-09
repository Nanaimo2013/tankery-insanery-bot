/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const { EmbedBuilder } = require('discord.js');
const { STATUS_EMOJI, STATUS_LABEL, SIDES, FFA_MAP_KEY, ROUND_MODES, roundRulesText, volunteerLabel, tanksLabel } = require('../../config/matches');
const { mapName } = require('../../config/maps');
const { truncate, chunkLines, formatLabel, timestamp, money, moneyShort } = require('./formatters');
const { discordWhen } = require('./time');
const { schoolEmoji, schoolEmojiUrl, withEmoji } = require('../../config/emojis');

const RULE = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';

/** Factory so every embed uses the configured colours/branding. */
function createEmbeds(config) {
  const footer = `🎖️ ${config.bot.name} v${config.bot.version} • ${config.bot.copyright}`;
  const base = (color) => new EmbedBuilder().setColor(color ?? config.colors.primary).setFooter({ text: truncate(footer, 2000) });

  const e = {
    base,
    success: (text, title = '✅ Success') => base(config.colors.success).setTitle(title).setDescription(truncate(text, 4000)),
    error: (text, title = '❌ Error') => base(config.colors.error).setTitle(title).setDescription(truncate(text, 4000)),
    warning: (text, title = '⚠️ Warning') => base(config.colors.warning).setTitle(title).setDescription(truncate(text, 4000)),
    info: (text, title = 'ℹ️ Information') => base(config.colors.info).setTitle(title).setDescription(truncate(text, 4000)),

    audit: (entry, text) =>
      base(config.colors.info).setTitle(`📋 ${entry.category} - ${entry.action}`).setDescription(`\`\`\`\n${truncate(text, 3800)}\n\`\`\``).setTimestamp(new Date()),

    /**
     * @param hydrated result of MatchService.hydrate()
     * @param {{title?:string, refereeLabel?:string, warnings?:string[], result?:{text:string, score:string}, compact?:boolean}} opts
     *        compact: match information only - no vehicles and no equipment (used for the public announcement)
     */
    match(h, { title, refereeLabel, warnings = [], result = null, compact = false } = {}) {
      const side = (code) => h.teams.filter((t) => t.side === code);
      const names = (ts) => ts.map((t) => (t.school ? withEmoji(t.school) : '?')).join(' + ') || '-';
      const ffa = Boolean(h.isFfa);
      const tanksText = h.hawkPlayers != null && h.eaglePlayers != null && (!ffa || h.schwalbenPlayers != null)
        ? `${ffa ? tanksLabel(h.hawkPlayers, h.eaglePlayers, h.schwalbenPlayers) : tanksLabel(h.hawkPlayers, h.eaglePlayers)} tanks fighting`
        : h.noPlayerCap && h.tankTotals && (h.tankTotals.H || h.tankTotals.E || h.tankTotals.S)
          ? `${ffa ? tanksLabel(h.tankTotals.H, h.tankTotals.E, h.tankTotals.S) : tanksLabel(h.tankTotals.H, h.tankTotals.E)} tanks fighting (from the loadouts)`
          : null;
      const volunteerText = h.volunteersMode
        ? `${volunteerLabel(h.volunteersMode, h.volunteersMax)}${h.volunteersMode !== 'OFF' && h.volunteerBlocked?.length ? `\n🚫 No volunteers from: ${h.volunteerBlocked.map((x) => withEmoji(x)).join(', ')}` : ''}`
        : null;
      const head = base()
        .setTitle('🎖️ TANKERY INSANERY - MATCH')
        .setDescription(
          [
            RULE,
            `⚔️ **MATCH**\n${truncate(title ?? `${names(side('H'))} (${SIDES.H.emoji} ${SIDES.H.name}) vs ${names(side('E'))} (${SIDES.E.emoji} ${SIDES.E.name})${ffa ? ` vs ${names(side('S'))} (${SIDES.S.emoji} ${SIDES.S.name})` : ''}`, 600)}`,
            `📊 **FORMAT**\n${ffa ? 'Free for all (1v1v1)' : `${h.hawkCount} vs ${h.eagleCount}`}  •  ${h.tierCap ? `Tier ${h.tierCap} and below${h.tierCap === 1 ? ' (tier 1 only)' : ''}` : 'No tier limit'}  •  ${h.fullLoadout ? 'Full loadouts' : 'Chosen vehicles'}`,
            ...(tanksText ? [`🚜 **TANKS**\n${tanksText}${h.softLock ? `\nSoft lock: each side may grow up to ${h.softLockMax} tanks` : ''}`] : []),
            `🏁 **ROUND TYPE**\n**${(ROUND_MODES[h.roundMode] ?? ROUND_MODES.MIXED).label}**\n${roundRulesText(h.roundMode)}`,
            `🤝 **LENDING**\nLending tanks is ${h.lendingAllowed ? 'allowed' : 'not allowed'}`,
            ...(h.noPlayerCap ? ['👥 **PLAYERS**\nNo player cap - anyone can join; the number of tanks decides who fights'] : []),
            ...(h.nightBattles != null ? [`🌙 **NIGHT BATTLES**\n${h.nightBattles ? 'Yes' : 'No'}`] : []),
            ...(volunteerText ? [`🙋 **VOLUNTEERS**\n${volunteerText}`] : []),
            ...(ffa ? [`🗺️ **MAP**\n${mapName(FFA_MAP_KEY)} (the only map for a free for all)`] : []),
            ...(h.bannedMaps?.length ? [`🗺️ **BANNED MAPS**\n${truncate(h.bannedMaps.map(mapName).join(', '), 600)}`] : []),
            ...(h.notes ? [`📜 **TERMS & NOTES**\n${truncate(h.notes, 1000)}`] : []),
            `👤 **REFEREE**\n${refereeLabel ?? `<@${h.refereeId}>`}`,
            h.scheduledAt ? `🕒 **TIME** (shown in your own timezone)\n${discordWhen(h.scheduledAt)}` : '🕒 **TIME**\nNot scheduled yet',
            `📅 **STATUS**\n${STATUS_EMOJI[h.status] ?? ''} ${STATUS_LABEL[h.status] ?? h.status}${h.id ? `  •  \`${h.code}\`` : ''}`,
            ...(result && ['ACTIVE', 'COMPLETED'].includes(h.status) ? [`🏁 **${h.status === 'COMPLETED' ? 'RESULT' : 'ROUND WINS'}**\n${result.text}`] : []),
            RULE,
          ].join('\n\n'),
        );
      if (h.status === 'COMPLETED' && h.winner) head.setColor(h.winner === 'H' ? config.colors.hawk : h.winner === 'E' ? config.colors.eagle : h.winner === 'S' ? config.colors.schwalben : config.colors.warning);
      if (!compact && h.equipment.length) {
        const eq = [...new Set(h.equipment.map((x) => x.name))].map((n) => `• ${n}`);
        for (const [i, chunk] of chunkLines(eq, 1000).entries()) head.addFields({ name: i ? '🧰 EQUIPMENT - ALL TEAMS (cont.)' : '🧰 EQUIPMENT - ALL TEAMS', value: chunk });
      }
      if (warnings.length) head.addFields({ name: '⚠️ WARNINGS', value: truncate(warnings.map((w) => `• ${w}`).join('\n'), 1000) });
      if (compact) return [head];

      const sideEmbed = (code, color) => {
        const info = SIDES[code];
        const em = base(color).setTitle(`${info.emoji} ${info.name.toUpperCase()}`);
        for (const t of side(code).slice(0, 25)) {
          const lines = t.vehicles.length ? t.vehicles.map((v) => `• ${v.tank.display_name} ×${v.quantity}`) : ['_No vehicles selected_'];
          if (t.equipment.length) lines.push(`🧰 ${t.equipment.map((e) => e.name).join(', ')}`);
          if (t.camos.length) lines.push(`🎨 ${t.camos.join(', ')}`);
          const [first, ...rest] = chunkLines(lines, 1000);
          em.addFields({ name: truncate(`${t.school ? schoolEmoji(t.school) : '🏫'} ${t.school?.name ?? 'Unknown school'} (${info.name})`, 250), value: first ?? '-' });
          for (const c of rest) em.addFields({ name: '↳ (cont.)', value: c });
          if (em.data.fields.length >= 24) break;
        }
        return em;
      };
      return [head, sideEmbed('H', config.colors.hawk), sideEmbed('E', config.colors.eagle), ...(ffa ? [sideEmbed('S', config.colors.schwalben)] : [])];
    },

    maintenance(state) {
      const lines = ['🛠️ **Tankery Insanery is down for maintenance.**', 'Commands are switched off for now - please try again later.'];
      if (state.reason) lines.push(`\n**Reason:** ${truncate(state.reason, 300)}`);
      if (state.since) lines.push(`\n**Since:** <t:${state.since}:R>`);
      return base(config.colors.warning).setTitle('🛠️ Down for maintenance').setDescription(lines.join('\n'));
    },

    school(loadout) {
      const { school, tanks, equipment, camos } = loadout;
      const em = base()
        .setTitle(`${schoolEmoji(school)} ${school.name}`)
        .setDescription(truncate([school.description, school.notes].filter(Boolean).join('\n\n') || '_No description._', 1500));
      if (schoolEmojiUrl(school)) em.setThumbnail(schoolEmojiUrl(school));
      em.addFields(
        { name: 'Short name', value: school.short_name || '-', inline: true },
        { name: 'Country', value: school.country || '-', inline: true },
        { name: 'Status', value: school.enabled ? '🟢 Enabled' : '🔴 Disabled', inline: true },
      );
      const veh = tanks.map((t) => `• ${t.display_name} - ${t.quantity_needs_review ? '⚠️ qty unverified' : `×${t.quantity}`}${t.special_requirements ? ` _(${t.special_requirements})_` : ''}`);
      const vch = chunkLines(veh.length ? veh : ['_None_'], 1000);
      vch.slice(0, 4).forEach((c, i) => em.addFields({ name: i ? '🚜 Vehicles (cont.)' : `🚜 Vehicles (${tanks.length})`, value: c }));
      if (vch.length > 4) em.addFields({ name: '…', value: `Use \`/school tanks\` to see all ${tanks.length} vehicles.` });
      em.addFields({ name: '🧰 Equipment', value: truncate(equipment.length ? equipment.map((x) => `• ${x.name}`).join('\n') : '_None_', 1000) });
      em.addFields({ name: '🎨 Camouflage', value: truncate(camos.length ? camos.join(', ') : '_None_', 1000) });
      if (loadout.decals.length) em.addFields({ name: '🏷️ Decals', value: truncate(loadout.decals.join(', '), 1000) });
      if (loadout.special_requirements.length) em.addFields({ name: '📌 Special requirements', value: truncate(loadout.special_requirements.map((r) => `• ${r}`).join('\n'), 1000) });
      return em;
    },

    /** @param st result of StatsService.schoolStats() */
    schoolStats(st) {
      const { school, record: r, fleet, value: v, ranks, finances: fin, standing, sync, balanceChange } = st;
      const ord = (x) => (x ? `#${x.rank} of ${x.of}` : 'n/a');
      const arrow = (n) => (n > 0 ? '🟢 ▲' : n < 0 ? '🔴 ▼' : '⚪ ▬');
      const color = standing?.belowBankruptcy ? config.colors.error : standing?.rich ? 0xf1c40f : undefined;

      const em = base(color).setTitle(`📊 ${schoolEmoji(school)} ${school.name}`);
      em.setDescription(
        [
          `💎 **${money(v.netWorth)}** total net worth${ranks.netWorth ? `  ·  🏅 ${ord(ranks.netWorth)}` : ''}`,
          school.country ? `🌍 ${school.country}` : null,
        ].filter(Boolean).join('\n'),
      );
      if (schoolEmojiUrl(school)) em.setThumbnail(schoolEmojiUrl(school));

      const FORM = { W: '🟩', L: '🟥', D: '⬜' };
      const STREAK = { W: '🔥 Win streak', L: '🥶 Losing streak', D: '➖ Draw streak' };
      em.addFields(
        {
          name: '🏆 Record',
          value: r.played
            ? [
                `**${r.wins}W · ${r.losses}L${r.draws ? ` · ${r.draws}D` : ''}**  (${r.played})`,
                `Win rate **${r.winRate}%**`,
                `Form ${r.form.map((x) => FORM[x]).join('')}`,
                r.streak.type && r.streak.length > 1 ? `${STREAK[r.streak.type]} ×${r.streak.length}` : null,
                r.bestWinStreak > 1 ? `Best streak: ${r.bestWinStreak}` : null,
                r.flawless ? `✨ Flawless wins: ${r.flawless}` : null,
              ].filter(Boolean).join('\n')
            : '_No recorded matches yet._',
          inline: true,
        },
        {
          name: '🎯 Rounds',
          value: r.played
            ? [
                `**${r.roundsFor} – ${r.roundsAgainst}**  (${r.roundDiff > 0 ? '+' : ''}${r.roundDiff})`,
                `Round win rate **${r.roundWinRate ?? 0}%**`,
                `Per match ${(r.roundsFor / r.played).toFixed(1)} – ${(r.roundsAgainst / r.played).toFixed(1)}`,
              ].join('\n')
            : '_No rounds recorded yet._',
          inline: true,
        },
        {
          name: '💰 Balance',
          value: fin
            ? [
                `**${money(fin.balance)}**`,
                balanceChange != null && balanceChange !== 0 ? `${arrow(balanceChange)} ${money(Math.abs(balanceChange))} last update` : null,
                fin.period_spent != null || fin.period_earned != null ? `Spent ${moneyShort(fin.period_spent ?? 0)} · Earned ${moneyShort(fin.period_earned ?? 0)}` : null,
                fin.last_update ? `As of ${fin.last_update}` : null,
              ].filter(Boolean).join('\n')
            : '_Not on the sheet yet._',
          inline: true,
        },
      );

      // Net worth: a proportional bar plus the amounts.
      const parts = [
        { label: '💵 Cash', amount: v.cash },
        { label: '🚜 Fleet', amount: v.fleetValue, note: `${fleet.total} vehicles` },
        { label: '🧰 Equipment', amount: v.equipmentValue, note: `${v.gear.length} item${v.gear.length === 1 ? '' : 's'}` },
        { label: '🎨 Camouflage', amount: v.camoValue, note: `${v.camoCount}${v.camoPrice ? ` × ${moneyShort(v.camoPrice)}` : ''}` },
      ];
      const total = parts.reduce((a, p) => a + p.amount, 0);
      em.addFields({
        name: '📈 Net worth',
        value: [
          ...parts.map((p) => `${p.label}: **${money(p.amount)}**${total > 0 ? ` _(${Math.round((p.amount / total) * 100)}%)_` : ''}${p.note ? ` · ${p.note}` : ''}`),
          `🏷️ JSF resale value of everything: ${money(v.resale)}`,
        ].filter(Boolean).join('\n'),
      });

      em.addFields(
        {
          name: '🚜 Fleet',
          value: fleet.total
            ? [
                `**${fleet.total}** vehicles · **${fleet.models}** models`,
                `Avg tier **${fleet.avgTier.toFixed(1)}**`,
                v.fleetValue > 0 ? `Avg value ${moneyShort(v.fleetValue / Math.max(1, fleet.total - v.unpricedVehicles.reduce((a, h) => a + h.quantity, 0)))}` : null,
                fleet.highest ? `Top tier: ${fleet.highest.display_name} (T${fleet.highest.tier})` : null,
              ].filter(Boolean).join('\n')
            : '_No vehicles._',
          inline: true,
        },
        {
          name: '🧭 Vehicle types',
          value: truncate(fleet.types.length ? fleet.types.slice(0, 6).map(([t, n]) => `${t}: **${n}**`).join('\n') : '-', 1000),
          inline: true,
        },
        {
          name: '📶 Tier spread',
          value: truncate(fleet.tiers.length ? fleet.tiers.slice(0, 8).map(([t, n]) => `Tier ${t}: **${n}**`).join('\n') : '-', 1000),
          inline: true,
        },
      );

      const top = [...v.holdings].filter((h) => h.priced).sort((a, b) => b.value - a.value).slice(0, 5);
      if (top.length) {
        em.addFields({
          name: '💎 Most valuable holdings',
          value: truncate(top.map((h, i) => `${['🥇', '🥈', '🥉', '4️⃣', '5️⃣'][i]} **${h.tank.display_name}** ×${h.quantity} · ${moneyShort(h.value)} _(${moneyShort(h.unit)} each)_`).join('\n'), 1000),
        });
      }

      const lastLine = r.last
        ? [
            `${r.last.result === 'W' ? '🟩 **Won**' : r.last.result === 'L' ? '🟥 **Lost**' : '⬜ **Draw**'} ${r.last.roundsFor}–${r.last.roundsAgainst}`,
            r.last.opponents.length ? `vs ${r.last.opponents.map((o) => withEmoji(o)).join(', ')}` : null,
            r.last.at ? `<t:${r.last.at}:R>` : null,
          ].filter(Boolean).join('\n')
        : '-';
      em.addFields(
        { name: '🕒 Last match', value: truncate(lastLine, 1000), inline: true },
        {
          name: '🤝 Most played opponent',
          value: r.rival
            ? truncate(`${withEmoji(r.rival.school)}\n${r.rival.played} match${r.rival.played === 1 ? '' : 'es'} · ${r.rival.wins}W-${r.rival.losses}L${r.rival.draws ? `-${r.rival.draws}D` : ''}`, 1000)
            : '-',
          inline: true,
        },
        {
          name: '🏅 Rankings',
          value: [`💎 Net worth ${ord(ranks.netWorth)}`, `🏆 Win rate ${ord(ranks.winRate)}`, `💰 Balance ${ord(ranks.balance)}`, `🚜 Fleet size ${ord(ranks.vehicles)}`].join('\n'),
          inline: true,
        },
      );

      const gearNames = v.gear.map((g) => g.item.name);
      em.addFields({
        name: '🧰 Gear',
        value: truncate([gearNames.length ? gearNames.slice(0, 6).join(', ') + (gearNames.length > 6 ? `, +${gearNames.length - 6}` : '') : 'No equipment', `🎨 ${v.camoCount} camouflage${v.camoCount === 1 ? '' : 's'}`].join('\n'), 1000),
        inline: true,
      });
      if (fin) {
        const flags = [
          `Buying tax **${standing.buyTax}%**${standing.rich ? ' 💸 rich tax' : ''}`,
          fin.barred_restock ? '⛔ Barred from next restock' : '✅ Can order next restock',
          fin.barred_betting ? '⛔ Barred from betting' : '✅ Can bet',
          fin.tax_exempt ? '🧾 Maintenance-tax exempt' : null,
          fin.evaded_tax ? '⚠️ Evaded tax' : null,
          fin.betting_probability ? `🎲 Odds: ${fin.betting_probability}` : null,
          standing.belowBankruptcy ? '🚨 Below the bankruptcy line (30,000)' : standing.lowBalance ? '⚠️ Balance under 100,000' : null,
        ].filter(Boolean);
        em.addFields({ name: '🏦 Market standing', value: truncate(flags.join('\n'), 1000), inline: true });
      }

      const unpriced = [...v.unpricedVehicles.map((h) => `${h.tank.display_name} ×${h.quantity}`), ...v.unpricedEquipment.map((g) => g.item.name)];
      if (unpriced.length) {
        em.addFields({ name: `❔ Not on the price sheet (${unpriced.length})`, value: truncate(`Counted as $0: ${unpriced.slice(0, 12).join(', ')}${unpriced.length > 12 ? `, +${unpriced.length - 12} more` : ''}`, 1000) });
      }
      return em;
    },

    tank(t, price = null) {
      const em = base()
        .setTitle(`🚜 ${t.display_name}`)
        .addFields(
          { name: 'MTC NameID', value: `\`${t.name_id}\``, inline: true },
          { name: 'Nation', value: t.nation || '-', inline: true },
          { name: 'Type', value: t.vehicle_type || '-', inline: true },
          { name: 'Era', value: formatLabel(t.era), inline: true },
          { name: 'Tier', value: String(t.tier), inline: true },
          { name: 'Year', value: t.year_introduced ? String(t.year_introduced) : '-', inline: true },
          { name: 'Status', value: `${t.enabled ? '🟢 Enabled' : '🔴 Disabled'}${t.needs_review ? ' • ⚠️ NameID needs review' : ''}`, inline: false },
        );
      if (price) {
        const lines = [`**${money(price.market_price)}**${price.is_upgrade ? ` _(${price.required_tank ? `${price.required_tank} + ` : ''}${money(price.upgrade_cost)} upgrade)_` : ''}`];
        if (price.buy_price != null) lines.push(`Buy from JSF: ${money(price.buy_price)}${price.is_upgrade ? '' : ' _(+10% tax)_'}`);
        if (price.sell_price != null) lines.push(`Sell to JSF: ${money(price.sell_price)}`);
        if (price.in_stock) lines.push(`In stock: ${price.in_stock}`);
        em.addFields({ name: '💰 Market price', value: truncate(lines.join('\n'), 1000) });
      }
      if (t.aliases.length) em.addFields({ name: 'Aliases', value: truncate(t.aliases.join(', '), 1000) });
      if (t.notes) em.addFields({ name: 'Notes', value: truncate(t.notes, 1000) });
      return em;
    },

    timestamp,
  };
  return e;
}

module.exports = { createEmbeds, RULE };
