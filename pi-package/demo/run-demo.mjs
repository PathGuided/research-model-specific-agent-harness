#!/usr/bin/env node
// See every Phase-1 intervention act in about a second, with no API key.
//
//   npm install && npm run demo
//
// The demo runs a real Pi session with this package loaded. The model is Pi's scripted
// test model ("faux"), registered under the provider/model name `deepseek/deepseek-flash`
// so that the study's DeepSeek profile applies. The script makes the habits the study
// measured on purpose: patching a file through a shell heredoc, guessing a test file name,
// retrying an edit with a wrong anchor, reading one file per turn, and slicing files with
// sed. It runs twice: with the model-specific layer on (WORKHORSE_PROFILES=1) and off (0).
// For each step it prints what the model received in the tool result besides the tool's
// own output.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';

const EXTENSION = fileURLToPath(new URL('../extensions/workhorse.ts', import.meta.url));

// Each step is one model turn: a label and the tool calls the scripted model makes.
const STEPS = [
  ['patches a source file with a shell heredoc', [['bash', { command: "cat > src/router.mjs <<'EOF'\nexport const routes = ['/'];\nEOF" }]]],
  ['guesses a test file name that does not exist', [['read', { path: 'test/router.test.mjs' }]]],
  ['edits with an anchor that is not in the file', [['edit', { path: 'src/routes.mjs', edits: [{ oldText: "export const routes = [\n  '/signup',", newText: "export const routes = [\n  '/health',\n  '/signup'," }] }]]],
  ['retries the same wrong edit', [['edit', { path: 'src/routes.mjs', edits: [{ oldText: "export const routes = [\n  '/signup',", newText: "export const routes = [\n  '/health',\n  '/signup'," }] }]]],
  ['reads one file this turn', [['read', { path: 'src/routes.mjs' }]]],
  ['reads one file this turn', [['read', { path: 'package.json' }]]],
  ['reads one file this turn', [['read', { path: 'README.md' }]]],
  ['reads one more file alone', [['read', { path: 'test/routes.test.mjs' }]]],
  ['slices a file with sed', [['bash', { command: "sed -n '1,20p' src/routes.mjs" }]]],
  ['slices a file with cat', [['bash', { command: 'cat package.json' }]]],
  ['slices a file with head', [['bash', { command: 'head -n 5 README.md' }]]],
  ['sends one edit whose two hunks overlap', [['edit', { path: 'src/routes.mjs', edits: [
    { oldText: 'export const routes = [', newText: '// Public routes\nexport const routes = [' },
    { oldText: "export const routes = [\n  '/',", newText: "export const routes = [\n  '/',\n  '/health'," },
  ] }]]],
  ['searches the whole home directory', [['bash', { command: 'grep -rn TODO ~' }]]],
  ...Array.from({ length: 7 }, (_, i) => [`runs the same failing command (${i + 1} of 7)`, [['bash', { command: 'node scripts/missing.mjs' }]]]),
  ['finishes', []],
];

function makeProject() {
  const dir = mkdtempSync(join(tmpdir(), 'workhorse-demo-'));
  const files = {
    'package.json': '{ "name": "demo", "type": "module", "scripts": { "test": "node --test" } }\n',
    'README.md': '# demo\n',
    'src/routes.mjs': "// Route table\nimport { health } from './health.mjs';\n\nexport const routes = [\n  '/',\n  '/login',\n];\n",
    'test/routes.test.mjs': "import { routes } from '../src/routes.mjs';\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  return dir;
}

async function run(profilesOn) {
  process.env.WORKHORSE_PROFILES = profilesOn ? '1' : '0';
  const cwd = makeProject();
  const agentDir = mkdtempSync(join(tmpdir(), 'workhorse-demo-agent-'));
  try {
    const faux = fauxProvider({ provider: 'deepseek', models: [{ id: 'deepseek-flash', reasoning: true }] });
    let firstContext = null;
    faux.setResponses(STEPS.map(([, calls], i) => context => {
      if (i === 0) firstContext = JSON.stringify(context);
      return calls.length
        ? fauxAssistantMessage(calls.map(([name, args]) => fauxToolCall(name, args)), { stopReason: 'toolUse' })
        : fauxAssistantMessage('Done.');
    }));
    const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false });
    modelRuntime.registerNativeProvider(faux.provider);
    const model = modelRuntime.getModel('deepseek', 'deepseek-flash');
    // The thinking levels Pi's built-in deepseek-flash model supports, so `max` is not clamped.
    model.thinkingLevelMap = { minimal: null, low: 'low', medium: null, high: 'high', max: 'max' };
    const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, additionalExtensionPaths: [EXTENSION] });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd, agentDir, modelRuntime, resourceLoader,
      model,
      thinkingLevel: 'max',
      sessionManager: SessionManager.inMemory(),
    });
    await session.bindExtensions({});

    const received = []; // per tool result: notes appended by the package, and would-have-fired guards
    session.subscribe(event => {
      if (event.type !== 'message_end' || event.message.role !== 'toolResult') return;
      const blocks = event.message.content.filter(b => b.type === 'text');
      const first = blocks[0]?.text ?? '';
      const clip = t => (t.length > 110 ? `${t.slice(0, 110)}…` : t);
      const blocked = /^(Refused broad traversal|Runaway loop stopped)/.test(first) ? clip(first) : null;
      const notes = blocks.slice(1).map(b => clip(b.text.split('\n')[0]));
      const events = event.message.details?.workhorse ?? [];
      const shadow = events.filter(e => e.action === 'would have fired').map(e => e.id);
      const acted = events.filter(e => e.action !== 'note' && e.action !== 'would have fired').map(e => `${e.id} ${e.action}`);
      const ids = events.filter(e => e.action !== 'would have fired').map(e => e.id);
      if (blocked?.startsWith('Refused broad traversal')) ids.push('U13');
      if (blocked?.startsWith('Runaway loop stopped')) ids.push('U12 stop');
      received.push({ notes, shadow, acted, blocked, ids, ok: !event.message.isError });
    });
    await session.prompt('Add a /health route and its test.');

    return {
      thinking: session.thinkingLevel,
      tools: session.getActiveToolNames().filter(t => ['grep', 'find', 'ls'].includes(t)),
      builderContract: firstContext?.includes('Turn discipline') ?? false,
      conciseReasoning: firstContext?.includes('CONCISE REASONING') ?? false,
      inventory: firstContext?.includes('[env] Checkout files (relative paths)') ?? false,
      received,
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
}

const on = await run(true);
const off = await run(false);

const yes = b => (b ? 'yes' : 'no');
console.log('Model: deepseek/deepseek-flash (scripted), starting thinking level: max\n');
console.log('Session setup                         WORKHORSE_PROFILES=1   WORKHORSE_PROFILES=0');
console.log(`  thinking level after start (M2)     ${on.thinking.padEnd(22)} ${off.thinking}`);
console.log(`  grep/find/ls tools enabled (U6)     ${(on.tools.join(',') || 'no').padEnd(22)} ${off.tools.join(',') || 'no'}`);
console.log(`  builder contract in prompt (U1–U2)  ${yes(on.builderContract).padEnd(22)} ${yes(off.builderContract)}`);
console.log(`  concise-reasoning note (U4, M3)     ${yes(on.conciseReasoning).padEnd(22)} ${yes(off.conciseReasoning)}`);
console.log(`  Turn-1 file inventory (M6)          ${yes(on.inventory).padEnd(22)} ${yes(off.inventory)}`);
console.log('\nWhat the model received after each tool call, besides the tool output:\n');

let r = 0;
for (const [label, calls] of STEPS) {
  if (!calls.length) continue;
  console.log(`Model ${label}:`);
  for (const [name] of calls) {
    const a = on.received[r];
    const b = off.received[r];
    r += 1;
    const show = x => {
      if (!x) return '(not reached: the run had stopped)';
      if (x.blocked) return `call blocked: ${x.blocked}`;
      const parts = [x.notes.length ? x.notes.join(' + ') : '(nothing)'];
      if (x.acted.length) parts.push(`[${x.acted.join(', ')}; edit ${x.ok ? 'succeeded' : 'failed'}]`);
      if (x.shadow.length) parts.push(`[would have fired: ${x.shadow.join(', ')}]`);
      return parts.join('   ');
    };
    console.log(`  ${name.padEnd(5)} profiles on : ${show(a)}`);
    console.log(`  ${''.padEnd(5)} profiles off: ${show(b)}`);
  }
}
console.log('\n"would have fired" is recorded in the tool result details for comparison; the model never sees it.');

// Check the result, so the demo also works as a smoke test: exit code 1 if an intervention
// did not act as the study profile says it should.
const acted = arm => new Set(arm.received.flatMap(x => x.ids));
const shadowed = arm => new Set(arm.received.flatMap(x => x.shadow));
const universal = ['U7', 'U8', 'U9', 'U12', 'U12 stop', 'U13'];
const habits = ['M9', 'M10', 'M11', 'M12'];
const problems = [];
const expect = (ok, what) => { if (!ok) problems.push(what); };
for (const [name, arm] of [['profiles on', on], ['profiles off', off]]) {
  expect(arm.tools.length === 3, `${name}: grep, find and ls are not all enabled (U6)`);
  expect(arm.builderContract, `${name}: builder contract missing from the system prompt (U1–U2)`);
  for (const id of universal) expect(acted(arm).has(id), `${name}: ${id} did not act`);
}
expect(on.thinking === 'high' && off.thinking === 'max', `thinking levels ${on.thinking}/${off.thinking}, expected high/max (M2)`);
expect(!on.conciseReasoning && off.conciseReasoning, 'concise-reasoning note not removed only with profiles on (M3)');
expect(on.inventory && !off.inventory, 'Turn-1 inventory not sent only with profiles on (M6)');
for (const id of habits) {
  expect(acted(on).has(id), `profiles on: ${id} did not act`);
  expect(!acted(off).has(id), `profiles off: ${id} acted`);
  expect(shadowed(off).has(id), `profiles off: ${id} not recorded as would-have-fired (M19)`);
}
expect(shadowed(on).size === 0, `profiles on: unexpected would-have-fired ${[...shadowed(on)].join(', ')}`);
if (problems.length) {
  console.error(`\nDEMO CHECK FAILED:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('\nDemo check passed: every intervention acted as the study profile specifies.');
