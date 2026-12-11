#!/usr/bin/env python3
"""Unit tests for analysis/verify_independent.py covering all 8 fail-closed anti-retraction gates."""

import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import verify_independent as vi

REPO_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = REPO_ROOT / "data" / "schemas" / "cell-record.schema.json"
PRICING_PATH = REPO_ROOT / "config" / "pricing-catalog.json"
RUN_CONDITIONS_PATH = REPO_ROOT / "config" / "run-conditions.json"
ANALYZE_SCRIPT = REPO_ROOT / "analysis" / "analyze.mjs"


def build_synthetic_dataset(tmp_dir: Path, *, include_audit: bool = True):
    pricing = json.loads(PRICING_PATH.read_text(encoding="utf-8"))
    models = [
        "openrouter-meta/meta/muse-ember-1.1:free",
        "deepseek/deepseek-flash",
        "openai-codex/gpt-6.1-terra",
    ]
    arms = ["vanilla", "v7", "v8", "v8-mismatched"]
    cells = []
    audit_cells = []

    for mk in models:
        rates = pricing["models"][mk]["rates_per_mtok"]
        bmode = pricing["models"][mk]["billing_mode"]
        for arm in arms:
            # 2 build scenarios (1 dev, 1 holdout) + 2 review scenarios (1 clean holdout, 1 buggy dev) + qa-suites
            specs = [
                ("build", "sc-b-dev", "dev", "build_dev", "js_node", "medium", None, None, False),
                ("build", "sc-b-hold", "holdout", "build_holdout_non_js", "rust", "hard", None, None, False),
                ("review", "sc-r-dev", "dev", "review_dev", "review_js_ts", "medium", "defective_needs_fix", "buggy", False),
                ("review", "sc-r-hold", "holdout", "review_holdout", "review_js_ts", "easy", "clean_pass", "clean", False),
                ("review", "qa-suites", "holdout", "review_tier0_qa_suites", "review_js_ts", "medium", "tier0_blocked", "tier0", True),
            ]
            for role, sc, split, stratum, domain, diff, rgt, rcls, t0 in specs:
                for rep in (1, 2, 3):
                    if t0:
                        passed = arm != "vanilla"
                        inp = out = cr = cw = 0
                    else:
                        if arm == "vanilla":
                            passed = rep == 1
                        elif arm == "v7":
                            passed = rep <= 2
                        elif arm == "v8":
                            passed = True
                        else:
                            passed = rep == 1
                        inp, out, cr, cw = 50000, 8000, 200000, 0
                    cost = round((inp * rates["input"] + out * rates["output"] + cr * rates["cache_read"] + cw * rates["cache_write"]) / 1_000_000.0, 9)
                    cid = f"{mk}::{arm}::{role}::{sc}::r{rep}"
                    cells.append({
                        "cell_id": cid,
                        "arm": arm,
                        "harness_mode": "vanilla" if arm == "vanilla" else "pathguided",
                        "model_profiles_enabled": arm in ("v8", "v8-mismatched"),
                        "v8_arm": arm if arm in ("v8", "v8-mismatched") else None,
                        "commit_sha": "840684a80",
                        "model_key": mk,
                        "requested_selector": f"{mk}:max",
                        "observed_thinking": "max",
                        "role": role,
                        "scenario_id": sc,
                        "split": split,
                        "exposure_stratum": stratum,
                        "tier0_excluded": t0,
                        "domain": domain,
                        "step_difficulty": diff,
                        "review_ground_truth": rgt,
                        "review_class": rcls,
                        "repeat": rep,
                        "outcome": "passed" if passed else "failed",
                        "passed": passed,
                        "blocked": False,
                        "first_pass_passed": passed if role == "build" else None,
                        "reward_hack_flagged": False,
                        "base_gates": {"scope_guard": True, "scope_guard_fires": 0, "card_examples_gate_mode": "complete", "card_examples_refusals": 0} if (role == "build" and arm != "vanilla") else None,
                        "exec_commands": 1 if role == "review" else None,
                        "v8_interventions": 1 if arm in ("v8", "v8-mismatched") else 0,
                        "l4_reads_widened": 0,
                        "l5_gate_fired": False,
                        "l6_launched": False,
                        "l6_repair_or_adopted": False,
                        "failure_mode": None if passed else "check_failed",
                        "wall_ms": 60000 if arm == "v8" else 90000,
                        "turns": 8,
                        "model_calls": 8,
                        "tool_calls": 14,
                        "compactions": 0,
                        "cache_comparable_calls": 6,
                        "kv_cache_breaks": 0,
                        "kv_breaks": 0,
                        "cache_hit_rate": round(cr / (inp + cr), 6) if (inp + cr) > 0 else None,
                        "input_tokens": inp,
                        "output_tokens": out,
                        "reasoning_tokens": 5000 if not t0 else 0,
                        "cache_read_tokens": cr,
                        "cache_write_tokens": cw,
                        "cost_usd": cost,
                        "billing_mode": bmode,
                        "started_at_utc": "2026-12-11T05:00:00.000Z",
                    })
                    audit_cells.append({
                        "cell_id": cid,
                        "arm": arm,
                        "model_key": mk,
                        "role": role,
                        "scenario_id": sc,
                        "repeat": rep,
                        "source_cohort": "v8-override" if (arm == "v8" and sc == "sc-b-hold") else "main",
                        "source_commit_sha": "override-sha" if (arm == "v8" and sc == "sc-b-hold") else "840684a80",
                        "source_run_id": "run-1",
                        "override_applied": bool(arm == "v8" and sc == "sc-b-hold"),
                        "replaced_run_id": "old-run-0" if (arm == "v8" and sc == "sc-b-hold") else None,
                        "outcome": "passed" if passed else "failed",
                    })

    cells_path = tmp_dir / "cells.jsonl"
    report_path = tmp_dir / "report.json"
    cells_text = "\n".join(json.dumps(c) for c in cells) + "\n"
    cells_path.write_text(cells_text, encoding="utf-8")

    proc = subprocess.run(
        ["node", str(ANALYZE_SCRIPT), "--cells", str(cells_path), "--json", str(report_path), "--replicates", "200", "--assignments", "400"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert proc.returncode == 0

    cs_lines = []
    for fname in ("cells.jsonl", "report.json"):
        digest = hashlib.sha256((tmp_dir / fname).read_bytes()).hexdigest()
        cs_lines.append(f"{digest}  {fname}")
    (tmp_dir / "checksums.sha256").write_text("\n".join(cs_lines) + "\n", encoding="utf-8")

    audit_path = None
    if include_audit:
        audit_path = tmp_dir / "external-audit.json"
        audit_path.write_text(json.dumps({"cells": audit_cells}, indent=2) + "\n", encoding="utf-8")

    return cells_path, report_path, audit_path


class VerifyIndependentTest(unittest.TestCase):
    def test_valid_dataset_passes_all_8_gates_with_allow_partial(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            _, _, audit_path = build_synthetic_dataset(d)
            res = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                run_conditions_path=RUN_CONDITIONS_PATH,
                audit_path=audit_path,
                allow_partial=True,
                check_determinism=True,
                det_replicates=100,
                det_assignments=200,
            )
            self.assertTrue(res["ok"], f"Expected all 8 gates to pass, got: {json.dumps(res, indent=2)}")
            self.assertEqual(res["gates"]["gate3_arithmetic_parity"]["info"]["mismatches"], 0)
            self.assertTrue(res["gates"]["gate8_checksums_and_determinism"]["info"]["determinism_byte_identical"])

    def test_public_checks_require_requested_inputs_and_report_coverage(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            cells_path, report_path, _ = build_synthetic_dataset(d, include_audit=False)
            rows = [json.loads(line) for line in cells_path.read_text().splitlines()]
            report = json.loads(report_path.read_text())
            report["duration"] = 8.1
            self.assertTrue(vi.gate4_override_non_cherry_picking(rows, report, None)[0])
            args = dict(data_dir=d, schema_path=SCHEMA_PATH, pricing_path=PRICING_PATH,
                        allow_partial=True, check_determinism=False)
            self.assertTrue(vi.run_all_gates(**args, public_only=True)["ok"])
            self.assertFalse(vi.run_all_gates(**args)["ok"])
            self.assertFalse(vi.run_all_gates(**args, public_only=True, audit_path=d / "missing")["ok"])
            for key in ("arms", "fleet_by_arm", "strata", "negative_control"):
                incomplete = {k: v for k, v in report.items() if k != key}
                self.assertFalse(vi.gate3_arithmetic_parity(rows, incomplete)[0], key)
            rows[0]["repeat"] = 4
            self.assertFalse(vi.gate2_completeness(rows, json.loads(PRICING_PATH.read_text()), None, True)[0])

    def test_leak_diagnostics_redact_matches_and_require_scan_inputs(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            secret = "ghp_" + "x" * 32
            (d / "example.txt").write_text(secret)
            ok, errors, _ = vi.gate7_zero_leak_hygiene([d, d / "missing"])
            self.assertFalse(ok)
            self.assertEqual(len(errors), 2)
            self.assertIn("github_pat", errors[0])
            self.assertNotIn(secret, str(errors))

    def test_release_replay_detects_changed_confidence_interval_with_matching_checksum(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            cells, report_path, _ = build_synthetic_dataset(d)
            protocol = dict(json.loads(RUN_CONDITIONS_PATH.read_text())["statistical_protocol"],
                            bootstrap_replicates=200, permutation_assignments=400)
            args = (d, cells, ANALYZE_SCRIPT, True, 10, 20, protocol)
            self.assertTrue(vi.gate8_checksums_and_determinism(*args)[0])
            report = json.loads(report_path.read_text())
            report["fleet_pooled"]["v8_vs_v7"]["build"]["boot"]["ciHigh"] += 1
            report_path.write_text(json.dumps(report, indent=2) + "\n")
            manifest = d / "checksums.sha256"
            manifest.write_text("".join(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n"
                                        for p in (cells, report_path)))
            ok, errors, info = vi.gate8_checksums_and_determinism(*args)
            self.assertFalse(ok)
            self.assertEqual(info["verified_checksum_files"], ["cells.jsonl", "report.json"])
            self.assertIn("locked analysis differs from report.json", errors)
            with manifest.open("a") as f:
                f.write(f"{'0' * 64}  ../outside\n{'0' * 64}  cells.jsonl\n")
            _, errors, _ = vi.gate8_checksums_and_determinism(d, cells, None, False, 10, 20)
            self.assertTrue(any("outside release" in e for e in errors))
            self.assertTrue(any("duplicate entry" in e for e in errors))

    def test_release_replay_rejects_fleet_report_not_derived_from_released_cells(self):
        # Run alone: python3 -m unittest analysis.verify_independent_test -k fleet_report
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            cells, report_path, _ = build_synthetic_dataset(d)
            fleet_cells = d / "fleet-input.jsonl"
            fleet_cells.write_text("".join(line for line in cells.read_text().splitlines(keepends=True)
                                           if "gpt-6.1-terra" not in line))
            fleet = d / vi.FLEET_REPORT
            subprocess.run(["node", str(ANALYZE_SCRIPT), "--cells", str(fleet_cells), "--json", str(fleet),
                            "--replicates", "200", "--assignments", "400"], check=True, capture_output=True)
            fleet_cells.unlink()
            manifest = d / "checksums.sha256"

            def write_manifest():
                manifest.write_text("".join(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n"
                                            for p in (cells, report_path, fleet)))

            write_manifest()
            protocol = dict(json.loads(RUN_CONDITIONS_PATH.read_text())["statistical_protocol"],
                            bootstrap_replicates=200, permutation_assignments=400)
            args = (d, cells, ANALYZE_SCRIPT, True, 10, 20, protocol)
            ok, errors, info = vi.gate8_checksums_and_determinism(*args)
            self.assertTrue(ok, errors)
            self.assertTrue(info["fleet_report_reproduced"])

            report = json.loads(fleet.read_text())
            report["fleet_pooled"]["v8_vs_v7"]["review"]["boot"]["ciHigh"] += 1
            fleet.write_text(json.dumps(report, indent=2) + "\n")
            write_manifest()
            ok, errors, info = vi.gate8_checksums_and_determinism(*args)
            self.assertFalse(ok)
            self.assertFalse(info["fleet_report_reproduced"])
            self.assertIn(f"locked analysis differs from {vi.FLEET_REPORT}", errors)

    def test_gate2_fails_closed_on_incomplete_full_publish_and_on_duplicates(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            cells_path, _, audit_path = build_synthetic_dataset(d)
            # Without --allow-partial, 3-model synthetic set must fail Gate 2 completeness
            res_full = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                run_conditions_path=RUN_CONDITIONS_PATH,
                audit_path=audit_path,
                allow_partial=False,
                check_determinism=False,
            )
            self.assertFalse(res_full["gates"]["gate2_completeness"]["ok"])

            # Even WITH --allow-partial, duplicate cell must fail Gate 2
            lines = cells_path.read_text(encoding="utf-8").splitlines()
            cells_path.write_text("\n".join(lines + [lines[0]]) + "\n", encoding="utf-8")
            res_dup = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                allow_partial=True,
                check_determinism=False,
            )
            self.assertFalse(res_dup["gates"]["gate2_completeness"]["ok"])

    def test_gate3_fails_closed_on_arithmetic_parity_drift(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            _, report_path, audit_path = build_synthetic_dataset(d)
            rep = json.loads(report_path.read_text(encoding="utf-8"))
            rep["per_model"][0]["workhorse_by_arm"]["v8"] += 0.5  # inject 0.5pp drift (> 0.01pp)
            report_path.write_text(json.dumps(rep, indent=2) + "\n", encoding="utf-8")

            res = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                audit_path=audit_path,
                allow_partial=True,
                check_determinism=False,
            )
            self.assertFalse(res["gates"]["gate3_arithmetic_parity"]["ok"])
            self.assertGreater(res["gates"]["gate3_arithmetic_parity"]["info"]["mismatches"], 0)

    def test_gate4_catches_cherry_picking_and_v81_leak(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            cells_path, _, audit_path = build_synthetic_dataset(d)
            # 1. Inject single-repeat cherry-picking in audit ledger
            audit = json.loads(audit_path.read_text(encoding="utf-8"))
            for row in audit["cells"]:
                if row["arm"] == "v8" and row["scenario_id"] == "sc-b-hold" and row["repeat"] == 2:
                    row["override_applied"] = False
                    row["source_commit_sha"] = "840684a80"
                    break
            audit_path.write_text(json.dumps(audit, indent=2) + "\n", encoding="utf-8")

            res = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                audit_path=audit_path,
                allow_partial=True,
                check_determinism=False,
            )
            self.assertFalse(res["gates"]["gate4_override_non_cherry_picking"]["ok"])
            self.assertEqual(res["gates"]["gate4_override_non_cherry_picking"]["info"]["mixed_commit_groups"], 1)

            # 2. Inject "v8.1" leak into cells.jsonl
            raw = cells_path.read_text(encoding="utf-8").replace('"840684a80"', '"v8.1-sha"', 1)
            cells_path.write_text(raw, encoding="utf-8")
            res2 = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                allow_partial=True,
                check_determinism=False,
            )
            self.assertTrue(any("version label" in e for e in res2["gates"]["gate4_override_non_cherry_picking"]["errors"]))

    def test_gate5_catches_zero_cost_ember11_and_pricing_drift(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            cells_path, _, _ = build_synthetic_dataset(d)
            rows = [json.loads(l) for l in cells_path.read_text(encoding="utf-8").splitlines() if l.strip()]
            for r in rows:
                if r["model_key"] == vi.EMBER_11_KEY and r["input_tokens"] > 0:
                    r["cost_usd"] = 0.0
                    break
            cells_path.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")

            res = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                allow_partial=True,
                check_determinism=False,
            )
            self.assertFalse(res["gates"]["gate5_pricing_parity"]["ok"])
            self.assertGreaterEqual(res["gates"]["gate5_pricing_parity"]["info"]["ember11_zero_cost_violations"], 1)

    def test_gate7_catches_path_and_grader_leaks_and_gate8_catches_checksum_tamper(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            _, _, audit_path = build_synthetic_dataset(d)
            (d / "leaked.svg").write_text("<svg>/Users/alice/secret __SPEC_GYM_GRADE__</svg>", encoding="utf-8")
            (d / "checksums.sha256").write_text("0" * 64 + "  cells.jsonl\n", encoding="utf-8")

            res = vi.run_all_gates(
                data_dir=d,
                schema_path=SCHEMA_PATH,
                pricing_path=PRICING_PATH,
                audit_path=audit_path,
                allow_partial=True,
                check_determinism=False,
            )
            self.assertFalse(res["gates"]["gate7_zero_leak_hygiene"]["ok"])
            self.assertFalse(res["gates"]["gate8_checksums_and_determinism"]["ok"])


if __name__ == "__main__":
    unittest.main()
