#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const IMAGE_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'images');
const UITREE_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'uitree');
const FOCUS_BY_HDC_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'focusByHdc');
const ACCESSIBILITY_INFO_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'accessibilityInfo');
const PROCESSED_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'uitree-processed');
const FOCUSED_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'uitree-focused');
const RULE_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'rule-detection');
const FOCUS_BOX_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'focus-box-images');
const ISSUES_BOX_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'issues-box-images');
const SUSPICION_DATA_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'suspicion-data');
const SUSPICION_BOX_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'suspicion-box-images');
const FINAL_DETECTION_REPORT_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'final-detection-report');
const MLLM_RESULTS_JSON_NAME = 'mllm-results.json';
const MLLM_RESULTS_JSONL_NAME = 'mllm-results.jsonl';
const MLLM_RESULTS_CSV_NAME = 'mllm-results.csv';
const FINAL_REPORT_JSON_NAME = 'final-detection-report.json';
const FINAL_REPORT_JSONL_NAME = 'final-detection-report.jsonl';
const FINAL_REPORT_CSV_NAME = 'final-detection-report.csv';
const FINAL_REPORT_HTML_NAME = 'final-detection-report.html';

function printUsage() {
  console.log('Usage: node tools/run-uitree-pipeline.js --root <ets-root> [--device <target-id>] [--prefix <name>] [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]');
  console.log('       node tools/run-uitree-pipeline.js --root <ets-root> --tree <ui-tree-json> --image <image-path> [--apply-focus] [--out <output-image>] [--width <n>] [--space <mode>] [--review-api-key <key>] [--review-model <name>] [--review-limit <n>] [--review-thinking <enabled|disabled>] [--review-timeout <seconds>] [--review-retry <n>]');
  console.log('');
  console.log('Pipeline steps:');
  console.log('  Auto-capture mode: capture-hdc-ui -> process-uitree -> rule-detection -> draw-focus-boxes -> draw-issues-boxes -> pack-suspicion-data -> mllm-review-runner -> final-detection-report');
  console.log('  Manual mode: process-uitree -> rule-detection -> draw-focus-boxes -> draw-issues-boxes -> pack-suspicion-data -> mllm-review-runner -> final-detection-report');
  console.log('');
  console.log('Options:');
  console.log('  --root <path>   ETS root directory. Read-only; used for source context packaging and final code-address lookup.');
  console.log('  --tree <path>   Optional UI tree JSON file. Must be paired with --image.');
  console.log('  --image <path>  Optional UI screenshot path. Must be paired with --tree.');
  console.log('  --device <id>   Optional target device id. Auto-capture mode only.');
  console.log('  --prefix <name> Optional capture output prefix. Auto-capture mode only.');
  console.log('  --apply-focus   Optional legacy step. Run apply-focus after process-uitree before rule-detection.');
  console.log('  --out <path>    Optional final issues-box image path. Defaults to ccc/issues-box-images/<image-name>.issues-box<ext>');
  console.log('  --width <n>     Optional rectangle stroke width. Passed to draw-focus-boxes, draw-issues-boxes, and pack-suspicion-data.');
  console.log('  --space <mode>  Optional coordinate space: auto, bounds, or origBounds. Passed to draw-focus-boxes, draw-issues-boxes, and pack-suspicion-data.');
  console.log('  --review-api-key <key> Optional Zhipu API key. If omitted, mllm-review-runner reads ZHIPU_API_KEY from the environment.');
  console.log('  --review-model <name>  Optional review model name. Passed to mllm-review-runner.');
  console.log('  --review-limit <n>     Optional maximum number of suspicions to review. Passed to mllm-review-runner.');
  console.log('  --review-thinking <mode> Optional review thinking mode: enabled or disabled. Passed to mllm-review-runner.');
  console.log('  --review-timeout <seconds> Optional HTTP timeout per MLLM request. Passed to mllm-review-runner.');
  console.log('  --review-retry <n>     Optional extra retries per suspicion. Passed to mllm-review-runner.');
  console.log('  --help          Show this help message.');
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--root') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --root.');
      }
      args.root = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--tree') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --tree.');
      }
      args.tree = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--image') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --image.');
      }
      args.image = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--device') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --device.');
      }
      args.device = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--prefix') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --prefix.');
      }
      args.prefix = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--apply-focus') {
      args.applyFocus = true;
      continue;
    }
    if (token === '--out') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --out.');
      }
      args.out = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--width') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --width.');
      }
      args.width = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--space') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --space.');
      }
      args.space = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--review-api-key') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --review-api-key.');
      }
      args.reviewApiKey = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--review-model') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --review-model.');
      }
      args.reviewModel = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--review-limit') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --review-limit.');
      }
      args.reviewLimit = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--review-thinking') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --review-thinking.');
      }
      args.reviewThinking = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--review-timeout') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --review-timeout.');
      }
      args.reviewTimeout = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--review-retry') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --review-retry.');
      }
      args.reviewRetry = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--help' || token === '-h') {
      args.help = true;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function ensureExists(targetPath, kind) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`${kind} does not exist: ${targetPath}`);
  }
}

function ensureFile(targetPath, kind) {
  ensureExists(targetPath, kind);
  if (!fs.statSync(targetPath).isFile()) {
    throw new Error(`${kind} is not a file: ${targetPath}`);
  }
}

function ensureDirectory(targetPath, kind) {
  ensureExists(targetPath, kind);
  if (!fs.statSync(targetPath).isDirectory()) {
    throw new Error(`${kind} is not a directory: ${targetPath}`);
  }
}

function ensureParentDirectory(targetPath) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
}

function runNodeScript(scriptName, args) {
  const scriptPath = path.join(__dirname, scriptName);
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: WORKSPACE_ROOT,
    stdio: 'inherit'
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${scriptName} failed with exit code ${result.status}.`);
  }
}

function runPythonScript(scriptName, args) {
  const scriptPath = path.join(__dirname, scriptName);
  const pythonCommand = process.env.PYTHON || 'python';
  const result = spawnSync(pythonCommand, [scriptPath, ...args], {
    cwd: WORKSPACE_ROOT,
    stdio: 'inherit'
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${scriptName} failed with exit code ${result.status}.`);
  }
}

function processedOutputPath(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(PROCESSED_OUTPUT_DIR, `${baseName}.processed.json`);
}

function focusedOutputPath(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(FOCUSED_OUTPUT_DIR, `${baseName}.processed.focus.json`);
}

function ruleDetectionOutputPath(focusedTreePath) {
  const baseName = path.basename(focusedTreePath, path.extname(focusedTreePath));
  return path.join(RULE_OUTPUT_DIR, `${baseName}.rules.json`);
}

function focusBoxOutputPath(imagePath) {
  const extension = path.extname(imagePath);
  const baseName = path.basename(imagePath, extension);
  return path.join(FOCUS_BOX_OUTPUT_DIR, `${baseName}.focus-box${extension}`);
}

function issuesBoxOutputPath(imagePath) {
  const extension = path.extname(imagePath);
  const baseName = path.basename(imagePath, extension);
  return path.join(ISSUES_BOX_OUTPUT_DIR, `${baseName}.issues-box${extension}`);
}

function suspicionDataOutputPath(focusedTreePath) {
  const baseName = path.basename(focusedTreePath, path.extname(focusedTreePath));
  return path.join(SUSPICION_DATA_OUTPUT_DIR, `${baseName}-suspicion-data`);
}

function mllmResultJsonPath(packagePath) {
  return path.join(packagePath, MLLM_RESULTS_JSON_NAME);
}

function mllmResultJsonlPath(packagePath) {
  return path.join(packagePath, MLLM_RESULTS_JSONL_NAME);
}

function mllmResultCsvPath(packagePath) {
  return path.join(packagePath, MLLM_RESULTS_CSV_NAME);
}

function suspicionBoxOutputPath(issuesImagePath) {
  const extension = path.extname(issuesImagePath);
  let baseName = path.basename(issuesImagePath, extension);
  if (baseName.endsWith('.issues-box')) {
    baseName = baseName.slice(0, -'.issues-box'.length);
  }
  return path.join(SUSPICION_BOX_OUTPUT_DIR, `${baseName}.suspicion-box${extension}`);
}

function finalDetectionReportOutputDir(rulesJsonPath) {
  let baseName = path.basename(rulesJsonPath, path.extname(rulesJsonPath));
  if (baseName.endsWith('.rules')) {
    baseName = baseName.slice(0, -'.rules'.length);
  }
  return path.join(FINAL_DETECTION_REPORT_OUTPUT_DIR, `${baseName}.final-detection-report`);
}

function finalDetectionReportJsonFilePath(reportDirPath) {
  return path.join(reportDirPath, FINAL_REPORT_JSON_NAME);
}

function finalDetectionReportJsonlFilePath(reportDirPath) {
  return path.join(reportDirPath, FINAL_REPORT_JSONL_NAME);
}

function finalDetectionReportCsvFilePath(reportDirPath) {
  return path.join(reportDirPath, FINAL_REPORT_CSV_NAME);
}

function finalDetectionReportHtmlFilePath(reportDirPath) {
  return path.join(reportDirPath, FINAL_REPORT_HTML_NAME);
}

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function sanitizePrefix(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    throw new Error('The --prefix value cannot be empty.');
  }
  const sanitized = trimmed.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_');
  if (!sanitized) {
    throw new Error('The --prefix value does not contain any usable characters.');
  }
  return sanitized;
}

function timestampPrefix(date) {
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `ui_${datePart}_${timePart}`;
}

function nextAvailablePrefix(seed) {
  for (let index = 0; index < 1000; index += 1) {
    const candidate = `${seed}_${pad(index, 3)}`;
    const imagePath = path.join(IMAGE_OUTPUT_DIR, `${candidate}.png`);
    const treePath = path.join(UITREE_OUTPUT_DIR, `${candidate}.json`);
    const focusByHdcPath = path.join(FOCUS_BY_HDC_OUTPUT_DIR, `${candidate}.json`);
    const accessibilityInfoPath = path.join(ACCESSIBILITY_INFO_OUTPUT_DIR, `${candidate}.json`);
    if (
      !fs.existsSync(imagePath) &&
      !fs.existsSync(treePath) &&
      !fs.existsSync(focusByHdcPath) &&
      !fs.existsSync(accessibilityInfoPath)
    ) {
      return candidate;
    }
  }
  throw new Error(`Could not allocate an output name for prefix seed: ${seed}`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.root) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const etsRoot = path.resolve(args.root);
  ensureDirectory(etsRoot, 'ETS root');
  fs.mkdirSync(IMAGE_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(UITREE_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(FOCUS_BY_HDC_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(ACCESSIBILITY_INFO_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(PROCESSED_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(FOCUSED_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(RULE_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(FOCUS_BOX_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(ISSUES_BOX_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(SUSPICION_DATA_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(SUSPICION_BOX_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(FINAL_DETECTION_REPORT_OUTPUT_DIR, { recursive: true });

  const hasTree = Boolean(args.tree);
  const hasImage = Boolean(args.image);
  if (hasTree !== hasImage) {
    throw new Error('The --tree and --image options must be provided together.');
  }
  if (hasTree && (args.device || args.prefix)) {
    throw new Error('The --device and --prefix options are only available in auto-capture mode.');
  }

  const shouldApplyFocus = Boolean(args.applyFocus);
  let treePath;
  let imagePath;
  let processStepNumber;
  let totalSteps;

  if (hasTree) {
    treePath = path.resolve(args.tree);
    imagePath = path.resolve(args.image);
    ensureFile(treePath, 'UI tree JSON');
    ensureFile(imagePath, 'UI screenshot');
    processStepNumber = 1;
    totalSteps = shouldApplyFocus ? 8 : 7;
  } else {
    totalSteps = shouldApplyFocus ? 9 : 8;
    const capturePrefix = args.prefix ? sanitizePrefix(args.prefix) : nextAvailablePrefix(timestampPrefix(new Date()));
    treePath = path.join(UITREE_OUTPUT_DIR, `${capturePrefix}.json`);
    imagePath = path.join(IMAGE_OUTPUT_DIR, `${capturePrefix}.png`);
    const focusByHdcPath = path.join(FOCUS_BY_HDC_OUTPUT_DIR, `${capturePrefix}.json`);
    const accessibilityInfoPath = path.join(ACCESSIBILITY_INFO_OUTPUT_DIR, `${capturePrefix}.json`);
    if (
      args.prefix &&
      (
        fs.existsSync(treePath) ||
        fs.existsSync(imagePath) ||
        fs.existsSync(focusByHdcPath) ||
        fs.existsSync(accessibilityInfoPath)
      )
    ) {
      throw new Error(`Output files already exist for prefix "${capturePrefix}". Choose another --prefix value.`);
    }

    const captureArgs = ['--prefix', capturePrefix];
    if (args.device) {
      captureArgs.push('--device', args.device);
    }

    console.log(`[1/${totalSteps}] Capturing UI tree and screenshot via HDC...`);
    runNodeScript('capture-hdc-ui.js', captureArgs);
    ensureFile(treePath, 'Captured UI tree JSON');
    ensureFile(imagePath, 'Captured UI screenshot');
    processStepNumber = 2;
  }

  const processedTreePath = processedOutputPath(treePath);
  const focusedTreePath = focusedOutputPath(treePath);
  const detectionTreePath = shouldApplyFocus ? focusedTreePath : processedTreePath;
  const rulesJsonPath = ruleDetectionOutputPath(detectionTreePath);
  const focusBoxImagePath = focusBoxOutputPath(imagePath);
  const finalImagePath = path.resolve(args.out || issuesBoxOutputPath(imagePath));
  const suspicionPackagePath = suspicionDataOutputPath(detectionTreePath);
  const mllmResultsJsonPath = mllmResultJsonPath(suspicionPackagePath);
  const mllmResultsJsonlPath = mllmResultJsonlPath(suspicionPackagePath);
  const mllmResultsCsvPath = mllmResultCsvPath(suspicionPackagePath);
  const suspicionBoxImagePath = suspicionBoxOutputPath(finalImagePath);
  const finalDetectionReportDirPath = finalDetectionReportOutputDir(rulesJsonPath);
  const finalDetectionReportJsonPath = finalDetectionReportJsonFilePath(finalDetectionReportDirPath);
  const finalDetectionReportJsonlPath = finalDetectionReportJsonlFilePath(finalDetectionReportDirPath);
  const finalDetectionReportCsvPath = finalDetectionReportCsvFilePath(finalDetectionReportDirPath);
  const finalDetectionReportHtmlPath = finalDetectionReportHtmlFilePath(finalDetectionReportDirPath);
  ensureParentDirectory(rulesJsonPath);
  ensureParentDirectory(focusBoxImagePath);
  ensureParentDirectory(finalImagePath);
  ensureParentDirectory(suspicionPackagePath);
  ensureParentDirectory(suspicionBoxImagePath);
  ensureParentDirectory(finalDetectionReportDirPath);

  console.log(`[${processStepNumber}/${totalSteps}] Processing UI tree...`);
  runNodeScript('process-uitree.js', ['--tree', treePath, '--root', etsRoot, '--out', processedTreePath]);
  ensureFile(processedTreePath, 'Processed UI tree JSON');

  let nextStepNumber = processStepNumber + 1;
  if (shouldApplyFocus) {
    console.log(`[${nextStepNumber}/${totalSteps}] Preparing focused tree...`);
    runNodeScript('apply-focus.js', ['--tree', processedTreePath, '--out', focusedTreePath]);
    ensureFile(focusedTreePath, 'Focused UI tree JSON');
    nextStepNumber += 1;
  }

  console.log(`[${nextStepNumber}/${totalSteps}] Detecting focus issues...`);
  runNodeScript('rule-detection.js', ['--tree', detectionTreePath, '--out', rulesJsonPath]);
  ensureFile(rulesJsonPath, 'Rule-detection JSON');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Drawing focus boxes...`);
  const drawArgs = ['--tree', detectionTreePath, '--image', imagePath, '--out', focusBoxImagePath];
  if (args.width) {
    drawArgs.push('--width', args.width);
  }
  if (args.space) {
    drawArgs.push('--space', args.space);
  }
  runPythonScript('draw-focus-boxes.py', drawArgs);
  ensureFile(focusBoxImagePath, 'Focus-box image');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Drawing issue boxes...`);
  const drawIssueArgs = ['--rules', rulesJsonPath, '--image', focusBoxImagePath, '--out', finalImagePath];
  if (args.width) {
    drawIssueArgs.push('--width', args.width);
  }
  if (args.space) {
    drawIssueArgs.push('--space', args.space);
  }
  runPythonScript('draw-issues-boxes.py', drawIssueArgs);
  ensureFile(finalImagePath, 'Issues-box image');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Packing suspicion data...`);
  const packSuspicionArgs = [
    '--rules', rulesJsonPath,
    '--tree', detectionTreePath,
    '--image', imagePath,
    '--root', etsRoot,
    '--out', suspicionPackagePath
  ];
  if (args.width) {
    packSuspicionArgs.push('--width', args.width);
  }
  if (args.space) {
    packSuspicionArgs.push('--space', args.space);
  }
  runPythonScript('pack-suspicion-data.py', packSuspicionArgs);
  ensureFile(path.join(suspicionPackagePath, 'suspicions.json'), 'Suspicion-data JSON');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Reviewing suspicions with MLLM...`);
  const reviewArgs = ['--input', suspicionPackagePath];
  if (args.reviewApiKey) {
    reviewArgs.push('--api-key', args.reviewApiKey);
  }
  if (args.reviewModel) {
    reviewArgs.push('--model', args.reviewModel);
  }
  if (args.reviewLimit) {
    reviewArgs.push('--limit', args.reviewLimit);
  }
  if (args.reviewThinking) {
    reviewArgs.push('--thinking', args.reviewThinking);
  }
  if (args.reviewTimeout) {
    reviewArgs.push('--timeout', args.reviewTimeout);
  }
  if (args.reviewRetry) {
    reviewArgs.push('--retry', args.reviewRetry);
  }
  runPythonScript('mllm-review-runner.py', reviewArgs);
  ensureFile(mllmResultsJsonPath, 'MLLM review JSON');
  ensureFile(mllmResultsJsonlPath, 'MLLM review JSONL');
  ensureFile(mllmResultsCsvPath, 'MLLM review CSV');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Building final detection report...`);
  const finalReportArgs = [
    '--mllm', mllmResultsJsonPath,
    '--image', finalImagePath,
    '--rules', rulesJsonPath,
    '--root', etsRoot,
    '--image-out', suspicionBoxImagePath,
    '--report-out', finalDetectionReportDirPath
  ];
  if (args.width) {
    finalReportArgs.push('--width', args.width);
  }
  if (args.space) {
    finalReportArgs.push('--space', args.space);
  }
  runPythonScript('final-detection-report.py', finalReportArgs);
  ensureFile(suspicionBoxImagePath, 'Final suspicion-box image');
  ensureFile(finalDetectionReportJsonPath, 'Final detection report JSON');
  ensureFile(finalDetectionReportJsonlPath, 'Final detection report JSONL');
  ensureFile(finalDetectionReportCsvPath, 'Final detection report CSV');
  ensureFile(finalDetectionReportHtmlPath, 'Final detection report HTML');

  console.log('');
  console.log(`Captured tree: ${treePath}`);
  console.log(`Captured image: ${imagePath}`);
  console.log(`Processed tree: ${processedTreePath}`);
  if (shouldApplyFocus) {
    console.log(`Focused tree: ${focusedTreePath}`);
  }
  console.log(`Detection tree: ${detectionTreePath}`);
  console.log(`Rule-detection JSON: ${rulesJsonPath}`);
  console.log(`Focus-box image: ${focusBoxImagePath}`);
  console.log(`Issues-box image: ${finalImagePath}`);
  console.log(`Suspicion-data package: ${suspicionPackagePath}`);
  console.log(`MLLM review JSON: ${mllmResultsJsonPath}`);
  console.log(`MLLM review JSONL: ${mllmResultsJsonlPath}`);
  console.log(`MLLM review CSV: ${mllmResultsCsvPath}`);
  console.log(`Suspicion-box image: ${suspicionBoxImagePath}`);
  console.log(`Final detection report directory: ${finalDetectionReportDirPath}`);
  console.log(`Final detection report JSON: ${finalDetectionReportJsonPath}`);
  console.log(`Final detection report JSONL: ${finalDetectionReportJsonlPath}`);
  console.log(`Final detection report CSV: ${finalDetectionReportCsvPath}`);
  console.log(`Final detection report HTML: ${finalDetectionReportHtmlPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
