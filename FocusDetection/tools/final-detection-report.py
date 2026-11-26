#!/usr/bin/env python

import argparse
import csv
import datetime
import os
import json
import re
import subprocess
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_IMAGE_OUTPUT_DIR = WORKSPACE_ROOT / "suspicion-box-images"
DEFAULT_REPORT_OUTPUT_DIR = WORKSPACE_ROOT / "final-detection-report"
DEFAULT_REPORT_JSON_NAME = "final-detection-report.json"
DEFAULT_REPORT_JSONL_NAME = "final-detection-report.jsonl"
DEFAULT_REPORT_CSV_NAME = "final-detection-report.csv"
DEFAULT_REPORT_HTML_NAME = "final-detection-report.html"
KEY_QUERY_OUTPUT_DIR = WORKSPACE_ROOT / "key-query-json"
ADD_ARKUI_KEYS_SCRIPT = WORKSPACE_ROOT / "tools" / "add-arkui-keys.js"
BOUNDS_PATTERN = re.compile(r"^\[(\-?\d+),(\-?\d+)\]\[(\-?\d+),(\-?\d+)\]$")
AUTO_KEY_SUFFIX_PATTERN = re.compile(r"(auto_key_[A-Za-z0-9]+_[0-9]+)$")
DEFAULT_LABEL_FONT_SIZE = 42
DEFAULT_LABEL_GAP = 10
DEFAULT_BOTTOM_MARGIN = 84
KEY_QUERY_CHUNK_SIZE = 100
SUSPICION_DECISIONS = {"true_error", "uncertain"}
BOX_COLOR = (0, 102, 255)


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Build final detection artifacts from rule-detection and MLLM review "
            "results, including a blue-box image and final JSON/JSONL/CSV/HTML reports."
        )
    )
    parser.add_argument("--rules", help="rule-detection JSON path.")
    parser.add_argument("--mllm", help="mllm-results JSON path.")
    parser.add_argument("--image", help="Issues-box image path.")
    parser.add_argument(
        "--html-from-json",
        help=(
            "Rebuild only the HTML review page from an existing "
            "final-detection-report.json. This mode does not rewrite JSON, JSONL, "
            "CSV, images, or source-code addresses."
        ),
    )
    parser.add_argument(
        "--html-out",
        help=(
            "Optional HTML output path for --html-from-json. Defaults to "
            "final-detection-report.html beside the input JSON."
        ),
    )
    parser.add_argument(
        "--root",
        help=(
            "Optional ETS root path. When provided, final findings are mapped to "
            "source code through add-arkui-keys --find-key lookups."
        ),
    )
    parser.add_argument(
        "--image-out",
        help=(
            "Optional output image path. Defaults to "
            "ccc/suspicion-box-images/<image-name>.suspicion-box.png"
        ),
    )
    parser.add_argument(
        "--report-out",
        help=(
            "Optional report output directory, or a legacy JSON file path. "
            "Defaults to ccc/final-detection-report/<rules-name>.final-detection-report/"
        ),
    )
    parser.add_argument(
        "--width",
        type=int,
        default=4,
        help="Rectangle stroke width for blue suspicion boxes. Default: 4",
    )
    parser.add_argument(
        "--padding",
        type=int,
        default=12,
        help="Extra pixels to expand each blue suspicion box outward. Default: 12",
    )
    parser.add_argument(
        "--space",
        choices=["auto", "bounds", "origBounds"],
        default="auto",
        help="Coordinate space to use. Default: auto",
    )
    return parser.parse_args()


def normalize_string(value):
    if value is None:
        return ""
    return str(value).strip()


def load_json(path):
    with path.open("r", encoding="utf-8") as file:
        return json.load(file)


def ensure_file(path, label):
    if not path.exists():
        raise FileNotFoundError(f"{label} does not exist: {path}")
    if not path.is_file():
        raise ValueError(f"{label} is not a file: {path}")


def ensure_directory(path, label):
    if not path.exists():
        raise FileNotFoundError(f"{label} does not exist: {path}")
    if not path.is_dir():
        raise ValueError(f"{label} is not a directory: {path}")


def parse_bounds(bounds_text):
    if not isinstance(bounds_text, str):
        raise ValueError(f"Invalid bounds value: {bounds_text!r}")
    match = BOUNDS_PATTERN.match(bounds_text.strip())
    if not match:
        raise ValueError(f"Unsupported bounds format: {bounds_text}")
    left, top, right, bottom = [int(value) for value in match.groups()]
    return left, top, right, bottom


def get_attributes(node):
    if isinstance(node, dict):
        attributes = node.get("attributes")
        if isinstance(attributes, dict):
            return attributes
    return {}


def bounds_size(bounds):
    left, top, right, bottom = bounds
    return right - left, bottom - top


def aspect_distance(bounds, image_size):
    width, height = bounds_size(bounds)
    if width <= 0 or height <= 0:
        return float("inf")
    bounds_ratio = width / height
    image_ratio = image_size[0] / image_size[1]
    return abs(bounds_ratio - image_ratio)


def choose_reference_bounds(root_attributes, image_size, space_mode):
    candidates = []
    if isinstance(root_attributes.get("origBounds"), str) and root_attributes.get("origBounds").strip():
        candidates.append(("origBounds", parse_bounds(root_attributes["origBounds"])))
    if isinstance(root_attributes.get("bounds"), str) and root_attributes.get("bounds").strip():
        candidates.append(("bounds", parse_bounds(root_attributes["bounds"])))

    if not candidates:
        raise ValueError("Root node must contain bounds or origBounds.")

    if space_mode != "auto":
        for name, bounds in candidates:
            if name == space_mode:
                return name, bounds
        raise ValueError(f"Requested coordinate space not found in root node: {space_mode}")

    best_name, best_bounds = min(candidates, key=lambda item: aspect_distance(item[1], image_size))
    return best_name, best_bounds


def scale_bounds(bounds, root_bounds, image_size):
    left, top, right, bottom = bounds
    root_left, root_top, root_right, root_bottom = root_bounds
    image_width, image_height = image_size

    root_width = root_right - root_left
    root_height = root_bottom - root_top
    if root_width <= 0 or root_height <= 0:
        raise ValueError(f"Invalid root bounds: {root_bounds}")

    scale_x = image_width / root_width
    scale_y = image_height / root_height

    scaled_left = round((left - root_left) * scale_x)
    scaled_top = round((top - root_top) * scale_y)
    scaled_right = round((right - root_left) * scale_x)
    scaled_bottom = round((bottom - root_top) * scale_y)

    scaled_left = max(0, min(image_width - 1, scaled_left))
    scaled_top = max(0, min(image_height - 1, scaled_top))
    scaled_right = max(0, min(image_width - 1, scaled_right))
    scaled_bottom = max(0, min(image_height - 1, scaled_bottom))

    return scaled_left, scaled_top, scaled_right, scaled_bottom


def expand_bounds(bounds, image_size, padding):
    if padding <= 0:
        return bounds

    left, top, right, bottom = bounds
    image_width, image_height = image_size

    left = max(0, left - padding)
    top = max(0, top - padding)
    right = min(image_width - 1, right + padding)
    bottom = min(image_height - 1, bottom + padding)

    return left, top, right, bottom


def load_label_font():
    for font_name in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(font_name, DEFAULT_LABEL_FONT_SIZE)
        except OSError:
            continue
    return ImageFont.load_default()


def draw_suspicion_index(draw, image_size, bounds, index, font):
    text = str(index)
    _, _, right, bottom = bounds
    text_bbox = draw.textbbox((0, 0), text, font=font, stroke_width=2)
    text_width = text_bbox[2] - text_bbox[0]
    text_height = text_bbox[3] - text_bbox[1]

    # Keep the label centered under the box's bottom-right corner.
    x = round(right - (text_width / 2))
    y = bottom + DEFAULT_LABEL_GAP

    x = min(max(0, x), max(0, image_size[0] - text_width - 1))
    y = min(max(0, y), max(0, image_size[1] - text_height - 1))

    draw.text(
        (x, y),
        text,
        fill=BOX_COLOR,
        font=font,
        stroke_width=2,
        stroke_fill=(255, 255, 255),
    )


def default_image_output_path(image_path):
    stem = image_path.stem
    if stem.endswith(".issues-box"):
        stem = stem[: -len(".issues-box")]
    return DEFAULT_IMAGE_OUTPUT_DIR / f"{stem}.suspicion-box{image_path.suffix}"


def default_report_output_dir(rules_path):
    stem = rules_path.stem
    if stem.endswith(".rules"):
        stem = stem[: -len(".rules")]
    return DEFAULT_REPORT_OUTPUT_DIR / f"{stem}.final-detection-report"


def resolve_report_output_dir(report_out_arg, rules_path):
    if not report_out_arg:
        return default_report_output_dir(rules_path)

    output_path = Path(report_out_arg).resolve()
    if output_path.suffix.lower() in {".json", ".jsonl", ".csv", ".html"}:
        return output_path.with_suffix("")
    return output_path


def report_json_path(output_dir):
    return output_dir / DEFAULT_REPORT_JSON_NAME


def report_jsonl_path(output_dir):
    return output_dir / DEFAULT_REPORT_JSONL_NAME


def report_csv_path(output_dir):
    return output_dir / DEFAULT_REPORT_CSV_NAME


def report_html_path(output_dir):
    return output_dir / DEFAULT_REPORT_HTML_NAME


def load_reference_tree(rules_payload):
    input_tree = normalize_string(rules_payload.get("inputTree"))
    if not input_tree:
        raise ValueError('rule-detection JSON must contain a non-empty "inputTree" field.')

    tree_path = Path(input_tree).resolve()
    ensure_file(tree_path, "Focused tree JSON referenced by inputTree")
    return tree_path, load_json(tree_path)


def get_children(node):
    if not isinstance(node, dict):
        return []
    children = node.get("children")
    return children if isinstance(children, list) else []


def build_tree_lookup(root):
    by_accessibility_id = {}
    by_hierarchy = {}
    by_descriptor = {}

    def visit(node, ancestors):
        if not isinstance(node, dict):
            return

        attributes = get_attributes(node)
        record = {
            "node": node,
            "ancestors": tuple(ancestors),
        }
        accessibility_id = normalize_string(attributes.get("accessibilityId"))
        hierarchy = normalize_string(attributes.get("hierarchy"))
        descriptor = (
            normalize_string(attributes.get("type")),
            normalize_string(attributes.get("bounds")),
            normalize_string(attributes.get("origBounds")),
        )

        if accessibility_id and accessibility_id not in by_accessibility_id:
            by_accessibility_id[accessibility_id] = record
        if hierarchy and hierarchy not in by_hierarchy:
            by_hierarchy[hierarchy] = record
        if any(descriptor):
            by_descriptor.setdefault(descriptor, []).append(record)

        next_ancestors = [*ancestors, node]
        for child in get_children(node):
            visit(child, next_ancestors)

    visit(root, [])
    return {
        "byAccessibilityId": by_accessibility_id,
        "byHierarchy": by_hierarchy,
        "byDescriptor": by_descriptor,
    }


def find_tree_record(entry, tree_lookup):
    accessibility_id = (
        normalize_string(entry.get("accessibilityId")) or
        normalize_string(entry.get("nodeId"))
    )
    if accessibility_id:
        matched = tree_lookup["byAccessibilityId"].get(accessibility_id)
        if matched is not None:
            return matched

    hierarchy = normalize_string(entry.get("hierarchy"))
    if hierarchy:
        matched = tree_lookup["byHierarchy"].get(hierarchy)
        if matched is not None:
            return matched

    descriptor = (
        normalize_string(entry.get("type")),
        normalize_string(entry.get("bounds")),
        normalize_string(entry.get("origBounds")),
    )
    descriptor_matches = tree_lookup["byDescriptor"].get(descriptor, [])
    if len(descriptor_matches) == 1:
        return descriptor_matches[0]
    return None


def source_candidate(source_key, direct_strategy, direct_resolution):
    source_key = normalize_string(source_key)
    if not source_key:
        return None

    owner_match = AUTO_KEY_SUFFIX_PATTERN.search(source_key)
    if owner_match and owner_match.group(1) != source_key:
        return {
            "sourceKey": source_key,
            "queryKey": owner_match.group(1),
            "strategy": "owner_key",
            "resolution": "related",
        }

    return {
        "sourceKey": source_key,
        "queryKey": source_key,
        "strategy": direct_strategy,
        "resolution": direct_resolution,
    }


def build_code_address_plan(entry, tree_lookup):
    candidates = []
    seen_query_keys = set()

    def add_candidate(candidate):
        if candidate is None:
            return
        query_key = normalize_string(candidate.get("queryKey"))
        if not query_key or query_key in seen_query_keys:
            return
        seen_query_keys.add(query_key)
        candidates.append(candidate)

    entry_key = normalize_string(entry.get("key"))
    if entry_key:
        add_candidate(source_candidate(entry_key, "self_key", "exact"))

    tree_record = find_tree_record(entry, tree_lookup)
    if tree_record is not None:
        for ancestor in reversed(tree_record["ancestors"]):
            ancestor_key = normalize_string(get_attributes(ancestor).get("key"))
            if ancestor_key:
                add_candidate(source_candidate(ancestor_key, "ancestor_key", "related"))

    return {
        "candidates": candidates,
        "nodeLocated": tree_record is not None,
    }


def sanitize_file_name(value):
    sanitized = re.sub(r'[<>:"/\\|?*\x00-\x1F]', "_", normalize_string(value))
    return sanitized or "unknown"


def run_key_query_chunk(ets_root, query_keys):
    command = [
        "node",
        str(ADD_ARKUI_KEYS_SCRIPT),
        "--root",
        str(ets_root),
    ]
    for key in query_keys:
        command.extend(["--find-key", key])

    started_ns = time.time_ns()
    result = subprocess.run(
        command,
        cwd=WORKSPACE_ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if result.returncode != 0:
        details = normalize_string(result.stderr)
        raise RuntimeError(
            "add-arkui-keys source lookup failed"
            f" with exit code {result.returncode}: {details}"
        )

    if len(query_keys) == 1:
        output_path = KEY_QUERY_OUTPUT_DIR / f"{sanitize_file_name(query_keys[0])}.json"
        ensure_file(output_path, "Key query JSON")
        return [load_json(output_path)]

    batch_pattern = f"batch_{len(query_keys):02d}_keys_*.json"
    batch_candidates = list(KEY_QUERY_OUTPUT_DIR.glob(batch_pattern))
    if not batch_candidates:
        raise FileNotFoundError(
            f"Batch key query JSON was not created for {len(query_keys)} keys."
        )

    output_path = max(batch_candidates, key=lambda path: path.stat().st_mtime_ns)
    if output_path.stat().st_mtime_ns < started_ns:
        raise RuntimeError(f"Batch key query JSON was not refreshed: {output_path}")

    payload = load_json(output_path)
    results = payload.get("results", [])
    if not isinstance(results, list):
        raise ValueError(f'Batch key query JSON field "results" is invalid: {output_path}')
    return results


def query_source_keys(ets_root, query_keys):
    ordered_keys = []
    seen_keys = set()
    for key in query_keys:
        normalized = normalize_string(key)
        if normalized and normalized not in seen_keys:
            seen_keys.add(normalized)
            ordered_keys.append(normalized)

    payload_by_key = {}
    for start in range(0, len(ordered_keys), KEY_QUERY_CHUNK_SIZE):
        chunk = ordered_keys[start:start + KEY_QUERY_CHUNK_SIZE]
        for payload in run_key_query_chunk(ets_root, chunk):
            if not isinstance(payload, dict):
                continue
            query_key = normalize_string(payload.get("queryKey"))
            if query_key:
                payload_by_key[query_key] = payload
    return payload_by_key


def compact_source_match(match):
    return {
        "filePath": normalize_string(match.get("filePath")),
        "relativePath": normalize_string(match.get("relativePath")),
        "componentName": normalize_string(match.get("componentName")),
        "startLine": match.get("startLine"),
        "startColumn": match.get("startColumn"),
        "endLine": match.get("endLine"),
    }


def unresolved_code_address(message, attempted_keys=None, matches=None):
    return {
        "resolution": "unresolved",
        "strategy": "unresolved",
        "sourceKey": "",
        "queryKey": "",
        "filePath": "",
        "relativePath": "",
        "componentName": "",
        "startLine": None,
        "startColumn": None,
        "endLine": None,
        "matchCount": len(matches or []),
        "message": message,
        "attemptedKeys": attempted_keys or [],
        "matches": matches or [],
    }


def resolve_code_address(plan, payload_by_key):
    candidates = plan.get("candidates", [])
    attempted_keys = []
    ambiguous_matches = []

    for candidate in candidates:
        query_key = normalize_string(candidate.get("queryKey"))
        if not query_key:
            continue
        attempted_keys.append(query_key)
        payload = payload_by_key.get(query_key, {})
        matches = payload.get("matches", [])
        if not isinstance(matches, list):
            matches = []
        compact_matches = [
            compact_source_match(match)
            for match in matches
            if isinstance(match, dict)
        ]

        if len(compact_matches) == 1:
            primary = compact_matches[0]
            return {
                "resolution": candidate["resolution"],
                "strategy": candidate["strategy"],
                "sourceKey": candidate["sourceKey"],
                "queryKey": query_key,
                **primary,
                "matchCount": 1,
                "message": "",
                "attemptedKeys": attempted_keys,
                "matches": compact_matches,
            }

        if len(compact_matches) > 1 and not ambiguous_matches:
            ambiguous_matches = compact_matches

    if ambiguous_matches:
        return unresolved_code_address(
            "Source lookup only produced ambiguous key matches.",
            attempted_keys,
            ambiguous_matches,
        )
    if not candidates:
        message = (
            "The problem node has no key and no keyed ancestor."
            if plan.get("nodeLocated")
            else "The problem node could not be located in the UI tree."
        )
        return unresolved_code_address(message)
    return unresolved_code_address(
        "No source component matched the problem key or its keyed ancestors.",
        attempted_keys,
    )


def attach_code_addresses(issue_entries, suspicion_entries, focused_tree, ets_root):
    all_entries = [*issue_entries, *suspicion_entries]
    tree_lookup = build_tree_lookup(focused_tree)
    plans = [build_code_address_plan(entry, tree_lookup) for entry in all_entries]
    query_keys = [
        candidate["queryKey"]
        for plan in plans
        for candidate in plan["candidates"]
    ]
    payload_by_key = query_source_keys(ets_root, query_keys) if query_keys else {}

    summary = {
        "exact": 0,
        "related": 0,
        "unresolved": 0,
    }
    for entry, plan in zip(all_entries, plans):
        code_address = resolve_code_address(plan, payload_by_key)
        entry["codeAddress"] = code_address
        summary[code_address["resolution"]] += 1
    return summary


def build_rule_issue_entries(rules_payload):
    issues = rules_payload.get("issues", [])
    if not isinstance(issues, list):
        raise ValueError('rule-detection JSON field "issues" must be an array.')

    report_entries = []
    for issue_index, issue in enumerate(issues, start=1):
        if not isinstance(issue, dict):
            continue
        report_entries.append(
            {
                "reportIndex": issue_index,
                "findingId": normalize_string(issue.get("findingId")),
                "nodeId": normalize_string(issue.get("nodeId")),
                "accessibilityId": normalize_string(issue.get("accessibilityId")),
                "key": normalize_string(issue.get("key")),
                "type": normalize_string(issue.get("type")),
                "hierarchy": normalize_string(issue.get("hierarchy")),
                "bounds": normalize_string(issue.get("bounds")),
                "origBounds": normalize_string(issue.get("origBounds")),
                "ruleId": normalize_string(issue.get("ruleId")),
                "problemType": normalize_string(issue.get("problemType")),
                "comment": normalize_string(issue.get("comment")),
            }
        )
    return report_entries


def rule_suspicion_identity(suspicion):
    return (
        normalize_string(suspicion.get("findingId")) or
        normalize_string(suspicion.get("suspicionKey")) or
        normalize_string(suspicion.get("key"))
    )


def build_rule_suspicion_map(rules_payload):
    suspicions = rules_payload.get("suspicions", [])
    if not isinstance(suspicions, list):
        raise ValueError('rule-detection JSON field "suspicions" must be an array.')

    mapped = {}
    for suspicion in suspicions:
        if not isinstance(suspicion, dict):
            continue
        identity = rule_suspicion_identity(suspicion)
        if identity and identity not in mapped:
            mapped[identity] = suspicion
        legacy_key = normalize_string(suspicion.get("key"))
        if legacy_key and legacy_key not in mapped:
            mapped[legacy_key] = suspicion
    return mapped


def collect_flagged_suspicions(mllm_payload, coordinate_name, rule_suspicion_map):
    results = mllm_payload.get("results", [])
    if not isinstance(results, list):
        raise ValueError('mllm-results JSON field "results" must be an array.')

    report_entries = []
    drawable_entries = []

    for result in results:
        if not isinstance(result, dict):
            continue

        decision = normalize_string(result.get("decision"))
        if decision not in SUSPICION_DECISIONS:
            continue

        finding_id = normalize_string(result.get("findingId")) or normalize_string(result.get("suspicionKey"))
        suspicion_key = normalize_string(result.get("suspicionKey")) or finding_id
        bounds_text = normalize_string(result.get(coordinate_name))
        if not bounds_text:
            continue

        rule_suspicion = rule_suspicion_map.get(finding_id) or rule_suspicion_map.get(suspicion_key, {})
        source_key = normalize_string(result.get("key")) or normalize_string(rule_suspicion.get("key"))
        node_id = normalize_string(result.get("nodeId")) or normalize_string(rule_suspicion.get("nodeId"))
        accessibility_id = normalize_string(result.get("accessibilityId")) or normalize_string(rule_suspicion.get("accessibilityId"))
        hierarchy = normalize_string(result.get("hierarchy")) or normalize_string(rule_suspicion.get("hierarchy"))
        report_index = len(report_entries) + 1

        report_entry = {
            "reportIndex": report_index,
            "findingId": finding_id,
            "suspicionKey": suspicion_key,
            "nodeId": node_id,
            "accessibilityId": accessibility_id,
            "key": source_key,
            "type": normalize_string(result.get("type")),
            "hierarchy": hierarchy,
            "bounds": normalize_string(result.get("bounds")),
            "origBounds": normalize_string(result.get("origBounds")),
            "ruleId": normalize_string(result.get("ruleId")),
            "problemType": normalize_string(result.get("problemType")),
            "ruleComment": normalize_string(rule_suspicion.get("comment")),
            "decision": decision,
            "errorType": normalize_string(result.get("errorType")),
            "severity": normalize_string(result.get("severity")),
            "confidence": result.get("confidence"),
            "evidence": result.get("evidence", []),
            "expectedFocus": normalize_string(result.get("expectedFocus")),
            "repairAction": normalize_string(result.get("repairAction")),
            "repairTargetKey": normalize_string(result.get("repairTargetKey")),
            "repairSuggestion": normalize_string(result.get("repairSuggestion")),
            "runnerStatus": normalize_string(result.get("runnerStatus")),
            "imagePath": normalize_string(result.get("imagePath")),
            "runnerError": normalize_string(result.get("runnerError")),
        }
        report_entries.append(report_entry)
        drawable_entries.append(
            {
                "reportIndex": report_index,
                "findingId": finding_id,
                "suspicionKey": suspicion_key,
                "bounds": parse_bounds(bounds_text),
                "decision": decision,
            }
        )

    return report_entries, drawable_entries


def draw_suspicion_boxes(image_path, output_path, reference_bounds, drawable_entries, args):
    source_image = Image.open(image_path).convert("RGB")
    canvas = Image.new(
        "RGB",
        (source_image.size[0], source_image.size[1] + DEFAULT_BOTTOM_MARGIN),
        (255, 255, 255),
    )
    canvas.paste(source_image, (0, 0))
    draw = ImageDraw.Draw(canvas)
    font = load_label_font()

    for entry in drawable_entries:
        scaled_bounds = scale_bounds(entry["bounds"], reference_bounds, source_image.size)
        expanded_bounds = expand_bounds(scaled_bounds, source_image.size, args.padding)
        draw.rectangle(expanded_bounds, outline=BOX_COLOR, width=args.width)
        draw_suspicion_index(draw, canvas.size, expanded_bounds, entry["reportIndex"], font)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(output_path)

    return canvas.size


def build_final_report(
    rules_path,
    mllm_path,
    image_path,
    output_image_path,
    rules_payload,
    mllm_payload,
    issue_entries,
    suspicion_entries,
    ets_root=None,
    code_address_summary=None,
):
    report = {
        "reportId": output_image_path.stem,
        "generatedAt": datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "input": {
            "rules": str(rules_path),
            "mllm": str(mllm_path),
            "issuesImage": str(image_path),
        },
        "output": {
            "suspicionBoxImage": str(output_image_path),
            "reportDir": "",
            "reportJson": "",
            "reportJsonl": "",
            "reportCsv": "",
            "reportHtml": "",
        },
        "summary": {
            "issueCount": len(issue_entries),
            "flaggedSuspicionCount": len(suspicion_entries),
            "mllmReviewedCount": mllm_payload.get("summary", {}).get("reviewedCount"),
            "mllmTrueErrorCount": mllm_payload.get("summary", {}).get("trueErrorCount"),
            "mllmFalsePositiveCount": mllm_payload.get("summary", {}).get("falsePositiveCount"),
            "mllmUncertainCount": mllm_payload.get("summary", {}).get("uncertainCount"),
            "ruleSuspicionCount": rules_payload.get("summary", {}).get("suspicionCount"),
        },
        "issues": issue_entries,
        "suspicions": suspicion_entries,
    }
    if ets_root is not None:
        report["input"]["etsRoot"] = str(ets_root)
    if code_address_summary is not None:
        report["summary"]["codeAddressExactCount"] = code_address_summary["exact"]
        report["summary"]["codeAddressRelatedCount"] = code_address_summary["related"]
        report["summary"]["codeAddressUnresolvedCount"] = code_address_summary["unresolved"]
    return report


def write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, indent=2)
        file.write("\n")


def write_jsonl(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as file:
        for row in rows:
            file.write(json.dumps(row, ensure_ascii=False))
            file.write("\n")


def flatten_csv_row(row):
    flattened = dict(row)
    flattened["evidence"] = " | ".join(row.get("evidence", []))
    code_address = flattened.pop("codeAddress", None)
    if isinstance(code_address, dict):
        flattened["codeResolution"] = normalize_string(code_address.get("resolution"))
        flattened["codeStrategy"] = normalize_string(code_address.get("strategy"))
        flattened["codeSourceKey"] = normalize_string(code_address.get("sourceKey"))
        flattened["codeQueryKey"] = normalize_string(code_address.get("queryKey"))
        flattened["filePath"] = normalize_string(code_address.get("filePath"))
        flattened["startLine"] = code_address.get("startLine")
        flattened["startColumn"] = code_address.get("startColumn")
        flattened["endLine"] = code_address.get("endLine")
        flattened["codeAddressMessage"] = normalize_string(code_address.get("message"))
    return flattened


def write_csv(path, rows):
    fieldnames = [
        "index",
        "section",
        "reportIndex",
        "findingId",
        "nodeId",
        "accessibilityId",
        "key",
        "ruleId",
        "problemType",
        "type",
        "hierarchy",
        "bounds",
        "origBounds",
        "comment",
        "decision",
        "errorType",
        "severity",
        "confidence",
        "evidence",
        "expectedFocus",
        "repairAction",
        "repairTargetKey",
        "repairSuggestion",
        "runnerStatus",
        "imagePath",
        "runnerError",
    ]
    if any(isinstance(row.get("codeAddress"), dict) for row in rows):
        fieldnames.extend(
            [
                "codeResolution",
                "codeStrategy",
                "codeSourceKey",
                "codeQueryKey",
                "filePath",
                "startLine",
                "startColumn",
                "endLine",
                "codeAddressMessage",
            ]
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(flatten_csv_row(row))


def relative_asset_path(target_path, html_dir):
    if not target_path:
        return ""
    target = Path(target_path)
    if not target.is_absolute():
        target = (WORKSPACE_ROOT / target).resolve()
    else:
        target = target.resolve()
    return Path(os.path.relpath(target, html_dir.resolve())).as_posix()


def resolved_package_image_path(mllm_payload, image_path):
    image_path_text = normalize_string(image_path)
    if not image_path_text:
        return ""
    image = Path(image_path_text)
    if image.is_absolute():
        return str(image.resolve())

    package_dir = normalize_string(mllm_payload.get("input", {}).get("packageDir"))
    if package_dir:
        return str((Path(package_dir).resolve() / image).resolve())
    return str((WORKSPACE_ROOT / image).resolve())


def html_script_json(payload):
    return json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")


def build_html_payload(final_report, report_rows, mllm_payload, html_dir):
    html_dir = html_dir.resolve()
    html_report = json.loads(json.dumps(final_report, ensure_ascii=False))
    html_report["output"]["suspicionBoxImageRel"] = relative_asset_path(
        final_report.get("output", {}).get("suspicionBoxImage"),
        html_dir,
    )
    html_report["input"]["issuesImageRel"] = relative_asset_path(
        final_report.get("input", {}).get("issuesImage"),
        html_dir,
    )

    package_dir = normalize_string(mllm_payload.get("input", {}).get("packageDir"))
    if package_dir:
        html_report["input"]["packageDir"] = str(Path(package_dir).resolve())

    for suspicion in html_report.get("suspicions", []):
        resolved_image = resolved_package_image_path(mllm_payload, suspicion.get("imagePath"))
        suspicion["reviewImageRel"] = relative_asset_path(resolved_image, html_dir) if resolved_image else ""

    return {
        "report": html_report,
        "rows": report_rows,
    }


def build_review_html(final_report, report_rows, mllm_payload, html_dir):
    payload_json = html_script_json(build_html_payload(final_report, report_rows, mllm_payload, html_dir))
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Final Detection Report</title>
  <style>
    :root {{
      color-scheme: light;
      --bg: #f6f7f9;
      --panel: #ffffff;
      --panel-soft: #f0f3f6;
      --text: #18202a;
      --muted: #627084;
      --border: #d7dde5;
      --accent: #0b6fba;
      --accent-soft: #e7f2fb;
      --danger: #b42318;
      --warn: #b54708;
      --ok: #067647;
      --shadow: 0 8px 24px rgba(27, 39, 51, 0.08);
      --left-pane-width: 420px;
    }}
    * {{ box-sizing: border-box; }}
    html, body {{
      width: 100%;
      height: 100%;
    }}
    body {{
      margin: 0;
      overflow: hidden;
      background: var(--bg);
      color: var(--text);
      font-family: "Segoe UI", "Microsoft YaHei", Arial, sans-serif;
      font-size: 14px;
      line-height: 1.5;
    }}
    .app-shell {{
      display: grid;
      grid-template-columns: var(--left-pane-width) 14px minmax(0, 1fr);
      width: 100%;
      height: 100vh;
      min-height: 0;
      padding: 10px;
    }}
    .overview-column,
    .report-column {{
      min-width: 0;
      min-height: 0;
    }}
    .overview-column {{
      display: flex;
      flex-direction: column;
      gap: 10px;
    }}
    .brand {{
      flex: none;
      padding: 2px 6px 0;
    }}
    h1 {{
      margin: 0;
      font-size: 18px;
      font-weight: 650;
      letter-spacing: 0;
    }}
    .subtitle {{
      color: var(--muted);
      font-size: 12px;
      margin-top: 2px;
      word-break: break-all;
    }}
    .overview-search {{
      flex: none;
    }}
    .report-column {{
      display: flex;
      flex-direction: column;
    }}
    input {{
      width: 100%;
      border: 1px solid var(--border);
      background: #fff;
      color: var(--text);
      border-radius: 6px;
      padding: 8px 10px;
      font: inherit;
    }}
    .panel {{
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 8px;
      box-shadow: var(--shadow);
      min-width: 0;
    }}
    .overview-panel {{
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }}
    .splitter {{
      height: 100%;
      min-height: 0;
      cursor: col-resize;
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: center;
      outline: none;
    }}
    .splitter::before {{
      content: "";
      width: 4px;
      height: 72px;
      border-radius: 999px;
      background: #c4ceda;
      transition: width 0.15s ease, background 0.15s ease;
    }}
    .splitter:hover::before,
    .splitter:focus-visible::before,
    .splitter.dragging::before {{
      width: 6px;
      background: var(--accent);
    }}
    body.resizing {{
      cursor: col-resize;
      user-select: none;
    }}
    .panel-head {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid var(--border);
      padding: 11px 13px;
      background: #fbfcfe;
    }}
    .panel-head strong {{
      font-size: 14px;
      font-weight: 650;
    }}
    .panel-head span {{
      color: var(--muted);
      font-size: 12px;
    }}
    .overview-wrap {{
      flex: 1;
      min-height: 0;
      overflow: hidden;
      padding: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      background:
        linear-gradient(45deg, #f8fafc 25%, transparent 25%),
        linear-gradient(-45deg, #f8fafc 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #f8fafc 75%),
        linear-gradient(-45deg, transparent 75%, #f8fafc 75%);
      background-size: 20px 20px;
      background-position: 0 0, 0 10px, 10px -10px, -10px 0;
    }}
    .overview-wrap a {{
      display: flex;
      width: 100%;
      height: 100%;
      align-items: center;
      justify-content: center;
    }}
    .overview-wrap img {{
      display: block;
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      box-shadow: 0 1px 8px rgba(16, 24, 40, 0.12);
    }}
    .problems-panel {{
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }}
    .findings {{
      flex: 1;
      min-height: 0;
      overflow: auto;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px;
    }}
    .finding-item {{
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: #fff;
      transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }}
    .finding-item:hover {{
      border-color: #afc7da;
    }}
    .finding-item.expanded {{
      border-color: #78b7e3;
      box-shadow: 0 4px 14px rgba(11, 111, 186, 0.1);
    }}
    .finding-summary {{
      width: 100%;
      border: 0;
      background: transparent;
      color: inherit;
      text-align: left;
      cursor: pointer;
      display: grid;
      grid-template-columns: 50px minmax(0, 1fr) auto 20px;
      gap: 10px;
      align-items: center;
      padding: 12px;
      font: inherit;
    }}
    .finding-summary:hover {{
      background: #f8fafc;
    }}
    .finding-item.expanded .finding-summary {{
      background: var(--accent-soft);
      border-bottom: 1px solid #b8d8ee;
    }}
    .finding-number {{
      color: var(--accent);
      font-size: 12px;
      font-weight: 650;
      font-variant-numeric: tabular-nums;
    }}
    .finding-main {{
      min-width: 0;
    }}
    .finding-title {{
      display: block;
      font-weight: 650;
      word-break: break-word;
    }}
    .finding-sub {{
      display: block;
      color: var(--muted);
      font-size: 12px;
      margin-top: 3px;
      word-break: break-all;
    }}
    .chevron {{
      color: var(--muted);
      font-size: 17px;
      line-height: 1;
      text-align: center;
      transition: transform 0.16s ease;
    }}
    .finding-item.expanded .chevron {{
      transform: rotate(180deg);
    }}
    .finding-detail {{
      display: none;
      padding: 14px;
      background: #fcfdff;
      container-type: inline-size;
    }}
    .finding-item.expanded .finding-detail {{
      display: block;
    }}
    .detail-layout {{
      display: grid;
      align-items: start;
    }}
    .detail-layout.has-review {{
      --detail-image-width: 31%;
      grid-template-columns: var(--detail-image-width) 14px minmax(0, 1fr);
    }}
    .detail-info {{
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
      container-type: inline-size;
    }}
    .detail-layout.has-review .detail-info {{
      padding-left: 10px;
    }}
    .detail-splitter {{
      align-self: stretch;
      min-height: 300px;
      cursor: col-resize;
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: center;
      outline: none;
    }}
    .detail-splitter::before {{
      content: "";
      width: 3px;
      height: 64px;
      border-radius: 999px;
      background: #c4ceda;
      transition: width 0.15s ease, background 0.15s ease;
    }}
    .detail-splitter:hover::before,
    .detail-splitter:focus-visible::before,
    .detail-splitter.dragging::before {{
      width: 5px;
      background: var(--accent);
    }}
    .detail-meta {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 8px;
    }}
    .meta {{
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 9px;
      min-width: 0;
      background: #fff;
    }}
    .meta span {{
      display: block;
      color: var(--muted);
      font-size: 11px;
    }}
    .meta strong {{
      display: block;
      margin-top: 2px;
      word-break: break-all;
      font-weight: 560;
    }}
    .detail-content {{
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }}
    .detail-content .full {{
      grid-column: 1 / -1;
    }}
    .review-figure {{
      margin: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      background: #f8fafc;
    }}
    .review-figure figcaption {{
      border-bottom: 1px solid var(--border);
      padding: 8px 10px;
      color: var(--muted);
      font-size: 12px;
      background: #fff;
    }}
    .review-image {{
      height: clamp(360px, 56vh, 620px);
      overflow: auto;
      padding: 8px;
      background:
        linear-gradient(45deg, #f3f6f9 25%, transparent 25%),
        linear-gradient(-45deg, #f3f6f9 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #f3f6f9 75%),
        linear-gradient(-45deg, transparent 75%, #f3f6f9 75%);
      background-size: 18px 18px;
      background-position: 0 0, 0 9px, 9px -9px, -9px 0;
    }}
    .review-image a {{
      display: block;
      width: 100%;
    }}
    .review-image img {{
      display: block;
      width: 100%;
      height: auto;
      border-radius: 4px;
      box-shadow: 0 1px 8px rgba(16, 24, 40, 0.12);
    }}
    .section-block {{
      min-width: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 11px;
      background: #fff;
    }}
    .section-block h3 {{
      margin: 0 0 8px;
      font-size: 13px;
    }}
    .section-block p, .section-block li {{
      margin: 0 0 7px;
      color: #344054;
      word-break: break-word;
    }}
    .section-block p:last-child, .section-block li:last-child {{
      margin-bottom: 0;
    }}
    .section-block ul {{
      margin: 0;
      padding-left: 18px;
    }}
    .empty-state {{
      color: var(--muted);
      padding: 44px 16px;
      text-align: center;
    }}
    .badges {{
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }}
    .badge {{
      border: 1px solid var(--border);
      background: #fff;
      color: var(--muted);
      border-radius: 999px;
      padding: 2px 7px;
      font-size: 11px;
      white-space: nowrap;
    }}
    .badge.issue {{ color: var(--danger); border-color: #f3b8b0; background: #fff4f2; }}
    .badge.true_error {{ color: var(--danger); border-color: #f3b8b0; background: #fff4f2; }}
    .badge.uncertain {{ color: var(--warn); border-color: #ffd6a8; background: #fff8ed; }}
    .badge.false_positive {{ color: var(--ok); border-color: #a6e3c4; background: #effaf4; }}
    .empty-image {{
      color: var(--muted);
      padding: 28px 10px;
      text-align: center;
    }}
    code {{
      background: #f2f4f7;
      border: 1px solid #e4e7ec;
      border-radius: 4px;
      padding: 1px 4px;
      word-break: break-all;
    }}
    @container (max-width: 680px) {{
      .detail-layout.has-review {{
        grid-template-columns: 1fr;
      }}
      .detail-splitter {{
        display: none;
      }}
      .detail-layout.has-review .detail-info {{
        padding-left: 0;
        padding-top: 10px;
      }}
      .review-image {{
        height: clamp(300px, 52vh, 520px);
      }}
    }}
    @container (max-width: 560px) {{
      .detail-content {{
        grid-template-columns: 1fr;
      }}
    }}
    @media (max-width: 1180px) {{
      body {{ overflow: auto; }}
      .app-shell {{
        grid-template-columns: 1fr;
        height: auto;
        min-height: 100vh;
      }}
      .splitter {{ display: none; }}
      .overview-column {{
        height: 100vh;
        min-height: 720px;
      }}
      .report-column {{
        min-height: 100vh;
      }}
    }}
    @media (max-width: 680px) {{
      .app-shell {{ padding: 8px; }}
      .finding-summary {{
        grid-template-columns: 42px minmax(0, 1fr) 18px;
      }}
      .finding-summary .badges {{
        grid-column: 2 / -1;
        grid-row: 2;
        justify-content: flex-start;
      }}
      .chevron {{
        grid-column: 3;
        grid-row: 1;
      }}
      .detail-meta, .detail-content {{ grid-template-columns: 1fr; }}
      .detail-content .full {{ grid-column: auto; }}
    }}
  </style>
</head>
<body>
  <main class="app-shell">
    <aside class="overview-column">
      <div class="brand">
        <h1>Final Detection Report</h1>
        <div class="subtitle" id="report-id"></div>
      </div>
      <div class="overview-search">
        <input id="search" type="search" placeholder="搜索 findingId / key / rule / comment">
      </div>
      <section class="panel overview-panel">
        <div class="panel-head">
          <strong>检测总览</strong>
          <span>点击图片可查看原图</span>
        </div>
        <div class="overview-wrap" id="overview-image"></div>
      </section>
    </aside>
    <div
      class="splitter"
      id="splitter"
      role="separator"
      aria-label="调整总览图和问题列表宽度"
      aria-orientation="vertical"
      aria-valuemin="20"
      aria-valuemax="75"
      aria-valuenow="22"
      tabindex="0"
    ></div>
    <section class="report-column">
      <section class="panel problems-panel">
        <div class="panel-head">
          <strong>检测问题</strong>
          <span id="count-label"></span>
        </div>
        <div class="findings" id="findings"></div>
      </section>
    </section>
  </main>
  <script id="report-data" type="application/json">{payload_json}</script>
  <script>
    const DATA = JSON.parse(document.getElementById('report-data').textContent);
    const report = DATA.report;
    const rows = DATA.rows;
    const state = {{ filtered: rows.slice(), expandedId: null, detailSplitRatio: 0.31 }};

    const byId = (id) => document.getElementById(id);
    const text = (value) => value === undefined || value === null || value === '' ? '—' : String(value);
    const escapeHtml = (value) => text(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');

    function initReport() {{
      byId('report-id').textContent = report.reportId || report.generatedAt || '';
    }}

    function rowMatches(row) {{
      const query = byId('search').value.trim().toLowerCase();
      if (!query) return true;
      const haystack = [
        row.findingId,
        row.key,
        row.nodeId,
        row.accessibilityId,
        row.ruleId,
        row.problemType,
        row.type,
        row.hierarchy,
        row.comment,
        row.decision,
        row.errorType,
        row.repairSuggestion,
        row.codeAddress?.resolution,
        row.codeAddress?.strategy,
        row.codeAddress?.sourceKey,
        row.codeAddress?.queryKey,
        row.codeAddress?.filePath,
      ].map(text).join(' ').toLowerCase();
      return haystack.includes(query);
    }}

    function applyFilters() {{
      state.filtered = rows.filter(rowMatches);
      if (!state.filtered.some((row) => row.index === state.expandedId)) {{
        state.expandedId = null;
      }}
      renderFindings();
    }}

    function badge(value, extra = '') {{
      if (!value) return '';
      return `<span class="badge ${{escapeHtml(extra || value)}}">${{escapeHtml(value)}}</span>`;
    }}

    function meta(label, value, extra = '') {{
      const className = extra ? ` ${{escapeHtml(extra)}}` : '';
      return `<div class="meta${{className}}"><span>${{escapeHtml(label)}}</span><strong>${{escapeHtml(value)}}</strong></div>`;
    }}

    function imageMarkup(src, alt, className = '') {{
      if (!src) {{
        return '<div class="empty-image">无可用图片</div>';
      }}
      const classAttribute = className ? ` class="${{escapeHtml(className)}}"` : '';
      return `<a href="${{escapeHtml(src)}}" target="_blank" rel="noreferrer"><img${{classAttribute}} src="${{escapeHtml(src)}}" alt="${{escapeHtml(alt)}}"></a>`;
    }}

    function listMarkup(items) {{
      if (!Array.isArray(items) || items.length === 0) return '<p>—</p>';
      return `<ul>${{items.map((item) => `<li>${{escapeHtml(item)}}</li>`).join('')}}</ul>`;
    }}

    function reviewImageFor(row) {{
      if (row.section !== 'suspicion') return '';
      return (report.suspicions || []).find((item) => item.findingId === row.findingId)?.reviewImageRel || '';
    }}

    function codeAddressMarkup(address) {{
      if (!address) return '';
      const matches = Array.isArray(address.matches) ? address.matches : [];
      const alternateMatches = matches.length > 1
        ? `<ul>${{matches.map((match) =>
            `<li><code>${{escapeHtml(match.filePath)}}</code> · ${{escapeHtml(match.startLine)}}:${{escapeHtml(match.startColumn)}}-${{escapeHtml(match.endLine)}}</li>`
          ).join('')}}</ul>`
        : '';
      return `<section class="section-block full">
        <h3>Code address</h3>
        <p><strong>${{escapeHtml(address.resolution)}}</strong> · ${{escapeHtml(address.strategy)}}</p>
        <p>filePath: <code>${{escapeHtml(address.filePath)}}</code></p>
        <p>startLine: <code>${{escapeHtml(address.startLine)}}</code>　startColumn: <code>${{escapeHtml(address.startColumn)}}</code>　endLine: <code>${{escapeHtml(address.endLine)}}</code></p>
        <p>sourceKey: <code>${{escapeHtml(address.sourceKey)}}</code></p>
        ${{address.message ? `<p>${{escapeHtml(address.message)}}</p>` : ''}}
        ${{alternateMatches}}
      </section>`;
    }}

    function detailMarkup(row) {{
      const reviewImage = reviewImageFor(row);
      const reviewFigure = reviewImage
        ? `<figure class="review-figure">
            <figcaption>局部复核图</figcaption>
            <div class="review-image">${{imageMarkup(reviewImage, `${{row.findingId}} 局部复核图`)}}</div>
          </figure>`
        : '';
      const detailSplitter = reviewImage
        ? `<div
            class="detail-splitter"
            role="separator"
            aria-label="调整局部复核图和问题内容宽度"
            aria-orientation="vertical"
            aria-valuemin="25"
            aria-valuemax="70"
            aria-valuenow="31"
            tabindex="0"
          ></div>`
        : '';
      return `<div class="detail-layout ${{reviewImage ? 'has-review' : 'no-review'}}">
        ${{reviewFigure}}
        ${{detailSplitter}}
        <div class="detail-info">
          <div class="detail-meta">
            ${{meta('accessibilityId', row.accessibilityId)}}
            ${{meta('type', row.type)}}
            ${{meta('key', row.key)}}
            ${{meta('hierarchy', row.hierarchy)}}
            ${{meta('confidence', row.confidence)}}
            ${{row.codeAddress ? meta('code address', row.codeAddress.resolution) : ''}}
          </div>
          <div class="detail-content">
            <section class="section-block">
              <h3>规则说明</h3>
              <p>${{escapeHtml(row.comment)}}</p>
            </section>
            ${{row.repairSuggestion || row.repairAction || row.repairTargetKey
              ? `<section class="section-block">
                  <h3>修复建议</h3>
                  <p>${{escapeHtml(row.repairSuggestion)}}</p>
                  <p>repairAction: <code>${{escapeHtml(row.repairAction)}}</code></p>
                  <p>repairTargetKey: <code>${{escapeHtml(row.repairTargetKey)}}</code></p>
                </section>`
              : ''}}
            ${{row.runnerError
              ? `<section class="section-block full"><h3>执行错误</h3><p>${{escapeHtml(row.runnerError)}}</p></section>`
              : ''}}
            ${{codeAddressMarkup(row.codeAddress)}}
          </div>
        </div>
      </div>`;
    }}

    function renderFindings() {{
      byId('count-label').textContent = `${{state.filtered.length}} / ${{rows.length}}`;
      if (state.filtered.length === 0) {{
        byId('findings').innerHTML = '<div class="empty-state">没有匹配的检测问题</div>';
        return;
      }}
      byId('findings').innerHTML = state.filtered.map((row) => {{
        const expanded = row.index === state.expandedId;
        const title = `${{text(row.ruleId)}} · ${{text(row.problemType)}}`;
        const identity = row.findingId || row.key || row.nodeId || row.accessibilityId;
        return `<article class="finding-item${{expanded ? ' expanded' : ''}}">
          <button class="finding-summary" data-id="${{escapeHtml(row.index)}}" aria-expanded="${{expanded}}">
            <span class="finding-number">#${{escapeHtml(row.index)}}</span>
            <span class="finding-main">
              <span class="finding-title">${{escapeHtml(title)}}</span>
              <span class="finding-sub">${{escapeHtml(identity)}} · ${{escapeHtml(row.type)}}</span>
            </span>
            <span class="badges">
              ${{badge(row.section, row.section)}}
              ${{badge(row.decision, row.decision)}}
              ${{badge(row.severity)}}
              ${{badge(row.codeAddress?.resolution)}}
            </span>
            <span class="chevron" aria-hidden="true">⌄</span>
          </button>
          <div class="finding-detail">${{expanded ? detailMarkup(row) : ''}}</div>
        </article>`;
      }}).join('');
      byId('findings').querySelectorAll('.finding-summary').forEach((button) => {{
        button.addEventListener('click', () => {{
          const rowId = Number(button.dataset.id);
          state.expandedId = state.expandedId === rowId ? null : rowId;
          renderFindings();
        }});
      }});
      setupDetailSplitter();
    }}

    function setupSplitter() {{
      const main = document.querySelector('.app-shell');
      const splitter = byId('splitter');
      if (!main || !splitter) return;

      function setLeftWidth(clientX) {{
        const rect = main.getBoundingClientRect();
        const style = getComputedStyle(main);
        const contentLeft = rect.left + parseFloat(style.paddingLeft);
        const horizontalPadding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const splitterWidth = splitter.getBoundingClientRect().width;
        const minLeft = 320;
        const minRight = 560;
        const available = rect.width - horizontalPadding - splitterWidth;
        const maxLeft = Math.max(minLeft, available - minRight);
        const nextWidth = Math.min(maxLeft, Math.max(minLeft, clientX - contentLeft));
        document.documentElement.style.setProperty('--left-pane-width', `${{nextWidth}}px`);
        splitter.setAttribute('aria-valuenow', String(Math.round((nextWidth / available) * 100)));
      }}

      splitter.addEventListener('pointerdown', (event) => {{
        if (window.matchMedia('(max-width: 1180px)').matches) return;
        splitter.classList.add('dragging');
        document.body.classList.add('resizing');
        splitter.setPointerCapture(event.pointerId);
        setLeftWidth(event.clientX);
      }});
      splitter.addEventListener('pointermove', (event) => {{
        if (!splitter.hasPointerCapture(event.pointerId)) return;
        setLeftWidth(event.clientX);
      }});
      function finishDrag(event) {{
        if (splitter.hasPointerCapture(event.pointerId)) {{
          splitter.releasePointerCapture(event.pointerId);
        }}
        splitter.classList.remove('dragging');
        document.body.classList.remove('resizing');
      }}
      splitter.addEventListener('pointerup', finishDrag);
      splitter.addEventListener('pointercancel', finishDrag);
      splitter.addEventListener('keydown', (event) => {{
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const rect = main.getBoundingClientRect();
        const paddingLeft = parseFloat(getComputedStyle(main).paddingLeft);
        const currentWidth = document.querySelector('.overview-column').getBoundingClientRect().width;
        setLeftWidth(rect.left + paddingLeft + currentWidth + (event.key === 'ArrowLeft' ? -24 : 24));
      }});

      window.addEventListener('resize', () => {{
        if (window.matchMedia('(max-width: 1180px)').matches) return;
        const rect = main.getBoundingClientRect();
        const paddingLeft = parseFloat(getComputedStyle(main).paddingLeft);
        const currentWidth = document.querySelector('.overview-column').getBoundingClientRect().width;
        setLeftWidth(rect.left + paddingLeft + currentWidth);
      }});
    }}

    function setupDetailSplitter() {{
      const layout = document.querySelector('.finding-item.expanded .detail-layout.has-review');
      const splitter = layout?.querySelector('.detail-splitter');
      const reviewFigure = layout?.querySelector('.review-figure');
      if (!layout || !splitter || !reviewFigure) return;

      function applyRatio(ratio) {{
        const rect = layout.getBoundingClientRect();
        const splitterWidth = splitter.getBoundingClientRect().width;
        if (rect.width <= 680 || splitterWidth === 0) return;
        const minImage = 240;
        const minInfo = 320;
        const maxImage = Math.max(minImage, rect.width - splitterWidth - minInfo);
        const requestedWidth = rect.width * ratio;
        const nextWidth = Math.min(maxImage, Math.max(minImage, requestedWidth));
        state.detailSplitRatio = nextWidth / rect.width;
        layout.style.setProperty('--detail-image-width', `${{state.detailSplitRatio * 100}}%`);
        splitter.setAttribute('aria-valuenow', String(Math.round(state.detailSplitRatio * 100)));
      }}

      function setImageWidth(clientX) {{
        const rect = layout.getBoundingClientRect();
        applyRatio((clientX - rect.left) / rect.width);
      }}

      applyRatio(state.detailSplitRatio);
      splitter.addEventListener('pointerdown', (event) => {{
        if (layout.getBoundingClientRect().width <= 680) return;
        splitter.classList.add('dragging');
        document.body.classList.add('resizing');
        splitter.setPointerCapture(event.pointerId);
        setImageWidth(event.clientX);
      }});
      splitter.addEventListener('pointermove', (event) => {{
        if (!splitter.hasPointerCapture(event.pointerId)) return;
        setImageWidth(event.clientX);
      }});
      function finishDetailDrag(event) {{
        if (splitter.hasPointerCapture(event.pointerId)) {{
          splitter.releasePointerCapture(event.pointerId);
        }}
        splitter.classList.remove('dragging');
        document.body.classList.remove('resizing');
      }}
      splitter.addEventListener('pointerup', finishDetailDrag);
      splitter.addEventListener('pointercancel', finishDetailDrag);
      splitter.addEventListener('keydown', (event) => {{
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const rect = layout.getBoundingClientRect();
        const currentWidth = reviewFigure.getBoundingClientRect().width;
        applyRatio((currentWidth + (event.key === 'ArrowLeft' ? -20 : 20)) / rect.width);
      }});
    }}

    initReport();
    setupSplitter();
    const overview = report.output?.suspicionBoxImageRel || report.input?.issuesImageRel || '';
    byId('overview-image').innerHTML = imageMarkup(overview, '检测总览图');
    byId('search').addEventListener('input', applyFilters);
    applyFilters();
  </script>
</body>
</html>
"""


def write_html(path, final_report, report_rows, mllm_payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    html = build_review_html(final_report, report_rows, mllm_payload, path.parent)
    path.write_text(html, encoding="utf-8")


def build_report_rows(issue_entries, suspicion_entries):
    rows = []
    row_index = 1

    for issue in issue_entries:
        rows.append(
            {
                "index": row_index,
                "section": "issue",
                "reportIndex": issue.get("reportIndex"),
                "findingId": normalize_string(issue.get("findingId")),
                "nodeId": normalize_string(issue.get("nodeId")),
                "accessibilityId": normalize_string(issue.get("accessibilityId")),
                "key": normalize_string(issue.get("key")),
                "ruleId": normalize_string(issue.get("ruleId")),
                "problemType": normalize_string(issue.get("problemType")),
                "type": normalize_string(issue.get("type")),
                "hierarchy": normalize_string(issue.get("hierarchy")),
                "bounds": normalize_string(issue.get("bounds")),
                "origBounds": normalize_string(issue.get("origBounds")),
                "comment": normalize_string(issue.get("comment")),
                "decision": "",
                "errorType": "",
                "severity": "",
                "confidence": "",
                "evidence": [],
                "expectedFocus": "",
                "repairAction": "",
                "repairTargetKey": "",
                "repairSuggestion": "",
                "runnerStatus": "",
                "imagePath": "",
                "runnerError": "",
            }
        )
        if isinstance(issue.get("codeAddress"), dict):
            rows[-1]["codeAddress"] = issue["codeAddress"]
        row_index += 1

    for suspicion in suspicion_entries:
        evidence = suspicion.get("evidence", [])
        rows.append(
            {
                "index": row_index,
                "section": "suspicion",
                "reportIndex": suspicion.get("reportIndex"),
                "findingId": normalize_string(suspicion.get("findingId")),
                "nodeId": normalize_string(suspicion.get("nodeId")),
                "accessibilityId": normalize_string(suspicion.get("accessibilityId")),
                "key": normalize_string(suspicion.get("key")),
                "ruleId": normalize_string(suspicion.get("ruleId")),
                "problemType": normalize_string(suspicion.get("problemType")),
                "type": normalize_string(suspicion.get("type")),
                "hierarchy": normalize_string(suspicion.get("hierarchy")),
                "bounds": normalize_string(suspicion.get("bounds")),
                "origBounds": normalize_string(suspicion.get("origBounds")),
                "comment": normalize_string(suspicion.get("ruleComment")),
                "decision": normalize_string(suspicion.get("decision")),
                "errorType": normalize_string(suspicion.get("errorType")),
                "severity": normalize_string(suspicion.get("severity")),
                "confidence": suspicion.get("confidence"),
                "evidence": evidence if isinstance(evidence, list) else [],
                "expectedFocus": normalize_string(suspicion.get("expectedFocus")),
                "repairAction": normalize_string(suspicion.get("repairAction")),
                "repairTargetKey": normalize_string(suspicion.get("repairTargetKey")),
                "repairSuggestion": normalize_string(suspicion.get("repairSuggestion")),
                "runnerStatus": normalize_string(suspicion.get("runnerStatus")),
                "imagePath": normalize_string(suspicion.get("imagePath")),
                "runnerError": normalize_string(suspicion.get("runnerError")),
            }
        )
        if isinstance(suspicion.get("codeAddress"), dict):
            rows[-1]["codeAddress"] = suspicion["codeAddress"]
        row_index += 1

    return rows


def resolve_recorded_path(path_text, report_json_path):
    normalized = normalize_string(path_text)
    if not normalized:
        return None
    path = Path(normalized)
    if path.is_absolute():
        return path.resolve()

    beside_report = (report_json_path.parent / path).resolve()
    if beside_report.exists():
        return beside_report
    return (WORKSPACE_ROOT / path).resolve()


def load_rebuild_mllm_payload(final_report, report_json_path):
    mllm_path = resolve_recorded_path(
        final_report.get("input", {}).get("mllm"),
        report_json_path,
    )
    if mllm_path is not None and mllm_path.is_file():
        return load_json(mllm_path), mllm_path

    fallback_payload = {"input": {}}
    if mllm_path is not None:
        fallback_payload["input"]["packageDir"] = str(mllm_path.parent)
    return fallback_payload, mllm_path


def rebuild_html_from_json(report_json_path, html_output_path):
    ensure_file(report_json_path, "final detection report JSON")
    final_report = load_json(report_json_path)
    if not isinstance(final_report, dict):
        raise ValueError(f"Final detection report must be a JSON object: {report_json_path}")

    issue_entries = final_report.get("issues", [])
    suspicion_entries = final_report.get("suspicions", [])
    if not isinstance(issue_entries, list) or not isinstance(suspicion_entries, list):
        raise ValueError(
            "Final detection report must contain list-valued 'issues' and 'suspicions' fields."
        )

    mllm_payload, mllm_path = load_rebuild_mllm_payload(final_report, report_json_path)
    report_rows = build_report_rows(issue_entries, suspicion_entries)
    write_html(html_output_path, final_report, report_rows, mllm_payload)

    print(f"Existing report JSON: {report_json_path}")
    if mllm_path is None:
        print("MLLM JSON: (not recorded; local review images may be unavailable)")
    elif mllm_path.is_file():
        print(f"MLLM JSON: {mllm_path}")
    else:
        print(f"MLLM JSON: {mllm_path} (missing; review-image paths inferred from its directory)")
    print(f"Report rows rendered: {len(report_rows)}")
    print(f"HTML rebuilt at: {html_output_path}")
    print("JSON/JSONL/CSV/images were not modified.")


def main():
    args = parse_args()

    if args.html_from_json:
        incompatible = [
            name
            for name, value in (
                ("--rules", args.rules),
                ("--mllm", args.mllm),
                ("--image", args.image),
                ("--root", args.root),
                ("--image-out", args.image_out),
                ("--report-out", args.report_out),
            )
            if value
        ]
        if incompatible:
            raise ValueError(
                "--html-from-json cannot be combined with full-generation arguments: "
                + ", ".join(incompatible)
            )
        report_json_input_path = Path(args.html_from_json).resolve()
        html_output_path = (
            Path(args.html_out).resolve()
            if args.html_out
            else report_json_input_path.parent / DEFAULT_REPORT_HTML_NAME
        )
        rebuild_html_from_json(report_json_input_path, html_output_path)
        return

    if args.html_out:
        raise ValueError("--html-out can only be used with --html-from-json.")

    missing = [
        option
        for option, value in (
            ("--rules", args.rules),
            ("--mllm", args.mllm),
            ("--image", args.image),
        )
        if not value
    ]
    if missing:
        raise ValueError(
            "Full generation requires " + ", ".join(missing) + ". "
            "Use --html-from-json to rebuild only HTML."
        )

    rules_path = Path(args.rules).resolve()
    mllm_path = Path(args.mllm).resolve()
    image_path = Path(args.image).resolve()
    ets_root = Path(args.root).resolve() if args.root else None
    image_output_path = Path(args.image_out).resolve() if args.image_out else default_image_output_path(image_path)
    report_output_dir = resolve_report_output_dir(args.report_out, rules_path)
    report_output_json_path = report_json_path(report_output_dir)
    report_output_jsonl_path = report_jsonl_path(report_output_dir)
    report_output_csv_path = report_csv_path(report_output_dir)
    report_output_html_path = report_html_path(report_output_dir)

    ensure_file(rules_path, "rule-detection JSON")
    ensure_file(mllm_path, "mllm-results JSON")
    ensure_file(image_path, "Issues-box image")
    if ets_root is not None:
        ensure_directory(ets_root, "ETS root")
        ensure_file(ADD_ARKUI_KEYS_SCRIPT, "add-arkui-keys script")

    if args.width < 1:
        raise ValueError("--width must be at least 1.")
    if args.padding < 0:
        raise ValueError("--padding must be 0 or greater.")

    rules_payload = load_json(rules_path)
    mllm_payload = load_json(mllm_path)
    tree_path, focused_tree = load_reference_tree(rules_payload)

    issue_entries = build_rule_issue_entries(rules_payload)
    rule_suspicion_map = build_rule_suspicion_map(rules_payload)
    with Image.open(image_path) as source_image:
        source_image_size = source_image.size
    reference_name, reference_bounds = choose_reference_bounds(
        get_attributes(focused_tree),
        source_image_size,
        args.space,
    )
    suspicion_entries, drawable_entries = collect_flagged_suspicions(
        mllm_payload,
        reference_name,
        rule_suspicion_map,
    )
    code_address_summary = None
    if ets_root is not None:
        code_address_summary = attach_code_addresses(
            issue_entries,
            suspicion_entries,
            focused_tree,
            ets_root,
        )

    image_size = draw_suspicion_boxes(
        image_path,
        image_output_path,
        reference_bounds,
        drawable_entries,
        args,
    )

    final_report = build_final_report(
        rules_path,
        mllm_path,
        image_path,
        image_output_path,
        rules_payload,
        mllm_payload,
        issue_entries,
        suspicion_entries,
        ets_root,
        code_address_summary,
    )
    final_report["output"]["reportDir"] = str(report_output_dir)
    final_report["output"]["reportJson"] = str(report_output_json_path)
    final_report["output"]["reportJsonl"] = str(report_output_jsonl_path)
    final_report["output"]["reportCsv"] = str(report_output_csv_path)
    final_report["output"]["reportHtml"] = str(report_output_html_path)

    report_rows = build_report_rows(issue_entries, suspicion_entries)
    write_json(report_output_json_path, final_report)
    write_jsonl(report_output_jsonl_path, report_rows)
    write_csv(report_output_csv_path, report_rows)
    write_html(report_output_html_path, final_report, report_rows, mllm_payload)

    print(f"Rules JSON: {rules_path}")
    print(f"MLLM JSON: {mllm_path}")
    print(f"Issues image: {image_path}")
    print(f"Focused tree: {tree_path}")
    print(f"ETS root: {ets_root if ets_root is not None else '(not provided; source lookup skipped)'}")
    print(f"Coordinate space: {reference_name}")
    print(f"Reference bounds: {reference_bounds}")
    print(f"Image size: {image_size}")
    print(f"Issues in report: {len(issue_entries)}")
    print(f"Flagged suspicions in report: {len(suspicion_entries)}")
    if code_address_summary is not None:
        print(f"Exact code addresses: {code_address_summary['exact']}")
        print(f"Related code addresses: {code_address_summary['related']}")
        print(f"Unresolved code addresses: {code_address_summary['unresolved']}")
    print(f"Blue suspicion boxes drawn: {len(drawable_entries)}")
    print(f"Suspicion-box image saved to: {image_output_path}")
    print(f"Final report directory: {report_output_dir}")
    print(f"Final report JSON saved to: {report_output_json_path}")
    print(f"Final report JSONL saved to: {report_output_jsonl_path}")
    print(f"Final report CSV saved to: {report_output_csv_path}")
    print(f"Final report HTML saved to: {report_output_html_path}")


if __name__ == "__main__":
    main()
