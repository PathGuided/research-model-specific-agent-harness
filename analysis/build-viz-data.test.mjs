import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { analyzeDataset } from './analyze.mjs';
import { buildVizData } from './build-viz-data.mjs';
import { renderAllFigures } from './render-figures.mjs';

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

test('buildVizData and renderAllFigures generate all 7 clean SVGs and self-contained preview HTML', () => {
  const cells = makeSyntheticCohort();
  const report = analyzeDataset(cells, { replicates: 200, assignments: 400, seed: 'viz-test' });
  const viz = buildVizData(cells, report);

  assert.equal(viz.schema, 'workhorse-viz-data/v1');
  assert.equal(viz.fig1_three_arm_ladder.models.length, 5);
  assert.equal(viz.fig2_causal_mismatched.available, true);
  assert.ok(viz.fig3_cost_quality_pareto.cost_frontier_v8.length >= 1);
  assert.ok(viz.fig4_natural_experiments.generational_ember.successor !== null);
  assert.ok(viz.fig4_natural_experiments.provider_twins_deepseek.isoquant !== null);
  assert.equal(viz.fig5_review_specificity_recall.models.length, 5);
  assert.ok(viz.fig6_generalization_difficulty.rows.length >= 6);
  assert.equal(viz.fig7_efficiency_mechanics.models.length, 5);

  const tmp = mkdtempSync(join(tmpdir(), 'viz-render-test-'));
  try {
    const { figures } = renderAllFigures(viz, tmp);
    assert.equal(figures.length, 7);
    const expectedFiles = [
      'fig1-three-arm-ladder.svg',
      'fig2-causal-mismatched.svg',
      'fig3-cost-quality-pareto.svg',
      'fig4-natural-experiments.svg',
      'fig5-review-specificity-recall.svg',
      'fig6-generalization-difficulty.svg',
      'fig7-efficiency-mechanics.svg',
      'figures-preview.html',
    ];
    for (const f of expectedFiles) {
      const p = join(tmp, f);
      assert.ok(existsSync(p), `missing rendered file ${f}`);
      const txt = readFileSync(p, 'utf8');
      assert.ok(!/\bNaN\b|\bundefined\b/.test(txt), `${f} contains NaN or undefined`);
      assert.ok(!/\/Users\/|\/home\//.test(txt), `${f} leaks local filesystem path`);
      if (f.endsWith('.svg')) {
        assert.ok(txt.startsWith('<svg ') && txt.trim().endsWith('</svg>'), `${f} is valid SVG`);
      }
    }
    const html = readFileSync(join(tmp, 'figures-preview.html'), 'utf8');
    assert.ok(html.includes('fig1-three-arm-ladder') && html.includes('fig7-efficiency-mechanics'));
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
