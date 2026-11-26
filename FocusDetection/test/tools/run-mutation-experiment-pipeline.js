#!/usr/bin/env node
/*
Usage:
  test\tools\run-mutation-experiment-pipeline.cmd --root <ets-root> [--device <target-id>] [--prefix <name>] [--apply-focus] [--review-api-key <key>] [--review-model <name>]
  test\tools\run-mutation-experiment-pipeline.cmd --root <ets-root> --tree <ui-tree-json> --image <image-path> [--apply-focus] [--review-api-key <key>] [--review-model <name>]

This test-only pipeline mirrors tools/run-uitree-pipeline.js, but its default
output root is ccc/test/Mutation-Experiment. The original ccc/tools scripts are
called with explicit output paths, so their normal defaults are not changed.
*/

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const TOOLS_DIR = path.join(WORKSPACE_ROOT, 'tools');
const DEFAULT_MUTATION_ROOT = path.join(WORKSPACE_ROOT, 'test', 'Mutation-Experiment');

const ROOT_CAPTURE_DIRS = {
  image: path.join(WORKSPACE_ROOT, 'images'),
  tree: path.join(WORKSPACE_ROOT, 'uitree'),
  focusByHdc: path.join(WORKSPACE_ROOT, 'focusByHdc'),
  accessibilityInfo: path.join(WORKSPACE_ROOT, 'accessibilityInfo')
};

const MLLM_RESULTS_JSON_NAME = 'mllm-results.json';
const MLLM_RESULTS_JSONL_NAME = 'mllm-results.jsonl';
const MLLM_RESULTS_CSV_NAME = 'mllm-results.csv';
const FINAL_REPORT_JSON_NAME = 'final-detection-report.json';
const FINAL_REPORT_JSONL_NAME = 'final-detection-report.jsonl';
const FINAL_REPORT_CSV_NAME = 'final-detection-report.csv';
const FINAL_REPORT_HTML_NAME = 'final-detection-report.html';

function printUsage() {
  console.log('Usage: node test/tools/run-mutation-experiment-pipeline.js --root <ets-root> [options]');
  console.log('       node test/tools/run-mutation-experiment-pipeline.js --root <ets-root> --tree <ui-tree-json> --image <image-path> [options]');
  console.log('');
  console.log('Pipeline steps: capture-hdc-ui/manual inputs -> process-uitree -> rule-detection -> draw-focus-boxes -> draw-issues-boxes -> pack-suspicion-data -> mllm-review-runner -> final-detection-report');
  console.log('');
  console.log('Options:');
  console.log('  --root <path>            ETS root directory. Read-only; used for source context packaging.');
  console.log('  --tree <path>            Optional UI tree JSON file. Must be paired with --image.');
  console.log('  --image <path>           Optional UI screenshot path. Must be paired with --tree.');
  console.log('  --device <id>            Optional target device id. Auto-capture mode only.');
  console.log('  --prefix <name>          Optional capture output prefix. Auto-capture mode only.');
  console.log('  --apply-focus            Optional legacy step. Run apply-focus after process-uitree before rule-detection.');
  console.log('  --out <path>             Optional issues-box image path. Defaults under test/Mutation-Experiment/issues-box-images.');
  console.log('  --mutation-root <dir>    Optional experiment output root. Defaults to ccc/test/Mutation-Experiment.');
  console.log('  --width <n>              Rectangle stroke width for drawing/packing tools.');
  console.log('  --space <mode>           Coordinate space: auto, bounds, or origBounds.');
  console.log('  --review-api-key <key>   Optional Zhipu API key. If omitted, mllm-review-runner reads ZHIPU_API_KEY.');
  console.log('  --review-model <name>    Optional review model name.');
  console.log('  --review-limit <n>       Optional maximum number of suspicions to review.');
  console.log('  --review-thinking <mode> Optional review thinking mode: enabled or disabled.');
  console.log('  --review-timeout <sec>   Optional HTTP timeout per MLLM request.');
  console.log('  --review-retry <n>       Optional extra retries per suspicion.');
  console.log('  --help                   Show this help message.');
  console.log('');
  console.log('Default output root: ccc/test/Mutation-Experiment');
}

function parseArgs(argv) {
  const args = {};
  const valueOptions = new Map([
    ['--root', 'root'],
    ['--tree', 'tree'],
    ['--image', 'image'],
    ['--device', 'device'],
    ['--prefix', 'prefix'],
    ['--out', 'out'],
    ['--mutation-root', 'mutationRoot'],
    ['--width', 'width'],
    ['--space', 'space'],
    ['--review-api-key', 'reviewApiKey'],
    ['--review-model', 'reviewModel'],
    ['--review-limit', 'reviewLimit'],
    ['--review-thinking', 'reviewThinking'],
    ['--review-timeout', 'reviewTimeout'],
    ['--review-retry', 'reviewRetry']
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (valueOptions.has(token)) {
      if (index + 1 >= argv.length) {
        throw new Error(`Missing value for ${token}.`);
      }
      args[valueOptions.get(token)] = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--apply-focus') {
      args.applyFocus = true;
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

function outputDirs(mutationRoot) {
  return {
    root: mutationRoot,
    image: path.join(mutationRoot, 'images'),
    tree: path.join(mutationRoot, 'uitree'),
    focusByHdc: path.join(mutationRoot, 'focusByHdc'),
    accessibilityInfo: path.join(mutationRoot, 'accessibilityInfo'),
    processed: path.join(mutationRoot, 'uitree-processed'),
    focused: path.join(mutationRoot, 'uitree-focused'),
    rules: path.join(mutationRoot, 'rule-detection'),
    focusBox: path.join(mutationRoot, 'focus-box-images'),
    issuesBox: path.join(mutationRoot, 'issues-box-images'),
    suspicionData: path.join(mutationRoot, 'suspicion-data'),
    suspicionBox: path.join(mutationRoot, 'suspicion-box-images'),
    finalReport: path.join(mutationRoot, 'final-detection-report')
  };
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

function ensureOutputDirs(dirs) {
  for (const dirPath of Object.values(dirs)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function runNodeTool(scriptName, args) {
  const scriptPath = path.join(TOOLS_DIR, scriptName);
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

function runPythonTool(scriptName, args) {
  const scriptPath = path.join(TOOLS_DIR, scriptName);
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

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function timestampPrefix(date) {
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `ui_${datePart}_${timePart}`;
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

function captureFilesForPrefix(prefix, dirs) {
  return {
    image: path.join(dirs.image, `${prefix}.png`),
    tree: path.join(dirs.tree, `${prefix}.json`),
    focusByHdc: path.join(dirs.focusByHdc, `${prefix}.json`),
    accessibilityInfo: path.join(dirs.accessibilityInfo, `${prefix}.json`)
  };
}

function anyCaptureFileExists(prefix, dirs) {
  return Object.values(captureFilesForPrefix(prefix, dirs)).some((filePath) => fs.existsSync(filePath));
}

function nextAvailablePrefix(seed, dirs) {
  for (let index = 0; index < 1000; index += 1) {
    const candidate = `${seed}_${pad(index, 3)}`;
    if (!anyCaptureFileExists(candidate, dirs) && !anyCaptureFileExists(candidate, ROOT_CAPTURE_DIRS)) {
      return candidate;
    }
  }
  throw new Error(`Could not allocate an output name for prefix seed: ${seed}`);
}

function moveFile(sourcePath, targetPath, label) {
  ensureFile(sourcePath, label);
  if (fs.existsSync(targetPath)) {
    throw new Error(`${label} target already exists: ${targetPath}`);
  }
  ensureParentDirectory(targetPath);
  fs.renameSync(sourcePath, targetPath);
}

function captureToMutationDirs(args, dirs) {
  const capturePrefix = args.prefix
    ? sanitizePrefix(args.prefix)
    : nextAvailablePrefix(timestampPrefix(new Date()), dirs);

  if (
    args.prefix &&
    (anyCaptureFileExists(capturePrefix, dirs) || anyCaptureFileExists(capturePrefix, ROOT_CAPTURE_DIRS))
  ) {
    throw new Error(`Output files already exist for prefix "${capturePrefix}". Choose another --prefix value.`);
  }

  const captureArgs = ['--prefix', capturePrefix];
  if (args.device) {
    captureArgs.push('--device', args.device);
  }

  runNodeTool('capture-hdc-ui.js', captureArgs);

  const rootFiles = captureFilesForPrefix(capturePrefix, ROOT_CAPTURE_DIRS);
  const mutationFiles = captureFilesForPrefix(capturePrefix, dirs);
  moveFile(rootFiles.tree, mutationFiles.tree, 'Captured UI tree JSON');
  moveFile(rootFiles.image, mutationFiles.image, 'Captured UI screenshot');
  moveFile(rootFiles.focusByHdc, mutationFiles.focusByHdc, 'Captured focus-by-HDC JSON');
  moveFile(rootFiles.accessibilityInfo, mutationFiles.accessibilityInfo, 'Captured accessibility-info JSON');

  return {
    prefix: capturePrefix,
    treePath: mutationFiles.tree,
    imagePath: mutationFiles.image,
    focusByHdcPath: mutationFiles.focusByHdc,
    accessibilityInfoPath: mutationFiles.accessibilityInfo
  };
}

function processedOutputPath(treePath, dirs) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(dirs.processed, `${baseName}.processed.json`);
}

function focusedOutputPath(treePath, dirs) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(dirs.focused, `${baseName}.processed.focus.json`);
}

function ruleDetectionOutputPath(detectionTreePath, dirs) {
  const baseName = path.basename(detectionTreePath, path.extname(detectionTreePath));
  return path.join(dirs.rules, `${baseName}.rules.json`);
}

function focusBoxOutputPath(imagePath, dirs) {
  const extension = path.extname(imagePath);
  const baseName = path.basename(imagePath, extension);
  return path.join(dirs.focusBox, `${baseName}.focus-box${extension}`);
}

function issuesBoxOutputPath(imagePath, dirs) {
  const extension = path.extname(imagePath);
  const baseName = path.basename(imagePath, extension);
  return path.join(dirs.issuesBox, `${baseName}.issues-box${extension}`);
}

function suspicionDataOutputPath(detectionTreePath, dirs) {
  const baseName = path.basename(detectionTreePath, path.extname(detectionTreePath));
  return path.join(dirs.suspicionData, `${baseName}-suspicion-data`);
}

function suspicionBoxOutputPath(issuesImagePath, dirs) {
  const extension = path.extname(issuesImagePath);
  let baseName = path.basename(issuesImagePath, extension);
  if (baseName.endsWith('.issues-box')) {
    baseName = baseName.slice(0, -'.issues-box'.length);
  }
  return path.join(dirs.suspicionBox, `${baseName}.suspicion-box${extension}`);
}

function finalDetectionReportOutputDir(rulesJsonPath, dirs) {
  let baseName = path.basename(rulesJsonPath, path.extname(rulesJsonPath));
  if (baseName.endsWith('.rules')) {
    baseName = baseName.slice(0, -'.rules'.length);
  }
  return path.join(dirs.finalReport, `${baseName}.final-detection-report`);
}

function treeStem(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  if (baseName.endsWith('.processed.focus')) {
    return baseName.slice(0, -'.processed.focus'.length);
  }
  return baseName.endsWith('.processed')
    ? baseName.slice(0, -'.processed'.length)
    : baseName;
}

function mutationCompanionPath(treePath, dirPath) {
  return path.join(dirPath, `${treeStem(treePath)}.json`);
}

function maybeExistingFile(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : '';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.root) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const mutationRoot = path.resolve(args.mutationRoot || DEFAULT_MUTATION_ROOT);
  const dirs = outputDirs(mutationRoot);
  const etsRoot = path.resolve(args.root);
  ensureDirectory(etsRoot, 'ETS root');
  ensureOutputDirs(dirs);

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
  let focusByHdcPath = '';
  let accessibilityInfoPath = '';
  let processStepNumber;
  let totalSteps;

  if (hasTree) {
    treePath = path.resolve(args.tree);
    imagePath = path.resolve(args.image);
    ensureFile(treePath, 'UI tree JSON');
    ensureFile(imagePath, 'UI screenshot');
    focusByHdcPath = maybeExistingFile(mutationCompanionPath(treePath, dirs.focusByHdc));
    accessibilityInfoPath = maybeExistingFile(mutationCompanionPath(treePath, dirs.accessibilityInfo));
    processStepNumber = 1;
    totalSteps = shouldApplyFocus ? 8 : 7;
  } else {
    totalSteps = shouldApplyFocus ? 9 : 8;
    console.log(`[1/${totalSteps}] Capturing UI tree and screenshot via HDC...`);
    const captured = captureToMutationDirs(args, dirs);
    treePath = captured.treePath;
    imagePath = captured.imagePath;
    focusByHdcPath = captured.focusByHdcPath;
    accessibilityInfoPath = captured.accessibilityInfoPath;
    processStepNumber = 2;
  }

  const processedTreePath = processedOutputPath(treePath, dirs);
  const focusedTreePath = focusedOutputPath(treePath, dirs);
  const detectionTreePath = shouldApplyFocus ? focusedTreePath : processedTreePath;
  const rulesJsonPath = ruleDetectionOutputPath(detectionTreePath, dirs);
  const focusBoxImagePath = focusBoxOutputPath(imagePath, dirs);
  const finalImagePath = path.resolve(args.out || issuesBoxOutputPath(imagePath, dirs));
  const suspicionPackagePath = suspicionDataOutputPath(detectionTreePath, dirs);
  const mllmResultsJsonPath = path.join(suspicionPackagePath, MLLM_RESULTS_JSON_NAME);
  const mllmResultsJsonlPath = path.join(suspicionPackagePath, MLLM_RESULTS_JSONL_NAME);
  const mllmResultsCsvPath = path.join(suspicionPackagePath, MLLM_RESULTS_CSV_NAME);
  const suspicionBoxImagePath = suspicionBoxOutputPath(finalImagePath, dirs);
  const finalReportDirPath = finalDetectionReportOutputDir(rulesJsonPath, dirs);
  const finalReportJsonPath = path.join(finalReportDirPath, FINAL_REPORT_JSON_NAME);
  const finalReportJsonlPath = path.join(finalReportDirPath, FINAL_REPORT_JSONL_NAME);
  const finalReportCsvPath = path.join(finalReportDirPath, FINAL_REPORT_CSV_NAME);
  const finalReportHtmlPath = path.join(finalReportDirPath, FINAL_REPORT_HTML_NAME);

  [
    processedTreePath,
    focusedTreePath,
    rulesJsonPath,
    focusBoxImagePath,
    finalImagePath,
    suspicionPackagePath,
    suspicionBoxImagePath,
    finalReportDirPath
  ].forEach(ensureParentDirectory);

  console.log(`[${processStepNumber}/${totalSteps}] Processing UI tree...`);
  const processArgs = ['--tree', treePath, '--root', etsRoot, '--out', processedTreePath];
  if (accessibilityInfoPath) {
    processArgs.push('--accessibility-info', accessibilityInfoPath);
  }
  if (focusByHdcPath) {
    processArgs.push('--focus-hdc', focusByHdcPath);
  }
  runNodeTool('process-uitree.js', processArgs);
  ensureFile(processedTreePath, 'Processed UI tree JSON');

  let nextStepNumber = processStepNumber + 1;
  if (shouldApplyFocus) {
    console.log(`[${nextStepNumber}/${totalSteps}] Preparing focused tree...`);
    runNodeTool('apply-focus.js', ['--tree', processedTreePath, '--out', focusedTreePath]);
    ensureFile(focusedTreePath, 'Focused UI tree JSON');
    nextStepNumber += 1;
  }

  console.log(`[${nextStepNumber}/${totalSteps}] Detecting focus issues...`);
  const ruleArgs = ['--tree', detectionTreePath, '--out', rulesJsonPath];
  if (focusByHdcPath) {
    ruleArgs.push('--focus-hdc', focusByHdcPath);
  }
  runNodeTool('rule-detection.js', ruleArgs);
  ensureFile(rulesJsonPath, 'Rule-detection JSON');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Drawing focus boxes...`);
  const focusBoxArgs = ['--tree', detectionTreePath, '--image', imagePath, '--out', focusBoxImagePath];
  if (args.width) {
    focusBoxArgs.push('--width', args.width);
  }
  if (args.space) {
    focusBoxArgs.push('--space', args.space);
  }
  runPythonTool('draw-focus-boxes.py', focusBoxArgs);
  ensureFile(focusBoxImagePath, 'Focus-box image');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Drawing issue boxes...`);
  const issueBoxArgs = ['--rules', rulesJsonPath, '--image', focusBoxImagePath, '--out', finalImagePath];
  if (args.width) {
    issueBoxArgs.push('--width', args.width);
  }
  if (args.space) {
    issueBoxArgs.push('--space', args.space);
  }
  runPythonTool('draw-issues-boxes.py', issueBoxArgs);
  ensureFile(finalImagePath, 'Issues-box image');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Packing suspicion data...`);
  const packArgs = [
    '--rules', rulesJsonPath,
    '--tree', detectionTreePath,
    '--image', imagePath,
    '--root', etsRoot,
    '--out', suspicionPackagePath
  ];
  if (args.width) {
    packArgs.push('--width', args.width);
  }
  if (args.space) {
    packArgs.push('--space', args.space);
  }
  runPythonTool('pack-suspicion-data.py', packArgs);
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
  runPythonTool('mllm-review-runner.py', reviewArgs);
  ensureFile(mllmResultsJsonPath, 'MLLM review JSON');
  ensureFile(mllmResultsJsonlPath, 'MLLM review JSONL');
  ensureFile(mllmResultsCsvPath, 'MLLM review CSV');

  nextStepNumber += 1;
  console.log(`[${nextStepNumber}/${totalSteps}] Building final detection report...`);
  const finalReportArgs = [
    '--mllm', mllmResultsJsonPath,
    '--image', finalImagePath,
    '--rules', rulesJsonPath,
    '--image-out', suspicionBoxImagePath,
    '--report-out', finalReportDirPath
  ];
  if (args.width) {
    finalReportArgs.push('--width', args.width);
  }
  if (args.space) {
    finalReportArgs.push('--space', args.space);
  }
  runPythonTool('final-detection-report.py', finalReportArgs);
  ensureFile(suspicionBoxImagePath, 'Final suspicion-box image');
  ensureFile(finalReportJsonPath, 'Final detection report JSON');
  ensureFile(finalReportJsonlPath, 'Final detection report JSONL');
  ensureFile(finalReportCsvPath, 'Final detection report CSV');
  ensureFile(finalReportHtmlPath, 'Final detection report HTML');

  console.log('');
  console.log(`Mutation experiment root: ${mutationRoot}`);
  console.log(`UI tree: ${treePath}`);
  console.log(`Screenshot: ${imagePath}`);
  if (focusByHdcPath) {
    console.log(`Focus-by-HDC JSON: ${focusByHdcPath}`);
  }
  if (accessibilityInfoPath) {
    console.log(`Accessibility-info JSON: ${accessibilityInfoPath}`);
  }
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
  console.log(`Final detection report directory: ${finalReportDirPath}`);
  console.log(`Final detection report JSON: ${finalReportJsonPath}`);
  console.log(`Final detection report JSONL: ${finalReportJsonlPath}`);
  console.log(`Final detection report CSV: ${finalReportCsvPath}`);
  console.log(`Final detection report HTML: ${finalReportHtmlPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
