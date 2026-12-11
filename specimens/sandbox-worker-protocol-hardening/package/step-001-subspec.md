# Step 1 — Harden worker protocol, JSON parser, pipe drain, and reaping

Harden the zero-dependency `sandbox-worker` Rust binary (`src/main.rs` and `src/json.rs`) for authenticated framing, malformed-input resilience, lossless child pipe draining, full process-group reaping, and non-blocking filesystem execution.

```yaml
planning:
  version: 2
  step: 1
  output_file: step-001-subspec.md
  verdict: ready
```

```yaml
verification:
  strategy: test-first
  commands:
    - 'PATH="$HOME/.cargo/bin:$PATH" RUSTFLAGS="-D warnings" cargo check --offline --all-targets'
    - 'PATH="$HOME/.cargo/bin:$PATH" RUSTFLAGS="-D warnings" cargo test --offline'
  test_files:
    - src/json.rs
    - src/main.rs
  cases:
    - "Pre-init frames (ping, fs.*, proc.*, empty/missing nonce init) emit no stdout response; valid init arms nonce; every subsequent outbound frame carries that nonce; duplicate init fails with code EPROTO."
    - "Protocol pipes move off fds 0/1 to private FD_CLOEXEC descriptors and fds 0/1 point to /dev/null so spawned children cannot inherit or forge frames on the protocol stream."
    - "Malformed JSON header in a validly framed message does not crash the worker or kill in-flight children; when initialized and numeric id is recoverable, responds with code EINVAL and keeps serving."
    - "JSON parser accepts nesting depth 64, rejects depth 65+ without stack overflow, and decodes unpaired UTF-16 surrogates (high or low, including before another escape) to U+FFFD while preserving valid surrogate pairs."
    - "proc.spawn rejects non-string argv entries with code EINVAL."
    - "Child stdout/stderr drain via poll() with PIPE_IDLE_GRACE (250 ms) after direct child exit; all proc.data frames strictly precede proc.exit, fast burst output is never truncated, and silent leaked descendants do not hang proc.exit."
    - "Timeout watchdog sends killpg SIGTERM then unconditional killpg SIGKILL after TIMEOUT_KILL_GRACE (2 s) even if direct child exited; lingering process groups remain targetable by proc.kill and are reaped on stdin EOF."
    - "fs.access, fs.stat, fs.readdir, fs.mkdir, fs.write, and non-streaming fs.read run off the reader thread so a blocking FIFO does not stall ping or proc.kill; non-streaming fs.read rejects files > 1 MiB (1048576 bytes) with code EFBIG."
```

### Outcome

`src/main.rs` and `src/json.rs` implement every requirement in `spec.md` (AC-1 through AC-4) with zero external crates and zero warnings under `RUSTFLAGS="-D warnings"`.

### Constraints

- Do NOT add external dependencies to `Cargo.toml` (`[dependencies]` / `[dev-dependencies]` must remain absent/empty).
- Do NOT add `#![allow(warnings)]` or similar crate-wide lint suppressions.
- Preserve `--lifeline` behavior and all existing operations (`ping`, `fs.access`, `fs.stat`, `fs.readdir`, `fs.mkdir`, `fs.read`, `fs.read_abort`, `fs.write`, `proc.spawn`, `proc.kill`).
- Must compile and pass on both macOS and Linux (use `#[cfg(target_os = "linux")]` for `PR_SET_DUMPABLE` / `PR_SET_PDEATHSIG` and platform-correct `F_DUPFD_CLOEXEC`: `1030` on Linux, `67` on macOS, plus `NfdsT`: `c_ulong` on Linux, `c_uint` on non-Linux).

### Published Wire Contracts

- **Frame layout (both directions):** `[u32 BE total_len = 4 + header_len + payload_len][u32 BE header_len][header UTF-8 JSON][payload bytes]`.
- **Handshake:**
  - First valid frame: `{"op":"init","nonce":"<non-empty-string>"}` (produces no reply frame).
  - Pre-init frames: ignored on stdout; worker stays alive waiting for valid `init`.
  - Duplicate `init` after initialization: `{"id":<id>,"ok":false,"code":"EPROTO","error":"...","nonce":"<nonce>"}`.
  - Every outbound frame header includes `"nonce": "<init-nonce>"`.
- **Malformed header recovery:**
  - Valid framing with unparseable JSON header: worker stays alive; in-flight children continue running; if initialized and a numeric `"id": <u64>` is recoverable from raw header bytes, reply `{"id":<id>,"ok":false,"code":"EINVAL","error":"...","nonce":"<nonce>"}`.
- **JSON parser (`src/json.rs`):**
  - `MAX_DEPTH = 64` for array/object nesting; depth 65+ returns `Err(...)`.
  - Unpaired UTF-16 surrogates (`\uD800`..`\uDBFF` without low surrogate, or lone `\uDC00`..`\uDFFF`) decode to `'\u{FFFD}'`; a following non-low-surrogate escape is still decoded normally; valid surrogate pairs decode to their supplementary Unicode scalar value.
- **Process execution (`proc.spawn`, `proc.kill`):**
  - Non-string element in `argv` → `{"id":<id>,"ok":false,"code":"EINVAL","error":"...","nonce":"<nonce>"}`.
  - Pipe drain: `poll()` loop with `PIPE_IDLE_GRACE = 250ms`; pipe readers join before sending `proc.exit`, so every `proc.data` strictly precedes `proc.exit`.
  - Timeout watchdog (`timeoutMs`): `killpg(pgid, SIGTERM)`, wait `TIMEOUT_KILL_GRACE` (2s), then unconditional `killpg(pgid, SIGKILL)` to the process group even if the direct child already exited.
  - Lingering process groups: if `killpg(pgid, 0)` indicates live members after direct child exit, retain `pgid` keyed by request `id` so `proc.kill` (`{"op":"proc.kill","id":...,"targetId":<spawn_id>,"signal":"SIGKILL"|"SIGTERM"|"SIGINT","escalate":bool}`) and stdin EOF both reach the lingering group.
- **Filesystem operations:**
  - `fs.access`, `fs.stat`, `fs.readdir`, `fs.mkdir`, `fs.write`, and non-streaming `fs.read` run on worker threads so a blocking path (e.g., FIFO) does not stall concurrent `ping` or `proc.kill`.
  - Non-streaming `fs.read` (`stream: false` or omitted): files strictly larger than `1_048_576` bytes (1 MiB) return `{"id":<id>,"ok":false,"code":"EFBIG","error":"...","nonce":"<nonce>"}` without reading the entire file; files `<= 1_048_576` bytes succeed with payload bytes.
  - Streaming `fs.read` (`stream: true`): clamps `chunkSize` to `4096..=1_048_576` and registers its abort flag before returning to the frame loop.

### Targets

- `src/main.rs`
- `src/json.rs`

### Setup and Hazards

`cargo` is located in `$HOME/.cargo/bin`. Build and test completely offline (`--offline`). Keep all tests fast and deterministic with cleanup of temporary directories and child processes.

Subspec: step-001-subspec.md (step 1)
