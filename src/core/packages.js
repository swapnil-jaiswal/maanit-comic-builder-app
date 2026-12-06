/**
 * Load feature packages one by one, so a broken package cannot stop the app.
 *
 * A package's index.js registers its tools and renderers when it is imported.
 * It may also export `setup(editor)`, which runs once the editor exists and
 * may return a function that undoes the setup.
 *
 * @param {Record<string, () => Promise<any>>} modules  from import.meta.glob (lazy)
 * @param {import('./editor.js').Editor} editor
 * @returns {Promise<{ loaded: string[], failed: { name: string, error: Error }[] }>}
 */
export async function loadPackages(modules, editor) {
  const loaded = [];
  const failed = [];
  for (const path of Object.keys(modules).sort()) {
    const name = path.split('/').slice(-2, -1)[0] || path;
    try {
      const mod = await modules[path]();
      if (mod && typeof mod.setup === 'function') await mod.setup(editor);
      loaded.push(name);
    } catch (error) {
      console.error(`Package "${name}" failed to load:`, error);
      failed.push({ name, error });
    }
  }
  return { loaded, failed };
}
