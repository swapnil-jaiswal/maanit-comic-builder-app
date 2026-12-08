/**
 * The Layout tool's own words, in one place.
 *
 * The tool is registered with them (./index.js) and the one-time tip a new
 * comic shows on a phone quotes them (src/save/ui.js), so the tip can never
 * name a button with different words from the one on the rail. The same idea
 * as the Change shape tool's words in ../shapes/labels.js and the save
 * button's in ../../save/labels.js.
 *
 * Nothing here touches the DOM or the registry, so importing this file is
 * free: the tip can read it without bringing the pop-up's styles and its
 * layouts with it.
 */

/** The tool's icon, as the rail and the tip write it. */
export const LAYOUT_ICON = '🔲';

/** The tool's name, as the rail and the tip write it. */
export const LAYOUT_LABEL = 'Layout';

/** The tool's words together, the way the rail shows them: "🔲 Layout". */
export const LAYOUT_WORDS = `${LAYOUT_ICON} ${LAYOUT_LABEL}`;
