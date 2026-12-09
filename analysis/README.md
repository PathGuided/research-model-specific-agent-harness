# Pre-Registered Statistical Analysis Pipeline

This directory implements the exact statistical protocol pre-registered for the confirmatory `v5` (`SPEC_RUNTIME_MODEL_PROFILES=0`) vs. `v6` (`SPEC_RUNTIME_MODEL_PROFILES=1`) comparison—using zero third-party dependencies (Node.js ≥ 20 ESM).

## Implemented Methods (`stats.mjs`)

- **Deterministic PRNG:** SHA-256 string seed → `mulberry32` (default seed: `spec-gym-v5v6-bootstrap-20261209`).
- **Two-Level Paired Cluster Bootstrap (`twoLevelPairedClusterBootstrap`):** Resamples scenario clusters with replacement at Level 1 and repeats within each arm of each sampled cluster with replacement at Level 2 (`20,000` replicates), returning mean paired delta (`v6 − v5`), 95% CI, and CI half-width.
- **Paired Sign-Flip Permutation Test (`pairedSignFlipPermutationTest`):** Exact enumeration for `n <= 14` paired scenarios (`2^n` sign assignments); deterministic Monte Carlo sign-flip permutation (`50,000` assignments) for `n > 14`.
- **Wilcoxon Signed-Rank Robustness Check (`wilcoxonSignedRank`):** Tie-corrected two-sided signed-rank check for skewed per-task USD costs and wall-clock latencies.
- **Holm–Bonferroni Correction (`holmBonferroni`):** Controls family-wise error rate within three pre-registered comparison families:
  - **F1:** Fleet-wide pooled `v6 − v5` Build, Review, and Workhorse contrasts.
  - **F2:** Per-model Build (`k = 9` tuned models) and Review (`k = 9` tuned models) contrasts.
  - **F3:** Exposure-stratum contrasts (`Build A`, `Build B`, `Build C`, `Review A`, `Review B`).
- **TOST Equivalence via 90% Cluster Bootstrap (`tostEquivalenceBootstrap`):** Evaluates whether the 90% two-level cluster-bootstrap CI lies strictly inside `[-margin, +margin]` (`±3.0 pp` for accuracy, `±10%` relative for cost) for the two no-op drift controls (`isoquant/glm-5.3-flash`, `openrouter-meta/meta/muse-ember-1.1:free`) and no-regression claims.

## Usage

Run unit tests on synthetic paired fixtures:
```bash
node --test analysis/stats.test.mjs
```

Regenerate confirmatory Markdown tables & JSON report from `data/cells.jsonl`:
```bash
node analysis/analyze.mjs --cells data/cells.jsonl --json analysis/report.json
```
