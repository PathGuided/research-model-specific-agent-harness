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

## Independent Cross-Verification (`verify_independent.py`)

`analysis/verify_independent.py` is a pure-Python, zero-shared-code verifier that enforces 8 fail-closed anti-retraction gates before publication:

1. **Schema & Required-Field Validation:** validates every row of `cells.jsonl` against `data/schemas/cell-record.schema.json`.
2. **Completeness & Pairing Matrix Gate:** rejects any duplicate cell key; enforces the full 3-arm confirmatory matrix unless `--allow-partial` is explicitly passed for in-flight dry runs.
3. **Dual-Engine Arithmetic Parity Gate:** independently checks summary counts, point estimates and paired mean differences (`Build`, `Review`, `Workhorse`, `Clean Specificity`, `Buggy Recall`, `p50/Mean Wall`, `Mean Cost`, `Cost/Accepted Build`, `v7−van`, `v8−v7`, `v8−van`, `v8−mismatched`) directly from `cells.jsonl` and fails closed on drift `> 0.01 pp`, `> 0.05 s`, or `> $0.00005`.
4. **Override Non-Cherry-Picking Gate:** verifies zero `"8.1"`/`"v8.1"` labels in public cells and report strings. When a provenance ledger is supplied it confirms no `(model, role, scenario)` mixes commits across repeats in the compile audit ledger.
5. **Pricing Parity Gate:** independently recomputes `cost_usd` from raw token counts and `config/pricing-catalog.json`, enforcing `< 0.1%` drift for positive expected costs under the selected schedule.
6. **Tier-0 & Split Quarantine Gate:** confirms `qa-suites` is excluded from LLM Review denominators and `dev`/`holdout` counts match protocol (`7/13` Build, `6/7` Review).
7. **Zero-Leak Hygiene Gate:** scans all generated data and figure outputs for host paths, secrets/tokens, hidden grader markers, or attribution leaks.
8. **SHA-256 Checksum & Determinism Gate:** verifies the release manifest and reproduces the published report byte for byte at the locked seed, bootstrap count and permutation count. Partial verification checks determinism across two reduced runs.

## Visualization Pipeline (`build-viz-data.mjs` & `render-figures.mjs`)

Builds structured JSON datasets (`viz-data.json`) and renders 7 standalone publication SVGs (`fig1-three-arm-ladder.svg` through `fig7-efficiency-mechanics.svg`) plus a self-contained `figures-preview.html` gallery.

## Usage

Run all unit tests:
```bash
node --test analysis/stats.test.mjs analysis/build-viz-data.test.mjs scripts/compile-study-data.test.mjs
python3 -m unittest discover -s analysis -p "*_test.py" -v
```

Regenerate confirmatory Markdown tables & JSON report from `data/cells.jsonl`:
```bash
node analysis/analyze.mjs --cells data/cells.jsonl --json analysis/report.json
```

The public verifier reads the release cells, report, checksums and repository configuration. Pass `--public-only` to verify these artifacts. Full provenance verification at compilation time also requires the compiler's external audit ledger. The public results omit source run IDs.

### Cost basis

The current catalog prices Ember 1.1 at post-promotion list rates. This changes cost estimates for every arm using that route. The preregistered catalog priced it at zero. To reproduce the locked schedule, extract the catalog from the public tag and pass the same file to the compiler and verifier with `--pricing`.

```sh
git show v0.2-preregistration:config/pricing-catalog.json > pricing-preregistered.json
```

### Compiler inputs

For a cohort you supply, pass the input run directory with `--main-dir` and scenario metadata with `--scenarios-dir`. Each finished scenario needs an explicit dev or holdout split. For JavaScript holdouts, pass historical scenario IDs as a comma-separated list with `--hist-v41-scenarios` (an empty string declares an empty historical set). A v8 override cohort also requires `--override-commit-sha`. Store the provenance ledger outside the public output directory. The compiler test builds a complete example of these inputs from synthetic records.
