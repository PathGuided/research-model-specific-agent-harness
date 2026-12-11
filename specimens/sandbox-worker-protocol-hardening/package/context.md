# Context: sandbox-worker-protocol-hardening

Target repository: `sandbox-worker` (standalone crate `sandbox-worker`, edition 2021, zero external crates).

## Problem Statement

`sandbox-worker` speaks a length-prefixed binary frame protocol over stdin/stdout to execute filesystem and child-process operations on behalf of the host. At the base revision, six protocol and reliability hazards remain:

1. **Unauthenticated frames and exposed protocol pipes:** Outbound frames carry no per-process secret, any frame before handshake is served, and protocol pipes remain on fds 0 and 1.
2. **Fatal malformed-JSON handling and parser fragility:** A single malformed JSON header exits the worker and kills all in-flight child processes; deeply nested JSON can overflow the stack; lone UTF-16 surrogate escapes (`\uD800`..`\uDFFF`) fail parsing instead of decoding to `U+FFFD`.
3. **Lossy pipe draining on fast child exit:** Child stdout/stderr reader threads race with `child.wait()` and a fixed stop flag, dropping trailing `proc.data` or racing `proc.exit` before all output is flushed.
4. **Incomplete descendant reaping:** A timeout watchdog stops waiting once the direct child exits, letting `SIGTERM`-ignoring grandchildren survive; finished commands whose background descendants still live disappear from `active_pgids`, making later `proc.kill` or stdin EOF miss them.
5. **Reader-thread blocking on filesystem calls:** `fs.access`, `fs.stat`, `fs.readdir`, `fs.mkdir`, `fs.write`, and non-streaming `fs.read` execute synchronously on the main frame reader thread, so a blocking path (such as a FIFO) stalls `ping`, `proc.kill`, and `fs.read_abort`.
6. **Oversized single-frame reads:** Non-streaming `fs.read` reads up to 64 MiB into memory before rejecting or blocking the output stream, and `proc.spawn` silently filters non-string `argv` items instead of refusing with `EINVAL`.

## Constraints

- Preserve zero external dependencies in `Cargo.toml`.
- Keep all existing operations (`ping`, `fs.access`, `fs.stat`, `fs.readdir`, `fs.mkdir`, `fs.read`, `fs.read_abort`, `fs.write`, `proc.spawn`, `proc.kill`, `--lifeline`) working cleanly on both macOS and Linux.
- Compile cleanly under `RUSTFLAGS="-D warnings"`.
