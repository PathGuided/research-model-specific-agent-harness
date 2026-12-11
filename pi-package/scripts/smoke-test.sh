#!/usr/bin/env bash
# Smoke test: do what a new user does, from a clean copy, and check each step.
#
#   scripts/smoke-test.sh                        # test this checkout's working tree
#   scripts/smoke-test.sh --source <git url>     # test a published repository instead
#   scripts/smoke-test.sh --live deepseek/deepseek-flash [--repeats 3]
#
# Steps:
#   1. Copy the repository (tracked and untracked files that git does not ignore, so the copy
#      holds what a commit would hold) or clone --source.
#   2. npm install from the registry, npm test, and the demo with its self-check.
#   3. Load the extension through the pi CLI in three ways: `pi -e`, `pi install` of the
#      package folder, and `pi install` of the repository as a git URL (served from localhost,
#      so pi clones it exactly as it would clone the published repository).
#   4. With --live: run the bundled example tasks under all three arms against a real model,
#      and check that every run finished and that each arm loaded what it should.
#
# Pi uses a temporary agent directory (PI_CODING_AGENT_DIR), so your own Pi settings and
# installed packages are not read or changed. Live runs need the model's API key in the
# environment, for example DEEPSEEK_API_KEY. Everything is written under one temporary folder,
# which is removed at the end unless you pass --keep.
#
# Needs: git, Node 22.19 or newer, npm, and pi (`npm install -g @earendil-works/pi-coding-agent`).

set -euo pipefail

SOURCE=""
LIVE_MODEL=""
REPEATS=1
KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --source) SOURCE="$2"; shift 2 ;;
    --live) LIVE_MODEL="$2"; shift 2 ;;
    --repeats) REPEATS="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

PACKAGE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$PACKAGE_DIR/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/workhorse-smoke.XXXXXX")"
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  if [ "$KEEP" = 1 ]; then echo "Kept $WORK"; else rm -rf "$WORK"; fi
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
pass() { printf '   ok: %s\n' "$*"; }
fail() { printf '   FAILED: %s\n' "$*" >&2; exit 1; }

step "Prerequisites"
for tool in git node npm pi; do command -v "$tool" >/dev/null || fail "$tool is not on PATH"; done
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=19)?0:1)' \
  || fail "Node $(node -v) is too old; Pi needs 22.19 or newer"
pass "node $(node -v), npm $(npm -v), pi $(pi --version 2>/dev/null | tail -1), $(uname -sm)"

step "Get the repository"
REPO="$WORK/repo"
if [ -n "$SOURCE" ]; then
  git clone --quiet "$SOURCE" "$REPO"
  pass "cloned $SOURCE"
else
  mkdir -p "$REPO"
  (cd "$REPO_DIR" && git ls-files -co --exclude-standard -z) | (cd "$REPO_DIR" && xargs -0 tar cf -) | (cd "$REPO" && tar xf -)
  git -C "$REPO" init --quiet
  git -C "$REPO" add .
  git -C "$REPO" -c user.name=smoke -c user.email=smoke@example.invalid commit --quiet -m snapshot
  pass "copied the working tree of $REPO_DIR ($(git -C "$REPO" ls-files | wc -l | tr -d ' ') files)"
fi
PKG="$REPO/pi-package"
[ -f "$PKG/package.json" ] || fail "pi-package/package.json is missing"

step "npm install (from the registry)"
(cd "$PKG" && npm install --no-audit --no-fund --loglevel=error >/dev/null)
pass "installed pi-coding-agent $(node -p "require('$PKG/node_modules/@earendil-works/pi-coding-agent/package.json').version")"

step "npm test"
(cd "$PKG" && npm test --silent > "$WORK/test.log" 2>&1) || { tail -40 "$WORK/test.log"; fail "unit tests"; }
# Node prints "ℹ pass 28" (spec reporter) or "# pass 28" (TAP), depending on version and terminal.
PASSED="$(grep -E '^(ℹ|#) pass [0-9]+' "$WORK/test.log" | grep -oE '[0-9]+$' || true)"
SKIPPED="$(grep -E '^(ℹ|#) skipped [0-9]+' "$WORK/test.log" | grep -oE '[0-9]+$' || true)"
[ "${PASSED:-0}" -gt 0 ] || { tail -40 "$WORK/test.log"; fail "no tests ran"; }
[ "${SKIPPED:-0}" -eq 0 ] || fail "$SKIPPED tests were skipped; the parity tests need the full repository"
pass "$PASSED tests passed, none skipped"

step "Demo (scripted model, no API key)"
(cd "$PKG" && npm run --silent demo > "$WORK/demo.log" 2>&1) || { cat "$WORK/demo.log"; fail "demo self-check"; }
pass "$(tail -1 "$WORK/demo.log")"

export PI_CODING_AGENT_DIR="$WORK/agent"
mkdir -p "$PI_CODING_AGENT_DIR"
loaded() { pi --offline "$@" --help 2>&1 | grep -q -- '--workhorse'; }

step "pi -e loads the extension"
loaded -ne -e "$PKG/extensions/workhorse.ts" || fail "pi -e did not register the --workhorse flag"
pass "the --workhorse flag is registered"

step "pi install <package folder>"
pi install "$PKG" >/dev/null
loaded || fail "the installed package did not load"
pi remove "$PKG" >/dev/null
loaded && fail "the package still loads after pi remove"
pass "installed, loaded, removed"

step "pi install <git URL> (served from localhost)"
SERVE="$WORK/serve"
BARE="$SERVE/PathGuided/research-model-specific-agent-harness.git"
mkdir -p "$(dirname "$BARE")"
git clone --quiet --bare "$REPO" "$BARE"
git -C "$BARE" update-server-info
# A static file server is enough for git's "dumb HTTP" protocol.
node -e '
  const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
  const root = process.argv[1];
  const server = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, data) => (err ? res.writeHead(404).end() : res.end(data)));
  });
  server.listen(0, "127.0.0.1", () => console.log(server.address().port));
' "$SERVE" > "$WORK/port" &
SERVER_PID=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$WORK/port" ] && break; sleep 0.3; done
GIT_URL="http://localhost:$(cat "$WORK/port")/PathGuided/research-model-specific-agent-harness.git"
pi install "$GIT_URL" > "$WORK/git-install.log" 2>&1 || { cat "$WORK/git-install.log"; fail "pi install of the git URL"; }
loaded || fail "the package installed from git did not load"
pass "pi cloned the repository, and the root package.json pointed it at the extension"
kill "$SERVER_PID" 2>/dev/null || true
wait "$SERVER_PID" 2>/dev/null || true
SERVER_PID=""
pi remove "$GIT_URL" >/dev/null

if [ -n "$LIVE_MODEL" ]; then
  step "Live: example tasks under three arms on $LIVE_MODEL ($REPEATS run(s) per task and arm)"
  # The temporary agent directory has no stored login, so the key must come from the
  # environment (for example DEEPSEEK_API_KEY).
  (cd "$PKG" && node scripts/ab.mjs run --tasks examples/tasks.json --model "$LIVE_MODEL" \
     --repeats "$REPEATS" --out "$WORK/ab") | tee "$WORK/ab.log"
  node -e '
    const fs = require("node:fs"), path = require("node:path");
    const out = process.argv[1];
    const problems = [];
    let runs = 0;
    for (const task of fs.readdirSync(out)) for (const run of fs.readdirSync(path.join(out, task))) {
      const dir = path.join(out, task, run);
      const r = JSON.parse(fs.readFileSync(path.join(dir, "result.json"), "utf8"));
      const events = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
      runs += 1;
      if (r.piExitCode !== 0) problems.push(`${task}/${run}: pi exited with ${r.piExitCode} ${r.piSignal ?? ""}`);
      if (r.turns === 0) problems.push(`${task}/${run}: no model turns (check the API key)`);
      const hasPackage = events.includes("workhorse_role");
      const hasInventory = events.includes("\"customType\":\"workhorse-inventory\"");
      if ((r.arm === "vanilla") === hasPackage) problems.push(`${task}/${run}: package loaded=${hasPackage} in the ${r.arm} arm`);
      if (r.arm === "universal" && hasInventory) problems.push(`${task}/${run}: model-specific inventory in the universal arm`);
    }
    if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
    console.log(`   ok: ${runs} runs finished; each arm loaded only what it should`);
  ' "$WORK/ab" || fail "live runs"
fi

step "Smoke test passed"
