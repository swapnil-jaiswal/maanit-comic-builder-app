/**
 * CONTRACT (owner B2). The Turn pad's "Add a pose" line asks the dialog to open
 * in character mode with a pose set, with no import between objects/ and
 * aipicture/index.js.
 */
export const POSE_EVENT = 'comic-studio:ai-character-pose';
export const SIDE_POSE = 'seen from the side';
export const BACK_POSE = 'from behind';
export const ADD_POSE_LINE = 'Want his side or back? ➕ Add a pose';

/**
 * Dispatch POSE_EVENT on `target` with detail { pose }; aipicture/index.js opens
 * the dialog in "A character" mode with that pose (the rest from startForm).
 * @param {string} pose SIDE_POSE or BACK_POSE
 * @param {EventTarget} [target] default document
 * @returns {void}
 */
export function askForPose(pose, target) {
  const on = target || (typeof document === 'undefined' ? null : document);
  if (!on || typeof on.dispatchEvent !== 'function') return;
  on.dispatchEvent(new CustomEvent(POSE_EVENT, { detail: { pose: String(pose || '') } }));
}
