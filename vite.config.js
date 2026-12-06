import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';

/**
 * The site's base path. GitHub Pages serves a project site at /<repo-name>/,
 * so CI sets BASE_PATH from the repository name. That keeps the build correct
 * if the repository is renamed. Locally it defaults to "/".
 */
function basePath() {
  let base = process.env.BASE_PATH || '/';
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}

/** Emit sw.js with a build id and the list of files to cache for offline use. */
function serviceWorker() {
  return {
    name: 'comic-studio-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map')).sort();
      const precache = ['./', ...files.map((f) => `./${f}`)];
      const buildId = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
      const template = readFileSync(new URL('./src/sw/sw-template.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template
          .replace('__BUILD_ID__', buildId)
          .replace('__PRECACHE__', JSON.stringify(precache)),
      });
    },
  };
}

export default defineConfig({
  base: basePath(),
  plugins: [serviceWorker()],
  build: {
    // Firefox 115+ and Chromium 112+ (the old 32-bit Ubuntu laptop). Vite only
    // rewrites syntax; eslint-plugin-compat checks browser APIs.
    target: ['firefox115', 'chrome112'],
    sourcemap: false,
  },
  test: {
    include: ['test/**/*.test.js'],
  },
});
