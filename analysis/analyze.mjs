#!/usr/bin/env node
// Deterministic confirmatory analysis script for Spec Gym v5 (Uniform) vs.
// v6 (Layered Adaptive) cell records (`data/cells.jsonl`).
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

const NO_OP_CONTROLS = new Set([
  'isoquant/glm-5.3-flash',
  'openrouter-meta/meta/muse-ember-1.1:free',
]);

function parseArgs(argv) {
  const opts = { cells: null, json: null, replicates: 20000, assignments: 50000, seed: DEFAULT_SEED, penalizeFlagged: false };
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

function cellPassed(cell, { penalizeFlagged = false } = {}) {
  if (penalizeFlagged && cell.reward_hack_flagged) return 0;
  return cell.passed ? 1 : 0;
}

function buildPairedClusters(cells, valueFn, keyFn = c => c.scenario_id) {
  const byKey = new Map();
  for (const c of cells) {
    const k = keyFn(c);
    if (!byKey.has(k)) byKey.set(k, { id: k, a: [], b: [] });
    const bucket = byKey.get(k);
    if (c.arm === 'v5') bucket.a.push(valueFn(c));
    else if (c.arm === 'v6') bucket.b.push(valueFn(c));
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
  return {
    n: cells.length,
    blocked: cells.length - nonBlocked.length,
    rawPct: (passedRaw / cells.length) * 100,
    nonBlockedPct: nonBlocked.length ? (passedNb / nonBlocked.length) * 100 : null,
    medianWallSec: median(cells.map(c => (Number(c.wall_ms) || 0) / 1000)),
    meanCostUsd: totalCost / cells.length,
    medianCostUsd: median(cells.map(c => Number(c.cost_usd) || 0)),
    totalCostUsd: totalCost,
    acceptedCount: passedRaw,
    costPerAcceptedUsd: passedRaw > 0 ? totalCost / passedRaw : null,
  };
}

export function analyzeDataset(allCells, opts = {}) {
  const replicates = opts.replicates ?? 20000;
  const assignments = opts.assignments ?? 50000;
  const seed = opts.seed ?? DEFAULT_SEED;
  const models = [...new Set(allCells.map(c => c.model_key))].sort();

  const perModel = models.map(modelKey => {
    const mCells = allCells.filter(c => c.model_key === modelKey);
    const buildV5 = mCells.filter(c => c.role === 'build' && c.arm === 'v5');
    const buildV6 = mCells.filter(c => c.role === 'build' && c.arm === 'v6');
    const revV5 = mCells.filter(c => c.role === 'review' && c.arm === 'v5');
    const revV6 = mCells.filter(c => c.role === 'review' && c.arm === 'v6');

    const bSum5 = summarizeArm(buildV5, opts);
    const bSum6 = summarizeArm(buildV6, opts);
    const rSum5 = summarizeArm(revV5, opts);
    const rSum6 = summarizeArm(revV6, opts);

    const buildClusters = buildPairedClusters(mCells.filter(c => c.role === 'build'), c => cellPassed(c, opts));
    const revClusters = buildPairedClusters(mCells.filter(c => c.role === 'review'), c => cellPassed(c, opts));
    const allCostClusters = buildPairedClusters(mCells, c => Number(c.cost_usd) || 0, c => `${c.role}:${c.scenario_id}`);

    const buildBoot = twoLevelPairedClusterBootstrap(buildClusters, { replicates, seed: `${seed}:${modelKey}:build`, scale: 100 });
    const buildPerm = pairedSignFlipPermutationTest(buildClusters.map(c => (mean(c.b) - mean(c.a)) * 100), { assignments, seed: `${seed}:${modelKey}:build` });
    const revBoot = twoLevelPairedClusterBootstrap(revClusters, { replicates, seed: `${seed}:${modelKey}:review`, scale: 100 });
    const revPerm = pairedSignFlipPermutationTest(revClusters.map(c => (mean(c.b) - mean(c.a)) * 100), { assignments, seed: `${seed}:${modelKey}:review` });
    const costWilcoxon = wilcoxonSignedRank(allCostClusters.map(c => mean(c.b) - mean(c.a)));

    const isControl = NO_OP_CONTROLS.has(modelKey);
    const workhorseV5 = (bSum5 && rSum5) ? 0.5 * (bSum5.rawPct + rSum5.rawPct) : null;
    const workhorseV6 = (bSum6 && rSum6) ? 0.5 * (bSum6.rawPct + rSum6.rawPct) : null;

    return {
      model_key: modelKey,
      is_noop_control: isControl,
      workhorse_v5: workhorseV5,
      workhorse_v6: workhorseV6,
      workhorse_delta_pp: (workhorseV5 !== null && workhorseV6 !== null) ? workhorseV6 - workhorseV5 : null,
      build: { v5: bSum5, v6: bSum6, boot: buildBoot, perm: buildPerm, tost: isControl ? tostEquivalenceBootstrap(buildClusters, { margin: 3.0, replicates, seed: `${seed}:${modelKey}:b`, scale: 100 }) : null },
      review: { v5: rSum5, v6: rSum6, boot: revBoot, perm: revPerm, tost: isControl ? tostEquivalenceBootstrap(revClusters, { margin: 3.0, replicates, seed: `${seed}:${modelKey}:r`, scale: 100 }) : null },
      cost_wilcoxon: costWilcoxon,
    };
  });

  // Family F2: Holm-Bonferroni across non-null tuned models (Build & Review separately).
  const tunedBuildIdx = perModel.map((m, i) => (!m.is_noop_control && m.build.perm ? i : -1)).filter(i => i >= 0);
  const tunedBuildHolm = holmBonferroni(tunedBuildIdx.map(i => perModel[i].build.perm.pValue));
  tunedBuildIdx.forEach((idx, k) => { perModel[idx].build.holm_p = tunedBuildHolm[k]; });

  const tunedRevIdx = perModel.map((m, i) => (!m.is_noop_control && m.review.perm ? i : -1)).filter(i => i >= 0);
  const tunedRevHolm = holmBonferroni(tunedRevIdx.map(i => perModel[i].review.perm.pValue));
  tunedRevIdx.forEach((idx, k) => { perModel[idx].review.holm_p = tunedRevHolm[k]; });

  // Family F3: Exposure-stratum pooled paired contrasts across tuned models.
  const tunedCells = allCells.filter(c => !NO_OP_CONTROLS.has(c.model_key));
  const strataNames = [...new Set(tunedCells.map(c => c.exposure_stratum))].sort();
  const strata = strataNames.map(stratum => {
    const sCells = tunedCells.filter(c => c.exposure_stratum === stratum);
    const clusters = buildPairedClusters(sCells, c => cellPassed(c, opts), c => `${c.model_key}::${c.scenario_id}`);
    const boot = twoLevelPairedClusterBootstrap(clusters, { replicates, seed: `${seed}:stratum:${stratum}`, scale: 100 });
    const perm = pairedSignFlipPermutationTest(clusters.map(c => (mean(c.b) - mean(c.a)) * 100), { assignments, seed: `${seed}:stratum:${stratum}` });
    return {
      stratum,
      v5: summarizeArm(sCells.filter(c => c.arm === 'v5'), opts),
      v6: summarizeArm(sCells.filter(c => c.arm === 'v6'), opts),
      boot,
      perm,
    };
  });
  const strataHolm = holmBonferroni(strata.map(s => s.perm?.pValue ?? null));
  strata.forEach((s, i) => { s.holm_p = strataHolm[i]; });

  // Outcome breakdown table (D11).
  const outcomes = {};
  for (const c of allCells) {
    const key = `${c.arm}:${c.outcome}`;
    outcomes[key] = (outcomes[key] ?? 0) + 1;
  }

  return { per_model: perModel, strata, outcomes, total_cells: allCells.length };
}

function fmt(v, digits = 1) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—';
}

function printMarkdown(report) {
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
