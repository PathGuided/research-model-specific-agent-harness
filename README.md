# Neither Cage Nor Bare Shell: Universal vs. Model-Specific Agent Harnesses for Workhorse Software Engineering

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.24994648.svg)](https://doi.org/10.5281/zenodo.24994648)

> **Status — Archived (Study 1 / Spec Gym v1, Superseded):** This repository preserves the archived pre-registration (`v0.1-preregistration`, `v0.2-preregistration`) and companion `pi-workhorse-v0.1.0` release linked to Zenodo ([Concept DOI `10.5281/zenodo.24994647`](https://doi.org/10.5281/zenodo.24994647)). During validation, grading and difficulty-calibration flaws were identified in the v1 benchmark, triggering a complete benchmark rebuild (**Spec Gym v2**) and harness refactor. The v1 confirmatory dataset was therefore withdrawn rather than published here, and ongoing research has moved to the rebuilt v2 study. The historical pre-registration tags remain intact for provenance.

**Companion Artifact Repository — PathGuided Research**  
**Author:** Ryan Mahoney (`rmahoney@pathguided.com`)  
**Repository:** `https://github.com/PathGuided/research-model-specific-agent-harness`  
**Archived Zenodo Releases (Study 1 / v1):** `v0.1-preregistration` ([`10.5281/zenodo.24994648`](https://doi.org/10.5281/zenodo.24994648)) · `v0.2-preregistration` ([`10.5281/zenodo.25079003`](https://doi.org/10.5281/zenodo.25079003)) · `pi-workhorse-v0.1.0` ([`10.5281/zenodo.25097042`](https://doi.org/10.5281/zenodo.25097042))  
**Status:** Archived / Superseded by Spec Gym v2 (original `v0.2-preregistration` locked at commit `840684a80` — see [PREREGISTRATION.md](./PREREGISTRATION.md))

---

## Overview

This repository accompanies our empirical study of coding-agent harness design across **11 contemporary workhorse models** (`$0.035–$1.00/MTok` input, all priced at published API list rates) executing real multi-file software implementation (**Build**: `20` scenarios = `7` `dev` + `13` `holdout` across JavaScript/Node.js, Rust, Elixir/OTP, and HTML-to-Tailwind v4) and pull-request verification (**Review**: `13` LLM-evaluated scenarios = `6` `dev` + `7` `holdout`, plus `1` deterministic Tier-0 `qa-suites` gate reported separately) at `R = 3` repeats (**`3,267` scored confirmatory cells**, `3,366` total cells) along a single-commit interleaved **3-arm ladder**:

1. **Arm A — `Vanilla Pi` (`harness_mode: "vanilla"`):** Bare stock Pi CLI (`1.9.1`) with built-in coding/review tools, zero PathGuided extensions, and identical sandboxing and hidden graders.
2. **Arm B — `PathGuided v7` (`SPEC_RUNTIME_MODEL_PROFILES=0`):** Lean, strictly model-agnostic uniform structured harness (4 universal pillars: scoped contracts + native `grep`/`find`/`ls`, `scopeGuard` + `card-examples-gate`, Tier-0 + SD-4 review integrity, and uniform edit/context/sandbox ergonomics).
3. **Arm C — `PathGuided v8` (`SPEC_RUNTIME_MODEL_PROFILES=1`, `SPEC_RUNTIME_V8_ARM=v8`):** Identical commit (`840684a80`) and `v7` base gates plus thin, exact-`(provider, model)`-keyed reactive adaptations across five `dev`-validated families (deliberation calibration, context geometry & Turn-1 seeding, Track D zero-byte-when-silent `tool_result` habit guards, targeted Build completion guards, and directional/execution-backed Review calibration including `review-run-or-retract`).

Our central finding is that for workhorse models, **neither a bare shell nor a one-size-fits-all scaffold is Pareto-optimal**:

- Static start-of-session behavioral prescriptions (`MODEL GUIDANCE:` shims `-18.8` to `-37.5 pp`; `A3` self-knowledge batching cards `0/8` counterfactual probes) fail and are retired in favor of zero-byte-when-silent reactive `tool_result` and commit-boundary guards.
- Identical global choices—reasoning effort tier, a 3-sentence concise-reasoning prompt (`CONCISE REASONING:`), Turn-1 batched seeding (`DeepSeek`/`MAI` `-26%` wall vs. `HY4` `-25 pp` JS pass & `+44%` Rust wall), and Review verification levers (`Terra` `review-run-or-retract` vs. `MAI`/`Luna` `ownRecord`)—produce **opposite-sign effects** across model families, roles, checkpoint releases (`meta/muse-ember` 1.0 → `1.1:free`, `+41.0 pp` Review at `$0.00`), and even providers serving the same weights (`DeepSeek Official` vs. `Isoquant`).
- Every model-specific override sits behind an explicit binary switch (`SPEC_RUNTIME_MODEL_PROFILES=0|1`) keyed strictly by exact `provider/model` (never family wildcards), paired with a pre-registered follow-on **`v8-mismatched`** permuted-profile negative control (`v8-matched > v7 > v8-mismatched`).

**Try the interventions yourself.** [`pi-package/`](./pi-package/README.md) applies them to your
own [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) sessions:
`pi install git:github.com/PathGuided/research-model-specific-agent-harness`. It includes a
one-minute demo that needs no API key and a script that compares the three arms on your own tasks.

---

## What Is Open vs. What Stays Private (Anti-Contamination Policy)

To maximize scientific verifiability and practitioner reuse **without leaking benchmark tasks or hidden graders into future model training scrapes**, this release follows a strict boundary:

| Category | Publicly Released Here | Held Private (Anti-Contamination) |
| :--- | :--- | :--- |
| **Harness Logic & Prompts** | Standalone `840684a80` `MODEL_PROFILES` registry (`harness/model-profiles.mjs`), Layer 4 read widener (`harness/read-widener.mjs`), verbatim `v7`/`v8`/Track D/Review prompts & retired shims (`harness/prompts.md`), unit tests | Full proprietary PathGuided software-factory orchestration |
| **Configuration & Pricing** | Complete 3-arm run-conditions manifest (`config/run-conditions.json`) and unified fixed USD/MTok pricing catalog (`config/pricing-catalog.json`) | Private API credentials and internal host infrastructure |
| **Benchmark Results & Traces** | Complete per-cell outcomes, timings, token/cache/cost & gate telemetry (`data/cells.jsonl`), **redacted structural event traces** (`data/traces.jsonl`: per-turn tool types, byte/line counts, tokens, cache hits, `v8_intervention` triggers — zero source/diffs), and **2–3 redacted paired case studies** (`data/case-studies/`) | Scored Spec Gym repository fixtures, hidden unit/integration/ExUnit/Cargo/Playwright graders, review oracle patterns, and unredacted raw transcripts |
| **Intervention Catalog & Specimen** | Plain-language catalog of every `v7` and `v8` intervention with verbatim texts (`docs/interventions-catalog.md`); one complete Build step contract as received by the builder, with three identifiers renamed (`specimens/sandbox-worker-protocol-hardening/`) | Starting source, reference solution, and hidden tests for the specimen task |
| **Try the Interventions** | Standalone Pi package that applies the universal guards and the exact per-model profiles in your own Pi sessions, with a no-key demo and a three-arm comparison runner for your own tasks (`pi-package/`) | — (interventions that need the PathGuided step workflow are described in the catalog but not packaged; `pi-package/README.md` lists them) |
| **Statistics** | Zero-dependency 3-arm + negative-control statistical analysis & table generator (`analysis/stats.mjs`, `analysis/analyze.mjs`) | — |

**Peer-Reviewer Access:** Qualified peer reviewers and academic researchers may request audited read-only inspection of the private Spec Gym scenarios, hidden graders, and unredacted transcripts under a non-redistribution / no-training agreement by contacting `rmahoney@pathguided.com`.

---

## Repository Map

```text
.
├── PREREGISTRATION.md        # Protocol Amendment v0.2 (840684a80) + preserved v0.1 record
├── docs/
│   └── interventions-catalog.md  # What each v7/v8 intervention is, why, how it is applied, verbatim text
├── specimens/
│   └── sandbox-worker-protocol-hardening/  # Annotated Rust Build step contract (dev split)
├── pi-package/               # Pi package: apply the interventions in your own sessions, demo, A/B runner
├── package.json              # Lets `pi install git:github.com/PathGuided/research-model-specific-agent-harness` find pi-package/
├── harness/                  # Standalone 840684a80 reference implementation + verbatim prompts + tests
│   ├── model-profiles.mjs    # Exact (provider, model) registry, v7 base gates, v8 Build/Review & run-or-retract
│   ├── read-widener.mjs      # Layer 4 workspace-confined small-file read widener
│   ├── prompts.md            # Verbatim v7/v8 prompts, Track D guards, Review calibration & retired shims
│   └── model-profiles.test.mjs
├── config/                   # Frozen 3-arm run conditions & unified fixed USD/MTok pricing catalog
│   ├── pricing-catalog.json
│   └── run-conditions.json
├── scripts/                  # Deterministic study data compiler from raw Spec Gym run.json trees
│   ├── compile-study-data.mjs
│   └── compile-study-data.test.mjs
├── analysis/                 # Statistical pipeline, independent Python verifier & figure generator
│   ├── stats.mjs
│   ├── analyze.mjs
│   ├── stats.test.mjs
│   ├── verify_independent.py # Pure-Python 8-gate fail-closed cross-verifier (zero shared code)
│   ├── verify_independent_test.py
│   ├── build-viz-data.mjs    # Shapes report.json into the figure dataset (viz-data.json)
│   ├── build-viz-data.test.mjs
│   └── render-figures.mjs    # One SVG per paper figure, plus figures-preview.html
└── data/                     # Public release schemas (populated with confirmatory 3-arm records post-run)
    ├── README.md
    ├── schemas/
    └── case-studies/
```

---

## Reproducing the analysis

From a fresh clone, run the synthetic examples with Node.js 20 or later and Python 3. They exercise compilation, independent verification and rendering using fixtures generated by the tests.

```bash
node --test harness/model-profiles.test.mjs analysis/stats.test.mjs scripts/compile-study-data.test.mjs analysis/build-viz-data.test.mjs
python3 -m unittest discover -s analysis -p "*_test.py" -v
```

The confirmatory cell release is pending. Once `data/cells.jsonl`, `data/report.json`, `data/report-workhorses.json` and `data/checksums.sha256` are published, these commands render the figures and verify the public artifacts from the repository root. `report.json` analyzes all 11 pre-registered models. `report-workhorses.json` analyzes the 10 workhorse models without the reference model, the post-hoc split the paper reports beside it; the verifier rebuilds it from the released cells.

```bash
mkdir -p figures
node analysis/build-viz-data.mjs --cells data/cells.jsonl --report data/report.json \
  --fleet-report data/report-workhorses.json --out figures/viz-data.json
node analysis/render-figures.mjs --viz-data figures/viz-data.json --out-dir figures
python3 analysis/verify_independent.py --data-dir data --public-only --scan-dir figures
```

---

## Licensing

- **Code & Scripts** (`harness/*.mjs`, `analysis/*.mjs`): **MIT License**.
- **Documentation, Prompts, Schemas, Specimens, & Released Datasets** (`*.md`, `config/*.json`, `data/**`, `specimens/**`): **CC-BY-4.0**.

See [LICENSE](./LICENSE) for full terms.

## Citation

If you use the model-profile reference harness, pre-registered protocol, or statistical pipeline, please cite the Zenodo archive. The `v0.1-preregistration` record is [10.5281/zenodo.24994648](https://doi.org/10.5281/zenodo.24994648); the amended `v0.2-preregistration` record is [10.5281/zenodo.25079003](https://doi.org/10.5281/zenodo.25079003).

```bibtex
@misc{mahoney2026workhorse_harness_prereg,
  author       = {Mahoney, Ryan},
  title        = {Neither Cage Nor Bare Shell: Pre-Registration Protocol and Reference Harness for Workhorse Software Engineering (v0.1-preregistration; amended v0.2-preregistration)},
  month        = dec,
  year         = {2026},
  publisher    = {Zenodo},
  version      = {v0.1-preregistration},
  doi          = {10.5281/zenodo.24994648},
  url          = {https://doi.org/10.5281/zenodo.24994648},
  note         = {PathGuided Research}
}
```

For inquiries or peer-reviewer inspection requests, contact **Ryan Mahoney** at `rmahoney@pathguided.com`.
