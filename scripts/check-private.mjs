/**
 * Guard: this public repository carries no personal data.
 *
 * A comic app built for one child must not publish that child's name or the
 * home folders of the machines it was made on. `npm run check:private` scans
 * every tracked file for those, and CI runs it on each pull request.
 *
 * The private name itself is never written in this file: it is kept as two
 * fragments joined at run time, so the guard cannot become the leak it exists
 * to prevent.
 *
 * Usage: node scripts/check-private.mjs
 * Node built-ins only. Pure helpers are exported for the unit tests.
 */
/* global process, console, URL */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The repository this file sits in. */
export const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** Files listed here are skipped: one git path per line, `#` starts a comment. */
export const IGNORE_FILE = '.privateignore';

/** Why a hit is a hit, in words that never repeat the personal data. */
export const PRIVATE_NAME = 'a private name';
export const HOME_PATH = 'a home folder path';

// Two fragments, joined at run time: see the note at the top of the file.
const NAME = ['maa', 'nit'].join('');

/**
 * Does this line mention the private name? The line is lower-cased and split
 * into runs of letters and digits, and the name is looked for inside each run:
 * that catches the plain word, ALL CAPS, MiXeD case, camelCase, a hyphenated
 * compound and a possessive alike, where an exact-word test would miss some.
 * @param {string} line
 */
export function mentionsName(line) {
  for (const run of line.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (run.includes(NAME)) return true;
  }
  return false;
}

/**
 * Windows and WSL home folders. Written as regular expressions, so this file
 * holds no example path of its own.
 */
const HOME_PATTERNS = [
  { pattern: /[A-Za-z]:[\\/]{1,2}Users[\\/]/i, reason: HOME_PATH }, // a drive letter, then the Users folder
  { pattern: /\/mnt\/[A-Za-z]\/Users\//, reason: HOME_PATH }, // the same folder through the WSL mount
  { pattern: /\/home\/[A-Za-z0-9._-]+\//, reason: HOME_PATH }, // any Linux account folder
];

/**
 * The reason a line is a hit, or null when it is clean.
 * @param {string} line
 * @returns {string|null}
 */
export function reasonFor(line) {
  if (mentionsName(line)) return PRIVATE_NAME;
  for (const { pattern, reason } of HOME_PATTERNS) {
    if (pattern.test(line)) return reason;
  }
  return null;
}

/**
 * Every hit in one text, as `{ line, reason }` with 1-based line numbers.
 * @param {string} text
 * @returns {{ line: number, reason: string }[]}
 */
export function findProblems(text) {
  /** @type {{ line: number, reason: string }[]} */
  const problems = [];
  text.split('\n').forEach((line, index) => {
    const reason = reasonFor(line);
    if (reason) problems.push({ line: index + 1, reason });
  });
  return problems;
}

/**
 * A file the browser or a child would choke on is not text and is not scanned;
 * Node's own rule is "a zero byte near the start means binary".
 * @param {Buffer} buffer
 */
function isBinary(buffer) {
  return buffer.subarray(0, 8000).includes(0);
}

/**
 * The tracked files, as git spells them.
 * @param {string} [root]
 * @returns {string[]}
 */
export function listTrackedFiles(root = repoRoot) {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\0').filter(Boolean);
}

/**
 * The paths listed in `.privateignore`, comments and blanks dropped.
 * @param {string} [root]
 * @returns {string[]}
 */
export function readIgnoreList(root = repoRoot) {
  const file = join(root, IGNORE_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.replace(/\s+#.*$/, '').trim())
    .filter((line) => line && !line.startsWith('#'));
}

/**
 * Is this path on the ignore list, itself or under a listed folder?
 * @param {string} path
 * @param {string[]} ignoreList
 */
export function isIgnored(path, ignoreList) {
  return ignoreList.some((entry) => path === entry || path.startsWith(entry.replace(/\/+$/, '') + '/'));
}

/**
 * Scan the repository, or a set of files given by a test.
 * @param {{ root?: string, files?: string[] }} [options]
 * @returns {{ file: string, line: number|null, reason: string }[]}
 */
export function scanRepository({ root = repoRoot, files } = {}) {
  const list = files ?? listTrackedFiles(root);
  const ignoreList = readIgnoreList(root);
  /** @type {{ file: string, line: number|null, reason: string }[]} */
  const problems = [];
  for (const file of list) {
    if (isIgnored(file, ignoreList)) continue;
    // A personal detail in a file name would be published just the same.
    if (mentionsName(file)) problems.push({ file, line: null, reason: PRIVATE_NAME });
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const buffer = readFileSync(path);
    if (isBinary(buffer)) continue;
    for (const hit of findProblems(buffer.toString('utf8'))) {
      problems.push({ file, line: hit.line, reason: hit.reason });
    }
  }
  return problems;
}

function main() {
  let problems;
  try {
    problems = scanRepository();
  } catch (error) {
    console.error(`check:private: cannot read the tracked files: ${error.message}`);
    process.exit(2);
  }
  if (problems.length === 0) {
    console.log('check:private: no private names or home folder paths in the tracked files.');
    return;
  }
  for (const problem of problems) {
    // The line's text is never printed: it holds the very thing we guard.
    const where = problem.line === null ? problem.file : `${problem.file}:${problem.line}`;
    console.error(`${where}: ${problem.reason}`);
  }
  console.error(
    `check:private: ${problems.length} problem(s). Remove the personal data, or list a false positive in ${IGNORE_FILE}.`,
  );
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
