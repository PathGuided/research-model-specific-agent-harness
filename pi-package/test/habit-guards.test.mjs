// M9–M12 and M10's streak. Run alone: node --test test/habit-guards.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHabitGuards, nextSerialStreak } from '../src/habit-guards.mjs';
import { EDIT_ANCHOR_GUARD, SHELL_PATCH_GUARD } from '../src/texts.mjs';

const inventory = () => ({ allFiles: ['src/router.mjs', 'src/routes/index.mjs', 'test/routes.test.mjs'], testFiles: ['test/routes.test.mjs'] });
const all = { shellPatchGuard: true, serialLookupStop: true, missingPathGuard: true, editAnchorGuard: true };

test('M9 fires on a heredoc that writes a source file, then respects cooldown and cap', () => {
  const g = createHabitGuards({ enabled: all, inventory });
  const patch = { toolName: 'bash', input: { command: "cat > src/a.mjs <<'EOF'\nexport const a = 1;\nEOF" } };
  assert.deepEqual(g.observe({ ...patch, turn: 1 }).map(h => h.note), [SHELL_PATCH_GUARD]);
  assert.deepEqual(g.observe({ ...patch, turn: 2 }), [], 'cooldown of 2 turns');
  assert.equal(g.observe({ ...patch, turn: 3 }).length, 1);
  assert.deepEqual(g.observe({ ...patch, turn: 9 }), [], 'cap of 2 per session');
});

test('M9 stays silent for heredocs to /tmp and for read-only shell', () => {
  const g = createHabitGuards({ enabled: all, inventory });
  assert.deepEqual(g.observe({ toolName: 'bash', input: { command: "cat > /tmp/x.json <<'EOF'\n{}\nEOF" }, turn: 1 }), []);
  assert.deepEqual(g.observe({ toolName: 'bash', input: { command: "sed -n '1,20p' src/router.mjs" }, turn: 5 }), []);
});

test('M11 lists relative test files and files near the missing target', () => {
  const g = createHabitGuards({ enabled: all, inventory });
  const [hit] = g.observe({ toolName: 'read', input: { path: 'test/router.test.mjs' }, text: 'ENOENT: no such file or directory', isError: true, turn: 1 });
  assert.equal(hit.id, 'M11');
  assert.match(hit.note, /Existing test files: test\/routes\.test\.mjs/);
  assert.match(hit.note, /near target: test\/routes\.test\.mjs, src\/router\.mjs/);
  assert.doesNotMatch(hit.note, /\/Users\/|\/home\/[a-z]/, 'no absolute paths');
});

test('M12 fires on an edit that does not match, but not on a missing file', () => {
  const g = createHabitGuards({ enabled: { editAnchorGuard: true }, inventory });
  const missing = g.observe({ toolName: 'edit', input: { path: 'x' }, text: 'ENOENT: no such file', isError: true, turn: 1 });
  assert.deepEqual(missing, []);
  const [hit] = g.observe({ toolName: 'edit', input: { path: 'src/router.mjs' }, text: 'Could not find the exact text in src/router.mjs', isError: true, turn: 1 });
  assert.equal(hit.note, EDIT_ANCHOR_GUARD);
});

test('M10 fires on a lookup after three single-call lookup turns, not before', () => {
  const g = createHabitGuards({ enabled: all, inventory });
  const read = { toolName: 'read', input: { path: 'src/router.mjs' }, turn: 4 };
  assert.deepEqual(g.observe({ ...read, serialStreak: 2 }), []);
  const [hit] = g.observe({ ...read, serialStreak: 3 });
  assert.equal(hit.id, 'M10');
  assert.match(hit.note, /^\[env\] Checkout files \(relative paths\): src\/router\.mjs, src\/routes\/index\.mjs/);
  assert.deepEqual(g.observe({ toolName: 'edit', input: {}, turn: 9, serialStreak: 5 }), [], 'an edit is not a lookup');
});

test('disabled guards never fire', () => {
  const g = createHabitGuards({ enabled: {}, inventory });
  assert.deepEqual(g.observe({ toolName: 'bash', input: { command: "sed -i 's/a/b/' src/a.mjs" }, turn: 1 }), []);
});

test('the serial streak counts one-call turns that only look things up', () => {
  let s = 0;
  s = nextSerialStreak(s, [{ name: 'read', input: {} }]);
  s = nextSerialStreak(s, [{ name: 'bash', input: { command: 'ls src' } }]);
  assert.equal(s, 2);
  assert.equal(nextSerialStreak(s, [{ name: 'read', input: {} }, { name: 'read', input: {} }]), 0, 'a batched turn resets it');
  assert.equal(nextSerialStreak(s, [{ name: 'bash', input: { command: 'npm test' } }]), 0, 'a test run resets it');
  assert.equal(nextSerialStreak(s, [{ name: 'edit', input: {} }]), 0, 'an edit resets it');
});
