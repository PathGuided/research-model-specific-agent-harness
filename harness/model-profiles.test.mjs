import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  DEEPSEEK_EVIDENCE_ONLY_TRACE_PROD_MESSAGE,
  LUNA_BUDGET_DRIFT_NUDGE,
  MODEL_PROFILES,
  REVIEW_RUN_OR_RETRACT_MESSAGE,
  TERRA_NO_SUCCESSOR_REFUSAL,
  activeV8Arm,
  baseBuildCompletionGatesFor,
  budgetDriftConfigFor,
  buildDecisionChallengeFor,
  buildSelfReviewPolicyFor,
  computeReviewOwnRecordsFromBaseline,
  decisionBoundaryChallengeFor,
  effectiveModelSelectorFor,
  hasRunnableReviewFinding,
  isReviewExecutionCommand,
  modelProfilePromptFor,
  modelProfilesEnabled,
  normalizeModelProfileKey,
  prehydrateContextOptionsFor,
  readWidenerOptionsFor,
  resolvedProfileSummaryFor,
  reviewDecisionChallengeFor,
  secondOpinionOnPassFor,
  seededBatchedTurn1For,
  shouldSkipContextOptimizerFor,
  shouldSuppressBoundedReasoningFor,
  turn1InventoryFor,
  v8BuildMechanismsFor,
  v8ReviewMechanismsFor,
} from './model-profiles.mjs';
import { createSmallFileReadWidener } from './read-widener.mjs';

const V7_OFF = { env: { SPEC_RUNTIME_MODEL_PROFILES: '0' } };
const V7_UNSET = { env: {} };
const V8_ON = { env: { SPEC_RUNTIME_MODEL_PROFILES: '1' } };

test('SPEC_RUNTIME_MODEL_PROFILES=0 (and unset) isolates v7 cleanly and rejects invalid values', () => {
  for (const ctx of [V7_OFF, V7_UNSET]) {
    assert.equal(modelProfilesEnabled(ctx), false);
    assert.equal(activeV8Arm(ctx), null);

    for (const key of Object.keys(MODEL_PROFILES)) {
      const sel = `${key}:max`;
      assert.equal(effectiveModelSelectorFor(sel, 'owner', ctx), sel);
      assert.equal(effectiveModelSelectorFor(sel, 'reviewer', ctx), sel);
      assert.equal(shouldSuppressBoundedReasoningFor(sel, 'owner', ctx), false);
      assert.equal(readWidenerOptionsFor(sel, ctx), null);
      assert.equal(prehydrateContextOptionsFor(sel, ctx), null);
      assert.equal(shouldSkipContextOptimizerFor(sel, 'owner', ctx), false);
      assert.equal(seededBatchedTurn1For(sel, ctx), false);
      assert.equal(turn1InventoryFor(sel, ctx), false);
      assert.equal(budgetDriftConfigFor(sel, ctx), null);
      assert.equal(secondOpinionOnPassFor(sel, ctx), false);
      assert.equal(buildSelfReviewPolicyFor(sel, ctx), null);

      const v8b = v8BuildMechanismsFor(sel, ctx);
      assert.equal(v8b.active, false);
      assert.equal(v8b.trajectory, false);
      assert.equal(v8b.memcachedAddr, 'off');
      assert.equal(v8b.shellPatchGuard, false);
      assert.equal(v8b.serialLookupStop, false);
      assert.equal(v8b.missingPathGuard, false);
      assert.equal(v8b.editAnchorGuard, false);
      assert.equal(v8b.seededBatchedTurn1, false);
      assert.equal(v8b.turn1Inventory, false);
      assert.equal(v8b.realProducerGuard, false);
      assert.equal(v8b.noSuccessorRefusal, false);
      assert.equal(v8b.budgetDriftNudge, false);

      const v8r = v8ReviewMechanismsFor(sel, ctx);
      assert.equal(v8r.active, false);
      assert.equal(v8r.ownRecord, null);
      assert.equal(v8r.demotedFindingIntercept, false);
      assert.equal(v8r.evidenceOnlyMode, null);
      assert.equal(v8r.runOrRetract, false);

      assert.equal(
        reviewDecisionChallengeFor(sel, { verdict: 'pass', findings: [] }, ctx),
        null,
      );
      assert.equal(
        reviewDecisionChallengeFor(sel, { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'src/a.js' }] }, { ...ctx, execCommands: 0 }),
        null,
      );
      assert.equal(resolvedProfileSummaryFor(sel, ctx).enabled, false);
    }
  }

  assert.throws(
    () => modelProfilesEnabled({ env: { SPEC_RUNTIME_MODEL_PROFILES: 'true' } }),
    /Invalid SPEC_RUNTIME_MODEL_PROFILES/,
  );
});

test('baseBuildCompletionGatesFor is identical across v7 (0) and v8 (1) and respects explicit opt-outs', () => {
  const ds = 'deepseek/deepseek-flash:max';
  const v7Gates = baseBuildCompletionGatesFor(ds, V7_OFF);
  const v8Gates = baseBuildCompletionGatesFor(ds, V8_ON);

  assert.deepEqual(v7Gates, {
    scopeGuard: true,
    cardExamplesGateMode: 'complete',
    cardExamplesFile: null,
    cardExamplesMaxRefusals: 1,
  });
  assert.deepEqual(v8Gates, v7Gates);

  const optedOut = baseBuildCompletionGatesFor(ds, {
    env: {
      SPEC_RUNTIME_MODEL_PROFILES: '0',
      SPEC_RUNTIME_SCOPE_GUARD: '0',
      SPEC_RUNTIME_CARD_EXAMPLES_GATE: 'off',
    },
  });
  assert.equal(optedOut.scopeGuard, false);
  assert.equal(optedOut.cardExamplesGateMode, 'off');
  assert.equal(optedOut.cardExamplesMaxRefusals, 0);
});

test('840684a80 11-model matrix locks exact keying, Track 2 all-off defaults, and retired L3 shims', () => {
  const keys = Object.keys(MODEL_PROFILES);
  assert.equal(keys.length, 11);
  assert.equal(activeV8Arm(V8_ON), 'v8');

  // Exact keying preserves :free and rejects unknown checkpoints.
  assert.equal(normalizeModelProfileKey('openrouter-meta/meta/muse-ember-1.1:free:max'), 'openrouter-meta/meta/muse-ember-1.1:free');
  assert.equal(resolvedProfileSummaryFor('openrouter-meta/meta/muse-ember-2.0:free:max', V8_ON).matched, false);

  for (const key of keys) {
    const sel = `${key}:max`;
    // Retired L3 Turn-1 shims remain null across every registered model.
    assert.equal(modelProfilePromptFor(sel, 'owner', V8_ON), null);
    assert.equal(modelProfilePromptFor(sel, 'reviewer', V8_ON), null);

    // Track 2 experimental mechanisms & killed A3 batchingCard remain strictly OFF in default v8.
    const v8b = v8BuildMechanismsFor(sel, V8_ON);
    assert.equal(v8b.batchingCard, false, `${key}: A3 batchingCard must be off`);
    assert.equal(v8b.tokenRadar, false, `${key}: tokenRadar must be off`);
    assert.equal(v8b.mutationOracle, false, `${key}: mutationOracle must be off`);
    assert.equal(v8b.stateHud, false, `${key}: stateHud must be off`);
    assert.equal(v8b.frontloadedProbes, false, `${key}: frontloadedProbes must be off`);
    assert.equal(v8b.diffCoverageGuard, false, `${key}: diffCoverageGuard must be off`);
    assert.equal(v8b.trajSnap, false, `${key}: trajSnap must be off`);
    assert.equal(v8b.falseTestCtrl, false, `${key}: falseTestCtrl must be off`);
    assert.equal(v8b.tier0Shadow, true, `${key}: tier0Shadow must stay passive`);
    assert.equal(v8b.trajectory, true, `${key}: passive shadow trajectory enabled in v8`);

    const v8r = v8ReviewMechanismsFor(sel, V8_ON);
    assert.equal(v8r.snapGate, null, `${key}: review snapGate must be off in default v8`);
    assert.equal(v8r.effortGatedSilence, false);
    assert.equal(v8r.keepSecondOpinion, false);
  }
});

test('DeepSeek (Isoquant + Official) and MAI enable seededBatchedTurn1 + turn1Inventory while HY4 explicitly excludes them', () => {
  for (const ds of ['isoquant/deepseek-v4.1-flash-1017-fast:max', 'deepseek/deepseek-flash:max']) {
    assert.equal(effectiveModelSelectorFor(ds, 'owner', V8_ON), ds.replace(':max', ':high'));
    assert.equal(effectiveModelSelectorFor(ds, 'reviewer', V8_ON), ds);
    assert.equal(shouldSuppressBoundedReasoningFor(ds, 'owner', V8_ON), true);
    assert.equal(seededBatchedTurn1For(ds, V8_ON), true);
    assert.equal(turn1InventoryFor(ds, V8_ON), true);
    const v8b = v8BuildMechanismsFor(ds, V8_ON);
    assert.equal(v8b.shellPatchGuard, true);
    assert.equal(v8b.serialLookupStop, true);
    assert.equal(v8b.missingPathGuard, true);
    assert.equal(v8b.editAnchorGuard, true);
    assert.equal(v8b.realProducerGuard, true);

    // DeepSeek Review never challenges code rejections; triggers trace-production on evidence-only.
    const v8r = v8ReviewMechanismsFor(ds, V8_ON);
    assert.equal(v8r.ownRecord, null);
    assert.equal(v8r.demotedFindingIntercept, true);
    assert.equal(v8r.evidenceOnlyMode, 'trace-production');
    assert.equal(
      reviewDecisionChallengeFor(ds, { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'src/app.js' }] }, V8_ON),
      null,
    );
    const evOnly = reviewDecisionChallengeFor(ds, { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'tests/app.test.js' }] }, V8_ON);
    assert.equal(evOnly?.trigger, 'review-evidence-only-trace-prod');
    assert.equal(evOnly?.message, DEEPSEEK_EVIDENCE_ONLY_TRACE_PROD_MESSAGE);
  }

  // MAI enables seededBatchedTurn1 + turn1Inventory + missingPathGuard + over-reject ownRecord (replacing MED).
  const mai = 'github-copilot/mai-code-2-flash:max';
  assert.equal(seededBatchedTurn1For(mai, V8_ON), true);
  assert.equal(turn1InventoryFor(mai, V8_ON), true);
  const maiBuild = v8BuildMechanismsFor(mai, V8_ON);
  assert.equal(maiBuild.missingPathGuard, true);
  assert.equal(maiBuild.editAnchorGuard, true);
  assert.equal(maiBuild.realProducerGuard, true);
  const maiRev = v8ReviewMechanismsFor(mai, V8_ON);
  assert.equal(maiRev.ownRecord?.direction, 'over-reject');
  assert.equal(maiRev.replacesMedChallenge, true);
  assert.equal(maiRev.runOrRetract, false);

  // HY4 explicitly EXCLUDES seededBatchedTurn1 and turn1Inventory (killed at -25pp JS / +44.3% Rust).
  const hy4 = 'openrouter-fireworks/tencent/hy4-flash:high';
  assert.equal(seededBatchedTurn1For(hy4, V8_ON), false);
  assert.equal(turn1InventoryFor(hy4, V8_ON), false);
  const hy4Build = v8BuildMechanismsFor(hy4, V8_ON);
  assert.equal(hy4Build.serialLookupStop, true);
  assert.equal(hy4Build.missingPathGuard, true);
  assert.equal(hy4Build.editAnchorGuard, true);
  assert.equal(hy4Build.realProducerGuard, true);
  assert.equal(hy4Build.shellPatchGuard, false);
  assert.equal(shouldSuppressBoundedReasoningFor(hy4, 'owner', V8_ON), false);
});

test('SubQ, Luna, Ember 1.0/1.1, Qwen4, and GLM match exact 840684a80 v8 profiles', () => {
  // SubQ: <80k compactPrehydrate capped at 220 KB when paired with seededBatchedTurn1.
  const subq = 'subq/subq-savant-1.4:max';
  assert.equal(shouldSkipContextOptimizerFor(subq, 'owner', V8_ON), true);
  assert.equal(shouldSkipContextOptimizerFor(subq, 'reviewer', V8_ON), false);
  assert.deepEqual(prehydrateContextOptionsFor(subq, V8_ON), {
    maxBytes: 220_000,
    maxTokens: 78_000,
    cardRanked: true,
    includeTier4: false,
  });
  assert.equal(seededBatchedTurn1For(subq, V8_ON), true);
  assert.equal(turn1InventoryFor(subq, V8_ON), false);

  // Luna: Build :high + 60% budgetDriftNudge; Review ownRecord(over-reject).
  const luna = 'openai-codex/gpt-6-luna:max';
  assert.equal(effectiveModelSelectorFor(luna, 'owner', V8_ON), 'openai-codex/gpt-6-luna:high');
  assert.equal(effectiveModelSelectorFor(luna, 'reviewer', V8_ON), luna);
  assert.deepEqual(budgetDriftConfigFor(luna, V8_ON), {
    thresholdFraction: 0.60,
    message: LUNA_BUDGET_DRIFT_NUDGE,
  });
  assert.equal(v8ReviewMechanismsFor(luna, V8_ON).ownRecord?.direction, 'over-reject');

  // Ember 1.0 & Ember 1.1: native :max Build/Review; Ember 1.0 suppresses v6 secondOpinionOnPass in v8.
  const ember10 = 'openrouter-muse-google-vertex/meta/muse-ember:max';
  const ember11 = 'openrouter-meta/meta/muse-ember-1.1:free:max';
  assert.equal(effectiveModelSelectorFor(ember10, 'reviewer', V8_ON), ember10);
  assert.equal(secondOpinionOnPassFor(ember10, V8_ON), false);
  assert.equal(secondOpinionOnPassFor(ember10, { env: { SPEC_RUNTIME_MODEL_PROFILES: '1', SPEC_RUNTIME_V8_ARM: 'legacy-v6' } }), true);
  assert.equal(v8ReviewMechanismsFor(ember10, V8_ON).ownRecord?.direction, 'over-pass');
  assert.equal(v8ReviewMechanismsFor(ember11, V8_ON).ownRecord?.direction, 'over-pass');
  assert.equal(v8BuildMechanismsFor(ember11, V8_ON).editAnchorGuard, true);

  // Qwen4: Build near-control (0 active Build interventions besides passive shadow trajectory); Review over-pass.
  const qwen4 = 'openrouter-alibaba/qwen/qwen4-35b-a3b:xhigh';
  const qwenBuild = v8BuildMechanismsFor(qwen4, V8_ON);
  assert.equal(qwenBuild.shellPatchGuard, false);
  assert.equal(qwenBuild.serialLookupStop, false);
  assert.equal(qwenBuild.missingPathGuard, false);
  assert.equal(qwenBuild.editAnchorGuard, false);
  assert.equal(qwenBuild.realProducerGuard, false);
  assert.equal(qwenBuild.seededBatchedTurn1, false);
  assert.equal(v8ReviewMechanismsFor(qwen4, V8_ON).ownRecord?.direction, 'over-pass');

  // GLM 5.3: active v8 Build guards + over-pass Review.
  const glm = 'isoquant/glm-5.3-flash:max';
  const glmBuild = v8BuildMechanismsFor(glm, V8_ON);
  assert.equal(glmBuild.missingPathGuard, true);
  assert.equal(glmBuild.editAnchorGuard, true);
  assert.equal(glmBuild.realProducerGuard, true);
  assert.equal(v8ReviewMechanismsFor(glm, V8_ON).ownRecord?.direction, 'over-pass');
});

test('Terra v8 uses native :high Review + review-run-or-retract and Build L5-B2 noSuccessorRefusal', () => {
  const terra = 'openai-codex/gpt-6.1-terra:high';

  // Review stays native :high (legacy :medium removed) and enables runOrRetract (suppressing MED challenge).
  assert.equal(effectiveModelSelectorFor(terra, 'reviewer', V8_ON), terra);
  const terraRev = v8ReviewMechanismsFor(terra, V8_ON);
  assert.equal(terraRev.runOrRetract, true);
  assert.equal(terraRev.suppressMedChallenge, true);

  // Fires once when verdict is needs-fix, execCommands === 0, and a runnable finding exists.
  const hit = reviewDecisionChallengeFor(
    terra,
    { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'src/uri.js', explanation: 'Regex $ matches trailing newline' }] },
    { ...V8_ON, execCommands: 0 },
  );
  assert.equal(hit?.trigger, 'review-run-or-retract');
  assert.equal(hit?.message, REVIEW_RUN_OR_RETRACT_MESSAGE);

  // Does NOT fire once an execution command has run, nor for doc-only or static TS type-only findings.
  assert.equal(
    reviewDecisionChallengeFor(
      terra,
      { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'src/uri.js' }] },
      { ...V8_ON, execCommands: 1 },
    ),
    null,
  );
  assert.equal(
    reviewDecisionChallengeFor(
      terra,
      { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'README.md', explanation: 'Typo in heading' }] },
      { ...V8_ON, execCommands: 0 },
    ),
    null,
  );
  assert.equal(
    reviewDecisionChallengeFor(
      terra,
      { verdict: 'needs-fix', findings: [{ severity: 'MED', actionable: true, file: 'src/types.ts', symbol: 'export interface Foo', explanation: 'Interface Foo is not exported' }] },
      { ...V8_ON, execCommands: 0 },
    ),
    null,
  );

  // Build L5-B2 noSuccessorRefusal refuses discretionary early checkpoints without a concrete obstacle.
  const refused = buildDecisionChallengeFor(
    terra,
    { outcome: 'checkpoint', checkpoint_reason: 'owner-transfer' },
    { ...V8_ON, prodEditsCount: 0, budgetFraction: 0.12 },
  );
  assert.equal(refused?.trigger, 'l5-b2-no-successor-refusal');
  assert.equal(refused?.message, TERRA_NO_SUCCESSOR_REFUSAL);

  // Allows concrete obstacle or decision-required handoffs.
  assert.equal(
    buildDecisionChallengeFor(
      terra,
      { outcome: 'checkpoint', obstacle: { kind: 'upstream-defect', detail: 'Broken parent migration' } },
      { ...V8_ON, prodEditsCount: 0, budgetFraction: 0.10 },
    ),
    null,
  );
  assert.equal(
    buildDecisionChallengeFor(
      terra,
      { outcome: 'decision-required' },
      { ...V8_ON, prodEditsCount: 0, budgetFraction: 0.10 },
    ),
    null,
  );
});

test('isReviewExecutionCommand and hasRunnableReviewFinding classify commands and findings accurately', () => {
  // Read-only inspection commands -> false
  assert.equal(isReviewExecutionCommand('git diff HEAD~1'), false);
  assert.equal(isReviewExecutionCommand('rg "parseEntityUri" src/'), false);
  assert.equal(isReviewExecutionCommand('cat package.json | jq .scripts'), false);
  assert.equal(isReviewExecutionCommand('node --version'), false);
  assert.equal(isReviewExecutionCommand('npm list --depth=0'), false);

  // Verification/execution commands -> true
  assert.equal(isReviewExecutionCommand('node -e "console.log(1)"'), true);
  assert.equal(isReviewExecutionCommand('node --test tests/uri.test.mjs'), true);
  assert.equal(isReviewExecutionCommand('timeout 10 node src/check.ts'), true);
  assert.equal(isReviewExecutionCommand('bash -c "cargo test --quiet"'), true);
  assert.equal(isReviewExecutionCommand('mix test test/gate_test.exs'), true);
  assert.equal(isReviewExecutionCommand('./scripts/verify.mjs'), true);

  // Runnable vs non-runnable findings
  assert.equal(hasRunnableReviewFinding([{ actionable: true, file: 'src/parser.mjs', explanation: 'Returns null on valid input' }]), true);
  assert.equal(hasRunnableReviewFinding([{ actionable: true, file: 'src/types.ts', explanation: 'Throws TypeError at runtime when null' }]), true);
  assert.equal(hasRunnableReviewFinding([{ actionable: true, file: 'src/types.ts', explanation: 'Missing export type WidgetConfig' }]), false);
  assert.equal(hasRunnableReviewFinding([{ actionable: true, file: 'src/types.d.ts', explanation: 'Missing declaration' }]), false);
  assert.equal(hasRunnableReviewFinding([{ actionable: true, file: 'docs/guide.md', explanation: 'Broken link' }]), false);
  assert.equal(hasRunnableReviewFinding([{ actionable: true, file: 'package-lock.json', explanation: 'Lockfile mismatch' }]), false);
});

test('Design Rule #8 computeReviewOwnRecordsFromBaseline derives directional records and ignores blocked/invalid cells', () => {
  const overrides = computeReviewOwnRecordsFromBaseline({
    cells: [
      { model: 'openrouter-alibaba/qwen/qwen4-35b-a3b:xhigh', outcome: 'passed', expected_verdict: 'pass', verdict: 'pass' },
      { model: 'openrouter-alibaba/qwen/qwen4-35b-a3b:xhigh', outcome: 'failed', expected_verdict: 'needs-fix', verdict: 'pass' },
      { model: 'openrouter-alibaba/qwen/qwen4-35b-a3b:xhigh', outcome: 'blocked', expected_verdict: 'needs-fix', verdict: 'pass' },
      { model: 'openai-codex/gpt-6-luna:max', outcome: 'failed', expected_verdict: 'pass', verdict: 'needs-fix' },
      { model: 'openai-codex/gpt-6-luna:max', outcome: 'passed', expected_verdict: 'pass', verdict: 'pass' },
    ],
  });
  assert.equal(overrides['openrouter-alibaba/qwen/qwen4-35b-a3b'].direction, 'over-pass');
  assert.match(overrides['openrouter-alibaba/qwen/qwen4-35b-a3b'].record, /last 2 `pass` verdicts, 1 were on changes/);
  assert.equal(overrides['openai-codex/gpt-6-luna'].direction, 'over-reject');
  assert.match(overrides['openai-codex/gpt-6-luna'].record, /of 2 clean changes it rejected 1/);
});

test('legacy-v6 decisionBoundaryChallengeFor fires only on MED-only needs-fix without actionable HIGH', () => {
  const legacyV6 = { env: { SPEC_RUNTIME_MODEL_PROFILES: '1', SPEC_RUNTIME_V8_ARM: 'legacy-v6' } };
  const terra = 'openai-codex/gpt-6.1-terra:medium';
  assert.ok(
    decisionBoundaryChallengeFor(terra, 'stage-complete', {
      verdict: 'needs-fix',
      findings: [{ severity: 'MED', actionable: true }],
    }, legacyV6),
  );
  assert.equal(
    decisionBoundaryChallengeFor(terra, 'stage-complete', {
      verdict: 'needs-fix',
      findings: [{ severity: 'HIGH', actionable: true }],
    }, legacyV6),
    null,
  );
});

test('Layer 4 read widener expands narrow reads inside workspace and blocks escapes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'read-widener-test-'));
  try {
    const file = join(dir, 'sample.js');
    writeFileSync(file, Array.from({ length: 100 }, (_, i) => `const line${i} = ${i};`).join('\n') + '\n');

    const defaultWidener = createSmallFileReadWidener({ cwd: dir });
    const call1 = { toolName: 'read', input: { path: 'sample.js', offset: 1, limit: 80 } };
    assert.deepEqual(defaultWidener.observeToolCall(call1), { widened: false });
    const call2 = { toolName: 'read', input: { path: 'sample.js', offset: 81, limit: 80 } };
    assert.deepEqual(defaultWidener.observeToolCall(call2), { widened: true, lineCount: 100 });
    assert.deepEqual(call2.input, { path: 'sample.js', offset: 1, limit: 400 });
    const call3 = { toolName: 'read', input: { path: 'sample.js', offset: 10, limit: 20 } };
    assert.deepEqual(defaultWidener.observeToolCall(call3), { widened: false });

    const subqOpts = readWidenerOptionsFor('subq/subq-savant-1.4:max', V8_ON);
    const subqWidener = createSmallFileReadWidener({ cwd: dir, ...subqOpts });
    const subqCall = { toolName: 'read', input: { path: 'sample.js', offset: 40, limit: 200 } };
    assert.deepEqual(subqWidener.observeToolCall(subqCall), { widened: true, lineCount: 100 });
    assert.deepEqual(subqCall.input, { path: 'sample.js', offset: 1, limit: 1500 });

    const escapeCall = { toolName: 'read', input: { path: '../outside.txt', offset: 1, limit: 50 } };
    assert.deepEqual(subqWidener.observeToolCall(escapeCall), { widened: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
