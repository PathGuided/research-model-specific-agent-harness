// Shell command parsing shared by the guards: a small tokenizer (quotes, heredocs,
// redirections, control operators) and classifiers built on it.
// Used by U9 (bash-slice tip), U13 (broad-traversal refusal), M9 (shell-patch guard)
// and M10 (serial-lookup stop). See docs/interventions-catalog.md.

import { basename } from 'node:path';

const SHELL_LEAD_KEYWORDS = new Set(['then', 'do', 'else', 'elif', '!', '{']);
const SHELL_WRAPPERS = new Set(['command', 'exec', 'time', 'nohup', 'setsid', 'nice', 'ionice', 'stdbuf', 'sudo']);
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const REDIR_OP_RE = /^(?:\d*(?:>>?|<<?-?|<>|&>>?|>&\d*|>&-|<&\d*|<&-))$/;

/** Remove heredoc bodies so their contents are not parsed as commands. */
export function stripHeredocBodies(command) {
  const text = String(command ?? '');
  let out = '';
  let i = 0;
  const pending = [];

  const consumeBodies = () => {
    while (pending.length > 0 && i < text.length) {
      const { delimiter, stripTabs } = pending.shift();
      while (i < text.length) {
        const start = i;
        while (i < text.length && text[i] !== '\n') i += 1;
        let line = text.slice(start, i).replace(/\r$/, '');
        if (i < text.length) { i += 1; out += '\n'; }
        if (stripTabs) line = line.replace(/^\t+/, '');
        if (line === delimiter) break;
      }
    }
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n') {
      out += ch;
      i += 1;
      consumeBodies();
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end < 0 ? text.length : end + 1;
      out += text.slice(i, stop);
      i = stop;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '\\') {
      out += text.slice(i, i + 2);
      i += 2;
    } else if (ch === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      let j = i + 2;
      const stripTabs = text[j] === '-';
      if (stripTabs) j += 1;
      while (text[j] === ' ' || text[j] === '\t') j += 1;
      let delimiter = '';
      while (j < text.length && !/[\s;|&()<>]/.test(text[j])) {
        const c = text[j];
        if (c === "'" || c === '"') {
          const end = text.indexOf(c, j + 1);
          delimiter += text.slice(j + 1, end < 0 ? text.length : end);
          j = end < 0 ? text.length : end + 1;
        } else if (c === '\\') {
          delimiter += text[j + 1] ?? '';
          j += 2;
        } else {
          delimiter += c;
          j += 1;
        }
      }
      if (delimiter) pending.push({ delimiter, stripTabs });
      out += text.slice(i, j);
      i = j;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/**
 * Split a command into `{ kind: 'op' | 'redir' | 'word', value, quoted? }` tokens.
 * Heredoc bodies and comments are dropped.
 */
export function tokenizeShell(command) {
  const text = stripHeredocBodies(command);
  const tokens = [];
  let i = 0;
  const isWordEnd = c => c === undefined || ' \t\r\n;|&()'.includes(c);

  const readRedir = start => {
    let j = start;
    if (text.startsWith('&>', j)) {
      j += 2;
      if (text[j] === '>') j += 1;
      return j;
    }
    const op = text[j];
    j += 1;
    if (op === '>' && text[j] === '>') return j + 1;
    if (op === '<' && text[j] === '<') {
      j += 1;
      return text[j] === '<' || text[j] === '-' ? j + 1 : j;
    }
    if (text[j] === '&' || (op === '<' && text[j] === '>')) {
      j += 1;
      if (text[j] === '-') return j + 1;
      while (/\d/.test(text[j] ?? '')) j += 1;
    }
    return j;
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') { i += 1; continue; }
    if (ch === '#') { while (i < text.length && text[i] !== '\n') i += 1; continue; }
    const two = text.slice(i, i + 2);
    if (ch === '\n' || two === '&&' || two === '||' || two === '|&') {
      const value = ch === '\n' ? '\n' : two;
      tokens.push({ kind: 'op', value });
      i += value.length;
      continue;
    }
    if (two === '&>' || ch === '>' || ch === '<') {
      const end = readRedir(i);
      tokens.push({ kind: 'redir', value: text.slice(i, end) });
      i = end;
      continue;
    }
    if (';|&()'.includes(ch)) { tokens.push({ kind: 'op', value: ch }); i += 1; continue; }

    let value = '';
    let quoted = false;
    let pushedRedir = false;
    while (!isWordEnd(text[i])) {
      const c = text[i];
      if (c === '>' || c === '<') {
        if (/^\d*$/.test(value)) {
          // fd-prefixed redirection such as 2>/dev/null or 2>&1
          const end = readRedir(i);
          tokens.push({ kind: 'redir', value: value + text.slice(i, end) });
          value = '';
          i = end;
          pushedRedir = true;
        }
        break;
      }
      if (c === "'") {
        quoted = true;
        const end = text.indexOf("'", i + 1);
        value += text.slice(i + 1, end < 0 ? text.length : end);
        i = end < 0 ? text.length : end + 1;
      } else if (c === '"') {
        quoted = true;
        i += 1;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === '\\' && i + 1 < text.length) { value += text[i + 1]; i += 2; } else { value += text[i]; i += 1; }
        }
        i += 1;
      } else if (c === '\\') {
        if (text[i + 1] !== '\n') value += text[i + 1] ?? '';
        i += 2;
      } else {
        value += c;
        i += 1;
      }
    }
    if (!pushedRedir && (value || quoted)) tokens.push({ kind: 'word', value, quoted });
  }
  return tokens;
}

/** Split tokens into simple commands at control operators. */
export function splitCommands(tokens) {
  const commands = [[]];
  for (const tok of tokens) {
    if (tok.kind === 'op') commands.push([]);
    else commands[commands.length - 1].push(tok);
  }
  return commands.filter(cmd => cmd.length > 0);
}

/**
 * Drop redirections, env assignments and wrappers (`env`, `timeout`, `nohup`, …) from one
 * simple command. Returns `{ cmd, args }` with the program's base name, or null.
 */
export function commandAndArgs(tokens) {
  const words = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'redir') {
      // `2>&1` and `>&-` carry their target; other redirections consume the next word.
      if (!/[<>]&(?:\d+|-)$/.test(tok.value) && tokens[i + 1]?.kind === 'word') i += 1;
    } else if (tok.kind === 'word') {
      words.push(tok);
    }
  }
  let idx = 0;
  const skipOptions = valueFlags => {
    while (idx < words.length && words[idx].value.startsWith('-')) {
      idx += valueFlags.has(words[idx].value) ? 2 : 1;
    }
  };
  while (idx < words.length) {
    const { value, quoted } = words[idx];
    if (quoted) break;
    if (SHELL_LEAD_KEYWORDS.has(value) || ENV_ASSIGN_RE.test(value)) { idx += 1; continue; }
    if (value === 'env') {
      idx += 1;
      while (idx < words.length && (words[idx].value.startsWith('-') || ENV_ASSIGN_RE.test(words[idx].value))) {
        idx += ['-u', '-C', '-S'].includes(words[idx].value) ? 2 : 1;
      }
      continue;
    }
    if (value === 'timeout') {
      idx += 1;
      skipOptions(new Set(['-k', '-s', '--signal', '--kill-after']));
      idx += 1; // duration
      continue;
    }
    if (SHELL_WRAPPERS.has(value)) {
      idx += 1;
      skipOptions(new Set(['-n', '-u']));
      continue;
    }
    break;
  }
  if (idx >= words.length) return null;
  return { cmd: basename(words[idx].value), args: words.slice(idx + 1).map(w => w.value) };
}

/** Remove a leading `cd <cwd> &&`, which only repeats where the shell already starts. */
export function stripRedundantCd(command, cwd) {
  const trimmed = String(command ?? '').trim();
  if (!cwd) return trimmed;
  const match = /^cd\s+(?:'([^']*)'|"([^"]*)"|(\S+))\s*&&\s*/.exec(trimmed);
  if (!match) return trimmed;
  const target = (match[1] ?? match[2] ?? match[3]).replace(/\/+$/, '');
  return target === cwd.replace(/\/+$/, '') || target === '.' ? trimmed.slice(match[0].length) : trimmed;
}

// --- U9: a bash call that only prints part of one or more files -------------------------

function hasControlOrRedirection(tokens) {
  return tokens.some(t => t.kind === 'op' || t.kind === 'redir' || (t.kind === 'word' && !t.quoted && REDIR_OP_RE.test(t.value)));
}

/** True for `sed -n 'a,bp' f`, `awk 'NR>=a' f`, `cat f`, `nl f`, `head -n N f`, `tail f`. */
export function isPureFileSliceCommand(command, cwd = null) {
  if (typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed || trimmed.includes('\n') || /`|\$\(/.test(trimmed)) return false;
  const tokens = tokenizeShell(stripRedundantCd(trimmed, cwd));
  if (tokens.length === 0 || hasControlOrRedirection(tokens)) return false;
  const parsed = commandAndArgs(tokens);
  if (!parsed || parsed.args.length === 0) return false;
  const { cmd, args } = parsed;

  if (cmd === 'sed') {
    const printExpr = /(?:^|;|\s)(?:\d+(?:,(?:\d+|\$))?|\/.+\/)p(?:$|;|\s)/;
    let quiet = false;
    let hasPrint = false;
    let files = 0;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === '-e' || arg === '--expression') {
        if (printExpr.test(args[i + 1] ?? '')) hasPrint = true;
        i += 1;
      } else if (arg === '-f' || arg === '--file' || arg.startsWith('--in-place') || (/^-[a-zA-Z]+$/.test(arg) && arg.includes('i'))) {
        return false;
      } else if (arg === '-n' || arg === '--quiet' || arg === '--silent' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(arg)) {
        quiet = true;
      } else if (arg.startsWith('-')) {
        continue;
      } else if (!hasPrint && printExpr.test(arg)) {
        hasPrint = true;
      } else {
        files += 1;
      }
    }
    return quiet && hasPrint && files >= 1;
  }

  if (cmd === 'awk' || cmd === 'gawk' || cmd === 'mawk') {
    let program = null;
    let files = 0;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === '-F' || arg === '-v') { i += 1; continue; }
      if (arg === '-f' || arg === '--file') return false;
      if (arg.startsWith('-')) continue;
      if (program === null) program = arg;
      else files += 1;
    }
    if (!program || files < 1 || !/\bF?NR\b/.test(program)) return false;
    return !/>>|\bprintf?\b[^;{}]*>(?!=)/.test(program);
  }

  if (cmd === 'nl' || cmd === 'cat' || cmd === 'head' || cmd === 'tail') {
    let files = 0;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (cmd === 'tail' && (arg === '--follow' || (/^-[a-zA-Z]+$/.test(arg) && /[fF]/.test(arg)))) return false;
      if ((cmd === 'head' || cmd === 'tail') && (arg === '-n' || arg === '-c')) { i += 1; continue; }
      if (cmd === 'nl' && ['-b', '-n', '-s', '-w', '-v', '-i'].includes(arg)) { i += 1; continue; }
      if (arg === '--') { files += args.length - i - 1; break; }
      if (!arg.startsWith('-')) files += 1;
    }
    return files >= 1;
  }
  return false;
}

// --- M9 / M10: what kind of work a bash command does ----------------------------------

const SOURCE_EXT = '(?:mjs|cjs|js|ts|tsx|jsx|rs|ex|exs|py|go|html|css|json|toml|md)';
const INLINE_SHELL_PATCH_RE = new RegExp([
  String.raw`\bsed\s+-[a-zA-Z]*i\b`,
  String.raw`\bperl\s+-[a-zA-Z]*i\b`,
  String.raw`\bruby\s+-[a-zA-Z]*i\b`,
  String.raw`(?:python3?|node)\s+(?:-[ce]|(?:-\s+)?<<)[\s\S]*(?:writeFileSync|writeFile|write_text|writelines|open\s*\([^)]*['"][wa])`,
  String.raw`\bcat\s+<<[^\n]+>\s*(?!\/dev\/null|\/tmp\/)[^\s;&|]+\.${SOURCE_EXT}\b`,
  String.raw`\bcat\s+>\s*(?!\/dev\/null|\/tmp\/)[^\s;&|]+\.${SOURCE_EXT}\s+<<`,
  String.raw`\btee\s+(?:-a\s+)?(?!\/dev\/null|\/tmp\/)[^\s;&|]+\.${SOURCE_EXT}\b`,
  String.raw`\bapply_patch\b`,
].join('|'));

const TEST_CMD_RE = /(?:^|[;&|]\s*)(?:(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*(?:node\s+(?:[^\n;&|]*--test\b|[^\n;&|]*\.(?:test|spec)\.[a-z]+)|npm\s+(?:run\s+)?test\b|pnpm\s+(?:run\s+)?test\b|yarn\s+(?:run\s+)?test\b|bun\s+test\b|vitest\b|jest\b|pytest\b|python3?\s+-m\s+(?:pytest|unittest)\b|cargo\s+test\b|mix\s+test\b|go\s+test\b|rspec\b|make\s+test\b))/;
const GIT_OP_RE = /(?:^|[;&|]\s*)git\s+(?:status|diff|log|show|add|commit|checkout|restore|reset|branch|rev-parse|ls-files|stash|rm)\b/;
const SETUP_CMD_RE = /(?:^|[;&|]\s*)(?:npm\s+(?:install|ci|run\s+build)\b|pnpm\s+(?:install|build)\b|yarn\s+install\b|cargo\s+(?:check|build|clippy|fmt)\b|mix\s+(?:deps\.get|compile|format)\b|pip3?\s+install\b|make\b|tsc\b|eslint\b|prettier\b)/;
const SEARCH_CMD_RE = /(?:^|[;&|]\s*)(?:rg|grep|egrep|fgrep|ag|ack|fd|find)\b/;
const READ_CMD_RE = /(?:^|[;&|]\s*)(?:cat|head|tail|nl|less|more|wc|jq|sed\s+-n|awk)\b/;
const LIST_CMD_RE = /(?:^|[;&|]\s*)(?:ls|tree|pwd|stat|file|readlink|which|env|printenv)\b/;

function stripLeadingCdAndEnv(command) {
  let s = String(command ?? '').trim();
  for (let i = 0; i < 4; i += 1) {
    const next = s
      .replace(/^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*(?:&&|;)\s*/, '')
      .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)+/, '')
      .trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/**
 * Classify a bash command as INLINE_SHELL_PATCH, TEST_RUN, GIT_OP, SETUP, SEARCH, READ, LIST or OTHER.
 * INLINE_SHELL_PATCH means the command writes a source file through the shell (M9's trigger).
 */
export function classifyBashCommand(command) {
  const raw = String(command ?? '');
  const stripped = stripLeadingCdAndEnv(raw);
  if (INLINE_SHELL_PATCH_RE.test(raw)) return 'INLINE_SHELL_PATCH';
  if (TEST_CMD_RE.test(stripped)) return 'TEST_RUN';
  if (GIT_OP_RE.test(stripped)) return 'GIT_OP';
  if (SETUP_CMD_RE.test(stripped)) return 'SETUP';
  if (SEARCH_CMD_RE.test(stripped)) return 'SEARCH';
  if (READ_CMD_RE.test(stripped)) return 'READ';
  if (LIST_CMD_RE.test(stripped)) return 'LIST';
  return 'OTHER';
}

export const LOOKUP_BASH_KINDS = new Set(['SEARCH', 'READ', 'LIST']);
