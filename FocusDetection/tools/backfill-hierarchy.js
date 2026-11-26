#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');

function printUsage() {
  console.log('Usage: node tools/backfill-hierarchy.js [--dry-run]');
  console.log('');
  console.log('Backfill attributes.hierarchy from ccc/uitree/*.json into existing stage outputs.');
  console.log('');
  console.log('Targets:');
  console.log('  - uitree-processed/*.json');
  console.log('  - uitree-focused/*.json');
  console.log('  - rule-detection/*.rules.json');
  console.log('  - suspicion-data/*-suspicion-data/suspicions.json');
  console.log('  - final-detection-report/*/final-detection-report.{json,jsonl,csv,html}');
  console.log('');
  console.log('Options:');
  console.log('  --dry-run  Print what would be changed without writing files.');
  console.log('  --help     Show this help message.');
}

function parseArgs(argv) {
  const args = { dryRun: false };
  for (const token of argv) {
    if (token === '--dry-run') {
      args.dryRun = true;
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
  if (value === undefined || value === null) {
    return '';
  }
  return String(value);
}

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const text = readText(filePath).replace(/^\uFEFF/, '');
  return JSON.parse(text);
}

function writeTextIfChanged(filePath, nextText, stats, dryRun) {
  const previousText = fs.existsSync(filePath) ? readText(filePath) : '';
  if (previousText === nextText) {
    return false;
  }
  stats.changedFiles.add(filePath);
  if (!dryRun) {
    fs.writeFileSync(filePath, nextText, 'utf8');
  }
  return true;
}

function writeJsonIfChanged(filePath, payload, stats, dryRun) {
  return writeTextIfChanged(filePath, `${JSON.stringify(payload, null, 2)}\n`, stats, dryRun);
}

function listFiles(dirPath, predicate) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  return fs.readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(dirPath, entry.name))
    .filter(predicate || (() => true));
}

function listDirs(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  return fs.readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(dirPath, entry.name));
}

function getAttributes(node) {
  if (!node || typeof node !== 'object') {
    return {};
  }
  if (!node.attributes || typeof node.attributes !== 'object' || Array.isArray(node.attributes)) {
    node.attributes = {};
  }
  return node.attributes;
}

function childNodes(node) {
  return Array.isArray(node && node.children) ? node.children : [];
}

function findRoot(node) {
  if (!node || typeof node !== 'object') {
    return null;
  }
  if (normalizeString(node.attributes && node.attributes.type) === 'root') {
    return node;
  }
  for (const child of childNodes(node)) {
    const matched = findRoot(child);
    if (matched) {
      return matched;
    }
  }
  return null;
}

function walkTree(node, callback) {
  if (!node || typeof node !== 'object') {
    return;
  }
  callback(node);
  for (const child of childNodes(node)) {
    walkTree(child, callback);
  }
}

function descriptorSignature(descriptor) {
  const type = normalizeString(descriptor.type);
  const bounds = normalizeString(descriptor.bounds);
  const origBounds = normalizeString(descriptor.origBounds);
  if (!type || (!bounds && !origBounds)) {
    return '';
  }
  return `${type}\u0000${bounds}\u0000${origBounds}`;
}

function incrementMapList(map, key, value) {
  if (!key) {
    return;
  }
  if (!map.has(key)) {
    map.set(key, []);
  }
  map.get(key).push(value);
}

function uniqueValueMap(listMap) {
  const result = new Map();
  for (const [key, values] of listMap.entries()) {
    const nonEmpty = values.filter((value) => value);
    const unique = [...new Set(nonEmpty)];
    if (unique.length === 1) {
      result.set(key, unique[0]);
    }
  }
  return result;
}

function buildRawIndex(rawPath) {
  const rawPayload = readJson(rawPath);
  const root = findRoot(rawPayload) || rawPayload;
  const byId = new Map();
  const byIdNode = new Map();
  const keyCandidates = new Map();
  const signatureCandidates = new Map();

  walkTree(root, (node) => {
    const attributes = getAttributes(node);
    const hierarchy = normalizeString(attributes.hierarchy);
    if (!hierarchy) {
      return;
    }

    const id = normalizeString(attributes.accessibilityId);
    if (id && !byId.has(id)) {
      byId.set(id, hierarchy);
      byIdNode.set(id, node);
    }

    incrementMapList(keyCandidates, normalizeString(attributes.key), hierarchy);
    incrementMapList(signatureCandidates, descriptorSignature(attributes), hierarchy);
  });

  return {
    rawPath,
    root,
    byId,
    byIdNode,
    byUniqueKey: uniqueValueMap(keyCandidates),
    byUniqueSignature: uniqueValueMap(signatureCandidates),
  };
}

function loadRawIndexes() {
  const rawDir = path.join(WORKSPACE_ROOT, 'uitree');
  const indexes = new Map();
  for (const filePath of listFiles(rawDir, (file) => file.endsWith('.json'))) {
    const stem = path.basename(filePath, '.json');
    try {
      indexes.set(stem, buildRawIndex(filePath));
    } catch (error) {
      console.warn(`Skipping raw tree "${filePath}": ${error.message}`);
    }
  }
  return indexes;
}

function stripSuffix(value, suffix) {
  return value.endsWith(suffix) ? value.slice(0, -suffix.length) : value;
}

function rawStemFromProcessedStem(stem) {
  let result = stem;
  result = stripSuffix(result, '.processed.focus');
  result = stripSuffix(result, '.processed');
  return result;
}

function rawStemFromProcessedFile(filePath) {
  return rawStemFromProcessedStem(path.basename(filePath, '.json'));
}

function rawStemFromRulesFile(filePath) {
  const stem = stripSuffix(path.basename(filePath, '.json'), '.rules');
  return rawStemFromProcessedStem(stem);
}

function rawStemFromSuspicionDir(dirPath) {
  const name = path.basename(dirPath);
  return rawStemFromProcessedStem(stripSuffix(name, '-suspicion-data'));
}

function rawStemFromFinalDir(dirPath) {
  const name = path.basename(dirPath);
  return rawStemFromProcessedStem(stripSuffix(name, '.final-detection-report'));
}

function hierarchyForDescriptor(index, descriptor) {
  const id = normalizeString(descriptor.accessibilityId || descriptor.nodeId);
  if (id && index.byId.has(id)) {
    return index.byId.get(id);
  }

  const key = normalizeString(descriptor.key);
  if (key && index.byUniqueKey.has(key)) {
    return index.byUniqueKey.get(key);
  }

  const signature = descriptorSignature(descriptor);
  if (signature && index.byUniqueSignature.has(signature)) {
    return index.byUniqueSignature.get(signature);
  }

  return '';
}

function setHierarchy(target, hierarchy, stats) {
  if (!target || typeof target !== 'object' || !hierarchy) {
    return false;
  }
  if (target.hierarchy === hierarchy) {
    return false;
  }
  target.hierarchy = hierarchy;
  stats.fieldsUpdated += 1;
  return true;
}

function movePropertyAfter(object, propertyName, afterPropertyName, stats) {
  if (
    !object ||
    typeof object !== 'object' ||
    !Object.prototype.hasOwnProperty.call(object, propertyName) ||
    !Object.prototype.hasOwnProperty.call(object, afterPropertyName)
  ) {
    return false;
  }

  const keys = Object.keys(object);
  if (keys.indexOf(propertyName) === keys.indexOf(afterPropertyName) + 1) {
    return false;
  }

  const propertyValue = object[propertyName];
  const reorderedEntries = [];
  for (const key of keys) {
    if (key === propertyName) {
      continue;
    }
    reorderedEntries.push([key, object[key]]);
    if (key === afterPropertyName) {
      reorderedEntries.push([propertyName, propertyValue]);
    }
  }

  for (const key of keys) {
    delete object[key];
  }
  for (const [key, value] of reorderedEntries) {
    object[key] = value;
  }
  if (stats) {
    stats.fieldsReordered += 1;
  }
  return true;
}

function backfillNodeTree(node, index, rawNode, stats) {
  if (!node || typeof node !== 'object') {
    return false;
  }

  let changed = false;
  const attributes = getAttributes(node);
  let matchedRawNode = rawNode || null;
  const nodeId = normalizeString(attributes.accessibilityId);
  if (nodeId && index.byIdNode.has(nodeId)) {
    matchedRawNode = index.byIdNode.get(nodeId);
  }

  const rawHierarchy = matchedRawNode ? normalizeString(getAttributes(matchedRawNode).hierarchy) : '';
  const hierarchy = hierarchyForDescriptor(index, attributes) || rawHierarchy;
  if (hierarchy && attributes.hierarchy !== hierarchy) {
    attributes.hierarchy = hierarchy;
    stats.fieldsUpdated += 1;
    changed = true;
  }
  changed = movePropertyAfter(attributes, 'hierarchy', 'focused', stats) || changed;

  const children = childNodes(node);
  const rawChildren = childNodes(matchedRawNode);
  for (let indexOfChild = 0; indexOfChild < children.length; indexOfChild += 1) {
    changed = backfillNodeTree(children[indexOfChild], index, rawChildren[indexOfChild], stats) || changed;
  }
  return changed;
}

function backfillFindingList(items, index, stats) {
  if (!Array.isArray(items)) {
    return false;
  }
  let changed = false;
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const hierarchy = hierarchyForDescriptor(index, item);
    changed = setHierarchy(item, hierarchy, stats) || changed;
  }
  return changed;
}

function updateProcessedDir(dirName, rawIndexes, stats, dryRun) {
  const dirPath = path.join(WORKSPACE_ROOT, dirName);
  for (const filePath of listFiles(dirPath, (file) => file.endsWith('.json'))) {
    const rawStem = rawStemFromProcessedFile(filePath);
    const rawIndex = rawIndexes.get(rawStem);
    if (!rawIndex) {
      stats.skippedFiles += 1;
      continue;
    }
    const payload = readJson(filePath);
    const changed = backfillNodeTree(payload, rawIndex, rawIndex.root, stats);
    if (changed) {
      writeJsonIfChanged(filePath, payload, stats, dryRun);
    }
    stats.visitedFiles += 1;
  }
}

function updateRuleDetection(rawIndexes, stats, dryRun) {
  const dirPath = path.join(WORKSPACE_ROOT, 'rule-detection');
  for (const filePath of listFiles(dirPath, (file) => file.endsWith('.rules.json'))) {
    const rawStem = rawStemFromRulesFile(filePath);
    const rawIndex = rawIndexes.get(rawStem);
    if (!rawIndex) {
      stats.skippedFiles += 1;
      continue;
    }
    const payload = readJson(filePath);
    let changed = false;
    changed = backfillFindingList(payload.issues, rawIndex, stats) || changed;
    changed = backfillFindingList(payload.suspicions, rawIndex, stats) || changed;
    if (changed) {
      writeJsonIfChanged(filePath, payload, stats, dryRun);
    }
    stats.visitedFiles += 1;
  }
}

function updateSuspicionData(rawIndexes, stats, dryRun) {
  const dirPath = path.join(WORKSPACE_ROOT, 'suspicion-data');
  for (const packageDir of listDirs(dirPath)) {
    const rawStem = rawStemFromSuspicionDir(packageDir);
    const rawIndex = rawIndexes.get(rawStem);
    const jsonPath = path.join(packageDir, 'suspicions.json');
    if (!rawIndex || !fs.existsSync(jsonPath)) {
      stats.skippedFiles += 1;
      continue;
    }

    const payload = readJson(jsonPath);
    let changed = false;
    if (Array.isArray(payload.suspicions)) {
      for (const suspicion of payload.suspicions) {
        if (!suspicion || typeof suspicion !== 'object') {
          continue;
        }
        changed = setHierarchy(suspicion, hierarchyForDescriptor(rawIndex, suspicion), stats) || changed;
        if (suspicion.tree && typeof suspicion.tree === 'object') {
          const treeAttributes = getAttributes(suspicion.tree);
          const rawNode = rawIndex.byIdNode.get(normalizeString(treeAttributes.accessibilityId)) || null;
          changed = backfillNodeTree(suspicion.tree, rawIndex, rawNode, stats) || changed;
        }
      }
    }
    if (changed) {
      writeJsonIfChanged(jsonPath, payload, stats, dryRun);
    }
    stats.visitedFiles += 1;
  }
}

function updateFinalJson(filePath, rawIndex, stats, dryRun) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const payload = readJson(filePath);
  let changed = false;
  changed = backfillFindingList(payload.issues, rawIndex, stats) || changed;
  changed = backfillFindingList(payload.suspicions, rawIndex, stats) || changed;
  if (changed) {
    writeJsonIfChanged(filePath, payload, stats, dryRun);
  }
  return payload;
}

function buildReportRows(finalReport) {
  const rows = [];
  let rowIndex = 1;

  for (const issue of finalReport.issues || []) {
    rows.push({
      index: rowIndex,
      section: 'issue',
      reportIndex: issue.reportIndex,
      findingId: normalizeString(issue.findingId),
      nodeId: normalizeString(issue.nodeId),
      accessibilityId: normalizeString(issue.accessibilityId),
      key: normalizeString(issue.key),
      ruleId: normalizeString(issue.ruleId),
      problemType: normalizeString(issue.problemType),
      type: normalizeString(issue.type),
      hierarchy: normalizeString(issue.hierarchy),
      bounds: normalizeString(issue.bounds),
      origBounds: normalizeString(issue.origBounds),
      comment: normalizeString(issue.comment),
      decision: '',
      errorType: '',
      severity: '',
      confidence: '',
      evidence: [],
      expectedFocus: '',
      repairAction: '',
      repairTargetKey: '',
      repairSuggestion: '',
      runnerStatus: '',
      imagePath: '',
      runnerError: '',
    });
    rowIndex += 1;
  }

  for (const suspicion of finalReport.suspicions || []) {
    rows.push({
      index: rowIndex,
      section: 'suspicion',
      reportIndex: suspicion.reportIndex,
      findingId: normalizeString(suspicion.findingId),
      nodeId: normalizeString(suspicion.nodeId),
      accessibilityId: normalizeString(suspicion.accessibilityId),
      key: normalizeString(suspicion.key),
      ruleId: normalizeString(suspicion.ruleId),
      problemType: normalizeString(suspicion.problemType),
      type: normalizeString(suspicion.type),
      hierarchy: normalizeString(suspicion.hierarchy),
      bounds: normalizeString(suspicion.bounds),
      origBounds: normalizeString(suspicion.origBounds),
      comment: normalizeString(suspicion.ruleComment),
      decision: normalizeString(suspicion.decision),
      errorType: normalizeString(suspicion.errorType),
      severity: normalizeString(suspicion.severity),
      confidence: suspicion.confidence === undefined || suspicion.confidence === null ? '' : suspicion.confidence,
      evidence: Array.isArray(suspicion.evidence) ? suspicion.evidence : [],
      expectedFocus: normalizeString(suspicion.expectedFocus),
      repairAction: normalizeString(suspicion.repairAction),
      repairTargetKey: normalizeString(suspicion.repairTargetKey),
      repairSuggestion: normalizeString(suspicion.repairSuggestion),
      runnerStatus: normalizeString(suspicion.runnerStatus),
      imagePath: normalizeString(suspicion.imagePath),
      runnerError: normalizeString(suspicion.runnerError),
    });
    rowIndex += 1;
  }

  return rows;
}

function writeJsonlRows(filePath, rows, stats, dryRun) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  const nextText = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  return writeTextIfChanged(filePath, nextText, stats, dryRun);
}

function updateJsonl(filePath, rawIndex, stats, dryRun) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  const previous = readText(filePath);
  const lines = previous.split(/\r?\n/);
  let changed = false;
  const nextLines = lines.map((line) => {
    if (!line.trim()) {
      return line;
    }
    const row = JSON.parse(line);
    const rowChanged = setHierarchy(row, hierarchyForDescriptor(rawIndex, row), stats);
    changed = rowChanged || changed;
    return JSON.stringify(row);
  });
  if (changed) {
    const hasTrailingNewline = /\r?\n$/.test(previous);
    const nextText = `${nextLines.filter((line, index) => index < nextLines.length - 1 || line).join('\n')}${hasTrailingNewline ? '\n' : ''}`;
    writeTextIfChanged(filePath, nextText, stats, dryRun);
  }
  return changed;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let index = text.charCodeAt(0) === 0xFEFF ? 1 : 0;

  for (; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ',') {
      row.push(cell);
      cell = '';
      continue;
    }
    if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    if (char === '\r') {
      continue;
    }
    cell += char;
  }

  if (cell || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function csvCell(value) {
  const text = normalizeString(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function rowsToCsv(rows, withBom) {
  const body = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  return `${withBom ? '\uFEFF' : ''}${body}${body ? '\r\n' : ''}`;
}

function updateCsv(filePath, rawIndex, stats, dryRun) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  const previous = readText(filePath);
  const withBom = previous.charCodeAt(0) === 0xFEFF;
  const rows = parseCsv(previous);
  if (rows.length === 0) {
    return false;
  }

  const header = rows[0];
  let hierarchyIndex = header.indexOf('hierarchy');
  const typeIndex = header.indexOf('type');
  if (hierarchyIndex < 0) {
    hierarchyIndex = typeIndex >= 0 ? typeIndex + 1 : header.length;
    header.splice(hierarchyIndex, 0, 'hierarchy');
  }

  const fieldIndex = Object.fromEntries(header.map((field, index) => [field, index]));
  let changed = false;
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    while (row.length < header.length) {
      row.push('');
    }
    const descriptor = {
      accessibilityId: row[fieldIndex.accessibilityId],
      nodeId: row[fieldIndex.nodeId],
      key: row[fieldIndex.key],
      type: row[fieldIndex.type],
      bounds: row[fieldIndex.bounds],
      origBounds: row[fieldIndex.origBounds],
    };
    const hierarchy = hierarchyForDescriptor(rawIndex, descriptor);
    if (hierarchy && row[hierarchyIndex] !== hierarchy) {
      row[hierarchyIndex] = hierarchy;
      stats.fieldsUpdated += 1;
      changed = true;
    }
  }

  if (changed || previous.indexOf('hierarchy') < 0) {
    writeTextIfChanged(filePath, rowsToCsv(rows, withBom), stats, dryRun);
    return true;
  }
  return false;
}

const FINAL_CSV_FIELDS = [
  'index',
  'section',
  'reportIndex',
  'findingId',
  'nodeId',
  'accessibilityId',
  'key',
  'ruleId',
  'problemType',
  'type',
  'hierarchy',
  'bounds',
  'origBounds',
  'comment',
  'decision',
  'errorType',
  'severity',
  'confidence',
  'evidence',
  'expectedFocus',
  'repairAction',
  'repairTargetKey',
  'repairSuggestion',
  'runnerStatus',
  'imagePath',
  'runnerError',
];

function flattenCsvValue(field, row) {
  if (field === 'evidence') {
    return Array.isArray(row.evidence) ? row.evidence.join(' | ') : normalizeString(row.evidence);
  }
  return row[field];
}

function writeCsvRows(filePath, rows, stats, dryRun) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  const csvRows = [
    FINAL_CSV_FIELDS,
    ...rows.map((row) => FINAL_CSV_FIELDS.map((field) => flattenCsvValue(field, row))),
  ];
  return writeTextIfChanged(filePath, rowsToCsv(csvRows, true), stats, dryRun);
}

function updateHtmlPayload(payload, rawIndex, stats, rebuiltRows) {
  let changed = false;
  if (payload && payload.report) {
    changed = backfillFindingList(payload.report.issues, rawIndex, stats) || changed;
    changed = backfillFindingList(payload.report.suspicions, rawIndex, stats) || changed;
  }
  if (rebuiltRows) {
    if (JSON.stringify(payload.rows || []) !== JSON.stringify(rebuiltRows)) {
      payload.rows = rebuiltRows;
      changed = true;
    }
  } else {
    changed = backfillFindingList(payload.rows, rawIndex, stats) || changed;
  }
  return changed;
}

function injectHierarchyIntoHtmlTemplate(html) {
  let next = html;
  if (!next.includes('row.hierarchy')) {
    next = next.replace(
      /row\.type,\r?\n(\s*)row\.comment,/,
      `row.type,\n$1row.hierarchy,\n$1row.comment,`
    );
  }
  if (!next.includes("meta('hierarchy', row.hierarchy)")) {
    next = next.replace(
      /\$\{meta\('type', row\.type\)\}\r?\n(\s*)\$\{meta\('bounds', row\.bounds\)\}/,
      `\${meta('type', row.type)}\n$1\${meta('hierarchy', row.hierarchy)}\n$1\${meta('bounds', row.bounds)}`
    );
  }
  return next;
}

function updateHtml(filePath, rawIndex, stats, dryRun, rebuiltRows) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  const previous = readText(filePath);
  const match = previous.match(/(<script id="report-data" type="application\/json">)([\s\S]*?)(<\/script>)/);
  if (!match) {
    stats.skippedFiles += 1;
    return false;
  }

  const payload = JSON.parse(match[2]);
  const payloadChanged = updateHtmlPayload(payload, rawIndex, stats, rebuiltRows);
  let next = previous;
  if (payloadChanged) {
    const payloadJson = JSON.stringify(payload).replace(/<\//g, '<\\/');
    next = next.replace(match[0], `${match[1]}${payloadJson}${match[3]}`);
  }
  next = injectHierarchyIntoHtmlTemplate(next);
  return writeTextIfChanged(filePath, next, stats, dryRun);
}

function updateFinalReports(rawIndexes, stats, dryRun) {
  const dirPath = path.join(WORKSPACE_ROOT, 'final-detection-report');
  for (const reportDir of listDirs(dirPath)) {
    const rawStem = rawStemFromFinalDir(reportDir);
    const rawIndex = rawIndexes.get(rawStem);
    if (!rawIndex) {
      stats.skippedFiles += 1;
      continue;
    }
    const finalReport = updateFinalJson(path.join(reportDir, 'final-detection-report.json'), rawIndex, stats, dryRun);
    const rebuiltRows = finalReport ? buildReportRows(finalReport) : null;
    if (rebuiltRows) {
      writeJsonlRows(path.join(reportDir, 'final-detection-report.jsonl'), rebuiltRows, stats, dryRun);
      writeCsvRows(path.join(reportDir, 'final-detection-report.csv'), rebuiltRows, stats, dryRun);
    } else {
      updateJsonl(path.join(reportDir, 'final-detection-report.jsonl'), rawIndex, stats, dryRun);
      updateCsv(path.join(reportDir, 'final-detection-report.csv'), rawIndex, stats, dryRun);
    }
    updateHtml(path.join(reportDir, 'final-detection-report.html'), rawIndex, stats, dryRun, rebuiltRows);
    stats.visitedFiles += 1;
  }
}

function createStats() {
  return {
    visitedFiles: 0,
    skippedFiles: 0,
    fieldsUpdated: 0,
    fieldsReordered: 0,
    changedFiles: new Set(),
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const stats = createStats();
  const rawIndexes = loadRawIndexes();
  if (rawIndexes.size === 0) {
    throw new Error('No raw UI tree JSON files found under ccc/uitree.');
  }

  updateProcessedDir('uitree-processed', rawIndexes, stats, args.dryRun);
  updateProcessedDir('uitree-focused', rawIndexes, stats, args.dryRun);
  updateRuleDetection(rawIndexes, stats, args.dryRun);
  updateSuspicionData(rawIndexes, stats, args.dryRun);
  updateFinalReports(rawIndexes, stats, args.dryRun);

  console.log(`Raw trees indexed: ${rawIndexes.size}`);
  console.log(`Stage files/directories visited: ${stats.visitedFiles}`);
  console.log(`Skipped files/directories without matching raw tree: ${stats.skippedFiles}`);
  console.log(`Hierarchy field updates: ${stats.fieldsUpdated}`);
  console.log(`Hierarchy field reorders: ${stats.fieldsReordered}`);
  console.log(`Files changed${args.dryRun ? ' (dry-run)' : ''}: ${stats.changedFiles.size}`);
  for (const filePath of [...stats.changedFiles].sort()) {
    console.log(`- ${path.relative(WORKSPACE_ROOT, filePath)}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
