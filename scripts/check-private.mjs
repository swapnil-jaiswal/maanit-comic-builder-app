/**
 * Guard: this public repository carries no personal data.
 *
 * A comic app built for one child must not publish that child's name or the
 * home folders of the machines it was made on. `npm run check:private` scans
 * every tracked file for those, and CI runs it on each pull request.
 *
 * The private name itself is never written in this file, not even in pieces:
 * the file holds only its SHA-256 and its length. Every name-length window of
 * a normalised, letters-only line is hashed and compared with it, so spacing,
 * case and punctuation cannot hide the name. The hash list is a parameter, so
 * the tests plant a stand-in word of their own and never need the real name.
 *
 * A hit is reported by file and line only. The matched text is never printed,
 * and a file whose name carries the private name is reported without its path:
 * an error message must not become the leak.
 *
 * Usage: node scripts/check-private.mjs [repository-root]
 * Node built-ins plus fflate (an app dependency, used to open `.comic` files).
 * Pure helpers are exported for the unit tests.
 */
/* global process, console, URL, Buffer */

import { execFileSync } from 'node:child_process';
import { hash as cryptoHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

/** The repository this file sits in. */
export const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** Files listed here are skipped: one git path per line, `#` starts a comment. */
export const IGNORE_FILE = '.privateignore';

/** Why a hit is a hit, in words that never repeat the personal data. */
export const PRIVATE_NAME = 'a private name';
export const HOME_PATH = 'a home folder path';

/** Printed in place of a path that would itself reveal the private name. */
export const REDACTED_FILE = 'a file whose name holds a private name';

/** A comic too big to unpack safely: reported, but it does not fail the run. */
export const ARCHIVE_UNCHECKED = 'a comic archive too large to check';

/** A tracked file that could not be read: reported, but not fatal. */
export const UNREADABLE_FILE = 'a file that could not be read';

/**
 * The private name, as a hash and a length: never as text. A six-letter name
 * can still be brute-forced from a hash, but the file no longer prints it to
 * anyone who opens it, which is the leak this guard exists to stop.
 */
export const NAME_HASHES = Object.freeze([
  { length: 6, hash: '4aa5938b453b3ba447d1d68b1bfcd957616e0a9de5bc98f397cafceaaa18edc7' },
]);

/** Limits for unpacking a `.comic`: a repository file is never anywhere near. */
const MAX_COMIC_ENTRIES = 512;
const MAX_COMIC_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_COMIC_TOTAL_BYTES = 32 * 1024 * 1024;

/** A SHA-256, in lower-case hex: the only form in which a name is stored. */
export function sha256(text) {
  // The one-shot form: every window of every tracked line is hashed, and this
  // is measurably faster than a hash object per call.
  return cryptoHash('sha256', text, 'hex');
}

const PERCENT_RUN = /(?:%[0-9A-Fa-f]{2})+/g;
const ENTITY = /&#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}));/g;
const NAMED_ENTITY = /&(amp|lt|gt|quot|apos|nbsp);/g;
const NAMED_ENTITY_TEXT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const UNICODE_ESCAPE = /\\u(?:\{([0-9A-Fa-f]{1,6})\}|([0-9A-Fa-f]{4}))/g;
/** A tag, as XML, HTML and SVG write one; a bare `<` in prose is left alone. */
const TAG = /<\/?[A-Za-z][^<>]*>/g;
/** Anything that can hide the name from a plain text search. */
const NEEDS_WORK = /[%&\\<>]/;

/**
 * Percent-decoding, as a browser or a URL would: a run of `%XX` is bytes,
 * decoded as UTF-8, so `%6D` and a literal `m` end up the same.
 * @param {string} text
 */
export function decodePercent(text) {
  return text.replace(PERCENT_RUN, (run) => {
    const bytes = [];
    for (let index = 0; index + 2 < run.length + 1; index += 3) {
      bytes.push(Number.parseInt(run.slice(index + 1, index + 3), 16));
    }
    return Buffer.from(bytes).toString('utf8');
  });
}

/**
 * `&#77;` and `&#x4D;` as an SVG or HTML file would render them.
 * @param {string} text
 */
export function decodeEntities(text) {
  return text
    .replace(ENTITY, (whole, hex, decimal) => {
      const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10);
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return whole;
      return String.fromCodePoint(code);
    })
    .replace(NAMED_ENTITY, (whole, name) => NAMED_ENTITY_TEXT[name] ?? whole);
}

/**
 * `\u006d` and `\u{6d}`, as a JSON file would hold them.
 * @param {string} text
 */
export function decodeEscapes(text) {
  return text.replace(UNICODE_ESCAPE, (whole, braced, plain) => {
    const code = Number.parseInt(braced ?? plain, 16);
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return whole;
    return String.fromCodePoint(code);
  });
}

/**
 * The line as a reader would see it: escapes and entities decoded, tags
 * dropped, compatibility characters folded (a full-width letter is a letter).
 * Two passes, so a doubly encoded form unrolls too.
 * @param {string} text
 */
export function normalise(text) {
  let out = text;
  for (let pass = 0; pass < 2; pass += 1) {
    if (NEEDS_WORK.test(out)) {
      out = decodePercent(out);
      out = decodeEntities(out);
      out = decodeEscapes(out);
      out = out.replace(TAG, ' ');
    }
    out = out.normalize('NFKC');
  }
  return out;
}

/**
 * What is left to match on: the letters, in order, in lower case. Spaces
 * between single letters, hyphens, underscores and punctuation all vanish,
 * which is exactly what a reader would see.
 * @param {string} text
 */
export function lettersOnly(text) {
  return normalise(text).toLowerCase().replace(/[^a-z]+/g, '');
}

/** Hashes grouped by the length of the name they stand for. */
const HASH_INDEX = new WeakMap();

/**
 * @param {{ length: number, hash: string }[]} nameHashes
 * @returns {Map<number, Set<string>>}
 */
function hashIndex(nameHashes) {
  const cached = HASH_INDEX.get(nameHashes);
  if (cached) return cached;
  /** @type {Map<number, Set<string>>} */
  const index = new Map();
  for (const { length, hash } of nameHashes) {
    if (!index.has(length)) index.set(length, new Set());
    index.get(length)?.add(hash);
  }
  HASH_INDEX.set(nameHashes, index);
  return index;
}

/**
 * Does this line mention the private name? Every name-length window of the
 * line's letters is hashed and looked up, so the answer never depends on case,
 * spacing, punctuation, encoding or markup.
 * @param {string} text
 * @param {{ length: number, hash: string }[]} [nameHashes] stand-in hashes for the tests
 */
export function mentionsName(text, nameHashes = NAME_HASHES) {
  const letters = lettersOnly(text);
  if (letters.length === 0) return false;
  for (const [length, hashes] of hashIndex(nameHashes)) {
    if (hashes.size === 0 || letters.length < length) continue;
    for (let start = 0; start + length <= letters.length; start += 1) {
      if (hashes.has(sha256(letters.slice(start, start + length)))) return true;
    }
  }
  return false;
}

/** A URL is not a home folder, whatever its path happens to spell. */
const URL_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>`]+/gi;
/**
 * The home folder of a real machine, one pattern per spelling: a drive letter
 * with doubled separators as a diff writes it, the WSL mount, macOS `/Users`,
 * Git Bash `/c/Users`, Linux `/home`, and the backslash form Explorer gives.
 * The forward-slash forms must start a path, so a source folder such as
 * `src/pages/users/` is not mistaken for one.
 */
const HOME_PATTERNS = [
  { pattern: /[A-Za-z]:[\\/]{1,3}users[\\/]{1,3}([A-Za-z0-9._-]+)/gi },
  { pattern: /\/mnt\/[A-Za-z0-9]{1,10}\/users\/{1,3}([A-Za-z0-9._-]+)/gi },
  { pattern: /(?:^|[\s"'`(=[{:,;])(?:\/[A-Za-z]{1,6})?\/users\/{1,3}([A-Za-z0-9._-]+)/gi },
  { pattern: /(?:^|[\s"'`(=[{:,;])\/home\/{1,3}([A-Za-z0-9._-]+)/gi },
  { pattern: /\\{1,3}home\\{1,3}([A-Za-z0-9._-]+)/gi },
];
/** Account names that stand for "whoever runs this", not for a person. */
const PLACEHOLDERS = new Set(['user', 'username', 'you', 'me', 'app', 'runner', 'public', 'default']);

/**
 * Does this line hold a home folder of a real machine? Placeholders such as
 * `/home/user/` or `C:\Users\<you>` are documentation, not a leak, and a URL
 * path that merely contains the word is not a path on disk.
 * @param {string} text
 */
export function mentionsHomePath(text) {
  const withoutUrls = text.replace(URL_TEXT, ' ');
  for (const candidate of [withoutUrls, normalise(withoutUrls)]) {
    for (const { pattern } of HOME_PATTERNS) {
      pattern.lastIndex = 0;
      for (let match = pattern.exec(candidate); match; match = pattern.exec(candidate)) {
        const account = match[1].replace(/\.+$/, '').toLowerCase();
        if (account && !PLACEHOLDERS.has(account)) return true;
      }
    }
  }
  return false;
}

/**
 * The reason a line is a hit, or null when it is clean.
 * @param {string} line
 * @param {{ length: number, hash: string }[]} [nameHashes]
 * @returns {string|null}
 */
export function reasonFor(line, nameHashes = NAME_HASHES) {
  if (mentionsName(line, nameHashes)) return PRIVATE_NAME;
  if (mentionsHomePath(line)) return HOME_PATH;
  return null;
}

/**
 * Every hit in one text, as `{ line, reason }` with 1-based line numbers.
 * @param {string} text
 * @param {{ length: number, hash: string }[]} [nameHashes]
 * @returns {{ line: number, reason: string }[]}
 */
export function findProblems(text, nameHashes = NAME_HASHES) {
  /** @type {{ line: number, reason: string }[]} */
  const problems = [];
  text.split('\n').forEach((line, index) => {
    const reason = reasonFor(line, nameHashes);
    if (reason) problems.push({ line: index + 1, reason });
  });
  return problems;
}

/**
 * A file the browser or a child would choke on is not text and is not scanned
 * as UTF-8; Node's own rule is "a zero byte near the start means binary".
 * @param {Buffer} buffer
 */
export function isBinary(buffer) {
  return buffer.subarray(0, 8000).includes(0);
}

/**
 * The text of a buffer, whichever way it was saved. A byte-order mark settles
 * it: PowerShell 5 writes UTF-16, and a NUL after every letter is not a reason
 * to stop looking. Everything else that is not text is read as latin1, so the
 * plain ASCII letters of a pattern still line up byte for byte.
 * @param {Buffer} buffer
 * @returns {string}
 */
export function decodeBuffer(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const bytes = buffer.length - 2;
    const body = Buffer.from(buffer.subarray(2, 2 + (bytes - (bytes % 2))));
    body.swap16();
    return body.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  return isBinary(buffer) ? buffer.toString('latin1') : buffer.toString('utf8');
}

/**
 * A `.comic` is a zip: its entry names and its entries are scanned, with the
 * size and count limits above so a hostile archive cannot exhaust the run.
 * @param {Buffer} buffer
 * @param {{ length: number, hash: string }[]} nameHashes
 * @returns {{ findings: { line: number|null, reason: string }[], unchecked: boolean }}
 */
function scanComic(buffer, nameHashes) {
  /** @type {{ line: number|null, reason: string }[]} */
  const findings = [];
  let entries = 0;
  let total = 0;
  let unchecked = false;
  /** @type {Record<string, Uint8Array>} */
  let files;
  try {
    files = unzipSync(new Uint8Array(buffer), {
      filter(info) {
        entries += 1;
        if (info.name.length > 1024 || info.originalSize > MAX_COMIC_ENTRY_BYTES) {
          unchecked = true;
          return false;
        }
        total += info.originalSize;
        if (entries > MAX_COMIC_ENTRIES || total > MAX_COMIC_TOTAL_BYTES) {
          unchecked = true;
          return false;
        }
        return true;
      },
    });
  } catch {
    // Not a zip after all: read it the way any other file is read.
    return { findings: findProblems(decodeBuffer(buffer), nameHashes), unchecked: false };
  }
  for (const [name, content] of Object.entries(files)) {
    const reason = reasonFor(name, nameHashes);
    if (reason) findings.push({ line: null, reason });
    for (const hit of findProblems(decodeBuffer(Buffer.from(content)), nameHashes)) {
      findings.push(hit);
    }
  }
  return { findings, unchecked };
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
 * @typedef {object} Finding
 * @property {string} file the tracked path, or the redacted replacement
 * @property {number|null} line null when the hit is the file or the archive itself
 * @property {string} reason
 * @property {boolean} ignored a real hit that does not fail the run, or a file that could not be checked
 * @property {string} [note] a short suffix, never the matched text
 */

/**
 * Scan the repository, or a set of files given by a test.
 * @param {{ root?: string, files?: string[], nameHashes?: { length: number, hash: string }[] }} [options]
 * @returns {Finding[]}
 */
export function scanRepository({ root = repoRoot, files, nameHashes = NAME_HASHES } = {}) {
  const list = files ?? listTrackedFiles(root);
  const ignoreList = readIgnoreList(root);
  /** @type {Finding[]} */
  const findings = [];
  for (const file of list) {
    // A personal detail in a file name would be published just the same, and
    // .privateignore cannot buy a file name its privacy back: the check comes
    // first, and a hit here is always fatal.
    if (mentionsName(file, nameHashes)) {
      findings.push({ file, line: null, reason: PRIVATE_NAME, ignored: false });
      continue;
    }
    const ignored = isIgnored(file, ignoreList);
    const path = join(root, file);
    let stats;
    try {
      stats = lstatSync(path);
    } catch {
      continue; // a tracked path that is not in this worktree
    }
    if (!stats.isFile()) continue; // a folder, a symlink, a submodule
    let buffer;
    try {
      buffer = readFileSync(path);
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'unknown error';
      findings.push({ file, line: null, reason: UNREADABLE_FILE, ignored: true, note: code });
      continue;
    }
    if (/\.comic$/i.test(file)) {
      const { findings: hits, unchecked } = scanComic(buffer, nameHashes);
      for (const hit of hits) findings.push({ ...hit, file, ignored });
      if (unchecked) findings.push({ file, line: null, reason: ARCHIVE_UNCHECKED, ignored: true });
      continue;
    }
    for (const hit of findProblems(decodeBuffer(buffer), nameHashes)) {
      findings.push({ file, line: hit.line, reason: hit.reason, ignored });
    }
  }
  return findings;
}

/**
 * One finding as a line of output. The matched text is never printed, and a
 * path that holds the private name is replaced rather than repeated.
 * @param {Finding} finding
 * @param {{ length: number, hash: string }[]} [nameHashes]
 */
export function formatFinding(finding, nameHashes = NAME_HASHES) {
  const where = mentionsName(finding.file, nameHashes) ? REDACTED_FILE : finding.file;
  const at = finding.line === null ? where : `${where}:${finding.line}`;
  return `${at}: ${finding.reason}${finding.note ? ` (${finding.note})` : ''}`;
}

/** An error code, never the message: a message can hold an absolute path. */
function errorCode(error) {
  return typeof error?.code === 'string' ? error.code : 'unknown error';
}

/** @param {string} [root] */
function main(root = repoRoot) {
  let findings;
  try {
    findings = scanRepository({ root });
  } catch (error) {
    console.error(`check:private: cannot read the tracked files (${errorCode(error)}).`);
    process.exit(2);
  }
  const problems = findings.filter((finding) => !finding.ignored);
  for (const ignored of findings.filter((finding) => finding.ignored)) {
    console.error(`check:private: warning: ${formatFinding(ignored)}`);
  }
  if (problems.length === 0) {
    console.log('check:private: no private names or home folder paths in the tracked files.');
    return;
  }
  for (const problem of problems) {
    console.error(formatFinding(problem));
  }
  console.error(
    `check:private: ${problems.length} problem(s). Remove the personal data, or list a false positive in ${IGNORE_FILE}.`,
  );
  process.exit(1);
}

/**
 * Is this file the one node was asked to run? Resolved through symlinks, since
 * a checkout can be reached by another path, and case-insensitively on Windows,
 * where the same file has two spellings.
 */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    const self = realpathSync(fileURLToPath(import.meta.url));
    const entry = realpathSync(resolve(process.argv[1]));
    return process.platform === 'win32' ? self.toLowerCase() === entry.toLowerCase() : self === entry;
  } catch {
    return false;
  }
}

if (isMainModule()) main(process.argv[2] ? resolve(process.argv[2]) : repoRoot);
