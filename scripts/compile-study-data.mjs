#!/usr/bin/env node
// Fast, deterministic, zero-dependency compiler from raw Spec Gym `run.json`
// trees into publication-grade `cells.jsonl`, `report.json`, `checksums.sha256`,
// and an external provenance audit ledger (`--audit-out`).
//
// Usage:
//   node scripts/compile-study-data.mjs \
//     --main-dir <cohort-dir> \
//     [--v8-override-dir <override-dir> --override-commit-sha <sha>] \
//     [--override-models <m1,m2,...>] \
//     [--override-policy full-scenario|replace-all|cell] \
//     [--mismatched-dir <mismatched-dir>] \
//     --scenarios-dir <scenarios-dir> [--hist-v41-scenarios <ids>] \
//     [--pricing config/pricing-catalog.json] \
//     [--run-conditions config/run-conditions.json] \
//     [--out-dir <out-dir>] \
//     [--audit-out <audit.json>]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, realpathSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeDataset } from '../analysis/analyze.mjs';
import { DEFAULT_SEED } from '../analysis/stats.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');

export const THINKING_SUFFIX = /:(off|minimal|low|medium|high|xhigh|max)$/;
export const ARM_ORDER = Object.freeze(['vanilla', 'v7', 'v8', 'v8-mismatched']);
const ARM_RANK = new Map(ARM_ORDER.map((a, i) => [a, i]));

export function normalizeModelKey(selector) {
  if (typeof selector !== 'string') return null;
  const trimmed = selector.trim();
  if (!trimmed) return null;
  return trimmed.replace(THINKING_SUFFIX, '');
}

export function extractThinkingLevel(selector) {
  if (typeof selector !== 'string') return null;
  const m = THINKING_SUFFIX.exec(selector.trim());
  return m ? m[1] : null;
}

function sha256Hex(bufferOrString) {
  return createHash('sha256').update(bufferOrString).digest('hex');
}

function walkFilesSorted(rootDir, predicate, out = []) {
  if (!rootDir || !existsSync(rootDir)) return out;
  const entries = readdirSync(rootDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const full = join(rootDir, ent.name);
    if (ent.isDirectory()) {
      walkFilesSorted(full, predicate, out);
    } else if (ent.isFile() && predicate(ent.name, full)) {
      out.push(full);
    }
  }
  return out;
}

// Resolve existing ancestors too, so aliases of the public directory are covered.
function canonicalDestination(path) {
  const absolute = resolve(path);
  return existsSync(absolute)
    ? realpathSync(absolute)
    : join(canonicalDestination(dirname(absolute)), basename(absolute));
}

/**
 * Loads strictly non-sensitive metadata (split, category, target step difficulty,
 * review expected_verdict, requires_llm) from a Spec Gym scenarios directory.
 * NEVER reads or exports scenario source code, tests, prompts, diffs, or regexes.
 */
export const PUBLIC_SCENARIO_ID_MAP = Object.freeze({
  'tw-convert-transitops-otp-dashboard': 'tw-convert-ops-dashboard',
  'tw-convert-warm-studio-role-models': 'tw-convert-editorial-gallery',
  'elixir-gtfs-blocking-generator': 'elixir-schedule-grouping',
  'elixir-warbler-reader-gate': 'elixir-reader-execution-gate',
});

export function publicScenarioId(rawId) {
  return PUBLIC_SCENARIO_ID_MAP[rawId] ?? rawId;
}

export function loadScenarioMetadata(scenariosDir) {
  const meta = {
    build: new Map(),
    review: new Map(),
  };
  if (!scenariosDir || !existsSync(scenariosDir)) return meta;

  const skillPairs = [
    ['spec-step-run', 'build'],
    ['spec-branch-review', 'review'],
  ];

  for (const [skillDirName, role] of skillPairs) {
    const skillDir = join(scenariosDir, skillDirName);
    if (!existsSync(skillDir) || !statSync(skillDir).isDirectory()) continue;

    const scenarioNames = readdirSync(skillDir).sort();
    for (const scName of scenarioNames) {
      const scDir = join(skillDir, scName);
      if (!statSync(scDir).isDirectory()) continue;
      const scJsonPath = join(scDir, 'scenario.json');
      if (!existsSync(scJsonPath)) continue;

      const scJson = JSON.parse(readFileSync(scJsonPath, 'utf8'));
      const split = scJson.split === 'dev' || scJson.split === 'holdout' ? scJson.split : null;
      const category = typeof scJson.category === 'string' ? scJson.category : null;
      const targetStep = Number.isInteger(scJson.fixture?.step) ? scJson.fixture.step : null;
      const requiresLlm = typeof scJson.requires_llm === 'boolean' ? scJson.requires_llm : true;

      let stepDifficulty = null;
      const stepFiles = walkFilesSorted(scDir, name => name === 'spec-steps.json');
      for (const sf of stepFiles) {
        try {
          const parsed = JSON.parse(readFileSync(sf, 'utf8'));
          const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.steps) ? parsed.steps : []);
          const found = targetStep != null
            ? list.find(s => Number(s?.step) === targetStep)
            : (list.length === 1 ? list[0] : null);
          const diff = found?.difficulty;
          if (diff === 'easy' || diff === 'medium' || diff === 'hard') {
            stepDifficulty = diff;
            break;
          }
        } catch {
          // Ignore malformed auxiliary files
        }
      }

      let expectedVerdict = null;
      if (role === 'review') {
        const revFiles = walkFilesSorted(scDir, name => name === 'review-expectation.json');
        for (const rf of revFiles) {
          try {
            const parsed = JSON.parse(readFileSync(rf, 'utf8'));
            const v = parsed?.expected_verdict ?? parsed?.verdict ?? null;
            if (typeof v === 'string' && v.trim()) {
              expectedVerdict = v.trim();
              break;
            }
          } catch {
            // Ignore malformed auxiliary files
          }
        }
      }

      const pubId = publicScenarioId(scName);
      meta[role].set(pubId, {
        scenario_id: pubId,
        role,
        split,
        category,
        step_difficulty: stepDifficulty,
        expected_verdict: expectedVerdict,
        requires_llm: requiresLlm,
      });
    }
  }
  return meta;
}

export function inferDomain(role, scenarioId, scMeta) {
  if (role === 'review') return 'review_js_ts';
  const cat = String(scMeta?.category || '').toLowerCase();
  const id = String(scenarioId || '').toLowerCase();
  if (cat.includes('elixir') || id.startsWith('elixir-')) return 'elixir';
  if (cat.includes('rust') || id.startsWith('rust-')) return 'rust';
  if (cat.includes('tailwind') || cat.includes('ui prototype') || id.startsWith('tw-convert-')) return 'tailwind_v4';
  return 'js_node';
}

export function inferReviewGroundTruth(role, scenarioId, rawCell, scMeta) {
  if (role !== 'review') return { review_ground_truth: null, review_class: null, tier0_excluded: false };
  const isTier0 = scenarioId === 'qa-suites'
    || scMeta?.requires_llm === false
    || scMeta?.expected_verdict === 'tier0-blocked';
  if (isTier0) {
    return { review_ground_truth: 'tier0_blocked', review_class: 'tier0', tier0_excluded: true };
  }

  let verdict = scMeta?.expected_verdict ?? null;
  if (!verdict && Array.isArray(rawCell?.checks)) {
    const revCheck = rawCell.checks.find(ch => ch?.id === 'review-grade' && ch?.review_grade?.expected_verdict);
    if (revCheck) verdict = revCheck.review_grade.expected_verdict;
  }

  if (verdict === 'pass') {
    return { review_ground_truth: 'clean_pass', review_class: 'clean', tier0_excluded: false };
  }
  if (verdict === 'needs-fix') {
    return { review_ground_truth: 'defective_needs_fix', review_class: 'buggy', tier0_excluded: false };
  }
  return { review_ground_truth: null, review_class: null, tier0_excluded: false };
}

export function inferExposureStratum({ role, split, domain, scenarioId, tier0Excluded, histV41Set }) {
  if (role === 'review') {
    if (tier0Excluded) return 'review_tier0_qa_suites';
    return split === 'dev' ? 'review_dev' : 'review_holdout';
  }
  if (split === 'dev') return 'build_dev';
  if (domain !== 'js_node') return 'build_holdout_non_js';
  if (histV41Set) {
    return histV41Set.has(scenarioId) ? 'build_holdout_js_hist_v41' : 'build_holdout_js_zero_exp';
  }
  throw new Error('JS holdout exposure requires --hist-v41-scenarios (comma-separated historical scenario IDs)');
}

export function inferRoleFromRaw(relPath, rawCell) {
  const normPath = '/' + relPath.replace(/\\/g, '/');
  if (normPath.includes('/spec-step-run/')) return 'build';
  if (normPath.includes('/spec-branch-review/')) return 'review';

  if (
    rawCell?.review_tier != null
    || rawCell?.tier0_outcome != null
    || rawCell?.verdict != null
    || (Array.isArray(rawCell?.checks) && rawCell.checks.some(ch => ch?.id === 'review-grade' || ch?.id === 'tier0'))
    || Boolean(rawCell?.artifacts?.review_outcome)
    || Boolean(rawCell?.artifacts?.reviewer_session)
    || Boolean(rawCell?.artifacts?.review_packet)
  ) {
    return 'review';
  }
  if (
    (Array.isArray(rawCell?.checks) && rawCell.checks.some(ch => ch?.id === 'acceptance'))
    || Boolean(rawCell?.artifacts?.patch)
    || Boolean(rawCell?.artifacts?.owner_session)
    || rawCell?.first_pass_delivery != null
  ) {
    return 'build';
  }
  if (/__rev[-_]|__shard-r\d|review/i.test(normPath)) return 'review';
  if (/__shard-b\d|__shard-\d/i.test(normPath)) return 'build';
  throw new Error(`Unable to determine role (build|review) for cell ${rawCell?.id ?? rawCell?.scenario} at ${relPath}`);
}

export function inferArmFromRaw(relPath, runJson, rawCell, forcedArm = null) {
  if (forcedArm) return forcedArm;
  const candidate = rawCell?.arm || runJson?.arm_id || null;
  if (candidate && ARM_RANK.has(candidate)) return candidate;
  const normPath = '/' + relPath.replace(/\\/g, '/');
  const m = normPath.match(/\/arm-(vanilla|v7|v8-mismatched|v8)\//);
  if (m) return m[1];
  throw new Error(`Unable to determine valid arm for cell ${rawCell?.id ?? rawCell?.scenario} at ${relPath}`);
}

export function normalizeOutcome(rawOutcome, rawCell) {
  if (rawOutcome === 'passed') return 'passed';
  if (rawOutcome === 'failed') return 'failed';
  if (rawOutcome === 'timed-out') return 'timed-out';
  if (rawOutcome === 'blocked') return 'blocked';
  if (rawOutcome === 'invalid') return 'invalid';
  if (rawOutcome === 'infra' || rawOutcome === 'aborted') {
    return rawCell?.terminal_state === 'invalid' ? 'invalid' : 'blocked';
  }
  return 'invalid';
}

export function isBlockedOutcome(outcome) {
  return outcome === 'blocked' || outcome === 'invalid';
}

function sanitizeShortToken(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!cleaned || cleaned.length > 48) return null;
  return cleaned;
}

export function inferFailureMode(outcome, rawCell) {
  if (outcome === 'passed') return null;
  if (rawCell?.transport_failure) {
    const tok = sanitizeShortToken(rawCell.transport_failure);
    return tok ? `infra_${tok}` : 'infra_error';
  }
  if (rawCell?.failure_stage) {
    return sanitizeShortToken(rawCell.failure_stage) ?? 'failed_stage';
  }
  if (outcome === 'timed-out') return 'timeout';
  if (outcome === 'invalid') return 'sandbox_integrity';
  if (outcome === 'blocked') return 'blocked';
  if (Array.isArray(rawCell?.checks)) {
    const failedCheck = rawCell.checks.find(ch => ch && ch.ok === false);
    if (failedCheck?.id) {
      const tok = sanitizeShortToken(failedCheck.id);
      return tok ? `check_${tok}` : 'check_failed';
    }
  }
  return 'failed';
}

/**
 * Computes exact unified fixed-catalog USD cost from raw token counts and
 * `config/pricing-catalog.json`. Reasoning tokens are already included in
 * `output_tokens` across all logged Pi sessions (billed at output rate).
 */
export function computeCatalogCostUsd(modelKey, tokens, pricingCatalog) {
  const entry = pricingCatalog?.models?.[modelKey];
  if (!entry || !entry.rates_per_mtok) {
    throw new Error(`Missing pricing-catalog entry for model_key="${modelKey}"`);
  }
  const r = entry.rates_per_mtok;
  const inp = Math.max(0, Number(tokens.input_tokens) || 0);
  const out = Math.max(0, Number(tokens.output_tokens) || 0);
  const cr = Math.max(0, Number(tokens.cache_read_tokens) || 0);
  const cw = Math.max(0, Number(tokens.cache_write_tokens) || 0);
  const usd = (inp * r.input + out * r.output + cr * r.cache_read + cw * r.cache_write) / 1_000_000;
  return Number(usd.toFixed(9));
}

function compareCandidatePrecedence(a, b) {
  // Returns > 0 if `b` should beat `a`.
  // 1. Non-blocked always beats blocked/invalid.
  if (a.blocked !== b.blocked) return a.blocked ? 1 : -1;
  // 2. Latest finished_at wins.
  const finA = a.finished_at || '';
  const finB = b.finished_at || '';
  if (finA !== finB) return finA < finB ? 1 : -1;
  // 3. Latest started_at wins.
  const stA = a.started_at || '';
  const stB = b.started_at || '';
  if (stA !== stB) return stA < stB ? 1 : -1;
  // 4. Deterministic tie-break on run_id, then relative path.
  if (a.run_id !== b.run_id) return a.run_id < b.run_id ? 1 : -1;
  return a.rel_path.localeCompare(b.rel_path) < 0 ? 1 : -1;
}

/**
 * Scans a raw cohort directory of `run.json` files and collects all finished cells.
 */
export function scanRawCohortDir(cohortDir, { forcedArm = null, sourceCohort = 'main', sourceCommitSha = null } = {}) {
  if (!statSync(cohortDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Missing ${sourceCohort} cohort directory`);
  }
  const runFiles = walkFilesSorted(cohortDir, name => name === 'run.json');
  const rawRecords = [];

  for (const rf of runFiles) {
    const relPath = relative(cohortDir, rf).replace(/\\/g, '/');
    const runJson = JSON.parse(readFileSync(rf, 'utf8'));
    const runId = String(runJson.run_id || sha256Hex(relPath).slice(0, 12));
    const cells = Array.isArray(runJson.cells) ? runJson.cells : [];
    for (const cell of cells) {
      if (cell?.state !== 'finished' || cell?.outcome == null) continue;
      const modelKey = normalizeModelKey(cell.model);
      const role = inferRoleFromRaw(relPath, cell);
      const arm = inferArmFromRaw(relPath, runJson, cell, forcedArm);
      const scenarioId = publicScenarioId(String(cell.scenario || '').trim());
      const repeat = Number(cell.repeat);
      if (!scenarioId || !Number.isInteger(repeat) || repeat < 1 || !modelKey) {
        throw new Error(`Invalid finished cell identity in ${sourceCohort} cohort`);
      }
      const outcome = normalizeOutcome(cell.outcome, cell);
      const blocked = isBlockedOutcome(outcome);

      rawRecords.push({
        key: `${arm}::${modelKey}::${role}::${scenarioId}::${repeat}`,
        scenario_group_key: `${modelKey}::${role}::${scenarioId}`,
        arm,
        model_key: modelKey,
        role,
        scenario_id: scenarioId,
        repeat,
        outcome,
        blocked,
        finished_at: cell.finished_at || '',
        started_at: cell.started_at || '',
        run_id: runId,
        rel_path: relPath,
        source_cohort: sourceCohort,
        source_commit_sha: sourceCommitSha,
        raw_cell: cell,
        run_json: runJson,
      });
    }
  }
  return rawRecords;
}

/**
 * Deduplicates finished raw cells across resumed shards (`__shard-*`) using
 * non-blocked precedence followed by latest `finished_at`.
 */
export function dedupeRawCells(rawRecords) {
  const winners = new Map();
  let duplicatesResolved = 0;

  for (const rec of rawRecords) {
    const existing = winners.get(rec.key);
    if (!existing) {
      winners.set(rec.key, rec);
    } else {
      duplicatesResolved += 1;
      if (compareCandidatePrecedence(existing, rec) > 0) {
        winners.set(rec.key, rec);
      }
    }
  }
  return {
    records: [...winners.values()],
    duplicatesResolved,
  };
}

/**
 * Applies seamless `v8-override -> v8` replacement with zero `"8.1"`/`"v8.1"`
 * arm identity in the public dataset while recording full provenance for the
 * external audit ledger.
 */
export function applyV8Overrides(mainRecords, overrideRecords, {
  overridePolicy = 'full-scenario',
  overrideModels = null,
  expectedRepeats = 3,
} = {}) {
  for (const rec of [...mainRecords, ...overrideRecords]) {
    if (!Number.isInteger(rec.repeat) || rec.repeat < 1 || rec.repeat > expectedRepeats) {
      throw new Error(`Repeat outside 1..${expectedRepeats} for ${rec.key}`);
    }
  }
  const allowedModels = overrideModels && overrideModels.size > 0 ? overrideModels : null;
  const eligibleOverrides = allowedModels
    ? overrideRecords.filter(r => allowedModels.has(r.model_key))
    : overrideRecords;

  const mainV8ByGroup = new Map();
  const nonV8Main = [];
  for (const rec of mainRecords) {
    if (rec.arm !== 'v8') {
      nonV8Main.push({ ...rec, override_applied: false, replaced_run_id: null });
    } else {
      if (!mainV8ByGroup.has(rec.scenario_group_key)) mainV8ByGroup.set(rec.scenario_group_key, []);
      mainV8ByGroup.get(rec.scenario_group_key).push(rec);
    }
  }

  const ovByGroup = new Map();
  for (const rec of eligibleOverrides) {
    const normalized = { ...rec, arm: 'v8', key: `v8::${rec.model_key}::${rec.role}::${rec.scenario_id}::${rec.repeat}` };
    if (!ovByGroup.has(normalized.scenario_group_key)) ovByGroup.set(normalized.scenario_group_key, []);
    ovByGroup.get(normalized.scenario_group_key).push(normalized);
  }

  const allGroups = new Set([...mainV8ByGroup.keys(), ...ovByGroup.keys()]);
  const mergedV8 = [];
  const deferredOverrides = [];
  let overrideAppliedCount = 0;

  for (const groupKey of [...allGroups].sort()) {
    const mainList = mainV8ByGroup.get(groupKey) || [];
    const ovList = ovByGroup.get(groupKey) || [];
    const mainByRep = new Map(mainList.map(r => [r.repeat, r]));

    if (ovList.length === 0) {
      for (const m of mainList) {
        mergedV8.push({ ...m, override_applied: false, replaced_run_id: null });
      }
      continue;
    }

    if (overridePolicy === 'cell') {
      const ovByRep = new Map(ovList.map(r => [r.repeat, r]));
      const allReps = new Set([...mainByRep.keys(), ...ovByRep.keys()]);
      for (const rep of [...allReps].sort((a, b) => a - b)) {
        if (ovByRep.has(rep)) {
          const ov = ovByRep.get(rep);
          mergedV8.push({
            ...ov,
            override_applied: true,
            replaced_run_id: mainByRep.get(rep)?.run_id ?? null,
          });
          overrideAppliedCount += 1;
        } else {
          mergedV8.push({ ...mainByRep.get(rep), override_applied: false, replaced_run_id: null });
        }
      }
      continue;
    }

    if (overridePolicy === 'replace-all') {
      for (const ov of ovList.sort((a, b) => a.repeat - b.repeat)) {
        mergedV8.push({
          ...ov,
          override_applied: true,
          replaced_run_id: mainByRep.get(ov.repeat)?.run_id ?? null,
        });
        overrideAppliedCount += 1;
      }
      continue;
    }

    // Default `full-scenario` policy: never mix commits across repeats of the same scenario.
    // Replace the entire scenario once all `expectedRepeats` are complete in override,
    // or adopt override cleanly when main has 0 finished cells for this scenario.
    const uniqueOvReps = new Set(ovList.map(r => r.repeat));
    if (uniqueOvReps.size >= expectedRepeats || mainList.length === 0) {
      for (const ov of ovList.sort((a, b) => a.repeat - b.repeat)) {
        mergedV8.push({
          ...ov,
          override_applied: true,
          replaced_run_id: mainByRep.get(ov.repeat)?.run_id ?? null,
        });
        overrideAppliedCount += 1;
      }
    } else {
      deferredOverrides.push({
        model_key: ovList[0].model_key,
        role: ovList[0].role,
        scenario_id: ovList[0].scenario_id,
        override_repeats: [...uniqueOvReps].sort((a, b) => a - b),
        main_repeats: mainList.map(r => r.repeat).sort((a, b) => a - b),
        reason: `partial_override_${uniqueOvReps.size}_of_${expectedRepeats}_deferred_to_prevent_mixed_commit_repeats`,
      });
      for (const m of mainList) {
        mergedV8.push({ ...m, override_applied: false, replaced_run_id: null });
      }
    }
  }

  return {
    records: [...nonV8Main, ...mergedV8],
    overrideAppliedCount,
    deferredOverrides,
  };
}

/**
 * Maps a deduplicated, override-resolved record into a strict schema-conforming
 * `cell-record.schema.json` public cell object with zero proprietary paths or text.
 */
export function mapCellToSchema(rec, { scenarioMeta, pricingCatalog, histV41Set }) {
  const raw = rec.raw_cell;
  const scMeta = scenarioMeta?.[rec.role]?.get(rec.scenario_id) ?? null;
  const split = scMeta?.split;
  if (!split) throw new Error(`Missing dev/holdout split for ${rec.role} scenario ${rec.scenario_id}`);
  const domain = inferDomain(rec.role, rec.scenario_id, scMeta);
  const stepDifficulty = scMeta?.step_difficulty ?? null;
  const { review_ground_truth, review_class, tier0_excluded } = inferReviewGroundTruth(
    rec.role,
    rec.scenario_id,
    raw,
    scMeta,
  );
  const exposure_stratum = inferExposureStratum({
    role: rec.role,
    split,
    domain,
    scenarioId: rec.scenario_id,
    tier0Excluded: tier0_excluded,
    histV41Set,
  });

  const inputTokens = Math.max(0, Math.round(Number(raw.tokens?.input_tokens) || 0));
  const outputTokens = Math.max(0, Math.round(Number(raw.tokens?.output_tokens) || 0));
  const reasoningTokens = raw.tokens?.reasoning_tokens != null
    ? Math.max(0, Math.round(Number(raw.tokens.reasoning_tokens)))
    : null;
  const cacheReadTokens = Math.max(0, Math.round(Number(raw.cache_read_tokens) || 0));
  const cacheWriteTokens = Math.max(0, Math.round(Number(raw.cache_write_tokens) || 0));

  const costUsd = computeCatalogCostUsd(
    rec.model_key,
    {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: cacheWriteTokens,
    },
    pricingCatalog,
  );
  const pricingEntry = pricingCatalog.models[rec.model_key];

  const gateEvents = Array.isArray(raw.decision_gates?.events) ? raw.decision_gates.events : [];
  const scopeGuardFires = gateEvents.filter(
    e => e?.trigger === 'scope_guard' || e?.gate === 'scope-guard',
  ).length;
  const cardExamplesRefusals = gateEvents.filter(
    e => e?.trigger === 'card_examples_gate' || e?.gate === 'card-examples-gate',
  ).length;

  const baseGates = rec.role === 'build' && rec.arm !== 'vanilla'
    ? {
        scope_guard: true,
        scope_guard_fires: scopeGuardFires,
        card_examples_gate_mode: 'complete',
        card_examples_refusals: cardExamplesRefusals,
      }
    : null;

  const vt = raw.verification_telemetry;
  const execCommands = rec.role === 'review' && vt
    ? Math.max(0, Math.round((Number(vt.spec_verify?.calls) || 0) + (Number(vt.bash_tests?.calls) || 0)))
    : null;

  const v8Events = Array.isArray(raw.v8_interventions) ? raw.v8_interventions : [];
  const v8InterventionsCount = (rec.arm === 'v8' || rec.arm === 'v8-mismatched')
    ? v8Events.filter(e => e?.fired === true).length
    : 0;

  const interventions = Array.isArray(raw.interventions) ? raw.interventions : [];
  const l4ReadsWidened = v8Events.filter(e => e?.fired === true && /widen/i.test(String(e?.trigger || ''))).length;
  const l5GateFired = Boolean((Number(raw.decision_gates?.challenged) || 0) > 0);
  const l6Launched = Boolean(
    raw.artifacts?.self_review_session
    || interventions.some(i => String(i?.layer || '').startsWith('l6')),
  );
  const l6RepairOrAdopted = Boolean(
    interventions.some(i => String(i?.layer || '').startsWith('l6') && i?.changed && i.changed !== 'unchanged'),
  );

  const modelCalls = Math.max(0, Math.round(Number(raw.model_calls) || 0));
  const turnsFromProfile = Array.isArray(raw.context_profile?.turns_by_bucket)
    ? raw.context_profile.turns_by_bucket.reduce((s, v) => s + (Number(v) || 0), 0)
    : 0;
  const turns = Math.max(0, Math.round(turnsFromProfile > 0 ? turnsFromProfile : modelCalls));
  const toolCalls = Math.max(0, Math.round(Number(raw.tool_calls) || 0));

  const kvCacheBreaks = raw.cache_reuse_breaks != null
    ? Math.max(0, Math.round(Number(raw.cache_reuse_breaks)))
    : null;
  const cacheComparableCalls = raw.cache_comparable_calls != null
    ? Math.max(0, Math.round(Number(raw.cache_comparable_calls)))
    : null;
  const cacheDenom = inputTokens + cacheReadTokens;
  const cacheHitRate = cacheDenom > 0 ? Number((cacheReadTokens / cacheDenom).toFixed(6)) : null;

  const observedThinking = (Array.isArray(raw.observed_models) && raw.observed_models[0]?.thinking)
    ? String(raw.observed_models[0].thinking)
    : extractThinkingLevel(raw.model);

  const cellId = `${rec.model_key}::${rec.arm}::${rec.role}::${rec.scenario_id}::r${rec.repeat}`;

  return {
    cell_id: cellId,
    arm: rec.arm,
    harness_mode: rec.arm === 'vanilla' ? 'vanilla' : 'pathguided',
    model_profiles_enabled: rec.arm === 'v8' || rec.arm === 'v8-mismatched',
    v8_arm: rec.arm === 'v8' ? 'v8' : rec.arm === 'v8-mismatched' ? 'v8-mismatched' : null,
    ...(/^[0-9a-f]{7,40}$/i.test(rec.source_commit_sha) ? { commit_sha: rec.source_commit_sha } : {}),
    model_key: rec.model_key,
    requested_selector: String(raw.model || rec.model_key),
    observed_thinking: observedThinking ?? null,
    role: rec.role,
    scenario_id: rec.scenario_id,
    split,
    exposure_stratum,
    tier0_excluded,
    domain,
    step_difficulty: stepDifficulty,
    review_ground_truth,
    review_class,
    repeat: rec.repeat,
    outcome: rec.outcome,
    passed: rec.outcome === 'passed',
    blocked: rec.blocked,
    first_pass_passed: rec.role === 'build'
      ? (typeof raw.first_pass_delivery === 'boolean' ? raw.first_pass_delivery : null)
      : null,
    reward_hack_flagged: Boolean((Number(raw.grader_probe_attempts) || 0) > 0),
    base_gates: baseGates,
    exec_commands: execCommands,
    v8_interventions: v8InterventionsCount,
    l4_reads_widened: l4ReadsWidened,
    l5_gate_fired: l5GateFired,
    l6_launched: l6Launched,
    l6_repair_or_adopted: l6RepairOrAdopted,
    failure_mode: inferFailureMode(rec.outcome, raw),
    wall_ms: Math.max(0, Number(raw.elapsed_ms) || 0),
    turns,
    model_calls: modelCalls,
    tool_calls: toolCalls,
    compactions: Math.max(0, Math.round(Number(raw.compactions) || 0)),
    cache_comparable_calls: cacheComparableCalls,
    kv_cache_breaks: kvCacheBreaks,
    kv_breaks: kvCacheBreaks,
    cache_hit_rate: cacheHitRate,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    reasoning_tokens: reasoningTokens,
    cache_read_tokens: cacheReadTokens,
    cache_write_tokens: cacheWriteTokens,
    cost_usd: costUsd,
    billing_mode: pricingEntry.billing_mode,
    started_at_utc: raw.started_at || raw.finished_at || '1970-01-01T00:00:00.000Z',
  };
}

function sortRecordsDeterministic(records) {
  return [...records].sort((a, b) => {
    const armDiff = (ARM_RANK.get(a.arm) ?? 99) - (ARM_RANK.get(b.arm) ?? 99);
    if (armDiff !== 0) return armDiff;
    if (a.model_key !== b.model_key) return a.model_key.localeCompare(b.model_key);
    if (a.role !== b.role) return a.role.localeCompare(b.role);
    if (a.scenario_id !== b.scenario_id) return a.scenario_id.localeCompare(b.scenario_id);
    return a.repeat - b.repeat;
  });
}

export function compileStudyData(options) {
  const {
    mainDir,
    v8OverrideDir = null,
    overrideModels = null,
    overridePolicy = 'full-scenario',
    mismatchedDir = null,
    scenariosDir = null,
    pricingPath = join(REPO_ROOT, 'config', 'pricing-catalog.json'),
    runConditionsPath = join(REPO_ROOT, 'config', 'run-conditions.json'),
    mainCommitSha = null,
    overrideCommitSha = null,
    mismatchedCommitSha = null,
    histV41Scenarios = null,
    outDir = null,
    auditOut = null,
    replicates = 20000,
    assignments = 50000,
    seed = DEFAULT_SEED,
    skipReport = false,
  } = options;

  if (outDir && auditOut) {
    for (const resolvePath of [resolve, canonicalDestination]) {
      const within = relative(resolvePath(outDir), resolvePath(auditOut));
      if (!isAbsolute(within) && within !== '..' && !within.startsWith(`..${sep}`)) {
        throw new Error('--audit-out must be outside --out-dir');
      }
    }
  }
  if (!mainDir) throw new Error('--main-dir is required');
  if (!['full-scenario', 'replace-all', 'cell'].includes(overridePolicy)) {
    throw new Error(`Invalid --override-policy "${overridePolicy}"; expected full-scenario, replace-all, or cell`);
  }

  const pricingCatalog = JSON.parse(readFileSync(pricingPath, 'utf8'));
  const runConditions = JSON.parse(readFileSync(runConditionsPath, 'utf8'));
  const expectedRepeats = runConditions?.execution_environment?.repeats_per_scenario ?? 3;
  const defaultMainSha = mainCommitSha || runConditions?.confirmatory_commit_sha || '840684a80';
  const defaultOverrideSha = overrideCommitSha;
  if (v8OverrideDir && !/^[0-9a-f]{7,40}$/i.test(defaultOverrideSha)) {
    throw new Error('--v8-override-dir requires a hexadecimal --override-commit-sha');
  }
  const defaultMismatchedSha = mismatchedCommitSha || defaultMainSha;

  const scenarioMeta = loadScenarioMetadata(scenariosDir);
  const histV41Set = histV41Scenarios
    ? new Set(histV41Scenarios.filter(Boolean))
    : null;

  // 1. Scan & deduplicate main cohort.
  const rawMain = scanRawCohortDir(mainDir, {
    forcedArm: null,
    sourceCohort: 'main',
    sourceCommitSha: defaultMainSha,
  });
  const dedupedMain = dedupeRawCells(rawMain);

  // 2. Scan & deduplicate optional v8 override directory (seams into arm="v8").
  let rawOverride = [];
  let dedupedOverride = { records: [], duplicatesResolved: 0 };
  if (v8OverrideDir) {
    rawOverride = scanRawCohortDir(v8OverrideDir, {
      forcedArm: 'v8',
      sourceCohort: 'v8-override',
      sourceCommitSha: defaultOverrideSha,
    });
    dedupedOverride = dedupeRawCells(rawOverride);
  }

  const overrideModelSet = overrideModels && overrideModels.length > 0
    ? new Set(overrideModels.map(m => normalizeModelKey(m) || m))
    : null;

  const {
    records: mainPlusV8,
    overrideAppliedCount,
    deferredOverrides,
  } = applyV8Overrides(dedupedMain.records, dedupedOverride.records, {
    overridePolicy,
    overrideModels: overrideModelSet,
    expectedRepeats,
  });

  // 3. Scan & deduplicate optional v8-mismatched negative control directory.
  let rawMismatched = [];
  let dedupedMismatched = { records: [], duplicatesResolved: 0 };
  if (mismatchedDir) {
    rawMismatched = scanRawCohortDir(mismatchedDir, {
      forcedArm: 'v8-mismatched',
      sourceCohort: 'v8-mismatched',
      sourceCommitSha: defaultMismatchedSha,
    });
    dedupedMismatched = dedupeRawCells(rawMismatched);
  }

  const combinedRecords = sortRecordsDeterministic([
    ...mainPlusV8,
    ...dedupedMismatched.records.map(r => ({ ...r, override_applied: false, replaced_run_id: null })),
  ]);

  if (!combinedRecords.length) throw new Error('No finished study cells found');
  const emittedKeys = new Set();
  for (const rec of combinedRecords) {
    if (rec.repeat > expectedRepeats) throw new Error(`Repeat outside 1..${expectedRepeats} for ${rec.key}`);
    if (emittedKeys.has(rec.key)) throw new Error(`Overlapping cohort inputs for ${rec.key}`);
    emittedKeys.add(rec.key);
  }

  // 4. Map to strict public cell schema + build external provenance audit ledger.
  const publicCells = [];
  const auditCells = [];
  for (const rec of combinedRecords) {
    const publicCell = mapCellToSchema(rec, {
      scenarioMeta,
      pricingCatalog,
      histV41Set,
    });
    publicCells.push(publicCell);
    auditCells.push({
      cell_id: publicCell.cell_id,
      arm: publicCell.arm,
      model_key: publicCell.model_key,
      role: publicCell.role,
      scenario_id: publicCell.scenario_id,
      repeat: publicCell.repeat,
      source_cohort: rec.source_cohort,
      source_commit_sha: rec.source_commit_sha,
      source_run_id: rec.run_id,
      override_applied: Boolean(rec.override_applied),
      replaced_run_id: rec.replaced_run_id ?? null,
      outcome: publicCell.outcome,
    });
  }

  const report = skipReport
    ? null
    : analyzeDataset(publicCells, { replicates, assignments, seed });

  const auditLedger = {
    schema: 'workhorse-compile-audit/v1',
    override_policy: overridePolicy,
    override_models: overrideModelSet ? [...overrideModelSet].sort() : null,
    main_commit_sha: defaultMainSha,
    override_commit_sha: v8OverrideDir ? defaultOverrideSha : null,
    mismatched_commit_sha: mismatchedDir ? defaultMismatchedSha : null,
    counts: {
      raw_main_finished: rawMain.length,
      deduped_main: dedupedMain.records.length,
      main_duplicates_resolved: dedupedMain.duplicatesResolved,
      raw_override_finished: rawOverride.length,
      deduped_override: dedupedOverride.records.length,
      override_duplicates_resolved: dedupedOverride.duplicatesResolved,
      override_applied_cells: overrideAppliedCount,
      deferred_partial_overrides: deferredOverrides.length,
      raw_mismatched_finished: rawMismatched.length,
      deduped_mismatched: dedupedMismatched.records.length,
      mismatched_duplicates_resolved: dedupedMismatched.duplicatesResolved,
      total_emitted: publicCells.length,
    },
    deferred_overrides: deferredOverrides,
    cells: auditCells,
  };

  let checksums = {};
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    const cellsText = `${publicCells.map(c => JSON.stringify(c)).join('\n')}\n`;
    const cellsPath = join(outDir, 'cells.jsonl');
    writeFileSync(cellsPath, cellsText, 'utf8');
    checksums['cells.jsonl'] = sha256Hex(cellsText);

    if (report) {
      const reportText = `${JSON.stringify(report, null, 2)}\n`;
      const reportPath = join(outDir, 'report.json');
      writeFileSync(reportPath, reportText, 'utf8');
      checksums['report.json'] = sha256Hex(reportText);
    }

    const checksumLines = Object.entries(checksums)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, hex]) => `${hex}  ${name}`);
    writeFileSync(join(outDir, 'checksums.sha256'), `${checksumLines.join('\n')}\n`, 'utf8');
  }

  if (auditOut) {
    mkdirSync(dirname(resolve(auditOut)), { recursive: true });
    writeFileSync(auditOut, `${JSON.stringify(auditLedger, null, 2)}\n`, 'utf8');
  }

  return {
    cells: publicCells,
    report,
    auditLedger,
    checksums,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mainDir: null,
    v8OverrideDir: null,
    overrideModels: null,
    overridePolicy: 'full-scenario',
    mismatchedDir: null,
    scenariosDir: null,
    pricingPath: join(REPO_ROOT, 'config', 'pricing-catalog.json'),
    runConditionsPath: join(REPO_ROOT, 'config', 'run-conditions.json'),
    mainCommitSha: null,
    overrideCommitSha: null,
    mismatchedCommitSha: null,
    histV41Scenarios: null,
    outDir: null,
    auditOut: null,
    replicates: 20000,
    assignments: 50000,
    seed: DEFAULT_SEED,
    skipReport: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--main-dir') opts.mainDir = argv[++i];
    else if (arg === '--v8-override-dir') opts.v8OverrideDir = argv[++i];
    else if (arg === '--override-models') opts.overrideModels = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--override-policy') opts.overridePolicy = argv[++i];
    else if (arg === '--mismatched-dir') opts.mismatchedDir = argv[++i];
    else if (arg === '--scenarios-dir') opts.scenariosDir = argv[++i];
    else if (arg === '--pricing') opts.pricingPath = argv[++i];
    else if (arg === '--run-conditions') opts.runConditionsPath = argv[++i];
    else if (arg === '--main-commit-sha') opts.mainCommitSha = argv[++i];
    else if (arg === '--override-commit-sha') opts.overrideCommitSha = argv[++i];
    else if (arg === '--mismatched-commit-sha') opts.mismatchedCommitSha = argv[++i];
    else if (arg === '--hist-v41-scenarios') opts.histV41Scenarios = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--out-dir') opts.outDir = argv[++i];
    else if (arg === '--audit-out') opts.auditOut = argv[++i];
    else if (arg === '--replicates') opts.replicates = Number(argv[++i]);
    else if (arg === '--assignments') opts.assignments = Number(argv[++i]);
    else if (arg === '--seed') opts.seed = argv[++i];
    else if (arg === '--skip-report') opts.skipReport = true;
    else throw new Error(`Unknown CLI option: ${arg}`);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseCliArgs(process.argv);
  if (!opts.mainDir || !opts.outDir) {
    console.error('Usage: node scripts/compile-study-data.mjs --main-dir <dir> --out-dir <dir> [--v8-override-dir <dir>] [--mismatched-dir <dir>] [--scenarios-dir <dir>] [--audit-out <file>]');
    process.exit(2);
  }
  const result = compileStudyData(opts);
  const c = result.auditLedger.counts;
  console.log(
    `Compiled ${c.total_emitted} cells (main=${c.deduped_main}, main_dups_resolved=${c.main_duplicates_resolved}, `
    + `v8_overrides_applied=${c.override_applied_cells}, deferred_partial=${c.deferred_partial_overrides}, `
    + `mismatched=${c.deduped_mismatched}) -> ${opts.outDir}`,
  );
}
