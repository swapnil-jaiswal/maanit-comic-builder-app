/**
 * The published reader allowed any inline script (`script-src 'unsafe-inline'`,
 * reader.js:691-698). That page is a finished comic opened under its own origin
 * (or a file) with no app behind it, so the one script it needs is the one it
 * wrote.
 *
 * The fix names that exact script by its sha256, computed as the page is built,
 * with the sounds code when the comic has sounds. These tests rebuild the hash
 * from the page's own <script> text with Node's crypto: if the policy and the
 * script ever drift apart, the reader would open blank, and this fails first.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readerHtml, scriptHash } from '../../src/packages/publish/reader.js';

/** The sha256 a browser computes for an inline script, as a CSP hash. */
function hashOf(text) {
  return `sha256-${createHash('sha256').update(Buffer.from(text, 'utf8')).digest('base64')}`;
}

/** The page's policy and the exact text of its one inline script. */
function page(html) {
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
  expect(policy).not.toBeNull();
  const open = html.indexOf('<script>');
  const close = html.lastIndexOf('</script>');
  expect(open).toBeGreaterThan(-1);
  expect(close).toBeGreaterThan(open);
  return { policy: policy[1], script: html.slice(open + '<script>'.length, close) };
}

/** One directive of a policy, without its name. */
function directive(policy, name) {
  const found = policy.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `));
  expect(found, `no ${name} in the policy`).toBeTruthy();
  return found.slice(name.length).trim();
}

const PAGES = ['pages/page-01.jpg', 'pages/page-02.jpg'];
const PAGE_SIZE = { width: 900, height: 1272 };
const STOPS = [
  [{ x: 0, y: 0, w: 0.5, h: 0.5, kind: 'panel' }, { x: 0.5, y: 0, w: 0.5, h: 1, kind: 'panel' }],
  [{ x: 0, y: 0, w: 1, h: 1, kind: 'whole' }],
];
const BASE = { title: 'Hash test', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS };
const BOOM = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.15, sound: 'boom' };
/** A drawings-only flipbook: two frames, so a canvas and a Play button appear. */
const FLIP_BOOK = {
  fps: 12,
  loop: false,
  frames: [
    { hold: 1, strokes: [{ color: '#e53935', width: 8, points: [0, 0, 900, 700] }] },
    { hold: 1, strokes: [] },
  ],
  actors: [],
};
const FLIP_ENTRY = { page: 0, x: 100, y: 100, w: 500, h: 375, book: FLIP_BOOK };

describe('the published reader: the content security policy names its script by hash', () => {
  it('allows exactly the inline script it wrote, and nothing inline', () => {
    const { policy, script } = page(readerHtml(BASE));
    expect(directive(policy, 'script-src')).toBe(`'${hashOf(script)}'`);
    expect(directive(policy, 'script-src')).not.toContain('unsafe-inline');
    // Styles are still inline: the page's whole look is one <style> block.
    expect(directive(policy, 'style-src')).toBe("'unsafe-inline'");
    // And still nothing from anywhere else.
    expect(directive(policy, 'default-src')).toBe("'none'");
    expect(directive(policy, 'img-src')).toBe("'self' file:");
  });

  it('hashes the sounds code too, so a comic with sounds still plays', () => {
    const { policy, script } = page(readerHtml({ ...BASE, sounds: [BOOM] }));
    expect(script).toContain('csPlaySound');
    expect(directive(policy, 'script-src')).toBe(`'${hashOf(script)}'`);
    // The sounds make a different page, so a different hash.
    expect(directive(policy, 'script-src')).not.toBe(`'${hashOf(page(readerHtml(BASE)).script)}'`);
  });

  it('hashes the flipbooks\' painter and data too, so a cartoon still plays', () => {
    const { policy, script } = page(readerHtml({ ...BASE, flipbooks: [FLIP_ENTRY], spriteFiles: {} }));
    // The reader's own painter (PAINT_SOURCE) and the book are inside the one
    // script the policy names: nothing else has to be allowed.
    expect(script).toContain('var csFlip = (function () {');
    expect(script).toContain('"page":0');
    expect(directive(policy, 'script-src')).toBe(`'${hashOf(script)}'`);
    expect(directive(policy, 'script-src')).not.toBe(`'${hashOf(page(readerHtml(BASE)).script)}'`);
    // The sprite pictures are files beside the page, like the page pictures.
    expect(directive(policy, 'img-src')).toBe("'self' file:");
  });

  it('is not fooled by a line planted in the script', () => {
    // A comic whose title tries to become code is already inert (escaped JSON);
    // this plants the change in the script text itself, the way an injection
    // would, and the page's hash no longer names it.
    const { policy, script } = page(readerHtml(BASE));
    const planted = script.replace('(function () {', '(function () { window.stolen = 1;');
    expect(planted).not.toBe(script);
    expect(directive(policy, 'script-src')).not.toBe(`'${hashOf(planted)}'`);
  });

  it('names no other source for script', () => {
    const { policy } = page(readerHtml(BASE));
    expect(policy).not.toContain('unsafe-eval');
    expect(policy).not.toContain('http://');
    expect(policy).not.toContain('https://');
  });
});

describe('scriptHash', () => {
  it('is the browser\'s sha256 of the script\'s UTF-8 bytes, in base64', () => {
    for (const text of ['', 'x', 'a\nb', '₊🎈 ünïcode', '&&', '<script>']) {
      expect(scriptHash(text)).toBe(hashOf(text).replace(/^sha256-/, ''));
    }
  });
});
