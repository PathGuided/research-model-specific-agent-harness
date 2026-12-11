#!/usr/bin/env node
// Shapes `report.json` (+ `cells.jsonl`) into the figure dataset `viz-data.json`.
// Zero third-party dependencies (Node.js >= 20 ESM).
//
// Usage:
//   node analysis/build-viz-data.mjs --cells <cells.jsonl> --report <report.json> \
//     [--fleet-report <report-10-workhorses.json>] --out <viz-data.json>
//
// `--fleet-report` names the report computed over the workhorse fleet only. Models
// in `--report` that are absent from it are drawn as reference models, apart from
// the fleet. Pooled views then show two rows: all models (from `--report`) first,
// then the fleet (from `--fleet-report`). Without it, all models form one pool.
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

// Two models served under identical arms; `short` names label the lines.
const NATURAL_EXPERIMENTS = Object.freeze({
  ember_versions: [
    { key: 'openrouter-muse-google-vertex/meta/muse-ember', short: 'Ember 1.0' },
    { key: 'openrouter-meta/meta/muse-ember-1.1:free', short: 'Ember 1.1' },
  ],
  deepseek_providers: [
    { key: 'deepseek/deepseek-flash', short: 'DeepSeek Official' },
    { key: 'isoquant/deepseek-v4.1-flash-1017-fast', short: 'Isoquant' },
  ],
});

const ARMS = ['vanilla', 'v7', 'v8'];
const F4_ARMS = ['v7', 'v8', 'v8-mismatched'];

export function shortModelLabel(modelKey) {
  return MODEL_SHORT_LABELS[modelKey] || modelKey.split('/').slice(-1)[0];
}

function num(val, digits = 2) {
  return typeof val === 'number' && Number.isFinite(val) ? Number(val.toFixed(digits)) : null;
}

function isTier0(cell) {
  return cell?.tier0_excluded === true || cell?.exposure_stratum === 'review_tier0_qa_suites';
}

// Paired cluster-bootstrap contrast -> { mean, lo, hi } (95% CI, unadjusted) + Holm p.
function estimate(contrast) {
  const b = contrast?.boot;
  if (!b) return null;
  return {
    mean: num(b.meanDiff),
    lo: num(b.ciLow),
    hi: num(b.ciHigh),
    clusters: contrast.clusters_n ?? b.clustersN ?? null,
    p: num(contrast.perm?.pValue, 4),
    holm_p: num(contrast.holm_p, 4),
  };
}

function ladderSteps(getContrast) {
  return { v7_vs_vanilla: estimate(getContrast('v7_vs_vanilla')), v8_vs_v7: estimate(getContrast('v8_vs_v7')) };
}

function computeParetoFrontier(points) {
  // Lower x (cost) and higher y (score) is better.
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

// Pass rates on the (scenario, repeat) cells every F4 arm completed, so the plotted
// rates and the paired contrast describe the same observations.
function matchedF4Rates(cells, modelKey, role) {
  const pairKey = c => `${c.scenario_id}::${c.repeat}`;
  const own = cells.filter(c => c.model_key === modelKey && c.role === role);
  const keySets = F4_ARMS.map(a => new Set(own.filter(c => c.arm === a).map(pairKey)));
  const matched = own.filter(c => keySets.every(ks => ks.has(pairKey(c))));
  const rates = {};
  for (const arm of F4_ARMS) {
    const sub = matched.filter(c => c.arm === arm);
    rates[arm] = sub.length ? num((sub.filter(c => c.passed).length / sub.length) * 100) : null;
  }
  return { n: matched.filter(c => c.arm === 'v8').length, rates };
}

export function buildVizData(cells, report, fleetReport = report) {
  const scored = cells.filter(c => !isTier0(c));
  const perModel = report.per_model || [];
  const fleetKeys = new Set((fleetReport.per_model || []).map(m => m.model_key));
  const hasReference = fleetReport !== report;
  const isReference = m => hasReference && !fleetKeys.has(m.model_key);
  const fleetCount = hasReference ? fleetKeys.size : perModel.length;
  const allLabel = `All ${perModel.length} models`;
  const fleetLabel = `Workhorse fleet (${fleetCount} models)`;
  // Pooled rows: all models first, then the fleet when it differs.
  const pools = [{ label: allLabel, source: report }, ...(hasReference ? [{ label: fleetLabel, source: fleetReport }] : [])];

  // One model order for every figure: fleet models by Vanilla Workhorse Score
  // (highest first), then reference models.
  const byVanilla = (a, b) =>
    (b.workhorse_by_arm?.vanilla ?? -1) - (a.workhorse_by_arm?.vanilla ?? -1) || a.model_key.localeCompare(b.model_key);
  const ordered = [
    ...perModel.filter(m => !isReference(m)).sort(byVanilla),
    ...perModel.filter(m => isReference(m)).sort(byVanilla),
  ];
  const identity = m => ({
    model_key: m.model_key,
    label: shortModelLabel(m.model_key),
    reference: isReference(m),
    build_near_control: Boolean(m.is_build_near_control),
  });

  // Harness effects: paired Vanilla -> v7 and v7 -> v8 steps with 95% CIs.
  const harnessEffects = {
    pooled: pools.map(({ label, source }) => ({
      label,
      build: ladderSteps(k => source.fleet_pooled?.[k]?.build),
      review: ladderSteps(k => source.fleet_pooled?.[k]?.review),
    })),
    models: ordered.map(m => ({
      ...identity(m),
      build: ladderSteps(k => m.build?.contrasts?.[k]),
      review: ladderSteps(k => m.review?.contrasts?.[k]),
    })),
  };

  // Cost and quality per arm.
  const costQualityModels = ordered.map(m => ({
    ...identity(m),
    by_arm: Object.fromEntries(
      ARMS.map(arm => [
        arm,
        {
          workhorse_pct: num(m.workhorse_by_arm?.[arm]),
          cost_per_accepted_build_usd: num(m.build?.by_arm?.[arm]?.costPerAcceptedUsd, 5),
          accepted_builds: m.build?.by_arm?.[arm]?.acceptedCount ?? null,
        },
      ]),
    ),
  }));
  const costFrontierV8 = computeParetoFrontier(
    costQualityModels.map(p => ({
      model_key: p.model_key,
      x: p.by_arm.v8.cost_per_accepted_build_usd,
      y: p.by_arm.v8.workhorse_pct,
    })),
  );

  // Family F4 negative control.
  const pooledNc = (source, label) => {
    const nc = source?.negative_control;
    if (!nc) return null;
    const rates = role =>
      Object.fromEntries(F4_ARMS.map(arm => [arm, num(nc.matched_subset_by_arm?.[arm]?.[role]?.rawPct)]));
    return {
      label,
      pooled: true,
      n: { build: nc.matched_subset_by_arm?.v8?.build?.n ?? 0, review: nc.matched_subset_by_arm?.v8?.review?.n ?? 0 },
      build: { rates: rates('build'), v8_vs_mismatched: estimate(nc.contrasts?.v8_vs_mismatched?.build) },
      review: { rates: rates('review'), v8_vs_mismatched: estimate(nc.contrasts?.v8_vs_mismatched?.review) },
    };
  };
  const ncModels = (report.negative_control?.per_model || []).map(pm => {
    const m = perModel.find(x => x.model_key === pm.model_key) || { model_key: pm.model_key };
    const build = matchedF4Rates(scored, pm.model_key, 'build');
    const review = matchedF4Rates(scored, pm.model_key, 'review');
    return {
      ...identity(m),
      n: { build: build.n, review: review.n },
      build: { rates: build.rates, v8_vs_mismatched: estimate(pm.build?.v8_vs_mismatched) },
      review: { rates: review.rates, v8_vs_mismatched: estimate(pm.review?.v8_vs_mismatched) },
    };
  });
  const orderIndex = new Map(ordered.map((m, i) => [m.model_key, i]));
  ncModels.sort((a, b) => (orderIndex.get(a.model_key) ?? 99) - (orderIndex.get(b.model_key) ?? 99));
  const ncFleetCount = ncModels.filter(m => !m.reference).length;
  const negativeControl = {
    available: ncModels.length > 0,
    models: ncModels,
    pooled: [
      pooledNc(report, `All tested models (${ncModels.length})`),
      hasReference ? pooledNc(fleetReport, `Tested workhorses (${ncFleetCount})`) : null,
    ].filter(Boolean),
  };

  // Review calibration: clean-PR specificity vs. defective-PR recall per arm.
  const calibrationPoint = (clean, buggy) => ({
    clean_pct: num(clean?.rawPct),
    clean_n: clean?.n ?? 0,
    buggy_pct: num(buggy?.rawPct),
    buggy_n: buggy?.n ?? 0,
  });
  const reviewCalibration = {
    models: ordered.map(m => ({
      ...identity(m),
      by_arm: Object.fromEntries(
        ARMS.map(arm => [
          arm,
          calibrationPoint(m.review?.clean_specificity_by_arm?.[arm], m.review?.buggy_recall_by_arm?.[arm]),
        ]),
      ),
    })),
  };

  // Generalization: exposure strata over all models (the paper's Family F3 table)
  // and step difficulty over the fleet (the paper's difficulty table).
  const strataLabels = {
    build_dev: 'Build · dev',
    build_holdout_js_hist_v41: 'Build · holdout JS, earlier exposure',
    build_holdout_js_zero_exp: 'Build · holdout JS, zero exposure',
    build_holdout_non_js: 'Build · holdout non-JS',
    review_dev: 'Review · dev',
    review_holdout: 'Review · holdout',
  };
  const genRow = (group, id, label, src) => ({
    group,
    id,
    label,
    rates: Object.fromEntries(ARMS.map(arm => [arm, num(src.by_arm?.[arm]?.rawPct)])),
    n: Object.fromEntries(ARMS.map(arm => [arm, src.by_arm?.[arm]?.n ?? 0])),
    ...ladderSteps(k => src.contrasts?.[k]),
  });
  const genRows = [];
  for (const id of Object.keys(strataLabels)) {
    const s = (report.strata || []).find(x => x.stratum === id);
    if (s) genRows.push(genRow('exposure', id, strataLabels[id], s));
  }
  for (const role of ['build', 'review']) {
    for (const diff of ['easy', 'medium', 'hard']) {
      const d = (fleetReport.by_difficulty || []).find(x => x.role === role && x.difficulty === diff);
      if (d) genRows.push(genRow('difficulty', `${role}_${diff}`, `${role === 'build' ? 'Build' : 'Review'} · ${diff}`, d));
    }
  }
  // Per-domain pass counts inside the non-JS Build holdout, all models.
  const nonJs = scored.filter(c => c.exposure_stratum === 'build_holdout_non_js');
  const domains = [...new Set(nonJs.map(c => c.domain))].sort();
  const nonJsDomains = domains.map(domain => ({
    domain,
    by_arm: Object.fromEntries(
      ARMS.map(arm => {
        const sub = nonJs.filter(c => c.domain === domain && c.arm === arm);
        return [arm, { n: sub.length, passed: sub.filter(c => c.passed).length }];
      }),
    ),
  }));

  // Fleet cells per role that carry no difficulty tier, so the difficulty rows omit them.
  const fleetCell = c => !hasReference || fleetKeys.has(c.model_key);
  const difficultyUnassigned = Object.fromEntries(
    ['build', 'review'].map(role => [
      role,
      scored.filter(c => fleetCell(c) && c.arm === 'v8' && c.role === role && !c.step_difficulty).length,
    ]),
  );

  // Natural experiments: two models under identical arms.
  const card = ({ key, short }) => {
    const m = perModel.find(x => x.model_key === key);
    if (!m) return null;
    return {
      ...identity(m),
      short,
      by_arm: Object.fromEntries(
        ARMS.map(arm => [
          arm,
          {
            build_pct: num(m.build?.by_arm?.[arm]?.rawPct),
            build_n: m.build?.by_arm?.[arm]?.n ?? 0,
            review_pct: num(m.review?.by_arm?.[arm]?.rawPct),
            review_n: m.review?.by_arm?.[arm]?.n ?? 0,
            median_wall_sec: num(m.all_scored_by_arm?.[arm]?.medianWallSec, 1),
            cost_per_accepted_build_usd: num(m.build?.by_arm?.[arm]?.costPerAcceptedUsd, 4),
          },
        ]),
      ),
    };
  };
  const naturalExperiments = Object.fromEntries(
    Object.entries(NATURAL_EXPERIMENTS).map(([id, [a, b]]) => [id, { a: card(a), b: card(b) }]),
  );

  // Efficiency and cache behaviour per arm.
  const effMetrics = s =>
    s
      ? {
          median_wall_sec: num(s.medianWallSec, 1),
          mean_model_calls: num(s.meanModelCalls, 2),
          cache_hit_pct: s.meanCacheHitRate != null ? num(s.meanCacheHitRate * 100, 1) : null,
          kv_break_cell_rate_pct: num(s.kvBreakCellRatePct, 1),
          n: s.n ?? 0,
        }
      : null;
  const efficiency = {
    pooled: pools.map(({ label, source }) => ({
      label,
      by_arm: Object.fromEntries(ARMS.map(arm => [arm, effMetrics(source.fleet_by_arm?.[arm]?.all_scored)])),
    })),
    models: ordered.map(m => ({
      ...identity(m),
      by_arm: Object.fromEntries(ARMS.map(arm => [arm, effMetrics(m.all_scored_by_arm?.[arm])])),
    })),
  };

  return {
    schema: 'workhorse-viz-data/v2',
    protocol: report.protocol,
    arms: report.arms || ARMS,
    totals: {
      total_cells: report.total_cells,
      scored_cells: report.scored_cells,
      tier0_cells: report.tier0_cells,
      models_count: perModel.length,
      fleet_models_count: fleetCount,
    },
    harness_effects: harnessEffects,
    cost_quality: { models: costQualityModels, frontier_v8: costFrontierV8 },
    negative_control: negativeControl,
    review_calibration: reviewCalibration,
    generalization: {
      populations: { exposure: allLabel, difficulty: hasReference ? fleetLabel : allLabel },
      rows: genRows,
      non_js_domains: nonJsDomains,
      difficulty_unassigned_v8: difficultyUnassigned,
    },
    natural_experiments: naturalExperiments,
    efficiency,
  };
}

function parseArgs(argv) {
  const opts = { cells: null, report: null, fleetReport: null, out: null };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cells') opts.cells = argv[++i];
    else if (arg === '--report') opts.report = argv[++i];
    else if (arg === '--fleet-report') opts.fleetReport = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
    else throw new Error(`Unknown CLI option: ${arg}`);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv);
  if (!opts.cells || !opts.report || !opts.out) {
    console.error(
      'Usage: node analysis/build-viz-data.mjs --cells <cells.jsonl> --report <report.json> [--fleet-report <report.json>] --out <viz-data.json>',
    );
    process.exit(2);
  }
  const cells = readFileSync(opts.cells, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => JSON.parse(l));
  const report = JSON.parse(readFileSync(opts.report, 'utf8'));
  const fleetReport = opts.fleetReport ? JSON.parse(readFileSync(opts.fleetReport, 'utf8')) : report;
  const vizData = buildVizData(cells, report, fleetReport);
  mkdirSync(dirname(resolve(opts.out)), { recursive: true });
  writeFileSync(opts.out, `${JSON.stringify(vizData, null, 2)}\n`, 'utf8');
  console.log(
    `Wrote viz dataset (${vizData.totals.scored_cells} scored cells, ${vizData.totals.models_count} models, fleet ${vizData.totals.fleet_models_count}) -> ${opts.out}`,
  );
}
