#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const SOURCE_PACKAGE_DIR = path.join(WORKSPACE_ROOT, 'suspicion-data');
const ISSUES_IMAGE_DIR = path.join(WORKSPACE_ROOT, 'issues-box-images');
const DEFAULT_NO_RULE_CARD_ROOT = path.join(WORKSPACE_ROOT, 'test', 'No-rule-card-prompt');
const ROOT_TOOLS_DIR = path.join(WORKSPACE_ROOT, 'tools');
const TEST_TOOLS_DIR = __dirname;
const SUSPICIONS_JSON_NAME = 'suspicions.json';
const MLLM_RESULTS_JSON_NAME = 'mllm-results.json';
const FINAL_REPORT_JSON_NAME = 'final-detection-report.json';

function printUsage() {
  console.log('Usage:');
  console.log('  node test/tools/run-no-rule-card-prompt-review.js --input <suspicion-data-dir> [review options]');
  console.log('  node test/tools/run-no-rule-card-prompt-review.js --all [review options]');
  console.log('');
  console.log('Options:');
  console.log('  --input <dir>              Run one ccc/suspicion-data package.');
  console.log('  --all                      Run every package under ccc/suspicion-data; completed no-rule-card reports are skipped.');
  console.log('  --source-dir <dir>         Source package root for --all. Defaults to ccc/suspicion-data.');
  console.log('  --no-rule-card-root <dir>  Output root. Defaults to ccc/test/No-rule-card-prompt.');
  console.log('  --prepare-only             Only create no-rule-card suspicion-data packages; do not call MLLM or final report.');
  console.log('  --continue-on-error        In --all mode, continue with the next package after a package fails.');
  console.log('  --review-api-key <key>     Forwarded to no-rule-card mllm-review-runner as --api-key.');
  console.log('  --review-model <name>      Forwarded to no-rule-card mllm-review-runner as --model.');
  console.log('  --review-api-url <url>     Forwarded to no-rule-card mllm-review-runner as --api-url.');
  console.log('  --review-limit <n>         Forwarded to no-rule-card mllm-review-runner as --limit.');
  console.log('  --review-thinking <mode>   Forwarded to no-rule-card mllm-review-runner as --thinking.');
  console.log('  --review-timeout <seconds> Forwarded to no-rule-card mllm-review-runner as --timeout.');
  console.log('  --review-retry <n>         Forwarded to no-rule-card mllm-review-runner as --retry.');
  console.log('  --review-temperature <n>   Forwarded to no-rule-card mllm-review-runner as --temperature.');
  console.log('  --review-max-tokens <n>    Forwarded to no-rule-card mllm-review-runner as --max-tokens.');
  console.log('  --width <n>                Forwarded to final-detection-report.');
  console.log('  --padding <n>              Forwarded to final-detection-report.');
  console.log('  --space <mode>             Forwarded to final-detection-report.');
  console.log('  --help                     Show this help message.');
}

function parseArgs(argv) {
  const args = {};
  const optionsWithValues = new Set([
    '--input',
    '--source-dir',
    '--no-rule-card-root',
    '--review-api-key',
    '--review-model',
    '--review-api-url',
    '--review-limit',
    '--review-thinking',
    '--review-timeout',
    '--review-retry',
    '--review-temperature',
    '--review-max-tokens',
    '--width',
    '--padding',
    '--space'
  ]);
  const flagOptions = new Set(['--all', '--prepare-only', '--continue-on-error', '--help', '-h']);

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

function copyDirectoryRecursive(sourceDir, targetDir) {
  ensureDirectory(sourceDir, 'Source images directory');
  fs.mkdirSync(targetDir, { recursive: true });

  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const sourcePath = path.join(sourceDir, entry.name);
    const targetPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(sourcePath, targetPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(sourcePath, targetPath);
    }
  }
}

function packageNameFromDir(packageDir) {
  return path.basename(path.resolve(packageDir));
}

function processedNameFromPackageName(packageName) {
  if (packageName.endsWith('-suspicion-data')) {
    return packageName.slice(0, -'-suspicion-data'.length);
  }
  return packageName;
}

function screenshotNameFromPackageName(packageName) {
  const processedName = processedNameFromPackageName(packageName);
  if (processedName.endsWith('.processed.focus')) {
    return processedName.slice(0, -'.processed.focus'.length);
  }
  if (processedName.endsWith('.processed')) {
    return processedName.slice(0, -'.processed'.length);
  }
  if (processedName.endsWith('.focus')) {
    return processedName.slice(0, -'.focus'.length);
  }
  return processedName;
}

function reportDirNameFromProcessedName(processedName) {
  return `${processedName}.final-detection-report`;
}

function reportDirNameFromRulesPath(rulesPath) {
  let stem = path.basename(rulesPath, path.extname(rulesPath));
  if (stem.endsWith('.rules')) {
    stem = stem.slice(0, -'.rules'.length);
  }
  return reportDirNameFromProcessedName(stem);
}

function noRuleCardPackageRoot(noRuleCardRoot) {
  return path.join(noRuleCardRoot, 'suspicion-data-no-rule-card');
}

function noRuleCardReportRoot(noRuleCardRoot) {
  return path.join(noRuleCardRoot, 'final-detection-report-no-rule-card');
}

function noRuleCardBoxRoot(noRuleCardRoot) {
  return path.join(noRuleCardRoot, 'suspicion-box-images-no-rule-card');
}

function noRuleCardPackageDir(noRuleCardRoot, packageName) {
  return path.join(noRuleCardPackageRoot(noRuleCardRoot), packageName);
}

function completedReportPath(noRuleCardRoot, packageName) {
  const reportDirName = reportDirNameFromProcessedName(processedNameFromPackageName(packageName));
  return path.join(noRuleCardReportRoot(noRuleCardRoot), reportDirName, FINAL_REPORT_JSON_NAME);
}

function payloadPathCandidates(rawPath, sourcePackageDir) {
  const value = normalizeString(rawPath);
  if (!value) {
    return [];
  }
  return [
    path.resolve(value),
    path.resolve(WORKSPACE_ROOT, value),
    path.resolve(sourcePackageDir, value)
  ];
}

function firstExistingFile(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function resolveRulesPath(packagePayload, sourcePackageDir, packageName) {
  const processedName = processedNameFromPackageName(packageName);
  const candidates = payloadPathCandidates(packagePayload.input && packagePayload.input.rules, sourcePackageDir);
  candidates.push(path.join(WORKSPACE_ROOT, 'rule-detection', `${processedName}.rules.json`));

  const rulesPath = firstExistingFile(candidates);
  if (!rulesPath) {
    throw new Error(`Could not find rule-detection JSON for package: ${packageName}`);
  }
  return rulesPath;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function findIssuesImageByBase(baseName, extension) {
  const extensions = unique([extension, '.png', '.jpg', '.jpeg']);
  for (const ext of extensions) {
    const candidate = path.join(ISSUES_IMAGE_DIR, `${baseName}.issues-box${ext}`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  if (!fs.existsSync(ISSUES_IMAGE_DIR)) {
    return null;
  }
  const prefix = `${baseName}.issues-box`;
  const found = fs.readdirSync(ISSUES_IMAGE_DIR)
    .find((name) => name.startsWith(prefix));
  return found ? path.join(ISSUES_IMAGE_DIR, found) : null;
}

function resolveIssuesImagePath(packagePayload, sourcePackageDir, packageName) {
  const candidates = payloadPathCandidates(packagePayload.input && packagePayload.input.issuesImage, sourcePackageDir);
  const direct = firstExistingFile(candidates);
  if (direct) {
    return direct;
  }

  const inputImage = firstExistingFile(payloadPathCandidates(packagePayload.input && packagePayload.input.image, sourcePackageDir));
  if (inputImage) {
    const baseName = path.basename(inputImage, path.extname(inputImage));
    const found = findIssuesImageByBase(baseName, path.extname(inputImage));
    if (found) {
      return found;
    }
  }

  const packageBaseName = screenshotNameFromPackageName(packageName);
  const found = findIssuesImageByBase(packageBaseName, inputImage ? path.extname(inputImage) : '.png');
  if (found) {
    return found;
  }

  throw new Error(`Could not find issues-box image for package: ${packageName}`);
}

function suspicionBoxOutputPath(noRuleCardRoot, issuesImagePath) {
  const extension = path.extname(issuesImagePath) || '.png';
  let baseName = path.basename(issuesImagePath, extension);
  if (baseName.endsWith('.issues-box')) {
    baseName = baseName.slice(0, -'.issues-box'.length);
  }
  return path.join(noRuleCardBoxRoot(noRuleCardRoot), `${baseName}.suspicion-box${extension}`);
}

function prepareNoRuleCardPackage(sourcePackageDir, targetPackageDir) {
  const sourceSuspicionPath = path.join(sourcePackageDir, SUSPICIONS_JSON_NAME);
  const sourceImagesDir = path.join(sourcePackageDir, 'images');
  const targetSuspicionPath = path.join(targetPackageDir, SUSPICIONS_JSON_NAME);
  const targetImagesDir = path.join(targetPackageDir, 'images');

  const packagePayload = readJsonFile(sourceSuspicionPath, 'Source suspicions.json');
  if (!Array.isArray(packagePayload.suspicions)) {
    throw new Error('suspicions.json field "suspicions" must be an array.');
  }

  fs.mkdirSync(targetPackageDir, { recursive: true });
  copyDirectoryRecursive(sourceImagesDir, targetImagesDir);
  writeJsonFile(targetSuspicionPath, packagePayload);

  return {
    packagePayload,
    suspicionCount: packagePayload.suspicions.length,
    targetSuspicionPath
  };
}

function runPythonScript(scriptPath, args) {
  const pythonCommand = process.env.PYTHON || 'python';
  const result = spawnSync(pythonCommand, [scriptPath, ...args], {
    cwd: WORKSPACE_ROOT,
    env: {
      ...process.env,
      PYTHONDONTWRITEBYTECODE: '1'
    },
    stdio: 'inherit'
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${path.basename(scriptPath)} failed with exit code ${result.status}.`);
  }
}

function addReviewOption(args, output, wrapperName, runnerName) {
  if (args[wrapperName] !== undefined) {
    output.push(runnerName, args[wrapperName]);
  }
}

function runMllmReview(targetPackageDir, args) {
  const runnerPath = path.join(TEST_TOOLS_DIR, 'mllm-review-runner-no-rule-card.py');
  const reviewArgs = ['--input', targetPackageDir, '--out-dir', targetPackageDir];
  addReviewOption(args, reviewArgs, 'reviewApiKey', '--api-key');
  addReviewOption(args, reviewArgs, 'reviewModel', '--model');
  addReviewOption(args, reviewArgs, 'reviewApiUrl', '--api-url');
  addReviewOption(args, reviewArgs, 'reviewLimit', '--limit');
  addReviewOption(args, reviewArgs, 'reviewThinking', '--thinking');
  addReviewOption(args, reviewArgs, 'reviewTimeout', '--timeout');
  addReviewOption(args, reviewArgs, 'reviewRetry', '--retry');
  addReviewOption(args, reviewArgs, 'reviewTemperature', '--temperature');
  addReviewOption(args, reviewArgs, 'reviewMaxTokens', '--max-tokens');
  runPythonScript(runnerPath, reviewArgs);
}

function addFinalOption(args, output, name, finalName) {
  if (args[name] !== undefined) {
    output.push(finalName, args[name]);
  }
}

function runFinalReport(targetPackageDir, rulesPath, issuesImagePath, noRuleCardRoot, args) {
  const mllmResultsPath = path.join(targetPackageDir, MLLM_RESULTS_JSON_NAME);
  ensureFile(mllmResultsPath, 'MLLM results JSON');

  const reportOutputDir = path.join(noRuleCardReportRoot(noRuleCardRoot), reportDirNameFromRulesPath(rulesPath));
  const imageOutputPath = suspicionBoxOutputPath(noRuleCardRoot, issuesImagePath);
  const finalArgs = [
    '--mllm', mllmResultsPath,
    '--image', issuesImagePath,
    '--rules', rulesPath,
    '--image-out', imageOutputPath,
    '--report-out', reportOutputDir
  ];
  addFinalOption(args, finalArgs, 'width', '--width');
  addFinalOption(args, finalArgs, 'padding', '--padding');
  addFinalOption(args, finalArgs, 'space', '--space');
  runPythonScript(path.join(ROOT_TOOLS_DIR, 'final-detection-report.py'), finalArgs);

  return {
    imageOutputPath,
    reportOutputDir,
    reportJsonPath: path.join(reportOutputDir, FINAL_REPORT_JSON_NAME)
  };
}

function getAllSourcePackages(sourceDir) {
  ensureDirectory(sourceDir, 'Source suspicion-data directory');
  return fs.readdirSync(sourceDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(sourceDir, entry.name))
    .filter((dirPath) => fs.existsSync(path.join(dirPath, SUSPICIONS_JSON_NAME)))
    .sort((left, right) => path.basename(left).localeCompare(path.basename(right)));
}

function processPackage(sourcePackageDir, args, context) {
  ensureDirectory(sourcePackageDir, 'Source suspicion-data package');
  ensureFile(path.join(sourcePackageDir, SUSPICIONS_JSON_NAME), 'Source suspicions.json');

  const packageName = packageNameFromDir(sourcePackageDir);
  const targetPackageDir = noRuleCardPackageDir(context.noRuleCardRoot, packageName);
  const donePath = completedReportPath(context.noRuleCardRoot, packageName);

  if (context.skipCompleted && fs.existsSync(donePath)) {
    return { status: 'skipped', packageName, donePath };
  }

  console.log('');
  console.log(`Package: ${packageName}`);
  console.log(`No-rule-card package: ${targetPackageDir}`);
  const prepared = prepareNoRuleCardPackage(sourcePackageDir, targetPackageDir);
  console.log(`Prepared no-rule-card suspicions: ${prepared.suspicionCount}`);

  if (args.prepareOnly) {
    return {
      status: 'prepared',
      packageName,
      targetPackageDir,
      suspicionCount: prepared.suspicionCount
    };
  }

  const rulesPath = resolveRulesPath(prepared.packagePayload, sourcePackageDir, packageName);
  const issuesImagePath = resolveIssuesImagePath(prepared.packagePayload, sourcePackageDir, packageName);

  console.log(`Rules JSON: ${rulesPath}`);
  console.log(`Issues image: ${issuesImagePath}`);
  runMllmReview(targetPackageDir, args);

  const finalOutputs = runFinalReport(
    targetPackageDir,
    rulesPath,
    issuesImagePath,
    context.noRuleCardRoot,
    args
  );

  return {
    status: 'completed',
    packageName,
    targetPackageDir,
    suspicionCount: prepared.suspicionCount,
    ...finalOutputs
  };
}

function printSummary(results) {
  const counts = results.reduce((mapped, result) => {
    mapped[result.status] = (mapped[result.status] || 0) + 1;
    return mapped;
  }, {});
  console.log('');
  console.log(`Packages scanned: ${results.length}`);
  console.log(`Completed: ${counts.completed || 0}`);
  console.log(`Prepared only: ${counts.prepared || 0}`);
  console.log(`Skipped: ${counts.skipped || 0}`);
  console.log(`Failed: ${counts.failed || 0}`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  if (args.input && args.all) {
    throw new Error('Use either --input or --all, not both.');
  }
  if (!args.input && !args.all) {
    printUsage();
    process.exit(1);
  }

  const noRuleCardRoot = path.resolve(args.noRuleCardRoot || DEFAULT_NO_RULE_CARD_ROOT);
  fs.mkdirSync(noRuleCardPackageRoot(noRuleCardRoot), { recursive: true });
  fs.mkdirSync(noRuleCardReportRoot(noRuleCardRoot), { recursive: true });
  fs.mkdirSync(noRuleCardBoxRoot(noRuleCardRoot), { recursive: true });

  const sourcePackages = args.all
    ? getAllSourcePackages(path.resolve(args.sourceDir || SOURCE_PACKAGE_DIR))
    : [path.resolve(args.input)];

  const context = {
    noRuleCardRoot,
    skipCompleted: Boolean(args.all)
  };
  const results = [];

  for (const sourcePackageDir of sourcePackages) {
    try {
      const result = processPackage(sourcePackageDir, args, context);
      results.push(result);
      if (result.status === 'skipped') {
        console.log(`Skipped ${result.packageName}: completed report already exists -> ${result.donePath}`);
      } else if (result.status === 'completed') {
        console.log(`Completed ${result.packageName}`);
        console.log(`Final report: ${result.reportJsonPath}`);
        console.log(`Suspicion-box image: ${result.imageOutputPath}`);
      } else if (result.status === 'prepared') {
        console.log(`Prepared ${result.packageName}`);
      }
    } catch (error) {
      const packageName = packageNameFromDir(sourcePackageDir);
      results.push({
        status: 'failed',
        packageName,
        error: error instanceof Error ? error.message : String(error)
      });
      console.error(`Failed ${packageName}: ${error instanceof Error ? error.message : String(error)}`);
      if (!args.all || !args.continueOnError) {
        printSummary(results);
        process.exit(1);
      }
    }
  }

  printSummary(results);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
