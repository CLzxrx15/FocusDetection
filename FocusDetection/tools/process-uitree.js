#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'uitree-processed');
const ACCESSIBILITY_INFO_DIR = path.join(WORKSPACE_ROOT, 'accessibilityInfo');
const FOCUS_BY_HDC_DIR = path.join(WORKSPACE_ROOT, 'focusByHdc');

const ATTRIBUTES_TO_REMOVE = [
  'backgroundColor',
  'backgroundImage',
  'blur',
  'clip',
  'displayId',
  'hashcode',
  'hint',
  'hitTestBehavior',
  'zIndex'
];

function printUsage() {
  console.log('Usage: node tools/process-uitree.js --tree <ui-tree-json> [--accessibility-info <json>] [--focus-hdc <json>] [--root <ignored>] [--out <output-json>]');
  console.log('');
  console.log('Options:');
  console.log('  --tree <path>                UI tree JSON file to transform.');
  console.log('  --accessibility-info <path>  Optional inspector JSON. Defaults to ccc/accessibilityInfo/<tree-name>.json.');
  console.log('  --focus-hdc <path>           Optional focus order JSON. Defaults to ccc/focusByHdc/<tree-name>.json.');
  console.log('  --root <path>                Accepted for compatibility; no source scan is performed.');
  console.log('  --out <path>                 Optional output JSON path. Defaults to ccc/uitree-processed/<name>.processed.json');
  console.log('  --help                       Show this help message.');
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--tree') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --tree.');
      }
      args.tree = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--accessibility-info') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --accessibility-info.');
      }
      args.accessibilityInfo = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--focus-hdc') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --focus-hdc.');
      }
      args.focusHdc = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--root') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --root.');
      }
      args.root = argv[index + 1];
      index += 1;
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
    if (token === '--help' || token === '-h') {
      args.help = true;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

function defaultOutputPath(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(DEFAULT_OUTPUT_DIR, `${baseName}.processed.json`);
}

function defaultAccessibilityInfoPath(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(ACCESSIBILITY_INFO_DIR, `${baseName}.json`);
}

function defaultFocusHdcPath(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(FOCUS_BY_HDC_DIR, `${baseName}.json`);
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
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

function getAttributes(node) {
  return node && typeof node === 'object' && node.attributes && typeof node.attributes === 'object'
    ? node.attributes
    : {};
}

function getChildren(node) {
  return node && typeof node === 'object' && Array.isArray(node.children)
    ? node.children
    : [];
}

function normalizeString(value) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function findRootNode(node) {
  if (!node || typeof node !== 'object') {
    return null;
  }

  const type = getAttributes(node).type;
  if (type === 'WindowScene') {
    return null;
  }
  if (type === 'root') {
    return node;
  }

  for (const child of getChildren(node)) {
    const found = findRootNode(child);
    if (found) {
      return found;
    }
  }
  return null;
}

function normalizeAccessibilityGroup(value) {
  if (value === true || value === 1) {
    return true;
  }
  if (value === false || value === 0) {
    return false;
  }
  const normalized = normalizeString(value).toLowerCase();
  return normalized === '1' || normalized === 'true';
}

function buildInspectorLookup(accessibilityInfo) {
  const lookup = new Map();

  function visit(node) {
    if (!node || typeof node !== 'object') {
      return;
    }
    const properties = node.properties && typeof node.properties === 'object' ? node.properties : {};
    const id = normalizeString(properties.ID);
    if (id && !lookup.has(id)) {
      lookup.set(id, properties);
    }
    for (const child of Array.isArray(node.children) ? node.children : []) {
      visit(child);
    }
  }

  visit(accessibilityInfo.root);
  return lookup;
}

function buildFocusIdSet(focusByHdc) {
  const sequence = Array.isArray(focusByHdc.accessibilityIdSequence)
    ? focusByHdc.accessibilityIdSequence
    : [];
  return new Set(
    sequence
      .map((value) => normalizeString(value))
      .filter((value) => value.length > 0)
  );
}

function isTrueValue(value) {
  if (value === true) {
    return true;
  }
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

function isFalseValue(value) {
  if (value === false) {
    return true;
  }
  return typeof value === 'string' && value.trim().toLowerCase() === 'false';
}

function transformNode(node, context) {
  if (!node || typeof node !== 'object') {
    return null;
  }
  const type = getAttributes(node).type;
  if (type === 'WindowScene') {
    return null;
  }

  const inputAttributes = getAttributes(node);
  const outputAttributes = { ...inputAttributes };

  for (const attributeName of ATTRIBUTES_TO_REMOVE) {
    delete outputAttributes[attributeName];
  }
  delete outputAttributes.codeEnabled;

  const accessibilityId = normalizeString(inputAttributes.accessibilityId);
  const inspectorProperties = accessibilityId ? context.inspectorLookup.get(accessibilityId) : null;

  outputAttributes.accessibilityText = inspectorProperties
    ? normalizeString(inspectorProperties.accessibilityText)
    : '';
  outputAttributes.accessibilityGroup = inspectorProperties
    ? normalizeAccessibilityGroup(inspectorProperties.accessibilityGroup)
    : false;
  outputAttributes.accessibilityLevel = inspectorProperties
    ? normalizeString(inspectorProperties.accessibilityLevel)
    : '';
  outputAttributes.accessibilityDescription = normalizeString(inputAttributes.description);
  outputAttributes.intercepted = [0, 0, 0];
  outputAttributes.focus = accessibilityId ? context.focusIdSet.has(accessibilityId) : false;

  if (inspectorProperties) {
    context.matchedInspectorIds.add(accessibilityId);
  }
  if (outputAttributes.focus) {
    context.matchedFocusIds.add(accessibilityId);
  }

  const children = [];
  for (const child of getChildren(node)) {
    const transformedChild = transformNode(child, context);
    if (transformedChild) {
      children.push(transformedChild);
    }
  }

  return {
    ...node,
    attributes: outputAttributes,
    children
  };
}

function applyInterceptedRules(node, inheritedState = { disabled: false, group: false, clickable: false }) {
  if (!node || typeof node !== 'object') {
    return;
  }

  const attributes = getAttributes(node);
  const intercepted = Array.isArray(attributes.intercepted) && attributes.intercepted.length === 3
    ? attributes.intercepted
    : [0, 0, 0];

  if (inheritedState.disabled && attributes.type !== 'Toggle') {
    intercepted[0] = 1;
  }
  if (inheritedState.group) {
    intercepted[1] = 1;
  }
  if (inheritedState.clickable && !isTrueValue(attributes.checked) && !isTrueValue(attributes.clickable)) {
    intercepted[2] = 1;
  }

  attributes.intercepted = intercepted;

  const nextState = {
    disabled: inheritedState.disabled || isFalseValue(attributes.enabled),
    group: inheritedState.group || isTrueValue(attributes.accessibilityGroup),
    clickable: inheritedState.clickable || isTrueValue(attributes.clickable)
  };

  for (const child of getChildren(node)) {
    applyInterceptedRules(child, nextState);
  }
}

function countNodes(node) {
  if (!node || typeof node !== 'object') {
    return 0;
  }
  let total = 1;
  for (const child of getChildren(node)) {
    total += countNodes(child);
  }
  return total;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.tree) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const treePath = path.resolve(args.tree);
  const accessibilityInfoPath = path.resolve(args.accessibilityInfo || defaultAccessibilityInfoPath(treePath));
  const focusHdcPath = path.resolve(args.focusHdc || defaultFocusHdcPath(treePath));
  const outputPath = path.resolve(args.out || defaultOutputPath(treePath));

  const rawTree = readJsonFile(treePath, 'Tree JSON');
  const accessibilityInfo = readJsonFile(accessibilityInfoPath, 'Accessibility-info JSON');
  const focusByHdc = readJsonFile(focusHdcPath, 'Focus-by-HDC JSON');

  const rootNode = findRootNode(rawTree);
  if (!rootNode) {
    throw new Error('Could not find a node with attributes.type === "root" in the input tree.');
  }

  const inspectorLookup = buildInspectorLookup(accessibilityInfo);
  const focusIdSet = buildFocusIdSet(focusByHdc);
  const context = {
    inspectorLookup,
    focusIdSet,
    matchedInspectorIds: new Set(),
    matchedFocusIds: new Set()
  };

  const outputTree = transformNode(rootNode, context);
  applyInterceptedRules(outputTree);

  ensureParentDir(outputPath);
  fs.writeFileSync(outputPath, JSON.stringify(outputTree, null, 2) + '\n', 'utf8');

  const totalNodes = countNodes(outputTree);
  console.log(`Input tree: ${treePath}`);
  console.log(`Accessibility-info JSON: ${accessibilityInfoPath}`);
  console.log(`Focus-by-HDC JSON: ${focusHdcPath}`);
  if (args.root) {
    console.log(`ETS root ignored: ${path.resolve(args.root)}`);
  }
  console.log(`Processed ${totalNodes} node(s).`);
  console.log(`Inspector ID(s): ${inspectorLookup.size}; matched node(s): ${context.matchedInspectorIds.size}.`);
  console.log(`Focus ID(s): ${focusIdSet.size}; matched node(s): ${context.matchedFocusIds.size}.`);
  console.log(`Output saved to: ${outputPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
