// Standalone Layer 4 small-file read widener.
// Expands repeated narrow `read(offset, limit)` requests on workspace-confined
// regular files (<= 4 MiB) into a single whole-file read once per file.
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

export const MAX_HELPER_FILE_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_SMALL_FILE_LINES = 400;
export const DEFAULT_NARROW_READ_LIMIT = 120;

const normalizeLineEndings = text => text.replace(/\r\n?/g, '\n');

function cleanRawPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const cleaned = rawPath.startsWith('@') ? rawPath.slice(1) : rawPath;
  if (/^(?:~(?:[/\\]|$)|file:\/\/)|[\u00A0\u2000-\u200A\u202F\u205F\u3000]/.test(cleaned)) return null;
  return cleaned;
}

function resolveSafeFileInsideCwd(cwd, rawPath) {
  const cleaned = cleanRawPath(rawPath);
  if (cleaned === null) return null;
  let rootReal;
  try { rootReal = realpathSync(cwd); } catch { return null; }
  const candidate = isAbsolute(cleaned) ? cleaned : resolve(rootReal, cleaned);
  try {
    const lst = lstatSync(candidate);
    if (lst.isDirectory()) return null;
    const real = realpathSync(candidate);
    const rel = relative(rootReal, real);
    if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return null;
    const st = statSync(real);
    if (!st.isFile() || st.size > MAX_HELPER_FILE_BYTES) return null;
    return { real, size: st.size };
  } catch {
    return null;
  }
}

function countFileLines(rawContent) {
  const normalized = normalizeLineEndings(rawContent.replace(/^\uFEFF/, ''));
  if (!normalized.length) return 0;
  const parts = normalized.split('\n');
  return normalized.endsWith('\n') ? parts.length - 1 : parts.length;
}

/**
 * Tracks narrow slice `read` calls (`1 <= input.limit <= narrowLimit`) per file
 * inside `cwd`. Once a file reaches `minNarrowReads` narrow reads and its total
 * line count is `<= maxFileLines`, mutates `event.input` in place to
 * `{ path: input.path, offset: 1, limit: maxFileLines }` once per file.
 */
export function createSmallFileReadWidener({
  cwd = process.cwd(),
  maxFileLines = DEFAULT_MAX_SMALL_FILE_LINES,
  narrowLimit = DEFAULT_NARROW_READ_LIMIT,
  minNarrowReads = 2,
} = {}) {
  const lineCap = Number.isInteger(maxFileLines) && maxFileLines > 0
    ? maxFileLines
    : DEFAULT_MAX_SMALL_FILE_LINES;
  const narrowCap = Number.isInteger(narrowLimit) && narrowLimit > 0
    ? narrowLimit
    : DEFAULT_NARROW_READ_LIMIT;
  const minReads = Number.isInteger(minNarrowReads) && minNarrowReads > 0
    ? minNarrowReads
    : 2;
  const narrowReads = new Map();
  const widenedFiles = new Set();

  return {
    observeToolCall(event, { cwd: overrideCwd } = {}) {
      if (event?.toolName !== 'read') return { widened: false };
      const input = event.input;
      if (!input || typeof input !== 'object' || Array.isArray(input)) return { widened: false };
      if (typeof input.path !== 'string' || !input.path.trim()) return { widened: false };
      if (!Number.isInteger(input.limit) || input.limit <= 0 || input.limit > narrowCap) {
        return { widened: false };
      }

      const effectiveCwd = typeof overrideCwd === 'string' && overrideCwd ? overrideCwd : cwd;
      const safe = resolveSafeFileInsideCwd(effectiveCwd, input.path);
      if (!safe) return { widened: false };

      if (widenedFiles.has(safe.real)) return { widened: false };

      const count = (narrowReads.get(safe.real) ?? 0) + 1;
      narrowReads.set(safe.real, count);
      if (count < minReads) return { widened: false };

      let rawContent;
      try { rawContent = readFileSync(safe.real, 'utf8'); } catch { return { widened: false }; }
      const lineCount = countFileLines(rawContent);
      if (lineCount > lineCap) return { widened: false };

      const originalPath = input.path;
      for (const k of Object.keys(input)) delete input[k];
      input.path = originalPath;
      input.offset = 1;
      input.limit = lineCap;
      widenedFiles.add(safe.real);
      return { widened: true, lineCount };
    },
  };
}
