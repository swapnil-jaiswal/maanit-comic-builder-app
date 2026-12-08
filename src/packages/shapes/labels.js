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

/**
 * How a child reads each shape's name. The keys are the shapes of
 * src/format/shapes.js, in its order, and the words are the ones the dialog's
 * cards and the chooser's cards show.
 */
export const SHAPE_LABELS = Object.freeze({ tall: 'Tall', wide: 'Wide', square: 'Square' });

/**
 * The one-character box that stands for each shape in a row of words, so a
 * button as short as "▯ Tall" still says which way up the page goes. Tall is a
 * standing page, Wide a lying one, Square a square one.
 */
export const SHAPE_ICONS = Object.freeze({ tall: '▯', wide: '▭', square: '◻' });
