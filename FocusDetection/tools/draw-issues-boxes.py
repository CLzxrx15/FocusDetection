#!/usr/bin/env python

import argparse
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT_DIR = WORKSPACE_ROOT / "issues-box-images"
BOUNDS_PATTERN = re.compile(r"^\[(\-?\d+),(\-?\d+)\]\[(\-?\d+),(\-?\d+)\]$")
DEFAULT_LABEL_FONT_SIZE = 28


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Draw red boxes for issues from a rule-detection JSON onto an image "
            "that already contains focus boxes."
        )
    )
    parser.add_argument("--rules", required=True, help="rule-detection JSON path.")
    parser.add_argument("--image", required=True, help="Focus-box image path.")
    parser.add_argument(
        "--out",
        help="Optional output image path. Defaults to ccc/issues-box-images/<image-name>.issues-box.png",
    )
    parser.add_argument(
        "--width",
        type=int,
        default=3,
        help="Rectangle stroke width. Default: 3",
    )
    parser.add_argument(
        "--padding",
        type=int,
        default=6,
        help="Extra pixels to expand each red issue box outward. Default: 6",
    )
    parser.add_argument(
        "--space",
        choices=["auto", "bounds", "origBounds"],
        default="auto",
        help="Coordinate space to use. Default: auto",
    )
    return parser.parse_args()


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


def normalize_string(value):
    if value is None:
        return ""
    return str(value).strip()


def default_output_path(image_path):
    stem = image_path.stem
    if stem.endswith(".focus-box"):
        stem = stem[: -len(".focus-box")]
    return DEFAULT_OUTPUT_DIR / f"{stem}.issues-box{image_path.suffix}"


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


def load_label_font():
    for font_name in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(font_name, DEFAULT_LABEL_FONT_SIZE)
        except OSError:
            continue
    return ImageFont.load_default()


def draw_issue_index(draw, image_size, bounds, index, font):
    text = str(index)
    left, top, _, _ = bounds
    x = max(0, left + 2)
    y = max(0, top + 2)

    text_bbox = draw.textbbox((x, y), text, font=font, stroke_width=2)
    text_width = text_bbox[2] - text_bbox[0]
    text_height = text_bbox[3] - text_bbox[1]

    x = min(x, max(0, image_size[0] - text_width - 1))
    y = min(y, max(0, image_size[1] - text_height - 1))

    draw.text(
        (x, y),
        text,
        fill=(255, 0, 0),
        font=font,
        stroke_width=2,
        stroke_fill=(255, 255, 255),
    )


def load_reference_tree(rules_payload):
    input_tree = normalize_string(rules_payload.get("inputTree"))
    if not input_tree:
        raise ValueError('rule-detection JSON must contain a non-empty "inputTree" field.')

    tree_path = Path(input_tree).resolve()
    if not tree_path.exists():
        raise FileNotFoundError(f"Focused tree JSON referenced by inputTree does not exist: {tree_path}")
    if not tree_path.is_file():
        raise ValueError(f"Focused tree JSON referenced by inputTree is not a file: {tree_path}")

    return tree_path, load_json(tree_path)


def collect_issue_boxes(rules_payload, coordinate_name):
    issues = rules_payload.get("issues", [])
    if not isinstance(issues, list):
        raise ValueError('rule-detection JSON field "issues" must be an array.')

    collected = []
    skipped = 0

    for issue_index, issue in enumerate(issues, start=1):
        if not isinstance(issue, dict):
            skipped += 1
            continue

        bounds_text = normalize_string(issue.get(coordinate_name))
        if not bounds_text:
            skipped += 1
            continue

        collected.append(
            {
                "key": normalize_string(issue.get("key")),
                "type": normalize_string(issue.get("type")),
                "ruleId": normalize_string(issue.get("ruleId")),
                "problemType": normalize_string(issue.get("problemType")),
                "index": issue_index,
                "bounds": parse_bounds(bounds_text),
            }
        )

    return collected, skipped


def main():
    args = parse_args()

    rules_path = Path(args.rules).resolve()
    image_path = Path(args.image).resolve()
    output_path = Path(args.out).resolve() if args.out else default_output_path(image_path)

    if not rules_path.exists():
        raise FileNotFoundError(f"rule-detection JSON does not exist: {rules_path}")
    if not image_path.exists():
        raise FileNotFoundError(f"Image does not exist: {image_path}")
    if not rules_path.is_file():
        raise ValueError(f"rule-detection JSON is not a file: {rules_path}")
    if not image_path.is_file():
        raise ValueError(f"Image is not a file: {image_path}")
    if args.width < 1:
        raise ValueError("--width must be at least 1.")
    if args.padding < 0:
        raise ValueError("--padding must be 0 or greater.")

    rules_payload = load_json(rules_path)
    tree_path, focused_tree = load_reference_tree(rules_payload)

    image = Image.open(image_path).convert("RGB")
    draw = ImageDraw.Draw(image)
    font = load_label_font()
    reference_name, reference_bounds = choose_reference_bounds(get_attributes(focused_tree), image.size, args.space)
    issue_boxes, skipped_issues = collect_issue_boxes(rules_payload, reference_name)

    for issue in issue_boxes:
        scaled_bounds = scale_bounds(issue["bounds"], reference_bounds, image.size)
        expanded_bounds = expand_bounds(scaled_bounds, image.size, args.padding)
        draw.rectangle(expanded_bounds, outline=(255, 0, 0), width=args.width)
        draw_issue_index(draw, image.size, expanded_bounds, issue["index"], font)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(output_path)

    print(f"Rules JSON: {rules_path}")
    print(f"Focused tree: {tree_path}")
    print(f"Image: {image_path}")
    print(f"Coordinate space: {reference_name}")
    print(f"Reference bounds: {reference_bounds}")
    print(f"Image size: {image.size}")
    print(f"Issues in JSON: {len(rules_payload.get('issues', []))}")
    print(f"Issue boxes drawn: {len(issue_boxes)}")
    print(f"Skipped issues: {skipped_issues}")
    print(f"Box padding: {args.padding}")
    print(f"Output saved to: {output_path}")


if __name__ == "__main__":
    main()
