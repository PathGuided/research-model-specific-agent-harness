# Spec: Harden sandbox-worker protocol, parser, pipe drain, and process reaping

## Overview

Harden `sandbox-worker` (`src/main.rs` and `src/json.rs`) without adding any external crates. All changes preserve the existing length-prefixed binary framing:

```
[4-byte uint32 BE: total_len = 4 + header_len + payload_len]
[4-byte uint32 BE: header_len]
[header_len bytes: UTF-8 JSON object]
[payload_len bytes: raw binary payload]
```

## Acceptance Criteria

### AC-1: Init-nonce handshake and protocol-pipe isolation
- Before receiving a valid `init` frame (`{"op":"init","nonce":"<non-empty-string>"}`), the worker MUST NOT send any frame on stdout. Any pre-init frame (including `ping`, `fs.*`, `proc.*`, malformed headers, or `init` with missing/empty/non-string `nonce`) is ignored on stdout (may log to stderr), and the worker remains alive waiting for a valid `init`.
- Accepting the first valid `init` frame records the nonce and produces no response frame of its own; subsequent operations are then served normally.
- A duplicate `init` frame after initialization MUST be refused with an error frame carrying the request's `id`, `ok: false`, `code: "EPROTO"`, and a non-empty `error` message.
- Every outbound frame emitted by the worker (normal responses, `proc.data`, `proc.exit`, `fs.read_chunk`, and error frames) MUST include `"nonce": "<init-nonce>"` in its JSON header.
- At startup (outside `--lifeline`), the worker MUST duplicate stdin (fd 0) and stdout (fd 1) to private close-on-exec descriptors (`fcntl(fd, F_DUPFD_CLOEXEC, 3)`), redirect fds 0 and 1 to `/dev/null` via `dup2`, and on Linux set `prctl(PR_SET_DUMPABLE, 0, 0, 0, 0)`. Spawned child processes therefore cannot inherit or reach the protocol pipes through fds 0 or 1.

### AC-2: Malformed-JSON recovery and JSON parser hardening (`src/json.rs`)
- Framing errors (invalid `total_len < 4` or `> MAX_FRAME_LEN`, `header_len > total_len - 4`, truncated frame) remain fatal: reap all child groups and exit non-zero.
- A properly framed request whose header bytes fail JSON parsing (syntax error, nesting overflow, invalid UTF-8, etc.) MUST NOT terminate the worker or kill in-flight child processes:
  - When initialized and a numeric `"id"` can be recovered from the raw header bytes, reply with an error frame (`id`, `ok: false`, `code: "EINVAL"`, `nonce`) and continue serving.
  - Otherwise log to stderr and continue serving.
- `json::parse` caps array/object nesting depth at `MAX_DEPTH = 64`: nesting of depth 64 parses successfully; nesting of depth 65 or deeper returns `Err(...)` mentioning nesting rather than overflowing the stack.
- `json::parse` decodes unpaired UTF-16 surrogate escapes (`\uD800`..`\uDBFF` not followed by `\uDC00`..`\uDFFF`, and standalone `\uDC00`..`\uDFFF`) to Unicode replacement character `U+FFFD` (`\u{FFFD}`):
  - When a high surrogate is followed by a non-low-surrogate escape (e.g., `\ud83d\u0041`), the high surrogate becomes `U+FFFD` and the following escape is decoded normally (`"\u{FFFD}A"`).
  - Valid surrogate pairs (e.g., `\ud83d\ude80`) still decode to their supplementary scalar (`"🚀"`).
- String parsing handles long strings cleanly without quadratic or char-by-char UTF-8 re-validation overhead.

### AC-3: Lossless `poll()` pipe drain, strict `proc.data` → `proc.exit` ordering, and process-group reaping
- `proc.spawn` validates `argv`: if `argv` is provided as an array and any element is not a JSON string, refuse immediately with `code: "EINVAL"` (do not silently drop non-string elements).
- Child stdout and stderr streams are drained using `poll()` with a short poll interval (`PIPE_POLL_MS = 50` ms) until either:
  1. `read()` returns `0` (EOF), or
  2. the direct child has exited AND the pipe has had no readable data for `PIPE_IDLE_GRACE = 250` ms (preventing an indefinite hang when a leaked background descendant keeps the pipe open without writing).
- Every chunk read before EOF or idle-grace expiry is forwarded as a `proc.data` frame, and all pipe reader threads are joined BEFORE `proc.exit` is sent. Consequently, every `proc.data` frame for a command strictly precedes its `proc.exit` frame.
- Timeout watchdog (`timeoutMs > 0`): at deadline, marks `timedOut: true`, sends `killpg(pgid, SIGTERM)`, sleeps `TIMEOUT_KILL_GRACE` (2 seconds), and unconditionally sends `killpg(pgid, SIGKILL)` to the process group even if the direct child already exited (so `SIGTERM`-ignoring descendants are reaped).
- Lingering process groups: when a direct child exits while its process group still has live members (`killpg(pgid, 0)` does not fail with `ESRCH`), retain the `pgid` keyed by request `id` so both subsequent `proc.kill` (targeting that `id`) and stdin-EOF shutdown (`reap_all`) still signal/kill the entire lingering process group.

### AC-4: Off-thread `fs.*` execution and 1 MiB read frame cap
- `fs.access`, `fs.stat`, `fs.readdir`, `fs.mkdir`, `fs.write`, and non-streaming `fs.read` execute on spawned worker threads (returning `EAGAIN` if thread creation fails) so a slow or blocking path (e.g., opening a FIFO with no writer) never stalls `ping`, `proc.kill`, `fs.read_abort`, or other concurrent frames.
- Streaming `fs.read` (`stream: true`) registers its abort flag on the reader thread before spawning the reader task, and clamps `chunkSize` to `4096..=1_048_576` (`MAX_READ_FRAME = 1 MiB`).
- Non-streaming `fs.read` (`stream: false` / omitted) caps single-frame reads at `MAX_READ_FRAME = 1_048_576` bytes (1 MiB) using bounded reading (`take(MAX_READ_FRAME + 1)`) so files strictly larger than 1 MiB return `code: "EFBIG"` without loading the entire file into memory.
