# Neither Cage Nor Bare Shell: Layered, Model-Specific Agent Harnesses for Workhorse Software Engineering

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.24994648.svg)](https://doi.org/10.5281/zenodo.24994648)

**Companion Artifact Repository — PathGuided Research**  
**Author:** Ryan Mahoney (`rmahoney@pathguided.com`)  
**Repository:** `https://github.com/PathGuided/research-model-specific-agent-harness`  
**Pre-Registration Archive (`v0.1-preregistration`):** `https://doi.org/10.5281/zenodo.24994648`  
**Status:** `v0.1-preregistration` Locked (Confirmatory `v5` Uniform vs. `v6` Layered Adaptive datasets pending completion — see [PREREGISTRATION.md](./PREREGISTRATION.md))

---

## Overview

This repository accompanies our empirical study of coding-agent harness adaptation across **11 contemporary workhorse models** (`$0.00–$0.30/MTok` input plus mid-tier reference workhorses) executing real multi-file software implementation (**Build**) and pull-request verification (**Review**) tasks.

Our central finding is that for workhorse models, **the primary failure mode is neither heavy scaffolding nor minimalism per se, but one-size-fits-all harness design**:

- Static Turn-1 behavioral shims (`MODEL GUIDANCE:` paragraphs, up-front checklists) consistently degrade accuracy (`-18.8` to `-37.5 pp`) and are retired.
- Identical global choices—reasoning effort tier, a 3-sentence concise-reasoning prompt (`CONCISE REASONING:`), and commit-boundary verification—produce **opposite-sign effects** across model families and across Build vs. Review roles on the same model.
- A single minor checkpoint release (`meta/muse-ember` 1.0 → `meta/muse-ember-1.1:free`) can invert profile optimality overnight (`48.7% → 89.7%` raw Review accuracy at `$0.00`), requiring **exact `provider/model` keying** rather than family wildcards.
- Factoring per-model behavior into **six explicit, independently toggleable layers** behind a single binary flag (`SPEC_RUNTIME_MODEL_PROFILES=0|1`) lets practitioners keep their shared harness minimal while targeting each model's measured boundaries.

---

## What Is Open vs. What Stays Private (Anti-Contamination Policy)

To maximize scientific verifiability and practitioner reuse **without leaking benchmark tasks or hidden graders into future model training scrapes**, this release follows a strict boundary:

| Category | Publicly Released Here | Held Private (Anti-Contamination) |
| :--- | :--- | :--- |
| **Harness Logic & Prompts** | Standalone 6-layer profile registry (`harness/model-profiles.mjs`), Layer 4 read widener (`harness/read-widener.mjs`), verbatim L2/L5/L6 prompts & retired L3 shims (`harness/prompts.md`), unit tests | Full proprietary PathGuided software-factory orchestration |
| **Configuration & Pricing** | Complete run-conditions manifest (`config/run-conditions.json`) and unified fixed USD/MTok pricing catalog (`config/pricing-catalog.json`) | Private API credentials and internal host infrastructure |
| **Benchmark Results & Traces** | Complete per-cell outcomes, timings, token/cache/cost records (`data/cells.jsonl`), **redacted structural event traces** (`data/traces.jsonl`: per-turn tool types, byte/line counts, tokens, cache hits, gate fires — zero source/diffs), and **2–3 redacted paired case studies** (`data/case-studies/`) | Scored Spec Gym repository fixtures, hidden unit/integration/Playwright graders, review oracle patterns, and unredacted raw transcripts |
| **Statistics** | Zero-dependency statistical analysis & table generator (`analysis/stats.mjs`, `analysis/analyze.mjs`) | — |

**Peer-Reviewer Access:** Qualified peer reviewers and academic researchers may request audited read-only inspection of the private Spec Gym scenarios, hidden graders, and unredacted transcripts under a non-redistribution / no-training agreement by contacting `rmahoney@pathguided.com`.

---

## Repository Map

```text
.
├── PREREGISTRATION.md        # Timestamped pre-registration protocol locked before v5/v6 execution
├── harness/                  # Standalone 6-layer reference implementation + verbatim prompts + unit tests
│   ├── model-profiles.mjs    # Exact provider/model registry (L1–L6) behind SPEC_RUNTIME_MODEL_PROFILES=0|1
│   ├── read-widener.mjs      # Layer 4 workspace-confined small-file read widener
│   ├── prompts.md            # Verbatim L2, L5, L6 prompts and retired L3 Turn-1 shims
│   └── model-profiles.test.mjs
├── config/                   # Frozen run parameters & unified fixed USD/MTok pricing catalog
│   ├── pricing-catalog.json
│   └── run-conditions.json
├── analysis/                 # Pre-registered statistical pipeline (cluster bootstrap, permutation, Holm, TOST)
│   ├── stats.mjs
│   ├── analyze.mjs
│   └── stats.test.mjs
└── data/                     # Public release schemas (populated with v5/v6 confirmatory records post-run)
    ├── README.md
    ├── schemas/
    └── case-studies/
```

---

## Quick Verification (Node.js ≥ 20, Zero Dependencies)

Run all harness reference and statistical tests immediately:

```bash
node --test harness/model-profiles.test.mjs analysis/stats.test.mjs
```

Once `data/cells.jsonl` is populated from the confirmatory `v5` vs. `v6` runs, regenerate all fleet-wide, per-model, exposure-stratum, and cost tables deterministically:

```bash
node analysis/analyze.mjs --cells data/cells.jsonl --pricing config/pricing-catalog.json
```

---

## Licensing

- **Code & Scripts** (`harness/*.mjs`, `analysis/*.mjs`): **MIT License**.
- **Documentation, Prompts, Schemas, & Released Datasets** (`*.md`, `config/*.json`, `data/**`): **CC-BY-4.0**.

See [LICENSE](./LICENSE) for full terms.

## Citation

If you use the six-layer model-profile reference harness, pre-registered protocol, or statistical pipeline, please cite the Zenodo archive:

```bibtex
@misc{mahoney2026workhorse_harness_prereg,
  author       = {Mahoney, Ryan},
  title        = {Neither Cage Nor Bare Shell: Pre-Registration Protocol and Six-Layer Reference Harness for Workhorse Software Engineering (v0.1-preregistration)},
  month        = dec,
  year         = 2026,
  publisher    = {Zenodo},
  version      = {v0.1-preregistration},
  doi          = {10.5281/zenodo.24994648},
  url          = {https://doi.org/10.5281/zenodo.24994648},
  note         = {PathGuided Research}
}
```

For inquiries or peer-reviewer inspection requests, contact **Ryan Mahoney** at `rmahoney@pathguided.com`.
