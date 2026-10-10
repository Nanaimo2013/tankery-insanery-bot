/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { VIEWER_ACTIONS, VIEWER_HELP_PAGES } = require('../../config/permissions');

const SUB_COMMAND = 1;
const SUB_COMMAND_GROUP = 2;

/** Load every command module in src/commands/<group>/*.js. */
function loadCommands() {
  const commands = new Map();
  for (const dir of fs.readdirSync(__dirname, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const file of fs.readdirSync(path.join(__dirname, dir.name)).filter((f) => f.endsWith('.js'))) {
      const mod = require(path.join(__dirname, dir.name, file));
      if (!mod?.data || typeof mod.execute !== 'function') continue;
      commands.set(mod.data.name, mod);
    }
  }
  return commands;
}

/**
 * The slash-command definitions to register in the read-only VIEWER server: only the subcommands listed in
 * VIEWER_ACTIONS survive, so people there never even see match/admin/edit commands.
 */
function viewerPayload(commands) {
  const out = [];
  for (const cmd of commands.values()) {
    const json = cmd.data.toJSON();
    const options = json.options ?? [];
    const hasSubs = options.some((o) => o.type === SUB_COMMAND || o.type === SUB_COMMAND_GROUP);
    if (!hasSubs) {
      if (!VIEWER_ACTIONS.has(json.name)) continue;
      if (json.name === 'help') {
        const topic = options.find((o) => o.name === 'topic');
        if (topic?.choices) topic.choices = topic.choices.filter((c) => VIEWER_HELP_PAGES.includes(c.value));
      }
      out.push(json);
      continue;
    }
    const kept = [];
    for (const o of options) {
      if (o.type === SUB_COMMAND && VIEWER_ACTIONS.has(`${json.name}.${o.name}`)) kept.push(o);
      else if (o.type === SUB_COMMAND_GROUP) {
        const subs = (o.options ?? []).filter((x) => VIEWER_ACTIONS.has(`${json.name}.${o.name}.${x.name}`));
        if (subs.length) kept.push({ ...o, options: subs });
      }
    }
    if (kept.length) out.push({ ...json, options: kept });
  }
  return out;
}

/** Command definitions for a server: 'main' gets everything, 'viewer' only the read-only browsing commands. */
function payloadFor(kind, commands = loadCommands()) {
  if (kind === 'viewer') return viewerPayload(commands);
  return [...commands.values()].map((c) => c.data.toJSON());
}

module.exports = { loadCommands, payloadFor, viewerPayload };
