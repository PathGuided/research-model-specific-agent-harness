# Preparation Report

Spec: `spec.md`. Single-step hardening of the standalone zero-dependency Rust crate `sandbox-worker`.

Evidence posture is medium risk; four claims, four failure hypotheses, and one merge gate compiling with `RUSTFLAGS="-D warnings"` and running offline Rust unit and integration tests.

| Step | Difficulty | Visual | Card | Strategy | Focused command |
| --- | --- | --- | --- | --- | --- |
| 1 | hard | none | step-001-subspec.md | test-first | `PATH="$HOME/.cargo/bin:$PATH" RUSTFLAGS="-D warnings" cargo test --offline` |

One step; zero external crates; offline execution verified against the local Rust toolchain.

Outcome: prepared
