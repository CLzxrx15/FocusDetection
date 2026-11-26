#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const FOCUS_BY_HDC_DIR = path.join(WORKSPACE_ROOT, 'focusByHdc');
const DEFAULT_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'focus-penetration');

function printUsage() {
  console.log('Usage: node tools/detect-focus-penetration.js --tree <processed-ui-tree-json> [--focus-hdc <json>] [--out <json>]');
  console.log('');
  console.log('Options:');
  console.log('  --tree <path>       Processed UI tree JSON with attributes.focus.');
  console.log('  --focus-hdc <path>  Optional HDC focus-order JSON. Defaults to ccc/focusByHdc/<tree-name>.json.');
  console.log('  --out <path>        Optional output JSON path. Defaults to ccc/focus-penetration/<tree-name>.focus-penetration.json.');
  console.log('  --help              Show this help message.');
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
    if (token === '--focus-hdc') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --focus-hdc.');
      }
      args.focusHdc = argv[index + 1];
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

function ensureFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} does not exist: ${filePath}`);
  }
  if (!fs.statSync(filePath).isFile()) {
    throw new Error(`${label} is not a file: ${filePath}`);
  }
}

function readJson(filePath, label) {
  ensureFile(filePath, label);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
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

function defaultFocusHdcPath(treePath) {
  return path.join(FOCUS_BY_HDC_DIR, `${treeStem(treePath)}.json`);
}

function defaultOutputPath(treePath) {
  const baseName = path.basename(treePath, path.extname(treePath));
  return path.join(DEFAULT_OUTPUT_DIR, `${baseName}.focus-penetration.json`);
}

function attrs(node) {
  return node && typeof node === 'object' && node.attributes && typeof node.attributes === 'object'
    ? node.attributes
    : {};
}

function childrenOf(node) {
  return node && typeof node === 'object' && Array.isArray(node.children)
    ? node.children
    : [];
}

function normalizeId(value) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function isTrueValue(value) {
  return value === true || String(value).trim().toLowerCase() === 'true';
}

function parseBounds(value) {
  const match = String(value || '').match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/);
  if (!match) {
    return null;
  }
  const left = Number(match[1]);
  const top = Number(match[2]);
  const right = Number(match[3]);
  const bottom = Number(match[4]);
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
    return null;
  }
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    area: (right - left) * (bottom - top)
  };
}

function boundsOverlapRatio(a, b) {
  if (!a || !b) {
    return 0;
  }
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) {
    return 0;
  }
  const overlap = (right - left) * (bottom - top);
  return overlap / Math.min(a.area, b.area);
}

function buildIndex(root) {
  const rows = [];
  const byId = new Map();
  const byNode = new Map();

  function visit(node, parent, pathNodes, siblingIndex) {
    const attributes = attrs(node);
    const id = normalizeId(attributes.accessibilityId);
    const row = {
      node,
      id,
      parent,
      pathNodes: pathNodes.concat(node),
      siblingIndex,
      attributes,
      bounds: parseBounds(attributes.bounds)
    };
    rows.push(row);
    byNode.set(node, row);
    if (id && !byId.has(id)) {
      byId.set(id, row);
    }
    childrenOf(node).forEach((child, index) => visit(child, node, row.pathNodes, index));
  }

  visit(root, null, [], 0);
  for (const row of rows) {
    row.pathRows = row.pathNodes.map((node) => byNode.get(node));
  }
  return { rows, byId, byNode };
}

function focusSequence(focusByHdc) {
  const raw = Array.isArray(focusByHdc.accessibilityIdSequence)
    ? focusByHdc.accessibilityIdSequence.map(normalizeId).filter(Boolean)
    : [];
  if (raw.length > 1 && raw.slice(0, -1).includes(raw[raw.length - 1])) {
    return raw.slice(0, -1);
  }
  return raw;
}

function childUnderAncestor(row, ancestorNode) {
  const path = row.pathRows;
  const index = path.findIndex((item) => item.node === ancestorNode);
  if (index < 0 || index + 1 >= path.length) {
    return null;
  }
  return path[index + 1];
}

function lowestCommonAncestor(rowA, rowB) {
  const pathA = rowA.pathRows;
  const pathB = rowB.pathRows;
  let last = null;
  const length = Math.min(pathA.length, pathB.length);
  for (let index = 0; index < length; index += 1) {
    if (pathA[index].node !== pathB[index].node) {
      break;
    }
    last = pathA[index];
  }
  return last;
}

function countDescendants(row) {
  let total = 0;
  function visit(node) {
    total += 1;
    for (const child of childrenOf(node)) {
      visit(child);
    }
  }
  visit(row.node);
  return total - 1;
}

function countFocusableDescendants(row, idSet) {
  let total = 0;
  function visit(node) {
    const id = normalizeId(attrs(node).accessibilityId);
    if (idSet.has(id)) {
      total += 1;
    }
    for (const child of childrenOf(node)) {
      visit(child);
    }
  }
  visit(row.node);
  return total;
}

function classifyBranch(row, rootBounds, hdcFocusIdSet) {
  const attributes = row.attributes;
  const descendantCount = countDescendants(row);
  const focusableCount = countFocusableDescendants(row, hdcFocusIdSet);
  const hasText = normalizeId(attributes.text) || normalizeId(attributes.accessibilityText) || normalizeId(attributes.accessibilityDescription);
  const rootOverlap = boundsOverlapRatio(row.bounds, rootBounds);
  const isEmptyFullScreenClickable = (
    isTrueValue(attributes.clickable) &&
    !hasText &&
    descendantCount === 0 &&
    row.bounds &&
    rootOverlap > 0.8
  );

  if (isEmptyFullScreenClickable) {
    return 'backdrop';
  }
  if (descendantCount >= 5 || focusableCount >= 2 || isTrueValue(attributes.scrollable)) {
    return 'baseContent';
  }
  return 'otherLowerLayer';
}

function nodeSummary(row) {
  return {
    accessibilityId: row.id,
    type: row.attributes.type || '',
    key: row.attributes.key || '',
    text: row.attributes.text || '',
    bounds: row.attributes.bounds || '',
    clickable: row.attributes.clickable,
    accessibilityGroup: row.attributes.accessibilityGroup,
    focus: row.attributes.focus
  };
}

function detectPenetration(root, focusByHdc) {
  const index = buildIndex(root);
  const sequence = focusSequence(focusByHdc);
  const focusIdSet = new Set(sequence);
  const sequenceRows = sequence
    .map((id, indexInSequence) => {
      const row = index.byId.get(id);
      return row ? { id, row, order: indexInSequence + 1 } : { id, row: null, order: indexInSequence + 1 };
    })
    .filter((item) => item.row);
  const rootBounds = parseBounds(attrs(root).bounds);

  const contexts = [];
  for (let indexInSequence = 0; indexInSequence < sequenceRows.length - 1; indexInSequence += 1) {
    const from = sequenceRows[indexInSequence];
    const to = sequenceRows[indexInSequence + 1];
    const lca = lowestCommonAncestor(from.row, to.row);
    if (!lca) {
      continue;
    }
    const fromBranch = childUnderAncestor(from.row, lca.node);
    const toBranch = childUnderAncestor(to.row, lca.node);
    if (!fromBranch || !toBranch || fromBranch.node === toBranch.node) {
      continue;
    }
    const overlap = boundsOverlapRatio(fromBranch.bounds, toBranch.bounds);
    const lowerZSwitch = fromBranch.siblingIndex > toBranch.siblingIndex;
    if (!lowerZSwitch || overlap < 0.5) {
      continue;
    }
    const previousContext = contexts[contexts.length - 1];
    if (previousContext && previousContext.overlayRoot.node === fromBranch.node && previousContext.stackRoot.node === lca.node) {
      continue;
    }
    contexts.push({
      stackRoot: lca,
      overlayRoot: fromBranch,
      firstLowerLayerRoot: toBranch,
      boundary: {
        fromOrder: from.order,
        fromAccessibilityId: from.id,
        toOrder: to.order,
        toAccessibilityId: to.id
      },
      overlapRatio: overlap
    });
  }

  const penetratedFocuses = [];
  const outsideOverlayFocuses = [];
  for (const context of contexts) {
    const overlayIndex = context.overlayRoot.siblingIndex;
    const boundaryOrder = context.boundary.toOrder;
    for (const item of sequenceRows) {
      if (item.order < boundaryOrder) {
        continue;
      }
      const branch = childUnderAncestor(item.row, context.stackRoot.node);
      if (!branch || branch.node === context.overlayRoot.node || branch.siblingIndex >= overlayIndex) {
        continue;
      }
      const category = classifyBranch(branch, rootBounds, focusIdSet);
      const record = {
        order: item.order,
        accessibilityId: item.id,
        node: nodeSummary(item.row),
        lowerLayerRoot: {
          ...nodeSummary(branch),
          category
        },
        overlayRoot: nodeSummary(context.overlayRoot),
        stackRoot: nodeSummary(context.stackRoot),
        boundary: context.boundary,
        reason: category === 'baseContent'
          ? 'Focus moved from a higher z-order overlay branch to a lower z-order base-content branch under the same stack.'
          : 'Focus moved outside the overlay branch into another lower z-order sibling under the same stack.'
      };
      if (category === 'baseContent') {
        penetratedFocuses.push(record);
      } else {
        outsideOverlayFocuses.push(record);
      }
    }
  }

  return {
    sequence,
    contexts,
    penetratedFocuses,
    outsideOverlayFocuses
  };
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.tree) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const treePath = path.resolve(args.tree);
  const focusHdcPath = path.resolve(args.focusHdc || defaultFocusHdcPath(treePath));
  const outputPath = path.resolve(args.out || defaultOutputPath(treePath));
  const tree = readJson(treePath, 'Processed tree JSON');
  const focusByHdc = readJson(focusHdcPath, 'Focus-by-HDC JSON');
  const detection = detectPenetration(tree, focusByHdc);
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    input: {
      tree: treePath,
      focusByHdc: focusHdcPath
    },
    summary: {
      focusSequenceLength: detection.sequence.length,
      overlayContextCount: detection.contexts.length,
      penetratedFocusCount: detection.penetratedFocuses.length,
      outsideOverlayFocusCount: detection.outsideOverlayFocuses.length
    },
    overlayContexts: detection.contexts.map((context) => ({
      stackRoot: nodeSummary(context.stackRoot),
      overlayRoot: nodeSummary(context.overlayRoot),
      firstLowerLayerRoot: nodeSummary(context.firstLowerLayerRoot),
      boundary: context.boundary,
      overlapRatio: Number(context.overlapRatio.toFixed(3))
    })),
    penetratedFocuses: detection.penetratedFocuses,
    outsideOverlayFocuses: detection.outsideOverlayFocuses
  };

  ensureParentDir(outputPath);
  fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`Input tree: ${treePath}`);
  console.log(`Focus-by-HDC JSON: ${focusHdcPath}`);
  console.log(`Focus sequence length: ${output.summary.focusSequenceLength}`);
  console.log(`Overlay context(s): ${output.summary.overlayContextCount}`);
  console.log(`Penetrated focus(es): ${output.summary.penetratedFocusCount}`);
  console.log(`Outside-overlay focus(es): ${output.summary.outsideOverlayFocusCount}`);
  console.log(`Output saved to: ${outputPath}`);
}

module.exports = {
  defaultFocusHdcPath,
  detectPenetration,
  nodeSummary
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
