# Changelog

## [0.1.0]

First release.

- Universal guards for every model: U1–U4, U6–U9, U12 and U13 from the study's `v7` arm.
- Exact `provider/model` profiles for the study's 11 models behind `WORKHORSE_PROFILES`
  (M1), with thinking ceilings (M2), concise-reasoning suppression (M3), the Turn-1 inventory
  (M6), small-file read widening (M8), four habit guards (M9–M12) and would-have-fired
  telemetry (M19).
- `/workhorse` command and `--workhorse build|review|off` flag.
- `npm run demo`: a scripted session that shows each intervention act, with no API key.
- `npm run ab`: runs your tasks under the vanilla, universal and profiled arms and compares
  them.
- Provider entries for the study's custom routes in `profiles/study-providers.json`.
- `scripts/smoke-test.sh`: installs and loads the package the ways a new user would, in a
  temporary folder, with an optional live tier.
