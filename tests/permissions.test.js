'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, admin, referee, nobody, GUILD } = require('./helpers');

test('admin can do everything admin-level; referees and public cannot', () => {
  const { s } = setup();
  for (const a of ['school.add', 'tank.remove', 'school.loadout.add-tank', 'school.loadout.set-quantity', 'admin.panel', 'admin.config', 'school.import', 'admin.equipment.base', 'match.reopen']) {
    assert.equal(s.permissions.can(admin, a), true, a);
    assert.equal(s.permissions.can(referee, a), false, `${a} must be denied to referee`);
    assert.equal(s.permissions.can(nobody, a), false, `${a} must be denied to public`);
  }
});

test('referee can create/view/export matches and view loadouts', () => {
  const { s } = setup();
  for (const a of ['match.create', 'match.finalize', 'match.export', 'match.rounds', 'match.schedule', 'match.referee', 'match.start', 'match.finish', 'school.loadout.view', 'match.panel', 'school.view', 'tank.search']) {
    assert.equal(s.permissions.can(referee, a), true, a);
  }
  assert.equal(s.permissions.can(nobody, 'match.create'), false);
  assert.equal(s.permissions.can(nobody, 'tank.search'), true);
});

test('unknown actions default to ADMIN (secure by default)', () => {
  const { s } = setup();
  assert.equal(s.permissions.can(referee, 'something.new'), false);
  assert.equal(s.permissions.can(admin, 'something.new'), true);
});

test('ALLOW_PUBLIC_LOADOUT_VIEW=false hides school loadouts from the public', () => {
  const { s } = setup({ ALLOW_PUBLIC_LOADOUT_VIEW: 'false' });
  assert.equal(s.permissions.can(nobody, 'school.view'), false);
  assert.equal(s.permissions.can(referee, 'school.view'), true);
});

test('referees can only manage their own matches; admins any', () => {
  const { s } = setup();
  const mine = { referee_id: 'u1' };
  assert.equal(s.permissions.canManageMatch(referee, 'u1', mine), true);
  assert.equal(s.permissions.canManageMatch(referee, 'u2', mine), false);
  assert.equal(s.permissions.canManageMatch(admin, 'u2', mine), true);
  assert.equal(s.permissions.canManageMatch(nobody, 'u1', mine), false);
});

test('ALLOW_REFEREE_EXPORT=false stops referee exports', () => {
  const { s } = setup({ ALLOW_REFEREE_EXPORT: 'false' });
  assert.equal(s.permissions.canExportMatch(referee), false);
  assert.equal(s.permissions.canExportMatch(admin), true);
});

test('guild check', () => {
  const { s } = setup();
  assert.equal(s.permissions.isCorrectGuild(GUILD), true);
  assert.equal(s.permissions.isCorrectGuild('1'), false);
  assert.equal(s.permissions.isCorrectGuild(null), false);
});

test('raw API member shape (roles array) works too', () => {
  const { s } = setup();
  assert.equal(s.permissions.isAdmin({ roles: ['111111111111111111'] }), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// Two servers: MAIN (everything) + optional read-only VIEWER
// ---------------------------------------------------------------------------------------------------------------------
const { VIEWER_ACTIONS, VIEWER_HELP_PAGES } = require('../config/permissions');
const { loadConfig } = require('../config/config');
const { loadCommands, payloadFor } = require('../src/commands');
const { env } = require('./helpers');

const VIEWER = '777777777777777777';

test('viewer guild is optional; without it only the main server is allowed', () => {
  const { s, config } = setup();
  assert.equal(config.discord.viewerGuildId, null);
  assert.equal(s.permissions.guildKind(GUILD), 'main');
  assert.equal(s.permissions.guildKind(VIEWER), null);
  assert.equal(s.permissions.isAllowedGuild(VIEWER), false);
});

test('VIEWER_GUILD_ID is validated and must differ from GUILD_ID', () => {
  assert.equal(loadConfig(env({ VIEWER_GUILD_ID: VIEWER })).discord.viewerGuildId, VIEWER);
  assert.equal(loadConfig(env({ VIEWER_GUILD_ID: '' })).discord.viewerGuildId, null);
  assert.throws(() => loadConfig(env({ VIEWER_GUILD_ID: 'abc' })), /VIEWER_GUILD_ID/);
  assert.throws(() => loadConfig(env({ VIEWER_GUILD_ID: GUILD })), /different server/);
});

test('guildKind tells main, viewer and unknown servers apart', () => {
  const { s } = setup({ VIEWER_GUILD_ID: VIEWER });
  assert.equal(s.permissions.guildKind(GUILD), 'main');
  assert.equal(s.permissions.guildKind(VIEWER), 'viewer');
  assert.equal(s.permissions.guildKind('1'), null);
  assert.equal(s.permissions.guildKind(null), null);
  assert.equal(s.permissions.isCorrectGuild(VIEWER), false, 'isCorrectGuild stays main-only');
  assert.equal(s.permissions.isAllowedGuild(GUILD), true);
  assert.equal(s.permissions.isAllowedGuild(VIEWER), true);
  assert.equal(s.permissions.isAllowedGuild('1'), false);
});

test('viewer server: browsing works for everybody, everything else is blocked - even for admins and referees', () => {
  const { s } = setup({ VIEWER_GUILD_ID: VIEWER });
  for (const a of VIEWER_ACTIONS) assert.equal(s.permissions.can(nobody, a, VIEWER), true, a);
  for (const who of [nobody, referee, admin]) {
    for (const a of ['match.create', 'match.list', 'school.add', 'school.import', 'school.loadout.add-tank', 'loadout.add-tank', 'loadout.export', 'tank.add', 'tank.remove', 'admin.panel', 'referee.panel', 'something.new']) {
      assert.equal(s.permissions.can(who, a, VIEWER), false, `${a} must not work in the viewer server`);
    }
  }
});

test('viewer server ignores ALLOW_PUBLIC_LOADOUT_VIEW; the main server still honours it', () => {
  const { s } = setup({ VIEWER_GUILD_ID: VIEWER, ALLOW_PUBLIC_LOADOUT_VIEW: 'false' });
  assert.equal(s.permissions.can(nobody, 'school.view', VIEWER), true);
  assert.equal(s.permissions.can(nobody, 'school.view', GUILD), false);
  assert.equal(s.permissions.can(referee, 'school.view', GUILD), true);
});

test('main server behaviour is unchanged when a guild id is passed', () => {
  const { s } = setup({ VIEWER_GUILD_ID: VIEWER });
  assert.equal(s.permissions.can(admin, 'school.add', GUILD), true);
  assert.equal(s.permissions.can(referee, 'school.add', GUILD), false);
  assert.equal(s.permissions.can(referee, 'match.create', GUILD), true);
  assert.equal(s.permissions.can(nobody, 'tank.search', GUILD), true);
  assert.equal(s.permissions.can(admin, 'school.add', '1'), false, 'unknown servers get nothing');
  assert.equal(s.permissions.can(admin, 'school.add'), true, 'no guild id = old behaviour');
});

test('/help is public in the main server', () => {
  const { s } = setup();
  assert.equal(s.permissions.can(nobody, 'help'), true);
  assert.equal(s.permissions.can(nobody, 'help', GUILD), true);
});

test('viewer command payload only contains read-only browsing commands', () => {
  const commands = loadCommands();
  const main = payloadFor('main', commands);
  const viewer = payloadFor('viewer', commands);
  assert.deepEqual(main.map((c) => c.name).sort(), [...commands.keys()].sort(), 'main gets every command');

  const names = viewer.map((c) => c.name).sort();
  assert.deepEqual(names, ['bite', 'help', 'loadout', 'school', 'tank']);
  assert.ok(!names.includes('match') && !names.includes('admin') && !names.includes('referee'));

  // Collect every registered action path and make sure each one is on the viewer allow-list.
  const paths = [];
  for (const c of viewer) {
    const opts = c.options ?? [];
    if (!opts.some((o) => o.type === 1 || o.type === 2)) paths.push(c.name);
    for (const o of opts) {
      if (o.type === 1) paths.push(`${c.name}.${o.name}`);
      if (o.type === 2) for (const x of o.options) paths.push(`${c.name}.${o.name}.${x.name}`);
    }
  }
  assert.ok(paths.length >= 8);
  for (const p of paths) assert.ok(VIEWER_ACTIONS.has(p), `${p} should not be registered in the viewer server`);
  for (const a of VIEWER_ACTIONS) assert.ok(paths.includes(a), `${a} should be registered in the viewer server`);

  // Registering the viewer payload must not mutate the main command definitions.
  assert.ok(payloadFor('main', commands).find((c) => c.name === 'school').options.some((o) => o.name === 'add'));
  assert.ok(payloadFor('main', commands).find((c) => c.name === 'help').options[0].choices.length > VIEWER_HELP_PAGES.length);
});

test('viewer help: only browsing pages, and the topic choices match', () => {
  const commands = loadCommands();
  const help = payloadFor('viewer', commands).find((c) => c.name === 'help');
  assert.deepEqual(help.options[0].choices.map((c) => c.value).sort(), [...VIEWER_HELP_PAGES].sort());
});
