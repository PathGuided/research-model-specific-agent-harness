#!/usr/bin/env node
// Run your own tasks under the study's three arms and compare them.
//
//   node scripts/ab.mjs run --tasks tasks.json --model deepseek/deepseek-flash [options]
//   node scripts/ab.mjs summary <out dir>
//
// Arms (the same three the study compares):
//   vanilla    stock Pi: no extensions at all
//   universal  this package with the model-specific layer off (WORKHORSE_PROFILES=0)
//   profiled   this package with the model-specific layer on  (WORKHORSE_PROFILES=1)
//
// tasks.json:
//   { "tasks": [ { "name": "health-route", "repo": "../my-app", "prompt": "Add …", "check": "npm test" } ] }
// `repo` is relative to tasks.json. `check` runs in the working copy with AB_TASK_DIR set to the
// folder that holds tasks.json, so a check can live where the agent cannot edit it.
// See examples/tasks.json.
//
// Each run works in a fresh copy of the task's repository (a `git clone` of committed HEAD, or
// a plain copy of a directory that is not a git repository, which is then committed), runs
// `pi --mode json` with the prompt, then runs `check` in the clone: exit code 0 is a pass.
// Every arm runs with `--no-extensions`, so other installed extensions do not take part.
//
// Options:
//   --arms vanilla,universal,profiled   arms to run (default: all three)
//   --repeats N                         runs per task and arm (default 1)
//   --thinking LEVEL                    starting thinking level passed to pi
//   --out DIR                           where runs are written (default ./workhorse-ab)
//   --timeout-min N                     per-run limit for pi (default 30)
//   --pi PATH                           pi executable (default: pi on PATH)
//   --keep                              keep the clones (default: delete after the check)

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { metricsFromJsonl } from '../src/run-metrics.mjs';

const EXTENSION = fileURLToPath(new URL('../extensions/workhorse.ts', import.meta.url));
const ARMS = {
  vanilla: { args: [], env: {} },
  universal: { args: ['-e', EXTENSION], env: { WORKHORSE_PROFILES: '0' } },
  profiled: { args: ['-e', EXTENSION], env: { WORKHORSE_PROFILES: '1' } },
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

function runPi({ pi, cwd, args, env, outFile, timeoutMs }) {
  return new Promise(resolvePromise => {
    const started = Date.now();
    const child = spawn(pi, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = createWriteStream(outFile);
    let stderr = '';
    child.stdout.pipe(out);
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      out.end(() => resolvePromise({ code, signal, stderr, wallMs: Date.now() - started }));
    });
  });
}

function copyRepository(repo, work) {
  const git = (...args) => spawnSync('git', args, { cwd: work, encoding: 'utf8' });
  if (existsSync(join(repo, '.git'))) {
    const clone = spawnSync('git', ['clone', '--quiet', '--no-hardlinks', repo, work], { encoding: 'utf8' });
    if (clone.status !== 0) fail(`git clone failed for ${repo}: ${clone.stderr}`);
    return;
  }
  cpSync(repo, work, { recursive: true });
  git('init', '--quiet');
  git('add', '.');
  const commit = git('-c', 'user.name=workhorse-ab', '-c', 'user.email=workhorse-ab@example.invalid', 'commit', '--quiet', '-m', 'task start');
  if (commit.status !== 0) fail(`could not commit the copy of ${repo}: ${commit.stderr}`);
}

async function run(values) {
  if (!values.tasks || !values.model) fail('usage: ab.mjs run --tasks tasks.json --model provider/model [--arms …] [--repeats N]');
  const tasksFile = resolve(values.tasks);
  const { tasks } = JSON.parse(readFileSync(tasksFile, 'utf8'));
  if (!Array.isArray(tasks) || !tasks.length) fail('tasks.json needs a non-empty "tasks" array');
  const arms = (values.arms ?? 'vanilla,universal,profiled').split(',').map(a => a.trim());
  for (const arm of arms) if (!ARMS[arm]) fail(`unknown arm ${arm}; expected vanilla, universal or profiled`);
  const repeats = Number(values.repeats ?? 1);
  const outDir = resolve(values.out ?? 'workhorse-ab');
  const timeoutMs = Number(values['timeout-min'] ?? 30) * 60_000;
  const pi = values.pi ?? 'pi';

  for (const task of tasks) {
    for (const key of ['name', 'repo', 'prompt', 'check']) if (!task[key]) fail(`task ${JSON.stringify(task.name ?? task)} is missing "${key}"`);
    task.repo = resolve(dirname(tasksFile), task.repo);
    if (!existsSync(task.repo)) fail(`${task.repo} does not exist`);
  }

  // Interleave arms inside each repeat so slow periods of a provider affect every arm alike.
  for (let n = 1; n <= repeats; n += 1) {
    for (const task of tasks) {
      for (const arm of arms) {
        const dir = join(outDir, task.name, `${arm}-${n}`);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        const work = join(dir, 'work');
        copyRepository(task.repo, work);

        const args = ['--mode', 'json', '--no-session', '--no-extensions', ...ARMS[arm].args, '--model', values.model,
          ...(values.thinking ? ['--thinking', values.thinking] : []), task.prompt];
        process.stdout.write(`${task.name} · ${arm} · run ${n}: `);
        const piRun = await runPi({ pi, cwd: work, args, env: ARMS[arm].env, outFile: join(dir, 'events.jsonl'), timeoutMs });
        const check = spawnSync('sh', ['-c', task.check], {
          cwd: work, encoding: 'utf8', timeout: 10 * 60_000, env: { ...process.env, AB_TASK_DIR: dirname(tasksFile) },
        });
        const metrics = metricsFromJsonl(readFileSync(join(dir, 'events.jsonl'), 'utf8'));
        const result = {
          task: task.name, arm, repeat: n, model: values.model, thinking: values.thinking ?? null,
          pass: check.status === 0, piExitCode: piRun.code, piSignal: piRun.signal, wallMs: piRun.wallMs, ...metrics,
        };
        writeFileSync(join(dir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
        writeFileSync(join(dir, 'check.log'), `${check.stdout ?? ''}${check.stderr ?? ''}`);
        if (piRun.code !== 0) writeFileSync(join(dir, 'pi-stderr.log'), piRun.stderr);
        if (!values.keep) rmSync(work, { recursive: true, force: true });
        console.log(`${result.pass ? 'pass' : 'FAIL'} in ${(result.wallMs / 1000).toFixed(0)} s, ${result.turns} turns, $${result.costUsd.toFixed(4)}`);
      }
    }
  }
  summary(outDir);
}

const median = xs => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

function summary(outDir) {
  const results = [];
  for (const task of existsSync(outDir) ? readdirSync(outDir) : []) {
    const taskDir = join(outDir, task);
    for (const run of readdirSync(taskDir)) {
      const file = join(taskDir, run, 'result.json');
      if (existsSync(file)) results.push(JSON.parse(readFileSync(file, 'utf8')));
    }
  }
  if (!results.length) fail(`no result.json files under ${outDir}`);
  const arms = [...new Set(results.map(r => r.arm))].sort((a, b) => Object.keys(ARMS).indexOf(a) - Object.keys(ARMS).indexOf(b));
  const rows = arms.map(arm => {
    const rs = results.filter(r => r.arm === arm);
    const ids = {};
    const shadow = {};
    for (const r of rs) for (const [id, n] of Object.entries(r.acted ?? {})) ids[id] = (ids[id] ?? 0) + n;
    for (const r of rs) for (const [id, n] of Object.entries(r.wouldHaveFired ?? {})) shadow[id] = (shadow[id] ?? 0) + n;
    return {
      arm,
      runs: rs.length,
      passed: `${rs.filter(r => r.pass).length}/${rs.length}`,
      'median wall s': (median(rs.map(r => r.wallMs)) / 1000).toFixed(0),
      'median turns': median(rs.map(r => r.turns)),
      'single-call turns': `${Math.round(100 * rs.reduce((a, r) => a + r.singleCallTurns, 0) / Math.max(1, rs.reduce((a, r) => a + r.turns, 0)))}%`,
      'median cost $': median(rs.map(r => r.costUsd)).toFixed(4),
      'interventions acted': Object.entries(ids).sort().map(([id, n]) => `${id}×${n}`).join(' ') || '—',
      'would have fired': Object.entries(shadow).sort().map(([id, n]) => `${id}×${n}`).join(' ') || '—',
    };
  });
  console.log(`\n${results.length} runs in ${outDir}\n`);
  console.table(rows);
  console.log('Small samples vary a lot run to run. Use --repeats and several tasks before drawing conclusions.');
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tasks: { type: 'string' }, model: { type: 'string' }, arms: { type: 'string' }, repeats: { type: 'string' },
    thinking: { type: 'string' }, out: { type: 'string' }, 'timeout-min': { type: 'string' }, pi: { type: 'string' },
    keep: { type: 'boolean' },
  },
});
const [command, dir] = positionals;
if (command === 'run') await run(values);
else if (command === 'summary') summary(resolve(dir ?? values.out ?? 'workhorse-ab'));
else fail('usage: ab.mjs run --tasks tasks.json --model provider/model [options]\n       ab.mjs summary <out dir>');
