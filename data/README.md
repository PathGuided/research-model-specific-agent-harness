# Public Data Release Layout & Anti-Contamination Boundary

This directory will be populated upon completion of the confirmatory `v5` (`SPEC_RUNTIME_MODEL_PROFILES=0`) vs. `v6` (`SPEC_RUNTIME_MODEL_PROFILES=1`) full-fleet evaluation (`11` models × `99` scored cells/arm = `2,178` cells).

## What Will Be Published Here

1. **`data/cells.jsonl`** (conforming to [schemas/cell-record.schema.json](./schemas/cell-record.schema.json))  
   One JSON object per scored cell across all 11 models and both arms (`v5` and `v6`), recording outcome (`passed` / `failed` / `timed-out` / `blocked` / `invalid`), diagnostic first-pass outcome (for Layer 6 builds), review verdict class, requested vs. observed thinking effort, Layer 5 & Layer 6 trigger/adoption flags, turn counts, wall-clock duration, token/cache counts, unified list-price USD cost, and UTC timestamps.
2. **`data/traces.jsonl`** (conforming to [schemas/structural-trace.schema.json](./schemas/structural-trace.schema.json))  
   Per-turn **redacted structural event traces** for every cell: turn index, pass role (`owner` / `reviewer` / `second-opinion` / `repair`), tool names called, byte/line counts returned, per-turn input/output/reasoning/cached tokens, latency, compaction events, and decision-boundary challenge triggers—with proprietary source code, file diffs, and scenario prompts stripped.
3. **`data/case-studies/`**  
   2–3 curated, redacted paired `v5` vs. `v6` transcripts illustrating key behavioral mechanisms (decision-boundary calibration, Layer 6 fresh-context rescue/overhead, and 4M-context Turn-0 pre-hydration).

## What Stays Private (and Why)

To prevent pretraining and RL contamination of our active production benchmark (**Spec Gym**), the following artifacts are **not** published in this repository:
- Scored scenario repository snapshots and step specification cards.
- Hidden unit/integration/ExUnit/Cargo/Playwright grading harnesses and golden reference images.
- Review ground-truth oracle rules and unredacted full transcripts containing proprietary code.

Qualified peer reviewers may request audited read-only inspection under a non-redistribution agreement by contacting `rmahoney@pathguided.com`.
