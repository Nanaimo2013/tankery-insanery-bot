/*
 * Diagnostic: asks Discord what the bot can see and what is registered in the MAIN and VIEWER servers.
 * Usage: npm run check
 */
'use strict';
require('dotenv').config();
const { REST, Routes } = require('discord.js');
const { getConfig } = require('../config/config');

const config = getConfig();
const rest = new REST({ version: '10' }).setToken(config.discord.token);
const { clientId, guildId, viewerGuildId } = config.discord;

(async () => {
  const app = await rest.get(Routes.currentApplication());
  console.log(`Application: ${app.name} (${app.id})  | CLIENT_ID in .env: ${clientId} ${app.id === clientId ? '✅ matches' : '❌ MISMATCH - commands go to the wrong application'}`);

  const guilds = await rest.get(Routes.userGuilds());
  console.log(`\nBot is a member of ${guilds.length} server(s):`);
  for (const g of guilds) {
    const tag = g.id === guildId ? ' [MAIN]' : g.id === viewerGuildId ? ' [VIEWER]' : '';
    console.log(`  - ${g.name} (${g.id})${tag}`);
  }

  for (const [kind, id] of [['MAIN', guildId], ['VIEWER', viewerGuildId]]) {
    if (!id) continue;
    console.log(`\n${kind} server ${id}:`);
    if (!guilds.some((g) => g.id === id)) console.log('  ❌ Bot is NOT a member of this server - invite it with the "bot" + "applications.commands" scopes.');
    try {
      const cmds = await rest.get(Routes.applicationGuildCommands(clientId, id));
      console.log(`  Registered: ${cmds.length ? cmds.map((c) => `/${c.name}`).join(' ') : '(none)'}`);
      for (const c of cmds) if (c.default_member_permissions) console.log(`  ⚠️ /${c.name} has default_member_permissions=${c.default_member_permissions} (hidden from normal members)`);
    } catch (err) {
      console.log(`  ❌ ${err.message ?? err}`);
    }
  }


  // ---- Permission audit: who can actually use slash commands in each server? ----
  const USE_APP_CMDS = 1n << 31n;
  const VIEW_CHANNEL = 1n << 10n;
  const ADMIN = 1n << 3n;
  for (const [kind, id] of [['MAIN', guildId], ['VIEWER', viewerGuildId]]) {
    if (!id || !guilds.some((g) => g.id === id)) continue;
    try {
      const roles = await rest.get(Routes.guildRoles(id));
      const channels = await rest.get(Routes.guildChannels(id));
      const everyone = roles.find((r) => r.id === id);
      const base = BigInt(everyone.permissions);
      console.log(`\n${kind} permission audit:`);
      console.log(`  @everyone "Use Application Commands" (server-wide): ${base & USE_APP_CMDS || base & ADMIN ? '✅ allowed' : '❌ DENIED - this is why members cannot see the commands'}`);
      const roleName = (rid) => roles.find((r) => r.id === rid)?.name ?? rid;
      let flagged = 0;
      for (const c of channels.filter((x) => [0, 5, 15, 13, 2].includes(x.type))) {
        for (const o of c.permission_overwrites ?? []) {
          if (o.type !== 0) continue; // roles only
          if (BigInt(o.deny) & USE_APP_CMDS) {
            flagged++;
            console.log(`  ❌ #${c.name}: "${roleName(o.id)}" is DENIED Use Application Commands`);
          }
        }
        const ev = (c.permission_overwrites ?? []).find((o) => o.id === id);
        if (!(base & USE_APP_CMDS) && !(ev && BigInt(ev.allow) & USE_APP_CMDS)) continue;
      }
      if (!flagged) console.log('  No channel overrides deny Use Application Commands.');
      const noView = channels.filter((x) => x.type === 0 && (x.permission_overwrites ?? []).some((o) => o.id === id && BigInt(o.deny) & VIEW_CHANNEL));
      if (noView.length) console.log(`  ℹ️ @everyone cannot see: ${noView.map((c) => '#' + c.name).join(', ')}`);
    } catch (err) {
      console.log(`\n${kind} permission audit failed: ${err.message ?? err}`);
    }
  }

  try {
    const global = await rest.get(Routes.applicationCommands(clientId));
    console.log(`\nGlobal commands: ${global.length ? global.map((c) => `/${c.name}`).join(' ') : '(none)'}`);
  } catch (err) {
    console.log(`\nGlobal commands: ${err.message ?? err}`);
  }
})().catch((err) => { console.error('Check failed:', err.message ?? err); process.exit(1); });