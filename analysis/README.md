# Pre-Registered Statistical Analysis Pipeline (`v0.2-preregistration`)

This directory implements the exact statistical protocol pre-registered for the 3-arm confirmatory ladder (**`Arm A: Vanilla Pi`** → **`Arm B: PathGuided v7` Uniform** → **`Arm C: PathGuided v8` Model-Specific**) plus the optional follow-on **`v8-mismatched`** permuted-profile negative control—using zero third-party dependencies (Node.js ≥ 20 ESM). Legacy `v0.1` (`v5` vs. `v6`) datasets remain supported for backwards compatibility.

## Implemented Methods (`stats.mjs` & `analyze.mjs`)

- **Deterministic PRNG:** SHA-256 string seed → `mulberry32` (locked `v0.2` seed: `spec-gym-v7v8-bootstrap-20261211`; archived `v0.1` seed: `spec-gym-v5v6-bootstrap-20261209`).
- **Two-Level Paired Cluster Bootstrap (`twoLevelPairedClusterBootstrap`):** Resamples scenario clusters with replacement at Level 1 and repeats within each arm of each sampled cluster with replacement at Level 2 (`20,000` replicates), returning mean paired delta, 95% CI, and CI half-width.
- **Paired Sign-Flip Permutation Test (`pairedSignFlipPermutationTest`):** Exact enumeration for `n <= 14` paired clusters (`2^n` sign assignments); deterministic Monte Carlo sign-flip permutation (`50,000` assignments) for `n > 14`.
- **Wilcoxon Signed-Rank Robustness Check (`wilcoxonSignedRank`):** Tie-corrected two-sided signed-rank check for skewed per-task USD costs and wall-clock latencies.
- **Tier-0 Separation:** Automatically separates deterministic Tier-0 `qa-suites` cells (`tier0_excluded: true` or `exposure_stratum: "review_tier0_qa_suites"`) from the 13-scenario LLM Review denominator and reports them in `tier0_summary`.
- **Holm–Bonferroni Correction (`holmBonferroni`):** Controls family-wise error rate within four pre-registered comparison families:
  - **F1:** Fleet-wide pooled `v7 − vanilla`, `v8 − v7`, and `v8 − vanilla` across Build, Review, Workhorse Score, Wall Time, and Mean Cost.
  - **F2:** Per-model Build (`k = 11`) and Review (`k = 11`) contrasts for `v7 − vanilla`, `v8 − v7`, and `v8 − vanilla`.
  - **F3:** Split & domain generalization contrasts (`build_dev`, `build_holdout_js_hist_v41`, `build_holdout_js_zero_exp`, `build_holdout_non_js`, `review_dev`, `review_holdout`).
  - **F4 (Optional Negative Control):** `v8-matched − v8-mismatched` and `v8-mismatched − v7` across Build, Review, Workhorse, Wall Time, and Cost, plus the directional `v8-matched > v7 > v8-mismatched` interaction check.
- **TOST Equivalence via 90% Cluster Bootstrap (`tostEquivalenceBootstrap`):** Evaluates whether the 90% two-level cluster-bootstrap CI lies strictly inside `[-margin, +margin]` (`±3.0 pp` for accuracy, `±10%` relative for cost) on the `v8` Build near-control (`openrouter-alibaba/qwen/qwen4-35b-a3b`), provisional `DeepSeek :high` `holdout` non-inferiority, and no-regression claims.

## Usage

Run unit tests on synthetic paired fixtures:
```bash
node --test analysis/stats.test.mjs
```

Regenerate confirmatory Markdown tables & JSON report from `data/cells.jsonl`:
```bash
node analysis/analyze.mjs --cells data/cells.jsonl --json analysis/report.json
```
