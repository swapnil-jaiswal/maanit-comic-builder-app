/**
 * Change shape: the 📐 tool in the page group (page shapes piece 14).
 *
 * The dialog itself is in ./dialog.js and its look in ./shapes.css. Nothing
 * else registers here: the app loads every package under src/packages/ by
 * itself (src/core/packages.js), so this file is the whole "registration log"
 * for the tool - no shared file has to know about it.
 *
 * One thing is exported for another package: `openShapeDialog`, which the 🔲
 * Layout pop-up's "Page shape" row calls. A shape belongs to the page (Layout)
 * but changing it is this dialog's job, so Layout asks for the dialog rather
 * than borrowing the tool tile or reaching into the dialog's own module.
 */
import { registry } from '../../core/registry.js';
import { createShapeDialog } from './dialog.js';
import { CHANGE_SHAPE_ICON, CHANGE_SHAPE_LABEL } from './labels.js';
import './shapes.css';

/** @type {null | { open: (options?: { shape?: string }) => void, close: () => void, destroy: () => void }} */
let ui = null;

registry.register({
  id: 'change-shape',
  label: CHANGE_SHAPE_LABEL,
  icon: CHANGE_SHAPE_ICON,
  group: 'page',
  order: 8,
  oneShot: true,
  activate() {
    if (ui) ui.open();
  },
});

/**
 * Open the Change shape dialog with a shape already picked, for a package that
 * offers the shape itself (the 🔲 Layout pop-up's "Page shape" row).
 *
 * The dialog is built by `setup()` for one editor; before that there is nothing
 * to open, and a window with no editor simply gets `false` back. Nothing is
 * changed by this call: the child still sees the preview, the warnings and
 * "📄 Copy this page as a … comic", and presses 📐 Change (or Cancel) as usual.
 * @param {'tall'|'wide'|'square'} shape
 * @returns {boolean} true when the dialog was opened
 */
export function openShapeDialog(shape) {
  if (!ui) return false;
  ui.open({ shape });
  return true;
}

/**
 * Build the dialog once for this editor and hand back a clean-up function.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  ui = createShapeDialog(editor);
  return () => {
    if (ui) {
      ui.destroy();
      ui = null;
    }
  };
}
