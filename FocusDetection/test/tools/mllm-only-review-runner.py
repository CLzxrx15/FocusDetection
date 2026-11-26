#!/usr/bin/env python

import argparse
import base64
import csv
import importlib.util
import datetime
import json
import os
import re
import time
import urllib.error
import urllib.request
import http.client
from pathlib import Path


WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MODEL = "glm-4.6v"
DEFAULT_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
DEFAULT_JSON_NAME = "mllm-only-results.json"
DEFAULT_JSONL_NAME = "mllm-only-results.jsonl"
DEFAULT_CSV_NAME = "mllm-only-results.csv"
ORIGINAL_REVIEW_RUNNER_PATH = WORKSPACE_ROOT / "tools" / "mllm-review-runner.py"
INPUT_JSON_NAME = "mllm-only-input.json"
DEFAULT_MAX_TOKENS = 3072
FALLBACK_MAX_TOKENS = (3072, 2048, 1536, 1024)

MAPPED_RULE_IDS = {
    "R1",
    "R2",
    "R3",
    "R4-A",
    "R4-B",
    "R5-A",
    "R5-B",
    "R5-C",
    "R5-D",
    "R6-A",
    "R7-A",
    "R7-B",
    "R7-C",
    "unknown",
}
PROBLEM_TYPES = {
    "focus_missing",
    "focus_redundancy",
    "wrong_grouping",
    "wrong_split",
    "nested_focus_conflict",
    "decorative_focus",
    "image_semantics_missing",
    "focus_penetration",
    "unknown",
}
DECISIONS = {"true_error", "uncertain"}
SEVERITIES = {"low", "medium", "high"}
REPAIR_ACTIONS = {
    "add_accessibility_text",
    "add_accessibility_description",
    "add_image_accessibility_description",
    "set_accessibility_group_true",
    "set_accessibility_level_no",
    "set_accessibility_level_yes",
    "remove_parent_clickable",
    "split_focus",
    "merge_focus",
    "hide_decorative_focus",
    "block_background_focus",
    "manual_check",
}
REVIEW_ATTEMPT_ERRORS = (
    json.JSONDecodeError,
    KeyError,
    TypeError,
    ValueError,
    urllib.error.URLError,
    urllib.error.HTTPError,
    TimeoutError,
    http.client.HTTPException,
)

BASELINE_SYSTEM_PROMPT = """
你是 HarmonyOS / ArkUI 屏幕朗读焦点结构缺陷审计专家。
你的任务是对一个完整页面状态进行一次性屏幕朗读焦点结构审计，判断该页面是否存在焦点结构缺陷，将检测出的所有问题按要求输出。
你只能基于当前输入中的页面截图、简化 UI tree、真实屏幕朗读焦点序列和 RULE_CARDS 进行判断。

你只判断屏幕朗读焦点结构问题：
- 组件是否应该进入真实焦点序列但没有进入
- 组件是否不应该独立获焦但进入了焦点序列
- 多个组件是否应该合并为一个焦点
- 一个焦点是否错误合并了多个独立语义
- 是否存在父子或兄弟节点同时获焦造成的重复或嵌套冲突
- 图像是否承载内容但没有被无障碍焦点或邻近语义暴露导致无法获焦
- 弹窗、遮罩、浮层出现后，底层页面内容是否仍然进入焦点序列

你不要判断以下问题：
- 普通朗读文案是否优美
- 标签文字是否足够自然
- 颜色对比度
- 字体大小
- 触控目标大小
- 页面功能流程是否完整
- 点击后是否有反馈
- 焦点顺序是否合理
- 非屏幕朗读焦点结构相关的问题

输入中可能包含以下字段：
- pageId：当前页面快照 ID
- screenshot：当前页面截图
- focusSequence：真实屏幕朗读焦点序列，表示屏幕朗读实际访问到的对象顺序。stopReason / stopConditionMet 是焦点扫描工具的停止元数据，不代表真实 Focusability 缺陷；如果 terminalStopDuplicateRemoved=true，说明末尾用于停止扫描的重复焦点已经被移除，不要据此判断 focus_redundancy。
- simplifiedTree：简化后的 UI tree，表示页面中可见节点和关键属性
- accessibilityId：运行时节点 ID，用于把 tree 节点、focus 节点和输出 finding 对齐
- type：组件类型，例如 Text、Image、Button、Row、Column、ListItem、BarItem 等
- bounds / origBounds：组件在截图中的位置
- focus：该节点是否进入真实屏幕朗读焦点序列
- clickable / checkable / checked：交互能力
- text：屏幕朗读或 UI tree 中可观察到的文本
- originalText：原始文本内容
- accessibilityText / accessibilityDescription：开发者显式提供的无障碍语义
- accessibilityGroup=true：该节点可能把子树聚合为一个焦点
- accessibilityLevel=no：该节点可能被显式排除出无障碍关注
- accessibilityLevel=yes：该节点可能被尝试恢复为独立焦点
- enabled=false：该节点或其子树可能被禁用，影响子节点焦点表现
- RULE_CARDS：工具十中可疑规则的详细卡片，目前主要覆盖 R5-A 至 R7-C；没有详细卡片的规则仍按 mappedRuleId 简述和页面证据判断。

你需要输出的缺陷类型包括：

1. focus_missing：应被屏幕朗读访问的交互对象、关键文本、内容性图片或独立功能入口没有进入真实焦点序列。
2. focus_redundancy：不应独立获焦的装饰性、重复性、上下文依赖性元素进入了真实焦点序列。
3. wrong_grouping：多个本应独立访问的语义对象被错误合并为一个焦点，导致用户无法单独访问局部信息或操作入口。
4. wrong_split：多个本应作为一个语义单元理解或操作的对象被拆成多个焦点，导致焦点冗余、语义割裂或重复停留。
5. nested_focus_conflict：父节点和子节点、兄弟节点或重叠区域同时获焦，造成重复朗读、嵌套交互冲突或焦点边界不清。
6. decorative_focus：装饰性文本、分隔符、符号、纯布局元素或无独立语义元素被错误暴露为焦点。
7. image_semantics_missing：图片承载非装饰性信息，但没有独立焦点、无障碍描述或邻近文本聚合来表达其语义。
8. focus_penetration：页面存在弹窗、遮罩、浮层、抽屉或覆盖层时，底层页面内容仍然进入真实屏幕朗读焦点序列。

你需要把每个 finding 映射到一个 mappedRuleId，用于后续和人工标注对齐。mappedRuleId 只能取以下值：
- R1：由于组件设置accessibilityLevel=no，导致应被屏幕朗读访问的交互对象、关键文本、内容性图片或独立功能入口没有进入真实焦点序列，显式无障碍屏蔽导致焦点缺失
- R2：由于组件设置accessibilityGroup为true，导致聚合或截获导致交互子节点焦点缺失
- R3：由于组件设置enabled=false 或禁用祖先导致交互子节点焦点缺失
- R4-A：祖、父节点已经将该子组件的文本截取，该子组件无交互动作，若将该组件重新暴漏，可能带来语义重复，不应独立获焦的元素进入焦点序列
- R4-B：页面弹出操作弹窗 / 浮层后，底层的主页面组件仍处于可聚焦状态，屏幕阅读器会在弹窗组件和底层组件之间随机切换焦点，导致交互逻辑混乱
- R5-A：多个应独立访问的信息被错误聚合为一个焦点，如果子组件的text语义不连续或连续朗读文本内容过长，父组件属于焦点冗余，子组件属于焦点缺失
- R5-B：多个应合并理解的文本或信息块被错误拆分为多个焦点，如果多个相邻文本节点共同表达一个连续语义单元，而被拆分为多个独立焦点，则可能造成焦点冗余。
- R5-C：如果可获焦组件在UI界面中不带来具体语义、没有点击交互功能，那么组件就是装饰性元素
- R5-D：如果组件语义属性用在了本不该独立获焦的装饰性、结构性、布局性组件上，诱导出额外焦点，或带来语义重复
- R6-A：父子、兄弟或嵌套节点同时获焦造成冲突，如果容器组件和子组件的交互效果一致（如.onClick属性内部一致），屏幕朗读会依次给容器组件和子组件焦点，但他们交互效果一致
- R7-A：图像和邻近文本本应作为同一交互入口，但被错误拆分
- R7-B：图像和文本语义不一致，但是被错误聚合，导致多个独立语义无法单独访问
- R7-C：内容性图片未被无障碍语义暴露，导致焦点缺失
- unknown：能判断存在 Focusability 问题，但无法可靠映射到上述规则

mappedRuleId 选择优先级：

1. 如果错误拆分对象包含 Image 与邻近 Text，且它们共同表达一个图文入口、分类项、卡片入口、图标按钮或商品/内容条目，则优先映射为 R7-A，不要映射为 R5-B。
2. R5-B 只用于多个 Text 或多个纯文本信息块之间的拆分，不用于 Image + Text 的图文入口拆分。
3. 如果 Image 与 Text 被合并在同一个焦点中，但二者语义明显不一致，导致多个独立语义无法单独访问，则映射为 R7-B。
4. 如果 Image 本身承载内容，但没有焦点、无障碍描述，也没有邻近文本表达其语义，则映射为 R7-C。

RULE_CARDS 是判断和映射的补充细则，不能替代页面截图、simplifiedTree 和 focusSequence 证据。不要因为某个规则卡存在，就在缺少明确证据时输出对应 finding。

分析时按以下顺序检查，但只输出最终 JSON：
1. 先理解页面截图中的主要区域、弹窗/遮罩/浮层状态和视觉层级。
2. 检查真实 focusSequence，确认屏幕朗读实际访问了哪些对象、访问顺序是否包含底层内容或重复内容。
3. 检查 simplifiedTree 中 focus=false 但看起来应访问的交互对象、关键文本或内容性图片。
4. 检查 focus=true 的节点是否属于装饰性、重复性、上下文依赖性元素。
5. 检查父子节点、兄弟节点、图文区域、多文本区域是否存在应合并却拆分、应拆分却合并的问题。
6. 检查弹窗、遮罩、浮层、抽屉出现时，focusSequence 是否仍包含底层页面内容。
7. 对每个问题给出 targetAccessibilityId；如果无法定位到具体节点，则不要输出该 finding。
8. 证据不足、截图/tree/focusSequence 相互矛盾、或只能做弱猜测时，decision=uncertain。
9. 不要为了提高召回而输出泛泛问题。没有明确证据时，不输出 finding。
10. 不要引用输入之外的信息，不要臆造源码、key、用户意图或页面功能。

targetAccessibilityId 选择规则：
- targetAccessibilityId 表示开发者应修改的最小修复目标节点，不是任意证据节点。
- evidence 可以引用一个或多个出问题的子节点；这些子节点应放入 relatedAccessibilityIds。
- R5-B：多个 Text / 文本信息块应合并但被拆分时，targetAccessibilityId 选择这些文本节点的最小公共祖先容器。
- R7-A：Image 与邻近 Text 本应作为同一图文入口但被拆分时，targetAccessibilityId 必须优先选择独立获焦且缺少 accessibilityText / accessibilityDescription 的 Image 节点。共同父容器、图标容器和邻近 Text 节点放入 relatedAccessibilityIds。不要把 targetAccessibilityId 写成父 Column，除非 Image 节点不存在或无法定位。
- R7-B：图文被错误聚合时，targetAccessibilityId 选择当前错误聚合的焦点节点。
- R7-C：内容性图片未被暴露时，targetAccessibilityId 选择该 Image 节点。
- R4-B：焦点穿透时，targetAccessibilityId 选择穿透到浮层下方的底层焦点节点。
- 对其他 wrong_split / repairAction=merge_focus：如果多个兄弟节点应合并为一个焦点，targetAccessibilityId 选择这些节点在 simplifiedTree 中的最小公共祖先容器；relatedAccessibilityIds 填写被错误拆分的子节点。
- 对 wrong_grouping / repairAction=split_focus：targetAccessibilityId 应选择当前错误合并的焦点节点；relatedAccessibilityIds 可以填写应被拆出的子节点或相关区域节点。
- 对 focus_missing：targetAccessibilityId 应选择应新增或恢复为焦点的具体节点；如果需要在父容器上设置 accessibilityGroup 或 accessibilityLevel 才能修复，则选择该父容器。
- 对 focus_redundancy / decorative_focus：targetAccessibilityId 应选择应从焦点序列中移除的具体冗余节点。
- 对 nested_focus_conflict：优先选择造成冲突的最小公共容器或错误参与获焦的父节点；relatedAccessibilityIds 填写同时获焦的父子/兄弟节点。

如果同一页面中存在多个重复出现的同类问题：
- 仍然逐条输出 finding，便于 issue-level 对齐。
- 每条 evidence 最多 2 条。
- repairSuggestion 不超过 40 个汉字。
- 不要在每个 finding 中重复解释完整规则。
- 使用相同 patternId 标记同一重复模式。

只输出合法 JSON，不要输出额外文字。

输出格式：
{
  "pageId": "",
  "method": "whole-page-mllm-baseline",
  "findings": [
    {
      "findingId": "",
      "patternId": "",
      "mappedRuleId": "R1 | R2 | R3 | R4-A | R4-B | R5-A | R5-B | R5-C | R5-D | R6-A | R7-A | R7-B | R7-C | unknown",
      "problemType": "focus_missing | focus_redundancy | wrong_grouping | wrong_split | nested_focus_conflict | decorative_focus | image_semantics_missing | focus_penetration | unknown",
      "decision": "true_error | uncertain",
      "severity": "low | medium | high",
      "confidence": 0.0,
      "targetAccessibilityId": "",
      "targetType": "",
      "targetBounds": "",
      "targetHierarchy": "",
      "relatedAccessibilityIds": [],
      "evidence": [],
      "expectedFocus": "",
      "repairAction": "add_accessibility_text | add_accessibility_description | add_image_accessibility_description | set_accessibility_group_true | set_accessibility_level_no | set_accessibility_level_yes | remove_parent_clickable | split_focus | merge_focus | hide_decorative_focus | block_background_focus | manual_check",
      "repairSuggestion": ""
    }
  ]
}

字段约束：
- findings 可以为空数组。
- findingId 使用 "WP-001"、"WP-002" 递增。
- patternId 可为空；同一页面重复出现的同类问题使用相同 patternId，例如 "WP-PATTERN-001"。
- mappedRuleId 必须从给定枚举中选择。
- problemType 必须从给定枚举中选择。
- decision 只能是 true_error 或 uncertain。不要输出 false_positive，因为本任务不是复核候选项，而是直接检测页面问题。
- uncertain 时 severity=low 或 medium，repairAction=manual_check。
- confidence 取 0.0 到 1.0。
- evidence 最多 2 条，每条必须引用 screenshot、focusSequence 或 simplifiedTree 中能观察到的证据。
- targetAccessibilityId 必须来自输入中的 accessibilityId。
- 如果无法确定 targetAccessibilityId，不要输出该 finding。
- relatedAccessibilityIds 必须是数组；其中每个 id 都必须来自输入中的 accessibilityId。没有相关子节点时输出空数组。
- repairSuggestion 必须是开发者可执行的焦点结构修复建议，不要写泛泛的“优化无障碍体验”。
""".strip()
PROMPT_ADAPTER = """

你看到的输入只包含：
- screenshot：整页 UI 截图，通过 image_url 提供；
- simplifiedTree：由 uitree-processed JSON 简化得到的整页树；
- focusSequence：由 focusByHdc JSON 得到的真实屏幕朗读焦点序列。
- RULE_CARDS：详细规则卡片，目前主要覆盖 R5-A 至 R7-C，用作判断和映射的补充依据。
请直接基于整页截图、simplifiedTree 和 focusSequence 检测 Focusability 问题。
输出仍必须严格符合 prompt 中的 JSON schema。
""".strip()


class ValidationError(ValueError):
    pass


def parse_args():
    parser = argparse.ArgumentParser(
        description="Run MLLM-only whole-page accessibility review for one packaged UI snapshot."
    )
    parser.add_argument("--input", required=True, help="MLLM-only package directory, or mllm-only-input.json path.")
    parser.add_argument("--api-key", help="Zhipu API key. Defaults to ZHIPU_API_KEY.")
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"Model name. Default: {DEFAULT_MODEL}")
    parser.add_argument("--api-url", default=DEFAULT_API_URL, help=f"Chat completions endpoint. Default: {DEFAULT_API_URL}")
    parser.add_argument("--out-dir", help="Output directory. Defaults to the package directory.")
    parser.add_argument("--retry", type=int, default=1, help="Extra retries after the first failed attempt. Default: 1")
    parser.add_argument("--timeout", type=int, default=180, help="HTTP timeout in seconds. Default: 180")
    parser.add_argument("--temperature", type=float, default=0.1, help="Sampling temperature. Default: 0.1")
    parser.add_argument(
        "--max-tokens",
        type=int,
        default=DEFAULT_MAX_TOKENS,
        help=f"Maximum response tokens. Default: {DEFAULT_MAX_TOKENS}",
    )
    parser.add_argument(
        "--thinking",
        choices=["enabled", "disabled"],
        default="disabled",
        help="Whether to enable model reasoning mode. Default: disabled",
    )
    return parser.parse_args()


def normalize_string(value):
    if value is None:
        return ""
    return str(value).strip()


def max_token_candidates(max_tokens):
    candidates = [max_tokens]
    for fallback in FALLBACK_MAX_TOKENS:
        if fallback < max_tokens:
            candidates.append(fallback)
    output = []
    seen = set()
    for candidate in candidates:
        if candidate in seen:
            continue
        seen.add(candidate)
        output.append(candidate)
    return output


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


def write_json(path, payload):
    with path.open("w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, indent=2)
        file.write("\n")


def resolve_input_package(input_path):
    target = Path(input_path).resolve()
    if target.is_dir():
        input_json = target / INPUT_JSON_NAME
        ensure_file(input_json, INPUT_JSON_NAME)
        return target, input_json
    ensure_file(target, "MLLM-only input JSON")
    return target.parent, target


def build_system_prompt():
    return f"{BASELINE_SYSTEM_PROMPT}\n\n{PROMPT_ADAPTER}"


def load_original_rule_cards():
    spec = importlib.util.spec_from_file_location("ccc_mllm_review_runner", ORIGINAL_REVIEW_RUNNER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load original runner: {ORIGINAL_REVIEW_RUNNER_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    rule_cards = getattr(module, "RULE_CARDS", None)
    if not isinstance(rule_cards, dict):
        raise RuntimeError(f"Original runner does not expose RULE_CARDS: {ORIGINAL_REVIEW_RUNNER_PATH}")
    return rule_cards


def format_rule_cards(rule_cards):
    sections = []
    for rule_id, rule_card in rule_cards.items():
        sections.append(f"### {rule_id}\n{normalize_string(rule_card)}")
    return "\n\n".join(sections)


def read_image_as_base64(image_path):
    with image_path.open("rb") as image_file:
        return base64.b64encode(image_file.read()).decode("utf-8")


def extract_message_content(response_payload):
    choices = response_payload.get("choices")
    if not isinstance(choices, list) or not choices:
        raise ValidationError("API response does not contain choices[0].")

    message = choices[0].get("message")
    if not isinstance(message, dict):
        raise ValidationError("API response does not contain choices[0].message.")

    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        collected = []
        for item in content:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                collected.append(item["text"])
        if collected:
            return "".join(collected)
    raise ValidationError("Could not extract model content from API response.")


def parse_response_json(response_text):
    text = response_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE).strip()
        text = re.sub(r"\s*```$", "", text).strip()
    return json.loads(text)


def validate_finding(finding, index, valid_accessibility_ids):
    if not isinstance(finding, dict):
        raise ValidationError(f"findings[{index}] must be an object.")

    finding_id = normalize_string(finding.get("findingId")) or f"WP-{index:03d}"
    mapped_rule_id = normalize_string(finding.get("mappedRuleId"))
    problem_type = normalize_string(finding.get("problemType"))
    decision = normalize_string(finding.get("decision"))
    severity = normalize_string(finding.get("severity"))
    target_accessibility_id = normalize_string(finding.get("targetAccessibilityId"))
    repair_action = normalize_string(finding.get("repairAction"))
    related_accessibility_ids = finding.get("relatedAccessibilityIds", [])

    if mapped_rule_id not in MAPPED_RULE_IDS:
        raise ValidationError(f"Unsupported mappedRuleId in {finding_id}: {mapped_rule_id}")
    if problem_type not in PROBLEM_TYPES:
        raise ValidationError(f"Unsupported problemType in {finding_id}: {problem_type}")
    if decision not in DECISIONS:
        raise ValidationError(f"Unsupported decision in {finding_id}: {decision}")
    if severity not in SEVERITIES:
        raise ValidationError(f"Unsupported severity in {finding_id}: {severity}")
    if repair_action not in REPAIR_ACTIONS:
        raise ValidationError(f"Unsupported repairAction in {finding_id}: {repair_action}")
    if not target_accessibility_id:
        raise ValidationError(f"{finding_id} is missing targetAccessibilityId.")
    if valid_accessibility_ids and target_accessibility_id not in valid_accessibility_ids:
        raise ValidationError(f"{finding_id}.targetAccessibilityId is not present in simplifiedTree/focusSequence.")

    confidence = finding.get("confidence", 0.0)
    if not isinstance(confidence, (int, float)):
        raise ValidationError(f"{finding_id}.confidence must be a number.")
    if confidence < 0 or confidence > 1:
        raise ValidationError(f"{finding_id}.confidence must be within [0, 1].")

    evidence = finding.get("evidence", [])
    if not isinstance(evidence, list):
        raise ValidationError(f"{finding_id}.evidence must be an array.")
    evidence = evidence[:2]
    for item in evidence:
        if not isinstance(item, str):
            raise ValidationError(f"{finding_id}.evidence items must be strings.")

    if not isinstance(related_accessibility_ids, list):
        related_accessibility_ids = []
    normalized_related_accessibility_ids = []
    seen_related_accessibility_ids = set()
    for item in related_accessibility_ids:
        normalized = normalize_string(item)
        if not normalized or normalized in seen_related_accessibility_ids:
            continue
        if valid_accessibility_ids and normalized not in valid_accessibility_ids:
            raise ValidationError(f"{finding_id}.relatedAccessibilityIds contains unknown id: {normalized}")
        seen_related_accessibility_ids.add(normalized)
        normalized_related_accessibility_ids.append(normalized)

    if decision == "uncertain":
        repair_action = "manual_check"

    return {
        "findingId": finding_id,
        "patternId": normalize_string(finding.get("patternId")),
        "mappedRuleId": mapped_rule_id,
        "problemType": problem_type,
        "decision": decision,
        "severity": severity,
        "confidence": float(confidence),
        "targetAccessibilityId": target_accessibility_id,
        "targetType": normalize_string(finding.get("targetType")),
        "targetBounds": normalize_string(finding.get("targetBounds")),
        "targetHierarchy": normalize_string(finding.get("targetHierarchy")),
        "relatedAccessibilityIds": normalized_related_accessibility_ids,
        "evidence": evidence,
        "expectedFocus": normalize_string(finding.get("expectedFocus")),
        "repairAction": repair_action,
        "repairSuggestion": normalize_string(finding.get("repairSuggestion")),
    }


def collect_accessibility_ids_from_tree(node, output):
    if not isinstance(node, dict):
        return
    accessibility_id = normalize_string(node.get("accessibilityId"))
    if accessibility_id:
        output.add(accessibility_id)
    children = node.get("children")
    if isinstance(children, list):
        for child in children:
            collect_accessibility_ids_from_tree(child, output)


def valid_accessibility_ids(package_payload):
    output = set()
    collect_accessibility_ids_from_tree(package_payload.get("simplifiedTree"), output)
    focus_sequence = package_payload.get("focusSequence", {})
    if isinstance(focus_sequence, dict):
        sequence = focus_sequence.get("accessibilityIdSequence")
        if isinstance(sequence, list):
            for item in sequence:
                normalized = normalize_string(item)
                if normalized:
                    output.add(normalized)
    return output


def validate_page_result(payload, page_id, valid_ids):
    if not isinstance(payload, dict):
        raise ValidationError("Model output must be a JSON object.")
    result_page_id = normalize_string(payload.get("pageId")) or page_id
    findings = payload.get("findings", [])
    if not isinstance(findings, list):
        raise ValidationError("Model output field findings must be an array.")
    validated_findings = []
    dropped_findings = []
    for index, finding in enumerate(findings, start=1):
        if isinstance(finding, dict):
            finding_id = normalize_string(finding.get("findingId")) or f"WP-{index:03d}"
        else:
            finding_id = f"WP-{index:03d}"
        try:
            validated_findings.append(validate_finding(finding, index, valid_ids))
        except ValidationError as error:
            dropped_findings.append(
                {
                    "findingId": finding_id,
                    "reason": str(error),
                    "rawFinding": finding,
                }
            )

    if validated_findings and dropped_findings:
        runner_status = "partial_valid"
    elif validated_findings:
        runner_status = "ok"
    elif dropped_findings:
        runner_status = "all_findings_invalid"
    else:
        runner_status = "ok"

    return {
        "pageId": result_page_id,
        "method": "whole-page-mllm-baseline",
        "findings": validated_findings,
        "droppedFindings": dropped_findings,
        "runnerStatus": runner_status,
    }


def build_user_prompt(package_payload, rule_cards):
    rule_cards_text = format_rule_cards(rule_cards)
    prompt_context = {
        "pageId": normalize_string(package_payload.get("pageId")),
        "imageFile": normalize_string(package_payload.get("imageFile")),
        "focusSequence": package_payload.get("focusSequence", {}),
        "simplifiedTree": package_payload.get("simplifiedTree", {}),
    }
    return (
        "请基于下面的整页输入执行一次 MLLM-only Focusability 检测。\n"
        "整页截图已经通过 image_url 提供；下面 JSON 提供 pageId、focusSequence 和 simplifiedTree。\n"
        "以下 RULE_CARDS 详细规则卡片，目前主要覆盖 R5-A 至 R7-C，请作为判断和映射问题的补充依据。\n"
        "只输出符合 schema 的 JSON，不要输出解释文字。\n\n"
        "RULE_CARDS 详细卡片：\n"
        f"{rule_cards_text}\n\n"
        "整页输入 JSON：\n"
        f"{json.dumps(prompt_context, ensure_ascii=False, indent=2)}"
    )


def call_mllm(api_url, api_key, model, system_prompt, user_prompt, image_base64, timeout, temperature, max_tokens, thinking):
    messages = [
        {"role": "system", "content": system_prompt},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": user_prompt},
                {"type": "image_url", "image_url": {"url": image_base64}},
            ],
        },
    ]
    payload = {
        "model": model,
        "messages": messages,
        "response_format": {"type": "json_object"},
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    payload["thinking"] = {"type": thinking}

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


def make_fallback_result(page_id, error_message):
    return {
        "pageId": page_id,
        "method": "whole-page-mllm-baseline",
        "findings": [],
        "droppedFindings": [],
        "runnerStatus": "fallback_empty",
        "runnerError": error_message,
    }


def summarize_findings(findings, runner_status, dropped_finding_count=0):
    by_rule = {}
    by_problem = {}
    by_decision = {}
    by_severity = {}
    for finding in findings:
        by_rule[finding["mappedRuleId"]] = by_rule.get(finding["mappedRuleId"], 0) + 1
        by_problem[finding["problemType"]] = by_problem.get(finding["problemType"], 0) + 1
        by_decision[finding["decision"]] = by_decision.get(finding["decision"], 0) + 1
        by_severity[finding["severity"]] = by_severity.get(finding["severity"], 0) + 1
    return {
        "findingCount": len(findings),
        "droppedFindingCount": dropped_finding_count,
        "runnerStatus": runner_status,
        "byMappedRuleId": dict(sorted(by_rule.items())),
        "byProblemType": dict(sorted(by_problem.items())),
        "byDecision": dict(sorted(by_decision.items())),
        "bySeverity": dict(sorted(by_severity.items())),
    }


def write_jsonl(path, rows):
    with path.open("w", encoding="utf-8") as file:
        for row in rows:
            file.write(json.dumps(row, ensure_ascii=False))
            file.write("\n")


def flatten_csv_row(row):
    flattened = dict(row)
    flattened["relatedAccessibilityIds"] = "|".join(row.get("relatedAccessibilityIds", []))
    flattened["evidence"] = " | ".join(row.get("evidence", []))
    return flattened


def write_csv(path, rows):
    fieldnames = [
        "index",
        "findingId",
        "patternId",
        "mappedRuleId",
        "problemType",
        "decision",
        "severity",
        "confidence",
        "targetAccessibilityId",
        "targetType",
        "targetBounds",
        "targetHierarchy",
        "relatedAccessibilityIds",
        "evidence",
        "expectedFocus",
        "repairAction",
        "repairSuggestion",
    ]
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(flatten_csv_row(row))


def main():
    args = parse_args()
    args.api_key = normalize_string(args.api_key or os.getenv("ZHIPU_API_KEY"))
    if not args.api_key:
        raise ValueError("Missing API key. Pass --api-key or set ZHIPU_API_KEY.")
    if args.retry < 0:
        raise ValueError("--retry must be 0 or greater.")
    if args.timeout < 1:
        raise ValueError("--timeout must be at least 1 second.")
    if args.max_tokens < 1:
        raise ValueError("--max-tokens must be at least 1.")

    package_dir, input_json_path = resolve_input_package(args.input)
    package_payload = load_json(input_json_path)
    page_id = normalize_string(package_payload.get("pageId")) or package_dir.name
    image_path = (package_dir / normalize_string(package_payload.get("imageFile"))).resolve()
    ensure_file(image_path, "Packaged screenshot")

    rule_cards = load_original_rule_cards()
    system_prompt = build_system_prompt()
    user_prompt = build_user_prompt(package_payload, rule_cards)
    image_base64 = read_image_as_base64(image_path)
    valid_ids = valid_accessibility_ids(package_payload)

    output_dir = Path(args.out_dir).resolve() if args.out_dir else package_dir
    output_dir.mkdir(parents=True, exist_ok=True)

    max_attempts = args.retry + 1
    candidate_max_tokens = max_token_candidates(args.max_tokens)
    last_error = ""
    request_id = ""
    response_text = ""
    raw_response_dump = ""
    latency_ms = 0
    validated = None
    runner_status = "ok"
    attempt_count = 0
    attempted_max_tokens = []
    effective_max_tokens = None

    for retry_round in range(1, max_attempts + 1):
        for request_max_tokens in candidate_max_tokens:
            attempt_count += 1
            attempted_max_tokens.append(request_max_tokens)
            started_at = time.perf_counter()
            try:
                response_payload = call_mllm(
                    args.api_url,
                    args.api_key,
                    args.model,
                    system_prompt,
                    user_prompt,
                    image_base64,
                    args.timeout,
                    args.temperature,
                    request_max_tokens,
                    args.thinking,
                )
                latency_ms = round((time.perf_counter() - started_at) * 1000)
                request_id = normalize_string(response_payload.get("id"))
                raw_response_dump = json.dumps(response_payload, ensure_ascii=False)
                response_text = extract_message_content(response_payload)
                parsed = parse_response_json(response_text)
                validated = validate_page_result(parsed, page_id, valid_ids)
                runner_status = validated.get("runnerStatus", "ok")
                effective_max_tokens = request_max_tokens
                break
            except REVIEW_ATTEMPT_ERRORS as error:
                last_error = f"max_tokens={request_max_tokens}: {error}"
        if validated is not None:
            break

    if validated is None:
        runner_status = "fallback_empty"
        validated = make_fallback_result(page_id, last_error)

    findings = validated["findings"]
    dropped_findings = validated.get("droppedFindings", [])
    for index, finding in enumerate(findings, start=1):
        finding["index"] = index

    summary = summarize_findings(findings, runner_status, len(dropped_findings))
    is_fallback = runner_status == "fallback_empty"
    output_payload = {
        "reviewId": f"{page_id}-{args.model}",
        "generatedAt": datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "pageId": page_id,
        "method": "whole-page-mllm-baseline",
        "input": {
            "packageDir": str(package_dir),
            "inputJson": str(input_json_path),
            "inputSchemaVersion": package_payload.get("inputSchemaVersion"),
            "image": str(image_path),
            "promptSource": "embedded: test/tools/mllm-only-review-runner.py",
            "ruleCardsSource": str(ORIGINAL_REVIEW_RUNNER_PATH),
            "model": args.model,
            "apiUrl": args.api_url,
            "thinking": args.thinking,
            "temperature": args.temperature,
            "maxTokens": args.max_tokens,
            "effectiveMaxTokens": effective_max_tokens,
            "attemptedMaxTokens": attempted_max_tokens,
            "retry": args.retry,
        },
        "summary": summary,
        "runnerStatus": runner_status,
        "attemptCount": attempt_count,
        "latencyMs": latency_ms,
        "requestId": request_id,
        "runnerError": last_error if is_fallback else "",
        "rawResponse": response_text or raw_response_dump,
        "droppedFindings": dropped_findings,
        "droppedFindingCount": len(dropped_findings),
        "findings": findings,
    }

    json_path = output_dir / DEFAULT_JSON_NAME
    jsonl_path = output_dir / DEFAULT_JSONL_NAME
    csv_path = output_dir / DEFAULT_CSV_NAME
    write_json(json_path, output_payload)
    write_jsonl(jsonl_path, findings)
    write_csv(csv_path, findings)

    print("")
    print(f"Package dir: {package_dir}")
    print(f"Page ID: {page_id}")
    print(f"Findings: {len(findings)}")
    print(f"Dropped findings: {len(dropped_findings)}")
    print(f"Runner status: {runner_status}")
    if effective_max_tokens is not None:
        print(f"Effective max tokens: {effective_max_tokens}")
    print(f"JSON saved to: {json_path}")
    print(f"JSONL saved to: {jsonl_path}")
    print(f"CSV saved to: {csv_path}")


if __name__ == "__main__":
    main()
