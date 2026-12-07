/**
 * The phone flipbook stylesheet (piece "mob-flip"), as a contract.
 *
 * Two rules of the phone work are easy to break silently and are checked here
 * instead of in a browser:
 *
 * 1. Every rule must sit inside the phone or touch media queries, so a
 *    1366x768 laptop with a mouse gets nothing new (zero pixel difference).
 * 2. Every selector must carry raised specificity. The studio injects its own
 *    <style> into <head> at runtime, which comes AFTER the built stylesheet, so
 *    a rule of equal specificity loses no matter what it says. Two class names
 *    on the studio is the cheapest way to win, and it is what the plan asks for.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(new URL('../src/ui/mobile-flipbook.css', import.meta.url));

/** @returns {string} the stylesheet's text */
function css() {
  return readFileSync(FILE, 'utf8');
}

/** The stylesheet with comments removed, so a `{` in a comment cannot confuse the scan. */
function bare() {
  return css().replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Walk the stylesheet's braces and report every selector with the at-rule
 * preludes it sits inside.
 * @returns {Array<{ selector: string, at: string[] }>}
 */
function rules() {
  const text = bare();
  const found = [];
  const stack = [];
  let buffer = '';
  for (const ch of text) {
    if (ch === '{') {
      const prelude = buffer.trim();
      buffer = '';
      stack.push(prelude);
      if (prelude.startsWith('@')) continue;
      found.push({ selector: prelude.replace(/\s+/g, ' '), at: [...stack.slice(0, -1)] });
      continue;
    }
    if (ch === '}') {
      stack.pop();
      buffer = '';
      continue;
    }
    if (stack.length && !stack[stack.length - 1].startsWith('@') && buffer.trim() === '' && ch === ';') {
      // a declaration inside a rule: never part of a selector
      continue;
    }
    if (stack.length && !stack[stack.length - 1].startsWith('@')) {
      buffer = ''; // inside a rule body: declarations are not selectors
      continue;
    }
    buffer += ch;
  }
  return found;
}

/** Is this at-rule one of the phone or touch gates the plan names? */
function isPhoneGate(at) {
  return at.startsWith('@media')
    && (/\(\s*max-width:\s*700px\s*\)/.test(at)
      || /\(\s*max-height:\s*500px\s*\)/.test(at)
      || /\(\s*pointer:\s*coarse\s*\)/.test(at));
}

describe('the phone flipbook stylesheet', () => {
  it('exists and is not empty', () => {
    expect(css().length).toBeGreaterThan(200);
  });

  it('puts every rule inside a phone or touch media query', () => {
    const list = rules();
    expect(list.length).toBeGreaterThan(5);
    const loose = list.filter((rule) => !rule.at.length || !rule.at.every(isPhoneGate));
    expect(loose.map((rule) => `${rule.selector} (in ${rule.at.join(' > ') || 'the top level'})`)).toEqual([]);
  });

  it('sits above the studio’s own injected style by carrying two class names', () => {
    // The studio's rules are single-class (`.flipbook-middle`), so at least two
    // class selectors in ours win even though its <style> comes later.
    const weak = rules()
      .map((rule) => rule.selector)
      .filter((selector) => (selector.match(/\.flipbook-/g) || []).length < 2);
    expect(weak).toEqual([]);
  });

  it('says how the phone studio is laid out', () => {
    const text = bare().replace(/\s+/g, ' ');
    // The stage gets the room in portrait: a column, not the laptop's row.
    expect(text).toMatch(/\.flipbook-studio\.flipbook-studio:not\(\.flipbook-playing\) \.flipbook-middle \{ display: flex; flex-direction: column;/);
    // The tools and the frame strip scroll sideways instead of shrinking away.
    expect(text).toMatch(/\.flipbook-left \{[^}]*flex-direction: row;[^}]*overflow-x: auto;/);
    expect(text).toMatch(/\.flipbook-strip \{[^}]*flex-direction: row;[^}]*overflow-x: auto;/);
    // Safe areas and a real phone height, with the old one as the fallback.
    expect(text).toMatch(/height: 100dvh;/);
    expect(text).toMatch(/env\(safe-area-inset-bottom\)/);
  });
});