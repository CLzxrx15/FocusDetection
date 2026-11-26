#!/usr/bin/env python

import importlib.util
import json
import sys
from pathlib import Path


sys.dont_write_bytecode = True
WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
ORIGINAL_RUNNER_PATH = WORKSPACE_ROOT / "tools" / "mllm-review-runner.py"


def load_original_runner():
    spec = importlib.util.spec_from_file_location("ccc_mllm_review_runner", ORIGINAL_RUNNER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load original runner: {ORIGINAL_RUNNER_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = load_original_runner()


def build_user_prompt_no_rule_card(package_payload, suspicion):
    finding_id = runner.normalize_string(suspicion.get("findingId")) or runner.normalize_string(suspicion.get("suspicion-key"))
    rule_id = runner.normalize_string(suspicion.get("ruleId"))

    prompt_context = {
        "packageId": runner.normalize_string(package_payload.get("suspicions-id")),
        "problemType": runner.normalize_string(suspicion.get("suspicion-problemType")),
        "targetSuspicion": {
            "findingId": finding_id,
            "suspicion-key": runner.normalize_string(suspicion.get("suspicion-key")) or finding_id,
            "nodeId": runner.normalize_string(suspicion.get("nodeId")),
            "accessibilityId": runner.normalize_string(suspicion.get("accessibilityId")),
            "key": runner.normalize_string(suspicion.get("key")),
            "ruleId": rule_id,
            "type": runner.normalize_string(suspicion.get("type")),
            "bounds": runner.normalize_string(suspicion.get("bounds")),
            "origBounds": runner.normalize_string(suspicion.get("origBounds")),
            "ui_path": runner.normalize_string(suspicion.get("ui_path")),
        },
        "tree": suspicion.get("tree", {}),
        "code": suspicion.get("code", []),
    }

    return (
        "请只复核当前 findingId / suspicion-key，不要扩展到整页其他区域。\n"
        "红框图片就是当前 suspicion 的局部标注图。\n"
        "当前 suspicion 上下文如下：\n"
        f"{json.dumps(prompt_context, ensure_ascii=False, indent=2)}"
    )


def main():
    runner.build_user_prompt = build_user_prompt_no_rule_card
    runner.main()


if __name__ == "__main__":
    main()
