// Profiles (M1–M3, M6) and how a session combines the guards.
// Run alone: node --test test/session.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkhorseSession } from '../src/session.mjs';
import { parseProfilesSwitch, resolveProfile, STUDY_PROFILES, thinkingCeiling } from '../src/profiles.mjs';
import { CONCISE_REASONING, SHELL_PATCH_GUARD } from '../src/texts.mjs';

const inventory = () => ({ allFiles: ['src/a.mjs', 'test/a.test.mjs'], testFiles: ['test/a.test.mjs'] });
const deepseek = STUDY_PROFILES['deepseek/deepseek-flash'];
const terra = STUDY_PROFILES['openai-codex/gpt-6.1-terra'];
const patch = { toolName: 'bash', input: { command: "python3 - <<'PY'\nopen('src/a.mjs','w').write('x')\nPY" }, content: [{ type: 'text', text: '' }] };

test('M1 matches the exact provider/model only', () => {
  assert.equal(resolveProfile('deepseek', 'deepseek-flash').via, 'exact');
  assert.equal(resolveProfile('deepseek', 'deepseek-flash:high').studyKey, 'deepseek/deepseek-flash', 'a thinking suffix is ignored');
  assert.equal(resolveProfile('openrouter', 'deepseek/deepseek-flash').profile, null, 'same weights through another provider do not match');
  const bound = resolveProfile('my-router', 'muse-ember-1.1', { 'my-router/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1:free' });
  assert.equal(bound.via, 'binding');
});

test('M1 switch accepts only 0 and 1', () => {
  assert.equal(parseProfilesSwitch({}), true);
  assert.equal(parseProfilesSwitch({ WORKHORSE_PROFILES: '0' }), false);
  assert.throws(() => parseProfilesSwitch({ WORKHORSE_PROFILES: 'yes' }), /expected "0" or "1"/);
});

test('M2 lowers thinking to the profile level and never raises it', () => {
  assert.equal(thinkingCeiling('max', 'high'), 'high');
  assert.equal(thinkingCeiling('medium', 'high'), null);
  assert.equal(thinkingCeiling('max', null), null);
});

test('M3 removes the concise-reasoning note for DeepSeek builders only', () => {
  const ds = createWorkhorseSession({ cwd: '/p', profile: deepseek, inventory });
  assert.equal(ds.systemSections().workhorse_reasoning, undefined);
  const dsReview = createWorkhorseSession({ cwd: '/p', role: 'review', profile: deepseek, inventory });
  assert.equal(dsReview.systemSections().workhorse_reasoning, CONCISE_REASONING);
  const universal = createWorkhorseSession({ cwd: '/p', profile: null, inventory });
  assert.equal(universal.systemSections().workhorse_reasoning, CONCISE_REASONING);
});

test('M6 sends the Turn-1 inventory only for profiles that use it', () => {
  assert.match(createWorkhorseSession({ cwd: '/p', profile: deepseek, inventory }).turn1Message(), /^\[env\] Checkout files \(relative paths\): src\/a\.mjs, test\/a\.test\.mjs/);
  assert.equal(createWorkhorseSession({ cwd: '/p', profile: terra, inventory }).turn1Message(), null);
});

test('a profiled guard appends its note; without the profile it is only recorded as would-have-fired', () => {
  const live = createWorkhorseSession({ cwd: '/p', profile: deepseek, inventory });
  live.startTurn();
  const a = live.toolResult(patch);
  assert.deepEqual(a.notes, [SHELL_PATCH_GUARD]);

  const universal = createWorkhorseSession({ cwd: '/p', profile: null, inventory });
  universal.startTurn();
  const b = universal.toolResult(patch);
  assert.deepEqual(b.notes, []);
  assert.deepEqual(b.events, [{ id: 'M9', action: 'would have fired' }]);
  assert.deepEqual(universal.summary().wouldHaveFired, { M9: 1 });
});

test('a clean tool result adds nothing', () => {
  const s = createWorkhorseSession({ cwd: '/p', profile: deepseek, inventory });
  s.startTurn();
  assert.deepEqual(s.toolResult({ toolName: 'read', input: { path: 'src/a.mjs' }, content: [{ type: 'text', text: 'x' }] }), { notes: [], events: [] });
});

test('habit guards do not run in the review role', () => {
  const s = createWorkhorseSession({ cwd: '/p', role: 'review', profile: deepseek, inventory });
  s.startTurn();
  assert.deepEqual(s.toolResult(patch), { notes: [], events: [] });
});
