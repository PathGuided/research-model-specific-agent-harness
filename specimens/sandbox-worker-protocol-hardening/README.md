# Specimen: A Step Contract From the Study (Rust, Build)

This folder holds the specification a builder model received for one Build task in the study, and
a walkthrough of what makes it easy to implement correctly. Use it to see what the study means by a
clear specification, or as a template for writing your own.

The task: harden a small, dependency-free Rust binary that runs inside a sandbox and serves
filesystem and process operations to a host over length-prefixed binary frames on stdin and stdout.
One step, two files to change (`src/main.rs`, `src/json.rs`), four acceptance criteria.

## What is in this folder

| File | What the builder used it for |
| :-- | :-- |
| `package/project-context.md` | Standing rules for the repository: no external crates, warnings are errors, macOS and Linux, exact check commands. |
| `package/context.md` | The problem: six numbered hazards in the current code, plus constraints. |
| `package/spec.md` | The behavior to deliver: framing format and acceptance criteria AC-1 to AC-4. |
| `package/step-001-subspec.md` | The step card: verification commands, test cases, constraints, exact wire contracts, target files. |
| `package/evidence-plan.json` | Claims, the failure each claim must rule out, and the one gate command that checks them. |
| `package/spec-steps.json` | Step list with the files the step may write. |
| `package/spec-prepare.md` | Short preparation summary. |

Not included: the starting source code (about 1,180 lines of Rust), the reference solution, and the
8 hidden black-box tests that graded the result. Those stay private so the task remains usable as a
benchmark. This is a specimen of a specification, not a runnable task.

## Changes from the version used in the study

The files are the study's files with three identifiers replaced so the specimen does not name the
private component it came from: the binary and crate name and the repository name are now
`sandbox-worker`, and the task name is now `sandbox-worker-protocol-hardening`. Nothing else was
edited.

In the paper this task is `rust-worker-protocol-hardening`, the single Rust Build scenario in the
`dev` split. The worked examples at the end of this walkthrough are an addition for illustration
and were **not** part of what any model saw.

## What makes this specification clear

Each feature below removes a decision the builder would otherwise have to guess: a plausible
constant, a plausible error code, or when to stop.

**1. The problem is stated as numbered, observable hazards.** `context.md` lists six failures in
the current code, each with its consequence: "A single malformed JSON header exits the worker and
kills all in-flight child processes." The builder knows what is broken before reading any code.

**2. The data format is drawn, not described.** `spec.md` opens with the exact frame layout:

```
[4-byte uint32 BE: total_len = 4 + header_len + payload_len]
[4-byte uint32 BE: header_len]
[header_len bytes: UTF-8 JSON object]
[payload_len bytes: raw binary payload]
```

**3. Every number and code is given.** `MAX_DEPTH = 64`, `PIPE_POLL_MS = 50`,
`PIPE_IDLE_GRACE = 250` ms, `TIMEOUT_KILL_GRACE` 2 s, `MAX_READ_FRAME = 1_048_576`, error codes
`EPROTO`, `EINVAL`, `EFBIG`, `EAGAIN`. None is left to "a reasonable limit" or "an appropriate
error".

**4. Boundaries are stated on both sides.** "Nesting of depth 64 parses successfully; nesting of
depth 65 or deeper returns `Err(...)`." "Files strictly larger than 1 MiB return `EFBIG`; files
`<= 1_048_576` bytes succeed." A boundary stated on one side leaves the other side to guess, and one
missed clause is enough to fail a task in the study.

**5. Refusals and silence are specified, not only success.** Pre-init frames produce no output and
the worker keeps waiting; a duplicate `init` gets `EPROTO`; a malformed header gets `EINVAL` only
when an `id` can be recovered, and otherwise a log line. A recurring failure in the study was stopping
at the first green happy-path test, so the paths where nothing should happen need their own clauses.

**6. Ordering and timing guarantees are explicit.** "All pipe reader threads are joined BEFORE
`proc.exit` is sent. Consequently, every `proc.data` frame for a command strictly precedes its
`proc.exit` frame." A race that would pass most tests is ruled out in words.

**7. Small inline examples settle ambiguous cases.** `\ud83dA` decodes to `"\u{FFFD}A"`;
`🚀` decodes to `"🚀"`. One example answers what a paragraph about surrogate handling
could not.

**8. Constraints say what must not change.** No external crates, no crate-wide lint suppression,
keep `--lifeline` and every existing operation, build on macOS and Linux. The step card even gives
the platform constants (`F_DUPFD_CLOEXEC` is `1030` on Linux and `67` on macOS) so the builder does
not have to look them up or guess.

**9. The scope is closed.** The step may write `src/main.rs` and `src/json.rs` and nothing else
(`spec-steps.json`). The study's scope guard ([catalog U16](../../docs/interventions-catalog.md#u16-scope-guard)) refuses completion once if other files change.

**10. "Done" is a command.** Both check commands are given verbatim, with the environment they
need: `RUSTFLAGS="-D warnings" cargo test --offline`. The builder does not decide what counts as
verified.

**11. Each claim names the failure it rules out.** In `evidence-plan.json`, claim CL-3 ("child
output drains losslessly before `proc.exit`") is paired with failure hypothesis FH-3 ("fast-exiting
child output is truncated or ordered after `proc.exit`, leaked descendants hang `proc.exit`…").
Stating the wrong behavior tells the builder what its tests must be able to catch.

**12. It leaves implementation to the builder.** Nothing prescribes data structures, thread layout,
or edit order. The contract fixes observable behavior and leaves the code to the model.

## What it does not have

The card's `verification.cases` are prose sentences, not input → exact output examples, and this
task shipped no executable worked-examples file. The study's worked-example gate ([catalog U17](../../docs/interventions-catalog.md#u17-worked-example-card-examples-gate))
therefore stayed silent on this task: it shows the specification-only condition.

Below is what grounded worked examples ([catalog U18](../../docs/interventions-catalog.md#u18-repo-fact-grounded-worked-examples)) for this card could look like. They are written
only from the specification's own text. **They were not part of the study.**

| AC | Input | Expected result | Named near-miss |
| :-- | :-- | :-- | :-- |
| AC-1 | `ping` (id 1) before any `init` | No frame on stdout; worker still running | Replying with an error frame |
| AC-1 | `{"op":"init","nonce":""}` | Ignored as a pre-init frame; worker keeps waiting for a valid `init` | Accepting the empty nonce |
| AC-1 | `init` with nonce `n1`, then `ping` (id 2) | No frame for `init`; the `ping` response header contains `"nonce":"n1"` | Answering `init` with a frame |
| AC-1 | A second `init` (id 3) after initialization | `{"id":3,"ok":false,"code":"EPROTO","error":"<non-empty>","nonce":"n1"}` | Re-arming with the new nonce |
| AC-2 | JSON string `"\ud83dA"` | Decodes to `"\u{FFFD}A"` | Dropping the `A` or rejecting the string |
| AC-2 | JSON string `"\udc00"` | Decodes to `"\u{FFFD}"` | Rejecting a lone low surrogate |
| AC-2 | 64 nested arrays, then 65 | Depth 64 parses; depth 65 returns an error that mentions nesting | Stack overflow at 65 |
| AC-4 | Non-streaming `fs.read` of a file of exactly 1,048,576 bytes | Succeeds with the full payload | Refusing at the limit |
| AC-4 | Non-streaming `fs.read` of a 1,048,577-byte file | `code: "EFBIG"`, without reading the whole file | Reading it all, then refusing |

## Results on this task

From the study's pre-confirmatory work:

- In a calibration run on the universal harness, Muse Ember 1.1 (`:max`) passed this task in 282 s
  and 72 turns.
- Giving SubQ Savant 1.4 the relevant source at Turn 0 (full pre-hydration) cut its discovery turns
  on this task from 72 to 11, with no `read` calls and its first turn writing both files.

Per-model results for all three arms are pending the confirmatory run.

## License

CC-BY-4.0, as for all documentation and data in this repository (see [LICENSE](../../LICENSE)).
