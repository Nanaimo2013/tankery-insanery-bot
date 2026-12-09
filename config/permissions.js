/*
 * Tankery Insanery - MTC Match Manager
 * Copyright © Nan's Studio's
 * All rights reserved.
 */
/*
 * Central permission table. Every slash command is addressed as "<command>.<subcommand>"
 * or "<command>.<group>.<subcommand>". Anything NOT listed here defaults to ADMIN (secure by default).
 */
'use strict';

const LEVELS = Object.freeze({ PUBLIC: 0, REFEREE: 1, ADMIN: 2 });

const ACTIONS = Object.freeze({
  help: 'PUBLIC',

  // Owner-only: the command itself checks config.owner.id, so the role gate is left open here.
  bite: 'PUBLIC',

  'match.create': 'REFEREE',
  'match.panel': 'REFEREE',
  'match.view': 'REFEREE',
  'match.list': 'REFEREE',
  'match.history': 'REFEREE',
  'match.edit': 'REFEREE',
  'match.finalize': 'REFEREE',
  'match.start': 'REFEREE',
  'match.finish': 'REFEREE',
  'match.cancel': 'REFEREE',
  'match.rounds': 'REFEREE',
  'match.schedule': 'REFEREE',
  'match.referee': 'REFEREE',
  'match.export': 'REFEREE',
  'match.reopen': 'ADMIN',

  'school.list': 'PUBLIC',
  'school.view': 'PUBLIC_LOADOUT',
  'school.tanks': 'PUBLIC_LOADOUT',
  'school.stats': 'PUBLIC',
  'school.sync': 'ADMIN',
  'school.add': 'ADMIN',
  'school.edit': 'ADMIN',
  'school.remove': 'ADMIN',
  'school.import': 'ADMIN',
  'school.export': 'ADMIN',
  'school.loadout.view': 'REFEREE',
  'school.loadout.add-tank': 'ADMIN',
  'school.loadout.remove-tank': 'ADMIN',
  'school.loadout.set-quantity': 'ADMIN',
  'school.loadout.add-equipment': 'ADMIN',
  'school.loadout.remove-equipment': 'ADMIN',
  'school.loadout.add-camo': 'ADMIN',
  'school.loadout.remove-camo': 'ADMIN',
  'school.loadout.set-requirement': 'ADMIN',

  'tank.list': 'PUBLIC',
  'tank.search': 'PUBLIC',
  'tank.info': 'PUBLIC',
  'tank.add': 'ADMIN',
  'tank.remove': 'ADMIN',
  'tank.edit': 'ADMIN',
  'tank.enable': 'ADMIN',
  'tank.disable': 'ADMIN',

  'admin.panel': 'ADMIN',
  'admin.validate-database': 'ADMIN',
  'admin.config': 'ADMIN',
  'admin.backup': 'ADMIN',
  'admin.audit': 'ADMIN',
  'admin.equipment.add': 'ADMIN',
  'admin.equipment.edit': 'ADMIN',
  'admin.equipment.remove': 'ADMIN',
  'admin.equipment.base': 'ADMIN',
});

/*
 * The optional VIEWER server (VIEWER_GUILD_ID) is read-only: people there can browse schools, loadouts and
 * vehicles, nothing else. Only the actions below work in it - everything else (matchmaking, referee tools, admin
 * tools, editing) exists in the MAIN server only. Roles never apply in the viewer server.
 */
const VIEWER_ACTIONS = Object.freeze(
  new Set([
    'help',
    'bite', // owner-only; the command checks the owner ID itself
    'school.list',
    'school.view',
    'school.tanks',
    'school.loadout.view',
    'loadout.view',
    'tank.list',
    'tank.search',
    'tank.info',
  ]),
);

/** Help pages shown in the viewer server. */
const VIEWER_HELP_PAGES = Object.freeze(['home', 'browse', 'schools']);

/** Button/menu families (customId prefix) that may be used in the viewer server: lists and help only. */
const VIEWER_COMPONENT_PREFIXES = Object.freeze(new Set(['ls', 'hp']));

module.exports = { LEVELS, ACTIONS, VIEWER_ACTIONS, VIEWER_HELP_PAGES, VIEWER_COMPONENT_PREFIXES };
