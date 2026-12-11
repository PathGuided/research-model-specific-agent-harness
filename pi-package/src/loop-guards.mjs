// Universal session guards:
//   U9   bash-slice read tip
//   U12  runaway-loop guard (warn once, then stop the run)
//   U13  broad-traversal refusal and a default timeout for reviewer shell commands

import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { commandAndArgs, isPureFileSliceCommand, splitCommands, tokenizeShell } from './shell.mjs';
import { BASH_SLICE_TIP, runawayStop, runawayWarning, traversalRefusal } from './texts.mjs';

// --- U9 ------------------------------------------------------------------------------

/** Returns the tip when 3 of the last 6 bash calls only sliced files; the window then resets. */
export function createBashSliceTip(cwd, { windowSize = 6, threshold = 3 } = {}) {
  const recent = [];
  return {
    observe(toolName, input) {
      if (toolName !== 'bash') return null;
      const isSlice = isPureFileSliceCommand(input?.command, cwd);
      recent.push(isSlice);
      if (recent.length > windowSize) recent.shift();
      if (!isSlice || recent.filter(Boolean).length < threshold) return null;
      recent.length = 0;
      return BASH_SLICE_TIP;
    },
  };
}

// --- U12 -----------------------------------------------------------------------------

const sha = text => createHash('sha256').update(text).digest('hex');
const READ_ONLY_TOOLS = new Set(['read', 'ls', 'find', 'grep']);
const MUTATING_TOOLS = new Set(['write', 'edit', 'apply_patch']);

function stableJson(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (seen.has(value)) return '"<cycle>"';
  seen.add(value);
  const out = Array.isArray(value)
    ? `[${value.map(v => stableJson(v, seen)).join(',')}]`
    : `{${Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => `${JSON.stringify(k)}:${stableJson(value[k], seen)}`).join(',')}}`;
  seen.delete(value);
  return out;
}

function resultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content === undefined ? '' : JSON.stringify(content);
  return content.map(b => (b?.type === 'text' ? (b.text ?? '') : JSON.stringify(b))).join('\n');
}

/** Hide volatile details (timestamps, ids, paths, numbers) so repeats compare equal. */
export function normalizeForComparison(raw) {
  let text = String(raw ?? '');
  if (text.length > 32768) text = `${text.slice(0, 16384)}\n...\n${text.slice(-16384)}`;
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '<ts>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/(?<![\w./~-])\/(?:[A-Za-z0-9_.@+-]+\/)+[A-Za-z0-9_.@+-]*/g, '<path>')
    .replace(/(?<![A-Za-z0-9])(?:0x)?[0-9a-f]{7,}(?![A-Za-z0-9])/gi, '<hex>')
    .replace(/\d+(?:\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLoop(window) {
  const n = window.length;
  const last = window[n - 1];
  if (n >= 4) {
    const [a1, b1, a2, b2] = window.slice(-4);
    if (a1.action === a2.action && b1.action === b2.action && a1.action !== b1.action
      && a1.output === a2.output && b1.output === b2.output && a1.isError === a2.isError && b1.isError === b2.isError) {
      return { kind: 'abab_action_cycle', description: `alternating ${a2.tool} / ${b2.tool} cycle with unchanged results`, tools: [a2.tool, b2.tool] };
    }
  }
  let run = 0;
  for (let i = n - 1; i >= 0 && window[i].action === last.action; i -= 1) run += 1;
  if (run >= 4 && (!READ_ONLY_TOOLS.has(last.tool) || window.slice(-4).every(e => e.output === last.output))) {
    return { kind: 'exact_action_repeat', description: `${run} consecutive identical ${last.tool} calls`, tools: [last.tool] };
  }
  if (last.isError) {
    run = 0;
    for (let i = n - 1; i >= 0 && window[i].isError && window[i].output === last.output; i -= 1) run += 1;
    if (run >= 4) {
      return { kind: 'same_error_family', description: `${run} consecutive failing calls with the same error`, tools: window.slice(-4).map(e => e.tool) };
    }
  }
  run = 0;
  for (let i = n - 1; i >= 0 && window[i].tool === last.tool && window[i].isError === last.isError && window[i].output === last.output; i -= 1) run += 1;
  if (run >= 5) {
    const distinctInputs = new Set(window.slice(-5).map(e => e.input)).size > 1;
    const exempt = !last.isError && distinctInputs && (MUTATING_TOOLS.has(last.tool) || last.empty);
    if (!exempt) {
      return { kind: 'exact_result_repeat', description: `${run} consecutive ${last.tool} calls returned the same result`, tools: [last.tool] };
    }
  }
  return null;
}

/**
 * Watches the last 16 tool results. The first time a loop is seen it returns a warning to
 * append. If the same loop continues twice more after the warning (or a second kind of
 * loop appears), `checkCall` blocks the next matching call and ends the run.
 */
export function createRunawayGuard({ windowSize = 16 } = {}) {
  let window = [];
  let warned = new Map(); // kind -> repeats after warning
  let pendingStop = null;

  return {
    reset() { window = []; warned = new Map(); pendingStop = null; },
    observe({ toolName, input, content, isError }) {
      const tool = toolName || 'unknown';
      const inputKey = sha(stableJson(input ?? null));
      const normalized = normalizeForComparison(resultText(content));
      window.push({ tool, action: `${tool}\0${inputKey}`, input: inputKey, output: sha(normalized), isError: Boolean(isError), empty: !normalized });
      if (window.length > windowSize) window.shift();
      const loop = detectLoop(window);
      if (!loop) { warned.clear(); pendingStop = null; return null; }
      let note = null;
      if (!warned.has(loop.kind)) {
        warned.set(loop.kind, 0);
        note = runawayWarning(loop.kind, loop.description);
      } else {
        warned.set(loop.kind, warned.get(loop.kind) + 1);
      }
      if (warned.size >= 2 || warned.get(loop.kind) >= 2) {
        pendingStop = { kind: loop.kind, tools: new Set(loop.tools), reason: runawayStop(loop.kind, loop.description) };
      }
      return note;
    },
    /** For `tool_call`: returns a terminating block once a stop is armed. */
    checkCall(toolName) {
      if (!pendingStop || (!pendingStop.tripped && !pendingStop.tools.has(toolName))) return null;
      pendingStop.tripped = true;
      return { block: true, reason: pendingStop.reason, terminate: true, kind: pendingStop.kind };
    },
    endTurn() { if (pendingStop?.tripped) pendingStop = null; },
  };
}

// --- U13 -----------------------------------------------------------------------------

function recursiveTargets(cmd, args) {
  const positional = args.filter(a => !a.startsWith('-'));
  if (cmd === 'find' || cmd === 'fd' || cmd === 'tree' || cmd === 'du') {
    const firstOption = args.findIndex(a => a.startsWith('-') && !['-H', '-L', '-P'].includes(a));
    const before = (firstOption < 0 ? args : args.slice(0, firstOption)).filter(a => !a.startsWith('-'));
    if (cmd === 'fd') return positional.slice(1, 2).length ? positional.slice(1, 2) : ['.'];
    return before.length ? before : ['.'];
  }
  if (cmd === 'rg' || cmd === 'ag' || cmd === 'ack') {
    const hasPatternFlag = args.some(a => a === '-e' || a === '--regexp' || a.startsWith('--regexp=') || a === '-f' || a === '--file');
    const targets = hasPatternFlag ? positional : positional.slice(1);
    return targets.length ? targets : ['.'];
  }
  if (cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep') {
    const recursive = args.some(a => a === '--recursive' || a === '--dereference-recursive' || /^-[a-zA-Z]*[rR]/.test(a));
    if (!recursive) return [];
    const targets = positional.slice(1);
    return targets.length ? targets : ['.'];
  }
  if (cmd === 'ls') {
    const recursive = args.some(a => a === '--recursive' || /^-[a-zA-Z]*R/.test(a));
    return recursive ? (positional.length ? positional : ['.']) : [];
  }
  return [];
}

function containsOrIs(dir, path) {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** `/`, the home directory and its ancestors, and every directory that contains the project. */
function isBroad(target, cwd, home) {
  const abs = resolve(cwd, target.replace(/^~(?=\/|$)/, home));
  return abs === '/' || containsOrIs(abs, home) || (abs !== resolve(cwd) && containsOrIs(abs, cwd));
}

/**
 * Returns the refusal text when a call would recursively scan `/`, the home directory, or a
 * directory that contains the project. Recursive scans elsewhere pass through.
 */
export function broadTraversalRefusal(toolName, input, cwd, home = homedir()) {
  let targets = [];
  if (toolName === 'bash') {
    for (const tokens of splitCommands(tokenizeShell(input?.command ?? ''))) {
      const parsed = commandAndArgs(tokens);
      if (parsed) targets.push(...recursiveTargets(parsed.cmd, parsed.args));
    }
  } else if (toolName === 'grep' || toolName === 'find' || toolName === 'ls') {
    targets = typeof input?.path === 'string' && input.path ? [input.path] : [];
    if (toolName === 'ls') targets = []; // the ls tool is not recursive
  }
  const broad = targets.find(t => !t.includes('$') && isBroad(t, cwd, home));
  return broad ? traversalRefusal(broad) : null;
}

/** U13: reviewer shell commands get a 120 s timeout unless they set one; 600 s at most. */
export function applyReviewTimeout(input) {
  if (!input || typeof input !== 'object') return false;
  if (!Number.isFinite(input.timeout)) { input.timeout = 120; return true; }
  if (input.timeout > 600) { input.timeout = 600; return true; }
  return false;
}
