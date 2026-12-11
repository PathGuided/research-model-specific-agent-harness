#!/usr/bin/env node
// Builds clean, structured JSON chart datasets (`viz-data.json`) for all 7
// publication figures from `cells.jsonl` + `report.json`.
// Zero third-party dependencies (Node.js >= 20 ESM).
//
// Usage:
//   node analysis/build-viz-data.mjs --cells <cells.jsonl> --report <report.json> --out <viz-data.json>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const MODEL_SHORT_LABELS = Object.freeze({
  'openai-codex/gpt-6.1-terra': 'GPT-6.1 Terra',
  'isoquant/deepseek-v4.1-flash-1017-fast': 'DeepSeek V4.1 (Isoquant)',
  'deepseek/deepseek-flash': 'DeepSeek Flash (Official)',
  'openrouter-muse-google-vertex/meta/muse-ember': 'Muse Ember 1.0 (Vertex)',
  'openrouter-meta/meta/muse-ember-1.1:free': 'Muse Ember 1.1 (Meta)',
  'openrouter-fireworks/tencent/hy4-flash': 'HY4 Flash (Fireworks)',
  'openrouter-alibaba/qwen/qwen4-35b-a3b': 'Qwen4 35B-A3B',
  'subq/subq-savant-1.4': 'SubQ Savant 1.4',
  'openai-codex/gpt-6-luna': 'GPT-6 Luna',
  'isoquant/glm-5.3-flash': 'GLM-5.3 Flash',
  'github-copilot/mai-code-2-flash': 'MAI-Code-2 Flash',
});

export function shortModelLabel(modelKey) {
  return MODEL_SHORT_LABELS[modelKey] || modelKey.split('/').slice(-1)[0];
}

function roundOrNull(val, digits = 2) {
  return typeof val === 'number' && Number.isFinite(val) ? Number(val.toFixed(digits)) : null;
}

function isTier0(cell) {
  return cell?.tier0_excluded === true || cell?.exposure_stratum === 'review_tier0_qa_suites';
}

function meanNum(arr) {
  return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
}

function medianNum(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function computeParetoFrontier(points) {
  // Lower x (cost) and higher y (workhorse) is better.
  const valid = points
    .filter(p => typeof p.x === 'number' && p.x > 0 && typeof p.y === 'number')
    .sort((a, b) => a.x - b.x || b.y - a.y);
  const frontier = [];
  let bestY = -Infinity;
  for (const p of valid) {
    if (p.y > bestY) {
      frontier.push(p);
      bestY = p.y;
    }
  }
  return frontier;
}

function summarizeRawSubset(cells) {
  if (!cells.length) return null;
  const passed = cells.filter(c => c.passed).length;
  const totalCost = cells.reduce((s, c) => s + (Number(c.cost_usd) || 0), 0);
  return {
    n: cells.length,
    passed,
    raw_pct: roundOrNull((passed / cells.length) * 100, 2),
    median_wall_sec: roundOrNull(medianNum(cells.map(c => (Number(c.wall_ms) || 0) / 1000)), 2),
    mean_cost_usd: roundOrNull(totalCost / cells.length, 5),
  };
}

export function buildVizData(cells, report) {
  const scored = cells.filter(c => !isTier0(c));
  const arms = report.arms || ['vanilla', 'v7', 'v8'];
  const perModel = report.per_model || [];

  // Sort models by v8 workhorse descending (fallback v7, then alphabetical)
  const sortedModels = [...perModel].sort((a, b) => {
    const av = a.workhorse_by_arm?.v8 ?? a.workhorse_by_arm?.v7 ?? -1;
    const bv = b.workhorse_by_arm?.v8 ?? b.workhorse_by_arm?.v7 ?? -1;
    if (bv !== av) return bv - av;
    return a.model_key.localeCompare(b.model_key);
  });

  // Fig 1: 3-Arm Ladder (Vanilla -> v7 -> v8 across Build, Review, Workhorse)
  const fig1Rows = sortedModels.map(m => ({
    model_key: m.model_key,
    label: shortModelLabel(m.model_key),
    is_build_near_control: Boolean(m.is_build_near_control),
    build: {
      vanilla: roundOrNull(m.build?.by_arm?.vanilla?.rawPct),
      v7: roundOrNull(m.build?.by_arm?.v7?.rawPct),
      v8: roundOrNull(m.build?.by_arm?.v8?.rawPct),
      delta_v7_van: roundOrNull(m.build?.contrasts?.v7_vs_vanilla?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(m.build?.contrasts?.v8_vs_v7?.boot?.meanDiff),
      delta_v8_van: roundOrNull(m.build?.contrasts?.v8_vs_vanilla?.boot?.meanDiff),
    },
    review: {
      vanilla: roundOrNull(m.review?.by_arm?.vanilla?.rawPct),
      v7: roundOrNull(m.review?.by_arm?.v7?.rawPct),
      v8: roundOrNull(m.review?.by_arm?.v8?.rawPct),
      delta_v7_van: roundOrNull(m.review?.contrasts?.v7_vs_vanilla?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(m.review?.contrasts?.v8_vs_v7?.boot?.meanDiff),
      delta_v8_van: roundOrNull(m.review?.contrasts?.v8_vs_vanilla?.boot?.meanDiff),
    },
    workhorse: {
      vanilla: roundOrNull(m.workhorse_by_arm?.vanilla),
      v7: roundOrNull(m.workhorse_by_arm?.v7),
      v8: roundOrNull(m.workhorse_by_arm?.v8),
      delta_v7_van: roundOrNull(m.workhorse_deltas_pp?.v7_vs_vanilla),
      delta_v8_v7: roundOrNull(m.workhorse_deltas_pp?.v8_vs_v7),
      delta_v8_van: roundOrNull(m.workhorse_deltas_pp?.v8_vs_vanilla),
    },
  }));

  const fleetRow = {
    model_key: 'FLEET_POOLED',
    label: 'Fleet Pooled',
    build: {
      vanilla: roundOrNull(report.fleet_by_arm?.vanilla?.build?.rawPct),
      v7: roundOrNull(report.fleet_by_arm?.v7?.build?.rawPct),
      v8: roundOrNull(report.fleet_by_arm?.v8?.build?.rawPct),
      delta_v7_van: roundOrNull(report.fleet_pooled?.v7_vs_vanilla?.build?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(report.fleet_pooled?.v8_vs_v7?.build?.boot?.meanDiff),
      delta_v8_van: roundOrNull(report.fleet_pooled?.v8_vs_vanilla?.build?.boot?.meanDiff),
    },
    review: {
      vanilla: roundOrNull(report.fleet_by_arm?.vanilla?.review?.rawPct),
      v7: roundOrNull(report.fleet_by_arm?.v7?.review?.rawPct),
      v8: roundOrNull(report.fleet_by_arm?.v8?.review?.rawPct),
      delta_v7_van: roundOrNull(report.fleet_pooled?.v7_vs_vanilla?.review?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(report.fleet_pooled?.v8_vs_v7?.review?.boot?.meanDiff),
      delta_v8_van: roundOrNull(report.fleet_pooled?.v8_vs_vanilla?.review?.boot?.meanDiff),
    },
    workhorse: {
      vanilla: roundOrNull(report.fleet_by_arm?.vanilla?.workhorsePct),
      v7: roundOrNull(report.fleet_by_arm?.v7?.workhorsePct),
      v8: roundOrNull(report.fleet_by_arm?.v8?.workhorsePct),
      delta_v7_van: roundOrNull(report.fleet_pooled?.v7_vs_vanilla?.workhorse?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(report.fleet_pooled?.v8_vs_v7?.workhorse?.boot?.meanDiff),
      delta_v8_van: roundOrNull(report.fleet_pooled?.v8_vs_vanilla?.workhorse?.boot?.meanDiff),
    },
  };

  // Fig 2: Family F4 Causal Negative Control (v8-matched vs v7 vs v8-mismatched)
  const nc = report.negative_control || null;
  const fig2 = {
    available: Boolean(nc),
    ordering: nc?.ordering_v8_gt_v7_gt_mismatched ?? null,
    matched_subset: nc?.matched_subset_by_arm
      ? Object.fromEntries(
          Object.entries(nc.matched_subset_by_arm).map(([arm, v]) => [
            arm,
            {
              build_pct: roundOrNull(v?.build?.rawPct),
              build_n: v?.build?.n ?? 0,
              review_pct: roundOrNull(v?.review?.rawPct),
              review_n: v?.review?.n ?? 0,
              clean_spec_pct: roundOrNull(v?.review_clean?.rawPct),
              buggy_recall_pct: roundOrNull(v?.review_buggy?.rawPct),
              workhorse_pct: roundOrNull(v?.workhorsePct),
            },
          ]),
        )
      : null,
    contrasts: nc
      ? {
          v8_vs_mismatched: {
            build_pp: roundOrNull(nc.contrasts?.v8_vs_mismatched?.build?.boot?.meanDiff),
            build_ci: nc.contrasts?.v8_vs_mismatched?.build?.boot
              ? [roundOrNull(nc.contrasts.v8_vs_mismatched.build.boot.ciLow), roundOrNull(nc.contrasts.v8_vs_mismatched.build.boot.ciHigh)]
              : null,
            review_pp: roundOrNull(nc.contrasts?.v8_vs_mismatched?.review?.boot?.meanDiff),
            review_ci: nc.contrasts?.v8_vs_mismatched?.review?.boot
              ? [roundOrNull(nc.contrasts.v8_vs_mismatched.review.boot.ciLow), roundOrNull(nc.contrasts.v8_vs_mismatched.review.boot.ciHigh)]
              : null,
            review_p: roundOrNull(nc.contrasts?.v8_vs_mismatched?.review?.holm_p ?? nc.contrasts?.v8_vs_mismatched?.review?.perm?.pValue, 4),
          },
          mismatched_vs_v7: {
            build_pp: roundOrNull(nc.contrasts?.mismatched_vs_v7?.build?.boot?.meanDiff),
            review_pp: roundOrNull(nc.contrasts?.mismatched_vs_v7?.review?.boot?.meanDiff),
          },
        }
      : null,
    per_model: (nc?.per_model || []).map(pm => {
      // Compute exact common (scenario_id, repeat) matched-subset Review rates directly
      // from `cells` across the available F4 arms so plotted slopes strictly match
      // paired observations even when `report.json` comes from a partial snapshot.
      const f4Arms = ['v7', 'v8', 'v8-mismatched'].filter(a => arms.includes(a));
      const mkRev = scored.filter(c => c.model_key === pm.model_key && c.role === 'review');
      const pairKey = c => `${c.scenario_id}::${c.repeat}`;
      const keySets = f4Arms.map(a => new Set(mkRev.filter(c => c.arm === a).map(pairKey)));
      const matchedRev = keySets.length
        ? mkRev.filter(c => keySets.every(ks => ks.has(pairKey(c))))
        : [];
      const matchedArmPct = arm => {
        const sub = matchedRev.filter(c => c.arm === arm);
        return sub.length ? roundOrNull((sub.filter(c => c.passed).length / sub.length) * 100) : null;
      };
      const matchedN = matchedRev.filter(c => c.arm === 'v8-mismatched').length;
      const mV8 = matchedArmPct('v8');
      const mMis = matchedArmPct('v8-mismatched');
      return {
        model_key: pm.model_key,
        label: shortModelLabel(pm.model_key),
        build: {
          vanilla: roundOrNull(pm.build?.vanilla?.rawPct),
          v7: roundOrNull(pm.build?.v7?.rawPct),
          v8: roundOrNull(pm.build?.v8?.rawPct),
          'v8-mismatched': roundOrNull(pm.build?.['v8-mismatched']?.rawPct),
        },
        review: {
          vanilla: roundOrNull(pm.review?.vanilla?.rawPct),
          v7: roundOrNull(pm.review?.v7?.rawPct),
          v8: roundOrNull(pm.review?.v8?.rawPct),
          'v8-mismatched': roundOrNull(pm.review?.['v8-mismatched']?.rawPct),
          mismatched_n: pm.review?.['v8-mismatched']?.n ?? 0,
          delta_v8_minus_mis: roundOrNull(pm.review?.v8_vs_mismatched?.boot?.meanDiff),
          matched: matchedN > 0
            ? {
                n: matchedN,
                vanilla: matchedArmPct('vanilla'),
                v7: matchedArmPct('v7'),
                v8: mV8,
                'v8-mismatched': mMis,
                delta_v8_minus_mis_raw: (mV8 != null && mMis != null) ? roundOrNull(mV8 - mMis) : null,
              }
            : null,
        },
      };
    }),
  };

  // Fig 3: Cost-Quality & Latency Pareto Frontier
  const fig3Points = sortedModels.map(m => ({
    model_key: m.model_key,
    label: shortModelLabel(m.model_key),
    v7: {
      workhorse_pct: roundOrNull(m.workhorse_by_arm?.v7),
      cost_per_accepted_build_usd: roundOrNull(m.build?.by_arm?.v7?.costPerAcceptedUsd, 5),
      mean_cost_usd: roundOrNull(m.all_scored_by_arm?.v7?.meanCostUsd, 5),
      median_wall_sec: roundOrNull(m.all_scored_by_arm?.v7?.medianWallSec, 2),
    },
    v8: {
      workhorse_pct: roundOrNull(m.workhorse_by_arm?.v8),
      cost_per_accepted_build_usd: roundOrNull(m.build?.by_arm?.v8?.costPerAcceptedUsd, 5),
      mean_cost_usd: roundOrNull(m.all_scored_by_arm?.v8?.meanCostUsd, 5),
      median_wall_sec: roundOrNull(m.all_scored_by_arm?.v8?.medianWallSec, 2),
    },
    vanilla: {
      workhorse_pct: roundOrNull(m.workhorse_by_arm?.vanilla),
      cost_per_accepted_build_usd: roundOrNull(m.build?.by_arm?.vanilla?.costPerAcceptedUsd, 5),
      median_wall_sec: roundOrNull(m.all_scored_by_arm?.vanilla?.medianWallSec, 2),
    },
  }));

  const costFrontierV8 = computeParetoFrontier(
    fig3Points.map(p => ({
      model_key: p.model_key,
      label: p.label,
      x: p.v8.cost_per_accepted_build_usd,
      y: p.v8.workhorse_pct,
    })),
  );
  const latencyFrontierV8 = computeParetoFrontier(
    fig3Points.map(p => ({
      model_key: p.model_key,
      label: p.label,
      x: p.v8.median_wall_sec,
      y: p.v8.workhorse_pct,
    })),
  );

  // Fig 4: Natural Experiments (Ember 1.0 vs 1.1; DeepSeek Official vs Isoquant)
  function extractModelCard(modelKey) {
    const m = perModel.find(x => x.model_key === modelKey);
    if (!m) return null;
    const byArm = {};
    for (const arm of ['vanilla', 'v7', 'v8']) {
      byArm[arm] = {
        build_pct: roundOrNull(m.build?.by_arm?.[arm]?.rawPct),
        review_pct: roundOrNull(m.review?.by_arm?.[arm]?.rawPct),
        clean_spec_pct: roundOrNull(m.review?.clean_specificity_by_arm?.[arm]?.rawPct),
        buggy_recall_pct: roundOrNull(m.review?.buggy_recall_by_arm?.[arm]?.rawPct),
        workhorse_pct: roundOrNull(m.workhorse_by_arm?.[arm]),
        median_wall_sec: roundOrNull(m.all_scored_by_arm?.[arm]?.medianWallSec, 1),
        cost_per_accepted_build_usd: roundOrNull(m.build?.by_arm?.[arm]?.costPerAcceptedUsd, 4),
      };
    }
    return { model_key: modelKey, label: shortModelLabel(modelKey), by_arm: byArm };
  }

  const fig4 = {
    generational_ember: {
      title: 'Muse Ember 1.0 (Vertex) vs. 1.1 (Meta)',
      baseline: extractModelCard('openrouter-muse-google-vertex/meta/muse-ember'),
      successor: extractModelCard('openrouter-meta/meta/muse-ember-1.1:free'),
    },
    provider_twins_deepseek: {
      title: 'DeepSeek Official vs. Isoquant',
      official: extractModelCard('deepseek/deepseek-flash'),
      isoquant: extractModelCard('isoquant/deepseek-v4.1-flash-1017-fast'),
    },
  };

  // Fig 5: Review Clean Specificity vs Buggy Recall Shift Arrows (vanilla -> v7 -> v8)
  const fig5Models = sortedModels.map(m => {
    const v7Clean = m.review?.clean_specificity_by_arm?.v7?.rawPct ?? null;
    const v7Buggy = m.review?.buggy_recall_by_arm?.v7?.rawPct ?? null;
    let profileBias = 'balanced';
    if (v7Clean != null && v7Buggy != null) {
      if (v7Clean - v7Buggy >= 15) profileBias = 'over-pass';
      else if (v7Buggy - v7Clean >= 15) profileBias = 'over-reject';
    }
    return {
      model_key: m.model_key,
      label: shortModelLabel(m.model_key),
      bias_class: profileBias,
      points: Object.fromEntries(
        ['vanilla', 'v7', 'v8'].map(arm => [
          arm,
          {
            clean_spec_pct: roundOrNull(m.review?.clean_specificity_by_arm?.[arm]?.rawPct),
            clean_n: m.review?.clean_specificity_by_arm?.[arm]?.n ?? 0,
            buggy_recall_pct: roundOrNull(m.review?.buggy_recall_by_arm?.[arm]?.rawPct),
            buggy_n: m.review?.buggy_recall_by_arm?.[arm]?.n ?? 0,
          },
        ]),
      ),
    };
  });

  // Fig 6: Split x Domain x Difficulty Generalization Heatmap
  const stratumLabels = {
    build_dev: 'Build: Dev (JS + Rust)',
    build_holdout_js_hist_v41: 'Build: Holdout JS (Hist. v4.1)',
    build_holdout_js_zero_exp: 'Build: Holdout JS (Zero-Exp.)',
    build_holdout_non_js: 'Build: Holdout Non-JS (All)',
    review_dev: 'Review: Dev',
    review_holdout: 'Review: Holdout',
  };
  const orderedStrataKeys = [
    'build_dev',
    'build_holdout_js_hist_v41',
    'build_holdout_js_zero_exp',
    'build_holdout_non_js',
    'review_dev',
    'review_holdout',
  ];

  const fig6Rows = [];
  for (const sk of orderedStrataKeys) {
    const s = (report.strata || []).find(x => x.stratum === sk);
    if (!s) continue;
    fig6Rows.push({
      group: 'exposure_stratum',
      id: sk,
      label: stratumLabels[sk] || sk,
      vanilla_pct: roundOrNull(s.by_arm?.vanilla?.rawPct),
      v7_pct: roundOrNull(s.by_arm?.v7?.rawPct),
      v8_pct: roundOrNull(s.by_arm?.v8?.rawPct),
      n_vanilla: s.by_arm?.vanilla?.n ?? 0,
      n_v7: s.by_arm?.v7?.n ?? 0,
      n_v8: s.by_arm?.v8?.n ?? 0,
      delta_v7_van: roundOrNull(s.contrasts?.v7_vs_vanilla?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(s.contrasts?.v8_vs_v7?.boot?.meanDiff),
      delta_v8_van: roundOrNull(s.contrasts?.v8_vs_vanilla?.boot?.meanDiff),
      delta_source: 'paired_bootstrap',
    });
  }

  // Add non-JS cross-domain breakdown (Rust holdout, Elixir, Tailwind v4)
  for (const [dom, domLabel] of [
    ['rust', 'Holdout Domain: Rust Async'],
    ['elixir', 'Holdout Domain: Elixir/OTP'],
    ['tailwind_v4', 'Holdout Domain: Tailwind v4'],
  ]) {
    const domCells = scored.filter(c => c.role === 'build' && c.split === 'holdout' && c.domain === dom);
    if (!domCells.length) continue;
    const van = summarizeRawSubset(domCells.filter(c => c.arm === 'vanilla'));
    const v7 = summarizeRawSubset(domCells.filter(c => c.arm === 'v7'));
    const v8 = summarizeRawSubset(domCells.filter(c => c.arm === 'v8'));
    fig6Rows.push({
      group: 'holdout_domain',
      id: `holdout_domain_${dom}`,
      label: domLabel,
      vanilla_pct: van?.raw_pct ?? null,
      v7_pct: v7?.raw_pct ?? null,
      v8_pct: v8?.raw_pct ?? null,
      n_vanilla: van?.n ?? 0,
      n_v7: v7?.n ?? 0,
      n_v8: v8?.n ?? 0,
      delta_v7_van: (van && v7) ? roundOrNull(v7.raw_pct - van.raw_pct) : null,
      delta_v8_v7: (v7 && v8) ? roundOrNull(v8.raw_pct - v7.raw_pct) : null,
      delta_v8_van: (van && v8) ? roundOrNull(v8.raw_pct - van.raw_pct) : null,
      delta_source: 'raw_diff',
    });
  }

  // Add difficulty rows (Build easy/medium/hard, Review easy/medium/hard)
  for (const [role, diff, label] of [
    ['build', 'easy', 'Build Difficulty: Easy'],
    ['build', 'medium', 'Build Difficulty: Medium'],
    ['build', 'hard', 'Build Difficulty: Hard'],
    ['review', 'easy', 'Review Difficulty: Easy'],
    ['review', 'medium', 'Review Difficulty: Medium'],
    ['review', 'hard', 'Review Difficulty: Hard'],
  ]) {
    const dRow = (report.by_difficulty || []).find(x => x.role === role && x.difficulty === diff);
    if (!dRow) continue;
    fig6Rows.push({
      group: 'difficulty',
      id: `${role}_${diff}`,
      label,
      vanilla_pct: roundOrNull(dRow.by_arm?.vanilla?.rawPct),
      v7_pct: roundOrNull(dRow.by_arm?.v7?.rawPct),
      v8_pct: roundOrNull(dRow.by_arm?.v8?.rawPct),
      n_vanilla: dRow.by_arm?.vanilla?.n ?? 0,
      n_v7: dRow.by_arm?.v7?.n ?? 0,
      n_v8: dRow.by_arm?.v8?.n ?? 0,
      delta_v7_van: roundOrNull(dRow.contrasts?.v7_vs_vanilla?.boot?.meanDiff),
      delta_v8_v7: roundOrNull(dRow.contrasts?.v8_vs_v7?.boot?.meanDiff),
      delta_v8_van: roundOrNull(dRow.contrasts?.v8_vs_vanilla?.boot?.meanDiff),
      delta_source: 'paired_bootstrap',
    });
  }

  // Fig 7: Efficiency & Serving-Layer Mechanics (Wall Time, Model Calls, Cache Hit Rate, KV-Break Rate)
  const fig7Models = sortedModels.map(m => {
    const metricsByArm = {};
    for (const arm of ['vanilla', 'v7', 'v8']) {
      const s = m.all_scored_by_arm?.[arm];
      metricsByArm[arm] = s
        ? {
            median_wall_sec: roundOrNull(s.medianWallSec, 1),
            mean_wall_sec: roundOrNull(s.meanWallSec, 1),
            mean_model_calls: roundOrNull(s.meanModelCalls, 2),
            mean_tool_calls: roundOrNull(s.meanToolCalls, 2),
            cache_hit_pct: s.meanCacheHitRate != null ? roundOrNull(s.meanCacheHitRate * 100, 1) : null,
            kv_break_cell_rate_pct: roundOrNull(s.kvBreakCellRatePct, 1),
            mean_kv_breaks: roundOrNull(s.meanKvBreaks, 2),
          }
        : null;
    }
    return {
      model_key: m.model_key,
      label: shortModelLabel(m.model_key),
      by_arm: metricsByArm,
    };
  });

  const fig7Fleet = {};
  for (const arm of ['vanilla', 'v7', 'v8']) {
    const s = report.fleet_by_arm?.[arm]?.all_scored;
    fig7Fleet[arm] = s
      ? {
          median_wall_sec: roundOrNull(s.medianWallSec, 1),
          mean_model_calls: roundOrNull(s.meanModelCalls, 2),
          cache_hit_pct: s.meanCacheHitRate != null ? roundOrNull(s.meanCacheHitRate * 100, 1) : null,
          kv_break_cell_rate_pct: roundOrNull(s.kvBreakCellRatePct, 1),
        }
      : null;
  }

  return {
    schema: 'workhorse-viz-data/v1',
    protocol: report.protocol,
    arms,
    totals: {
      total_cells: report.total_cells,
      scored_cells: report.scored_cells,
      tier0_cells: report.tier0_cells,
      models_count: perModel.length,
    },
    fig1_three_arm_ladder: {
      models: fig1Rows,
      fleet: fleetRow,
    },
    fig2_causal_mismatched: fig2,
    fig3_cost_quality_pareto: {
      models: fig3Points,
      cost_frontier_v8: costFrontierV8,
      latency_frontier_v8: latencyFrontierV8,
    },
    fig4_natural_experiments: fig4,
    fig5_review_specificity_recall: {
      models: fig5Models,
    },
    fig6_generalization_difficulty: {
      rows: fig6Rows,
    },
    fig7_efficiency_mechanics: {
      models: fig7Models,
      fleet: fig7Fleet,
    },
  };
}

function parseArgs(argv) {
  const opts = { cells: null, report: null, out: null };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cells') opts.cells = argv[++i];
    else if (arg === '--report') opts.report = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
    else throw new Error(`Unknown CLI option: ${arg}`);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv);
  if (!opts.cells || !opts.report || !opts.out) {
    console.error('Usage: node analysis/build-viz-data.mjs --cells <cells.jsonl> --report <report.json> --out <viz-data.json>');
    process.exit(2);
  }
  const cells = readFileSync(opts.cells, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => JSON.parse(l));
  const report = JSON.parse(readFileSync(opts.report, 'utf8'));
  const vizData = buildVizData(cells, report);
  mkdirSync(dirname(resolve(opts.out)), { recursive: true });
  writeFileSync(opts.out, `${JSON.stringify(vizData, null, 2)}\n`, 'utf8');
  console.log(`Wrote viz dataset (${vizData.totals.scored_cells} scored cells, ${vizData.totals.models_count} models) -> ${opts.out}`);
}
