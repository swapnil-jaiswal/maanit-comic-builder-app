/**
 * `public/` is what GitHub Pages serves and the service worker precaches, so
 * only what the app needs may live there: a developer test page would be
 * downloaded by children and kept offline.
 */
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;

describe('public/', () => {
  /** Every file under a folder, as paths relative to it. */
  function listFiles(dir, base = dir) {
    if (!existsSync(dir)) return [];
    const out = [];
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) out.push(...listFiles(full, base));
      else out.push(relative(base, full).split('\\').join('/'));
    }
    return out;
  }

  it('ships no developer test pages: they would be served and precached', () => {
    const files = listFiles(join(root, 'public'));
    expect(files.filter((file) => /\.html?$/i.test(file))).toEqual([]);
    // The flip speed page is a developer tool: it lives with the scripts.
    expect(files).not.toContain('flip-speed-test.html');
    expect(existsSync(join(root, 'scripts/flip-speed-test.html'))).toBe(true);
  });
});
