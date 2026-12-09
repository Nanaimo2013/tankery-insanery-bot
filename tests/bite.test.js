'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');
const bite = require('../src/commands/fun/bite');
const { createEmbeds } = require('../src/utils/embeds');

const OWNER = '853097698302230579';

function fakeInteraction(userId, targetId) {
  const sent = [];
  return { sent, user: { id: userId }, options: { getUser: () => ({ id: targetId }) }, reply: async (p) => sent.push(p) };
}

test('bite counter increments per biter/target pair', () => {
  const { s } = setup();
  assert.equal(s.bites.get(OWNER, 'a'), 0);
  assert.equal(s.bites.record(OWNER, 'a'), 1);
  assert.equal(s.bites.record(OWNER, 'a'), 2);
  assert.equal(s.bites.record(OWNER, 'b'), 1);
  assert.equal(s.bites.get(OWNER, 'a'), 2);
});

test('/bite is owner-only and replies publicly with an embed + count', async () => {
  const { config, s } = setup();
  const ctx = { config, services: s, embeds: createEmbeds(config) };
  await assert.rejects(() => bite.execute(ctx, fakeInteraction('999999999999999999', '1')), /owner/i);
  assert.equal(s.bites.get('999999999999999999', '1'), 0);

  const i = fakeInteraction(OWNER, '123456789012345678');
  await bite.execute(ctx, i);
  await bite.execute(ctx, fakeInteraction(OWNER, '123456789012345678'));
  assert.equal(s.bites.get(OWNER, '123456789012345678'), 2);
  assert.equal(i.sent[0].flags, undefined, 'public reply');
  assert.match(i.sent[0].embeds[0].data.description, /Bite count:\*\* 1 time/);
  assert.equal(i.sent[0].embeds[0].data.image.url, 'attachment://bite.gif');
  assert.ok(require('node:fs').existsSync(bite.GIF_FILE), 'assets/bite.gif exists');
});

test('/bite is registered in both the main and viewer servers', () => {
  const { payloadFor, loadCommands } = require('../src/commands');
  assert.ok(payloadFor('viewer', loadCommands()).some((c) => c.name === 'bite'));
  assert.ok(payloadFor('main', loadCommands()).some((c) => c.name === 'bite'));
});
