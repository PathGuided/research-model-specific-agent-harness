import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeDataset } from './analyze.mjs';
import {
  holmBonferroni,
  pairedSignFlipPermutationTest,
  tostEquivalenceBootstrap,
  twoLevelPairedClusterBootstrap,
  wilcoxonSignedRank,
} from './stats.mjs';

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
  // Sorted non-null: idx1 (0.005 * 3 = 0.015), idx2 (0.02 * 2 = 0.04), idx0 (0.04 * 1 = 0.04)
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

test('analyzeDataset produces paired model, Holm, TOST, and stratum summaries on synthetic cells', () => {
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
  const ds = report.per_model.find(m => m.model_key === 'deepseek/deepseek-flash');
  const glm = report.per_model.find(m => m.model_key === 'isoquant/glm-5.3-flash');
  assert.ok(ds.workhorse_delta_pp > 50);
  assert.equal(glm.is_noop_control, true);
  assert.equal(glm.build.tost.equivalent, true);
  assert.equal(report.strata.length, 3);
});
