/**
 * Unit tests for the publish package's pure helpers: folder names, file
 * names, publication.json and the reader page. Drawing pages as JPEGs needs
 * a browser canvas, so it is checked by hand in the app, not here
 * (docs/FORMAT.md §2a, plan B7).
 */
import { describe, it, expect } from 'vitest';
import { slugify, cleanCredit, publishTitle, pageFileName, pageFileNames, zipEntryNames } from '../../src/packages/publish/names.js';
import { publicationJson, isoDate } from '../../src/packages/publish/publication.js';
import { readerHtml, escapeHtml, scriptJson } from '../../src/packages/publish/reader.js';

describe('slugify', () => {
  it('makes a lowercase folder name from a title', () => {
    expect(slugify('My Comic')).toBe('my-comic');
    expect(slugify('JJ & Mikey!')).toBe('jj-mikey');
    expect(slugify('  Spaces   and   gaps  ')).toBe('spaces-and-gaps');
  });

  it('never returns an empty name', () => {
    expect(slugify('!!!')).toBe('my-comic');
    expect(slugify('')).toBe('my-comic');
    expect(slugify(undefined)).toBe('my-comic');
    expect(slugify(null)).toBe('my-comic');
    expect(slugify('🎉🎉')).toBe('my-comic');
  });

  it('uses only a-z, 0-9 and single dashes', () => {
    const slug = slugify('Café déjà vu — 100% Awesome!!');
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(slug).toBe('caf-d-j-vu-100-awesome');
  });

  it('is at most 40 characters and never ends with a dash', () => {
    const long = slugify('A very long comic title that keeps going and going and going forever');
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('-')).toBe(false);
    // A dash exactly at the cut must be trimmed, not left behind.
    expect(slugify('a'.repeat(39) + ' b')).toBe('a'.repeat(39));
    // 38 letters, a dash and one more letter fit in 40, so the word is kept.
    expect(slugify('a'.repeat(38) + ' bc')).toBe('a'.repeat(38) + '-b');
  });
});

describe('cleanCredit', () => {
  it('keeps letters, digits, spaces, dashes, underscores and dots', () => {
    expect(cleanCredit('MJ')).toBe('MJ');
    expect(cleanCredit('  MJ  ')).toBe('MJ');
    expect(cleanCredit('MJ-2_the.best')).toBe('MJ-2_the.best');
  });

  it('drops anything else', () => {
    expect(cleanCredit('MJ! <3')).toBe('MJ 3');
    expect(cleanCredit('<script>')).toBe('script');
    expect(cleanCredit('Zoë')).toBe('Zo');
  });

  it('is at most 30 characters and never blank-padded', () => {
    const credit = cleanCredit('a'.repeat(40));
    expect(credit.length).toBe(30);
    expect(cleanCredit('a'.repeat(28) + ' bc')).toBe('a'.repeat(28) + ' b');
    expect(cleanCredit('')).toBe('');
    expect(cleanCredit(undefined)).toBe('');
    expect(cleanCredit('!!!')).toBe('');
  });
});

describe('publishTitle', () => {
  it('trims the name and never returns an empty title', () => {
    expect(publishTitle('  My Comic  ')).toBe('My Comic');
    expect(publishTitle('')).toBe('My comic');
    expect(publishTitle('   ')).toBe('My comic');
    expect(publishTitle(undefined)).toBe('My comic');
    expect(publishTitle(null)).toBe('My comic');
  });

  it('keeps at most the 80 characters the gallery accepts', () => {
    expect(publishTitle('x'.repeat(120))).toBe('x'.repeat(80));
    expect(publishTitle(`  ${'y'.repeat(90)}  `)).toBe('y'.repeat(80));
    // Cutting at 80 must not leave a blank at the end.
    expect(publishTitle(`${'z'.repeat(79)} `)).toBe('z'.repeat(79));
  });
});

describe('zipEntryNames', () => {
  it('puts every entry inside one folder named after the slug', () => {
    expect(zipEntryNames('moon-rocket', pageFileNames(2))).toEqual([
      'moon-rocket/index.html',
      'moon-rocket/cover.jpg',
      'moon-rocket/publication.json',
      'moon-rocket/pages/page-01.jpg',
      'moon-rocket/pages/page-02.jpg',
    ]);
  });

  it('keeps the pages in reading order and copes with no pages', () => {
    const names = zipEntryNames('a-comic', pageFileNames(12));
    expect(names).toHaveLength(15);
    expect(names[names.length - 1]).toBe('a-comic/pages/page-12.jpg');
    expect(zipEntryNames('a-comic', [])).toEqual([
      'a-comic/index.html',
      'a-comic/cover.jpg',
      'a-comic/publication.json',
    ]);
  });

  it('falls back to a folder name when the slug is empty', () => {
    expect(zipEntryNames('', [])[0]).toBe('my-comic/index.html');
    expect(zipEntryNames(undefined, [])[1]).toBe('my-comic/cover.jpg');
  });
});

describe('pageFileName', () => {
  it('numbers pages with two digits', () => {
    expect(pageFileName(0, 12)).toBe('pages/page-01.jpg');
    expect(pageFileName(8, 12)).toBe('pages/page-09.jpg');
    expect(pageFileName(9, 12)).toBe('pages/page-10.jpg');
    expect(pageFileName(11, 12)).toBe('pages/page-12.jpg');
  });

  it('uses three digits once there are more than 99 pages', () => {
    expect(pageFileName(0, 100)).toBe('pages/page-001.jpg');
    expect(pageFileName(99, 100)).toBe('pages/page-100.jpg');
    expect(pageFileName(0, 60)).toBe('pages/page-01.jpg');
  });

  it('falls back to page 1 for a bad index', () => {
    expect(pageFileName(-1, 12)).toBe('pages/page-01.jpg');
    expect(pageFileName('nonsense', 12)).toBe('pages/page-01.jpg');
  });

  it('lists every page in reading order', () => {
    expect(pageFileNames(3)).toEqual(['pages/page-01.jpg', 'pages/page-02.jpg', 'pages/page-03.jpg']);
    expect(pageFileNames(0)).toEqual([]);
  });
});

describe('publicationJson', () => {
  it('writes the publication fields', () => {
    const text = publicationJson({
      title: 'JJ & Mikey',
      credit: 'MJ',
      pages: 12,
      date: new Date(2026, 11, 6),
    });
    expect(JSON.parse(text)).toEqual({
      format: 'comic-studio-publication',
      version: 1,
      title: 'JJ & Mikey',
      credit: 'MJ',
      pages: 12,
      published: '2026-12-06',
    });
  });

  it('keeps a title with quotes as data, not as broken JSON', () => {
    const text = publicationJson({ title: 'He said "hi"', credit: 'A.B', pages: 1, date: new Date(2026, 0, 2) });
    expect(JSON.parse(text).title).toBe('He said "hi"');
    expect(JSON.parse(text).published).toBe('2026-01-02');
  });

  it('writes dates with two-digit months and days', () => {
    expect(isoDate(new Date(2026, 2, 9))).toBe('2026-03-09');
    expect(isoDate(new Date('not a date'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('never writes a negative page count', () => {
    expect(JSON.parse(publicationJson({ title: 'x', credit: '', pages: -3 })).pages).toBe(0);
  });
});

describe('readerHtml', () => {
  const pages = ['pages/page-01.jpg', 'pages/page-02.jpg', 'pages/page-03.jpg'];

  it('shows the title, the credit and the page count', () => {
    const html = readerHtml({ title: 'My Comic', credit: 'MJ', pageFiles: pages });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<title>My Comic</title>');
    expect(html).toContain('by MJ');
    expect(html).toContain('Page 1 of 3');
    expect(html).toContain('⬅️ Back');
    expect(html).toContain('Next ➡️');
  });

  it('keeps the page list in the script', () => {
    const html = readerHtml({ title: 'My Comic', credit: 'MJ', pageFiles: pages });
    expect(html).toContain('"pages/page-01.jpg"');
    expect(html).toContain('"pages/page-03.jpg"');
  });

  it('has the strict content security policy', () => {
    const html = readerHtml({ title: 'x', credit: 'y', pageFiles: pages });
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">`,
    );
    // Nothing may be loaded from anywhere else: no external files or fonts.
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
    expect(html).not.toContain('type="module"');
  });

  it('escapes a title so a tag stays text', () => {
    const html = readerHtml({
      title: '<script>alert(1)</script>',
      credit: `MJ & "Co" 'x' <b>`,
      pageFiles: pages,
    });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('MJ &amp; &quot;Co&quot; &#39;x&#39; &lt;b&gt;');
  });

  it('hides the by-line when there is no credit', () => {
    const html = readerHtml({ title: 'My Comic', credit: '', pageFiles: pages });
    expect(html).toContain('<h1 class="reader-title">My Comic</h1>');
    expect(html).not.toContain('<p class="reader-by">');
  });

  it('cannot be broken out of by a page name', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: ['</script><img src=x>'] });
    expect(html).not.toContain('</script><img');
    expect(html).toContain('\\u003c/script\\u003e');
  });

  it('works when the page list is empty or missing', () => {
    expect(readerHtml({ title: 'T', credit: 'C' })).toContain('Page 1 of 0');
    expect(readerHtml()).toContain('My comic');
  });

  it('says a page is missing when its picture will not load', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: pages });
    expect(html).toContain("counter.textContent = 'Page ' + (at + 1) + ' is missing'");
    expect(html).toContain("img.addEventListener('error'");
  });

  it('gives the page box a light background while a page loads', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: pages });
    expect(html).toContain('.reader-page[data-loading="true"]');
    expect(html).toContain("img.setAttribute('data-loading', 'true')");
    expect(html).toContain("img.removeAttribute('data-loading')");
  });

  it('offers the way back to the gallery only when served over http', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: pages });
    expect(html).toContain('<a id="reader-home" class="reader-home" href="../../gallery/" hidden>🏠 All comics</a>');
    // The link is revealed by the page's own script, from location.protocol:
    // under file:// it stays hidden, so nothing is ever fetched.
    expect(html).toContain("location.protocol.indexOf('http') === 0");
    expect(html).toContain('home.hidden = false');
  });
});

describe('escaping helpers', () => {
  it('escapes all five characters', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('makes JSON that cannot close a script tag', () => {
    expect(scriptJson(['</script>'])).toBe('["\\u003c/script\\u003e"]');
    expect(JSON.parse(scriptJson(['pages/page-01.jpg']))).toEqual(['pages/page-01.jpg']);
  });
});
