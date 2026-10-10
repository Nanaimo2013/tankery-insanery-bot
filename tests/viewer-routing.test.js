'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../config/config');
const { openDatabase } = require('../src/database/database');
const { createServices } = require('../src/services');
const { createEmbeds } = require('../src/utils/embeds');
const { seedDatabase } = require('../src/database/seed');
const { loadCommands } = require('../src/commands');
const { env, admin, nobody, GUILD } = require('./helpers');
const interactionCreate = require('../src/events/interactionCreate');
const guildCreate = require('../src/events/guildCreate');

const VIEWER = '777777777777777777';
const OTHER = '888888888888888888';

function ctxFor() {
  const config = loadConfig(env({ VIEWER_GUILD_ID: VIEWER }));
  const services = createServices(config, { db: openDatabase(':memory:') });
  seedDatabase(services);
  return { config, services, embeds: createEmbeds(config), client: null, commands: loadCommands() };
}

/** Minimal fake slash-command interaction that records what the bot replied. */
function slash(ctx, { guildId, member = nobody, command, group = null, sub = null, userId = 'u' + Math.random() }) {
  const out = { replies: [], executed: false };
  const reply = async (p) => { out.replies.push(p); out.last = JSON.stringify(p); };
  return {
    out,
    commandName: command,
    guildId,
    member,
    user: { id: userId },
    inGuild: () => Boolean(guildId),
    isAutocomplete: () => false,
    isChatInputCommand: () => true,
    isMessageComponent: () => false,
    isModalSubmit: () => false,
    options: { getSubcommandGroup: () => group, getSubcommand: () => sub, getString: () => null, getInteger: () => null, getBoolean: () => null },
    replied: false,
    deferred: false,
    reply,
    followUp: reply,
    editReply: reply,
  };
}

function button(guildId, customId, member = nobody) {
  const out = { replies: [] };
  const reply = async (p) => { out.replies.push(p); out.last = JSON.stringify(p); };
  return { out, guildId, member, customId, user: { id: 'u' + Math.random() }, inGuild: () => true, isAutocomplete: () => false, isChatInputCommand: () => false, isMessageComponent: () => true, isModalSubmit: () => false, isButton: () => true, replied: false, deferred: false, reply, followUp: reply, editReply: reply, update: reply };
}

test('viewer server: a match command is refused with a pointer to the main server', async () => {
  const ctx = ctxFor();
  let ran = false;
  ctx.commands.get('match').execute = async () => { ran = true; };
  const i = slash(ctx, { guildId: VIEWER, member: admin, command: 'match', sub: 'list' });
  await interactionCreate.execute(ctx, i);
  assert.equal(ran, false, 'match.list must not execute in the viewer server, even for an admin');
  assert.match(i.out.last, /main Tankery Insanery server/);
});

test('viewer server: admin/edit commands are refused too', async () => {
  const ctx = ctxFor();
  for (const [command, sub, group] of [['school', 'add'], ['tank', 'remove'], ['loadout', 'add-tank'], ['admin', 'panel'], ['school', 'add-tank', 'loadout']]) {
    let ran = false;
    ctx.commands.get(command).execute = async () => { ran = true; };
    const i = slash(ctx, { guildId: VIEWER, member: admin, command, sub, group });
    await interactionCreate.execute(ctx, i);
    assert.equal(ran, false, `${command} ${group ?? ''} ${sub}`);
  }
});

test('viewer server: browsing commands run for everybody', async () => {
  const ctx = ctxFor();
  for (const [command, sub, group] of [['school', 'list'], ['school', 'view'], ['school', 'tanks'], ['school', 'view', 'loadout'], ['loadout', 'view'], ['tank', 'list'], ['tank', 'search'], ['tank', 'info'], ['help', null]]) {
    let ran = false;
    ctx.commands.get(command).execute = async () => { ran = true; };
    const i = slash(ctx, { guildId: VIEWER, member: nobody, command, sub, group });
    await interactionCreate.execute(ctx, i);
    assert.equal(ran, true, `${command} ${group ?? ''} ${sub ?? ''} should work in the viewer server`);
  }
});

test('main server: roles still gate commands exactly as before', async () => {
  const ctx = ctxFor();
  let ran = 0;
  ctx.commands.get('school').execute = async () => { ran += 1; };
  await interactionCreate.execute(ctx, slash(ctx, { guildId: GUILD, member: nobody, command: 'school', sub: 'add' }));
  assert.equal(ran, 0, 'public cannot /school add');
  await interactionCreate.execute(ctx, slash(ctx, { guildId: GUILD, member: admin, command: 'school', sub: 'add' }));
  assert.equal(ran, 1, 'admin can /school add in the main server');
  await interactionCreate.execute(ctx, slash(ctx, { guildId: GUILD, member: nobody, command: 'school', sub: 'list' }));
  assert.equal(ran, 2, 'public can /school list');
});

test('unknown servers are rejected', async () => {
  const ctx = ctxFor();
  let ran = false;
  ctx.commands.get('school').execute = async () => { ran = true; };
  const i = slash(ctx, { guildId: OTHER, member: admin, command: 'school', sub: 'list' });
  await interactionCreate.execute(ctx, i);
  assert.equal(ran, false);
  assert.match(i.out.last, /only works inside/);
});

test('viewer server: only list/help controls work; wizard, match and panel buttons are refused', async () => {
  const ctx = ctxFor();
  for (const id of ['wz:start', 'mt:pick:1', 'pn:admin']) {
    const b = button(VIEWER, id, admin);
    await interactionCreate.execute(ctx, b);
    assert.match(b.out.last, /main Tankery Insanery server/, id);
  }
  const ok = button(VIEWER, 'hp:close:home');
  ok.update = async (p) => { ok.out.last = 'updated'; };
  await interactionCreate.execute(ctx, ok);
  assert.equal(ok.out.last, 'updated');
});

test('the bot stays in the main and viewer servers but leaves any other server', async () => {
  const ctx = ctxFor();
  const left = [];
  const fake = (id) => ({ id, name: id, leave: async () => { left.push(id); } });
  await guildCreate.execute(ctx, fake(GUILD));
  await guildCreate.execute(ctx, fake(VIEWER));
  await guildCreate.execute(ctx, fake(OTHER));
  assert.deepEqual(left, [OTHER]);
});
