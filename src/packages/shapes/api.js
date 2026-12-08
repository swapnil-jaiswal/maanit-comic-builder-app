/**
 * The one thing another package needs from the page-shape dialog: opening it
 * with a shape already picked.
 *
 * It sits in a module of its own, with no tool of its own and no stylesheet, so
 * a package that only wants to *ask* for the dialog does not also put the 📐
 * tile on the rail and pull shapes.css in behind it. `./index.js` is the file
 * that registers the tile; it fills the slot below from `setup()`, which is the
 * moment the dialog is built for an editor (src/core/packages.js runs every
 * package's setup once the editor exists).
 *
 * Nothing here touches the DOM or the registry, so importing this file is free:
 * that is the whole point of it (review fix 4).
 */

/** @type {null | ((shape: string) => boolean)} */
let opener = null;

/** True once the app's start-up is over: an empty slot then stays empty. */
let started = false;

/**
 * The app's start-up is over (src/main.js, once every package's `setup()` has
 * run). Before it, an empty slot only means the shapes package has not been
 * reached yet; after it, an empty slot means the package failed to load and
 * nothing will ever fill it.
 */
export function shapeDialogStartupDone() {
  started = true;
}

/**
 * True when the dialog will never open in this window: the start-up is over
 * and no shapes package filled the slot. The 🔲 Layout pop-up says so in its
 * own words then - "did not start. Reload the page." - instead of asking the
 * child to try again, which cannot work.
 * @returns {boolean}
 */
export function shapeDialogDidNotStart() {
  return started && !opener;
}

/**
 * True when the dialog is built and the app's start-up is over. From then on a
 * `false` from `openShapeDialog` does not mean "not built yet": the opener is
 * there and refused, because the dialog is already on screen (its `open()` will
 * not reopen itself while it is busy or holding a finished copy). The 🔲 Layout
 * pop-up says "Close the Change shape box first." instead of asking the child
 * to try again (review round 3, fix 3).
 * @returns {boolean}
 */
export function shapeDialogAlreadyOpen() {
  return started && Boolean(opener);
}

/**
 * Fill the slot with the dialog's own opener, or empty it with `null` when the
 * dialog is torn down. A window that never ran the shapes package's setup has
 * nothing to open, which is exactly what `openShapeDialog` below then reports.
 * @param {((shape: string) => boolean) | null} fn
 */
export function setShapeDialogOpener(fn) {
  opener = typeof fn === 'function' ? fn : null;
}

/**
 * Open the Change shape dialog with a shape already picked, for a package that
 * offers the shape itself (the 🔲 Layout pop-up's "Page shape" row).
 *
 * The dialog is built by the shapes package's `setup()` for one editor; before
 * that there is nothing to open, and a window with no shapes package simply
 * gets `false` back. Nothing is changed by this call: the child still sees the
 * preview, the warnings and "📄 Copy this page as a … comic", and presses 📐
 * Change (or Cancel) as usual.
 * @param {'tall'|'wide'|'square'} shape
 * @returns {boolean} true when the dialog was opened
 */
export function openShapeDialog(shape) {
  if (!opener) return false;
  return opener(shape) === true;
}
