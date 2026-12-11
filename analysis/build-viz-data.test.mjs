import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { analyzeDataset } from './analyze.mjs';
import { buildVizData } from './build-viz-data.mjs';
import { FIGURES, renderAllFigures } from './render-figures.mjs';

// Figure appearance is checked by inspecting rendered images, not by tests.
// These tests cover the data shaping and the publication hygiene of the output.

const REFERENCE = 'openai-codex/gpt-6.1-terra';

function makeSyntheticCohort() {
  const models = [
    'openrouter-muse-google-vertex/meta/muse-ember',
    'openrouter-meta/meta/muse-ember-1.1:free',
    'deepseek/deepseek-flash',
    'isoquant/deepseek-v4.1-flash-1017-fast',
    'openai-codex/gpt-6.1-terra',
  ];
  const arms = ['vanilla', 'v7', 'v8', 'v8-mismatched'];
  const cells = [];

  for (const mk of models) {
    for (const arm of arms) {
      const scenarios = [
        { role: 'build', id: 'b-dev', split: 'dev', stratum: 'build_dev', domain: 'js_node', diff: 'medium', rgt: null, rcls: null },
        { role: 'build', id: 'b-hold-rust', split: 'holdout', stratum: 'build_holdout_non_js', domain: 'rust', diff: 'hard', rgt: null, rcls: null },
        { role: 'review', id: 'r-clean', split: 'holdout', stratum: 'review_holdout', domain: 'review_js_ts', diff: 'easy', rgt: 'clean_pass', rcls: 'clean' },
        { role: 'review', id: 'r-buggy', split: 'dev', stratum: 'review_dev', domain: 'review_js_ts', diff: 'hard', rgt: 'defective_needs_fix', rcls: 'buggy' },
      ];
      for (const sc of scenarios) {
        for (let r = 1; r <= 3; r += 1) {
          const passed = arm === 'v8'
            ? true
            : arm === 'v7'
              ? r <= 2
              : r === 1;
          cells.push({
            cell_id: `${mk}::${arm}::${sc.role}::${sc.id}::r${r}`,
            arm,
            harness_mode: arm === 'vanilla' ? 'vanilla' : 'pathguided',
            model_key: mk,
            role: sc.role,
            scenario_id: sc.id,
            split: sc.split,
            exposure_stratum: sc.stratum,
            tier0_excluded: false,
            domain: sc.domain,
            step_difficulty: sc.diff,
            review_ground_truth: sc.rgt,
            review_class: sc.rcls,
            repeat: r,
            outcome: passed ? 'passed' : 'failed',
            passed,
            blocked: false,
            wall_ms: arm === 'v8' ? 45000 : arm === 'v7' ? 75000 : 110000,
            turns: arm === 'v8' ? 8 : 14,
            model_calls: arm === 'v8' ? 8 : 14,
            tool_calls: 16,
            cache_comparable_calls: 6,
            kv_cache_breaks: arm === 'vanilla' ? 1 : 0,
            kv_breaks: arm === 'vanilla' ? 1 : 0,
            cache_hit_rate: 0.82,
            input_tokens: 40000,
            output_tokens: 6000,
            cache_read_tokens: 180000,
            cache_write_tokens: 0,
            cost_usd: mk.includes('terra') ? 0.08 : mk.includes('ember-1.1') ? 0.005 : 0.02,
          });
        }
      }
    }
  }
  return cells;
}

test('reference models sit apart and pooled rows show all models, then the fleet', () => {
  const cells = makeSyntheticCohort();
  const opts = { replicates: 200, assignments: 400, seed: 'viz-test' };
  const report = analyzeDataset(cells, opts);
  const fleetReport = analyzeDataset(cells.filter(c => c.model_key !== REFERENCE), opts);
  const viz = buildVizData(cells, report, fleetReport);

  const effects = viz.harness_effects;
  assert.deepEqual(effects.models.filter(m => m.reference).map(m => m.model_key), [REFERENCE]);
  assert.equal(effects.models.at(-1).model_key, REFERENCE);
  assert.deepEqual(effects.pooled.map(p => p.label), ['All 5 models', 'Workhorse fleet (4 models)']);
  const allReview = report.fleet_pooled.v8_vs_v7.review.boot;
  const fleetReview = fleetReport.fleet_pooled.v8_vs_v7.review.boot;
  assert.equal(effects.pooled[0].review.v8_vs_v7.mean, Number(allReview.meanDiff.toFixed(2)));
  assert.equal(effects.pooled[1].review.v8_vs_v7.mean, Number(fleetReview.meanDiff.toFixed(2)));
  assert.equal(effects.pooled[1].review.v8_vs_v7.lo, Number(fleetReview.ciLow.toFixed(2)));

  const pooled = viz.negative_control.pooled;
  assert.deepEqual(pooled.map(p => p.label), ['All tested models (5)', 'Tested workhorses (4)']);
  assert.equal(
    pooled[1].review.v8_vs_mismatched.mean,
    Number(fleetReport.negative_control.contrasts.v8_vs_mismatched.review.boot.meanDiff.toFixed(2)),
  );
  assert.equal(
    viz.efficiency.pooled[1].by_arm.v8.median_wall_sec,
    Number(fleetReport.fleet_by_arm.v8.all_scored.medianWallSec.toFixed(1)),
  );
  assert.deepEqual(viz.generalization.populations, { exposure: 'All 5 models', difficulty: 'Workhorse fleet (4 models)' });
});

test('without a fleet report all models form one pool', () => {
  const cells = makeSyntheticCohort();
  const report = analyzeDataset(cells, { replicates: 50, assignments: 100, seed: 'viz-test' });
  const viz = buildVizData(cells, report);
  assert.equal(viz.harness_effects.models.filter(m => m.reference).length, 0);
  assert.deepEqual(viz.harness_effects.pooled.map(p => p.label), ['All 5 models']);
  assert.deepEqual(viz.negative_control.pooled.map(p => p.label), ['All tested models (5)']);
});

test('rendered figures carry no missing values, host paths or withdrawn labels', () => {
  const cells = makeSyntheticCohort();
  const report = analyzeDataset(cells, { replicates: 200, assignments: 400, seed: 'viz-test' });
  const fleetReport = analyzeDataset(cells.filter(c => c.model_key !== REFERENCE), { replicates: 200, assignments: 400, seed: 'viz-test' });
  const viz = buildVizData(cells, report, fleetReport);
  const tmp = mkdtempSync(join(tmpdir(), 'viz-render-test-'));
  try {
    renderAllFigures(viz, tmp);
    for (const f of [...FIGURES.map(x => x.file), 'figures-preview.html']) {
      const p = join(tmp, f);
      assert.ok(existsSync(p), `missing rendered file ${f}`);
      const txt = readFileSync(p, 'utf8');
      assert.ok(!/\bNaN\b|\bundefined\b|Infinity/.test(txt), `${f} contains a missing value`);
      assert.ok(!/\/Users\/|\/home\//.test(txt), `${f} leaks a local filesystem path`);
      assert.ok(!/\bv?8\.1\b|v81/i.test(txt), `${f} contains the withdrawn 8.1 label`);
      assert.ok(!/(^|[^0-9])[-−]0\.0\b/.test(txt), `${f} contains negative zero`);
      assert.ok(!/\$0\.00(?![1-9])/.test(txt), `${f} shows a zero cost`);
      if (f.endsWith('.svg')) assert.ok(txt.startsWith('<svg ') && txt.trim().endsWith('</svg>'), `${f} is not a standalone SVG`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('unpaired scenarios and repeats do not change Family F4 slopes or Workhorse', () => {
  const cells = makeSyntheticCohort().filter(c => c.model_key === 'deepseek/deepseek-flash');
  const opts = { replicates: 20, assignments: 40 };
  const baseline = analyzeDataset(cells, opts);
  const extra = { ...cells.find(c => c.arm === 'v8' && c.role === 'review'), scenario_id: 'unpaired', passed: false };
  const report = analyzeDataset([...cells, extra, { ...extra, scenario_id: 'r-clean', repeat: 4 }], opts);
  assert.notEqual(report.per_model[0].review.by_arm.v8.rawPct, baseline.per_model[0].review.by_arm.v8.rawPct);
  assert.deepEqual(report.negative_control, baseline.negative_control);
});
