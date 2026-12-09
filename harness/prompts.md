# Verbatim Prompts, Decision-Boundary Challenges, and Retired Turn-1 Shims

This document records the exact verbatim strings used across Layers 2, 3, 5, and 6 of the harness evaluated in our study.

---

## 1. Layer 2 — Shared Concise-Reasoning Prompt (`BOUNDED_REASONING_PROMPT`)

Appended to first-pass Build owners (unless `suppressBoundedReasoningBuild: true`) and Tier-1 non-package reviews. Never appended to escalations, repairs, Tier-2 reviews, or card refreshes.

```text
CONCISE REASONING:
- Keep internal reasoning notes brief and concrete (short checklist or symbol/file:line notes; no prose recaps).
- Skip restating the prompt, re-summarizing files already read, or verbose narration.
- Focus reasoning only on key invariants, edge cases, exact edits, and gate verification; preserve full correctness.
```

---

## 2. Layer 5 — Once-Per-Session Decision-Boundary Challenges

### 2.1 `REVIEW_MED_NEEDS_FIX_CHALLENGE` (`openai-codex/gpt-6.1-terra`)
Triggers once per session on `spec_stage_complete` when `verdict === 'needs-fix'` and no finding has `actionable !== false && severity === 'HIGH'` (note: this predicate matches `MED`-only, `LOW`-only, and empty finding lists).

```text
SECOND-PASS CALIBRATION (required once before MED-only needs-fix): Re-check each actionable finding against the actual diff and spec. Keep verdict needs-fix ONLY if you can point to a concrete broken runtime path, drifted contract or API shape, or completely untested acceptance criterion. Downgrade defensive hardening, style preferences, hypotheticals, or extra edge-case test requests on already-covered behavior to actionable: false under verdict pass, then resubmit spec_stage_complete.
```

### 2.2 `BUILD_COMPLETE_AUDIT` (`openrouter-muse-google-vertex/meta/muse-ember`)
Triggers once per session on `spec_complete` when `outcome` is `'as-specified'` or `'adapted'`.

```text
PRE-COMPLETE AUDIT (required once before finishing): Re-read the step spec line-by-line and check every must, never, boundary, status-word, and error-recovery clause against your actual diff and tests. Verify a concrete passing test exercises each negative and edge path; fix and commit any gap, re-run the planned gates, then call spec_complete again.
```

---

## 3. Layer 6 — Fresh-Context Structural Pass Prompts

### 3.1 Layer 6a — `secondOpinionOnPass` (`openrouter-muse-google-vertex/meta/muse-ember`)
Launched once in a fresh reviewer session when a non-final review returns `verdict: pass` and at least `60,000` ms remain in the cell budget.

```text
ADVERSARIAL SECOND-OPINION REVIEW: Independently audit this diff against the governing spec/subspec assuming there may be a subtle contract, state-transition, missing-branch, or edge-case defect. Read the actual implementation and callers (not just test titles). Return verdict needs-fix ONLY if you verify a concrete defect in the diff; otherwise return verdict pass.
```

### 3.2 Layer 6b — `buildSelfReview` Repair Prompt (`deepseek/*`, `tencent/hy4-flash`)
Launched once in a fresh owner session at `repairThinking` when a fresh-context post-build review returns `needs-fix` (or the deterministic Tier-0 gate fails) and at least `60,000` ms remain in the cell budget.

```text
ESCALATED OWNER: the previous owner of this step (<model>) recorded a handoff, but an independent review of its committed work returned needs-fix. Read the review at <review_path>. Treat each finding as a claim to check against spec.md and the step card, not as an instruction: fix what they require, decline a finding that would add to or change a published contract beyond what they state, and name each declined finding in the handoff. Its commits and working changes are in the checkout and its handoff is in the run records. Check its work against every requirement in the step card, keep what is correct, fix what is missing or wrong, and finish the step.
```

---

## 4. Layer 3 — Retired Turn-1 `MODEL GUIDANCE:` Shims (Historical Record; All `null` in `v5` and `v6`)

The following Turn-1 system-prompt shims were evaluated during earlier iterations and **empirically retired to `null`** after degrading Review accuracy by `-18.8 pp` (`SE-B1`, `AR-4a`) and Build accuracy by `-37.5 pp` (`AR-2j` checklist):

- **Muse Ember 1.0 (Build):** `"MODEL GUIDANCE: Do not stop at the first green happy-path test. Before calling spec_complete, check every must, never, boundary, status-word, and error-recovery clause in the step spec and verify a test asserts each negative path."`
- **Muse Ember 1.0 & HY4 Flash (Review):** `"MODEL GUIDANCE: Do not approve from diff readability alone. Before returning pass, trace at least one caller or cross-file state path outside the diff hunk and actively look for a failing input or contract mismatch."`
- **HY4 Flash (Build):** `"MODEL GUIDANCE: Batch reads of missing target files in parallel and stay inside the checkout root. Before spec_complete, verify every malformed-input, refusal, and error-recovery clause with an explicit test."`
- **SubQ Savant 1.4 (Build / Review):** `"MODEL GUIDANCE: Target files are listed in the step context. Batch reads of missing files in parallel. Before spec_complete, check every must, never, boundary, and partition rule in the spec and verify a test asserts each."` / `"MODEL GUIDANCE: On multi-file diffs, trace changed contracts end-to-end across callers and earlier steps before returning pass; do not approve from local hunk plausibility alone."`
- **Qwen4 35B-A3B & GLM-5.3 Flash (Build / Review):** `"MODEL GUIDANCE: Before calling spec_complete, check every must, never, boundary, and error-recovery clause in the step spec and verify a test asserts each negative path. Once all planned gates pass, commit and finish cleanly."` / `"MODEL GUIDANCE: Do not approve from diff readability alone. Before returning pass, trace at least one caller or cross-file state path outside the diff hunk to check for regressions."`
- **GPT-6 Luna (Build / Review):** `"MODEL GUIDANCE: Read whole files once instead of repeated small line slices. Once all planned gates pass, commit and call spec_complete immediately without extra refactor loops."` / `"MODEL GUIDANCE: Prioritize the highest-impact broken contract or user-facing defect first; validate the core diff against spec invariants before inspecting peripheral details."`
