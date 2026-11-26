# ccc test

This directory contains tools and outputs for ablation experiments on the main pipeline. Experiment tools are stored in `test/tools/`, and their outputs are placed in experiment directories such as `test/No-source-context/`. They neither modify the original tools in `ccc/tools/` nor write new outputs to the main pipeline's default output directories.

## Tool overview

| Tool | Purpose | Typical input | Typical output |
| --- | --- | --- | --- |
| `run-no-source-context-review` | Reuse existing `ccc/suspicion-data` packages, empty each candidate's `code` context, and rerun MLLM review and final report generation. | `suspicion-data/<name>/` | `test/No-source-context/suspicion-data-no-code/`, `final-detection-report-no-code/`, `suspicion-box-images-no-code/` |
| `run-no-image-context-review` | Reuse existing `ccc/suspicion-data` packages, remove image context for each candidate, and rerun MLLM review and final report generation. | `suspicion-data/<name>/` | `test/No-image-context/suspicion-data-no-image/`, `final-detection-report-no-image/`, `suspicion-box-images-no-image/` |
| `run-no-rule-card-prompt-review` | Reuse existing `ccc/suspicion-data` packages, withhold `RULE_CARDS[ruleId]` from the MLLM, and rerun review and final report generation. | `suspicion-data/<name>/` | `test/No-rule-card-prompt/suspicion-data-no-rule-card/`, `final-detection-report-no-rule-card/`, `suspicion-box-images-no-rule-card/` |
| `compare-experimental-results` | Align manual annotations with results from the full framework, Rule-only, no-image, no-rule-card, no-source, MLLM-only, and different aliyuncs models; compute precision, recall, F1, and issue distributions. | `Manual-detection/`, `rule-detection/`, each condition's `final-detection-report*`, `test/MLLM-only/`, `test/Experimental-Data/MLLM-by-aliyuncs-diff-model/` | `test/Experimental-results/summary.json`, `page-metrics.csv`, `comparison-details.csv`, `index.html` |
| `run-mutation-experiment-pipeline` | Replicate the main `run-uitree-pipeline` workflow, directing its default outputs to the mutation-experiment directory. | An `.ets` root directory, or a UI tree and screenshot. | `test/Mutation-Experiment/images/`, `rule-detection/`, `suspicion-data/`, `final-detection-report/`, etc. |
| `run-mllm-only-review` | Have the MLLM audit the entire screen using the full screenshot, processed UI tree, and observed focus sequence, without rule-detection candidates. | `images/<name>.png` | `test/MLLM-only/<name>/mllm-only-input.json`, `mllm-only-results.json/jsonl/csv` |
| `mllm-review-runner-by-aliyuncs` | Reuse Tool 10's core review logic with an aliyuncs provider adapter, generating MLLM review results, images with blue boxes, and final reports in the aliyuncs output directory. | `suspicion-data/<name>/` | `test/MLLM-by-aliyuncs/`, or `test/Experimental-Data/MLLM-by-aliyuncs-diff-model/<model>/` |
| `mllm-review-runner-by-BigModel` | Invoke Tool 10's Zhipu/BigModel review logic directly, then invoke Tool 11 to generate images with blue boxes and final reports. | `suspicion-data/<name>/` | `test/MLLM-by-BigModel/` |

## Tool 1: `run-no-source-context-review`

### Purpose

This tool runs the no-source-context experiment. It does not rerun `rule-detection` or `pack-suspicion-data`; instead, it reuses data already packaged under `ccc/suspicion-data`:

1. Read `suspicions.json` and `images/` in each package directory.
2. Set the `code` field of every `suspicions[]` entry in `suspicions.json` to `[]`.
3. Preserve the original folder name and write to:
   `test/No-source-context/suspicion-data-no-code/<original-package-name>/`
4. Invoke the original `tools/mllm-review-runner.py`, writing `mllm-results.json/jsonl/csv` to the no-source package directory, alongside the processed `suspicions.json`.
5. Invoke the original `tools/final-detection-report.py`, writing the final reports and images with blue boxes to:
   - `test/No-source-context/final-detection-report-no-code/`
   - `test/No-source-context/suspicion-box-images-no-code/`

### Supported invocations

#### 1. Process a single package

```bat
test\tools\run-no-source-context-review.cmd --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

You can also invoke it directly with Node:

```bat
node test\tools\run-no-source-context-review.js --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

#### 2. Process all packages

```bat
test\tools\run-no-source-context-review.cmd --all --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

Batch mode scans all subdirectories of `ccc/suspicion-data/` containing `suspicions.json` and processes them in name order. If `test/No-source-context/final-detection-report-no-code/<name>.final-detection-report/final-detection-report.json` already exists, the package is treated as having completed the no-source experiment and is skipped.

#### 3. Prepare the no-source package without calling the model

```bat
test\tools\run-no-source-context-review.cmd --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --prepare-only
```

This mode generates only `suspicion-data-no-code/<original-package-name>/suspicions.json` and `images/`, allowing you to check that `code` has been emptied.

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--input <dir>` | Choose either `--input` or `--all` | Specify a single `suspicion-data` package directory. |
| `--all` | Choose either `--input` or `--all` | Scan and process all package directories under `ccc/suspicion-data/` in sequence. |
| `--source-dir <dir>` | No | Source directory for batch mode; default: `ccc/suspicion-data`. |
| `--no-source-root <dir>` | No | Experiment output root; default: `test/No-source-context`. |
| `--prepare-only` | No | Generate only the no-source package; do not invoke the MLLM or final report generation. |
| `--continue-on-error` | No | In batch mode, continue to subsequent packages after a package fails. |
| `--review-api-key <key>` | No | Passed as `--api-key` to `mllm-review-runner`; if omitted, read `ZHIPU_API_KEY` from the environment. |
| `--review-model <name>` | No | Passed as `--model` to `mllm-review-runner`. |
| `--review-api-url <url>` | No | Passed as `--api-url` to `mllm-review-runner`. |
| `--review-limit <n>` | No | Review only the first `n` candidates. |
| `--review-thinking <enabled\|disabled>` | No | Passed as `--thinking` to `mllm-review-runner`. |
| `--review-timeout <seconds>` | No | Timeout for a single MLLM request. |
| `--review-retry <n>` | No | Additional retry attempts after a candidate review fails. |
| `--review-temperature <n>` | No | Passed as `--temperature` to `mllm-review-runner`. |
| `--review-max-tokens <n>` | No | Passed as `--max-tokens` to `mllm-review-runner`. |
| `--width <n>` | No | Blue-box outline width passed to `final-detection-report`. |
| `--padding <n>` | No | Outward blue-box padding in pixels, passed to `final-detection-report`. |
| `--space <auto\|bounds\|origBounds>` | No | Coordinate space passed to `final-detection-report`. |

### Default output paths

For example, for `suspicion-data\ui_20260511_204252_000.processed-suspicion-data`:

#### A. No-source package

```text
test/No-source-context/suspicion-data-no-code/ui_20260511_204252_000.processed-suspicion-data/
test/No-source-context/suspicion-data-no-code/ui_20260511_204252_000.processed-suspicion-data/suspicions.json
test/No-source-context/suspicion-data-no-code/ui_20260511_204252_000.processed-suspicion-data/images/
test/No-source-context/suspicion-data-no-code/ui_20260511_204252_000.processed-suspicion-data/mllm-results.json
test/No-source-context/suspicion-data-no-code/ui_20260511_204252_000.processed-suspicion-data/mllm-results.jsonl
test/No-source-context/suspicion-data-no-code/ui_20260511_204252_000.processed-suspicion-data/mllm-results.csv
```

#### B. Image with blue boxes (no-source condition)

```text
test/No-source-context/suspicion-box-images-no-code/ui_20260511_204252_000.suspicion-box.png
```

#### C. No-source final reports

```text
test/No-source-context/final-detection-report-no-code/ui_20260511_204252_000.processed.final-detection-report/
test/No-source-context/final-detection-report-no-code/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.json
test/No-source-context/final-detection-report-no-code/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.jsonl
test/No-source-context/final-detection-report-no-code/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.csv
test/No-source-context/final-detection-report-no-code/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.html
```

### Notes

- The original `ccc/suspicion-data/<name>/suspicions.json` is not modified.
- The original tools under `ccc/tools/` are not modified; this tool invokes them with explicit output paths.
- Apart from reading existing inputs in `rule-detection/`, `issues-box-images/`, `suspicion-data/`, and related directories, all new outputs are written under `test/No-source-context/`.
- Avoid putting real API keys in README files or scripts. Supply a key for the current invocation through `--review-api-key`, or set the environment variable beforehand:

```powershell
$env:ZHIPU_API_KEY="<YOUR_ZHIPU_API_KEY>"
```

## Tool 2: `run-no-image-context-review`

### Purpose

This tool runs the no-image-context experiment. It also reuses data already packaged under `ccc/suspicion-data`, but removes image information sent to the MLLM:

1. Read `suspicions.json` in each package directory.
2. Set the top-level `input.image` to `""`.
3. Set `ui_path` in every `suspicions[]` entry to `""`.
4. Create an empty `images/` directory in the output package without copying the original local images.
5. Invoke the experiment-specific `test/tools/mllm-review-runner-no-image.py`. This runner reuses the rule cards, JSON validation, and output format of the original `tools/mllm-review-runner.py`, but sends only text to the MLLM, without `image_url`.
6. Invoke the original `tools/final-detection-report.py`, writing final reports and images with blue boxes to the corresponding No-image-context directories.

### Supported invocations

#### 1. Process a single package

```bat
test\tools\run-no-image-context-review.cmd --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

You can also invoke it directly with Node:

```bat
node test\tools\run-no-image-context-review.js --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

#### 2. Process all packages

```bat
test\tools\run-no-image-context-review.cmd --all --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

Batch mode scans all subdirectories of `ccc/suspicion-data/` containing `suspicions.json` and processes them in name order. If `test/No-image-context/final-detection-report-no-image/<name>.final-detection-report/final-detection-report.json` already exists, the package is treated as having completed the no-image experiment and is skipped.

#### 3. Prepare the no-image package without calling the model

```bat
test\tools\run-no-image-context-review.cmd --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --prepare-only
```

This mode generates only `suspicion-data-no-image/<original-package-name>/suspicions.json` and an empty `images/` directory, allowing you to verify that image context has been removed.

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--input <dir>` | Choose either `--input` or `--all` | Specify a single `suspicion-data` package directory. |
| `--all` | Choose either `--input` or `--all` | Scan and process all package directories under `ccc/suspicion-data/` in sequence. |
| `--source-dir <dir>` | No | Source directory for batch mode; default: `ccc/suspicion-data`. |
| `--no-image-root <dir>` | No | Experiment output root; default: `test/No-image-context`. |
| `--prepare-only` | No | Generate only the no-image package; do not invoke the MLLM or final report generation. |
| `--continue-on-error` | No | In batch mode, continue to subsequent packages after a package fails. |
| `--review-api-key <key>` | No | Passed as `--api-key` to the no-image runner; if omitted, read `ZHIPU_API_KEY` from the environment. |
| `--review-model <name>` | No | Passed as `--model` to the no-image runner. |
| `--review-api-url <url>` | No | Passed as `--api-url` to the no-image runner. |
| `--review-limit <n>` | No | Review only the first `n` candidates. |
| `--review-thinking <enabled\|disabled>` | No | Passed as `--thinking` to the no-image runner. |
| `--review-timeout <seconds>` | No | Timeout for a single MLLM request. |
| `--review-retry <n>` | No | Additional retry attempts after a candidate review fails. |
| `--review-temperature <n>` | No | Passed as `--temperature` to the no-image runner. |
| `--review-max-tokens <n>` | No | Passed as `--max-tokens` to the no-image runner. |
| `--width <n>` | No | Blue-box outline width passed to `final-detection-report`. |
| `--padding <n>` | No | Outward blue-box padding in pixels, passed to `final-detection-report`. |
| `--space <auto\|bounds\|origBounds>` | No | Coordinate space passed to `final-detection-report`. |

### Default output paths

For example, for `suspicion-data\ui_20260511_204252_000.processed-suspicion-data`:

#### A. No-image package

```text
test/No-image-context/suspicion-data-no-image/ui_20260511_204252_000.processed-suspicion-data/
test/No-image-context/suspicion-data-no-image/ui_20260511_204252_000.processed-suspicion-data/suspicions.json
test/No-image-context/suspicion-data-no-image/ui_20260511_204252_000.processed-suspicion-data/images/
test/No-image-context/suspicion-data-no-image/ui_20260511_204252_000.processed-suspicion-data/mllm-results.json
test/No-image-context/suspicion-data-no-image/ui_20260511_204252_000.processed-suspicion-data/mllm-results.jsonl
test/No-image-context/suspicion-data-no-image/ui_20260511_204252_000.processed-suspicion-data/mllm-results.csv
```

#### B. Image with blue boxes (no-image condition)

```text
test/No-image-context/suspicion-box-images-no-image/ui_20260511_204252_000.suspicion-box.png
```

#### C. No-image final reports

```text
test/No-image-context/final-detection-report-no-image/ui_20260511_204252_000.processed.final-detection-report/
test/No-image-context/final-detection-report-no-image/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.json
test/No-image-context/final-detection-report-no-image/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.jsonl
test/No-image-context/final-detection-report-no-image/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.csv
test/No-image-context/final-detection-report-no-image/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.html
```

### Notes

- The original `ccc/suspicion-data/<name>/suspicions.json` and `images/` are not modified.
- The original tools under `ccc/tools/` are not modified; experiment-specific entry points and a no-image runner are added under `test/tools/`.
- No-image MLLM requests neither send `image_url` nor read local image files.
- Final report generation still uses the original overview image with red boxes in `issues-box-images/` to create an image with blue boxes. This keeps the output structure consistent and does not mean the MLLM saw images during review.
- Avoid putting real API keys in README files or scripts. Supply a key for the current invocation through `--review-api-key`, or set the environment variable beforehand:

```powershell
$env:ZHIPU_API_KEY="<YOUR_ZHIPU_API_KEY>"
```

## Tool 3: `run-no-rule-card-prompt-review`

### Purpose

This tool runs the no-rule-card-prompt experiment. It reuses data already packaged under `ccc/suspicion-data`, preserving both `code` and `images`. The ablation applies only during MLLM review:

1. Read `suspicions.json` and `images/` in each package directory.
2. Copy the package, preserving its original folder name, to:
   `test/No-rule-card-prompt/suspicion-data-no-rule-card/<original-package-name>/`
3. Invoke the experiment-specific `test/tools/mllm-review-runner-no-rule-card.py`.
4. This runner reuses `SYSTEM_PROMPT`, image input, result validation, and output formats from the original `tools/mllm-review-runner.py`, but does not call `RULE_CARDS.get(ruleId)` or append the corresponding rule card to the user prompt.
5. Invoke the original `tools/final-detection-report.py`, writing final reports and images with blue boxes to the corresponding No-rule-card-prompt directories.

### Supported invocations

#### 1. Process a single package

```bat
test\tools\run-no-rule-card-prompt-review.cmd --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

You can also invoke it directly with Node:

```bat
node test\tools\run-no-rule-card-prompt-review.js --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

#### 2. Process all packages

```bat
test\tools\run-no-rule-card-prompt-review.cmd --all --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

Batch mode scans all subdirectories of `ccc/suspicion-data/` containing `suspicions.json` and processes them in name order. If `test/No-rule-card-prompt/final-detection-report-no-rule-card/<name>.final-detection-report/final-detection-report.json` already exists, the package is treated as having completed the no-rule-card experiment and is skipped.

#### 3. Prepare the no-rule-card package without calling the model

```bat
test\tools\run-no-rule-card-prompt-review.cmd --input suspicion-data\ui_20260511_204252_000.processed-suspicion-data --prepare-only
```

This mode generates only `suspicion-data-no-rule-card/<original-package-name>/suspicions.json` and `images/`, allowing you to inspect the experiment package for completeness.

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--input <dir>` | Choose either `--input` or `--all` | Specify a single `suspicion-data` package directory. |
| `--all` | Choose either `--input` or `--all` | Scan and process all package directories under `ccc/suspicion-data/` in sequence. |
| `--source-dir <dir>` | No | Source directory for batch mode; default: `ccc/suspicion-data`. |
| `--no-rule-card-root <dir>` | No | Experiment output root; default: `test/No-rule-card-prompt`. |
| `--prepare-only` | No | Generate only the no-rule-card experiment package; do not invoke the MLLM or final report generation. |
| `--continue-on-error` | No | In batch mode, continue to subsequent packages after a package fails. |
| `--review-api-key <key>` | No | Passed as `--api-key` to the no-rule-card runner; if omitted, read `ZHIPU_API_KEY` from the environment. |
| `--review-model <name>` | No | Passed as `--model` to the no-rule-card runner. |
| `--review-api-url <url>` | No | Passed as `--api-url` to the no-rule-card runner. |
| `--review-limit <n>` | No | Review only the first `n` candidates. |
| `--review-thinking <enabled\|disabled>` | No | Passed as `--thinking` to the no-rule-card runner. |
| `--review-timeout <seconds>` | No | Timeout for a single MLLM request. |
| `--review-retry <n>` | No | Additional retry attempts after a candidate review fails. |
| `--review-temperature <n>` | No | Passed as `--temperature` to the no-rule-card runner. |
| `--review-max-tokens <n>` | No | Passed as `--max-tokens` to the no-rule-card runner. |
| `--width <n>` | No | Blue-box outline width passed to `final-detection-report`. |
| `--padding <n>` | No | Outward blue-box padding in pixels, passed to `final-detection-report`. |
| `--space <auto\|bounds\|origBounds>` | No | Coordinate space passed to `final-detection-report`. |

### Default output paths

For example, for `suspicion-data\ui_20260511_204252_000.processed-suspicion-data`:

#### A. No-rule-card experiment package

```text
test/No-rule-card-prompt/suspicion-data-no-rule-card/ui_20260511_204252_000.processed-suspicion-data/
test/No-rule-card-prompt/suspicion-data-no-rule-card/ui_20260511_204252_000.processed-suspicion-data/suspicions.json
test/No-rule-card-prompt/suspicion-data-no-rule-card/ui_20260511_204252_000.processed-suspicion-data/images/
test/No-rule-card-prompt/suspicion-data-no-rule-card/ui_20260511_204252_000.processed-suspicion-data/mllm-results.json
test/No-rule-card-prompt/suspicion-data-no-rule-card/ui_20260511_204252_000.processed-suspicion-data/mllm-results.jsonl
test/No-rule-card-prompt/suspicion-data-no-rule-card/ui_20260511_204252_000.processed-suspicion-data/mllm-results.csv
```

#### B. Image with blue boxes (no-rule-card condition)

```text
test/No-rule-card-prompt/suspicion-box-images-no-rule-card/ui_20260511_204252_000.suspicion-box.png
```

#### C. No-rule-card final reports

```text
test/No-rule-card-prompt/final-detection-report-no-rule-card/ui_20260511_204252_000.processed.final-detection-report/
test/No-rule-card-prompt/final-detection-report-no-rule-card/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.json
test/No-rule-card-prompt/final-detection-report-no-rule-card/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.jsonl
test/No-rule-card-prompt/final-detection-report-no-rule-card/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.csv
test/No-rule-card-prompt/final-detection-report-no-rule-card/ui_20260511_204252_000.processed.final-detection-report/final-detection-report.html
```

### Notes

- The original `ccc/suspicion-data/<name>/suspicions.json` and `images/` are not modified.
- The original tools under `ccc/tools/` are not modified; experiment-specific entry points and a no-rule-card runner are added under `test/tools/`.
- No-rule-card MLLM requests still include local images, tree, and code, but omit the `RULE_CARDS[ruleId]` text.
- Final report generation still uses the original overview image with red boxes in `issues-box-images/` to create the image with blue boxes, preserving the output structure.
- Avoid putting real API keys in README files or scripts. Supply a key for the current invocation through `--review-api-key`, or set the environment variable beforehand:

```powershell
$env:ZHIPU_API_KEY="<YOUR_ZHIPU_API_KEY>"
```

## Tool 4: `compare-experimental-results`

### Purpose

This tool compares the 7 experimental conditions in `Experimental-Data/`. Each condition contains 5 independent runs. Using `annotations[]` in `Manual-detection/*.json` as ground truth, the tool calculates precision, recall, and F1 separately for each run, then computes the mean and **sample standard deviation** (with denominator `n - 1`) across the 5 values of each metric. It does not invoke the MLLM or modify original experiment results.

The default conditions and directories are:

| Condition | Experiment data directory |
| --- | --- |
| Full system | `MLLM-by-BigModel/GLM4.6V(1..5)/` |
| Only-MLLM | `MLLM-only/only-MLLM(1..5)/` |
| No-rule-card-prompt | `No-rule-card-prompt/No-rule-card-prompt(1..5)/` |
| No-image-context | `No-image-context/No-image-context(1..5)/` |
| No-source-context | `No-source-context/No-source-context(1..5)/` |
| Full (Kimi2.5) | `MLLM-by-kimi2.5/kimi2.5(1..5)/` |
| Full (Qwen3-VL-235B) | `MLLM-by-qwen3-vl-235b-a22b-instruct/qwen3-vl-235b-a22b-instruct(1..5)/` |

`MLLM-by-aliyuncs-diff-model/qwen3-vl-32b-instruct/` is neither scanned nor included in the statistics. The tool also no longer includes the Rule-only experiment, which lacks 5 independent runs.

Experiments producing final reports use `issues[]` and `suspicions[]` as predictions; MLLM-only uses `findings[]`. Final reports are aligned using `ruleId + hierarchy + accessibilityId`, with fallback keys such as `ruleId + hierarchy` and `ruleId + accessibilityId + type` when fields are missing. MLLM-only uses `mappedRuleId + targetAccessibilityId` to align with `ruleId + accessibilityId` in the manual annotations.

### Usage

```bat
test\tools\compare-experimental-results.cmd
```

You can also invoke it directly with Node:

```bat
node test\tools\compare-experimental-results.js
```

To count only candidates explicitly judged as `true_error` by `mllm-review-runner` as positive predictions, add `--strict`:

```bat
test\tools\compare-experimental-results.cmd --strict
```

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--manual <dir>` | No | Manual annotation directory; default: `Manual-detection`. |
| `--experimental-data <dir>` | No | Experiment data root; default: `test/Experimental-Data`. Each condition must contain exactly 5 run subdirectories. |
| `--out <dir>` | No | Output directory for aggregated results; default: `test/Experimental-results`. |
| `--strict` | No | For final-report experiments, count only candidates with `decision === "true_error"` as positive predictions. For MLLM-only, count only findings with `decision === "true_error"`. `issues[]` always counts as positive predictions. |

### Output files

Default output directory: `test/Experimental-results/`:

```text
test/Experimental-results/summary.json
test/Experimental-results/page-metrics.csv
test/Experimental-results/comparison-details.csv
test/Experimental-results/index.html
test/Experimental-results/experiment-run-metrics.csv
```

- `summary.json`: Metrics for the 5 independent runs of each condition, means, sample standard deviations, TP/FP/FN counts, and missing-input details. F1 differences are calculated as the condition's mean F1 minus the full system's mean F1.
- `experiment-run-metrics.csv`: Precision, recall, F1, TP, FP, and FN for each condition and run, allowing means and standard deviations to be recalculated.
- `page-metrics.csv`: Per-page, per-run metrics for inspecting differences between pages.
- `comparison-details.csv`: Details of every TP, FP, and FN, including `ruleId`, `problemType`, `accessibilityId`, `hierarchy`, and explanatory text.
- `index.html`: The first table contains one row per condition, showing precision, recall, and F1 as mean ± sample standard deviation, plus ΔF1 relative to the full system. Individual results for all 35 runs follow, followed by the full system's precision, recall, and F1 averaged across 5 runs for each of the 13 rule-based defect categories, sorted by descending F1.

If a run lacks a page report, the tool records this in that run's `missingReportCount` and counts the page's manual annotations as FNs. It aborts with an error if any run is missing or a condition has fewer than 5 runs, preventing incomplete means and standard deviations.

## Tool 5: `run-mutation-experiment-pipeline`

### Purpose

This tool runs the full pipeline for mutation experiments. It reproduces the stages of the main `tools/run-uitree-pipeline`, but directs default outputs to the following location rather than main-pipeline directories such as `ccc/images`, `ccc/rule-detection`, and `ccc/final-detection-report`:

```text
test/Mutation-Experiment/
```

It still invokes the original subtools under `ccc/tools/`, but passes explicit experiment-specific output paths, preserving the tools' default behavior.

### Usage

#### 1. Capture the current device screen automatically and run the full pipeline

```bat
test\tools\run-mutation-experiment-pipeline.cmd --root "<ets-root>" --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

PowerShell entry point:

```powershell
.\test\tools\run-mutation-experiment-pipeline.ps1 --root "<ets-root>" --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

You can also invoke it directly with Node:

```bat
node test\tools\run-mutation-experiment-pipeline.js --root "<ets-root>" --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

#### 2. Run the full pipeline using an existing UI tree and screenshot

```bat
test\tools\run-mutation-experiment-pipeline.cmd --root "<ets-root>" --tree uitree\ui_xxx.json --image images\ui_xxx.png --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

If `--tree` and `--image` refer to existing main-pipeline inputs, the tool reads their default auxiliary inputs, such as `accessibilityInfo/<name>.json` and `focusByHdc/<name>.json`. If these inputs come from `test/Mutation-Experiment/uitree/`, it first looks for matching files under `test/Mutation-Experiment/accessibilityInfo/` and `test/Mutation-Experiment/focusByHdc/`.

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--root <dir>` | Yes | ETS source root, passed to `pack-suspicion-data` to package source context. |
| `--tree <json>` | No | Manually specify a UI tree; must be provided together with `--image`. |
| `--image <path>` | No | Manually specify a screenshot; must be provided together with `--tree`. |
| `--device <id>` | No | Specify the HDC device in automatic capture mode. |
| `--prefix <name>` | No | Specify the output prefix in automatic capture mode. |
| `--apply-focus` | No | Insert the legacy `apply-focus` stage. |
| `--out <path>` | No | Custom output path for the issues-box image; defaults to `test/Mutation-Experiment/issues-box-images`. |
| `--mutation-root <dir>` | No | Custom mutation-experiment output root; default: `test/Mutation-Experiment`. |
| `--width <n>` | No | Outline width passed to drawing and packaging tools. |
| `--space <auto\|bounds\|origBounds>` | No | Coordinate space passed to drawing and packaging tools. |
| `--review-api-key <key>` | No | API key passed to `mllm-review-runner`; if omitted, read `ZHIPU_API_KEY`. |
| `--review-model <name>` | No | Model name passed to `mllm-review-runner`. |
| `--review-limit <n>` | No | Review only the first `n` candidates, for debugging. |
| `--review-thinking <enabled\|disabled>` | No | Thinking mode passed to `mllm-review-runner`. |
| `--review-timeout <seconds>` | No | Per-request timeout passed to `mllm-review-runner`. |
| `--review-retry <n>` | No | Additional retry attempts passed to `mllm-review-runner`. |

### Default output paths

For an automatic capture named `ui_20260525_120000_000`, the following are generated by default:

```text
test/Mutation-Experiment/images/ui_20260525_120000_000.png
test/Mutation-Experiment/uitree/ui_20260525_120000_000.json
test/Mutation-Experiment/focusByHdc/ui_20260525_120000_000.json
test/Mutation-Experiment/accessibilityInfo/ui_20260525_120000_000.json
test/Mutation-Experiment/uitree-processed/ui_20260525_120000_000.processed.json
test/Mutation-Experiment/rule-detection/ui_20260525_120000_000.processed.rules.json
test/Mutation-Experiment/focus-box-images/ui_20260525_120000_000.focus-box.png
test/Mutation-Experiment/issues-box-images/ui_20260525_120000_000.issues-box.png
test/Mutation-Experiment/suspicion-data/ui_20260525_120000_000.processed-suspicion-data/
test/Mutation-Experiment/suspicion-box-images/ui_20260525_120000_000.suspicion-box.png
test/Mutation-Experiment/final-detection-report/ui_20260525_120000_000.processed.final-detection-report/
```

With `--apply-focus`, the following is also generated:

```text
test/Mutation-Experiment/uitree-focused/<name>.processed.focus.json
```

### Notes

- The original tools under `ccc/tools/` are not modified.
- All new outputs are placed under `test/Mutation-Experiment/` by default.
- Automatic capture mode reuses the original `capture-hdc-ui` functionality. Captured UI trees, screenshots, focus sequences, and accessibility information are moved to `test/Mutation-Experiment/` before subsequent stages run.
- Avoid putting real API keys in README files or scripts. Supply a key for the current invocation through `--review-api-key`, or set the environment variable beforehand:

```powershell
$env:ZHIPU_API_KEY="<YOUR_ZHIPU_API_KEY>"
```

## Tool 6: `run-mllm-only-review`

### Purpose

This tool runs the MLLM-only experiment: it uses neither `issues[]` / `suspicions[]` candidates from `rule-detection` nor `pack-suspicion-data`. Starting from an existing screenshot, it reads the matching processed UI tree and observed focus sequence and asks the MLLM to audit focusability across the entire screen directly.

Default inputs:

1. `images/<name>.png`
2. `uitree-processed/<name>.processed.json`
3. `focusByHdc/<name>.json`

Default output directory:

```text
test/MLLM-only/<name>/
```

This tool does not modify the original tools in `ccc/tools/` or the original files in `images/`, `uitree-processed/`, and `focusByHdc/`.

### Usage

#### 1. Process a single screenshot

```bat
test\tools\run-mllm-only-review.cmd --input images\ui_20260511_204252_000.png --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

You can also invoke it directly with Node:

```bat
node test\tools\run-mllm-only-review.js --input images\ui_20260511_204252_000.png --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

#### 2. Process all screenshots under `images/`

```bat
test\tools\run-mllm-only-review.cmd --all --review-api-key "<YOUR_ZHIPU_API_KEY>" --review-model glm-4.6v
```

Batch mode scans images under `ccc/images/`. If `test/MLLM-only/<name>/mllm-only-results.json` already exists and was generated using the current `mllm-only-input.json` schema, the screenshot is treated as having completed the MLLM-only experiment and is skipped. Results based on an older schema trigger automatic input regeneration and rerunning.

#### 3. Package inputs without calling the model

```bat
test\tools\run-mllm-only-review.cmd --input images\ui_20260511_204252_000.png --prepare-only --force
```

This mode generates only `mllm-only-input.json` and copies of the input files, allowing you to inspect the full-screen inputs before running the model.

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--input <image>` | Choose either `--input` or `--all` | Specify a single screenshot. |
| `--all` | Choose either `--input` or `--all` | Scan all screenshots under `images/` and process them sequentially. |
| `--image-dir <dir>` | No | Image directory for batch mode; default: `images`. |
| `--processed-dir <dir>` | No | Processed UI tree directory; default: `uitree-processed`. |
| `--focus-dir <dir>` | No | focusByHdc directory; default: `focusByHdc`. |
| `--mllm-only-root <dir>` | No | Experiment output root; default: `test/MLLM-only`. |
| `--prepare-only` | No | Package inputs without invoking the MLLM. |
| `--force` | No | Repackage inputs and rerun even when results already exist. |
| `--continue-on-error` | No | In batch mode, continue to subsequent images after an image fails. |
| `--review-api-key <key>` | No | Passed as `--api-key` to the MLLM-only runner; if omitted, read `ZHIPU_API_KEY` from the environment. |
| `--review-model <name>` | No | Passed as `--model` to the MLLM-only runner. |
| `--review-api-url <url>` | No | Passed as `--api-url` to the MLLM-only runner. |
| `--review-thinking <enabled\|disabled>` | No | Passed as `--thinking` to the MLLM-only runner. |
| `--review-timeout <seconds>` | No | Per-request timeout passed to the MLLM-only runner. |
| `--review-retry <n>` | No | Additional retry attempts passed to the MLLM-only runner. |
| `--review-temperature <n>` | No | Passed as `--temperature` to the MLLM-only runner. |
| `--review-max-tokens <n>` | No | Passed as `--max-tokens` to the MLLM-only runner; default: `3072`. If a request with a larger value fails, the runner retries with a lower limit. |

### Default output paths

For example, for `images\ui_20260511_204252_000.png`:

```text
test/MLLM-only/ui_20260511_204252_000/
test/MLLM-only/ui_20260511_204252_000/ui_20260511_204252_000.png
test/MLLM-only/ui_20260511_204252_000/ui_20260511_204252_000.processed.json
test/MLLM-only/ui_20260511_204252_000/ui_20260511_204252_000.json
test/MLLM-only/ui_20260511_204252_000/mllm-only-input.json
test/MLLM-only/ui_20260511_204252_000/mllm-only-results.json
test/MLLM-only/ui_20260511_204252_000/mllm-only-results.jsonl
test/MLLM-only/ui_20260511_204252_000/mllm-only-results.csv
```

`mllm-only-input.json` contains:

- `imageFile`: Filename of the full-screen screenshot.
- `focusSequence`: The observed focus sequence condensed from `focusByHdc`. If the original scan stopped on a repeated focus target, the tool removes the final repeated target used to stop scanning, preventing the MLLM from mistaking the stopping condition for a redundant-focus defect.
- `simplifiedTree`: Key attributes of nodes across the full screen, extracted from `uitree-processed`.

`simplifiedTree` excludes the framework's internal algorithm fields `key` and `intercepted`, while retaining system-obtainable fields such as `focus`, `accessibilityText`, and `accessibilityDescription`, so the MLLM-only baseline receives complete relevant input.

`mllm-only-results.json` retains individually validated `findings` and records entries that fail schema or field validation in `droppedFindings` / `droppedFindingCount`. This prevents one invalid finding from removing all predictions for a screen. CSV output includes `patternId`; repeated problems of the same type on a screen can share a `patternId` to support issue-level alignment.

### Prompt

`mllm-only-review-runner.py` now includes a built-in system prompt for full-screen MLLM-only auditing and no longer depends on `test/tools/only-MLLM-prompt.md`. At runtime, the user prompt incorporates the complete `RULE_CARDS` from Tool 10, `tools/mllm-review-runner.py`, followed by the screenshot's `simplifiedTree` and `focusSequence`, allowing the MLLM-only baseline to consult the same rule cards during full-screen detection.

## Tool 7: `mllm-review-runner-by-aliyuncs`

### Purpose

This tool runs model-substitution experiments that retain the same suspicion-data context while using models from the aliyuncs provider. It neither changes the default behavior of `ccc/tools/mllm-review-runner.py` nor duplicates the complete core logic. It reuses Tool 10's core prompt, rule cards, per-candidate review, JSON validation, and `mllm-results.json/jsonl/csv` output formats, adding only aliyuncs provider adaptation and experiment orchestration in the test tool.

Default adapter settings:

1. Default model: `qwen3-vl-235b-a22b-instruct`.
2. Default endpoint: the DashScope / Bailian OpenAI-compatible endpoint, `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions`.
3. Default API key environment variable: `DASHSCOPE_API_KEY`.
4. Local images are sent to aliyuncs as `image_url` values in `data:image/...;base64,...` form.
5. After MLLM review, the original `tools/final-detection-report.py` is invoked to generate the corresponding images with blue boxes and final reports under `test/MLLM-by-aliyuncs/`.

### Supported invocations

#### 1. Process a single package

First, set the API key in the current PowerShell session:

```powershell
$env:DASHSCOPE_API_KEY="<YOUR_DASHSCOPE_API_KEY>"
```

Then run:

```bat
test\tools\mllm-review-runner-by-aliyuncs.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data
```

Alternatively, specify the API key and model explicitly:

```bat
test\tools\mllm-review-runner-by-aliyuncs.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data --api-key "<YOUR_DASHSCOPE_API_KEY>" --model qwen3-vl-32b-instruct
```

To aggregate results from different aliyuncs models automatically using `compare-experimental-results`, write each model's outputs to a separate model directory:

```bat
test\tools\mllm-review-runner-by-aliyuncs.cmd --all --model qwen3-vl-32b-instruct --out-root test\Experimental-Data\MLLM-by-aliyuncs-diff-model\qwen3-vl-32b-instruct --continue-on-error
test\tools\mllm-review-runner-by-aliyuncs.cmd --all --model qwen3-vl-235b-a22b-instruct --out-root test\Experimental-Data\MLLM-by-aliyuncs-diff-model\qwen3-vl-235b-a22b-instruct --continue-on-error
```

#### 2. Process all packages

```bat
test\tools\mllm-review-runner-by-aliyuncs.cmd --all --continue-on-error
```

Batch mode scans all subdirectories of `ccc/suspicion-data/` containing `suspicions.json` and processes them in name order. If `test/MLLM-by-aliyuncs/final-detection-report/<name>.final-detection-report/final-detection-report.json` already exists, the package is treated as having completed the aliyuncs experiment and is skipped.

#### 3. Force a rerun of existing results

```bat
test\tools\mllm-review-runner-by-aliyuncs.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data --force
```

If `mllm-results.json` exists but the final report is missing, the tool reuses the existing aliyuncs MLLM results to generate the missing image with blue boxes and final report. With `--force`, it calls aliyuncs again and overwrites the package's experiment outputs under `test/MLLM-by-aliyuncs/`.

#### 4. Try a small number of candidates

```bat
test\tools\mllm-review-runner-by-aliyuncs.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data --limit 2
```

Use this mode to check the aliyuncs endpoint, image input format, and stability of JSON output.

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--input <dir>` | Choose either `--input` or `--all` | Specify a single `suspicion-data` package directory or its `suspicions.json` path. |
| `--all` | Choose either `--input` or `--all` | Scan and process all package directories under `ccc/suspicion-data/` in sequence. |
| `--source-dir <dir>` | No | Source directory for batch mode; default: `ccc/suspicion-data`. |
| `--out-root <dir>` | No | aliyuncs experiment output root; default: `test/MLLM-by-aliyuncs`. |
| `--api-key <key>` | No | DashScope API key; if omitted, read `DASHSCOPE_API_KEY` from the environment. |
| `--model <name>` | No | aliyuncs model name; default: `qwen3-vl-235b-a22b-instruct`. |
| `--api-url <url>` | No | OpenAI-compatible chat completions URL; defaults to the DashScope compatible-mode endpoint. |
| `--retry <n>` | No | Additional retry attempts after a candidate review fails; default: `1`. |
| `--timeout <seconds>` | No | Timeout for each aliyuncs request; default: `120`. |
| `--temperature <n>` | No | Sampling temperature; default: `0.1`. |
| `--max-tokens <n>` | No | Maximum model output tokens; default: `2048`. |
| `--thinking <enabled\|disabled>` | No | Thinking mode; default: `disabled`. |
| `--limit <n>` | No | Review only the first `n` candidates in each package, for debugging. |
| `--width <n>` | No | Blue-box outline width passed to `final-detection-report`; default: `4`. |
| `--padding <n>` | No | Outward blue-box padding in pixels passed to `final-detection-report`; default: `12`. |
| `--space <auto\|bounds\|origBounds>` | No | Coordinate space passed to `final-detection-report`; default: `auto`. |
| `--force` | No | Rerun even if a final report already exists. |
| `--continue-on-error` | No | In batch mode, continue to subsequent packages after a package fails. |

### Default output paths

For example, for `suspicion-data\ui_20260512_151829_000.processed-suspicion-data`:

#### A. aliyuncs MLLM review results

```text
test/MLLM-by-aliyuncs/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/
test/MLLM-by-aliyuncs/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/mllm-results.json
test/MLLM-by-aliyuncs/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/mllm-results.jsonl
test/MLLM-by-aliyuncs/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/mllm-results.csv
```

#### B. aliyuncs image with blue boxes

```text
test/MLLM-by-aliyuncs/suspicion-box-images/ui_20260512_151829_000.suspicion-box.png
```

#### C. aliyuncs final reports

```text
test/MLLM-by-aliyuncs/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/
test/MLLM-by-aliyuncs/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.json
test/MLLM-by-aliyuncs/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.jsonl
test/MLLM-by-aliyuncs/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.csv
test/MLLM-by-aliyuncs/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.html
```

### Notes

- The original `ccc/suspicion-data/<name>/suspicions.json` and `images/` are not modified.
- The original Tool 10, `tools/mllm-review-runner.py`, is not modified; aliyuncs adaptation is implemented in `test/tools/mllm-review-runner-by-aliyuncs.py`.
- Final reports still use the original inputs in `rule-detection/` and `issues-box-images/` to keep their structure aligned with the main pipeline's reports.
- Batch-mode skipping is based on the existence of the aliyuncs final report. This also handles interrupted runs where the model completed but the report was not yet generated, which checking only `mllm-results.json` would miss.
- Avoid putting real API keys in README files or scripts. Supply a key for the current invocation through `--api-key`, or set the environment variable beforehand:

```powershell
$env:DASHSCOPE_API_KEY="<YOUR_DASHSCOPE_API_KEY>"
```

## Tool 8: `mllm-review-runner-by-BigModel`

### Purpose

This tool reruns Zhipu/BigModel review on the same packages in `ccc/suspicion-data` and writes all outputs to `test/MLLM-by-BigModel/`. It neither adapts the API nor duplicates Tool 10's core logic; instead, it directly invokes:

1. `tools/mllm-review-runner.py`
2. `tools/final-detection-report.py`

The default model, default endpoint, `ZHIPU_API_KEY` environment variable, prompts, rule cards, JSON validation, and output formats are all inherited from Tool 10.

### Supported invocations

#### 1. Process a single package

First, set the API key in the current PowerShell session:

```powershell
$env:ZHIPU_API_KEY="<YOUR_ZHIPU_API_KEY>"
```

Then run:

```bat
test\tools\mllm-review-runner-by-BigModel.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data
```

Alternatively, specify the API key and model explicitly:

```bat
test\tools\mllm-review-runner-by-BigModel.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data --api-key "<YOUR_ZHIPU_API_KEY>" --model glm-4.6v
```

#### 2. Process all packages

```bat
test\tools\mllm-review-runner-by-BigModel.cmd --all --continue-on-error
```

Batch mode scans all subdirectories of `ccc/suspicion-data/` containing `suspicions.json` and processes them in name order. If `test/MLLM-by-BigModel/final-detection-report/<name>.final-detection-report/final-detection-report.json` already exists, the package is treated as having completed the BigModel experiment and is skipped automatically.

#### 3. Force a rerun of existing results

```bat
test\tools\mllm-review-runner-by-BigModel.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data --force
```

If `mllm-results.json` exists but the final report is missing, the tool reuses the existing BigModel MLLM results to generate the missing image with blue boxes and final report. With `--force`, it invokes Tool 10 again and overwrites the package's experiment outputs under `test/MLLM-by-BigModel/`.

#### 4. Try a small number of candidates

```bat
test\tools\mllm-review-runner-by-BigModel.cmd --input suspicion-data\ui_20260512_151829_000.processed-suspicion-data --limit 2
```

### Parameters

| Parameter | Required | Description |
| --- | --- | --- |
| `--input <dir>` | Choose either `--input` or `--all` | Specify a single `suspicion-data` package directory or its `suspicions.json` path. |
| `--all` | Choose either `--input` or `--all` | Scan and process all package directories under `ccc/suspicion-data/` in sequence. |
| `--source-dir <dir>` | No | Source directory for batch mode; default: `ccc/suspicion-data`. |
| `--out-root <dir>` | No | BigModel experiment output root; default: `test/MLLM-by-BigModel`. |
| `--api-key <key>` | No | Passed as `--api-key` to `mllm-review-runner`; if omitted, read `ZHIPU_API_KEY` from the environment. |
| `--model <name>` | No | Passed as `--model` to `mllm-review-runner`. |
| `--api-url <url>` | No | Passed as `--api-url` to `mllm-review-runner`. |
| `--retry <n>` | No | Passed as `--retry` to `mllm-review-runner`. |
| `--timeout <seconds>` | No | Passed as `--timeout` to `mllm-review-runner`. |
| `--temperature <n>` | No | Passed as `--temperature` to `mllm-review-runner`. |
| `--max-tokens <n>` | No | Passed as `--max-tokens` to `mllm-review-runner`. |
| `--thinking <enabled\|disabled>` | No | Passed as `--thinking` to `mllm-review-runner`. |
| `--limit <n>` | No | Review only the first `n` candidates in each package, for debugging. |
| `--width <n>` | No | Blue-box outline width passed to `final-detection-report`. |
| `--padding <n>` | No | Outward blue-box padding in pixels, passed to `final-detection-report`. |
| `--space <auto\|bounds\|origBounds>` | No | Coordinate space passed to `final-detection-report`. |
| `--force` | No | Rerun even if a final report already exists. |
| `--continue-on-error` | No | In batch mode, continue to subsequent packages after a package fails. |

### Default output paths

For example, for `suspicion-data\ui_20260512_151829_000.processed-suspicion-data`:

#### A. BigModel MLLM review results

```text
test/MLLM-by-BigModel/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/
test/MLLM-by-BigModel/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/mllm-results.json
test/MLLM-by-BigModel/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/mllm-results.jsonl
test/MLLM-by-BigModel/suspicion-data/ui_20260512_151829_000.processed-suspicion-data/mllm-results.csv
```

#### B. BigModel image with blue boxes

```text
test/MLLM-by-BigModel/suspicion-box-images/ui_20260512_151829_000.suspicion-box.png
```

#### C. BigModel final reports

```text
test/MLLM-by-BigModel/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/
test/MLLM-by-BigModel/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.json
test/MLLM-by-BigModel/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.jsonl
test/MLLM-by-BigModel/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.csv
test/MLLM-by-BigModel/final-detection-report/ui_20260512_151829_000.processed.final-detection-report/final-detection-report.html
```

### Notes

- The original `ccc/suspicion-data/<name>/suspicions.json` and `images/` are not modified.
- The original Tools 10 and 11 are not modified; this tool only passes explicit experiment-specific output paths.
- Final reports still use the original inputs in `rule-detection/` and `issues-box-images/` to keep their structure aligned with the main pipeline's reports.
- Batch-mode skipping is based on the existence of the BigModel final report, covering interrupted runs where the model completed but report generation did not.
