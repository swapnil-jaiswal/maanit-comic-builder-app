/**
 * The build of main that the laptop is compared against, and the server that
 * hands it out.
 *
 * The comparison is drift-proof only if both pictures are painted by the same
 * machine in the same run: fonts, hinting and rasterisation differ from one
 * machine to the next, which is exactly why a committed PNG baseline made on a
 * laptop fails on a runner without a single thing having changed. So main is
 * built here, beside the branch, and photographed here.
 *
 * In CI the workflow does the building and points MAIN_BUILD_DIR at it. On a
 * laptop this finds main's own worktree in the temp folder, makes one if there
 * is none, and rebuilds it when main has moved on (git fetch origin main first
 * to compare against today's main). Node's own folder is used, so nothing lands
 * in the repository: the worktree is registered in .git/worktrees and its
 * `node_modules` and `dist` are not tracked.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE_PATH, MAIN_PORT } from './targets.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** @param {string[]} args @param {string} [cwd] */
function git(args, cwd = ROOT) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** Where main's build lives. */
export function mainBuildDir() {
  return process.env.MAIN_BUILD_DIR || join(tmpdir(), 'mj-comic-studio-main');
}

/**
 * Make sure main is built in `dir`.
 *
 * A build in MAIN_BUILD_DIR is CI's business: it is handed to us ready, and a
 * missing one there is worth failing loudly over rather than quietly building
 * the wrong thing.
 */
export function ensureMainBuild(dir = mainBuildDir()) {
  // A build is only usable if it was made for the path the site is served
  // under: index.html writes that path into every asset URL, so a build made
  // for "/" serves nothing but 404s under "/mj-comic-studio/" -- the page
  // loads, and the app never starts. The build is asked, not a stamp file.
  const servesBase = () => {
    const html = join(dir, 'dist', 'index.html');
    return existsSync(html) && readFileSync(html, 'utf8').includes(`"${BASE_PATH}assets/`);
  };

  if (process.env.MAIN_BUILD_DIR) {
    if (!servesBase()) {
      throw new Error(`MAIN_BUILD_DIR is ${dir}, but it holds no build for BASE_PATH ${BASE_PATH}: the job builds main before the tests run`);
    }
    return dir;
  }

  const want = git(['rev-parse', 'origin/main']);
  const have = existsSync(join(dir, '.git')) ? git(['rev-parse', 'HEAD'], dir) : null;

  if (have !== want) {
    // A worktree of an older main, or none at all: start again. The old folder
    // goes first and its registration with it (`prune`), or `git worktree add`
    // refuses a path that is "a missing but already registered worktree".
    rmSync(dir, { recursive: true, force: true });
    git(['worktree', 'prune']);
    git(['worktree', 'add', '--detach', dir, want]);
    console.log(`[main build] main is ${want.slice(0, 7)}, in ${dir}`);
  }

  if (!servesBase()) {
    console.log('[main build] installing main and building it (once per main)');
    execFileSync('npm', ['ci'], { cwd: dir, stdio: 'inherit' });
    execFileSync(process.execPath, [join('node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
      cwd: dir,
      stdio: 'inherit',
      env: { ...process.env, BASE_PATH },
    });
  }
  return dir;
}

/**
 * Serve main's build for the suite's own webServer entry.
 *
 * Playwright starts this before the tests and stops it after them; the child
 * preview server is killed with this process, so the port is free afterwards.
 *
 * Only when this file is the program that was run: laptop-same.spec.js imports
 * `mainBuildDir` from here, and a spec that happened to be started with the
 * word "serve" after it must not end up starting a second preview server.
 */
const ranDirectly = Boolean(process.argv[1]) && process.argv[1].endsWith('main-build.js');
if (ranDirectly && process.argv[2] === 'serve') {
  const dir = ensureMainBuild();
  const child = spawn(
    process.execPath,
    [join(dir, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(MAIN_PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: dir, stdio: 'inherit', env: { ...process.env, BASE_PATH } },
  );
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => child.kill('SIGTERM'));
  }
  child.on('exit', (code) => process.exit(code ?? 0));
}
