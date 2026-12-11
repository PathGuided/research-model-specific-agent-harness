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
8. **SHA-256 Checksum & Determinism Gate:** verifies the release manifest and reproduces the published report byte for byte at the locked seed, bootstrap count and permutation count. When the release includes `report-workhorses.json`, the gate also rebuilds it from the released cells of the models it lists and requires the same bytes. Partial verification checks determinism across two reduced runs.

## Figures (`build-viz-data.mjs` and `render-figures.mjs`)

`build-viz-data.mjs` shapes `report.json` and `cells.jsonl` into `viz-data.json`. With `--fleet-report`, it also reads a report computed over the workhorse fleet alone (`data/report-workhorses.json`). Models missing from that report are drawn as reference models, below a rule and apart from the fleet. Pooled views then show two rows: all models, from `--report`, and the workhorse fleet, from `--fleet-report`. Exposure-split rows pool all models, as the Family F3 table does; step-difficulty rows pool the fleet. Without the option, all models form one pool.

`render-figures.mjs` writes one SVG per figure and `figures-preview.html`, which shows them in paper order. Each figure answers one question, and each two-panel figure shows the same rows on both panels.

| File | Question | Form |
|---|---|---|
| `harness-effects.svg` | What did each harness step change, per model? | Forest plot: v7 − Vanilla and v8 − v7, Build and Review, 95% intervals |
| `cost-quality.svg` | Which models give the most quality per dollar? | Scatter, log cost; Vanilla → v8 arrows; v8 frontier |
| `negative-control.svg` | Does matching the profile to the model matter? | Dot plot: v8 mismatched, v7, v8 per model and pooled; paired contrasts in the notes |
| `review-calibration.svg` | How did each model's review errors move? | Small multiples: clean-PR specificity against defective-PR recall |
| `generalization-difficulty.svg` | Do changes hold on holdout splits and hard steps? | Forest plot by stratum and difficulty, with pass rates and n |
| `ember-versions.svg` | Does a minor model version change the harness response? | Interaction plot across arms |
| `deepseek-providers.svg` | Does the serving provider change the harness response? | Interaction plot across arms |
| `turns-wall-time.svg` | What do the harnesses cost in time and turns? | Dot plot: median wall time, mean model calls |
| `cache-behavior.svg` | How do the harnesses affect prompt caching? | Dot plot: cache hit rate, share of tasks with a KV-cache break |

Conventions:

- **Arm colors** are the same in every figure: Vanilla Pi is a hollow gray marker, PathGuided v7 is blue `#1f6fd1`, PathGuided v8 is teal `#0f8a72` and v8 mismatched is orange `#d9480f`. The three filled colors pass an all-pairs color-vision check. A ladder step takes the color of the arm it moves to.
- **Intervals** are the report's 95% two-level cluster-bootstrap intervals and are not adjusted for multiple comparisons. Holm-adjusted p-values stay in the tables.
- **Model order** is the same everywhere: fleet models by Vanilla Workhorse Score, then reference models, then pooled rows (all models, then the fleet).
- **No figure numbers or headline titles** appear inside the SVGs. The paper's captions number and describe each figure, so reordering the paper needs no re-render. Each SVG carries an accessible `<title>` and per-mark hover titles.
- **Notes inside each figure** state the population, denominators and any omitted cells, so a figure read alone is not misleading.

Appearance is checked by rendering each SVG and inspecting the image. The tests in `build-viz-data.test.mjs` cover the data shaping, including fleet and reference separation and Family F4 pairing, and they scan the rendered files for missing values, host paths and withdrawn labels.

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

Build the workhorse-fleet report by analyzing the cells without the reference model, list it in the checksums, then render the figures:
```bash
mkdir -p figures
grep -v '"model_key":"openai-codex/gpt-6.1-terra"' data/cells.jsonl > figures/cells-workhorses.jsonl
node analysis/analyze.mjs --cells figures/cells-workhorses.jsonl --json data/report-workhorses.json
(cd data && shasum -a 256 cells.jsonl report.json report-workhorses.json > checksums.sha256)
node analysis/build-viz-data.mjs --cells data/cells.jsonl --report data/report.json \
  --fleet-report data/report-workhorses.json --out figures/viz-data.json
node analysis/render-figures.mjs --viz-data figures/viz-data.json --out-dir figures
```

The public verifier reads the release cells, report, checksums and repository configuration. Pass `--public-only` to verify these artifacts. Full provenance verification at compilation time also requires the compiler's external audit ledger. The public results omit source run IDs.

### Cost basis

The current catalog prices Ember 1.1 at post-promotion list rates. This changes cost estimates for every arm using that route. The preregistered catalog priced it at zero. To reproduce the locked schedule, extract the catalog from the public tag and pass the same file to the compiler and verifier with `--pricing`.

```sh
git show v0.2-preregistration:config/pricing-catalog.json > pricing-preregistered.json
```

### Compiler inputs

For a cohort you supply, pass the input run directory with `--main-dir` and scenario metadata with `--scenarios-dir`. Each finished scenario needs an explicit dev or holdout split. For JavaScript holdouts, pass historical scenario IDs as a comma-separated list with `--hist-v41-scenarios` (an empty string declares an empty historical set). A v8 override cohort also requires `--override-commit-sha`. Store the provenance ledger outside the public output directory. The compiler test builds a complete example of these inputs from synthetic records.
