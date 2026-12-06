/**
 * Load feature packages, so a broken package cannot stop the app.
 *
 * A package's index.js registers its tools and renderers when it is imported.
 * It may also export `setup(editor)`, which runs once the editor exists and
 * may return a function that undoes the setup.
 *
 * Every import is started at once: each one is a separate chunk over the
 * network, and loading them one after another added all those waits together.
 * Setup still runs in sorted order, one package at a time, and a failure in
 * any package (import or setup) is reported and skipped rather than stopping
 * the rest.
 *
 * @param {Record<string, () => Promise<any>>} modules  from import.meta.glob (lazy)
 * @param {import('./editor.js').Editor} editor
 * @returns {Promise<{ loaded: string[], failed: { name: string, error: Error }[] }>}
 */
export async function loadPackages(modules, editor) {
  const loaded = [];
  const failed = [];
  const paths = Object.keys(modules).sort();
  const imports = await Promise.allSettled(paths.map((path) => modules[path]()));
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    const name = path.split('/').slice(-2, -1)[0] || path;
    try {
      const imported = imports[i];
      if (imported.status === 'rejected') throw imported.reason;
      const mod = imported.value;
      if (mod && typeof mod.setup === 'function') await mod.setup(editor);
      loaded.push(name);
    } catch (error) {
      console.error(`Package "${name}" failed to load:`, error);
      failed.push({ name, error });
    }
  }
  return { loaded, failed };
}
