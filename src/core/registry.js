/**
 * Tool registry.
 *
 * Each feature package lives in its own folder under src/packages/ and
 * registers itself here from its index.js. The app loads every package
 * automatically (see src/core/packages.js), so packages never edit shared files.
 *
 * A tool's activate() and deactivate() get the Editor (src/core/editor.js).
 *
 * @typedef {object} Tool
 * @property {string} id                 Unique, like "bubble" or "pencil".
 * @property {string} label              Short button text a child can read.
 * @property {string} group              "add", "draw", "arrange" or "page".
 * @property {number} [order]            Position inside its group (low first).
 * @property {string} [icon]             One emoji shown before the label.
 * @property {string} [shortcut]         One key, like "b"; no modifiers.
 * @property {boolean} [oneShot]          If true, activate() runs on every click or
 *   shortcut and the tool never stays pressed (for "add a bubble" style tools).
 * @property {boolean} [needsCanvas]      If true, the tool acts on the page's live
 *   canvas and cannot start before the canvas core has made one. The app holds
 *   a press made before then and starts the tool the moment it exists.
 * @property {(editor: import('./editor.js').Editor) => void} [activate]
 * @property {(editor: import('./editor.js').Editor) => void} [deactivate]
 */

export const TOOL_GROUPS = Object.freeze(['add', 'draw', 'arrange', 'page']);

/** Shortcuts the app itself uses. Tools cannot take them. */
const RESERVED_KEYS = new Set(['z', 'y', 'c', 'v', 'delete', 'backspace', 'escape']);

export class ToolRegistry {
  constructor() {
    /** @type {Map<string, Tool>} */
    this.tools = new Map();
    /** @type {Set<(tool: Tool) => void>} */
    this.listeners = new Set();
  }

  /** @param {Tool} tool */
  register(tool) {
    if (!tool || typeof tool.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(tool.id)) {
      throw new Error('A tool needs an id of lowercase letters, digits and dashes.');
    }
    if (this.tools.has(tool.id)) throw new Error(`Tool "${tool.id}" is already registered.`);
    if (typeof tool.label !== 'string' || !tool.label.trim()) throw new Error(`Tool "${tool.id}" needs a label.`);
    if (!TOOL_GROUPS.includes(tool.group)) throw new Error(`Tool "${tool.id}" has an unknown group.`);
    if (tool.shortcut !== undefined) {
      const key = String(tool.shortcut).toLowerCase();
      if (key.length !== 1 || RESERVED_KEYS.has(key)) throw new Error(`Tool "${tool.id}" has a bad shortcut.`);
      for (const t of this.tools.values()) {
        if (t.shortcut && t.shortcut.toLowerCase() === key) {
          throw new Error(`Shortcut "${key}" is already used by "${t.id}".`);
        }
      }
    }
    const order = tool.order === undefined ? 100 : tool.order;
    if (!Number.isFinite(order)) throw new Error(`Tool "${tool.id}" has a bad order.`);
    const frozen = Object.freeze({ ...tool, order });
    this.tools.set(tool.id, frozen);
    for (const fn of this.listeners) fn(frozen);
    return frozen;
  }

  /** @param {string} id */
  get(id) {
    return this.tools.get(id) || null;
  }

  /** @returns {Tool[]} tools sorted by group, then order, then label */
  list() {
    return [...this.tools.values()].sort(
      (a, b) =>
        TOOL_GROUPS.indexOf(a.group) - TOOL_GROUPS.indexOf(b.group) ||
        a.order - b.order ||
        a.label.localeCompare(b.label),
    );
  }

  /** @param {string} key */
  byShortcut(key) {
    const k = key.toLowerCase();
    for (const t of this.tools.values()) if (t.shortcut && t.shortcut.toLowerCase() === k) return t;
    return null;
  }

  /** @param {(tool: Tool) => void} fn @returns {() => void} */
  onRegister(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** The single registry the app and all packages share. */
export const registry = new ToolRegistry();
