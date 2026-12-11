// File-aware tool ergonomics:
//   U7  fold overlapping hunks of one `edit` call into a single hunk
//   U8  after the 2nd consecutive failed `edit` of a file, show its current lines
//   M8  widen narrow `read` slices of short files to the whole file (SubQ profile)
//
// All three read files only inside the project directory (checked by realpath) and only
// files up to 4 MiB. Anything else passes through untouched.

import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

const MAX_FILE_BYTES = 4 * 1024 * 1024;

const normalizeEol = text => text.replace(/\r\n?/g, '\n');

/** Resolve `rawPath` to a regular file inside `cwd`, or null. */
export function resolveInsideProject(cwd, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const cleaned = rawPath.startsWith('@') ? rawPath.slice(1) : rawPath;
  // Paths Pi normalizes itself (~, file://, unusual spaces) are left to Pi.
  if (/^(?:~(?:[/\\]|$)|file:\/\/)|[\u00A0\u2000-\u200A\u202F\u205F\u3000]/.test(cleaned)) return null;
  try {
    const root = realpathSync(cwd);
    const candidate = isAbsolute(cleaned) ? cleaned : resolve(root, cleaned);
    if (lstatSync(candidate).isDirectory()) return null;
    const real = realpathSync(candidate);
    const rel = relative(root, real);
    if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return null;
    const st = statSync(real);
    return st.isFile() && st.size <= MAX_FILE_BYTES ? real : null;
  } catch {
    return null;
  }
}

function readInsideProject(cwd, rawPath) {
  const real = resolveInsideProject(cwd, rawPath);
  if (!real) return null;
  try { return normalizeEol(readFileSync(real, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function uniqueIndexOf(haystack, needle) {
  const first = haystack.indexOf(needle);
  if (first < 0 || haystack.indexOf(needle, first + 1) >= 0) return -1;
  return first;
}

// --- U7 ------------------------------------------------------------------------------

/**
 * If an `edit` input has 2+ hunks that overlap in the file, replace them in place with one
 * equivalent hunk. Only when every hunk matches exactly once, the overlaps form a single
 * region, and applying the hunks in order stays inside that region.
 * @returns {{folded: boolean, from?: number}}
 */
export function foldOverlappingEdits(input, cwd) {
  const edits = input?.edits;
  if (!Array.isArray(edits) || edits.length < 2) return { folded: false };
  if (!edits.every(e => typeof e?.oldText === 'string' && e.oldText && typeof e.newText === 'string')) return { folded: false };
  const original = readInsideProject(cwd, input.path);
  if (original === null) return { folded: false };
  const hunks = edits.map(e => ({ oldText: normalizeEol(e.oldText), newText: normalizeEol(e.newText) }));

  const spans = [];
  for (const h of hunks) {
    const at = uniqueIndexOf(original, h.oldText);
    if (at < 0) return { folded: false };
    spans.push({ start: at, end: at + h.oldText.length });
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  let { start, end } = spans[0];
  let overlaps = false;
  for (const span of spans.slice(1)) {
    if (span.start > end) return { folded: false }; // two separate regions: Pi handles these
    if (span.start < end) overlaps = true;
    end = Math.max(end, span.end);
  }
  if (!overlaps) return { folded: false };

  let current = original;
  let regionEnd = end;
  for (const h of hunks) {
    const at = uniqueIndexOf(current, h.oldText);
    if (at < start || at + h.oldText.length > regionEnd) return { folded: false };
    current = current.slice(0, at) + h.newText + current.slice(at + h.oldText.length);
    regionEnd += h.newText.length - h.oldText.length;
  }
  if (current === original) return { folded: false };
  input.edits = [{ oldText: original.slice(start, end), newText: current.slice(start, regionEnd) }];
  return { folded: true, from: edits.length };
}

// --- U8 ------------------------------------------------------------------------------

function bestAnchorLine(lines, oldText) {
  const candidates = normalizeEol(oldText).split('\n').map(l => l.trim()).filter(Boolean);
  for (const [i, candidate] of candidates.entries()) {
    if (i > 0 && candidate.length < 4) continue;
    let idx = lines.findIndex(line => line.trim() === candidate);
    if (idx < 0) idx = lines.findIndex(line => line.includes(candidate));
    if (idx >= 0) return idx;
  }
  return -1;
}

/** Tracks failed edits per file; returns the excerpt note on the 2nd consecutive failure. */
export function createEditMismatchHelper(cwd) {
  const failures = new Map();
  return {
    observe({ toolName, input, isError }) {
      if (toolName !== 'edit' && toolName !== 'write') return null;
      const key = resolveInsideProject(cwd, input?.path) ?? (typeof input?.path === 'string' ? resolve(cwd, input.path) : null);
      if (!key) return null;
      if (toolName === 'write' || !isError) { if (!isError) failures.delete(key); return null; }
      const count = (failures.get(key) ?? 0) + 1;
      failures.set(key, count);
      if (count < 2) return null;

      const content = readInsideProject(cwd, input.path);
      if (!content) return null;
      const lines = content.split('\n');
      if (lines.at(-1) === '') lines.pop();
      if (!lines.length) return null;
      const anchorText = input.oldText ?? input.edits?.[0]?.oldText ?? '';
      const anchor = bestAnchorLine(lines, anchorText);
      const from = anchor >= 0 ? Math.max(0, anchor - 20) : 0;
      const to = anchor >= 0 ? Math.min(lines.length, anchor + 21) : Math.min(lines.length, 40);
      const out = [];
      let chars = 0;
      for (let i = from; i < to; i += 1) {
        const text = lines[i].length > 400 ? `${lines[i].slice(0, 400)}…` : lines[i];
        const line = `${i + 1}: ${text}`;
        if (chars + line.length + 1 > 8000 && out.length) { out.push('... (truncated)'); break; }
        out.push(line);
        chars += line.length + 1;
      }
      return `[current file excerpt around line ${anchor >= 0 ? anchor + 1 : 1}:\n${out.join('\n')}\n]`;
    },
  };
}

// --- M8 ------------------------------------------------------------------------------

/**
 * On the `minNarrowReads`-th narrow read (`limit <= narrowLimit`) of a file with at most
 * `maxFileLines` lines, rewrite the read to cover the whole file. Once per file.
 */
export function createReadWidener(cwd, { maxFileLines = 400, narrowLimit = 120, minNarrowReads = 2 } = {}) {
  const narrowReads = new Map();
  const widened = new Set();
  return {
    observe(input) {
      if (!input || typeof input.path !== 'string') return { widened: false };
      if (!Number.isInteger(input.limit) || input.limit <= 0 || input.limit > narrowLimit) return { widened: false };
      const real = resolveInsideProject(cwd, input.path);
      if (!real || widened.has(real)) return { widened: false };
      const count = (narrowReads.get(real) ?? 0) + 1;
      narrowReads.set(real, count);
      if (count < minNarrowReads) return { widened: false };
      let text;
      try { text = normalizeEol(readFileSync(real, 'utf8').replace(/^\uFEFF/, '')); } catch { return { widened: false }; }
      const lineCount = text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0;
      if (lineCount > maxFileLines) return { widened: false };
      const { path } = input;
      for (const key of Object.keys(input)) delete input[key];
      Object.assign(input, { path, offset: 1, limit: maxFileLines });
      widened.add(real);
      return { widened: true, lineCount };
    },
  };
}
