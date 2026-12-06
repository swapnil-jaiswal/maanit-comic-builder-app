import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readPublication,
  checkFiles,
  galleryHtml,
  main,
  escapeHtml,
  MAX_FILE_BYTES,
} from '../../scripts/build-gallery.mjs';

/** @type {string} */
let root;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gallery-test-'));
  // The warnings are meant for the Action log, not for the test output.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

/**
 * Write a valid comic folder.
 * @param {string} slug
 * @param {object} [overrides] Fields that replace the defaults in publication.json.
 * @param {{extraFiles?: object}} [options] Extra files to write, keyed by path.
 * @returns {Promise<string>}
 */
async function makeComic(slug, overrides = {}, options = {}) {
  const dir = join(root, 'comics', slug);
  await mkdir(join(dir, 'pages'), { recursive: true });
  const publication = {
    format: 'comic-studio-publication',
    version: 1,
    title: 'The Moon Rocket',
    credit: 'Nova',
    pages: 3,
    published: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
  await writeFile(join(dir, 'publication.json'), JSON.stringify(publication));
  await writeFile(join(dir, 'index.html'), '<!doctype html><title>reader</title>');
  await writeFile(join(dir, 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  await writeFile(join(dir, 'pages', 'page-01.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  for (const [name, content] of Object.entries(options.extraFiles ?? {})) {
    await writeFile(join(dir, name), content);
  }
  return dir;
}

describe('readPublication', () => {
  it('reads a valid publication', async () => {
    const dir = await makeComic('moon-rocket');
    expect(await readPublication(dir)).toEqual({
      slug: 'moon-rocket',
      title: 'The Moon Rocket',
      credit: 'Nova',
      pages: 3,
      published: '2026-05-01T10:00:00.000Z',
      dir,
    });
  });

  it('accepts a missing published date and sorts it later', async () => {
    const dir = await makeComic('no-date', { published: undefined });
    const item = await readPublication(dir);
    expect(item).not.toBeNull();
    expect(item.published).toBe('');
  });

  it('refuses a folder name that is not a slug', async () => {
    expect(await readPublication(await makeComic('Bad Slug'))).toBeNull();
    expect(await readPublication(await makeComic('_under'))).toBeNull();
    expect(await readPublication(await makeComic('a'.repeat(41)))).toBeNull();
  });

  it('refuses broken JSON', async () => {
    const dir = await makeComic('broken');
    await writeFile(join(dir, 'publication.json'), '{"format": "comic-studio-publication",');
    expect(await readPublication(dir)).toBeNull();
  });

  it('refuses the wrong format, version, title, credit or page count', async () => {
    expect(await readPublication(await makeComic('wrong-format', { format: 'comic-studio' }))).toBeNull();
    expect(await readPublication(await makeComic('wrong-version', { version: 2 }))).toBeNull();
    expect(await readPublication(await makeComic('empty-title', { title: '' }))).toBeNull();
    expect(await readPublication(await makeComic('long-title', { title: 'x'.repeat(81) }))).toBeNull();
    expect(await readPublication(await makeComic('no-credit', { credit: 5 }))).toBeNull();
    expect(await readPublication(await makeComic('long-credit', { credit: 'x'.repeat(31) }))).toBeNull();
    expect(await readPublication(await makeComic('no-pages', { pages: 0 }))).toBeNull();
    expect(await readPublication(await makeComic('many-pages', { pages: 201 }))).toBeNull();
    expect(await readPublication(await makeComic('float-pages', { pages: 2.5 }))).toBeNull();
  });

  it('refuses a folder without publication.json, index.html or cover.jpg', async () => {
    const dir = await makeComic('no-cover');
    await rm(join(dir, 'cover.jpg'));
    expect(await readPublication(dir)).toBeNull();
    expect(await readPublication(join(root, 'comics', 'nothing-here'))).toBeNull();
  });
});

describe('checkFiles', () => {
  it('accepts a comic that is only its reader', async () => {
    const dir = await makeComic('clean');
    expect(await checkFiles(dir)).toEqual({ ok: true, problems: [] });
  });

  it('refuses an extra file such as evil.js', async () => {
    const dir = await makeComic('extra', {}, { extraFiles: { 'evil.js': 'alert(1)' } });
    const result = await checkFiles(dir);
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toContain('evil.js');
  });

  it('refuses a page with the wrong name or in the wrong folder', async () => {
    const dir = await makeComic('bad-pages');
    await writeFile(join(dir, 'pages', 'page-01.png'), 'x');
    await writeFile(join(dir, 'reader.js'), 'x');
    const result = await checkFiles(dir);
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(2);
  });

  it('refuses a file over the size limit', async () => {
    const dir = await makeComic('huge');
    const big = join(dir, 'pages', 'page-02.jpg');
    await writeFile(big, '');
    await truncate(big, MAX_FILE_BYTES + 1);
    const result = await checkFiles(dir);
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toContain('bigger than 12 MB');
  });

  it('refuses a symlink', async () => {
    const dir = await makeComic('linked');
    await symlink(join(dir, 'cover.jpg'), join(dir, 'pages', 'page-02.jpg'));
    const result = await checkFiles(dir);
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toContain('symlink');
  });
});

describe('galleryHtml', () => {
  const comic = (slug, title, published, credit = 'Nova') => ({ slug, title, credit, published, pages: 2 });

  it('lists the newest comic first', () => {
    const html = galleryHtml([
      comic('old', 'Old One', '2026-01-01T00:00:00.000Z'),
      comic('new', 'New One', '2026-06-01T00:00:00.000Z'),
      comic('middle', 'Middle One', '2026-03-01T00:00:00.000Z'),
    ]);
    expect(html.indexOf('New One')).toBeLessThan(html.indexOf('Middle One'));
    expect(html.indexOf('Middle One')).toBeLessThan(html.indexOf('Old One'));
  });

  it('links to ../comics/<slug>/ and lazy-loads the cover', () => {
    const html = galleryHtml([comic('moon-rocket', 'Moon', '2026-01-01T00:00:00.000Z')], '../');
    expect(html).toContain('href="../comics/moon-rocket/"');
    expect(html).toContain('src="../comics/moon-rocket/cover.jpg"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('by Nova');
  });

  it('escapes the title and credit', () => {
    const html = galleryHtml([comic('x', '<script>alert("boo")</script>', '', 'Ben & Co "2"')]);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Ben &amp; Co &quot;2&quot;');
  });

  it('says when there are no comics', () => {
    const html = galleryHtml([], '../');
    expect(html).toContain('Comic gallery');
    expect(html).toContain('No comics yet.');
    expect(html).not.toContain('<ul');
  });
});

describe('main', () => {
  it('copies the good comics and writes the gallery index', async () => {
    await makeComic('moon-rocket', { title: 'The Moon Rocket', published: '2026-05-01T00:00:00.000Z' });
    await makeComic('sock-detective', { title: 'Sock Detective', published: '2026-07-01T00:00:00.000Z' });
    await makeComic('evil', {}, { extraFiles: { 'evil.js': 'alert(1)' } });
    await makeComic('Bad Name');
    const dist = join(root, 'dist');

    const result = await main(join(root, 'comics'), dist);

    expect(result.built).toEqual(['moon-rocket', 'sock-detective']);
    expect(result.skipped.sort()).toEqual(['Bad Name', 'evil']);

    const index = await readFile(join(dist, 'gallery', 'index.html'), 'utf8');
    expect(index.indexOf('Sock Detective')).toBeLessThan(index.indexOf('The Moon Rocket'));
    expect(await readFile(join(dist, 'comics', 'moon-rocket', 'cover.jpg'))).toEqual(
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    expect(await readFile(join(dist, 'comics', 'moon-rocket', 'pages', 'page-01.jpg'))).toEqual(
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    // The comic that carried a script is not published at all.
    await expect(readFile(join(dist, 'comics', 'evil', 'evil.js'))).rejects.toThrow();
    await expect(readFile(join(dist, 'comics', 'Bad Name', 'index.html'))).rejects.toThrow();
  });

  it('writes an empty gallery when the comics folder is missing', async () => {
    const dist = join(root, 'dist');
    const result = await main(join(root, 'no-comics'), dist);
    expect(result).toEqual({ built: [], skipped: [] });
    expect(await readFile(join(dist, 'gallery', 'index.html'), 'utf8')).toContain('No comics yet.');
  });

  it('replaces an old copy in dist instead of mixing folders', async () => {
    await makeComic('moon-rocket');
    const dist = join(root, 'dist');
    await writeFile(join(root, 'placeholder'), '');
    await mkdir(join(dist, 'comics', 'moon-rocket'), { recursive: true });
    await writeFile(join(dist, 'comics', 'moon-rocket', 'stale.html'), 'old');
    await main(join(root, 'comics'), dist);
    await expect(readFile(join(dist, 'comics', 'moon-rocket', 'stale.html'))).rejects.toThrow();
    expect(await readFile(join(dist, 'comics', 'moon-rocket', 'index.html'), 'utf8')).toContain('reader');
  });
});

describe('escapeHtml', () => {
  it('escapes the five characters that matter', () => {
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
  });
});
