#!/usr/bin/env python

import argparse
import json
import subprocess
import sys
from pathlib import Path


WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
ORIGINAL_RUNNER_PATH = WORKSPACE_ROOT / "tools" / "mllm-review-runner.py"
FINAL_REPORT_SCRIPT_PATH = WORKSPACE_ROOT / "tools" / "final-detection-report.py"

DEFAULT_SOURCE_DIR = WORKSPACE_ROOT / "suspicion-data"
DEFAULT_OUTPUT_ROOT = WORKSPACE_ROOT / "test" / "MLLM-by-BigModel"

MLLM_RESULTS_JSON_NAME = "mllm-results.json"
MLLM_RESULTS_JSONL_NAME = "mllm-results.jsonl"
MLLM_RESULTS_CSV_NAME = "mllm-results.csv"
FINAL_REPORT_JSON_NAME = "final-detection-report.json"


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Run the original BigModel/Zhipu mllm-review-runner for one or all "
            "suspicion-data packages, then build final-detection-report artifacts "
            "under test/MLLM-by-BigModel."
        )
    )
    input_group = parser.add_mutually_exclusive_group(required=True)
    input_group.add_argument(
        "--input",
        help="One ccc/suspicion-data package directory, or its suspicions.json path.",
    )
    input_group.add_argument(
        "--all",
        action="store_true",
        help="Run every package under --source-dir. Completed reports are skipped by default.",
    )
    parser.add_argument(
        "--source-dir",
        default=str(DEFAULT_SOURCE_DIR),
        help=f"Source package root for --all. Default: {DEFAULT_SOURCE_DIR}",
    )
    parser.add_argument(
        "--out-root",
        default=str(DEFAULT_OUTPUT_ROOT),
        help=f"Output root. Default: {DEFAULT_OUTPUT_ROOT}",
    )
    parser.add_argument(
        "--api-key",
        help="BigModel/Zhipu API key forwarded to mllm-review-runner. If omitted, the runner reads ZHIPU_API_KEY.",
    )
    parser.add_argument(
        "--model",
        help="Model name forwarded to mllm-review-runner. If omitted, the runner uses its default.",
    )
    parser.add_argument(
        "--api-url",
        help="Chat completions endpoint forwarded to mllm-review-runner. If omitted, the runner uses its default.",
    )
    parser.add_argument(
        "--retry",
        type=int,
        help="Extra retries forwarded to mllm-review-runner.",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        help="HTTP timeout in seconds forwarded to mllm-review-runner.",
    )
    parser.add_argument(
        "--temperature",
        type=float,
        help="Sampling temperature forwarded to mllm-review-runner.",
    )
    parser.add_argument(
        "--max-tokens",
        type=int,
        help="Maximum response tokens forwarded to mllm-review-runner.",
    )
    parser.add_argument(
        "--thinking",
        choices=["enabled", "disabled"],
        help="Thinking mode forwarded to mllm-review-runner.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        help="Optional maximum number of suspicions to review per package.",
    )
    parser.add_argument(
        "--width",
        type=int,
        help="Rectangle stroke width forwarded to final-detection-report.",
    )
    parser.add_argument(
        "--padding",
        type=int,
        help="Padding forwarded to final-detection-report.",
    )
    parser.add_argument(
        "--space",
        choices=["auto", "bounds", "origBounds"],
        help="Coordinate space forwarded to final-detection-report.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Rerun packages even when final report artifacts already exist.",
    )
    parser.add_argument(
        "--continue-on-error",
        action="store_true",
        help="In --all mode, continue with the next package after a package fails.",
    )
    return parser.parse_args()


def normalize_string(value):
    if value is None:
        return ""
    return str(value).strip()


def workspace_path(value):
    path = Path(value)
    if path.is_absolute():
        return path.resolve()
    return (WORKSPACE_ROOT / path).resolve()


def input_path(value):
    path = Path(value)
    if path.is_absolute():
        return path.resolve()
    cwd_candidate = (Path.cwd() / path).resolve()
    if cwd_candidate.exists():
        return cwd_candidate
    return (WORKSPACE_ROOT / path).resolve()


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


def load_json(path):
    with path.open("r", encoding="utf-8") as file:
        return json.load(file)


def resolve_input_package(raw_input_path):
    target = input_path(raw_input_path)
    if target.is_dir():
        package_dir = target
        suspicions_json_path = package_dir / "suspicions.json"
    else:
        package_dir = target.parent
        suspicions_json_path = target
    ensure_directory(package_dir, "Suspicion-data package directory")
    ensure_file(suspicions_json_path, "suspicions.json")
    return package_dir, suspicions_json_path


def output_root(args):
    return workspace_path(args.out_root)


def bigmodel_suspicion_data_root(args):
    return output_root(args) / "suspicion-data"


def bigmodel_suspicion_box_root(args):
    return output_root(args) / "suspicion-box-images"


def bigmodel_final_report_root(args):
    return output_root(args) / "final-detection-report"


def package_name_from_dir(package_dir):
    return Path(package_dir).resolve().name


def processed_name_from_package_name(package_name):
    suffix = "-suspicion-data"
    if package_name.endswith(suffix):
        return package_name[: -len(suffix)]
    return package_name


def screenshot_name_from_processed_name(processed_name):
    for suffix in [".processed.focus", ".processed", ".focus"]:
        if processed_name.endswith(suffix):
            return processed_name[: -len(suffix)]
    return processed_name


def report_dir_name_from_processed_name(processed_name):
    return f"{processed_name}.final-detection-report"


def bigmodel_package_output_dir(args, package_name):
    return bigmodel_suspicion_data_root(args) / package_name


def bigmodel_box_output_path(args, package_name):
    processed_name = processed_name_from_package_name(package_name)
    screenshot_name = screenshot_name_from_processed_name(processed_name)
    return bigmodel_suspicion_box_root(args) / f"{screenshot_name}.suspicion-box.png"


def bigmodel_report_output_dir(args, package_name):
    processed_name = processed_name_from_package_name(package_name)
    return bigmodel_final_report_root(args) / report_dir_name_from_processed_name(processed_name)


def completed_report_path(args, package_name):
    return bigmodel_report_output_dir(args, package_name) / FINAL_REPORT_JSON_NAME


def payload_path_candidates(raw_path, package_dir):
    value = normalize_string(raw_path)
    if not value:
        return []
    path = Path(value)
    if path.is_absolute():
        return [path.resolve()]
    return [
        (WORKSPACE_ROOT / path).resolve(),
        (package_dir / path).resolve(),
        (Path.cwd() / path).resolve(),
    ]


def first_existing_file(candidates):
    for candidate in candidates:
        if candidate and candidate.exists() and candidate.is_file():
            return candidate.resolve()
    return None


def resolve_rules_path(package_payload, package_dir, package_name):
    processed_name = processed_name_from_package_name(package_name)
    candidates = payload_path_candidates(package_payload.get("input", {}).get("rules"), package_dir)
    candidates.append(WORKSPACE_ROOT / "rule-detection" / f"{processed_name}.rules.json")

    rules_path = first_existing_file(candidates)
    if not rules_path:
        raise ValueError(f"Could not find rule-detection JSON for package: {package_name}")
    return rules_path


def resolve_issues_image_path(package_payload, package_dir, package_name):
    processed_name = processed_name_from_package_name(package_name)
    screenshot_name = screenshot_name_from_processed_name(processed_name)
    candidates = []
    input_payload = package_payload.get("input", {})
    for key in ["issuesImage", "issuesImagePath"]:
        candidates.extend(payload_path_candidates(input_payload.get(key), package_dir))
    candidates.extend(
        [
            WORKSPACE_ROOT / "issues-box-images" / f"{screenshot_name}.issues-box.png",
            WORKSPACE_ROOT / "issues-box-images" / f"{processed_name}.issues-box.png",
        ]
    )

    issues_image_path = first_existing_file(candidates)
    if not issues_image_path:
        raise ValueError(f"Could not find issues-box image for package: {package_name}")
    return issues_image_path


def iter_source_packages(source_dir):
    ensure_directory(source_dir, "Source suspicion-data root")
    for child in sorted(source_dir.iterdir(), key=lambda item: item.name.lower()):
        if child.is_dir() and (child / "suspicions.json").is_file():
            yield child


def validate_args(args):
    ensure_file(ORIGINAL_RUNNER_PATH, "Original mllm-review-runner")
    ensure_file(FINAL_REPORT_SCRIPT_PATH, "final-detection-report")
    if args.retry is not None and args.retry < 0:
        raise ValueError("--retry must be 0 or greater.")
    if args.timeout is not None and args.timeout < 1:
        raise ValueError("--timeout must be at least 1 second.")
    if args.max_tokens is not None and args.max_tokens < 1:
        raise ValueError("--max-tokens must be at least 1.")
    if args.limit is not None and args.limit < 1:
        raise ValueError("--limit must be at least 1 when provided.")
    if args.width is not None and args.width < 1:
        raise ValueError("--width must be at least 1.")
    if args.padding is not None and args.padding < 0:
        raise ValueError("--padding must be 0 or greater.")


def add_option(command, args, attr_name, option_name):
    value = getattr(args, attr_name)
    if value is not None:
        command.extend([option_name, str(value)])


def run_mllm_review(package_dir, package_output_dir, args):
    package_output_dir.mkdir(parents=True, exist_ok=True)
    command = [
        sys.executable,
        str(ORIGINAL_RUNNER_PATH),
        "--input",
        str(package_dir),
        "--out-dir",
        str(package_output_dir),
    ]
    add_option(command, args, "api_key", "--api-key")
    add_option(command, args, "model", "--model")
    add_option(command, args, "api_url", "--api-url")
    add_option(command, args, "limit", "--limit")
    add_option(command, args, "thinking", "--thinking")
    add_option(command, args, "timeout", "--timeout")
    add_option(command, args, "retry", "--retry")
    add_option(command, args, "temperature", "--temperature")
    add_option(command, args, "max_tokens", "--max-tokens")

    subprocess.run(command, cwd=WORKSPACE_ROOT, check=True)

    json_path = package_output_dir / MLLM_RESULTS_JSON_NAME
    ensure_file(json_path, "BigModel MLLM results JSON")
    ensure_file(package_output_dir / MLLM_RESULTS_JSONL_NAME, "BigModel MLLM results JSONL")
    ensure_file(package_output_dir / MLLM_RESULTS_CSV_NAME, "BigModel MLLM results CSV")
    return json_path


def run_final_report(rules_path, mllm_json_path, issues_image_path, image_out_path, report_out_dir, args):
    image_out_path.parent.mkdir(parents=True, exist_ok=True)
    report_out_dir.mkdir(parents=True, exist_ok=True)
    command = [
        sys.executable,
        str(FINAL_REPORT_SCRIPT_PATH),
        "--mllm",
        str(mllm_json_path),
        "--image",
        str(issues_image_path),
        "--rules",
        str(rules_path),
        "--image-out",
        str(image_out_path),
        "--report-out",
        str(report_out_dir),
    ]
    add_option(command, args, "width", "--width")
    add_option(command, args, "padding", "--padding")
    add_option(command, args, "space", "--space")

    subprocess.run(command, cwd=WORKSPACE_ROOT, check=True)

    ensure_file(image_out_path, "BigModel suspicion-box image")
    ensure_file(report_out_dir / FINAL_REPORT_JSON_NAME, "BigModel final detection report JSON")


def process_package(raw_input_path, args):
    package_dir, suspicions_json_path = resolve_input_package(raw_input_path)
    package_name = package_name_from_dir(package_dir)
    report_json_path = completed_report_path(args, package_name)
    if report_json_path.is_file() and not args.force:
        print(f"[skip] {package_name}: final report already exists: {report_json_path}")
        return "skipped"

    package_payload = load_json(suspicions_json_path)
    package_output_dir = bigmodel_package_output_dir(args, package_name)
    mllm_json_path = package_output_dir / MLLM_RESULTS_JSON_NAME

    if mllm_json_path.is_file() and not args.force:
        print(f"[reuse] {package_name}: BigModel MLLM results already exist: {mllm_json_path}")
    else:
        print(f"[review] {package_name}")
        mllm_json_path = run_mllm_review(package_dir, package_output_dir, args)

    rules_path = resolve_rules_path(package_payload, package_dir, package_name)
    issues_image_path = resolve_issues_image_path(package_payload, package_dir, package_name)
    image_out_path = bigmodel_box_output_path(args, package_name)
    report_out_dir = bigmodel_report_output_dir(args, package_name)

    print("")
    print(f"[report] {package_name}")
    print(f"Rules: {rules_path}")
    print(f"MLLM: {mllm_json_path}")
    print(f"Issues image: {issues_image_path}")
    run_final_report(rules_path, mllm_json_path, issues_image_path, image_out_path, report_out_dir, args)
    print(f"BigModel suspicion-box image: {image_out_path}")
    print(f"BigModel final report: {report_out_dir / FINAL_REPORT_JSON_NAME}")
    return "completed"


def main():
    args = parse_args()
    validate_args(args)

    for target in [
        bigmodel_suspicion_data_root(args),
        bigmodel_suspicion_box_root(args),
        bigmodel_final_report_root(args),
    ]:
        target.mkdir(parents=True, exist_ok=True)

    if args.input:
        process_package(args.input, args)
        return

    source_dir = workspace_path(args.source_dir)
    package_dirs = list(iter_source_packages(source_dir))
    if not package_dirs:
        raise ValueError(f"No suspicion-data packages found under: {source_dir}")

    completed = 0
    skipped = 0
    failed = 0
    for index, package_dir in enumerate(package_dirs, start=1):
        print("")
        print(f"=== [{index}/{len(package_dirs)}] {package_dir.name} ===")
        try:
            status = process_package(str(package_dir), args)
            if status == "skipped":
                skipped += 1
            else:
                completed += 1
        except Exception as error:
            failed += 1
            print(f"[error] {package_dir.name}: {error}")
            if not args.continue_on_error:
                raise

    print("")
    print(f"BigModel batch completed: {completed}")
    print(f"BigModel batch skipped: {skipped}")
    print(f"BigModel batch failed: {failed}")


if __name__ == "__main__":
    main()
