/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

// Registers slash commands (instant, guild-scoped).
//   MAIN server   (GUILD_ID)         -> every command
//   VIEWER server (VIEWER_GUILD_ID)  -> read-only browsing commands only (schools, loadouts, vehicles, help)
//
// Usage: npm run deploy [-- --clear] [-- --main | --viewer]
//   --clear    remove the commands instead of registering them
//   --main     only touch the main server
//   --viewer   only touch the viewer server
require('dotenv').config();
const { REST, Routes } = require('discord.js');
const { getConfig } = require('../config/config');
const { loadCommands, payloadFor } = require('../src/commands');

const config = getConfig();
const rest = new REST({ version: '10' }).setToken(config.discord.token);
const args = new Set(process.argv.slice(2));
const clear = args.has('--clear');
const commands = loadCommands();

const targets = [];
if (!args.has('--viewer')) targets.push({ kind: 'main', guildId: config.discord.guildId });
if (!args.has('--main') && config.discord.viewerGuildId) targets.push({ kind: 'viewer', guildId: config.discord.viewerGuildId });
if (args.has('--viewer') && !config.discord.viewerGuildId) {
  console.error('❌ VIEWER_GUILD_ID is not set in .env - nothing to do for the viewer server.');
  process.exit(1);
}

(async () => {
  let failed = false;
  for (const t of targets) {
    try {
      const body = clear ? [] : payloadFor(t.kind, commands);
      const res = await rest.put(Routes.applicationGuildCommands(config.discord.clientId, t.guildId), { body });
      const label = t.kind === 'main' ? 'MAIN server' : 'VIEWER server';
      console.log(`✅ ${clear ? 'Cleared' : 'Registered'} ${res.length} command(s) in the ${label} (${t.guildId})${res.length ? `: ${res.map((c) => `/${c.name}`).join(' ')}` : ''}`);
    } catch (err) {
      failed = true;
      console.error(`❌ Command registration failed for the ${t.kind} server (${t.guildId}): ${err.message ?? err}`);
      if (t.kind === 'viewer') console.error('   Is the bot invited to the viewer server, with the "applications.commands" scope?');
    }
  }
  if (failed) process.exit(1);
})();
