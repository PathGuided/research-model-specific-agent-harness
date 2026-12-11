// Checkout-relative file inventories for M6 (Turn-1 inventory), M10 (serial-lookup stop)
// and M11 (missing-path guard).
//
// Every path these functions emit is relative to the project directory. The study found
// that lists of absolute paths made one model worse: it copied and mangled them.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, posix } from 'node:path';
import { INVENTORY_FOOTER, missingPathGuard, serialLookupStop } from './texts.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'target', 'dist', 'build', 'coverage',
  '.next', '.cache', '__pycache__',
]);
const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[A-Za-z0-9]+$|_test\.(?:go|rs|exs|py|mjs|js|ts)$/;

/** Returns a clean relative path, or null for absolute, escaping, or build-output paths. */
export function toRelativePath(raw) {
  if (typeof raw !== 'string' || /[\p{Cc}\u2028\u2029]/u.test(raw)) return null;
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!trimmed || trimmed.startsWith('/') || isAbsolute(trimmed) || /^[A-Za-z]:\//.test(trimmed)) return null;
  const normalized = posix.normalize(trimmed);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null;
  return SKIP_DIRS.has(normalized.split('/')[0]) ? null : normalized;
}

function listViaGit(dir) {
  try {
    // H = indexed, R = deleted in the working tree, ? = untracked and not ignored.
    const out = execFileSync('git', ['-C', dir, 'ls-files', '-t', '-z', '--cached', '--deleted', '--others', '--exclude-standard'], {
      encoding: 'utf8', timeout: 2000, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const files = new Set();
    const deleted = new Set();
    for (const entry of out.split('\0')) {
      const path = entry.slice(2);
      if (!path || toRelativePath(path) !== path) continue;
      if (entry.startsWith('R ')) deleted.add(path);
      else if (!entry.startsWith('S ')) files.add(path);
    }
    return [...files].filter(p => !deleted.has(p)).sort();
  } catch (error) {
    // Outside a Git repository, walk the directory instead.
    return String(error?.stderr ?? '').includes('not a git repository') ? null : [];
  }
}

function listViaWalk(dir, { maxDepth = 5, maxFiles = 400 } = {}) {
  const results = [];
  const walk = (abs, rel, depth) => {
    if (depth > maxDepth || results.length >= maxFiles) return;
    let entries;
    try { entries = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name) || ent.isSymbolicLink()) continue;
      const child = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(join(abs, ent.name), child, depth + 1);
      else if (ent.isFile() && toRelativePath(child) === child) results.push(child);
    }
  };
  walk(dir, '', 0);
  return results.sort();
}

/** `{ allFiles, testFiles }` for the project, relative and sorted. */
export function collectInventory(dir) {
  if (typeof dir !== 'string' || !existsSync(dir)) return { allFiles: [], testFiles: [] };
  const allFiles = listViaGit(dir) ?? listViaWalk(dir);
  return { allFiles, testFiles: allFiles.filter(f => TEST_FILE_RE.test(f)) };
}

function cleanList(paths) {
  return [...new Set((Array.isArray(paths) ? paths : []).map(p => toRelativePath(String(p ?? ''))).filter(Boolean))];
}

/** M6: the Turn-1 inventory, capped at `maxChars`. Returns '' if even the empty form does not fit. */
export function formatTurn1Inventory({ files = [], testFiles = [], declaredWrites = [], maxTopFiles = 40, maxTestFiles = 15, maxChars = 2400 } = {}) {
  const all = cleanList(files).sort();
  const writes = cleanList(declaredWrites);
  const shown = [];
  const shownWrites = [];
  const tests = [];
  const render = () => {
    const omitted = all.length - shown.length;
    const count = omitted ? ` (${shown.length}/${all.length}, +${omitted} more)` : '';
    const fileList = shown.join(', ') || (all.length ? '(omitted)' : '(empty checkout)');
    const omittedWrites = writes.length - shownWrites.length;
    const writeList = [...shownWrites, ...(omittedWrites ? [`(+${omittedWrites} more)`] : [])];
    return [
      `[env] Checkout files (relative paths)${count}: ${fileList}`,
      ...(tests.length ? [`Existing test files: ${tests.join(', ')}`] : []),
      ...(writeList.length ? [`Declared writes: ${writeList.join(', ')}`] : []),
      INVENTORY_FOOTER,
    ].join('\n');
  };
  if (render().length > maxChars) return '';
  const fit = (dest, paths, limit) => {
    for (const path of paths) {
      if (dest.length >= limit) break;
      dest.push(path);
      if (render().length > maxChars) dest.pop();
    }
  };
  fit(shownWrites, writes, writes.length);
  fit(shown, all.slice(0, maxTopFiles), maxTopFiles);
  fit(tests, cleanList(testFiles).filter(p => !shown.includes(p)), maxTestFiles);
  return render();
}

/** M10: the inventory stop note (top 40 files). */
export function formatSerialLookupStop({ files = [], declaredWrites = [], maxTopFiles = 40 } = {}) {
  const top = files.slice(0, maxTopFiles);
  const writes = cleanList(declaredWrites);
  return serialLookupStop(top.length ? top.join(', ') : '(empty checkout)', writes.length ? writes.join(', ') : null);
}

/** Files most likely meant by a missing path: same directory, same top folder, similar name. */
export function nearbyFiles(allFiles, rawTarget, max = 30) {
  if (!allFiles.length) return [];
  const target = typeof rawTarget === 'string' ? rawTarget.trim().replace(/\\/g, '/') : '';
  const rel = toRelativePath(target);
  const targetDir = rel && dirname(rel) !== '.' ? dirname(rel) : '';
  const top = rel ? rel.split('/')[0] : '';
  const base = target.split('/').filter(Boolean).pop() ?? '';
  const stem = base.replace(/\.(?:test|spec)\.[A-Za-z0-9]+$|\.[A-Za-z0-9]+$/, '').toLowerCase();
  return allFiles
    .map(file => {
      const dir = dirname(file) === '.' ? '' : dirname(file);
      let score = 0;
      if (targetDir && dir === targetDir) score += 100;
      else if (targetDir && (dir.startsWith(`${targetDir}/`) || targetDir.startsWith(`${dir}/`))) score += 60;
      if (top && file.startsWith(`${top}/`)) score += 30;
      if (stem.length >= 3 && file.toLowerCase().includes(stem)) score += 40;
      return { file, score };
    })
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, max)
    .map(s => s.file);
}

/** M11: the missing-path note. */
export function formatMissingPath({ testFiles = [], nearby = [] } = {}) {
  return missingPathGuard(
    testFiles.length ? testFiles.slice(0, 25).join(', ') : '(none yet)',
    nearby.length ? nearby.slice(0, 30).join(', ') : '(none)',
  );
}
