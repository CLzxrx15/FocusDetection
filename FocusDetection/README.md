# FocusDetection

> Documentation note: Absolute paths in examples are generic placeholders. Replace them with paths on your machine. Commands, option names, JSON field names, and rule IDs retain their original spelling. Human-readable messages and UI text in illustrative JSON examples are translated; actual tool output may retain Chinese text.

This directory contains utilities for ArkUI, `.ets` source files, and UI tree JSON files. The repository currently includes 13 main tools:

- `add-arkui-keys`: Adds `.key()` to built-in ArkUI components and locates source components by `key`.
- `capture-hdc-ui`: Captures the current device's UI tree, screenshot, accessibility focus order, and inspector accessibility information via HDC, saving them to `uitree/`, `images/`, `focusByHdc/`, and `accessibilityInfo/`.
- `process-uitree`: Cleans raw UI tree JSON and populates accessibility attributes and HDC focus results from matching files in `accessibilityInfo/` and `focusByHdc/`, using `accessibilityId` to match nodes.
- `apply-focus`: Preserves existing Boolean `focus` values in the processed UI tree or, when needed, evaluates `focusable(node)` and writes the result to `attributes.focus`.
- `detect-focus-penetration`: Independently analyzes HDC focus order to detect focus leakage through dialogs or overlays.
- `rule-detection`: Applies rules to a processed UI tree containing `focus` fields, produces `issues` and `suspicions`, and uses HDC focus order to detect focus leakage.
- `draw-focus-boxes`: Draws the `bounds` of nodes with `focus=true` on the screenshot as green boxes.
- `draw-issues-boxes`: Overlays red issue boxes, based on the `issues` from `rule-detection`, on an image that already contains green focus boxes.
- `pack-suspicion-data`: Packages local trees, local source code, and annotated images for the `suspicions` produced by `rule-detection`.
- `mllm-review-runner`: Reads a `suspicion-data` package, uses a multimodal model to review each item in `suspicions`, and writes `json/jsonl/csv` outputs.
- `final-detection-report`: Combines the results of `rule-detection` and `mllm-review-runner` to generate images with blue suspicion boxes and final detection reports in `json/jsonl/csv/html`.
- `run-uitree-pipeline`: Runs `capture-hdc-ui`, `process-uitree`, `rule-detection`, `draw-focus-boxes`, `draw-issues-boxes`, `pack-suspicion-data`, `mllm-review-runner`, and `final-detection-report` in sequence to produce annotated images, `suspicion-data` packages, MLLM review results, and final detection reports.
- `history-data`: Archives the outputs of each stage under `tmp/historyData/`, or clears the archive directory.

For most tasks, start with `run-uitree-pipeline`. Run the individual tools when debugging an intermediate stage.
On Windows, use the `tools/*.cmd` entry points where possible. To invoke scripts directly, use `node tools/*.js`, `python tools/*.py`, or `powershell -File tools/*.ps1`.

## Quick start

1. Install the basic dependency:

   ```bat
   python -m pip install Pillow
   ```

2. To run MLLM review, prepare a Zhipu API key:

   ```powershell
   $env:ZHIPU_API_KEY="YOUR_ZHIPU_API_KEY"
   ```

3. Run the complete pipeline with one command:

   ```bat
   tools\run-uitree-pipeline.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --review-model glm-4.6v
   ```

## Where to start

- To process the current device screen through to the final detection report, see Tool 12: `run-uitree-pipeline`.
- To add `.key()` automatically to `.ets` files, see Tool 1: `add-arkui-keys`.
- To capture only the raw UI tree, screenshot, HDC focus order, and inspector accessibility information, see Tool 2: `capture-hdc-ui`.
- To debug an intermediate result, consult the tool overview below and then the corresponding tool section.

## Tool overview

| Tool                       | Purpose                                                                                                                          | Typical input                                                                                          | Typical output                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `add-arkui-keys`           | Add `.key()` to built-in ArkUI components and locate source code by `key`.                                                       | An `.ets` root directory, or one or more `key` values.                                                 | Updated source files or query results in `key-query-json/`.                                 |
| `capture-hdc-ui`           | Capture the raw UI tree, screenshot, accessibility focus order, and inspector accessibility information from a HarmonyOS device. | A connected device; optional `device/prefix` settings.                                                 | `uitree/`, `images/`, `focusByHdc/`, `accessibilityInfo/`.                                  |
| `process-uitree`           | Clean the raw UI tree and populate inspector accessibility attributes and HDC focus results by `accessibilityId`.                | Raw UI tree JSON and matching JSON files in `accessibilityInfo/` and `focusByHdc/`.                    | `uitree-processed/*.processed.json`                                                         |
| `apply-focus`              | Preserve existing Boolean `focus` values or recompute focus results using rules.                                                 | Output from `process-uitree`.                                                                          | `uitree-focused/*.processed.focus.json`                                                     |
| `detect-focus-penetration` | Independently detect focus leakage through dialogs or overlays.                                                                  | Processed/focused tree JSON and a matching `focusByHdc/` JSON file.                                    | `focus-penetration/*.focus-penetration.json`                                                |
| `rule-detection`           | Produce two result categories, `issues` and `suspicions`, and detect focus leakage.                                              | Processed/focused tree JSON and a matching `focusByHdc/` JSON file.                                    | `rule-detection/*.rules.json`                                                               |
| `draw-focus-boxes`         | Draw green boxes around nodes with `focus=true`.                                                                                 | Focused tree JSON and the original screenshot.                                                         | `focus-box-images/*.focus-box.*`                                                            |
| `draw-issues-boxes`        | Overlay red `issues` boxes on an image with green focus boxes.                                                                   | `rule-detection` results and the image with green boxes.                                               | `issues-box-images/*.issues-box.*`                                                          |
| `pack-suspicion-data`      | Package contextual evidence for `suspicions`.                                                                                    | `rules.json`, a processed/focused tree, the original screenshot, and the `.ets` root directory.        | `suspicion-data/<name>/`                                                                    |
| `mllm-review-runner`       | Review each item in `suspicions` with a multimodal model.                                                                        | `suspicion-data/<name>/`                                                                               | `mllm-results.json/jsonl/csv`                                                               |
| `final-detection-report`   | Generate images with blue boxes, final reports, and an HTML review page from rule and MLLM results.                              | `rules.json`, `mllm-results.json`, and the image with red boxes.                                       | `suspicion-box-images/`, `final-detection-report/<name>/`                                   |
| `run-uitree-pipeline`      | Run the complete pipeline with one command.                                                                                      | An `.ets` root directory, or manually supplied UI tree, screenshot, and matching auxiliary JSON files. | Final annotated images, `suspicion-data`, MLLM review results, and final detection reports. |
| `history-data`             | Archive or clear the outputs of each stage.                                                                                      | Output folders under the `ccc/` root.                                                                  | `tmp/historyData/<corresponding-directory>/`                                                |

## Requirements

- Windows
- `node`
- `python`
- `Pillow`: Required by `draw-focus-boxes.py`, `draw-issues-boxes.py`, `pack-suspicion-data.py`, and `final-detection-report.py`.
- `hdc`: Required for `capture-hdc-ui` or the automatic capture mode of `run-uitree-pipeline`.
- A Zhipu API key: Required for `mllm-review-runner` or for running the full pipeline through to the final detection report.

## Common directories

| Directory                 | Purpose                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/`                  | All tool scripts and `.cmd/.ps1` entry points.                                                                                           |
| `uitree/`                 | Raw UI tree JSON files.                                                                                                                  |
| `images/`                 | Original screenshots.                                                                                                                    |
| `focusByHdc/`             | Focus-order JSON files collected using `hdc shell hilog -T AceAccessibility` and `uiInput fling 250 1200 950 1200 5000`.                 |
| `accessibilityInfo/`      | Inspector accessibility trees captured using `hidumper -s WindowManagerService -a '-w <hostWindowId> -inspector'` and converted to JSON. |
| `uitree-processed/`       | Output from `process-uitree`.                                                                                                            |
| `uitree-focused/`         | Output from `apply-focus`.                                                                                                               |
| `focus-penetration/`      | Output from `detect-focus-penetration`.                                                                                                  |
| `rule-detection/`         | Output from `rule-detection`.                                                                                                            |
| `focus-box-images/`       | Images with green focus boxes.                                                                                                           |
| `issues-box-images/`      | Images with red issue boxes.                                                                                                             |
| `suspicion-data/`         | Output directory for `pack-suspicion-data`.                                                                                              |
| `suspicion-box-images/`   | Images with blue suspicion boxes.                                                                                                        |
| `final-detection-report/` | Final detection report directories.                                                                                                      |
| `key-query-json/`         | JSON results from `add-arkui-keys --find-key`.                                                                                           |
| `tmp/`                    | Temporary files; `tmp/historyData/` stores archived outputs from the pipeline stages.                                                    |

## Entry points

### 1. `*.cmd`

These are the recommended entry points for Windows terminals. Arguments are passed unchanged to the underlying scripts.

```bat
tools\process-uitree.cmd --tree C:\path\to\ccc\uitree\ui_20260508_195254_000.json
```

### 2. `*.js`

Use these entry points to run JavaScript tools directly with Node.

```bat
node tools\process-uitree.js --tree C:\path\to\ccc\uitree\ui_20260508_195254_000.json
```

### 3. `*.ps1`

The repository includes a small number of PowerShell wrappers for direct use in PowerShell:

- `add-arkui-keys.ps1`
- `capture-hdc-ui.ps1`
- `run-uitree-pipeline.ps1`

Additional notes:

- `add-arkui-keys.ps1` supports only `-Root <path>` and `-Write`.
- `add-arkui-keys.ps1` does not support `--find-key`. Use `.cmd` or `.js` to look up a `key`.
- `capture-hdc-ui.ps1` supports `--device <target-id>`, `--prefix <name>`, `--focus-max-flings <n>`, `--focus-event-timeout-ms <ms>`, `--skip-focus-hdc`, `--skip-accessibility-info`, and `--help`.
- `run-uitree-pipeline.ps1` supports both automatic capture and manual input modes.

```powershell
.\tools\add-arkui-keys.ps1 -Root "C:\path\to\sample-app\ets" -Write
```

```powershell
.\tools\capture-hdc-ui.ps1 --device "127.0.0.1:5555" --prefix "login_page"
```

## Document structure

- Tools 1 through 13: Inputs, outputs, parameters, and examples for each tool.
- Recommended workflows: Commands for common usage scenarios.
- Troubleshooting: Common diagnostic steps.

## Tool 1: `add-arkui-keys`

### Purpose

This tool recursively scans `.ets` files in the specified directory and processes only built-in ArkUI components:

- If a component chain has no `.key(...)`, it adds a new unique key.
- If `.key(...)` already exists, it skips the component.
- It can also locate source components and code blocks using one or more `key` values.

### Supported invocations

```bat
tools\add-arkui-keys.cmd --root <ets-root> [--write]
```

```bat
node tools\add-arkui-keys.js --root <ets-root> [--write]
```

```bat
tools\add-arkui-keys.cmd --root <ets-root> --find-key <key>
```

```bat
tools\add-arkui-keys.cmd --root <ets-root> --find-key <key-a> --find-key <key-b>
```

### Parameters

| Parameter    | Required | Value                                                          | Description                                                                    |
| ------------ | -------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `--root`     | Yes      | Absolute or relative path to the `.ets` root directory.        | Recursively scan all `.ets` files under this directory.                        |
| `--write`    | No       | Flag; no value required.                                       | Write `.key(...)` into the source files. If omitted, only preview the changes. |
| `--find-key` | No       | A specific key string, such as `auto_key_9dfab74f88_00000012`. | Locate the corresponding component. May be specified multiple times.           |
| `--help`     | No       | No value                                                       | Print help.                                                                    |

Constraints:

- `--write` and `--find-key` cannot be used together.
- Repeat `--find-key` to query multiple keys in one invocation.

### Key generation

Automatically generated keys use the following format:

```text
auto_key_<first-10-hex-digits-of-relative-path-sha1>_<8-digit-incrementing-index>
```

For example:

```text
auto_key_9dfab74f88_00000012
```

### Examples

#### 1. Preview changes without modifying files

```bat
tools\add-arkui-keys.cmd --root "C:\path\to\sample-app\entry\src\main\ets"
```

#### 2. Write changes to `.ets` files

```bat
tools\add-arkui-keys.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --write
```

#### 3. Query a single key

```bat
tools\add-arkui-keys.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --find-key "auto_key_9dfab74f88_00000012"
```

#### 4. Query multiple keys

```bat
tools\add-arkui-keys.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --find-key "auto_key_9dfab74f88_00000011" --find-key "auto_key_9dfab74f88_00000012"
```

### Outputs

#### A. Terminal output in preview/write mode

The output includes:

- Number of files processed.
- Number of `.ets` files scanned.
- Number of new keys inserted.
- Files with the most changes.
- Warnings for duplicate keys that already exist.

Example:

```text
Applied key insertion for 12 file(s).
Scanned 86 .ets file(s).
Inserted 41 new key(s).
```

Without `--write`, the first line becomes:

```text
Planned key insertion for 12 file(s).
```

#### B. Terminal output for `--find-key`

The output includes:

- Number of matching components.
- File containing each matching component.
- Start and end line numbers.
- Component name.
- Corresponding source code block.

#### C. JSON output for `--find-key`

For a single-key query, the output is written to:

```text
ccc/key-query-json/<key>.json
```

For example:

```text
ccc/key-query-json/auto_key_9dfab74f88_00000012.json
```

Structure:

```json
{
  "queryKey": "auto_key_9dfab74f88_00000012",
  "matchCount": 1,
  "message": "",
  "generatedAt": "2026-04-03T13:39:15.832Z",
  "rootOutputDir": "C:\\path\\to\\ccc\\key-query-json",
  "matches": [
    {
      "filePath": "C:\\path\\to\\sample-app\\LoginDialog.ets",
      "relativePath": "common/account/LoginDialog.ets",
      "componentName": "Button",
      "startLine": 101,
      "startColumn": 11,
      "endLine": 129,
      "codeBlock": "Button('Log in')..."
    }
  ]
}
```

For a query with multiple keys, the output is written to:

```text
ccc/key-query-json/batch_<count>_keys_<timestamp>.json
```

Structure:

```json
{
  "queryCount": 2,
  "generatedAt": "2026-04-20T10:00:00.000Z",
  "rootOutputDir": "C:\\path\\to\\ccc\\key-query-json",
  "results": [
    {
      "queryKey": "auto_key_a",
      "matchCount": 1,
      "message": "",
      "generatedAt": "2026-04-20T10:00:00.000Z",
      "rootOutputDir": "C:\\path\\to\\ccc\\key-query-json",
      "matches": []
    },
    {
      "queryKey": "auto_key_b",
      "matchCount": 0,
      "message": "No matching code block found",
      "generatedAt": "2026-04-20T10:00:00.000Z",
      "rootOutputDir": "C:\\path\\to\\ccc\\key-query-json",
      "matches": []
    }
  ]
}
```

### Notes

- Only built-in ArkUI components are processed; ordinary function calls and custom components are excluded.
- Only literal keys in the forms `key('xxx')`, `key("xxx")`, or ``key(`xxx`)`` are recognized.
- If `key(...)` does not use a literal string, `--find-key` cannot directly locate it.

## Tool 2: `capture-hdc-ui`

### Purpose

This tool uses HDC to capture four types of raw data from a connected HarmonyOS device:

- UI tree JSON for the current screen.
- A PNG screenshot of the current screen.
- The `accessibilityId` sequence obtained by swiping through screen-reader focus targets on the current screen.
- Accessibility tree JSON obtained from the WindowManagerService inspector for the current screen.

Files are first saved temporarily on the device and then automatically retrieved into the local workspace:

- UI trees are saved to `ccc/uitree`.
- Screenshots are saved to `ccc/images`.
- HDC focus-order files are saved to `ccc/focusByHdc`.
- Inspector accessibility information is saved to `ccc/accessibilityInfo`.

The internal sequence is:

1. `hdc list targets`
2. `hdc shell uitest dumpLayout -p <remote-json-path>`
3. `hdc shell uitest screenCap -p <remote-png-path>`
4. `hdc file recv <remote> <local>`
5. Start `hdc shell hilog -T AceAccessibility` to monitor logs, and repeatedly execute `hdc shell uitest uiInput fling 250 1200 950 1200 5000`.
6. Extract `hostWindowId` from the first `type=root` node in the local UI tree, execute `hdc shell param set persist.ace.testmode.enabled 1`, then execute `hdc shell "hidumper -s WindowManagerService -a '-w <hostWindowId> -inspector'"`, and convert the tree log beginning with `|-> root` into JSON.

Focus-order collection follows these rules:

- `event:65536` indicates focus loss; `event:32768` indicates focus gain.
- The `accessibilityId` of the first `event:65536` during the first swipe becomes the first item in the sequence.
- After the first swipe, wait briefly for the hilog events to settle, then use the `accessibilityId` of the last `event:32768` as the second sequence item.
- After each subsequent swipe, again wait for the hilog events to settle, then append the `accessibilityId` of the last `event:32768`.
- If the `accessibilityId` of an `event:32768` has already appeared in earlier event logs from this capture session, the terminal asks whether to continue swiping (Y/N). Enter `Y` to continue or `N` to stop. If no response is received within 5 seconds, the default is `N`.
- If this `accessibilityId` does not match any node's `attributes.accessibilityId` in the captured UI tree, the terminal also asks whether to continue swiping (Y/N). Enter `Y` to continue or `N` to stop.
- Collection stops when the maximum swipe count is reached; the default is `150`.

### Supported invocations

```bat
tools\capture-hdc-ui.cmd [--device <target-id>] [--prefix <name>] [--focus-max-flings <n>] [--focus-event-timeout-ms <ms>] [--skip-focus-hdc] [--skip-accessibility-info]
```

```powershell
.\tools\capture-hdc-ui.ps1 [--device <target-id>] [--prefix <name>] [--focus-max-flings <n>] [--focus-event-timeout-ms <ms>] [--skip-focus-hdc] [--skip-accessibility-info]
```

```bat
node tools\capture-hdc-ui.js [--device <target-id>] [--prefix <name>] [--focus-max-flings <n>] [--focus-event-timeout-ms <ms>] [--skip-focus-hdc] [--skip-accessibility-info]
```

### Parameters

| Parameter                   | Required | Value                                         | Description                                                                                                                                                                                     |
| --------------------------- | -------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--device`                  | No       | A device ID listed by `hdc list targets`.     | If omitted, automatically select the only connected device; report an error if multiple devices are connected.                                                                                  |
| `--prefix`                  | No       | Output filename prefix, without an extension. | If omitted, automatically generate `ui_<date>_<timestamp>_<index>`.                                                                                                                             |
| `--focus-max-flings`        | No       | Positive integer.                             | Maximum number of swipes for HDC focus-order collection; default: `150`.                                                                                                                        |
| `--focus-event-timeout-ms`  | No       | Positive integer, in milliseconds.            | Maximum wait for focus events after each swipe; default: `3000`. Once the event conditions are met, wait for approximately `500ms` of hilog inactivity before selecting the last `event:32768`. |
| `--skip-focus-hdc`          | No       | No value.                                     | Skip HDC focus-order collection.                                                                                                                                                                |
| `--skip-accessibility-info` | No       | No value.                                     | Skip WindowManagerService inspector accessibility information collection.                                                                                                                       |
| `--help`                    | No       | No value                                      | Print help.                                                                                                                                                                                     |

### Default output paths

If `--prefix` is omitted, matching filenames are generated automatically:

```text
ccc/uitree/ui_<YYYYMMDD>_<HHmmss>_<nnn>.json
ccc/images/ui_<YYYYMMDD>_<HHmmss>_<nnn>.png
ccc/focusByHdc/ui_<YYYYMMDD>_<HHmmss>_<nnn>.json
ccc/accessibilityInfo/ui_<YYYYMMDD>_<HHmmss>_<nnn>.json
```

For example:

```text
ccc/uitree/ui_20260421_095935_000.json
ccc/images/ui_20260421_095935_000.png
ccc/focusByHdc/ui_20260421_095935_000.json
ccc/accessibilityInfo/ui_20260421_095935_000.json
```

The default temporary paths on the device are:

```text
/data/local/tmp/<same-prefix>.json
/data/local/tmp/<same-prefix>.png
```

### Examples

#### 1. Select the device and generate filenames automatically

```bat
tools\capture-hdc-ui.cmd
```

#### 2. Specify a device

```bat
tools\capture-hdc-ui.cmd --device "127.0.0.1:5555"
```

#### 3. Specify an output prefix

```bat
tools\capture-hdc-ui.cmd --prefix "login_page"
```

#### 4. Specify both a device and a prefix

```bat
tools\capture-hdc-ui.cmd --device "127.0.0.1:5555" --prefix "login_page"
```

### Outputs

#### A. Local output files

Four files sharing the same prefix are generated:

```text
ccc/uitree/<prefix>.json
ccc/images/<prefix>.png
ccc/focusByHdc/<prefix>.json
ccc/accessibilityInfo/<prefix>.json
```

`focusByHdc/<prefix>.json` contains:

- `accessibilityIdSequence`: The `accessibilityId` sequence extracted according to the collection rules.
- `orderedAccessibilityIds`: Sequence records with sequence indices, source events, and swipe counts.
- `stopReason`, `stopConditionMet`: The reason focus collection stopped and whether a stopping condition, such as a repeated ID or an ID outside the tree, was triggered.
- `eventIdleMs`: The inactivity window used to wait for additional hilog events after the event conditions for a swipe are met; currently `500`.
- `repeatedAccessibilityId`, `repeatedFirstRecordIndex`, `repeatedAtRecordIndex`: The repeated ID that ultimately triggered stopping, and the event indices of its first and repeated occurrences.
- `repeatedPromptTimeoutMs`, `repeatedPromptCount`, `repeatedContinueCount`, `repeatedFocuses`: Timeout for repeated-ID prompts, number of prompts, number of decisions to continue, and each Y/N decision.
- `outsideTreeAccessibilityId`, `outsideTreeAtRecordIndex`, `outsideTreeAtFlingIndex`: The gained-focus ID, event index, and swipe count that ultimately triggered stopping because focus moved outside the captured UI tree.
- `outsideTreePromptCount`, `outsideTreeContinueCount`, `outsideTreeFocuses`: Number of outside-tree ID prompts, number of decisions to continue, and each Y/N decision.
- `outsideTreeContinuationLostRecordedCount`, `outsideTreeContinuationLostFocuses`: Counts and details of focus-loss IDs recovered from the first `event:65536` of the next swipe after continuing past an outside-tree ID. An ID absent from `accessibilityIdSequence` is added to the sequence.
- `events`: `event`, `eventName`, `accessibilityId`, and raw log lines recorded in log-output order.
- `flings`: Log segments and gained/lost focus IDs for each swipe command. `gainedAccessibilityId` uses the last `event:32768` after the swipe's logs settle; `gainedEventSelection` and `gainedEventCount` are also recorded.
- `rawHilogLines`: Raw hilog lines observed during this capture session.

`accessibilityInfo/<prefix>.json` contains:

- `hostWindowId`: Window ID extracted from the first `type=root` node in the UI tree.
- `commands`: The `param set` and `hidumper inspector` commands executed during this capture.
- `rawTreeText`: Raw inspector tree text from `|-> root` to the end of the output.
- `root`: The JSON tree converted from inspector tree text; nodes contain `type`, `childSize`, `properties`, and `children`.

#### B. Terminal output

The command prints:

- Selected target device.
- Temporary paths on the device.
- Six execution steps.
- Lost/gained focus IDs parsed for each swipe command.
- The four final local file paths.

Example:

```text
Target device: 127.0.0.1:5555
Remote UI tree path: /data/local/tmp/ui_20260421_095935_000.json
Remote screenshot path: /data/local/tmp/ui_20260421_095935_000.png
Local focus-by-HDC path: C:\path\to\ccc\focusByHdc\ui_20260421_095935_000.json
Local accessibility-info path: C:\path\to\ccc\accessibilityInfo\ui_20260421_095935_000.json

[1/6] Capturing UI tree on device...
[2/6] Capturing screenshot on device...
[3/6] Pulling UI tree to local workspace...
[4/6] Pulling screenshot to local workspace...
[5/6] Capturing focus order via HDC hilog and fling...
  fling 1/150: lost=100 gained=102 events=2
  fling 2/150: lost=102 gained=103 events=2
[6/6] Capturing accessibility info via hidumper inspector...
  root hostWindowId: 38 (json)

UI tree saved to: C:\path\to\ccc\uitree\ui_20260421_095935_000.json
Screenshot saved to: C:\path\to\ccc\images\ui_20260421_095935_000.png
Focus-by-HDC JSON saved to: C:\path\to\ccc\focusByHdc\ui_20260421_095935_000.json
Focus-by-HDC stop reason: repeated_accessibility_id
Focus-by-HDC accessibilityId sequence length: 12
Accessibility-info JSON saved to: C:\path\to\ccc\accessibilityInfo\ui_20260421_095935_000.json
Accessibility-info hostWindowId: 38
Accessibility-info raw tree lines: 512
```

### Notes

- Before running, ensure that `hdc` is directly available from your local command line.
- If multiple devices are connected, explicitly specify `--device`.
- When `--prefix` is provided, the tool refuses to overwrite existing local UI tree, screenshot, HDC focus-order, or inspector accessibility JSON files with the same name.
- This tool only captures the raw UI tree, screenshot, HDC focus order, and inspector accessibility information. It neither modifies `.ets` files nor runs the subsequent focus-processing stages.

## Tool 3: `process-uitree`

### Purpose

This tool converts raw UI tree JSON into a consistent structure. It uses each node's `attributes.accessibilityId` to populate inspector accessibility attributes from a matching JSON file in `accessibilityInfo/`, then marks focus results measured via HDC using the matching JSON file in `focusByHdc/`.

It performs the following steps:

- Locate the subtree whose root has `attributes.type === "root"`.
- Discard branches with `type === "WindowScene"`.
- Remove unnecessary raw attributes.
- Populate a consistent set of fields for each node.
- Match `accessibilityId` to inspector `properties.ID` to populate accessibility attributes.
- Set `focus` using `accessibilityIdSequence` from `focusByHdc`.
- Recursively calculate `intercepted` for each node.

### Supported invocations

```bat
tools\process-uitree.cmd --tree <ui-tree-json> [--accessibility-info <json>] [--focus-hdc <json>] [--root <ignored>] [--out <output-json>]
```

```bat
node tools\process-uitree.js --tree <ui-tree-json> [--accessibility-info <json>] [--focus-hdc <json>] [--root <ignored>] [--out <output-json>]
```

### Parameters

| Parameter              | Required | Value                                                      | Description                                                                                  |
| ---------------------- | -------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `--tree`               | Yes      | Path to the raw UI tree JSON file.                         | Input must be a single JSON file.                                                            |
| `--accessibility-info` | No       | Path to the inspector accessibility information JSON file. | Defaults to `ccc/accessibilityInfo/<tree-filename>.json`.                                    |
| `--focus-hdc`          | No       | Path to the HDC focus-order JSON file.                     | Defaults to `ccc/focusByHdc/<tree-filename>.json`.                                           |
| `--out`                | No       | Output JSON file path.                                     | If omitted, use the default output path.                                                     |
| `--root`               | No       | Any value.                                                 | Retained only for compatibility with older commands; `.ets` source files are no longer read. |
| `--help`               | No       | No value                                                   | Print help.                                                                                  |

### Default output paths

If `--out` is omitted, the default output is:

```text
ccc/uitree-processed/<original-filename>.processed.json
```

For example:

```text
ccc/uitree-processed/tmp76zrh8bs.processed.json
```

### Examples

#### 1. Use the default output path

```bat
tools\process-uitree.cmd --tree C:\path\to\ccc\uitree\ui_20260508_195254_000.json
```

#### 2. Specify a custom output path

```bat
tools\process-uitree.cmd --tree C:\path\to\ccc\uitree\ui_20260508_195254_000.json --out C:\path\to\ccc\uitree-processed\custom.json
```

#### 3. Specify auxiliary JSON files explicitly

```bat
tools\process-uitree.cmd --tree C:\path\to\ccc\uitree\ui_20260508_195254_000.json --accessibility-info C:\path\to\ccc\accessibilityInfo\ui_20260508_195254_000.json --focus-hdc C:\path\to\ccc\focusByHdc\ui_20260508_195254_000.json
```

### Removed fields

The following fields are removed from each node's `attributes`:

- `backgroundColor`
- `backgroundImage`
- `blur`
- `clip`
- `displayId`
- `hashcode`
- `hint`
- `hitTestBehavior`
- `zIndex`

`accessibilityId`, `hostWindowId`, and `hierarchy` are now retained rather than removed.

### Added fields

The following fields are populated in each node's `attributes`:

```json
{
  "accessibilityGroup": false,
  "accessibilityLevel": "",
  "accessibilityText": "",
  "accessibilityDescription": "",
  "intercepted": [0, 0, 0],
  "focus": false
}
```

### Fields populated from `accessibilityInfo` / `focusByHdc`

If a node's `attributes.accessibilityId` matches `properties.ID` of a node in the `root` tree of `accessibilityInfo/<matching-name>.json`, the following fields are populated:

- `properties.accessibilityText` -> `attributes.accessibilityText`
- `properties.accessibilityGroup` -> `attributes.accessibilityGroup`
- `properties.accessibilityLevel` -> `attributes.accessibilityLevel`

Population rules:

- An `accessibilityGroup` value of `0` in `accessibilityInfo` is written as `false`; `1` is written as `true`.
- `attributes.accessibilityDescription` uses the existing `description` attribute of the current UI tree node.
- `codeEnabled` is no longer added.
- All nodes are initially assigned `"focus": false`.
- If an ID appears in `accessibilityIdSequence` in `focusByHdc/<matching-name>.json` and matches `attributes.accessibilityId` in the UI tree, the corresponding node is assigned `"focus": true`.
- IDs in `accessibilityIdSequence` that have no match in the UI tree are skipped.

### How `intercepted` is calculated

`intercepted` is an array of length 3:

- `intercepted[0]`: An ancestor has `enabled == false`, and the current node is not a `Toggle`.
- `intercepted[1]`: An ancestor has `accessibilityGroup == true`.
- `intercepted[2]`: An ancestor has `clickable == true`, and the current node has neither `checked == true` nor `clickable == true`.

### Outputs

#### A. Output file

The output is a new JSON file rooted at the node with `type = root`.

Example structure:

```json
{
  "attributes": {
    "type": "root",
    "key": "",
    "hierarchy": "ROOT38",
    "accessibilityGroup": false,
    "accessibilityLevel": "",
    "accessibilityText": "",
    "accessibilityDescription": "",
    "intercepted": [0, 0, 0],
    "focus": false
  },
  "children": []
}
```

#### B. Terminal output

The output includes:

- Input tree path.
- `accessibilityInfo` JSON path.
- `focusByHdc` JSON path.
- Number of nodes processed.
- Number of matches between inspector IDs and UI tree nodes.
- Number of matches between HDC focus IDs and UI tree nodes.
- Output file path.

Example:

```text
Input tree: C:\path\to\ccc\uitree\ui_20260508_195254_000.json
Accessibility-info JSON: C:\path\to\ccc\accessibilityInfo\ui_20260508_195254_000.json
Focus-by-HDC JSON: C:\path\to\ccc\focusByHdc\ui_20260508_195254_000.json
Processed 102 node(s).
Inspector ID(s): 364; matched node(s): 102.
Focus ID(s): 64; matched node(s): 24.
Output saved to: C:\path\to\ccc\uitree-processed\ui_20260508_195254_000.processed.json
```

### Notes

- The input JSON must contain a node with `attributes.type === "root"`.
- By default, matching JSON filenames are expected in `accessibilityInfo/` and `focusByHdc/`. For different filenames, explicitly specify `--accessibility-info` and `--focus-hdc`.
- `process-uitree` no longer scans or modifies `.ets` files; `--root` is retained only for compatibility with older commands.

## Tool 4: `apply-focus`

### Purpose

This tool processes JSON output from `process-uitree`. By default, it preserves existing Boolean `focus` values. It calculates focusability using rules only when a node lacks a Boolean `focus` value or `--recompute` is specified, and writes the result as:

```json
"focus": true
```

or:

```json
"focus": false
```

### Supported invocations

```bat
tools\apply-focus.cmd --tree <processed-ui-tree-json> [--out <output-json>] [--recompute]
```

```bat
node tools\apply-focus.js --tree <processed-ui-tree-json> [--out <output-json>] [--recompute]
```

### Parameters

| Parameter     | Required | Value                                                | Description                                                                                       |
| ------------- | -------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `--tree`      | Yes      | Path to the JSON file generated by `process-uitree`. | Input must be a single JSON file.                                                                 |
| `--out`       | No       | Output JSON file path.                               | If omitted, use the default output path.                                                          |
| `--recompute` | No       | No value.                                            | Force recalculation using this tool's rules, even when nodes already have Boolean `focus` values. |
| `--help`      | No       | No value                                             | Print help.                                                                                       |

### Default output paths

If `--out` is omitted, the default output is:

```text
ccc/uitree-focused/<input-filename>.focus.json
```

For example, given the input:

```text
ccc/uitree-processed/tmp76zrh8bs.processed.json
```

The default output is:

```text
ccc/uitree-focused/tmp76zrh8bs.processed.focus.json
```

### Examples

#### 1. Use the default output path

```bat
tools\apply-focus.cmd --tree C:\path\to\ccc\uitree-processed\tmp76zrh8bs.processed.json
```

#### 2. Specify a custom output path

```bat
tools\apply-focus.cmd --tree C:\path\to\ccc\uitree-processed\tmp76zrh8bs.processed.json --out C:\path\to\ccc\uitree-focused\custom.focus.json
```

### Required input fields

The input tree is normally expected to contain these fields:

- `clickable`
- `checked`
- `text`
- `enabled`
- `accessibilityGroup`
- `accessibilityLevel`
- `accessibilityText`
- `accessibilityDescription`
- `intercepted`

Therefore, use this tool on output from `process-uitree`.

### Focusability logic

The core rules are:

1. If `accessibilityLevel == "no"`, the node is not focusable.
2. The node must first satisfy either self-focusability or aggregate focusability.
3. If all three `intercepted` entries are 0, the node is focusable.
4. The node is also focusable if `accessibilityLevel == "yes"` and it is not blocked by `intercepted[0]`.
5. Otherwise, the node is not focusable.

Here:

- `selfFocusable(node)` is true if `clickable == true`, `checked == true`, or any of `text`, `accessibilityText`, and `accessibilityDescription` is nonempty.
- `aggregateFocusable(node)` is true in either of two cases:
  - When `accessibilityGroup == true`, the current node's own `text`, `accessibilityText`, or `accessibilityDescription` is nonempty.
  - When `enabled == false`, the current node's own `text` or `accessibilityText` is nonempty.

The current version of `process-uitree` first writes Boolean `focus` values measured via HDC. `apply-focus` preserves these values by default and recalculates them using the above rules only when `--recompute` is specified.

### Outputs

#### A. Output file

The output retains the original tree structure, with each node's `attributes.focus` set to a Boolean value.

Example:

```json
{
  "attributes": {
    "type": "Button",
    "key": "auto_key_xxx",
    "focus": true
  },
  "children": []
}
```

#### B. Terminal output

The output includes:

- Input tree path.
- Total number of nodes.
- Number of nodes with `focus=true`.
- Output file path.

Example:

```text
Input tree: C:\path\to\ccc\uitree-processed\tmp76zrh8bs.processed.json
Processed 241 node(s).
Focusable node(s): 38.
Output saved to: C:\path\to\ccc\uitree-focused\tmp76zrh8bs.processed.focus.json
```

## Tool 5: `detect-focus-penetration`

### Purpose

This tool independently reads a processed UI tree containing `attributes.focus` and a matching focus-order JSON file in `focusByHdc/` to detect focus leakage through dialogs or overlays.

It performs the following steps:

- Reconstruct the focus order measured via HDC from `accessibilityIdSequence`.
- Identify focus transitions from an upper overlay to lower-layer content using the lowest common ancestor of the focused nodes and their sibling branches in the UI tree.
- Determine whether the lower branch resembles underlying main content, a backdrop, or another lower-layer region.
- Produce two result categories: `penetratedFocuses` for leakage into underlying content, and `outsideOverlayFocuses` for focus leaving the overlay without necessarily entering the main content.

`rule-detection` reuses this logic and converts `penetratedFocuses` into first-category `R4-B` issues. The standalone tool is mainly intended for debugging focus-leakage decisions.

### Supported invocations

```bat
tools\detect-focus-penetration.cmd --tree <processed-ui-tree-json> [--focus-hdc <json>] [--out <json>]
```

```bat
node tools\detect-focus-penetration.js --tree <processed-ui-tree-json> [--focus-hdc <json>] [--out <json>]
```

### Parameters

| Parameter     | Required | Value                                                         | Description                                                                                                                                           |
| ------------- | -------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--tree`      | Yes      | Processed/focused UI tree JSON containing `attributes.focus`. | Usually output from `process-uitree`; output from `apply-focus` is also supported.                                                                    |
| `--focus-hdc` | No       | Path to the HDC focus-order JSON file.                        | Defaults to `ccc/focusByHdc/<tree-filename>.json`; the matching original tree name can be inferred from `.processed` or `.processed.focus` filenames. |
| `--out`       | No       | Output JSON file path.                                        | If omitted, use the default output path.                                                                                                              |
| `--help`      | No       | No value                                                      | Print help.                                                                                                                                           |

### Default output paths

If `--out` is omitted, the default output is:

```text
ccc/focus-penetration/<input-filename>.focus-penetration.json
```

For example, given the input:

```text
ccc/uitree-processed/ui_20260508_195254_000.processed.json
```

The default output is:

```text
ccc/focus-penetration/ui_20260508_195254_000.processed.focus-penetration.json
```

### Examples

#### 1. Use the default matching HDC focus-order file

```bat
tools\detect-focus-penetration.cmd --tree C:\path\to\ccc\uitree-processed\ui_20260508_195254_000.processed.json
```

#### 2. Specify the HDC focus-order file and output path explicitly

```bat
tools\detect-focus-penetration.cmd --tree C:\path\to\ccc\uitree-processed\ui_20260508_195254_000.processed.json --focus-hdc C:\path\to\ccc\focusByHdc\ui_20260508_195254_000.json --out C:\path\to\ccc\focus-penetration\custom.focus-penetration.json
```

### Outputs

#### A. Output file

The output is a JSON object containing input paths, summary statistics, overlay contexts, and detected focus-leakage records:

```json
{
  "schemaVersion": 1,
  "input": {
    "tree": "C:\\path\\to\\ccc\\uitree-processed\\ui.processed.json",
    "focusByHdc": "C:\\path\\to\\ccc\\focusByHdc\\ui.json"
  },
  "summary": {
    "focusSequenceLength": 12,
    "overlayContextCount": 1,
    "penetratedFocusCount": 2,
    "outsideOverlayFocusCount": 0
  },
  "overlayContexts": [],
  "penetratedFocuses": [],
  "outsideOverlayFocuses": []
}
```

Here:

- `overlayContexts`: Identified contexts of transitions between overlays and underlying branches.
- `penetratedFocuses`: Records of focus moving from an overlay to suspected underlying main content; converted to `R4-B` by `rule-detection`.
- `outsideOverlayFocuses`: Records of focus leaving an overlay for a lower branch that does not resemble main content; provided for reference by default.

#### B. Terminal output

The output includes:

- Input tree path.
- HDC focus-order JSON path.
- Focus sequence length.
- Number of identified overlay contexts.
- Number of detected focus-leakage records.
- Number of transitions outside overlays that were not classified as leakage into main content.
- Output file path.

### Notes

- Input tree nodes must have `attributes.accessibilityId` to align with the HDC focus order.
- `focusByHdc` must contain `accessibilityIdSequence`.
- This tool only produces standalone diagnostic results, not `issues`. Use `rule-detection` to include focus leakage in the final report.

## Tool 6: `rule-detection`

### Purpose

This tool reads processed UI tree JSON containing `attributes.focus`, traverses the entire tree depth first, and produces two result categories:

- `issues`: The first category, with at most one record per node according to the priority order `R4-B -> R1 -> R2 -> R3 -> R4-A`.
- `suspicions`: The second category, checking `R5-A / R5-B / R5-C / R5-D / R6-A / R7-A / R7-B / R7-C`; multiple records per node are allowed.

The two categories are independent, so a node can appear in both `issues` and `suspicions`.

When focus leakage is detected using the matching `focusByHdc/` JSON file, leaked focus targets are recorded as `R4-B` with priority. The underlying UI subtree reached through leakage is excluded from second-category `suspicions` checks, preventing subsequent MLLM review from analyzing underlying components already separated by the overlay.

This tool supports focus-rule auditing and batch validation.

### Supported invocations

```bat
tools\rule-detection.cmd --tree <processed-ui-tree-json> [--focus-hdc <json>] [--out <output-json>]
```

```bat
node tools\rule-detection.js --tree <processed-ui-tree-json> [--focus-hdc <json>] [--out <output-json>]
```

### Parameters

| Parameter     | Required | Value                                                        | Description                                                                                                                                           |
| ------------- | -------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--tree`      | Yes      | Path to JSON generated by `process-uitree` or `apply-focus`. | The input tree normally already contains fields such as `intercepted` and `accessibilityLevel`.                                                       |
| `--focus-hdc` | No       | Path to the HDC focus-order JSON file.                       | Defaults to `ccc/focusByHdc/<tree-filename>.json`; the matching original tree name can be inferred from `.processed` or `.processed.focus` filenames. |
| `--out`       | No       | Output JSON file path.                                       | If omitted, use the default output path.                                                                                                              |
| `--help`      | No       | No value                                                     | Print help.                                                                                                                                           |

### Default output paths

If `--out` is omitted, the default output is:

```text
ccc/rule-detection/<input-filename>.rules.json
```

For example, given the input:

```text
ccc/uitree-focused/ui_20260421_211507_000.processed.focus.json
```

The default output is:

```text
ccc/rule-detection/ui_20260421_211507_000.processed.focus.rules.json
```

### Examples

#### 1. Use the default output path

```bat
tools\rule-detection.cmd --tree C:\path\to\ccc\uitree-processed\ui_20260421_211507_000.processed.json
```

#### 2. Specify a custom output path

```bat
tools\rule-detection.cmd --tree C:\path\to\ccc\uitree-processed\ui_20260421_211507_000.processed.json --out C:\path\to\ccc\rule-detection\custom.rules.json
```

#### 3. Specify the HDC focus-order file explicitly

```bat
tools\rule-detection.cmd --tree C:\path\to\ccc\uitree-processed\ui_20260421_211507_000.processed.json --focus-hdc C:\path\to\ccc\focusByHdc\ui_20260421_211507_000.json
```

### Rule-detection logic

For each node, the following fields are first extracted and normalized:

- `clickable`
- `checkable`
- `focus`
- `accessibilityGroup`
- `text`
- `accessibilityText`
- `accessibilityDescription`
- `originalText`
- `accessibilityLevel`
- `intercepted`
- `type`

#### First category: `issues`

Rules are checked in the following priority order. Only the first matching rule is recorded for each node:

1. `R4-B`: After an action dialog or overlay opens, components on the underlying main screen remain focusable, allowing the screen reader to switch focus unpredictably between the dialog and underlying components and disrupting interaction.
2. `R1`: The node is interactive and has `accessibilityLevel == "no"`; or the node is noninteractive, at least one of `text`, `accessibilityText`, `accessibilityDescription`, and `originalText` is nonempty, no entry in `intercepted` is `1`, and `accessibilityLevel == "no"`.
3. `R2`: The node is intercepted by an ancestor with `accessibilityGroup == true`, is itself interactive, and has `accessibilityLevel != "yes"`.
4. `R3`: The node is intercepted by an ancestor with `enabled == false`, has `clickable == true`, and has empty `text`, `accessibilityText`, and `accessibilityDescription`.
5. `R4-A`: The node is intercepted by an ancestor with `accessibilityGroup == true` or by a clickable parent, has text and `accessibilityLevel == "yes"`, but has no interaction action of its own.

#### Second category: `suspicions`

For this category, the tool also computes statistics for direct children, children and grandchildren, and the entire subtree where required by a rule. A node can match multiple rules:

If first-category checks have detected `R4-B` focus leakage, the tool adds the corresponding underlying UI root nodes and their subtrees to a skip set. These nodes are excluded from second-category candidate checks in `analyzeSuspiciousNode(node)`.

1. `R5-A`: The parent is focusable and has neither `accessibilityText` nor `accessibilityDescription` of its own. If `accessibilityGroup == true`, check whether at least 2 descendants in the entire subtree have a nonempty `text`, `accessibilityText`, `originalText`, or `accessibilityDescription` field. If `clickable == true`, count such descendants only within its `clickable == false` branches; when traversal reaches a child with `clickable == true`, skip that child and its entire branch.
2. `R5-B`: The parent is not focusable, grouped, or clickable, but has at least 2 direct children that contain text and are focusable but not clickable.
3. `R5-C`: A `Text` component is focusable but not clickable, has neither `accessibilityText` nor `accessibilityDescription`, and its `text` contains no letters, numbers, or other meaningful characters.
4. `R5-D`: The node has `focus == true`, `clickable != true`, empty `text` and `originalText`, and nonempty `accessibilityText` or `accessibilityDescription`. Such nodes may represent additional focus targets induced by semantic attributes.
5. `R6-A`: The node has `clickable == true`, has at least 1 descendant with `clickable == true` within two levels, and lacks either `accessibilityText` or `accessibilityDescription`.
6. `R7-A`: An `Image` component is focusable and has empty `accessibilityText` and `accessibilityDescription`. Such an image may form a separate focus target in a split image-text interaction.
7. `R7-B`: The node is clickable and focusable, with one or more `Image` components and at least one `Text` component in nonclickable branches within two descendant levels. The parent has no `accessibilityText`; at least one `Image` is nonclickable and has no `accessibilityText`; and at least one `Text` is nonclickable and has nonempty `text`.
8. `R7-C`: An `Image` component is not focusable, clickable, or checkable, has empty `accessibilityText`, `accessibilityDescription`, `text`, and `originalText`, and satisfies `intercepted[0] + intercepted[1] + intercepted[2] < 1`. Such an image exposes no semantics of its own and is not covered by a parent's grouping mechanism, potentially making informative image content imperceptible.

### Outputs

#### A. Output file

The output is a JSON object containing input paths, summary statistics, `issues`, and `suspicions`:

```json
{
  "inputTree": "C:\\path\\to\\ccc\\uitree-processed\\ui_20260421_211507_000.processed.json",
  "summary": {
    "totalNodes": 241,
    "issueCount": 3,
    "ruleCounts": {
      "R4-B": 0,
      "R1": 1,
      "R2": 0,
      "R3": 1,
      "R4-A": 1
    },
    "issueRuleCounts": {
      "R4-B": 0,
      "R1": 1,
      "R2": 0,
      "R3": 1,
      "R4-A": 1
    },
    "focusPenetration": {
      "enabled": true,
      "focusByHdcPath": "C:\\path\\to\\ccc\\focusByHdc\\ui_20260421_211507_000.json",
      "overlayContextCount": 0,
      "penetratedFocusCount": 0,
      "skippedSuspicionRootCount": 0,
      "warning": ""
    },
    "suspicionCount": 2,
    "suspicionRuleCounts": {
      "R5-A": 1,
      "R5-B": 0,
      "R5-C": 0,
      "R5-D": 0,
      "R6-A": 0,
      "R7-A": 1,
      "R7-B": 0,
      "R7-C": 0
    }
  },
  "issues": [
    {
      "findingId": "R1:42",
      "nodeId": "42",
      "accessibilityId": "42",
      "key": "auto_key_xxx",
      "type": "Button",
      "bounds": "[48,320][1224,412]",
      "origBounds": "[48,188][1224,280]",
      "ruleId": "R1",
      "problemType": "Missing focus",
      "comment": "Interactive components should not be hidden from accessibility..."
    }
  ],
  "suspicions": [
    {
      "findingId": "R5-A:123",
      "nodeId": "123",
      "accessibilityId": "123",
      "key": "auto_key_yyy",
      "type": "Row",
      "bounds": "[48,420][1224,560]",
      "origBounds": "[48,288][1224,428]",
      "ruleId": "R5-A",
      "problemType": "Suspected text aggregation boundary issue",
      "comment": "If the child components' text is semantically discontinuous or the combined spoken text is excessively long..."
    }
  ]
}
```

An `issues` entry matching `R4-B` also includes a `penetration` object recording the focus order at the leakage event, the overlay root, the underlying UI root, and boundary focus targets.

Each `issues` / `suspicions` entry has a stable `findingId`, normally in the form `ruleId:accessibilityId`, such as `R6-A:123`. Multiple findings for the same rule and node receive suffixes such as `#2` and `#3`. `nodeId` is the node's `accessibilityId`; `key` remains reserved for source-code lookup. `hierarchy` is passed from the processed UI tree to the rule results and final report.

#### B. Terminal output

The output includes:

- Input tree path.
- HDC focus-order JSON path.
- Total number of nodes.
- Total number of first-category issues.
- Number of first-category matches for each rule.
- Number of focus-leakage contexts and matches, and number of skipped underlying UI roots.
- Total number of second-category candidates.
- Number of second-category matches for each rule.
- Output file path.

Example:

```text
Input tree: C:\path\to\ccc\uitree-processed\ui_20260421_211507_000.processed.json
Focus-by-HDC JSON: C:\path\to\ccc\focusByHdc\ui_20260421_211507_000.json
Processed 241 node(s).
Detected 3 issue(s).
R4-B: 0.
R1: 1.
R2: 0.
R3: 1.
R4-A: 1.
Focus penetration contexts: 0.
Focus penetration issue(s): 0.
Focus penetration skipped suspicion root(s): 0.
Detected 2 suspicion(s).
R5-A: 1.
R5-B: 0.
R5-C: 0.
R5-D: 0.
R6-A: 0.
R7-A: 1.
R7-B: 0.
R7-C: 0.
Output saved to: C:\path\to\ccc\rule-detection\ui_20260421_211507_000.processed.rules.json
```

## Tool 7: `draw-focus-boxes`

### Purpose

This tool reads UI tree JSON containing `focus=true/false` and a screenshot, then draws green rectangles around the `bounds` of all nodes with `focus=true`.

It supports visual validation.

### Supported invocations

```bat
tools\draw-focus-boxes.cmd --tree <focused-ui-tree-json> --image <image-path> [--out <output-image>] [--width <n>] [--space <mode>]
```

```bat
python tools\draw-focus-boxes.py --tree <focused-ui-tree-json> --image <image-path> [--out <output-image>] [--width <n>] [--space <mode>]
```

### Parameters

| Parameter | Required | Value                                           | Description                                         |
| --------- | -------- | ----------------------------------------------- | --------------------------------------------------- |
| `--tree`  | Yes      | Path to UI tree JSON containing `focus` fields. | The input tree must already contain `focus` fields. |
| `--image` | Yes      | Original screenshot path.                       | Any image format readable by Pillow is supported.   |
| `--out`   | No       | Output image path.                              | If omitted, use the default output path.            |
| `--width` | No       | Positive integer, such as `1`, `3`, or `5`.     | Rectangle outline width; default: `3`.              |
| `--space` | No       | `auto` / `bounds` / `origBounds`.               | Coordinate space; default: `auto`.                  |
| `--help`  | No       | No value                                        | Print help.                                         |

### Choosing `--space`

- `auto`
  Automatically choose the root node's `bounds` or `origBounds`, whichever has an aspect ratio closer to that of the image.
- `bounds`
  Force use of the root node's `attributes.bounds`.
- `origBounds`
  Force use of the root node's `attributes.origBounds`.

An error is raised if the root node lacks the specified field.

### Default output paths

If `--out` is omitted, the default output is:

```text
ccc/focus-box-images/<image-name>.focus-box<original-extension>
```

For example, given this input image:

```text
ccc/images/tmp7k9ak2k_.png
```

The default output is:

```text
ccc/focus-box-images/tmp7k9ak2k_.focus-box.png
```

### Examples

#### 1. Use default parameters

```bat
tools\draw-focus-boxes.cmd --tree C:\path\to\ccc\uitree-focused\tmp76zrh8bs.processed.focus.json --image C:\path\to\ccc\images\tmp7k9ak2k_.png
```

#### 2. Specify line width and coordinate space

```bat
tools\draw-focus-boxes.cmd --tree C:\path\to\ccc\uitree-focused\tmp76zrh8bs.processed.focus.json --image C:\path\to\ccc\images\tmp7k9ak2k_.png --width 5 --space origBounds
```

#### 3. Specify the output file

```bat
tools\draw-focus-boxes.cmd --tree C:\path\to\ccc\uitree-focused\tmp76zrh8bs.processed.focus.json --image C:\path\to\ccc\images\tmp7k9ak2k_.png --out C:\path\to\ccc\focus-box-images\custom.png
```

### Outputs

#### A. Output image

The output is a new image containing the original image with green rectangle outlines added.

#### B. Terminal output

The output includes:

- Input focused tree path.
- Input image path.
- Coordinate space used.
- Root reference bounds.
- Image dimensions.
- Number of focus boxes drawn.
- Output image path.

Example:

```text
Focused tree: C:\path\to\ccc\uitree-focused\tmp76zrh8bs.processed.focus.json
Image: C:\path\to\ccc\images\tmp7k9ak2k_.png
Coordinate space: origBounds
Reference bounds: (0, 0, 1260, 2720)
Image size: (1260, 2720)
Focus boxes drawn: 38
Output saved to: C:\path\to\ccc\focus-box-images\tmp7k9ak2k_.focus-box.png
```

### Notes

- Each input node with `focus=true` must have a valid `bounds` string in the format `[left,top][right,bottom]`.
- The root node must have at least one of `bounds` and `origBounds` for coordinate mapping.

## Tool 8: `draw-issues-boxes`

### Purpose

This tool reads an image that already contains green focus boxes and the JSON output of `rule-detection`, then overlays red rectangles around the problem nodes in the `issues` array.

To reduce overlap with existing green boxes, red boxes are expanded outward by default. A small red number at the top-left of each box indicates its position in the `issues` array.

### Supported invocations

```bat
tools\draw-issues-boxes.cmd --rules <rule-detection-json> --image <focus-box-image> [--out <output-image>] [--width <n>] [--padding <n>] [--space <mode>]
```

```bat
python tools\draw-issues-boxes.py --rules <rule-detection-json> --image <focus-box-image> [--out <output-image>] [--width <n>] [--padding <n>] [--space <mode>]
```

### Parameters

| Parameter   | Required | Value                                          | Description                                                |
| ----------- | -------- | ---------------------------------------------- | ---------------------------------------------------------- |
| `--rules`   | Yes      | Path to JSON generated by `rule-detection`.    | Read only its `issues` array and `inputTree`.              |
| `--image`   | Yes      | Path to an image containing green focus boxes. | Usually output from `draw-focus-boxes`.                    |
| `--out`     | No       | Output image path.                             | If omitted, use the default output path.                   |
| `--width`   | No       | Positive integer, such as `1`, `3`, or `5`.    | Red rectangle outline width; default: `3`.                 |
| `--padding` | No       | Nonnegative integer, such as `0`, `4`, or `6`. | Outward expansion of each red box in pixels; default: `6`. |
| `--space`   | No       | `auto` / `bounds` / `origBounds`.              | Coordinate space; default: `auto`.                         |
| `--help`    | No       | No value                                       | Print help.                                                |

### Choosing `--space`

- `auto`
  Use the root coordinates of `inputTree` in the `rule-detection` results to select the coordinate space with the aspect ratio closest to the target image.
- `bounds`
  Force use of `issues[*].bounds` and the root node's `attributes.bounds`.
- `origBounds`
  Force use of `issues[*].origBounds` and the root node's `attributes.origBounds`.

### Default output paths

If `--out` is omitted, the default output is:

```text
ccc/issues-box-images/<image-name>.issues-box<original-extension>
```

For example, given this input image:

```text
ccc/focus-box-images/ui_20260424_140304_000.focus-box.png
```

The default output is:

```text
ccc/issues-box-images/ui_20260424_140304_000.issues-box.png
```

### Examples

#### 1. Use default parameters

```bat
tools\draw-issues-boxes.cmd --rules C:\path\to\ccc\rule-detection\ui_20260424_140304_000.processed.focus.rules.json --image C:\path\to\ccc\focus-box-images\ui_20260424_140304_000.focus-box.png
```

#### 2. Specify red-box padding and coordinate space

```bat
tools\draw-issues-boxes.cmd --rules C:\path\to\ccc\rule-detection\ui_20260424_140304_000.processed.focus.rules.json --image C:\path\to\ccc\focus-box-images\ui_20260424_140304_000.focus-box.png --padding 10 --space origBounds
```

#### 3. Specify the output file

```bat
tools\draw-issues-boxes.cmd --rules C:\path\to\ccc\rule-detection\ui_20260424_140304_000.processed.focus.rules.json --image C:\path\to\ccc\focus-box-images\ui_20260424_140304_000.focus-box.png --out C:\path\to\ccc\issues-box-images\custom.png
```

### Outputs

#### A. Output image

The output is a new image that preserves the original green focus boxes and adds red issue boxes with their corresponding indices.

#### B. Terminal output

The output includes:

- Input rule-detection JSON path.
- Resolved focused tree path.
- Input image path.
- Coordinate space used.
- Root reference bounds.
- Image dimensions.
- Total number of entries in `issues`.
- Number of red boxes actually drawn.
- Number of issues skipped.
- Red-box padding in pixels.
- Output image path.

Example:

```text
Rules JSON: C:\path\to\ccc\rule-detection\ui_20260424_140304_000.processed.focus.rules.json
Focused tree: C:\path\to\ccc\uitree-focused\ui_20260424_140304_000.processed.focus.json
Image: C:\path\to\ccc\focus-box-images\ui_20260424_140304_000.focus-box.png
Coordinate space: origBounds
Reference bounds: (0, 131, 1272, 1945)
Image size: (1272, 1814)
Issues in JSON: 13
Issue boxes drawn: 13
Skipped issues: 0
Box padding: 6
Output saved to: C:\path\to\ccc\issues-box-images\ui_20260424_140304_000.issues-box.png
```

### Notes

- This tool processes only `issues`; it does not draw boxes for `suspicions`.
- The `rule-detection` output must contain an accessible `inputTree` path.
- If `--space bounds` or `--space origBounds` is specified, the corresponding field must exist on both the root node and every issue.

## Tool 9: `pack-suspicion-data`

### Purpose

This tool reads `suspicions` from the `rule-detection` output and packages contextual evidence for each entry.

The package contains:

- A local focus tree: Prefer an exact node match using the current candidate's `accessibilityId`, then extract that node and all its descendants.
- An annotated component image: Draw the current candidate component's bounds in red on the original screenshot.
- Local source code: Included only for second-category `R6-A` / `R7-A` / `R7-B` candidates and retrieved using `add-arkui-keys --find-key`.

By default, the tool creates a directory:

```text
ccc/suspicion-data/<focused-tree-name>-suspicion-data
```

It contains:

```text
<focused-tree-name>-suspicion-data/
├── suspicions.json
└── images/
    ├── 001_auto_key_xxx_R7-A.png
    ├── 002_auto_key_xxx_R5-B.png
    └── ...
```

### Supported invocations

```bat
tools\pack-suspicion-data.cmd --rules <rules-json> --image <image-path> [--tree <focused-tree-json>] [--root <ets-root>] [--out <output-dir>] [--width <n>] [--padding <n>] [--space <mode>]
```

```bat
python tools\pack-suspicion-data.py --rules <rules-json> --image <image-path> [--tree <focused-tree-json>] [--root <ets-root>] [--out <output-dir>] [--width <n>] [--padding <n>] [--space <mode>]
```

### Parameters

| Parameter   | Required | Value                                           | Description                                                     |
| ----------- | -------- | ----------------------------------------------- | --------------------------------------------------------------- |
| `--rules`   | Yes      | Path to JSON generated by `rule-detection`.     | Read its `suspicions` array and `inputTree`.                    |
| `--image`   | Yes      | Original screenshot path.                       | Used to generate a separate annotated image for each candidate. |
| `--tree`    | No       | Path to processed/focused tree JSON.            | Defaults to `rules.inputTree`.                                  |
| `--root`    | No       | Path to the `.ets` root directory.              | Required to package `code[]` for second-category candidates.    |
| `--out`     | No       | Output directory path.                          | If omitted, use the default output directory.                   |
| `--width`   | No       | Positive integer, such as `3`, `5`, or `8`.     | Red-box outline width in annotated images; default: `5`.        |
| `--padding` | No       | Nonnegative integer, such as `4`, `8`, or `12`. | Outward expansion of red boxes in pixels; default: `8`.         |
| `--space`   | No       | `auto` / `bounds` / `origBounds`.               | Coordinate space for annotated images; default: `auto`.         |
| `--help`    | No       | No value                                        | Print help.                                                     |

### Packaging rules

#### First category

Includes:

- `R5-A`
- `R5-B`
- `R5-C`
- `R5-D`
- `R7-C`

For this category, only the following are packaged:

- `tree`
- `ui_path`

The corresponding `code` field is an empty array.

#### Second category

Includes:

- `R6-A`
- `R7-A`
- `R7-B`

For this category, the package contains:

- `tree`
- `ui_path`
- `code`

`code` is assembled in two stages:

1. Call `add-arkui-keys --find-key` with the current candidate's `key`.
2. Check whether every nonempty `key` in the local focus tree appears in the initially retrieved code block. Query any missing keys and append their results.

Thus, `code` is an array whose entries retain the query key, file path, component name, start and end line numbers, and code block.

Local focus-tree extraction prioritizes `accessibilityId`. This avoids repeatedly selecting the first list item when multiple nodes share a `key` because list items reuse the same source block. Only when `accessibilityId` is missing or cannot be matched does the tool fall back first to matching `type + bounds + origBounds`, and then to matching `key`.

### Automatic discovery of `--root`

If `--root` is omitted, the tool attempts to discover the `.ets` root directory using `pagePath` from the input tree's root node.

If automatic discovery fails:

- First-category candidates can still be packaged normally.
- The `code` field for second-category candidates falls back to `[]`.
- The reason is recorded in the `warnings` array of `suspicions.json`.

### Outputs

#### A. `suspicions.json`

The output is a JSON object containing input information, summary statistics, warnings, and the packaged data for each candidate. For example:

```json
{
  "suspicions-id": "ui_20260425_150232_000.processed.focus-suspicion-data",
  "generatedAt": "2026-04-25T11:47:56Z",
  "input": {
    "rules": "C:\\path\\to\\ccc\\rule-detection\\ui_20260425_150232_000.processed.focus.rules.json",
    "tree": "C:\\path\\to\\ccc\\uitree-focused\\ui_20260425_150232_000.processed.focus.json",
    "image": "C:\\path\\to\\ccc\\images\\ui_20260425_150232_000.png",
    "etsRoot": "C:\\path\\to\\sample-app\\entry\\src\\main\\ets",
    "coordinateSpace": "origBounds"
  },
  "summary": {
    "suspicionCount": 13,
    "firstClassCount": 6,
    "secondClassCount": 7
  },
  "warnings": [],
  "suspicions": [
    {
      "findingId": "R7-A:123",
      "suspicion-key": "R7-A:123",
      "nodeId": "123",
      "accessibilityId": "123",
      "key": "auto_key_xxx",
      "ruleId": "R7-A",
      "suspicion-problemType": "Suspected split image-text interaction",
      "type": "Image",
      "bounds": "[0,132][1272,612]",
      "origBounds": "[0,131][1272,612]",
      "tree": {},
      "code": [],
      "ui_path": "images/001_R7-A_123_R7-A.png"
    }
  ]
}
```

#### B. Annotated images

Each candidate produces a separate image annotated on the original screenshot. Its path is written to the entry's `ui_path`.

### Examples

#### 1. Use the default output directory

```bat
tools\pack-suspicion-data.cmd --rules C:\path\to\ccc\rule-detection\ui_20260425_150232_000.processed.focus.rules.json --tree C:\path\to\ccc\uitree-focused\ui_20260425_150232_000.processed.focus.json --image C:\path\to\ccc\images\ui_20260425_150232_000.png --root C:\path\to\sample-app\entry\src\main\ets
```

#### 2. Omit `--tree`

```bat
tools\pack-suspicion-data.cmd --rules C:\path\to\ccc\rule-detection\ui_20260425_150232_000.processed.focus.rules.json --image C:\path\to\ccc\images\ui_20260425_150232_000.png --root C:\path\to\sample-app\entry\src\main\ets
```

#### 3. Specify a custom output directory

```bat
tools\pack-suspicion-data.cmd --rules C:\path\to\ccc\rule-detection\ui_20260425_150232_000.processed.focus.rules.json --image C:\path\to\ccc\images\ui_20260425_150232_000.png --root C:\path\to\sample-app\entry\src\main\ets --out C:\path\to\ccc\suspicion-data\custom-package
```

### Terminal output

The output includes:

- Input `rules` / `tree` / `image` paths.
- Resolved `etsRoot`.
- Coordinate space and root reference bounds.
- Number of candidates packaged.
- Number of candidates in each of the two categories.
- Number of warnings.
- Output directory path.

Example:

```text
Rules JSON: C:\path\to\ccc\rule-detection\ui_20260425_150232_000.processed.focus.rules.json
Focused tree: C:\path\to\ccc\uitree-focused\ui_20260425_150232_000.processed.focus.json
Image: C:\path\to\ccc\images\ui_20260425_150232_000.png
ETS root: C:\path\to\sample-app\entry\src\main\ets
Coordinate space: origBounds
Reference bounds: (0, 0, 1272, 2756)
Packed suspicions: 13
First-class suspicions: 6
Second-class suspicions: 7
Warnings: 0
Output saved to: C:\path\to\ccc\suspicion-data\ui_20260425_150232_000.processed.focus-suspicion-data
```

## Tool 10: `mllm-review-runner`

### Purpose

This tool reads a `suspicion-data` directory, iterates over its `suspicions`, invokes a multimodal model to review each candidate, and aggregates the results into:

- `mllm-results.json`
- `mllm-results.jsonl`
- `mllm-results.csv`

For each candidate, the review process:

1. Selects the corresponding rule-card prompt using `ruleId`.
2. Reads the image with red boxes specified by the entry's `ui_path`.
3. Calls the MLLM API.
4. Requires the model to return strict JSON.
5. Performs local JSON-schema-style validation.
6. Retries failures according to `--retry`; by default, `1` additional attempt is made.
7. If all attempts fail, records an `uncertain` fallback result for subsequent manual review. HTTP timeouts, network errors, JSON parsing failures, and local validation failures all use this fallback, so failure on one candidate does not abort the entire batch.

### Supported invocations

```bat
tools\mllm-review-runner.cmd --input <suspicion-data-dir> [--api-key <zhipu-api-key>] [--model <model>] [--api-url <url>] [--out-dir <dir>] [--retry <n>] [--timeout <seconds>] [--temperature <n>] [--max-tokens <n>] [--thinking enabled|disabled] [--limit <n>]
```

```bat
python tools\mllm-review-runner.py --input <suspicion-data-dir> [--api-key <zhipu-api-key>] [--model <model>] [--api-url <url>] [--out-dir <dir>] [--retry <n>] [--timeout <seconds>] [--temperature <n>] [--max-tokens <n>] [--thinking enabled|disabled] [--limit <n>]
```

`--input` also accepts the path to `suspicions.json` directly.

### Parameters

| Parameter       | Required | Value                                                          | Description                                                                       |
| --------------- | -------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `--input`       | Yes      | Path to a `suspicion-data` directory or its `suspicions.json`. | The tool locates `suspicions.json` and `images/` automatically.                   |
| `--api-key`     | No       | Zhipu API key.                                                 | If omitted, read `ZHIPU_API_KEY` from the environment.                            |
| `--model`       | No       | Model name, such as `glm-4.6v`.                                | Default: `glm-4.6v`.                                                              |
| `--api-url`     | No       | Chat Completions endpoint URL.                                 | Default: `https://open.bigmodel.cn/api/paas/v4/chat/completions`.                 |
| `--out-dir`     | No       | Output directory.                                              | Defaults to the input package directory, alongside `suspicions.json`.             |
| `--retry`       | No       | Nonnegative integer.                                           | Additional attempts after failure; default: `1`, for at most 2 attempts in total. |
| `--timeout`     | No       | Positive integer in seconds.                                   | Timeout for a single HTTP request; default: `120`.                                |
| `--temperature` | No       | Floating-point number, such as `0.1`.                          | Temperature passed to the model.                                                  |
| `--max-tokens`  | No       | Positive integer.                                              | Maximum number of output tokens passed to the model.                              |
| `--thinking`    | No       | `enabled` / `disabled`.                                        | Whether to enable the model's thinking mode; default: `disabled`.                 |
| `--limit`       | No       | Positive integer.                                              | Process only the first `n` entries in `suspicions`, for debugging.                |

### Default output paths

If `--out-dir` is omitted, result files are written directly to the input package directory, alongside `suspicions.json` and `images/`:

```text
ccc/suspicion-data/<package-name>/mllm-results.json
ccc/suspicion-data/<package-name>/mllm-results.jsonl
ccc/suspicion-data/<package-name>/mllm-results.csv
```

### Outputs

#### A. `mllm-results.json`

Contains:

- Input parameters for this review run.
- Summary statistics.
- Review results for each candidate.

Each result contains these core fields:

- `findingId`
- `suspicionKey`
- `nodeId`
- `accessibilityId`
- `key`
- `ruleId`
- `decision`
- `errorType`
- `severity`
- `confidence`
- `evidence`
- `expectedFocus`
- `repairAction`
- `repairTargetKey`
- `repairSuggestion`
- `imagePath`
- `runnerStatus`
- `attemptCount`
- `latencyMs`
- `requestId`
- `rawResponse`

#### B. `mllm-results.jsonl`

One flattened judgment per line, suitable for subsequent batch processing with scripts.

#### C. `mllm-results.csv`

The same results as `jsonl`, converted to tabular form for direct inspection or import into Excel.

### Examples

#### 1. Process a `suspicion-data` directory directly

```bat
tools\mllm-review-runner.cmd --input C:\path\to\ccc\suspicion-data\ui_20260426_103742_000.processed.focus-suspicion-data --api-key "YOUR_ZHIPU_API_KEY" --model glm-4.6v
```

#### 2. Process only the first 2 candidates for debugging

```bat
tools\mllm-review-runner.cmd --input C:\path\to\ccc\suspicion-data\ui_20260426_103742_000.processed.focus-suspicion-data --api-key "YOUR_ZHIPU_API_KEY" --model glm-4.6v --limit 2
```

#### 3. Read the API key from the environment

```powershell
$env:ZHIPU_API_KEY="YOUR_ZHIPU_API_KEY"
tools\mllm-review-runner.cmd --input C:\path\to\ccc\suspicion-data\ui_20260426_103742_000.processed.focus-suspicion-data
```

### Notes

- The input directory must contain `suspicions.json`.
- Each `ui_path` in `suspicions.json` must point to an accessible image file.
- This tool does not modify `suspicions.json`, source code, or images; it only generates result files in the output directory.
- Invalid JSON responses or fields that violate the constraints trigger automatic retries.
- If retries also fail, the entry is recorded as `runnerStatus=fallback_uncertain`.

## Tool 11: `final-detection-report`

### Purpose

This tool combines the results of `rule-detection` and `mllm-review-runner` into the final detection outputs:

1. Add blue boxes for `suspicions` with `decision=true_error` or `decision=uncertain` to the image that already contains red `issues` boxes.
2. Generate a final report directory containing `json/jsonl/csv/html` versions. Reports list `issues` first, followed by `suspicions` judged by the MLLM as `true_error` or `uncertain`.
3. Optionally accept an `.ets` source root directory, use `add-arkui-keys --find-key` to locate source code for the final findings, and add `Code address` information to the report.

Blue-box rendering rules:

- Use coordinates from `bounds` or `origBounds`.
- Use blue outlines.
- Apply greater outward padding by default than `draw-issues-boxes`.
- Place a number just outside the bottom-right corner to indicate the retained `suspicion` index.
- Add a white margin below the image to accommodate labels for boxes near the bottom edge.

### Supported invocations

```bat
tools\final-detection-report.cmd --mllm <mllm-results-json> --image <issues-box-image> --rules <rule-detection-json> [--root <ets-root>] [--image-out <output-image>] [--report-out <output-dir>] [--width <n>] [--padding <n>] [--space <mode>]
```

```bat
python tools\final-detection-report.py --mllm <mllm-results-json> --image <issues-box-image> --rules <rule-detection-json> [--root <ets-root>] [--image-out <output-image>] [--report-out <output-dir>] [--width <n>] [--padding <n>] [--space <mode>]
```

To regenerate an existing final report using the latest HTML layout, without rerunning detection or source-location queries:

```bat
tools\final-detection-report.cmd --html-from-json <final-detection-report.json> [--html-out <output-html>]
```

```bat
python tools\final-detection-report.py --html-from-json <final-detection-report.json> [--html-out <output-html>]
```

### Parameters

| Parameter          | Required                        | Value                                                        | Description                                                                                                                                      |
| ------------------ | ------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--mllm`           | Yes, for full generation        | Path to `mllm-results.json`.                                 | Read entries with `decision=true_error` or `decision=uncertain`.                                                                                 |
| `--image`          | Yes, for full generation        | Path to an image with red issue boxes.                       | Usually output from `draw-issues-boxes`.                                                                                                         |
| `--rules`          | Yes, for full generation        | Path to JSON generated by `rule-detection`.                  | Read `issues`, the original `suspicions`, and `inputTree`.                                                                                       |
| `--html-from-json` | Yes, for HTML-only regeneration | Path to an existing `final-detection-report.json`.           | Generate HTML from the existing report without detection, drawing, or source-code queries.                                                       |
| `--html-out`       | No                              | HTML file path.                                              | Used only with `--html-from-json`; defaults to overwriting `final-detection-report.html` alongside the input JSON.                               |
| `--root`           | No                              | `.ets` source root directory.                                | Enable source-location queries for the final findings. If omitted, preserve the previous behavior: no source queries and no `codeAddress` field. |
| `--image-out`      | No                              | Output path for the image with blue boxes.                   | Defaults to `ccc/suspicion-box-images/`.                                                                                                         |
| `--report-out`     | No                              | Final report output directory, or a legacy report file path. | Defaults to `ccc/final-detection-report/<rules-name>.final-detection-report/`.                                                                   |
| `--width`          | No                              | Positive integer.                                            | Blue-box outline width; default: `4`.                                                                                                            |
| `--padding`        | No                              | Nonnegative integer.                                         | Outward expansion of blue boxes in pixels; default: `12`.                                                                                        |
| `--space`          | No                              | `auto` / `bounds` / `origBounds`.                            | Coordinate space; default: `auto`.                                                                                                               |

### Default output paths

If output paths are not specified, the following are generated by default:

```text
ccc/suspicion-box-images/<image-name>.suspicion-box.png
ccc/final-detection-report/<rules-name>.final-detection-report/final-detection-report.json
ccc/final-detection-report/<rules-name>.final-detection-report/final-detection-report.jsonl
ccc/final-detection-report/<rules-name>.final-detection-report/final-detection-report.csv
ccc/final-detection-report/<rules-name>.final-detection-report/final-detection-report.html
```

### Outputs

#### A. Image with blue boxes

The output image preserves the existing green focus boxes and red issue boxes, and overlays blue suspicion boxes.

#### B. Final detection report directory

The directory contains:

- `final-detection-report.json`
- `final-detection-report.jsonl`
- `final-detection-report.csv`
- `final-detection-report.html`

Here:

- Input paths.
- Output paths for the image with blue boxes and report files.
- Summary statistics.
- The `issues` array.
- The `suspicions` array.

- `issues` are ordered by `reportIndex=1,2,3...`.
- `suspicions` retains only entries with `decision=true_error` or `decision=uncertain`.
- `suspicions.reportIndex` corresponds to the numbered labels in the image with blue boxes.
- `jsonl/csv` flattens the final report into records, with `issues` first and `suspicions` second, for inspection and import into spreadsheet tools.
- `html` is a static review page with built-in search, an overview image with blue boxes, local review images for each `suspicion`, and available `Code address` information.

With `--html-from-json`, only the target HTML file is written. Existing
`final-detection-report.json`, `jsonl`, `csv`, annotated images, and source-location data are neither recomputed nor overwritten.
The tool first attempts to recover local review images from the original MLLM file recorded in the JSON. HTML can still be generated if that file is absent,
but local review images that cannot be resolved will be unavailable.

When `--root` is provided, source locations are resolved in this order:

1. If the problem node has an ordinary `key`, query it directly. A unique match is labeled `exact / self_key`.
2. If the node has no usable `key`, walk up the UI tree to the nearest ancestor with a `key`. A match is labeled `related / ancestor_key`.
3. For a system-generated `key` such as `__NavigationField__...__auto_key_xxx`, extract the trailing `auto_key_xxx` to query the owning source component and label the result `related / owner_key`.
4. If no usable key exists, the query returns no result, or the key matches multiple source components, label the result `unresolved`; do not present an arbitrary match as an exact location.

#### C. Fields in `final-detection-report.json`

This is the primary and most complete report file; read it first.

Top-level fields:

| Field         | Type   | Description                                                                                                 |
| ------------- | ------ | ----------------------------------------------------------------------------------------------------------- |
| `reportId`    | string | Identifier for this final report, currently derived from the blue-box image filename without its extension. |
| `generatedAt` | string | Report generation time in UTC ISO 8601 format.                                                              |
| `input`       | object | Paths to the input files used by this final report.                                                         |
| `output`      | object | Paths to files generated for this final report.                                                             |
| `summary`     | object | Summary statistics for a quick overview of result counts.                                                   |
| `issues`      | array  | First-category issues, taken directly from `rule-detection.issues`.                                         |
| `suspicions`  | array  | Second-category findings, retaining only entries judged by the MLLM as `true_error` or `uncertain`.         |

Fields in `input`:

| Field               | Type   | Description                                                                               |
| ------------------- | ------ | ----------------------------------------------------------------------------------------- |
| `input.rules`       | string | Path to the input `rule-detection` results.                                               |
| `input.mllm`        | string | Path to the input `mllm-results.json`.                                                    |
| `input.issuesImage` | string | Path to the input image with red boxes, usually output from `draw-issues-boxes`.          |
| `input.etsRoot`     | string | `.ets` source root directory specified through `--root`; absent when `--root` is omitted. |

Fields in `output`:

| Field                      | Type   | Description                                |
| -------------------------- | ------ | ------------------------------------------ |
| `output.suspicionBoxImage` | string | Output path for the image with blue boxes. |
| `output.reportDir`         | string | Path to the final report directory.        |
| `output.reportJson`        | string | Path to `final-detection-report.json`.     |
| `output.reportJsonl`       | string | Path to `final-detection-report.jsonl`.    |
| `output.reportCsv`         | string | Path to `final-detection-report.csv`.      |
| `output.reportHtml`        | string | Path to `final-detection-report.html`.     |

Fields in `summary`:

| Field                                | Type   | Description                                                                                                                  |
| ------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `summary.issueCount`                 | number | Number of `issues` retained in the final report.                                                                             |
| `summary.flaggedSuspicionCount`      | number | Number of `suspicions` retained in the final report.                                                                         |
| `summary.mllmReviewedCount`          | number | Number of `suspicions` actually reviewed by the MLLM.                                                                        |
| `summary.mllmTrueErrorCount`         | number | Number of entries judged as `true_error` by the MLLM.                                                                        |
| `summary.mllmFalsePositiveCount`     | number | Number of entries judged as `false_positive` by the MLLM.                                                                    |
| `summary.mllmUncertainCount`         | number | Number of entries judged as `uncertain` by the MLLM.                                                                         |
| `summary.ruleSuspicionCount`         | number | Total number of `suspicions` in the original `rule-detection` output, before MLLM filtering.                                 |
| `summary.codeAddressExactCount`      | number | Number of findings with exact source locations for the problem node, when `--root` is provided.                              |
| `summary.codeAddressRelatedCount`    | number | Number of findings with related source locations resolved through ancestors or system owner keys, when `--root` is provided. |
| `summary.codeAddressUnresolvedCount` | number | Number of findings without reliably resolved source locations, when `--root` is provided.                                    |

Fields in each `issues[]` entry:

| Field                      | Type   | Description                                                                              |
| -------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `issues[].reportIndex`     | number | Sequential index in the final report, starting at `1`.                                   |
| `issues[].findingId`       | string | Stable unique ID of the rule finding, normally `ruleId:accessibilityId`.                 |
| `issues[].nodeId`          | string | `accessibilityId` of the problem node.                                                   |
| `issues[].accessibilityId` | string | Original `accessibilityId` of the problem node.                                          |
| `issues[].key`             | string | `key` of the problem node; may be empty if the original node has no key.                 |
| `issues[].type`            | string | Node component type, such as `Text`, `Row`, or `Column`.                                 |
| `issues[].hierarchy`       | string | The node's `hierarchy` path in the original UI tree.                                     |
| `issues[].bounds`          | string | Node rectangle in the `bounds` coordinate space.                                         |
| `issues[].origBounds`      | string | Node rectangle in the `origBounds` coordinate space.                                     |
| `issues[].ruleId`          | string | Matched first-category rule ID, such as `R4-B` or `R1` through `R4-A`.                   |
| `issues[].problemType`     | string | Problem category associated with the rule, such as missing focus or redundant focus.     |
| `issues[].comment`         | string | Brief explanation from the rule-detection stage.                                         |
| `issues[].codeAddress`     | object | Source-location result when `--root` is provided; see the `codeAddress` structure below. |

Fields in each `suspicions[]` entry:

| Field                           | Type   | Description                                                                                                                 |
| ------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| `suspicions[].reportIndex`      | number | Sequential index in the final report, starting at `1`; also corresponds to the label on the image with blue boxes.          |
| `suspicions[].findingId`        | string | Stable unique ID of a finding judged as `true_error` or `uncertain` by the MLLM.                                            |
| `suspicions[].suspicionKey`     | string | Compatibility field, currently identical to `findingId`.                                                                    |
| `suspicions[].nodeId`           | string | `accessibilityId` of the target node.                                                                                       |
| `suspicions[].accessibilityId`  | string | Original `accessibilityId` of the target node.                                                                              |
| `suspicions[].key`              | string | Source `key` of the target node, used to locate `.ets` code.                                                                |
| `suspicions[].type`             | string | Node component type.                                                                                                        |
| `suspicions[].hierarchy`        | string | The node's `hierarchy` path in the original UI tree.                                                                        |
| `suspicions[].bounds`           | string | Node rectangle in the `bounds` coordinate space.                                                                            |
| `suspicions[].origBounds`       | string | Node rectangle in the `origBounds` coordinate space.                                                                        |
| `suspicions[].ruleId`           | string | Matched second-category rule ID, such as `R5-A`, `R5-B`, `R5-C`, `R5-D`, `R6-A`, `R7-A`, `R7-B`, or `R7-C`.                 |
| `suspicions[].problemType`      | string | Problem type associated with the rule.                                                                                      |
| `suspicions[].ruleComment`      | string | Explanation from the original rule-detection stage.                                                                         |
| `suspicions[].decision`         | string | Final MLLM decision: either `true_error` or `uncertain`, since `false_positive` entries are excluded from the final report. |
| `suspicions[].errorType`        | string | Detailed error type assigned by the MLLM, such as `focus_redundancy` or `wrong_split`.                                      |
| `suspicions[].severity`         | string | Severity assigned by the MLLM, such as `low`, `medium`, or `high`.                                                          |
| `suspicions[].confidence`       | number | MLLM confidence in this judgment, usually between `0.0` and `1.0`.                                                          |
| `suspicions[].evidence`         | array  | Evidence points extracted by the MLLM, usually 1 to 3 items.                                                                |
| `suspicions[].expectedFocus`    | string | Focus structure or intended screen-reader behavior considered more appropriate by the MLLM.                                 |
| `suspicions[].repairAction`     | string | Repair action type suggested by the MLLM, such as `set_accessibility_group_true`.                                           |
| `suspicions[].repairTargetKey`  | string | `key` of the node the MLLM recommends modifying first.                                                                      |
| `suspicions[].repairSuggestion` | string | Human-readable repair suggestion.                                                                                           |
| `suspicions[].runnerStatus`     | string | MLLM review execution status, commonly `ok`; may indicate a fallback after an error.                                        |
| `suspicions[].imagePath`        | string | Relative path to this `suspicion` entry's local annotated image within the `suspicion-data` package.                        |
| `suspicions[].runnerError`      | string | Error information from this MLLM review, if any; normally an empty string.                                                  |
| `suspicions[].codeAddress`      | object | Source-location result when `--root` is provided; see the `codeAddress` structure below.                                    |

Fields in `codeAddress`:

| Field           | Type        | Description                                                                                              |
| --------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| `resolution`    | string      | `exact`, `related`, or `unresolved`.                                                                     |
| `strategy`      | string      | `self_key`, `ancestor_key`, `owner_key`, or `unresolved`.                                                |
| `sourceKey`     | string      | Original key in the UI tree used for inference.                                                          |
| `queryKey`      | string      | Key actually passed to `add-arkui-keys --find-key`.                                                      |
| `filePath`      | string      | Absolute path to the uniquely matched `.ets` file; empty when unresolved.                                |
| `relativePath`  | string      | Source path relative to `--root`.                                                                        |
| `componentName` | string      | Name of the matched ArkUI component.                                                                     |
| `startLine`     | number/null | First line of the component's source code.                                                               |
| `startColumn`   | number/null | Starting column of the component's source code.                                                          |
| `endLine`       | number/null | Last line of the component's source code.                                                                |
| `matchCount`    | number      | Number of matches returned by the key query used for this result.                                        |
| `message`       | string      | Explanation when the location is unresolved or ambiguous.                                                |
| `attemptedKeys` | array       | Keys queried for this finding, in order.                                                                 |
| `matches`       | array       | Candidate source locations returned by the query; normally one entry for an exact or related resolution. |

#### D. Fields in `final-detection-report.jsonl` / `final-detection-report.csv`

These files contain flattened, per-record versions of the final report:

- The order is fixed: all `issues`, followed by all retained `suspicions`.
- `jsonl` supports line-by-line programmatic reading.
- `csv` supports direct filtering in Excel, other spreadsheet tools, or scripts.

Both files use the same fields for each record:

| Field              | Type          | Description                                                                                                |
| ------------------ | ------------- | ---------------------------------------------------------------------------------------------------------- |
| `index`            | number        | Overall sequential index in the flattened report, starting at `1`, across both `issue/suspicion` sections. |
| `section`          | string        | Record category: `issue` or `suspicion`.                                                                   |
| `reportIndex`      | number        | Corresponding `reportIndex` in the original `issues[]` or `suspicions[]`.                                  |
| `findingId`        | string        | Stable unique finding ID.                                                                                  |
| `nodeId`           | string        | Node `accessibilityId`.                                                                                    |
| `accessibilityId`  | string        | Original node `accessibilityId`.                                                                           |
| `key`              | string        | Node source `key`.                                                                                         |
| `ruleId`           | string        | Rule ID.                                                                                                   |
| `problemType`      | string        | Problem type name.                                                                                         |
| `type`             | string        | Component type.                                                                                            |
| `hierarchy`        | string        | The node's `hierarchy` path in the original UI tree.                                                       |
| `bounds`           | string        | Rectangle in the `bounds` coordinate space.                                                                |
| `origBounds`       | string        | Rectangle in the `origBounds` coordinate space.                                                            |
| `comment`          | string        | Rule explanation for an `issue` record; `ruleComment` for a `suspicion` record.                            |
| `decision`         | string        | Populated only for `suspicion` records; empty for `issue` records.                                         |
| `errorType`        | string        | Populated only for `suspicion` records; empty for `issue` records.                                         |
| `severity`         | string        | Populated only for `suspicion` records; empty for `issue` records.                                         |
| `confidence`       | number/string | Populated only for `suspicion` records; empty for `issue` records.                                         |
| `evidence`         | array/string  | An array in `jsonl`; joined into a single text string in `csv`, with entries separated by `\|`.            |
| `expectedFocus`    | string        | Populated only for `suspicion` records.                                                                    |
| `repairAction`     | string        | Populated only for `suspicion` records.                                                                    |
| `repairTargetKey`  | string        | Populated only for `suspicion` records.                                                                    |
| `repairSuggestion` | string        | Populated only for `suspicion` records.                                                                    |
| `runnerStatus`     | string        | Populated only for `suspicion` records.                                                                    |
| `imagePath`        | string        | Populated only for `suspicion` records; points to a local image in `suspicion-data`.                       |
| `runnerError`      | string        | Populated only for `suspicion` records; normally empty when no error occurs.                               |

When `--root` is provided, each `jsonl` record also includes the complete `codeAddress` object; `csv` adds:

- `codeResolution`
- `codeStrategy`
- `codeSourceKey`
- `codeQueryKey`
- `filePath`
- `startLine`
- `startColumn`
- `endLine`
- `codeAddressMessage`

#### E. `final-detection-report.html`

This static page is intended for manual review and can be opened directly in a browser. It reads the final report data embedded during generation and uses relative paths to the overview image with blue boxes and the local review images in `suspicion-data/images/`.

The page supports:

- Filtering by `issue` / `suspicion` category.
- Filtering by `decision`, `severity`, and `ruleId`.
- Searching `findingId`, `key`, rule IDs, explanations, and repair suggestions.
- Browsing findings on the left and viewing overview/local images, evidence, and repair suggestions on the right.

### Examples

```bat
tools\final-detection-report.cmd --mllm C:\path\to\ccc\suspicion-data\ui_20260426_174437_000.processed.focus-suspicion-data\mllm-results.json --image C:\path\to\ccc\issues-box-images\ui_20260426_174437_000.issues-box.png --rules C:\path\to\ccc\rule-detection\ui_20260426_174437_000.processed.focus.rules.json
```

To query and report source locations:

```bat
tools\final-detection-report.cmd --mllm C:\path\to\ccc\suspicion-data\ui_20260426_174437_000.processed.focus-suspicion-data\mllm-results.json --image C:\path\to\ccc\issues-box-images\ui_20260426_174437_000.issues-box.png --rules C:\path\to\ccc\rule-detection\ui_20260426_174437_000.processed.focus.rules.json --root C:\path\to\sample-app\entry\src\main\ets
```

### Notes

- The input `mllm-results.json` must come from the same data batch as the current `rule-detection` results.
- The `inputTree` path in the `rule-detection` JSON must resolve to the corresponding processed/focused tree.
- If an MLLM result lacks `bounds` / `origBounds` for the selected coordinate space, it is not drawn in the image with blue boxes.
- Queries using `--root` are read-only and do not modify `.ets` files.
- Without `--root`, the output structure remains compatible with the previous version and contains no additional source-location fields.

## Tool 12: `run-uitree-pipeline`

### Purpose

This is the main entry point. By default, supplying an `.ets` root directory runs the following stages in a fixed order:

1. `capture-hdc-ui`
2. `process-uitree`
3. `rule-detection`
4. `draw-focus-boxes`
5. `draw-issues-boxes`
6. `pack-suspicion-data`
7. `mllm-review-runner`
8. `final-detection-report`

There is no need to prepare UI tree JSON, screenshots, HDC focus order, or inspector accessibility information manually: the tool first captures them from a connected HarmonyOS device.

If you already have a UI tree, screenshot, and matching JSON files in `accessibilityInfo/` and `focusByHdc/`, explicitly specify `--tree` and `--image`. This selects manual input mode and runs only the final 7 stages:

1. `process-uitree`
2. `rule-detection`
3. `draw-focus-boxes`
4. `draw-issues-boxes`
5. `pack-suspicion-data`
6. `mllm-review-runner`
7. `final-detection-report`

Use automatic capture mode to process the current device screen directly, and manual input mode to reprocess previously captured files.
By default, the pipeline passes `uitree-processed/*.processed.json` from `process-uitree` directly to `rule-detection`. Specify `--apply-focus` to insert the legacy `apply-focus` stage.

### Supported invocations

Automatic capture mode:

```bat
tools\run-uitree-pipeline.cmd --root <ets-root> [--device <target-id>] [--prefix <name>] [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]
```

```powershell
.\tools\run-uitree-pipeline.ps1 --root <ets-root> [--device <target-id>] [--prefix <name>] [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]
```

```bat
node tools\run-uitree-pipeline.js --root <ets-root> [--device <target-id>] [--prefix <name>] [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]
```

Manual input mode:

```bat
tools\run-uitree-pipeline.cmd --root <ets-root> --tree <ui-tree-json> --image <image-path> [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]
```

```powershell
.\tools\run-uitree-pipeline.ps1 --root <ets-root> --tree <ui-tree-json> --image <image-path> [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]
```

```bat
node tools\run-uitree-pipeline.js --root <ets-root> --tree <ui-tree-json> --image <image-path> [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]
```

### Parameters

| Parameter           | Required | Value                                                 | Description                                                                                                                                                                           |
| ------------------- | -------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--root`            | Yes      | Path to the `.ets` root directory.                    | Passed to `pack-suspicion-data` for source context and to `final-detection-report` for the final findings' `Code address`; `process-uitree` no longer uses it to populate attributes. |
| `--tree`            | No       | UI tree JSON file path.                               | Manual input mode only; must be provided together with `--image`.                                                                                                                     |
| `--image`           | No       | Original UI screenshot path.                          | Manual input mode only; must be provided together with `--tree`.                                                                                                                      |
| `--device`          | No       | Device ID listed by `hdc list targets`.               | Automatic capture mode only; if omitted, select the only connected device.                                                                                                            |
| `--prefix`          | No       | Capture output filename prefix, without an extension. | Automatic capture mode only; if omitted, generate `ui_<date>_<timestamp>_<index>`.                                                                                                    |
| `--apply-focus`     | No       | No value.                                             | Insert the legacy `apply-focus` stage, which is skipped by default.                                                                                                                   |
| `--out`             | No       | Output path for the image with red issue boxes.       | If omitted, use the default path. This refers to the red-box image from `draw-issues-boxes`, not the final blue-box image.                                                            |
| `--width`           | No       | Positive integer, such as `1`, `3`, or `5`.           | Passed to `draw-focus-boxes`, `draw-issues-boxes`, `pack-suspicion-data`, and `final-detection-report` to control outline width.                                                      |
| `--space`           | No       | `auto` / `bounds` / `origBounds`.                     | Passed to `draw-focus-boxes`, `draw-issues-boxes`, `pack-suspicion-data`, and `final-detection-report` to control coordinate space.                                                   |
| `--review-api-key`  | No       | Zhipu API key.                                        | Passed to `mllm-review-runner`; if omitted, read `ZHIPU_API_KEY` from the environment.                                                                                                |
| `--review-model`    | No       | Model name, such as `glm-4.6v`.                       | Passed to `mllm-review-runner`.                                                                                                                                                       |
| `--review-limit`    | No       | Positive integer.                                     | Passed to `mllm-review-runner` to review only the first `n` entries in `suspicions`.                                                                                                  |
| `--review-thinking` | No       | `enabled` / `disabled`.                               | Passed to `mllm-review-runner`.                                                                                                                                                       |
| `--review-timeout`  | No       | Positive integer in seconds.                          | Passed to `mllm-review-runner` to set the timeout for each MLLM HTTP request.                                                                                                         |
| `--review-retry`    | No       | Nonnegative integer.                                  | Passed to `mllm-review-runner` to set additional retry attempts after a candidate review fails.                                                                                       |
| `--help`            | No       | No value                                              | Print help.                                                                                                                                                                           |

Constraints:

- `--tree` and `--image` must be provided together.
- When `--tree` and `--image` are provided, `--device` and `--prefix` cannot also be used.

### Default output paths

In automatic capture mode, omitting `--prefix` first generates four raw files sharing the same prefix:

```text
ccc/uitree/ui_<YYYYMMDD>_<HHmmss>_<nnn>.json
ccc/images/ui_<YYYYMMDD>_<HHmmss>_<nnn>.png
ccc/focusByHdc/ui_<YYYYMMDD>_<HHmmss>_<nnn>.json
ccc/accessibilityInfo/ui_<YYYYMMDD>_<HHmmss>_<nnn>.json
```

In both automatic capture and manual input modes, intermediate JSON files are written to:

```text
ccc/uitree-processed/<original-tree-name>.processed.json
ccc/rule-detection/<processed-tree-name>.rules.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/suspicions.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.json
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.json
```

With `--apply-focus`, `ccc/uitree-focused/<original-tree-name>.processed.focus.json` is also generated, and subsequent rule-result and package filenames continue to derive from the focused tree.

Whether or not `--out` is specified, the image with green focus boxes is written to:

```text
ccc/focus-box-images/<screenshot-name>.focus-box<original-extension>
```

If `--out` is omitted, the image with red issue boxes is written to:

```text
ccc/issues-box-images/<screenshot-name>.issues-box<original-extension>
```

Whether or not `--out` is specified, the contextual package for `suspicions` is written to:

```text
ccc/suspicion-data/<processed-tree-name>-suspicion-data/
```

Whether or not `--review-api-key` is specified, successful MLLM review also produces the following files in the same directory:

```text
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.jsonl
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.csv
```

Whether or not `--review-api-key` is specified, successful final report generation also produces:

```text
ccc/suspicion-box-images/<screenshot-name>.suspicion-box<original-extension>
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.json
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.jsonl
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.csv
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.html
```

For example:

```text
ccc/focus-box-images/ui.focus-box.png
ccc/issues-box-images/ui.issues-box.png
ccc/suspicion-data/ui.processed-suspicion-data/
ccc/suspicion-data/ui.processed-suspicion-data/mllm-results.json
ccc/suspicion-box-images/ui.suspicion-box.png
ccc/final-detection-report/ui.processed.final-detection-report/
ccc/final-detection-report/ui.processed.final-detection-report/final-detection-report.json
ccc/final-detection-report/ui.processed.final-detection-report/final-detection-report.html
```

### Examples

#### 1. Capture the current device screen and generate focus/issue images, suspicion-data, MLLM review results, and final detection reports

```bat
tools\run-uitree-pipeline.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

#### 2. Capture from a specified device

```bat
tools\run-uitree-pipeline.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --device "127.0.0.1:5555" --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

#### 3. Specify the capture prefix and output path for the issue-box image

```bat
tools\run-uitree-pipeline.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --prefix "login_page" --out C:\path\to\ccc\issues-box-images\custom.png --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

#### 4. Use manual input mode

```bat
tools\run-uitree-pipeline.cmd --root "C:\path\to\sample-app\entry\src\main\ets" --tree C:\path\to\ccc\uitree\tmp76zrh8bs.json --image C:\path\to\ccc\images\tmp7k9ak2k_.png --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

### Outputs

#### A. Raw files in automatic capture mode

The following files are generated first:

```text
ccc/uitree/<prefix>.json
ccc/images/<prefix>.png
ccc/focusByHdc/<prefix>.json
ccc/accessibilityInfo/<prefix>.json
```

#### B. Intermediate JSON

The following files are generated:

```text
ccc/uitree-processed/<original-tree-name>.processed.json
ccc/rule-detection/<processed-tree-name>.rules.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/suspicions.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.json
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.json
```

#### C. Intermediate images

The following files are generated:

```text
ccc/focus-box-images/<screenshot-name>.focus-box<original-extension>
```

#### D. Image with red issue boxes

The following files are generated:

```text
ccc/issues-box-images/<screenshot-name>.issues-box<original-extension>
```

Alternatively, the path provided through `--out` is used. The final image with blue boxes is generated separately as part of the final detection outputs below.

#### E. suspicion-data package directory

The following files are generated:

```text
ccc/suspicion-data/<processed-tree-name>-suspicion-data/
ccc/suspicion-data/<processed-tree-name>-suspicion-data/suspicions.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/images/
```

#### F. MLLM review results

If MLLM review succeeds, the following files are also generated:

```text
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.json
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.jsonl
ccc/suspicion-data/<processed-tree-name>-suspicion-data/mllm-results.csv
```

#### G. Final detection outputs

If the final report stage succeeds, the following files are also generated:

```text
ccc/suspicion-box-images/<screenshot-name>.suspicion-box<original-extension>
ccc/final-detection-report/<processed-tree-name>.final-detection-report/
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.json
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.jsonl
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.csv
ccc/final-detection-report/<processed-tree-name>.final-detection-report/final-detection-report.html
```

#### H. Terminal output

In automatic capture mode, capture steps are printed first, followed by the processing steps. For example:

```text
[1/8] Capturing UI tree and screenshot via HDC...
[2/8] Processing UI tree...
[3/8] Detecting focus issues...
[4/8] Drawing focus boxes...
[5/8] Drawing issue boxes...
[6/8] Packing suspicion data...
[7/8] Reviewing suspicions with MLLM...
[8/8] Building final detection report...
```

Finally, the command prints:

```text
Captured tree: C:\path\to\ccc\uitree\ui_20260421_105816_000.json
Captured image: C:\path\to\ccc\images\ui_20260421_105816_000.png
Processed tree: C:\path\to\ccc\uitree-processed\ui_20260421_105816_000.processed.json
Detection tree: C:\path\to\ccc\uitree-processed\ui_20260421_105816_000.processed.json
Rule-detection JSON: C:\path\to\ccc\rule-detection\ui_20260421_105816_000.processed.rules.json
Focus-box image: C:\path\to\ccc\focus-box-images\ui_20260421_105816_000.focus-box.png
Issues-box image: C:\path\to\ccc\issues-box-images\ui_20260421_105816_000.issues-box.png
Suspicion-data package: C:\path\to\ccc\suspicion-data\ui_20260421_105816_000.processed-suspicion-data
MLLM review JSON: C:\path\to\ccc\suspicion-data\ui_20260421_105816_000.processed-suspicion-data\mllm-results.json
MLLM review JSONL: C:\path\to\ccc\suspicion-data\ui_20260421_105816_000.processed-suspicion-data\mllm-results.jsonl
MLLM review CSV: C:\path\to\ccc\suspicion-data\ui_20260421_105816_000.processed-suspicion-data\mllm-results.csv
Suspicion-box image: C:\path\to\ccc\suspicion-box-images\ui_20260421_105816_000.suspicion-box.png
Final detection report directory: C:\path\to\ccc\final-detection-report\ui_20260421_105816_000.processed.final-detection-report
Final detection report JSON: C:\path\to\ccc\final-detection-report\ui_20260421_105816_000.processed.final-detection-report\final-detection-report.json
Final detection report JSONL: C:\path\to\ccc\final-detection-report\ui_20260421_105816_000.processed.final-detection-report\final-detection-report.jsonl
Final detection report CSV: C:\path\to\ccc\final-detection-report\ui_20260421_105816_000.processed.final-detection-report\final-detection-report.csv
Final detection report HTML: C:\path\to\ccc\final-detection-report\ui_20260421_105816_000.processed.final-detection-report\final-detection-report.html
```

### Notes

- During `pack-suspicion-data` and `final-detection-report`, the pipeline calls `add-arkui-keys.js --find-key` for read-only queries as needed; it does not modify `.ets` files.
- The tool invokes `mllm-review-runner` followed by `final-detection-report`. If no API key is supplied through `--review-api-key`, set `ZHIPU_API_KEY` in the environment beforehand.
- Automatic capture mode requires `hdc` to be directly available from the command line.
- In automatic capture mode, explicitly specify `--device` when multiple devices are connected.
- In automatic capture mode, if `--prefix` is provided, the tool refuses to overwrite existing local UI tree, screenshot, HDC focus-order, or inspector accessibility information files with the same name.
- Manual input mode requires JSON files in `accessibilityInfo/` and `focusByHdc/` whose names match the input UI tree. In automatic capture mode, `capture-hdc-ui` generates them together.
- The subsequent `pack-suspicion-data` stage still attempts to query source context using `attributes.key`. Missing keys may result in incomplete source packages, but do not affect accessibility attribute population by `process-uitree`.

## Tool 13: `history-data`

### Purpose

This tool manages the `tmp/historyData/` archive directory. It scans folders under the `ccc/` root, automatically excludes `tmp/`, `tools/`, and hidden directories, and creates matching archive directories for the remaining output folders.

It supports two routine operations:

- `archive`: Move files or subdirectories from each stage's output folder to `tmp/historyData/<matching-directory>/`. The original output folders remain but are emptied.
- `clear`: Remove archived results from `tmp/historyData/<matching-directory>/`, leaving the directories empty.

### Supported invocations

```bat
tools\history-data.cmd init [--dry-run]
tools\history-data.cmd archive [--dry-run]
tools\history-data.cmd clear [--dry-run]
```

You can also run it directly with Node:

```bat
node tools\history-data.js init [--dry-run]
node tools\history-data.js archive [--dry-run]
node tools\history-data.js clear [--dry-run]
```

### Commands

| Command     | Description                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `init`      | Create missing empty directories with matching names under `tmp/historyData/`; do not move any stage outputs.           |
| `archive`   | Move the direct contents of each output folder under the `ccc/` root to its corresponding folder in `tmp/historyData/`. |
| `clear`     | Clear archived contents from the corresponding folders in `tmp/historyData/`, preserving the directory structure.       |
| `--dry-run` | Preview what would be created, moved, or deleted without modifying files.                                               |

### Notes

- `archive` moves actual files; first preview the operation with `tools\history-data.cmd archive --dry-run`.
- If the archive already contains a file or directory with the same name, the tool appends `.history_<timestamp>_<index>` to avoid overwriting existing content.
- `clear` removes only the contents of the matching subdirectories under `tmp/historyData/`, not the subdirectories themselves.

## Recommended workflows

### Scenario 1: Add keys to `.ets` files

Preview first:

```bat
tools\add-arkui-keys.cmd --root "<ets-root>"
```

After checking the preview, write the changes:

```bat
tools\add-arkui-keys.cmd --root "<ets-root>" --write
```

### Scenario 2: Capture the current device screen and generate focus/issue boxes, suspicion-data, MLLM review results, and final reports with one command

```bat
tools\run-uitree-pipeline.cmd --root "<ets-root>" --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

If multiple devices are connected:

```bat
tools\run-uitree-pipeline.cmd --root "<ets-root>" --device "127.0.0.1:5555" --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

### Scenario 3: Capture only the current screen's raw UI tree, screenshot, HDC focus order, and inspector accessibility information

```bat
tools\capture-hdc-ui.cmd
```

### Scenario 4: Run the complete validation pipeline using an existing UI tree, screenshot, and matching auxiliary JSON files

```bat
tools\run-uitree-pipeline.cmd --root "<ets-root>" --tree C:\path\to\ccc\uitree\tmp76zrh8bs.json --image C:\path\to\ccc\images\tmp7k9ak2k_.png --review-api-key "YOUR_ZHIPU_API_KEY" --review-model glm-4.6v
```

### Scenario 5: Draw only green focus boxes using JSON that already contains `focus` fields

```bat
tools\draw-focus-boxes.cmd --tree C:\path\to\ccc\uitree-focused\tmp76zrh8bs.processed.focus.json --image C:\path\to\ccc\images\tmp7k9ak2k_.png
```

## Troubleshooting

### 1. Why did `process-uitree` fail to populate values?

Common causes:

- UI tree nodes have empty `attributes.accessibilityId` values.
- `accessibilityInfo/<matching-name>.json` is missing, or `--accessibility-info` specifies the wrong file.
- `properties.ID` in the `root` tree of `accessibilityInfo` does not match `attributes.accessibilityId` in the UI tree.
- `focusByHdc/<matching-name>.json` is missing, or `--focus-hdc` specifies the wrong file.
- Some IDs in `accessibilityIdSequence` in `focusByHdc` no longer appear in the current UI tree; these IDs are skipped.

### 2. Why are the `apply-focus` results incorrect?

First, confirm that the input comes from `process-uitree`. Raw UI trees usually lack:

- `intercepted`
- `clickable` / `checked` / `text` / `enabled`
- `accessibilityGroup`
- `accessibilityLevel`
- `accessibilityText`
- `accessibilityDescription`

### 3. Why are the boxes from `draw-focus-boxes` misaligned?

Check the following first:

- Whether the root reference should use `bounds` or `origBounds`.
- Whether the image dimensions correspond to the UI tree's coordinate space.
- Whether `--space auto` selected an incorrect reference space.

If necessary, try these settings manually:

```bat
tools\draw-focus-boxes.cmd --tree xxx.focus.json --image xxx.png --space bounds
```

or:

```bat
tools\draw-focus-boxes.cmd --tree xxx.focus.json --image xxx.png --space origBounds
```
