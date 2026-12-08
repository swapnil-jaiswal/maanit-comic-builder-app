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
 *
 * That export is not this file's own function: it lives in ./api.js, a module
 * with no tool and no stylesheet, and this file fills the slot in there from
 * `setup()`. Otherwise a package that only wants to ask for the dialog would
 * register the 📐 tile and load shapes.css just by importing it (review fix 4).
 */
import { registry } from '../../core/registry.js';
import { setShapeDialogOpener } from './api.js';
import { createShapeDialog } from './dialog.js';
import { CHANGE_SHAPE_ICON, CHANGE_SHAPE_LABEL } from './labels.js';
import './shapes.css';

// Handed on unchanged, so a window that imports this file keeps the one import
// it had before, and the side-effect-free half is what other packages use.
export { openShapeDialog } from './api.js';

/** @type {null | { open: (options?: { shape?: string }) => boolean, close: () => void, destroy: () => void }} */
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
 * The opener the slot in ./api.js holds: the same dialog, with a shape already
 * picked (see `openShapeDialog` there for what a caller gets back). The
 * dialog's answer is passed on unchanged: false when it refused to open, so
 * the caller knows nothing is waiting for the child behind this `true`.
 * @param {'tall'|'wide'|'square'} shape
 * @returns {boolean} true when the dialog was opened
 */
function openDialog(shape) {
  if (!ui) return false;
  return ui.open({ shape }) === true;
}

/**
 * Build the dialog once for this editor and hand back a clean-up function.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  ui = createShapeDialog(editor);
  setShapeDialogOpener(openDialog);
  return () => {
    setShapeDialogOpener(null);
    if (ui) {
      ui.destroy();
      ui = null;
    }
  };
}
