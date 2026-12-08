/**
 * The Change shape tool's own words, in one place.
 *
 * The tool is registered with them (./index.js) and the tip that a new comic
 * shows once in a browser quotes them (src/save/ui.js), so the tip can never
 * name a button with different words from the one on the rail. The same idea
 * as the save button's words in src/save/labels.js.
 */

/** The tool's icon, as the rail and the tip write it. */
export const CHANGE_SHAPE_ICON = '📐';

/** The tool's name, as the rail and the tip write it. */
export const CHANGE_SHAPE_LABEL = 'Change shape';

/** The tool's words together, the way the rail shows them: "📐 Change shape". */
export const CHANGE_SHAPE_WORDS = `${CHANGE_SHAPE_ICON} ${CHANGE_SHAPE_LABEL}`;
