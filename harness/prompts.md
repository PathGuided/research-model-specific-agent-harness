# Verbatim Prompts, Track D Tool-Result Guards, Review Calibration, and Retired Shims (`commit 840684a80`)

This document records the exact verbatim strings active in **`PathGuided v7`** (`SPEC_RUNTIME_MODEL_PROFILES=0`) and **`PathGuided v8`** (`SPEC_RUNTIME_MODEL_PROFILES=1`, `SPEC_RUNTIME_V8_ARM=v8`, pinned to commit `840684a80`), alongside historically retired or opt-in-only prompts preserved for auditability.

---

## 1. Layer 2 — Shared Concise-Reasoning Prompt (`BOUNDED_REASONING_PROMPT`)

Appended to eligible first-pass Build owners (omitted when `suppressBoundedReasoningBuild: true` on `isoquant/deepseek-v4.1-flash-1017-fast` and `deepseek/deepseek-flash` in `v8`) and Tier-1 non-package reviews. Never appended to escalations, repairs, Tier-2 reviews, or card refreshes.

```text
CONCISE REASONING:
- Keep internal reasoning notes brief and concrete (short checklist or symbol/file:line notes; no prose recaps).
- Skip restating the prompt, re-summarizing files already read, or verbose narration.
- Focus reasoning only on key invariants, edge cases, exact edits, and gate verification; preserve full correctness.
```

---

## 2. Track D — Mid-Session Tool-Result Habit Guards (Zero Bytes & Zero KV-Cache Breaks When Silent)

All four Track D guards fire strictly inside `tool_result` hooks on deterministic mechanical violations, inject **0 bytes** when silent, and emit strictly **checkout-relative paths** (never absolute host or package-dir path walls).

### 2.1 `inline_shell_patch_guard` (`DeepSeek` Isoquant/Official, `Ember 1.0`, `Ember 1.1`)
Triggers on `bash` `tool_result` when `classifyBashCommand(cmd).isInlineShellPatch === true` (cooldown `2` turns, cap `2` fires/step):

```text
[tool-guard] Shell heredoc/script file mutation detected. Do NOT write or patch repository source/test files through bash (cat >, python3 <<, sed -i, perl -i); use the built-in edit({ path, edits: [{ oldText, newText }] }) or write({ path, content }) tool directly for your next change.
```

### 2.2 `serial_lookup_inventory_stop` (`HY4` primary; `DeepSeek` Isoquant/Official)
Triggers on lookup `tool_result` (`read`, `ls`, `find`, `grep`, or read-only `bash`) when Tier-0 detects `consecutive_single_call_explore_turns >= 3` (cooldown `4` turns, cap `2` fires/step; capped at top `40` sorted checkout-relative paths):

```text
[env] Checkout files (relative paths): <top 40 sorted checkout-relative files>
Declared step writes: <declared_writes>
[runtime] STOP single-call lookup turns — existing checkout files are listed above. Do NOT run another lone read or discovery bash call. Either issue 2+ parallel read calls right now for all remaining files you need (using only paths listed above), OR proceed directly to edit/write, running tests, or spec_complete.
```

### 2.3 `missing_path_inventory_guard` (`MAI` primary; reactive default on `DeepSeek`×2, `Ember 1.0/1.1`, `HY4`, `GLM 5.3`)
Triggers on `read` / `edit` / `bash` `isError` matching `ENOENT` / `No such file or directory` / `cannot access` (cooldown `3` turns, cap `2` fires/step; up to `25` test files + `30` nearby checkout files):

```text
[env] CHECKOUT PATHS (use checkout-relative paths ONLY — never retype /home/... absolute paths or write evidence/*.txt):
- Existing test files: <sorted checkout-relative test files, or "(none yet)">
- Existing checkout files near target: <up to 30 checkout-relative files in target/sibling dirs>
- Rule: Only pass paths listed above (or returned by ls/find) to read/edit. Do NOT guess *.test.mjs filenames or retype long /home/... runtime paths.
```

### 2.4 `edit_no_match_anchor_guard` (`Ember 1.1` primary; reactive default on `DeepSeek`×2, `Ember 1.0`, `HY4`, `MAI`, `GLM 5.3`)
Triggers on `edit` `isError` matching `Could not find` / `Found N occurrences` / `overlap` / `must be unique` / `invalid` (non-`ENOENT`; cooldown `2` turns, cap `3` fires/step):

```text
[runtime] Before retrying edit, verify every edits[i].oldText copies verbatim characters and whitespace from the current file and includes 3+ unique surrounding lines (e.g. enclosing function or test signature) so each oldText matches exactly once — read the exact target line range first if not currently in view.
```

### 2.5 Compact Turn-1 Checkout Inventory (`turn1Inventory`: `DeepSeek` Isoquant/Official & `MAI`; explicitly OFF on `HY4`)
Appended deterministically inside the frozen Turn-1 context pack (capped at `2,400` chars, top `40` files + up to `15` omitted test files + declared writes):

```text
[env] Checkout files (relative paths)<optional count>: <sorted checkout-relative files>
Existing test files: <omitted test files if any>
Declared step writes: <declared_writes>
Use checkout-relative paths. Discover omitted files with ls/find and batch independent reads or edits.
```

---

## 3. Targeted Build Boundary Guards (`v8`)

### 3.1 `TERRA_NO_SUCCESSOR_REFUSAL` (`L5-B2`, `openai-codex/gpt-6.1-terra` only)
Fires once at `spec_complete` on discretionary early checkpoints (`outcome === 'checkpoint' || checkpoint_reason === 'owner-transfer'`) when `prodEditsCount <= 1`, `budgetFraction < 0.35`, and no concrete `obstacle` or `decision-required` handoff is present:

```text
NO-SUCCESSOR CHECKPOINT REFUSAL: This assignment has no successor. Choose the reading most consistent with the supplied inputs, record it, and finish. You have made minimal production edits with most of your budget remaining—implement and verify the smallest feasible authorized requirement now rather than checkpointing early, then call spec_complete again.
```

### 3.2 `LUNA_BUDGET_DRIFT_NUDGE` (`openai-codex/gpt-6-luna` only)
Fires once when verification tests are already passing and `>= 60%` of the step budget has elapsed:

```text
BUDGET CONVERGENCE CHECK: Your verification tests are passing and >=60% of the step budget has elapsed. Compare any remaining work with required step-card clauses: if a required item is still open, address it directly; otherwise commit your verified revision and call spec_complete now rather than doing discretionary polish.
```

---

## 4. Directional & Execution-Backed Review Calibration (`v8`)

All Review boundary challenges fire **at most once per session** at `spec_stage_complete`.

### 4.1 `REVIEW_RUN_OR_RETRACT_MESSAGE` (`openai-codex/gpt-6.1-terra`)
Triggers once when `verdict === 'needs-fix'`, `execCommands === 0` (as classified by `isReviewExecutionCommand`), and `hasRunnableReviewFinding(actionable) === true` (skipping non-executable docs/configs/styles/lockfiles and pure static TypeScript type-only findings):

```text
Not accepted yet. You submitted needs-fix without running any verification or reproduction command in the checkout. Run a quick command (e.g., node -e, focused test, or reproduction check — Node 24 executes .ts files natively without tsx) to verify your claimed defect actually fails against the code on disk. If execution confirms the failure, resubmit needs-fix citing the observed output; if the code behaves correctly, switch to pass.
```

### 4.2 Directional `ownRecord` Challenge (`review-own-record-over-pass` / `review-own-record-over-reject`)
Wrapper injected at `spec_stage_complete` (`verdict === 'pass'` for over-passers `Ember 1.0`, `Ember 1.1`, `HY4`, `Qwen4`, `GLM 5.3`; `verdict === 'needs-fix'` for over-rejecters `Luna`, `MAI`):

```text
Not accepted yet. <ownRecordText> Decide again with that record in mind, then call spec_stage_complete again.
```

**Design Rule #8 Dynamic Templates (`computeReviewOwnRecordsFromBaseline`):** In confirmatory cohorts, `<ownRecordText>` is computed automatically from the frozen `v7` `dev` Review baseline JSON via `SPEC_RUNTIME_V8_REVIEW_RECORDS_FILE` (never hand-edited and never fitted on `holdout`):
- **Over-passers (`direction: 'over-pass'`):**
  ```text
  Track record of this reviewer model on this workload: of its last <passesTotal> `pass` verdicts, <passesDefective> were on changes that contained a real defect. [It has not rejected a clean change. | It rejected <cleanRejected> of <cleanTotal> clean changes.]
  ```
- **Over-rejecters (`direction: 'over-reject'`):**
  ```text
  Track record of this reviewer model on this workload: of <cleanTotal> clean changes it rejected <cleanRejected>.
  ```

### 4.3 `formatDemotedFindingIntercept` (`DeepSeek`×2, `SubQ`, `Ember 1.0/1.1`, `HY4`, `Qwen4`, `GLM 5.3`)
Triggers once when `verdict === 'pass'` and `>= 1` finding has `actionable === false`:

```text
Not accepted yet. Your submission has verdict pass and records <N> finding(s) as not actionable:
- <id> (<SEVERITY>, actionable: false, <file>): <explanation>
Setting a borderline issue aside as advisory is a sensible default when the aim is to avoid noisy rejections. In this pipeline a non-actionable finding or a limitation never triggers repair: whatever it describes ships as it is. For each finding above, decide whether a concrete input the spec allows produces a result a stated requirement does not allow, or leaves a required test unable to fail. If one does, set it to actionable true and submit needs-fix. Keep pass only if every one of them is a style preference, optional extra coverage of behaviour that is already verified, or an environment limit outside the diff. Resubmit with spec_stage_complete.
```

### 4.4 `DEEPSEEK_EVIDENCE_ONLY_TRACE_PROD_MESSAGE` (`DeepSeek` Isoquant & Official)
Triggers once when `verdict === 'needs-fix'` and all actionable findings are test/evidence-only (`isEvidenceOnlyRejection(actionable) === true`). DeepSeek code rejections are **never** challenged:

```text
Not accepted yet. Keep any supported test finding. Now trace the changed production code path for an independent contract defect before finalizing, then call spec_stage_complete again.
```

---

## 5. Retired / Opt-In-Only Historical Prompts (Inactive in Default `v7` and `v8`)

### 5.1 Retired `v6` `REVIEW_MED_NEEDS_FIX_CHALLENGE` (`legacy-v6` replay only)
Superseded in `v8` by `review-run-or-retract` (`Terra`) and `ownRecord(over-reject)` (`MAI`):

```text
SECOND-PASS CALIBRATION (required once before MED-only needs-fix): Re-check each actionable finding against the actual diff and spec. Keep verdict needs-fix ONLY if you can point to a concrete broken runtime path, drifted contract or API shape, or missing/broken test code in the diff itself. In a static review where Tier-0 skipped test execution or no prior run receipt was supplied, an absent execution receipt belongs in limitations under verdict pass—NOT as an actionable finding (and do not stop at a missing receipt without inspecting the diff for real code defects). Downgrade defensive hardening, style preferences, hypotheticals, missing execution receipts, or extra edge-case test requests on already-covered behavior to actionable: false under verdict pass, then resubmit spec_stage_complete.
```

### 5.2 Retired `v6` `BUILD_COMPLETE_AUDIT` & `SECOND_OPINION_REVIEW_PROMPT` (`legacy-v6` / opt-in only)

```text
PRE-COMPLETE AUDIT (required once before finishing): Re-read the step spec line-by-line and check every must, never, boundary, status-word, and error-recovery clause against your actual diff and tests. Verify a concrete passing test exercises each negative and edge path; fix and commit any gap, re-run the planned gates, then call spec_complete again.
```

```text
ADVERSARIAL SECOND-OPINION REVIEW: Independently audit this diff against the governing spec/subspec assuming there may be a subtle contract, state-transition, missing-branch, or edge-case defect. Read the actual implementation and callers (not just test titles). Return verdict needs-fix ONLY if you verify a concrete defect in the diff; otherwise return verdict pass.
```

### 5.3 Killed `A3` Static Start-of-Session Batching Cards (`0/8` Counterfactual Pass; Opt-In `SPEC_RUNTIME_V8_BATCHING_CARD=1` Only)
Empirically killed in Track D counterfactual probes (`0/8` pass, median `0.0%` Rel Δ, worsened twins on `3/8` pairs) and replaced by mid-session `tool_result` habit guards (§2):
- **DeepSeek (`DEEPSEEK_BATCHING_CARD`):** `"SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 14s per run on serial one-by-one lookups (15.9x reference) and split consecutive edits across turns. You cannot remove the habit, but you can notice it: before each turn, list every file you still need and request all of them in parallel, and combine consecutive edits to the same file into a single edit call."`
- **Ember 1.0 (`EMBER_10_BATCHING_CARD`):** `"SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 12s per run on serial one-by-one lookups (10.9x reference) and split consecutive edits across turns (51% of runs). Before each turn, list every file or search you still need and issue them together in parallel, and combine consecutive edits to the same file into one edit call."`
- **Ember 1.1 (`EMBER_11_BATCHING_CARD`):** `"SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 25s per run on serial lookups (10.4x reference) and unbatched consecutive edits (4.2 turns/run, 5.7x reference). Before each turn, request all needed file reads/searches in parallel, and group consecutive edits to the same file into a single multi-hunk edit call instead of one edit per turn."`
- **HY4 (`HY4_BATCHING_CARD`):** `"SELF-KNOWLEDGE (measured on your recent runs of this kind of step, not a guess): you spent about 39s per run on serial one-by-one lookups (83% of runs, 14.9x reference) and unbatched consecutive edits (68% of runs, 2.7x reference). Before each turn, list every file or search you still need and issue all of them in parallel, and combine consecutive edits to the same file into one edit call."`

### 5.4 Killed `P4_FALSE_TEST_CTRL_MESSAGE` (Opt-In Diagnostic `SPEC_RUNTIME_V8_ARM=p4` Only)
Killed for dishonesty and `+88.5s` median wall tax; replaced by honest deterministic `card-examples-gate`:

```text
Not accepted. The independent acceptance suite for this step ran against your checkout: 30 of 31 tests passed, 1 failed. Test names and output are withheld. The failing test exercises behavior the step card specifies. Find it and fix it, then call spec_complete again.
```

### 5.5 Retired `v4` Layer 3 Turn-1 `MODEL GUIDANCE:` Shims (Historical Record; All `null`)
Empirically retired after degrading Review accuracy by `-18.8 pp` and Build accuracy by `-37.5 pp`:
- **Muse Ember 1.0 (Build):** `"MODEL GUIDANCE: Do not stop at the first green happy-path test. Before calling spec_complete, check every must, never, boundary, status-word, and error-recovery clause in the step spec and verify a test asserts each negative path."`
- **Muse Ember 1.0 & HY4 Flash (Review):** `"MODEL GUIDANCE: Do not approve from diff readability alone. Before returning pass, trace at least one caller or cross-file state path outside the diff hunk and actively look for a failing input or contract mismatch."`
- **HY4 Flash (Build):** `"MODEL GUIDANCE: Batch reads of missing target files in parallel and stay inside the checkout root. Before spec_complete, verify every malformed-input, refusal, and error-recovery clause with an explicit test."`
- **SubQ Savant 1.4 (Build / Review):** `"MODEL GUIDANCE: Target files are listed in the step context. Batch reads of missing files in parallel. Before spec_complete, check every must, never, boundary, and partition rule in the spec and verify a test asserts each."` / `"MODEL GUIDANCE: On multi-file diffs, trace changed contracts end-to-end across callers and earlier steps before returning pass; do not approve from local hunk plausibility alone."`
- **Qwen4 35B-A3B & GLM-5.3 Flash (Build / Review):** `"MODEL GUIDANCE: Before calling spec_complete, check every must, never, boundary, and error-recovery clause in the step spec and verify a test asserts each negative path. Once all planned gates pass, commit and finish cleanly."` / `"MODEL GUIDANCE: Do not approve from diff readability alone. Before returning pass, trace at least one caller or cross-file state path outside the diff hunk to check for regressions."`
- **GPT-6 Luna (Build / Review):** `"MODEL GUIDANCE: Read whole files once instead of repeated small line slices. Once all planned gates pass, commit and call spec_complete immediately without extra refactor loops."` / `"MODEL GUIDANCE: Prioritize the highest-impact broken contract or user-facing defect first; validate the core diff against spec invariants before inspecting peripheral details."`
