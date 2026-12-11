#!/usr/bin/env node
// Deterministic confirmatory analysis pipeline for Protocol Amendment v0.2
// (Arm A: Vanilla Pi -> Arm B: PathGuided v7 -> Arm C: PathGuided v8, plus
// optional follow-on v8-mismatched negative control; backwards-compatible with
// v0.1 v5/v6 datasets).
//
// Usage:
//   node analysis/analyze.mjs --cells data/cells.jsonl [--json report.json] [--replicates 20000]
import { readFileSync, writeFileSync } from 'node:fs';
import {
  DEFAULT_SEED,
  holmBonferroni,
  mean,
  median,
  pairedSignFlipPermutationTest,
  tostEquivalenceBootstrap,
  twoLevelPairedClusterBootstrap,
  wilcoxonSignedRank,
} from './stats.mjs';

const LEGACY_NO_OP_CONTROLS = new Set([
  'isoquant/glm-5.3-flash',
  'openrouter-meta/meta/muse-ember-1.1:free',
]);

const V8_BUILD_NEAR_CONTROL = 'openrouter-alibaba/qwen/qwen4-35b-a3b';

function parseArgs(argv) {
  const opts = {
    cells: null,
    json: null,
    replicates: 20000,
    assignments: 50000,
    seed: DEFAULT_SEED,
    penalizeFlagged: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cells') opts.cells = argv[++i];
    else if (arg === '--json') opts.json = argv[++i];
    else if (arg === '--replicates') opts.replicates = Number(argv[++i]);
    else if (arg === '--assignments') opts.assignments = Number(argv[++i]);
    else if (arg === '--seed') opts.seed = argv[++i];
    else if (arg === '--penalize-flagged') opts.penalizeFlagged = true;
  }
  return opts;
}

function readJsonl(filePath) {
  return readFileSync(filePath, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => JSON.parse(l));
}

function isTier0Excluded(cell) {
  return cell?.tier0_excluded === true || cell?.exposure_stratum === 'review_tier0_qa_suites';
}

function isCleanReview(cell) {
  return cell?.role === 'review' && (
    cell?.review_class === 'clean' || cell?.review_ground_truth === 'clean_pass'
  );
}

function isBuggyReview(cell) {
  return cell?.role === 'review' && (
    cell?.review_class === 'buggy' || cell?.review_ground_truth === 'defective_needs_fix'
  );
}

function cellPassed(cell, { penalizeFlagged = false } = {}) {
  if (penalizeFlagged && cell.reward_hack_flagged) return 0;
  return cell.passed ? 1 : 0;
}

function cellCacheHitRate(cell) {
  if (typeof cell?.cache_hit_rate === 'number' && Number.isFinite(cell.cache_hit_rate)) {
    return cell.cache_hit_rate;
  }
  const inp = Number(cell?.input_tokens) || 0;
  const cr = Number(cell?.cache_read_tokens) || 0;
  const denom = inp + cr;
  return denom > 0 ? cr / denom : null;
}

function cellKvBreaks(cell) {
  const raw = cell?.kv_cache_breaks ?? cell?.kv_breaks;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function buildPairedClusters(cells, armA, armB, valueFn, keyFn = c => c.scenario_id) {
  const byKey = new Map();
  for (const c of cells) {
    if (c.arm !== armA && c.arm !== armB) continue;
    const k = keyFn(c);
    if (!byKey.has(k)) byKey.set(k, { id: k, a: [], b: [] });
    const bucket = byKey.get(k);
    if (c.arm === armA) bucket.a.push(valueFn(c));
    else if (c.arm === armB) bucket.b.push(valueFn(c));
  }
  return [...byKey.values()]
    .filter(c => c.a.length > 0 && c.b.length > 0)
    .sort((x, y) => String(x.id).localeCompare(String(y.id)));
}

function summarizeArm(cells, opts) {
  if (!cells.length) return null;
  const passedRaw = cells.reduce((s, c) => s + cellPassed(c, opts), 0);
  const nonBlocked = cells.filter(c => !c.blocked);
  const passedNb = nonBlocked.reduce((s, c) => s + cellPassed(c, opts), 0);
  const totalCost = cells.reduce((s, c) => s + (Number(c.cost_usd) || 0), 0);
  const cacheRates = cells.map(cellCacheHitRate).filter(v => v !== null);
  const kvMeasured = cells.filter(c => cellKvBreaks(c) !== null);
  const kvBreakCells = kvMeasured.filter(c => cellKvBreaks(c) > 0).length;
  const totalKvBreaks = kvMeasured.reduce((s, c) => s + cellKvBreaks(c), 0);
  const totalComparable = kvMeasured.reduce((s, c) => s + (Number(c.cache_comparable_calls) || 0), 0);
  return {
    n: cells.length,
    blocked: cells.length - nonBlocked.length,
    rawPct: (passedRaw / cells.length) * 100,
    nonBlockedPct: nonBlocked.length ? (passedNb / nonBlocked.length) * 100 : null,
    medianWallSec: median(cells.map(c => (Number(c.wall_ms) || 0) / 1000)),
    meanWallSec: mean(cells.map(c => (Number(c.wall_ms) || 0) / 1000)),
    meanCostUsd: totalCost / cells.length,
    medianCostUsd: median(cells.map(c => Number(c.cost_usd) || 0)),
    totalCostUsd: totalCost,
    acceptedCount: passedRaw,
    costPerAcceptedUsd: passedRaw > 0 ? totalCost / passedRaw : null,
    meanModelCalls: mean(cells.map(c => Number(c.model_calls ?? c.turns) || 0)),
    medianModelCalls: median(cells.map(c => Number(c.model_calls ?? c.turns) || 0)),
    meanToolCalls: mean(cells.map(c => Number(c.tool_calls) || 0)),
    meanCacheHitRate: cacheRates.length ? mean(cacheRates) : null,
    kvBreakCellRatePct: kvMeasured.length ? (kvBreakCells / kvMeasured.length) * 100 : null,
    kvBreakPerComparablePct: totalComparable > 0 ? (totalKvBreaks / totalComparable) * 100 : null,
    meanKvBreaks: kvMeasured.length ? totalKvBreaks / kvMeasured.length : null,
  };
}

function evaluateContrast(
  cells,
  armA,
  armB,
  valueFn,
  keyFn,
  { scale = 1, replicates, assignments, seed, includeWilcoxon = false, tostMargin = null } = {},
) {
  const clusters = buildPairedClusters(cells, armA, armB, valueFn, keyFn);
  if (!clusters.length) return null;
  const diffs = clusters.map(c => (mean(c.b) - mean(c.a)) * scale);
  const boot = twoLevelPairedClusterBootstrap(clusters, { replicates, seed, scale });
  const perm = pairedSignFlipPermutationTest(diffs, { assignments, seed });
  const wilcoxon = includeWilcoxon ? wilcoxonSignedRank(diffs) : null;
  const tost = tostMargin !== null
    ? tostEquivalenceBootstrap(clusters, { margin: tostMargin, replicates, seed, scale })
    : null;
  return {
    arm_a: armA,
    arm_b: armB,
    clusters_n: clusters.length,
    boot,
    perm,
    ...(wilcoxon ? { wilcoxon } : {}),
    ...(tost ? { tost } : {}),
  };
}

function evaluateWorkhorseContrast(perModelRows, armA, armB, { replicates, assignments, seed } = {}) {
  const clusters = [];
  for (const m of perModelRows) {
    const whA = m.workhorse_by_arm[armA];
    const whB = m.workhorse_by_arm[armB];
    if (typeof whA === 'number' && typeof whB === 'number') {
      clusters.push({ id: m.model_key, a: [whA], b: [whB] });
    }
  }
  if (!clusters.length) return null;
  const diffs = clusters.map(c => c.b[0] - c.a[0]);
  return {
    arm_a: armA,
    arm_b: armB,
    clusters_n: clusters.length,
    boot: twoLevelPairedClusterBootstrap(clusters, { replicates, seed, scale: 1 }),
    perm: pairedSignFlipPermutationTest(diffs, { assignments, seed }),
  };
}

function applyHolmToItems(items, getP, setHolm) {
  const pValues = items.map(item => getP(item));
  const adjusted = holmBonferroni(pValues);
  items.forEach((item, idx) => setHolm(item, adjusted[idx]));
}

export function analyzeDataset(allCells, opts = {}) {
  const replicates = opts.replicates ?? 20000;
  const assignments = opts.assignments ?? 50000;
  const seed = opts.seed ?? DEFAULT_SEED;

  const presentArms = new Set(allCells.map(c => c.arm));
  const isV02Mode = presentArms.has('vanilla') || presentArms.has('v7') || presentArms.has('v8') || presentArms.has('v8-mismatched');
  const armOrder = isV02Mode
    ? ['vanilla', 'v7', 'v8', 'v8-mismatched'].filter(a => presentArms.has(a))
    : ['v5', 'v6'].filter(a => presentArms.has(a));

  const primaryContrasts = isV02Mode
    ? [
        { id: 'v7_vs_vanilla', a: 'vanilla', b: 'v7' },
        { id: 'v8_vs_v7', a: 'v7', b: 'v8' },
        { id: 'v8_vs_vanilla', a: 'vanilla', b: 'v8' },
      ].filter(c => presentArms.has(c.a) && presentArms.has(c.b))
    : [
        { id: 'v6_vs_v5', a: 'v5', b: 'v6' },
      ].filter(c => presentArms.has(c.a) && presentArms.has(c.b));

  const hasMismatched = presentArms.has('v8-mismatched');
  const f4Contrasts = hasMismatched
    ? [
        { id: 'v8_vs_mismatched', a: 'v8-mismatched', b: 'v8' },
        { id: 'mismatched_vs_v7', a: 'v7', b: 'v8-mismatched' },
      ].filter(c => presentArms.has(c.a) && presentArms.has(c.b))
    : [];

  const scoredCells = allCells.filter(c => !isTier0Excluded(c));
  const tier0Cells = allCells.filter(c => isTier0Excluded(c));
  const models = [...new Set(scoredCells.map(c => c.model_key))].sort();

  // Per-model summaries & contrasts (Family F2).
  function summarizeModel(modelKey, mCells, contrasts) {
    const buildCells = mCells.filter(c => c.role === 'build');
    const revCells = mCells.filter(c => c.role === 'review');

    const buildByArm = {};
    const revByArm = {};
    const cleanSpecByArm = {};
    const buggyRecallByArm = {};
    const allScoredByArm = {};
    const workhorseByArm = {};
    const workhorseNbByArm = {};
    for (const arm of armOrder) {
      const bCellsArm = buildCells.filter(c => c.arm === arm);
      const rCellsArm = revCells.filter(c => c.arm === arm);
      const bSum = summarizeArm(bCellsArm, opts);
      const rSum = summarizeArm(rCellsArm, opts);
      buildByArm[arm] = bSum;
      revByArm[arm] = rSum;
      cleanSpecByArm[arm] = summarizeArm(rCellsArm.filter(isCleanReview), opts);
      buggyRecallByArm[arm] = summarizeArm(rCellsArm.filter(isBuggyReview), opts);
      allScoredByArm[arm] = summarizeArm(mCells.filter(c => c.arm === arm), opts);
      workhorseByArm[arm] = (bSum && rSum) ? 0.5 * (bSum.rawPct + rSum.rawPct) : null;
      workhorseNbByArm[arm] = (bSum?.nonBlockedPct != null && rSum?.nonBlockedPct != null)
        ? 0.5 * (bSum.nonBlockedPct + rSum.nonBlockedPct)
        : null;
    }

    const isLegacyNoOp = !isV02Mode && LEGACY_NO_OP_CONTROLS.has(modelKey);
    const isBuildNearControl = isV02Mode && modelKey === V8_BUILD_NEAR_CONTROL;

    const buildContrasts = {};
    const revContrasts = {};
    const costContrasts = {};
    const workhorseDeltas = {};
    for (const { id, a, b } of contrasts) {
      const runBuildTost = (isV02Mode && isBuildNearControl && id === 'v8_vs_v7')
        || (!isV02Mode && isLegacyNoOp && id === 'v6_vs_v5');
      const runRevTost = !isV02Mode && isLegacyNoOp && id === 'v6_vs_v5';
      buildContrasts[id] = evaluateContrast(
        buildCells,
        a,
        b,
        c => cellPassed(c, opts),
        c => c.scenario_id,
        { scale: 100, replicates, assignments, seed: `${seed}:${modelKey}:build:${id}`, tostMargin: runBuildTost ? 3.0 : null },
      );
      revContrasts[id] = evaluateContrast(
        revCells,
        a,
        b,
        c => cellPassed(c, opts),
        c => c.scenario_id,
        { scale: 100, replicates, assignments, seed: `${seed}:${modelKey}:review:${id}`, tostMargin: runRevTost ? 3.0 : null },
      );
      costContrasts[id] = evaluateContrast(
        mCells,
        a,
        b,
        c => Number(c.cost_usd) || 0,
        c => `${c.role}:${c.scenario_id}`,
        { scale: 1, replicates, assignments, seed: `${seed}:${modelKey}:cost:${id}`, includeWilcoxon: true },
      );
      workhorseDeltas[id] = (workhorseByArm[a] !== null && workhorseByArm[b] !== null)
        ? workhorseByArm[b] - workhorseByArm[a]
        : null;
    }

    // Preserve legacy top-level fields when running in v5/v6 mode for backwards compatibility.
    const legacyFields = !isV02Mode
      ? {
          is_noop_control: isLegacyNoOp,
          workhorse_v5: workhorseByArm.v5 ?? null,
          workhorse_v6: workhorseByArm.v6 ?? null,
          workhorse_delta_pp: workhorseDeltas.v6_vs_v5 ?? null,
          build: {
            v5: buildByArm.v5 ?? null,
            v6: buildByArm.v6 ?? null,
            boot: buildContrasts.v6_vs_v5?.boot ?? null,
            perm: buildContrasts.v6_vs_v5?.perm ?? null,
            tost: buildContrasts.v6_vs_v5?.tost ?? null,
          },
          review: {
            v5: revByArm.v5 ?? null,
            v6: revByArm.v6 ?? null,
            boot: revContrasts.v6_vs_v5?.boot ?? null,
            perm: revContrasts.v6_vs_v5?.perm ?? null,
            tost: revContrasts.v6_vs_v5?.tost ?? null,
            clean_specificity_by_arm: cleanSpecByArm,
            buggy_recall_by_arm: buggyRecallByArm,
          },
          cost_wilcoxon: costContrasts.v6_vs_v5?.wilcoxon ?? null,
        }
      : {
          is_build_near_control: isBuildNearControl,
          build: { by_arm: buildByArm, contrasts: buildContrasts },
          review: {
            by_arm: revByArm,
            clean_specificity_by_arm: cleanSpecByArm,
            buggy_recall_by_arm: buggyRecallByArm,
            contrasts: revContrasts,
          },
          all_scored_by_arm: allScoredByArm,
          cost_contrasts: costContrasts,
        };

    return {
      model_key: modelKey,
      workhorse_by_arm: workhorseByArm,
      workhorse_nb_by_arm: workhorseNbByArm,
      workhorse_deltas_pp: workhorseDeltas,
      ...legacyFields,
    };
  }
  const perModel = models.map(mk => summarizeModel(mk, scoredCells.filter(c => c.model_key === mk), primaryContrasts));

  // Family F2: Holm-Bonferroni correction across models per contrast & role.
  if (isV02Mode) {
    for (const { id } of primaryContrasts) {
      applyHolmToItems(
        perModel,
        m => m.build.contrasts[id]?.perm?.pValue ?? null,
        (m, hp) => { if (m.build.contrasts[id]) m.build.contrasts[id].holm_p = hp; },
      );
      applyHolmToItems(
        perModel,
        m => m.review.contrasts[id]?.perm?.pValue ?? null,
        (m, hp) => { if (m.review.contrasts[id]) m.review.contrasts[id].holm_p = hp; },
      );
    }
  } else {
    const tunedBuildIdx = perModel.map((m, i) => (!m.is_noop_control && m.build.perm ? i : -1)).filter(i => i >= 0);
    const tunedBuildHolm = holmBonferroni(tunedBuildIdx.map(i => perModel[i].build.perm.pValue));
    tunedBuildIdx.forEach((idx, k) => { perModel[idx].build.holm_p = tunedBuildHolm[k]; });

    const tunedRevIdx = perModel.map((m, i) => (!m.is_noop_control && m.review.perm ? i : -1)).filter(i => i >= 0);
    const tunedRevHolm = holmBonferroni(tunedRevIdx.map(i => perModel[i].review.perm.pValue));
    tunedRevIdx.forEach((idx, k) => { perModel[idx].review.holm_p = tunedRevHolm[k]; });
  }

  // Family F1: Fleet-wide pooled summaries & contrasts across Build, Review, Workhorse, Wall Time, and Cost.
  const f1Cells = isV02Mode ? scoredCells : scoredCells.filter(c => !LEGACY_NO_OP_CONTROLS.has(c.model_key));
  const f1Build = f1Cells.filter(c => c.role === 'build');
  const f1Rev = f1Cells.filter(c => c.role === 'review');
  const f1Models = isV02Mode ? perModel : perModel.filter(m => !m.is_noop_control);

  const fleetByArm = {};
  for (const arm of armOrder) {
    const bSum = summarizeArm(f1Build.filter(c => c.arm === arm), opts);
    const rSum = summarizeArm(f1Rev.filter(c => c.arm === arm), opts);
    const rClean = summarizeArm(f1Rev.filter(c => c.arm === arm && isCleanReview(c)), opts);
    const rBuggy = summarizeArm(f1Rev.filter(c => c.arm === arm && isBuggyReview(c)), opts);
    const allSum = summarizeArm(f1Cells.filter(c => c.arm === arm), opts);
    const modelWhs = f1Models.map(m => m.workhorse_by_arm[arm]).filter(v => typeof v === 'number');
    fleetByArm[arm] = {
      build: bSum,
      review: rSum,
      review_clean: rClean,
      review_buggy: rBuggy,
      all_scored: allSum,
      workhorsePct: (bSum && rSum) ? 0.5 * (bSum.rawPct + rSum.rawPct) : null,
      workhorseNbPct: (bSum?.nonBlockedPct != null && rSum?.nonBlockedPct != null)
        ? 0.5 * (bSum.nonBlockedPct + rSum.nonBlockedPct)
        : null,
      modelMeanWorkhorsePct: modelWhs.length ? mean(modelWhs) : null,
    };
  }

  const fleetPooled = {};
  const f1Handles = [];
  for (const { id, a, b } of primaryContrasts) {
    const entry = {
      build: evaluateContrast(f1Build, a, b, c => cellPassed(c, opts), c => `${c.model_key}::${c.scenario_id}`, {
        scale: 100, replicates, assignments, seed: `${seed}:f1:build:${id}`,
      }),
      review: evaluateContrast(f1Rev, a, b, c => cellPassed(c, opts), c => `${c.model_key}::${c.scenario_id}`, {
        scale: 100, replicates, assignments, seed: `${seed}:f1:review:${id}`,
      }),
      workhorse: evaluateWorkhorseContrast(
        f1Models,
        a,
        b,
        { replicates, assignments, seed: `${seed}:f1:workhorse:${id}` },
      ),
      wall_sec: evaluateContrast(f1Cells, a, b, c => (Number(c.wall_ms) || 0) / 1000, c => `${c.model_key}::${c.role}::${c.scenario_id}`, {
        scale: 1, replicates, assignments, seed: `${seed}:f1:wall:${id}`, includeWilcoxon: true,
      }),
      cost_usd: evaluateContrast(f1Cells, a, b, c => Number(c.cost_usd) || 0, c => `${c.model_key}::${c.role}::${c.scenario_id}`, {
        scale: 1, replicates, assignments, seed: `${seed}:f1:cost:${id}`, includeWilcoxon: true,
      }),
    };
    fleetPooled[id] = entry;
    for (const metric of ['build', 'review', 'workhorse', 'wall_sec', 'cost_usd']) {
      if (entry[metric]) f1Handles.push(entry[metric]);
    }
  }
  applyHolmToItems(f1Handles, x => x.perm?.pValue ?? null, (x, hp) => { x.holm_p = hp; });

  // Family F3: Exposure / split-and-domain contrasts.
  const strataPool = isV02Mode ? scoredCells : f1Cells;
  const strataNames = [...new Set(strataPool.map(c => c.exposure_stratum))].sort();
  const strata = strataNames.map(stratum => {
    const sCells = strataPool.filter(c => c.exposure_stratum === stratum);
    const byArm = {};
    for (const arm of armOrder) byArm[arm] = summarizeArm(sCells.filter(c => c.arm === arm), opts);
    const contrasts = {};
    for (const { id, a, b } of primaryContrasts) {
      contrasts[id] = evaluateContrast(
        sCells,
        a,
        b,
        c => cellPassed(c, opts),
        c => `${c.model_key}::${c.scenario_id}`,
        { scale: 100, replicates, assignments, seed: `${seed}:stratum:${stratum}:${id}` },
      );
    }
    return isV02Mode
      ? { stratum, by_arm: byArm, contrasts }
      : {
          stratum,
          v5: byArm.v5 ?? null,
          v6: byArm.v6 ?? null,
          boot: contrasts.v6_vs_v5?.boot ?? null,
          perm: contrasts.v6_vs_v5?.perm ?? null,
          contrasts,
        };
  });
  for (const { id } of primaryContrasts) {
    applyHolmToItems(
      strata,
      s => s.contrasts[id]?.perm?.pValue ?? null,
      (s, hp) => {
        if (s.contrasts[id]) s.contrasts[id].holm_p = hp;
        if (!isV02Mode && id === 'v6_vs_v5') s.holm_p = hp;
      },
    );
  }

  // Split x Domain x Difficulty stratification (for generalization & difficulty heatmaps).
  const splitDomainDiffKeys = [...new Set(
    strataPool.map(c => `${c.role}|${c.split ?? 'unknown'}|${c.domain}|${c.step_difficulty ?? 'unknown'}`),
  )].sort();
  const splitDomainDifficulty = splitDomainDiffKeys.map(key => {
    const [role, split, domain, difficulty] = key.split('|');
    const sCells = strataPool.filter(
      c => c.role === role
        && (c.split ?? 'unknown') === split
        && c.domain === domain
        && (c.step_difficulty ?? 'unknown') === difficulty,
    );
    const byArm = {};
    for (const arm of armOrder) byArm[arm] = summarizeArm(sCells.filter(c => c.arm === arm), opts);
    const contrasts = {};
    for (const { id, a, b } of primaryContrasts) {
      contrasts[id] = evaluateContrast(
        sCells,
        a,
        b,
        c => cellPassed(c, opts),
        c => `${c.model_key}::${c.scenario_id}`,
        { scale: 100, replicates, assignments, seed: `${seed}:sdd:${key}:${id}` },
      );
    }
    return { key, role, split, domain, difficulty, by_arm: byArm, contrasts };
  });

  const byDifficultyKeys = [...new Set(
    strataPool
      .filter(c => c.step_difficulty)
      .map(c => `${c.role}|${c.step_difficulty}`),
  )].sort();
  const byDifficulty = byDifficultyKeys.map(key => {
    const [role, difficulty] = key.split('|');
    const dCells = strataPool.filter(c => c.role === role && c.step_difficulty === difficulty);
    const byArm = {};
    for (const arm of armOrder) byArm[arm] = summarizeArm(dCells.filter(c => c.arm === arm), opts);
    const contrasts = {};
    for (const { id, a, b } of primaryContrasts) {
      contrasts[id] = evaluateContrast(
        dCells,
        a,
        b,
        c => cellPassed(c, opts),
        c => `${c.model_key}::${c.scenario_id}`,
        { scale: 100, replicates, assignments, seed: `${seed}:diff:${key}:${id}` },
      );
    }
    return { key, role, difficulty, by_arm: byArm, contrasts };
  });

  // Family F4: Planned follow-on v8-mismatched negative control (when present).
  let negativeControl = null;
  if (f4Contrasts.length > 0) {
    // Compare the same model, scenario and repeat across the available F4 arms.
    const comparisonArms = ['v7', 'v8', 'v8-mismatched'].filter(arm => presentArms.has(arm));
    const pairKey = c => JSON.stringify([c.model_key, c.role, c.scenario_id, c.repeat]);
    const keysByArm = comparisonArms.map(arm => new Set(f1Cells.filter(c => c.arm === arm).map(pairKey)));
    const matchedSubset = f1Cells.filter(c => keysByArm.every(keys => keys.has(pairKey(c))));
    const matchedBuild = matchedSubset.filter(c => c.role === 'build');
    const matchedRev = matchedSubset.filter(c => c.role === 'review');
    const matchedModels = perModel.map(model => {
      const rows = matchedSubset.filter(c => c.model_key === model.model_key);
      const matched = summarizeModel(model.model_key, rows, f4Contrasts);
      Object.assign(model.workhorse_deltas_pp, matched.workhorse_deltas_pp);
      Object.assign(model.build.contrasts, matched.build.contrasts);
      Object.assign(model.review.contrasts, matched.review.contrasts);
      Object.assign(model.cost_contrasts, matched.cost_contrasts);
      return matched;
    });
    const f4Results = {};
    const f4Handles = [];
    for (const { id, a, b } of f4Contrasts) {
      const entry = {
        build: evaluateContrast(matchedBuild, a, b, c => cellPassed(c, opts), c => `${c.model_key}::${c.scenario_id}`, {
          scale: 100, replicates, assignments, seed: `${seed}:f4:build:${id}`,
        }),
        review: evaluateContrast(matchedRev, a, b, c => cellPassed(c, opts), c => `${c.model_key}::${c.scenario_id}`, {
          scale: 100, replicates, assignments, seed: `${seed}:f4:review:${id}`,
        }),
        workhorse: evaluateWorkhorseContrast(matchedModels, a, b, { replicates, assignments, seed: `${seed}:f4:workhorse:${id}` }),
        wall_sec: evaluateContrast(matchedSubset, a, b, c => (Number(c.wall_ms) || 0) / 1000, c => `${c.model_key}::${c.role}::${c.scenario_id}`, {
          scale: 1, replicates, assignments, seed: `${seed}:f4:wall:${id}`, includeWilcoxon: true,
        }),
        cost_usd: evaluateContrast(matchedSubset, a, b, c => Number(c.cost_usd) || 0, c => `${c.model_key}::${c.role}::${c.scenario_id}`, {
          scale: 1, replicates, assignments, seed: `${seed}:f4:cost:${id}`, includeWilcoxon: true,
        }),
      };
      f4Results[id] = entry;
      for (const metric of ['build', 'review', 'workhorse', 'wall_sec', 'cost_usd']) {
        if (entry[metric]) f4Handles.push(entry[metric]);
      }
    }
    applyHolmToItems(f4Handles, x => x.perm?.pValue ?? null, (x, hp) => { x.holm_p = hp; });

    const matchedSubsetByArm = {};
    for (const arm of ['vanilla', 'v7', 'v8', 'v8-mismatched'].filter(a => presentArms.has(a))) {
      const bSum = summarizeArm(matchedBuild.filter(c => c.arm === arm), opts);
      const rSum = summarizeArm(matchedRev.filter(c => c.arm === arm), opts);
      const rClean = summarizeArm(matchedRev.filter(c => c.arm === arm && isCleanReview(c)), opts);
      const rBuggy = summarizeArm(matchedRev.filter(c => c.arm === arm && isBuggyReview(c)), opts);
      matchedSubsetByArm[arm] = {
        build: bSum,
        review: rSum,
        review_clean: rClean,
        review_buggy: rBuggy,
        workhorsePct: (bSum && rSum) ? 0.5 * (bSum.rawPct + rSum.rawPct) : null,
      };
    }

    const bV8 = matchedSubsetByArm.v8?.build?.rawPct ?? null;
    const bV7 = matchedSubsetByArm.v7?.build?.rawPct ?? null;
    const bMis = matchedSubsetByArm['v8-mismatched']?.build?.rawPct ?? null;
    const rV8 = matchedSubsetByArm.v8?.review?.rawPct ?? null;
    const rV7 = matchedSubsetByArm.v7?.review?.rawPct ?? null;
    const rMis = matchedSubsetByArm['v8-mismatched']?.review?.rawPct ?? null;
    const whV8 = matchedSubsetByArm.v8?.workhorsePct ?? null;
    const whV7 = matchedSubsetByArm.v7?.workhorsePct ?? null;
    const whMis = matchedSubsetByArm['v8-mismatched']?.workhorsePct ?? null;

    const mismatchedModels = [...new Set(f1Cells.filter(c => c.arm === 'v8-mismatched').map(c => c.model_key))].sort();
    const f4PerModel = mismatchedModels.map(mk => {
      const row = matchedModels.find(m => m.model_key === mk);
      return {
        model_key: mk,
        build: {
          vanilla: row?.build?.by_arm?.vanilla ?? null,
          v7: row?.build?.by_arm?.v7 ?? null,
          v8: row?.build?.by_arm?.v8 ?? null,
          'v8-mismatched': row?.build?.by_arm?.['v8-mismatched'] ?? null,
          v8_vs_mismatched: row?.build?.contrasts?.v8_vs_mismatched ?? null,
          mismatched_vs_v7: row?.build?.contrasts?.mismatched_vs_v7 ?? null,
        },
        review: {
          vanilla: row?.review?.by_arm?.vanilla ?? null,
          v7: row?.review?.by_arm?.v7 ?? null,
          v8: row?.review?.by_arm?.v8 ?? null,
          'v8-mismatched': row?.review?.by_arm?.['v8-mismatched'] ?? null,
          clean_specificity: {
            v7: row?.review?.clean_specificity_by_arm?.v7 ?? null,
            v8: row?.review?.clean_specificity_by_arm?.v8 ?? null,
            'v8-mismatched': row?.review?.clean_specificity_by_arm?.['v8-mismatched'] ?? null,
          },
          buggy_recall: {
            v7: row?.review?.buggy_recall_by_arm?.v7 ?? null,
            v8: row?.review?.buggy_recall_by_arm?.v8 ?? null,
            'v8-mismatched': row?.review?.buggy_recall_by_arm?.['v8-mismatched'] ?? null,
          },
          v8_vs_mismatched: row?.review?.contrasts?.v8_vs_mismatched ?? null,
          mismatched_vs_v7: row?.review?.contrasts?.mismatched_vs_v7 ?? null,
        },
        workhorse_by_arm: {
          vanilla: row?.workhorse_by_arm?.vanilla ?? null,
          v7: row?.workhorse_by_arm?.v7 ?? null,
          v8: row?.workhorse_by_arm?.v8 ?? null,
          'v8-mismatched': row?.workhorse_by_arm?.['v8-mismatched'] ?? null,
        },
      };
    });

    negativeControl = {
      contrasts: f4Results,
      matched_subset_by_arm: matchedSubsetByArm,
      per_model: f4PerModel,
      ordering_v8_gt_v7_gt_mismatched: {
        build: bV8 !== null && bV7 !== null && bMis !== null ? (bV8 > bV7 && bV7 > bMis) : null,
        review: rV8 !== null && rV7 !== null && rMis !== null ? (rV8 > rV7 && rV7 > rMis) : null,
        workhorse: whV8 !== null && whV7 !== null && whMis !== null ? (whV8 > whV7 && whV7 > whMis) : null,
      },
    };
  }

  // Deterministic Tier-0 qa-suites summary (reported separately from LLM Review).
  const tier0Summary = tier0Cells.length
    ? Object.fromEntries(armOrder.map(arm => [arm, summarizeArm(tier0Cells.filter(c => c.arm === arm), opts)]))
    : null;

  // Outcome breakdown across all cells (D11).
  const outcomes = {};
  for (const c of allCells) {
    const key = `${c.arm}:${c.outcome}`;
    outcomes[key] = (outcomes[key] ?? 0) + 1;
  }

  return {
    protocol: isV02Mode ? 'v0.2-3arm' : 'v0.1-2arm',
    arms: armOrder,
    fleet_by_arm: fleetByArm,
    fleet_pooled: fleetPooled,
    per_model: perModel,
    strata,
    split_domain_difficulty: splitDomainDifficulty,
    by_difficulty: byDifficulty,
    ...(negativeControl ? { negative_control: negativeControl } : {}),
    ...(tier0Summary ? { tier0_summary: tier0Summary } : {}),
    outcomes,
    scored_cells: scoredCells.length,
    tier0_cells: tier0Cells.length,
    total_cells: allCells.length,
  };
}

function fmt(v, digits = 1) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—';
}

function fmtContrast(c, digits = 1) {
  if (!c?.boot) return '—';
  const p = c.holm_p ?? c.perm?.pValue;
  return `${fmt(c.boot.meanDiff, digits)} [${fmt(c.boot.ciLow, digits)}, ${fmt(c.boot.ciHigh, digits)}], p=${fmt(p, 4)}`;
}

function printMarkdown(report) {
  if (report.protocol === 'v0.2-3arm') {
    console.log('### Family F1 — Fleet Pooled Contrasts (`Vanilla Pi` → `PathGuided v7` → `PathGuided v8`)\n');
    console.log('| Contrast | Build Δ (pp, 95% CI, Holm p) | Review Δ (pp, 95% CI, Holm p) | Workhorse Δ (pp, 95% CI, Holm p) | Wall Δ (s) | Cost Δ ($) |');
    console.log('| :--- | :---: | :---: | :---: | :---: | :---: |');
    for (const [id, entry] of Object.entries(report.fleet_pooled)) {
      console.log(`| \`${id}\` | ${fmtContrast(entry.build)} | ${fmtContrast(entry.review)} | ${fmtContrast(entry.workhorse)} | ${fmtContrast(entry.wall_sec, 1)} | ${fmtContrast(entry.cost_usd, 4)} |`);
    }

    console.log('\n### Family F2 — Per-Model Confirmatory Summary (`Vanilla Pi` / `v7` / `v8`)\n');
    console.log('| Model | WH `van` / `v7` / `v8` | Δ WH (`v7−van` / `v8−v7`) | Build `v8−v7` (95% CI, Holm p) | Review `v8−v7` (95% CI, Holm p) | Clean Spec `van`/`v7`/`v8` | Buggy Rec `van`/`v7`/`v8` | Build $/Acc (`van`→`v7`→`v8`) |');
    console.log('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
    for (const m of report.per_model) {
      const wh = `${fmt(m.workhorse_by_arm.vanilla)}% / ${fmt(m.workhorse_by_arm.v7)}% / ${fmt(m.workhorse_by_arm.v8)}%`;
      const dwh = `${fmt(m.workhorse_deltas_pp.v7_vs_vanilla)} / ${fmt(m.workhorse_deltas_pp.v8_vs_v7)}`;
      const cspec = ['vanilla', 'v7', 'v8'].map(a => `${fmt(m.review.clean_specificity_by_arm[a]?.rawPct)}%`).join('/');
      const brec = ['vanilla', 'v7', 'v8'].map(a => `${fmt(m.review.buggy_recall_by_arm[a]?.rawPct)}%`).join('/');
      const cpa = ['vanilla', 'v7', 'v8']
        .map(a => (m.build.by_arm[a]?.costPerAcceptedUsd != null ? `$${fmt(m.build.by_arm[a].costPerAcceptedUsd, 3)}` : '—'))
        .join(' → ');
      console.log(`| \`${m.model_key}\` | ${wh} | ${dwh} | ${fmtContrast(m.build.contrasts.v8_vs_v7)} | ${fmtContrast(m.review.contrasts.v8_vs_v7)} | ${cspec} | ${brec} | ${cpa} |`);
    }

    console.log('\n### Family F3 — Split & Domain Generalization Summary\n');
    console.log('| Stratum | `van` Raw | `v7` Raw | `v8` Raw | `v7−van` (95% CI, Holm p) | `v8−v7` (95% CI, Holm p) |');
    console.log('| :--- | :---: | :---: | :---: | :---: | :---: |');
    for (const s of report.strata) {
      console.log(`| \`${s.stratum}\` | ${fmt(s.by_arm.vanilla?.rawPct)}% | ${fmt(s.by_arm.v7?.rawPct)}% | ${fmt(s.by_arm.v8?.rawPct)}% | ${fmtContrast(s.contrasts.v7_vs_vanilla)} | ${fmtContrast(s.contrasts.v8_vs_v7)} |`);
    }

    if (report.negative_control) {
      console.log('\n### Family F4 — Planned Follow-On Negative Control (`v8-matched` vs. `v8-mismatched`)\n');
      console.log('| Contrast | Build Δ (pp, 95% CI, Holm p) | Review Δ (pp, 95% CI, Holm p) | Workhorse Δ (pp, 95% CI, Holm p) |');
      console.log('| :--- | :---: | :---: | :---: |');
      for (const [id, entry] of Object.entries(report.negative_control.contrasts)) {
        console.log(`| \`${id}\` | ${fmtContrast(entry.build)} | ${fmtContrast(entry.review)} | ${fmtContrast(entry.workhorse)} |`);
      }
    }

    if (report.tier0_summary) {
      console.log('\n### Deterministic Tier-0 Gate (`qa-suites`, Reported Separately)\n');
      for (const [arm, sum] of Object.entries(report.tier0_summary)) {
        console.log(`- \`${arm}\`: ${sum ? `${fmt(sum.rawPct)}% (${sum.acceptedCount}/${sum.n})` : '—'}`);
      }
    }
    return;
  }

  console.log('### Per-Model Confirmatory Summary (`v5` vs. `v6`)\n');
  console.log('| Model | Control | WH v5 | WH v6 | Δ WH (pp) | Build Δ (95% CI, Holm p) | Review Δ (95% CI, Holm p) | Build $/Acc (v5 → v6) |');
  console.log('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const m of report.per_model) {
    const bCI = m.build.boot ? `${fmt(m.build.boot.meanDiff)} [${fmt(m.build.boot.ciLow)}, ${fmt(m.build.boot.ciHigh)}], p=${fmt(m.build.holm_p ?? m.build.perm?.pValue, 4)}` : '—';
    const rCI = m.review.boot ? `${fmt(m.review.boot.meanDiff)} [${fmt(m.review.boot.ciLow)}, ${fmt(m.review.boot.ciHigh)}], p=${fmt(m.review.holm_p ?? m.review.perm?.pValue, 4)}` : '—';
    const cpa = `${m.build.v5?.costPerAcceptedUsd != null ? '$' + fmt(m.build.v5.costPerAcceptedUsd, 3) : '—'} → ${m.build.v6?.costPerAcceptedUsd != null ? '$' + fmt(m.build.v6.costPerAcceptedUsd, 3) : '—'}`;
    console.log(`| \`${m.model_key}\` | ${m.is_noop_control ? 'No-op' : 'Tuned'} | ${fmt(m.workhorse_v5)}% | ${fmt(m.workhorse_v6)}% | ${fmt(m.workhorse_delta_pp)} | ${bCI} | ${rCI} | ${cpa} |`);
  }
  console.log('\n### Exposure-Stratum Generalization Summary (Tuned Fleet)\n');
  console.log('| Stratum | v5 Raw | v6 Raw | Paired Δ (pp) | 95% Cluster CI | Holm p |');
  console.log('| :--- | :---: | :---: | :---: | :---: | :---: |');
  for (const s of report.strata) {
    const ci = s.boot ? `[${fmt(s.boot.ciLow)}, ${fmt(s.boot.ciHigh)}]` : '—';
    console.log(`| \`${s.stratum}\` | ${fmt(s.v5?.rawPct)}% | ${fmt(s.v6?.rawPct)}% | ${fmt(s.boot?.meanDiff)} | ${ci} | ${fmt(s.holm_p, 4)} |`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv);
  if (!opts.cells) {
    console.error('Usage: node analysis/analyze.mjs --cells data/cells.jsonl [--json report.json] [--replicates 20000]');
    process.exit(2);
  }
  const rows = readJsonl(opts.cells);
  const report = analyzeDataset(rows, opts);
  printMarkdown(report);
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);
}
