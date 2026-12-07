/**
 * `scripts/check-private.mjs` is the only thing standing between a child's name
 * and a public repository, so it is tested on what it must catch, on what it
 * must let through, and on the one property that makes it safe to publish: the
 * guard's own source may not carry the name it looks for.
 *
 * The name is spelled here in two halves and joined at run time, as in the
 * script: a test that planted the plain word would leak it itself.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it, expect } from 'vitest';
import {
  HOME_PATH,
  PRIVATE_NAME,
  findProblems,
  isIgnored,
  mentionsName,
  repoRoot,
  scanRepository,
} from '../../scripts/check-private.mjs';

const NAME = ['maa', 'nit'].join('');
const upper = NAME.toUpperCase();
const title = NAME.charAt(0).toUpperCase() + NAME.slice(1);
const mixed = NAME
  .split('')
  .map((letter, index) => (index % 2 === 0 ? letter.toUpperCase() : letter))
  .join('');

/** A path built at run time, so this file holds no example of one. */
const path = (...parts) => parts.join('/');
const windowsPath = (...parts) => parts.join('\\');

/** The reasons of `text`, line by line. */
const reasons = (text) => findProblems(text).map((problem) => problem.reason);

const temps = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the private-name check', () => {
  it('matches any letter case', () => {
    for (const variant of [NAME, upper, title, mixed]) {
      expect(reasons(`The ${variant} stories`), variant).toEqual([PRIVATE_NAME]);
    }
  });

  it('matches the name inside a hyphenated, quoted or underscored word', () => {
    expect(reasons(`an earlier repository name: ${NAME}-comic-builder-app`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`${NAME}'s comic`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`folder ${NAME}_pages`)).toEqual([PRIVATE_NAME]);
    expect(reasons(`the ${NAME}Comic page`)).toEqual([PRIVATE_NAME]);
  });

  it('looks for the name inside a word, whatever its letter case', () => {
    for (const variant of [NAME, upper, title, mixed]) {
      expect(mentionsName(`the ${variant} page`), variant).toBe(true);
    }
    expect(mentionsName(`${NAME}s page`)).toBe(true);
    expect(mentionsName(title.slice(0, -1))).toBe(false);
    expect(mentionsName('a costume')).toBe(false);
  });

  it('reports the line the hit is on, and says nothing about the text', () => {
    const text = ['# A plan', '', `the ${title} comic`, 'a train'].join('\n');
    expect(findProblems(text)).toEqual([{ line: 3, reason: PRIVATE_NAME }]);
  });

  it('leaves ordinary text alone', () => {
    expect(reasons('A page about a train, a costume and a tower.')).toEqual([]);
    expect(reasons('')).toEqual([]);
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

  it('catches the WSL view of that folder', () => {
    expect(reasons(`open ${path('', 'mnt', 'c', 'Users', 'someone', 'notes.md')}`)).toEqual([HOME_PATH]);
    expect(reasons(`open ${path('', 'mnt', 'd', 'Users', 'someone')}`)).toEqual([HOME_PATH]);
  });

  it('catches any Linux account folder', () => {
    expect(reasons(`open ${path('', 'home', 'someone', 'notes.md')}`)).toEqual([HOME_PATH]);
    expect(reasons(`cd ${path('', 'home', 'swapnil', '.config')}/x`)).toEqual([HOME_PATH]);
  });

  it('does not mistake ordinary paths or the word "users" for one', () => {
    expect(reasons(path('src', 'pages', 'comic.md'))).toEqual([]);
    expect(reasons('the users must be 13 or older')).toEqual([]);
    expect(reasons('github.com/swapnil-jaiswal/repo')).toEqual([]);
  });
});

describe('scanning the repository', () => {
  it('passes on the current repository', () => {
    expect(scanRepository()).toEqual([]);
  });

  it('catches a planted name in a file, and a list of files given by a test', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-private-'));
    temps.push(dir);
    writeFileSync(join(dir, 'planted.md'), `# ${upper} pages\n`);
    expect(scanRepository({ root: dir, files: ['planted.md'] })).toEqual([
      { file: 'planted.md', line: 1, reason: PRIVATE_NAME },
    ]);
  });

  it('skips a binary file: a picture is not text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-private-'));
    temps.push(dir);
    writeFileSync(join(dir, 'cover.bin'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(NAME)]));
    expect(scanRepository({ root: dir, files: ['cover.bin'] })).toEqual([]);
  });

  it('skips a false positive listed in .privateignore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-private-'));
    temps.push(dir);
    writeFileSync(join(dir, 'listed.md'), `about ${NAME}\n`);
    writeFileSync(join(dir, '.privateignore'), '# a false positive\nlisted.md  # its own reason\n');
    expect(scanRepository({ root: dir, files: ['listed.md'] })).toEqual([]);
    expect(isIgnored('listed.md', ['listed.md'])).toBe(true);
    expect(isIgnored('listed.md.keep', ['listed.md'])).toBe(false);
    expect(isIgnored('docs/listed.md', ['docs'])).toBe(true);
  });

  it('publishes no plain name of its own, and passes on its own source', () => {
    for (const file of ['scripts/check-private.mjs', 'test/scripts/check-private.test.js']) {
      const source = readFileSync(join(repoRoot, file), 'utf8');
      expect(source.toLowerCase(), file).not.toContain(NAME.toLowerCase());
      // A comment with an example path in it would trip the guard on itself.
      expect(findProblems(source), file).toEqual([]);
    }
  });
});
