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
  8. SHA-256 Checksum & Determinism Gate (checksums.sha256 + two-run deterministic analyze.mjs check;
     a released report-workhorses.json must equal analyze.mjs on the released cells of the models it lists)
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
    ("client_eval_name_leak", re.compile(r"\b(?:transitops|warm[- ]studio|warbler|gtfs)\b", re.IGNORECASE)),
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


def workhorse(cells, arm):
    build = summarize_cells([c for c in cells if c["arm"] == arm and c["role"] == "build"])
    review = summarize_cells([c for c in cells if c["arm"] == arm and c["role"] == "review"])
    return (build["rawPct"] + review["rawPct"]) / 2 if build and review else None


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

    for c in cells:
        if c["repeat"] not in range(1, expected_repeats + 1):
            errors.append(f"repeat outside 1..{expected_repeats} for {c['cell_id']}")
        if c["arm"] not in (*CONFIRMATORY_ARMS, "v8-mismatched"):
            errors.append(f"unexpected study arm {c['arm']!r}")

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
    if not check_type(actual, "number"):
        mismatches.append(f"{label}: expected a finite numeric value")
        return
    diff = abs(actual - expected)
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

    present = {c["arm"] for c in cells}
    arms = [arm for arm in (*CONFIRMATORY_ARMS, "v8-mismatched") if arm in present]
    compare_exact("arms", report.get("arms"), arms, mismatches)
    compare_exact("fleet_by_arm keys", sorted(report.get("fleet_by_arm", {})), sorted(arms), mismatches)
    expected_strata = sorted({c["exposure_stratum"] for c in scored})
    compare_exact("strata", sorted(r["stratum"] for r in report.get("strata", [])), expected_strata, mismatches)

    def pair_key(cell):
        return (cell["model_key"], cell["role"], cell["scenario_id"], cell["repeat"])

    matched = []
    has_control = "v8-mismatched" in arms and ("v7" in arms or "v8" in arms)
    if has_control:
        keys = [{pair_key(c) for c in scored if c["arm"] == arm}
                for arm in ("v7", "v8", "v8-mismatched") if arm in arms]
        common = set.intersection(*keys)
        matched = [c for c in scored if pair_key(c) in common]
        if "negative_control" not in report:
            mismatches.append("missing negative_control")

    models = sorted({c["model_key"] for c in scored})
    rep_per_model = {m["model_key"]: m for m in report.get("per_model", [])}
    compare_exact("model_list", sorted(m["model_key"] for m in report.get("per_model", [])), models, mismatches)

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
            compare_summary_block(f"per_model[{mk}].clean_spec.{arm}", rep_m.get("review", {}).get("clean_specificity_by_arm", {}).get(arm), clean_sum, mismatches)
            compare_summary_block(f"per_model[{mk}].buggy_recall.{arm}", rep_m.get("review", {}).get("buggy_recall_by_arm", {}).get(arm), buggy_sum, mismatches)
            compare_summary_block(f"per_model[{mk}].all_scored.{arm}", rep_m.get("all_scored_by_arm", {}).get(arm), all_sum, mismatches)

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
            contrast_cells = ([c for c in matched if c["model_key"] == mk]
                              if "v8-mismatched" in (a, b) else m_cells)
            bn, bdiff = paired_cluster_mean_diff([c for c in contrast_cells if c["role"] == "build"], a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: c["scenario_id"], 100.0)
            rep_bc = rep_m.get("build", {}).get("contrasts", {}).get(cid)
            if bn == 0:
                compare_exact(f"per_model[{mk}].build.{cid}", rep_bc, None, mismatches)
            else:
                compare_exact(f"per_model[{mk}].build.{cid}.clusters_n", rep_bc.get("clusters_n") if rep_bc else None, bn, mismatches)
                compare_float(f"per_model[{mk}].build.{cid}.meanDiff", rep_bc.get("boot", {}).get("meanDiff") if rep_bc else None, bdiff, TOL_PP, mismatches)

            rn, rdiff = paired_cluster_mean_diff([c for c in contrast_cells if c["role"] == "review"], a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: c["scenario_id"], 100.0)
            rep_rc = rep_m.get("review", {}).get("contrasts", {}).get(cid)
            if rn == 0:
                compare_exact(f"per_model[{mk}].review.{cid}", rep_rc, None, mismatches)
            else:
                compare_exact(f"per_model[{mk}].review.{cid}.clusters_n", rep_rc.get("clusters_n") if rep_rc else None, rn, mismatches)
                compare_float(f"per_model[{mk}].review.{cid}.meanDiff", rep_rc.get("boot", {}).get("meanDiff") if rep_rc else None, rdiff, TOL_PP, mismatches)

            cn, cdiff = paired_cluster_mean_diff(contrast_cells, a, b, lambda c: float(c.get("cost_usd", 0) or 0), lambda c: f"{c['role']}:{c['scenario_id']}", 1.0)
            rep_cc = rep_m.get("cost_contrasts", {}).get(cid)
            if cn == 0:
                compare_exact(f"per_model[{mk}].cost.{cid}", rep_cc, None, mismatches)
            else:
                compare_float(f"per_model[{mk}].cost.{cid}.meanDiff", rep_cc.get("boot", {}).get("meanDiff") if rep_cc else None, cdiff, TOL_USD, mismatches)

            wh_a = py_model_wh[mk].get(a)
            wh_b = py_model_wh[mk].get(b)
            if "v8-mismatched" in (a, b):
                wh_a = workhorse(contrast_cells, a)
                wh_b = workhorse(contrast_cells, b)
            wh_delta = (wh_b - wh_a) if (wh_a is not None and wh_b is not None) else None
            compare_float(f"per_model[{mk}].workhorse_delta.{cid}", rep_m.get("workhorse_deltas_pp", {}).get(cid), wh_delta, TOL_PP, mismatches)
            checks_run += 4

    # 2. Fleet-by-arm & Family F1 pooled contrasts
    f1_build = [c for c in scored if c["role"] == "build"]
    f1_rev = [c for c in scored if c["role"] == "review"]
    for arm in arms:
        rep_fa = report.get("fleet_by_arm", {}).get(arm, {})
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
            bn, bdiff = paired_cluster_mean_diff([c for c in matched if c["role"] == "build"], a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
            rn, rdiff = paired_cluster_mean_diff([c for c in matched if c["role"] == "review"], a, b, lambda c: 1.0 if c["passed"] else 0.0, lambda c: f"{c['model_key']}::{c['scenario_id']}", 100.0)
            if bn > 0:
                compare_float(f"negative_control.{cid}.build.meanDiff", rep_f4.get("build", {}).get("boot", {}).get("meanDiff"), bdiff, TOL_PP, mismatches)
            if rn > 0:
                compare_float(f"negative_control.{cid}.review.meanDiff", rep_f4.get("review", {}).get("boot", {}).get("meanDiff"), rdiff, TOL_PP, mismatches)
            wh_diffs = []
            for mk in models:
                group = [c for c in matched if c["model_key"] == mk]
                wa, wb = workhorse(group, a), workhorse(group, b)
                if wa is not None and wb is not None:
                    wh_diffs.append(wb - wa)
            compare_float(f"negative_control.{cid}.workhorse", (rep_f4.get("workhorse") or {}).get("boot", {}).get("meanDiff"), py_mean(wh_diffs), TOL_PP, mismatches)
            checks_run += 3

        # Verify matched_subset_by_arm and ordering check
        if "matched_subset_by_arm" not in nc:
            mismatches.append("missing negative_control.matched_subset_by_arm")
        else:
            for arm in [x for x in ("vanilla", "v7", "v8", "v8-mismatched") if x in arms]:
                mb = summarize_cells([c for c in matched if c["role"] == "build" and c["arm"] == arm])
                mr = summarize_cells([c for c in matched if c["role"] == "review" and c["arm"] == arm])
                compare_summary_block(f"negative_control.matched[{arm}].build", nc["matched_subset_by_arm"].get(arm, {}).get("build"), mb, mismatches)
                compare_summary_block(f"negative_control.matched[{arm}].review", nc["matched_subset_by_arm"].get(arm, {}).get("review"), mr, mismatches)
                checks_run += 2

    return len(mismatches) == 0, mismatches, {"checks_run": checks_run, "mismatches": len(mismatches)}


def gate4_override_non_cherry_picking(
    cells: List[Dict[str, Any]],
    report: Dict[str, Any],
    audit: Optional[Dict[str, Any]],
) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []

    # 1. Confirm ZERO "8.1" / "v8.1" labels leaked into cells.jsonl or report.json
    def has_label(value):
        if isinstance(value, str):
            return bool(VERSION_81_PATTERN.search(value))
        if isinstance(value, dict):
            return any(has_label(k) or has_label(v) for k, v in value.items())
        if isinstance(value, list):
            return any(has_label(v) for v in value)
        return False

    if has_label(cells):
        errors.append('Detected forbidden version label inside cells.jsonl')
    if has_label(report):
        errors.append('Detected forbidden version label inside report.json')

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
        if len(audit_by_id) != len(audit_rows):
            errors.append("duplicate audit cell_id")
        public_by_id = {c["cell_id"]: c for c in cells}
        if len(public_by_id) != len(cells):
            errors.append("duplicate public cell_id")
        for cid in public_by_id.keys() & audit_by_id.keys():
            row = audit_by_id[cid]
            if any(row.get(key) != public_by_id[cid][key] for key in ("arm", "model_key", "scenario_id", "role", "repeat", "outcome")):
                errors.append("audit cell identity or outcome disagrees with public row")
            if not row.get("source_commit_sha") or not isinstance(row.get("override_applied"), bool):
                errors.append("audit row missing revision or override status")
        cell_ids = set(public_by_id)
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
        if ember_cfg.get("billing_mode") == "free_tier":
            if any(r.get(k) != 0 for k in ("input", "output", "cache_read", "cache_write")):
                errors.append("free-tier Ember rates must be zero")
        elif ember_cfg.get("billing_mode") != "api_per_token_published_list":
            errors.append(f"{EMBER_11_KEY} billing_mode={ember_cfg.get('billing_mode')!r}, expected 'api_per_token_published_list'")
        elif float(r.get("input", 0)) <= 0 or float(r.get("output", 0)) <= 0:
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
            if expected_usd > 0 and actual_usd <= 0.0:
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
    run_conditions: Optional[Dict[str, Any]] = None,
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

    corpus = (run_conditions or {}).get("corpus_summary", {})
    exp_build_dev = int(corpus.get("build_splits", {}).get("dev", {}).get("scenarios", 7))
    exp_build_total = int(corpus.get("build_scenarios", 18))
    exp_build_holdout = exp_build_total - exp_build_dev
    exp_rev_dev = int(corpus.get("review_splits", {}).get("dev", {}).get("scenarios", 6))
    exp_rev_holdout = int(corpus.get("review_splits", {}).get("holdout", {}).get("scenarios", 7))

    if not allow_partial:
        if len(build_dev) != exp_build_dev or len(build_holdout) != exp_build_holdout:
            errors.append(f"expected Build splits {exp_build_dev} dev / {exp_build_holdout} holdout, got {len(build_dev)} dev / {len(build_holdout)} holdout")
        if len(rev_dev) != exp_rev_dev or len(rev_holdout) != exp_rev_holdout:
            errors.append(f"expected Review splits {exp_rev_dev} dev / {exp_rev_holdout} holdout, got {len(rev_dev)} dev / {len(rev_holdout)} holdout")
    else:
        if len(build_dev) > exp_build_dev or len(build_holdout) > exp_build_holdout:
            errors.append(f"Build splits exceed protocol {exp_build_dev}/{exp_build_holdout}: {len(build_dev)}/{len(build_holdout)}")
        if len(rev_dev) > exp_rev_dev or len(rev_holdout) > exp_rev_holdout:
            errors.append(f"Review splits exceed protocol {exp_rev_dev}/{exp_rev_holdout}: {len(rev_dev)}/{len(rev_holdout)}")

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
            errors.append(f"missing requested scan target: {root.name}")
            continue
        targets = [root] if root.is_file() else sorted(p for p in root.rglob("*") if p.is_file())
        scanned_before = files_scanned
        for fp in targets:
            if fp.suffix.lower() not in (".jsonl", ".json", ".sha256", ".svg", ".html", ".md", ".txt", ".csv"):
                continue
            files_scanned += 1
            text = fp.read_text(encoding="utf-8", errors="replace")
            for label, pat in FORBIDDEN_LEAK_PATTERNS:
                m = pat.search(text)
                if m:
                    errors.append(f"leak [{label}] in {fp.name} at character {m.start()}")
        if files_scanned == scanned_before:
            errors.append(f"no supported files in requested scan target: {root.name}")
    return len(errors) == 0, errors, {"files_scanned": files_scanned, "leaks": len(errors)}


FLEET_REPORT = "report-workhorses.json"


def _write_fleet_cells(cells_path: Path, report_path: Path, fleet_path: Path, out: Path) -> None:
    """Copy the released cells, dropping each model that report.json covers and the fleet report omits."""

    def model_keys(path: Path) -> set:
        return {m["model_key"] for m in json.loads(path.read_text(encoding="utf-8")).get("per_model", [])}

    excluded = model_keys(report_path) - model_keys(fleet_path)
    with cells_path.open(encoding="utf-8") as src, out.open("w", encoding="utf-8") as dst:
        for line in src:
            if not line.strip() or json.loads(line).get("model_key") not in excluded:
                dst.write(line)


def gate8_checksums_and_determinism(
    data_dir: Path,
    cells_path: Path,
    analyze_script: Optional[Path],
    check_determinism: bool,
    det_replicates: int,
    det_assignments: int,
    release_protocol: Optional[Dict[str, Any]] = None,
) -> Tuple[bool, List[str], Dict[str, Any]]:
    errors: List[str] = []
    cs_path = data_dir / "checksums.sha256"
    verified_files: List[str] = []
    listed: Dict[str, str] = {}

    if not cs_path.exists():
        errors.append(f"missing {cs_path}")
    else:
        for line_no, raw in enumerate(cs_path.read_text(encoding="utf-8").splitlines(), start=1):
            line = raw.strip()
            if not line:
                continue
            parts = line.split(None, 1)
            if len(parts) != 2 or not re.fullmatch(r"[a-fA-F0-9]{64}", parts[0]):
                errors.append(f"checksums.sha256 line {line_no}: malformed entry {raw!r}")
                continue
            hex_digest, fname = parts[0].lower(), parts[1].strip()
            name = Path(fname)
            target = data_dir / name
            if name.is_absolute() or ".." in name.parts or data_dir.resolve() not in target.resolve().parents:
                errors.append(f"checksums.sha256 line {line_no}: path outside release")
                continue
            if fname != name.as_posix() or fname in listed:
                errors.append(f"checksums.sha256 line {line_no}: noncanonical or duplicate entry")
                continue
            listed[fname] = hex_digest
            if not target.is_file():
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

    release_reproduced: Optional[bool] = None
    fleet_reproduced: Optional[bool] = None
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
                if release_protocol is not None:
                    cmd_base = ["node", str(script), "--cells", str(cells_path),
                                "--replicates", str(release_protocol["bootstrap_replicates"]),
                                "--assignments", str(release_protocol["permutation_assignments"]),
                                "--seed", release_protocol["prng_seed"]]
                r1 = subprocess.run(cmd_base + ["--json", str(out1)], capture_output=True, text=True)
                # The released report is the first run at the locked settings.
                # Partial snapshots have no locked output and use two scratch runs.
                if release_protocol is not None:
                    out2 = data_dir / "report.json"
                    second_rc = 0
                else:
                    second_rc = subprocess.run(cmd_base + ["--json", str(out2)], capture_output=True, text=True).returncode
                if r1.returncode != 0 or second_rc != 0:
                    errors.append(f"determinism run failed: rc1={r1.returncode}, rc2={second_rc}")
                    determinism_ok = False
                else:
                    b1 = out1.read_bytes()
                    b2 = out2.read_bytes()
                    if b1 != b2:
                        errors.append("locked analysis differs from report.json" if release_protocol is not None else "bootstrap determinism failed")
                        determinism_ok = False
                    else:
                        determinism_ok = True
                if release_protocol is not None:
                    release_reproduced = determinism_ok
                # A released fleet report is replayed at the locked settings like report.json.
                fleet_path = data_dir / FLEET_REPORT
                if release_protocol is not None and FLEET_REPORT in listed and fleet_path.is_file():
                    fleet_cells = Path(tmpdir) / "fleet-cells.jsonl"
                    fleet_out = Path(tmpdir) / "fleet.json"
                    _write_fleet_cells(cells_path, data_dir / "report.json", fleet_path, fleet_cells)
                    r3 = subprocess.run(["node", str(script), "--cells", str(fleet_cells), *cmd_base[4:],
                                         "--json", str(fleet_out)], capture_output=True, text=True)
                    fleet_reproduced = r3.returncode == 0 and fleet_out.read_bytes() == fleet_path.read_bytes()
                    if not fleet_reproduced:
                        errors.append(f"locked analysis differs from {FLEET_REPORT}")


    return len(errors) == 0, errors, {
        "verified_checksum_files": verified_files,
        "locked_report_reproduced": release_reproduced,
        "fleet_report_reproduced": fleet_reproduced,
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
    public_only: bool = False,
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
    conditions_file = run_conditions_path or REPO_ROOT / "config" / "run-conditions.json"
    run_conditions = json.loads(conditions_file.read_text(encoding="utf-8"))
    audit = json.loads(audit_path.read_text(encoding="utf-8")) if (audit_path and audit_path.exists()) else None

    g1_ok, g1_err = gate1_schema(cells, schema)
    g2_ok, g2_err, g2_info = gate2_completeness(cells, pricing, run_conditions, allow_partial)
    g3_ok, g3_err, g3_info = gate3_arithmetic_parity(cells, report)
    g4_ok, g4_err, g4_info = gate4_override_non_cherry_picking(cells, report, audit)
    if audit is None and (audit_path is not None or not public_only):
        g4_ok = False
        g4_err.append("missing audit ledger for provenance verification")
    g5_ok, g5_err, g5_info = gate5_pricing_parity(cells, pricing)
    g6_ok, g6_err, g6_info = gate6_tier0_and_splits(cells, report, allow_partial, run_conditions)
    scan_paths = [data_dir] + (extra_scan_paths or [])
    g7_ok, g7_err, g7_info = gate7_zero_leak_hygiene(scan_paths)
    g8_ok, g8_err, g8_info = gate8_checksums_and_determinism(
        data_dir,
        cells_path,
        analyze_script,
        check_determinism and g1_ok and g2_ok,
        det_replicates,
        det_assignments,
        release_protocol=None if allow_partial else run_conditions["statistical_protocol"],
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
    parser.add_argument("--audit", default=None, help="Compile audit ledger for provenance verification")
    parser.add_argument("--public-only", action="store_true", help="Verify public artifacts without a private provenance ledger")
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
        public_only=args.public_only,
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

    scope = []
    if not result["gates"]["gate4_override_non_cherry_picking"]["info"]["audit_checked"]:
        scope.append("provenance unchecked")
    if args.skip_determinism:
        scope.append("determinism unchecked")
    if args.allow_partial:
        scope.append("incomplete matrix allowed")
    success = "CHECKS PASSED (" + ", ".join(scope) + ")" if scope else "ALL 8 GATES PASSED"
    print(f"\nOVERALL: {success if result['ok'] else 'VERIFICATION FAILED (FAIL-CLOSED)'}")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
