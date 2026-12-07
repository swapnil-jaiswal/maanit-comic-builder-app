import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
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
function serviceWorker(base) {
  return {
    name: 'comic-studio-sw',
    apply: 'build',
    enforce: 'post',
    // Runs after index.html has been written, so its content is part of the build id.
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js').sort();
      const publicFiles = listFiles('public');
      const all = [...new Set([...files, ...publicFiles])].sort();
      const precache = [base, ...all.filter((f) => f !== 'index.html').map((f) => `${base}${f}`)];
      // Hash the content, not just the names, so any change gives a new worker.
      const hash = createHash('sha256');
      for (const f of files) {
        const item = bundle[f];
        hash.update(f).update(item.type === 'chunk' ? item.code : item.source);
      }
      for (const f of publicFiles) hash.update(f).update(readFileSync(join('public', f)));
      const buildId = hash.digest('hex').slice(0, 12);
      const template = readFileSync(new URL('./src/sw/sw-template.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template
          .replace('__BUILD_ID__', buildId)
          .replace('__BASE__', base)
          .replace('__PRECACHE__', JSON.stringify(precache)),
      });
    },
  };
}

/** Every file under a folder, as paths relative to it with forward slashes. */
function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split('\\').join('/'));
    }
  };
  walk(dir);
  return out;
}

export default defineConfig({
  base: basePath(),
  plugins: [serviceWorker(basePath())],
  build: {
    // Firefox 115+ and Chromium 112+ (the old 32-bit Ubuntu laptop), plus the
    // phones and tablets: Safari 16.4 (iOS 16.4 is the first iPhone that runs
    // the home-screen app without bugs). Vite only rewrites syntax;
    // eslint-plugin-compat checks browser APIs.
    target: ['firefox115', 'chrome112', 'safari16.4', 'ios16.4'],
    sourcemap: false,
  },
  test: {
    include: ['test/**/*.test.js'],
  },
});
