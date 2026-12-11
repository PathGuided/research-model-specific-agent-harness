import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeDataset } from './analyze.mjs';
import {
  DEFAULT_SEED,
  holmBonferroni,
  pairedSignFlipPermutationTest,
  tostEquivalenceBootstrap,
  twoLevelPairedClusterBootstrap,
  wilcoxonSignedRank,
} from './stats.mjs';

test('default PRNG seed matches v0.2 pre-registration protocol', () => {
  assert.equal(DEFAULT_SEED, 'spec-gym-v7v8-bootstrap-20261211');
});

test('two-level paired cluster bootstrap is deterministic and separates positive treatment effect', () => {
  const clusters = Array.from({ length: 12 }, (_, i) => ({
    id: `sc-${i}`,
    a: [0, 0, 1],
    b: [1, 1, 1],
  }));
  const r1 = twoLevelPairedClusterBootstrap(clusters, { replicates: 2000, seed: 'fixed-seed', scale: 100 });
  const r2 = twoLevelPairedClusterBootstrap(clusters, { replicates: 2000, seed: 'fixed-seed', scale: 100 });
  assert.deepEqual(r1, r2);
  assert.ok(r1.meanDiff > 60 && r1.ciLow > 40, `expected strong positive CI, got ${JSON.stringify(r1)}`);
});

test('paired sign-flip permutation test computes exact p-value for small n and MC for large n', () => {
  const exact = pairedSignFlipPermutationTest([1, 2, 3, 4, 5, 6]);
  assert.equal(exact.exact, true);
  assert.equal(exact.assignments, 64);
  assert.equal(exact.pValue, 2 / 64);

  const mc = pairedSignFlipPermutationTest(Array.from({ length: 20 }, () => 1), { assignments: 2000, seed: 'mc-test' });
  assert.equal(mc.exact, false);
  assert.ok(mc.pValue < 0.01);
});

test('Holm-Bonferroni step-down preserves index ordering and enforces monotonicity', () => {
  const adj = holmBonferroni([0.04, 0.005, 0.02, null]);
  assert.equal(adj[1], 0.015);
  assert.equal(adj[2], 0.04);
  assert.equal(adj[0], 0.04);
  assert.equal(adj[3], null);
});

test('Wilcoxon signed-rank detects skewed positive cost shifts', () => {
  const res = wilcoxonSignedRank([0.01, 0.02, 0.04, 0.08, 0.15, 0.30, 0.50, 1.20]);
  assert.equal(res.wMinus, 0);
  assert.ok(res.pValue < 0.02);
});

test('TOST equivalence passes for identical no-op control clusters', () => {
  const clusters = Array.from({ length: 15 }, (_, i) => ({
    id: `noop-${i}`,
    a: [1, 1, 1],
    b: [1, 1, 1],
  }));
  const tost = tostEquivalenceBootstrap(clusters, { margin: 3.0, replicates: 1000, seed: 'tost-seed', scale: 100 });
  assert.equal(tost.equivalent, true);
});

test('analyzeDataset computes 3-arm v0.2 contrasts (vanilla, v7, v8), optional v8-mismatched (F4), Tier-0 separation, and qwen4 Build TOST', () => {
  const cells = [];
  const models = ['deepseek/deepseek-flash', 'openai-codex/gpt-6.1-terra', 'openrouter-alibaba/qwen/qwen4-35b-a3b'];
  const arms = ['vanilla', 'v7', 'v8', 'v8-mismatched'];

  for (const modelKey of models) {
    for (const arm of arms) {
      for (let s = 0; s < 6; s += 1) {
        const isBuild = s < 4;
        for (let r = 1; r <= 3; r += 1) {
          let passed;
          if (modelKey === 'openrouter-alibaba/qwen/qwen4-35b-a3b' && isBuild) {
            // Qwen4 Build near-control: identical between v7 and v8.
            passed = arm === 'vanilla' ? (r === 1) : (s % 2 === 0);
          } else if (arm === 'vanilla') {
            passed = r === 1;
          } else if (arm === 'v7') {
            passed = r <= 2;
          } else if (arm === 'v8') {
            passed = true;
          } else {
            // v8-mismatched underperforms v7
            passed = r === 1;
          }
          cells.push({
            cell_id: `${modelKey}-${arm}-${s}-${r}`,
            arm,
            harness_mode: arm === 'vanilla' ? 'vanilla' : 'pathguided',
            model_key: modelKey,
            role: isBuild ? 'build' : 'review',
            scenario_id: `sc-${s}`,
            split: s % 2 === 0 ? 'dev' : 'holdout',
            exposure_stratum: isBuild
              ? (s < 2 ? 'build_dev' : 'build_holdout_non_js')
              : (s === 4 ? 'review_dev' : 'review_holdout'),
            domain: isBuild ? 'rust' : 'review_js_ts',
            repeat: r,
            outcome: passed ? 'passed' : 'failed',
            passed,
            blocked: false,
            reward_hack_flagged: false,
            wall_ms: arm === 'v8' ? 90000 : 140000,
            turns: 12,
            input_tokens: 45000,
            output_tokens: 3500,
            cache_read_tokens: 36000,
            cost_usd: arm === 'v8' ? 0.04 : 0.06,
          });
        }
      }
      // Deterministic Tier-0 qa-suites cell (excluded from LLM Review accuracy, reported separately).
      cells.push({
        cell_id: `${modelKey}-${arm}-qa-1`,
        arm,
        harness_mode: arm === 'vanilla' ? 'vanilla' : 'pathguided',
        model_key: modelKey,
        role: 'review',
        scenario_id: 'qa-suites',
        split: 'holdout',
        exposure_stratum: 'review_tier0_qa_suites',
        tier0_excluded: true,
        domain: 'review_js_ts',
        repeat: 1,
        outcome: arm === 'vanilla' ? 'failed' : 'passed',
        passed: arm !== 'vanilla',
        blocked: false,
        wall_ms: 1000,
        turns: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cost_usd: 0,
      });
    }
  }

  const report = analyzeDataset(cells, { replicates: 500, assignments: 1000, seed: 'v02-smoke' });
  assert.equal(report.protocol, 'v0.2-3arm');
  assert.deepEqual(report.arms, ['vanilla', 'v7', 'v8', 'v8-mismatched']);
  assert.equal(report.tier0_cells, models.length * arms.length);
  assert.equal(report.scored_cells, cells.length - report.tier0_cells);
  assert.equal(report.tier0_summary.vanilla.rawPct, 0);
  assert.equal(report.tier0_summary.v7.rawPct, 100);
  assert.equal(report.tier0_summary.v8.rawPct, 100);

  // Family F1 fleet pooled contrasts exist with Holm p-values.
  assert.ok(report.fleet_pooled.v7_vs_vanilla.build.boot.meanDiff > 0);
  assert.ok(report.fleet_pooled.v8_vs_v7.build.boot.meanDiff > 0);
  assert.ok(report.fleet_pooled.v8_vs_vanilla.build.boot.meanDiff > 0);
  assert.equal(typeof report.fleet_pooled.v8_vs_v7.build.holm_p, 'number');

  // Family F2 per-model qwen4 Build near-control passes TOST equivalence.
  const qwen = report.per_model.find(m => m.model_key === 'openrouter-alibaba/qwen/qwen4-35b-a3b');
  assert.equal(qwen.is_build_near_control, true);
  assert.equal(qwen.build.contrasts.v8_vs_v7.tost.equivalent, true);

  // Family F3 strata exclude qa-suites and carry Holm p-values.
  assert.equal(report.strata.length, 4);
  assert.ok(report.strata.every(s => s.stratum !== 'review_tier0_qa_suites'));
  assert.equal(typeof report.strata[0].contrasts.v8_vs_v7.holm_p, 'number');

  // Family F4 negative control confirms v8-matched > v7 > v8-mismatched.
  assert.ok(report.negative_control.contrasts.v8_vs_mismatched.build.boot.meanDiff > 30);
  assert.equal(typeof report.negative_control.contrasts.v8_vs_mismatched.build.holm_p, 'number');
  assert.equal(report.negative_control.ordering_v8_gt_v7_gt_mismatched.build, true);
  assert.equal(report.negative_control.ordering_v8_gt_v7_gt_mismatched.review, true);
  assert.equal(report.negative_control.ordering_v8_gt_v7_gt_mismatched.workhorse, true);
});

test('analyzeDataset remains backwards-compatible with legacy v5/v6 datasets', () => {
  const cells = [];
  for (const modelKey of ['deepseek/deepseek-flash', 'isoquant/glm-5.3-flash']) {
    for (const arm of ['v5', 'v6']) {
      for (let s = 0; s < 6; s += 1) {
        for (let r = 1; r <= 3; r += 1) {
          const isBuild = s < 4;
          const passed = modelKey === 'isoquant/glm-5.3-flash'
            ? (s % 2 === 0)
            : (arm === 'v6' ? true : (r === 1));
          cells.push({
            cell_id: `${modelKey}-${arm}-${s}-${r}`,
            arm,
            model_key: modelKey,
            role: isBuild ? 'build' : 'review',
            scenario_id: `sc-${s}`,
            exposure_stratum: isBuild ? (s < 2 ? 'build_A_screened_js' : 'build_C_holdout_non_js') : 'review_A_screened',
            domain: isBuild ? 'rust' : 'review_js_ts',
            repeat: r,
            outcome: passed ? 'passed' : 'failed',
            passed,
            blocked: false,
            reward_hack_flagged: false,
            wall_ms: 120000,
            turns: 15,
            input_tokens: 50000,
            output_tokens: 4000,
            cache_read_tokens: 40000,
            cost_usd: 0.05,
          });
        }
      }
    }
  }
  const report = analyzeDataset(cells, { replicates: 500, assignments: 1000, seed: 'smoke' });
  assert.equal(report.protocol, 'v0.1-2arm');
  const ds = report.per_model.find(m => m.model_key === 'deepseek/deepseek-flash');
  const glm = report.per_model.find(m => m.model_key === 'isoquant/glm-5.3-flash');
  assert.ok(ds.workhorse_delta_pp > 50);
  assert.equal(glm.is_noop_control, true);
  assert.equal(glm.build.tost.equivalent, true);
  assert.equal(report.strata.length, 3);
});
