#!/usr/bin/env python

import argparse
import datetime
import importlib.util
import json
import mimetypes
import os
import subprocess
import sys
from pathlib import Path


WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
ORIGINAL_RUNNER_PATH = WORKSPACE_ROOT / "tools" / "mllm-review-runner.py"
FINAL_REPORT_SCRIPT_PATH = WORKSPACE_ROOT / "tools" / "final-detection-report.py"

DEFAULT_MODEL = "qwen3-vl-235b-a22b-instruct"
DEFAULT_API_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
DEFAULT_SOURCE_DIR = WORKSPACE_ROOT / "suspicion-data"
DEFAULT_OUTPUT_ROOT = WORKSPACE_ROOT / "test" / "MLLM-by-aliyuncs"

MLLM_RESULTS_JSON_NAME = "mllm-results.json"
MLLM_RESULTS_JSONL_NAME = "mllm-results.jsonl"
MLLM_RESULTS_CSV_NAME = "mllm-results.csv"
FINAL_REPORT_JSON_NAME = "final-detection-report.json"


def load_original_runner():
    spec = importlib.util.spec_from_file_location("ccc_mllm_review_runner", ORIGINAL_RUNNER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load original runner: {ORIGINAL_RUNNER_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = load_original_runner()
_original_read_image_as_base64 = runner.read_image_as_base64


def read_image_as_data_url(image_path):
    mime_type, _ = mimetypes.guess_type(str(image_path))
    if not mime_type:
        mime_type = "image/png"
    image_base64 = _original_read_image_as_base64(image_path)
    return f"data:{mime_type};base64,{image_base64}"


runner.read_image_as_base64 = read_image_as_data_url


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Run the original mllm-review-runner with aliyuncs-compatible defaults, "
            "then build final-detection-report artifacts under test/MLLM-by-aliyuncs."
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
        help="DashScope API key. Defaults to environment variable DASHSCOPE_API_KEY.",
    )
    parser.add_argument(
        "--model",
        default=DEFAULT_MODEL,
        help=f"aliyuncs model name. Default: {DEFAULT_MODEL}",
    )
    parser.add_argument(
        "--api-url",
        default=DEFAULT_API_URL,
        help=f"OpenAI-compatible chat completions endpoint. Default: {DEFAULT_API_URL}",
    )
    parser.add_argument(
        "--retry",
        type=int,
        default=1,
        help="Extra retries after the first failed attempt. Default: 1",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=120,
        help="HTTP timeout in seconds. Default: 120",
    )
    parser.add_argument(
        "--temperature",
        type=float,
        default=0.1,
        help="Sampling temperature. Default: 0.1",
    )
    parser.add_argument(
        "--max-tokens",
        type=int,
        default=2048,
        help="Maximum response tokens. Default: 2048",
    )
    parser.add_argument(
        "--thinking",
        choices=["enabled", "disabled"],
        default="disabled",
        help="Whether to enable model reasoning mode. Default: disabled",
    )
    parser.add_argument(
        "--limit",
        type=int,
        help="Optional maximum number of suspicions to review per package.",
    )
    parser.add_argument(
        "--width",
        type=int,
        default=4,
        help="Rectangle stroke width forwarded to final-detection-report. Default: 4",
    )
    parser.add_argument(
        "--padding",
        type=int,
        default=12,
        help="Padding forwarded to final-detection-report. Default: 12",
    )
    parser.add_argument(
        "--space",
        choices=["auto", "bounds", "origBounds"],
        default="auto",
        help="Coordinate space forwarded to final-detection-report. Default: auto",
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


def ensure_file(path, label):
    if not path.exists():
        raise ValueError(f"{label} does not exist: {path}")
    if not path.is_file():
        raise ValueError(f"{label} is not a file: {path}")


def ensure_directory(path, label):
    if not path.exists():
        raise ValueError(f"{label} does not exist: {path}")
    if not path.is_dir():
        raise ValueError(f"{label} is not a directory: {path}")


def output_root(args):
    return Path(args.out_root).resolve()


def aliyuncs_suspicion_data_root(args):
    return output_root(args) / "suspicion-data"


def aliyuncs_suspicion_box_root(args):
    return output_root(args) / "suspicion-box-images"


def aliyuncs_final_report_root(args):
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


def aliyuncs_package_output_dir(args, package_name):
    return aliyuncs_suspicion_data_root(args) / package_name


def aliyuncs_box_output_path(args, package_name):
    processed_name = processed_name_from_package_name(package_name)
    screenshot_name = screenshot_name_from_processed_name(processed_name)
    return aliyuncs_suspicion_box_root(args) / f"{screenshot_name}.suspicion-box.png"


def aliyuncs_report_output_dir(args, package_name):
    processed_name = processed_name_from_package_name(package_name)
    return aliyuncs_final_report_root(args) / report_dir_name_from_processed_name(processed_name)


def completed_report_path(args, package_name):
    return aliyuncs_report_output_dir(args, package_name) / FINAL_REPORT_JSON_NAME


def payload_path_candidates(raw_path, package_dir):
    value = normalize_string(raw_path)
    if not value:
        return []
    path = Path(value)
    candidates = []
    if path.is_absolute():
        candidates.append(path)
    else:
        candidates.append((WORKSPACE_ROOT / path).resolve())
        candidates.append((package_dir / path).resolve())
    return candidates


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
    args.api_key = normalize_string(args.api_key or os.getenv("DASHSCOPE_API_KEY"))
    if not args.api_key:
        raise ValueError("Missing API key. Pass --api-key or set DASHSCOPE_API_KEY.")
    if args.retry < 0:
        raise ValueError("--retry must be 0 or greater.")
    if args.timeout < 1:
        raise ValueError("--timeout must be at least 1 second.")
    if args.max_tokens < 1:
        raise ValueError("--max-tokens must be at least 1.")
    if args.limit is not None and args.limit < 1:
        raise ValueError("--limit must be at least 1 when provided.")
    if args.width < 1:
        raise ValueError("--width must be at least 1.")
    if args.padding < 0:
        raise ValueError("--padding must be 0 or greater.")
    ensure_file(ORIGINAL_RUNNER_PATH, "Original mllm-review-runner")
    ensure_file(FINAL_REPORT_SCRIPT_PATH, "final-detection-report")


def run_mllm_review(input_path, package_output_dir, args):
    package_dir, suspicions_json_path = runner.resolve_input_package(input_path)
    package_payload = runner.load_json(suspicions_json_path)

    suspicions = package_payload.get("suspicions", [])
    if not isinstance(suspicions, list):
        raise ValueError('suspicions.json field "suspicions" must be an array.')
    if args.limit is not None:
        suspicions = suspicions[: args.limit]

    package_output_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for index, suspicion in enumerate(suspicions, start=1):
        if not isinstance(suspicion, dict):
            raise ValueError(f"Suspicion at index {index} is not an object.")
        result = runner.review_suspicion(index, suspicion, package_payload, package_dir, args)
        results.append(result)
        print(
            f'[{index}/{len(suspicions)}] {result["suspicionKey"]} '
            f'{result["ruleId"]} -> {result["decision"]} ({result["runnerStatus"]})'
        )

    summary = runner.summarize_results(results)
    output_payload = {
        "reviewId": f'{normalize_string(package_payload.get("suspicions-id"))}-{args.model}',
        "generatedAt": datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "input": {
            "packageDir": str(package_dir),
            "suspicionsJson": str(suspicions_json_path),
            "model": args.model,
            "apiUrl": args.api_url,
            "provider": "aliyuncs",
            "thinking": args.thinking,
            "temperature": args.temperature,
            "maxTokens": args.max_tokens,
            "retry": args.retry,
            "limit": args.limit if args.limit is not None else len(suspicions),
            "imageUrlMode": "data-url",
        },
        "summary": summary,
        "results": results,
    }

    json_path = package_output_dir / MLLM_RESULTS_JSON_NAME
    jsonl_path = package_output_dir / MLLM_RESULTS_JSONL_NAME
    csv_path = package_output_dir / MLLM_RESULTS_CSV_NAME
    runner.write_json(json_path, output_payload)
    runner.write_jsonl(jsonl_path, results)
    runner.write_csv(csv_path, results)

    print("")
    print(f"Package dir: {package_dir}")
    print(f"Reviewed suspicions: {len(results)}")
    print(f"True errors: {summary['trueErrorCount']}")
    print(f"False positives: {summary['falsePositiveCount']}")
    print(f"Uncertain: {summary['uncertainCount']}")
    print(f"Fallbacks: {summary['fallbackCount']}")
    print(f"aliyuncs JSON saved to: {json_path}")
    print(f"aliyuncs JSONL saved to: {jsonl_path}")
    print(f"aliyuncs CSV saved to: {csv_path}")

    return package_dir, package_payload, json_path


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
        "--width",
        str(args.width),
        "--padding",
        str(args.padding),
        "--space",
        args.space,
    ]
    subprocess.run(command, cwd=WORKSPACE_ROOT, check=True)

    ensure_file(image_out_path, "aliyuncs suspicion-box image")
    ensure_file(report_out_dir / FINAL_REPORT_JSON_NAME, "aliyuncs final detection report JSON")


def process_package(input_path, args):
    package_dir, suspicions_json_path = runner.resolve_input_package(input_path)
    package_name = package_name_from_dir(package_dir)
    report_json_path = completed_report_path(args, package_name)
    if report_json_path.is_file() and not args.force:
        print(f"[skip] {package_name}: final report already exists: {report_json_path}")
        return "skipped"

    package_payload = runner.load_json(suspicions_json_path)
    package_output_dir = aliyuncs_package_output_dir(args, package_name)
    mllm_json_path = package_output_dir / MLLM_RESULTS_JSON_NAME

    if mllm_json_path.is_file() and not args.force:
        print(f"[reuse] {package_name}: aliyuncs MLLM results already exist: {mllm_json_path}")
    else:
        _, package_payload, mllm_json_path = run_mllm_review(str(package_dir), package_output_dir, args)

    rules_path = resolve_rules_path(package_payload, package_dir, package_name)
    issues_image_path = resolve_issues_image_path(package_payload, package_dir, package_name)
    image_out_path = aliyuncs_box_output_path(args, package_name)
    report_out_dir = aliyuncs_report_output_dir(args, package_name)

    print("")
    print(f"[report] {package_name}")
    print(f"Rules: {rules_path}")
    print(f"MLLM: {mllm_json_path}")
    print(f"Issues image: {issues_image_path}")
    run_final_report(rules_path, mllm_json_path, issues_image_path, image_out_path, report_out_dir, args)
    print(f"aliyuncs suspicion-box image: {image_out_path}")
    print(f"aliyuncs final report: {report_out_dir / FINAL_REPORT_JSON_NAME}")
    return "completed"


def main():
    args = parse_args()
    validate_args(args)

    for target in [aliyuncs_suspicion_data_root(args), aliyuncs_suspicion_box_root(args), aliyuncs_final_report_root(args)]:
        target.mkdir(parents=True, exist_ok=True)

    if args.input:
        process_package(args.input, args)
        return

    source_dir = Path(args.source_dir).resolve()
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
    print(f"aliyuncs batch completed: {completed}")
    print(f"aliyuncs batch skipped: {skipped}")
    print(f"aliyuncs batch failed: {failed}")


if __name__ == "__main__":
    main()
