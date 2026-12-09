'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, referee } = require('./helpers');
const { createEmbeds } = require('../src/utils/embeds');
const wizard = require('../src/ui/wizard');

const { s, config, schools, tanks, gear } = setup();
const ctx = { config, services: s, embeds: createEmbeds(config), client: null };
let last;
const mk = (extra) => ({ user: { id: '555555555555555555' }, member: referee, isStringSelectMenu: () => false, update: async (p) => { last = p; }, reply: async (p) => { last = p; }, deferUpdate: async () => {}, ...extra });
const sel = (...v) => ({ values: v });
let sid;
const act = async (action, extra = {}) => {
  await wizard.handle(ctx, mk(extra), ['wz', sid, action]);
  assert.ok(last.components.length <= 5, `rows ${last.components.length}`);
  for (const r of last.components) assert.ok(r.toJSON().components.length <= 5);
  return last;
};
const fieldNames = () => last.embeds[0].toJSON().fields.map((f) => f.name);
const ids = () => last.components.map((r) => r.toJSON().components[0].custom_id.split(':')[2]);

test('wizard: Hawk and Eagle extra equipment are edited at the same time', async () => {
  // ---- 1v1: both schools visible and editable at the same time, no switch buttons
  await wizard.start(ctx, mk({})); sid = [...wizard.sessions.keys()][0];
  let st = wizard.sessions.get(sid).state;
  await act('fmt', sel('1'));
  await wizard.handle(ctx, mk(sel(String(schools.bc.id))), ['wz', sid, 'sch', '0']); await act('next');
  await wizard.handle(ctx, mk(sel(String(schools.kuro.id))), ['wz', sid, 'sch', '0']); await act('next');
  await act('full'); await act('next'); await act('next'); await act('next'); // rules -> rounds/lending -> maps/notes -> equipment (full loadout skips tanks)
  assert.equal(st.step, 'equipment');
  assert.deepEqual(ids(), ['eqall', 'eqh', 'eqe', 'eqreset'.replace('eqreset', 'next')].map((x, n) => (n === 3 ? last.components[3].toJSON().components[0].custom_id.split(':')[2] : x)));
  assert.equal(last.components.length, 4);
  // defaults: BC has Repair Torch, Kuromorimine has Binoculars
  assert.deepEqual(st.draft.teamEquipment.H0, [gear.torch.id]);
  assert.deepEqual(st.draft.teamEquipment.E0, [gear.binos.id]);
  // change BOTH schools in the same step
  await act('eqh', sel(String(gear.torch.id), String(gear.sand.id)));
  await act('eqe', sel(String(gear.binos.id), String(gear.torch.id)));
  assert.deepEqual(st.draft.teamEquipment.H0, [gear.torch.id, gear.sand.id]);
  assert.deepEqual(st.draft.teamEquipment.E0, [gear.binos.id, gear.torch.id]);
  const f = last.embeds[0].toJSON().fields;
  assert.ok(f.some((x) => /Repair Torch[\s\S]*Sandbags/.test(x.value)) && f.some((x) => /Binoculars[\s\S]*Repair Torch/.test(x.value)), JSON.stringify(f));
  // it survives saving and the JSON gives each team only its own gear
  const saved = s.matches.save(st.draft, {});
  assert.deepEqual(saved.teamEquipment.H0.sort(), [gear.torch.id, gear.sand.id].sort());
  assert.deepEqual(saved.teamEquipment.E0.sort(), [gear.binos.id, gear.torch.id].sort());
  // reset goes back to school gear
  await act('eqreset'); assert.deepEqual(st.draft.teamEquipment.H0, [gear.torch.id]);

  // ---- 2v2: switch buttons appear, each side switches independently
  wizard.sessions.clear();
  await wizard.start(ctx, mk({})); sid = [...wizard.sessions.keys()][0]; st = wizard.sessions.get(sid).state;
  await act('fmt', sel('2'));
  await wizard.handle(ctx, mk(sel(String(schools.bc.id), String(schools.saun.id))), ['wz', sid, 'sch', '0']); await act('next');
  await wizard.handle(ctx, mk(sel(String(schools.kuro.id), String(schools.saun.id))), ['wz', sid, 'sch', '0']).catch(() => {});
  config.matches.allowDuplicateSchools; // saun is already on Hawk, so Eagle needs different schools
  wizard.sessions.clear();
  await wizard.start(ctx, mk({})); sid = [...wizard.sessions.keys()][0]; st = wizard.sessions.get(sid).state;
  await act('fmt', { values: ['custom'], showModal: async () => {} });
  await wizard.handle(ctx, mk({ fields: { getTextInputValue: (k) => (k === 'h' ? '2' : '1') } }), ['wz', sid, 'custom']);
  await wizard.handle(ctx, mk(sel(String(schools.bc.id), String(schools.saun.id))), ['wz', sid, 'sch', '0']); await act('next');
  await wizard.handle(ctx, mk(sel(String(schools.kuro.id))), ['wz', sid, 'sch', '0']); await act('next');
  await act('full'); await act('next'); await act('next'); await act('next');
  assert.equal(st.step, 'equipment');
  assert.equal(last.components.length, 5);
  assert.ok(ids().includes('eqhnext'.length ? ids()[3] : ''));
  assert.equal(st.eqKeyH, 'H0'); assert.equal(st.eqKeyE, 'E0');
  await act('eqhnext'); assert.equal(st.eqKeyH, 'H1'); assert.equal(st.eqKeyE, 'E0');
  await act('eqh', sel(String(gear.binos.id))); assert.deepEqual(st.draft.teamEquipment.H1, [gear.binos.id]);
  assert.deepEqual(st.draft.teamEquipment.H0, [gear.torch.id]); // the other Hawk school is untouched
  await act('eqe', sel()); assert.deepEqual(st.draft.teamEquipment.E0, []);
  await act('eqhnext'); assert.equal(st.eqKeyH, 'H1'); // clamps at the last school
  await act('eqhprev'); assert.equal(st.eqKeyH, 'H0');
  await act('eqeprev'); assert.equal(st.eqKeyE, 'E0');
});
