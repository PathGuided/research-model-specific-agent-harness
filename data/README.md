# Public Data Release Layout & Anti-Contamination Boundary

This directory will be populated upon completion of the 3-arm confirmatory full-fleet evaluation pinned to commit `840684a80` (**Arm A: `Vanilla Pi`**, **Arm B: `PathGuided v7` Uniform**, **Arm C: `PathGuided v8` Model-Specific** — `11` models × `3` arms × `99` scored cells = **`3,267` scored cells**, **`3,366` total cells** including deterministic Tier-0 `qa-suites`), followed by the pre-registered **`v8-mismatched`** negative control.

## What Will Be Published Here

1. **`data/cells.jsonl`** (conforming to [schemas/cell-record.schema.json](./schemas/cell-record.schema.json))  
   One JSON object per benchmark cell across all 11 models and arms (`vanilla`, `v7`, `v8`, and follow-on `v8-mismatched`), recording `harness_mode`, `v8_arm`, `base_gates` (`scopeGuard` / `card-examples-gate`), `exec_commands` (for Review `review-run-or-retract` telemetry), `v8_interventions`, outcome (`passed` / `failed` / `timed-out` / `blocked` / `invalid`), review verdict class, requested vs. observed thinking effort, turn counts, wall-clock duration, token/cache counts, KV-cache breaks, unified fixed-catalog USD cost, and UTC timestamps.
2. **`data/traces.jsonl`** (conforming to [schemas/structural-trace.schema.json](./schemas/structural-trace.schema.json))  
   Per-turn **redacted structural event traces** for every cell: turn index, pass role, tool names called, byte/line counts returned, per-turn input/output/reasoning/cached tokens, latency, compaction events, and `v8_intervention_triggers` — with proprietary source code, file diffs, and scenario prompts stripped.
3. **`data/case-studies/`**  
   2–3 curated, redacted paired `vanilla` / `v7` / `v8` transcripts illustrating key behavioral mechanisms (`review-run-or-retract` vs. `ownRecord`, Track D zero-byte-when-silent `tool_result` habit guards, and SubQ `<80k` card-ranked `compactPrehydrate`).

## What Stays Private (and Why)

To prevent pretraining and RL contamination of our active production benchmark (**Spec Gym**), the following artifacts are **not** published in this repository:
- Scored scenario repository snapshots and step specification cards.
- Hidden unit/integration/ExUnit/Cargo/Playwright grading harnesses and golden reference images.
- Review ground-truth oracle rules and unredacted full transcripts containing proprietary code.

Qualified peer reviewers may request audited read-only inspection under a non-redistribution agreement by contacting `rmahoney@pathguided.com`.
