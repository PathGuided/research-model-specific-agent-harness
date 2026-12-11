# pi-workhorse

A [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) package that applies the
harness interventions from the study *Neither Cage Nor Bare Shell* to your own Pi sessions.
The study measured low-cost "workhorse" models doing real coding and review work, and the
changes to the agent harness that made them faster, cheaper or more accurate. The package has
two layers:

- **Universal guards** for every model. These are the study's `v7` arm: role contracts, native
  discovery tools, edit and read help, and loop and traversal guards.
- **Exact per-model profiles** for the 11 models the study measured. These are the study's `v8`
  arm. A profile applies only when the session's `provider/model` is exactly one the study ran,
  because the study found that the same change helps one model and hurts another.

The package is standalone. It needs only Pi, and it does not contain the PathGuided software
factory that ran the study. The catalog explains each intervention:
[docs/interventions-catalog.md](../docs/interventions-catalog.md).

## Try it in one minute, with no API key

You need git and Node 22.19 or newer (Pi's own requirement).

```sh
git clone https://github.com/PathGuided/research-model-specific-agent-harness
cd research-model-specific-agent-harness/pi-package
npm install
npm run demo
```

The demo runs a real Pi session with this package loaded. The model is Pi's scripted test
model, registered as `deepseek/deepseek-flash` so the study's DeepSeek profile applies. The
script makes the habits the study measured on purpose: it patches a file through a shell
heredoc, guesses a test file name, retries an edit with a wrong anchor, reads one file per turn,
loops on a failing command, and greps the home directory. The demo runs the script with the
model-specific layer on and off and prints what the model received after each tool call:

```text
Session setup                         WORKHORSE_PROFILES=1   WORKHORSE_PROFILES=0
  thinking level after start (M2)     high                   max
  concise-reasoning note (U4, M3)     no                     yes
  Turn-1 file inventory (M6)          yes                    no

Model patches a source file with a shell heredoc:
  bash  profiles on : [tool-guard] Shell heredoc/script file mutation detected. Do NOT write or patch …
        profiles off: (nothing)   [would have fired: M9]
```

## Use it in your own sessions

Load it for one run. Start Pi in your own project and point `-e` at the extension in your
clone of this repository:

```sh
cd my-project
pi -e <your clone>/pi-package/extensions/workhorse.ts
```

Or install it for every session:

```sh
pi install git:github.com/PathGuided/research-model-specific-agent-harness
```

The package starts in the **build** role, for writing code. Start Pi with
`pi --workhorse review` for a review session, or `pi --workhorse off` to load the package
without effect. In a session:

| Command | Effect |
| --- | --- |
| `/workhorse` | Show the role, the matched profile, and how often each intervention acted. |
| `/workhorse build [task]` | Switch to the build role, then send the task if you give one. |
| `/workhorse review [task]` | Switch to the review role, then send the task if you give one. |
| `/workhorse off` | Stop applying interventions in this session. |

`WORKHORSE_PROFILES=0` turns off the model-specific layer and keeps the universal guards. This
is the study's switch between the `v7` and `v8` arms. Any value other than `0` or `1` is an
error: the package reports it and runs with the model-specific layer off.

## Which models get a profile

A profile applies only on an exact `provider/model` match. A thinking suffix such as `:high`
is ignored. The same weights through another provider do not match, because the study measured
opposite effects for DeepSeek on its official API and on Isoquant.

These Pi built-in models match with no setup:

| Pi model | Study model |
| --- | --- |
| `deepseek/deepseek-flash` | DeepSeek V4.1 Flash (DeepSeek official API) |
| `openai-codex/gpt-6.1-terra` | GPT-6.1 Terra |
| `openai-codex/gpt-6-luna` | GPT-6 Luna |
| `github-copilot/mai-code-2-flash` | MAI Code 2 Flash |

The other seven study routes are custom providers. To add them, copy the providers you want
from [profiles/study-providers.json](profiles/study-providers.json) into
`~/.pi/agent/models.json` and set the API key variable that each provider names
(`ISOQUANT_API_KEY`, `OPENROUTER_API_KEY` or `SUBQ_API_KEY`). The OpenRouter entries pin each
model to the upstream provider the study used.

If you reach a study model through a provider name of your own, bind it in
`~/.pi/agent/workhorse.json`:

```json
{ "bindings": { "my-router/muse-ember-1.1": "openrouter-meta/meta/muse-ember-1.1:free" } }
```

A binding only says that your route serves the study model. The package never matches by
family or by similar names. All other models get the universal guards only.

## Compare the arms on your own tasks

`npm run ab` (run it in `pi-package/`) runs the same tasks under the study's three arms, in
fresh copies of each task's repository, and scores each run with a check command that you
supply. It needs an API key for the model you name, for example `DEEPSEEK_API_KEY`.

| Arm | What runs | Study arm |
| --- | --- | --- |
| `vanilla` | Stock Pi, no extensions | A, Vanilla Pi |
| `universal` | This package, `WORKHORSE_PROFILES=0` | B, `v7` |
| `profiled` | This package, `WORKHORSE_PROFILES=1` | C, `v8` |

Start with the two bundled example tasks ([examples/](examples/README.md)):

```sh
npm run ab -- run --tasks examples/tasks.json --model deepseek/deepseek-flash
```

```text
│ arm         │ runs │ passed │ median wall s │ median turns │ single-call turns │ median cost $ │ interventions acted │ would have fired │
│ 'vanilla'   │ 2    │ '2/2'  │ '21'          │ 7            │ '50%'             │ '0.0057'      │ '—'                 │ '—'              │
│ 'universal' │ 2    │ '2/2'  │ '26'          │ 8            │ '56%'             │ '0.0077'      │ '—'                 │ '—'              │
│ 'profiled'  │ 2    │ '2/2'  │ '23'          │ 6.5          │ '31%'             │ '0.0072'      │ 'M12×1'             │ '—'              │
```

That output is from one run of each arm. It shows that the comparison works, not that one arm
is better. Then write a `tasks.json` for your own repositories:

```json
{ "tasks": [ { "name": "health-route", "repo": "../my-app", "prompt": "Add a /health route and its test.", "check": "npm test" } ] }
```

A run passes when `check` exits with code 0. The check runs in the agent's copy of the
repository, so the agent can change the tests that `npm test` runs. To prevent that, keep the
check outside the repository, as the examples do: the check command can use `$AB_TASK_DIR`,
which is the folder that holds `tasks.json`. Use `--repeats 3` or
more and several tasks. Each run writes `result.json` (pass, wall time, turns, tokens, cost,
interventions) and the raw `pi --mode json` events under `--out` (default `./workhorse-ab`).
`npm run ab -- summary <out dir>` prints the table again. Run `node scripts/ab.mjs` with no
arguments to see all options.

## What it applies

The IDs match the [catalog](../docs/interventions-catalog.md). Texts the model reads are
**verbatim** from the study, or **adapted** where the study text names parts of the
PathGuided runtime, such as step cards or its completion tool. `test/study-parity.test.mjs`
checks the verbatim texts against [harness/prompts.md](../harness/prompts.md).

### Universal (every model)

| ID | Intervention | Roles | Text |
| --- | --- | --- | --- |
| U1, U2 | Builder contract: turn discipline, checks before finishing, stop rules | build | adapted |
| U3 | Reviewer contract: verdict and evidence rules | review | adapted |
| U4 | Concise-reasoning note in the system prompt | both | verbatim |
| U6 | Native `grep`, `find` and `ls` tools are turned on | both | — |
| U7 | Overlapping hunks in one `edit` call are folded into one hunk | both | — |
| U8 | After a second failed edit, the current lines around the target are shown | build | verbatim |
| U9 | After 3 of the last 6 bash calls slice files, a tip suggests `read` | both | verbatim |
| U12 | A repeated loop gets one warning, then the run stops | both | verbatim |
| U13 | Recursive scans of `/`, the home directory or folders above the project are refused; review bash commands get a 120 s default and a 600 s limit | both | adapted |

### Model-specific (exact profiles)

| ID | Intervention | Profiles that use it |
| --- | --- | --- |
| M1 | Exact `provider/model` match behind `WORKHORSE_PROFILES` | all 11 |
| M2 | Thinking level per model and role. It only lowers the level you chose. | DeepSeek ×2, Luna, HY4 |
| M3 | No concise-reasoning note for the builder | DeepSeek ×2 |
| M6 | File inventory with the first message | DeepSeek ×2, MAI |
| M8 | A narrow read of a short file reads the whole file, once per file | SubQ |
| M9 | Shell-patch guard: use `edit` or `write`, not a heredoc or `sed -i` | DeepSeek ×2, Muse Ember 1.0 and 1.1 |
| M10 | Serial-lookup stop: batch reads after three single-call lookup turns | DeepSeek ×2, HY4 |
| M11 | Missing-path guard: lists the test files and the files near the missing path | 7 profiles |
| M12 | Edit-anchor guard: copy `oldText` exactly, with 3+ unique lines | 7 profiles |
| M19 | Passive telemetry: guards that a profile leaves off are recorded as "would have fired" in the tool result `details`, which the model does not see | all |

`profiles/study-profiles.json` lists every profile. It is generated from the study registry
in [harness/model-profiles.mjs](../harness/model-profiles.mjs) by
`scripts/build-profiles.mjs`, and `npm test` fails if the two differ.

### Not applied yet

These need parts of the study runtime that a plain Pi session does not have, such as step
cards, a list of the files a step may write, planned test commands, or a separate review
stage. The profile file lists their settings, but the package does not apply them.

| IDs | What is missing |
| --- | --- |
| U5 | The context pack is built by the study's planner. |
| U10 | The progress meter needs the planned test commands of a step. |
| U11 | The repeated-call guard watches the study runtime's own tools. |
| U14–U22 | Recovery contract, gate receipts, scope guard, worked-example gates and review refusals need the step workflow. |
| M4, M5, M7 | Luna's budget nudge needs a step budget. Seeded batched Turn 1 and SubQ's compact pre-hydration need the files a step names. |
| M8 (part) | SubQ's optimizer bypass is part of the study runtime. |
| M13–M18 | Completion and review calibration guards need the step workflow and review records. |

## How to read the results

The study's results are development evidence. The confirmatory three-arm run is
pre-registered and has not finished; see [PREREGISTRATION.md](../PREREGISTRATION.md). The
study ran inside a sandbox, on its own scenarios, with hidden graders and the full step
workflow. This package applies the subset of interventions that work in a plain Pi session.
Your results will depend on your tasks, your models and your providers. Effects that were
measured for one model are often reversed for another, so do not move a profile to a model it
was not measured on. Compare the arms on your own work.

## Check that it works on your machine

`scripts/smoke-test.sh` does what a new user does, in a temporary folder. It copies the
repository, runs `npm install` from the registry, the tests and the demo, then loads the
extension through the `pi` CLI in three ways: `pi -e`, `pi install` of the folder, and
`pi install` of the repository as a git URL. Pi runs with a temporary agent directory, so your
own Pi settings and packages stay unchanged. The demo checks its own output, so the script
fails if any intervention does not act as its profile specifies.

```sh
scripts/smoke-test.sh                                    # no API key needed
DEEPSEEK_API_KEY=… scripts/smoke-test.sh --live deepseek/deepseek-flash --repeats 3
```

Run these in `pi-package/`. `--live` also runs the example tasks under all three arms and checks
that every run finished and that each arm loaded only its own interventions. To run the test on
Linux with only Docker installed, run this in `pi-package/`:

```sh
docker run --rm -v "$PWD/..":/src:ro node:22-bookworm bash -c \
  'git config --global --add safe.directory "*" &&
   npm install -g @earendil-works/pi-coding-agent@1.9.1 &&
   /src/pi-package/scripts/smoke-test.sh'
```

Tested with Pi 1.9.1, the version the study used, on macOS (arm64, Node 24) and Linux
(arm64 and x86-64, Node 22).

## Development

```sh
npm test               # unit tests and the parity checks against ../harness
npm run demo           # scripted session, no API key; exits 1 if an intervention misbehaves
npm run profiles:check # profile file matches harness/model-profiles.mjs
```

The extension (`extensions/workhorse.ts`) only connects Pi events to the logic in `src/`,
which has no dependency on Pi.

## License

MIT for the code in this folder. See [LICENSE](LICENSE). The study texts and data in the rest
of the repository are under the licenses in the [repository LICENSE](../LICENSE).
