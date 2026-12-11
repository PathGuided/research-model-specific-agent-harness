// U7, U8, U9, U12, U13 and M8. Run alone: node --test test/tool-ergonomics.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEditMismatchHelper, createReadWidener, foldOverlappingEdits } from '../src/files.mjs';
import { applyReviewTimeout, broadTraversalRefusal, createBashSliceTip, createRunawayGuard } from '../src/loop-guards.mjs';
import { isPureFileSliceCommand } from '../src/shell.mjs';
import { BASH_SLICE_TIP } from '../src/texts.mjs';

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'workhorse-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test('U7 folds two overlapping hunks into one equivalent hunk', t => {
  const dir = project({ 'a.mjs': 'function run() {\n  return 1;\n}\n' });
  t.after(() => rmSync(dir, { recursive: true }));
  const input = {
    path: 'a.mjs',
    edits: [
      { oldText: 'function run() {', newText: 'function helper() {}\n\nfunction run() {' },
      { oldText: 'function run() {\n  return 1;', newText: 'function run() {\n  return 2;' },
    ],
  };
  assert.deepEqual(foldOverlappingEdits(input, dir), { folded: true, from: 2 });
  assert.deepEqual(input.edits, [{
    oldText: 'function run() {\n  return 1;',
    newText: 'function helper() {}\n\nfunction run() {\n  return 2;',
  }]);
});

test('U7 leaves separate or ambiguous hunks for Pi to handle', t => {
  const dir = project({ 'a.mjs': 'one\ntwo\nthree\ntwo\n' });
  t.after(() => rmSync(dir, { recursive: true }));
  const separate = { path: 'a.mjs', edits: [{ oldText: 'one', newText: '1' }, { oldText: 'three', newText: '3' }] };
  assert.equal(foldOverlappingEdits(separate, dir).folded, false);
  const ambiguous = { path: 'a.mjs', edits: [{ oldText: 'two', newText: '2' }, { oldText: 'two\nthree', newText: 'x' }] };
  assert.equal(foldOverlappingEdits(ambiguous, dir).folded, false);
});

test('U8 shows numbered current lines on the second consecutive failed edit only', t => {
  const dir = project({ 'a.mjs': Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n') });
  t.after(() => rmSync(dir, { recursive: true }));
  const helper = createEditMismatchHelper(dir);
  const failed = { toolName: 'edit', input: { path: 'a.mjs', edits: [{ oldText: 'line 30\nline 31 changed', newText: '' }] }, isError: true };
  assert.equal(helper.observe(failed), null);
  const note = helper.observe(failed);
  assert.match(note, /^\[current file excerpt around line 30:\n10: line 10\n/);
  assert.match(note, /\n50: line 50\n\]$/);
  helper.observe({ toolName: 'edit', input: { path: 'a.mjs' }, isError: false });
  assert.equal(helper.observe(failed), null, 'a successful edit resets the count');
});

test('U9 tips after 3 of the last 6 bash calls slice files', () => {
  const tip = createBashSliceTip('/p');
  assert.equal(tip.observe('bash', { command: "sed -n '1,40p' a.mjs" }), null);
  assert.equal(tip.observe('bash', { command: 'npm test' }), null);
  assert.equal(tip.observe('bash', { command: 'cat b.mjs' }), null);
  assert.equal(tip.observe('bash', { command: 'head -n 20 c.mjs' }), BASH_SLICE_TIP);
  assert.equal(tip.observe('bash', { command: 'cat d.mjs' }), null, 'the window resets after a tip');
});

test('a file slice is a single print of a file, not a pipeline or in-place edit', () => {
  assert.equal(isPureFileSliceCommand("cd /p && sed -n '10,20p' a.mjs", '/p'), true);
  assert.equal(isPureFileSliceCommand("sed -i 's/a/b/' a.mjs"), false);
  assert.equal(isPureFileSliceCommand('cat a.mjs | grep x'), false);
  assert.equal(isPureFileSliceCommand('tail -f log.txt'), false);
  assert.equal(isPureFileSliceCommand("awk 'NR>=5 && NR<=9' a.mjs"), true);
});

test('U12 warns once on a repeated failing call, then stops the run if it continues', () => {
  const guard = createRunawayGuard();
  const call = { toolName: 'bash', input: { command: 'npm run flaky' }, content: [{ type: 'text', text: 'Error: port 3000 in use (pid 4812)' }], isError: true };
  const notes = [1, 2, 3, 4].map(() => guard.observe(call));
  assert.deepEqual(notes.slice(0, 3), [null, null, null]);
  assert.match(notes[3], /^Runaway loop detected \(exact_action_repeat\): 4 consecutive identical bash calls\./);
  assert.equal(guard.checkCall('bash'), null, 'no stop right after the warning');
  guard.observe(call);
  guard.observe(call);
  const stop = guard.checkCall('bash');
  assert.equal(stop.block, true);
  assert.equal(stop.terminate, true);
});

test('U12 stays silent while results change', () => {
  const guard = createRunawayGuard();
  for (let i = 0; i < 8; i += 1) {
    assert.equal(guard.observe({ toolName: 'read', input: { path: 'a' }, content: [{ type: 'text', text: `version ${'x'.repeat(i)}` }] }), null);
  }
});

test('U13 refuses recursive scans of /, home, and directories above the project', () => {
  const cwd = '/home/dev/work/app';
  const home = '/home/dev';
  assert.match(broadTraversalRefusal('bash', { command: 'grep -rn TODO ~' }, cwd, home), /^Refused broad traversal at ~/);
  assert.match(broadTraversalRefusal('bash', { command: 'find / -name "*.env"' }, cwd, home), /at \//);
  assert.match(broadTraversalRefusal('bash', { command: 'rg foo ..' }, cwd, home), /at \.\./);
  assert.match(broadTraversalRefusal('grep', { pattern: 'x', path: '/home/dev' }, cwd, home), /at \/home\/dev/);
  assert.equal(broadTraversalRefusal('bash', { command: 'grep -rn TODO src' }, cwd, home), null);
  assert.equal(broadTraversalRefusal('bash', { command: 'rg foo ../other-app' }, cwd, home), null, 'a sibling project is not broad');
  assert.equal(broadTraversalRefusal('bash', { command: 'grep TODO ~/notes.txt' }, cwd, home), null, 'not recursive');
});

test('U13 gives reviewer commands a 120 s timeout and caps them at 600 s', () => {
  const a = { command: 'npm test' };
  applyReviewTimeout(a);
  assert.equal(a.timeout, 120);
  const b = { command: 'npm test', timeout: 3600 };
  applyReviewTimeout(b);
  assert.equal(b.timeout, 600);
});

test('M8 widens the narrow read of a short file to the whole file, once', t => {
  const dir = project({ 'short.mjs': 'a\nb\nc\n', 'long.mjs': 'x\n'.repeat(2000) });
  t.after(() => rmSync(dir, { recursive: true }));
  const widener = createReadWidener(dir, { maxFileLines: 1500, narrowLimit: 600, minNarrowReads: 1 });
  const input = { path: 'short.mjs', offset: 2, limit: 1 };
  assert.deepEqual(widener.observe(input), { widened: true, lineCount: 3 });
  assert.deepEqual(input, { path: 'short.mjs', offset: 1, limit: 1500 });
  assert.equal(widener.observe({ path: 'short.mjs', offset: 1, limit: 1 }).widened, false, 'once per file');
  assert.equal(widener.observe({ path: 'long.mjs', offset: 1, limit: 10 }).widened, false, 'longer than the cap');
  assert.equal(widener.observe({ path: '../outside.mjs', offset: 1, limit: 10 }).widened, false, 'outside the project');
});
