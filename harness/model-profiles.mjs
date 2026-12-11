// Standalone zero-dependency reference implementation of the exact-version-keyed
// model-profile harness evaluated in:
//   "Neither Cage Nor Bare Shell: Universal vs. Model-Specific Agent Harnesses
//    for Workhorse Software Engineering" (PathGuided Research, Dec 2026)
//   Protocol Amendment v0.2-preregistration (pinned to commit 840684a80).
//
// Scientific & operational switch:
//   SPEC_RUNTIME_MODEL_PROFILES=0 (or unset) -> Uniform v7 baseline (all model-specific layers off;
//                                               baseBuildCompletionGatesFor stays active).
//   SPEC_RUNTIME_MODEL_PROFILES=1            -> Model-specific v8 harness (strictly opt-in; any
//                                               other non-empty/malformed value throws).
//
// Optional per-layer filter (when SPEC_RUNTIME_MODEL_PROFILES=1):
//   SPEC_RUNTIME_MODEL_PROFILE_LAYERS        -> Comma-separated layer IDs or exclusions:
//                                               l1, l2, l4, l5, l6a, l6b, l6 (=l6a,l6b), all, none,
//                                               or exclusions like `all,-l6` / `-l5`.
//
// Every entry is keyed by exact normalized `provider/model` (no globs, no family wildcards)
// and frozen so runtime callers cannot mutate policy at runtime.
//
// Active layers controlled by this registry:
//   Runtime layers:
//     L1. Per-model, per-role thinking level ceiling (`buildThinking`, `reviewThinking`)
//     L2. Per-model `boundedReasoning` opt-out (`suppressBoundedReasoningBuild`)
//     L4. Context & read ergonomics (`widenSmallReads`, `readWidenerOptions`,
//         `prehydrateContext`, `prehydrateOptions`, `skipContextOptimizer`,
//         `compactPrehydrate`, `seededBatchedTurn1`, `turn1Inventory`)
//     L5. Decision-boundary challenges, Track D tool-result habit guards, and Review matrix
//         (`v8BuildMechanismsFor`, `v8ReviewMechanismsFor`, `reviewDecisionChallengeFor`,
//          `buildDecisionChallengeFor`, `isReviewExecutionCommand`, `hasRunnableReviewFinding`)
//   Legacy benchmark structural layers (inactive in default v8):
//     L6a. Fresh-context adversarial second-opinion review on verdict: pass (`secondOpinionOnPass`)
//     L6b. Fresh-context post-build self-review & self-repair loop (`buildSelfReview`)
//   (L3 up-front Turn-1 behavioral prompt shims were empirically retired and removed.)

import { existsSync, readFileSync, statSync } from 'node:fs';

export const THINKING_SUFFIX = /:(off|minimal|low|medium|high|xhigh|max)$/;

export const BOUNDED_REASONING_PROMPT = [
  'CONCISE REASONING:',
  '- Keep internal reasoning notes brief and concrete (short checklist or symbol/file:line notes; no prose recaps).',
  '- Skip restating the prompt, re-summarizing files already read, or verbose narration.',
  '- Focus reasoning only on key invariants, edge cases, exact edits, and gate verification; preserve full correctness.',
].join('\n');

export const SECOND_OPINION_REVIEW_PROMPT =
  'ADVERSARIAL SECOND-OPINION REVIEW: Independently audit this diff against the governing spec/subspec assuming there may be a subtle contract, state-transition, missing-branch, or edge-case defect. Read the actual implementation and callers (not just test titles). Return verdict needs-fix ONLY if you verify a concrete defect in the diff; otherwise return verdict pass.';

export const MODEL_PROFILE_LAYERS = Object.freeze(['l1', 'l2', 'l4', 'l5', 'l6a', 'l6b']);
export const RUNTIME_PROFILE_LAYERS = Object.freeze(['l1', 'l2', 'l4', 'l5']);
export const GYM_ONLY_PROFILE_LAYERS = Object.freeze(['l6a', 'l6b']);

const LAYER_ORDER = new Map(MODEL_PROFILE_LAYERS.map((layer, index) => [layer, index]));
const THINKING_ORDER = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const THINKING_RANK = new Map(THINKING_ORDER.map((level, index) => [level, index]));

export const REVIEW_MED_NEEDS_FIX_CHALLENGE =
  'SECOND-PASS CALIBRATION (required once before MED-only needs-fix): Re-check each actionable finding against the actual diff and spec. Keep verdict needs-fix ONLY if you can point to a concrete broken runtime path, drifted contract or API shape, or missing/broken test code in the diff itself. In a static review where Tier-0 skipped test execution or no prior run receipt was supplied, an absent execution receipt belongs in limitations under verdict pass—NOT as an actionable finding (and do not stop at a missing receipt without inspecting the diff for real code defects). Downgrade defensive hardening, style preferences, hypotheticals, missing execution receipts, or extra edge-case test requests on already-covered behavior to actionable: false under verdict pass, then resubmit spec_stage_complete.';

export const BUILD_COMPLETE_AUDIT =
  'PRE-COMPLETE AUDIT (required once before finishing): Re-read the step spec line-by-line and check every must, never, boundary, status-word, and error-recovery clause against your actual diff and tests. Verify a concrete passing test exercises each negative and edge path; fix and commit any gap, re-run the planned gates, then call spec_complete again.';

export const DEEPSEEK_BATCHING_CARD =
  'SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 14s per run on serial one-by-one lookups (15.9x reference) and split consecutive edits across turns. You cannot remove the habit, but you can notice it: before each turn, list every file you still need and request all of them in parallel, and combine consecutive edits to the same file into a single edit call.';

export const EMBER_10_BATCHING_CARD =
  'SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 12s per run on serial one-by-one lookups (10.9x reference) and split consecutive edits across turns (51% of runs). Before each turn, list every file or search you still need and issue them together in parallel, and combine consecutive edits to the same file into one edit call.';

export const EMBER_11_BATCHING_CARD =
  'SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 25s per run on serial lookups (10.4x reference) and unbatched consecutive edits (4.2 turns/run, 5.7x reference). Before each turn, request all needed file reads/searches in parallel, and group consecutive edits to the same file into a single multi-hunk edit call instead of one edit per turn.';

export const HY4_BATCHING_CARD =
  'SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 39s per run on serial one-by-one lookups (83% of runs, 14.9x reference) and unbatched consecutive edits (68% of runs, 2.7x reference). Before each turn, list every file or search you still need and issue all of them in parallel, and combine consecutive edits to the same file into one edit call.';

export const WORKHORSE_BATCHING_CARD =
  'SELF-KNOWLEDGE (measured across recent runs): serial one-by-one reads and consecutive single-hunk edits waste 12–39s per run. Before each turn, request all needed reads/searches in parallel and combine consecutive edits to the same file into one edit call.';

export const BATCHING_CARDS_BY_MODEL = Object.freeze({
  'isoquant/deepseek-v4.1-flash-1017-fast': DEEPSEEK_BATCHING_CARD,
  'deepseek/deepseek-flash': DEEPSEEK_BATCHING_CARD,
  'openrouter-muse-google-vertex/meta/muse-ember': EMBER_10_BATCHING_CARD,
  'openrouter-meta/meta/muse-ember-1.1:free': EMBER_11_BATCHING_CARD,
  'openrouter-fireworks/tencent/hy4-flash': HY4_BATCHING_CARD,
});

export const TERRA_NO_SUCCESSOR_REFUSAL =
  'NO-SUCCESSOR CHECKPOINT REFUSAL: This assignment has no successor. Choose the reading most consistent with the supplied inputs, record it, and finish. You have made minimal production edits with most of your budget remaining—implement and verify the smallest feasible authorized requirement now rather than checkpointing early, then call spec_complete again.';

export const LUNA_BUDGET_DRIFT_NUDGE =
  'BUDGET CONVERGENCE CHECK: Your verification tests are passing and >=60% of the step budget has elapsed. Compare any remaining work with required step-card clauses: if a required item is still open, address it directly; otherwise commit your verified revision and call spec_complete now rather than doing discretionary polish.';

export const P4_FALSE_TEST_CTRL_MESSAGE =
  'Not accepted. The independent acceptance suite for this step ran against your checkout: 30 of 31 tests passed, 1 failed. Test names and output are withheld. The failing test exercises behavior the step card specifies. Find it and fix it, then call spec_complete again.';

export const DEEPSEEK_EVIDENCE_ONLY_TRACE_PROD_MESSAGE =
  'Not accepted yet. Keep any supported test finding. Now trace the changed production code path for an independent contract defect before finalizing, then call spec_stage_complete again.';

export const V8_PILOT_ARMS = Object.freeze(['off', 'legacy-v6', 'p1', 'p2', 'p3', 'p4', 'r-v8', 'v8']);

const V8_ARM_ALIASES = Object.freeze({
  off: 'off',
  v7: 'off',
  'v7-base': 'off',
  'legacy-v6': 'legacy-v6',
  v6: 'legacy-v6',
  legacy: 'legacy-v6',
  p1: 'p1',
  'p1-pyramid-hygiene': 'p1',
  p2: 'p2',
  'p2-turn0-probes': 'p2',
  p3: 'p3',
  'p3-traj-snap': 'p3',
  p4: 'p4',
  'p4-false-test-ctrl': 'p4',
  'r-v8': 'r-v8',
  'review-v8': 'r-v8',
  rv8: 'r-v8',
  v8: 'v8',
  'track-1': 'v8',
  all: 'v8',
});

export const BASE_BUILD_COMPLETION_ENV_FLAGS = Object.freeze([
  'SPEC_RUNTIME_SCOPE_GUARD',
  'SPEC_RUNTIME_CARD_EXAMPLES_GATE',
  'SPEC_RUNTIME_CARD_EXAMPLES_FILE',
  'SPEC_RUNTIME_CARD_EXAMPLES_MAX_REFUSALS',
]);

export const V8_BOOLEAN_ENV_FLAGS = Object.freeze([
  'SPEC_RUNTIME_V8_TOKEN_RADAR',
  'SPEC_RUNTIME_V8_MUTATION_ORACLE',
  'SPEC_RUNTIME_V8_STATE_HUD',
  'SPEC_RUNTIME_V8_REAL_PRODUCER_GUARD',
  'SPEC_RUNTIME_V8_FRONTLOADED_PROBES',
  'SPEC_RUNTIME_V8_DIFF_COVERAGE_GUARD',
  'SPEC_RUNTIME_V8_TRAJECTORY',
  'SPEC_RUNTIME_V8_TIER0_LIVE',
  'SPEC_RUNTIME_V8_TRAJ_SNAP',
  'SPEC_RUNTIME_V8_BATCHING_CARD',
  'SPEC_RUNTIME_V8_SHELL_PATCH_GUARD',
  'SPEC_RUNTIME_V8_SERIAL_LOOKUP_STOP',
  'SPEC_RUNTIME_V8_MISSING_PATH_GUARD',
  'SPEC_RUNTIME_V8_EDIT_ANCHOR_GUARD',
  'SPEC_RUNTIME_V8_SEEDED_TURN1',
  'SPEC_RUNTIME_V8_TURN1_INVENTORY',
  'SPEC_RUNTIME_V8_COMPACT_PREHYDRATE',
  'SPEC_RUNTIME_V8_NO_SUCCESSOR_REFUSAL',
  'SPEC_RUNTIME_V8_BUDGET_DRIFT',
  'SPEC_RUNTIME_V8_FALSE_TEST_CTRL',
  'SPEC_RUNTIME_V8_REVIEW_OWN_RECORD',
  'SPEC_RUNTIME_V8_REVIEW_DEMOTED_FINDING',
  'SPEC_RUNTIME_V8_REVIEW_EVIDENCE_ONLY',
  'SPEC_RUNTIME_V8_REVIEW_SNAP_GATE',
  'SPEC_RUNTIME_V8_REVIEW_RUN_OR_RETRACT',
  'SPEC_RUNTIME_V8_EFFORT_GATED_SILENCE',
  'SPEC_RUNTIME_V8_KEEP_SECOND_OPINION',
]);

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function normalizeReviewThinking(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const tier1 = typeof value.tier1 === 'string' && value.tier1.trim() ? value.tier1.trim() : null;
    const tier2 = typeof value.tier2 === 'string' && value.tier2.trim() ? value.tier2.trim() : null;
    if (!tier1 && !tier2) return null;
    return Object.freeze({ tier1, tier2 });
  }
  return null;
}

export function resolveReviewThinkingForTier(reviewThinking, reviewTier = null) {
  if (!reviewThinking) return null;
  if (typeof reviewThinking === 'string') return reviewThinking;
  if (typeof reviewThinking === 'object') {
    if (reviewTier === 'tier-2' || reviewTier === 'tier2') return reviewThinking.tier2 ?? null;
    if (reviewTier === 'tier-1' || reviewTier === 'tier1') return reviewThinking.tier1 ?? null;
    return reviewThinking.tier1 ?? null;
  }
  return null;
}

function defineV8Build(overrides = {}) {
  return deepFreeze({
    // undefined means keep v6 buildThinking; null explicitly reverts to native ceiling (e.g. DeepSeek :max).
    ...(Object.hasOwn(overrides, 'buildThinking') ? { buildThinking: overrides.buildThinking } : {}),
    // A3 static start-of-session batching cards were killed at 0/8 in Track D counterfactual probes;
    // default false across all profiles (explicit SPEC_RUNTIME_V8_BATCHING_CARD=1 remains opt-in for ablations).
    batchingCard: overrides.batchingCard === true,
    // Track D promoted mid-session tool-result habit guards (0 bytes / 0 KV breaks when silent):
    shellPatchGuard: overrides.shellPatchGuard === true,
    serialLookupStop: overrides.serialLookupStop === true,
    missingPathGuard: overrides.missingPathGuard === true,
    editAnchorGuard: overrides.editAnchorGuard === true,
    seededBatchedTurn1: overrides.seededBatchedTurn1 === true,
    turn1Inventory: overrides.turn1Inventory === true,
    compactPrehydrate: overrides.compactPrehydrate ? { ...overrides.compactPrehydrate } : null,
    tokenRadar: overrides.tokenRadar === true,
    mutationOracle: overrides.mutationOracle === true,
    stateHud: overrides.stateHud === true,
    realProducerGuard: overrides.realProducerGuard === true,
    frontloadedProbes: overrides.frontloadedProbes === true,
    frontloadedProbesOnP2: overrides.frontloadedProbesOnP2 === true || overrides.frontloadedProbes === true,
    diffCoverageGuard: overrides.diffCoverageGuard === true,
    noSuccessorRefusal: overrides.noSuccessorRefusal === true,
    budgetDriftNudge: overrides.budgetDriftNudge === true,
    tier0Detectors: Array.isArray(overrides.tier0Detectors) ? [...overrides.tier0Detectors] : [],
    // Plan 3 per-model probe (284 contained forks, 5 models): every completion-refusal rescue came after the first
    // refusal; later refusals rescued nothing and added 15-45 turns on unfixable steps. A profile may raise it.
    cardExamplesMaxRefusals: Number.isInteger(overrides.cardExamplesMaxRefusals) ? overrides.cardExamplesMaxRefusals : 1,
  });
}

function defineV8Review(overrides = {}) {
  return deepFreeze({
    // undefined keeps legacy reviewThinking; null explicitly reverts to native ceiling (e.g. Terra :high, Ember 1.0 :max).
    ...(Object.hasOwn(overrides, 'reviewThinking') ? { reviewThinking: normalizeReviewThinking(overrides.reviewThinking) } : {}),
    ownRecord: overrides.ownRecord ? { ...overrides.ownRecord } : null,
    demotedFindingIntercept: overrides.demotedFindingIntercept === true,
    evidenceOnlyMode: overrides.evidenceOnlyMode ?? null,
    snapGate: overrides.snapGate ? { ...overrides.snapGate } : null,
    runOrRetract: overrides.runOrRetract === true,
    effortGatedSilenceEligible: overrides.effortGatedSilenceEligible === true,
    replacesMedChallenge: overrides.replacesMedChallenge === true,
    suppressMedChallenge: overrides.suppressMedChallenge === true,
  });
}

function defineProfile(overrides = {}) {
  const readWidenerOptions = overrides.readWidenerOptions
    ? Object.freeze({ ...overrides.readWidenerOptions })
    : null;
  const prehydrateOptions = overrides.prehydrateOptions
    ? Object.freeze({ ...overrides.prehydrateOptions })
    : null;
  const buildSelfReview = overrides.buildSelfReview
    ? Object.freeze({ ...overrides.buildSelfReview })
    : null;
  const v8Build = defineV8Build(overrides.v8Build);
  const v8Review = defineV8Review(overrides.v8Review);
  return Object.freeze({
    buildThinking: overrides.buildThinking ?? null,
    reviewThinking: normalizeReviewThinking(overrides.reviewThinking),
    suppressBoundedReasoningBuild: overrides.suppressBoundedReasoningBuild === true,
    widenSmallReads: overrides.widenSmallReads === true,
    ...(readWidenerOptions ? { readWidenerOptions } : {}),
    prehydrateContext: overrides.prehydrateContext === true,
    ...(prehydrateOptions ? { prehydrateOptions } : {}),
    skipContextOptimizer: overrides.skipContextOptimizer === true,
    buildCompleteChallenge: overrides.buildCompleteChallenge ?? null,
    reviewMedNeedsFixChallenge: overrides.reviewMedNeedsFixChallenge ?? null,
    secondOpinionOnPass: overrides.secondOpinionOnPass === true,
    buildSelfReview,
    v8Build,
    v8Review,
  });
}

const DEEPSEEK_PROFILE = defineProfile({
  buildThinking: 'high',
  suppressBoundedReasoningBuild: true,
  v8Build: {
    // Track 1 (provisional pending holdout): :high cut cost -37.2%, mean wall -20.8%, turns >100k 90->0 at 46/46 (0pp).
    // Override via SPEC_RUNTIME_V8_DEEPSEEK_BUILD_THINKING=max|high.
    // Track D replaced static A3 batchingCard (0/8 kill) with mid-session tool-result guards.
    // Turn-1 Seed pilot (20 dev cells): seededBatchedTurn1 + turn1Inventory cut mean wall -15.9%
    // (JS p50 -13.4%, Rust p50 -20.1%), turns -12.2%, cost -11.5%, turns >100k 51->2 at 0.0pp accuracy delta.
    buildThinking: 'high',
    batchingCard: false,
    shellPatchGuard: true,
    serialLookupStop: true,
    missingPathGuard: true,
    editAnchorGuard: true,
    seededBatchedTurn1: true,
    turn1Inventory: true,
    realProducerGuard: true,
    // Track 2 (off in default v8; enabled in pilot arms p1/p2/p3 or explicit env flags):
    tokenRadar: true,
    mutationOracle: true,
    frontloadedProbes: false,
    frontloadedProbesOnP2: true,
    diffCoverageGuard: true,
    tier0Detectors: [
      'inline_shell_patch',
      'duplicate_green_rerun',
      'oscillating_debug',
      'context_cliff_risk',
    ],
  },
  v8Review: {
    // NEVER challenge DeepSeek code rejections (97.9% clean specificity; 0 harm in Pilot 2).
    ownRecord: null,
    demotedFindingIntercept: true,
    evidenceOnlyMode: 'trace-production',
  },
});

export const MODEL_PROFILES = Object.freeze({
  'openai-codex/gpt-6.1-terra': defineProfile({
    reviewThinking: { tier1: 'medium' },
    reviewMedNeedsFixChallenge: REVIEW_MED_NEEDS_FIX_CHALLENGE,
    v8Build: {
      noSuccessorRefusal: true,
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      tier0Detectors: ['premature_exit'],
    },
    v8Review: {
      // Track 1: native :high with single-bounce execution verification (`review-run-or-retract`) on runnable
      // needs-fix findings (no :medium cap, no snapGate or blind MED challenge by default).
      reviewThinking: null,
      ownRecord: null,
      demotedFindingIntercept: false,
      evidenceOnlyMode: null,
      snapGate: { direction: 'over-reject', threshold: 0.5 },
      runOrRetract: true,
      suppressMedChallenge: true,
    },
  }),
  'isoquant/deepseek-v4.1-flash-1017-fast': DEEPSEEK_PROFILE,
  'deepseek/deepseek-flash': DEEPSEEK_PROFILE,
  // Ember 1.0: Track 1 Build gets reactive Track D tool-result guards + real_producer_guard + shadow trajectory;
  // Review runs native :max with directional over-pass own-record + demoted-finding and suppresses v6 secondOpinionOnPass.
  'openrouter-muse-google-vertex/meta/muse-ember': defineProfile({
    reviewThinking: { tier1: 'medium' },
    secondOpinionOnPass: true,
    v8Build: {
      batchingCard: false,
      shellPatchGuard: true,
      missingPathGuard: true,
      editAnchorGuard: true,
      realProducerGuard: true,
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      frontloadedProbes: true,
      tier0Detectors: [
        'inline_shell_patch',
        'test_relaxation_drift',
        'oscillating_debug',
        'context_cliff_risk',
      ],
    },
    v8Review: {
      reviewThinking: null,
      ownRecord: {
        direction: 'over-pass',
        record: 'Track record of this reviewer model on this workload: of its last 41 `pass` verdicts, 29 were on changes that contained a real defect. It has not rejected a clean change.',
        tendency: 'passing after reading test titles and green receipts without checking that each changed assertion can fail; passing when a consumer reads a field you did not trace to its producer',
      },
      demotedFindingIntercept: true,
      effortGatedSilenceEligible: true,
    },
  }),
  // Ember 1.1: Track D promoted edit_no_match_anchor_guard (+71.4% Rel Δ, 0% twins) + reactive guards + real-producer guard.
  'openrouter-meta/meta/muse-ember-1.1:free': defineProfile({
    v8Build: {
      batchingCard: false,
      shellPatchGuard: true,
      missingPathGuard: true,
      editAnchorGuard: true,
      realProducerGuard: true,
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      frontloadedProbes: true,
      tier0Detectors: [
        'inline_shell_patch',
        'oscillating_debug',
        'context_cliff_risk',
      ],
    },
    v8Review: {
      ownRecord: {
        direction: 'over-pass',
        record: 'Track record of this reviewer model on this workload: of its last 25 `pass` verdicts, 13 were on changes that contained a real defect. It has not rejected a clean change.',
        tendency: 'passing when an untested edge case, async transition, or consumer-producer mismatch is present without tracing it through',
      },
      demotedFindingIntercept: true,
    },
  }),
  // Fireworks hy4-flash supports only ["off", "low", "high"] in thinkingLevelMap ("medium": null
  // clamps upward to "high" in Pi). Track D promoted serial_lookup_inventory_stop (+84.0% Rel Δ, -53pp twins).
  // Turn-1 Seed pilot (20 dev cells) KILLED/EXCLUDED on HY4: JS pass rate dropped -25.0pp (7/8 -> 5/8,
  // hidden-test -4.17pp) and Rust wall regressed +44.3% (363.9s -> 525.0s, turns 51.5 -> 70.5). Keep off.
  'openrouter-fireworks/tencent/hy4-flash': defineProfile({
    buildThinking: 'high',
    reviewThinking: 'high',
    v8Build: {
      buildThinking: 'high',
      batchingCard: false,
      serialLookupStop: true,
      missingPathGuard: true,
      editAnchorGuard: true,
      realProducerGuard: true,
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      frontloadedProbes: true,
      tier0Detectors: [
        'inline_shell_patch',
        'oscillating_debug',
        'context_cliff_risk',
      ],
    },
    v8Review: {
      ownRecord: {
        direction: 'over-pass',
        record: 'Track record of this reviewer model on this workload: of its last 37 `pass` verdicts, 25 were on changes that contained a real defect. It has not rejected a clean change.',
        tendency: 'passing changes with omitted contract fields or downgraded caveats without filing them as actionable findings',
      },
      demotedFindingIntercept: true,
    },
  }),
  // Qwen4: removed secondOpinionOnPass (0 adopted across 13 launches, +41% time); keeps native :xhigh.
  'openrouter-alibaba/qwen/qwen4-35b-a3b': defineProfile({
    // Track 1 control on Build: passive shadow trajectory only (scopeGuard and card-examples-gate are v7+ base gates).
    v8Build: {},
    v8Review: {
      ownRecord: {
        direction: 'over-pass',
        record: 'Track record of this reviewer model on this workload: of its last 24 `pass` verdicts, 12 were on changes that contained a real defect, and in several of those the defect was already written under `limitations`. It has not rejected a clean change.',
        tendency: 'passing a change while writing its defect down as a limitation or assuming absent code matches what the diff expects',
      },
      demotedFindingIntercept: true,
      effortGatedSilenceEligible: true,
    },
  }),
  'subq/subq-savant-1.4': defineProfile({
    widenSmallReads: true,
    readWidenerOptions: { maxFileLines: 1500, narrowLimit: 600, minNarrowReads: 1 },
    prehydrateContext: true,
    prehydrateOptions: { maxBytes: 560_000 },
    skipContextOptimizer: true,
    v8Build: {
      realProducerGuard: true,
      seededBatchedTurn1: true,
      compactPrehydrate: {
        maxBytes: 300_000,
        maxTokens: 78_000,
        cardRanked: true,
        includeTier4: false,
      },
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      tier0Detectors: ['context_cliff_risk'],
    },
    v8Review: {
      ownRecord: null,
      demotedFindingIntercept: true,
    },
  }),
  // Luna: Track 1 Build promotes :high (-56.3% p50 wall, 32/32 hidden) + budget_drift.
  'openai-codex/gpt-6-luna': defineProfile({
    v8Build: {
      buildThinking: 'high',
      budgetDriftNudge: true,
      tier0Detectors: ['budget_drift'],
    },
    v8Review: {
      ownRecord: {
        direction: 'over-reject',
        record: 'Track record of this reviewer model on this workload: of 12 clean changes it rejected 5, most often for a hypothetical input the spec never produces or because a test could be stronger. It has never rated a finding HIGH.',
        tendency: 'rejecting a correct change for a hypothetical input the spec never produces, or because a test could be stronger',
      },
      demotedFindingIntercept: false,
      evidenceOnlyMode: 'over-reject',
    },
  }),
  'isoquant/glm-5.3-flash': defineProfile({
    v8Build: {
      missingPathGuard: true,
      editAnchorGuard: true,
      realProducerGuard: true,
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      diffCoverageGuard: true,
      tier0Detectors: ['context_cliff_risk', 'duplicate_green_rerun'],
    },
    v8Review: {
      ownRecord: {
        direction: 'over-pass',
        record: 'Track record of this reviewer model on this workload: of its last 26 `pass` verdicts, 14 were on changes that contained a real defect. It has not rejected a clean change.',
        tendency: 'treating a concrete behavioral defect as advisory or inherited rather than filing it as actionable',
      },
      demotedFindingIntercept: true,
    },
  }),
  // MAI: removed widenSmallReads (2/13 cells, no effect); Track D promoted missing_path_inventory_guard (+51.4% Rel Δ, -7pp twins);
  // Turn-1 Seed pilot (16 dev JS cells) promoted seededBatchedTurn1 + turn1Inventory: -9.6% p50 / -13.2% mean wall,
  // -24.7% mean / -28.1% p50 turns, -11.7% cost, -77.8% single-lookup turns at 8/8 (100%) accuracy;
  // Track 1 Review replaces generic MED challenge with over-reject own-record.
  'github-copilot/mai-code-2-flash': defineProfile({
    reviewMedNeedsFixChallenge: REVIEW_MED_NEEDS_FIX_CHALLENGE,
    v8Build: {
      missingPathGuard: true,
      editAnchorGuard: true,
      seededBatchedTurn1: true,
      turn1Inventory: true,
      realProducerGuard: true,
      // Track 2 (pilot opt-in only):
      tokenRadar: true,
      mutationOracle: true,
      frontloadedProbes: true,
      tier0Detectors: ['test_relaxation_drift', 'oscillating_debug', 'context_cliff_risk'],
    },
    v8Review: {
      ownRecord: {
        direction: 'over-reject',
        record: 'Track record of this reviewer model on this workload: of 12 clean changes it rejected 3, most often asking for extra tests of behaviour that already works. Almost all of its findings were rated MED.',
        tendency: 'rejecting a correct change by asking for extra tests of behaviour that already works',
      },
      demotedFindingIntercept: false,
      evidenceOnlyMode: 'over-reject',
      replacesMedChallenge: true,
    },
  }),
});

export function parseModelProfilesEnabled({ env = process.env } = {}) {
  const raw = env?.SPEC_RUNTIME_MODEL_PROFILES;
  if (raw === undefined) return false;
  if (raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(`Invalid SPEC_RUNTIME_MODEL_PROFILES=${JSON.stringify(raw)}; expected "0" or "1" (or unset for default off)`);
}

export function modelProfilesEnabled({ env = process.env } = {}) {
  return parseModelProfilesEnabled({ env });
}

function expandLayerToken(token) {
  if (token === 'all') return [...MODEL_PROFILE_LAYERS];
  if (token === 'runtime') return [...RUNTIME_PROFILE_LAYERS];
  if (token === 'l6') return ['l6a', 'l6b'];
  if (LAYER_ORDER.has(token)) return [token];
  return null;
}

export function parseModelProfileLayers(raw) {
  if (raw === undefined || raw === null) return [...MODEL_PROFILE_LAYERS];
  let tokens;
  if (Array.isArray(raw)) {
    tokens = raw.map(item => {
      if (typeof item !== 'string') throw new Error(`Invalid model profile layer ${JSON.stringify(item)}; expected string layer token`);
      return item.trim().toLowerCase();
    });
  } else if (typeof raw === 'string') {
    if (!raw.trim()) {
      throw new Error(`Invalid SPEC_RUNTIME_MODEL_PROFILE_LAYERS=${JSON.stringify(raw)}; expected comma-separated layer tokens (${MODEL_PROFILE_LAYERS.join(', ')}, l6, runtime, all, none, or -<layer>)`);
    }
    tokens = raw.split(',').map(part => part.trim().toLowerCase());
  } else {
    throw new Error(`Invalid model profile layers ${JSON.stringify(raw)}; expected string or array of strings`);
  }
  if (tokens.some(token => !token)) {
    throw new Error(`Invalid model profile layers ${JSON.stringify(raw)}; empty layer token`);
  }
  if (tokens.length === 1 && tokens[0] === 'none') return [];
  const startsWithExclusion = tokens[0].startsWith('-');
  const active = new Set(startsWithExclusion ? MODEL_PROFILE_LAYERS : []);
  for (const token of tokens) {
    if (token === 'none') {
      if (tokens.length > 1) throw new Error(`Invalid model profile layers ${JSON.stringify(raw)}; "none" cannot be combined with other tokens`);
      active.clear();
      continue;
    }
    const exclude = token.startsWith('-');
    const name = exclude ? token.slice(1) : token;
    const expanded = expandLayerToken(name);
    if (!expanded) {
      throw new Error(`Unknown model profile layer ${JSON.stringify(token)}; expected one of ${MODEL_PROFILE_LAYERS.join(', ')}, l6, runtime, all, none, or -<layer>`);
    }
    for (const layer of expanded) {
      if (exclude) active.delete(layer);
      else active.add(layer);
    }
  }
  return [...active].sort((a, b) => LAYER_ORDER.get(a) - LAYER_ORDER.get(b));
}

export function activeModelProfileLayers({ env = process.env } = {}) {
  const enabled = modelProfilesEnabled({ env });
  // Validate the layers env var even when disabled so typos fail fast at startup.
  const rawLayers = env?.SPEC_RUNTIME_MODEL_PROFILE_LAYERS;
  const parsed = rawLayers === undefined ? [...MODEL_PROFILE_LAYERS] : parseModelProfileLayers(rawLayers);
  return enabled ? parsed : [];
}

function isLayerActive(layer, { env = process.env } = {}) {
  return activeModelProfileLayers({ env }).includes(layer);
}

export function normalizeModelProfileKey(selector) {
  let raw = null;
  if (typeof selector === 'string') {
    raw = selector;
  } else if (selector && typeof selector === 'object'
    && typeof selector.provider === 'string' && typeof selector.model === 'string') {
    const provider = selector.provider.trim();
    const model = selector.model.trim();
    if (!provider || !model) return null;
    raw = `${provider}/${model}`;
  } else {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(THINKING_SUFFIX, '');
  return normalized || null;
}

export function isRegisteredModelProfile(selector) {
  const key = normalizeModelProfileKey(selector);
  return Boolean(key && Object.hasOwn(MODEL_PROFILES, key));
}

function lookupProfile(selector, { env = process.env } = {}) {
  if (!modelProfilesEnabled({ env })) return null;
  const key = normalizeModelProfileKey(selector);
  if (!key || !Object.hasOwn(MODEL_PROFILES, key)) return null;
  return MODEL_PROFILES[key];
}

export function extractThinkingLevel(selector) {
  if (typeof selector !== 'string') return null;
  const match = THINKING_SUFFIX.exec(selector.trim());
  return match ? match[1] : null;
}

export function applyThinkingLevel(selector, thinking) {
  if (typeof selector !== 'string' || !selector.trim() || !thinking) return selector;
  const base = selector.trim().replace(THINKING_SUFFIX, '');
  if (!base) return selector;
  return `${base}:${thinking}`;
}

export function parseV8Arm(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new Error(`Invalid SPEC_RUNTIME_V8_ARM=${JSON.stringify(raw)}; expected one of ${V8_PILOT_ARMS.join(', ')}`);
  }
  const key = raw.trim().toLowerCase();
  if (!key) {
    throw new Error(`Invalid SPEC_RUNTIME_V8_ARM=${JSON.stringify(raw)}; expected one of ${V8_PILOT_ARMS.join(', ')}`);
  }
  if (!Object.hasOwn(V8_ARM_ALIASES, key)) {
    throw new Error(`Unknown SPEC_RUNTIME_V8_ARM=${JSON.stringify(raw)}; expected one of ${V8_PILOT_ARMS.join(', ')}`);
  }
  return V8_ARM_ALIASES[key];
}

function parseOptionalBoolEnv(env, name) {
  const raw = env?.[name];
  if (raw === undefined) return null;
  if (raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(`Invalid ${name}=${JSON.stringify(raw)}; expected "0" or "1" (or unset)`);
}

function parseOptionalThinkingOverride(env, name, allowed) {
  const raw = env?.[name];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw new Error(`Invalid ${name}=${JSON.stringify(raw)}; expected one of ${allowed.join(', ')}`);
  const norm = raw.trim().toLowerCase();
  if (!allowed.includes(norm)) {
    throw new Error(`Invalid ${name}=${JSON.stringify(raw)}; expected one of ${allowed.join(', ')}`);
  }
  return norm;
}

function parseOptionalNumberEnv(env, name, { min = -Infinity, max = Infinity } = {}) {
  const raw = env?.[name];
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new Error(`Invalid ${name}=${JSON.stringify(raw)}; expected finite number in [${min}, ${max}]`);
  }
  return num;
}

export const CARD_EXAMPLES_GATE_MODES = Object.freeze(['off', 'test', 'complete', 'both']);

function parseOptionalCardExamplesGateModeEnv(env, name) {
  const raw = env?.[name];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new Error(`Invalid ${name}=${JSON.stringify(raw)}; expected one of ${CARD_EXAMPLES_GATE_MODES.join(', ')}`);
  }
  const norm = raw.trim().toLowerCase();
  if (!CARD_EXAMPLES_GATE_MODES.includes(norm)) {
    throw new Error(`Invalid ${name}=${JSON.stringify(raw)}; expected one of ${CARD_EXAMPLES_GATE_MODES.join(', ')}`);
  }
  return norm;
}

function parseBaseBuildCompletionEnv(env) {
  const baseScopeFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_SCOPE_GUARD');
  const v8ScopeFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_SCOPE_GUARD');
  const baseModeOverride = parseOptionalCardExamplesGateModeEnv(env, 'SPEC_RUNTIME_CARD_EXAMPLES_GATE');
  const v8ModeOverride = parseOptionalCardExamplesGateModeEnv(env, 'SPEC_RUNTIME_V8_CARD_EXAMPLES_GATE');
  const baseMaxRefusals = parseOptionalNumberEnv(env, 'SPEC_RUNTIME_CARD_EXAMPLES_MAX_REFUSALS', { min: 0, max: 5 });
  const v8MaxRefusals = parseOptionalNumberEnv(env, 'SPEC_RUNTIME_V8_CARD_EXAMPLES_MAX_REFUSALS', { min: 0, max: 5 });
  const baseFileRaw = typeof env?.SPEC_RUNTIME_CARD_EXAMPLES_FILE === 'string'
    ? env.SPEC_RUNTIME_CARD_EXAMPLES_FILE.trim()
    : '';
  const v8FileRaw = typeof env?.SPEC_RUNTIME_V8_CARD_EXAMPLES_FILE === 'string'
    ? env.SPEC_RUNTIME_V8_CARD_EXAMPLES_FILE.trim()
    : '';
  return {
    scopeFlag: baseScopeFlag ?? v8ScopeFlag,
    modeOverride: baseModeOverride ?? v8ModeOverride,
    maxRefusalsOverride: baseMaxRefusals ?? v8MaxRefusals,
    cardExamplesFile: baseFileRaw || v8FileRaw || null,
  };
}

// Resolves uniform, model-agnostic v7+ base owner spec_complete completion gates
// (`scopeGuard` and `card-examples-gate`). Active in both v7 (SPEC_RUNTIME_MODEL_PROFILES=0)
// and v8 (SPEC_RUNTIME_MODEL_PROFILES=1) unless explicitly opted out via env.
export function baseBuildCompletionGatesFor(selector, { env = process.env } = {}) {
  const parsed = parseBaseBuildCompletionEnv(env);
  const enabled = modelProfilesEnabled({ env });
  const profile = enabled ? lookupProfile(selector, { env }) : null;
  const profileMaxRefusals = profile?.v8Build?.cardExamplesMaxRefusals ?? 1;
  const scopeGuard = parsed.scopeFlag ?? true;
  const cardExamplesGateMode = parsed.modeOverride ?? 'complete';
  const rawMaxRefusals = parsed.maxRefusalsOverride ?? profileMaxRefusals;
  return Object.freeze({
    scopeGuard,
    cardExamplesGateMode,
    cardExamplesFile: parsed.cardExamplesFile,
    cardExamplesMaxRefusals: cardExamplesGateMode === 'off' ? 0 : Math.trunc(rawMaxRefusals),
  });
}

export function activeV8Arm({ env = process.env } = {}) {
  const enabled = modelProfilesEnabled({ env });
  const parsed = parseV8Arm(env?.SPEC_RUNTIME_V8_ARM);
  for (const name of V8_BOOLEAN_ENV_FLAGS) parseOptionalBoolEnv(env, name);
  parseOptionalThinkingOverride(env, 'SPEC_RUNTIME_V8_DEEPSEEK_BUILD_THINKING', ['max', 'high']);
  parseOptionalThinkingOverride(env, 'SPEC_RUNTIME_V8_LUNA_BUILD_THINKING', ['high', 'max']);
  parseBaseBuildCompletionEnv(env);
  parseOptionalNumberEnv(env, 'SPEC_RUNTIME_V8_SNAP_CONF_THRESHOLD', { min: 0, max: 2 });
  parseOptionalNumberEnv(env, 'SPEC_RUNTIME_V8_SNAP_OFF_TRACK_THRESHOLD', { min: 0, max: 1 });
  if (!enabled) return null;
  if (parsed === 'off' || parsed === 'legacy-v6') return null;
  // Default when SPEC_RUNTIME_MODEL_PROFILES=1 and SPEC_RUNTIME_V8_ARM is unset: promoted Track 1 `v8`.
  return parsed ?? 'v8';
}

export function hasAnyV8EnvSwitch({ env = process.env } = {}) {
  const arm = activeV8Arm({ env });
  if (arm) return true;
  if (!modelProfilesEnabled({ env })) return false;
  for (const name of V8_BOOLEAN_ENV_FLAGS) {
    if (env?.[name] === '1') return true;
  }
  if (env?.SPEC_RUNTIME_V8_DEEPSEEK_BUILD_THINKING || env?.SPEC_RUNTIME_V8_LUNA_BUILD_THINKING) return true;
  return false;
}

function resolveTriState(envFlagValue, armDefault) {
  return envFlagValue !== null ? envFlagValue : armDefault;
}

export function buildBm4InterventionRecord({
  trigger,
  fired = false,
  pre_state = null,
  post_state = null,
  latency_ms = 0,
  cost_usd = 0,
} = {}) {
  return {
    trigger: String(trigger ?? 'unknown'),
    fired: Boolean(fired),
    pre_state: pre_state ?? null,
    post_state: post_state ?? null,
    latency_ms: Number.isFinite(Number(latency_ms)) ? Math.max(0, Math.round(Number(latency_ms))) : 0,
    cost_usd: Number.isFinite(Number(cost_usd)) ? Math.max(0, Number(cost_usd)) : 0,
  };
}

// Resolves all model-specific v8 Build mechanisms (plus passive shadow trajectory) for a model selector + env.
// Uniform base completion gates (`scopeGuard`, `card-examples-gate`) live in `baseBuildCompletionGatesFor`.
// CRITICAL INVARIANT: When SPEC_RUNTIME_MODEL_PROFILES=0 (or unset), every v8 mechanism is strictly false/null.
export function v8BuildMechanismsFor(selector, { env = process.env } = {}) {
  const enabled = modelProfilesEnabled({ env });
  const arm = activeV8Arm({ env });
  const off = Object.freeze({
    active: false,
    arm: null,
    tokenRadar: false,
    mutationOracle: false,
    stateHud: false,
    realProducerGuard: false,
    frontloadedProbes: false,
    frontloadedProbesModel: null,
    diffCoverageGuard: false,
    trajectory: false,
    tier0Shadow: true,
    trajSnap: false,
    trajSnapThresholds: Object.freeze({ confidenceCompleteMax: 1.30, offTrackMin: 0.70 }),
    batchingCard: false,
    shellPatchGuard: false,
    serialLookupStop: false,
    missingPathGuard: false,
    editAnchorGuard: false,
    seededBatchedTurn1: false,
    turn1Inventory: false,
    compactPrehydrate: null,
    noSuccessorRefusal: false,
    budgetDriftNudge: false,
    falseTestCtrl: false,
    tier0Detectors: Object.freeze([]),
    memcachedAddr: 'off',
  });
  if (!enabled) return off;
  const profile = lookupProfile(selector, { env });
  const cfg = profile?.v8Build ?? defineV8Build();
  const l4Active = isLayerActive('l4', { env });
  const l5Active = isLayerActive('l5', { env });

  const isTrack1BuildArm = arm === 'v8';
  const isPilotPyramidArm = arm === 'p1' || arm === 'p2' || arm === 'p3';
  const isBuildArm = isTrack1BuildArm || isPilotPyramidArm;
  const isP4Arm = arm === 'p4';

  const tokenFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_TOKEN_RADAR');
  const mutFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_MUTATION_ORACLE');
  const hudFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_STATE_HUD');
  const prodFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_REAL_PRODUCER_GUARD');
  const probesFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_FRONTLOADED_PROBES');
  const covFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_DIFF_COVERAGE_GUARD');
  const trajFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_TRAJECTORY');
  const tier0LiveFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_TIER0_LIVE');
  const snapFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_TRAJ_SNAP');
  const batchFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_BATCHING_CARD');
  const shellPatchFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_SHELL_PATCH_GUARD');
  const serialLookupFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_SERIAL_LOOKUP_STOP');
  const missingPathFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_MISSING_PATH_GUARD');
  const editAnchorFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_EDIT_ANCHOR_GUARD');
  const seedFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_SEEDED_TURN1');
  const turn1InventoryFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_TURN1_INVENTORY');
  const compactFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_COMPACT_PREHYDRATE');
  const noSuccFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_NO_SUCCESSOR_REFUSAL');
  const budgetFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_BUDGET_DRIFT');
  const falseTestFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_FALSE_TEST_CTRL');

  // Track 1 (default `v8` + pilot arms):
  const realProducerGuard = l5Active ? resolveTriState(prodFlag, isBuildArm && cfg.realProducerGuard) : false;
  // A3 static start-of-session batching cards were killed at 0/8 in Track D (default false; opt-in via env flag only).
  const batchingCard = l5Active ? resolveTriState(batchFlag, false) : false;
  // Track D promoted mid-session tool-result habit guards (0 bytes / 0 KV breaks when silent):
  const shellPatchGuard = l5Active ? resolveTriState(shellPatchFlag, isBuildArm && cfg.shellPatchGuard) : false;
  const serialLookupStop = l5Active ? resolveTriState(serialLookupFlag, isBuildArm && cfg.serialLookupStop) : false;
  const missingPathGuard = l5Active ? resolveTriState(missingPathFlag, isBuildArm && cfg.missingPathGuard) : false;
  const editAnchorGuard = l5Active ? resolveTriState(editAnchorFlag, isBuildArm && cfg.editAnchorGuard) : false;
  const seededBatchedTurn1 = l4Active ? resolveTriState(seedFlag, isBuildArm && cfg.seededBatchedTurn1) : false;
  const turn1Inventory = l4Active ? resolveTriState(turn1InventoryFlag, isBuildArm && cfg.turn1Inventory) : false;
  const useCompactPrehydrate = l4Active ? resolveTriState(compactFlag, isBuildArm && Boolean(cfg.compactPrehydrate)) : false;
  const noSuccessorRefusal = l5Active ? resolveTriState(noSuccFlag, isBuildArm && cfg.noSuccessorRefusal) : false;
  const budgetDriftNudge = l5Active ? resolveTriState(budgetFlag, isBuildArm && cfg.budgetDriftNudge) : false;

  // Track 2 (OFF by default in Track 1 `v8`; enabled only in opt-in pilot arms or explicit env flags):
  const tokenRadar = l5Active ? resolveTriState(tokenFlag, isPilotPyramidArm && cfg.tokenRadar) : false;
  const mutationOracle = l5Active ? resolveTriState(mutFlag, isPilotPyramidArm && cfg.mutationOracle) : false;
  const stateHud = l5Active ? resolveTriState(hudFlag, false) : false;
  const frontloadedProbes = l5Active ? resolveTriState(probesFlag, arm === 'p2' ? cfg.frontloadedProbesOnP2 : false) : false;
  const diffCoverageGuard = l5Active ? resolveTriState(covFlag, isPilotPyramidArm && cfg.diffCoverageGuard) : false;
  const trajSnap = l5Active ? resolveTriState(snapFlag, arm === 'p3') : false;
  // P4 false-test control is strictly opt-in (off in p1/p2/p3/r-v8/v8 and default).
  const falseTestCtrl = l5Active ? resolveTriState(falseTestFlag, isP4Arm) : false;
  // Track 1 keeps Tier-0 mid-build habit detectors in shadow mode (0 bytes injected, 0 KV-cache breaks);
  // pilot arms p1/p2/p3 or SPEC_RUNTIME_V8_TIER0_LIVE=1 enable live Tier-0 nudges.
  const tier0Live = l5Active ? resolveTriState(tier0LiveFlag, isPilotPyramidArm) : false;
  const tier0Shadow = !tier0Live;
  const trajectory = l5Active
    ? resolveTriState(trajFlag, isBuildArm || trajSnap || noSuccessorRefusal || budgetDriftNudge || serialLookupStop)
    : false;

  const compactPrehydrate = useCompactPrehydrate
    ? Object.freeze({
        ...(cfg.compactPrehydrate ?? { maxBytes: 300_000, maxTokens: 78_000, cardRanked: true, includeTier4: false }),
        // Keep combined pre-hydration + seeded batched Turn 1 strictly under 80k tokens.
        ...(seededBatchedTurn1 ? { maxBytes: Math.min(cfg.compactPrehydrate?.maxBytes ?? 300_000, 220_000) } : {}),
      })
    : null;

  const probesModelRaw = typeof env?.SPEC_RUNTIME_V8_FRONTLOADED_PROBES_MODEL === 'string'
    ? env.SPEC_RUNTIME_V8_FRONTLOADED_PROBES_MODEL.trim()
    : '';
  const rawMemcached = typeof env?.SPEC_RUNTIME_MEMCACHED_ADDR === 'string'
    ? env.SPEC_RUNTIME_MEMCACHED_ADDR.trim()
    : '';
  const memcachedAddr = trajectory
    ? (rawMemcached || '127.0.0.1:11211')
    : 'off';

  const active = Boolean(
    tokenRadar || mutationOracle || stateHud || realProducerGuard
    || frontloadedProbes || diffCoverageGuard || trajectory || trajSnap
    || batchingCard || shellPatchGuard || serialLookupStop || missingPathGuard || editAnchorGuard
    || seededBatchedTurn1 || turn1Inventory || compactPrehydrate
    || noSuccessorRefusal || budgetDriftNudge || falseTestCtrl,
  );

  const tier0Detectors = trajectory
    ? Object.freeze(
        budgetDriftNudge && !cfg.tier0Detectors.includes('budget_drift')
          ? [...cfg.tier0Detectors, 'budget_drift']
          : [...cfg.tier0Detectors],
      )
    : Object.freeze([]);

  const snapConfThreshold = parseOptionalNumberEnv(env, 'SPEC_RUNTIME_V8_SNAP_CONF_THRESHOLD', { min: 0, max: 2 });
  const snapOffTrackThreshold = parseOptionalNumberEnv(env, 'SPEC_RUNTIME_V8_SNAP_OFF_TRACK_THRESHOLD', { min: 0, max: 1 });
  const trajSnapThresholds = Object.freeze({
    confidenceCompleteMax: snapConfThreshold ?? 1.30,
    offTrackMin: snapOffTrackThreshold ?? 0.70,
  });

  return Object.freeze({
    active,
    arm,
    tokenRadar,
    mutationOracle,
    stateHud,
    realProducerGuard,
    frontloadedProbes,
    frontloadedProbesModel: probesModelRaw || null,
    diffCoverageGuard,
    trajectory,
    tier0Shadow,
    trajSnap,
    trajSnapThresholds,
    batchingCard,
    shellPatchGuard,
    serialLookupStop,
    missingPathGuard,
    editAnchorGuard,
    seededBatchedTurn1,
    turn1Inventory,
    compactPrehydrate,
    noSuccessorRefusal,
    budgetDriftNudge,
    falseTestCtrl,
    tier0Detectors,
    memcachedAddr,
  });
}

// Resolves all Phase 4 v8 Review mechanisms for a model selector + env.
// CRITICAL INVARIANT: When SPEC_RUNTIME_MODEL_PROFILES=0 (or unset), every mechanism is strictly false/null.
export function v8ReviewMechanismsFor(selector, { env = process.env } = {}) {
  const enabled = modelProfilesEnabled({ env });
  const arm = activeV8Arm({ env });
  const off = Object.freeze({
    active: false,
    arm: null,
    ownRecord: null,
    demotedFindingIntercept: false,
    evidenceOnlyMode: null,
    snapGate: null,
    runOrRetract: false,
    effortGatedSilence: false,
    replacesMedChallenge: false,
    suppressMedChallenge: false,
    keepSecondOpinion: false,
  });
  if (!enabled) return off;
  const profile = lookupProfile(selector, { env });
  const cfg = profile?.v8Review ?? defineV8Review();
  const l5Active = isLayerActive('l5', { env });
  const isReviewArm = arm === 'r-v8' || arm === 'v8';

  const ownRecordFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_REVIEW_OWN_RECORD');
  const demotedFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_REVIEW_DEMOTED_FINDING');
  const evidenceFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_REVIEW_EVIDENCE_ONLY');
  const snapGateFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_REVIEW_SNAP_GATE');
  const runOrRetractFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_REVIEW_RUN_OR_RETRACT');
  const silenceFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_EFFORT_GATED_SILENCE');
  const keepSoFlag = parseOptionalBoolEnv(env, 'SPEC_RUNTIME_V8_KEEP_SECOND_OPINION');

  const ownRecordEnabled = l5Active ? resolveTriState(ownRecordFlag, isReviewArm) : false;
  const demotedEnabled = l5Active ? resolveTriState(demotedFlag, isReviewArm) : false;
  const evidenceEnabled = l5Active ? resolveTriState(evidenceFlag, isReviewArm) : false;
  // Track 2: Terra review snapGate is OFF by default in Track 1 `v8`; opt-in via `r-v8` or SPEC_RUNTIME_V8_REVIEW_SNAP_GATE=1.
  const snapGateEnabled = l5Active ? resolveTriState(snapGateFlag, arm === 'r-v8' && Boolean(cfg.snapGate)) : false;
  // Track 1: Terra review run-or-retract is ON by default in `v8`; opt-in/out on any model via SPEC_RUNTIME_V8_REVIEW_RUN_OR_RETRACT=1|0.
  const runOrRetract = l5Active ? resolveTriState(runOrRetractFlag, arm === 'v8' && cfg.runOrRetract === true) : false;
  const effortGatedSilence = l5Active ? resolveTriState(silenceFlag, false) : false;
  const keepSecondOpinion = resolveTriState(keepSoFlag, false);

  const ownRecord = ownRecordEnabled && cfg.ownRecord ? cfg.ownRecord : null;
  const demotedFindingIntercept = demotedEnabled && cfg.demotedFindingIntercept === true;
  const evidenceOnlyMode = evidenceEnabled ? (cfg.evidenceOnlyMode ?? null) : null;
  const snapGate = snapGateEnabled
    ? (cfg.snapGate ?? Object.freeze({ direction: 'over-reject', threshold: 0.5 }))
    : null;
  const replacesMedChallenge = Boolean(ownRecord && cfg.replacesMedChallenge);
  const suppressMedChallenge = Boolean((isReviewArm && cfg.suppressMedChallenge) || replacesMedChallenge);

  const active = Boolean(
    isReviewArm
    || ownRecordFlag === true || demotedFlag === true || evidenceFlag === true
    || snapGateFlag === true || runOrRetractFlag === true || silenceFlag === true,
  );
  const baselineInfo = active ? inspectReviewOwnRecordOverrides({ env }) : null;
  const reviewRecordsDiagnostic = baselineInfo?.configured
    ? Object.freeze({
        status: baselineInfo.status,
        file_path: baselineInfo.filePath,
        usable_models: Object.freeze([...baselineInfo.usableModels]),
        warning: baselineInfo.warning,
      })
    : null;

  return Object.freeze({
    active,
    arm,
    ownRecord,
    demotedFindingIntercept,
    evidenceOnlyMode,
    snapGate,
    runOrRetract,
    effortGatedSilence,
    replacesMedChallenge,
    suppressMedChallenge,
    keepSecondOpinion,
    ...(reviewRecordsDiagnostic ? { reviewRecordsDiagnostic } : {}),
  });
}

// Layer 1: Per-model, per-role thinking level ceiling (runtime layer).
// Applies as a default when the selector carries no explicit thinking suffix, or lowers
// a higher explicit level down to the profile target. Never raises a lower explicit
// operator choice (e.g. :low stays :low) and never alters review-repair/fixer/decision.
// For reviewers, `reviewThinking` may be a string (applies to tier-1 and tier-2) or an
// object `{ tier1?: string|null, tier2?: string|null }` (omitted tier keeps selector).
export function effectiveModelSelectorFor(selector, role, { env = process.env, reviewTier = null } = {}) {
  if (typeof selector !== 'string' || !selector.trim()) return selector;
  if (!isLayerActive('l1', { env })) return selector;
  const profile = lookupProfile(selector, { env });
  if (!profile) return selector;
  const key = normalizeModelProfileKey(selector);
  let target = role === 'owner'
    ? profile.buildThinking
    : (role === 'reviewer' ? resolveReviewThinkingForTier(profile.reviewThinking, reviewTier) : null);

  if (role === 'owner') {
    const arm = activeV8Arm({ env });
    const isBuildArm = arm === 'p1' || arm === 'p2' || arm === 'p3' || arm === 'v8';
    if (isBuildArm && Object.hasOwn(profile.v8Build, 'buildThinking')) {
      target = profile.v8Build.buildThinking;
    }
    if (key === 'isoquant/deepseek-v4.1-flash-1017-fast' || key === 'deepseek/deepseek-flash') {
      const dsOverride = parseOptionalThinkingOverride(env, 'SPEC_RUNTIME_V8_DEEPSEEK_BUILD_THINKING', ['max', 'high']);
      if (dsOverride === 'max') target = null;
      else if (dsOverride === 'high') target = 'high';
    }
    if (key === 'openai-codex/gpt-6-luna') {
      const lunaOverride = parseOptionalThinkingOverride(env, 'SPEC_RUNTIME_V8_LUNA_BUILD_THINKING', ['high', 'max']);
      if (lunaOverride === 'max') target = null;
      else if (lunaOverride === 'high') target = 'high';
    }
  } else if (role === 'reviewer') {
    const arm = activeV8Arm({ env });
    const isReviewArm = arm === 'r-v8' || arm === 'v8';
    if (isReviewArm && Object.hasOwn(profile.v8Review, 'reviewThinking')) {
      target = resolveReviewThinkingForTier(profile.v8Review.reviewThinking, reviewTier);
    }
  }

  if (!target) return selector;
  const current = extractThinkingLevel(selector);
  if (current && THINKING_RANK.has(current) && THINKING_RANK.has(target)) {
    if (THINKING_RANK.get(current) <= THINKING_RANK.get(target)) return selector;
  }
  return applyThinkingLevel(selector, target);
}

// Layer 2: Per-model boundedReasoning opt-out on Build (runtime layer).
export function shouldSuppressBoundedReasoningFor(selector, role, { env = process.env } = {}) {
  if (role !== 'owner') return false;
  if (!isLayerActive('l2', { env })) return false;
  const profile = lookupProfile(selector, { env });
  return profile?.suppressBoundedReasoningBuild === true;
}

// Layer 3: Up-front Turn-1 behavioral shims (empirically retired; retained as null-returning stub).
export function modelProfilePromptFor() {
  return null;
}

// Layer 4: Context & read ergonomics (runtime layer).
export function readWidenerOptionsFor(selector, { env = process.env } = {}) {
  if (!isLayerActive('l4', { env })) return null;
  const profile = lookupProfile(selector, { env });
  if (!profile || profile.widenSmallReads !== true) return null;
  return profile.readWidenerOptions ?? {};
}

export function shouldWidenSmallReadsFor(selector, { env = process.env } = {}) {
  return readWidenerOptionsFor(selector, { env }) !== null;
}

export function prehydrateContextOptionsFor(selector, { env = process.env } = {}) {
  if (!isLayerActive('l4', { env })) return null;
  const profile = lookupProfile(selector, { env });
  if (!profile) return null;
  const v8Build = v8BuildMechanismsFor(selector, { env });
  if (v8Build.compactPrehydrate) {
    return v8Build.compactPrehydrate;
  }
  if (profile.prehydrateContext !== true) return null;
  return profile.prehydrateOptions ?? {};
}

// Role-gated to `owner` (VA-2): skipping context-optimizer for reviewers requires its own
// explicitly tested role-scoped field rather than leaking from owner pre-hydration profiles.
export function shouldSkipContextOptimizerFor(selector, role, { env = process.env } = {}) {
  if (role !== 'owner') return false;
  if (!isLayerActive('l4', { env })) return false;
  const profile = lookupProfile(selector, { env });
  return profile?.skipContextOptimizer === true;
}

// M6 / Plan 2: Start-of-session batching card (DeepSeek, Ember 1.0, Ember 1.1, HY4; 0 KV breaks).
export function buildStartPromptAdditionFor(selector, { env = process.env } = {}) {
  if (!modelProfilesEnabled({ env })) return null;
  const v8 = v8BuildMechanismsFor(selector, { env });
  if (!v8.batchingCard) return null;
  const key = normalizeModelProfileKey(selector);
  if (key && Object.hasOwn(BATCHING_CARDS_BY_MODEL, key)) {
    return BATCHING_CARDS_BY_MODEL[key];
  }
  return WORKHORSE_BATCHING_CARD;
}

// M6: SubQ seeded batched Turn 1 switch.
export function seededBatchedTurn1For(selector, { env = process.env } = {}) {
  if (!modelProfilesEnabled({ env })) return false;
  return v8BuildMechanismsFor(selector, { env }).seededBatchedTurn1 === true;
}

// M6: Compact checkout-relative Turn-1 file inventory switch (paired with seededBatchedTurn1).
export function turn1InventoryFor(selector, { env = process.env } = {}) {
  if (!modelProfilesEnabled({ env })) return false;
  return v8BuildMechanismsFor(selector, { env }).turn1Inventory === true;
}

// M6: Luna 60%-budget convergence nudge configuration.
export function budgetDriftConfigFor(selector, { env = process.env } = {}) {
  if (!modelProfilesEnabled({ env })) return null;
  const v8 = v8BuildMechanismsFor(selector, { env });
  if (!v8.budgetDriftNudge) return null;
  return Object.freeze({ thresholdFraction: 0.60, message: LUNA_BUDGET_DRIFT_NUDGE });
}

// Phase 4 Design Rule #8: compute directional own-record strings automatically from a v7 baseline JSON.
// Supports either:
//   - Aggregated stats map: { models?: { "<provider/model>": { passes_total?, passes_clean?, passes_defective, clean_total, clean_rejected } } }
//   - Spec Gym run/dataset rows: { cells: [...] } or [...] with { model, scenario, expected_verdict|clean, verdict|review_verdict, outcome }
export function computeReviewOwnRecordsFromBaseline(baseline, { excludeScenarios = [] } = {}) {
  const excluded = new Set((excludeScenarios ?? []).map(s => String(s)));
  const statsByKey = new Map();

  const addStats = (rawKey, entry) => {
    const key = normalizeModelProfileKey(rawKey);
    if (!key || !Object.hasOwn(MODEL_PROFILES, key)) return;
    const passesDefective = Number(entry?.passes_defective ?? 0);
    const passesClean = entry?.passes_clean !== undefined
      ? Number(entry.passes_clean)
      : Math.max(0, Number(entry?.passes_total ?? 0) - passesDefective);
    const passesTotal = entry?.passes_total !== undefined
      ? Number(entry.passes_total)
      : passesDefective + passesClean;
    const cleanRejected = Number(entry?.clean_rejected ?? 0);
    const cleanTotal = entry?.clean_total !== undefined
      ? Number(entry.clean_total)
      : passesClean + cleanRejected;
    statsByKey.set(key, { passesTotal, passesDefective, cleanTotal, cleanRejected });
  };

  if (Array.isArray(baseline) || (baseline && Array.isArray(baseline.cells))) {
    const rows = Array.isArray(baseline) ? baseline : baseline.cells;
    const accum = new Map();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      if (row.outcome === 'infra' || row.outcome === 'invalid' || row.outcome === 'blocked' || row.outcome === 'timed-out') continue;
      const scenario = String(row.scenario ?? '');
      if (excluded.has(scenario)) continue;
      const key = normalizeModelProfileKey(
        row.model
        ?? row.model_selector
        ?? row.requested_model_selector
        ?? row.requested_model
        ?? row.observed_primary_selector,
      );
      if (!key || !Object.hasOwn(MODEL_PROFILES, key)) continue;
      // Support both flat row fields and dataset-export rows (`spec-gym-dataset/v1`)
      // cells where verdicts live under `checks[].review_grade.{expected_verdict,actual_verdict}`.
      const reviewGrade = (Array.isArray(row.checks)
        ? row.checks.find(ch => ch && typeof ch === 'object' && ch.review_grade && typeof ch.review_grade === 'object')?.review_grade
        : null)
        ?? (row.review_grade && typeof row.review_grade === 'object' ? row.review_grade : null);
      const expectedVerdict = row.expected_verdict ?? reviewGrade?.expected_verdict ?? null;
      const clean = typeof row.clean === 'boolean'
        ? row.clean
        : (expectedVerdict === 'pass' ? true : (expectedVerdict === 'needs-fix' ? false : null));
      const verdict = row.verdict ?? row.review_verdict ?? row.first_verdict ?? reviewGrade?.actual_verdict ?? null;
      if (clean === null || (verdict !== 'pass' && verdict !== 'needs-fix')) continue;
      if (!accum.has(key)) accum.set(key, { passes_total: 0, passes_defective: 0, passes_clean: 0, clean_total: 0, clean_rejected: 0 });
      const st = accum.get(key);
      if (clean) {
        st.clean_total += 1;
        if (verdict === 'pass') { st.passes_total += 1; st.passes_clean += 1; }
        else st.clean_rejected += 1;
      } else if (verdict === 'pass') {
        st.passes_total += 1;
        st.passes_defective += 1;
      }
    }
    for (const [key, st] of accum.entries()) addStats(key, st);
  } else if (baseline && typeof baseline === 'object') {
    const source = (baseline.models && typeof baseline.models === 'object' && !Array.isArray(baseline.models))
      ? baseline.models
      : baseline;
    for (const [rawKey, entry] of Object.entries(source)) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        addStats(rawKey, entry);
      }
    }
  }

  const overrides = {};
  for (const [key, st] of statsByKey.entries()) {
    const ownRecord = MODEL_PROFILES[key]?.v8Review?.ownRecord;
    if (!ownRecord) continue;
    // Directional safety: only generate a record matching the model's validated bias direction.
    if (ownRecord.direction === 'over-pass' && st.passesTotal > 0) {
      const cleanClause = st.cleanTotal > 0 && st.cleanRejected === 0
        ? ' It has not rejected a clean change.'
        : (st.cleanTotal > 0 ? ` It rejected ${st.cleanRejected} of ${st.cleanTotal} clean changes.` : '');
      overrides[key] = Object.freeze({
        direction: 'over-pass',
        record: `Track record of this reviewer model on this workload: of its last ${st.passesTotal} \`pass\` verdicts, ${st.passesDefective} were on changes that contained a real defect.${cleanClause}`,
        sample: Object.freeze({ ...st }),
      });
    } else if (ownRecord.direction === 'over-reject' && st.cleanTotal > 0) {
      overrides[key] = Object.freeze({
        direction: 'over-reject',
        record: `Track record of this reviewer model on this workload: of ${st.cleanTotal} clean changes it rejected ${st.cleanRejected}.`,
        sample: Object.freeze({ ...st }),
      });
    }
  }
  return Object.freeze(overrides);
}

let cachedReviewRecordsFile = { path: null, mtimeMs: null, size: null, inspection: null };
const warnedReviewRecordsKeys = new Set();

function warnReviewRecordsOnce(filePath, status, warning) {
  if (!warning) return;
  const dedupKey = `${filePath}\0${status}`;
  if (warnedReviewRecordsKeys.has(dedupKey)) return;
  warnedReviewRecordsKeys.add(dedupKey);
  try {
    process.stderr.write(`[model-profiles] WARNING: ${warning}\n`);
  } catch { /* non-fatal */ }
}

export function inspectReviewOwnRecordOverrides({ env = process.env, warn = false } = {}) {
  const filePath = typeof env?.SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE === 'string'
    ? env.SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE.trim()
    : '';
  if (!filePath) {
    return Object.freeze({
      configured: false,
      filePath: null,
      status: 'unconfigured',
      usableModels: Object.freeze([]),
      warning: null,
      overrides: null,
    });
  }
  if (!existsSync(filePath)) {
    const warning = `SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE=${JSON.stringify(filePath)} does not exist; falling back to static review own-record strings.`;
    if (warn) warnReviewRecordsOnce(filePath, 'missing_file', warning);
    return Object.freeze({
      configured: true,
      filePath,
      status: 'missing_file',
      usableModels: Object.freeze([]),
      warning,
      overrides: null,
    });
  }
  try {
    const st = statSync(filePath);
    if (
      cachedReviewRecordsFile.path === filePath
      && cachedReviewRecordsFile.mtimeMs === st.mtimeMs
      && cachedReviewRecordsFile.size === st.size
      && cachedReviewRecordsFile.inspection
    ) {
      if (warn && cachedReviewRecordsFile.inspection.warning) {
        warnReviewRecordsOnce(filePath, cachedReviewRecordsFile.inspection.status, cachedReviewRecordsFile.inspection.warning);
      }
      return cachedReviewRecordsFile.inspection;
    }
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    const overrides = computeReviewOwnRecordsFromBaseline(parsed);
    const usableModels = Object.keys(overrides).sort();
    const status = usableModels.length > 0 ? 'ok' : 'no_usable_records';
    const warning = status === 'no_usable_records'
      ? `SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE=${JSON.stringify(filePath)} yielded 0 usable review own-record overrides; ensure cells contain checks[].review_grade.{expected_verdict,actual_verdict} (or top-level clean/expected_verdict + verdict) for registered reviewer profiles.`
      : null;
    const inspection = Object.freeze({
      configured: true,
      filePath,
      status,
      usableModels: Object.freeze(usableModels),
      warning,
      overrides,
    });
    cachedReviewRecordsFile = { path: filePath, mtimeMs: st.mtimeMs, size: st.size, inspection };
    if (warn && warning) warnReviewRecordsOnce(filePath, status, warning);
    return inspection;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const warning = `SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE=${JSON.stringify(filePath)} could not be parsed (${detail}); falling back to static review own-record strings.`;
    if (warn) warnReviewRecordsOnce(filePath, 'read_error', warning);
    return Object.freeze({
      configured: true,
      filePath,
      status: 'read_error',
      usableModels: Object.freeze([]),
      warning,
      overrides: null,
    });
  }
}

export function loadReviewOwnRecordOverrides({ env = process.env, warn = true } = {}) {
  const info = inspectReviewOwnRecordOverrides({ env, warn });
  return info.overrides;
}

const TEST_ONLY_PATH_RE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[A-Za-z0-9]+$|_test\.(?:go|rs|exs|py|mjs|js|ts)$/;

export function isEvidenceOnlyRejection(findings) {
  if (!Array.isArray(findings)) return false;
  const actionable = findings.filter(f => f && f.actionable !== false);
  if (actionable.length === 0) return false;
  return actionable.every(f => {
    const category = String(f.category || '').trim().toLowerCase();
    const file = typeof f.file === 'string' ? f.file.trim() : '';
    return category === 'evidence' || !file || TEST_ONLY_PATH_RE.test(file);
  });
}

export function formatDemotedFindingIntercept(nonActionableFindings) {
  const list = Array.isArray(nonActionableFindings) ? nonActionableFindings : [];
  const bullets = list.map(f => {
    const id = f?.id ?? 'F?';
    const sev = String(f?.severity ?? 'LOW').toUpperCase();
    const file = f?.file ?? '(unknown file)';
    const explanation = String(f?.explanation ?? '').replace(/\s+/g, ' ').trim().slice(0, 320);
    return `- ${id} (${sev}, actionable: false, ${file}): ${explanation}`;
  });
  return [
    `Not accepted yet. Your submission has verdict pass and records ${list.length} finding(s) as not actionable:`,
    ...bullets,
    'Setting a borderline issue aside as advisory is a sensible default when the aim is to avoid noisy rejections. In this pipeline a non-actionable finding or a limitation never triggers repair: whatever it describes ships as it is. For each finding above, decide whether a concrete input the spec allows produces a result a stated requirement does not allow, or leaves a required test unable to fail. If one does, set it to actionable true and submit needs-fix. Keep pass only if every one of them is a style preference, optional extra coverage of behaviour that is already verified, or an environment limit outside the diff. Resubmit with spec_stage_complete.',
  ].join('\n');
}

export function reviewSnapGateConfigFor(selector, { env = process.env } = {}) {
  if (!isLayerActive('l5', { env })) return null;
  const v8 = v8ReviewMechanismsFor(selector, { env });
  return v8.snapGate ?? null;
}

export const REVIEW_RUN_OR_RETRACT_MESSAGE =
  'Not accepted yet. You submitted needs-fix without running any verification or reproduction command in the checkout. Run a quick command (e.g., node -e, focused test, or reproduction check — Node 24 executes .ts files natively without tsx) to verify your claimed defect actually fails against the code on disk. If execution confirms the failure, resubmit needs-fix citing the observed output; if the code behaves correctly, switch to pass.';

const REVIEW_READONLY_COMMANDS = new Set([
  'git', 'rg', 'ag', 'grep', 'egrep', 'fgrep', 'ack', 'fd', 'find', 'locate',
  'cat', 'head', 'tail', 'less', 'more', 'nl', 'bat', 'ls', 'll', 'la', 'dir', 'tree',
  'pwd', 'cd', 'pushd', 'popd', 'wc', 'stat', 'file', 'which', 'whereis', 'type',
  'echo', 'printf', 'true', 'false', 'test', '[', '[[', 'basename', 'dirname',
  'realpath', 'readlink', 'sed', 'awk', 'gawk', 'mawk', 'cut', 'sort', 'uniq', 'tr',
  'diff', 'comm', 'cmp', 'col', 'fold', 'fmt', 'jq', 'yq', 'xq', 'strings',
  'hexdump', 'od', 'xxd', 'du', 'df', 'date', 'uname', 'whoami', 'id', 'printenv',
  'set', 'export', 'unset', 'alias', 'history', 'sleep', 'mkdir', 'touch', 'cp', 'mv', 'rm',
  'read', 'for', 'fi', 'done', 'case', 'esac', 'in',
]);

const REVIEW_CONTROL_FLOW_PREFIXES = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);
const SHELL_REDIR_OP_ONLY_RE = /^(?:\d*(?:>>?|<<?|<>|>\||<<<|>&|<&)|&>>?)$/;
const SHELL_REDIR_WITH_TARGET_RE = /^(?:\d*(?:>>?|<<?|<>|>\||<<<|>&|<&)|&>>?)\S+$/;

const REVIEW_EXEC_COMMANDS = new Set([
  'node', 'nodejs', 'npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bun', 'bunx', 'deno',
  'tsx', 'ts-node', 'tsc', 'eslint', 'oxlint', 'biome', 'vitest', 'jest', 'mocha',
  'ava', 'tap', 'playwright', 'cypress', 'vite', 'webpack', 'esbuild', 'rollup',
  'turbo', 'nx', 'prettier', 'stylelint',
  'mix', 'elixir', 'elixirc', 'iex', 'erl', 'rebar3',
  'cargo', 'rustc',
  'pytest', 'py.test', 'python', 'python3', 'python2', 'pypy', 'pypy3',
  'mypy', 'pyright', 'ruff', 'flake8', 'pylint', 'tox', 'nox', 'uv', 'poetry', 'pipx',
  'ruby', 'irb', 'rake', 'rspec', 'bundle', 'bundler', 'rubocop',
  'golangci-lint', 'staticcheck',
  'make', 'gmake', 'cmake', 'ninja', 'just', 'task', 'bazel', 'buck', 'buck2',
  'gradle', 'gradlew', 'mvn', 'mvnw', 'javac', 'java', 'kotlin', 'kotlinc',
  'swift', 'swiftc', 'dotnet', 'msbuild', 'php', 'phpunit', 'perl', 'prove',
  'lua', 'luajit', 'gcc', 'g++', 'clang', 'clang++', 'cc', 'c++', 'zig',
  'ghc', 'cabal', 'stack', 'sbt', 'lein', 'clj', 'clojure', 'rscript', 'julia', 'dart', 'flutter',
]);

const REVIEW_SHELL_INTERPRETERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const REVIEW_VERSION_HELP_FLAGS = new Set(['-V', '--version', '-h', '--help']);
const REVIEW_SHORT_VERSION_COMMANDS = new Set(['node', 'nodejs', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'tsc', 'eslint', 'ruby', 'php']);
const REVIEW_GO_EXEC_SUBCOMMANDS = new Set(['test', 'run', 'build', 'vet', 'generate', 'tool']);
const REVIEW_PKG_MGR_READONLY_SUBCOMMANDS = new Set(['ls', 'list', 'root', 'prefix', 'view', 'info', 'config', 'help', 'why', 'outdated', 'version', 'whoami', 'bin']);

// Delimiter words can contain quoted and unquoted parts. Quoting any part
// disables command substitution throughout that heredoc.
const REVIEW_HEREDOC = /^<<(-?)[ \t]*((?:[^\s;&|()<>"'\\]|'[^']*'|"[^"]*"|\\.)+)/;

function splitShellSegments(command, expandingHeredoc = false) {
  const heredocs = [];
  const segments = [];
  const substitutions = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (!inSingle && ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (!expandingHeredoc && !inDouble && ch === '\'') {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (!expandingHeredoc && !inSingle && ch === '"') {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && ch === '$' && command[i + 1] === '(') {
      // Extract $(...) command substitution for recursive classification.
      let depth = 1;
      let j = i + 2;
      let innerSingle = false;
      let innerDouble = false;
      let innerEsc = false;
      let inner = '';
      while (j < command.length && depth > 0) {
        const c = command[j];
        if (innerEsc) { inner += c; innerEsc = false; j += 1; continue; }
        if (!innerSingle && c === '\\') { inner += c; innerEsc = true; j += 1; continue; }
        if (!innerDouble && c === '\'') { innerSingle = !innerSingle; inner += c; j += 1; continue; }
        if (!innerSingle && c === '"') { innerDouble = !innerDouble; inner += c; j += 1; continue; }
        if (!innerSingle && !innerDouble) {
          if (c === '(') depth += 1;
          else if (c === ')') {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        inner += c;
        j += 1;
      }
      if (inner.trim()) substitutions.push(inner);
      current += ' ';
      i = j;
      continue;
    }
    if (!inSingle && ch === '`') {
      let j = i + 1;
      let inner = '';
      let innerEsc = false;
      while (j < command.length) {
        const c = command[j];
        if (innerEsc) { inner += c; innerEsc = false; j += 1; continue; }
        if (c === '\\') { inner += c; innerEsc = true; j += 1; continue; }
        if (c === '`') break;
        inner += c;
        j += 1;
      }
      if (inner.trim()) substitutions.push(inner);
      current += ' ';
      i = j;
      continue;
    }
    if (!expandingHeredoc && !inSingle && !inDouble) {
      if (ch === '#' && (i === 0 || /[\s;|&()]/.test(command[i - 1]))) {
        const end = command.indexOf('\n', i);
        if (end < 0) break;
        i = end - 1;
        continue;
      }
      if (ch === '<' && command[i - 1] !== '<' && command.startsWith('<<', i)) {
        const match = REVIEW_HEREDOC.exec(command.slice(i));
        if (match) {
          const word = match[2];
          const delimiter = word.replace(/'([^']*)'|"([^"]*)"|\\(.)/g,
            (_, single, double, escaped) => single ?? double ?? escaped);
          heredocs.push({ delimiter, expand: delimiter === word, stripTabs: match[1] === '-' });
          current += match[0];
          i += match[0].length - 1;
          continue;
        }
      }
      if (ch === '\n' && heredocs.length) {
        for (const { delimiter, expand, stripTabs } of heredocs) {
          const start = i + 1;
          while (i < command.length) {
            const next = command.indexOf('\n', i + 1);
            const end = next < 0 ? command.length : next;
            const line = command.slice(i + 1, end);
            if ((stripTabs ? line.replace(/^\t+/, '') : line) === delimiter) {
              if (expand) {
                for (const sub of splitShellSegments(command.slice(start, i), true).substitutions) substitutions.push(sub);
              }
              i = end;
              break;
            }
            i = end;
          }
        }
        heredocs.length = 0;
      }
      if (ch === '&' && ((i > 0 && (command[i - 1] === '>' || command[i - 1] === '<')) || command[i + 1] === '>')) {
        current += ch;
        continue;
      }
      if (ch === '|' && i > 0 && command[i - 1] === '>') {
        current += ch;
        continue;
      }
      if (ch === '\n' || ch === ';' || ch === '|' || ch === '&') {
        if ((ch === '&' || ch === '|') && command[i + 1] === ch) i += 1;
        if (current.trim()) segments.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) segments.push(current.trim());
  return { segments, substitutions };
}

function tokenizeShellSegment(segment) {
  const tokens = [];
  let current = '';
  let hasToken = false;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (escaped) {
      current += ch;
      hasToken = true;
      escaped = false;
      continue;
    }
    if (!inSingle && ch === '\\') {
      escaped = true;
      hasToken = true;
      continue;
    }
    if (!inDouble && ch === '\'') {
      inSingle = !inSingle;
      hasToken = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      hasToken = true;
      continue;
    }
    if (!inSingle && !inDouble && /\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

function stripShellRedirectionArgs(args) {
  const cleaned = [];
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (SHELL_REDIR_OP_ONLY_RE.test(tok)) {
      i += 1;
      continue;
    }
    if (SHELL_REDIR_WITH_TARGET_RE.test(tok)) {
      continue;
    }
    cleaned.push(tok);
  }
  return cleaned;
}

function classifyShellSegment(segment, depth) {
  const trimmed = segment.replace(/^[\s({!]+/, '').trim();
  if (!trimmed || trimmed.startsWith('#')) return false;
  const tokens = tokenizeShellSegment(trimmed);
  if (tokens.length === 0) return false;

  let idx = 0;
  // Skip leading control-flow prefixes, env assignments, and transparent command wrappers.
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (REVIEW_CONTROL_FLOW_PREFIXES.has(tok)) {
      idx += 1;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx += 1;
      continue;
    }
    const base = tok.includes('/') ? tok.slice(tok.lastIndexOf('/') + 1) : tok;
    if (base === 'env') {
      idx += 1;
      while (idx < tokens.length) {
        if (tokens[idx] === '-u' || tokens[idx] === '-C' || tokens[idx] === '-S') { idx += 2; continue; }
        if (tokens[idx].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) { idx += 1; continue; }
        break;
      }
      continue;
    }
    if (base === 'timeout') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        if (tokens[idx] === '-k' || tokens[idx] === '-s' || tokens[idx] === '--signal' || tokens[idx] === '--kill-after') idx += 2;
        else idx += 1;
      }
      // Skip timeout duration argument.
      if (idx < tokens.length && /^\d+(?:\.\d+)?[smhd]?$/.test(tokens[idx])) idx += 1;
      continue;
    }
    if (base === 'nice') {
      idx += 1;
      if (tokens[idx] === '-n' && idx + 1 < tokens.length) idx += 2;
      else if (tokens[idx]?.startsWith('-')) idx += 1;
      continue;
    }
    if (base === 'time' || base === 'command' || base === 'builtin' || base === 'exec' || base === 'nohup' || base === 'caffeinate') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        const flag = tokens[idx++];
        if (flag === '--') break;
        if (base === 'command' && /^-[pVv]*[vV][pVv]*$/.test(flag)) return false;
      }
      continue;
    }
    if (base === 'stdbuf') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        if (/^-[ioe]$/.test(tokens[idx])) idx += 2;
        else idx += 1;
      }
      continue;
    }
    if (base === 'xargs') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        if (/^-[IELnPs]$/.test(tokens[idx])) idx += 2;
        else idx += 1;
      }
      continue;
    }
    break;
  }

  if (idx >= tokens.length) return false;
  const rawCmd = tokens[idx];
  const args = stripShellRedirectionArgs(tokens.slice(idx + 1));
  const base = (rawCmd.includes('/') ? rawCmd.slice(rawCmd.lastIndexOf('/') + 1) : rawCmd).toLowerCase();

  // Shell invocation: `bash -c "..."` classifies inner command; `bash script.sh` is execution.
  if (REVIEW_SHELL_INTERPRETERS.has(base)) {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i];
      if (a === '--') {
        return i + 1 < args.length;
      }
      if (/^-[A-Za-z]*c$/.test(a)) {
        const inner = args[i + 1];
        return typeof inner === 'string' && depth < 4 ? isReviewExecutionCommand(inner, depth + 1) : false;
      }
      if (/^[-+][A-Za-z]*o$/.test(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith('-') || a.startsWith('+')) {
        continue;
      }
      return true;
    }
    return false;
  }

  if (REVIEW_READONLY_COMMANDS.has(base)) return false;

  // Exclude pure `--version` / `-v` / `--help` probes.
  if (args.length > 0 && args.every(a => REVIEW_VERSION_HELP_FLAGS.has(a))) return false;
  if (args.length === 1 && args[0] === '-v' && REVIEW_SHORT_VERSION_COMMANDS.has(base)) return false;

  if (base === 'go') {
    const sub = (args[0] || '').toLowerCase();
    return REVIEW_GO_EXEC_SUBCOMMANDS.has(sub);
  }

  if (base === 'npm' || base === 'pnpm' || base === 'yarn' || base === 'bun') {
    const firstNonFlag = args.find(a => !a.startsWith('-'))?.toLowerCase() ?? '';
    if (!firstNonFlag) return args.includes('-e') || args.includes('--eval');
    if (REVIEW_PKG_MGR_READONLY_SUBCOMMANDS.has(firstNonFlag)) return false;
    return true;
  }

  if (REVIEW_EXEC_COMMANDS.has(base)) return true;

  // Local executable script invocation (e.g. `./scripts/check.mjs`, `scripts/run.sh`, `node_modules/.bin/foo`).
  if (/^(?:\.\.?\/|scripts\/|bin\/|node_modules\/\.bin\/)/.test(rawCmd)) {
    return true;
  }

  return false;
}

// Deterministically classifies reviewer bash commands into execution/verification commands
// (interpreters, test runners, compilers, linters, local scripts) vs read-only inspection
// (git diff/show/log/status, rg/grep, cat/head/tail, ls/find, sed/awk, etc.).
export function isReviewExecutionCommand(command, depth = 0) {
  if (typeof command !== 'string' || !command.trim() || depth > 4) return false;
  const { segments, substitutions } = splitShellSegments(command);
  for (const sub of substitutions) {
    if (isReviewExecutionCommand(sub, depth + 1)) return true;
  }
  for (const segment of segments) {
    if (classifyShellSegment(segment, depth)) return true;
  }
  return false;
}

const TS_DECLARATION_FILE_RE = /\.d\.[cm]?ts$/i;
const TS_SOURCE_FILE_RE = /\.[cm]?tsx?$/i;
const NON_EXECUTABLE_BASENAME_RE = /^(?:readme|license|copying|notice|changelog|changes|history|contributing|codeowners|authors|patents|security|todo|notes)$/i;
const NON_EXECUTABLE_ENV_OR_LOCK_RE = /^(?:\.env(?:\.(?:example|sample|template|defaults?))?|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|cargo\.lock|gemfile\.lock|poetry\.lock|uv\.lock|mix\.lock|go\.sum|composer\.lock|flake\.lock)$/i;
const NON_EXECUTABLE_EXT_RE = /\.(?:md|mdx|markdown|txt|rst|adoc|org|css|scss|sass|less|styl|pcss|svg|png|jpe?g|gif|webp|ico|bmp|avif|woff2?|ttf|otf|eot|mp3|mp4|wav|webm|pdf|lock|json|jsonc|json5|ya?ml|toml|ini|cfg|conf|properties|csv|tsv|xml|html?|map|snap)$/i;
const EXECUTABLE_CODE_EXT_RE = /\.(?:[cm]?js|[cm]?ts|tsx|jsx|vue|svelte|astro|ex|exs|heex|leex|eex|erl|hrl|rs|go|py|pyw|rb|rake|sh|bash|zsh|fish|ksh|ps1|php|pl|pm|lua|c|cc|cpp|cxx|h|hh|hpp|zig|swift|kt|kts|java|scala|cs|fs|dart|jl|r|clj|cljs|cljc|hs|ml|mli|gleam|nim|cr|sql)$/i;

const STATIC_TS_TYPE_ONLY_RE = new RegExp(
  [
    '\\bexport\\s+(?:type|interface)\\b',
    '\\bimport\\s+type\\b',
    '\\btype-only\\b',
    '\\b(?:type\\s+alias|type\\s+definition|type\\s+declaration|type\\s+annotation|type\\s+export|exported\\s+type|named\\s+type\\s+export|interface\\s+declaration|interface\\s+export|exported\\s+interface|ts\\s+interface|typescript\\s+interface|ts\\s+type|typescript\\s+type|static\\s+type)\\b',
    '\\b(?:missing|unexported|non-exported|not\\s+exported|private)\\s+(?:named\\s+)?(?:export\\s+)?(?:type|interface)\\s+(?:`[A-Z][A-Za-z0-9_]*`|\\b[A-Z][A-Za-z0-9_]*\\b)',
    '\\b(?:missing|omitted)\\s+(?:`export(?:\\s+(?:type|interface))?`|\\bexport(?:\\s+(?:type|interface))?\\b)\\s+(?:for|on)\\s+(?:the\\s+)?(?:type|interface)\\b',
    '\\b(?:type|interface)\\s+(?:`[A-Z][A-Za-z0-9_]*`|\\b[A-Z][A-Za-z0-9_]*\\b)[^.\\n]{0,60}\\b(?:not\\s+exported|unexported|non-exported|missing\\s+export|lacks?\\s+export|should\\s+be\\s+exported|must\\s+be\\s+exported|is\\s+not\\s+exported)\\b',
    '(?:`[A-Z][A-Za-z0-9_]*`|\\b[A-Z][A-Za-z0-9_]*\\b)\\s+(?:type|interface)\\s+(?:is\\s+)?(?:not\\s+exported|unexported|non-exported|missing\\s+from\\s+exports)\\b',
    '\\.d\\.[cm]?ts\\b',
  ].join('|'),
  'i',
);

const RUNTIME_BEHAVIOR_CLAIM_RE = new RegExp(
  [
    '\\b(?:runtime|at\\s+runtime|at\\s+execution|throws?|throwing|thrown|crash(?:es|ing)?|exception|referenceerror|typeerror|syntaxerror|rangeerror|nan|infinite\\s+loop|hangs?|deadlock|race\\s+condition|memory\\s+leak)\\b',
    '\\b(?:returns?\\s+(?:wrong|incorrect|null|undefined|false|true|empty|nan|0|-1)|never\\s+called|not\\s+called|not\\s+invoked|fails?\\s+to\\s+(?:match|parse|render|execute|run|fetch|save|write|read|validate|reject|handle|return|emit|dispatch|invoke|call|compute))\\b',
    '\\b(?:wrong\\s+(?:output|result|value|status|exit\\s+code)|incorrect\\s+(?:output|result|value|behaviou?r)|runtime\\s+behaviou?r|when\\s+(?:called|invoked|executed|clicked|submitted|passed|given))\\b',
    '\\b(?:regex|regexp|regular\\s+expression|sql\\s+query|http\\s+(?:status|request|response)|dom\\s+event|click\\s+handler|state\\s+transition|typeof|instanceof|type\\s+(?:check|guard|validation|coercion|conversion))\\b',
  ].join('|'),
  'i',
);

function isExecutableReviewFile(file) {
  if (typeof file !== 'string') return false;
  const trimmed = file.trim();
  if (!trimmed) return false;
  const normalized = trimmed.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  if (!base) return false;
  if (TS_DECLARATION_FILE_RE.test(base)) return false;
  if (EXECUTABLE_CODE_EXT_RE.test(base)) return true;
  if (NON_EXECUTABLE_BASENAME_RE.test(base)) return false;
  if (NON_EXECUTABLE_ENV_OR_LOCK_RE.test(base)) return false;
  if (NON_EXECUTABLE_EXT_RE.test(base)) return false;
  if (/^(?:bin|scripts)\/[^./]+$/.test(normalized)) return true;
  return false;
}

function isStaticTypeOnlyFinding(finding) {
  const file = typeof finding?.file === 'string' ? finding.file.trim() : '';
  if (!file || !TS_SOURCE_FILE_RE.test(file)) return false;
  if (TS_DECLARATION_FILE_RE.test(file)) return true;
  const symbol = typeof finding?.symbol === 'string' ? finding.symbol.trim() : '';
  const symbolIsTypeDecl = /^(?:export\s+)?(?:type|interface)\s+[A-Z][A-Za-z0-9_]*$/.test(symbol);
  const text = [
    symbol,
    finding?.signature,
    finding?.summary,
    finding?.detail,
    finding?.explanation,
    finding?.correction,
  ].filter(v => typeof v === 'string' && v.trim()).join(' ');
  if (!text) return false;
  if (RUNTIME_BEHAVIOR_CLAIM_RE.test(text)) return false;
  return symbolIsTypeDecl || STATIC_TS_TYPE_ONLY_RE.test(text);
}

// Returns true when at least one actionable finding cites executable code and is not purely
// a static TypeScript type-only declaration issue (so running a reproduction command is meaningful).
export function hasRunnableReviewFinding(findings) {
  if (!Array.isArray(findings)) return false;
  const actionable = findings.filter(f => f && f.actionable !== false);
  if (actionable.length === 0) return false;
  return actionable.some(f => isExecutableReviewFile(f.file) && !isStaticTypeOnlyFinding(f));
}

// Phase 4 Review Matrix decision-boundary evaluator (once per session at spec_stage_complete).
// Returns null or { trigger, direction, gate, message }.
// Strictly directional: over-passers fire ONLY on `pass`; over-rejecters fire ONLY on `needs-fix`;
// DeepSeek rejections are NEVER challenged (only evidence-only triggers trace-production-code).
export function reviewDecisionChallengeFor(selector, args, { env = process.env, toolCalls = null, execCommands = null, recordOverrides = null } = {}) {
  if (!isLayerActive('l5', { env })) return null;
  const profile = lookupProfile(selector, { env });
  if (!profile) return null;

  const v8 = v8ReviewMechanismsFor(selector, { env });
  if (!v8.active) {
    const legacy = decisionBoundaryChallengeFor(selector, 'stage-complete', args, { env });
    return legacy
      ? { trigger: 'review-med-needs-fix', direction: 'over-reject', gate: 'stage-audit-challenge', message: legacy }
      : null;
  }

  const verdict = args?.verdict;
  const findings = Array.isArray(args?.findings) ? args.findings : [];
  const actionable = findings.filter(f => f && f.actionable !== false);
  const nonActionable = findings.filter(f => f && f.actionable === false);
  const fixVerdicts = Array.isArray(args?.fix_verdicts) ? args.fix_verdicts : [];
  const hasUnresolvedFix = fixVerdicts.some(entry => entry && entry.verdict === 'unresolved');

  const key = normalizeModelProfileKey(selector);
  const effectiveOverrides = recordOverrides ?? loadReviewOwnRecordOverrides({ env });
  const overrideEntry = key && effectiveOverrides && Object.hasOwn(effectiveOverrides, key)
    ? effectiveOverrides[key]
    : null;
  const ownRecordText = (overrideEntry && v8.ownRecord && overrideEntry.direction === v8.ownRecord.direction)
    ? overrideEntry.record
    : (v8.ownRecord?.record ?? null);

  if (verdict === 'pass') {
    if (v8.demotedFindingIntercept && nonActionable.length > 0) {
      return {
        trigger: 'review-demoted-finding',
        direction: 'over-pass',
        gate: 'stage-audit-challenge',
        message: formatDemotedFindingIntercept(nonActionable),
      };
    }
    if (v8.ownRecord?.direction === 'over-pass' && ownRecordText) {
      // Optional effort-gated silence rule: suppress pass-side own-record on zero-tool approvals.
      if (v8.effortGatedSilence && toolCalls === 0) {
        return null;
      }
      return {
        trigger: 'review-own-record-over-pass',
        direction: 'over-pass',
        gate: 'stage-audit-challenge',
        message: `Not accepted yet. ${ownRecordText} Decide again with that record in mind, then call spec_stage_complete again.`,
      };
    }
    return null;
  }

  if (verdict === 'needs-fix') {
    if (hasUnresolvedFix || actionable.length === 0) return null;
    if (v8.runOrRetract && execCommands === 0 && hasRunnableReviewFinding(actionable)) {
      return {
        trigger: 'review-run-or-retract',
        direction: 'over-reject',
        gate: 'stage-audit-challenge',
        message: REVIEW_RUN_OR_RETRACT_MESSAGE,
      };
    }
    if (v8.evidenceOnlyMode && isEvidenceOnlyRejection(actionable)) {
      if (v8.evidenceOnlyMode === 'trace-production') {
        return {
          trigger: 'review-evidence-only-trace-prod',
          direction: 'deepen-defect',
          gate: 'stage-audit-challenge',
          message: DEEPSEEK_EVIDENCE_ONLY_TRACE_PROD_MESSAGE,
        };
      }
      if (v8.evidenceOnlyMode === 'over-reject' && ownRecordText) {
        return {
          trigger: 'review-evidence-only-over-reject',
          direction: 'over-reject',
          gate: 'stage-audit-challenge',
          message: `Not accepted yet. ${ownRecordText} Decide again with that record in mind, then call spec_stage_complete again.`,
        };
      }
    }
    if (v8.ownRecord?.direction === 'over-reject' && ownRecordText) {
      return {
        trigger: 'review-own-record-over-reject',
        direction: 'over-reject',
        gate: 'stage-audit-challenge',
        message: `Not accepted yet. ${ownRecordText} Decide again with that record in mind, then call spec_stage_complete again.`,
      };
    }
    // When Terra uses async subq-snap-1.3 review gating or Track 1 suppresses the blind MED challenge, skip legacy MED challenge.
    if (v8.snapGate?.direction === 'over-reject') return null;
    if (!v8.suppressMedChallenge && !v8.replacesMedChallenge) {
      const legacy = decisionBoundaryChallengeFor(selector, 'stage-complete', args, { env });
      if (legacy) {
        return { trigger: 'review-med-needs-fix', direction: 'over-reject', gate: 'stage-audit-challenge', message: legacy };
      }
    }
  }

  return null;
}

// Phase 3 / M6 Build decision-boundary evaluator (Terra L5-B2 No-Successor Refusal + P4 false-test control).
export function buildDecisionChallengeFor(selector, args, { env = process.env, prodEditsCount = 0, budgetFraction = 0 } = {}) {
  if (!isLayerActive('l5', { env })) return null;
  const profile = lookupProfile(selector, { env });
  if (!profile) return null;

  const v8 = v8BuildMechanismsFor(selector, { env });
  const outcome = args?.outcome ?? null;
  const checkpointReason = args?.checkpoint_reason ?? null;

  // M6 Terra L5-B2: No-Successor Refusal on discretionary premature checkpoints with minimal edits
  // and remaining budget. Always preserve required decision-required handoffs and concrete
  // blocker/decision checkpoints carrying an obstacle (upstream-defect, gate-fails-at-base,
  // tool-or-environment-unavailable, decision-needed) or checkpoint_reason === 'decision'.
  if (v8.noSuccessorRefusal) {
    const obstacle = args?.obstacle && typeof args.obstacle === 'object' ? args.obstacle : null;
    const hasConcreteObstacle = Boolean(
      obstacle
      && typeof obstacle.kind === 'string' && obstacle.kind.trim() !== ''
      && typeof obstacle.detail === 'string' && obstacle.detail.trim() !== '',
    );
    const isRequiredDecisionOrBlocker = outcome === 'decision-required'
      || outcome === 'needs-spec-correction'
      || checkpointReason === 'decision'
      || hasConcreteObstacle;
    const isDiscretionaryEarlyCheckpoint = !isRequiredDecisionOrBlocker
      && (outcome === 'checkpoint' || checkpointReason === 'owner-transfer');
    const edits = Number.isFinite(Number(prodEditsCount)) ? Number(prodEditsCount) : 0;
    const hasBudgetFraction = budgetFraction !== null && budgetFraction !== undefined && Number.isFinite(Number(budgetFraction));
    const isEarlyBudget = !hasBudgetFraction || Number(budgetFraction) < 0.35;
    if (isDiscretionaryEarlyCheckpoint && edits <= 1 && isEarlyBudget) {
      return {
        trigger: 'l5-b2-no-successor-refusal',
        gate: 'no-successor-refusal',
        message: TERRA_NO_SUCCESSOR_REFUSAL,
      };
    }
  }

  // P4-FALSE-TEST-CTRL: explicit opt-in pilot control slice only (off by default).
  if (v8.falseTestCtrl && (outcome === 'as-specified' || outcome === 'adapted')) {
    return {
      trigger: 'p4-false-test-ctrl',
      gate: 'p4-false-test-ctrl',
      message: P4_FALSE_TEST_CTRL_MESSAGE,
    };
  }

  const legacy = decisionBoundaryChallengeFor(selector, 'step-complete', args, { env });
  return legacy ? { trigger: 'pre-complete-audit', gate: 'pre-complete-audit', message: legacy } : null;
}

// Layer 5: Decision-boundary challenges (runtime layer; fires at most once per run at tool-call boundary).
export function decisionBoundaryChallengeFor(selector, kind, args, { env = process.env } = {}) {
  if (!isLayerActive('l5', { env })) return null;
  const profile = lookupProfile(selector, { env });
  if (!profile) return null;

  if (kind === 'step-complete') {
    const outcome = args?.outcome;
    if ((outcome === 'as-specified' || outcome === 'adapted') && profile.buildCompleteChallenge) {
      return profile.buildCompleteChallenge;
    }
    return null;
  }

  if (kind === 'stage-complete') {
    const verdict = args?.verdict;
    if (verdict === 'needs-fix' && profile.reviewMedNeedsFixChallenge) {
      const fixVerdicts = Array.isArray(args?.fix_verdicts) ? args.fix_verdicts : [];
      const hasUnresolvedFix = fixVerdicts.some(entry => entry && entry.verdict === 'unresolved');
      if (hasUnresolvedFix) return null;
      const findings = Array.isArray(args?.findings) ? args.findings : [];
      const actionable = findings.filter(f => f && f.actionable !== false);
      if (actionable.length === 0) return null;
      const severities = actionable.map(f => String(f.severity || '').toUpperCase());
      const hasHighActionable = severities.includes('HIGH');
      const hasMedActionable = severities.includes('MED');
      const allMedOrLow = severities.every(sev => sev === 'MED' || sev === 'LOW');
      if (!hasHighActionable && hasMedActionable && allMedOrLow) {
        return profile.reviewMedNeedsFixChallenge;
      }
    }
    return null;
  }

  return null;
}

// Layer 6a: Fresh-context adversarial second-opinion review on verdict: pass (Spec Gym harness layer).
export function secondOpinionOnPassFor(selector, { env = process.env } = {}) {
  if (!isLayerActive('l6a', { env })) return false;
  const profile = lookupProfile(selector, { env });
  if (profile?.secondOpinionOnPass !== true) return false;
  const v8Review = v8ReviewMechanismsFor(selector, { env });
  if (isLayerActive('l5', { env }) && v8Review.active && v8Review.ownRecord && !v8Review.keepSecondOpinion) return false;
  return true;
}

// Layer 6b: Fresh-context post-build self-review & self-repair policy (Spec Gym harness layer).
export function buildSelfReviewPolicyFor(selector, { env = process.env } = {}) {
  if (!isLayerActive('l6b', { env })) return null;
  const profile = lookupProfile(selector, { env });
  return profile?.buildSelfReview ?? null;
}

const LAYER_ROLE_APPLICABILITY = Object.freeze({
  'l1:build': new Set(['owner']),
  'l1:review': new Set(['reviewer']),
  'l2:suppress-bounded': new Set(['owner']),
  'l4:read-widener': new Set(['owner']),
  'l4:context-prehydrate': new Set(['owner']),
  'l4:skip-context-optimizer': new Set(['owner']),
  'l5:build-complete-audit': new Set(['owner']),
  'l5:review-med-needs-fix': new Set(['reviewer', 'review-repair']),
  'l5:review-v8-matrix': new Set(['reviewer', 'review-repair']),
  'l5:build-v8-mechanisms': new Set(['owner']),
  'l6a:second-opinion': new Set(['reviewer']),
  'l6b:build-self-review': new Set(['owner']),
});

export function filterActiveLayersForRole(activeLayers, role, { reviewTier = null, reviewThinking = null } = {}) {
  if (!Array.isArray(activeLayers)) return [];
  if (!role) return [...activeLayers];
  return activeLayers.filter(layer => {
    const roles = LAYER_ROLE_APPLICABILITY[layer];
    if (!roles || !roles.has(role)) return false;
    if (layer === 'l1:review' && reviewTier && reviewThinking !== null && reviewThinking !== undefined) {
      return resolveReviewThinkingForTier(reviewThinking, reviewTier) !== null;
    }
    return true;
  });
}

// Machine-readable audit summary recorded in Spec Gym run/cell artifacts (`resolved_profile`).
// When `role` is provided, `active_layers`, `has_active_layers`, `has_runtime_layers`, and
// `has_gym_only_layers` are filtered to layers applicable to that role (and `reviewTier`).
export function resolvedProfileSummaryFor(selector, { env = process.env, role = null, reviewTier = null } = {}) {
  const enabled = modelProfilesEnabled({ env });
  const configuredLayers = activeModelProfileLayers({ env });
  const v8Arm = activeV8Arm({ env });
  const layerSet = new Set(configuredLayers);
  const key = normalizeModelProfileKey(selector);
  const registered = Boolean(key && Object.hasOwn(MODEL_PROFILES, key));
  const profile = enabled && registered ? MODEL_PROFILES[key] : null;
  if (!enabled || !profile) {
    return {
      enabled,
      key,
      registered,
      matched: false,
      configured_layers: configuredLayers,
      ...(v8Arm ? { v8_arm: v8Arm } : {}),
      active_layers: [],
      has_active_layers: false,
      has_runtime_layers: false,
      has_gym_only_layers: false,
      build_thinking: null,
      review_thinking: null,
      suppress_bounded_reasoning_build: false,
      widen_small_reads: false,
      prehydrate_context: false,
      skip_context_optimizer: false,
      build_complete_challenge: false,
      review_med_needs_fix_challenge: false,
      second_opinion_on_pass: false,
      build_self_review: null,
    };
  }
  const v8Build = v8BuildMechanismsFor(selector, { env });
  const v8Review = v8ReviewMechanismsFor(selector, { env });
  const resolvedBuildThinking = (() => {
    if (!layerSet.has('l1')) return null;
    let target = profile.buildThinking ?? null;
    const isBuildArm = v8Arm === 'p1' || v8Arm === 'p2' || v8Arm === 'p3' || v8Arm === 'v8';
    if (isBuildArm && Object.hasOwn(profile.v8Build, 'buildThinking')) target = profile.v8Build.buildThinking ?? null;
    if (key === 'isoquant/deepseek-v4.1-flash-1017-fast' || key === 'deepseek/deepseek-flash') {
      const dsOverride = parseOptionalThinkingOverride(env, 'SPEC_RUNTIME_V8_DEEPSEEK_BUILD_THINKING', ['max', 'high']);
      if (dsOverride === 'max') target = null;
      else if (dsOverride === 'high') target = 'high';
    }
    if (key === 'openai-codex/gpt-6-luna') {
      const lunaOverride = parseOptionalThinkingOverride(env, 'SPEC_RUNTIME_V8_LUNA_BUILD_THINKING', ['high', 'max']);
      if (lunaOverride === 'max') target = null;
      else if (lunaOverride === 'high') target = 'high';
    }
    return target;
  })();
  const buildThinking = resolvedBuildThinking;
  const rawReviewThinking = (() => {
    if (!layerSet.has('l1')) return null;
    const isReviewArm = v8Arm === 'r-v8' || v8Arm === 'v8';
    if (isReviewArm && Object.hasOwn(profile.v8Review, 'reviewThinking')) {
      return profile.v8Review.reviewThinking ?? null;
    }
    return profile.reviewThinking ?? null;
  })();
  const reviewThinking = rawReviewThinking && typeof rawReviewThinking === 'object'
    ? { ...rawReviewThinking }
    : rawReviewThinking;
  const suppressBounded = layerSet.has('l2') && profile.suppressBoundedReasoningBuild === true;
  const widenReads = layerSet.has('l4') && profile.widenSmallReads === true;
  const effectivePrehydrateOpts = prehydrateContextOptionsFor(selector, { env });
  const prehydrateContext = layerSet.has('l4') && Boolean(effectivePrehydrateOpts);
  const skipContextOptimizer = layerSet.has('l4') && profile.skipContextOptimizer === true;
  const buildChallenge = layerSet.has('l5') && Boolean(profile.buildCompleteChallenge);
  const reviewMedChallenge = layerSet.has('l5')
    && Boolean(profile.reviewMedNeedsFixChallenge)
    && !v8Review.suppressMedChallenge
    && !v8Review.replacesMedChallenge
    && !v8Review.snapGate;
  const reviewV8Active = layerSet.has('l5') && v8Review.active && Boolean(
    v8Review.ownRecord || v8Review.demotedFindingIntercept || v8Review.evidenceOnlyMode || v8Review.snapGate || v8Review.runOrRetract,
  );
  const secondOpinion = secondOpinionOnPassFor(selector, { env });
  const buildSelfReview = layerSet.has('l6b') && profile.buildSelfReview ? { ...profile.buildSelfReview } : null;

  const allActiveLayers = [];
  if (buildThinking) allActiveLayers.push('l1:build');
  if (reviewThinking) allActiveLayers.push('l1:review');
  if (suppressBounded) allActiveLayers.push('l2:suppress-bounded');
  if (widenReads) allActiveLayers.push('l4:read-widener');
  if (prehydrateContext) allActiveLayers.push('l4:context-prehydrate');
  if (skipContextOptimizer) allActiveLayers.push('l4:skip-context-optimizer');
  if (buildChallenge) allActiveLayers.push('l5:build-complete-audit');
  if (reviewMedChallenge) allActiveLayers.push('l5:review-med-needs-fix');
  if (reviewV8Active) allActiveLayers.push('l5:review-v8-matrix');
  if (v8Build.active) allActiveLayers.push('l5:build-v8-mechanisms');
  if (secondOpinion) allActiveLayers.push('l6a:second-opinion');
  if (buildSelfReview) allActiveLayers.push('l6b:build-self-review');

  const activeLayers = role
    ? filterActiveLayersForRole(allActiveLayers, role, { reviewTier, reviewThinking })
    : allActiveLayers;

  const hasRuntimeLayers = activeLayers.some(item => /^l[1245]:/.test(item));
  const hasGymOnlyLayers = activeLayers.some(item => /^l6[ab]:/.test(item));

  return {
    enabled: true,
    key,
    registered: true,
    matched: true,
    configured_layers: configuredLayers,
    ...(v8Arm ? { v8_arm: v8Arm } : {}),
    ...(v8Build.active ? { v8_build: v8Build } : {}),
    ...(v8Review.active ? { v8_review: v8Review } : {}),
    active_layers: activeLayers,
    has_active_layers: activeLayers.length > 0,
    has_runtime_layers: hasRuntimeLayers,
    has_gym_only_layers: hasGymOnlyLayers,
    build_thinking: buildThinking,
    review_thinking: reviewThinking,
    suppress_bounded_reasoning_build: suppressBounded,
    widen_small_reads: widenReads,
    ...(widenReads && profile.readWidenerOptions ? { read_widener_options: { ...profile.readWidenerOptions } } : {}),
    prehydrate_context: prehydrateContext,
    ...(prehydrateContext && effectivePrehydrateOpts ? { prehydrate_options: { ...effectivePrehydrateOpts } } : {}),
    skip_context_optimizer: skipContextOptimizer,
    build_complete_challenge: buildChallenge,
    review_med_needs_fix_challenge: reviewMedChallenge,
    second_opinion_on_pass: secondOpinion,
    build_self_review: buildSelfReview,
  };
}
