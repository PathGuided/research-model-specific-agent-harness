# Redacted Paired Case Studies (`v5` vs. `v6`)

Following completion of the confirmatory `v5` vs. `v6` evaluation, 2–3 representative paired trajectories will be published here after redacting proprietary repository identifiers and private business logic:

1. **Decision-Boundary Calibration Case:** Paired `v5` vs. `v6` trace showing Layer 5 (`reviewMedNeedsFixChallenge` or `buildCompleteChallenge`) intercepting an irreversible commit call and altering the outcome.
2. **Layer 6 Fresh-Context Rescue vs. Overhead Case:** Paired `v5` vs. `v6` trace showing post-build self-review catching an omitted edge case (and one negative/overhead case showing billed cost on an already-passing build).
3. **Architectural Window-Physics Case:** Paired trace illustrating serial `read(offset, limit)` pagination versus whole-file / Turn-0 pre-hydration on a 4M-context model.

## Redaction Rubric
- Preserve exact tool-call sequence, harness prompts (Layers 2/5/6), token/cache counts, timings, and high-level reasoning structure.
- Replace proprietary repository names, internal symbols, and non-public spec clauses with domain-preserving placeholders (`<module_a>`, `<contract_clause_3>`).
- Never include hidden acceptance test source code or oracle regexes.
