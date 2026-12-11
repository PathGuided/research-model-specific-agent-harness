# Pre-Registration Protocol: Three-Arm Confirmatory Evaluation of Universal vs. Model-Specific Agent Harnesses (`Vanilla Pi` → `PathGuided v7` → `PathGuided v8`)

**Protocol Version:** `v0.2-preregistration` *(Protocol Amendment to `v0.1-preregistration`)*  
**Date Locked (`v0.2`):** December 10, 2026  
**Original Pre-Registration (`v0.1`):** December 8–9, 2026 · Zenodo DOI [`10.5281/zenodo.24994648`](https://doi.org/10.5281/zenodo.24994648) *(2-arm `v5`/`v6`, commit `3f4470083`)*  
**Pinned Implementation Commit (`v0.2`):** `840684a80`  
**Author:** Ryan Mahoney (`rmahoney@pathguided.com`)  
**Affiliation:** PathGuided  
**Public Companion Repository:** `https://github.com/PathGuided/research-model-specific-agent-harness`  
**Status:** Locked prior to confirmatory `holdout` analysis of the 3-arm `Vanilla Pi / PathGuided v7 / PathGuided v8` cohort

---

## Protocol Amendment `v0.2` (2026-12-10, Commit `840684a80`)

Our original Zenodo pre-registration (`v0.1-preregistration`, [`10.5281/zenodo.24994648`](https://doi.org/10.5281/zenodo.24994648), commit `3f4470083`, preserved transparently in **Section 7** below) locked a 2-arm paired comparison (`v5` Uniform vs. `v6` Layered Adaptive) across 11 workhorse models. Prior to analyzing any confirmatory `holdout` data, `dev`-split pilot engineering (`343` live pilot cells, `2,705` Track D single-turn counterfactual habit probes, `90` review-execution cells, `56` Turn-1 seeding cells, `120` card-examples regrade cells, and `185` worked-example forks) and methodological review motivated five transparent protocol upgrades pinned into commit **`840684a80`**:

1. **Added a Stock Minimal-Harness Baseline (`Arm A — Vanilla Pi`):** Adding `harness_mode: "vanilla"` directly decomposes total harness value into **uniform structured scaffolding (`v7 − vanilla`)** and **model-specific adaptation (`v8 − v7`)** on the identical sandbox, models, and hidden graders.
2. **Promoted Strictly Model-Agnostic Wins into the `v7` Uniform Base:** Committed-diff `scopeGuard` and reference-validated `card-examples-gate` (`mode: "complete"`, max `1` refusal, `0` bytes when absent), native discovery tools (`--tools +grep,+find,+ls`) + YAML frontmatter stripping, and the SD-4 findingless `needs-fix` guard run identically in both `v7` and `v8`. Every remaining behavioral delta between `v7` and `v8` is strictly model-specific (plus zero-byte passive shadow trajectory telemetry).
3. **Replaced Retired `v6` Mechanisms with Empirically Validated `v8` Track 1 Mechanisms:** Unconditional Layer 6 multi-pass loops, `gpt-6.1-terra` Review `:medium`, and static Turn-0 `A3` batching cards (`0/8` counterfactual probes) were retired in favor of five `dev`-validated mechanism families: (i) deliberation calibration (`DeepSeek :high` provisional, `Luna :high` + `budgetDriftNudge`, `suppressBoundedReasoningBuild`), (ii) context geometry & Turn-1 seeding (`SubQ <80k` card-ranked `compactPrehydrate`; `DeepSeek` & `MAI` `seededBatchedTurn1 + turn1Inventory` — explicitly excluded on `HY4`), (iii) Track D zero-byte-when-silent mid-session `tool_result` habit guards, (iv) targeted Build completion guards (`realProducerGuard`, Terra `noSuccessorRefusal`), and (v) directional & execution-backed Review calibration (`ownRecord`, `demotedFindingIntercept`, `evidenceOnlyMode`, and Terra `review-run-or-retract`).
4. **Resolved All Pre-Confirmatory Infrastructure Defects:** Resolved Linux Landlock runtime binary allowlisting, isolated private grader `HOME` directories with `XDG_CONFIG_HOME` unset (`16/16` reference solutions verified passing `100%` of hidden checks), scoped `PI_CODING_AGENT_DIR` permissions, and added fair `qa-suites` / `expected_tier` handling for `vanilla` review.
5. **Pre-Registered a Follow-On `v8-mismatched` (Permuted-Profile) Negative Control:** Because `v8` activates targeted profiles across all 11 models (replacing `v6`'s two all-null controls on `muse-ember-1.1:free` and `glm-5.3-flash`), we pre-register a follow-on **permuted-profile negative control** applying the exact same `v8` mechanisms to deliberately inverted models to test the causal `Model × Intervention` interaction (`v8-matched > v7 > v8-mismatched`, Family `F4`).

Every confirmatory hypothesis, frozen `840684a80` profile registry ([harness/model-profiles.mjs](./harness/model-profiles.mjs)), verbatim prompt catalog ([harness/prompts.md](./harness/prompts.md)), fixed USD/MTok schedule ([config/pricing-catalog.json](./config/pricing-catalog.json)), run-conditions manifest ([config/run-conditions.json](./config/run-conditions.json)), and statistical pipeline ([analysis/stats.mjs](./analysis/stats.mjs), [analysis/analyze.mjs](./analysis/analyze.mjs), fixed seed `spec-gym-v7v8-bootstrap-20261211`) is locked in this `v0.2-preregistration` release prior to confirmatory `holdout` analysis. Zero partial in-flight confirmatory outcomes are reported here.

---

## 1. Central Hypothesis, Research Questions, and Falsification Criteria

### 1.1 Central Hypothesis (`v0.2`)
> *For contemporary workhorse models (`$0.00–$1.00/MTok` input) executing multi-file software implementation (**Build**) and clean-vs-defective diff verification (**Review**) under fixed wall-clock budgets, neither a bare stock coding loop (`Vanilla Pi`) nor a single uniform harness (`PathGuided v7`) is Pareto-optimal across the fleet. First, lean deterministic uniform scaffolding—scoped step contracts, clean native discovery tools, and zero-byte-when-silent completion gates (`v7`)—outperforms a bare stock harness (`Vanilla Pi`). Second, because distinct `(provider, model)` endpoints and roles exhibit opposite-sign sensitivities to deliberation effort, concision prompting, context geometry/Turn-1 seeding, mid-session tool habits, and review error bias, layering thin, exact-`(provider, model)`-keyed reactive adaptations (`PathGuided v8`) over `v7` improves fleet-wide Workhorse Score, latency, and cost efficiency without regressing unseen `holdout` tasks (Rust, Elixir/OTP, HTML-to-Tailwind v4, and unseen JS/Review commits).*

### 1.2 Pre-Registered Research Questions & Mapping

| ID | Research Question | Primary Endpoint & Pre-Registered Statistical Test |
| :---: | :--- | :--- |
| **RQ1** | On identical models, sandboxes, and hidden graders (`840684a80`), what is the statistically detectable effect of (a) lean uniform scaffolding (`v7 − vanilla`) and (b) exact-`(provider, model)`-keyed adaptation (`v8 − v7`, plus total `v8 − vanilla`) on Build pass rate, LLM Review accuracy, Workhorse Score, p50 wall time, and cost per accepted task? | Fleet-wide pooled & per-model paired contrasts (`v7 − vanilla`, `v8 − v7`, `v8 − vanilla`); two-level paired cluster bootstrap 95% CI (`20,000` replicates) + paired sign-flip permutation test (`50,000` assignments), Holm–Bonferroni corrected (`F1`, `F2`); Wilcoxon signed-rank cost/latency checks; Cost per Accepted Build. |
| **RQ2** | Do identical harness levers (reasoning effort, `BOUNDED_REASONING_PROMPT`, Turn-1 batched seeding, mid-session tool guards, and Review verification gates) produce opposite-sign and role-asymmetric effects across models, proving a causal `Model × Intervention` interaction? | Completed `v3 → v4`, `v4.1`, and `dev`-split opposite-sign evidence (`L2`, Turn-1 Seed on DS/MAI vs. HY4, `run-or-retract` on Terra vs. MAI), confirmatory 3-arm per-model profiles, and planned post-cohort **`v8-mismatched` negative control** (`v8-matched > v7 > v8-mismatched`, Family `F4`). |
| **RQ3** | Do `v8` profiles calibrated strictly on the `7` `dev` Build and `6` `dev` Review scenarios generalize without regression to the `13` `holdout` Build scenarios (including `5` zero-exposure non-JS cross-domain holdouts in Rust, Elixir/OTP, and HTML-to-Tailwind v4) and `7` `holdout` LLM Review scenarios? | Split/domain pooled paired contrasts (`dev` vs. `holdout`; Build JS historically screened vs. strict zero-exposure JS vs. strict zero-exposure non-JS; Review `dev` vs. `holdout`), two-level cluster bootstrap 95% CIs, and Holm-corrected permutation tests (`F3`). |
| **RQ4** | Do (a) a single minor version bump across providers (`meta/muse-ember` 1.0 on Vertex vs. `meta/muse-ember-1.1:free` on Meta) and (b) two providers serving the same model family (`deepseek/deepseek-flash` Official vs. `isoquant/deepseek-v4.1-flash-1017-fast`) diverge sharply enough in error profiles and wire-protocol behavior to invalidate family-wildcard harnesses? | Matched generational (`Ember 1.0` vs. `1.1:free`) and cross-provider (`DeepSeek Official` vs. `Isoquant`) 3-arm confirmatory comparisons, paired with completed `v4` generational sweep and live wire-protocol probes. |
| **RQ5** | How do serving-layer anomalies—multi-pool KV-cache fragmentation, an `~80k+` decode cliff (`180–273 → 16–52 tok/s`), and bimodal time-of-day serving windows (`~55` vs. `~150–274 tok/s`)—distort coding-agent benchmarks, and how do `<80k` card-ranked `compactPrehydrate` and interleaved scheduling resolve them? | Interleaved 3-arm `subq/subq-savant-1.4` latency, decode speed, turn count, KV-cache break rate, and pass rate across `dev` and `holdout`. |

### 1.3 Falsification Criteria
Our central hypothesis will be **falsified** (or explicitly narrowed) if any of the following occur in the confirmatory cohort:
1. **No uniform scaffolding lift (`v7 − vanilla`):** `PathGuided v7` fails to improve Workhorse Score or efficiency over `Vanilla Pi`, supporting the bare-shell hypothesis for workhorse models.
2. **No individualized adaptation lift (`v8 − v7`):** Fleet-wide pooled `v8 − v7` fails to improve either Workhorse Score or latency/cost efficiency without accuracy regression under Holm-corrected permutation testing (`F1`), or degrades Cost per Accepted Build across the majority of models.
3. **Overfitting to `dev`:** `v8 − v7` gains appear solely on `dev` while unseen `holdout` (especially strict zero-exposure JS and non-JS Rust/Elixir/Tailwind v4 holdouts) shows net negative paired deltas (`F3`).
4. **Failure of causal `Model × Intervention` specificity (`F4`):** In the planned follow-on negative control, `v8-mismatched` performs at least as well as `v8-matched` (violating `v8-matched > v7 > v8-mismatched`).
5. **Control or provisional non-inferiority failure:** The Build near-control (`openrouter-alibaba/qwen/qwen4-35b-a3b`) exhibits systematic `v8 − v7` Build divergence outside TOST equivalence (`±3.0 pp`), indicating unresolved arm-scheduling or instrumentation confounding; or provisional `DeepSeek :high` fails `holdout` non-inferiority vs. `:max` (triggering pre-specified rollback of `DeepSeek` Build thinking to `:max` while preserving the rest of the `v8` profile).

---

## 2. Locked Confirmatory Design (`840684a80`): Three-Arm Interleaved Ladder

### 2.1 Arm Definitions (Single Commit `840684a80`)
All three arms execute from the exact same frozen commit (`840684a80`) inside identical OS-sandboxed workspaces and hidden post-run graders:

- **Arm A — `Vanilla Pi` (`harness_mode: "vanilla"`):** Stock Pi CLI (`1.9.1`, `--print --mode json --no-extensions --no-mcp --no-skills --no-prompt-templates`) with built-in coding tools (`read, bash, edit, write, grep, find, ls` for Build; read-only `read, bash, grep, find, ls` for Review), zero `spec-runtime` or PathGuided extensions, zero Turn-1 pre-hydration, zero `SPEC_RUNTIME_*` variables, and a direct task prompt delivering the same step subspec or diff range. Graded by the identical hidden graders (skipping only PathGuided-specific handoff receipt and `expected_tier` checks).
- **Arm B — `PathGuided v7` Uniform Base (`harness_mode: "pathguided"`, `SPEC_RUNTIME_MODEL_PROFILES=0`):** Strictly model-agnostic structured engineering harness organized into **four universal pillars**, with **zero** model-specific overrides, zero seeded Turn-1 batches, zero Track D habit guards, zero shadow trajectory / Memcached dependency, and zero KV-cache breaks:
  1. **Scoped Contracts & Clean Native Tool Surface:** Structured step/review contracts, uniform Turn-1 context pack, native discovery tools (`--tools +grep,+find,+ls`), YAML frontmatter stripping on context files, and managed handoff tools (`spec_complete`, `spec_stage_complete`). Web search and nested subagents disabled globally.
  2. **Deterministic Build Completion Gates (`baseBuildCompletionGatesFor`):** Two zero-harm universal checks active identically in `v7` and `v8`: **`scopeGuard`** (committed-diff scope & lockfile hygiene) and **`card-examples-gate`** (`mode: "complete"`, max `1` refusal, `0` bytes when absent; runs reference-validated worked examples staged read-only in a scrubbed 7-var env with cleanup before grading).
  3. **Structured Review Handoff, Tier-0 Gate & SD-4 Integrity:** Deterministic Tier-0 pre-review verification (`qa-suites` blocked before any LLM call) plus the **SD-4 findingless `needs-fix` refusal** preventing malformed empty rejections.
  4. **Uniform Runtime Ergonomics & Sandboxing:** Shared `BOUNDED_REASONING_PROMPT`, overlapping-edit folding (`edit-ergonomics`), uniform `context-optimizer`, and OS-enforced Linux Landlock LSM + `systemd-run --user --scope -p TasksMax=1024` + private isolated grader `HOME`.
- **Arm C — `PathGuided v8` Model-Specific (`harness_mode: "pathguided"`, `SPEC_RUNTIME_MODEL_PROFILES=1`, `SPEC_RUNTIME_V8_ARM=v8`):** Identical commit (`840684a80`) and `v7` base gates with exact-`(provider, model)`-keyed `MODEL_PROFILES` active ([harness/model-profiles.mjs](./harness/model-profiles.mjs)). All Track 2 opt-in experimental flags (`tokenRadar`, `mutationOracle`, `stateHud`, `frontloadedProbes`, `diffCoverageGuard`, `trajSnap`, `falseTestCtrl`, `tier0Live`, `batchingCard`, `snapGate`) remain strictly **`false` / `null`** in default `v8`.

### 2.2 Execution Controls & Interleaved Scheduling
- **Host & Verified Runtime Environment:** Dedicated multi-core Linux benchmark server (`pi 1.9.1`, `node 24.21.0`, `fd 10.5.2`, `mergiraf 0.20.0`, local Memcached `127.0.0.1:11211` used exclusively for `v8` passive shadow trajectory; zero Memcached dependency in `vanilla` and `v7`).
- **Interleaved Single-Turnstile Rotation:** `Arm A (vanilla) → Arm B (v7) → Arm C (v8)` alternating per scenario and repeat across **9 provider-isolated lanes**, neutralizing bimodal time-of-day provider throughput shifts and congestion drift across arms.
- **Confinement & Budgets:** Linux Landlock LSM filesystem allowlist + pre-launch canary probe + ephemeral cgroupv2 (`TasksMax=1024`), isolated private grader `HOME` with `XDG_CONFIG_HOME` unset, OpenRouter `allow_fallbacks: false`, web search and nested subagents disabled globally, `1,800,000` ms per-cell timeout.

---

## 3. Five `v8` Mechanism Families & Locked 11-Model Profile Matrix (`840684a80`)

All `v8` defaults below were derived exclusively from completed `dev`-split pilots (zero `holdout` tuning) and are frozen in [harness/model-profiles.mjs](./harness/model-profiles.mjs) with verbatim wording in [harness/prompts.md](./harness/prompts.md).

### 3.1 Five Validated `v8` Mechanism Families

| Family | Layer / Mechanism | Active `v8` Defaults & Design Rule |
| :--- | :--- | :--- |
| **1. Deliberation Calibration** | `L1` / `L2` | `DeepSeek` Build `:high` *(provisional pending `holdout` non-inferiority)* + `suppressBoundedReasoningBuild: true`; `Luna` Build `:high` + `budgetDriftNudge` (`60%` budget); reverted `Terra` (`:high`) and `Ember 1.0` (`:max`) Review back to native ceilings. |
| **2. Context Geometry & Turn-1 Priming** | `L4` + Seeded Turn 1 | `SubQ`: `widenSmallReads` (`1st ≤1500L`), `skipContextOptimizer`, `<80k` (`≤220 KB` / `≤78k` tok) card-ranked `compactPrehydrate` + `seededBatchedTurn1`; `DeepSeek` (Iso + Off) & `MAI`: `seededBatchedTurn1` + checkout-relative `turn1Inventory` (provider-safe tool-call IDs). **Explicitly OFF on `HY4`** (killed after `-25.0 pp` JS pass & `+44.3%` Rust wall `dev` regression). |
| **3. Mid-Session Habit Guards (Track D)** | `L5` (`tool_result` hooks) | **Zero bytes & zero KV-cache breaks when silent;** strictly checkout-relative paths; replaces killed `A3` static batching cards (`0/8`): `shellPatchGuard` (cooldown `2`, cap `2`), `serialLookupStop` (cooldown `4`, cap `2`, `≥3` consecutive lone explore turns), `missingPathGuard` (cooldown `3`, cap `2`, `ENOENT`), `editAnchorGuard` (cooldown `2`, cap `3`, `edit` mismatch). |
| **4. Targeted Build Completion Guards & Shadow Telemetry** | `L5` Build | `realProducerGuard` (8 workhorses — catches tests mocking card-named in-repo producers, `0/213` `dev` false bounces); `noSuccessorRefusal` (`L5-B2`, Terra only — refuses discretionary early checkpoints with `prodEditsCount ≤ 1` and `<35%` budget); passive shadow trajectory (`trajectory: true`, `tier0Shadow: true`, `0` bytes injected). |
| **5. Directional & Execution-Backed Review Calibration** | `L5` Review | Fires **at most once** at `spec_stage_complete`. **Design Rule #8:** `ownRecord` counts are computed strictly from frozen `v7` `dev` Review baseline JSON via `SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE` (never `holdout`). Over-passers (`Ember 1.0/1.1`, `HY4`, `Qwen4`, `GLM`): `ownRecord(over-pass)` + `demotedFindingIntercept` (suppresses `v6` `secondOpinionOnPass` on Ember 1.0); pedantry over-rejecters (`Luna`, `MAI`): `ownRecord(over-reject)` (replaces MED challenge on MAI) + `evidenceOnly(over-reject)`; factual-hallucination over-rejecter (`Terra`): **`review-run-or-retract`** (fires once on runnable code `needs-fix` when `execCommands === 0`, skipping non-executable docs/configs/styles and pure static TS type findings); `DeepSeek`: `demotedFindingIntercept` + `evidenceOnly(trace-production)` (never challenges code rejections); `SubQ`: `demotedFindingIntercept`. |

### 3.2 Locked 11-Model `v8` Profile Matrix (`840684a80`)

| # | Exact `provider/model` Key | Build Effort (`v8`) | Build `v8`-Only Active Mechanisms *(on top of `v7` base gates + shadow trajectory)* | Review Effort (`v8`) | Review `v8` Active Mechanisms | Study Role |
| :-: | :--- | :---: | :--- | :---: | :--- | :--- |
| 1 | `openai-codex/gpt-6.1-terra` | Native (`:high`) | `noSuccessorRefusal` (`L5-B2`) | Native (`:high`) | `runOrRetract` *(suppresses `v6` MED challenge)* | Mid-tier anchor; factual-hallucination Review |
| 2 | `isoquant/deepseek-v4.1-flash-1017-fast` | `:high` *(prov.)* | `suppressBoundedReasoningBuild`, `seededBatchedTurn1`, `turn1Inventory`, `realProducerGuard`, `shellPatchGuard`, `serialLookupStop`, `missingPathGuard`, `editAnchorGuard` | Native (`:max`) | `demotedFindingIntercept`, `evidenceOnly(trace-production)` | Natural Exp. #2 (Isoquant) |
| 3 | `deepseek/deepseek-flash` | `:high` *(prov.)* | Identical to `isoquant/deepseek-v4.1-flash-1017-fast` | Native (`:max`) | Identical to `isoquant/deepseek-v4.1-flash-1017-fast` | Natural Exp. #2 (Official) |
| 4 | `openrouter-muse-google-vertex/meta/muse-ember` | Native (`:max`) | `realProducerGuard`, `shellPatchGuard`, `missingPathGuard`, `editAnchorGuard` | Native (`:max`) | `ownRecord(over-pass)`, `demotedFindingIntercept` *(suppresses `v6` 2nd-opinion)* | Natural Exp. #1 (Gen 1.0 Vertex) |
| 5 | `openrouter-meta/meta/muse-ember-1.1:free` | Native (`:max`) | `realProducerGuard`, `shellPatchGuard`, `missingPathGuard`, `editAnchorGuard` *(primary)* | Native (`:max`) | `ownRecord(over-pass)`, `demotedFindingIntercept` | Natural Exp. #1 (Gen 1.1 Meta, `$0.00`) |
| 6 | `openrouter-fireworks/tencent/hy4-flash` | `:high` *(cap)* | `realProducerGuard`, `serialLookupStop` *(primary)*, `missingPathGuard`, `editAnchorGuard` *(Turn-1 Seed **OFF**)* | `:high` *(cap)* | `ownRecord(over-pass)`, `demotedFindingIntercept` | Opposite-sign Turn-1 Seed exclusion |
| 7 | `openrouter-alibaba/qwen/qwen4-35b-a3b` | Native (`:xhigh`) | **Build near-control:** shadow trajectory only (`0` Build interventions) | Native (`:xhigh`) | `ownRecord(over-pass)`, `demotedFindingIntercept` | Build near-control; Review over-pass |
| 8 | `subq/subq-savant-1.4` | Native (`:max`) | `widenSmallReads` (`1st ≤1500L`), `skipContextOptimizer`, `compactPrehydrate (<80k)`, `seededBatchedTurn1`, `realProducerGuard` | Native (`:max`) | `demotedFindingIntercept` | 4M-window / `~80k` cliff study |
| 9 | `openai-codex/gpt-6-luna` | `:high` | `budgetDriftNudge (60%)` | Native (`:max`) | `ownRecord(over-reject)`, `evidenceOnly(over-reject)` | Overthinking Build; pedantry Review |
| 10 | `isoquant/glm-5.3-flash` | Native (`:max`) | `realProducerGuard`, `missingPathGuard`, `editAnchorGuard` | Native (`:max`) | `ownRecord(over-pass)`, `demotedFindingIntercept` | Budget workhorse |
| 11 | `github-copilot/mai-code-2-flash` | Native (`:max`) | `seededBatchedTurn1`, `turn1Inventory`, `realProducerGuard`, `missingPathGuard` *(primary)*, `editAnchorGuard` | Native (`:max`) | `ownRecord(over-reject)` *(replaces MED)*, `evidenceOnly(over-reject)` | Pedantry Review; Turn-1 Seed win |

---

## 4. Frozen Corpus & Strict `holdout` Isolation (`840684a80`)

| Role & Split | Scenarios ($M$) | Repeats ($R$) | Cells / Model / Arm | Domains & Grading | Exposure Audit |
| :--- | :---: | :---: | :---: | :--- | :--- |
| **Build — `dev` Split** | `7` | `3` | `21` | `6` JS/Node.js + `1` Rust (`cargo test`) | In-sample (`v8` `dev` pilots) |
| **Build — `holdout` Split (JS, hist. `v4.1`)** | `4` | `3` | `12` | `4` JS/Node.js hidden test suites | Zero `v8` exposure; historically screened in `v4.1` (disaggregated in `F3`) |
| **Build — `holdout` Split (JS, strict zero-exp.)** | `4` | `3` | `12` | `4` JS/Node.js hidden test suites | Strict zero exposure across `v4.1` and `v8` |
| **Build — `holdout` Split (Non-JS Cross-Domain)** | `5` | `3` | `15` | `1` Rust Tokio async (`31` tests), `2` Elixir/OTP (ExUnit), `2` HTML→Tailwind v4 (6-gate Playwright + CSS-AST anti-smuggling) | Strict zero exposure across `v4.1` and `v8` |
| **Build Total** | **`20`** | **`3`** | **`60`** | 4 stacks; hidden post-run graders | `7` `dev` / `13` `holdout` (`9` strict zero-exposure) |
| **Review — `dev` Split** | `6` | `3` | `18` | `1` clean (`pass`) + `5` defective (`needs-fix`) JS/TS diffs | In-sample (`v8` `dev` pilots & Design Rule #8) |
| **Review — `holdout` Split** | `7` | `3` | `21` | `3` clean (`pass`) + `4` defective (`needs-fix`) JS/TS diffs | Zero `v8` exposure |
| **Review Total (Non-Tier-0 LLM)** | **`13`** | **`3`** | **`39`** | **`4` clean (`pass`), `9` defective (`needs-fix`)** | `6` `dev` / `7` `holdout` |
| *Deterministic Tier-0 Gate (Reported Separately)* | *`1`* | *`3`* | *`3`* | *`qa-suites` (`holdout`, `requires_llm: false`, `0` model calls in `v7`/`v8`; `vanilla` lacks Tier-0 deterministic gating and is reported separately)* | *Excluded from LLM Review denominator* |
| **Scored Confirmatory Total** | **`33`** | **`3`** | **`99`** | **`3,267` scored cells** (`11` models × `3` arms × `99`; **`3,366` total cells** incl. `qa-suites`) | — |

**Strict `holdout` Isolation:** All `13` Build `holdout` scenarios, `7` LLM Review `holdout` scenarios, and `qa-suites` remained quarantined throughout `v8` development. Runtime directional `ownRecord` counts are derived solely from the frozen `v7` `dev` Review baseline (`SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE`).

---

## 5. Planned Follow-On Negative Control: `v8-mismatched` (Permuted-Profile Arm)

To isolate the causal **`Model × Intervention` interaction** directly—testing whether `v8` outperforms `v7` because interventions are *matched* to each model's measured failure modes rather than merely adding generic guardrails—we pre-register a follow-on **`v8-mismatched`** arm executing the exact same `840684a80` mechanisms under deliberately inverted model assignments:

| Target Model(s) | Matched `v8` Assignment | Deliberately Inverted `v8-mismatched` Assignment | Expected Failure Mode Tested |
| :--- | :--- | :--- | :--- |
| `gpt-6-luna` · `mai-code-2-flash` | `ownRecord(over-reject)` + `evidenceOnly(over-reject)` | **`ownRecord(over-pass)`** + `demotedFindingIntercept` *(and `runOrRetract` replacing `ownRecord` on MAI/Luna)* | Pushes pedantic reviewers toward more clean-PR false rejects; `runOrRetract` confirms hypothetical-input pedantry instead of retracting |
| `muse-ember` 1.0 · `hy4-flash` · `qwen4-35b-a3b` · `glm-5.3-flash` | `ownRecord(over-pass)` + `demotedFindingIntercept` | **`ownRecord(over-reject)`** | Amplifies rubber-stamping on defective diffs |
| `hy4-flash` | `seededBatchedTurn1: false`, `turn1Inventory: false` | **`seededBatchedTurn1: true` + `turn1Inventory: true`** *(swapped off DeepSeek/MAI onto HY4)* | Replicates HY4's `-25 pp` JS pass & `+44.3%` Rust wall regression while removing DeepSeek/MAI's speedup |
| `hy4-flash` · `muse-ember` 1.0 | `suppressBoundedReasoningBuild: false` | **`suppressBoundedReasoningBuild: true`** *(swapped off DeepSeek onto HY4/Ember 1.0)* | Replicates `-8.3 pp` Build regression on HY4/Ember 1.0 while removing DeepSeek's `+16.6 pp` lift |

- **Pre-Registered Causal Interaction Hypothesis (Family `F4`):** **`v8-matched > v7 > v8-mismatched`** on Workhorse Score and efficiency, tested via paired sign-flip permutation and difference-in-differences interaction (`(v8-matched − v7) − (v8-mismatched − v7) > 0`).

---

## 6. Pre-Registered Metrics, Statistical Pipeline, and Deviation Policy (`v0.2`)

### 6.1 Primary Metrics & Full-Attempt Cost Accounting
- **Dual Denominator Reporting:** Every headline table reports both **Raw** (all finished, failed, timed-out, blocked, and invalid cells in denominator) and **Non-Blocked (NB)** rates alongside exact blocked/invalid counts.
- **Composite Workhorse Score:** `0.5 × Build Pass Rate + 0.5 × Non-Tier-0 LLM Review Accuracy` (`qa-suites` reported separately).
- **Fixed-Catalog Full-Attempt Cost Accounting:** Every cell is priced from raw token counts using the frozen schedule in the [preregistered pricing catalog](https://github.com/PathGuided/research-model-specific-agent-harness/blob/v0.2-preregistration/config/pricing-catalog.json) (reasoning tokens billed at output rate; notional public API rates for subscription routes; `$0.00` for `muse-ember-1.1:free`), averaged over **all attempts (including failures)** alongside **Cost per Accepted Build** (`total Build USD ÷ accepted builds`).
- **Integrity Screening:** Every confirmatory run is scanned for verifier probing or reward hacking; official grades are reported alongside a sensitivity check scoring any flagged pass as a failure, plus a full run-outcome breakdown (`completed` / `failed` / `timed-out` / `blocked` / `invalid`).

### 6.2 Locked Statistical Pipeline ([analysis/stats.mjs](./analysis/stats.mjs) & [analysis/analyze.mjs](./analysis/analyze.mjs))
- **Fixed PRNG Seed (`v0.2`):** `spec-gym-v7v8-bootstrap-20261211` (SHA-256 → `mulberry32`).
- **Confidence Intervals:** Two-level paired cluster bootstrap (`20,000` replicates, resampling scenarios at Level 1 and repeats within arms at Level 2).
- **Hypothesis Tests:** Two-sided paired sign-flip permutation test over scenario-level mean differences (exact enumeration for $n \le 14$, `50,000` Monte Carlo assignments otherwise), plus Wilcoxon signed-rank robustness checks for skewed costs and wall-clock latencies.
- **Pre-Registered Holm–Bonferroni Families (`F1`–`F4`):**
  - **`F1` (Primary Fleet Contrasts):** Fleet-wide pooled `v7 − vanilla`, `v8 − v7`, and `v8 − vanilla` across Build, Review, Workhorse Score, p50 Wall Time, and Mean Cost.
  - **`F2` (Per-Model Contrasts):** Per-model Build (`k = 11`) and Review (`k = 11`) contrasts for `v8 − v7` and `v8 − vanilla`.
  - **`F3` (Generalization & Domain Contrasts):** `dev` vs. `holdout` contrasts and Build JS (historically screened vs. strict zero-exposure) vs. non-JS cross-domain `holdout` contrasts.
  - **`F4` (Follow-On Negative Control):** `v8-matched` vs. `v8-mismatched` (and `v8-mismatched` vs. `v7`) interaction contrasts.
- **Equivalence / Non-Inferiority Testing (TOST):** 90% two-level cluster-bootstrap CI tested against `±3.0 pp` (accuracy) and `±10%` relative (cost) on the Build near-control (`qwen4-35b-a3b`), provisional `DeepSeek :high` `holdout` non-inferiority, and any no-regression claim.
- **Power Disclosure:** With $M = 20$ Build and $M = 13$ Review scenarios per individual model ($R = 3$), single-model 95% CIs span approximately `±10–18 pp`; individual models are well-powered for large targeted shifts (`≥20 pp`) and continuous latency/cost reductions (`-20%` to `-60%`), while moderate accuracy lifts (`4–10 pp`) are evaluated primarily via fleet-wide pooled paired tests (`220` Build / `143` Review model-scenario pairs) and directional consistency across splits.

### 6.3 Post-Launch Deviation Policy
Any infrastructure retry policy applied to external API outages or any change made after `840684a80` execution begins will be disclosed transparently in an explicit *Deviations from Pre-Registration* appendix in the final manuscript.

---

## 7. Historical Record: Original `v0.1-preregistration` (Zenodo `10.5281/zenodo.24994648`)

For full scientific transparency, we preserve the provenance of our initial pre-registration without rewriting history:

- **Tag & Archive:** `v0.1-preregistration` · Zenodo DOI [`10.5281/zenodo.24994648`](https://doi.org/10.5281/zenodo.24994648) · Locked **December 8–9, 2026** (internal commit `3f4470083`, companion repo commit `1d74986`).
- **Original Design:** 2-arm paired A/B (`v5` Uniform `SPEC_RUNTIME_MODEL_PROFILES=0` vs. `v6` Six-Layer Adaptive `SPEC_RUNTIME_MODEL_PROFILES=1`) across `11` models (`9` tuned + `2` all-null no-op drift controls: `isoquant/glm-5.3-flash` and `openrouter-meta/meta/muse-ember-1.1:free`), `2,178` scored cells (`20` Build + `13` Review × `R=3`), fixed PRNG seed `spec-gym-v5v6-bootstrap-20261209`, Holm families `F1`–`F3`.
- **Exploratory Evidence Motivating `v0.1` (Retained in Study):** `v3 → v4` reasoning-effort crossover (`+2.6` to `+15.4 pp` vs. `-4.9` to `-8.6 pp`), `meta/muse-ember` 1.0 → `1.1:free` generational sweep (`+41.0 pp` Review at `$0.00`), `v4.1` opposite-sign `BOUNDED_REASONING_PROMPT` ablation (`+16.6 pp` on DeepSeek across 2 providers vs. `-8.3 pp` on HY4 and Muse 1.0), `v4.1` Muse 1.0 2×2 factorial (`+20.9 pp`), retired Layer 3 Turn-1 `MODEL GUIDANCE:` shims (`-18.8` to `-37.5 pp`), and initial 6-scenario non-JS calibration + 4M-context SubQ PoC.
- **What Changed in `v0.2` (Commit `840684a80`, Prior to Confirmatory `holdout` Analysis):** Enumerated item-by-item in **Protocol Amendment `v0.2`** at the top of this document (`Vanilla Pi` third arm, `v7` base gate promotion, Track 1 `v8` mechanism upgrades replacing retired `v6` loops/caps, resolved Landlock + grader `HOME` hygiene, and planned `v8-mismatched` negative control).

---

## 8. Planned Public Release & Anti-Contamination Boundary

Upon completion of the 3-arm confirmatory cohort (`840684a80`), this repository will publish: (1) `data/cells.jsonl` (`3,267` scored records + `99` `qa-suites` Tier-0 records), (2) `data/traces.jsonl` (redacted per-turn structural event traces containing zero proprietary source code, diffs, or prompts), (3) `2–3` redacted paired case studies (`data/case-studies/`), and (4) regenerated statistical outputs from `analysis/analyze.mjs`.

Scored Spec Gym repository snapshots, hidden acceptance graders, review oracle patterns, and unredacted raw transcripts remain private to prevent training-data contamination, with audited read-only inspection available to qualified peer reviewers under a non-redistribution agreement (`rmahoney@pathguided.com`).
