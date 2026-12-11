// M9–M12: the four mid-session habit guards (the study's "Track D").
//
// Each guard watches tool results for one mechanical trigger and, when it fires, appends one
// note to that tool result. Each has a cooldown in turns and a cap per session. When no
// guard fires, nothing is added: the model sees exactly what it would see without them.

import { classifyBashCommand, LOOKUP_BASH_KINDS } from './shell.mjs';
import { formatMissingPath, formatSerialLookupStop, nearbyFiles } from './inventory.mjs';
import { EDIT_ANCHOR_GUARD, SHELL_PATCH_GUARD } from './texts.mjs';

export const HABIT_GUARDS = Object.freeze({
  shellPatchGuard: { id: 'M9', cooldownTurns: 2, maxFires: 2 },
  serialLookupStop: { id: 'M10', cooldownTurns: 4, maxFires: 2, minSerialStreak: 3 },
  missingPathGuard: { id: 'M11', cooldownTurns: 3, maxFires: 2 },
  editAnchorGuard: { id: 'M12', cooldownTurns: 2, maxFires: 3 },
});

const MISSING_PATH_RE = /\bENOENT\b|No such file or directory|cannot access/i;
const EDIT_NO_MATCH_RE = /Could not find|Found \d+ occurrences|overlap|must be unique|invalid/i;
const LOOKUP_TOOLS = new Set(['read', 'ls', 'find', 'grep']);

/** True when a tool call only looks things up (M10's definition of a lookup). */
export function isLookupCall(toolName, input) {
  if (LOOKUP_TOOLS.has(toolName)) return true;
  return toolName === 'bash' && LOOKUP_BASH_KINDS.has(classifyBashCommand(input?.command));
}

function missingTarget(toolName, input, text) {
  const direct = input?.path ?? input?.file_path;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (toolName === 'bash') return /['"`]([^'"`\n]+)['"`]/.exec(text)?.[1] ?? '';
  return '';
}

/**
 * @param {object} options
 * @param {Record<string, boolean>} options.enabled  which guards may fire, keyed as in HABIT_GUARDS
 * @param {() => {allFiles: string[], testFiles: string[]}} options.inventory
 * @param {string[]} [options.declaredWrites]
 */
export function createHabitGuards({ enabled = {}, inventory, declaredWrites = [] }) {
  const state = Object.fromEntries(Object.keys(HABIT_GUARDS).map(k => [k, { count: 0, lastTurn: -1000 }]));
  let cached = null;
  let cachedTurn = null;
  const getInventory = turn => {
    if (cachedTurn !== turn) { cached = inventory(); cachedTurn = turn; } // at most one scan per turn
    return cached;
  };
  const ready = (name, turn) => {
    const cfg = HABIT_GUARDS[name];
    const st = state[name];
    return enabled[name] === true && st.count < cfg.maxFires && turn - st.lastTurn >= cfg.cooldownTurns;
  };
  const fire = (name, turn, note) => {
    state[name].count += 1;
    state[name].lastTurn = turn;
    return { id: HABIT_GUARDS[name].id, guard: name, note };
  };

  return {
    counts: () => Object.fromEntries(Object.entries(state).map(([k, v]) => [k, v.count])),
    /**
     * @param {{toolName: string, input: object, text: string, isError: boolean, turn: number, serialStreak: number}} result
     * @returns {{id: string, guard: string, note: string}[]}
     */
    observe({ toolName, input = {}, text = '', isError = false, turn = 0, serialStreak = 0 }) {
      const fired = [];
      let missingPathFired = false;

      if (toolName === 'bash' && ready('shellPatchGuard', turn) && classifyBashCommand(input.command) === 'INLINE_SHELL_PATCH') {
        fired.push(fire('shellPatchGuard', turn, SHELL_PATCH_GUARD));
      }

      if (isError && ['read', 'edit', 'bash'].includes(toolName) && MISSING_PATH_RE.test(text) && ready('missingPathGuard', turn)) {
        const inv = getInventory(turn);
        const note = formatMissingPath({ testFiles: inv.testFiles, nearby: nearbyFiles(inv.allFiles, missingTarget(toolName, input, text)) });
        fired.push(fire('missingPathGuard', turn, note));
        missingPathFired = true;
      }

      if (isError && toolName === 'edit' && !missingPathFired && !MISSING_PATH_RE.test(text)
        && EDIT_NO_MATCH_RE.test(text) && ready('editAnchorGuard', turn)) {
        fired.push(fire('editAnchorGuard', turn, EDIT_ANCHOR_GUARD));
      }

      if (!missingPathFired && serialStreak >= HABIT_GUARDS.serialLookupStop.minSerialStreak
        && ready('serialLookupStop', turn) && isLookupCall(toolName, input)) {
        const inv = getInventory(turn);
        fired.push(fire('serialLookupStop', turn, formatSerialLookupStop({ files: inv.allFiles, declaredWrites })));
      }
      return fired;
    },
  };
}

/**
 * M10's streak: consecutive turns that made exactly one tool call and did no work
 * (no edit, write, test run or build step). Call once per completed turn.
 */
export function nextSerialStreak(streak, toolCalls) {
  if (toolCalls.length !== 1) return 0;
  const [{ name, input }] = toolCalls;
  if (['edit', 'write', 'apply_patch'].includes(name)) return 0;
  if (name === 'bash' && ['INLINE_SHELL_PATCH', 'TEST_RUN', 'SETUP'].includes(classifyBashCommand(input?.command))) return 0;
  return streak + 1;
}
