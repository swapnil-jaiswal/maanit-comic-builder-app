/**
 * `scripts/check-private.mjs` is the only thing standing between a child's name
 * and a public repository, so it is tested on what it must catch, on what it
 * must let through, and on the one property that makes it safe to publish: the
 * guard's own source may not carry the name it looks for.
 *
 * The name is not written here at all. The matching path is tested with a
 * stand-in word of the same shape, hashed through the exported hash list; when
 * `PRIVATE_NAME` is set, the real name is exercised through the default list as
 * well, and those few cases are skipped when it is not.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ARCHIVE_UNCHECKED,
  HOME_PATH,
  NAME_HASHES,
  PRIVATE_NAME,
  REDACTED_FILE,
  decodeBuffer,
  findProblems,
  formatFinding,
  isIgnored,
  mentionsHomePath,
  mentionsName,
  repoRoot,
  scanRepository,
  sha256,
} from '../../scripts/check-private.mjs';

/** The real name comes from the environment, never from this file. */
const HAS_NAME = Boolean(process.env.PRIVATE_NAME);
const NAME = process.env.PRIVATE_NAME ?? '';

/** A stand-in with the shape of a name: letters only, so it hashes the same way. */
const STAND_IN = 'quibble';
const STAND_IN_HASHES = [{ length: STAND_IN.length, hash: sha256(STAND_IN) }];

/** A path built at run time, so this file holds no example of one. */
const path = (...parts) => parts.join('/');
const windowsPath = (...parts) => parts.join('\\');

/** The reasons of `text`, line by line. */
const reasons = (text, nameHashes = STAND_IN_HASHES) =>
  findProblems(text, nameHashes).map((problem) => problem.reason);

/** The reasons of `text` under the shipped hash list, the one the command uses. */
const realReasons = (text) => findProblems(text).map((problem) => problem.reason);

/** Findings without the file, for a test that cares about the hit itself. */
const hits = (findings) => findings.map(({ line, reason, ignored }) => ({ line, reason, ignored }));

const percent = (word) =>
  [...word].map((letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`).join('');
const entities = (word, hex) =>
  [...word]
    .map((letter) => (hex ? `&#x${letter.charCodeAt(0).toString(16)};` : `&#${letter.charCodeAt(0)};`))
    .join('');
const escapes = (word) =>
  [...word].map((letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
const fullWidth = (word) =>
  [...word].map((letter) => String.fromCharCode(letter.charCodeAt(0) + 0xfee0)).join('');

const temps = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A scratch folder, removed after the test. */
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'check-private-'));
  temps.push(dir);
  return dir;
}

/** A scratch git repository holding `files`, as a tracked set. */
function tempRepo(files) {
  const dir = tempDir();
  spawnSync('git', ['init', '-q'], { cwd: dir, encoding: 'utf8' });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  spawnSync('git', ['add', '-A'], { cwd: dir, encoding: 'utf8' });
  return dir;
}

/** Run the command itself against a repository root. */
function runCli(root) {
  const script = join(repoRoot, 'scripts', 'check-private.mjs');
  const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout, stderr: result.stderr };
}

const utf16le = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
const utf16be = (text) => {
  const body = Buffer.from(text, 'utf16le');
  body.swap16();
  return Buffer.concat([Buffer.from([0xfe, 0xff]), body]);
};

const comic = (entries) => Buffer.from(zipSync(entries));

describe('the private-name check', () => {
  it('stores only a hash of the name, never its letters', () => {
    expect(NAME_HASHES.length).toBeGreaterThan(0);
    for (const { length, hash } of NAME_HASHES) {
      expect(length).toBeGreaterThan(2);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('matches the name under a stand-in hash, in any letter case', () => {
    for (const variant of [STAND_IN, STAND_IN.toUpperCase(), STAND_IN[0].toUpperCase() + STAND_IN.slice(1)]) {
      expect(reasons(`The ${variant} stories`), variant).toEqual([PRIVATE_NAME]);
    }
    const mixed = [...STAND_IN]
      .map((letter, index) => (index % 2 === 0 ? letter.toUpperCase() : letter))
      .join('');
    expect(reasons(`the ${mixed} page`)).toEqual([PRIVATE_NAME]);
  });

  it('matches inside a hyphenated, quoted or underscored word', () => {
    expect(reasons(`an earlier repository name: ${STAND_IN}-comic-builder-app`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`${STAND_IN}'s comic`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`folder ${STAND_IN}_pages`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`the ${STAND_IN}Comic page`)).toEqual([PRIVATE_NAME]);
  });

  it('ignores spaces, dots and dashes between single letters', () => {
    expect(reasons(STAND_IN.split('').join(' '))).toEqual([PRIVATE_NAME]);
    expect(reasons(STAND_IN.split('').join('.'))).toEqual([PRIVATE_NAME]);
    expect(reasons(STAND_IN.split('').join(' - '))).toEqual([PRIVATE_NAME]);
    expect(reasons(`a n d ${STAND_IN.split('').join(' ')} a n d`)).toEqual([PRIVATE_NAME]);
  });

  it('decodes percent escapes before matching', () => {
    expect(percent(STAND_IN)).toContain('%');
    expect(reasons(`https://example.test/?q=${percent(STAND_IN)}`)).toEqual([PRIVATE_NAME]);
  });

  it('decodes HTML and XML character references before matching', () => {
    expect(reasons(`<title>${entities(STAND_IN)}</title>`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`<title>${entities(STAND_IN, true)}</title>`)).toEqual([PRIVATE_NAME]);
  });

  it('decodes JSON unicode escapes before matching', () => {
    expect(reasons(`{"title":"${escapes(STAND_IN)}"}`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`{"title":"\\u{${STAND_IN.charCodeAt(0).toString(16)}}\\u{${STAND_IN.charCodeAt(1).toString(16)}}"}`)).toEqual(
      [],
    );
  });

  it('sees through markup, so a name split across tspan tags is still a name', () => {
    const [first, ...rest] = [...STAND_IN];
    const svg = `<text><tspan>${first}</tspan><tspan>${rest.join('')}</tspan></text>`;
    expect(reasons(svg)).toEqual([PRIVATE_NAME]);
    expect(reasons('<svg><text>a train</text></svg>')).toEqual([]);
  });

  it('folds compatibility characters, so full-width letters are letters', () => {
    expect(reasons(fullWidth(STAND_IN))).toEqual([PRIVATE_NAME]);
  });

  it('says nothing about the text, only where the hit is', () => {
    const text = ['# A plan', '', `the ${STAND_IN} comic`, 'a train'].join('\n');
    expect(findProblems(text, STAND_IN_HASHES)).toEqual([{ line: 3, reason: PRIVATE_NAME }]);
  });

  it('leaves ordinary text alone', () => {
    expect(reasons('A page about a train, a costume and a tower.')).toEqual([]);
    expect(reasons(STAND_IN.slice(0, -1))).toEqual([]);
    expect(reasons('')).toEqual([]);
  });
});

describe('the private name from the environment', () => {
  it.skipIf(!HAS_NAME)('matches the real name through the default hash list', () => {
    for (const variant of [NAME, NAME.toUpperCase(), NAME[0].toUpperCase() + NAME.slice(1)]) {
      expect(realReasons(`The ${variant} stories`), variant).toEqual([PRIVATE_NAME]);
    }
    expect(mentionsName(NAME)).toBe(true);
  });

  it.skipIf(!HAS_NAME)('matches the real name in its encoded forms', () => {
    for (const encoded of [percent(NAME), entities(NAME), entities(NAME, true), escapes(NAME), fullWidth(NAME)]) {
      expect(realReasons(encoded)).toEqual([PRIVATE_NAME]);
    }
    expect(realReasons(NAME.split('').join(' '))).toEqual([PRIVATE_NAME]);
  });

  it.skipIf(!HAS_NAME)('publishes no plain name of its own, and passes on its own source', () => {
    const files = ['scripts/check-private.mjs', 'test/scripts/check-private.test.js'];
    for (const file of files) {
      const source = readFileSync(join(repoRoot, file), 'utf8');
      expect(source.toLowerCase(), file).not.toContain(NAME.toLowerCase());
      // A comment with an example path in it would trip the guard on itself.
      expect(findProblems(source), file).toEqual([]);
    }
  });
});

describe('the home-folder check', () => {
  it('catches a Windows home folder, single or double slashed', () => {
    expect(reasons(`open ${windowsPath('C:', 'Users', 'someone', 'Desktop')}`)).toEqual([HOME_PATH]);
    expect(reasons(`open ${windowsPath('D:', 'Users', 'someone')}`)).toEqual([HOME_PATH]);
    // As a document writes it in JSON or a diff, with doubled separators.
    expect(reasons(`"${['C:', 'Users', 'someone'].join('\\\\')}"`)).toEqual([HOME_PATH]);
    expect(reasons(`see ${['C:', 'Users', 'someone'].join('/')}`)).toEqual([HOME_PATH]);
  });

  it('catches the WSL view of that folder, whatever the case of "users"', () => {
    expect(reasons(`open ${path('', 'mnt', 'c', 'Users', 'someone', 'notes.md')}`)).toEqual([HOME_PATH]);
    expect(reasons(`open ${path('', 'mnt', 'c', 'users', 'Alice', 'notes.md')}`)).toEqual([HOME_PATH]);
    expect(reasons(`open ${path('', 'mnt', 'd', 'Users', 'someone')}`)).toEqual([HOME_PATH]);
  });

  it('catches a Linux account folder at the end of a line or before punctuation', () => {
    expect(reasons(`open ${path('', 'home', 'someone', 'notes.md')}`)).toEqual([HOME_PATH]);
    expect(reasons(`HOME=${path('', 'home', 'someone')}`)).toEqual([HOME_PATH]);
    expect(reasons(`"${path('', 'home', 'someone')}": permission denied`)).toEqual([HOME_PATH]);
    expect(reasons(`cd ${path('', 'home', 'someone')}, then run it`)).toEqual([HOME_PATH]);
  });

  it('catches the backslash spellings Explorer and WSL give', () => {
    expect(reasons(windowsPath('', '', 'wsl$', 'Ubuntu', 'home', 'someone', 'app'))).toEqual([HOME_PATH]);
    expect(reasons(windowsPath('', '', 'wsl.localhost', 'Ubuntu-24.04', 'home', 'someone'))).toEqual([HOME_PATH]);
    expect(reasons(windowsPath('', 'home', 'someone', 'app'))).toEqual([HOME_PATH]);
  });

  it('catches macOS and Git Bash home folders', () => {
    expect(reasons(`open ${path('', 'Users', 'someone', 'Library')}`)).toEqual([HOME_PATH]);
    expect(reasons(`open ${path('', 'c', 'Users', 'someone', 'repo')}`)).toEqual([HOME_PATH]);
  });

  it('does not mistake a URL for a path on disk', () => {
    expect(reasons('see https://example.org/home/docs/intro')).toEqual([]);
    expect(reasons('see https://example.com/Users/alice/profile')).toEqual([]);
    expect(reasons('see http://example.test/home/user/x and http://example.test/home/someone')).toEqual([]);
  });

  it('does not mistake a placeholder account for a person', () => {
    for (const account of ['user', 'username', 'you', 'me', 'app', 'runner']) {
      expect(reasons(path('', 'home', account, 'site')), account).toEqual([]);
    }
    expect(reasons(`${path('', 'home', 'user')}.`)).toEqual([]);
    expect(reasons(windowsPath('C:', 'Users', 'Public', 'docs'))).toEqual([]);
    expect(reasons(windowsPath('C:', 'Users', 'Default', 'ntuser.dat'))).toEqual([]);
    expect(reasons(windowsPath('C:', 'Users', '<you>', 'Downloads'))).toEqual([]);
  });

  it('does not mistake ordinary paths or the word "users" for one', () => {
    expect(reasons(path('src', 'pages', 'comic.md'))).toEqual([]);
    // A source folder that happens to be called users or home is not a home.
    expect(reasons(path('src', 'pages', 'users', 'index.js'))).toEqual([]);
    expect(reasons(path('src', 'pages', 'home', 'index.js'))).toEqual([]);
    expect(reasons('the users must be 13 or older')).toEqual([]);
    expect(reasons('github.com/swapnil-jaiswal/repo')).toEqual([]);
    expect(reasons(['%USERPROFILE%', 'Desktop'].join('\\'))).toEqual([]);
    expect(reasons(path('', 'home'))).toEqual([]);
    expect(mentionsHomePath('~/.config/app')).toBe(false);
  });
});

describe('reading a file', () => {
  it('decodes UTF-16 with a byte-order mark instead of calling it binary', () => {
    expect(decodeBuffer(utf16le('the quibble pages'))).toContain('quibble');
    expect(decodeBuffer(utf16be('the quibble pages'))).toContain('quibble');
  });

  it('reads other binary files as latin1, so plain letters still line up', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]), Buffer.from('quibble', 'latin1')]);
    expect(decodeBuffer(png)).toContain('quibble');
  });
});

describe('scanning the repository', () => {
  it('passes on the current repository', { timeout: 60000 }, () => {
    expect(scanRepository()).toEqual([]);
  });

  it('catches a planted stand-in in a file, given as a list by a test', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'planted.md'), `# ${STAND_IN.toUpperCase()} pages\n`);
    expect(scanRepository({ root: dir, files: ['planted.md'], nameHashes: STAND_IN_HASHES })).toEqual([
      { file: 'planted.md', line: 1, reason: PRIVATE_NAME, ignored: false },
    ]);
  });

  it('catches a name saved as UTF-16 with a byte-order mark', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'note.md'), utf16le(`the ${STAND_IN} pages\n`));
    writeFileSync(join(dir, 'big.md'), utf16be(`the ${STAND_IN} pages\n`));
    expect(hits(scanRepository({ root: dir, files: ['note.md', 'big.md'], nameHashes: STAND_IN_HASHES }))).toEqual([
      { line: 1, reason: PRIVATE_NAME, ignored: false },
      { line: 1, reason: PRIVATE_NAME, ignored: false },
    ]);
  });

  it('still scans a binary file for the plain letters of a name', () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, 'cover.bin'),
      Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from(`\u0000${STAND_IN}\u0000`, 'latin1')]),
    );
    expect(hits(scanRepository({ root: dir, files: ['cover.bin'], nameHashes: STAND_IN_HASHES }))).toEqual([
      { line: 1, reason: PRIVATE_NAME, ignored: false },
    ]);
  });

  it('scans the entries of a .comic archive', () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, 'plain.comic'),
      comic({ 'comic.json': strToU8(JSON.stringify({ title: STAND_IN, pages: [] })) }),
    );
    writeFileSync(join(dir, 'named.comic'), comic({ [`${STAND_IN}.json`]: strToU8('{}') }));
    writeFileSync(
      join(dir, 'binary.comic'),
      comic({ 'comic.json': strToU8('{}'), 'page.png': Buffer.from(`\u0000${STAND_IN}`, 'latin1') }),
    );
    const files = ['plain.comic', 'named.comic', 'binary.comic'];
    // plain.comic: the JSON entry; named.comic: the entry name; binary.comic:
    // the latin1 page image, which is not text but still carries the letters.
    expect(hits(scanRepository({ root: dir, files, nameHashes: STAND_IN_HASHES }))).toEqual([
      { line: 1, reason: PRIVATE_NAME, ignored: false },
      { line: null, reason: PRIVATE_NAME, ignored: false },
      { line: 1, reason: PRIVATE_NAME, ignored: false },
    ]);
  });

  it('reports a comic too big to unpack, and does not fail the run on it', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'huge.comic'), comic({ ['x'.repeat(2000)]: strToU8('{}') }));
    const findings = scanRepository({ root: dir, files: ['huge.comic'], nameHashes: STAND_IN_HASHES });
    expect(findings).toEqual([{ file: 'huge.comic', line: null, reason: ARCHIVE_UNCHECKED, ignored: true }]);
    expect(findings.filter((finding) => !finding.ignored)).toEqual([]);
  });

  it('reads a .comic that is not a zip at all as plain text', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'broken.comic'), `not a zip: ${STAND_IN}\n`);
    expect(hits(scanRepository({ root: dir, files: ['broken.comic'], nameHashes: STAND_IN_HASHES }))).toEqual([
      { line: 1, reason: PRIVATE_NAME, ignored: false },
    ]);
  });

  it('skips a folder, a symlink and a path that is not there', () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'folder'));
    writeFileSync(join(dir, 'target.md'), 'clean\n');
    symlinkSync(join(dir, 'target.md'), join(dir, 'link.md'));
    expect(scanRepository({ root: dir, files: ['folder', 'link.md', 'gone.md'], nameHashes: STAND_IN_HASHES })).toEqual(
      [],
    );
  });

  it('lists a false positive in .privateignore as a warning, not a pass', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'listed.md'), `about ${STAND_IN}\n`);
    writeFileSync(join(dir, '.privateignore'), '# a false positive\nlisted.md  # its own reason\n');
    expect(scanRepository({ root: dir, files: ['listed.md'], nameHashes: STAND_IN_HASHES })).toEqual([
      { file: 'listed.md', line: 1, reason: PRIVATE_NAME, ignored: true },
    ]);
    expect(isIgnored('listed.md', ['listed.md'])).toBe(true);
    expect(isIgnored('listed.md.keep', ['listed.md'])).toBe(false);
    expect(isIgnored('docs/listed.md', ['docs'])).toBe(true);
  });

  it('reports a file name that holds the name even when it is on the ignore list', () => {
    const dir = tempDir();
    const file = `${STAND_IN}-notes.md`;
    writeFileSync(join(dir, file), 'clean text\n');
    writeFileSync(join(dir, '.privateignore'), `${file}\n`);
    expect(scanRepository({ root: dir, files: [file], nameHashes: STAND_IN_HASHES })).toEqual([
      { file, line: null, reason: PRIVATE_NAME, ignored: false },
    ]);
  });
});

describe('what a hit prints', () => {
  it('never repeats a path that holds the name', () => {
    const finding = { file: `docs/${STAND_IN}-notes.md`, line: 12, reason: PRIVATE_NAME, ignored: false };
    const line = formatFinding(finding, STAND_IN_HASHES);
    expect(line).toBe(`${REDACTED_FILE}:12: ${PRIVATE_NAME}`);
    expect(line).not.toContain(STAND_IN);
    expect(formatFinding({ ...finding, line: null }, STAND_IN_HASHES)).toBe(`${REDACTED_FILE}: ${PRIVATE_NAME}`);
  });

  it('prints an ordinary path and line as they are', () => {
    expect(formatFinding({ file: 'docs/plan.md', line: 3, reason: HOME_PATH, ignored: false })).toBe(
      'docs/plan.md:3: a home folder path',
    );
    expect(formatFinding({ file: 'docs/plan.md', line: null, reason: HOME_PATH, ignored: false })).toBe(
      'docs/plan.md: a home folder path',
    );
  });
});

describe('the command', () => {
  it('exits 1 on a hit, and never prints the matched text', () => {
    const account = 'zzq7veil';
    const dir = tempRepo({ 'docs/plan.md': `open ${path('', 'home', account)}/notes.md\n` });
    const result = runCli(dir);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(HOME_PATH);
    expect(result.stderr).toContain('docs/plan.md:1');
    expect(result.out).not.toContain(account);
  });

  it('prints a warning and still exits 0 when the hit is on the ignore list', () => {
    const dir = tempRepo({
      'docs/plan.md': `open ${path('', 'home', 'zzq7veil')}/notes.md\n`,
      '.privateignore': 'docs/plan.md\n',
    });
    const result = runCli(dir);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain('check:private: warning:');
    expect(result.stderr).toContain(HOME_PATH);
    expect(result.out).not.toContain('zzq7veil');
  });

  it('runs when the script is reached through a symlink', (ctx) => {
    // A checkout reached by another path must still guard: comparing the two
    // paths as text made the command exit 0 with no output at all.
    const dir = tempDir();
    const link = join(dir, 'check-private.mjs');
    try {
      symlinkSync(join(repoRoot, 'scripts', 'check-private.mjs'), link);
    } catch {
      // A Windows drive seen from WSL cannot always make a symlink; there is
      // then no second path to reach the script by. Linux CI still runs this.
      ctx.skip();
      return;
    }
    const result = spawnSync(process.execPath, [link, repoRoot], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no private names or home folder paths');
  }, 20000);

  it('exits 2 with an error code, not a path, when the files cannot be listed', () => {
    const dir = tempDir();
    const result = runCli(dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('check:private: cannot read the tracked files (');
    expect(result.out).not.toContain(dir);
  });

  it.skipIf(!HAS_NAME)('exits 1 on the real name, and never prints it or a path holding it', () => {
    const dir = tempRepo({
      'docs/plan.md': `the ${NAME} pages\n`,
      [`docs/${NAME}-notes.md`]: 'clean text\n',
    });
    const result = runCli(dir);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(PRIVATE_NAME);
    expect(result.stderr).toContain(REDACTED_FILE);
    expect(result.out.toLowerCase()).not.toContain(NAME.toLowerCase());
  });
});
