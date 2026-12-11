# Model-Specific Reference Harness (`v0.2-preregistration`, Commit `840684a80`)

This directory provides a standalone, zero-dependency JavaScript (ESM) reference implementation of the **exact-`(provider, model)`-keyed adaptive harness** evaluated in our 3-arm study (`Vanilla Pi` → `PathGuided v7` [`SPEC_RUNTIME_MODEL_PROFILES=0`] → `PathGuided v8` [`SPEC_RUNTIME_MODEL_PROFILES=1`], pinned to commit `840684a80`).

The design is framework-agnostic: you can plug `model-profiles.mjs` and `read-widener.mjs` into any multi-model coding-agent loop (Pi, Claude Code wrappers, Codex CLI wrappers, OpenHands, or a custom orchestrator).

## Design Principles

1. **Clean Separation of Universal (`v7`) vs. Model-Specific (`v8`):**
   - `SPEC_RUNTIME_MODEL_PROFILES=0` (or unset, **`v7` Uniform Base**) disables every model-specific override, seeded Turn-1 batch, Track D habit guard, Review matrix override, and shadow trajectory hook (`memcachedAddr: 'off'`), while keeping the uniform model-agnostic Build completion gates (`baseBuildCompletionGatesFor`: `scopeGuard` + `card-examples-gate` max `1` refusal) active identically in both `v7` and `v8`.
   - `SPEC_RUNTIME_MODEL_PROFILES=1` (**`v8` Model-Specific**, default `SPEC_RUNTIME_V8_ARM=v8`) activates exact-`(provider, model)`-keyed adaptations. Any malformed value other than `"0"`, `"1"`, or `undefined` throws fast.
2. **Exact `(provider, model)` Keying (Never Family Wildcards):** Trailing thinking suffixes (`:off`, `:minimal`, `:low`, `:medium`, `:high`, `:xhigh`, `:max`) are stripped before lookup, while provider prefixes, embedded slashes, and variant tags (`:free`) remain part of the key. Unknown checkpoints default to uniform behavior and never inherit legacy overrides.
3. **Five Validated `v8` Adaptation Families (All Track 2 Experiments Strictly OFF by Default):**
   - **Deliberation Calibration (`L1`/`L2`):** `DeepSeek` Build `:high` *(provisional)* + `suppressBoundedReasoningBuild: true`; `Luna` Build `:high` + `budgetDriftNudge` (`60%` budget); native Review ceilings restored on `Terra` (`:high`) and `Ember 1.0` (`:max`).
   - **Context Geometry & Turn-1 Priming (`L4`):** `SubQ` `<80k` (`≤220 KB` / `≤78k` tok) card-ranked `compactPrehydrate` + `widenSmallReads` + `skipContextOptimizer` + `seededBatchedTurn1`; `DeepSeek` (Isoquant + Official) & `MAI` `seededBatchedTurn1` + checkout-relative `turn1Inventory` (**explicitly excluded on `HY4`**).
   - **Mid-Session Tool-Result Habit Guards (Track D):** Zero-byte-when-silent reactive `tool_result` hooks (`shellPatchGuard`, `serialLookupStop`, `missingPathGuard`, `editAnchorGuard`) replacing killed `A3` static batching cards (`0/8`).
   - **Targeted Build Completion Guards (`L5` Build):** `realProducerGuard` (8 workhorses) and `Terra` `noSuccessorRefusal` (`L5-B2`) + passive shadow trajectory telemetry (`0` bytes injected).
   - **Directional & Execution-Backed Review Calibration (`L5` Review):** Design Rule #8 dynamic `ownRecord` (`computeReviewOwnRecordsFromBaseline` from frozen `v7` `dev` Review JSON), `demotedFindingIntercept`, `evidenceOnlyMode` (`over-reject` on `Luna`/`MAI`; `trace-production` on `DeepSeek` — never challenges DeepSeek code rejections), and `Terra` **`review-run-or-retract`** (`isReviewExecutionCommand` + `hasRunnableReviewFinding`).

## Files

- [model-profiles.mjs](./model-profiles.mjs) — Exact `840684a80` 11-model `MODEL_PROFILES` registry, `baseBuildCompletionGatesFor`, `v8BuildMechanismsFor`, `v8ReviewMechanismsFor`, `isReviewExecutionCommand`, `hasRunnableReviewFinding`, `reviewDecisionChallengeFor`, `buildDecisionChallengeFor`, and `computeReviewOwnRecordsFromBaseline`.
- [read-widener.mjs](./read-widener.mjs) — Standalone Layer 4 `createSmallFileReadWidener` with realpath confinement inside `cwd` and a 4 MiB file-size guard.
- [prompts.md](./prompts.md) — Verbatim `840684a80` prompts, Track D tool-result habit guards, directional Review & `review-run-or-retract` refusals, and retired historical shims.
- [model-profiles.test.mjs](./model-profiles.test.mjs) — Runnable unit tests (`node --test harness/model-profiles.test.mjs`).
