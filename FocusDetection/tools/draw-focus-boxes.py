#!/usr/bin/env python

import argparse
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT_DIR = WORKSPACE_ROOT / "focus-box-images"
BOUNDS_PATTERN = re.compile(r"^\[(\-?\d+),(\-?\d+)\]\[(\-?\d+),(\-?\d+)\]$")


def parse_args():
    parser = argparse.ArgumentParser(
        description="Draw green boxes for focus=true nodes from a focused UI tree JSON onto an image."
    )
    parser.add_argument("--tree", required=True, help="Focused UI tree JSON path.")
    parser.add_argument("--image", required=True, help="Target image path.")
    parser.add_argument(
        "--out",
        help="Optional output image path. Defaults to ccc/focus-box-images/<image-name>.focus-box.png",
    )
    parser.add_argument(
        "--width",
        type=int,
        default=3,
        help="Rectangle stroke width. Default: 3",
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


def get_children(node):
    if isinstance(node, dict):
        children = node.get("children")
        if isinstance(children, list):
            return children
    return []


def collect_focus_bounds(node, focus_nodes):
    attributes = get_attributes(node)
    if attributes.get("focus") is True:
        focus_nodes.append(
            {
                "type": attributes.get("type", ""),
                "key": attributes.get("key", ""),
                "text": attributes.get("text", ""),
                "bounds": parse_bounds(attributes.get("bounds", "")),
            }
        )

    for child in get_children(node):
        collect_focus_bounds(child, focus_nodes)


def default_output_path(image_path):
    return DEFAULT_OUTPUT_DIR / f"{image_path.stem}.focus-box{image_path.suffix}"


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

    # Prefer the coordinate space whose aspect ratio is closer to the target image.
    # This handles full-screen screenshots better when root.bounds is content-only
    # but root.origBounds still represents the whole display.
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


def main():
    args = parse_args()

    tree_path = Path(args.tree).resolve()
    image_path = Path(args.image).resolve()
    output_path = Path(args.out).resolve() if args.out else default_output_path(image_path)

    if not tree_path.exists():
        raise FileNotFoundError(f"Focused tree JSON does not exist: {tree_path}")
    if not image_path.exists():
        raise FileNotFoundError(f"Image does not exist: {image_path}")
    if not tree_path.is_file():
        raise ValueError(f"Focused tree JSON is not a file: {tree_path}")
    if not image_path.is_file():
        raise ValueError(f"Image is not a file: {image_path}")

    with tree_path.open("r", encoding="utf-8") as file:
        tree = json.load(file)

    focus_nodes = []
    collect_focus_bounds(tree, focus_nodes)

    image = Image.open(image_path).convert("RGB")
    draw = ImageDraw.Draw(image)
    root_attributes = get_attributes(tree)
    reference_name, reference_bounds = choose_reference_bounds(root_attributes, image.size, args.space)

    for node in focus_nodes:
        scaled_bounds = scale_bounds(node["bounds"], reference_bounds, image.size)
        draw.rectangle(scaled_bounds, outline=(0, 255, 0), width=max(1, args.width))

    output_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(output_path)

    print(f"Focused tree: {tree_path}")
    print(f"Image: {image_path}")
    print(f"Coordinate space: {reference_name}")
    print(f"Reference bounds: {reference_bounds}")
    print(f"Image size: {image.size}")
    print(f"Focus boxes drawn: {len(focus_nodes)}")
    print(f"Output saved to: {output_path}")


if __name__ == "__main__":
    main()
