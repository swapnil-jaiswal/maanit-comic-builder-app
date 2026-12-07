/**
 * The home-screen manifest and its icons (public/manifest.webmanifest,
 * public/icons/). These files are what lets a child add Comic Studio to a phone
 * or tablet home screen, so the checks are the ones the browsers make: a name,
 * a standalone display, a start URL in scope, and 192 and 512 pixel icons, one
 * of them maskable. The two colours must come from the app's own variables, so
 * the home screen matches the page.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;
const manifestPath = join(root, 'public/manifest.webmanifest');

function readManifest() {
  return JSON.parse(readFileSync(manifestPath, 'utf8'));
}

/** The width and height a PNG declares, read from its IHDR chunk. */
function pngSize(file) {
  const bytes = readFileSync(file);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  expect([...bytes.subarray(0, 8)]).toEqual(signature);
  expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bitDepth: bytes[24], colourType: bytes[25] };
}

/** A colour as a CSS variable in src/ui/app.css declares it. */
function cssVariable(name) {
  const css = readFileSync(join(root, 'src/ui/app.css'), 'utf8');
  const match = css.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  expect(match, `${name} is declared in src/ui/app.css`).not.toBeNull();
  return match[1].trim().toLowerCase();
}

/** Where an icon path points to in the repository. */
function iconFile(src) {
  return join(root, 'public', src.replace(/^\.\//, ''));
}

describe('the home-screen manifest', () => {
  it('is valid JSON with a name a child would recognise', () => {
    const manifest = readManifest();
    expect(manifest.name).toBe('Comic Studio');
    expect(manifest.short_name).toBe('Comic Studio');
  });

  it('opens as its own app, from the site it is served with', () => {
    const manifest = readManifest();
    expect(manifest.display).toBe('standalone');
    // Relative, so the same file works at / and at /mj-comic-studio/.
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
  });

  it('is coloured the way the app already is: the top bar and the page', () => {
    const manifest = readManifest();
    expect(manifest.theme_color.toLowerCase()).toBe(cssVariable('--panel'));
    expect(manifest.background_color.toLowerCase()).toBe(cssVariable('--bg'));
  });

  it('ships the 192 and 512 icons the browsers ask for, and a maskable one', () => {
    const manifest = readManifest();
    const icons = manifest.icons || [];
    expect(icons.length).toBeGreaterThanOrEqual(3);
    const bySize = (size) => icons.filter((icon) => icon.sizes === `${size}x${size}`);
    expect(bySize(192).length).toBeGreaterThan(0);
    expect(bySize(512).length).toBeGreaterThan(0);
    expect(icons.some((icon) => icon.sizes === '512x512' && /maskable/.test(icon.purpose || ''))).toBe(true);
    for (const icon of icons) {
      expect(icon.type).toBe('image/png');
      // Relative and inside the site: a leading slash would break the project path.
      expect(icon.src.startsWith('./')).toBe(true);
      expect(icon.src.includes('..')).toBe(false);
    }
  });

  it('every icon named in the manifest is a real PNG of the size it claims', () => {
    for (const icon of readManifest().icons) {
      const file = iconFile(icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      const size = pngSize(file);
      expect(`${size.width}x${size.height}`).toBe(icon.sizes);
      expect(size.bitDepth).toBe(8);
      // Truecolour with alpha, which every home screen reads.
      expect(size.colourType).toBe(6);
    }
  });

  it('has a 180 px Apple touch icon, which the shell links to', () => {
    const file = join(root, 'public/icons/apple-touch-icon-180.png');
    expect(existsSync(file)).toBe(true);
    expect(pngSize(file).width).toBe(180);
    expect(pngSize(file).height).toBe(180);
  });

  it('keeps the icons folder to exactly the icons the site links to', () => {
    // Everything in public/ is downloaded and kept offline by the service
    // worker, so a stray file here costs every child a download.
    const files = readdirSync(join(root, 'public/icons')).sort();
    expect(files).toEqual([
      'apple-touch-icon-180.png',
      'icon-192.png',
      'icon-512-maskable.png',
      'icon-512.png',
    ]);
  });
});
