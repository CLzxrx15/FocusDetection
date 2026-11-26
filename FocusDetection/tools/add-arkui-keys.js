#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const KEY_QUERY_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'key-query-json');

const OFFICIAL_COMPONENTS = new Set([
  'AlphabetIndexer',
  'Badge',
  'Blank',
  'Button',
  'CalendarPicker',
  'Canvas',
  'Checkbox',
  'CheckboxGroup',
  'Circle',
  'Column',
  'ColumnSplit',
  'Counter',
  'DataPanel',
  'DatePicker',
  'Divider',
  'EffectComponent',
  'Ellipse',
  'Flex',
  'FlowItem',
  'FormComponent',
  'Gauge',
  'Grid',
  'GridCol',
  'GridContainer',
  'GridItem',
  'Hyperlink',
  'Image',
  'ImageAnimator',
  'Line',
  'List',
  'ListItem',
  'ListItemGroup',
  'LoadingProgress',
  'Marquee',
  'Menu',
  'MenuItem',
  'MenuItemGroup',
  'NavDestination',
  'Navigation',
  'Navigator',
  'Panel',
  'Path',
  'PatternLock',
  'PluginComponent',
  'Polygon',
  'Polyline',
  'Progress',
  'QRCode',
  'Radio',
  'Rating',
  'Rect',
  'Refresh',
  'RelativeContainer',
  'RichEditor',
  'RichText',
  'Row',
  'RowSplit',
  'Scroll',
  'Search',
  'Select',
  'Shape',
  'Slider',
  'Span',
  'Stack',
  'Stepper',
  'StepperItem',
  'Swiper',
  'SymbolGlyph',
  'TabContent',
  'Tabs',
  'Text',
  'TextArea',
  'TextClock',
  'TextInput',
  'TextPicker',
  'TextTimer',
  'Toggle',
  'Video',
  'WaterFlow',
  'Web',
  'XComponent'
]);

function printUsage() {
  console.log('Usage: node tools/add-arkui-keys.js --root <ets-root> [--write]');
  console.log('   or: node tools/add-arkui-keys.js --root <ets-root> --find-key <key-value>');
  console.log('   or: node tools/add-arkui-keys.js --root <ets-root> --find-key <key-a> --find-key <key-b>');
  console.log('');
  console.log('Options:');
  console.log('  --root <path>   Root directory to scan recursively for .ets files.');
  console.log('  --write         Apply changes in place. Without this flag the script only reports.');
  console.log('  --find-key      Find the component that owns the given key() literal value. Can be repeated.');
  console.log('  --help          Show this help message.');
}

function parseArgs(argv) {
  const args = { write: false, findKeys: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--root') {
      args.root = argv[i + 1];
      i += 1;
      continue;
    }
    if (token === '--write') {
      args.write = true;
      continue;
    }
    if (token === '--find-key') {
      args.findKeys.push(argv[i + 1]);
      i += 1;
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

function walkEtsFiles(rootDir) {
  const files = [];
  const queue = [rootDir];
  while (queue.length > 0) {
    const current = queue.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(fullPath);
        continue;
      }
      if (entry.isFile() && fullPath.endsWith('.ets')) {
        files.push(fullPath);
      }
    }
  }
  files.sort();
  return files;
}

function isWhitespace(char) {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';
}

function isIdentifierStart(char) {
  return /[A-Za-z_$]/.test(char);
}

function isIdentifierPart(char) {
  return /[A-Za-z0-9_$]/.test(char);
}

function skipWhitespaceAndComments(source, index) {
  let cursor = index;
  while (cursor < source.length) {
    const char = source[cursor];
    const next = source[cursor + 1];
    if (isWhitespace(char)) {
      cursor += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      cursor += 2;
      while (cursor < source.length && source[cursor] !== '\n') {
        cursor += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      cursor += 2;
      while (cursor < source.length && !(source[cursor] === '*' && source[cursor + 1] === '/')) {
        cursor += 1;
      }
      cursor += 2;
      continue;
    }
    break;
  }
  return cursor;
}

function skipQuotedString(source, index, quote) {
  let cursor = index + 1;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === quote) {
      return cursor + 1;
    }
    cursor += 1;
  }
  return cursor;
}

function findMatching(source, openIndex, openChar, closeChar) {
  let depth = 1;
  let cursor = openIndex + 1;
  while (cursor < source.length) {
    const char = source[cursor];
    const next = source[cursor + 1];
    if (char === '\'' || char === '"') {
      cursor = skipQuotedString(source, cursor, char);
      continue;
    }
    if (char === '`') {
      cursor = skipTemplateLiteral(source, cursor);
      continue;
    }
    if (char === '/' && next === '/') {
      cursor += 2;
      while (cursor < source.length && source[cursor] !== '\n') {
        cursor += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      cursor += 2;
      while (cursor < source.length && !(source[cursor] === '*' && source[cursor + 1] === '/')) {
        cursor += 1;
      }
      cursor += 2;
      continue;
    }
    if (char === openChar) {
      depth += 1;
      cursor += 1;
      continue;
    }
    if (char === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return cursor;
      }
      cursor += 1;
      continue;
    }
    cursor += 1;
  }
  return -1;
}

function skipTemplateLiteral(source, index) {
  let cursor = index + 1;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '`') {
      return cursor + 1;
    }
    if (char === '$' && source[cursor + 1] === '{') {
      const expressionEnd = findMatching(source, cursor + 1, '{', '}');
      if (expressionEnd === -1) {
        return source.length;
      }
      cursor = expressionEnd + 1;
      continue;
    }
    cursor += 1;
  }
  return cursor;
}

function getLineAndColumn(source, index) {
  let line = 1;
  let column = 1;
  for (let i = 0; i < index; i += 1) {
    if (source[i] === '\n') {
      line += 1;
      column = 1;
      continue;
    }
    column += 1;
  }
  return { line, column };
}

function canBeRegexStart(source, index) {
  let cursor = index - 1;
  while (cursor >= 0 && isWhitespace(source[cursor])) {
    cursor -= 1;
  }
  if (cursor < 0) {
    return true;
  }
  const char = source[cursor];
  return '([{=,:;!&|?+-*%^~<>'.includes(char);
}

function skipRegexLiteral(source, index) {
  let cursor = index + 1;
  let inCharset = false;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '[') {
      inCharset = true;
      cursor += 1;
      continue;
    }
    if (char === ']') {
      inCharset = false;
      cursor += 1;
      continue;
    }
    if (char === '/' && !inCharset) {
      cursor += 1;
      while (cursor < source.length && /[A-Za-z]/.test(source[cursor])) {
        cursor += 1;
      }
      return cursor;
    }
    cursor += 1;
  }
  return cursor;
}

function parseChain(source, index) {
  let cursor = index;
  let hasKey = false;
  const keyValues = [];
  while (cursor < source.length) {
    const dotIndex = skipWhitespaceAndComments(source, cursor);
    if (source[dotIndex] !== '.') {
      break;
    }
    let nameStart = dotIndex + 1;
    while (isWhitespace(source[nameStart])) {
      nameStart += 1;
    }
    if (!isIdentifierStart(source[nameStart])) {
      break;
    }
    let nameEnd = nameStart + 1;
    while (isIdentifierPart(source[nameEnd])) {
      nameEnd += 1;
    }
    const methodName = source.slice(nameStart, nameEnd);
    const argStart = skipWhitespaceAndComments(source, nameEnd);
    if (source[argStart] !== '(') {
      break;
    }
    const argEnd = findMatching(source, argStart, '(', ')');
    if (argEnd === -1) {
      break;
    }
    if (methodName === 'key') {
      hasKey = true;
      const rawArg = source.slice(argStart + 1, argEnd).trim();
      const literal = extractLiteralString(rawArg);
      keyValues.push({
        value: literal,
        rawArg,
        dotIndex
      });
    }
    cursor = argEnd + 1;
  }
  return { end: cursor, hasKey, keyValues };
}

function parseComponentExpression(source, componentStartIndex, callOpenIndex) {
  const callEnd = findMatching(source, callOpenIndex, '(', ')');
  if (callEnd === -1) {
    return null;
  }

  let cursor = skipWhitespaceAndComments(source, callEnd + 1);
  if (source[cursor] === '{') {
    const blockEnd = findMatching(source, cursor, '{', '}');
    if (blockEnd === -1) {
      return null;
    }
    cursor = blockEnd + 1;
  } else {
    cursor = callEnd + 1;
  }

  const chain = parseChain(source, cursor);
  return {
    start: componentStartIndex,
    insertPos: chain.end,
    end: chain.end,
    hasKey: chain.hasKey,
    keyValues: chain.keyValues
  };
}

function collectLiteralKeys(source, filePath) {
  const keys = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === '\'' || char === '"') {
      index = skipQuotedString(source, index, char);
      continue;
    }
    if (char === '`') {
      index = skipTemplateLiteral(source, index);
      continue;
    }
    if (char === '/' && next === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (char === '/' && canBeRegexStart(source, index)) {
      index = skipRegexLiteral(source, index);
      continue;
    }

    if (char === '.' && source.slice(index + 1, index + 4) === 'key') {
      const nameEnd = index + 4;
      const argStart = skipWhitespaceAndComments(source, nameEnd);
      if (source[argStart] === '(') {
        const argEnd = findMatching(source, argStart, '(', ')');
        if (argEnd !== -1) {
          const rawArg = source.slice(argStart + 1, argEnd).trim();
          const literal = extractLiteralString(rawArg);
          if (literal !== null) {
            const location = getLineAndColumn(source, index);
            keys.push({
              value: literal,
              filePath,
              line: location.line,
              column: location.column
            });
          }
          index = argEnd + 1;
          continue;
        }
      }
    }

    index += 1;
  }
  return keys;
}

function extractLiteralString(rawArg) {
  if (rawArg.length < 2) {
    return null;
  }
  const quote = rawArg[0];
  const endQuote = rawArg[rawArg.length - 1];
  if ((quote === '\'' || quote === '"') && endQuote === quote) {
    return rawArg.slice(1, -1);
  }
  if (quote === '`' && endQuote === '`' && !rawArg.includes('${')) {
    return rawArg.slice(1, -1);
  }
  return null;
}

function hashRelativePath(relativePath) {
  return crypto.createHash('sha1').update(relativePath).digest('hex').slice(0, 10);
}

function generateUniqueKey(relativePath, usedKeys, sequenceState) {
  const pathHash = hashRelativePath(relativePath);
  while (true) {
    sequenceState.value += 1;
    const candidate = `auto_key_${pathHash}_${String(sequenceState.value).padStart(8, '0')}`;
    if (!usedKeys.has(candidate)) {
      return candidate;
    }
  }
}

function collectComponentNodes(source) {
  const nodes = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === '\'' || char === '"') {
      index = skipQuotedString(source, index, char);
      continue;
    }
    if (char === '`') {
      index = skipTemplateLiteral(source, index);
      continue;
    }
    if (char === '/' && next === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (char === '/' && canBeRegexStart(source, index)) {
      index = skipRegexLiteral(source, index);
      continue;
    }

    if (isIdentifierStart(char)) {
      const nameStart = index;
      let nameEnd = index + 1;
      while (nameEnd < source.length && isIdentifierPart(source[nameEnd])) {
        nameEnd += 1;
      }
      const name = source.slice(nameStart, nameEnd);
      if (
        OFFICIAL_COMPONENTS.has(name) &&
        source[nameStart - 1] !== '.' &&
        source[nameStart - 1] !== '@'
      ) {
        const callOpenIndex = skipWhitespaceAndComments(source, nameEnd);
        if (source[callOpenIndex] === '(') {
          const parsed = parseComponentExpression(source, nameStart, callOpenIndex);
          if (parsed) {
            nodes.push({
              name,
              start: parsed.start,
              end: parsed.end,
              insertPos: parsed.insertPos,
              hasKey: parsed.hasKey,
              keyValues: parsed.keyValues
            });
          }
        }
      }
      index = nameEnd;
      continue;
    }

    index += 1;
  }

  return nodes;
}

function findInsertions(source, relativePath, usedKeys, sequenceState) {
  const insertions = [];
  const componentNodes = collectComponentNodes(source);

  for (const node of componentNodes) {
    if (!node.hasKey) {
      const keyValue = generateUniqueKey(relativePath, usedKeys, sequenceState);
      usedKeys.add(keyValue);
      insertions.push({
        pos: node.insertPos,
        text: `.key('${keyValue}')`
      });
    }
  }

  return insertions;
}

function applyInsertions(source, insertions) {
  if (insertions.length === 0) {
    return source;
  }
  const ordered = [...insertions].sort((left, right) => right.pos - left.pos);
  let output = source;
  for (const insertion of ordered) {
    output = output.slice(0, insertion.pos) + insertion.text + output.slice(insertion.pos);
  }
  return output;
}

function countLinesInText(text) {
  if (text.length === 0) {
    return 0;
  }
  return text.split('\n').length;
}

function sanitizeFileName(value) {
  return value.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
}

function ensureOutputDir() {
  fs.mkdirSync(KEY_QUERY_OUTPUT_DIR, { recursive: true });
}

function createFindKeyPayload(keyValue, matches, generatedAt) {
  return {
    queryKey: keyValue,
    matchCount: matches.length,
    message: matches.length === 0 ? '未找到对应代码块' : '',
    generatedAt,
    rootOutputDir: KEY_QUERY_OUTPUT_DIR,
    matches: matches.map((match) => ({
      filePath: match.filePath,
      relativePath: match.relativePath,
      componentName: match.componentName,
      startLine: match.line,
      startColumn: match.column,
      endLine: match.endLine,
      codeBlock: match.code
    }))
  };
}

function writeFindKeyJson(payload) {
  ensureOutputDir();
  const safeName = sanitizeFileName(payload.queryKey);
  const outputPath = path.join(KEY_QUERY_OUTPUT_DIR, `${safeName}.json`);
  fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return outputPath;
}

function buildBatchFileName(keyCount, generatedAt) {
  const compactTime = generatedAt
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')
    .replace('T', '_');
  return `batch_${String(keyCount).padStart(2, '0')}_keys_${compactTime}.json`;
}

function writeBatchFindKeysJson(payloads, generatedAt) {
  ensureOutputDir();
  const outputPath = path.join(
    KEY_QUERY_OUTPUT_DIR,
    buildBatchFileName(payloads.length, generatedAt)
  );
  const batchPayload = {
    queryCount: payloads.length,
    generatedAt,
    rootOutputDir: KEY_QUERY_OUTPUT_DIR,
    results: payloads
  };
  fs.writeFileSync(outputPath, JSON.stringify(batchPayload, null, 2) + '\n', 'utf8');
  return outputPath;
}

function findComponentsByKey(fileRecords, keyValue) {
  const matches = [];

  for (const file of fileRecords) {
    const componentNodes = collectComponentNodes(file.content);
    for (const node of componentNodes) {
      const matchedKey = (node.keyValues || []).find((item) => item.value === keyValue);
      if (!matchedKey) {
        continue;
      }
      const location = getLineAndColumn(file.content, node.start);
      matches.push({
        filePath: file.filePath,
        relativePath: file.relativePath,
        line: location.line,
        column: location.column,
        endLine: location.line + countLinesInText(file.content.slice(node.start, node.end)) - 1,
        componentName: node.name,
        code: file.content.slice(node.start, node.end)
      });
    }
  }

  return matches;
}

function printFindKeyResults(keyValue, matches) {
  if (matches.length === 0) {
    console.log(`Key "${keyValue}" 未找到对应代码块。`);
    return;
  }

  console.log(`Found ${matches.length} component(s) with key "${keyValue}".`);
  for (const match of matches) {
    console.log('');
    console.log(`File: ${match.filePath}`);
    console.log(`Start line: ${match.line}`);
    console.log(`End line: ${match.endLine}`);
    console.log(`Component: ${match.componentName}`);
    console.log('Code:');
    console.log(match.code);
  }
}

function uniqueNonEmptyFindKeys(findKeys) {
  const seen = new Set();
  const ordered = [];
  for (const key of findKeys) {
    if (typeof key !== 'string' || key.length === 0) {
      throw new Error('--find-key requires a non-empty value.');
    }
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  return ordered;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.root) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }
  const findKeys = uniqueNonEmptyFindKeys(args.findKeys);
  if (args.write && findKeys.length > 0) {
    throw new Error('--write and --find-key cannot be used together.');
  }

  const rootDir = path.resolve(args.root);
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Root path does not exist: ${rootDir}`);
  }
  if (!fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Root path is not a directory: ${rootDir}`);
  }

  const etsFiles = walkEtsFiles(rootDir);
  const fileRecords = etsFiles.map((filePath) => {
    const content = fs.readFileSync(filePath, 'utf8');
    const relativePath = path.relative(rootDir, filePath).split(path.sep).join('/');
    return { filePath, relativePath, content };
  });

  if (findKeys.length > 0) {
    const generatedAt = new Date().toISOString();
    const payloads = [];

    for (const keyValue of findKeys) {
      const matches = findComponentsByKey(fileRecords, keyValue);
      printFindKeyResults(keyValue, matches);
      payloads.push(createFindKeyPayload(keyValue, matches, generatedAt));
      if (findKeys.length > 1) {
        console.log('');
      }
    }

    if (payloads.length === 1) {
      const outputPath = writeFindKeyJson(payloads[0]);
      console.log(`JSON saved to: ${outputPath}`);
      return;
    }

    const outputPath = writeBatchFindKeysJson(payloads, generatedAt);
    console.log(`Batch JSON saved to: ${outputPath}`);
    return;
  }

  const usedKeys = new Set();
  const literalKeyMap = new Map();
  for (const file of fileRecords) {
    const existingKeys = collectLiteralKeys(file.content, file.filePath);
    for (const keyInfo of existingKeys) {
      usedKeys.add(keyInfo.value);
      if (!literalKeyMap.has(keyInfo.value)) {
        literalKeyMap.set(keyInfo.value, []);
      }
      literalKeyMap.get(keyInfo.value).push(keyInfo);
    }
  }

  const duplicateLiteralKeys = [...literalKeyMap.entries()]
    .filter(([, locations]) => locations.length > 1)
    .map(([value, locations]) => ({ value, locations }));

  const sequenceState = { value: 0 };
  const changedFiles = [];
  let insertedCount = 0;

  for (const file of fileRecords) {
    const insertions = findInsertions(file.content, file.relativePath, usedKeys, sequenceState);
    if (insertions.length === 0) {
      continue;
    }
    const updatedContent = applyInsertions(file.content, insertions);
    changedFiles.push({
      filePath: file.filePath,
      relativePath: file.relativePath,
      insertions: insertions.length
    });
    insertedCount += insertions.length;
    if (args.write) {
      fs.writeFileSync(file.filePath, updatedContent, 'utf8');
    }
  }

  console.log(`${args.write ? 'Applied' : 'Planned'} key insertion for ${changedFiles.length} file(s).`);
  console.log(`Scanned ${fileRecords.length} .ets file(s).`);
  console.log(`Inserted ${insertedCount} new key(s).`);

  if (changedFiles.length > 0) {
    console.log('');
    console.log('Top changed files:');
    for (const changedFile of changedFiles.slice(0, 20)) {
      console.log(`  ${changedFile.relativePath}: ${changedFile.insertions}`);
    }
    if (changedFiles.length > 20) {
      console.log(`  ... and ${changedFiles.length - 20} more file(s).`);
    }
  }

  if (duplicateLiteralKeys.length > 0) {
    console.log('');
    console.log('Warning: detected duplicate existing literal key() values:');
    for (const duplicate of duplicateLiteralKeys.slice(0, 20)) {
      const locations = duplicate.locations
        .map((location) => `${location.filePath}:${location.line}:${location.column}`)
        .join(', ');
      console.log(`  ${duplicate.value}`);
      console.log(`    ${locations}`);
    }
    if (duplicateLiteralKeys.length > 20) {
      console.log(`  ... and ${duplicateLiteralKeys.length - 20} more duplicate key value(s).`);
    }
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
