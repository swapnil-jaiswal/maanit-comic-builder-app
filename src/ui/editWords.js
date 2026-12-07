/**
 * The "Edit words" button (plan B4). Works for any selected object that has
 * a `text` field (bubbles, captions and sound effects), so text packages do
 * not each need their own editor.
 */
import { updateObject } from '../core/edits.js';
import { LIMITS } from '../format/comic.js';
// Importing this also starts the phone keyboard watcher (it also loads
// ui/mobile-dialogs.css), so every dialog is fitted, not only this one.
import { isPhoneOrTouch, revealField } from './keyboard.js';

/**
 * @param {import('../core/editor.js').Editor} editor
 * @param {HTMLButtonElement} button
 * @param {HTMLDialogElement} dialog  contains a textarea and Save / Cancel buttons
 */
export function setupEditWords(editor, button, dialog) {
  const textarea = /** @type {HTMLTextAreaElement} */ (dialog.querySelector('textarea'));
  textarea.maxLength = LIMITS.maxTextLength;
  let targetId = null;

  const selectedText = () => {
    const ids = editor.selection;
    if (ids.length !== 1) return null;
    const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
    return object && typeof object.text === 'string' ? object : null;
  };
  const refresh = () => { button.hidden = !selectedText(); };
  editor.on('selection', refresh);
  editor.on('page', refresh);
  editor.on('change', refresh);
  refresh();

  const open = () => {
    const object = selectedText();
    if (!object) return;
    targetId = object.id;
    textarea.value = object.text;
    dialog.returnValue = 'cancel'; // Escape must not reuse the last "save"
    dialog.showModal();
    textarea.focus();
    textarea.select();
    // On a phone the keyboard slides over the bottom of the page a moment
    // after the field takes the focus. keyboard.js keeps the dialog itself
    // above it; this keeps the field (and the caret) in view too.
    if (isPhoneOrTouch()) revealField(textarea);
  };
  button.addEventListener('click', open);

  dialog.addEventListener('close', () => {
    // Put the keyboard away again: a phone leaves it up after a dialog closes
    // unless the field is let go.
    if (isPhoneOrTouch()) textarea.blur();
    if (dialog.returnValue !== 'save' || !targetId) return;
    const object = editor.currentPage.objects.find((o) => o.id === targetId);
    if (object && object.text !== textarea.value) {
      editor.stack.sealLast();
      editor.stack.execute(updateObject(editor.comic, editor.currentPageId, targetId, { text: textarea.value }, 'edit words'));
      editor.stack.sealLast();
    }
    targetId = null;
  });

  // Double-clicking a text object also opens the editor.
  return { open };
}
