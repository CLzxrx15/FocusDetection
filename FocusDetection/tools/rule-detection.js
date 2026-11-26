#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { defaultFocusHdcPath, detectPenetration } = require('./detect-focus-penetration.js');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'rule-detection');
const ISSUE_RULE_IDS = ['R4-B', 'R1', 'R2', 'R3', 'R4-A'];
const SUSPICION_RULE_IDS = ['R5-A', 'R5-B', 'R5-C', 'R5-D', 'R6-A', 'R7-A', 'R7-B', 'R7-C'];
const FOCUS_PENETRATION_COMMENT = '页面弹出操作弹窗 / 浮层后，底层的主页面组件仍处于可聚焦状态，屏幕阅读器会在弹窗组件和底层组件之间随机切换焦点，导致交互逻辑混乱';

let meaningfulCharPattern;
try {
  meaningfulCharPattern = new RegExp('[\\p{L}\\p{N}]', 'u');
} catch (error) {
  meaningfulCharPattern = /[A-Za-z0-9]/;
}

function printUsage() {
  console.log('Usage: node tools/rule-detection.js --tree <processed-ui-tree-json> [--focus-hdc <json>] [--out <output-json>]');
  console.log('');
  console.log('Options:');
  console.log('  --tree <path>       Input processed UI tree JSON with attributes.focus.');
  console.log('  --focus-hdc <path>  Optional HDC focus-order JSON. Defaults to ccc/focusByHdc/<tree-name>.json.');
  console.log('  --out <path>        Optional output JSON path. Defaults to ccc/rule-detection/<name>.rules.json');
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
    if (token === '--out') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --out.');
      }
      args.out = argv[index + 1];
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
  return path.join(DEFAULT_OUTPUT_DIR, `${baseName}.rules.json`);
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

function normalizeString(value) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function normalizeLowerString(value) {
  return normalizeString(value).toLowerCase();
}

function isTrueValue(value) {
  if (value === true) {
    return true;
  }
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

function hasFocusValue(value) {
  return value === true || isTrueValue(value);
}

function normalizeIntercepted(value) {
  if (!Array.isArray(value)) {
    return [0, 0, 0];
  }

  return [0, 1, 2].map((index) => {
    const item = value[index];
    if (typeof item === 'number') {
      return item;
    }
    const parsed = Number(item);
    return Number.isFinite(parsed) ? parsed : 0;
  });
}

function hasMeaningfulChar(text) {
  return meaningfulCharPattern.test(text);
}

function hasR5ATextLike(attributes) {
  return (
    normalizeString(attributes.text) !== '' ||
    normalizeString(attributes.accessibilityText) !== '' ||
    normalizeString(attributes.originalText) !== '' ||
    normalizeString(attributes.accessibilityDescription) !== ''
  );
}

function countR5ATextDescendants(node, skipClickableBranches) {
  let count = 0;

  function dfs(current) {
    for (const child of getChildren(current)) {
      const childAttributes = getAttributes(child);
      if (skipClickableBranches && isTrueValue(childAttributes.clickable)) {
        continue;
      }
      if (hasR5ATextLike(childAttributes)) {
        count += 1;
      }
      dfs(child);
    }
  }

  dfs(node);
  return count;
}

function getDescendants12(node, skipClickableBranches = false) {
  const result = [];

  for (const child of getChildren(node)) {
    const childAttributes = getAttributes(child);
    if (skipClickableBranches && isTrueValue(childAttributes.clickable)) {
      continue;
    }
    result.push(child);
    for (const grandchild of getChildren(child)) {
      const grandchildAttributes = getAttributes(grandchild);
      if (skipClickableBranches && isTrueValue(grandchildAttributes.clickable)) {
        continue;
      }
      result.push(grandchild);
    }
  }

  return result;
}

function recordFinding(node, ruleId, problemType, comment, extra = {}) {
  const attributes = getAttributes(node);
  return {
    accessibilityId: normalizeString(attributes.accessibilityId),
    key: normalizeString(attributes.key),
    type: normalizeString(attributes.type),
    hierarchy: normalizeString(attributes.hierarchy),
    bounds: normalizeString(attributes.bounds),
    origBounds: normalizeString(attributes.origBounds),
    ruleId,
    problemType,
    comment,
    ...extra
  };
}

function sanitizeFindingIdPart(value) {
  const normalized = normalizeString(value);
  return (normalized || 'unknown')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_.:-]/g, '_');
}

function fallbackFindingNodeSignature(finding) {
  const key = normalizeString(finding.key);
  if (key) {
    return `key_${key}`;
  }
  const signature = [
    normalizeString(finding.type),
    normalizeString(finding.bounds),
    normalizeString(finding.origBounds)
  ].join('|');
  const digest = crypto.createHash('sha1').update(signature || 'unknown-node').digest('hex').slice(0, 12);
  return `node_${digest}`;
}

function attachFindingIds(findings, usedFindingIds) {
  return findings.map((finding) => {
    const nodeId = normalizeString(finding.accessibilityId);
    const nodeIdentity = nodeId || fallbackFindingNodeSignature(finding);
    const baseFindingId = `${sanitizeFindingIdPart(finding.ruleId)}:${sanitizeFindingIdPart(nodeIdentity)}`;
    const nextCount = (usedFindingIds.get(baseFindingId) || 0) + 1;
    usedFindingIds.set(baseFindingId, nextCount);
    const findingId = nextCount === 1 ? baseFindingId : `${baseFindingId}#${nextCount}`;
    return {
      findingId,
      nodeId,
      ...finding
    };
  });
}

function classifyIssue(node, context = {}) {
  const attributes = getAttributes(node);
  const accessibilityId = normalizeString(attributes.accessibilityId);
  const penetrationIssue = context.penetrationIssueById && context.penetrationIssueById.get(accessibilityId);

  if (penetrationIssue) {
    return recordFinding(
      node,
      'R4-B',
      '焦点穿透',
      FOCUS_PENETRATION_COMMENT,
      {
        penetration: penetrationIssue
      }
    );
  }

  const clickable = isTrueValue(attributes.clickable);
  const checkable = isTrueValue(attributes.checkable);

  const text = normalizeString(attributes.text);
  const accessibilityText = normalizeString(attributes.accessibilityText);
  const accessibilityDescription = normalizeString(attributes.accessibilityDescription);
  const originalText = normalizeString(attributes.originalText);
  const accessibilityLevel = normalizeString(attributes.accessibilityLevel);

  const hasText = (
    text !== '' ||
    accessibilityText !== '' ||
    accessibilityDescription !== '' ||
    originalText !== ''
  );
  const interactive = clickable || checkable;

  const intercepted = normalizeIntercepted(attributes.intercepted);
  const hasInterception = intercepted.includes(1);
  const interceptByEnabledFalse = intercepted[0] === 1;
  const interceptByGroup = intercepted[1] === 1;
  const interceptByParentClickable = intercepted[2] === 1;

  if ((interactive || hasText ) && accessibilityLevel === 'no') {
    return recordFinding(
      node,
      'R1',
      '焦点缺失',
      '具有交互性组件不应进行无障碍屏蔽,这会导致视障用户无法感知到这个组件的存在，如果不想让交互组件交互，推荐组件单独使用.enabled(false)属性'
    );
  }

  if (interceptByGroup && interactive && accessibilityLevel !== 'yes') {
    return recordFinding(
      node,
      'R2',
      '焦点缺失',
      '祖、父节点"accessibilityGroup": "true"截获了具有交互属性的组件，具有交互性组件不应进行无障碍屏蔽,不然视障用户无法感知到这个组件的存在，如果不想让交互组件交互，推荐组件单独使用.enabled(false)属性'
    );
  }

  if (interceptByEnabledFalse && clickable && text === '' && accessibilityText === '' && accessibilityDescription === '') {
    return recordFinding(
      node,
      'R3',
      '焦点缺失',
      '祖、父节点"enabled":"false"截获了具有交互属性的组件，具有交互性组件不应进行无障碍屏蔽,不然视障用户无法感知到这个组件的存在，如果不想让交互组件交互，推荐组件单独使用.enabled(false)属性'
    );
  }

  if ((interceptByGroup || interceptByParentClickable) && hasText && accessibilityLevel === 'yes' && !clickable && !checkable) {
    return recordFinding(
      node,
      'R4-A',
      '焦点冗余',
      '祖、父节点已经将该子组件的文本截取，该子组件无交互动作，若将该组件重新暴露，可能带来语义重复'
    );
  }

  return null;
}

function analyzeSuspiciousNode(node) {
  const results = [];
  const attributes = getAttributes(node);

  const focus = hasFocusValue(attributes.focus);
  const clickable = isTrueValue(attributes.clickable);
  const checkable = isTrueValue(attributes.checkable);
  const group = isTrueValue(attributes.accessibilityGroup);

  const text = normalizeString(attributes.text);
  const originalText = normalizeString(attributes.originalText);
  const accessibilityText = normalizeString(attributes.accessibilityText);
  const accessibilityDescription = normalizeString(attributes.accessibilityDescription);
  const nodeType = normalizeLowerString(attributes.type);
  const intercepted = normalizeIntercepted(attributes.intercepted);
  const interceptedSum = intercepted[0] + intercepted[1] + intercepted[2];

  const children1 = getChildren(node);
  const groupTextDescendantCount = group ? countR5ATextDescendants(node, false) : 0;
  const clickableTextDescendantCount = clickable ? countR5ATextDescendants(node, true) : 0;

  if (
    focus &&
    accessibilityText === '' &&
    accessibilityDescription === '' &&
    (
      (group && groupTextDescendantCount >= 2) ||
      (clickable && clickableTextDescendantCount >= 2)
    )
  ) {
    results.push(recordFinding(
      node,
      'R5-A',
      '文本聚合边界可疑',
      '如果子组件的text语义不连续或连续朗读文本内容过长，父组件属于焦点冗余，子组件属于焦点缺失。'
    ));
  }

  let countDiscreteTextFocusChildren = 0;
  for (const child of children1) {
    const childAttributes = getAttributes(child);
    const childFocus = hasFocusValue(childAttributes.focus);
    const childClickable = isTrueValue(childAttributes.clickable);
    const hasAnyTextLike = (
      normalizeString(childAttributes.text) !== '' ||
      normalizeString(childAttributes.accessibilityText) !== '' ||
      normalizeString(childAttributes.accessibilityDescription) !== ''
    );

    if (hasAnyTextLike && childFocus && !childClickable) {
      countDiscreteTextFocusChildren += 1;
    }
  }

  if (
    !focus &&
    !group &&
    !clickable &&
    countDiscreteTextFocusChildren >= 2
  ) {
    results.push(recordFinding(
      node,
      'R5-B',
      '文本聚合边界可疑',
      '如果多个相邻文本节点共同表达一个连续语义单元，而被拆分为多个独立焦点，则可能造成焦点冗余。'
    ));
  }

  if (
    nodeType === 'text' &&
    focus &&
    !clickable &&
    accessibilityText === '' &&
    accessibilityDescription === '' &&
    !hasMeaningfulChar(text)
  ) {
    results.push(recordFinding(
      node,
      'R5-C',
      '装饰性文本误参与焦点',
      '如果在UI界面中不带来具体语义、没有点击交互功能，那么子组件就是装饰性元素。'
    ));
  }

  if (
    focus &&
    !clickable &&
    text === '' &&
    originalText === '' &&
    (accessibilityText !== '' || accessibilityDescription !== '')
  ) {
    results.push(recordFinding(
      node,
      'R5-D',
      '语义属性诱导的额外焦点可疑',
      '如果语义属性用在了本不该独立获焦的装饰性、结构性、布局性组件上，诱导出额外焦点。'
    ));
  }

  const descendants12 = getDescendants12(node);
  let clickableDescCount = 0;
  for (const descendant of descendants12) {
    if (isTrueValue(getAttributes(descendant).clickable) && isTrueValue(getAttributes(descendant).focus)) {
      clickableDescCount += 1;
    }
  }

  if (
    clickable &&
    focus &&
    (accessibilityText === '' && accessibilityDescription === '') &&
    clickableDescCount >= 1
  ) {
    results.push(recordFinding(
      node,
      'R6-A',
      '父子嵌套交互可疑',
      '如果容器组件和子组件的交互效果一致（如.onClick属性内部一致），屏幕朗读会依次给容器组件和子组件焦点，但他们交互效果一致。'
    ));
  }

  if (
    nodeType === 'image' &&
    focus &&
    accessibilityText === '' &&
    accessibilityDescription === ''
  ) {
    results.push(recordFinding(
      node,
      'R7-A',
      '图文拆分交互可疑',
      'image本身可点击，自身却没有无障碍语义，如果图片语义和周围某个text组件的文本内容高度相关，应该把交互能力传递给合适的容器组件。'
    ));
  }

  const r7BDescendants12 = getDescendants12(node, true);
  const imageNodes = [];
  const textNodes = [];
  for (const descendant of r7BDescendants12) {
    const descendantAttributes = getAttributes(descendant);
    const descendantType = normalizeLowerString(descendantAttributes.type);
    if (descendantType === 'image') {
      imageNodes.push(descendant);
    } else if (descendantType === 'text') {
      textNodes.push(descendant);
    }
  }

  if (imageNodes.length >= 1 && textNodes.length >= 1) {
    const emptyImageNode = imageNodes.find((imageNode) => {
      const imageAttributes = getAttributes(imageNode);
      return (
        normalizeString(imageAttributes.accessibilityText) === '' &&
        !isTrueValue(imageAttributes.clickable)
      );
    });
    const textNodeWithContent = textNodes.find((textNode) => {
      const textAttributes = getAttributes(textNode);
      return (
        normalizeString(textAttributes.text) !== '' &&
        !isTrueValue(textAttributes.clickable)
      );
    });

    if (
      clickable &&
      focus &&
      accessibilityText === '' &&
      emptyImageNode &&
      textNodeWithContent
    ) {
      results.push(recordFinding(
        node,
        'R7-B',
        '图文合并交互可疑',
        '如果容器组件的交互逻辑是图片语义高度相关的，与text组件的文本内容无关，容器节点属于焦点冗余。'
      ));
    }
  }

  if (
    nodeType === 'image' &&
    !focus &&
    !clickable &&
    !checkable &&
    accessibilityText === '' &&
    accessibilityDescription === '' &&
    text === '' &&
    originalText === '' &&
    interceptedSum < 1
  ) {
    results.push(recordFinding(
      node,
      'R7-C',
      '内容性图像未暴露可疑',
      'image 组件没有交互属性，也缺少 accessibilityText/accessibilityDescription，导致其无法形成独立无障碍焦点。若该图片承载了非装饰性语义，视障用户将无法感知该图像内容。'
    ));
  }

  return results;
}

function collectSubtreeIds(node, idSet) {
  if (!node || typeof node !== 'object') {
    return;
  }
  const id = normalizeString(getAttributes(node).accessibilityId);
  if (id) {
    idSet.add(id);
  }
  for (const child of getChildren(node)) {
    collectSubtreeIds(child, idSet);
  }
}

function buildIdNodeMap(root) {
  const map = new Map();
  function dfs(node) {
    if (!node || typeof node !== 'object') {
      return;
    }
    const id = normalizeString(getAttributes(node).accessibilityId);
    if (id && !map.has(id)) {
      map.set(id, node);
    }
    for (const child of getChildren(node)) {
      dfs(child);
    }
  }
  dfs(root);
  return map;
}

function loadFocusPenetrationContext(root, options = {}) {
  const context = {
    focusPenetration: {
      enabled: false,
      focusByHdcPath: '',
      overlayContextCount: 0,
      penetratedFocusCount: 0,
      skippedSuspicionRootCount: 0,
      warning: ''
    },
    penetrationIssueById: new Map(),
    skipSuspicionIds: new Set()
  };

  const treePath = options.treePath;
  if (!treePath) {
    context.focusPenetration.warning = 'Tree path is unavailable; focus penetration detection skipped.';
    return context;
  }

  const focusHdcPath = path.resolve(options.focusHdcPath || defaultFocusHdcPath(treePath));
  context.focusPenetration.focusByHdcPath = focusHdcPath;
  if (!fs.existsSync(focusHdcPath)) {
    context.focusPenetration.warning = `Focus-by-HDC JSON does not exist: ${focusHdcPath}`;
    return context;
  }

  try {
    const focusByHdc = JSON.parse(fs.readFileSync(focusHdcPath, 'utf8'));
    const detection = detectPenetration(root, focusByHdc);
    const idNodeMap = buildIdNodeMap(root);
    const skippedRootIds = new Set();

    for (const focus of detection.penetratedFocuses) {
      context.penetrationIssueById.set(focus.accessibilityId, {
        order: focus.order,
        overlayRoot: focus.overlayRoot,
        lowerLayerRoot: focus.lowerLayerRoot,
        stackRoot: focus.stackRoot,
        boundary: focus.boundary,
        reason: focus.reason
      });
      const lowerLayerRootId = normalizeString(focus.lowerLayerRoot && focus.lowerLayerRoot.accessibilityId);
      if (lowerLayerRootId) {
        skippedRootIds.add(lowerLayerRootId);
      }
    }

    for (const rootId of skippedRootIds) {
      const subtreeRoot = idNodeMap.get(rootId);
      if (subtreeRoot) {
        collectSubtreeIds(subtreeRoot, context.skipSuspicionIds);
      }
    }

    context.focusPenetration.enabled = true;
    context.focusPenetration.overlayContextCount = detection.contexts.length;
    context.focusPenetration.penetratedFocusCount = detection.penetratedFocuses.length;
    context.focusPenetration.skippedSuspicionRootCount = skippedRootIds.size;
  } catch (error) {
    context.focusPenetration.warning = `Focus penetration detection failed: ${error instanceof Error ? error.message : String(error)}`;
  }

  return context;
}

function detectFindings(root, options = {}) {
  const context = loadFocusPenetrationContext(root, options);
  const issues = [];
  const suspicions = [];

  function dfs(node) {
    if (!node || typeof node !== 'object') {
      return;
    }

    const issue = classifyIssue(node, context);
    if (issue !== null) {
      issues.push(issue);
    }

    const accessibilityId = normalizeString(getAttributes(node).accessibilityId);
    if (!context.skipSuspicionIds.has(accessibilityId)) {
      suspicions.push(...analyzeSuspiciousNode(node));
    }

    for (const child of getChildren(node)) {
      dfs(child);
    }
  }

  dfs(root);
  const usedFindingIds = new Map();
  return {
    issues: attachFindingIds(issues, usedFindingIds),
    suspicions: attachFindingIds(suspicions, usedFindingIds),
    focusPenetration: context.focusPenetration
  };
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

function buildRuleCounts(findings, ruleIds) {
  const counts = Object.fromEntries(ruleIds.map((ruleId) => [ruleId, 0]));
  for (const finding of findings) {
    if (Object.prototype.hasOwnProperty.call(counts, finding.ruleId)) {
      counts[finding.ruleId] += 1;
    }
  }
  return counts;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.tree) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const treePath = path.resolve(args.tree);
  const outputPath = path.resolve(args.out || defaultOutputPath(treePath));
  const focusHdcPath = args.focusHdc ? path.resolve(args.focusHdc) : defaultFocusHdcPath(treePath);

  if (!fs.existsSync(treePath)) {
    throw new Error(`Input tree does not exist: ${treePath}`);
  }
  if (!fs.statSync(treePath).isFile()) {
    throw new Error(`Input tree is not a file: ${treePath}`);
  }

  const tree = JSON.parse(fs.readFileSync(treePath, 'utf8'));
  const { issues, suspicions, focusPenetration } = detectFindings(tree, { treePath, focusHdcPath });
  const totalNodes = countNodes(tree);
  const issueRuleCounts = buildRuleCounts(issues, ISSUE_RULE_IDS);
  const suspicionRuleCounts = buildRuleCounts(suspicions, SUSPICION_RULE_IDS);
  const result = {
    inputTree: treePath,
    summary: {
      totalNodes,
      issueCount: issues.length,
      ruleCounts: issueRuleCounts,
      issueRuleCounts,
      focusPenetration,
      suspicionCount: suspicions.length,
      suspicionRuleCounts
    },
    issues,
    suspicions
  };

  ensureParentDir(outputPath);
  fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + '\n', 'utf8');

  console.log(`Input tree: ${treePath}`);
  console.log(`Focus-by-HDC JSON: ${focusHdcPath}`);
  console.log(`Processed ${totalNodes} node(s).`);
  console.log(`Detected ${issues.length} issue(s).`);
  for (const ruleId of ISSUE_RULE_IDS) {
    console.log(`${ruleId}: ${issueRuleCounts[ruleId]}.`);
  }
  if (focusPenetration.warning) {
    console.log(`Focus penetration warning: ${focusPenetration.warning}`);
  } else {
    console.log(`Focus penetration contexts: ${focusPenetration.overlayContextCount}.`);
    console.log(`Focus penetration issue(s): ${focusPenetration.penetratedFocusCount}.`);
    console.log(`Focus penetration skipped suspicion root(s): ${focusPenetration.skippedSuspicionRootCount}.`);
  }
  console.log(`Detected ${suspicions.length} suspicion(s).`);
  for (const ruleId of SUSPICION_RULE_IDS) {
    console.log(`${ruleId}: ${suspicionRuleCounts[ruleId]}.`);
  }
  console.log(`Output saved to: ${outputPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
