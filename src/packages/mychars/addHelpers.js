/**
 * The two buttons that make adding a picture to My cast quicker: one per pose
 * worth asking for, and "📷 Photo of my drawing" for paper.
 *
 * Both are only helpers: they draw themselves and call back, and know nothing
 * about the dialog that holds them (src/packages/mychars/index.js wires them
 * into the picture step). Everything is the mychars dialog's own buttons and
 * rows, so no new colour, border or shadow is invented here.
 */
import { POSES } from './prompt.js';

/** The class of the mychars dialog's rows and buttons (see index.js). */
export const ROW_CLASS = 'mychars-row';
export const BUTTON_CLASS = 'mychars-btn';

/** The words on the photo button. */
export const PHOTO_LABEL = '📷 Photo of my drawing';

/**
 * A finger, not a mouse. The app asks this same question in
 * src/canvas/gestures.js (isTouchScreen), where the answer decides whether
 * page gestures are drawn on.
 */
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

/**
 * A small screen: a phone held either way up, or a tablet's split view. This
 * is the query src/canvas/pageStrip.js and src/ui/dock.js call PHONE_QUERY.
 */
export const SMALL_SCREEN_QUERY = '(max-width: 700px), (max-height: 500px)';

/**
 * True when the app is on a phone: a finger, and a screen too small to hold a
 * webcam preview beside the dialog. Asked of the pointer and the screen, never
 * of the user agent string.
 * @param {Window} [win] the window to ask (a test passes its own)
 * @returns {boolean}
 */
export function isPhoneDevice(win = typeof window === 'undefined' ? null : window) {
  /** Does this media query match? A window without matchMedia says no. */
  const matches = (query) => {
    if (!win || typeof win.matchMedia !== 'function') return false;
    try {
      return win.matchMedia(query).matches === true;
    } catch {
      return false;
    }
  };
  return matches(COARSE_POINTER_QUERY) && matches(SMALL_SCREEN_QUERY);
}

/**
 * A name with its case and its spaces taken out, the way the cast rules
 * compare two pose names ("Standing " and "standing" are the same pose).
 * @param {unknown} name
 * @returns {string}
 */
function nameKey(name) {
  return typeof name === 'string' ? name.replace(/\s+/g, '').toLowerCase() : '';
}

/** "standing" is a word a child reads, so it is shown as "Standing". */
function shownName(name) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * One button per pose worth asking for, in a row under the pose name.
 *
 * Pressing one fills the pose name in (that is what onPick gets), so a child
 * never has to spell "waving". A pose the character already has cannot be
 * asked for again, so its button is greyed out rather than refused later.
 * @param {Element} container where the row goes
 * @param {{ onPick?: (name: string) => void, taken?: string[] }} [options]
 *   `taken` holds the pose names the character already has
 * @returns {void}
 */
export function renderPoseButtons(container, { onPick, taken = [] } = {}) {
  if (!container) return;
  const used = new Set((Array.isArray(taken) ? taken : []).map(nameKey).filter(Boolean));
  const row = document.createElement('div');
  row.className = ROW_CLASS;

  for (const pose of POSES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON_CLASS;
    button.textContent = shownName(pose);
    button.dataset.pose = pose;
    if (used.has(nameKey(pose))) {
      button.disabled = true;
      button.title = 'You already have this pose.';
    } else if (typeof onPick === 'function') {
      button.addEventListener('click', () => onPick(pose));
    }
    row.append(button);
  }

  container.append(row);
}

/**
 * "📷 Photo of my drawing": a picture of a drawing on paper, into My cast.
 *
 * On a phone the camera app is the way to take that photo, so the button opens
 * a file input that carries `capture="environment"`: one press, the back
 * camera, and the bytes come back through onFile. On a laptop the webcam
 * dialog of src/packages/images is the right thing (it shows a preview and
 * lets the child try again), so its open function is handed in and simply
 * called. A laptop given no webcam to open still gets the file picker, so the
 * button is never a dead end.
 * @param {Element} container where the button goes
 * @param {{ onFile?: (file: File) => void, isPhone?: boolean | (() => boolean),
 *   openWebcam?: () => void }} [options] `isPhone` may be a plain answer or a
 *   function, and defaults to isPhoneDevice()
 * @returns {void}
 */
export function renderPhotoButton(container, { onFile, isPhone, openWebcam } = {}) {
  if (!container) return;
  let phone = isPhone;
  if (typeof phone === 'function') phone = phone();
  const onPhone = phone === undefined ? isPhoneDevice() : Boolean(phone);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = `${BUTTON_CLASS} mychars-photo`;
  button.textContent = PHOTO_LABEL;

  const useInput = onPhone || typeof openWebcam !== 'function';
  let input = null;
  if (useInput) {
    input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    // The phone's own camera app, the back one, the way src/packages/images
    // opens it for "📷 Take a photo". A computer ignores this attribute.
    if (onPhone) input.setAttribute('capture', 'environment');
    input.hidden = true;
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      // Cleared so the same picture can be picked again after it was turned
      // down for being too big or the wrong kind.
      input.value = '';
      if (file && typeof onFile === 'function') onFile(file);
    });
  }

  button.addEventListener('click', () => {
    if (useInput) input.click();
    else openWebcam();
  });

  container.append(button);
  if (input) container.append(input);
}
