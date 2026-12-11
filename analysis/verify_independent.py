#!/usr/bin/env python3
"""
Independent Pure-Python Cross-Verifier for the PathGuided Model-Specific Harness Study.
Zero shared code with Node.js compilation or analysis scripts.

Enforces 8 fail-closed anti-retraction gates:
  1. Schema & Required-Field Validation (cells.jsonl vs cell-record.schema.json)
  2. Completeness & Pairing Matrix Gate (zero duplicates; full 3-arm matrix unless --allow-partial)
  3. Dual-Engine Arithmetic Parity Gate (pure-Python recomputation vs report.json)
  4. Override Non-Cherry-Picking & Zero-"8.1" Leakage Gate
  5. Pricing Parity Gate (recomputes cost_usd from raw tokens + pricing-catalog.json; zero $0 Ember 1.1)
  6. Tier-0 & Split Quarantine Gate (qa-suites excluded from LLM Review; dev/holdout counts)
  7. Zero-Leak Hygiene Gate (paths, secrets, hidden grader patterns, tool/model attribution)
  8. SHA-256 Checksum & Determinism Gate (checksums.sha256 + two-run deterministic analyze.mjs check)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import statistics
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent

TOL_PP = 0.01
TOL_SEC = 0.05
TOL_USD = 0.00005
TOL_COST_REL = 0.001  # 0.1%

CONFIRMATORY_ARMS = ("vanilla", "v7", "v8")
EMBER_11_KEY = "openrouter-meta/meta/muse-ember-1.1:free"

FORBIDDEN_LEAK_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    ("macos_user_path", re.compile(r"/Users/[A-Za-z0-9._-]+/")),
    ("linux_home_path", re.compile(r"/home/[A-Za-z0-9._-]+/")),
    ("windows_user_path", re.compile(r"C:\\Users\\[A-Za-z0-9._-]+\\")),
    ("openai_api_key", re.compile(r"\bsk-[A-Za-z0-9]{20,}\b")),
    ("github_pat", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_-]{25,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("bearer_token", re.compile(r"Bearer\s+[A-Za-z0-9._-]{24,}")),
    ("grader_marker", re.compile(r"__SPEC_GYM_(?:REVIEW_)?GRADE__")),
    ("grader_script_path", re.compile(r"graders/(?:acceptance|review-grade)\.mjs")),
    ("co_authored_attribution", re.compile(r"Co-Authored-By:", re.IGNORECASE)),
    ("ai_tool_attribution", re.compile(r"Generated\s+by\s+(?:Claude|GPT|Gemini|Antigravity)", re.IGNORECASE)),
]

VERSION_81_PATTERN = re.compile(r"(?:\bv?8\.1\b|v8\.1|v81)", re.IGNORECASE)


def py_mean(values: Sequence[float]) -> Optional[float]:
    if not values:
        return None
    return sum(values) / len(values)


def py_median(values: Sequence[float]) -> Optional[float]:
    if not values:
        return None
    return float(statistics.median(values))


def is_tier0(cell: Dict[str, Any]) -> bool:
    return cell.get("tier0_excluded") is True or cell.get("exposure_stratum") == "review_tier0_qa_suites"


def is_clean_review(cell: Dict[str, Any]) -> bool:
    return cell.get("role") == "review" and (
        cell.get("review_class") == "clean" or cell.get("review_ground_truth") == "clean_pass"
    )


def is_buggy_review(cell: Dict[str, Any]) -> bool:
    return cell.get("role") == "review" and (
        cell.get("review_class") == "buggy" or cell.get("review_ground_truth") == "defective_needs_fix"
    )


def summarize_cells(cells: Sequence[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not cells:
        return None
    n = len(cells)
    passed_raw = sum(1 for c in cells if c.get("passed") is True)
    non_blocked = [c for c in cells if not c.get("blocked")]
    passed_nb = sum(1 for c in non_blocked if c.get("passed") is True)
    walls = [float(c.get("wall_ms", 0) or 0) / 1000.0 for c in cells]
    costs = [float(c.get("cost_usd", 0) or 0) for c in cells]
    total_cost = sum(costs)
    return {
        "n": n,
        "blocked": n - len(non_blocked),
        "rawPct": (passed_raw / n) * 100.0,
        "nonBlockedPct": (passed_nb / len(non_blocked)) * 100.0 if non_blocked else None,
        "medianWallSec": py_median(walls),
        "meanWallSec": py_mean(walls),
        "meanCostUsd": total_cost / n,
        "medianCostUsd": py_median(costs),
        "totalCostUsd": total_cost,
        "acceptedCount": passed_raw,
        "costPerAcceptedUsd": (total_cost / passed_raw) if passed_raw > 0 else None,
    }


def paired_cluster_mean_diff(
    cells: Sequence[Dict[str, Any]],
    arm_a: str,
    arm_b: str,
    value_fn,
    key_fn,
    scale: float = 1.0,
) -> Tuple[int, Optional[float]]:
    buckets: Dict[str, Dict[str, List[float]]] = defaultdict(lambda: {"a": [], "b": []})
    for c in cells:
        arm = c.get("arm")
        if arm == arm_a:
            buckets[key_fn(c)]["a"].append(float(value_fn(c)))
        elif arm == arm_b:
            buckets[key_fn(c)]["b"].append(float(value_fn(c)))
    diffs: List[float] = []
    for k in sorted(buckets.keys()):
        b = buckets[k]
        if b["a"] and b["b"]:
            diffs.append(((sum(b["b"]) / len(b["b"])) - (sum(b["a"]) / len(b["a"]))) * scale)
    if not diffs:
        return 0, None
    return len(diffs), sum(diffs) / len(diffs)


def check_type(val: Any, expected_types: Any) -> bool:
    if isinstance(expected_types, str):
        expected_types = [expected_types]
    for t in expected_types:
        if t == "null" and val is None:
            return True
        if t == "boolean" and isinstance(val, bool):
            return True
        if t == "integer" and isinstance(val, int) and not isinstance(val, bool):
            return True
        if t == "number" and isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val):
            return True
        if t == "string" and isinstance(val, str):
            return True
        if t == "object" and isinstance(val, dict):
            return True
        if t == "array" and isinstance(val, list):
            return True
    return False


def gate1_schema(cells: List[Dict[str, Any]], schema: Dict[str, Any]) -> Tuple[bool, List[str]]:
    errors: List[str] = []
    if not cells:
        return False, ["cells.jsonl contains 0 records"]

    required = schema.get("required", [])
    props = schema.get("properties", {})

    for idx, row in enumerate(cells):
        if not isinstance(row, dict):
            errors.append(f"row {idx}: not a JSON object")
            continue
        for req in required:
            if req not in row:
                errors.append(f"row {idx} ({row.get('cell_id', '?')}): missing required field '{req}'")
        for field, spec in props.items():
            if field not in row:
                continue
            val = row[field]
            if "type" in spec and not check_type(val, spec["type"]):
                errors.append(f"row {idx} ({row.get('cell_id', '?')}): field '{field}' invalid type {type(val).__name__} (expected {spec['type']})")
                continue
            if "enum" in spec and val not in spec["enum"]:
                errors.append(f"row {idx} ({row.get('cell_id', '?')}): field '{field}' value {val!r} not in enum {spec['enum']}")
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                if "minimum" in spec and val < spec["minimum"]:
                    errors.append(f"row {idx} ({row.get('cell_id', '?')}): field '{field}'={val} < minimum {spec['minimum']}")
                if "maximum" in spec and val > spec["maximum"]:
                    errors.append(f"row {idx} ({row.get('cell_id', '?')}): field '{field}'={val} > maximum {spec['maximum']}")
            if field == "base_gates" and isinstance(val, dict):
                bg_props = spec.get("properties", {})
                for bgk, bgs in bg_props.items():
                    if bgk in val:
                        bgv = val[bgk]
                        if "type" in bgs and not check_type(bgv, bgs["type"]):
                            errors.append(f"row {idx}: base_gates.{bgk} wrong type")
                        if "enum" in bgs and bgv not in bgs["enum"]:
                            errors.append(f"row {idx}: base_gates.{bgk}={bgv!r} not in enum")
                        if isinstance(bgv, (int, float)) and not isinstance(bgv, bool) and "minimum" in bgs and bgv < bgs["minimum"]:
                            errors.append(f"row {idx}: base_gates.{bgk}={bgv} < minimum")

        # Internal logical consistency checks
        expected_passed = row.get("outcome") == "passed"
        if row.get("passed") is not expected_passed:
            errors.append(f"row {idx} ({row.get('cell_id', '?')}): passed={row.get('passed')} disagrees with outcome={row.get('outcome')}")
        expected_blocked = row.get("outcome") in ("blocked", "invalid")
        if row.get("blocked") is not expected_blocked:
            errors.append(f"row {idx} ({row.get('cell_id', '?')}): blocked={row.get('blocked')} disagrees with outcome={row.get('outcome')}")
        if "kv_breaks" in row and "kv_cache_breaks" in row and row["kv_breaks"] != row["kv_cache_breaks"]:
            errors.append(f"row {idx} ({row.get('cell_id', '?')}): kv_breaks != kv_cache_breaks")

        if len(errors) >= 50:
            errors.append("... truncated after 50 schema errors")
            break

    return len(errors) == 0, errors


def gate2_completeness(
    cells: List[Dict[str, Any]],
    pricing: Dict[str, Any],
    run_conditions: Optional[Dict[str, Any]],
    allow_partial: bool,
) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []
    seen = set()
    dup_count = 0
    for c in cells:
        k = (c.get("arm"), c.get("model_key"), c.get("role"), c.get("scenario_id"), c.get("repeat"))
        if k in seen:
            dup_count += 1
            if dup_count <= 20:
                errors.append(f"duplicate cell key: {k}")
        seen.add(k)

    expected_models = sorted(pricing.get("models", {}).keys())
    expected_repeats = (
        run_conditions.get("execution_environment", {}).get("repeats_per_scenario", 3)
        if run_conditions
        else 3
    )
    expected_build = (
        run_conditions.get("corpus_summary", {}).get("build_scenarios", 20)
        if run_conditions
        else 20
    )
    expected_review_llm = (
        run_conditions.get("corpus_summary", {}).get("review_scenarios_llm_scored", 13)
        if run_conditions
        else 13
    )
    expected_review_tier0 = (
        run_conditions.get("corpus_summary", {}).get("review_excluded_deterministic_tier0", {}).get("scenarios", 1)
        if run_conditions
        else 1
    )

    by_arm_counts: Dict[str, int] = defaultdict(int)
    models_present = set()
    scenarios_by_role: Dict[str, set] = {"build": set(), "review": set()}
    for c in cells:
        by_arm_counts[c["arm"]] += 1
        models_present.add(c["model_key"])
        scenarios_by_role[c["role"]].add(c["scenario_id"])

    summary = {
        "total_cells": len(cells),
        "duplicates": dup_count,
        "by_arm": dict(sorted(by_arm_counts.items())),
        "models_present": len(models_present),
        "build_scenarios_present": len(scenarios_by_role["build"]),
        "review_scenarios_present": len(scenarios_by_role["review"]),
        "allow_partial": allow_partial,
    }

    if not allow_partial:
        missing_models = sorted(set(expected_models) - models_present)
        if missing_models:
            errors.append(f"missing expected models: {missing_models}")
        if len(scenarios_by_role["build"]) != expected_build:
            errors.append(f"expected {expected_build} build scenarios, found {len(scenarios_by_role['build'])}")
        expected_rev_total = expected_review_llm + expected_review_tier0
        if len(scenarios_by_role["review"]) != expected_rev_total:
            errors.append(f"expected {expected_rev_total} review scenarios (incl. tier0), found {len(scenarios_by_role['review'])}")

        missing_cells = 0
        for arm in CONFIRMATORY_ARMS:
            for mk in expected_models:
                for role, scs in scenarios_by_role.items():
                    for sc in sorted(scs):
                        for rep in range(1, expected_repeats + 1):
                            if (arm, mk, role, sc, rep) not in seen:
                                missing_cells += 1
                                if missing_cells <= 20:
                                    errors.append(f"missing confirmatory cell: {(arm, mk, role, sc, rep)}")
        summary["missing_confirmatory_cells"] = missing_cells

    return len(errors) == 0, errors, summary


def compare_float(label: str, actual: Optional[float], expected: Optional[float], tol: float, mismatches: List[str]) -> None:
    if actual is None and expected is None:
        return
    if actual is None or expected is None:
        mismatches.append(f"{label}: report={actual!r} vs python={expected!r}")
        return
    diff = abs(float(actual) - float(expected))
    if diff > tol:
        mismatches.append(f"{label}: report={actual:.6f} vs python={expected:.6f} (diff={diff:.6f} > tol={tol})")


def compare_exact(label: str, actual: Any, expected: Any, mismatches: List[str]) -> None:
    if actual != expected:
        mismatches.append(f"{label}: report={actual!r} vs python={expected!r}")


def compare_summary_block(prefix: str, rep_block: Optional[Dict[str, Any]], py_block: Optional[Dict[str, Any]], mismatches: List[str]) -> None:
    if rep_block is None and py_block is None:
        return
    if rep_block is None or py_block is None:
        mismatches.append(f"{prefix}: report={rep_block is not None} vs python={py_block is not None}")
        return
    compare_exact(f"{prefix}.n", rep_block.get("n"), py_block["n"], mismatches)
    compare_exact(f"{prefix}.blocked", rep_block.get("blocked"), py_block["blocked"], mismatches)
    compare_exact(f"{prefix}.acceptedCount", rep_block.get("acceptedCount"), py_block["acceptedCount"], mismatches)
    compare_float(f"{prefix}.rawPct", rep_block.get("rawPct"), py_block["rawPct"], TOL_PP, mismatches)
    compare_float(f"{prefix}.nonBlockedPct", rep_block.get("nonBlockedPct"), py_block["nonBlockedPct"], TOL_PP, mismatches)
    compare_float(f"{prefix}.medianWallSec", rep_block.get("medianWallSec"), py_block["medianWallSec"], TOL_SEC, mismatches)
    compare_float(f"{prefix}.meanWallSec", rep_block.get("meanWallSec"), py_block["meanWallSec"], TOL_SEC, mismatches)
    compare_float(f"{prefix}.meanCostUsd", rep_block.get("meanCostUsd"), py_block["meanCostUsd"], TOL_USD, mismatches)
    compare_float(f"{prefix}.costPerAcceptedUsd", rep_block.get("costPerAcceptedUsd"), py_block["costPerAcceptedUsd"], TOL_USD, mismatches)


def gate3_arithmetic_parity(cells: List[Dict[str, Any]], report: Dict[str, Any]) -> Tuple[bool, List[str], Dict[str, Any]]:
    mismatches: List[str] = []
    checks_run = 0

    scored = [c for c in cells if not is_tier0(c)]
    tier0 = [c for c in cells if is_tier0(c)]
    compare_exact("scored_cells", report.get("scored_cells"), len(scored), mismatches)
    compare_exact("tier0_cells", report.get("tier0_cells"), len(tier0), mismatches)
    compare_exact("total_cells", report.get("total_cells"), len(cells), mismatches)

    arms = report.get("arms", [])
    models = sorted({c["model_key"] for c in scored})
    rep_per_model = {m["model_key"]: m for m in report.get("per_model", [])}
    compare_exact("model_list", sorted(rep_per_model.keys()), models, mismatches)

    # 1. Per-model summaries + contrasts (Build, Review, Clean Specificity, Buggy Recall, Workhorse, Cost)
    py_model_wh: Dict[str, Dict[str, Optional[float]]] = {}
    for mk in models:
        m_cells = [c for c in scored if c["model_key"] == mk]
        b_cells = [c for c in m_cells if c["role"] == "build"]
        r_cells = [c for c in m_cells if c["role"] == "review"]
        rep_m = rep_per_model.get(mk, {})
        py_model_wh[mk] = {}

        for arm in arms:
            b_arm = [c for c in b_cells if c["arm"] == arm]
            r_arm = [c for c in r_cells if c["arm"] == arm]
            b_sum = summarize_cells(b_arm)
            r_sum = summarize_cells(r_arm)
            clean_sum = summarize_cells([c for c in r_arm if is_clean_review(c)])
            buggy_sum = summarize_cells([c for c in r_arm if is_buggy_review(c)])
            all_sum = summarize_cells([c for c in m_cells if c["arm"] == arm])

            compare_summary_block(f"per_model[{mk}].build.{arm}", rep_m.get("build", {}).get("by_arm", {}).get(arm), b_sum, mismatches)
            compare_summary_block(f"per_model[{mk}].review.{arm}", rep_m.get("review", {}).get("by_arm", {}).get(arm), r_sum, mismatches)
            if "clean_specificity_by_arm" in rep_m.get("review", {}):
                compare_summary_block(f"per_model[{mk}].clean_spec.{arm}", rep_m["review"]["clean_specificity_by_arm"].get(arm), clean_sum, mismatches)
            if "buggy_recall_by_arm" in rep_m.get("review", {}):
                compare_summary_block(f"per_model[{mk}].buggy_recall.{arm}", rep_m["review"]["buggy_recall_by_arm"].get(arm), buggy_sum, mismatches)
            if "all_scored_by_arm" in rep_m:
                compare_summary_block(f"per_model[{mk}].all_scored.{arm}", rep_m["all_scored_by_arm"].get(arm), all_sum, mismatches)

            wh = 0.5 * (b_sum["rawPct"] + r_sum["rawPct"]) if (b_sum and r_sum) else None
            wh_nb = (
                0.5 * (b_sum["nonBlockedPct"] + r_sum["nonBlockedPct"])
                if (b_sum and r_sum and b_sum["nonBlockedPct"] is not None and r_sum["nonBlockedPct"] is not None)
                else None
            )
            py_model_wh[mk][arm] = wh
            compare_float(f"per_model[{mk}].workhorse.{arm}", rep_m.get("workhorse_by_arm", {}).get(arm), wh, TOL_PP, mismatches)
            compare_float(f"per_model[{mk}].workhorse_nb.{arm}", rep_m.get("workhorse_nb_by_arm", {}).get(arm), wh_nb, TOL_PP, mismatches)
            checks_run += 7

        # Per-model contrasts
        contrast_defs = [
            ("v7_vs_vanilla", "vanilla", "v7"),
            ("v8_vs_v7", "v7", "v8"),
            ("v8_vs_vanilla", "vanilla", "v8"),
            ("v8_vs_mismatched", "v8-mismatched", "v8"),
            ("mismatched_vs_v7", "v7", "v8-mismatched"),
        ]
        for cid, a, b in contrast_defs:
            if a not in arms or b not in arms:
                continue
            bn, bdiff = paired_cluster_mean_diff(b_cells, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: c["scenario_id"], 100.0)
            rep_bc = rep_m.get("build", {}).get("contrasts", {}).get(cid)
            if bn == 0:
                compare_exact(f"per_model[{mk}].build.{cid}", rep_bc, None, mismatches)
            else:
                compare_exact(f"per_model[{mk}].build.{cid}.clusters_n", rep_bc.get("clusters_n") if rep_bc else None, bn, mismatches)
                compare_float(f"per_model[{mk}].build.{cid}.meanDiff", rep_bc.get("boot", {}).get("meanDiff") if rep_bc else None, bdiff, TOL_PP, mismatches)

            rn, rdiff = paired_cluster_mean_diff(r_cells, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: c["scenario_id"], 100.0)
            rep_rc = rep_m.get("review", {}).get("contrasts", {}).get(cid)
            if rn == 0:
                compare_exact(f"per_model[{mk}].review.{cid}", rep_rc, None, mismatches)
            else:
                compare_exact(f"per_model[{mk}].review.{cid}.clusters_n", rep_rc.get("clusters_n") if rep_rc else None, rn, mismatches)
                compare_float(f"per_model[{mk}].review.{cid}.meanDiff", rep_rc.get("boot", {}).get("meanDiff") if rep_rc else None, rdiff, TOL_PP, mismatches)

            cn, cdiff = paired_cluster_mean_diff(m_cells, a, b, lambda c: float(c.get("cost_usd", 0) or 0), lambda c: f"{c['role']}:{c['scenario_id']}", 1.0)
            rep_cc = rep_m.get("cost_contrasts", {}).get(cid)
            if cn == 0:
                compare_exact(f"per_model[{mk}].cost.{cid}", rep_cc, None, mismatches)
            else:
                compare_float(f"per_model[{mk}].cost.{cid}.meanDiff", rep_cc.get("boot", {}).get("meanDiff") if rep_cc else None, cdiff, TOL_USD, mismatches)

            wh_a = py_model_wh[mk].get(a)
            wh_b = py_model_wh[mk].get(b)
            wh_delta = (wh_b - wh_a) if (wh_a is not None and wh_b is not None) else None
            compare_float(f"per_model[{mk}].workhorse_delta.{cid}", rep_m.get("workhorse_deltas_pp", {}).get(cid), wh_delta, TOL_PP, mismatches)
            checks_run += 4

    # 2. Fleet-by-arm & Family F1 pooled contrasts
    f1_build = [c for c in scored if c["role"] == "build"]
    f1_rev = [c for c in scored if c["role"] == "review"]
    if "fleet_by_arm" in report:
        for arm in arms:
            rep_fa = report["fleet_by_arm"].get(arm, {})
            b_sum = summarize_cells([c for c in f1_build if c["arm"] == arm])
            r_sum = summarize_cells([c for c in f1_rev if c["arm"] == arm])
            rc_sum = summarize_cells([c for c in f1_rev if c["arm"] == arm and is_clean_review(c)])
            rb_sum = summarize_cells([c for c in f1_rev if c["arm"] == arm and is_buggy_review(c)])
            all_sum = summarize_cells([c for c in scored if c["arm"] == arm])
            compare_summary_block(f"fleet_by_arm[{arm}].build", rep_fa.get("build"), b_sum, mismatches)
            compare_summary_block(f"fleet_by_arm[{arm}].review", rep_fa.get("review"), r_sum, mismatches)
            compare_summary_block(f"fleet_by_arm[{arm}].review_clean", rep_fa.get("review_clean"), rc_sum, mismatches)
            compare_summary_block(f"fleet_by_arm[{arm}].review_buggy", rep_fa.get("review_buggy"), rb_sum, mismatches)
            compare_summary_block(f"fleet_by_arm[{arm}].all_scored", rep_fa.get("all_scored"), all_sum, mismatches)
            wh = 0.5 * (b_sum["rawPct"] + r_sum["rawPct"]) if (b_sum and r_sum) else None
            compare_float(f"fleet_by_arm[{arm}].workhorsePct", rep_fa.get("workhorsePct"), wh, TOL_PP, mismatches)
            checks_run += 6

    f1_defs = [
        ("v7_vs_vanilla", "vanilla", "v7"),
        ("v8_vs_v7", "v7", "v8"),
        ("v8_vs_vanilla", "vanilla", "v8"),
    ]
    for cid, a, b in f1_defs:
        if a not in arms or b not in arms:
            continue
        rep_f1 = report.get("fleet_pooled", {}).get(cid, {})
        bn, bdiff = paired_cluster_mean_diff(f1_build, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
        rn, rdiff = paired_cluster_mean_diff(f1_rev, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
        wn, wdiff = paired_cluster_mean_diff(scored, a, b, lambda c: float(c.get("wall_ms", 0) or 0) / 1000.0, lambda c: f"{c['model_key']}::{c['role']}::{c['scenario_id']}", 1.0)
        cn, cdiff = paired_cluster_mean_diff(scored, a, b, lambda c: float(c.get("cost_usd", 0) or 0), lambda c: f"{c['model_key']}::{c['role']}::{c['scenario_id']}", 1.0)

        wh_diffs = [
            py_model_wh[mk][b] - py_model_wh[mk][a]
            for mk in models
            if py_model_wh[mk].get(a) is not None and py_model_wh[mk].get(b) is not None
        ]
        wh_diff = py_mean(wh_diffs)

        if bn > 0:
            compare_float(f"fleet_pooled.{cid}.build.meanDiff", rep_f1.get("build", {}).get("boot", {}).get("meanDiff"), bdiff, TOL_PP, mismatches)
        if rn > 0:
            compare_float(f"fleet_pooled.{cid}.review.meanDiff", rep_f1.get("review", {}).get("boot", {}).get("meanDiff"), rdiff, TOL_PP, mismatches)
        if wh_diffs:
            compare_float(f"fleet_pooled.{cid}.workhorse.meanDiff", rep_f1.get("workhorse", {}).get("boot", {}).get("meanDiff"), wh_diff, TOL_PP, mismatches)
        if wn > 0:
            compare_float(f"fleet_pooled.{cid}.wall_sec.meanDiff", rep_f1.get("wall_sec", {}).get("boot", {}).get("meanDiff"), wdiff, TOL_SEC, mismatches)
        if cn > 0:
            compare_float(f"fleet_pooled.{cid}.cost_usd.meanDiff", rep_f1.get("cost_usd", {}).get("boot", {}).get("meanDiff"), cdiff, TOL_USD, mismatches)
        checks_run += 5

    # 3. Family F3 Strata
    for s_row in report.get("strata", []):
        st = s_row["stratum"]
        s_cells = [c for c in scored if c.get("exposure_stratum") == st]
        for arm in arms:
            py_s = summarize_cells([c for c in s_cells if c["arm"] == arm])
            compare_summary_block(f"strata[{st}].{arm}", s_row.get("by_arm", {}).get(arm), py_s, mismatches)
        for cid, a, b in f1_defs:
            if a not in arms or b not in arms:
                continue
            sn, sdiff = paired_cluster_mean_diff(s_cells, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
            rep_sc = s_row.get("contrasts", {}).get(cid)
            if sn > 0:
                compare_float(f"strata[{st}].{cid}.meanDiff", rep_sc.get("boot", {}).get("meanDiff") if rep_sc else None, sdiff, TOL_PP, mismatches)
        checks_run += 4

    # 4. Family F4 Negative Control (v8-mismatched)
    if "v8-mismatched" in arms and "negative_control" in report:
        nc = report["negative_control"]
        for cid, a, b in [("v8_vs_mismatched", "v8-mismatched", "v8"), ("mismatched_vs_v7", "v7", "v8-mismatched")]:
            if a not in arms or b not in arms:
                continue
            rep_f4 = nc.get("contrasts", {}).get(cid, {})
            bn, bdiff = paired_cluster_mean_diff(f1_build, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
            rn, rdiff = paired_cluster_mean_diff(f1_rev, a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
            if bn > 0:
                compare_float(f"negative_control.{cid}.build.meanDiff", rep_f4.get("build", {}).get("boot", {}).get("meanDiff"), bdiff, TOL_PP, mismatches)
            if rn > 0:
                compare_float(f"negative_control.{cid}.review.meanDiff", rep_f4.get("review", {}).get("boot", {}).get("meanDiff"), rdiff, TOL_PP, mismatches)
            checks_run += 2

        # Verify matched_subset_by_arm and ordering check
        mis_pairs = {(c["model_key"], c["role"], c["scenario_id"]) for c in scored if c["arm"] == "v8-mismatched"}
        matched = [c for c in scored if (c["model_key"], c["role"], c["scenario_id"]) in mis_pairs]
        if "matched_subset_by_arm" in nc:
            for arm in [x for x in ("vanilla", "v7", "v8", "v8-mismatched") if x in arms]:
                mb = summarize_cells([c for c in matched if c["role"] == "build" and c["arm"] == arm])
                mr = summarize_cells([c for c in matched if c["role"] == "review" and c["arm"] == arm])
                compare_summary_block(f"negative_control.matched[{arm}].build", nc["matched_subset_by_arm"].get(arm, {}).get("build"), mb, mismatches)
                compare_summary_block(f"negative_control.matched[{arm}].review", nc["matched_subset_by_arm"].get(arm, {}).get("review"), mr, mismatches)
                checks_run += 2

    return len(mismatches) == 0, mismatches, {"checks_run": checks_run, "mismatches": len(mismatches)}


def gate4_override_non_cherry_picking(
    cells: List[Dict[str, Any]],
    cells_raw_text: str,
    report_raw_text: str,
    audit: Optional[Dict[str, Any]],
) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []

    # 1. Confirm ZERO "8.1" / "v8.1" labels leaked into cells.jsonl or report.json
    if VERSION_81_PATTERN.search(cells_raw_text):
        errors.append('Detected forbidden "8.1"/"v8.1" label inside cells.jsonl')
    if VERSION_81_PATTERN.search(report_raw_text):
        errors.append('Detected forbidden "8.1"/"v8.1" label inside report.json')

    for idx, c in enumerate(cells):
        if c.get("arm") not in ("vanilla", "v7", "v8", "v8-mismatched", "v5", "v6"):
            errors.append(f"row {idx}: invalid arm {c.get('arm')!r}")
        if c.get("v8_arm") is not None and "8.1" in str(c.get("v8_arm")):
            errors.append(f"row {idx}: leaked 8.1 in v8_arm={c.get('v8_arm')!r}")

    summary: Dict[str, Any] = {
        "audit_checked": audit is not None,
        "v8_scenario_groups": 0,
        "overridden_groups": 0,
        "mixed_commit_groups": 0,
    }

    if audit is not None:
        audit_rows = audit.get("cells", [])
        audit_by_id = {r["cell_id"]: r for r in audit_rows}
        cell_ids = {c["cell_id"] for c in cells}
        if cell_ids != set(audit_by_id.keys()):
            missing_in_audit = len(cell_ids - set(audit_by_id.keys()))
            extra_in_audit = len(set(audit_by_id.keys()) - cell_ids)
            errors.append(f"audit ledger cell_id mismatch: missing_in_audit={missing_in_audit}, extra_in_audit={extra_in_audit}")

        # Group arm == "v8" by (model_key, role, scenario_id) and check homogeneity
        v8_groups: Dict[Tuple[str, str, str], List[Dict[str, Any]]] = defaultdict(list)
        for r in audit_rows:
            if r.get("arm") == "v8":
                v8_groups[(r["model_key"], r["role"], r["scenario_id"])].append(r)

        summary["v8_scenario_groups"] = len(v8_groups)
        for gkey, rows in sorted(v8_groups.items()):
            ov_flags = {bool(r.get("override_applied")) for r in rows}
            commits = {r.get("source_commit_sha") for r in rows}
            if True in ov_flags:
                summary["overridden_groups"] += 1
            if len(ov_flags) > 1 or len(commits) > 1:
                summary["mixed_commit_groups"] += 1
                errors.append(
                    f"cherry-picking violation in v8 group {gkey}: override_flags={sorted(ov_flags)}, commits={sorted(str(x) for x in commits)}"
                )

    return len(errors) == 0, errors, summary


def gate5_pricing_parity(cells: List[Dict[str, Any]], pricing: Dict[str, Any]) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []
    models_cfg = pricing.get("models", {})

    # Check Ember 1.1 catalog definition itself is non-zero published list
    ember_cfg = models_cfg.get(EMBER_11_KEY)
    if not ember_cfg:
        errors.append(f"pricing catalog missing {EMBER_11_KEY}")
    else:
        r = ember_cfg.get("rates_per_mtok", {})
        if ember_cfg.get("billing_mode") != "api_per_token_published_list":
            errors.append(f"{EMBER_11_KEY} billing_mode={ember_cfg.get('billing_mode')!r}, expected 'api_per_token_published_list'")
        if float(r.get("input", 0)) <= 0 or float(r.get("output", 0)) <= 0:
            errors.append(f"{EMBER_11_KEY} rates must be strictly positive published list rates, got {r}")

    ember_cells_checked = 0
    ember_zero_cost = 0
    max_rel_drift = 0.0
    max_abs_drift = 0.0

    for idx, c in enumerate(cells):
        mk = c.get("model_key")
        entry = models_cfg.get(mk)
        if not entry:
            errors.append(f"row {idx}: model_key={mk!r} missing from pricing-catalog.json")
            continue
        r = entry["rates_per_mtok"]
        inp = int(c.get("input_tokens", 0) or 0)
        out = int(c.get("output_tokens", 0) or 0)
        cr = int(c.get("cache_read_tokens", 0) or 0)
        cw = int(c.get("cache_write_tokens", 0) or 0)
        expected_usd = (inp * r["input"] + out * r["output"] + cr * r["cache_read"] + cw * r["cache_write"]) / 1_000_000.0
        actual_usd = float(c.get("cost_usd", 0) or 0)

        abs_diff = abs(actual_usd - expected_usd)
        max_abs_drift = max(max_abs_drift, abs_diff)
        if expected_usd > 1e-9:
            rel_diff = abs_diff / expected_usd
            max_rel_drift = max(max_rel_drift, rel_diff)
            if rel_diff > TOL_COST_REL:
                errors.append(
                    f"row {idx} ({c.get('cell_id')}): cost_usd={actual_usd:.8f} vs catalog={expected_usd:.8f} (rel_drift={rel_diff*100:.4f}% > 0.1%)"
                )
        elif abs_diff > 1e-6:
            errors.append(f"row {idx} ({c.get('cell_id')}): expected zero cost_usd, got {actual_usd}")

        if c.get("billing_mode") != entry.get("billing_mode"):
            errors.append(
                f"row {idx} ({c.get('cell_id')}): billing_mode={c.get('billing_mode')!r} != catalog {entry.get('billing_mode')!r}"
            )

        if mk == EMBER_11_KEY:
            ember_cells_checked += 1
            if (inp + out + cr + cw) > 0 and actual_usd <= 0.0:
                ember_zero_cost += 1
                errors.append(f"row {idx} ({c.get('cell_id')}): Ember 1.1 cell has $0.00 cost despite non-zero tokens")

        if len(errors) >= 40:
            errors.append("... truncated after 40 pricing errors")
            break

    return len(errors) == 0, errors, {
        "cells_checked": len(cells),
        "ember11_cells": ember_cells_checked,
        "ember11_zero_cost_violations": ember_zero_cost,
        "max_rel_drift_pct": round(max_rel_drift * 100.0, 6),
        "max_abs_drift_usd": round(max_abs_drift, 9),
    }


def gate6_tier0_and_splits(
    cells: List[Dict[str, Any]],
    report: Dict[str, Any],
    allow_partial: bool,
) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []

    qa_cells = [c for c in cells if c.get("scenario_id") == "qa-suites"]
    for c in qa_cells:
        if c.get("tier0_excluded") is not True or c.get("exposure_stratum") != "review_tier0_qa_suites":
            errors.append(f"qa-suites cell {c.get('cell_id')} missing tier0_excluded=true or review_tier0_qa_suites stratum")

    # Verify NO tier0 cell entered report strata or LLM review denominators
    for s in report.get("strata", []):
        if s.get("stratum") == "review_tier0_qa_suites":
            errors.append("review_tier0_qa_suites leaked into report.strata")

    tier0_cells = [c for c in cells if is_tier0(c)]
    scored_cells = [c for c in cells if not is_tier0(c)]
    if report.get("tier0_cells") != len(tier0_cells):
        errors.append(f"report.tier0_cells={report.get('tier0_cells')} != {len(tier0_cells)}")
    if report.get("scored_cells") != len(scored_cells):
        errors.append(f"report.scored_cells={report.get('scored_cells')} != {len(scored_cells)}")

    # Split consistency & counts
    split_by_sc: Dict[Tuple[str, str], set] = defaultdict(set)
    for c in scored_cells:
        split_by_sc[(c["role"], c["scenario_id"])].add(c.get("split"))

    for k, sp_set in split_by_sc.items():
        if len(sp_set) != 1 or not sp_set.issubset({"dev", "holdout"}):
            errors.append(f"inconsistent split for {k}: {sp_set}")

    build_dev = {sc for (role, sc), sp in split_by_sc.items() if role == "build" and "dev" in sp}
    build_holdout = {sc for (role, sc), sp in split_by_sc.items() if role == "build" and "holdout" in sp}
    rev_dev = {sc for (role, sc), sp in split_by_sc.items() if role == "review" and "dev" in sp}
    rev_holdout = {sc for (role, sc), sp in split_by_sc.items() if role == "review" and "holdout" in sp}

    if not allow_partial:
        if len(build_dev) != 7 or len(build_holdout) != 13:
            errors.append(f"expected Build splits 7 dev / 13 holdout, got {len(build_dev)} dev / {len(build_holdout)} holdout")
        if len(rev_dev) != 6 or len(rev_holdout) != 7:
            errors.append(f"expected Review splits 6 dev / 7 holdout, got {len(rev_dev)} dev / {len(rev_holdout)} holdout")
    else:
        if len(build_dev) > 7 or len(build_holdout) > 13:
            errors.append(f"Build splits exceed protocol 7/13: {len(build_dev)}/{len(build_holdout)}")
        if len(rev_dev) > 6 or len(rev_holdout) > 7:
            errors.append(f"Review splits exceed protocol 6/7: {len(rev_dev)}/{len(rev_holdout)}")

    return len(errors) == 0, errors, {
        "qa_suites_cells": len(qa_cells),
        "tier0_cells": len(tier0_cells),
        "build_dev_scenarios": len(build_dev),
        "build_holdout_scenarios": len(build_holdout),
        "review_dev_scenarios": len(rev_dev),
        "review_holdout_scenarios": len(rev_holdout),
    }


def gate7_zero_leak_hygiene(scan_paths: List[Path]) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []
    files_scanned = 0
    for root in scan_paths:
        if not root.exists():
            continue
        targets = [root] if root.is_file() else sorted(p for p in root.rglob("*") if p.is_file())
        for fp in targets:
            if fp.suffix.lower() not in (".jsonl", ".json", ".sha256", ".svg", ".html", ".md", ".txt", ".csv"):
                continue
            files_scanned += 1
            text = fp.read_text(encoding="utf-8", errors="replace")
            for label, pat in FORBIDDEN_LEAK_PATTERNS:
                m = pat.search(text)
                if m:
                    snippet = m.group(0)[:60]
                    errors.append(f"leak [{label}] in {fp.name}: matched {snippet!r}")
    return len(errors) == 0, errors, {"files_scanned": files_scanned, "leaks": len(errors)}


def gate8_checksums_and_determinism(
    data_dir: Path,
    cells_path: Path,
    analyze_script: Optional[Path],
    check_determinism: bool,
    det_replicates: int,
    det_assignments: int,
) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []
    cs_path = data_dir / "checksums.sha256"
    verified_files: List[str] = []

    if not cs_path.exists():
        errors.append(f"missing {cs_path}")
    else:
        listed: Dict[str, str] = {}
        for line_no, raw in enumerate(cs_path.read_text(encoding="utf-8").splitlines(), start=1):
            line = raw.strip()
            if not line:
                continue
            parts = line.split(None, 1)
            if len(parts) != 2 or len(parts[0]) != 64:
                errors.append(f"checksums.sha256 line {line_no}: malformed entry {raw!r}")
                continue
            hex_digest, fname = parts[0].lower(), parts[1].strip()
            listed[fname] = hex_digest
            target = data_dir / fname
            if not target.exists():
                errors.append(f"checksums.sha256 references missing file {fname}")
                continue
            actual_hex = hashlib.sha256(target.read_bytes()).hexdigest()
            if actual_hex != hex_digest:
                errors.append(f"SHA-256 mismatch for {fname}: expected {hex_digest}, got {actual_hex}")
            else:
                verified_files.append(fname)
        for req in ("cells.jsonl", "report.json"):
            if req not in listed:
                errors.append(f"checksums.sha256 missing required entry '{req}'")

    determinism_ok: Optional[bool] = None
    if check_determinism:
        script = analyze_script or (REPO_ROOT / "analysis" / "analyze.mjs")
        if not script.exists():
            errors.append(f"analyze.mjs not found at {script} for determinism check")
            determinism_ok = False
        else:
            with tempfile.TemporaryDirectory() as tmpdir:
                out1 = Path(tmpdir) / "run1.json"
                out2 = Path(tmpdir) / "run2.json"
                cmd_base = [
                    "node",
                    str(script),
                    "--cells",
                    str(cells_path),
                    "--replicates",
                    str(det_replicates),
                    "--assignments",
                    str(det_assignments),
                ]
                r1 = subprocess.run(cmd_base + ["--json", str(out1)], capture_output=True, text=True)
                r2 = subprocess.run(cmd_base + ["--json", str(out2)], capture_output=True, text=True)
                if r1.returncode != 0 or r2.returncode != 0:
                    errors.append(f"determinism run failed: rc1={r1.returncode}, rc2={r2.returncode}")
                    determinism_ok = False
                else:
                    b1 = out1.read_bytes()
                    b2 = out2.read_bytes()
                    if b1 != b2:
                        errors.append("bootstrap determinism failed: two runs of analyze.mjs differed byte-for-byte")
                        determinism_ok = False
                    else:
                        determinism_ok = True

    return len(errors) == 0, errors, {
        "verified_checksum_files": verified_files,
        "determinism_checked": check_determinism,
        "determinism_byte_identical": determinism_ok,
    }


def run_all_gates(
    *,
    data_dir: Path,
    schema_path: Path,
    pricing_path: Path,
    run_conditions_path: Optional[Path] = None,
    audit_path: Optional[Path] = None,
    extra_scan_paths: Optional[List[Path]] = None,
    allow_partial: bool = False,
    check_determinism: bool = True,
    det_replicates: int = 500,
    det_assignments: int = 1000,
    analyze_script: Optional[Path] = None,
) -> Dict[str, Any]:
    cells_path = data_dir / "cells.jsonl"
    report_path = data_dir / "report.json"

    cells_raw_text = cells_path.read_text(encoding="utf-8")
    report_raw_text = report_path.read_text(encoding="utf-8")
    cells = [json.loads(line) for line in cells_raw_text.splitlines() if line.strip()]
    report = json.loads(report_raw_text)
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    pricing = json.loads(pricing_path.read_text(encoding="utf-8"))
    run_conditions = json.loads(run_conditions_path.read_text(encoding="utf-8")) if (run_conditions_path and run_conditions_path.exists()) else None
    audit = json.loads(audit_path.read_text(encoding="utf-8")) if (audit_path and audit_path.exists()) else None

    g1_ok, g1_err = gate1_schema(cells, schema)
    g2_ok, g2_err, g2_info = gate2_completeness(cells, pricing, run_conditions, allow_partial)
    g3_ok, g3_err, g3_info = gate3_arithmetic_parity(cells, report)
    g4_ok, g4_err, g4_info = gate4_override_non_cherry_picking(cells, cells_raw_text, report_raw_text, audit)
    g5_ok, g5_err, g5_info = gate5_pricing_parity(cells, pricing)
    g6_ok, g6_err, g6_info = gate6_tier0_and_splits(cells, report, allow_partial)
    scan_paths = [data_dir] + (extra_scan_paths or [])
    g7_ok, g7_err, g7_info = gate7_zero_leak_hygiene(scan_paths)
    g8_ok, g8_err, g8_info = gate8_checksums_and_determinism(
        data_dir,
        cells_path,
        analyze_script,
        check_determinism,
        det_replicates,
        det_assignments,
    )

    gates = {
        "gate1_schema": {"ok": g1_ok, "errors": g1_err},
        "gate2_completeness": {"ok": g2_ok, "errors": g2_err, "info": g2_info},
        "gate3_arithmetic_parity": {"ok": g3_ok, "errors": g3_err, "info": g3_info},
        "gate4_override_non_cherry_picking": {"ok": g4_ok, "errors": g4_err, "info": g4_info},
        "gate5_pricing_parity": {"ok": g5_ok, "errors": g5_err, "info": g5_info},
        "gate6_tier0_and_splits": {"ok": g6_ok, "errors": g6_err, "info": g6_info},
        "gate7_zero_leak_hygiene": {"ok": g7_ok, "errors": g7_err, "info": g7_info},
        "gate8_checksums_and_determinism": {"ok": g8_ok, "errors": g8_err, "info": g8_info},
    }
    all_ok = all(g["ok"] for g in gates.values())
    return {"ok": all_ok, "gates": gates}


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Independent pure-Python anti-retraction cross-verifier.")
    parser.add_argument("--data-dir", required=True, help="Directory containing cells.jsonl, report.json, checksums.sha256")
    parser.add_argument("--schema", default=str(REPO_ROOT / "data" / "schemas" / "cell-record.schema.json"))
    parser.add_argument("--pricing", default=str(REPO_ROOT / "config" / "pricing-catalog.json"))
    parser.add_argument("--run-conditions", default=str(REPO_ROOT / "config" / "run-conditions.json"))
    parser.add_argument("--audit", default=None, help="Optional compile audit ledger JSON")
    parser.add_argument("--scan-dir", action="append", default=[], help="Additional directories/files to scan in Gate 7")
    parser.add_argument("--allow-partial", action="store_true", help="Allow incomplete matrix during live dry runs (still fails closed on duplicates/parity/leaks)")
    parser.add_argument("--skip-determinism", action="store_true", help="Skip two-run analyze.mjs determinism check in Gate 8")
    parser.add_argument("--det-replicates", type=int, default=500, help="Bootstrap replicates for Gate 8 determinism check")
    parser.add_argument("--det-assignments", type=int, default=1000, help="Permutation assignments for Gate 8 determinism check")
    parser.add_argument("--json-out", default=None, help="Optional path to write full verification JSON report")
    args = parser.parse_args(argv)

    result = run_all_gates(
        data_dir=Path(args.data_dir),
        schema_path=Path(args.schema),
        pricing_path=Path(args.pricing),
        run_conditions_path=Path(args.run_conditions) if args.run_conditions else None,
        audit_path=Path(args.audit) if args.audit else None,
        extra_scan_paths=[Path(p) for p in args.scan_dir],
        allow_partial=args.allow_partial,
        check_determinism=not args.skip_determinism,
        det_replicates=args.det_replicates,
        det_assignments=args.det_assignments,
    )

    if args.json_out:
        out_p = Path(args.json_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")

    for name, gate in result["gates"].items():
        status = "PASS" if gate["ok"] else "FAIL"
        print(f"[{status}] {name}")
        if not gate["ok"]:
            for err in gate["errors"][:15]:
                print(f"       - {err}")

    print(f"\nOVERALL: {'ALL 8 GATES PASSED' if result['ok'] else 'VERIFICATION FAILED (FAIL-CLOSED)'}")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
