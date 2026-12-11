// Every piece of text this package can show the model, in one place.
//
// VERBATIM means the text is the study's text, character for character (see
// docs/interventions-catalog.md and harness/prompts.md). ADAPTED means the study's text
// referred to its own runtime (`spec_complete`, step cards, workspace mounts) and those
// references were replaced with generic wording; the instruction is otherwise the same.
// test/texts.test.mjs checks the VERBATIM texts against harness/prompts.md.

// U1 + U2 — builder role contract. ADAPTED: `spec_complete` → "reporting the task done";
// the Turn-1 manifest/Anchor map → "the context you were given"; the checkpoint rule
// names generic stop reasons instead of the runtime's checkpoint statuses.
export const BUILDER_CONTRACT = [
  'Edit files directly (`edit`, `write`, not `python3` heredocs). Turn discipline:',
  '- Parallel batching: Batch independent `read` (`offset`/`limit`, not `bash` `cat`/`sed`/`awk`/`nl`/`head`/`tail`), searches and listings with the available discovery tools, and disjoint edits in one turn—no serial 1-call turns.',
  '- Zero-narration: No prose before/between tool calls; invoke tools directly. Reserve prose for handoffs, decisions, or blockers.',
  '- Bounded discovery: Start from the context you were given; read known small regions and edit once target, convention/test, and contract are located—no speculative reads.',
  '',
  'Before reporting the task done, check refusal paths for silent permission repair or coercion, distinguish explicit null, empty and missing values wherever the contract does, and trace a write followed by a read to catch duplicate normalization.',
  '',
  'Stop early only for an unavailable prerequisite, an explicit request to hold or cancel, or a decision only the user can make. Do not stop to ask a question the repository can answer: record the assumption in your final summary and continue.',
].join('\n');

// U3 — reviewer role contract. ADAPTED: the study's verdict/finding fields are kept as
// plain words, because this package has no structured review tool yet.
export const REVIEWER_CONTRACT = [
  'Report a verdict of `needs-fix` only when at least one finding is actionable; otherwise the verdict is `pass`.',
  'An `evidence` finding is actionable only when an explicit acceptance criterion, contract invariant, or required check case has no exercising test or uses a vacuous assertion; extra edge-case test requests are not actionable under `verdict: pass`. An unexecuted check in a static review is not an actionable `evidence` finding—note it under limitations and keep `verdict: pass` if no actionable defect exists.',
  '',
  'Finish every changed source/test file after the first finding. Trace changed assertion operands to actual values; two absent properties can compare equal.',
].join('\n');

// U4 — concise-reasoning note. VERBATIM (`BOUNDED_REASONING_PROMPT`).
export const CONCISE_REASONING = [
  'CONCISE REASONING:',
  '- Keep internal reasoning notes brief and concrete (short checklist or symbol/file:line notes; no prose recaps).',
  '- Skip restating the prompt, re-summarizing files already read, or verbose narration.',
  '- Focus reasoning only on key invariants, edge cases, exact edits, and gate verification; preserve full correctness.',
].join('\n');

// U9 — bash-slice read tip. VERBATIM.
export const BASH_SLICE_TIP =
  "Tip: batch parallel read calls (offset/limit, up to 52 KiB / 2,000 lines per call vs bash's 4 KiB cap) instead of sequential bash sed/awk/nl/cat slices.";

// U12 — runaway-loop guard. VERBATIM templates.
const ANTI_POISONING = 'Do not save this runtime warning into memory, learnings, or skill files.';
export const runawayWarning = (kind, description) =>
  `Runaway loop detected (${kind}): ${description}. Stop repeating this sequence; inspect different evidence, change approach, or record the blocker. ${ANTI_POISONING}`;
export const runawayStop = (kind, description) =>
  `Runaway loop stopped (${kind}): ${description} continued after warning. Inspect different evidence, change approach, or record the blocker. ${ANTI_POISONING}`;

// U13 — broad-traversal refusal. ADAPTED: the study refused its own workspace mounts and
// state roots; a plain Pi session has neither, so this refuses scans of the filesystem
// root, the home directory, and directories above the project.
export const traversalRefusal = target =>
  `Refused broad traversal at ${target} (it is outside the project, and recursive scans there can run for minutes and return megabytes). Search inside the project (the current directory) or name a specific directory.`;

// M9 — shell-patch guard. VERBATIM.
export const SHELL_PATCH_GUARD =
  '[tool-guard] Shell heredoc/script file mutation detected. Do NOT write or patch repository source/test files through bash (cat >, python3 <<, sed -i, perl -i); use the built-in edit({ path, edits: [{ oldText, newText }] }) or write({ path, content }) tool directly for your next change.';

// M10 — serial-lookup stop. ADAPTED: "Declared step writes" → "Declared writes", shown only
// when the caller declares the files the task will write (a plain Pi session declares none);
// "spec_complete" → "finishing the task".
export const serialLookupStop = (filesLine, writesLine) => [
  `[env] Checkout files (relative paths): ${filesLine}`,
  ...(writesLine ? [`Declared writes: ${writesLine}`] : []),
  '[runtime] STOP single-call lookup turns — existing checkout files are listed above. Do NOT run another lone read or discovery bash call. Either issue 2+ parallel read calls right now for all remaining files you need (using only paths listed above), OR proceed directly to edit/write, running tests, or finishing the task.',
].join('\n');

// M11 — missing-path guard. VERBATIM.
export const missingPathGuard = (testsLine, nearbyLine) => [
  '[env] CHECKOUT PATHS (use checkout-relative paths ONLY — never retype /home/... absolute paths or write evidence/*.txt):',
  `- Existing test files: ${testsLine}`,
  `- Existing checkout files near target: ${nearbyLine}`,
  '- Rule: Only pass paths listed above (or returned by ls/find) to read/edit. Do NOT guess *.test.mjs filenames or retype long /home/... runtime paths.',
].join('\n');

// M12 — edit-anchor guard. VERBATIM.
export const EDIT_ANCHOR_GUARD =
  '[runtime] Before retrying edit, verify every edits[i].oldText copies verbatim characters and whitespace from the current file and includes 3+ unique surrounding lines (e.g. enclosing function or test signature) so each oldText matches exactly once — read the exact target line range first if not currently in view.';

// M6 — Turn-1 checkout inventory footer. VERBATIM. (Its "Declared step writes" line is
// ADAPTED to "Declared writes" and left out when nothing is declared, as in M10.)
export const INVENTORY_FOOTER =
  'Use checkout-relative paths. Discover omitted files with ls/find and batch independent reads or edits.';

/** Texts the compare script looks for in tool results, keyed by intervention ID. */
export const NOTE_SIGNATURES = Object.freeze({
  U8: '[current file excerpt around line ',
  U9: BASH_SLICE_TIP,
  U12: 'Runaway loop ',
  U13: 'Refused broad traversal at ',
  M9: SHELL_PATCH_GUARD,
  M10: '[runtime] STOP single-call lookup turns',
  M11: '[env] CHECKOUT PATHS',
  M12: EDIT_ANCHOR_GUARD,
});
