#!/usr/bin/env python

import importlib.util
import json
import os
import time
import urllib.request
from pathlib import Path


WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
ORIGINAL_RUNNER_PATH = WORKSPACE_ROOT / "tools" / "mllm-review-runner.py"
NO_IMAGE_NOTICE = (
    "本次是 No-image-context 消融实验：不会提供局部截图或任何 image_url。"
    "请只根据 rule card、tree、code 与节点字段判断，不要引用或假设可见图像证据。\n\n"
)


def load_original_runner():
    spec = importlib.util.spec_from_file_location("ccc_mllm_review_runner", ORIGINAL_RUNNER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load original runner: {ORIGINAL_RUNNER_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = load_original_runner()


def build_user_prompt_no_image(package_payload, suspicion):
    return NO_IMAGE_NOTICE + runner.build_user_prompt(package_payload, suspicion)


def call_mllm_without_image(api_url, api_key, model, system_prompt, user_prompt, timeout, temperature, max_tokens, thinking):
    messages = [
        {
            "role": "system",
            "content": system_prompt,
        },
        {
            "role": "user",
            "content": user_prompt,
        },
    ]

    payload = {
        "model": model,
        "messages": messages,
        "response_format": {"type": "json_object"},
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if thinking == "enabled":
        payload["thinking"] = {"type": "enabled"}

    request = urllib.request.Request(
        api_url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read().decode("utf-8")
    return json.loads(body)


def review_suspicion_no_image(index, suspicion, package_payload, package_dir, args):
    finding_id = runner.normalize_string(suspicion.get("findingId")) or runner.normalize_string(suspicion.get("suspicion-key"))
    suspicion_key = runner.normalize_string(suspicion.get("suspicion-key")) or finding_id
    node_id = runner.normalize_string(suspicion.get("nodeId")) or runner.normalize_string(suspicion.get("accessibilityId"))
    accessibility_id = runner.normalize_string(suspicion.get("accessibilityId"))
    source_key = runner.normalize_string(suspicion.get("key"))
    rule_id = runner.normalize_string(suspicion.get("ruleId"))

    user_prompt = build_user_prompt_no_image(package_payload, suspicion)
    max_attempts = args.retry + 1
    last_error = ""
    request_id = ""
    response_text = ""
    last_response_dump = ""

    for attempt in range(1, max_attempts + 1):
        started_at = time.perf_counter()
        try:
            response_payload = call_mllm_without_image(
                args.api_url,
                args.api_key,
                args.model,
                runner.SYSTEM_PROMPT,
                user_prompt,
                args.timeout,
                args.temperature,
                args.max_tokens,
                args.thinking,
            )
            latency_ms = round((time.perf_counter() - started_at) * 1000)
            request_id = runner.normalize_string(response_payload.get("id"))
            last_response_dump = json.dumps(response_payload, ensure_ascii=False)
            response_text = runner.extract_message_content(response_payload)
            parsed = json.loads(response_text)
            validated = runner.validate_judgment(parsed, suspicion_key, rule_id)
            return {
                "index": index,
                "findingId": finding_id,
                "suspicionKey": suspicion_key,
                "nodeId": node_id,
                "accessibilityId": accessibility_id,
                "key": source_key,
                "ruleId": rule_id,
                "problemType": runner.normalize_string(suspicion.get("suspicion-problemType")),
                "type": runner.normalize_string(suspicion.get("type")),
                "bounds": runner.normalize_string(suspicion.get("bounds")),
                "origBounds": runner.normalize_string(suspicion.get("origBounds")),
                "imagePath": "",
                "runnerStatus": "ok",
                "attemptCount": attempt,
                "latencyMs": latency_ms,
                "requestId": request_id,
                "decision": validated["decision"],
                "errorType": validated["errorType"],
                "severity": validated["severity"],
                "confidence": validated["confidence"],
                "evidence": validated["evidence"],
                "expectedFocus": validated["expectedFocus"],
                "repairAction": validated["repairAction"],
                "repairTargetKey": validated["repairTargetKey"],
                "repairSuggestion": validated["repairSuggestion"],
                "runnerError": "",
                "rawResponse": response_text,
            }
        except runner.REVIEW_ATTEMPT_ERRORS as error:
            last_error = str(error)

    fallback = runner.make_fallback_judgment(suspicion, last_error)
    return {
        "index": index,
        "findingId": finding_id,
        "suspicionKey": suspicion_key,
        "nodeId": node_id,
        "accessibilityId": accessibility_id,
        "key": source_key,
        "ruleId": rule_id,
        "problemType": runner.normalize_string(suspicion.get("suspicion-problemType")),
        "type": runner.normalize_string(suspicion.get("type")),
        "bounds": runner.normalize_string(suspicion.get("bounds")),
        "origBounds": runner.normalize_string(suspicion.get("origBounds")),
        "imagePath": "",
        "runnerStatus": "fallback_uncertain",
        "attemptCount": max_attempts,
        "latencyMs": 0,
        "requestId": request_id,
        "decision": fallback["decision"],
        "errorType": fallback["errorType"],
        "severity": fallback["severity"],
        "confidence": fallback["confidence"],
        "evidence": fallback["evidence"],
        "expectedFocus": fallback["expectedFocus"],
        "repairAction": fallback["repairAction"],
        "repairTargetKey": fallback["repairTargetKey"],
        "repairSuggestion": fallback["repairSuggestion"],
        "runnerError": last_error,
        "rawResponse": response_text or last_response_dump,
    }


def main():
    runner.review_suspicion = review_suspicion_no_image
    runner.main()


if __name__ == "__main__":
    main()
