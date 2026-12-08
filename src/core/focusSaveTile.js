/**
 * Where the focus goes when one of the file boxes closes.
 *
 * "📄 Save PDF" (packages/pdf/index.js) and the Word box it opens
 * (packages/docx/box.js) are both opened from the rail's Save PDF tile, and a
 * dialog taken away leaves the focus on the page: a child who works from the
 * keyboard would have to tab in from the top again. So a box that closes puts
 * the focus back on the button that opened it — that tile on a laptop, and on
 * a phone the ➕ Add button, because a phone's rail is the Add grid
 * (src/ui/mobileShell.js builds that button with the id `mob-add` and no class
 * of its own).
 *
 * Side-effect free, and small on purpose: the PDF package is loaded on the
 * app's first load, so this file may be imported at the top of it, and nothing
 * here runs until focusSaveTile() is called.
 */

/**
 * Put the focus back on the button that opened the box: the rail's own
 * 📄 Save PDF tile, or on a phone the ➕ Add button.
 * @returns {void}
 */
export function focusSaveTile() {
  const phone = document.documentElement.getAttribute('data-phone');
  // The phone's Add button is #mob-add in the shell's own bar, an id and no
  // class (src/ui/mobileShell.js); the rail's tile is the one the tool draws
  // (src/ui/toolRail.js sets data-tool from the registry id).
  const target = phone
    ? document.getElementById('mob-add')
    : document.querySelector('#tools button[data-tool="export-pdf"]');
  if (target && typeof target.focus === 'function') target.focus();
}
