import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { analyzeDataset } from './analyze.mjs';
import { buildVizData } from './build-viz-data.mjs';
import { estimateTextWidth, renderAllFigures } from './render-figures.mjs';

const CLASS_FONT_SIZE = Object.freeze({
  kicker: { size: 10.5, bold: true },
  title: { size: 18.5, bold: true },
  subtitle: { size: 12, bold: false },
  'panel-title': { size: 13, bold: true },
  'panel-sub': { size: 10.5, bold: false },
  'section-head': { size: 10.5, bold: true },
  'axis-label': { size: 11, bold: false },
  tick: { size: 10.5, bold: false },
  'row-label': { size: 11.5, bold: false },
  'row-label-bold': { size: 11.5, bold: true },
  val: { size: 10.5, bold: true },
  'val-bold': { size: 10.5, bold: true },
  legend: { size: 11, bold: false },
  footnote: { size: 10, bold: false },
});

function decodeXml(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function inspectSvgGeometry(svgText) {
  const dimMatch = svgText.match(/<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/);
  assert.ok(dimMatch, 'SVG missing numeric width/height attributes');
  const width = Number(dimMatch[1]);
  const height = Number(dimMatch[2]);

  const boxes = [];
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
  let m;
  while ((m = textRe.exec(svgText)) !== null) {
    const attrs = m[1];
    assert.ok(!/<(?![/?!]|title>|\/title>|tspan\b|\/tspan>)/.test(m[2]), `Unescaped '<' inside SVG <text>: ${m[2]}`);
    assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(m[2]), `Unescaped '&' inside SVG <text>: ${m[2]}`);
    const rawContent = decodeXml(m[2].replace(/<[^>]+>/g, '').trim());
    if (!rawContent) continue;

    const xM = attrs.match(/\bx="(-?[\d.]+)"/);
    const yM = attrs.match(/\by="(-?[\d.]+)"/);
    if (!xM || !yM) continue;
    const x = Number(xM[1]);
    const y = Number(yM[1]);
    const anchor = (attrs.match(/\btext-anchor="([^"]+)"/)?.[1]) || 'start';
    const cls = (attrs.match(/\bclass="([^"]+)"/)?.[1]) || '';
    const style = (attrs.match(/\bstyle="([^"]+)"/)?.[1]) || '';

    const base = CLASS_FONT_SIZE[cls] || { size: 11, bold: false };
    const fsMatch = style.match(/font-size:\s*([\d.]+)px/);
    const fwMatch = style.match(/font-weight:\s*(\d+)/);
    const fontSize = fsMatch ? Number(fsMatch[1]) : base.size;
    const bold = fwMatch ? Number(fwMatch[1]) >= 600 : base.bold;

    const w = estimateTextWidth(rawContent, fontSize, bold);
    const h = fontSize * 1.05;

    let x0;
    if (anchor === 'middle') x0 = x - w / 2;
    else if (anchor === 'end') x0 = x - w;
    else x0 = x;
    let x1 = x0 + w;
    let y0 = y - fontSize * 0.85;
    let y1 = y0 + h;

    // Handle 90-degree vertical axis titles: rotate(-90 cx cy)
    const rotM = attrs.match(/transform="rotate\(-90\s+(-?[\d.]+)\s+(-?[\d.]+)\)"/);
    if (rotM) {
      const cx = Number(rotM[1]);
      const cy = Number(rotM[2]);
      const corners = [
        [x0, y0], [x1, y0], [x0, y1], [x1, y1],
      ].map(([px, py]) => [cx + (py - cy), cy - (px - cx)]);
      x0 = Math.min(...corners.map(c => c[0]));
      x1 = Math.max(...corners.map(c => c[0]));
      y0 = Math.min(...corners.map(c => c[1]));
      y1 = Math.max(...corners.map(c => c[1]));
    }

    boxes.push({ text: rawContent, x0, y0, x1, y1, fontSize });
  }

  const clipped = [];
  for (const b of boxes) {
    if (b.x0 < -1 || b.x1 > width + 1 || b.y0 < -1 || b.y1 > height + 1) {
      clipped.push({ text: b.text, box: [b.x0, b.y0, b.x1, b.y1], dims: [width, height] });
    }
  }

  const overlaps = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ox > 1.5 && oy > 1.5) {
        overlaps.push({ a: a.text, b: b.text, ox: Number(ox.toFixed(1)), oy: Number(oy.toFixed(1)) });
      }
    }
  }

  return { width, height, textCount: boxes.length, clipped, overlaps };
}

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
      assert.ok(!/\bv?8\.1\b|v81/i.test(txt), `${f} contains forbidden 8.1 label`);
      assert.ok(!/\$0\.00(?![1-9])/.test(txt), `${f} contains forbidden $0.00 claim`);
      assert.ok(!/(^|[^0-9])-0\.0\b/.test(txt), `${f} contains negative zero (-0.0)`);
      if (f.endsWith('.svg')) {
        assert.ok(txt.startsWith('<svg ') && txt.trim().endsWith('</svg>'), `${f} is valid SVG`);
        const qa = inspectSvgGeometry(txt);
        assert.equal(qa.clipped.length, 0, `${f} has clipped text: ${JSON.stringify(qa.clipped.slice(0, 3))}`);
        assert.equal(qa.overlaps.length, 0, `${f} has overlapping text: ${JSON.stringify(qa.overlaps.slice(0, 5))}`);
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

test('all 7 figures pass zero-overlap and zero-clipping regression QA on a dense 11-model cohort with ties', () => {
  const models = [
    'isoquant/deepseek-v4.1-flash-1017-fast',
    'openrouter-meta/meta/muse-ember-1.1:free',
    'openai-codex/gpt-6.1-terra',
    'subq/subq-savant-1.4',
    'openai-codex/gpt-6-luna',
    'isoquant/glm-5.3-flash',
    'deepseek/deepseek-flash',
    'openrouter-muse-google-vertex/meta/muse-ember',
    'openrouter-fireworks/tencent/hy4-flash',
    'github-copilot/mai-code-2-flash',
    'openrouter-alibaba/qwen/qwen4-35b-a3b',
  ];
  const cells = [];
  models.forEach((mk, mi) => {
    const arms = mi < 4 ? ['vanilla', 'v7', 'v8', 'v8-mismatched'] : ['vanilla', 'v7', 'v8'];
    for (const arm of arms) {
      const scenarios = [
        { role: 'build', id: 'b-dev', split: 'dev', stratum: 'build_dev', domain: 'js_node', diff: 'easy', rgt: null, rcls: null },
        { role: 'build', id: 'b-hold-js', split: 'holdout', stratum: 'build_holdout_js_zero_exp', domain: 'js_node', diff: 'medium', rgt: null, rcls: null },
        { role: 'build', id: 'b-hold-rust', split: 'holdout', stratum: 'build_holdout_non_js', domain: 'rust', diff: 'hard', rgt: null, rcls: null },
        { role: 'review', id: 'r-clean', split: 'holdout', stratum: 'review_holdout', domain: 'review_js_ts', diff: 'easy', rgt: 'clean_pass', rcls: 'clean' },
        { role: 'review', id: 'r-buggy', split: 'dev', stratum: 'review_dev', domain: 'review_js_ts', diff: 'hard', rgt: 'defective_needs_fix', rcls: 'buggy' },
      ];
      for (const sc of scenarios) {
        for (let r = 1; r <= 3; r += 1) {
          let passed = true;
          if (sc.domain === 'rust') passed = false; // exercise floor-zero neutral styling
          else if (sc.rcls === 'clean') passed = (mi % 3 === 0 && arm === 'vanilla') ? (r <= 2) : true; // mix 100%-locked & 2D movers
          else if (arm === 'v8-mismatched') passed = r === 1;
          else if (arm === 'vanilla') passed = (r + mi) % 2 === 0;
          else if (arm === 'v7') passed = r <= 2;
          else passed = (r <= 2 || mi < 7);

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
            wall_ms: (75 + mi * 42) * 1000 * (arm === 'v8' ? 0.85 : 1.0),
            turns: 12 + mi,
            model_calls: 12 + mi,
            tool_calls: 20 + mi,
            cache_comparable_calls: 8,
            kv_cache_breaks: arm === 'vanilla' ? (mi % 3) : 0,
            kv_breaks: arm === 'vanilla' ? (mi % 3) : 0,
            cache_hit_rate: 0.78 + (mi % 4) * 0.04,
            input_tokens: 40000,
            output_tokens: 6000,
            cache_read_tokens: 180000,
            cache_write_tokens: 0,
            cost_usd: mk.includes('terra') ? 0.14 : mk.includes('ember-1.1') ? 0.018 : 0.015 + mi * 0.004,
          });
        }
      }
    }
  });

  const report = analyzeDataset(cells, { replicates: 100, assignments: 200, seed: 'dense-qa' });
  const viz = buildVizData(cells, report);
  const { figures } = renderAllFigures(viz, null);
  assert.equal(figures.length, 7);
  for (const fig of figures) {
    const qa = inspectSvgGeometry(fig.svg);
    assert.equal(qa.clipped.length, 0, `${fig.filename} clipped: ${JSON.stringify(qa.clipped.slice(0, 3))}`);
    assert.equal(qa.overlaps.length, 0, `${fig.filename} overlaps: ${JSON.stringify(qa.overlaps.slice(0, 5))}`);
  }
});
