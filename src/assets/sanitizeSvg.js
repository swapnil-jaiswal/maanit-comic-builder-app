/**
 * Make an SVG from an art pack safe to draw (plan B5): no scripts, no event
 * handlers, no links to other files or sites, and nothing that can carry HTML.
 */

const ALLOWED = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'lineargradient', 'radialgradient', 'stop', 'clippath', 'use', 'text', 'tspan',
]);

/**
 * @param {string} text SVG source
 * @param {{ parse?: (s: string) => Document, serialize?: (n: Node) => string }} [env]
 * @returns {string} cleaned SVG source
 */
export function sanitizeSvg(text, env = {}) {
  const parse = env.parse || ((s) => new DOMParser().parseFromString(s, 'image/svg+xml'));
  const serialize = env.serialize || ((n) => new XMLSerializer().serializeToString(n));
  const doc = parse(String(text));
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('This picture file is not a valid SVG.');
  }
  clean(root);
  return serialize(root);
}

function clean(el) {
  for (const child of [...el.children]) {
    if (!ALLOWED.has(child.localName.toLowerCase())) child.remove();
    else clean(child);
  }
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase();
    const value = attr.value.trim().toLowerCase();
    const isLink = name === 'href' || name === 'xlink:href' || name.endsWith(':href');
    if (
      name.startsWith('on') ||
      (isLink && !value.startsWith('#')) ||
      name === 'style' && /url\s*\(|expression|javascript:/.test(value) ||
      /url\s*\(\s*['"]?(?!#)/.test(value) ||
      value.startsWith('javascript:')
    ) {
      el.removeAttribute(attr.name);
    }
  }
}
