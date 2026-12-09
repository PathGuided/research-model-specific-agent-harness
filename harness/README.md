# Six-Layer Model-Profile Reference Harness

This directory provides a standalone, zero-dependency JavaScript (ESM) reference implementation of the **six-layer, exact-version-keyed adaptive harness** evaluated in our study (`SPEC_RUNTIME_MODEL_PROFILES=0|1`).

The design is framework-agnostic: you can plug `model-profiles.mjs` and `read-widener.mjs` into any multi-model coding-agent loop (Pi, Claude Code wrappers, Codex CLI wrappers, OpenHands, or a custom orchestrator).

## Design Principles

1. **One binary switch (`SPEC_RUNTIME_MODEL_PROFILES=0|1`):** Setting `0` disables every model-specific layer while keeping the common base harness intact—making every profile immediately A/B-testable on a single commit.
2. **Exact `provider/model` keying (never family wildcards):** Trailing thinking suffixes (`:low`, `:medium`, `:high`, `:xhigh`, `:max`) are stripped before lookup, while provider prefixes, embedded slashes, and variant tags (`:free`) remain part of the key. A newly released checkpoint (e.g., `meta/muse-ember-1.1:free`) defaults to all-null uniform behavior and can never silently inherit legacy workarounds.
3. **Six orthogonal layers:**
   - **L1 (`buildThinking`, `reviewThinking`):** Per-model, per-role reasoning-effort selector override.
   - **L2 (`suppressBoundedReasoningBuild`):** Per-model opt-out from the shared 3-sentence concise-reasoning directive (`BOUNDED_REASONING_PROMPT`).
   - **L3 (`build`, `review`):** Turn-1 behavioral prompt shims — retained in schema for auditability, **all `null`** after empirically underperforming the unshimmed baseline.
   - **L4 (`widenSmallReads`, `readWidenerOptions`):** Workspace-confined small-file read widener (`read-widener.mjs`) expanding repeated narrow `read(offset, limit)` slices into a single whole-file read once per file.
   - **L5 (`buildCompleteChallenge`, `reviewMedNeedsFixChallenge`, `reviewPassChallenge`):** Once-per-session decision-boundary calibration prompts firing strictly when the worker calls the irreversible completion/verdict tool.
   - **L6 (`secondOpinionOnPass`, `buildSelfReview`):** Fresh-context structural passes (adversarial 2nd-opinion review on `verdict: pass`; post-build review + conditional repair), always billed 100% into cell latency and cost and gated by a remaining-time floor (`60,000` ms).

## Files

- [model-profiles.mjs](./model-profiles.mjs) — Frozen 11-model `MODEL_PROFILES` registry, `BOUNDED_REASONING_PROMPT`, Layer 5 prompts, and L1–L6 lookup/predicate functions.
- [read-widener.mjs](./read-widener.mjs) — Standalone Layer 4 `createSmallFileReadWidener` with realpath confinement inside `cwd` and a 4 MiB file-size guard.
- [prompts.md](./prompts.md) — Complete verbatim text of all active L2/L5/L6 prompts and historically retired L3 Turn-1 shims.
- [model-profiles.test.mjs](./model-profiles.test.mjs) — Runnable unit tests (`node --test harness/model-profiles.test.mjs`).
