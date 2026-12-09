# Pre-Registration Protocol: Paired Confirmatory Evaluation of a Six-Layer, Model-Specific Agent Harness (`v5` Uniform vs. `v6` Layered Adaptive)

**Protocol Version:** `v0.1-preregistration`  
**Date Locked:** December 8, 2026  
**Author:** Ryan Mahoney (`rmahoney@pathguided.com`)  
**Affiliation:** PathGuided  
**Public Companion Repository:** `https://github.com/PathGuided/research-model-specific-agent-harness`  
**Status:** Locked prior to confirmatory `v5` and `v6` benchmark execution  

---

## 1. Purpose of This Pre-Registration

This document formally pre-registers the central hypothesis, research questions, model-profile specification, exposure-stratum partition, cost-accounting rules, and statistical analysis plan for our confirmatory study comparing a **Uniform Coding-Agent Harness (`v5`, `SPEC_RUNTIME_MODEL_PROFILES=0`)** against a **Six-Layer, Exact-Version-Keyed Model-Profiled Harness (`v6`, `SPEC_RUNTIME_MODEL_PROFILES=1`)** across **11 contemporary workhorse models** (`2,178` scored cells total).

Every confirmatory hypothesis, model profile (`harness/model-profiles.mjs`), fixed pricing rate (`config/pricing-catalog.json`), run parameter (`config/run-conditions.json`), and statistical test (`analysis/stats.mjs`, fixed PRNG seed `spec-gym-v5v6-bootstrap-20261209`) is locked in this tagged release **before launching either confirmatory benchmark arm**. All empirical numbers cited in Section 3 below come exclusively from prior exploratory baselines (`v3`/`v4`), controlled discriminating-slice ablations (`v4.1`), and pilot diagnostics that motivated this confirmatory test.

---

## 2. Central Hypothesis, Research Questions, and Falsification Criteria

### 2.1 Central Hypothesis
> *For contemporary workhorse models (`$0.00–$1.00/MTok` input) executing multi-file software implementation (**Build**) and clean-vs-defective diff verification (**Review**) under fixed wall-clock budgets, uniform harness policies—whether heavily scaffolded with Turn-1 behavioral prescriptions or uniformly stripped to default settings—underperform because distinct model families, roles, and checkpoints exhibit opposite-sign sensitivities to reasoning effort, prompt concision, context delivery, and decision-boundary verification. Replacing Turn-1 behavioral shims with a thin, six-layer, exact-version-keyed adaptive harness (`v6`) improves fleet-wide Workhorse Score and generalizes to zero-exposure cross-domain engineering tasks (Rust, Elixir/OTP, HTML-to-Tailwind v4) relative to the identical uniform harness (`v5`), even when 100% of multi-pass latency and token cost is billed directly to `v6`.*

### 2.2 Pre-Registered Research Questions & Mapping

| ID | Research Question | Primary Endpoint & Pre-Registered Statistical Test |
| :---: | :--- | :--- |
| **RQ1** | Does enabling the six-layer model-profiled harness (`v6`) improve Build pass rate, Review accuracy, and composite Workhorse Score over the identical uniform harness (`v5`) when 100% of Layer 6 pass time and cost is billed to `v6`? | Fleet-wide pooled & per-model paired `v6 − v5` deltas; two-level paired cluster bootstrap 95% CI (`20,000` replicates) + paired sign-flip permutation test (`50,000` assignments), Holm–Bonferroni corrected (`F1`, `F2`); Wilcoxon signed-rank cost check; Cost per Accepted Build. |
| **RQ2** | Do identical global harness parameters (reasoning effort tier, 3-sentence `BOUNDED_REASONING_PROMPT`, decision-boundary gates) exhibit opposite-sign and role-asymmetric effects across workhorse models? | Paired per-model and Build-vs-Review directional profiles across `v5`/`v6`, confirming prior `v3 → v4` and `v4.1` factorial & negative-control evidence. |
| **RQ3** | Do model profiles tuned on a 6-scenario JavaScript Build / 8-scenario Review slice generalize without regression to (a) untouched in-domain JS scenarios (`8` Build / `5` Review) and (b) `6` zero-exposure non-JS holdouts (Rust, Elixir/OTP, HTML-to-Tailwind v4)? | Exposure-stratum pooled paired `v6 − v5` deltas (`Stratum A`, `Stratum B`, `Stratum C`), two-level cluster bootstrap 95% CIs, and Holm-corrected permutation tests (`F3`). |
| **RQ4** | Does a single minor checkpoint update (`meta/muse-ember` 1.0 → `meta/muse-ember-1.1:free`) invert legacy profile optimality, validating exact `provider/model` keying over family wildcards? | Matched generational comparison of `meta/muse-ember` (tuned L1+L5+L6) vs. `meta/muse-ember-1.1:free` (explicitly isolated all-null profile) across `v5` and `v6`. |
| **RQ5** | How do extreme native context windows (4M tokens on `subq/subq-savant-1.4`) interact with 128k-era paginated file reading, and how do aggressive read widening and Turn-0 pre-hydration alter turn efficiency and accuracy? | Layer 4 `v5` vs. `v6` turn, `read`-call, and cache metrics across 20 Build scenarios, plus planned follow-up contrast (`v6` vs. `v6+prehydrate`) after sandbox runtime allowlist remediation. |

### 2.3 Falsification Criteria
Our central hypothesis will be **falsified** (or explicitly narrowed) if any of the following occur in the confirmatory run:
1. **No net fleet gain:** Fleet-wide pooled `v6 − v5` Workhorse Score across the 9 tuned models is $\le 0$ or fails to reach statistical detectability under Holm-corrected permutation testing (`F1`), *or* gains come exclusively from uncompensated cost explosions with worse Cost per Accepted Build across the majority of tuned models.
2. **Overfitting to the development slice:** Gains appear only in in-sample `Stratum A` while untouched `Stratum B` or zero-exposure cross-domain `Stratum C` (Rust/Elixir/Tailwind v4) show net negative paired deltas.
3. **Control-arm drift invalidation:** Either all-null internal drift control (`isoquant/glm-5.3-flash` or `openrouter-meta/meta/muse-ember-1.1:free`) exhibits a large systematic `v6 − v5` divergence outside our pre-registered TOST equivalence margin (`±3.0 pp`), indicating unresolved host, run-order, or instrumentation confounding.

---

## 3. Summary of Prior Exploratory Evidence (Completed Before Pre-Registration)

The six-layer design in `harness/model-profiles.mjs` was derived from completed prior baselines and controlled ablations (never fitted to the 6 new Rust/Elixir/Tailwind v4 holdouts):

| Prior Study Component | Scope | Key Empirical Finding |
| :--- | :--- | :--- |
| **`v3 → v4` Reasoning-Effort Crossover** | Full JS cohort (`42` Build + `39` Review cells/model) | Removing a uniform effort clamp split the fleet cleanly: 4 underthinkers gained **`+2.6` to `+15.4 pp`**, while 5 overthinkers dropped **`-4.9` to `-8.6 pp`** with `+40%` to `+900%` latency spikes (e.g., `qwen4-35b-a3b` averaging `64.5k` reasoning tokens and `9` compactions/Build). |
| **Generational Leap (`muse-ember` 1.0 → `1.1:free`)** | Full `v4` cohort (`84/84` cells, `$0.00`) | Workhorse Score jumped `64.8% → 88.9%` raw (`91.2%` non-blocked, **`+24.1 pp`**); Review jumped `48.7% → 89.7%` raw (`92.1%` non-blocked, **`+41.0 pp`**), proving family wildcards would cripple newer checkpoints. |
| **L1 + L5 Calibration Gate (`gpt-6.1-terra` Review)** | `v4.1` 16-cell slice + negative control | `:medium` + 1-time `MED`-only calibration gate lifted accuracy **`+31.3 pp`** (`50.0% → 81.3%`, `8/8` clean PRs, `-10.5%` p50 latency, `-16.9%` cost); exact same gate at `:high` yielded **`+0.0 pp`** (`50.0%`, slower and pricier). |
| **L1 + L5 2×2 Factorial (`muse-ember` 1.0 Build)** | `v4.1` 12-cell slice, replicated (`24–36` cells) | `:high` alone `+8.4 pp`; `spec_complete` audit alone `+8.4 pp` (`36` cells); combined `:high` + audit **`+20.9 pp`** (`58.3% → 79.2%` across `24` cells) at `-22.7%` lower cost (`$0.44 → $0.34`). |
| **L2 Opposite-Sign `boundedReasoning` Ablation** | `v4.1` cross-provider (`72` DeepSeek cells + controls) | Suppressing the 3-sentence `CONCISE REASONING:` prompt lifted DeepSeek Flash **`+16.6 pp`** (`54.2% → 70.8%`) across both Official and Isoquant endpoints (faster and cheaper at `:high`), while degrading `hy4-flash` (**`-8.3 pp`**) and `muse-ember` 1.0 (**`-8.3 pp`**). |
| **L6 Fresh-Context Structural Passes & Controls** | `v4.1` discriminating slices | Muse 1.0 Review 2nd-opinion on `pass`: **`+25.0 pp`** (`50.0% → 75.0%`, `8/8` clean); DeepSeek Isoquant post-build self-review: **`+16.7 pp`** vs. Pass-1 (`0/7` regressions); HY4 post-build self-review: **`+8.4 pp`** (`0/7` regressions); **Negative control** (Muse 1.0 weak-reviewer self-review): **`-8.3 pp`** (`0/6` saved, broke `1` pass). |
| **Pruned Negative Results (L3 Retired)** | `v4.1` screens (`8` negative experiments) | Turn-1 `MODEL GUIDANCE:` Review shims hurt Muse 1.0 and HY4 by **`-18.8 pp`** each; Turn-1 Build checklist hurt Muse 1.0 by **`-37.5 pp`**; same-session `pass` audit gates hurt **`-6.3` to `-12.5 pp`**; cross-applying Muse's Build audit hurt DeepSeek (`-8.4 pp`) and collapsed HY4. |
| **Holdout Calibration & 4M-Context PoC** | `6` non-JS holdouts; `4` hard Build PoC scenarios | `muse-ember-1.1:free` scored `3/6 (50.0%)` on the new Rust/Elixir/Tailwind v4 holdouts (`62–103` turns). Turn-0 full-closure pre-hydration on 4M-context `subq/subq-savant-1.4` achieved **`85/87 (97.7%)`** hidden assertions (`11` turns, `0` `read` calls on Rust protocol hardening vs. `72` turns on Ember 1.1). |

---

## 4. Locked Confirmatory Design (`v5` vs. `v6`)

### 4.1 Single-Commit Paired A/B Structure
- **Control Arm (`v5`):** `SPEC_RUNTIME_MODEL_PROFILES=0` (common base harness, all six profile layers bypassed).
- **Treatment Arm (`v6`):** `SPEC_RUNTIME_MODEL_PROFILES=1` (exact same Git commit SHA, frozen 11-model `MODEL_PROFILES` in `harness/model-profiles.mjs`).
- **Execution Controls:** Dedicated multi-core Linux benchmark server, counterbalanced `v5`/`v6` pair ordering within the same UTC window, OS-enforced Linux Landlock LSM + pre-launch canary probes + `systemd-run --user --scope -p TasksMax=1024`, web search and nested subagents disabled globally, `1,800,000` ms per-cell timeout, `60,000` ms Layer 6 remaining-time floor.

### 4.2 Locked 11-Model Cohort & Role Assignment
- **9 Tuned Models:** `openai-codex/gpt-6.1-terra`, `isoquant/deepseek-v4.1-flash-1017-fast`, `deepseek/deepseek-flash`, `openrouter-muse-google-vertex/meta/muse-ember`, `openrouter-fireworks/tencent/hy4-flash`, `openrouter-alibaba/qwen/qwen4-35b-a3b`, `subq/subq-savant-1.4`, `openai-codex/gpt-6-luna`, `github-copilot/mai-code-2-flash`.
- **2 No-Op Internal Drift Controls (All-Null in `v6`):** `isoquant/glm-5.3-flash`, `openrouter-meta/meta/muse-ember-1.1:free`.
- Exact layer-by-layer overrides are frozen in [harness/model-profiles.mjs](./harness/model-profiles.mjs) and fixed USD/MTok rates in [config/pricing-catalog.json](./config/pricing-catalog.json).

### 4.3 Frozen Corpus & Three-Stratum Exposure Partition
- **Build (`20` scenarios × `3` repeats = `60` cells/model/arm):**
  - `Stratum A` (`6` scenarios): In-sample JavaScript/Node.js scenarios screened during `v4.1`.
  - `Stratum B` (`8` scenarios): Untouched in-domain JavaScript/Node.js scenarios.
  - `Stratum C` (`6` scenarios): Zero-exposure cross-domain holdouts — `2` Rust (systems protocol + 31-test Tokio async), `2` Elixir/OTP (ExUnit), `2` HTML/CSS → Tailwind v4 (6-gate deterministic Playwright + CSS-AST anti-gaming grader).
- **Review (`13` LLM-evaluated scenarios × `3` repeats = `39` cells/model/arm; `1` deterministic Tier-0 scenario excluded from LLM accuracy):**
  - `Stratum A` (`8` scenarios): Screened in `v4.1`.
  - `Stratum B` (`5` scenarios): Untouched in-domain.
  - Ground-truth class balance: `4` clean (`pass`) and `9` defective (`needs-fix`).
- **Total Confirmatory Scale:** `11` models × `99` scored cells × `2` arms = **`2,178` scored cells**.

---

## 5. Pre-Registered Metrics, Statistical Tests, and Deviation Policy

### 5.1 Primary Metrics & Cost Accounting
- **Dual Reporting:** Every headline table reports **Raw** (all finished, failed, timed-out, blocked, and invalid cells in denominator) and **Non-Blocked** rates (excluding verified external provider errors, with exact blocked counts disclosed).
- **Composite Workhorse Score:** `0.5 × Build Pass Rate + 0.5 × Non-Tier-0 Review Accuracy`.
- **Full Pass-Through Billing:** 100% of wall-clock latency, turns, tokens, and fixed-catalog USD cost from Layer 6 passes (second-opinion reviews, post-build reviews, and repairs) are summed into the parent cell. Cost is averaged over **all attempts (including failures)**, alongside **Cost per Accepted Build** (`total Build USD ÷ accepted builds`).
- **Integrity Screening:** Every confirmatory run is scanned for benchmark/verifier probing or reward hacking; main text reports official verifier grades alongside a sensitivity check scoring any flagged pass as a failure, plus a full run-outcome breakdown (`completed` / `failed` / `timed-out` / `blocked` / `invalid`).

### 5.2 Locked Statistical Pipeline (`analysis/stats.mjs` & `analysis/analyze.mjs`)
- **Fixed PRNG Seed:** `spec-gym-v5v6-bootstrap-20261209` (SHA-256 → `mulberry32`).
- **Confidence Intervals:** Two-level paired cluster bootstrap (`20,000` replicates, resampling scenarios at Level 1 and repeats within arms at Level 2).
- **Significance Tests:** Paired sign-flip permutation test over scenario-level mean differences (exact enumeration for $n \le 14$, `50,000` Monte Carlo assignments otherwise); Wilcoxon signed-rank robustness check for skewed costs.
- **Multiple-Comparison Families (Holm–Bonferroni):** `F1` = Fleet-wide pooled `v6 − v5` Build, Review, Workhorse; `F2` = Per-model Build (`k = 9` tuned) and Review (`k = 9` tuned); `F3` = Exposure strata (`5` strata).
- **Equivalence Testing (TOST):** 90% two-level cluster-bootstrap CI tested against `±3.0 pp` (accuracy) and `±10%` relative (cost) on the two no-op controls and any no-regression claim.
- **Power Disclosure:** With $M = 20$ Build and $M = 13$ Review scenarios per model, individual model 95% CIs span approximately `±10–18 pp`; small/moderate effects (`5–10 pp`) are evaluated primarily via fleet-wide pooled tests (`220` Build / `143` Review model-scenario pairs) and directional consistency.

### 5.3 Pre-Launch Engineering Gates & Post-Launch Deviation Rule
The following instrumentation fixes (identified during pre-execution harness code review) are explicitly permitted **before** locking the single confirmatory commit SHA:
1. Verifying observed session thinking levels (and confirming provider model-configuration `thinkingLevelMap` support for `:medium` on `tencent/hy4-flash` and `qwen4-35b-a3b` so silent clamping cannot occur).
2. Fixing first-pass diagnostic grader edge cases, failed second-opinion cell-outcome propagation, reviewer role labeling, first-report digest preservation, and portable `model_profile` metadata export.
3. Updating the Linux Landlock sandbox allowlist for the isolated Node.js runtime prior to clean Turn-0 pre-hydration follow-up runs.

Any change made **after** confirmatory execution begins—or any infrastructure retry policy applied to external API outages—will be disclosed in an explicit *Deviations from Pre-Registration* appendix in the final manuscript.

---

## 6. Planned Public Release & Anti-Contamination Boundary

Upon completion of `v5` and `v6`, this repository will publish: (1) `data/cells.jsonl` (`2,178` per-cell metric and billing records), (2) `data/traces.jsonl` (redacted per-turn structural event traces containing zero proprietary source code, diffs, or prompts), (3) `2–3` redacted paired `v5` vs. `v6` case studies (`data/case-studies/`), and (4) the regenerated statistical outputs from `analysis/analyze.mjs`.

Scored Spec Gym repository snapshots, hidden acceptance graders, review oracle patterns, and unredacted raw transcripts remain private to prevent training-data contamination, with audited read-only inspection available to peer reviewers under a non-redistribution agreement (`rmahoney@pathguided.com`).
