// One Pi session's worth of interventions, independent of Pi itself so it can be tested by
// replaying tool events. extensions/workhorse.ts forwards Pi's events here.
//
// Roles follow the study: `build` (the study's step owner) and `review` (stage reviewer).
// Which interventions run in which role matches the study harness; see README.md.

import { CONCISE_REASONING, BUILDER_CONTRACT, REVIEWER_CONTRACT } from './texts.mjs';
import { collectInventory, formatTurn1Inventory } from './inventory.mjs';
import { createHabitGuards, HABIT_GUARDS, nextSerialStreak } from './habit-guards.mjs';
import { createEditMismatchHelper, createReadWidener, foldOverlappingEdits } from './files.mjs';
import { applyReviewTimeout, broadTraversalRefusal, createBashSliceTip, createRunawayGuard } from './loop-guards.mjs';

export const ROLES = Object.freeze(['build', 'review']);

function textOf(content) {
  return Array.isArray(content) ? content.filter(b => b?.type === 'text').map(b => b.text ?? '').join('\n') : String(content ?? '');
}

/**
 * @param {object} options
 * @param {string} options.cwd            project directory
 * @param {'build'|'review'} options.role
 * @param {object|null} options.profile   a study profile, or null for the universal layer only
 * @param {string} [options.home]
 * @param {() => {allFiles: string[], testFiles: string[]}} [options.inventory]
 */
export function createWorkhorseSession({ cwd, role = 'build', profile = null, home, inventory } = {}) {
  if (!ROLES.includes(role)) throw new Error(`Unknown role ${JSON.stringify(role)}; expected build or review`);
  const build = role === 'build';
  const levers = build && profile ? profile.build : {};
  const getInventory = inventory ?? (() => collectInventory(cwd));

  const habitLive = createHabitGuards({ enabled: levers, inventory: getInventory });
  // M19: the same guards with every lever on, kept silent, to record what would have fired.
  const habitShadow = createHabitGuards({ enabled: Object.fromEntries(Object.keys(HABIT_GUARDS).map(k => [k, true])), inventory: getInventory });
  const editHelper = build ? createEditMismatchHelper(cwd) : null;
  const widener = build && levers.readWidener ? createReadWidener(cwd, levers.readWidener) : null;
  const sliceTip = createBashSliceTip(cwd);
  const runaway = createRunawayGuard();

  let turn = 0;
  let serialStreak = 0;
  const counts = {};
  const shadowCounts = {};
  const count = (map, id) => { map[id] = (map[id] ?? 0) + 1; };

  return {
    role,
    profile,

    /** U1–U4 as system-prompt sections. */
    systemSections() {
      const sections = { workhorse_role: build ? BUILDER_CONTRACT : REVIEWER_CONTRACT };
      if (!(build && profile?.build?.suppressConciseReasoning)) sections.workhorse_reasoning = CONCISE_REASONING; // M3
      return sections;
    },

    /** M6: the Turn-1 inventory text, or null. */
    turn1Message() {
      if (!build || !levers.turn1Inventory) return null;
      const inv = getInventory();
      return formatTurn1Inventory({ files: inv.allFiles, testFiles: inv.testFiles }) || null;
    },

    /** M2: the study's thinking level for this role, or null to leave it. */
    targetThinking() {
      return (build ? profile?.build?.thinking : profile?.review?.thinking) ?? null;
    },

    startTurn() { turn += 1; return turn; },

    /** @param {{name: string, input: object}[]} toolCalls the calls the turn made */
    endTurn(toolCalls) {
      serialStreak = nextSerialStreak(serialStreak, toolCalls);
      runaway.endTurn();
    },

    /** A new user prompt starts fresh loop detection. */
    resetLoops() { runaway.reset(); },

    /**
     * Before a tool runs. May rewrite `input` in place.
     * @returns {{block?: {reason: string, terminate?: boolean}, events: object[]}}
     */
    toolCall(toolName, input) {
      const events = [];
      const stop = runaway.checkCall(toolName);
      if (stop) {
        count(counts, 'U12');
        events.push({ id: 'U12', action: 'stopped run', kind: stop.kind });
        return { block: { reason: stop.reason, terminate: true }, events };
      }
      const refusal = broadTraversalRefusal(toolName, input, cwd, home);
      if (refusal) {
        count(counts, 'U13');
        events.push({ id: 'U13', action: 'refused traversal' });
        return { block: { reason: refusal }, events };
      }
      if (toolName === 'edit') {
        const folded = foldOverlappingEdits(input, cwd);
        if (folded.folded) { count(counts, 'U7'); events.push({ id: 'U7', action: `folded ${folded.from} hunks` }); }
      }
      if (toolName === 'read' && widener) {
        const widened = widener.observe(input);
        if (widened.widened) { count(counts, 'M8'); events.push({ id: 'M8', action: `widened read to ${widened.lineCount} lines` }); }
      }
      if (toolName === 'bash' && !build && applyReviewTimeout(input)) {
        events.push({ id: 'U13', action: `review timeout ${input.timeout}s` });
      }
      return { events };
    },

    /**
     * After a tool runs.
     * @returns {{notes: string[], events: object[]}} notes to append to the tool result
     */
    toolResult({ toolName, input = {}, content, isError = false }) {
      const notes = [];
      const events = [];
      const text = textOf(content);
      const add = (id, note) => { notes.push(note); count(counts, id); events.push({ id, action: 'note' }); };

      const excerpt = editHelper?.observe({ toolName, input, isError });
      if (excerpt) add('U8', excerpt);
      const tip = sliceTip.observe(toolName, input);
      if (tip) add('U9', tip);
      const loop = runaway.observe({ toolName, input, content, isError });
      if (loop) add('U12', loop);

      if (build) {
        const live = habitLive.observe({ toolName, input, text, isError, turn, serialStreak });
        for (const hit of live) add(hit.id, hit.note);
        const liveIds = new Set(live.map(h => h.id));
        for (const hit of habitShadow.observe({ toolName, input, text, isError, turn, serialStreak })) {
          if (liveIds.has(hit.id) || levers[hit.guard]) continue;
          count(shadowCounts, hit.id);
          events.push({ id: hit.id, action: 'would have fired' });
        }
      }
      return { notes, events };
    },

    /** Counts of interventions that acted, and habit guards that would have fired. */
    summary() {
      return { turn, fired: { ...counts }, wouldHaveFired: { ...shadowCounts } };
    },
  };
}
