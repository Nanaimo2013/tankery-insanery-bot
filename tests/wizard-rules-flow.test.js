'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, referee } = require('./helpers');
const { createEmbeds } = require('../src/utils/embeds');
const wizard = require('../src/ui/wizard');

const { s, config, schools, tanks } = setup();
const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
const USER = '555555555555555555';
let last;
const mk = (extra) => ({ user: { id: USER }, member: referee, isStringSelectMenu: () => false, update: async (p) => { last = p; }, reply: async (p) => { last = p; }, deferUpdate: async () => {}, replied: false, deferred: false, isMessageComponent: () => true, isModalSubmit: () => false, ...extra });
const sel = (v) => ({ values: [v] });
let sid;
const check = (p) => {
  assert.ok(p.components.length <= 5, `rows ${p.components.length}`);
  for (const r of p.components) { const c = r.toJSON().components; assert.ok(c.length <= 5); for (const x of c) if (x.options) assert.ok(x.options.length <= 25); }
};
const act = async (action, extra = {}, args = '') => {
  const parts = ['wz', sid, action, ...(args ? [args] : [])];
  await wizard.handle(ctx, mk(extra), parts);
  check(last);
  return last;
};
test('wizard: players, volunteers and editing loadouts/equipment from the review screen', async () => {
  await wizard.start(ctx, mk({}));
  sid = [...wizard.sessions.keys()][0];
  const st = wizard.sessions.get(sid).state;
  await act('fmt', sel('1'));
  await act('sch', sel(String(schools.bc.id)), '0'); await act('next');
  await act('sch', sel(String(schools.kuro.id)), '0'); await act('next');
  assert.equal(st.step, 'rules');
  let out = last;
  const fields = out.embeds[0].toJSON().fields.map((f) => f.name);
  assert.ok(fields.includes('🚜 Tanks per side') && fields.includes('🙋 Volunteers') && fields.includes('🌙 Night battles'), fields.join());
  await act('players', sel('5'));
  assert.deepEqual([st.draft.hawkPlayers, st.draft.eaglePlayers], [5, 5]);
  await act('vol', sel('1'));
  assert.deepEqual([st.draft.volunteersMode, st.draft.volunteersMax], ['LIMITED', 1]);
  await act('vol', sel('all'));
  assert.deepEqual([st.draft.volunteersMode, st.draft.volunteersMax], ['ALL', null]);
  await act('vol', sel('off'));
  assert.equal(st.draft.volunteersMode, 'OFF');
  // custom modals
  let modal; await act('players', { ...sel('custom'), showModal: async (m) => { modal = m; } }); assert.match(modal.data.custom_id, /playersmodal/);
  const fields2 = (o) => ({ fields: { getTextInputValue: (k) => o[k] } });
  await act('playersmodal', fields2({ h: '4', e: '6' })); assert.deepEqual([st.draft.hawkPlayers, st.draft.eaglePlayers], [4, 6]);
  await assert.rejects(act('playersmodal', fields2({ h: '0', e: '6' })), /between 1 and 50/);
  await act('volmodal', fields2({ n: '2' })); assert.deepEqual([st.draft.volunteersMode, st.draft.volunteersMax], ['LIMITED', 2]);
  await act('players', sel('5'));
  await act('full'); assert.equal(st.draft.fullLoadout, true);
  await act('next'); // rules -> rounds, lending & soft lock
  assert.equal(st.step, 'combat');
  await act('next'); // -> maps, volunteers & notes
  assert.equal(st.step, 'restrictions');
  await act('next'); // -> equipment (tanks skipped by full loadout)
  assert.equal(st.step, 'equipment');
  await act('next'); assert.equal(st.step, 'review');
  const before = JSON.stringify(st.draft.vehicles);
  // edit loadouts from review (full loadout on)
  await act('edittanks');
  assert.equal(st.step, 'tanks'); assert.equal(st.draft.fullLoadout, false); assert.equal(JSON.stringify(st.draft.vehicles), before);
  assert.match(last.content, /Full loadouts was switched off/);
  assert.match(last.embeds[0].toJSON().title, /Editing/);
  // change quantity for school 1 then switch to school 2
  const tankId = Object.keys(st.draft.vehicles.H0)[0];
  await act('qty', fields2({ qty: '1' }), tankId);
  assert.equal(st.draft.vehicles.H0[tankId], 1);
  await act('team', sel('E0')); assert.equal(st.tankKey, 'E0');
  await act('next'); assert.equal(st.step, 'review'); assert.equal(st.returnTo, null);
  await act('editequip'); assert.equal(st.step, 'equipment'); await act('back'); assert.equal(st.step, 'review');
  await act('editrules'); assert.equal(st.step, 'rules'); await act('next'); assert.equal(st.step, 'review');
  const v = s.matches.validate(st.draft, { member: referee });
  assert.deepEqual(v.errors, []);
  const text = last.embeds[0].toJSON().description;
  assert.match(text, /5 vs 5 tanks fighting/); assert.match(text, /Up to 2 per school/);
});
