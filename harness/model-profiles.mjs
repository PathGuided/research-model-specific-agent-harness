// Standalone reference implementation of the six-layer, exact-version-keyed
// model-profile harness evaluated in:
//   "Neither Cage Nor Bare Shell: Layered, Model-Specific Agent Harnesses for
//    Workhorse Software Engineering" (PathGuided Research, Dec 2026)
//
// Scientific & operational switch:
//   SPEC_RUNTIME_MODEL_PROFILES=0  -> Uniform one-size-fits-all baseline (all 6 layers off).
//   SPEC_RUNTIME_MODEL_PROFILES=1  -> Model-specific layered harness (default when unset).
//
// Every entry is keyed by exact normalized `provider/model` (no globs, no family wildcards)
// and frozen so runtime callers cannot mutate policy at runtime.
//
// Six layers controlled by this single registry:
//   L1. Per-model, per-role thinking level (`buildThinking`, `reviewThinking`)
//   L2. Per-model `boundedReasoning` opt-out (`suppressBoundedReasoningBuild`)
//   L3. Up-front Turn-1 behavioral shims (`build`, `review` — empirically retired: all null)
//   L4. Small-file read widener (`widenSmallReads`, `readWidenerOptions`)
//   L5. Decision-boundary challenges (`buildCompleteChallenge`, `reviewMedNeedsFixChallenge`, `reviewPassChallenge`)
//   L6. Structural fresh-context passes (`secondOpinionOnPass`, `buildSelfReview`)

export const THINKING_SUFFIX = /:(off|minimal|low|medium|high|xhigh|max)$/;

export const BOUNDED_REASONING_PROMPT = [
  'CONCISE REASONING:',
  '- Keep internal reasoning notes brief and concrete (short checklist or symbol/file:line notes; no prose recaps).',
  '- Skip restating the prompt, re-summarizing files already read, or verbose narration.',
  '- Focus reasoning only on key invariants, edge cases, exact edits, and gate verification; preserve full correctness.',
].join('\n');

export const REVIEW_MED_NEEDS_FIX_CHALLENGE =
  'SECOND-PASS CALIBRATION (required once before MED-only needs-fix): Re-check each actionable finding against the actual diff and spec. Keep verdict needs-fix ONLY if you can point to a concrete broken runtime path, drifted contract or API shape, or completely untested acceptance criterion. Downgrade defensive hardening, style preferences, hypotheticals, or extra edge-case test requests on already-covered behavior to actionable: false under verdict pass, then resubmit spec_stage_complete.';

export const BUILD_COMPLETE_AUDIT =
  'PRE-COMPLETE AUDIT (required once before finishing): Re-read the step spec line-by-line and check every must, never, boundary, status-word, and error-recovery clause against your actual diff and tests. Verify a concrete passing test exercises each negative and edge path; fix and commit any gap, re-run the planned gates, then call spec_complete again.';

export const SECOND_OPINION_REVIEW_PROMPT =
  'ADVERSARIAL SECOND-OPINION REVIEW: Independently audit this diff against the governing spec/subspec assuming there may be a subtle contract, state-transition, missing-branch, or edge-case defect. Read the actual implementation and callers (not just test titles). Return verdict needs-fix ONLY if you verify a concrete defect in the diff; otherwise return verdict pass.';

const DEEPSEEK_PROFILE = Object.freeze({
  build: null,
  review: null,
  buildThinking: 'high',
  reviewThinking: null,
  suppressBoundedReasoningBuild: true,
  widenSmallReads: false,
  buildCompleteChallenge: null,
  reviewMedNeedsFixChallenge: null,
  reviewPassChallenge: null,
  secondOpinionOnPass: false,
  buildSelfReview: Object.freeze({ reviewThinking: 'max', repairThinking: 'high' }),
});

export const MODEL_PROFILES = Object.freeze({
  'openai-codex/gpt-6.1-terra': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: 'medium',
    suppressBoundedReasoningBuild: false,
    widenSmallReads: false,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: REVIEW_MED_NEEDS_FIX_CHALLENGE,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
  'isoquant/deepseek-v4.1-flash-1017-fast': DEEPSEEK_PROFILE,
  'deepseek/deepseek-flash': DEEPSEEK_PROFILE,
  'openrouter-muse-google-vertex/meta/muse-ember': Object.freeze({
    build: null,
    review: null,
    buildThinking: 'high',
    reviewThinking: 'medium',
    suppressBoundedReasoningBuild: false,
    widenSmallReads: false,
    buildCompleteChallenge: BUILD_COMPLETE_AUDIT,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: true,
    buildSelfReview: null,
  }),
  // Explicitly keyed separate from Muse Ember 1.0: Ember 1.1 fixed 1.0's :max review
  // rubber-stamping in weights and must never inherit 1.0's :medium + 2nd-opinion recipe.
  'openrouter-meta/meta/muse-ember-1.1:free': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: null,
    suppressBoundedReasoningBuild: false,
    widenSmallReads: false,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
  'openrouter-fireworks/tencent/hy4-flash': Object.freeze({
    build: null,
    review: null,
    buildThinking: 'high',
    reviewThinking: 'medium',
    suppressBoundedReasoningBuild: false,
    widenSmallReads: false,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: Object.freeze({ reviewThinking: 'medium', repairThinking: 'high' }),
  }),
  'openrouter-alibaba/qwen/qwen4-35b-a3b': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: 'medium',
    suppressBoundedReasoningBuild: false,
    widenSmallReads: false,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
  'subq/subq-savant-1.4': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: null,
    suppressBoundedReasoningBuild: false,
    widenSmallReads: true,
    readWidenerOptions: Object.freeze({ maxFileLines: 1500, narrowLimit: 600, minNarrowReads: 1 }),
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
  'openai-codex/gpt-6-luna': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: null,
    suppressBoundedReasoningBuild: false,
    widenSmallReads: true,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
  'isoquant/glm-5.3-flash': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: null,
    suppressBoundedReasoningBuild: false,
    widenSmallReads: false,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
  'github-copilot/mai-code-2-flash': Object.freeze({
    build: null,
    review: null,
    buildThinking: null,
    reviewThinking: null,
    suppressBoundedReasoningBuild: false,
    widenSmallReads: true,
    buildCompleteChallenge: null,
    reviewMedNeedsFixChallenge: null,
    reviewPassChallenge: null,
    secondOpinionOnPass: false,
    buildSelfReview: null,
  }),
});

export function modelProfilesEnabled({ env = process.env } = {}) {
  return env?.SPEC_RUNTIME_MODEL_PROFILES !== '0';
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

function lookupProfile(selector, { env = process.env } = {}) {
  if (!modelProfilesEnabled({ env })) return null;
  const key = normalizeModelProfileKey(selector);
  if (!key || !Object.hasOwn(MODEL_PROFILES, key)) return null;
  return MODEL_PROFILES[key];
}

export function applyThinkingLevel(selector, thinking) {
  if (typeof selector !== 'string' || !selector.trim() || !thinking) return selector;
  const base = selector.trim().replace(THINKING_SUFFIX, '');
  if (!base) return selector;
  return `${base}:${thinking}`;
}

// Layer 1: Per-model, per-role thinking level override.
export function effectiveModelSelectorFor(selector, role, { env = process.env } = {}) {
  if (typeof selector !== 'string' || !selector.trim()) return selector;
  const profile = lookupProfile(selector, { env });
  if (!profile) return selector;
  const thinking = role === 'owner'
    ? profile.buildThinking
    : (role === 'reviewer' || role === 'review-repair' ? profile.reviewThinking : null);
  return thinking ? applyThinkingLevel(selector, thinking) : selector;
}

// Layer 2: Per-model boundedReasoning opt-out on Build.
export function shouldSuppressBoundedReasoningFor(selector, role, { env = process.env } = {}) {
  if (role !== 'owner') return false;
  const profile = lookupProfile(selector, { env });
  return profile?.suppressBoundedReasoningBuild === true;
}

// Layer 3: Up-front Turn-1 behavioral shims (retained for API compatibility; empirically all null).
export function modelProfilePromptFor(selector, role, { env = process.env } = {}) {
  const slot = role === 'owner'
    ? 'build'
    : (role === 'reviewer' || role === 'review-repair' ? 'review' : null);
  if (!slot) return null;
  const profile = lookupProfile(selector, { env });
  return profile?.[slot] ?? null;
}

// Layer 4: Small-file read widener policy.
export function readWidenerOptionsFor(selector, { env = process.env } = {}) {
  const profile = lookupProfile(selector, { env });
  if (!profile || profile.widenSmallReads !== true) return null;
  return profile.readWidenerOptions ?? {};
}

export function shouldWidenSmallReadsFor(selector, { env = process.env } = {}) {
  return readWidenerOptionsFor(selector, { env }) !== null;
}

// Layer 5: Decision-boundary challenges (fires at most once per session at tool-call boundary).
export function decisionBoundaryChallengeFor(selector, kind, args, { env = process.env } = {}) {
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
    if (verdict === 'pass' && profile.reviewPassChallenge) {
      return profile.reviewPassChallenge;
    }
    if (verdict === 'needs-fix' && profile.reviewMedNeedsFixChallenge) {
      const findings = Array.isArray(args?.findings) ? args.findings : [];
      const hasHighActionable = findings.some(
        f => f && f.actionable !== false && String(f.severity || '').toUpperCase() === 'HIGH',
      );
      if (!hasHighActionable) return profile.reviewMedNeedsFixChallenge;
    }
    return null;
  }

  return null;
}

// Layer 6a: Fresh-context adversarial second-opinion review on verdict: pass.
export function secondOpinionOnPassFor(selector, { env = process.env } = {}) {
  const profile = lookupProfile(selector, { env });
  return profile?.secondOpinionOnPass === true;
}

// Layer 6b: Fresh-context post-build self-review & self-repair policy.
export function buildSelfReviewPolicyFor(selector, { env = process.env } = {}) {
  const profile = lookupProfile(selector, { env });
  return profile?.buildSelfReview ?? null;
}

// Machine-readable audit summary recorded alongside every benchmark cell.
export function resolvedProfileSummaryFor(selector, { env = process.env } = {}) {
  const enabled = modelProfilesEnabled({ env });
  const key = normalizeModelProfileKey(selector);
  const profile = lookupProfile(selector, { env });
  if (!enabled || !profile) {
    return {
      enabled,
      key,
      matched: false,
      build_thinking: null,
      review_thinking: null,
      suppress_bounded_reasoning_build: false,
      widen_small_reads: false,
      build_complete_challenge: false,
      review_med_needs_fix_challenge: false,
      second_opinion_on_pass: false,
      build_self_review: null,
    };
  }
  return {
    enabled: true,
    key,
    matched: true,
    build_thinking: profile.buildThinking ?? null,
    review_thinking: profile.reviewThinking ?? null,
    suppress_bounded_reasoning_build: profile.suppressBoundedReasoningBuild === true,
    widen_small_reads: profile.widenSmallReads === true,
    ...(profile.readWidenerOptions ? { read_widener_options: { ...profile.readWidenerOptions } } : {}),
    build_complete_challenge: Boolean(profile.buildCompleteChallenge),
    review_med_needs_fix_challenge: Boolean(profile.reviewMedNeedsFixChallenge),
    second_opinion_on_pass: profile.secondOpinionOnPass === true,
    build_self_review: profile.buildSelfReview ? { ...profile.buildSelfReview } : null,
  };
}
