/**
 * The two sets of words the backup button says, in one place.
 *
 * The button's words depend on the shape of the screen: the long sentence on a
 * phone, the short plain one on a laptop. More than one file needs the words --
 * the button itself (src/save/ui.js), the Drive block's "too big for Drive"
 * line (src/save/drive/words.js) and the tests and specs that pin them -- and a
 * copy of a string in each of those is a copy that drifts the first time a word
 * is changed. So the words live here, and everything else imports them.
 *
 * Nothing else lives here: no DOM, no imports, no side effects. It can be
 * imported from a Node test, from a Playwright spec and from the page alike.
 */

/**
 * What the backup button says on a phone: "Save an editable copy". "Save file"
 * did not tell a child what the file is: the editable copy, the one they can
 * open again and change -- and, on a phone, the way their comic moves between
 * the browser and the home-screen app (plan choice 5). The id stays
 * `save-file`, so every test and shortcut that clicks it keeps working.
 */
export const SAVE_COPY_LABEL = '💾 Save an editable copy';

/**
 * What the same button says on a laptop. The long words were chosen for a
 * phone, where the backup is the only way a comic moves between the browser
 * and the home-screen app; a laptop has a downloads folder a child can find.
 * At 1366x768 the top bar also holds My comics, Open file and the zoom
 * buttons, so the short, plain words keep every one of them on one row.
 *
 * A screen that crosses the phone rule (a turned phone, a split view, a small
 * tablet) gets the long words, so both labels come from the one phone rule
 * every piece of this work shares (`(max-width: 700px), (max-height: 500px)`,
 * src/core/shareFile.js's PHONE_QUERY), never from the user agent. The visible
 * words are also the accessible name; both name the thing the button makes, so
 * nothing has to be read out that is not on screen.
 */
export const SAVE_SHORT_LABEL = '💾 Save a copy';
