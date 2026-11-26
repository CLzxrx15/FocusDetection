#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_IMAGE_DIR = path.join(WORKSPACE_ROOT, 'images');
const DEFAULT_PROCESSED_TREE_DIR = path.join(WORKSPACE_ROOT, 'uitree-processed');
const DEFAULT_FOCUS_DIR = path.join(WORKSPACE_ROOT, 'focusByHdc');
const DEFAULT_OUTPUT_ROOT = path.join(WORKSPACE_ROOT, 'test', 'MLLM-only');
const RUNNER_PATH = path.join(__dirname, 'mllm-only-review-runner.py');
const INPUT_JSON_NAME = 'mllm-only-input.json';
const RESULT_JSON_NAME = 'mllm-only-results.json';
const INPUT_SCHEMA_VERSION = 3;

const ALWAYS_PRESERVE_ATTRIBUTE_FIELDS = new Set([
  'focus',
  'accessibilityText',
  'accessibilityDescription'
]);

const SIMPLIFIED_ATTRIBUTE_FIELDS = [
  'accessibilityId',
  'type',
  'hierarchy',
  'bounds',
  'origBounds',
  'focus',
  'clickable',
  'checkable',
  'checked',
  'enabled',
  'visible',
  'selected',
  'scrollable',
  'text',
  'originalText',
  'accessibilityText',
  'accessibilityDescription',
  'accessibilityGroup',
  'accessibilityLevel',
  'pagePath'
];

function printUsage() {
  console.log('Usage:');
  console.log('  node test/tools/run-mllm-only-review.js --input <image-path> [review options]');
  console.log('  node test/tools/run-mllm-only-review.js --all [review options]');
  console.log('');
  console.log('Options:');
  console.log('  --input <image>              Run one image from ccc/images.');
  console.log('  --all                        Run every image under ccc/images; completed packages are skipped.');
  console.log('  --image-dir <dir>            Source image directory for --all. Defaults to ccc/images.');
  console.log('  --processed-dir <dir>        Processed UI tree directory. Defaults to ccc/uitree-processed.');
  console.log('  --focus-dir <dir>            Focus-by-HDC directory. Defaults to ccc/focusByHdc.');
  console.log('  --mllm-only-root <dir>       Output root. Defaults to ccc/test/MLLM-only.');
  console.log('  --prepare-only               Only package inputs; do not call MLLM.');
  console.log('  --force                      Rebuild and rerun even when mllm-only-results.json exists.');
  console.log('  --continue-on-error          In --all mode, continue after a page fails.');
  console.log('  --review-api-key <key>       Forwarded to mllm-only-review-runner as --api-key.');
  console.log('  --review-model <name>        Forwarded to mllm-only-review-runner as --model.');
  console.log('  --review-api-url <url>       Forwarded to mllm-only-review-runner as --api-url.');
  console.log('  --review-thinking <mode>     Forwarded to mllm-only-review-runner as --thinking.');
  console.log('  --review-timeout <seconds>   Forwarded to mllm-only-review-runner as --timeout.');
  console.log('  --review-retry <n>           Forwarded to mllm-only-review-runner as --retry.');
  console.log('  --review-temperature <n>     Forwarded to mllm-only-review-runner as --temperature.');
  console.log('  --review-max-tokens <n>      Forwarded to mllm-only-review-runner as --max-tokens. Default: 3072.');
  console.log('  --help                       Show this help message.');
}

function parseArgs(argv) {
  const args = {};
  const optionsWithValues = new Set([
    '--input',
    '--image-dir',
    '--processed-dir',
    '--focus-dir',
    '--mllm-only-root',
    '--review-api-key',
    '--review-model',
    '--review-api-url',
    '--review-thinking',
    '--review-timeout',
    '--review-retry',
    '--review-temperature',
    '--review-max-tokens'
  ]);
  const flagOptions = new Set([
    '--all',
    '--prepare-only',
    '--force',
    '--continue-on-error',
    '--help',
    '-h'
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (optionsWithValues.has(token)) {
      if (index + 1 >= argv.length) {
        throw new Error(`Missing value for ${token}.`);
      }
      const key = token.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      args[key] = argv[index + 1];
      index += 1;
      continue;
    }
    if (flagOptions.has(token)) {
      if (token === '--help' || token === '-h') {
        args.help = true;
      } else {
        const key = token.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        args[key] = true;
      }
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function ensureFile(targetPath, label) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`${label} does not exist: ${targetPath}`);
  }
  if (!fs.statSync(targetPath).isFile()) {
    throw new Error(`${label} is not a file: ${targetPath}`);
  }
}

function ensureDirectory(targetPath, label) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`${label} does not exist: ${targetPath}`);
  }
  if (!fs.statSync(targetPath).isDirectory()) {
    throw new Error(`${label} is not a directory: ${targetPath}`);
  }
}

function readJsonFile(filePath, label) {
  ensureFile(filePath, label);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonFile(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function normalizeString(value) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function imageBaseName(imagePath) {
  return path.basename(imagePath, path.extname(imagePath));
}

function processedTreePathForImage(imagePath, processedDir) {
  return path.join(processedDir, `${imageBaseName(imagePath)}.processed.json`);
}

function focusPathForImage(imagePath, focusDir) {
  return path.join(focusDir, `${imageBaseName(imagePath)}.json`);
}

function outputDirForImage(imagePath, outputRoot) {
  return path.join(outputRoot, imageBaseName(imagePath));
}

function completedResultPath(imagePath, outputRoot) {
  return path.join(outputDirForImage(imagePath, outputRoot), RESULT_JSON_NAME);
}

function resultIsCompletedForCurrentInputSchema(resultPath) {
  if (!fs.existsSync(resultPath)) {
    return false;
  }
  try {
    const resultPayload = readJsonFile(resultPath, 'MLLM-only result JSON');
    const usesCurrentInputSchema = Number(resultPayload && resultPayload.input && resultPayload.input.inputSchemaVersion) === INPUT_SCHEMA_VERSION;
    const runnerStatus = resultPayload && resultPayload.runnerStatus ? String(resultPayload.runnerStatus) : '';
    return usesCurrentInputSchema && runnerStatus !== 'fallback_empty';
  } catch (error) {
    return false;
  }
}

function isMeaningfulValue(value) {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim() !== '';
  }
  if (Array.isArray(value)) {
    return value.some((item) => isMeaningfulValue(item));
  }
  return true;
}

function simplifyNode(node, nodeLookup) {
  if (!node || typeof node !== 'object') {
    return null;
  }
  const attributes = node.attributes && typeof node.attributes === 'object' ? node.attributes : {};
  const simplified = {};
  for (const field of SIMPLIFIED_ATTRIBUTE_FIELDS) {
    if (
      Object.prototype.hasOwnProperty.call(attributes, field) &&
      (ALWAYS_PRESERVE_ATTRIBUTE_FIELDS.has(field) || isMeaningfulValue(attributes[field]))
    ) {
      simplified[field] = attributes[field];
    }
  }
  if (!simplified.accessibilityId && attributes.id) {
    simplified.accessibilityId = attributes.id;
  }
  const accessibilityId = normalizeString(simplified.accessibilityId);
  if (accessibilityId) {
    nodeLookup.set(accessibilityId, {
      accessibilityId,
      type: normalizeString(simplified.type),
      hierarchy: normalizeString(simplified.hierarchy),
      bounds: normalizeString(simplified.bounds),
      origBounds: normalizeString(simplified.origBounds),
      focus: simplified.focus,
      clickable: simplified.clickable,
      text: normalizeString(simplified.text || simplified.accessibilityText || simplified.accessibilityDescription)
    });
  }

  const children = Array.isArray(node.children) ? node.children : [];
  const simplifiedChildren = children
    .map((child) => simplifyNode(child, nodeLookup))
    .filter(Boolean);
  if (simplifiedChildren.length > 0) {
    simplified.children = simplifiedChildren;
  }
  return simplified;
}

function pagePathFromTree(tree) {
  const stack = [tree];
  while (stack.length > 0) {
    const node = stack.pop();
    const attrs = node && typeof node === 'object' && node.attributes && typeof node.attributes === 'object'
      ? node.attributes
      : {};
    if (attrs.pagePath) {
      return normalizeString(attrs.pagePath);
    }
    const children = Array.isArray(node && node.children) ? node.children : [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return '';
}

function trimTrailingStopDuplicate(focusPayload, sequence, ordered) {
  const stopReason = normalizeString(focusPayload.stopReason);
  const repeatedAccessibilityId = normalizeString(focusPayload.repeatedAccessibilityId);
  if (stopReason !== 'repeated_accessibility_id' || !repeatedAccessibilityId) {
    return { sequence, ordered, removed: false };
  }

  let trimmedSequence = sequence;
  let trimmedOrdered = ordered;
  let removed = false;

  if (
    sequence.length > 1 &&
    sequence[sequence.length - 1] === repeatedAccessibilityId &&
    sequence.slice(0, -1).includes(repeatedAccessibilityId)
  ) {
    trimmedSequence = sequence.slice(0, -1);
    removed = true;
  }

  if (
    ordered.length > 1 &&
    normalizeString(ordered[ordered.length - 1].accessibilityId) === repeatedAccessibilityId &&
    ordered.slice(0, -1).some((entry) => normalizeString(entry.accessibilityId) === repeatedAccessibilityId)
  ) {
    trimmedOrdered = ordered.slice(0, -1);
    removed = true;
  }

  return { sequence: trimmedSequence, ordered: trimmedOrdered, removed };
}

function compactFocusSequence(focusPayload, nodeLookup) {
  const sequence = Array.isArray(focusPayload.accessibilityIdSequence)
    ? focusPayload.accessibilityIdSequence.map(normalizeString).filter(Boolean)
    : [];
  const ordered = Array.isArray(focusPayload.orderedAccessibilityIds)
    ? focusPayload.orderedAccessibilityIds.map((entry) => {
        const accessibilityId = normalizeString(entry && entry.accessibilityId);
        const node = nodeLookup.get(accessibilityId) || {};
        return {
          order: entry.order,
          eventName: normalizeString(entry.eventName),
          accessibilityId,
          type: node.type || '',
          hierarchy: node.hierarchy || '',
          bounds: node.bounds || '',
          text: node.text || ''
        };
      })
    : [];
  const trimmed = trimTrailingStopDuplicate(focusPayload, sequence, ordered);
  return {
    stopReason: normalizeString(focusPayload.stopReason),
    stopConditionMet: Boolean(focusPayload.stopConditionMet),
    startAccessibilityId: normalizeString(focusPayload.startAccessibilityId),
    outsideTreeAccessibilityId: normalizeString(focusPayload.outsideTreeAccessibilityId),
    terminalStopDuplicateRemoved: trimmed.removed,
    accessibilityIdSequence: trimmed.sequence,
    orderedAccessibilityIds: trimmed.ordered
  };
}

function preparePackage(imagePath, args) {
  const processedDir = path.resolve(args.processedDir || DEFAULT_PROCESSED_TREE_DIR);
  const focusDir = path.resolve(args.focusDir || DEFAULT_FOCUS_DIR);
  const outputRoot = path.resolve(args.mllmOnlyRoot || DEFAULT_OUTPUT_ROOT);
  const absoluteImagePath = path.resolve(imagePath);
  ensureFile(absoluteImagePath, 'UI screenshot');

  const processedTreePath = processedTreePathForImage(absoluteImagePath, processedDir);
  const focusPath = focusPathForImage(absoluteImagePath, focusDir);
  ensureFile(processedTreePath, 'Processed UI tree JSON');
  ensureFile(focusPath, 'Focus-by-HDC JSON');

  const packageDir = outputDirForImage(absoluteImagePath, outputRoot);
  fs.mkdirSync(packageDir, { recursive: true });

  const packagedImagePath = path.join(packageDir, path.basename(absoluteImagePath));
  const packagedTreePath = path.join(packageDir, path.basename(processedTreePath));
  const packagedFocusPath = path.join(packageDir, path.basename(focusPath));
  fs.copyFileSync(absoluteImagePath, packagedImagePath);
  fs.copyFileSync(processedTreePath, packagedTreePath);
  fs.copyFileSync(focusPath, packagedFocusPath);

  const treePayload = readJsonFile(processedTreePath, 'Processed UI tree JSON');
  const focusPayload = readJsonFile(focusPath, 'Focus-by-HDC JSON');
  const nodeLookup = new Map();
  const simplifiedTree = simplifyNode(treePayload, nodeLookup);
  const inputPayload = {
    inputSchemaVersion: INPUT_SCHEMA_VERSION,
    packageId: imageBaseName(absoluteImagePath),
    pageId: imageBaseName(absoluteImagePath),
    pagePath: pagePathFromTree(treePayload),
    generatedAt: new Date().toISOString(),
    imageFile: path.basename(packagedImagePath),
    input: {
      sourceImage: absoluteImagePath,
      sourceProcessedTree: processedTreePath,
      sourceFocusByHdc: focusPath,
      image: packagedImagePath,
      processedTree: packagedTreePath,
      focusByHdc: packagedFocusPath
    },
    focusSequence: compactFocusSequence(focusPayload, nodeLookup),
    simplifiedTree
  };

  const inputJsonPath = path.join(packageDir, INPUT_JSON_NAME);
  writeJsonFile(inputJsonPath, inputPayload);
  return {
    packageDir,
    inputJsonPath,
    resultJsonPath: path.join(packageDir, RESULT_JSON_NAME)
  };
}

function runPythonRunner(packageDir, args) {
  const pythonCommand = process.env.PYTHON || 'python';
  const runnerArgs = [
    RUNNER_PATH,
    '--input', packageDir
  ];
  if (args.reviewApiKey) {
    runnerArgs.push('--api-key', args.reviewApiKey);
  }
  if (args.reviewModel) {
    runnerArgs.push('--model', args.reviewModel);
  }
  if (args.reviewApiUrl) {
    runnerArgs.push('--api-url', args.reviewApiUrl);
  }
  if (args.reviewThinking) {
    runnerArgs.push('--thinking', args.reviewThinking);
  }
  if (args.reviewTimeout) {
    runnerArgs.push('--timeout', args.reviewTimeout);
  }
  if (args.reviewRetry) {
    runnerArgs.push('--retry', args.reviewRetry);
  }
  if (args.reviewTemperature) {
    runnerArgs.push('--temperature', args.reviewTemperature);
  }
  if (args.reviewMaxTokens) {
    runnerArgs.push('--max-tokens', args.reviewMaxTokens);
  }

  const result = spawnSync(pythonCommand, runnerArgs, {
    cwd: WORKSPACE_ROOT,
    stdio: 'inherit'
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`mllm-only-review-runner.py failed with exit code ${result.status}.`);
  }
}

function runOne(imagePath, args) {
  const outputRoot = path.resolve(args.mllmOnlyRoot || DEFAULT_OUTPUT_ROOT);
  const resultPath = completedResultPath(path.resolve(imagePath), outputRoot);
  if (!args.force && resultIsCompletedForCurrentInputSchema(resultPath)) {
    console.log(`Skip completed: ${imagePath}`);
    return { status: 'skipped', imagePath, resultPath };
  }
  if (!args.force && fs.existsSync(resultPath)) {
    console.log(`Existing result is incomplete or uses an older MLLM-only input schema; rebuilding: ${imagePath}`);
  }

  const prepared = preparePackage(imagePath, args);
  console.log(`Prepared MLLM-only package: ${prepared.packageDir}`);
  if (args.prepareOnly) {
    return { status: 'prepared', imagePath, resultPath: prepared.resultJsonPath };
  }

  runPythonRunner(prepared.packageDir, args);
  ensureFile(prepared.resultJsonPath, 'MLLM-only result JSON');
  const resultPayload = readJsonFile(prepared.resultJsonPath, 'MLLM-only result JSON');
  if (resultPayload.runnerStatus === 'fallback_empty') {
    throw new Error(`MLLM-only review did not receive a valid model response: ${resultPayload.runnerError || 'unknown runner error'}`);
  }
  return { status: 'completed', imagePath, resultPath: prepared.resultJsonPath };
}

function listImages(imageDir) {
  ensureDirectory(imageDir, 'Image directory');
  return fs.readdirSync(imageDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(png|jpg|jpeg)$/i.test(entry.name))
    .map((entry) => path.join(imageDir, entry.name))
    .sort((left, right) => left.localeCompare(right));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }
  if (Boolean(args.input) === Boolean(args.all)) {
    throw new Error('Provide exactly one of --input or --all.');
  }
  ensureFile(RUNNER_PATH, 'MLLM-only Python runner');

  if (args.input) {
    const result = runOne(path.resolve(args.input), args);
    console.log(`${result.status}: ${result.resultPath}`);
    return;
  }

  const imageDir = path.resolve(args.imageDir || DEFAULT_IMAGE_DIR);
  const images = listImages(imageDir);
  console.log(`Images: ${images.length}`);
  let completed = 0;
  let skipped = 0;
  let prepared = 0;
  const failures = [];

  for (const imagePath of images) {
    try {
      const result = runOne(imagePath, args);
      if (result.status === 'completed') {
        completed += 1;
      } else if (result.status === 'skipped') {
        skipped += 1;
      } else if (result.status === 'prepared') {
        prepared += 1;
      }
    } catch (error) {
      failures.push({ imagePath, error: error instanceof Error ? error.message : String(error) });
      console.error(`Failed: ${imagePath}`);
      console.error(failures[failures.length - 1].error);
      if (!args.continueOnError) {
        throw error;
      }
    }
  }

  console.log('');
  console.log(`Completed: ${completed}`);
  console.log(`Prepared only: ${prepared}`);
  console.log(`Skipped: ${skipped}`);
  console.log(`Failed: ${failures.length}`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
