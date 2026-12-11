import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { applyV8Overrides, compileStudyData, computeCatalogCostUsd, inferExposureStratum } from './compile-study-data.mjs';

function writeJson(filePath, obj) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
}

function makeRawCell({
  model = 'openrouter-meta/meta/muse-ember-1.1:free:max',
  scenario = 'sc-hard-1',
  repeat = 1,
  arm = 'v8',
  outcome = 'passed',
  state = 'finished',
  finished_at = '2026-12-11T05:00:00.000Z',
  role = 'build',
  expectedVerdict = 'needs-fix',
  input_tokens = 100000,
  output_tokens = 10000,
  cache_read_tokens = 500000,
  cache_write_tokens = 0,
  cost_usd = null,
}) {
  return {
    id: `${scenario}--r${repeat}`,
    scenario,
    model,
    repeat,
    arm,
    harness_mode: arm === 'vanilla' ? 'vanilla' : 'pathguided',
    state,
    terminal_state: outcome === 'blocked' ? 'blocked' : 'completed',
    outcome,
    reason: outcome === 'blocked' ? 'Upstream rate limit at /home/secretuser/work' : null,
    started_at: '2026-12-11T04:55:00.000Z',
    finished_at,
    elapsed_ms: 42000,
    tokens: { input_tokens, output_tokens, reasoning_tokens: Math.floor(output_tokens * 0.8) },
    cost_usd,
    model_calls: 8,
    tool_calls: 14,
    cache_read_tokens,
    cache_write_tokens,
    cache_comparable_calls: 6,
    cache_reuse_breaks: 0,
    review_tier: role === 'review' ? 'tier-1' : null,
    first_pass_delivery: role === 'build' ? (outcome === 'passed') : undefined,
    decision_gates: {
      challenged: 1,
      events: [
        {
          gate: 'scope-guard',
          trigger: 'scope_guard',
          pre_patch_path: '/Users/privateuser/secret/pre.diff',
        },
      ],
    },
    v8_interventions: [{ trigger: 'edit_anchor_guard', fired: true }],
    checks: role === 'review'
      ? [{ id: 'review-grade', ok: outcome === 'passed', detail: '__SPEC_GYM_REVIEW_GRADE__={"verdict_ok":true}', review_grade: { expected_verdict: expectedVerdict } }]
      : [{ id: 'acceptance', ok: outcome === 'passed', detail: '__SPEC_GYM_GRADE__={"tests":{"passed":1}}' }],
    artifacts: role === 'review'
      ? { review_outcome: 'review-outcome.json' }
      : { patch: 'patch.diff' },
  };
}

test('computeCatalogCostUsd prices Ember 1.1 at published post-promo list rates ($0.07/$0.35/$0.002)', () => {
  const pricing = JSON.parse(readFileSync('config/pricing-catalog.json', 'utf8'));
  const usd = computeCatalogCostUsd(
    'openrouter-meta/meta/muse-ember-1.1:free',
    { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_tokens: 1_000_000, cache_write_tokens: 0 },
    pricing,
  );
  assert.equal(usd, 0.422);
});

test('compileStudyData deduplicates shards, seamlessly overrides v8 without leaking 8.1 or paths, and writes audit + checksums', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'compile-study-test-'));
  try {
    const mainDir = join(tmp, 'main');
    const overrideDir = join(tmp, 'override');
    const mismatchedDir = join(tmp, 'mismatched');
    const scenariosDir = join(tmp, 'scenarios');
    const outDir = join(tmp, 'out');
    const auditPath = join(tmp, 'audit', 'compile-audit.json');

    // Scenario metadata (minimal non-sensitive fields only)
    writeJson(join(scenariosDir, 'spec-step-run', 'sc-hard-1', 'scenario.json'), {
      id: 'sc-hard-1',
      split: 'holdout',
      category: 'Safety, Refusals & Lifecycle Guards',
      fixture: { step: 1 },
    });
    writeJson(join(scenariosDir, 'spec-step-run', 'sc-hard-1', 'spec-steps.json'), {
      steps: [{ step: 1, difficulty: 'hard' }],
    });
    writeJson(join(scenariosDir, 'spec-step-run', 'sc-partial-2', 'scenario.json'), {
      id: 'sc-partial-2',
      split: 'dev',
      category: 'Greenfield Contracts & Stores',
      fixture: { step: 1 },
    });
    writeJson(join(scenariosDir, 'spec-step-run', 'sc-partial-2', 'spec-steps.json'), {
      steps: [{ step: 1, difficulty: 'medium' }],
    });
    writeJson(join(scenariosDir, 'spec-branch-review', 'rev-clean-1', 'scenario.json'), {
      id: 'rev-clean-1',
      split: 'holdout',
      requires_llm: true,
      fixture: { step: 1 },
    });
    writeJson(join(scenariosDir, 'spec-branch-review', 'rev-clean-1', 'review-expectation.json'), {
      expected_verdict: 'pass',
    });
    writeJson(join(scenariosDir, 'spec-branch-review', 'qa-suites', 'scenario.json'), {
      id: 'qa-suites',
      split: 'holdout',
      requires_llm: false,
    });
    writeJson(join(scenariosDir, 'spec-branch-review', 'qa-suites', 'review-expectation.json'), {
      expected_verdict: 'tier0-blocked',
    });

    // Main cohort: vanilla, v7, v8 with a blocked cell that gets resumed in a shard
    for (const arm of ['vanilla', 'v7', 'v8']) {
      writeJson(join(mainDir, 'ember', 'run1', `arm-${arm}`, 'spec-step-run', 'r1', 'run.json'), {
        run_id: `main-build-${arm}`,
        arm_id: arm,
        cells: [
          makeRawCell({ arm, scenario: 'sc-hard-1', repeat: 1, outcome: arm === 'v8' ? 'failed' : 'passed' }),
          makeRawCell({ arm, scenario: 'sc-hard-1', repeat: 2, outcome: arm === 'v8' ? 'failed' : 'passed' }),
          makeRawCell({ arm, scenario: 'sc-hard-1', repeat: 3, outcome: 'blocked', finished_at: '2026-12-11T05:00:00.000Z' }),
          makeRawCell({ arm, scenario: 'sc-partial-2', repeat: 1, outcome: 'passed' }),
          makeRawCell({ arm, scenario: 'sc-partial-2', repeat: 2, outcome: 'passed' }),
          makeRawCell({ arm, scenario: 'sc-partial-2', repeat: 3, outcome: 'passed' }),
          // Unfinished pending cell must be skipped
          makeRawCell({ arm, scenario: 'sc-pending', repeat: 1, state: 'pending', outcome: null }),
        ],
      });
      // Resumed shard fixes repeat 3 from blocked -> passed (non-blocked precedence!)
      writeJson(join(mainDir, 'ember__shard-resume', 'run2', `arm-${arm}`, 'spec-step-run', 'r2', 'run.json'), {
        run_id: `shard-build-${arm}`,
        arm_id: arm,
        cells: [
          makeRawCell({ arm, scenario: 'sc-hard-1', repeat: 3, outcome: 'passed', finished_at: '2026-12-11T04:00:00.000Z' }),
        ],
      });
      // Review + Tier-0 qa-suites
      writeJson(join(mainDir, 'ember', 'run1', `arm-${arm}`, 'spec-branch-review', 'r1', 'run.json'), {
        run_id: `main-rev-${arm}`,
        arm_id: arm,
        cells: [
          makeRawCell({ arm, role: 'review', scenario: 'rev-clean-1', repeat: 1, outcome: 'passed', expectedVerdict: 'pass' }),
          makeRawCell({ arm, role: 'review', scenario: 'rev-clean-1', repeat: 2, outcome: 'passed', expectedVerdict: 'pass' }),
          makeRawCell({ arm, role: 'review', scenario: 'rev-clean-1', repeat: 3, outcome: 'passed', expectedVerdict: 'pass' }),
          makeRawCell({ arm, role: 'review', scenario: 'qa-suites', repeat: 1, outcome: arm === 'vanilla' ? 'failed' : 'passed', input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 }),
        ],
      });
    }

    // Override dir: complete 3/3 override for sc-hard-1 (all passed), PLUS partial 1/3 override for sc-partial-2 (must be deferred!)
    writeJson(join(overrideDir, 'ember__shard-1', 'run-ov', 'run.json'), {
      run_id: 'override-run-1',
      arm_id: null,
      cells: [
        makeRawCell({ arm: null, scenario: 'sc-hard-1', repeat: 1, outcome: 'passed', finished_at: '2026-12-11T13:10:00.000Z' }),
        makeRawCell({ arm: null, scenario: 'sc-hard-1', repeat: 2, outcome: 'passed', finished_at: '2026-12-11T13:11:00.000Z' }),
        makeRawCell({ arm: null, scenario: 'sc-hard-1', repeat: 3, outcome: 'passed', finished_at: '2026-12-11T13:12:00.000Z' }),
        // Partial repeat 1 only for sc-partial-2 -> must be deferred so main's 3 repeats stay homogeneous!
        makeRawCell({ arm: null, scenario: 'sc-partial-2', repeat: 1, outcome: 'failed', finished_at: '2026-12-11T13:15:00.000Z' }),
      ],
    });

    // Mismatched negative control dir
    writeJson(join(mismatchedDir, 'ember__shard-r1', 'run-mis', 'run.json'), {
      run_id: 'mis-run-1',
      arm_id: null,
      cells: [
        makeRawCell({ arm: null, role: 'review', scenario: 'rev-clean-1', repeat: 1, outcome: 'failed', expectedVerdict: 'pass' }),
        makeRawCell({ arm: null, role: 'review', scenario: 'rev-clean-1', repeat: 2, outcome: 'failed', expectedVerdict: 'pass' }),
        makeRawCell({ arm: null, role: 'review', scenario: 'rev-clean-1', repeat: 3, outcome: 'passed', expectedVerdict: 'pass' }),
      ],
    });

    const result = compileStudyData({
      mainDir,
      v8OverrideDir: overrideDir,
      mismatchedDir,
      scenariosDir,
      overrideCommitSha: 'abcd1234',
      histV41Scenarios: ['sc-hard-1'],
      outDir,
      auditOut: auditPath,
      replicates: 200,
      assignments: 400,
    });

    // 1. Shard dedupe resolved 3 duplicate cells (vanilla/v7/v8 sc-hard-1 r3)
    assert.equal(result.auditLedger.counts.main_duplicates_resolved, 3);
    const v7R3 = result.cells.find(c => c.arm === 'v7' && c.scenario_id === 'sc-hard-1' && c.repeat === 3);
    assert.equal(v7R3.outcome, 'passed', 'non-blocked shard cell must beat blocked earlier cell');

    // 2. Complete override replaced all 3 repeats of v8 sc-hard-1 cleanly as arm="v8"
    const v8Hard = result.cells.filter(c => c.arm === 'v8' && c.scenario_id === 'sc-hard-1');
    assert.equal(v8Hard.length, 3);
    assert.ok(v8Hard.every(c => c.passed === true && c.arm === 'v8' && c.v8_arm === 'v8'));

    // 3. Partial override of sc-partial-2 was deferred to prevent cherry-picking
    assert.equal(result.auditLedger.counts.deferred_partial_overrides, 1);
    const v8Partial = result.cells.filter(c => c.arm === 'v8' && c.scenario_id === 'sc-partial-2');
    assert.equal(v8Partial.length, 3);
    assert.ok(v8Partial.every(c => c.passed === true));

    // 4. Ember 1.1 received published list pricing (non-zero!)
    assert.ok(v8Hard.every(c => c.billing_mode === 'api_per_token_published_list' && c.cost_usd > 0));

    // 5. ZERO "8.1", ZERO paths, ZERO grader markers in public files
    const cellsText = readFileSync(join(outDir, 'cells.jsonl'), 'utf8');
    const reportText = readFileSync(join(outDir, 'report.json'), 'utf8');
    assert.ok(!/8\.1|v8\.1/i.test(cellsText), 'no 8.1 label in cells.jsonl');
    assert.ok(!/8\.1|v8\.1/i.test(reportText), 'no 8.1 label in report.json');
    assert.ok(!/\/Users\/|\/home\/|__SPEC_GYM_/.test(cellsText), 'no host paths or grader markers in cells.jsonl');

    // 6. Audit ledger records override_applied & replaced_run_id
    const audit = JSON.parse(readFileSync(auditPath, 'utf8'));
    const auditHard = audit.cells.filter(c => c.arm === 'v8' && c.scenario_id === 'sc-hard-1');
    assert.equal(auditHard.length, 3);
    assert.ok(auditHard.every(c => c.override_applied === true && c.replaced_run_id !== null));

    // 7. Checksums match files byte-for-byte
    const csText = readFileSync(join(outDir, 'checksums.sha256'), 'utf8').trim();
    const expectedCellsSha = createHash('sha256').update(cellsText).digest('hex');
    assert.ok(csText.includes(`${expectedCellsSha}  cells.jsonl`));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('refuses audit output in the public release, including an existing directory alias', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-boundary-'));
  try {
    const outDir = join(dir, 'release');
    mkdirSync(outDir);
    const alias = join(dir, 'alias');
    symlinkSync(outDir, alias, 'dir');
    for (const auditOut of [join(outDir, 'cells.jsonl'), join(alias, 'new', 'ledger.json')]) {
      assert.throws(() => compileStudyData({ mainDir: dir, outDir, auditOut }), /outside --out-dir/);
    }
    assert.deepEqual(readdirSync(outDir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('requires an explicit historical set and protocol repeat IDs', () => {
  const scenario = { role: 'build', split: 'holdout', domain: 'js_node', scenarioId: 'example', stepDifficulty: 'hard' };
  assert.throws(() => inferExposureStratum(scenario), /requires --hist-v41-scenarios/);
  assert.equal(inferExposureStratum({ ...scenario, histV41Set: new Set() }), 'build_holdout_js_zero_exp');
  assert.throws(() => applyV8Overrides([], [1, 2, 4].map(repeat => ({ repeat }))), /Repeat outside 1\.\.3/);
});
