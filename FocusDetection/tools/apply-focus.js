#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'uitree-focused');

function printUsage() {
  console.log('Usage: node tools/apply-focus.js --tree <processed-ui-tree-json> [--out <output-json>] [--recompute]');
  console.log('');
  console.log('Options:');
  console.log('  --tree <path>   Input processed UI tree JSON file.');
  console.log('  --out <path>    Optional output JSON path. Defaults to ccc/uitree-focused/<name>.focus.json');
  console.log('  --recompute     Recompute focus even when attributes.focus is already boolean.');
  console.log('  --help          Show this help message.');
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--tree') {
      args.tree = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--out') {
      args.out = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--recompute') {
      args.recompute = true;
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
  return path.join(DEFAULT_OUTPUT_DIR, `${baseName}.focus.json`);
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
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

function notEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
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

function normalizeIntercepted(value) {
  if (Array.isArray(value) && value.length === 3) {
    return value.map((item) => {
      if (typeof item === 'number') {
        return item;
      }
      const parsed = Number(item);
      return Number.isFinite(parsed) ? parsed : 0;
    });
  }
  return [0, 0, 0];
}

function isTextualNode(attributes, includeDescription) {
  return (
    attributes.accessibilityLevel !== 'no' &&
    (
      notEmpty(attributes.text) ||
      notEmpty(attributes.accessibilityText) ||
      (includeDescription && notEmpty(attributes.accessibilityDescription))
    )
  );
}

function hasTextualDescendant(node, includeDescription = false) {
  const children = getChildren(node);
  for (const child of children) {
    const attributes = getAttributes(child);
    if (isTextualNode(attributes, includeDescription)) {
      return true;
    }
    if (hasTextualDescendant(child, includeDescription)) {
      return true;
    }
  }
  return false;
}

function selfFocusable(node) {
  const attributes = getAttributes(node);
  return (
    isTrueValue(attributes.clickable) ||
    isTrueValue(attributes.checked) ||
    notEmpty(attributes.text) ||
    notEmpty(attributes.accessibilityText) ||
    notEmpty(attributes.accessibilityDescription)
  );
}

function aggregateFocusable(node) {
  const attributes = getAttributes(node);
  // if (isTrueValue(attributes.accessibilityGroup) && hasTextualDescendant(node)) {
  //   return true;
  // }
  if (isTrueValue(attributes.accessibilityGroup) && (notEmpty(attributes.text) || notEmpty(attributes.accessibilityText) || notEmpty(attributes.accessibilityDescription))) {
    return true;
  }//关于截获文本，我发现在融合树的text属性中已经有系统自己提取了应该合并子树的文本内容，因此在判断accessibilityGroup时不需要再额外检查子树文本了。

  // if (isFalseValue(attributes.enabled) && hasTextualDescendant(node, true)) {
  //   return true;
  // }
  if (isFalseValue(attributes.enabled) && (notEmpty(attributes.text) || notEmpty(attributes.accessibilityText))) {
    return true;
  }//关于截获文本，我发现在融合树的text属性中已经有系统自己提取了应该合并子树的文本内容，因此在判断enabled为false时不需要再额外检查子树文本了。

  return false;
}

function focusable(node) {
  const attributes = getAttributes(node);

  if (attributes.accessibilityLevel === 'no') {
    return false;
  }

  const baseFocusable = selfFocusable(node) || aggregateFocusable(node);
  if (!baseFocusable) {
    return false;
  }

  const intercepted = normalizeIntercepted(attributes.intercepted);
  if (intercepted[0] + intercepted[1] + intercepted[2] < 1) {
    return true;
  }

  if (attributes.accessibilityLevel === 'yes' && intercepted[0] !== 1) {
    return true;
  }

  return false;
}

function applyFocus(node, options) {
  if (!node || typeof node !== 'object') {
    return;
  }

  const attributes = getAttributes(node);
  if (options.recompute || typeof attributes.focus !== 'boolean') {
    attributes.focus = focusable(node);
  }

  for (const child of getChildren(node)) {
    applyFocus(child, options);
  }
}

function countFocusNodes(node) {
  if (!node || typeof node !== 'object') {
    return { total: 0, focusTrue: 0 };
  }

  let total = 1;
  let focusTrue = getAttributes(node).focus === true ? 1 : 0;
  for (const child of getChildren(node)) {
    const childStats = countFocusNodes(child);
    total += childStats.total;
    focusTrue += childStats.focusTrue;
  }
  return { total, focusTrue };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.tree) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const treePath = path.resolve(args.tree);
  const outputPath = path.resolve(args.out || defaultOutputPath(treePath));

  if (!fs.existsSync(treePath)) {
    throw new Error(`Input tree does not exist: ${treePath}`);
  }
  if (!fs.statSync(treePath).isFile()) {
    throw new Error(`Input tree is not a file: ${treePath}`);
  }

  const tree = JSON.parse(fs.readFileSync(treePath, 'utf8'));
  applyFocus(tree, { recompute: Boolean(args.recompute) });

  ensureParentDir(outputPath);
  fs.writeFileSync(outputPath, JSON.stringify(tree, null, 2) + '\n', 'utf8');

  const stats = countFocusNodes(tree);
  console.log(`Input tree: ${treePath}`);
  console.log(`Mode: ${args.recompute ? 'recomputed focus rules' : 'preserved existing boolean focus when present'}.`);
  console.log(`Processed ${stats.total} node(s).`);
  console.log(`Focusable node(s): ${stats.focusTrue}.`);
  console.log(`Output saved to: ${outputPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
