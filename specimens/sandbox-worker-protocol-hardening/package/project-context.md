# Project context

## Repository: sandbox-worker

- **Intended use:** Standalone zero-dependency Rust binary (`sandbox-worker`) executed inside sandboxed containers to serve host-side filesystem and process tool operations over length-prefixed binary frames on stdin/stdout.
- **Dependencies policy:** Zero external crates. `Cargo.toml` must remain dependency-free (`[dependencies]` and `[dev-dependencies]` omitted or empty) so the binary builds completely offline in under a second using only the Rust standard library and direct POSIX FFI.
- **Compiler hygiene:** All targets must compile cleanly under `RUSTFLAGS="-D warnings"` without crate-wide warning suppression attributes (`#![allow(warnings)]` or similar).
- **Platform support:** Must build and pass tests on both macOS (`target_os = "macos"`) and Linux (`target_os = "linux"`).
- **Verification:** Run `PATH="$HOME/.cargo/bin:$PATH" RUSTFLAGS="-D warnings" cargo check --offline --all-targets` and `PATH="$HOME/.cargo/bin:$PATH" RUSTFLAGS="-D warnings" cargo test --offline`.
