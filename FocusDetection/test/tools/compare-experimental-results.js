#!/usr/bin/env node
/*
Usage:
  test\tools\compare-experimental-results.cmd
  node test\tools\compare-experimental-results.js [--strict]

This test-only tool compares Manual-detection annotations with five independent
runs for each experiment condition, then writes JSON, CSV, and an HTML
visualization to test/Experimental-results.
*/

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_MANUAL_DIR = path.join(WORKSPACE_ROOT, 'Manual-detection');
const DEFAULT_EXPERIMENTAL_DATA_ROOT = path.join(WORKSPACE_ROOT, 'test', 'Experimental-Data');
const DEFAULT_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'test', 'Experimental-results');
const FINAL_REPORT_JSON_NAME = 'final-detection-report.json';
const MLLM_ONLY_JSON_NAME = 'mllm-only-results.json';

const EXPERIMENT_GROUPS = [
  {
    id: 'complete-framework',
    label: '完整系统',
    directoryName: 'MLLM-by-BigModel',
    source: 'final-report'
  },
  {
    id: 'mllm-only',
    label: 'Only-MLLM',
    directoryName: 'MLLM-only',
    source: 'mllm-only'
  },
  {
    id: 'no-rule-card-prompt',
    label: 'No-rule-card-prompt',
    directoryName: 'No-rule-card-prompt',
    source: 'final-report'
  },
  {
    id: 'no-image-context',
    label: 'No-image-context',
    directoryName: 'No-image-context',
    source: 'final-report'
  },
  {
    id: 'no-source-context',
    label: 'No-source-context',
    directoryName: 'No-source-context',
    source: 'final-report'
  },
  {
    id: 'full-kimi-2-5',
    label: 'Full (Kimi2.5)',
    directoryName: 'MLLM-by-kimi2.5',
    source: 'final-report'
  },
  {
    id: 'full-qwen3-vl-235b',
    label: 'Full (Qwen3-VL-235B)',
    directoryName: 'MLLM-by-qwen3-vl-235b-a22b-instruct',
    source: 'final-report'
  }
];

const DEFECT_CATEGORIES = [
  { ruleId: 'R1', label: '无障碍屏蔽导致焦点缺失' },
  { ruleId: 'R2', label: '聚合截获导致焦点缺失' },
  { ruleId: 'R3', label: '禁用截获导致焦点缺失' },
  { ruleId: 'R4-A', label: '不应独立获焦的元素进入焦点序列' },
  { ruleId: 'R4-B', label: '焦点穿透' },
  { ruleId: 'R5-A', label: '错误聚合焦点' },
  { ruleId: 'R5-B', label: '文本聚合边界可疑' },
  { ruleId: 'R5-C', label: '装饰性文本误参与焦点' },
  { ruleId: 'R5-D', label: '语义属性诱导的额外焦点可疑' },
  { ruleId: 'R6-A', label: '父子嵌套交互可疑' },
  { ruleId: 'R7-A', label: '图文拆分交互可疑' },
  { ruleId: 'R7-B', label: '图文合并交互可疑' },
  { ruleId: 'R7-C', label: '内容性图像未暴露可疑' }
];

function printUsage() {
  console.log('Usage: node test/tools/compare-experimental-results.js [options]');
  console.log('');
  console.log('Options:');
  console.log('  --manual <dir>       Manual-detection directory. Defaults to ccc/Manual-detection.');
  console.log('  --experimental-data <dir> Experimental-Data root. Defaults to ccc/test/Experimental-Data.');
  console.log('  --out <dir>          Output directory. Defaults to ccc/test/Experimental-results.');
  console.log('  --strict             Count only true_error suspicions as positives; issues are always positives.');
  console.log('  --help               Show this help message.');
}

function parseArgs(argv) {
  const args = {};
  const valueOptions = new Set([
    '--manual',
    '--experimental-data',
    '--out'
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (valueOptions.has(token)) {
      if (index + 1 >= argv.length) {
        throw new Error(`Missing value for ${token}.`);
      }
      const key = token.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      args[key] = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--strict') {
      args.strict = true;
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

function normalizeString(value) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function readJsonFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} does not exist: ${filePath}`);
  }
  if (!fs.statSync(filePath).isFile()) {
    throw new Error(`${label} is not a file: ${filePath}`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonFile(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function writeCsvFile(filePath, rows, fields) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const lines = [fields.join(',')];
  for (const row of rows) {
    lines.push(fields.map((field) => csvEscape(row[field])).join(','));
  }
  fs.writeFileSync(filePath, `\uFEFF${lines.join('\n')}\n`, 'utf8');
}

function baseNameFromReportDirName(directoryName) {
  let name = directoryName;
  if (name.endsWith('.processed.final-detection-report')) {
    return name.slice(0, -'.processed.final-detection-report'.length);
  }
  if (name.endsWith('.final-detection-report')) {
    name = name.slice(0, -'.final-detection-report'.length);
  }
  if (name.endsWith('.processed')) {
    name = name.slice(0, -'.processed'.length);
  }
  return name;
}

function collectJsonFiles(rootDir, fileName) {
  return collectFiles(rootDir, (entry) => entry.isFile() && entry.name === fileName);
}

function collectFiles(rootDir, predicate) {
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    return [];
  }
  const results = [];
  function visit(dirPath) {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const entryPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        visit(entryPath);
      } else if (predicate(entry, entryPath)) {
        results.push(entryPath);
      }
    }
  }
  visit(rootDir);
  return results.sort((left, right) => left.localeCompare(right));
}

function baseNameFromRulesFileName(fileName) {
  let name = fileName;
  if (name.endsWith('.rules.json')) {
    name = name.slice(0, -'.rules.json'.length);
  } else if (name.endsWith('.json')) {
    name = name.slice(0, -'.json'.length);
  }
  if (name.endsWith('.processed.focus')) {
    name = name.slice(0, -'.processed.focus'.length);
  } else if (name.endsWith('.processed')) {
    name = name.slice(0, -'.processed'.length);
  } else if (name.endsWith('.focus')) {
    name = name.slice(0, -'.focus'.length);
  }
  return name;
}

function canonicalRecordKey(record) {
  const ruleId = normalizeString(record.ruleId);
  const hierarchy = normalizeString(record.hierarchy || record.targetHierarchy);
  const accessibilityId = normalizeString(record.accessibilityId);
  const targetType = normalizeString(record.type || record.targetType);
  const fallbackId = normalizeString(record.findingId || record.issueId || record.suspicionKey);

  if (ruleId && hierarchy && accessibilityId) {
    return `${ruleId}|${hierarchy}|${accessibilityId}`;
  }
  if (ruleId && hierarchy) {
    return `${ruleId}|${hierarchy}|`;
  }
  if (ruleId && accessibilityId) {
    return `${ruleId}|${accessibilityId}|${targetType}`;
  }
  return `${ruleId}|${fallbackId}|${targetType}`;
}

function mllmOnlyRecordKey(record) {
  const ruleId = normalizeString(record.ruleId);
  const accessibilityId = normalizeString(record.accessibilityId);
  const fallbackId = normalizeString(record.findingId || record.issueId || record.suspicionKey);
  if (ruleId && accessibilityId) {
    return `${ruleId}|${accessibilityId}`;
  }
  return `${ruleId}|${fallbackId}`;
}

function matchKeyForExperiment(record, experiment) {
  if (experiment.source === 'mllm-only') {
    return mllmOnlyRecordKey(record);
  }
  return record.matchKey;
}

function makeManualRecord(baseName, pagePath, annotation, index) {
  const record = {
    baseName,
    pagePath,
    source: 'manual',
    section: 'manual',
    index,
    findingId: normalizeString(annotation.issueId),
    issueId: normalizeString(annotation.issueId),
    ruleId: normalizeString(annotation.ruleId),
    problemType: normalizeString(annotation.problemType),
    severity: normalizeString(annotation.severity),
    type: normalizeString(annotation.targetType),
    hierarchy: normalizeString(annotation.targetHierarchy),
    accessibilityId: normalizeString(annotation.accessibilityId),
    rationale: normalizeString(annotation.rationale),
    decision: '',
    errorType: '',
    key: normalizeString(annotation.key)
  };
  record.matchKey = canonicalRecordKey(record);
  return record;
}

function loadManualDataset(manualDir) {
  const pages = new Map();
  if (!fs.existsSync(manualDir) || !fs.statSync(manualDir).isDirectory()) {
    throw new Error(`Manual-detection directory does not exist: ${manualDir}`);
  }

  const files = fs.readdirSync(manualDir)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort((left, right) => left.localeCompare(right));

  for (const fileName of files) {
    const baseName = path.basename(fileName, '.json');
    const filePath = path.join(manualDir, fileName);
    const payload = readJsonFile(filePath, 'Manual detection JSON');
    const annotations = Array.isArray(payload.annotations) ? payload.annotations : [];
    const records = annotations
      .filter((annotation) => annotation && typeof annotation === 'object')
      .map((annotation, index) => makeManualRecord(baseName, normalizeString(payload.pagePath), annotation, index + 1));
    pages.set(baseName, {
      baseName,
      pagePath: normalizeString(payload.pagePath),
      filePath,
      records,
      duplicateCount: countDuplicates(records.map((record) => record.matchKey))
    });
  }
  return pages;
}

function makePredictionRecord(baseName, section, entry, index) {
  const explicitDecision = normalizeString(entry.decision);
  const record = {
    baseName,
    pagePath: '',
    source: 'prediction',
    section,
    index,
    findingId: normalizeString(entry.findingId || entry.suspicionKey),
    issueId: '',
    ruleId: normalizeString(entry.ruleId),
    problemType: normalizeString(entry.problemType),
    severity: normalizeString(entry.severity),
    type: normalizeString(entry.type),
    hierarchy: normalizeString(entry.hierarchy),
    accessibilityId: normalizeString(entry.accessibilityId || entry.nodeId),
    rationale: normalizeString(entry.comment || entry.ruleComment || entry.repairSuggestion),
    decision: explicitDecision || (section === 'issue' ? 'rule_issue' : 'unreviewed_suspicion'),
    errorType: normalizeString(entry.errorType),
    key: normalizeString(entry.key),
    confidence: entry.confidence === undefined || entry.confidence === null ? '' : String(entry.confidence),
    runnerStatus: normalizeString(entry.runnerStatus)
  };
  record.matchKey = canonicalRecordKey(record);
  return record;
}

function loadExperimentReports(rootDir, options) {
  const reports = new Map();
  const files = collectJsonFiles(rootDir, FINAL_REPORT_JSON_NAME);

  for (const filePath of files) {
    const reportDirName = path.basename(path.dirname(filePath));
    const baseName = baseNameFromReportDirName(reportDirName);
    const payload = readJsonFile(filePath, 'Final detection report JSON');

    const issueRecords = Array.isArray(payload.issues)
      ? payload.issues
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry, index) => makePredictionRecord(baseName, 'issue', entry, index + 1))
      : [];

    let suspicionEntries = Array.isArray(payload.suspicions)
      ? payload.suspicions.filter((entry) => entry && typeof entry === 'object')
      : [];
    if (options.strict) {
      suspicionEntries = suspicionEntries.filter((entry) => normalizeString(entry.decision) === 'true_error');
    }
    const suspicionRecords = suspicionEntries.map((entry, index) => makePredictionRecord(baseName, 'suspicion', entry, index + 1));
    const records = issueRecords.concat(suspicionRecords);

    reports.set(baseName, {
      baseName,
      filePath,
      reportDir: path.dirname(filePath),
      payload,
      records,
      issueCount: issueRecords.length,
      suspicionCount: suspicionRecords.length,
      duplicateCount: countDuplicates(records.map((record) => record.matchKey))
    });
  }

  return reports;
}

function loadRuleDetectionReports(rootDir, options) {
  const reports = new Map();
  const files = collectFiles(rootDir, (entry) => entry.isFile() && entry.name.endsWith('.rules.json'));

  for (const filePath of files) {
    const baseName = baseNameFromRulesFileName(path.basename(filePath));
    const payload = readJsonFile(filePath, 'Rule-detection JSON');

    const issueRecords = Array.isArray(payload.issues)
      ? payload.issues
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry, index) => makePredictionRecord(baseName, 'issue', entry, index + 1))
      : [];

    const suspicionRecords = options.includeSuspicions && Array.isArray(payload.suspicions)
      ? payload.suspicions
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry, index) => makePredictionRecord(baseName, 'suspicion', entry, index + 1))
      : [];

    const records = issueRecords.concat(suspicionRecords);
    reports.set(baseName, {
      baseName,
      filePath,
      reportDir: path.dirname(filePath),
      payload,
      records,
      issueCount: issueRecords.length,
      suspicionCount: suspicionRecords.length,
      ruleSuspicionCount: Array.isArray(payload.suspicions) ? payload.suspicions.length : 0,
      duplicateCount: countDuplicates(records.map((record) => record.matchKey))
    });
  }

  return reports;
}

function makeMllmOnlyPredictionRecord(baseName, finding, index, payload) {
  const evidence = Array.isArray(finding.evidence)
    ? finding.evidence.map(normalizeString).filter(Boolean).join(' | ')
    : '';
  const record = {
    baseName,
    pagePath: '',
    source: 'prediction',
    section: 'finding',
    index,
    findingId: normalizeString(finding.findingId),
    issueId: '',
    ruleId: normalizeString(finding.mappedRuleId || finding.ruleId),
    problemType: normalizeString(finding.problemType),
    severity: normalizeString(finding.severity),
    type: normalizeString(finding.targetType || finding.type),
    hierarchy: normalizeString(finding.targetHierarchy || finding.hierarchy),
    accessibilityId: normalizeString(finding.targetAccessibilityId || finding.accessibilityId),
    rationale: normalizeString(finding.repairSuggestion || finding.expectedFocus || evidence),
    decision: normalizeString(finding.decision) || 'mllm_finding',
    errorType: normalizeString(finding.repairAction),
    key: normalizeString(finding.patternId),
    confidence: finding.confidence === undefined || finding.confidence === null ? '' : String(finding.confidence),
    runnerStatus: normalizeString(payload.runnerStatus)
  };
  record.matchKey = canonicalRecordKey(record);
  return record;
}

function loadMllmOnlyReports(rootDir, options) {
  const reports = new Map();
  const files = collectJsonFiles(rootDir, MLLM_ONLY_JSON_NAME);

  for (const filePath of files) {
    const payload = readJsonFile(filePath, 'MLLM-only result JSON');
    const baseName = normalizeString(payload.pageId) || path.basename(path.dirname(filePath));
    let findingEntries = Array.isArray(payload.findings)
      ? payload.findings.filter((entry) => entry && typeof entry === 'object')
      : [];
    if (options.strict) {
      findingEntries = findingEntries.filter((entry) => normalizeString(entry.decision) === 'true_error');
    }
    const records = findingEntries.map((entry, index) => makeMllmOnlyPredictionRecord(baseName, entry, index + 1, payload));

    reports.set(baseName, {
      baseName,
      filePath,
      reportDir: path.dirname(filePath),
      payload,
      records,
      issueCount: 0,
      suspicionCount: 0,
      findingCount: records.length,
      droppedFindingCount: Number(payload.droppedFindingCount || 0),
      runnerStatus: normalizeString(payload.runnerStatus),
      duplicateCount: countDuplicates(records.map((record) => record.matchKey))
    });
  }

  return reports;
}

function loadReportsForExperiment(experiment, args) {
  if (experiment.source === 'rule-detection') {
    return loadRuleDetectionReports(experiment.rootDir, {
      includeSuspicions: Boolean(experiment.includeSuspicions)
    });
  }
  if (experiment.source === 'mllm-only') {
    return loadMllmOnlyReports(experiment.rootDir, { strict: Boolean(args.strict) });
  }
  return loadExperimentReports(experiment.rootDir, { strict: Boolean(args.strict) });
}

function slugifyId(value) {
  const slug = normalizeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'unknown';
}

function discoverAliyuncsModelExperiments(rootDir) {
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    return [];
  }

  return fs.readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => {
      const modelRoot = path.join(rootDir, entry.name);
      const reportDir = path.join(modelRoot, 'final-detection-report');
      if (!fs.existsSync(reportDir) || !fs.statSync(reportDir).isDirectory()) {
        return null;
      }
      return {
        id: `aliyuncs-model-${slugifyId(entry.name)}`,
        label: `aliyuncs: ${entry.name}`,
        source: 'final-report',
        rootDir: reportDir,
        modelName: entry.name,
        modelRoot
      };
    })
    .filter(Boolean);
}

function discoverExperimentRuns(experimentalDataRoot, group) {
  const groupRoot = path.join(experimentalDataRoot, group.directoryName);
  if (!fs.existsSync(groupRoot) || !fs.statSync(groupRoot).isDirectory()) {
    throw new Error(`Experiment group directory does not exist: ${groupRoot}`);
  }

  const runDirectories = fs.readdirSync(groupRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name));

  if (runDirectories.length !== 5) {
    throw new Error(`Expected exactly 5 runs for ${group.label}, but found ${runDirectories.length}: ${groupRoot}`);
  }

  return runDirectories.map((entry, index) => ({
    ...group,
    id: `${group.id}-run-${index + 1}`,
    label: `${group.label} / ${entry.name}`,
    groupId: group.id,
    groupLabel: group.label,
    runId: `run-${index + 1}`,
    runName: entry.name,
    rootDir: path.join(groupRoot, entry.name)
  }));
}

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleStandardDeviation(values) {
  if (values.length < 2) {
    return 0;
  }
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + ((value - average) ** 2), 0) / (values.length - 1));
}

function summarizeMetric(values) {
  return {
    values: values.map(roundMetric),
    mean: roundMetric(mean(values)),
    standardDeviation: roundMetric(sampleStandardDeviation(values))
  };
}

function summarizeExperimentGroup(group, runResults) {
  const metrics = {
    precision: summarizeMetric(runResults.map((result) => result.aggregate.precision)),
    recall: summarizeMetric(runResults.map((result) => result.aggregate.recall)),
    f1: summarizeMetric(runResults.map((result) => result.aggregate.f1))
  };
  return {
    id: group.id,
    label: group.label,
    source: group.source,
    runCount: runResults.length,
    metrics,
    runs: runResults.map((result) => ({
      id: result.experiment.runId,
      name: result.experiment.runName,
      rootDir: result.rootDir,
      reportCount: result.reportCount,
      aggregate: result.aggregate,
      missingReports: result.missingReports,
      reportsWithoutManual: result.reportsWithoutManual
    }))
  };
}

function summarizeDefectCategoryMetrics(runResults) {
  return DEFECT_CATEGORIES.map((category, index) => {
    const runMetrics = runResults.map((result) => {
      const counts = { tp: 0, fp: 0, fn: 0 };
      for (const row of result.detailRows) {
        if (row.ruleId === category.ruleId && Object.prototype.hasOwnProperty.call(counts, row.outcome.toLowerCase())) {
          counts[row.outcome.toLowerCase()] += 1;
        }
      }
      return metricValues(counts.tp, counts.fp, counts.fn);
    });
    return {
      ...category,
      order: index,
      metrics: {
        precision: summarizeMetric(runMetrics.map((metrics) => metrics.precision)),
        recall: summarizeMetric(runMetrics.map((metrics) => metrics.recall)),
        f1: summarizeMetric(runMetrics.map((metrics) => metrics.f1))
      }
    };
  }).sort((left, right) => (
    right.metrics.f1.mean - left.metrics.f1.mean || left.order - right.order
  ));
}

function countDuplicates(keys) {
  const seen = new Set();
  let duplicates = 0;
  for (const key of keys) {
    if (seen.has(key)) {
      duplicates += 1;
    } else {
      seen.add(key);
    }
  }
  return duplicates;
}

function uniqueByMatchKey(records, keyForRecord = (record) => record.matchKey) {
  const mapped = new Map();
  for (const record of records) {
    const matchKey = keyForRecord(record);
    if (!mapped.has(matchKey)) {
      mapped.set(matchKey, {
        ...record,
        matchKey
      });
    }
  }
  return mapped;
}

function metricValues(tp, fp, fn) {
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

function addCount(map, key, amount = 1) {
  const normalizedKey = normalizeString(key) || '(empty)';
  map[normalizedKey] = (map[normalizedKey] || 0) + amount;
}

function distribution(records, field) {
  const mapped = {};
  for (const record of records) {
    addCount(mapped, record[field]);
  }
  return sortObjectByCount(mapped);
}

function sortObjectByCount(input) {
  return Object.fromEntries(
    Object.entries(input).sort((left, right) => {
      if (right[1] !== left[1]) {
        return right[1] - left[1];
      }
      return left[0].localeCompare(right[0]);
    })
  );
}

function mergeDistributions(target, source) {
  for (const [key, value] of Object.entries(source)) {
    target[key] = (target[key] || 0) + value;
  }
}

function compareExperiment(experiment, reports, manualPages) {
  const pageNames = [...manualPages.keys()].sort((left, right) => left.localeCompare(right));
  const reportNames = [...reports.keys()].sort((left, right) => left.localeCompare(right));
  const reportNameSet = new Set(reportNames);

  const pageRows = [];
  const detailRows = [];
  const aggregate = {
    tp: 0,
    fp: 0,
    fn: 0,
    manualCount: 0,
    predictedCount: 0,
    comparedPageCount: 0,
    missingReportCount: 0,
    reportsWithoutManualCount: 0,
    duplicatePredictionCount: 0,
    duplicateManualCount: 0
  };

  const distributions = {
    manualByRuleId: {},
    manualByProblemType: {},
    predictionByRuleId: {},
    predictionByProblemType: {},
    predictionBySeverity: {},
    predictionBySection: {},
    predictionByDecision: {},
    truePositiveByRuleId: {},
    falsePositiveByRuleId: {},
    falseNegativeByRuleId: {}
  };

  for (const baseName of pageNames) {
    const manualPage = manualPages.get(baseName);
    const report = reports.get(baseName);
    const keyForRecord = (record) => matchKeyForExperiment(record, experiment);
    const manualMap = uniqueByMatchKey(manualPage.records, keyForRecord);
    const predictionMap = report ? uniqueByMatchKey(report.records, keyForRecord) : new Map();

    const tpKeys = [];
    const fpKeys = [];
    const fnKeys = [];

    for (const key of predictionMap.keys()) {
      if (manualMap.has(key)) {
        tpKeys.push(key);
      } else {
        fpKeys.push(key);
      }
    }
    for (const key of manualMap.keys()) {
      if (!predictionMap.has(key)) {
        fnKeys.push(key);
      }
    }

    const tp = tpKeys.length;
    const fp = fpKeys.length;
    const fn = fnKeys.length;
    const metrics = metricValues(tp, fp, fn);
    const manualCount = manualMap.size;
    const predictedCount = predictionMap.size;

    aggregate.tp += tp;
    aggregate.fp += fp;
    aggregate.fn += fn;
    aggregate.manualCount += manualCount;
    aggregate.predictedCount += predictedCount;
    aggregate.duplicateManualCount += countDuplicates(manualPage.records.map(keyForRecord));
    if (report) {
      aggregate.comparedPageCount += 1;
      aggregate.duplicatePredictionCount += countDuplicates(report.records.map(keyForRecord));
    } else {
      aggregate.missingReportCount += 1;
    }

    mergeDistributions(distributions.manualByRuleId, distribution([...manualMap.values()], 'ruleId'));
    mergeDistributions(distributions.manualByProblemType, distribution([...manualMap.values()], 'problemType'));
    mergeDistributions(distributions.predictionByRuleId, distribution([...predictionMap.values()], 'ruleId'));
    mergeDistributions(distributions.predictionByProblemType, distribution([...predictionMap.values()], 'problemType'));
    mergeDistributions(distributions.predictionBySeverity, distribution([...predictionMap.values()], 'severity'));
    mergeDistributions(distributions.predictionBySection, distribution([...predictionMap.values()], 'section'));
    mergeDistributions(distributions.predictionByDecision, distribution([...predictionMap.values()], 'decision'));

    for (const key of tpKeys) {
      addCount(distributions.truePositiveByRuleId, predictionMap.get(key).ruleId);
      detailRows.push(makeDetailRow(experiment, 'TP', predictionMap.get(key), manualMap.get(key)));
    }
    for (const key of fpKeys) {
      addCount(distributions.falsePositiveByRuleId, predictionMap.get(key).ruleId);
      detailRows.push(makeDetailRow(experiment, 'FP', predictionMap.get(key), null));
    }
    for (const key of fnKeys) {
      addCount(distributions.falseNegativeByRuleId, manualMap.get(key).ruleId);
      detailRows.push(makeDetailRow(experiment, 'FN', null, manualMap.get(key)));
    }

    pageRows.push({
      experimentId: experiment.id,
      experimentLabel: experiment.label,
      baseName,
      pagePath: manualPage.pagePath,
      hasReport: report ? 'yes' : 'no',
      manualCount,
      predictedCount,
      tp,
      fp,
      fn,
      precision: roundMetric(metrics.precision),
      recall: roundMetric(metrics.recall),
      f1: roundMetric(metrics.f1),
      reportPath: report ? report.filePath : ''
    });
  }

  const reportsWithoutManual = reportNames.filter((baseName) => !manualPages.has(baseName));
  aggregate.reportsWithoutManualCount = reportsWithoutManual.length;

  const micro = metricValues(aggregate.tp, aggregate.fp, aggregate.fn);
  const macro = averagePageMetrics(pageRows);
  const sortedDistributions = Object.fromEntries(
    Object.entries(distributions).map(([key, value]) => [key, sortObjectByCount(value)])
  );

  return {
    experiment,
    rootDir: experiment.rootDir,
    reportCount: reportNames.length,
    reportsWithoutManual,
    missingReports: pageNames.filter((baseName) => !reportNameSet.has(baseName)),
    aggregate: {
      ...aggregate,
      precision: roundMetric(micro.precision),
      recall: roundMetric(micro.recall),
      f1: roundMetric(micro.f1),
      macroPrecision: roundMetric(macro.precision),
      macroRecall: roundMetric(macro.recall),
      macroF1: roundMetric(macro.f1)
    },
    distributions: sortedDistributions,
    pageRows,
    detailRows
  };
}

function averagePageMetrics(pageRows) {
  if (pageRows.length === 0) {
    return { precision: 0, recall: 0, f1: 0 };
  }
  const totals = pageRows.reduce((acc, row) => {
    acc.precision += Number(row.precision);
    acc.recall += Number(row.recall);
    acc.f1 += Number(row.f1);
    return acc;
  }, { precision: 0, recall: 0, f1: 0 });
  return {
    precision: totals.precision / pageRows.length,
    recall: totals.recall / pageRows.length,
    f1: totals.f1 / pageRows.length
  };
}

function makeDetailRow(experiment, outcome, prediction, manual) {
  const record = prediction || manual;
  return {
    experimentId: experiment.id,
    experimentLabel: experiment.label,
    outcome,
    baseName: record.baseName,
    matchKey: record.matchKey,
    ruleId: record.ruleId,
    problemType: record.problemType,
    severity: record.severity,
    section: prediction ? prediction.section : '',
    decision: prediction ? prediction.decision : '',
    targetType: record.type,
    accessibilityId: record.accessibilityId,
    hierarchy: record.hierarchy,
    findingId: record.findingId,
    key: record.key,
    rationale: record.rationale
  };
}

function roundMetric(value) {
  return Number.isFinite(value) ? Number(value.toFixed(4)) : 0;
}

function buildSummaryPayload(args, manualPages, experimentResults) {
  const allManualRecords = [...manualPages.values()].flatMap((page) => page.records);
  return {
    generatedAt: new Date().toISOString(),
    matching: {
      positiveDefinition: args.strict
        ? 'final-report experiments: issues plus suspicions whose decision is true_error; MLLM-only: findings whose decision is true_error; Rule-only-strict: rule-detection issues; Rule-only-loose: rule-detection issues plus suspicions'
        : 'final-report experiments: issues plus all suspicions kept in final-detection-report (true_error or uncertain); MLLM-only: all validated findings; Rule-only-strict: rule-detection issues; Rule-only-loose: rule-detection issues plus suspicions',
      key: 'final-report and rule-only experiments: ruleId + hierarchy + accessibilityId, with existing fallbacks; MLLM-only: mappedRuleId + targetAccessibilityId matched to manual ruleId + accessibilityId'
    },
    inputs: {
      manualDir: path.resolve(args.manual || DEFAULT_MANUAL_DIR),
      baselineDir: path.resolve(args.baseline || DEFAULT_BASELINE_DIR),
      ruleDetectionDir: path.resolve(args.ruleDetection || DEFAULT_RULE_DETECTION_DIR),
      noImageDir: path.resolve(args.noImage || DEFAULT_NO_IMAGE_DIR),
      noRuleCardDir: path.resolve(args.noRuleCard || DEFAULT_NO_RULE_CARD_DIR),
      noSourceDir: path.resolve(args.noSource || DEFAULT_NO_SOURCE_DIR),
      mllmOnlyDir: path.resolve(args.mllmOnly || DEFAULT_MLLM_ONLY_DIR),
      aliyuncsModelRoot: path.resolve(args.aliyuncsModelRoot || DEFAULT_ALIYUNCS_MODEL_ROOT),
      outputDir: path.resolve(args.out || DEFAULT_OUTPUT_DIR)
    },
    manualDataset: {
      pageCount: manualPages.size,
      annotationCount: allManualRecords.length,
      duplicateCount: [...manualPages.values()].reduce((sum, page) => sum + page.duplicateCount, 0),
      byRuleId: distribution(allManualRecords, 'ruleId'),
      byProblemType: distribution(allManualRecords, 'problemType'),
      bySeverity: distribution(allManualRecords, 'severity')
    },
    experiments: Object.fromEntries(
      experimentResults.map((result) => [
        result.experiment.id,
        {
          label: result.experiment.label,
          source: result.experiment.source,
          includeSuspicions: Boolean(result.experiment.includeSuspicions),
          modelName: result.experiment.modelName || '',
          rootDir: result.rootDir,
          reportCount: result.reportCount,
          aggregate: result.aggregate,
          distributions: result.distributions,
          missingReports: result.missingReports,
          reportsWithoutManual: result.reportsWithoutManual
        }
      ])
    )
  };
}

function escapeHtml(value) {
  return normalizeString(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function percent(value) {
  return `${Math.round(Number(value || 0) * 1000) / 10}%`;
}

function buildBarRows(distributionObject, maxRows = 10) {
  const entries = Object.entries(distributionObject || {}).slice(0, maxRows);
  const max = entries.reduce((current, [, value]) => Math.max(current, value), 0) || 1;
  return entries.map(([key, value]) => {
    const width = Math.max(2, Math.round((value / max) * 100));
    return `<div class="bar-row"><span class="bar-label" title="${escapeHtml(key)}">${escapeHtml(key)}</span><span class="bar"><i style="width:${width}%"></i></span><b>${value}</b></div>`;
  }).join('') || '<div class="empty">No data</div>';
}

function buildHtml(summary, experimentResults, pageRows, detailRows) {
  const metricCards = experimentResults.map((result) => {
    const agg = result.aggregate;
    return `<section class="metric-card">
      <h3>${escapeHtml(result.experiment.label)}</h3>
      <div class="score">${percent(agg.f1)}</div>
      <p>F1</p>
      <dl>
        <dt>Precision</dt><dd>${percent(agg.precision)}</dd>
        <dt>Recall</dt><dd>${percent(agg.recall)}</dd>
        <dt>TP / FP / FN</dt><dd>${agg.tp} / ${agg.fp} / ${agg.fn}</dd>
        <dt>Input files</dt><dd>${result.reportCount}</dd>
      </dl>
    </section>`;
  }).join('');

  const comparisonRows = experimentResults.map((result) => {
    const agg = result.aggregate;
    return `<tr>
      <td>${escapeHtml(result.experiment.label)}</td>
      <td>${agg.manualCount}</td>
      <td>${agg.predictedCount}</td>
      <td>${agg.tp}</td>
      <td>${agg.fp}</td>
      <td>${agg.fn}</td>
      <td>${percent(agg.precision)}</td>
      <td>${percent(agg.recall)}</td>
      <td>${percent(agg.f1)}</td>
      <td>${percent(agg.macroF1)}</td>
      <td>${agg.missingReportCount}</td>
    </tr>`;
  }).join('');

  const distributionSections = experimentResults.map((result) => `<section class="panel">
    <h3>${escapeHtml(result.experiment.label)} 分布</h3>
    <div class="dist-grid">
      <div><h4>Predicted by ruleId</h4>${buildBarRows(result.distributions.predictionByRuleId)}</div>
      <div><h4>Predicted by problemType</h4>${buildBarRows(result.distributions.predictionByProblemType)}</div>
      <div><h4>Predicted by severity</h4>${buildBarRows(result.distributions.predictionBySeverity)}</div>
      <div><h4>Predicted by decision</h4>${buildBarRows(result.distributions.predictionByDecision)}</div>
      <div><h4>Predicted by section</h4>${buildBarRows(result.distributions.predictionBySection)}</div>
      <div><h4>True positives by ruleId</h4>${buildBarRows(result.distributions.truePositiveByRuleId)}</div>
      <div><h4>False positives by ruleId</h4>${buildBarRows(result.distributions.falsePositiveByRuleId)}</div>
      <div><h4>False negatives by ruleId</h4>${buildBarRows(result.distributions.falseNegativeByRuleId)}</div>
    </div>
  </section>`).join('');

  const pageTableRows = pageRows.map((row) => `<tr>
    <td>${escapeHtml(row.experimentLabel)}</td>
    <td>${escapeHtml(row.baseName)}</td>
    <td>${row.manualCount}</td>
    <td>${row.predictedCount}</td>
    <td>${row.tp}</td>
    <td>${row.fp}</td>
    <td>${row.fn}</td>
    <td>${percent(row.precision)}</td>
    <td>${percent(row.recall)}</td>
    <td>${percent(row.f1)}</td>
  </tr>`).join('');

  const detailTableRows = detailRows
    .filter((row) => row.outcome !== 'TP')
    .slice(0, 300)
    .map((row) => `<tr>
      <td><span class="${row.outcome === 'FP' ? 'bad' : 'warn'}">${escapeHtml(row.outcome)}</span></td>
      <td>${escapeHtml(row.experimentLabel)}</td>
      <td>${escapeHtml(row.baseName)}</td>
      <td>${escapeHtml(row.ruleId)}</td>
      <td>${escapeHtml(row.accessibilityId)}</td>
      <td>${escapeHtml(row.targetType)}</td>
      <td>${escapeHtml(row.hierarchy)}</td>
      <td>${escapeHtml(row.problemType)}</td>
    </tr>`).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Experimental Results</title>
  <style>
    :root { color-scheme: light; --bg:#f6f7f9; --panel:#fff; --text:#18202b; --muted:#667085; --border:#d9dee7; --accent:#2563eb; --good:#0f8b4c; --bad:#c7362f; --warn:#b7791f; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--text); }
    header { padding: 24px 28px 16px; background: #fff; border-bottom: 1px solid var(--border); }
    h1 { margin: 0 0 8px; font-size: 24px; }
    h2 { margin: 28px 0 12px; font-size: 18px; }
    h3 { margin: 0 0 12px; font-size: 15px; }
    h4 { margin: 0 0 8px; font-size: 13px; color: var(--muted); }
    .sub { color: var(--muted); margin: 0; }
    main { padding: 18px 28px 32px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .metric-card, .panel { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 14px; }
    .score { font-size: 34px; font-weight: 700; color: var(--accent); line-height: 1; }
    .metric-card p { margin: 3px 0 12px; color: var(--muted); }
    dl { display: grid; grid-template-columns: 1fr auto; gap: 6px 10px; margin: 0; font-size: 13px; }
    dt { color: var(--muted); }
    dd { margin: 0; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
    th, td { padding: 8px 9px; border-bottom: 1px solid var(--border); text-align: left; font-size: 12px; vertical-align: top; }
    th { background: #eef2f7; color: #344054; font-weight: 700; position: sticky; top: 0; }
    .table-wrap { max-height: 520px; overflow: auto; border-radius: 8px; }
    .dist-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
    .bar-row { display: grid; grid-template-columns: minmax(96px, 1fr) 2fr 40px; align-items: center; gap: 8px; margin: 7px 0; font-size: 12px; }
    .bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bar { height: 9px; background: #e9edf5; border-radius: 999px; overflow: hidden; }
    .bar i { display: block; height: 100%; background: var(--accent); }
    .bad { color: var(--bad); font-weight: 700; }
    .warn { color: var(--warn); font-weight: 700; }
    .empty { color: var(--muted); font-size: 12px; }
    code { background: #eef2f7; border: 1px solid var(--border); border-radius: 4px; padding: 1px 4px; }
  </style>
</head>
<body>
  <header>
    <h1>Experimental Results</h1>
    <p class="sub">Generated at ${escapeHtml(summary.generatedAt)}. Matching key: <code>${escapeHtml(summary.matching.key)}</code></p>
  </header>
  <main>
    <section class="cards">${metricCards}</section>
    <h2>Overall Metrics</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Experiment</th><th>Manual</th><th>Predicted</th><th>TP</th><th>FP</th><th>FN</th><th>Precision</th><th>Recall</th><th>Micro F1</th><th>Macro F1</th><th>Missing Inputs</th></tr></thead>
        <tbody>${comparisonRows}</tbody>
      </table>
    </div>
    <h2>Manual Distribution</h2>
    <section class="panel">
      <div class="dist-grid">
        <div><h4>Manual by ruleId</h4>${buildBarRows(summary.manualDataset.byRuleId)}</div>
        <div><h4>Manual by problemType</h4>${buildBarRows(summary.manualDataset.byProblemType)}</div>
        <div><h4>Manual by severity</h4>${buildBarRows(summary.manualDataset.bySeverity)}</div>
      </div>
    </section>
    <h2>Experiment Distributions</h2>
    ${distributionSections}
    <h2>Page Metrics</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Experiment</th><th>Page</th><th>Manual</th><th>Predicted</th><th>TP</th><th>FP</th><th>FN</th><th>Precision</th><th>Recall</th><th>F1</th></tr></thead>
        <tbody>${pageTableRows}</tbody>
      </table>
    </div>
    <h2>FP / FN Samples</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Outcome</th><th>Experiment</th><th>Page</th><th>Rule</th><th>AccessibilityId</th><th>Type</th><th>Hierarchy</th><th>Problem Type</th></tr></thead>
        <tbody>${detailTableRows}</tbody>
      </table>
    </div>
  </main>
</body>
</html>`;
}

function buildGroupedSummaryPayload(args, manualPages, groupResults, defectCategoryMetrics) {
  const allManualRecords = [...manualPages.values()].flatMap((page) => page.records);
  const completeFramework = groupResults.find((group) => group.id === 'complete-framework');
  const baselineF1 = completeFramework ? completeFramework.metrics.f1.mean : 0;

  return {
    generatedAt: new Date().toISOString(),
    matching: {
      positiveDefinition: args.strict
        ? 'Final-report experiments: issues plus suspicions whose decision is true_error; MLLM-only: findings whose decision is true_error.'
        : 'Final-report experiments: issues plus all retained suspicions; MLLM-only: all validated findings.',
      key: 'Final-report experiments: ruleId + hierarchy + accessibilityId, with existing fallbacks; MLLM-only: mappedRuleId + targetAccessibilityId matched to manual ruleId + accessibilityId.',
      aggregation: 'Each run is evaluated independently. Mean and standard deviation use the five per-run metric values; standard deviation is the sample standard deviation (n - 1).'
    },
    inputs: {
      manualDir: path.resolve(args.manual || DEFAULT_MANUAL_DIR),
      experimentalDataRoot: path.resolve(args.experimentalData || DEFAULT_EXPERIMENTAL_DATA_ROOT),
      outputDir: path.resolve(args.out || DEFAULT_OUTPUT_DIR),
      excluded: [path.join('MLLM-by-aliyuncs-diff-model', 'qwen3-vl-32b-instruct')]
    },
    manualDataset: {
      pageCount: manualPages.size,
      annotationCount: allManualRecords.length,
      duplicateCount: [...manualPages.values()].reduce((sum, page) => sum + page.duplicateCount, 0),
      byRuleId: distribution(allManualRecords, 'ruleId'),
      byProblemType: distribution(allManualRecords, 'problemType'),
      bySeverity: distribution(allManualRecords, 'severity')
    },
    experimentGroups: groupResults.map((group) => ({
      ...group,
      deltaF1VsCompleteFramework: group.id === 'complete-framework'
        ? null
        : roundMetric(group.metrics.f1.mean - baselineF1)
    })),
    defectCategories: defectCategoryMetrics
  };
}

function formatMeanStandardDeviation(metric) {
  return `${(metric.mean * 100).toFixed(1)} ± ${(metric.standardDeviation * 100).toFixed(1)}`;
}

function formatDeltaF1(value) {
  if (value === null || value === undefined) {
    return '—';
  }
  const percentagePoints = value * 100;
  return `${percentagePoints >= 0 ? '+' : '−'}${Math.abs(percentagePoints).toFixed(1)}`;
}

function buildGroupedHtml(summary) {
  const rows = summary.experimentGroups.map((group) => `<tr>
    <td>${escapeHtml(group.label)}</td>
    <td>${formatMeanStandardDeviation(group.metrics.precision)}</td>
    <td>${formatMeanStandardDeviation(group.metrics.recall)}</td>
    <td>${formatMeanStandardDeviation(group.metrics.f1)}</td>
    <td>${formatDeltaF1(group.deltaF1VsCompleteFramework)}</td>
  </tr>`).join('');

  const runRows = summary.experimentGroups.flatMap((group) => group.runs.map((run) => `<tr>
    <td>${escapeHtml(group.label)}</td>
    <td>${escapeHtml(run.name)}</td>
    <td>${(run.aggregate.precision * 100).toFixed(2)}</td>
    <td>${(run.aggregate.recall * 100).toFixed(2)}</td>
    <td>${(run.aggregate.f1 * 100).toFixed(2)}</td>
    <td>${run.aggregate.tp}</td>
    <td>${run.aggregate.fp}</td>
    <td>${run.aggregate.fn}</td>
    <td>${run.aggregate.missingReportCount}</td>
  </tr>`)).join('');

  const defectCategoryRows = summary.defectCategories.map((category) => `<tr>
    <td>${escapeHtml(`${category.ruleId} — ${category.label}`)}</td>
    <td>${(category.metrics.precision.mean * 100).toFixed(1)}</td>
    <td>${(category.metrics.recall.mean * 100).toFixed(1)}</td>
    <td>${(category.metrics.f1.mean * 100).toFixed(1)}</td>
  </tr>`).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Experimental Results</title>
  <style>
    :root { color-scheme: light; --bg: #f7f7f7; --panel: #fff; --text: #171717; --border: #dedede; --head: #f1f1f1; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Georgia, "Times New Roman", "Microsoft YaHei", serif; color: var(--text); background: var(--bg); }
    main { max-width: 1060px; margin: 0 auto; padding: 28px 22px 48px; }
    h1 { margin: 0 0 8px; font-size: 25px; }
    p { margin: 0; line-height: 1.55; }
    .sub { color: #555; font-family: Arial, "Microsoft YaHei", sans-serif; font-size: 13px; }
    .table-wrap { margin-top: 24px; overflow-x: auto; border: 1px solid var(--border); border-radius: 9px; background: var(--panel); }
    table { width: 100%; border-collapse: collapse; min-width: 680px; }
    th, td { padding: 11px 16px; text-align: left; border-bottom: 1px solid var(--border); font-size: 17px; line-height: 1.35; }
    th { background: var(--head); font-weight: 700; }
    tbody tr:last-child td { border-bottom: 0; }
    .detail { margin-top: 34px; font-family: Arial, "Microsoft YaHei", sans-serif; }
    .detail h2 { font-size: 17px; }
    .detail th, .detail td { font-size: 12px; padding: 7px 9px; }
  </style>
</head>
<body>
  <main>
    <h1>实验结果对比</h1>
    <p class="sub">每个条件独立计算 5 次 Precision、Recall、F1；表中为均值 ± 样本标准差（单位：%）。ΔF1 的单位为百分点，基线为完整系统。生成时间：${escapeHtml(summary.generatedAt)}</p>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Condition</th><th>Precision<br>(mean±SD)</th><th>Recall<br>(mean±SD)</th><th>F1<br>(mean±SD)</th><th>ΔF1 vs 完整系统</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <section class="detail">
      <h2>每轮独立结果（单位：%）</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Condition</th><th>Run</th><th>Precision</th><th>Recall</th><th>F1</th><th>TP</th><th>FP</th><th>FN</th><th>缺失报告</th></tr></thead>
          <tbody>${runRows}</tbody>
        </table>
      </div>
    </section>
    <section class="detail">
      <h2>完整系统的缺陷类别表现（5 轮平均值，按 F1 降序；单位：%）</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Defect Category</th><th>Precision</th><th>Recall</th><th>F1</th></tr></thead>
          <tbody>${defectCategoryRows}</tbody>
        </table>
      </div>
    </section>
  </main>
</body>
</html>`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const manualDir = path.resolve(args.manual || DEFAULT_MANUAL_DIR);
  const outputDir = path.resolve(args.out || DEFAULT_OUTPUT_DIR);
  const manualPages = loadManualDataset(manualDir);

  const experimentalDataRoot = path.resolve(args.experimentalData || DEFAULT_EXPERIMENTAL_DATA_ROOT);
  const groupedRunResults = EXPERIMENT_GROUPS.map((group) => {
    const runResults = discoverExperimentRuns(experimentalDataRoot, group).map((experiment) => {
      const reports = loadReportsForExperiment(experiment, args);
      return compareExperiment(experiment, reports, manualPages);
    });
    return { group, runResults };
  });
  const groupResults = groupedRunResults.map(({ group, runResults }) => summarizeExperimentGroup(group, runResults));
  const completeFrameworkRuns = groupedRunResults.find(({ group }) => group.id === 'complete-framework').runResults;
  const defectCategoryMetrics = summarizeDefectCategoryMetrics(completeFrameworkRuns);
  const summary = buildGroupedSummaryPayload(args, manualPages, groupResults, defectCategoryMetrics);

  // Preserve page-level and TP/FP/FN detail exports for every individual run.
  const detailedRunResults = groupedRunResults.flatMap(({ runResults }) => runResults);
  const pageRows = detailedRunResults.flatMap((result) => result.pageRows);
  const detailRows = detailedRunResults.flatMap((result) => result.detailRows);
  const runMetricRows = summary.experimentGroups.flatMap((group) => group.runs.map((run) => ({
    experimentId: group.id,
    experimentLabel: group.label,
    runId: run.id,
    runName: run.name,
    precision: run.aggregate.precision,
    recall: run.aggregate.recall,
    f1: run.aggregate.f1,
    tp: run.aggregate.tp,
    fp: run.aggregate.fp,
    fn: run.aggregate.fn,
    missingReportCount: run.aggregate.missingReportCount
  })));

  fs.mkdirSync(outputDir, { recursive: true });
  const summaryPath = path.join(outputDir, 'summary.json');
  const pageMetricsPath = path.join(outputDir, 'page-metrics.csv');
  const detailsPath = path.join(outputDir, 'comparison-details.csv');
  const runMetricsPath = path.join(outputDir, 'experiment-run-metrics.csv');
  const htmlPath = path.join(outputDir, 'index.html');

  writeJsonFile(summaryPath, summary);
  writeCsvFile(pageMetricsPath, pageRows, [
    'experimentId',
    'experimentLabel',
    'baseName',
    'pagePath',
    'hasReport',
    'manualCount',
    'predictedCount',
    'tp',
    'fp',
    'fn',
    'precision',
    'recall',
    'f1',
    'reportPath'
  ]);
  writeCsvFile(detailsPath, detailRows, [
    'experimentId',
    'experimentLabel',
    'outcome',
    'baseName',
    'matchKey',
    'ruleId',
    'problemType',
    'severity',
    'section',
    'decision',
    'targetType',
    'accessibilityId',
    'hierarchy',
    'findingId',
    'key',
    'rationale'
  ]);
  writeCsvFile(runMetricsPath, runMetricRows, [
    'experimentId',
    'experimentLabel',
    'runId',
    'runName',
    'precision',
    'recall',
    'f1',
    'tp',
    'fp',
    'fn',
    'missingReportCount'
  ]);
  fs.writeFileSync(htmlPath, buildGroupedHtml(summary), 'utf8');

  console.log(`Manual pages: ${manualPages.size}`);
  for (const group of summary.experimentGroups) {
    console.log(`${group.label}: P=${formatMeanStandardDeviation(group.metrics.precision)} R=${formatMeanStandardDeviation(group.metrics.recall)} F1=${formatMeanStandardDeviation(group.metrics.f1)}`);
  }
  console.log('');
  console.log(`Summary JSON: ${summaryPath}`);
  console.log(`Page metrics CSV: ${pageMetricsPath}`);
  console.log(`Details CSV: ${detailsPath}`);
  console.log(`Run metrics CSV: ${runMetricsPath}`);
  console.log(`HTML report: ${htmlPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
