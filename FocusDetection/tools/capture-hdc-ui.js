#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const IMAGE_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'images');
const UITREE_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'uitree');
const FOCUS_BY_HDC_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'focusByHdc');
const ACCESSIBILITY_INFO_OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'accessibilityInfo');
const DEVICE_TMP_DIR = '/data/local/tmp';
const DEFAULT_FOCUS_MAX_FLINGS = 150;
const DEFAULT_FOCUS_EVENT_TIMEOUT_MS = 3000;
const REPEATED_FOCUS_PROMPT_TIMEOUT_MS = 5000;
const HILOG_READY_DELAY_MS = 700;
const HILOG_EVENT_IDLE_MS = 500;
const HILOG_ARGS = ['shell', 'hilog', '-T', 'AceAccessibility'];
const FOCUS_FLING_ARGS = ['shell', 'uitest', 'uiInput', 'fling', '250', '1200', '950', '1200', '5000'];
const ACCESSIBILITY_EVENT_NAMES = {
  32768: 'focusGained',
  65536: 'focusLost'
};

function printUsage() {
  console.log('Usage: node tools/capture-hdc-ui.js [--device <target-id>] [--prefix <name>] [--focus-max-flings <n>] [--focus-event-timeout-ms <ms>] [--skip-focus-hdc] [--skip-accessibility-info]');
  console.log('');
  console.log('Capture a HarmonyOS UI tree JSON, screenshot, accessibility focus order, and inspector accessibility info via hdc.');
  console.log('');
  console.log('Options:');
  console.log('  --device <id>                  Optional target device id. If omitted, the script auto-selects the only connected target.');
  console.log('  --prefix <name>                Optional output file prefix. Defaults to ui_<YYYYMMDD>_<HHmmss>_<nnn>.');
  console.log(`  --focus-max-flings <n>         Optional maximum fling count for focus-order capture. Defaults to ${DEFAULT_FOCUS_MAX_FLINGS}.`);
  console.log(`  --focus-event-timeout-ms <ms>  Optional wait after each fling for focus events. Defaults to ${DEFAULT_FOCUS_EVENT_TIMEOUT_MS}.`);
  console.log('  --skip-focus-hdc               Skip focus-order capture.');
  console.log('  --skip-accessibility-info      Skip hidumper inspector accessibility-info capture.');
  console.log('  --help                         Show this help message.');
  console.log('');
  console.log('Output:');
  console.log(`  UI tree JSON -> ${UITREE_OUTPUT_DIR}`);
  console.log(`  Screenshot   -> ${IMAGE_OUTPUT_DIR}`);
  console.log(`  Focus order  -> ${FOCUS_BY_HDC_OUTPUT_DIR}`);
  console.log(`  Accessibility info -> ${ACCESSIBILITY_INFO_OUTPUT_DIR}`);
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--device') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --device.');
      }
      args.device = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--prefix') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --prefix.');
      }
      args.prefix = argv[index + 1];
      index += 1;
      continue;
    }
    if (token === '--focus-max-flings') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --focus-max-flings.');
      }
      args.focusMaxFlings = parsePositiveInteger(argv[index + 1], '--focus-max-flings');
      index += 1;
      continue;
    }
    if (token === '--focus-event-timeout-ms') {
      if (index + 1 >= argv.length) {
        throw new Error('Missing value for --focus-event-timeout-ms.');
      }
      args.focusEventTimeoutMs = parsePositiveInteger(argv[index + 1], '--focus-event-timeout-ms');
      index += 1;
      continue;
    }
    if (token === '--skip-focus-hdc') {
      args.skipFocusHdc = true;
      continue;
    }
    if (token === '--skip-accessibility-info') {
      args.skipAccessibilityInfo = true;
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

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function parsePositiveInteger(value, label) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || String(parsed) !== String(value).trim()) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return parsed;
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

function timestampPrefix(date) {
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `ui_${datePart}_${timePart}`;
}

function focusByHdcOutputPath(prefix) {
  return path.join(FOCUS_BY_HDC_OUTPUT_DIR, `${prefix}.json`);
}

function accessibilityInfoOutputPath(prefix) {
  return path.join(ACCESSIBILITY_INFO_OUTPUT_DIR, `${prefix}.json`);
}

function nextAvailablePrefix(seed) {
  for (let index = 0; index < 1000; index += 1) {
    const candidate = `${seed}_${pad(index, 3)}`;
    const imagePath = path.join(IMAGE_OUTPUT_DIR, `${candidate}.png`);
    const treePath = path.join(UITREE_OUTPUT_DIR, `${candidate}.json`);
    const focusPath = focusByHdcOutputPath(candidate);
    const accessibilityInfoPath = accessibilityInfoOutputPath(candidate);
    if (
      !fs.existsSync(imagePath) &&
      !fs.existsSync(treePath) &&
      !fs.existsSync(focusPath) &&
      !fs.existsSync(accessibilityInfoPath)
    ) {
      return candidate;
    }
  }
  throw new Error(`Could not allocate an output name for prefix seed: ${seed}`);
}

function ensureDirectory(targetPath) {
  fs.mkdirSync(targetPath, { recursive: true });
}

function hdcBaseArgs(deviceId) {
  return deviceId ? ['-t', deviceId] : [];
}

function shellDisplayArg(arg) {
  const text = String(arg);
  if (/^[A-Za-z0-9_./:=+-]+$/.test(text)) {
    return text;
  }
  return `"${text.replace(/"/g, '\\"')}"`;
}

function hdcCommandText(deviceId, args) {
  return ['hdc', ...hdcBaseArgs(deviceId), ...args].map(shellDisplayArg).join(' ');
}

function runHdc(deviceId, args, label) {
  const fullArgs = [...hdcBaseArgs(deviceId), ...args];
  const result = spawnSync('hdc', fullArgs, {
    cwd: WORKSPACE_ROOT,
    encoding: 'utf8'
  });

  if (result.error) {
    throw new Error(`Failed to run hdc for ${label}: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    const detail = stderr || stdout || `exit code ${result.status}`;
    throw new Error(`hdc ${label} failed: ${detail}`);
  }

  return {
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || '')
  };
}

function runHdcAsync(deviceId, args, label) {
  const fullArgs = [...hdcBaseArgs(deviceId), ...args];
  return new Promise((resolve, reject) => {
    const child = spawn('hdc', fullArgs, {
      cwd: WORKSPACE_ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', (error) => {
      reject(new Error(`Failed to run hdc for ${label}: ${error.message}`));
    });
    child.once('close', (status) => {
      if (status !== 0) {
        const detail = String(stderr || stdout || `exit code ${status}`).trim();
        reject(new Error(`hdc ${label} failed: ${detail}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function listTargets() {
  const result = runHdc(undefined, ['list', 'targets'], 'list targets');
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line.toLowerCase() !== 'empty');
}

function resolveDeviceId(explicitDeviceId) {
  if (explicitDeviceId) {
    return explicitDeviceId;
  }

  const targets = listTargets();
  if (targets.length === 0) {
    throw new Error('No HarmonyOS target detected. Run "hdc list targets" and confirm the device is connected.');
  }
  if (targets.length > 1) {
    throw new Error(`Multiple HarmonyOS targets detected: ${targets.join(', ')}. Re-run with --device <target-id>.`);
  }
  return targets[0];
}

function recvFile(deviceId, remotePath, localPath, label) {
  const parentDir = path.dirname(localPath);
  ensureDirectory(parentDir);
  runHdc(deviceId, ['file', 'recv', remotePath, localPath], label);
  if (!fs.existsSync(localPath)) {
    throw new Error(`The local ${label} file was not created: ${localPath}`);
  }
}

function tryCleanupRemoteFile(deviceId, remotePath) {
  const fullArgs = [...hdcBaseArgs(deviceId), 'shell', 'rm', '-f', remotePath];
  spawnSync('hdc', fullArgs, {
    cwd: WORKSPACE_ROOT,
    stdio: 'ignore'
  });
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseAccessibilityEventLine(line) {
  const match = /\bevent:(\d+)\b.*\baccessibilityId:([^\s]+)/.exec(line);
  if (!match) {
    return null;
  }

  const event = Number(match[1]);
  if (!ACCESSIBILITY_EVENT_NAMES[event]) {
    return null;
  }

  return {
    event,
    eventName: ACCESSIBILITY_EVENT_NAMES[event],
    accessibilityId: match[2]
  };
}

function addHilogLine(listener, stream, line) {
  const rawLine = String(line || '').trimEnd();
  if (!rawLine) {
    return;
  }

  const rawLineRecord = {
    rawLineIndex: listener.rawLines.length + 1,
    stream,
    receivedAt: new Date().toISOString(),
    line: rawLine
  };
  listener.rawLines.push(rawLineRecord);

  const parsed = parseAccessibilityEventLine(rawLine);
  if (!parsed) {
    return;
  }

  listener.events.push({
    hilogEventIndex: listener.events.length + 1,
    rawLineIndex: rawLineRecord.rawLineIndex,
    stream,
    receivedAt: rawLineRecord.receivedAt,
    event: parsed.event,
    eventName: parsed.eventName,
    accessibilityId: parsed.accessibilityId,
    rawLine
  });
}

function attachLineReader(listener, streamName, stream) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      addHilogLine(listener, streamName, line);
    }
  });
  stream.on('close', () => {
    if (buffer) {
      addHilogLine(listener, streamName, buffer);
      buffer = '';
    }
  });
}

function startHilogListener(deviceId) {
  const fullArgs = [...hdcBaseArgs(deviceId), ...HILOG_ARGS];
  const child = spawn('hdc', fullArgs, {
    cwd: WORKSPACE_ROOT,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const listener = {
    child,
    command: hdcCommandText(deviceId, HILOG_ARGS),
    rawLines: [],
    events: [],
    closed: false,
    stopping: false,
    exitCode: null,
    signal: null,
    error: null
  };

  attachLineReader(listener, 'stdout', child.stdout);
  attachLineReader(listener, 'stderr', child.stderr);

  const started = new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });

  child.once('error', (error) => {
    listener.error = error;
  });
  child.once('close', (code, signal) => {
    listener.closed = true;
    listener.exitCode = code;
    listener.signal = signal;
  });

  listener.waitForStart = () => started;
  return listener;
}

async function stopHilogListener(listener) {
  listener.stopping = true;
  if (listener.closed) {
    return;
  }

  try {
    listener.child.kill();
  } catch {
    return;
  }

  await Promise.race([
    new Promise((resolve) => {
      listener.child.once('close', resolve);
    }),
    delay(1000)
  ]);
}

function ensureHilogListenerHealthy(listener) {
  if (listener.error) {
    throw new Error(`hdc hilog listener failed: ${listener.error.message}`);
  }
  if (listener.closed && !listener.stopping) {
    const detail = listener.signal ? `signal ${listener.signal}` : `exit code ${listener.exitCode}`;
    throw new Error(`hdc hilog listener stopped unexpectedly (${detail}).`);
  }
}

async function waitForAccessibilityEvents(listener, eventStartIndex, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastObservedEventCount = listener.events.length;
  let lastEventChangedAt = Date.now();

  while (Date.now() <= deadline) {
    ensureHilogListenerHealthy(listener);
    if (listener.events.length !== lastObservedEventCount) {
      lastObservedEventCount = listener.events.length;
      lastEventChangedAt = Date.now();
    }
    const events = listener.events.slice(eventStartIndex);
    if (predicate(events) && Date.now() - lastEventChangedAt >= HILOG_EVENT_IDLE_MS) {
      return true;
    }
    await delay(50);
  }

  return predicate(listener.events.slice(eventStartIndex));
}

function firstEvent(events, eventCode) {
  return events.find((entry) => entry.event === eventCode) || null;
}

function lastEvent(events, eventCode) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].event === eventCode) {
      return events[index];
    }
  }
  return null;
}

function focusEventRecordFromHilogEvent(event, recordIndex, flingIndex) {
  return {
    recordIndex,
    flingIndex,
    hilogEventIndex: event.hilogEventIndex,
    rawLineIndex: event.rawLineIndex,
    receivedAt: event.receivedAt,
    event: event.event,
    eventName: event.eventName,
    accessibilityId: event.accessibilityId,
    rawLine: event.rawLine
  };
}

function orderedIdRecordFromEvent(event, order, source) {
  return {
    order,
    source,
    flingIndex: event.flingIndex,
    event: event.event,
    eventName: event.eventName,
    accessibilityId: event.accessibilityId,
    rawLineIndex: event.rawLineIndex
  };
}

function createYesNoPrompter() {
  let rl = null;
  let closed = false;
  let pendingLineResolver = null;
  let discardStaleLine = false;
  const queuedLines = [];

  function ensureReader() {
    if (rl || closed) {
      return;
    }

    rl = readline.createInterface({
      input: process.stdin,
      crlfDelay: Infinity
    });
    rl.on('line', (line) => {
      if (pendingLineResolver) {
        const resolve = pendingLineResolver;
        pendingLineResolver = null;
        resolve({
          line,
          timedOut: false,
          closed: false
        });
        return;
      }
      if (discardStaleLine) {
        discardStaleLine = false;
        return;
      }
      queuedLines.push(line);
    });
    rl.on('close', () => {
      closed = true;
      if (pendingLineResolver) {
        const resolve = pendingLineResolver;
        pendingLineResolver = null;
        resolve({
          line: null,
          timedOut: false,
          closed: true
        });
      }
    });
  }

  async function readLine(question, timeoutMs = 0) {
    if (queuedLines.length > 0) {
      const queued = queuedLines.shift();
      process.stdout.write(`${question}${queued}\n`);
      return {
        line: queued,
        timedOut: false,
        closed: false
      };
    }

    if (!process.stdin || (!process.stdin.readable && !rl)) {
      process.stdout.write(`${question}N\n`);
      console.log('  stdin is not readable; defaulting to N.');
      return {
        line: null,
        timedOut: false,
        closed: true
      };
    }

    ensureReader();
    if (closed) {
      process.stdout.write(`${question}N\n`);
      console.log('  no answer received; defaulting to N.');
      return {
        line: null,
        timedOut: false,
        closed: true
      };
    }

    process.stdout.write(question);
    return new Promise((resolve) => {
      let settled = false;
      let timeout = null;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeout) {
          clearTimeout(timeout);
        }
        if (pendingLineResolver === finish) {
          pendingLineResolver = null;
        }
        resolve(result);
      };

      pendingLineResolver = finish;
      if (timeoutMs > 0) {
        timeout = setTimeout(() => {
          discardStaleLine = true;
          process.stdout.write('\n');
          console.log(`  no reply within ${Math.round(timeoutMs / 1000)}s; defaulting to N.`);
          finish({
            line: null,
            timedOut: true,
            closed: false
          });
        }, timeoutMs);
      }
    });
  }

  async function askDetailed(question, options = {}) {
    const timeoutMs = options.timeoutMs || 0;

    while (true) {
      const result = await readLine(question, timeoutMs);
      const answer = result.line;
      if (answer === null) {
        return {
          value: false,
          answer: '',
          timedOut: Boolean(result.timedOut),
          closed: Boolean(result.closed),
          defaulted: true
        };
      }

      const normalized = String(answer).trim().toLowerCase();
      if (normalized === 'y' || normalized === 'yes') {
        return {
          value: true,
          answer,
          timedOut: false,
          closed: false,
          defaulted: false
        };
      }
      if (normalized === 'n' || normalized === 'no') {
        return {
          value: false,
          answer,
          timedOut: false,
          closed: false,
          defaulted: false
        };
      }

      console.log('  Please enter Y or N.');
    }
  }

  async function ask(question, options = {}) {
    const result = await askDetailed(question, options);
    return result.value;
  }

  function close() {
    if (rl) {
      rl.close();
      rl = null;
    }
    if (pendingLineResolver) {
      const resolve = pendingLineResolver;
      pendingLineResolver = null;
      resolve({
        line: null,
        timedOut: false,
        closed: true
      });
    }
  }

  return { ask, askDetailed, close };
}

function collectAccessibilityIdsFromUiTreeNode(value, idSet) {
  if (!value || typeof value !== 'object') {
    return;
  }

  const attributes = value.attributes && typeof value.attributes === 'object' ? value.attributes : {};
  const accessibilityId = attributes.accessibilityId == null ? '' : String(attributes.accessibilityId).trim();
  if (accessibilityId) {
    idSet.add(accessibilityId);
  }

  const children = Array.isArray(value.children) ? value.children : [];
  for (const child of children) {
    collectAccessibilityIdsFromUiTreeNode(child, idSet);
  }
}

function loadAccessibilityIdsFromUiTree(localTreePath) {
  const tree = JSON.parse(fs.readFileSync(localTreePath, 'utf8'));
  const ids = new Set();
  collectAccessibilityIdsFromUiTreeNode(tree, ids);
  return ids;
}

function findFirstRootNode(value) {
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (value.attributes && value.attributes.type === 'root') {
    return value;
  }
  const children = Array.isArray(value.children) ? value.children : [];
  for (const child of children) {
    const found = findFirstRootNode(child);
    if (found) {
      return found;
    }
  }
  return null;
}

function extractHostWindowIdFromUiTreeText(treeText) {
  try {
    const tree = JSON.parse(treeText);
    const rootNode = findFirstRootNode(tree);
    const hostWindowId = rootNode && rootNode.attributes ? String(rootNode.attributes.hostWindowId || '').trim() : '';
    if (hostWindowId) {
      return {
        hostWindowId,
        source: 'json'
      };
    }
  } catch {
  }

  const typeMatch = /"type"\s*:\s*"root"/.exec(treeText);
  if (!typeMatch) {
    throw new Error('Could not find the first node with attributes.type === "root" in the captured UI tree.');
  }

  const beforeType = treeText.slice(0, typeMatch.index);
  const attributesStart = beforeType.lastIndexOf('"attributes"');
  const searchStart = attributesStart >= 0 ? attributesStart : Math.max(0, typeMatch.index - 2000);
  const attributesPrefix = treeText.slice(searchStart, typeMatch.index);
  const hostMatches = [...attributesPrefix.matchAll(/"hostWindowId"\s*:\s*"([^"]*)"/g)];
  let hostWindowId = hostMatches.length ? hostMatches[hostMatches.length - 1][1].trim() : '';

  if (!hostWindowId) {
    const afterType = treeText.slice(typeMatch.index, typeMatch.index + 1000);
    const afterMatch = /"hostWindowId"\s*:\s*"([^"]*)"/.exec(afterType);
    hostWindowId = afterMatch ? afterMatch[1].trim() : '';
  }

  if (!hostWindowId) {
    throw new Error('The first root node was found, but its hostWindowId is empty or missing.');
  }

  return {
    hostWindowId,
    source: 'text_fallback'
  };
}

function parseScalarValue(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    return '';
  }
  if (/^-?\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  if (/^-?(?:\d+\.\d*|\d*\.\d+)$/.test(trimmed)) {
    const parsed = Number.parseFloat(trimmed);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return trimmed;
}

function splitInspectorLines(output) {
  return String(output || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

function extractInspectorTreeLines(output) {
  const lines = splitInspectorLines(output);
  const rootLineIndex = lines.findIndex((line) => line.trim().startsWith('|-> root'));
  if (rootLineIndex < 0) {
    throw new Error('hidumper inspector output did not contain a tree segment beginning with "|-> root".');
  }
  return lines.slice(rootLineIndex);
}

function parseInspectorNodeLine(line, lineNumber) {
  const match = /^(\s*)(?:\|\s*)?->\s*(.+?)\s+childSize:(\d+)\s*$/.exec(line);
  if (!match) {
    return null;
  }
  return {
    indent: match[1].length,
    node: {
      type: match[2].trim(),
      childSize: Number.parseInt(match[3], 10),
      properties: {},
      children: [],
      sourceLine: lineNumber
    }
  };
}

function parseInspectorPropertyLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.startsWith('|->') || trimmed.startsWith('->')) {
    return null;
  }
  const content = trimmed.startsWith('|') ? trimmed.slice(1).trimStart() : trimmed;
  const colonIndex = content.indexOf(':');
  if (colonIndex < 0) {
    return null;
  }
  const key = content.slice(0, colonIndex).trim();
  if (!key) {
    return null;
  }
  return {
    key,
    value: parseScalarValue(content.slice(colonIndex + 1))
  };
}

function parseInspectorTree(output) {
  const treeLines = extractInspectorTreeLines(output);
  const stack = [];
  let root = null;

  treeLines.forEach((line, index) => {
    const lineNumber = index + 1;
    const parsedNode = parseInspectorNodeLine(line, lineNumber);
    if (parsedNode) {
      while (stack.length && stack[stack.length - 1].indent >= parsedNode.indent) {
        stack.pop();
      }

      if (stack.length) {
        stack[stack.length - 1].node.children.push(parsedNode.node);
      } else if (!root) {
        root = parsedNode.node;
      }

      stack.push(parsedNode);
      return;
    }

    const parsedProperty = parseInspectorPropertyLine(line);
    if (parsedProperty && stack.length) {
      stack[stack.length - 1].node.properties[parsedProperty.key] = parsedProperty.value;
    }
  });

  if (!root) {
    throw new Error('Could not parse a root node from hidumper inspector output.');
  }

  return {
    root,
    rawTreeText: treeLines.join('\n').trimEnd(),
    rawTreeLineCount: treeLines.filter((line) => line.trim()).length
  };
}

function captureAccessibilityInfo(deviceId, localTreePath, localAccessibilityInfoPath) {
  const treeText = fs.readFileSync(localTreePath, 'utf8');
  const hostWindow = extractHostWindowIdFromUiTreeText(treeText);
  const enableTestModeArgs = ['shell', 'param', 'set', 'persist.ace.testmode.enabled', '1'];
  const inspectorArgs = ['shell', `hidumper -s WindowManagerService -a '-w ${hostWindow.hostWindowId} -inspector'`];

  console.log(`  root hostWindowId: ${hostWindow.hostWindowId} (${hostWindow.source})`);
  runHdc(deviceId, enableTestModeArgs, 'enable ACE inspector testmode');
  const inspectorResult = runHdc(deviceId, inspectorArgs, 'hidumper inspector');
  const parsedInspector = parseInspectorTree(inspectorResult.stdout);

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    deviceId,
    sourceTreePath: localTreePath,
    outputPath: localAccessibilityInfoPath,
    hostWindowId: hostWindow.hostWindowId,
    hostWindowIdSource: hostWindow.source,
    commands: {
      enableTestMode: hdcCommandText(deviceId, enableTestModeArgs),
      inspector: hdcCommandText(deviceId, inspectorArgs)
    },
    rawTreeLineCount: parsedInspector.rawTreeLineCount,
    rawTreeText: parsedInspector.rawTreeText,
    root: parsedInspector.root
  };

  ensureDirectory(path.dirname(localAccessibilityInfoPath));
  fs.writeFileSync(localAccessibilityInfoPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

async function captureFocusOrderByHdc(deviceId, localFocusByHdcPath, options) {
  const maxFlings = options.maxFlings || DEFAULT_FOCUS_MAX_FLINGS;
  const eventTimeoutMs = options.eventTimeoutMs || DEFAULT_FOCUS_EVENT_TIMEOUT_MS;
  const capturedTreeAccessibilityIds = options.capturedTreeAccessibilityIds instanceof Set ? options.capturedTreeAccessibilityIds : null;
  const outsideTreeStopEnabled = Boolean(capturedTreeAccessibilityIds && capturedTreeAccessibilityIds.size > 0);
  const listener = startHilogListener(deviceId);
  const yesNoPrompter = createYesNoPrompter();
  const startedAt = new Date().toISOString();
  const eventRecords = [];
  const flings = [];
  const accessibilityIdSequence = [];
  const orderedAccessibilityIds = [];
  const repeatedFocuses = [];
  const outsideTreeFocuses = [];
  const outsideTreeContinuationLostFocuses = [];
  let startAccessibilityId = null;
  let stopReason = 'max_flings';
  let fatalError = null;
  let repeatedAccessibilityId = null;
  let repeatedFirstRecordIndex = null;
  let repeatedAtRecordIndex = null;
  let outsideTreeAccessibilityId = null;
  let outsideTreeAtRecordIndex = null;
  let outsideTreeAtFlingIndex = null;
  let pendingOutsideTreeContinueFocus = null;

  await listener.waitForStart();
  await delay(HILOG_READY_DELAY_MS);

  try {
    for (let flingIndex = 1; flingIndex <= maxFlings; flingIndex += 1) {
      const eventStartIndex = listener.events.length;
      const rawLineStartIndex = listener.rawLines.length;
      const flingStartedAt = new Date().toISOString();

      try {
        await runHdcAsync(deviceId, FOCUS_FLING_ARGS, `uiInput fling #${flingIndex}`);
      } catch (error) {
        fatalError = error instanceof Error ? error.message : String(error);
        stopReason = 'fling_command_failed';
        break;
      }

      const eventWaitSatisfied = await waitForAccessibilityEvents(
        listener,
        eventStartIndex,
        (events) => {
          if (flingIndex === 1) {
            return Boolean(firstEvent(events, 65536) && firstEvent(events, 32768));
          }
          return Boolean(firstEvent(events, 32768));
        },
        eventTimeoutMs
      );

      const eventsForFling = listener.events.slice(eventStartIndex);
      const rawLinesForFling = listener.rawLines.slice(rawLineStartIndex);
      const lostEvent = firstEvent(eventsForFling, 65536);
      const gainedEvent = lastEvent(eventsForFling, 32768);
      const gainedEventCount = eventsForFling.filter((entry) => entry.event === 32768).length;
      const gainedAccessibilityIdInCapturedTree = gainedEvent && outsideTreeStopEnabled
        ? capturedTreeAccessibilityIds.has(gainedEvent.accessibilityId)
        : null;
      const flingEventRecords = eventsForFling.map((event) => {
        const record = focusEventRecordFromHilogEvent(event, eventRecords.length + 1, flingIndex);
        eventRecords.push(record);
        return record;
      });

      const flingResult = {
        flingIndex,
        command: hdcCommandText(deviceId, FOCUS_FLING_ARGS),
        startedAt: flingStartedAt,
        endedAt: new Date().toISOString(),
        eventWaitSatisfied,
        lostAccessibilityId: lostEvent ? lostEvent.accessibilityId : null,
        gainedAccessibilityId: gainedEvent ? gainedEvent.accessibilityId : null,
        gainedEventSelection: 'last_focus_gained_event',
        gainedEventCount,
        gainedAccessibilityIdInCapturedTree,
        eventCount: flingEventRecords.length,
        rawLineIndexes: rawLinesForFling.map((entry) => entry.rawLineIndex),
        events: flingEventRecords
      };
      flings.push(flingResult);

      console.log(`  fling ${flingIndex}/${maxFlings}: lost=${flingResult.lostAccessibilityId || '-'} gained=${flingResult.gainedAccessibilityId || '-'} events=${flingResult.eventCount}`);

      let gainedRecord = null;
      const lostRecord = lostEvent
        ? flingEventRecords.find((entry) => entry.hilogEventIndex === lostEvent.hilogEventIndex)
        : null;

      if (pendingOutsideTreeContinueFocus) {
        const alreadyInSequence = lostEvent
          ? accessibilityIdSequence.includes(lostEvent.accessibilityId)
          : null;
        const continuationLostFocus = {
          outsideTreeAccessibilityId: pendingOutsideTreeContinueFocus.accessibilityId,
          outsideTreeRecordIndex: pendingOutsideTreeContinueFocus.recordIndex,
          outsideTreeFlingIndex: pendingOutsideTreeContinueFocus.flingIndex,
          flingIndex,
          checkedAt: new Date().toISOString(),
          lostAccessibilityId: lostEvent ? lostEvent.accessibilityId : null,
          lostRecordIndex: lostRecord ? lostRecord.recordIndex : null,
          alreadyInSequence,
          recordedToSequence: false
        };

        if (lostEvent && !alreadyInSequence) {
          accessibilityIdSequence.push(lostEvent.accessibilityId);
          if (lostRecord) {
            orderedAccessibilityIds.push(orderedIdRecordFromEvent(
              lostRecord,
              orderedAccessibilityIds.length + 1,
              'outside_tree_continue_focus_lost'
            ));
          }
          continuationLostFocus.recordedToSequence = true;
          console.log(`  recorded lost accessibilityId ${lostEvent.accessibilityId} after continuing from outside-tree focus.`);
        }

        pendingOutsideTreeContinueFocus.continuationLostFocus = continuationLostFocus;
        outsideTreeContinuationLostFocuses.push(continuationLostFocus);
        pendingOutsideTreeContinueFocus = null;
      }

      if (flingIndex === 1) {
        if (!lostEvent || !gainedEvent) {
          fatalError = 'The first fling did not produce both event:65536 and event:32768 in hilog output.';
          stopReason = 'missing_first_focus_events';
          break;
        }

        startAccessibilityId = lostEvent.accessibilityId;
        accessibilityIdSequence.push(lostEvent.accessibilityId);
        accessibilityIdSequence.push(gainedEvent.accessibilityId);
        gainedRecord = flingEventRecords.find((entry) => entry.hilogEventIndex === gainedEvent.hilogEventIndex);
        orderedAccessibilityIds.push(orderedIdRecordFromEvent(lostRecord, orderedAccessibilityIds.length + 1, 'first_focus_lost'));
        orderedAccessibilityIds.push(orderedIdRecordFromEvent(gainedRecord, orderedAccessibilityIds.length + 1, 'focus_gained'));
      } else if (gainedEvent) {
        accessibilityIdSequence.push(gainedEvent.accessibilityId);
        gainedRecord = flingEventRecords.find((entry) => entry.hilogEventIndex === gainedEvent.hilogEventIndex);
        orderedAccessibilityIds.push(orderedIdRecordFromEvent(gainedRecord, orderedAccessibilityIds.length + 1, 'focus_gained'));
      }

      if (gainedRecord) {
        if (outsideTreeStopEnabled && !capturedTreeAccessibilityIds.has(gainedRecord.accessibilityId)) {
          const outsideTreeFocus = {
            accessibilityId: gainedRecord.accessibilityId,
            recordIndex: gainedRecord.recordIndex,
            flingIndex,
            promptedAt: new Date().toISOString(),
            decision: null
          };
          console.log(`  gained accessibilityId ${outsideTreeFocus.accessibilityId} is outside the captured UI tree: fling=${outsideTreeFocus.flingIndex} eventRecord=${outsideTreeFocus.recordIndex}`);
          const shouldContinue = await yesNoPrompter.ask(`  accessibilityId ${outsideTreeFocus.accessibilityId} 不在当前控件树中，是否继续滑动Y/N? `);
          outsideTreeFocus.decision = shouldContinue ? 'continue' : 'stop';
          outsideTreeFocus.answeredAt = new Date().toISOString();
          outsideTreeFocuses.push(outsideTreeFocus);

          if (!shouldContinue) {
            outsideTreeAccessibilityId = gainedRecord.accessibilityId;
            outsideTreeAtRecordIndex = gainedRecord.recordIndex;
            outsideTreeAtFlingIndex = flingIndex;
            stopReason = 'gained_accessibility_id_outside_captured_tree';
            break;
          }

          pendingOutsideTreeContinueFocus = outsideTreeFocus;
          console.log(`  continuing after outside-tree accessibilityId ${outsideTreeFocus.accessibilityId}.`);
        }

        const previousRecord = eventRecords.find((entry) => (
          entry.recordIndex < gainedRecord.recordIndex &&
          entry.accessibilityId === gainedRecord.accessibilityId
        ));
        if (previousRecord) {
          const repeatedFocus = {
            accessibilityId: gainedRecord.accessibilityId,
            firstRecordIndex: previousRecord.recordIndex,
            recordIndex: gainedRecord.recordIndex,
            flingIndex,
            promptTimeoutMs: REPEATED_FOCUS_PROMPT_TIMEOUT_MS,
            promptedAt: new Date().toISOString(),
            decision: null,
            answer: '',
            timedOut: false
          };
          console.log(`  repeated accessibilityId ${repeatedFocus.accessibilityId}: firstEventRecord=${repeatedFocus.firstRecordIndex} repeatedEventRecord=${repeatedFocus.recordIndex}`);
          const repeatedDecision = await yesNoPrompter.askDetailed(
            `  accessibilityId ${repeatedFocus.accessibilityId} 已经在本次日志中出现过，是否继续滑动Y/N? `,
            { timeoutMs: REPEATED_FOCUS_PROMPT_TIMEOUT_MS }
          );
          repeatedFocus.decision = repeatedDecision.value ? 'continue' : 'stop';
          repeatedFocus.answer = repeatedDecision.answer;
          repeatedFocus.timedOut = repeatedDecision.timedOut;
          repeatedFocus.defaulted = repeatedDecision.defaulted;
          repeatedFocus.answeredAt = new Date().toISOString();
          repeatedFocuses.push(repeatedFocus);

          if (!repeatedDecision.value) {
            repeatedAccessibilityId = gainedRecord.accessibilityId;
            repeatedFirstRecordIndex = previousRecord.recordIndex;
            repeatedAtRecordIndex = gainedRecord.recordIndex;
            stopReason = 'repeated_accessibility_id';
            break;
          }

          console.log(`  continuing after repeated accessibilityId ${repeatedFocus.accessibilityId}.`);
        }
      }

    }
  } finally {
    yesNoPrompter.close();
    await stopHilogListener(listener);
  }

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    startedAt,
    deviceId,
    outputPath: localFocusByHdcPath,
    commands: {
      hilog: listener.command,
      fling: hdcCommandText(deviceId, FOCUS_FLING_ARGS)
    },
    eventMeanings: {
      65536: 'focusLost',
      32768: 'focusGained'
    },
    maxFlings,
    eventTimeoutMs,
    eventIdleMs: HILOG_EVENT_IDLE_MS,
    capturedTreeAccessibilityIdCount: capturedTreeAccessibilityIds ? capturedTreeAccessibilityIds.size : null,
    outsideTreeStopEnabled,
    repeatedPromptTimeoutMs: REPEATED_FOCUS_PROMPT_TIMEOUT_MS,
    repeatedPromptCount: repeatedFocuses.length,
    repeatedContinueCount: repeatedFocuses.filter((entry) => entry.decision === 'continue').length,
    outsideTreePromptCount: outsideTreeFocuses.length,
    outsideTreeContinueCount: outsideTreeFocuses.filter((entry) => entry.decision === 'continue').length,
    outsideTreeContinuationLostRecordedCount: outsideTreeContinuationLostFocuses.filter((entry) => entry.recordedToSequence).length,
    flingCount: flings.length,
    stopReason,
    stopConditionMet: stopReason === 'repeated_accessibility_id' || stopReason === 'gained_accessibility_id_outside_captured_tree',
    startAccessibilityId,
    repeatedAccessibilityId,
    repeatedFirstRecordIndex,
    repeatedAtRecordIndex,
    repeatedFocuses,
    outsideTreeAccessibilityId,
    outsideTreeAtRecordIndex,
    outsideTreeAtFlingIndex,
    outsideTreeFocuses,
    outsideTreeContinuationLostFocuses,
    accessibilityIdSequence,
    orderedAccessibilityIds,
    events: eventRecords,
    flings,
    rawHilogLines: listener.rawLines,
    error: fatalError
  };

  ensureDirectory(path.dirname(localFocusByHdcPath));
  fs.writeFileSync(localFocusByHdcPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  if (fatalError) {
    throw new Error(`${fatalError} Partial focus-by-HDC JSON saved to: ${localFocusByHdcPath}`);
  }

  return report;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  ensureDirectory(IMAGE_OUTPUT_DIR);
  ensureDirectory(UITREE_OUTPUT_DIR);
  ensureDirectory(FOCUS_BY_HDC_OUTPUT_DIR);
  ensureDirectory(ACCESSIBILITY_INFO_OUTPUT_DIR);

  const deviceId = resolveDeviceId(args.device);
  const seed = args.prefix ? sanitizePrefix(args.prefix) : timestampPrefix(new Date());
  const outputPrefix = args.prefix ? seed : nextAvailablePrefix(seed);

  const localImagePath = path.join(IMAGE_OUTPUT_DIR, `${outputPrefix}.png`);
  const localTreePath = path.join(UITREE_OUTPUT_DIR, `${outputPrefix}.json`);
  const localFocusByHdcPath = focusByHdcOutputPath(outputPrefix);
  const localAccessibilityInfoPath = accessibilityInfoOutputPath(outputPrefix);
  const remoteImagePath = `${DEVICE_TMP_DIR}/${outputPrefix}.png`;
  const remoteTreePath = `${DEVICE_TMP_DIR}/${outputPrefix}.json`;

  if (
    args.prefix &&
    (
      fs.existsSync(localImagePath) ||
      fs.existsSync(localTreePath) ||
      fs.existsSync(localFocusByHdcPath) ||
      fs.existsSync(localAccessibilityInfoPath)
    )
  ) {
    throw new Error(`Output files already exist for prefix "${outputPrefix}". Choose another --prefix value.`);
  }

  console.log(`Target device: ${deviceId}`);
  console.log(`Remote UI tree path: ${remoteTreePath}`);
  console.log(`Remote screenshot path: ${remoteImagePath}`);
  if (!args.skipFocusHdc) {
    console.log(`Local focus-by-HDC path: ${localFocusByHdcPath}`);
  }
  if (!args.skipAccessibilityInfo) {
    console.log(`Local accessibility-info path: ${localAccessibilityInfoPath}`);
  }
  console.log('');

  const totalSteps = 4 + (args.skipFocusHdc ? 0 : 1) + (args.skipAccessibilityInfo ? 0 : 1);

  console.log(`[1/${totalSteps}] Capturing UI tree on device...`);
  runHdc(deviceId, ['shell', 'uitest', 'dumpLayout', '-p', remoteTreePath], 'dumpLayout');

  console.log(`[2/${totalSteps}] Capturing screenshot on device...`);
  runHdc(deviceId, ['shell', 'uitest', 'screenCap', '-p', remoteImagePath], 'screenCap');

  console.log(`[3/${totalSteps}] Pulling UI tree to local workspace...`);
  recvFile(deviceId, remoteTreePath, localTreePath, 'recv ui tree');

  console.log(`[4/${totalSteps}] Pulling screenshot to local workspace...`);
  recvFile(deviceId, remoteImagePath, localImagePath, 'recv screenshot');

  tryCleanupRemoteFile(deviceId, remoteTreePath);
  tryCleanupRemoteFile(deviceId, remoteImagePath);

  let focusReport = null;
  if (!args.skipFocusHdc) {
    console.log(`[${totalSteps - (args.skipAccessibilityInfo ? 0 : 1)}/${totalSteps}] Capturing focus order via HDC hilog and fling...`);
    const capturedTreeAccessibilityIds = loadAccessibilityIdsFromUiTree(localTreePath);
    console.log(`  captured UI tree accessibilityId(s): ${capturedTreeAccessibilityIds.size}`);
    if (capturedTreeAccessibilityIds.size === 0) {
      console.log('  warning: no accessibilityId found in captured UI tree; outside-tree focus stop condition is disabled.');
    }
    focusReport = await captureFocusOrderByHdc(deviceId, localFocusByHdcPath, {
      maxFlings: args.focusMaxFlings || DEFAULT_FOCUS_MAX_FLINGS,
      eventTimeoutMs: args.focusEventTimeoutMs || DEFAULT_FOCUS_EVENT_TIMEOUT_MS,
      capturedTreeAccessibilityIds
    });
  }

  let accessibilityInfoReport = null;
  if (!args.skipAccessibilityInfo) {
    console.log(`[${totalSteps}/${totalSteps}] Capturing accessibility info via hidumper inspector...`);
    accessibilityInfoReport = captureAccessibilityInfo(deviceId, localTreePath, localAccessibilityInfoPath);
  }

  console.log('');
  console.log(`UI tree saved to: ${localTreePath}`);
  console.log(`Screenshot saved to: ${localImagePath}`);
  if (focusReport) {
    console.log(`Focus-by-HDC JSON saved to: ${localFocusByHdcPath}`);
    console.log(`Focus-by-HDC stop reason: ${focusReport.stopReason}`);
    console.log(`Focus-by-HDC accessibilityId sequence length: ${focusReport.accessibilityIdSequence.length}`);
  }
  if (accessibilityInfoReport) {
    console.log(`Accessibility-info JSON saved to: ${localAccessibilityInfoPath}`);
    console.log(`Accessibility-info hostWindowId: ${accessibilityInfoReport.hostWindowId}`);
    console.log(`Accessibility-info raw tree lines: ${accessibilityInfoReport.rawTreeLineCount}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
