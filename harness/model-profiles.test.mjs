import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  BUILD_COMPLETE_AUDIT,
  MODEL_PROFILES,
  REVIEW_MED_NEEDS_FIX_CHALLENGE,
  buildSelfReviewPolicyFor,
  decisionBoundaryChallengeFor,
  effectiveModelSelectorFor,
  modelProfilePromptFor,
  modelProfilesEnabled,
  normalizeModelProfileKey,
  readWidenerOptionsFor,
  resolvedProfileSummaryFor,
  secondOpinionOnPassFor,
  shouldSuppressBoundedReasoningFor,
} from './model-profiles.mjs';
import { createSmallFileReadWidener } from './read-widener.mjs';

test('SPEC_RUNTIME_MODEL_PROFILES=0 disables all six layers cleanly', () => {
  const off = { env: { SPEC_RUNTIME_MODEL_PROFILES: '0' } };
  assert.equal(modelProfilesEnabled(off), false);
  assert.equal(effectiveModelSelectorFor('deepseek/deepseek-flash:max', 'owner', off), 'deepseek/deepseek-flash:max');
  assert.equal(shouldSuppressBoundedReasoningFor('deepseek/deepseek-flash:max', 'owner', off), false);
  assert.equal(readWidenerOptionsFor('subq/subq-savant-1.4:max', off), null);
  assert.equal(decisionBoundaryChallengeFor('openai-codex/gpt-6.1-terra:high', 'stage-complete', { verdict: 'needs-fix', findings: [] }, off), null);
  assert.equal(secondOpinionOnPassFor('openrouter-muse-google-vertex/meta/muse-ember:max', off), false);
  assert.equal(buildSelfReviewPolicyFor('deepseek/deepseek-flash:max', off), null);
  assert.equal(resolvedProfileSummaryFor('deepseek/deepseek-flash:max', off).enabled, false);
});

test('exact provider/model keying isolates Muse Ember 1.1:free from Muse Ember 1.0', () => {
  const on = { env: { SPEC_RUNTIME_MODEL_PROFILES: '1' } };
  const ember10 = 'openrouter-muse-google-vertex/meta/muse-ember:max';
  const ember11 = 'openrouter-meta/meta/muse-ember-1.1:free:max';

  assert.equal(normalizeModelProfileKey(ember11), 'openrouter-meta/meta/muse-ember-1.1:free');
  assert.equal(effectiveModelSelectorFor(ember10, 'owner', on), 'openrouter-muse-google-vertex/meta/muse-ember:high');
  assert.equal(effectiveModelSelectorFor(ember10, 'reviewer', on), 'openrouter-muse-google-vertex/meta/muse-ember:medium');
  assert.equal(secondOpinionOnPassFor(ember10, on), true);
  assert.equal(decisionBoundaryChallengeFor(ember10, 'step-complete', { outcome: 'as-specified' }, on), BUILD_COMPLETE_AUDIT);

  // Ember 1.1 stays completely uniform (all-null internal control).
  assert.equal(effectiveModelSelectorFor(ember11, 'owner', on), ember11);
  assert.equal(effectiveModelSelectorFor(ember11, 'reviewer', on), ember11);
  assert.equal(secondOpinionOnPassFor(ember11, on), false);
  assert.equal(decisionBoundaryChallengeFor(ember11, 'step-complete', { outcome: 'as-specified' }, on), null);
});

test('Layer 3 Turn-1 shims are retired (null) for every registered model', () => {
  const on = { env: { SPEC_RUNTIME_MODEL_PROFILES: '1' } };
  for (const key of Object.keys(MODEL_PROFILES)) {
    assert.equal(modelProfilePromptFor(`${key}:max`, 'owner', on), null, `${key} owner shim must be null`);
    assert.equal(modelProfilePromptFor(`${key}:max`, 'reviewer', on), null, `${key} reviewer shim must be null`);
  }
});

test('Layer 5 reviewMedNeedsFixChallenge fires only when no actionable HIGH finding is present', () => {
  const on = { env: { SPEC_RUNTIME_MODEL_PROFILES: '1' } };
  const terra = 'openai-codex/gpt-6.1-terra:medium';

  assert.equal(
    decisionBoundaryChallengeFor(terra, 'stage-complete', {
      verdict: 'needs-fix',
      findings: [{ severity: 'MED', actionable: true }],
    }, on),
    REVIEW_MED_NEEDS_FIX_CHALLENGE,
  );
  assert.equal(
    decisionBoundaryChallengeFor(terra, 'stage-complete', {
      verdict: 'needs-fix',
      findings: [{ severity: 'HIGH', actionable: true }],
    }, on),
    null,
  );
  // Non-actionable HIGH does not suppress the calibration gate.
  assert.equal(
    decisionBoundaryChallengeFor(terra, 'stage-complete', {
      verdict: 'needs-fix',
      findings: [{ severity: 'HIGH', actionable: false }, { severity: 'MED', actionable: true }],
    }, on),
    REVIEW_MED_NEEDS_FIX_CHALLENGE,
  );
});

test('Layer 4 read widener expands narrow reads inside workspace and blocks escapes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'read-widener-test-'));
  try {
    const file = join(dir, 'sample.js');
    writeFileSync(file, Array.from({ length: 100 }, (_, i) => `const line${i} = ${i};`).join('\n') + '\n');

    // Default policy (minNarrowReads: 2): 1st narrow read passes through, 2nd widens once.
    const defaultWidener = createSmallFileReadWidener({ cwd: dir });
    const call1 = { toolName: 'read', input: { path: 'sample.js', offset: 1, limit: 80 } };
    assert.deepEqual(defaultWidener.observeToolCall(call1), { widened: false });
    const call2 = { toolName: 'read', input: { path: 'sample.js', offset: 81, limit: 80 } };
    assert.deepEqual(defaultWidener.observeToolCall(call2), { widened: true, lineCount: 100 });
    assert.deepEqual(call2.input, { path: 'sample.js', offset: 1, limit: 400 });
    // Already widened once; subsequent calls stay unchanged.
    const call3 = { toolName: 'read', input: { path: 'sample.js', offset: 10, limit: 20 } };
    assert.deepEqual(defaultWidener.observeToolCall(call3), { widened: false });

    // SubQ policy (minNarrowReads: 1, narrowLimit: 600, maxFileLines: 1500): widens on 1st narrow read.
    const subqOpts = readWidenerOptionsFor('subq/subq-savant-1.4:max', { env: { SPEC_RUNTIME_MODEL_PROFILES: '1' } });
    const subqWidener = createSmallFileReadWidener({ cwd: dir, ...subqOpts });
    const subqCall = { toolName: 'read', input: { path: 'sample.js', offset: 40, limit: 200 } };
    assert.deepEqual(subqWidener.observeToolCall(subqCall), { widened: true, lineCount: 100 });
    assert.deepEqual(subqCall.input, { path: 'sample.js', offset: 1, limit: 1500 });

    // Path traversal outside cwd is never widened.
    const escapeCall = { toolName: 'read', input: { path: '../outside.txt', offset: 1, limit: 50 } };
    assert.deepEqual(subqWidener.observeToolCall(escapeCall), { widened: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
