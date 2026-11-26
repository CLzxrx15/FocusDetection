#!/usr/bin/env python

import argparse
import copy
import datetime
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT_DIR = WORKSPACE_ROOT / "suspicion-data"
KEY_QUERY_OUTPUT_DIR = WORKSPACE_ROOT / "key-query-json"
ADD_ARKUI_KEYS_SCRIPT = WORKSPACE_ROOT / "tools" / "add-arkui-keys.js"
FIRST_CLASS_RULE_IDS = {"R5-A", "R5-B", "R5-C", "R5-D", "R7-C"}
SECOND_CLASS_RULE_IDS = {"R6-A", "R7-A", "R7-B"}
BOUNDS_PATTERN = re.compile(r"^\[(\-?\d+),(\-?\d+)\]\[(\-?\d+),(\-?\d+)\]$")


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Package suspicion-focused context data, including subtree, code snippets, "
            "and annotated UI images."
        )
    )
    parser.add_argument("--rules", required=True, help="rule-detection JSON path.")
    parser.add_argument(
        "--tree",
        help="Focused UI tree JSON path. Defaults to inputTree from the rules JSON.",
    )
    parser.add_argument("--image", required=True, help="Original screenshot image path.")
    parser.add_argument(
        "--root",
        help="Optional ETS root path used for add-arkui-keys --find-key lookups.",
    )
    parser.add_argument(
        "--out",
        help=(
            "Optional output directory. Defaults to "
            "ccc/suspicion-data/<focused-tree-name>-suspicion-data"
        ),
    )
    parser.add_argument(
        "--width",
        type=int,
        default=5,
        help="Rectangle stroke width for annotated images. Default: 5",
    )
    parser.add_argument(
        "--padding",
        type=int,
        default=8,
        help="Extra pixels to expand each suspicion box outward. Default: 8",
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


def get_attributes(node):
    if isinstance(node, dict):
        attributes = node.get("attributes")
        if isinstance(attributes, dict):
            return attributes
    return {}


def get_children(node):
    if isinstance(node, dict):
        children = node.get("children")
        if isinstance(children, list):
            return children
    return []


def parse_bounds(bounds_text):
    if not isinstance(bounds_text, str):
        raise ValueError(f"Invalid bounds value: {bounds_text!r}")
    match = BOUNDS_PATTERN.match(bounds_text.strip())
    if not match:
        raise ValueError(f"Unsupported bounds format: {bounds_text}")
    left, top, right, bottom = [int(value) for value in match.groups()]
    return left, top, right, bottom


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


def default_output_path(tree_path):
    return DEFAULT_OUTPUT_DIR / f"{tree_path.stem}-suspicion-data"


def sanitize_file_name(value):
    sanitized = re.sub(r'[<>:"/\\|?*\x00-\x1F]', "_", normalize_string(value))
    return sanitized or "unknown"


def sanitize_identifier_part(value):
    sanitized = re.sub(r"\s+", "_", normalize_string(value))
    sanitized = re.sub(r"[^A-Za-z0-9_.:-]", "_", sanitized)
    return sanitized or "unknown"


def fallback_finding_id(suspicion):
    rule_id = normalize_string(suspicion.get("ruleId"))
    node_id = normalize_string(suspicion.get("nodeId")) or normalize_string(suspicion.get("accessibilityId"))
    if not node_id:
        source_key = normalize_string(suspicion.get("key"))
        if source_key:
            node_id = f"key_{source_key}"
        else:
            signature = "|".join(
                [
                    normalize_string(suspicion.get("type")),
                    normalize_string(suspicion.get("bounds")),
                    normalize_string(suspicion.get("origBounds")),
                ]
            )
            digest = hashlib.sha1((signature or "unknown-node").encode("utf-8")).hexdigest()[:12]
            node_id = f"node_{digest}"
    return f"{sanitize_identifier_part(rule_id)}:{sanitize_identifier_part(node_id)}"


def find_node_by_key(node, target_key):
    if not target_key:
        return None

    if not isinstance(node, dict):
        return None

    attributes = get_attributes(node)
    if normalize_string(attributes.get("key")) == target_key:
        return copy.deepcopy(node)

    for child in get_children(node):
        matched = find_node_by_key(child, target_key)
        if matched is not None:
            return matched

    return None


def find_node_by_accessibility_id(node, target_accessibility_id):
    if not target_accessibility_id:
        return None

    if not isinstance(node, dict):
        return None

    attributes = get_attributes(node)
    if normalize_string(attributes.get("accessibilityId")) == target_accessibility_id:
        return copy.deepcopy(node)

    for child in get_children(node):
        matched = find_node_by_accessibility_id(child, target_accessibility_id)
        if matched is not None:
            return matched

    return None


def node_matches_suspicion(node, suspicion):
    attributes = get_attributes(node)
    return (
        normalize_string(attributes.get("type")) == normalize_string(suspicion.get("type")) and
        normalize_string(attributes.get("bounds")) == normalize_string(suspicion.get("bounds")) and
        normalize_string(attributes.get("origBounds")) == normalize_string(suspicion.get("origBounds"))
    )


def find_node_by_descriptor(node, suspicion):
    matches = []

    def dfs(current):
        if not isinstance(current, dict):
            return

        if node_matches_suspicion(current, suspicion):
            matches.append(copy.deepcopy(current))

        for child in get_children(current):
            dfs(child)

    dfs(node)

    if len(matches) == 1:
        return matches[0], "descriptor_unique"
    if len(matches) > 1:
        return matches[0], "descriptor_ambiguous"
    return None, "descriptor_missing"


def find_subtree_for_suspicion(focused_tree, suspicion):
    suspicion_accessibility_id = normalize_string(suspicion.get("accessibilityId"))
    if suspicion_accessibility_id:
        matched = find_node_by_accessibility_id(focused_tree, suspicion_accessibility_id)
        if matched is not None:
            return matched, "accessibilityId"

    descriptor_match, descriptor_mode = find_node_by_descriptor(focused_tree, suspicion)
    if descriptor_match is not None:
        return descriptor_match, descriptor_mode

    suspicion_key = normalize_string(suspicion.get("key"))
    if suspicion_key:
        matched = find_node_by_key(focused_tree, suspicion_key)
        if matched is not None:
            return matched, "key"

    return None, descriptor_mode


def collect_non_empty_keys(node):
    keys = []

    def dfs(current):
        if not isinstance(current, dict):
            return

        key = normalize_string(get_attributes(current).get("key"))
        if key:
            keys.append(key)

        for child in get_children(current):
            dfs(child)

    dfs(node)
    return keys


def discover_ets_root(tree):
    root_attributes = get_attributes(tree)
    page_path = normalize_string(root_attributes.get("pagePath"))
    if not page_path:
        return None

    normalized_page_path = page_path.replace("\\", "/").strip("/")
    page_file_name = Path(normalized_page_path).name + ".ets"
    search_root = WORKSPACE_ROOT.parent.parent
    if not search_root.exists():
        return None

    matched_roots = set()
    expected_suffix = Path("entry") / "src" / "main" / "ets" / Path(normalized_page_path + ".ets")

    for current_root, _, file_names in os.walk(search_root, onerror=lambda _: None):
        if page_file_name not in file_names:
            continue
        candidate_path = (Path(current_root) / page_file_name).resolve()
        candidate_str = str(candidate_path).replace("\\", "/")
        suffix_str = str(expected_suffix).replace("\\", "/")
        if not candidate_str.endswith(suffix_str):
            continue
        root_parts = candidate_path.parts[:-len(expected_suffix.parts)]
        matched_roots.add(str(Path(*root_parts) / "entry" / "src" / "main" / "ets"))

    if len(matched_roots) == 1:
        return Path(next(iter(matched_roots)))
    return None


def query_key_payload(ets_root, key, cache):
    key = normalize_string(key)
    if not key:
        return {
            "queryKey": "",
            "matchCount": 0,
            "message": "Skipped empty key lookup.",
            "matches": [],
        }

    if key in cache:
        return cache[key]

    command = [
        "node",
        str(ADD_ARKUI_KEYS_SCRIPT),
        "--root",
        str(ets_root),
        "--find-key",
        key,
    ]
    subprocess.run(
        command,
        cwd=WORKSPACE_ROOT,
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    output_path = KEY_QUERY_OUTPUT_DIR / f"{sanitize_file_name(key)}.json"
    ensure_file(output_path, "Key query JSON")
    payload = load_json(output_path)
    cache[key] = payload
    return payload


def add_code_matches(entries, seen_entries, payload, source_key):
    matches = payload.get("matches", [])
    if not isinstance(matches, list):
        return

    for match in matches:
        if not isinstance(match, dict):
            continue

        entry_id = (
            normalize_string(match.get("filePath")),
            normalize_string(match.get("relativePath")),
            normalize_string(match.get("componentName")),
            match.get("startLine"),
            match.get("endLine"),
            normalize_string(match.get("codeBlock")),
        )
        if entry_id in seen_entries:
            continue

        entries.append(
            {
                "sourceKey": source_key,
                "filePath": normalize_string(match.get("filePath")),
                "relativePath": normalize_string(match.get("relativePath")),
                "componentName": normalize_string(match.get("componentName")),
                "startLine": match.get("startLine"),
                "startColumn": match.get("startColumn"),
                "endLine": match.get("endLine"),
                "codeBlock": normalize_string(match.get("codeBlock")),
            }
        )
        seen_entries.add(entry_id)


def code_blocks_cover_key(entries, key):
    for entry in entries:
        if key in normalize_string(entry.get("codeBlock")):
            return True
    return False


def build_code_entries(subtree, suspicion_key, ets_root, query_cache, warnings):
    if ets_root is None:
        warnings.append(
            f'No ETS root available for suspicion "{suspicion_key}". Packed code[] as empty.'
        )
        return []

    entries = []
    seen_entries = set()

    if suspicion_key:
        primary_payload = query_key_payload(ets_root, suspicion_key, query_cache)
        add_code_matches(entries, seen_entries, primary_payload, suspicion_key)
    else:
        warnings.append(
            "Encountered a second-class suspicion without a key. "
            "Skipped primary key lookup and will try descendant keys only."
        )

    subtree_keys = collect_non_empty_keys(subtree)
    for key in subtree_keys:
        if not key or code_blocks_cover_key(entries, key):
            continue
        payload = query_key_payload(ets_root, key, query_cache)
        add_code_matches(entries, seen_entries, payload, key)

    return entries


def draw_suspicion_image(source_image, image_size, root_bounds, suspicion, coordinate_name, padding, width, output_path):
    bounds_text = normalize_string(suspicion.get(coordinate_name))
    if not bounds_text:
        raise ValueError(
            f'Suspicion "{normalize_string(suspicion.get("findingId")) or normalize_string(suspicion.get("key"))}" does not contain "{coordinate_name}".'
        )

    bounds = parse_bounds(bounds_text)
    scaled_bounds = scale_bounds(bounds, root_bounds, image_size)
    expanded_bounds = expand_bounds(scaled_bounds, image_size, padding)

    image = source_image.copy()
    draw = ImageDraw.Draw(image)
    draw.rectangle(expanded_bounds, outline=(255, 0, 0), width=width)
    image.save(output_path)


def pack_suspicion(index, suspicion, focused_tree, image, image_path, reference_name, reference_bounds, output_dir, ets_root, query_cache, warnings, padding, width):
    finding_id = normalize_string(suspicion.get("findingId")) or fallback_finding_id(suspicion)
    suspicion_key = normalize_string(suspicion.get("key"))
    suspicion_accessibility_id = normalize_string(suspicion.get("accessibilityId"))
    node_id = normalize_string(suspicion.get("nodeId")) or suspicion_accessibility_id
    subtree, match_mode = find_subtree_for_suspicion(focused_tree, suspicion)
    if subtree is None:
        warnings.append(
            'Could not locate the suspicion node in focused tree: '
            f'findingId="{finding_id}", accessibilityId="{suspicion_accessibility_id}", key="{suspicion_key}", '
            f'type="{normalize_string(suspicion.get("type"))}", '
            f'bounds="{normalize_string(suspicion.get("bounds"))}", '
            f'origBounds="{normalize_string(suspicion.get("origBounds"))}".'
        )
        subtree = {}
    elif match_mode == "descriptor_ambiguous":
        warnings.append(
            "Matched a suspicion node by type/bounds/origBounds but found multiple candidates. "
            f'Used the first match for findingId="{finding_id}", accessibilityId="{suspicion_accessibility_id}", '
            f'key="{suspicion_key}", type="{normalize_string(suspicion.get("type"))}".'
        )

    rule_id = normalize_string(suspicion.get("ruleId"))
    code_entries = []
    if rule_id in SECOND_CLASS_RULE_IDS and subtree:
        code_entries = build_code_entries(subtree, suspicion_key, ets_root, query_cache, warnings)

    image_file_name = f'{index:03d}_{sanitize_file_name(finding_id)}_{sanitize_file_name(rule_id)}{image_path.suffix}'
    relative_ui_path = Path("images") / image_file_name
    absolute_ui_path = output_dir / relative_ui_path
    absolute_ui_path.parent.mkdir(parents=True, exist_ok=True)
    draw_suspicion_image(
        image,
        image.size,
        reference_bounds,
        suspicion,
        reference_name,
        padding,
        width,
        absolute_ui_path,
    )

    return {
        "findingId": finding_id,
        "suspicion-key": finding_id,
        "nodeId": node_id,
        "accessibilityId": suspicion_accessibility_id,
        "key": suspicion_key,
        "ruleId": rule_id,
        "suspicion-problemType": normalize_string(suspicion.get("problemType")),
        "type": normalize_string(suspicion.get("type")),
        "bounds": normalize_string(suspicion.get("bounds")),
        "origBounds": normalize_string(suspicion.get("origBounds")),
        "tree": subtree,
        "code": code_entries,
        "ui_path": relative_ui_path.as_posix(),
    }


def main():
    args = parse_args()

    rules_path = Path(args.rules).resolve()
    image_path = Path(args.image).resolve()
    ensure_file(rules_path, "rule-detection JSON")
    ensure_file(image_path, "UI image")

    rules_payload = load_json(rules_path)
    tree_path = Path(args.tree).resolve() if args.tree else Path(normalize_string(rules_payload.get("inputTree"))).resolve()
    ensure_file(tree_path, "Focused tree JSON")
    focused_tree = load_json(tree_path)

    if args.root:
        ets_root = Path(args.root).resolve()
        ensure_directory(ets_root, "ETS root")
    else:
        ets_root = discover_ets_root(focused_tree)
        if ets_root is not None:
            ensure_directory(ets_root, "Auto-discovered ETS root")

    output_dir = Path(args.out).resolve() if args.out else default_output_path(tree_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "images").mkdir(parents=True, exist_ok=True)

    suspicions = rules_payload.get("suspicions", [])
    if not isinstance(suspicions, list):
        raise ValueError('rule-detection JSON field "suspicions" must be an array.')

    if args.width < 1:
        raise ValueError("--width must be at least 1.")
    if args.padding < 0:
        raise ValueError("--padding must be 0 or greater.")

    image = Image.open(image_path).convert("RGB")
    reference_name, reference_bounds = choose_reference_bounds(get_attributes(focused_tree), image.size, args.space)
    query_cache = {}
    warnings = []
    packed_suspicions = []

    for index, suspicion in enumerate(suspicions, start=1):
        if not isinstance(suspicion, dict):
            warnings.append(f"Skipping non-object suspicion at index {index}.")
            continue
        packed_suspicions.append(
            pack_suspicion(
                index,
                suspicion,
                focused_tree,
                image,
                image_path,
                reference_name,
                reference_bounds,
                output_dir,
                ets_root,
                query_cache,
                warnings,
                args.padding,
                args.width,
            )
        )

    payload = {
        "suspicions-id": output_dir.name,
        "generatedAt": datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "input": {
            "rules": str(rules_path),
            "tree": str(tree_path),
            "image": str(image_path),
            "etsRoot": str(ets_root) if ets_root is not None else "",
            "coordinateSpace": reference_name,
        },
        "summary": {
            "suspicionCount": len(packed_suspicions),
            "firstClassCount": sum(1 for item in packed_suspicions if item["ruleId"] in FIRST_CLASS_RULE_IDS),
            "secondClassCount": sum(1 for item in packed_suspicions if item["ruleId"] in SECOND_CLASS_RULE_IDS),
        },
        "warnings": warnings,
        "suspicions": packed_suspicions,
    }

    output_json_path = output_dir / "suspicions.json"
    with output_json_path.open("w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, indent=2)
        file.write("\n")

    print(f"Rules JSON: {rules_path}")
    print(f"Focused tree: {tree_path}")
    print(f"Image: {image_path}")
    print(f"ETS root: {ets_root if ets_root is not None else '(not available)'}")
    print(f"Coordinate space: {reference_name}")
    print(f"Reference bounds: {reference_bounds}")
    print(f"Packed suspicions: {len(packed_suspicions)}")
    print(f"First-class suspicions: {payload['summary']['firstClassCount']}")
    print(f"Second-class suspicions: {payload['summary']['secondClassCount']}")
    print(f"Warnings: {len(warnings)}")
    print(f"Output saved to: {output_dir}")


if __name__ == "__main__":
    main()
