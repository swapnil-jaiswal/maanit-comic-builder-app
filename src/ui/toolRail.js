/**
 * The tool rail: one tile per registered tool, the icon over the label, two
 * tiles to a row (review 1: 21 buttons in one column hid half the tools at
 * 768 px). When the tiles still do not all fit, a fade and a small arrow show
 * that the rail scrolls.
 */

/**
 * One tile. The text stays exactly "✨ Bubble" (icon, space, label) so the
 * words a spec or a screen reader reads are unchanged from the old buttons.
 * @param {object} tool a registry tool
 * @returns {HTMLButtonElement}
 */
export function toolTile(tool) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tool';
  button.dataset.tool = tool.id;
  if (tool.icon) {
    const icon = document.createElement('span');
    icon.className = 'tool-icon';
    // The space keeps the button's text one run, as it was before the tiles.
    icon.textContent = `${tool.icon} `;
    button.append(icon);
  }
  const label = document.createElement('span');
  label.className = 'tool-label';
  label.textContent = tool.label;
  button.append(label);
  if (tool.shortcut) button.title = `Shortcut: ${tool.shortcut.toUpperCase()}`;
  button.setAttribute('aria-pressed', 'false');
  return button;
}

/**
 * Draw the whole rail.
 * @param {HTMLElement} nav the <nav id="tools">
 * @param {object[]} tools registry.list()
 * @param {{ activeId?: string | null, onPick: (tool: object) => void }} options
 */
export function renderToolRail(nav, tools, { activeId = null, onPick }) {
  nav.textContent = '';
  for (const tool of tools) {
    const button = toolTile(tool);
    button.setAttribute('aria-pressed', String(tool.id === activeId));
    button.addEventListener('click', () => onPick(tool));
    nav.append(button);
  }
}

/**
 * Follow the rail's height and show the "there is more" affordance only when
 * a tile is out of view. `wrap` is the positioned parent of the scrolling nav,
 * so the fade does not scroll away with the tiles.
 * @param {HTMLElement} wrap
 * @param {HTMLElement} nav
 * @param {HTMLButtonElement} more
 */
export function watchRailScroll(wrap, nav, more) {
  function update() {
    const over = nav.scrollHeight - nav.clientHeight > 2;
    const hidden = nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 2;
    wrap.classList.toggle('is-scrollable', over);
    more.hidden = !over || hidden;
    return over;
  }
  more.addEventListener('click', () => {
    nav.scrollBy({ top: Math.max(80, Math.round(nav.clientHeight * 0.8)), behavior: 'smooth' });
  });
  nav.addEventListener('scroll', update, { passive: true });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(update).observe(nav);
  } else {
    globalThis.addEventListener('resize', update);
  }
  update();
  return { update };
}
