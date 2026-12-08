/**
 * Change shape: the 📐 tool in the page group (page shapes piece 14).
 *
 * The dialog itself is in ./dialog.js and its look in ./shapes.css. Nothing
 * else registers here: the app loads every package under src/packages/ by
 * itself (src/core/packages.js), so this file is the whole "registration log"
 * for the tool - no shared file has to know about it.
 */
import { registry } from '../../core/registry.js';
import { createShapeDialog } from './dialog.js';
import { CHANGE_SHAPE_ICON, CHANGE_SHAPE_LABEL } from './labels.js';
import './shapes.css';

/** @type {null | { open: () => void, close: () => void, destroy: () => void }} */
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
