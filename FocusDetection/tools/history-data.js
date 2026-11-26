#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const TMP_DIR_NAME = 'tmp';
const TOOLS_DIR_NAME = 'tools';
const HISTORY_ROOT = path.join(WORKSPACE_ROOT, TMP_DIR_NAME, 'historyData');
const EXCLUDED_ROOT_DIRS = new Set([TMP_DIR_NAME, TOOLS_DIR_NAME]);

function printUsage() {
  console.log('Usage: node tools/history-data.js <command> [--dry-run]');
  console.log('');
  console.log('Commands:');
  console.log('  init       Create tmp/historyData/<root-output-dir> folders.');
  console.log('  archive    Move stage output entries into tmp/historyData/<same-dir>.');
  console.log('  clear      Remove all entries inside tmp/historyData subfolders, keeping the folders.');
  console.log('');
  console.log('Options:');
  console.log('  --dry-run  Print planned actions without changing files.');
  console.log('  --help     Show this help message.');
}

function parseArgs(argv) {
  const args = {
    command: '',
    dryRun: false,
    help: false
  };

  for (const token of argv) {
    if (token === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    if (token === '--help' || token === '-h') {
      args.help = true;
      continue;
    }
    if (!args.command) {
      args.command = token;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }

  return args;
}

function isHiddenDirent(dirent) {
  return dirent.name.startsWith('.');
}

function managedDirectoryNames() {
  return fs.readdirSync(WORKSPACE_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => !EXCLUDED_ROOT_DIRS.has(entry.name))
    .filter((entry) => !isHiddenDirent(entry))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

function ensureInside(parentPath, targetPath) {
  const relative = path.relative(parentPath, targetPath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to operate outside ${parentPath}: ${targetPath}`);
  }
}

function ensureHistoryDirectories(directoryNames, dryRun) {
  if (!dryRun) {
    fs.mkdirSync(HISTORY_ROOT, { recursive: true });
  }

  let created = 0;
  for (const name of directoryNames) {
    const historyDir = path.join(HISTORY_ROOT, name);
    ensureInside(HISTORY_ROOT, historyDir);
    if (!fs.existsSync(historyDir)) {
      created += 1;
      if (dryRun) {
        console.log(`[dry-run] create directory: ${historyDir}`);
      } else {
        fs.mkdirSync(historyDir, { recursive: true });
        console.log(`Created directory: ${historyDir}`);
      }
    }
  }
  return created;
}

function uniqueDestinationPath(targetPath) {
  if (!fs.existsSync(targetPath)) {
    return targetPath;
  }

  const parentDir = path.dirname(targetPath);
  const extension = path.extname(targetPath);
  const baseName = path.basename(targetPath, extension);
  const stamp = timestampForFileName(new Date());

  for (let index = 1; index < 10000; index += 1) {
    const suffix = `.history_${stamp}_${String(index).padStart(3, '0')}`;
    const candidate = path.join(parentDir, `${baseName}${suffix}${extension}`);
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(`Could not find a free archive destination for ${targetPath}`);
}

function timestampForFileName(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

function moveEntry(sourcePath, destinationPath, dryRun) {
  if (dryRun) {
    console.log(`[dry-run] move: ${sourcePath} -> ${destinationPath}`);
    return;
  }

  try {
    fs.renameSync(sourcePath, destinationPath);
  } catch (error) {
    if (!error || error.code !== 'EXDEV') {
      throw error;
    }
    fs.cpSync(sourcePath, destinationPath, { recursive: true, force: false, errorOnExist: true });
    fs.rmSync(sourcePath, { recursive: true, force: true });
  }
}

function archiveOutputs(dryRun) {
  const directoryNames = managedDirectoryNames();
  const created = ensureHistoryDirectories(directoryNames, dryRun);
  let moved = 0;

  for (const name of directoryNames) {
    const sourceDir = path.join(WORKSPACE_ROOT, name);
    const historyDir = path.join(HISTORY_ROOT, name);
    ensureInside(WORKSPACE_ROOT, sourceDir);
    ensureInside(HISTORY_ROOT, historyDir);

    const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
    for (const entry of entries) {
      const sourcePath = path.join(sourceDir, entry.name);
      const destinationPath = uniqueDestinationPath(path.join(historyDir, entry.name));
      ensureInside(sourceDir, sourcePath);
      ensureInside(historyDir, destinationPath);
      moveEntry(sourcePath, destinationPath, dryRun);
      moved += 1;
    }
  }

  console.log(`History root: ${HISTORY_ROOT}`);
  console.log(`Managed folder(s): ${directoryNames.length}.`);
  console.log(`History folder(s) created: ${created}.`);
  console.log(`Archived entr${moved === 1 ? 'y' : 'ies'}: ${moved}.`);
}

function clearHistory(dryRun) {
  const directoryNames = managedDirectoryNames();
  const created = ensureHistoryDirectories(directoryNames, dryRun);
  let removed = 0;

  for (const name of directoryNames) {
    const historyDir = path.join(HISTORY_ROOT, name);
    ensureInside(HISTORY_ROOT, historyDir);
    if (!fs.existsSync(historyDir)) {
      continue;
    }

    const entries = fs.readdirSync(historyDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(historyDir, entry.name);
      ensureInside(historyDir, entryPath);
      removed += 1;
      if (dryRun) {
        console.log(`[dry-run] remove: ${entryPath}`);
      } else {
        fs.rmSync(entryPath, { recursive: true, force: true });
      }
    }
  }

  console.log(`History root: ${HISTORY_ROOT}`);
  console.log(`Managed folder(s): ${directoryNames.length}.`);
  console.log(`History folder(s) created: ${created}.`);
  console.log(`Removed entr${removed === 1 ? 'y' : 'ies'}: ${removed}.`);
}

function initHistory(dryRun) {
  const directoryNames = managedDirectoryNames();
  const created = ensureHistoryDirectories(directoryNames, dryRun);
  console.log(`History root: ${HISTORY_ROOT}`);
  console.log(`Managed folder(s): ${directoryNames.length}.`);
  console.log(`History folder(s) created: ${created}.`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.command) {
    printUsage();
    return;
  }

  if (args.command === 'init') {
    initHistory(args.dryRun);
    return;
  }
  if (args.command === 'archive') {
    archiveOutputs(args.dryRun);
    return;
  }
  if (args.command === 'clear') {
    clearHistory(args.dryRun);
    return;
  }

  throw new Error(`Unknown command: ${args.command}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
