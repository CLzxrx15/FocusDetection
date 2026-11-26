#!/usr/bin/env python

import argparse
import base64
import csv
import datetime
import json
import os
import time
import urllib.error
import urllib.request
import http.client
from pathlib import Path


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MODEL = "glm-4.6v"
DEFAULT_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
DEFAULT_JSON_NAME = "mllm-results.json"
DEFAULT_JSONL_NAME = "mllm-results.jsonl"
DEFAULT_CSV_NAME = "mllm-results.csv"

DECISIONS = {"true_error", "false_positive", "uncertain"}
ERROR_TYPES = {
    "focus_redundancy",
    "focus_missing",
    "wrong_grouping",
    "wrong_split",
    "nested_focus_conflict",
    "decorative_focus",
    "image_semantics_missing",
    "none",
    "unknown",
}
SEVERITIES = {"none", "low", "medium", "high"}
REPAIR_ACTIONS = {
    "add_accessibility_text",
    "add_accessibility_description",
    "add_image_accessibility_description",
    "set_accessibility_group_true",
    "set_accessibility_level_no",
    "set_accessibility_level_yes",
    "remove_parent_clickable",
    "split_focus",
    "keep_current",
    "manual_check",
}

SYSTEM_PROMPT = """
你是 HarmonyOS / ArkUI 屏幕朗读焦点问题复核专家。

你的任务是复核规则系统召回的单个 suspicion，判断红框区域是否真实存在焦点错误。你不是全页面检测器，不要重新扫描整页；只分析当前 findingId / suspicion-key 对应节点、局部 tree、相关 code 和标注图片。

你只判断焦点结构问题：
- 组件是否应该获焦
- 组件是否不该获焦
- 多个组件是否应该合并为一个焦点
- 一个焦点是否错误合并了多个独立语义
- 是否存在父子嵌套交互冲突

字段含义：
- focus：规则系统推断的当前节点是否可获焦
- clickable / checkable / checked：交互能力
- text：如果组件accessibilityText为空，则text字段记录了当无障碍焦点聚焦到组件时播报的无障碍朗读内容（仅有clickable=true聚合得容器除外）
- originalText：原始文本内容
- accessibilityText / accessibilityDescription：无障碍语义，当无障碍焦点聚焦到组件时播报的无障碍朗读内容
- accessibilityGroup=true：可能聚合子节点焦点
- accessibilityLevel=no：显式排除无障碍关注
- accessibilityLevel=yes：尝试恢复独立焦点
- intercepted[0]：祖先 enabled=false 截获
- intercepted[1]：祖先 accessibilityGroup=true 截获
- intercepted[2]：祖先 clickable=true 截获

分析时按以下顺序检查，但只输出最终 JSON：
1. 定位目标节点及其关键属性。
2. 检查目标节点、一代子节点、二代子节点的 focus / clickable / text / accessibility 属性分布。
3. 结合图片判断红框区域的视觉语义：独立组件、组合组件、图文单元、多文本信息块、装饰元素或父子嵌套交互区。
4. 对照当前 ruleId 规则卡片判断焦点结构是否合理。
5. 只判断焦点结构，不把普通朗读文案优化当作焦点错误。
6. 证据不足或 tree / image / code 相互矛盾时，decision=uncertain。

只输出合法 JSON，不要输出额外文字。

格式：
{
  "suspicionKey": "",
  "ruleId": "",
  "decision": "true_error | false_positive | uncertain",
  "errorType": "focus_redundancy | focus_missing | wrong_grouping | wrong_split | nested_focus_conflict | decorative_focus | image_semantics_missing | none | unknown",
  "severity": "none | low | medium | high",
  "confidence": 0.0,
  "evidence": [],
  "expectedFocus": "",
  "repairAction": "add_accessibility_text | add_accessibility_description | add_image_accessibility_description | set_accessibility_group_true | set_accessibility_level_no | set_accessibility_level_yes | remove_parent_clickable | split_focus | keep_current | manual_check",
  "repairTargetKey": "",
  "repairSuggestion": ""
}

false_positive 时 errorType=none、severity=none、repairAction=keep_current。
uncertain 时 errorType=unknown、repairAction=manual_check。
evidence 最多 3 条。
""".strip()

RULE_CARDS = {
    "R5-A": """
R5-A：文本聚合边界可疑

规则含义：
父节点可获焦，且父节点是 accessibilityGroup=true 或 clickable=true；父节点自身缺少 accessibilityText / accessibilityDescription；子节点中至少有两个带 text 或 accessibilityText 的节点。

你需要判断：
- 多个文本是否属于同一个语义对象，且多个文本聚合字数是否过多。
  - 如果它们共同描述一个卡片、一个列表项、一个地址、一个商品、一个按钮说明，在聚合文本不多的情况下,则聚合成一个焦点通常合理。
  - 如果它们是彼此独立的信息项、独立操作项、独立表单项，则聚合成一个焦点是错误。
- 如果视觉上是一个完整条目，且文本之间关系紧密，但是聚合的文本内容过多，如果不好确定，就判uncertain。
- 聚合后的信息是否过长或过于复杂，导致用户无法一次性理解或需要反复访问局部信息。
- 聚合后是否破坏了用户对局部信息的重新访问能力，例如用户想再单独听最后一个text，但被迫听过多的前置内容。

常见真实错误：
- 聚合后信息过载，用户无法一次性理解。
- 聚合后文本内容过多，用户想再听一遍最后一个text，需要听过多的前置内容。
- 多个互不相关文本被一个父焦点合并。
- 父节点点击区域过大，吞掉了子文本或子操作的独立语义。
- 聚合文本顺序与视觉阅读顺序明显不一致。

常见误报：
- 卡片标题、副标题、状态文本本来就应该合并朗读。
- 地址、标签、说明文字本来共同描述同一对象。
- 父节点是明确的列表项或卡片容器，子文本没有独立交互含义。
- 聚合文本简短且用户一次性理解没有困难。
- 对局部信息的重新访问成本没有明显增加。
""".strip(),
    "R5-B": """
R5-B：文本离散聚焦 / 文本聚合边界可疑

规则含义：
父节点不可获焦、不是 group、也不可点击，但第一代子节点中至少有两个“带文本且可获焦但不可点击”的子节点。

你需要判断：
- 第一代子节点中的多个文本在视觉上是否明显属于同一个信息块。
- 第一代子节点中如果多个 Text 分别 focus=true，但它们只是一个卡片/列表项/地址/标题组的组成部分，则可能存在焦点冗余或应聚合。
- 第一代子节点中如果多个文本确实是独立信息，需要用户逐项听取，则不应判错。
- 第一代子节点中如果其中有隐藏文本、透明文本、占位文本、布局用文本，要特别检查它是否不该获焦。

常见真实错误：
- 一个卡片中的标题、地点、描述被拆成多个无交互焦点，导致屏幕朗读路径冗余。
- 同一短语被拆成多个焦点。
- 视觉上是一个整体信息组，但焦点过细。

常见误报：
- 第一代子节点中的多个文本是表格、列表、设置项、字段值等独立信息。
- 第一代子节点中的多个文本，用户需要逐项理解这些文本。
- 父容器本身没有清晰聚合语义。
""".strip(),
    "R5-C": """
R5-C：装饰性文本误参与焦点

规则含义：
Text 自身可获焦、不可点击、无 accessibilityText / accessibilityDescription，且 text 不包含字母、数字或其他有语义字符。

你需要判断：
- 该文本是否只是分隔符、竖线、短横线、圆点、箭头、装饰符号。
- 如果是纯装饰，通常应判定为真实焦点冗余。
- 如果符号承担明确语义，例如评分星级、货币符号、数学符号、必填标记、状态符号，则不应直接判错，需要看图片语境。

常见真实错误：
- “|”、“-”、“·”、“/” 等分隔符单独获得焦点。
- 视觉装饰线、占位符被屏幕朗读聚焦。

常见误报：
- 星级评分、勾选状态、货币符号、必填星号等具有真实语义的符号。
""".strip(),
    "R5-D": """
R5-D：语义属性诱导的额外焦点可疑

规则含义：
当前节点 focus=true，clickable!=true，text 和 originalText 均为空，但 accessibilityText 或 accessibilityDescription 非空。该节点可能因为开发者设置了无障碍语义属性而获得了屏幕朗读焦点，需要判断这个焦点是否真实必要。

你需要判断：
这个给场景分两种情况：
- 第一类accessibilityText 或 accessibilityDescription属性值无具体语义。
    - 如果该节点是否只是装饰性元素、分割线、背景容器、布局容器、占位图、无意义图标或纯视觉修饰，通常是真实焦点冗余。
    - 如果该节点没有独立信息价值、没有独立操作含义，却因为 accessibilityText/accessibilityDescription 获得焦点，通常是真实焦点冗余。
    - 如果该节点虽然不可点击，但承载了用户必须知道的信息，例如状态图标、评分图标、头像、商品图片、警告图标、二维码、验证码、图表、空状态插图等，则不应直接判错。
- 第二类accessibilityText 或 accessibilityDescription有具体语义，这时需要通过数据中的 局部 tree 查看子组件。
    - 如果子组件没有 text 或 accessibilityText，或者子组件虽然有 text 或 accessibilityText，但它们的语义与父节点有明显区别或补充关系，那么父节点的焦点通常是合理的。
    - 如果子组件有 text 或 accessibilityText，且它们的语义与父节点不存在明显区别或补充关系。
- 如果图片或局部 tree 无法确认该元素是否有独立信息价值，输出 uncertain。

常见真实错误：
- 分割线、装饰背景、布局容器设置了无具体语义的accessibilityText/accessibilityDescription 后获得焦点。
- 无意义图标设置了“Description”“icon”“图片”等泛化无具体语义描述导致单独获焦。
- 空容器、占位容器、纯视觉修饰组件被无具体语义属性诱导成焦点。
- 父组件设置的accessibilityText/accessibilityDescription 有具体语义。但子组件也有 text 或 accessibilityText，且它们的语义与父节点没有明显区别或补充关系，导致父子焦点冗余。

常见误报：
- 非点击 Image 承载关键内容，例如商品图、头像、状态图、警告图、二维码、图表，设置有具体语义的accessibilityText 或 accessibilityDescription有助于用户理解。
- 不可点击状态标识需要被屏幕朗读感知，例如“已认证”“会员”“风险提示”“库存不足”等图标需要有具体语义的accessibilityText 或 accessibilityDescription。
- accessibilityDescription 虽然让组件获焦，但该组件确实是页面信息理解所必需。
- 父组件设置的accessibilityText/accessibilityDescription 有具体语义，且子组件虽然有 text 或 accessibilityText，但它们的语义与父节点有明显区别或补充关系。

""".strip(),
    "R6-A": """
R6-A：父子嵌套交互可疑

规则含义：
当前节点 clickable=true，且一到二代后代中至少有一个 clickable=true 的节点；当前节点自身缺少 accessibilityText 和 accessibilityDescription。

你需要分析数据中的code部分，分析节点的交互函数或事件处理逻辑，判断：
- 父节点和子节点是否代表同一个操作。
  - 如果父子点击执行同一件事，可能是重复交互或重复焦点。
  - 如果父节点代表“进入详情”，子节点代表“收藏/删除/开关/输入”等不同操作，则嵌套交互可能合理。

常见真实错误：
- 父子点击动作带来的效果相同或高度等价，比如code部分看到父与子节点的点击函数（交互函数）一样；
- 父焦点和子焦点表达同一个功能，造成重复焦点；
- 父子焦点顺序会让用户误以为存在两个不同功能，但实际触发同一结果；

常见误报：
- 列表项整体可点击进入详情，右侧独立按钮执行不同操作，且焦点边界清楚。
- 父子交互在视觉和语义上明显不同。
""".strip(),
    "R7-A": """
R7-A：图文拆分交互可疑

规则含义：
当前目标节点是 Image 组件，且 focus=true，clickable=true，同时 accessibilityText 和 accessibilityDescription 均为空。该组件在没有无障碍语义标注的情况下依旧能够独立获焦，说明它作为独立焦点参与了屏幕朗读流程。此时需要结合图片判断：该 Image 附近是否存在与其语义一致或高度相关的文本内容，如果存在，则该图像焦点可能不应独立存在，而应与邻近文本合并为一个完整语义单元。

判断重点：
1. 结合 UI 图片，判断红框 Image 附近是否存在与图片语义一致、相互说明或共同表达同一对象的文本。
2. 结合image的点击效果，考虑合并操作是否合理，是否会带来歧义。
3. 如果 Image 与邻近文本共同构成一个完整语义单元（如图标+标签、商品图+商品名、头像+用户名、封面图+标题、功能图标+文字说明），则该 Image 单独获焦通常属于真实焦点错误，倾向判为错误拆分或焦点冗余。
4. 如果 Image 本身承载独立关键信息，即使周围有文本，也仍可能需要独立获焦，例如地图缩略图、图表、二维码、验证码、状态示意图、独立功能图标等，此时不应直接判错。
5. 如果邻近文本与该 Image 在语义上无明显对应关系，或图片与文本分别表达不同对象，则不判为该类问题。
6. 如果仅凭局部 tree 和图片无法确认图片语义与邻近文本是否一致，输出 uncertain。

常见真实错误：
- 图标旁已有文字标签，但图标仍单独成为焦点。
- 商品图片独立获焦，旁边商品名称也独立获焦，造成重复访问。
- 头像独立获焦，旁边用户名独立获焦，二者本应作为一个整体理解。
- 封面图独立获焦，标题文本独立获焦，用户被迫重复滑动。

常见误报：
- Image 虽无 accessibilityText / accessibilityDescription，但本身确实是独立信息对象。
- 邻近文本与图片只是空间上接近，语义上并不对应。
- 图片和文本分别承担不同功能或不同阅读目标。
""".strip(),
    "R7-B": """
R7-B：图文合并交互可疑

规则含义：
当前节点可点击且可获焦；一到二代后代中有一个或多个 Image，并且有一个或多个 Text；当前节点没有 accessibilityText；至少存在一个非可点击且没有 accessibilityText 的 Image；至少存在一个非可点击且 text 非空的 Text。

你需要判断：
- 当前节点作为图文整体按钮/列表项是否合理。
- 如果当前节点点击行为明确，Text 是可见标签，Image 是装饰图标，则当前节点合并获焦通常合理，不一定是错误。
- 当前节点的聚合文本内容和子节点中image组件的语义和当前节点在code代码中的交互逻辑是否一致。
- 当前节点聚合文本内容由text组件的text属性聚合构成，如果这个聚合文本内容能够清晰表达当前节点的点击行为和语义，且与图片语义一致，则通常不判为错误。
- 如果当前节点聚合文本内容与图像语义不一致，但是节点在code代码中的交互逻辑与图像语义大概率一致，才判为真实错误。
- 当前节点聚合文本内容是否和图片语义存在矛盾，例如文本表达是“设置”，但图片是一个向左箭头等，在code代码中节点是写的返回的点击逻辑，这种明显的语义不一致通常倾向判为错误。

常见真实错误：
- Image 承载重要信息但没有 accessibilityText，父节点也没有补充描述。
- Text 不能表达父节点点击行为，例如只写“详情”、“点击”，但缺少对象。
- 图片和文本语义不一致，例如文本表达是“编辑”，但图片是一个查看/预览图标。

常见误报：
- 典型图文按钮：图标 + 文本，父 Row/Card 可点击，文本已经足够说明操作。
- Image 是无具体语义的装饰性图标，不需要单独描述。
""".strip(),
    "R7-C": """
R7-C：内容性图像未暴露可疑

规则含义：
当前目标节点是 Image 组件，focus 为 false，clickable != true，checkable != true，accessibilityText 和 accessibilityDescription 均为空，text 和 originalText 也为空，同时该 Image 没有被父级 accessibilityGroup、父级 clickable 或父级 enabled=false 形成的截获/聚合机制覆盖。也就是说，该图片既没有自己的无障碍语义标注，也不会被周围文本通过父级聚合焦点代为解释。需要结合 UI 图片判断：该 Image 是否承载用户理解页面所必需的信息。如果是，则属于真实焦点缺失。

判断重点：
1. 图片是否是页面内容本身，例如聊天图片、帖子配图、报告截图、证件照、二维码、故障照片、房源照片、菜品照片、商品实拍图。
2. 图片是否表达状态信息，例如认证、告警、风险、会员等级、在线状态、折扣角标。
3. 图片附近是否已有等价文本可以替代图片信息。
4. 图片是否只是装饰性、背景性、点缀性图像。
5. 图片信息是否已被父容器或邻近文本间接表达。
6. 不要仅因为它是 Image 且没有焦点，就直接判定为问题。

常见真实错误：
1. 图片是页面核心内容，但没有焦点、没有无障碍文本、没有父级聚合朗读。
2. 图片表达状态信息，但状态没有被文本等价表达。
3. 用户身份、对象类别、异常状态只靠图片区分。
4. 菜品、房源、商品、凭证、二维码、截图等图片缺少任何可朗读说明。
5. 盲人用户如果无法感知该图片，将无法完整理解页面内容或完成任务。

常见误报：
1. 头像旁边已有用户名、昵称或角色名，头像不可点击。
2. 商品图旁边已有完整商品标题、价格、规格。
3. 图片只是背景图、装饰插画、分割图、空状态插画。
4. 图标含义已经由旁边文本表达，例如“电话图标 + 联系客服”。
5. 父级容器或邻近文本已经完整表达该图片所在内容块的信息。
""".strip(),
}


class ValidationError(Exception):
    pass


REVIEW_ATTEMPT_ERRORS = (
    urllib.error.URLError,
    urllib.error.HTTPError,
    http.client.HTTPException,
    TimeoutError,
    ConnectionError,
    OSError,
    json.JSONDecodeError,
    ValidationError,
    ValueError,
)


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Run multimodal review for suspicion-data packages and save "
            "judgments as JSON/JSONL/CSV."
        )
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Suspicion-data directory path, or its suspicions.json path.",
    )
    parser.add_argument(
        "--api-key",
        help="Zhipu API key. Defaults to environment variable ZHIPU_API_KEY.",
    )
    parser.add_argument(
        "--model",
        default=DEFAULT_MODEL,
        help=f"Model name. Default: {DEFAULT_MODEL}",
    )
    parser.add_argument(
        "--api-url",
        default=DEFAULT_API_URL,
        help=f"Chat completions endpoint. Default: {DEFAULT_API_URL}",
    )
    parser.add_argument(
        "--out-dir",
        help="Optional output directory. Defaults to the suspicion-data package directory.",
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
        help="Optional maximum number of suspicions to review.",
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


def resolve_input_package(input_path):
    target = Path(input_path).resolve()
    if target.is_dir():
        package_dir = target
        suspicions_json_path = package_dir / "suspicions.json"
    else:
        package_dir = target.parent
        suspicions_json_path = target
    ensure_directory(package_dir, "Suspicion-data package directory")
    ensure_file(suspicions_json_path, "suspicions.json")
    return package_dir, suspicions_json_path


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
            if isinstance(item, dict):
                text = item.get("text")
                if isinstance(text, str):
                    collected.append(text)
        if collected:
            return "".join(collected)

    raise ValidationError("Could not extract model content from API response.")


def validate_judgment(payload, suspicion_key, rule_id):
    if not isinstance(payload, dict):
        raise ValidationError("Judgment must be a JSON object.")

    decision = normalize_string(payload.get("decision"))
    if decision == "false_positive":
        payload.setdefault("errorType", "none")
        payload.setdefault("severity", "none")
        payload.setdefault("evidence", [])
        payload.setdefault("expectedFocus", "")
        payload.setdefault("repairAction", "keep_current")
        payload.setdefault("repairTargetKey", "")
        payload.setdefault("repairSuggestion", "")
    elif decision == "uncertain":
        payload.setdefault("errorType", "unknown")
        payload.setdefault("severity", "none")
        payload.setdefault("evidence", [])
        payload.setdefault("expectedFocus", "")
        payload.setdefault("repairAction", "manual_check")
        payload.setdefault("repairTargetKey", "")
        payload.setdefault("repairSuggestion", "")

    required_fields = [
        "suspicionKey",
        "ruleId",
        "decision",
        "errorType",
        "severity",
        "confidence",
        "evidence",
        "expectedFocus",
        "repairAction",
        "repairTargetKey",
        "repairSuggestion",
    ]
    for field in required_fields:
        if field not in payload:
            raise ValidationError(f"Judgment is missing required field: {field}")

    if normalize_string(payload["suspicionKey"]) != suspicion_key:
        raise ValidationError("Judgment.suspicionKey does not match input suspicion key.")
    if normalize_string(payload["ruleId"]) != rule_id:
        raise ValidationError("Judgment.ruleId does not match input ruleId.")

    decision = normalize_string(payload["decision"])
    error_type = normalize_string(payload["errorType"])
    severity = normalize_string(payload["severity"])
    repair_action = normalize_string(payload["repairAction"])

    if decision not in DECISIONS:
        raise ValidationError(f"Unsupported decision: {decision}")
    if error_type not in ERROR_TYPES:
        raise ValidationError(f"Unsupported errorType: {error_type}")
    if severity not in SEVERITIES:
        raise ValidationError(f"Unsupported severity: {severity}")
    if repair_action not in REPAIR_ACTIONS:
        raise ValidationError(f"Unsupported repairAction: {repair_action}")

    confidence = payload["confidence"]
    if not isinstance(confidence, (int, float)):
        raise ValidationError("confidence must be a number.")
    if confidence < 0 or confidence > 1:
        raise ValidationError("confidence must be within [0, 1].")

    evidence = payload["evidence"]
    if not isinstance(evidence, list):
        raise ValidationError("evidence must be an array.")
    if len(evidence) > 3:
        raise ValidationError("evidence must contain at most 3 items.")
    for index, item in enumerate(evidence, start=1):
        if not isinstance(item, str):
            raise ValidationError(f"evidence[{index}] must be a string.")

    text_fields = ["expectedFocus", "repairTargetKey", "repairSuggestion"]
    for field in text_fields:
        if not isinstance(payload[field], str):
            raise ValidationError(f"{field} must be a string.")

    if decision == "false_positive":
        if error_type != "none":
            raise ValidationError("false_positive requires errorType=none.")
        if severity != "none":
            raise ValidationError("false_positive requires severity=none.")
        if repair_action != "keep_current":
            raise ValidationError("false_positive requires repairAction=keep_current.")

    if decision == "uncertain":
        if error_type != "unknown":
            raise ValidationError("uncertain requires errorType=unknown.")
        if repair_action != "manual_check":
            raise ValidationError("uncertain requires repairAction=manual_check.")

    payload["confidence"] = float(confidence)
    payload["decision"] = decision
    payload["errorType"] = error_type
    payload["severity"] = severity
    payload["repairAction"] = repair_action
    payload["suspicionKey"] = suspicion_key
    payload["ruleId"] = rule_id
    return payload


def make_fallback_judgment(suspicion, error_message):
    suspicion_key = normalize_string(suspicion.get("suspicion-key")) or normalize_string(suspicion.get("findingId"))
    rule_id = normalize_string(suspicion.get("ruleId"))
    return {
        "suspicionKey": suspicion_key,
        "ruleId": rule_id,
        "decision": "uncertain",
        "errorType": "unknown",
        "severity": "none",
        "confidence": 0.0,
        "evidence": [],
        "expectedFocus": "",
        "repairAction": "manual_check",
        "repairTargetKey": "",
        "repairSuggestion": f"模型复核失败，需要人工复核。原因：{error_message}",
    }


def build_user_prompt(package_payload, suspicion):
    rule_id = normalize_string(suspicion.get("ruleId"))
    rule_card = RULE_CARDS.get(rule_id)
    if not rule_card:
        raise ValueError(f"Unsupported ruleId: {rule_id}")
    finding_id = normalize_string(suspicion.get("findingId")) or normalize_string(suspicion.get("suspicion-key"))

    prompt_context = {
        "packageId": normalize_string(package_payload.get("suspicions-id")),
        "problemType": normalize_string(suspicion.get("suspicion-problemType")),
        "targetSuspicion": {
            "findingId": finding_id,
            "suspicion-key": normalize_string(suspicion.get("suspicion-key")) or finding_id,
            "nodeId": normalize_string(suspicion.get("nodeId")),
            "accessibilityId": normalize_string(suspicion.get("accessibilityId")),
            "key": normalize_string(suspicion.get("key")),
            "ruleId": rule_id,
            "type": normalize_string(suspicion.get("type")),
            "bounds": normalize_string(suspicion.get("bounds")),
            "origBounds": normalize_string(suspicion.get("origBounds")),
            "ui_path": normalize_string(suspicion.get("ui_path")),
        },
        "tree": suspicion.get("tree", {}),
        "code": suspicion.get("code", []),
    }

    return (
        "当前规则卡片：\n"
        f"{rule_card}\n\n"
        "请只复核当前 findingId / suspicion-key，不要扩展到整页其他区域。\n"
        "红框图片就是当前 suspicion 的局部标注图。\n"
        "当前 suspicion 上下文如下：\n"
        f"{json.dumps(prompt_context, ensure_ascii=False, indent=2)}"
    )


def call_mllm(api_url, api_key, model, system_prompt, user_prompt, image_base64, timeout, temperature, max_tokens, thinking):
    messages = [
        {
            "role": "system",
            "content": system_prompt,
        },
        {
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": user_prompt,
                },
                {
                    "type": "image_url",
                    "image_url": {
                        "url": image_base64,
                    },
                },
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


def review_suspicion(index, suspicion, package_payload, package_dir, args):
    finding_id = normalize_string(suspicion.get("findingId")) or normalize_string(suspicion.get("suspicion-key"))
    suspicion_key = normalize_string(suspicion.get("suspicion-key")) or finding_id
    node_id = normalize_string(suspicion.get("nodeId")) or normalize_string(suspicion.get("accessibilityId"))
    accessibility_id = normalize_string(suspicion.get("accessibilityId"))
    source_key = normalize_string(suspicion.get("key"))
    rule_id = normalize_string(suspicion.get("ruleId"))
    ui_path = normalize_string(suspicion.get("ui_path"))
    image_path = (package_dir / ui_path).resolve()
    ensure_file(image_path, f'Image for suspicion "{suspicion_key}"')

    user_prompt = build_user_prompt(package_payload, suspicion)
    image_base64 = read_image_as_base64(image_path)
    max_attempts = args.retry + 1
    last_error = ""
    request_id = ""
    response_text = ""
    last_response_dump = ""

    for attempt in range(1, max_attempts + 1):
        started_at = time.perf_counter()
        try:
            response_payload = call_mllm(
                args.api_url,
                args.api_key,
                args.model,
                SYSTEM_PROMPT,
                user_prompt,
                image_base64,
                args.timeout,
                args.temperature,
                args.max_tokens,
                args.thinking,
            )
            latency_ms = round((time.perf_counter() - started_at) * 1000)
            request_id = normalize_string(response_payload.get("id"))
            last_response_dump = json.dumps(response_payload, ensure_ascii=False)
            response_text = extract_message_content(response_payload)
            parsed = json.loads(response_text)
            validated = validate_judgment(parsed, suspicion_key, rule_id)
            return {
                "index": index,
                "findingId": finding_id,
                "suspicionKey": suspicion_key,
                "nodeId": node_id,
                "accessibilityId": accessibility_id,
                "key": source_key,
                "ruleId": rule_id,
                "problemType": normalize_string(suspicion.get("suspicion-problemType")),
                "type": normalize_string(suspicion.get("type")),
                "bounds": normalize_string(suspicion.get("bounds")),
                "origBounds": normalize_string(suspicion.get("origBounds")),
                "imagePath": ui_path.replace("\\", "/"),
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
        except REVIEW_ATTEMPT_ERRORS as error:
            last_error = str(error)

    fallback = make_fallback_judgment(suspicion, last_error)
    return {
        "index": index,
        "findingId": finding_id,
        "suspicionKey": suspicion_key,
        "nodeId": node_id,
        "accessibilityId": accessibility_id,
        "key": source_key,
        "ruleId": rule_id,
        "problemType": normalize_string(suspicion.get("suspicion-problemType")),
        "type": normalize_string(suspicion.get("type")),
        "bounds": normalize_string(suspicion.get("bounds")),
        "origBounds": normalize_string(suspicion.get("origBounds")),
        "imagePath": ui_path.replace("\\", "/"),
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


def summarize_results(results):
    decision_counts = {key: 0 for key in ["true_error", "false_positive", "uncertain"]}
    rule_counts = {}
    fallback_count = 0

    for result in results:
        decision_counts[result["decision"]] = decision_counts.get(result["decision"], 0) + 1
        rule_id = result["ruleId"]
        rule_counts[rule_id] = rule_counts.get(rule_id, 0) + 1
        if result["runnerStatus"] != "ok":
            fallback_count += 1

    return {
        "reviewedCount": len(results),
        "trueErrorCount": decision_counts["true_error"],
        "falsePositiveCount": decision_counts["false_positive"],
        "uncertainCount": decision_counts["uncertain"],
        "fallbackCount": fallback_count,
        "decisionCounts": decision_counts,
        "ruleCounts": rule_counts,
    }


def write_json(path, payload):
    with path.open("w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, indent=2)
        file.write("\n")


def write_jsonl(path, rows):
    with path.open("w", encoding="utf-8") as file:
        for row in rows:
            file.write(json.dumps(row, ensure_ascii=False))
            file.write("\n")


def flatten_csv_row(row):
    flattened = dict(row)
    flattened["evidence"] = " | ".join(row.get("evidence", []))
    return flattened


def write_csv(path, rows):
    fieldnames = [
        "index",
        "findingId",
        "suspicionKey",
        "nodeId",
        "accessibilityId",
        "key",
        "ruleId",
        "problemType",
        "type",
        "bounds",
        "origBounds",
        "imagePath",
        "runnerStatus",
        "attemptCount",
        "latencyMs",
        "requestId",
        "decision",
        "errorType",
        "severity",
        "confidence",
        "evidence",
        "expectedFocus",
        "repairAction",
        "repairTargetKey",
        "repairSuggestion",
        "runnerError",
        "rawResponse",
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
    if args.limit is not None and args.limit < 1:
        raise ValueError("--limit must be at least 1 when provided.")

    package_dir, suspicions_json_path = resolve_input_package(args.input)
    package_payload = load_json(suspicions_json_path)

    suspicions = package_payload.get("suspicions", [])
    if not isinstance(suspicions, list):
        raise ValueError('suspicions.json field "suspicions" must be an array.')

    if args.limit is not None:
        suspicions = suspicions[:args.limit]

    output_dir = Path(args.out_dir).resolve() if args.out_dir else package_dir
    output_dir.mkdir(parents=True, exist_ok=True)

    results = []
    for index, suspicion in enumerate(suspicions, start=1):
        if not isinstance(suspicion, dict):
            raise ValueError(f"Suspicion at index {index} is not an object.")
        result = review_suspicion(index, suspicion, package_payload, package_dir, args)
        results.append(result)
        print(
            f'[{index}/{len(suspicions)}] {result["suspicionKey"]} '
            f'{result["ruleId"]} -> {result["decision"]} ({result["runnerStatus"]})'
        )

    summary = summarize_results(results)
    output_payload = {
        "reviewId": f'{normalize_string(package_payload.get("suspicions-id"))}-{args.model}',
        "generatedAt": datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "input": {
            "packageDir": str(package_dir),
            "suspicionsJson": str(suspicions_json_path),
            "model": args.model,
            "apiUrl": args.api_url,
            "thinking": args.thinking,
            "temperature": args.temperature,
            "maxTokens": args.max_tokens,
            "retry": args.retry,
            "limit": args.limit if args.limit is not None else len(suspicions),
        },
        "summary": summary,
        "results": results,
    }

    json_path = output_dir / DEFAULT_JSON_NAME
    jsonl_path = output_dir / DEFAULT_JSONL_NAME
    csv_path = output_dir / DEFAULT_CSV_NAME
    write_json(json_path, output_payload)
    write_jsonl(jsonl_path, results)
    write_csv(csv_path, results)

    print("")
    print(f"Package dir: {package_dir}")
    print(f"Reviewed suspicions: {len(results)}")
    print(f"True errors: {summary['trueErrorCount']}")
    print(f"False positives: {summary['falsePositiveCount']}")
    print(f"Uncertain: {summary['uncertainCount']}")
    print(f"Fallbacks: {summary['fallbackCount']}")
    print(f"JSON saved to: {json_path}")
    print(f"JSONL saved to: {jsonl_path}")
    print(f"CSV saved to: {csv_path}")


if __name__ == "__main__":
    main()
