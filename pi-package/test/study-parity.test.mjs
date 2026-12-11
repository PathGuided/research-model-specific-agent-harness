// Checks this package against the study's published materials in the same repository:
// the profile file against harness/model-profiles.mjs, the VERBATIM texts against
// harness/prompts.md, and M8 against harness/read-widener.mjs. Skipped when the package is
// installed on its own (from npm), where those files are absent.
// Run alone: node --test test/study-parity.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as texts from '../src/texts.mjs';
import { createReadWidener } from '../src/files.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const inRepo = existsSync(join(root, 'harness', 'model-profiles.mjs'));

test('profiles/study-profiles.json is what the study registry produces', { skip: !inRepo }, () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build-profiles.mjs', import.meta.url)), '--check'], { stdio: 'pipe' });
});

test('VERBATIM texts appear word for word in harness/prompts.md', { skip: !inRepo }, () => {
  const prompts = readFileSync(join(root, 'harness', 'prompts.md'), 'utf8');
  for (const [name, text] of Object.entries({
    CONCISE_REASONING: texts.CONCISE_REASONING,
    SHELL_PATCH_GUARD: texts.SHELL_PATCH_GUARD,
    EDIT_ANCHOR_GUARD: texts.EDIT_ANCHOR_GUARD,
    INVENTORY_FOOTER: texts.INVENTORY_FOOTER,
  })) {
    assert.ok(prompts.includes(text), `${name} differs from harness/prompts.md`);
  }
  // M11's fixed lines (the two list lines are filled in at run time).
  for (const line of texts.missingPathGuard('<a>', '<b>').split('\n').filter(l => !l.includes('<'))) {
    assert.ok(prompts.includes(line), `M11 line differs: ${line}`);
  }
});

test('M8 matches harness/read-widener.mjs on the same reads', { skip: !inRepo }, async t => {
  const { createSmallFileReadWidener } = await import(join(root, 'harness', 'read-widener.mjs'));
  const dir = mkdtempSync(join(tmpdir(), 'workhorse-parity-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'short.mjs'), 'a\n'.repeat(50));
  writeFileSync(join(dir, 'long.mjs'), 'a\n'.repeat(3000));
  const options = { maxFileLines: 1500, narrowLimit: 600, minNarrowReads: 1 };
  const ours = createReadWidener(dir, options);
  const study = createSmallFileReadWidener({ cwd: dir, ...options });
  for (const read of [{ path: 'short.mjs', offset: 5, limit: 10 }, { path: 'short.mjs', offset: 1, limit: 3 }, { path: 'long.mjs', offset: 1, limit: 20 }, { path: 'short.mjs', offset: 1, limit: 900 }]) {
    const a = { ...read };
    const b = { ...read };
    ours.observe(a);
    study.observeToolCall({ toolName: 'read', input: b });
    assert.deepEqual(a, b, JSON.stringify(read));
  }
});
