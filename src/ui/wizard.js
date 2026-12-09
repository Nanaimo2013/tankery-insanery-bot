/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { ValidationError, parseQuantity } = require('../utils/validators');
const { truncate, chunkLines, matchCode } = require('../utils/formatters');
const { parseSchedule, discordWhen } = require('../utils/time');
const { FORMAT_PRESETS, SIDES, MATCH_MODES, FFA_MAP_KEY, ROUND_MODES, roundRulesText, TIER_CHOICES, PLAYER_PRESETS, VOLUNTEER_MODES, VOLUNTEER_PRESETS, volunteerLabel, tanksLabel, NOTES_MAX } = require('../../config/matches');
const { MTC_MAPS, isMapKey, mapName } = require('../../config/maps');
const { schoolEmoji, schoolEmojiObj } = require('../../config/emojis');
const { eph, actorOf, updateOrReply, jsonFile, reply } = require('./common');
const { MatchService } = require('../services/MatchService');

const STEP_TITLE = {
  format: 'Match format',
  hawk: 'Hawk Republic school(s)',
  eagle: 'Eagle Federation school(s)',
  schwalben: 'Schwalbenheim Kingdom school',
  rules: 'Rules: tier, tanks, volunteers & time',
  combat: 'Rounds, lending & soft lock',
  restrictions: 'Maps, volunteers & notes',
  tanks: 'Select tanks',
  equipment: 'Equipment',
  review: 'Review',
};
const PAGE = 25;
const TTL_MS = 30 * 60 * 1000;
const sessions = new Map();

const sweep = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
}, 5 * 60 * 1000);
sweep.unref?.();

/** Steps for this draft: the tank picker is skipped when every school brings its full loadout. */
const stepsOf = (state) => ['format', 'hawk', 'eagle', ...(MatchService.isFfa(state.draft) ? ['schwalben'] : []), 'rules', 'combat', 'restrictions', ...(state.draft.fullLoadout ? [] : ['tanks']), 'equipment', 'review'];

function createSession(userId, state) {
  const id = crypto.randomBytes(4).toString('hex');
  sessions.set(id, { userId, state, expires: Date.now() + TTL_MS });
  return id;
}

function getSession(id, userId) {
  const s = sessions.get(id);
  if (!s || s.expires < Date.now()) {
    sessions.delete(id);
    throw new ValidationError('This match wizard expired. Run `/match create` to start again (saved drafts are kept).');
  }
  if (s.userId !== userId) throw new ValidationError('This wizard belongs to another referee.');
  s.expires = Date.now() + TTL_MS;
  return s;
}

const btn = (sid, action, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(`wz:${sid}:${action}`).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const listKey = (side) => ({ H: 'hawk', E: 'eagle', S: 'schwalben' })[side];
const sideColor = (ctx, code) => ({ H: ctx.config.colors.hawk, E: ctx.config.colors.eagle, S: ctx.config.colors.schwalben })[code];
/** Which team a "pick schools" step is for. */
const STEP_SIDE = Object.freeze({ hawk: 'H', eagle: 'E', schwalben: 'S' });
const isPickStep = (step) => step in STEP_SIDE;
const countOf = (d, side) => ({ H: d.hawkCount, E: d.eagleCount, S: d.schwalbenCount ?? 0 })[side];

function candidates(ctx, state, side) {
  const other = ['H', 'E', 'S'].filter((c) => c !== side).flatMap((c) => state.draft[listKey(c)] ?? []);
  const dup = ctx.config.matches.allowDuplicateSchools && !MatchService.isFfa(state.draft); // a free for all is always three different schools
  return ctx.services.schools.list({ includeDisabled: false }).filter((s) => dup || !other.includes(s.id));
}

const teamKeys = (draft) => MatchService.teamKeys(draft);

function teamLabel(ctx, draft, key) {
  const school = ctx.services.schools.get(MatchService.schoolForKey(draft, key));
  return `${SIDES[key[0]].short} ${Number(key.slice(1)) + 1} - ${school?.name ?? '?'}`;
}

/** teamLabel with the school's emoji in front (for message text; select menus use teamEmojiObj instead). */
function teamText(ctx, draft, key) {
  const school = ctx.services.schools.get(MatchService.schoolForKey(draft, key));
  return `${schoolEmoji(school)} ${teamLabel(ctx, draft, key)}`;
}
function teamEmojiObj(ctx, draft, key) {
  return schoolEmojiObj(ctx.services.schools.get(MatchService.schoolForKey(draft, key)));
}

function nav(sid, state, extra = []) {
  const idx = stepsOf(state).indexOf(state.step);
  return row(...extra, btn(sid, 'back', state.returnTo ? '⬅ Review' : '⬅ Back', ButtonStyle.Secondary, !state.returnTo && idx <= 0), btn(sid, 'cancel', '✖ Cancel', ButtonStyle.Danger));
}

/** "Continue" normally; "Done" when the referee jumped here from the review screen to change something. */
const continueBtn = (sid, state) => btn(sid, 'next', state.returnTo ? '✅ Done - back to review' : 'Continue ➡', ButtonStyle.Success);

/** Which option of the volunteers menu matches the draft. */
function volunteerValue(d) {
  if (d.volunteersMode === VOLUNTEER_MODES.ALL) return 'all';
  if (d.volunteersMode === VOLUNTEER_MODES.LIMITED) return VOLUNTEER_PRESETS.includes(d.volunteersMax) ? String(d.volunteersMax) : 'custom';
  return 'off';
}

/** "5 vs 5" - or "5 vs 5 vs 5" in a free for all. */
const playersText = (d) => (MatchService.isFfa(d) ? tanksLabel(d.hawkPlayers, d.eaglePlayers, d.schwalbenPlayers ?? null) : tanksLabel(d.hawkPlayers, d.eaglePlayers));

const tierLabel = (cap) => (cap === null ? 'No tier limit' : cap === 1 ? 'Tier 1 only' : `Tier ${cap} and below`);

// ------------------------------------------------------------------ rendering
function render(ctx, sid, state) {
  const { embeds } = ctx;
  const s = ctx.services;
  const steps = stepsOf(state);
  const idx = steps.indexOf(state.step);
  const head = embeds.base().setTitle(state.returnTo && state.step !== 'review' ? `✏️ Match Wizard - Editing: ${STEP_TITLE[state.step]}` : `⚔️ Match Wizard - Step ${idx + 1}/${steps.length}: ${STEP_TITLE[state.step]}`);
  const out = { embeds: [head], components: [], content: state.notice ? `⚠️ ${state.notice}` : '' };
  state.notice = null;
  const d = state.draft;

  if (state.step === 'format') {
    head.setDescription('Choose how many schools play for **Hawk Republic** and for **Eagle Federation**. Use **Custom** for uneven sides such as 2 vs 3.\n\n🟩 **Free for all** is a 1v1v1 between **Hawk Republic**, **Eagle Federation** and **Schwalbenheim Kingdom**, played on **Dustbowl II** only.');
    const max = ctx.config.matches.maxTeams;
    const opts = FORMAT_PRESETS.filter((n) => n <= max).map((n) => ({ label: `${n} vs ${n}`, value: String(n) }));
    opts.unshift({ label: 'Free for all (1v1v1)', value: 'ffa', description: 'Hawk vs Eagle vs Schwalbenheim - Dustbowl II only' });
    opts.push({ label: 'Custom…', value: 'custom', description: `Any size up to ${max} schools per side` });
    out.components.push(row(new StringSelectMenuBuilder().setCustomId(`wz:${sid}:fmt`).setPlaceholder('Select match format').addOptions(opts)));
    out.components.push(row(btn(sid, 'cancel', '✖ Cancel', ButtonStyle.Danger)));
    if (d.id) head.setFooter({ text: `Editing ${matchCode(d.id)}` });
    return out;
  }

  if (isPickStep(state.step)) {
    const side = STEP_SIDE[state.step];
    const info = SIDES[side];
    const need = countOf(d, side);
    const chosen = d[listKey(side)];
    const cand = candidates(ctx, state, side);
    const pages = Math.max(1, Math.ceil(cand.length / PAGE));
    state.page = Math.min(state.page ?? 0, pages - 1);
    const slice = cand.slice(state.page * PAGE, state.page * PAGE + PAGE);
    head
      .setColor(sideColor(ctx, side))
      .setDescription(
        `Pick **${need}** school${need === 1 ? '' : 's'} for **${info.emoji} ${info.name}** (${chosen.length}/${need} selected).${pages > 1 ? ` Use ◀ ▶ to browse pages (${state.page + 1}/${pages}).` : ''}\n\n` +
          (chosen.length ? chosen.map((id) => { const sc = s.schools.get(id); return `• ${sc ? `${schoolEmoji(sc)} ${sc.name}` : `#${id}`}`; }).join('\n') : '_Nothing selected yet._'),
      );
    if (!slice.length) head.addFields({ name: 'No schools available', value: 'Ask a TI Admin to add or enable schools.' });
    else {
      out.components.push(
        row(
          new StringSelectMenuBuilder()
            .setCustomId(`wz:${sid}:sch:${state.page}`)
            .setPlaceholder(`Select ${info.short} school(s)`)
            .setMinValues(0)
            .setMaxValues(Math.min(need, slice.length))
            .addOptions(slice.map((x) => ({ label: truncate(x.name, 100), emoji: schoolEmojiObj(x), value: String(x.id), default: chosen.includes(x.id), description: x.country ? truncate(x.country, 100) : undefined }))),
        ),
      );
    }
    const buttons = [];
    if (pages > 1) buttons.push(btn(sid, `page:${state.page - 1}`, '◀', ButtonStyle.Secondary, state.page <= 0), btn(sid, `page:${state.page + 1}`, '▶', ButtonStyle.Secondary, state.page >= pages - 1));
    buttons.push(btn(sid, 'next', 'Confirm ✅', ButtonStyle.Success, chosen.length !== need));
    out.components.push(row(...buttons));
    out.components.push(nav(sid, state));
    return out;
  }

  if (state.step === 'rules') {
    head.setDescription('Set what the schools may bring, how many tanks fight, night battles, volunteers and when the match is played.');
    head.addFields(
      { name: '🎚️ Tier limit', value: `**${tierLabel(d.tierCap)}**\nVehicles above this tier cannot be brought.`, inline: true },
      { name: '📦 Loadouts', value: d.fullLoadout ? '**Full loadouts** - every school brings everything it owns (within the tier limit).' : '**Chosen vehicles** - you pick the tanks for each school.', inline: true },
      { name: '🚜 Tanks per side', value: `**${playersText(d)}**\n${d.hawkPlayers == null ? '_Pick how many tanks fight (e.g. 5 vs 5)._' : 'Tanks fighting per side, not schools.'}`, inline: true },
      { name: '👥 Player cap', value: d.noPlayerCap ? '**No player cap**\nAnyone can join - the tanks are the limit.' : '**Capped by tanks**\nOne player per tank.', inline: true },
      { name: '🌙 Night battles', value: d.nightBattles ? '**Yes**' : '**No**', inline: true },
      { name: '🙋 Volunteers', value: `**${volunteerLabel(d.volunteersMode, d.volunteersMax)}**\nExtra volunteer players on top of the normal ones.`, inline: true },
      { name: '🕒 Date & time', value: d.scheduledAt ? `${discordWhen(d.scheduledAt)}\n_Entered as ${d.timezone ?? 'UTC'}; everyone sees it in their own timezone._` : '_Not set yet (optional)._' },
    );
    const opts = TIER_CHOICES.map((t) => ({ label: t.label, value: t.value, default: t.cap === d.tierCap }));
    out.components.push(row(new StringSelectMenuBuilder().setCustomId(`wz:${sid}:tier`).setPlaceholder('Tier limit').addOptions(opts)));
    const maxPlayers = ctx.config.matches.maxPlayers;
    const ffa = MatchService.isFfa(d);
    const popts = PLAYER_PRESETS.filter((n) => n <= maxPlayers).map((n) => ({ label: ffa ? `${n} vs ${n} vs ${n} tanks` : `${n} vs ${n} tanks`, value: String(n), default: d.hawkPlayers === n && d.eaglePlayers === n && (!ffa || d.schwalbenPlayers === n) }));
    popts.push({ label: 'Custom…', value: 'custom', description: `Uneven sides or a bigger match (up to ${maxPlayers} per side)` });
    out.components.push(row(new StringSelectMenuBuilder().setCustomId(`wz:${sid}:players`).setPlaceholder(`Tanks per side: ${playersText(d)}`).addOptions(popts)));
    const vcur = volunteerValue(d);
    const vopts = [
      { label: 'Volunteers not allowed', value: 'off' },
      ...VOLUNTEER_PRESETS.map((n) => ({ label: `Volunteers: max ${n} per school`, value: String(n) })),
      { label: 'Volunteers: custom limit…', value: 'custom', description: 'Pick your own max per school' },
      { label: 'Volunteers: open to all', value: 'all', description: 'Anyone who wants to may volunteer (no limit)' },
    ].map((o) => ({ ...o, default: o.value === vcur }));
    out.components.push(row(new StringSelectMenuBuilder().setCustomId(`wz:${sid}:vol`).setPlaceholder(`Volunteers: ${volunteerLabel(d.volunteersMode, d.volunteersMax)}`).addOptions(vopts)));
    out.components.push(
      row(
        btn(sid, 'full', d.fullLoadout ? '📦 Full loadouts: ON' : '📦 Full loadouts: OFF', d.fullLoadout ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn(sid, 'night', d.nightBattles ? '🌙 Night battles: YES' : '🌙 Night battles: NO', d.nightBattles ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn(sid, 'nocap', d.noPlayerCap ? '👥 No player cap: ON' : '👥 No player cap: OFF', d.noPlayerCap ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn(sid, 'sched', '📅 Set time', ButtonStyle.Primary),
        btn(sid, 'unsched', '🗑 Clear time', ButtonStyle.Secondary, !d.scheduledAt),
      ),
    );
    out.components.push(nav(sid, state, [continueBtn(sid, state)]));
    return out;
  }

  if (state.step === 'combat') {
    const softMax = ctx.config.matches.softLockMax;
    const rm = ROUND_MODES[d.roundMode] ?? ROUND_MODES.MIXED;
    head.setDescription('Choose how rounds are won, whether schools may lend tanks to each other, and whether the number of tanks per side may grow.');
    head.addFields(
      { name: '🏁 Round type', value: `**${rm.label}**\n${roundRulesText(d.roundMode)}` },
      { name: '🤝 Lending tanks', value: d.lendingAllowed ? '**Allowed** - schools may lend tanks to each other.' : '**Not allowed** (default)', inline: true },
      { name: '🔓 Soft lock', value: d.softLock ? `**On** - tanks per side (${playersText(d)}) may grow up to **${softMax}** per side.` : `**Off** - tanks per side stays at ${playersText(d)}.`, inline: true },
    );
    out.components.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`wz:${sid}:rmode`)
          .setPlaceholder(`Round type: ${rm.short}`)
          .addOptions(Object.values(ROUND_MODES).map((m) => ({ label: m.label, value: m.key, description: truncate(m.description, 100), default: m.key === (d.roundMode ?? 'MIXED') }))),
      ),
    );
    out.components.push(
      row(
        btn(sid, 'lend', d.lendingAllowed ? '🤝 Lending tanks: ALLOWED' : '🤝 Lending tanks: NO', d.lendingAllowed ? ButtonStyle.Success : ButtonStyle.Secondary),
        btn(sid, 'soft', d.softLock ? `🔓 Soft lock: ON (up to ${softMax})` : '🔒 Soft lock: OFF', d.softLock ? ButtonStyle.Success : ButtonStyle.Secondary),
      ),
    );
    out.components.push(nav(sid, state, [continueBtn(sid, state)]));
    return out;
  }

  if (state.step === 'restrictions') {
    const allowed = d.volunteersMode && d.volunteersMode !== VOLUNTEER_MODES.OFF;
    const schoolIds = s.schools.list({ includeDisabled: false }).map((x) => x.id); // every school can be picked, not only the ones playing
    const pages = Math.max(1, Math.ceil(schoolIds.length / PAGE));
    state.page = Math.min(state.page ?? 0, pages - 1);
    const slice = schoolIds.slice(state.page * PAGE, state.page * PAGE + PAGE);
    const blocked = s.matches.cleanBlocked(d);
    const ffa = MatchService.isFfa(d);
    head.setDescription(ffa ? 'A free for all is only played on **Dustbowl II**, so there is nothing to ban. Pick which schools may **not** send volunteers and add any extra terms for this match.' : 'Pick the MTC maps that must **not** be played, which schools may **not** send volunteers, and add any extra terms for this match.');
    head.addFields(
      ffa
        ? { name: '🗺️ Map', value: `**${mapName(FFA_MAP_KEY)}** (fixed)`, inline: true }
        : { name: '🗺️ Banned maps', value: d.bannedMaps?.length ? truncate(d.bannedMaps.map((k) => `• ${mapName(k)}`).join('\n'), 1000) : '_None - every map may be picked._', inline: true },
      { name: '🚫 No volunteers from', value: !allowed ? '_Volunteers are not allowed in this match._' : blocked.length ? truncate(blocked.map((id) => `• ${schoolEmoji(s.schools.get(id))} ${s.schools.get(id)?.name ?? `#${id}`}`).join('\n'), 1000) : '_Nobody - every school may send volunteers._', inline: true },
      { name: '📜 Terms & notes', value: d.notes?.trim() ? truncate(d.notes, 1000) : '_None._' },
    );
    if (!ffa) out.components.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`wz:${sid}:maps`)
          .setPlaceholder(d.bannedMaps?.length ? `Banned maps (${d.bannedMaps.length} selected)` : 'Maps that must NOT be picked')
          .setMinValues(0)
          .setMaxValues(MTC_MAPS.length)
          .addOptions(MTC_MAPS.map((m) => ({ label: m.name, value: m.key, description: truncate(m.description, 100), default: (d.bannedMaps ?? []).includes(m.key) }))),
      ),
    );
    if (allowed && slice.length) {
      out.components.push(
        row(
          new StringSelectMenuBuilder()
            .setCustomId(`wz:${sid}:volblock:${state.page}`)
            .setPlaceholder('Schools that may NOT send volunteers')
            .setMinValues(0)
            .setMaxValues(slice.length)
            .addOptions(slice.map((id) => { const sc = s.schools.get(id); return { label: truncate(sc?.name ?? `#${id}`, 100), emoji: schoolEmojiObj(sc), value: String(id), default: blocked.includes(id) }; })),
        ),
      );
    }
    const buttons = [btn(sid, 'notes', d.notes?.trim() ? '📝 Edit terms & notes' : '📝 Add terms & notes', ButtonStyle.Primary), btn(sid, 'clearnotes', '🗑 Clear notes', ButtonStyle.Secondary, !d.notes?.trim())];
    if (allowed && pages > 1) buttons.push(btn(sid, `page:${state.page - 1}`, '◀ Schools', ButtonStyle.Secondary, state.page <= 0), btn(sid, `page:${state.page + 1}`, 'Schools ▶', ButtonStyle.Secondary, state.page >= pages - 1));
    out.components.push(row(...buttons));
    out.components.push(nav(sid, state, [continueBtn(sid, state)]));
    return out;
  }

  if (state.step === 'tanks') {
    const keys = teamKeys(d);
    if (!keys.includes(state.tankKey)) state.tankKey = keys[0];
    const key = state.tankKey;
    const school = s.schools.get(MatchService.schoolForKey(d, key));
    const loadout = s.loadouts.getLoadout(school.id);
    const avail = s.loadouts.availableForMatch(school.id, { tierCap: d.tierCap });
    const blocked = s.loadouts.blockedForMatch(school.id, { tierCap: d.tierCap });
    const picks = d.vehicles[key] ?? {};
    const pages = Math.max(1, Math.ceil(avail.length / PAGE));
    state.page = Math.min(state.page ?? 0, pages - 1);
    const slice = avail.slice(state.page * PAGE, state.page * PAGE + PAGE);
    head
      .setColor(sideColor(ctx, key[0]))
      .setDescription(`**${teamText(ctx, d, key)}** • ${tierLabel(d.tierCap)}\nPick a vehicle, then enter how many to bring. You can never exceed what the school owns.`);
    const lines = avail.map((t) => `• ${t.display_name} \`T${t.tier}\` - available **${t.quantity}**${picks[t.tank_id] ? ` ➜ selected **×${picks[t.tank_id]}**` : ''}`);
    const chunks = chunkLines(lines.length ? lines : ['_This school has no usable vehicles for this tier limit._'], 1000);
    chunks.slice(0, 4).forEach((c, n) => head.addFields({ name: n ? 'Available (cont.)' : 'Available vehicles', value: c }));
    if (chunks.length > 4) head.addFields({ name: '…', value: 'More vehicles - use the menu and page buttons.' });
    if (blocked.length) head.addFields({ name: '🚫 Not available for this match', value: truncate(blocked.map((b) => `• ${b.tank.display_name} - ${b.reason}`).join('\n'), 1000) });
    const reqs = [...loadout.special_requirements, ...loadout.tanks.filter((t) => t.special_requirements && picks[t.tank_id]).map((t) => `${t.display_name}: ${t.special_requirements}`)];
    if (reqs.length) head.addFields({ name: '📌 Special requirements', value: truncate(reqs.map((r) => `• ${r}`).join('\n'), 1000) });
    const summary = keys.map((k) => {
      const p = d.vehicles[k] ?? {};
      const total = Object.values(p).reduce((a, b) => a + b, 0);
      return `${k === key ? '▶ ' : ''}${teamText(ctx, d, k)} - ${Object.keys(p).length} type(s), ${total} vehicle(s)`;
    });
    head.addFields({ name: 'Selection summary', value: truncate(summary.join('\n'), 1000) });

    const wStart = Math.floor(keys.indexOf(key) / PAGE) * PAGE;
    out.components.push(
      row(new StringSelectMenuBuilder().setCustomId(`wz:${sid}:team`).setPlaceholder('Switch school').addOptions(keys.slice(wStart, wStart + PAGE).map((k) => ({ label: truncate(teamLabel(ctx, d, k), 100), emoji: teamEmojiObj(ctx, d, k), value: k, default: k === key })))),
    );
    if (slice.length) {
      out.components.push(
        row(
          new StringSelectMenuBuilder()
            .setCustomId(`wz:${sid}:veh:${state.page}`)
            .setPlaceholder(`Choose a vehicle (page ${state.page + 1}/${pages})`)
            .addOptions(slice.map((t) => ({ label: truncate(`${t.display_name} (T${t.tier})`, 100), value: String(t.tank_id), description: truncate(`Available ${t.quantity}${picks[t.tank_id] ? ` • selected ×${picks[t.tank_id]}` : ''}`, 100) }))),
        ),
      );
    }
    const idxKey = keys.indexOf(key);
    out.components.push(
      row(
        btn(sid, `page:${state.page - 1}`, '◀ Vehicles', ButtonStyle.Secondary, state.page <= 0),
        btn(sid, `page:${state.page + 1}`, 'Vehicles ▶', ButtonStyle.Secondary, state.page >= pages - 1),
        btn(sid, 'clear', '🗑 Clear', ButtonStyle.Secondary, !Object.keys(picks).length),
        btn(sid, 'tprev', '⏮ School', ButtonStyle.Secondary, idxKey <= 0),
        btn(sid, 'tnext', 'School ⏭', ButtonStyle.Secondary, idxKey >= keys.length - 1),
      ),
    );
    out.components.push(nav(sid, state, [continueBtn(sid, state)]));
    return out;
  }

  if (state.step === 'equipment') {
    const all = s.equipment.list({ includeDisabled: false }).filter((e) => !e.needs_review).slice(0, 25);
    const keys = teamKeys(d);
    const hKeys = keys.filter((k) => k[0] === 'H');
    const eKeys = keys.filter((k) => k[0] === 'E');
    const sKeys = keys.filter((k) => k[0] === 'S');
    // One school per side is shown at a time (Hawk AND Eagle together); with 2+ schools on a side, the ◀ ▶ buttons switch which one.
    if (!hKeys.includes(state.eqKeyH)) state.eqKeyH = hKeys[0];
    if (!eKeys.includes(state.eqKeyE)) state.eqKeyE = eKeys[0];
    if (sKeys.length && !sKeys.includes(state.eqKeyS)) state.eqKeyS = sKeys[0];
    if (!state.equipInit) {
      s.matches.applyTeamEquipmentDefaults(d);
      state.equipInit = true;
    }
    const names = (ids) => truncate((ids ?? []).map((id) => `• ${s.equipment.get(id)?.name ?? `#${id}`}`).join('\n') || '_None_', 1000);
    head
      .setDescription(
        '**All teams** get the basics below. On top of that every school gets **its own** equipment (taken from its loadout) - only that team receives it.\nUse the team menus to change every school\'s gear at the same time. `RemoveVehicle` is always included for everyone.',
      )
      .addFields(
        { name: '🧰 Equipment - ALL TEAMS', value: names(d.equipment) },
        { name: `${teamText(ctx, d, state.eqKeyH)} - extra equipment`, value: names(d.teamEquipment[state.eqKeyH]), inline: true },
        { name: `${teamText(ctx, d, state.eqKeyE)} - extra equipment`, value: names(d.teamEquipment[state.eqKeyE]), inline: true },
        ...(sKeys.length ? [{ name: `${teamText(ctx, d, state.eqKeyS)} - extra equipment`, value: names(d.teamEquipment[state.eqKeyS]), inline: true }] : []),
      );
    const gearMenu = (action, key, placeholder) =>
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`wz:${sid}:${action}`)
          .setPlaceholder(truncate(placeholder, 100))
          .setMinValues(0)
          .setMaxValues(Math.max(1, all.length))
          .addOptions(all.map((e) => ({ label: truncate(e.name, 100), value: String(e.id), default: (d.teamEquipment[key] ?? []).includes(e.id) }))),
      );
    out.components.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`wz:${sid}:eqall`)
          .setPlaceholder('Equipment for ALL teams')
          .setMinValues(0)
          .setMaxValues(Math.max(1, all.length))
          .addOptions(all.map((e) => ({ label: truncate(e.name, 100), value: String(e.id), default: d.equipment.includes(e.id) }))),
      ),
    );
    out.components.push(gearMenu('eqh', state.eqKeyH, `${SIDES.H.short}: ${teamLabel(ctx, d, state.eqKeyH)} - extra equipment`));
    out.components.push(gearMenu('eqe', state.eqKeyE, `${SIDES.E.short}: ${teamLabel(ctx, d, state.eqKeyE)} - extra equipment`));
    if (sKeys.length) out.components.push(gearMenu('eqs', state.eqKeyS, `${SIDES.S.short}: ${teamLabel(ctx, d, state.eqKeyS)} - extra equipment`));
    if (hKeys.length > 1 || eKeys.length > 1) {
      const hi = hKeys.indexOf(state.eqKeyH);
      const ei = eKeys.indexOf(state.eqKeyE);
      out.components.push(
        row(
          btn(sid, 'eqhprev', '◀ Hawk school', ButtonStyle.Secondary, hi <= 0),
          btn(sid, 'eqhnext', 'Hawk school ▶', ButtonStyle.Secondary, hi >= hKeys.length - 1),
          btn(sid, 'eqeprev', '◀ Eagle school', ButtonStyle.Secondary, ei <= 0),
          btn(sid, 'eqenext', 'Eagle school ▶', ButtonStyle.Secondary, ei >= eKeys.length - 1),
        ),
      );
    }
    out.components.push(nav(sid, state, [btn(sid, 'eqreset', '↺ Reset to school gear', ButtonStyle.Secondary), continueBtn(sid, state)]));
    return out;
  }

  // review
  const v = s.matches.validate(d, { member: state.member });
  state.lastValidation = v;
  const h = s.matches.hydrate(d);
  out.embeds = ctx.embeds.match(h, { title: s.matches.titleRich(d), warnings: v.warnings.slice(0, 6) });
  out.embeds[0].setTitle(`⚔️ Match Wizard - Step ${steps.length}/${steps.length}: Review${d.id ? ` (${matchCode(d.id)})` : ''}`);
  if (v.errors.length) out.embeds.push(ctx.embeds.error(truncate(v.errors.join('\n\n'), 3800), '❌ Match cannot be finalized'));
  else out.embeds.push(ctx.embeds.success('Everything checks out. Finalizing freezes the loadout (status READY) and announces the match.', '✅ Validation passed'));
  out.components.push(
    row(
      btn(sid, 'save', '💾 Save draft', ButtonStyle.Secondary),
      btn(sid, 'json', '📄 Generate JSON', ButtonStyle.Primary, v.errors.length > 0),
      btn(sid, 'finalize', '✅ Finalize match', ButtonStyle.Success, v.errors.length > 0),
    ),
  );
  out.components.push(
    row(
      btn(sid, 'editrules', '⚙️ Rules & tanks', ButtonStyle.Secondary),
      btn(sid, 'editcombat', '🏁 Rounds & lending', ButtonStyle.Secondary),
      btn(sid, 'editrestr', '🗺️ Maps & notes', ButtonStyle.Secondary),
      btn(sid, 'edittanks', '🚜 Edit loadouts', ButtonStyle.Secondary),
      btn(sid, 'editequip', '🧰 Edit equipment', ButtonStyle.Secondary),
    ),
  );
  out.components.push(nav(sid, state));
  return out;
}

// ------------------------------------------------------------------ entry points
function assertReferee(ctx, i) {
  if (!ctx.services.permissions.isReferee(i.member)) throw new ValidationError('You need the TI Referee role to create matches.');
}

async function start(ctx, i) {
  assertReferee(ctx, i);
  const draft = ctx.services.matches.newDraft(i.user.id, 1, 1);
  const state = { step: 'format', draft, page: 0, member: i.member };
  const sid = createSession(i.user.id, state);
  return updateOrReply(i, render(ctx, sid, state));
}

async function startEdit(ctx, i, draft) {
  assertReferee(ctx, i);
  const state = { step: 'review', draft, page: 0, equipInit: true, member: i.member };
  const sid = createSession(i.user.id, state);
  return updateOrReply(i, render(ctx, sid, state));
}

// ------------------------------------------------------------------ interaction handling
function resetSides(ctx, state, h, e, { ffa = false } = {}) {
  const keep = ctx.services.settings.getBaseEquipmentIds();
  Object.assign(state.draft, {
    mode: ffa ? MATCH_MODES.FFA : MATCH_MODES.STANDARD, hawkCount: h, eagleCount: e, schwalbenCount: ffa ? 1 : 0, hawk: [], eagle: [], schwalben: [],
    schwalbenPlayers: null, ...(ffa ? { bannedMaps: [] } : {}), vehicles: {}, equipment: keep, teamEquipment: {},
  });
  state.equipInit = false;
}

function go(state, step) {
  state.step = step;
  state.page = 0;
}

/** Re-apply tier limit / full-loadout choice to the picks. */
function syncPicks(ctx, state) {
  const m = ctx.services.matches;
  if (state.draft.fullLoadout) m.applyFullLoadout(state.draft);
  else m.pruneToTier(state.draft);
}

async function handle(ctx, i, parts) {
  const [, sid, action, ...args] = parts;
  const sess = getSession(sid, i.user.id);
  const { state } = sess;
  state.member = i.member;
  assertReferee(ctx, i);
  const s = ctx.services;
  const d = state.draft;
  const done = () => updateOrReply(i, render(ctx, sid, state));
  const ids = () => i.values.map(Number).filter((n) => Number.isInteger(n));

  switch (action) {
    case 'fmt': {
      const v = i.values[0];
      if (v === 'ffa') {
        resetSides(ctx, state, 1, 1, { ffa: true });
        go(state, 'hawk');
        return done();
      }
      if (v === 'custom') {
        const max = ctx.config.matches.maxTeams;
        return i.showModal(
          new ModalBuilder()
            .setCustomId(`wz:${sid}:custom`)
            .setTitle('Custom format')
            .addComponents(
              row(new TextInputBuilder().setCustomId('h').setLabel(`Schools for Hawk Republic (1–${max})`).setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(true)),
              row(new TextInputBuilder().setCustomId('e').setLabel(`Schools for Eagle Federation (1–${max})`).setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(true)),
            ),
        );
      }
      const n = Number(v);
      s.matches.validateTeamCounts(n, n);
      resetSides(ctx, state, n, n);
      go(state, 'hawk');
      return done();
    }
    case 'custom': {
      const max = ctx.config.matches.maxTeams;
      const h = parseQuantity(i.fields.getTextInputValue('h'), { min: 1, max });
      const e = parseQuantity(i.fields.getTextInputValue('e'), { min: 1, max });
      s.matches.validateTeamCounts(h, e);
      resetSides(ctx, state, h, e);
      go(state, 'hawk');
      return done();
    }
    case 'sch': {
      const side = STEP_SIDE[state.step];
      const need = countOf(d, side);
      const page = Number(args[0]) || 0;
      const cand = candidates(ctx, state, side);
      const onPage = new Set(cand.slice(page * PAGE, page * PAGE + PAGE).map((x) => x.id));
      const key = listKey(side);
      const next = [...d[key].filter((id) => !onPage.has(id)), ...ids().filter((id) => onPage.has(id))];
      if (next.length > need) state.notice = `${SIDES[side].name} only has ${need} slot${need === 1 ? '' : 's'} - deselect a school first.`;
      else {
        d[key] = next;
        for (const k of Object.keys(d.vehicles)) if (k[0] === side) delete d.vehicles[k];
        state.equipInit = false;
      }
      return done();
    }
    case 'page':
      state.page = Math.max(0, Number(args[0]) || 0);
      return done();
    case 'tier': {
      const choice = TIER_CHOICES.find((t) => t.value === i.values[0]);
      if (!choice) throw new ValidationError('Unknown tier limit.');
      d.tierCap = choice.cap;
      syncPicks(ctx, state);
      return done();
    }
    case 'full':
      d.fullLoadout = !d.fullLoadout;
      if (d.fullLoadout) s.matches.applyFullLoadout(d);
      return done();
    case 'players': {
      const v = i.values[0];
      if (v === 'custom') {
        const max = ctx.config.matches.maxPlayers;
        const field = (cid, label, value) => {
          const t = new TextInputBuilder().setCustomId(cid).setLabel(label).setStyle(TextInputStyle.Short).setMaxLength(3).setRequired(true);
          if (value != null) t.setValue(String(value));
          return row(t);
        };
        return i.showModal(
          new ModalBuilder()
            .setCustomId(`wz:${sid}:playersmodal`)
            .setTitle('Tanks per side')
            .addComponents(
              field('h', `Tanks for Hawk Republic (1–${max})`, d.hawkPlayers),
              field('e', `Tanks for Eagle Federation (1–${max})`, d.eaglePlayers),
              ...(MatchService.isFfa(d) ? [field('s', `Tanks for Schwalbenheim Kingdom (1–${max})`, d.schwalbenPlayers)] : []),
            ),
        );
      }
      const n = Number(v);
      if (MatchService.isFfa(d)) {
        s.matches.validatePlayers(n, n, n);
        d.schwalbenPlayers = n;
      } else s.matches.validatePlayers(n, n);
      d.hawkPlayers = n;
      d.eaglePlayers = n;
      return done();
    }
    case 'playersmodal': {
      const max = ctx.config.matches.maxPlayers;
      const h = parseQuantity(i.fields.getTextInputValue('h'), { min: 1, max });
      const e = parseQuantity(i.fields.getTextInputValue('e'), { min: 1, max });
      if (MatchService.isFfa(d)) {
        const sw = parseQuantity(i.fields.getTextInputValue('s'), { min: 1, max });
        s.matches.validatePlayers(h, e, sw);
        d.schwalbenPlayers = sw;
      } else s.matches.validatePlayers(h, e);
      d.hawkPlayers = h;
      d.eaglePlayers = e;
      return done();
    }
    case 'vol': {
      const v = i.values[0];
      if (v === 'custom') {
        const max = ctx.config.matches.maxPlayers;
        const t = new TextInputBuilder().setCustomId('n').setLabel(`Max volunteers per school (1–${max})`).setStyle(TextInputStyle.Short).setMaxLength(3).setRequired(true);
        if (d.volunteersMode === VOLUNTEER_MODES.LIMITED && d.volunteersMax) t.setValue(String(d.volunteersMax));
        return i.showModal(new ModalBuilder().setCustomId(`wz:${sid}:volmodal`).setTitle('Volunteer limit').addComponents(row(t)));
      }
      if (v === 'off') Object.assign(d, { volunteersMode: VOLUNTEER_MODES.OFF, volunteersMax: null, volunteerBlocked: [] });
      else if (v === 'all') Object.assign(d, { volunteersMode: VOLUNTEER_MODES.ALL, volunteersMax: null });
      else {
        const n = Number(v);
        s.matches.validateVolunteers(VOLUNTEER_MODES.LIMITED, n);
        Object.assign(d, { volunteersMode: VOLUNTEER_MODES.LIMITED, volunteersMax: n });
      }
      return done();
    }
    case 'volmodal': {
      const n = parseQuantity(i.fields.getTextInputValue('n'), { min: 1, max: ctx.config.matches.maxPlayers });
      s.matches.validateVolunteers(VOLUNTEER_MODES.LIMITED, n);
      Object.assign(d, { volunteersMode: VOLUNTEER_MODES.LIMITED, volunteersMax: n });
      return done();
    }
    case 'night':
      d.nightBattles = !d.nightBattles;
      return done();
    case 'lend':
      d.lendingAllowed = !d.lendingAllowed;
      return done();
    case 'soft':
      d.softLock = !d.softLock;
      return done();
    case 'rmode': {
      const v = i.values[0];
      if (!ROUND_MODES[v]) throw new ValidationError('Unknown round type.');
      d.roundMode = v;
      return done();
    }
    case 'nocap':
      d.noPlayerCap = !d.noPlayerCap;
      return done();
    case 'maps': {
      const keys = i.values.filter(isMapKey);
      s.matches.validateMaps(keys);
      d.bannedMaps = MTC_MAPS.map((m) => m.key).filter((k) => keys.includes(k));
      return done();
    }
    case 'volblock': {
      const page = Number(args[0]) || 0;
      const onPage = new Set(s.schools.list({ includeDisabled: false }).map((x) => x.id).slice(page * PAGE, page * PAGE + PAGE));
      d.volunteerBlocked = [...s.matches.cleanBlocked(d).filter((id) => !onPage.has(id)), ...ids().filter((id) => onPage.has(id))];
      return done();
    }
    case 'notes': {
      const t = new TextInputBuilder().setCustomId('text').setLabel('Terms & notes for this match').setStyle(TextInputStyle.Paragraph).setMaxLength(NOTES_MAX).setRequired(false).setPlaceholder('Extra terms players must agree to that the match settings do not cover.');
      if (d.notes?.trim()) t.setValue(d.notes.slice(0, NOTES_MAX));
      return i.showModal(new ModalBuilder().setCustomId(`wz:${sid}:notesmodal`).setTitle('Terms & notes').addComponents(row(t)));
    }
    case 'notesmodal': {
      const text = i.fields.getTextInputValue('text').trim();
      s.matches.validateNotes(text);
      d.notes = text || null;
      return done();
    }
    case 'clearnotes':
      d.notes = null;
      return done();
    case 'editrestr':
      state.returnTo = 'review';
      go(state, 'restrictions');
      return done();
    case 'editrules':
      state.returnTo = 'review';
      go(state, 'rules');
      return done();
    case 'editcombat':
      state.returnTo = 'review';
      go(state, 'combat');
      return done();
    case 'edittanks':
      // Hand-editing vehicles means the match is no longer a pure "full loadout" - keep the current picks as the starting point.
      if (d.fullLoadout) {
        d.fullLoadout = false;
        state.notice = 'Full loadouts was switched off so you can adjust the vehicles. Your current picks were kept.';
      }
      state.returnTo = 'review';
      state.tankKey = teamKeys(d)[0];
      go(state, 'tanks');
      return done();
    case 'editequip':
      state.returnTo = 'review';
      state.eqKeyH = teamKeys(d).find((k) => k[0] === 'H');
      state.eqKeyE = teamKeys(d).find((k) => k[0] === 'E');
      state.eqKeyS = teamKeys(d).find((k) => k[0] === 'S');
      go(state, 'equipment');
      return done();
    case 'sched': {
      const tz = s.settings.getUserTimezone(i.user.id) ?? d.timezone ?? '';
      const field = (cid, label, ph, value) => {
        const t = new TextInputBuilder().setCustomId(cid).setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder(ph);
        if (value) t.setValue(value);
        return row(t);
      };
      return i.showModal(
        new ModalBuilder()
          .setCustomId(`wz:${sid}:schedmodal`)
          .setTitle('Match date & time')
          .addComponents(
            field('date', 'Date (YYYY-MM-DD)', '2026-10-18'),
            field('time', 'Time (24h 19:30 or 7:30 PM)', '19:30'),
            field('tz', 'Timezone you are typing it in', 'America/Vancouver, EST, UTC+2 ...', tz),
          ),
      );
    }
    case 'schedmodal': {
      const tzText = i.fields.getTextInputValue('tz');
      const { epoch, zoneLabel } = parseSchedule({ date: i.fields.getTextInputValue('date'), time: i.fields.getTextInputValue('time'), timezone: tzText });
      d.scheduledAt = epoch;
      d.timezone = zoneLabel;
      s.settings.setUserTimezone(i.user.id, tzText);
      return done();
    }
    case 'unsched':
      d.scheduledAt = null;
      d.timezone = null;
      return done();
    case 'team':
      state.tankKey = i.values[0];
      state.page = 0;
      return done();
    case 'tprev':
    case 'tnext': {
      const keys = teamKeys(d);
      const idx = keys.indexOf(state.tankKey) + (action === 'tnext' ? 1 : -1);
      state.tankKey = keys[Math.min(Math.max(idx, 0), keys.length - 1)];
      state.page = 0;
      return done();
    }
    case 'veh': {
      const tankId = Number(i.values[0]);
      const school = s.schools.get(MatchService.schoolForKey(d, state.tankKey));
      const entry = s.loadouts.availableForMatch(school.id, { tierCap: d.tierCap }).find((t) => t.tank_id === tankId);
      if (!entry) throw new ValidationError("That vehicle can't be brought to this match (not owned, not an MTC vehicle, or above the tier limit).");
      const cur = d.vehicles[state.tankKey]?.[tankId] ?? '';
      return i.showModal(
        new ModalBuilder()
          .setCustomId(`wz:${sid}:qty:${tankId}`)
          .setTitle(truncate(`Quantity - ${entry.display_name}`, 45))
          .addComponents(
            row(new TextInputBuilder().setCustomId('qty').setLabel(truncate(`How many? (0–${entry.quantity}, 0 removes)`, 45)).setStyle(TextInputStyle.Short).setMaxLength(4).setRequired(true).setValue(String(cur || 1))),
          ),
      );
    }
    case 'qty': {
      const tankId = Number(args[0]);
      const school = s.schools.get(MatchService.schoolForKey(d, state.tankKey));
      const entry = s.loadouts.availableForMatch(school.id, { tierCap: d.tierCap }).find((t) => t.tank_id === tankId);
      if (!entry) throw new ValidationError("That vehicle can't be brought to this match.");
      const raw = i.fields.getTextInputValue('qty').trim();
      if (!/^\d+$/.test(raw)) throw new ValidationError('Quantity must be a whole number.');
      const q = Number(raw);
      if (q > entry.quantity) throw new ValidationError(`❌ ${school.name} only has ${entry.quantity} ${entry.display_name} available.\n\nRequested:\n${q}\n\nAvailable:\n${entry.quantity}`);
      const picks = (d.vehicles[state.tankKey] ??= {});
      if (q === 0) delete picks[tankId];
      else picks[tankId] = q;
      return done();
    }
    case 'clear':
      delete d.vehicles[state.tankKey];
      return done();
    case 'eqall':
      d.equipment = ids();
      return done();
    case 'eqh':
      (d.teamEquipment ??= {})[state.eqKeyH] = ids();
      return done();
    case 'eqe':
      (d.teamEquipment ??= {})[state.eqKeyE] = ids();
      return done();
    case 'eqs':
      (d.teamEquipment ??= {})[state.eqKeyS] = ids();
      return done();
    case 'eqhprev':
    case 'eqhnext':
    case 'eqeprev':
    case 'eqenext': {
      const side = action[2] === 'h' ? 'H' : 'E';
      const prop = side === 'H' ? 'eqKeyH' : 'eqKeyE';
      const list = teamKeys(d).filter((k) => k[0] === side);
      const idx = list.indexOf(state[prop]) + (action.endsWith('next') ? 1 : -1);
      state[prop] = list[Math.min(Math.max(idx, 0), list.length - 1)];
      return done();
    }
    case 'eqreset':
      s.matches.applyTeamEquipmentDefaults(d);
      d.equipment = s.settings.getBaseEquipmentIds();
      return done();
    case 'next': {
      if (isPickStep(state.step)) {
        const side = STEP_SIDE[state.step];
        const need = countOf(d, side);
        if (d[listKey(side)].length !== need) {
          state.notice = `Select exactly ${need} school(s) for ${SIDES[side].name}.`;
          return done();
        }
      }
      if (state.step === 'rules') syncPicks(ctx, state);
      if (state.returnTo && state.step !== 'review') {
        const target = state.returnTo;
        state.returnTo = null;
        go(state, target);
        return done();
      }
      const steps = stepsOf(state);
      const nextStep = steps[steps.indexOf(state.step) + 1];
      go(state, nextStep);
      if (nextStep === 'tanks') state.tankKey = teamKeys(d)[0];
      if (nextStep === 'equipment') { state.eqKeyH = teamKeys(d).find((k) => k[0] === 'H'); state.eqKeyE = teamKeys(d).find((k) => k[0] === 'E'); state.eqKeyS = teamKeys(d).find((k) => k[0] === 'S'); }
      return done();
    }
    case 'back': {
      if (state.returnTo) {
        const target = state.returnTo;
        state.returnTo = null;
        syncPicks(ctx, state);
        go(state, target);
        return done();
      }
      const steps = stepsOf(state);
      go(state, steps[Math.max(0, steps.indexOf(state.step) - 1)]);
      return done();
    }
    case 'save': {
      const saved = s.matches.save(d, actorOf(i));
      state.draft = saved;
      state.notice = `Draft saved as ${matchCode(saved.id)}.`;
      return done();
    }
    case 'json': {
      const v = s.matches.validate(d, { member: i.member });
      if (v.errors.length) throw new ValidationError('Fix the validation errors first.');
      const text = s.mtc.serialize(s.matches.buildLoadout(d));
      return reply(i, eph({ content: '📄 Generated MTC loadout (preview - finalize to freeze it):', files: [jsonFile(`${d.id ? matchCode(d.id) : 'match-preview'}.json`, text)] }));
    }
    case 'finalize': {
      const saved = s.matches.save(d, actorOf(i));
      state.draft = saved;
      await i.deferUpdate();
      const payload = await require('./matchUI').finalizeAndPost(ctx, i, saved.id);
      sessions.delete(sid);
      return updateOrReply(i, payload);
    }
    case 'cancel':
      sessions.delete(sid);
      return updateOrReply(i, { content: '', embeds: [ctx.embeds.info('Wizard closed. Any draft you already saved is still available under `/match list`.', '✖ Wizard closed')], components: [] });
    default:
      throw new ValidationError('Unknown wizard action.');
  }
}

module.exports = { start, startEdit, handle, render, sessions };
