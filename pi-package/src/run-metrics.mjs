// Reads the JSONL that `pi --mode json` writes and returns the numbers the comparison
// script reports: turns, tool calls, tokens, cost, and which interventions acted.

import { NOTE_SIGNATURES } from './texts.mjs';

function textBlocks(content) {
  return Array.isArray(content) ? content.filter(b => b?.type === 'text').map(b => b.text ?? '') : [String(content ?? '')];
}

/** @param {string} jsonl  the full stdout of one `pi --mode json` run */
export function metricsFromJsonl(jsonl) {
  const m = {
    turns: 0, toolCalls: 0, singleCallTurns: 0, errors: 0,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0,
    acted: {}, wouldHaveFired: {},
  };
  const add = (map, id) => { map[id] = (map[id] ?? 0) + 1; };
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === 'turn_end') m.turns += 1;
    if (event.type !== 'message_end') continue;
    const msg = event.message ?? {};
    if (msg.role === 'assistant') {
      const calls = (msg.content ?? []).filter(b => b?.type === 'toolCall').length;
      m.toolCalls += calls;
      if (calls === 1) m.singleCallTurns += 1;
      if (msg.stopReason === 'error') m.errors += 1;
      const u = msg.usage ?? {};
      m.inputTokens += u.input ?? 0;
      m.outputTokens += u.output ?? 0;
      m.cacheReadTokens += u.cacheRead ?? 0;
      m.cacheWriteTokens += u.cacheWrite ?? 0;
      m.costUsd += u.cost?.total ?? 0;
    } else if (msg.role === 'toolResult') {
      const events = msg.details?.workhorse;
      if (Array.isArray(events)) {
        for (const e of events) add(e.action === 'would have fired' ? m.wouldHaveFired : m.acted, e.id);
      } else {
        // A tool result the package did not touch can still carry a refusal from tool_call.
        const first = textBlocks(msg.content)[0] ?? '';
        if (first.startsWith(NOTE_SIGNATURES.U13)) add(m.acted, 'U13');
        if (first.startsWith('Runaway loop stopped')) add(m.acted, 'U12');
      }
    }
  }
  m.costUsd = Math.round(m.costUsd * 1e6) / 1e6;
  return m;
}
