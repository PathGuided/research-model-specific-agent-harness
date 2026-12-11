// Zero-dependency pre-registered statistical primitives for paired multi-repeat
// coding-agent benchmark evaluation (v0.2: Vanilla Pi / PathGuided v7 / PathGuided v8
// + follow-on v8-mismatched; backwards-compatible with v0.1 v5/v6).
import { createHash } from 'node:crypto';

export const DEFAULT_SEED = 'spec-gym-v7v8-bootstrap-20261211';
export const LEGACY_V01_SEED = 'spec-gym-v5v6-bootstrap-20261209';

export function seedToUint32(seed = DEFAULT_SEED) {
  return createHash('sha256').update(String(seed)).digest().readUInt32BE(0);
}

export function mulberry32(seedUint32) {
  let a = seedUint32 >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mean(values) {
  if (!values.length) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function quantileSorted(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = p * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

/**
 * Two-level paired cluster bootstrap over scenario clusters.
 * Each cluster is `{ id, a: number[], b: number[] }` where `a` is the control
 * arm (v5) repeats and `b` is the treatment arm (v6) repeats for one scenario.
 * Returns paired difference `mean(b) - mean(a)` with percentile CI.
 */
export function twoLevelPairedClusterBootstrap(
  clusters,
  { replicates = 20000, seed = DEFAULT_SEED, alpha = 0.05, scale = 1 } = {},
) {
  const valid = clusters.filter(c => Array.isArray(c?.a) && c.a.length > 0 && Array.isArray(c?.b) && c.b.length > 0);
  const m = valid.length;
  if (m === 0) return null;

  const observedDiffs = valid.map(c => (mean(c.b) - mean(c.a)) * scale);
  const observedMean = mean(observedDiffs);

  const rng = mulberry32(seedToUint32(seed));
  const samples = new Array(replicates);
  for (let r = 0; r < replicates; r += 1) {
    let sumDiff = 0;
    for (let i = 0; i < m; i += 1) {
      const c = valid[Math.floor(rng() * m)];
      let sumA = 0;
      for (let j = 0; j < c.a.length; j += 1) sumA += c.a[Math.floor(rng() * c.a.length)];
      let sumB = 0;
      for (let j = 0; j < c.b.length; j += 1) sumB += c.b[Math.floor(rng() * c.b.length)];
      sumDiff += ((sumB / c.b.length) - (sumA / c.a.length)) * scale;
    }
    samples[r] = sumDiff / m;
  }
  samples.sort((x, y) => x - y);
  const ciLow = quantileSorted(samples, alpha / 2);
  const ciHigh = quantileSorted(samples, 1 - alpha / 2);
  return {
    meanDiff: observedMean,
    ciLow,
    ciHigh,
    halfWidth: (ciHigh - ciLow) / 2,
    clustersN: m,
    replicates,
    alpha,
  };
}

/**
 * Two-sided paired sign-flip permutation test over scenario-level differences.
 * Uses exact enumeration when `n <= 14` (<= 16,384 sign assignments) and
 * deterministic Monte Carlo permutation otherwise.
 */
export function pairedSignFlipPermutationTest(
  diffs,
  { assignments = 50000, seed = DEFAULT_SEED } = {},
) {
  const valid = diffs.filter(d => typeof d === 'number' && Number.isFinite(d));
  const n = valid.length;
  if (n === 0) return null;

  let observedSum = 0;
  for (const d of valid) observedSum += d;
  const absObs = Math.abs(observedSum);
  const eps = 1e-12;

  if (n <= 14) {
    const total = 1 << n;
    let extreme = 0;
    for (let mask = 0; mask < total; mask += 1) {
      let s = 0;
      for (let i = 0; i < n; i += 1) {
        s += ((mask >>> i) & 1) ? valid[i] : -valid[i];
      }
      if (Math.abs(s) >= absObs - eps) extreme += 1;
    }
    return {
      meanDiff: observedSum / n,
      pValue: extreme / total,
      exact: true,
      assignments: total,
      n,
    };
  }

  const rng = mulberry32(seedToUint32(`${seed}:perm:${n}`));
  let extreme = 0;
  for (let r = 0; r < assignments; r += 1) {
    let s = 0;
    for (let i = 0; i < n; i += 1) {
      s += rng() < 0.5 ? valid[i] : -valid[i];
    }
    if (Math.abs(s) >= absObs - eps) extreme += 1;
  }
  return {
    meanDiff: observedSum / n,
    pValue: (extreme + 1) / (assignments + 1),
    exact: false,
    assignments,
    n,
  };
}

function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normalTwoSidedP(z) {
  return Math.max(0, Math.min(1, 1 - erf(Math.abs(z) / Math.SQRT2)));
}

/**
 * Two-sided Wilcoxon signed-rank test (normal approximation with tie correction
 * and continuity correction; zero differences excluded).
 */
export function wilcoxonSignedRank(diffs) {
  const nonZero = diffs.filter(d => typeof d === 'number' && Number.isFinite(d) && d !== 0);
  const n = nonZero.length;
  if (n === 0) return { statistic: 0, wPlus: 0, wMinus: 0, n: 0, pValue: 1 };

  const items = nonZero
    .map(d => ({ abs: Math.abs(d), sign: d > 0 ? 1 : -1 }))
    .sort((a, b) => a.abs - b.abs);

  let wPlus = 0;
  let wMinus = 0;
  let tieCorrection = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && items[j + 1].abs === items[i].abs) j += 1;
    const avgRank = (i + j + 2) / 2;
    const t = j - i + 1;
    if (t > 1) tieCorrection += (t * t * t - t);
    for (let k = i; k <= j; k += 1) {
      if (items[k].sign > 0) wPlus += avgRank;
      else wMinus += avgRank;
    }
    i = j + 1;
  }

  const meanW = (n * (n + 1)) / 4;
  const varW = (n * (n + 1) * (2 * n + 1) - tieCorrection / 2) / 24;
  if (varW <= 0) return { statistic: Math.min(wPlus, wMinus), wPlus, wMinus, n, pValue: 1 };
  const z = (Math.abs(wPlus - meanW) - 0.5) / Math.sqrt(varW);
  return {
    statistic: Math.min(wPlus, wMinus),
    wPlus,
    wMinus,
    n,
    z: z > 0 ? z : 0,
    pValue: z > 0 ? normalTwoSidedP(z) : 1,
  };
}

/**
 * Holm-Bonferroni step-down adjusted p-values (preserves input ordering).
 * Null/undefined p-values are passed through untouched and excluded from `m`.
 */
export function holmBonferroni(pValues) {
  const indexed = pValues
    .map((p, idx) => ({ p, idx }))
    .filter(x => typeof x.p === 'number' && Number.isFinite(x.p));
  const m = indexed.length;
  const adjusted = new Array(pValues.length).fill(null);
  if (m === 0) return adjusted;

  indexed.sort((a, b) => a.p - b.p || a.idx - b.idx);
  let runningMax = 0;
  for (let k = 0; k < m; k += 1) {
    const raw = (m - k) * indexed[k].p;
    runningMax = Math.min(1, Math.max(runningMax, raw));
    adjusted[indexed[k].idx] = runningMax;
  }
  return adjusted;
}

/**
 * TOST equivalence check via (1 - 2*alpha) two-level paired cluster bootstrap CI
 * (e.g., 90% CI for alpha = 0.05). Equivalent iff the interval lies strictly
 * within [-margin, +margin].
 */
export function tostEquivalenceBootstrap(
  clusters,
  { margin = 3.0, replicates = 20000, seed = DEFAULT_SEED, alpha = 0.05, scale = 1 } = {},
) {
  const boot = twoLevelPairedClusterBootstrap(clusters, {
    replicates,
    seed: `${seed}:tost`,
    alpha: alpha * 2,
    scale,
  });
  if (!boot) return null;
  return {
    ...boot,
    margin,
    equivalent: boot.ciLow >= -margin && boot.ciHigh <= margin,
  };
}
