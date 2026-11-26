#!/usr/bin/env python

# 使用方式：
# 1. 一次处理主报告和全部默认实验报告目录：
#    python tools/backfill-final-report-code-addresses.py
#
#    默认目录包括：
#    - final-detection-report
#    - test/Experimental-Data/MLLM-by-aliyuncs-diff-model/kimi2.5/final-detection-report
#    - test/Experimental-Data/MLLM-by-aliyuncs-diff-model/qwen3-vl-32b-instruct/final-detection-report
#    - test/Experimental-Data/MLLM-by-aliyuncs-diff-model/qwen3-vl-235b-a22b-instruct/final-detection-report
#    - test/No-image-context/final-detection-report-no-image
#    - test/No-rule-card-prompt/final-detection-report-no-rule-card
#    - test/No-source-context/final-detection-report-no-code
#
# 2. 只预览报告、bundleName 和源码目录匹配结果，不写入文件：
#    python tools/backfill-final-report-code-addresses.py --dry-run
#
# 3. 只处理指定报告；--only 支持目录名或通配符，可重复传入：
#    python tools/backfill-final-report-code-addresses.py --only "ui_20260511_204851_000*"
#    python tools/backfill-final-report-code-addresses.py --only "ui_20260511_204851_000*" --only "ui_20260512_*"
#
# 4. 已经带 codeAddress 的报告默认也会重新生成；如需跳过：
#    python tools/backfill-final-report-code-addresses.py --skip-enriched
#
# 5. 只处理一个或多个自定义报告目录；--reports-dir 可重复传入。
#    一旦传入 --reports-dir，就不再扫描上面的默认目录：
#    python tools/backfill-final-report-code-addresses.py ^
#      --reports-dir <报告目录一> ^
#      --reports-dir <报告目录二> ^
#      --projects-json <项目索引.json>

import argparse
import fnmatch
import json
import subprocess
import sys
from pathlib import Path


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REPORTS_DIRS = (
    WORKSPACE_ROOT / "final-detection-report",
    WORKSPACE_ROOT / "test" / "Experimental-Data" /
    "MLLM-by-aliyuncs-diff-model" / "kimi2.5" / "final-detection-report",
    WORKSPACE_ROOT / "test" / "Experimental-Data" /
    "MLLM-by-aliyuncs-diff-model" / "qwen3-vl-32b-instruct" /
    "final-detection-report",
    WORKSPACE_ROOT / "test" / "Experimental-Data" /
    "MLLM-by-aliyuncs-diff-model" / "qwen3-vl-235b-a22b-instruct" /
    "final-detection-report",
    WORKSPACE_ROOT / "test" / "No-image-context" /
    "final-detection-report-no-image",
    WORKSPACE_ROOT / "test" / "No-rule-card-prompt" /
    "final-detection-report-no-rule-card",
    WORKSPACE_ROOT / "test" / "No-source-context" /
    "final-detection-report-no-code",
)
DEFAULT_PROJECTS_JSON = WORKSPACE_ROOT / "开源项目列表以及采集情况.json"
FINAL_REPORT_SCRIPT = WORKSPACE_ROOT / "tools" / "final-detection-report.py"
REPORT_JSON_NAME = "final-detection-report.json"
REPORT_DIR_SUFFIX = ".final-detection-report"


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Backfill source code addresses into existing final-detection-report "
            "directories by matching UI-tree bundleName values against the project index."
        )
    )
    parser.add_argument(
        "--reports-dir",
        action="append",
        default=[],
        metavar="DIR",
        help=(
            "Custom directory containing final detection report subdirectories. "
            "Can be repeated. When provided, replaces all built-in default directories."
        ),
    )
    parser.add_argument(
        "--projects-json",
        default=str(DEFAULT_PROJECTS_JSON),
        help="Project index JSON containing projectsByBundleName and 软件源码地址.",
    )
    parser.add_argument(
        "--only",
        action="append",
        default=[],
        metavar="PATTERN",
        help=(
            "Only process report directories matching this name or glob pattern. "
            "Can be repeated."
        ),
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Resolve and print all mappings without regenerating reports.",
    )
    parser.add_argument(
        "--skip-enriched",
        action="store_true",
        help="Skip reports whose summary already contains code-address statistics.",
    )
    parser.add_argument(
        "--fail-fast",
        action="store_true",
        help="Stop immediately when one report fails.",
    )
    return parser.parse_args()


def load_json(path, label):
    if not path.exists():
        raise FileNotFoundError(f"{label} does not exist: {path}")
    if not path.is_file():
        raise ValueError(f"{label} is not a file: {path}")
    with path.open("r", encoding="utf-8") as file:
        return json.load(file)


def ensure_directory(path, label):
    if not path.exists():
        raise FileNotFoundError(f"{label} does not exist: {path}")
    if not path.is_dir():
        raise ValueError(f"{label} is not a directory: {path}")


def normalize_string(value):
    if value is None:
        return ""
    return str(value).strip()


def resolve_recorded_path(value, label):
    path_text = normalize_string(value)
    if not path_text:
        raise ValueError(f'Existing report does not contain "{label}".')

    path = Path(path_text)
    if not path.is_absolute():
        path = WORKSPACE_ROOT / path
    path = path.resolve()

    if not path.exists():
        raise FileNotFoundError(f"{label} does not exist: {path}")
    if not path.is_file():
        raise ValueError(f"{label} is not a file: {path}")
    return path


def report_matches(report_dir_name, patterns):
    if not patterns:
        return True

    short_name = report_dir_name
    if short_name.endswith(REPORT_DIR_SUFFIX):
        short_name = short_name[:-len(REPORT_DIR_SUFFIX)]

    for pattern in patterns:
        if (
            fnmatch.fnmatchcase(report_dir_name, pattern) or
            fnmatch.fnmatchcase(short_name, pattern)
        ):
            return True
    return False


def report_is_enriched(report):
    summary = report.get("summary", {})
    return isinstance(summary, dict) and "codeAddressExactCount" in summary


def load_projects_by_bundle_name(projects_json_path):
    payload = load_json(projects_json_path, "Projects JSON")
    projects = payload.get("projectsByBundleName")
    if not isinstance(projects, dict):
        raise ValueError(
            'Projects JSON must contain an object field named "projectsByBundleName".'
        )

    for bundle_name, project in projects.items():
        if not isinstance(project, dict):
            raise ValueError(f'Project entry "{bundle_name}" must be an object.')
        recorded_bundle = normalize_string(project.get("bundleName"))
        if recorded_bundle and recorded_bundle != bundle_name:
            raise ValueError(
                f'Project key "{bundle_name}" does not match bundleName "{recorded_bundle}".'
            )
    return projects


def bundle_name_from_tree(tree_payload):
    if not isinstance(tree_payload, dict):
        return ""
    attributes = tree_payload.get("attributes")
    if not isinstance(attributes, dict):
        return ""
    return normalize_string(attributes.get("bundleName"))


def build_report_job(report_dir, projects_by_bundle_name):
    report_json_path = report_dir / REPORT_JSON_NAME
    report = load_json(report_json_path, "Existing final report JSON")
    input_payload = report.get("input", {})
    output_payload = report.get("output", {})
    if not isinstance(input_payload, dict):
        raise ValueError('Existing report field "input" must be an object.')
    if not isinstance(output_payload, dict):
        raise ValueError('Existing report field "output" must be an object.')

    rules_path = resolve_recorded_path(input_payload.get("rules"), "Rules JSON")
    mllm_path = resolve_recorded_path(input_payload.get("mllm"), "MLLM JSON")
    issues_image_path = resolve_recorded_path(
        input_payload.get("issuesImage"),
        "Issues-box image",
    )

    rules_payload = load_json(rules_path, "Rules JSON")
    input_tree_path = resolve_recorded_path(
        rules_payload.get("inputTree"),
        "UI tree referenced by rules.inputTree",
    )
    tree_payload = load_json(input_tree_path, "UI tree JSON")
    bundle_name = bundle_name_from_tree(tree_payload)
    if not bundle_name:
        raise ValueError(f'UI tree root has no "attributes.bundleName": {input_tree_path}')

    project = projects_by_bundle_name.get(bundle_name)
    if not isinstance(project, dict):
        raise KeyError(f'No project mapping found for bundleName "{bundle_name}".')

    source_root_text = normalize_string(project.get("软件源码地址"))
    if not source_root_text:
        raise ValueError(
            f'Project "{bundle_name}" does not contain a non-empty "软件源码地址".'
        )
    source_root = Path(source_root_text).resolve()
    ensure_directory(source_root, f'ETS source root for "{bundle_name}"')

    output_image_text = normalize_string(output_payload.get("suspicionBoxImage"))
    if output_image_text:
        output_image_path = Path(output_image_text)
        if not output_image_path.is_absolute():
            output_image_path = WORKSPACE_ROOT / output_image_path
        output_image_path = output_image_path.resolve()
    else:
        image_name = issues_image_path.name.replace(
            ".issues-box",
            ".suspicion-box",
        )
        output_image_path = (
            WORKSPACE_ROOT / "suspicion-box-images" / image_name
        ).resolve()

    return {
        "report": report,
        "reportDir": report_dir.resolve(),
        "reportJson": report_json_path.resolve(),
        "rules": rules_path,
        "mllm": mllm_path,
        "issuesImage": issues_image_path,
        "inputTree": input_tree_path,
        "bundleName": bundle_name,
        "projectName": normalize_string(project.get("软件名称")),
        "sourceRoot": source_root,
        "outputImage": output_image_path,
    }


def run_final_report(job):
    command = [
        sys.executable,
        str(FINAL_REPORT_SCRIPT),
        "--mllm",
        str(job["mllm"]),
        "--image",
        str(job["issuesImage"]),
        "--rules",
        str(job["rules"]),
        "--root",
        str(job["sourceRoot"]),
        "--image-out",
        str(job["outputImage"]),
        "--report-out",
        str(job["reportDir"]),
    ]
    result = subprocess.run(
        command,
        cwd=WORKSPACE_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if result.returncode != 0:
        details = normalize_string(result.stderr) or normalize_string(result.stdout)
        raise RuntimeError(
            f"final-detection-report failed with exit code {result.returncode}: "
            f"{details}"
        )

    regenerated = load_json(job["reportJson"], "Regenerated final report JSON")
    summary = regenerated.get("summary", {})
    return {
        "exact": summary.get("codeAddressExactCount", 0),
        "related": summary.get("codeAddressRelatedCount", 0),
        "unresolved": summary.get("codeAddressUnresolvedCount", 0),
    }


def discover_report_dirs(reports_dir, patterns):
    report_dirs = []
    for path in sorted(reports_dir.iterdir(), key=lambda item: item.name.lower()):
        if not path.is_dir():
            continue
        if not report_matches(path.name, patterns):
            continue
        if not (path / REPORT_JSON_NAME).is_file():
            continue
        report_dirs.append(path)
    return report_dirs


def unique_resolved_directories(values):
    directories = []
    seen = set()
    for value in values:
        path = Path(value).resolve()
        identity = str(path).casefold()
        if identity in seen:
            continue
        seen.add(identity)
        directories.append(path)
    return directories


def display_path(path):
    try:
        return path.resolve().relative_to(WORKSPACE_ROOT).as_posix()
    except ValueError:
        return str(path.resolve())


def main():
    args = parse_args()
    reports_dirs = unique_resolved_directories(
        args.reports_dir if args.reports_dir else DEFAULT_REPORTS_DIRS
    )
    projects_json_path = Path(args.projects_json).resolve()

    for reports_dir in reports_dirs:
        ensure_directory(reports_dir, "Reports directory")
    if not FINAL_REPORT_SCRIPT.is_file():
        raise FileNotFoundError(
            f"final-detection-report script does not exist: {FINAL_REPORT_SCRIPT}"
        )

    projects_by_bundle_name = load_projects_by_bundle_name(projects_json_path)
    report_groups = [
        {
            "root": reports_dir,
            "name": display_path(reports_dir),
            "reportDirs": discover_report_dirs(reports_dir, args.only),
        }
        for reports_dir in reports_dirs
    ]
    report_jobs = [
        (group, report_dir)
        for group in report_groups
        for report_dir in group["reportDirs"]
    ]
    if not report_jobs:
        print("No matching final detection reports were found.")
        return 0

    print("Reports directories:")
    for group in report_groups:
        print(f'  - {group["name"]}: {len(group["reportDirs"])} report(s)')
    print(f"Projects JSON: {projects_json_path}")
    print(f"Matching reports: {len(report_jobs)}")
    print(f"Mode: {'dry-run' if args.dry_run else 'write'}")
    print("")

    succeeded = 0
    skipped = 0
    failed = 0
    group_results = {
        group["name"]: {
            "succeeded": 0,
            "skipped": 0,
            "failed": 0,
        }
        for group in report_groups
    }

    for index, (group, report_dir) in enumerate(report_jobs, start=1):
        group_result = group_results[group["name"]]
        prefix = (
            f'[{index}/{len(report_jobs)}] '
            f'{group["name"]}/{report_dir.name}'
        )
        try:
            report = load_json(
                report_dir / REPORT_JSON_NAME,
                "Existing final report JSON",
            )
            if args.skip_enriched and report_is_enriched(report):
                skipped += 1
                group_result["skipped"] += 1
                print(f"{prefix} -> SKIP already enriched")
                continue

            job = build_report_job(report_dir, projects_by_bundle_name)
            mapping = (
                f'{job["bundleName"]} -> {job["projectName"] or "(unnamed project)"} '
                f'-> {job["sourceRoot"]}'
            )

            if args.dry_run:
                succeeded += 1
                group_result["succeeded"] += 1
                print(f"{prefix} -> READY {mapping}")
                continue

            result = run_final_report(job)
            succeeded += 1
            group_result["succeeded"] += 1
            print(
                f"{prefix} -> OK {mapping} "
                f'[exact={result["exact"]}, related={result["related"]}, '
                f'unresolved={result["unresolved"]}]'
            )
        except Exception as error:
            failed += 1
            group_result["failed"] += 1
            print(f"{prefix} -> FAILED {error}", file=sys.stderr)
            if args.fail_fast:
                break

    print("")
    print("Per-directory summary:")
    for group in report_groups:
        result = group_results[group["name"]]
        print(
            f'  - {group["name"]}: succeeded={result["succeeded"]}, '
            f'skipped={result["skipped"]}, failed={result["failed"]}'
        )
    print("")
    print(
        f"Completed: succeeded={succeeded}, skipped={skipped}, failed={failed}"
    )
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        raise SystemExit(130)
