/**
 * Pure helpers for blocky characters: where each part goes and which art
 * an expression uses.
 */

export const EXPRESSIONS = Object.freeze(['happy', 'sad', 'angry', 'surprised']);

/** Which colour each slot takes from character.colors. */
export const SLOT_COLOURS = Object.freeze({ head: 'skin', body: 'shirt', legs: 'pants', accessory: 'hat' });

/**
 * Boxes for each part, inside a character box of w x h (top-left at 0, 0).
 * Head, body and legs are stacked; arms sit beside the body; eyes, mouth and
 * the accessory cover the head.
 * @param {number} w
 * @param {number} h
 */
export function partBoxes(w, h) {
  const headH = h * 0.36;
  const bodyH = h * 0.36;
  const legsH = h - headH - bodyH;
  const coreW = Math.min(w * 0.64, headH * 1.25);
  const x = (w - coreW) / 2;
  const armW = Math.min(coreW * 0.28, x);
  const head = { x, y: 0, w: coreW, h: headH };
  return {
    head,
    eyes: head,
    mouth: head,
    accessory: head,
    body: { x, y: headH, w: coreW, h: bodyH },
    legs: { x, y: headH + bodyH, w: coreW, h: legsH },
    armLeft: { x: x - armW, y: headH, w: armW, h: bodyH * 0.92 },
    armRight: { x: x + coreW, y: headH, w: armW, h: bodyH * 0.92 },
  };
}

/**
 * The pack item to draw for a slot, taking the expression into account:
 * eyes and mouth use the item tagged with the expression, if the pack has one.
 * @param {object} pack pack index
 * @param {object} character format v1 character
 * @param {string} slot
 * @param {string} expression
 * @returns {string | null} "<pack>/<item>"
 */
export function partRef(pack, character, slot, expression) {
  if ((slot === 'eyes' || slot === 'mouth') && expression) {
    const match = pack.items.find((i) => i.kind === 'part' && i.slot === slot && i.tags.includes(expression));
    if (match) return `${pack.id}/${match.id}`;
  }
  if (character.parts[slot]) return character.parts[slot];
  const fallback = pack.items.find((i) => i.kind === 'part' && i.slot === slot && i.tags.includes('default'));
  return fallback ? `${pack.id}/${fallback.id}` : null;
}

/** Ready-made characters for the blocky pack. */
export function starterCharacters() {
  return [
    {
      id: 'char_jj',
      name: 'JJ',
      style: 'blocky',
      parts: {
        head: 'blocky-basic/head-hair', eyes: 'blocky-basic/eyes-happy', mouth: 'blocky-basic/mouth-smile',
        body: 'blocky-basic/body-hoodie', legs: 'blocky-basic/legs-pants', accessory: 'blocky-basic/acc-none',
      },
      colors: { skin: '#f2c9a0', shirt: '#2f6fdf', pants: '#37474f', hat: '#e53935' },
    },
    {
      id: 'char_mikey',
      name: 'Mikey',
      style: 'blocky',
      parts: {
        head: 'blocky-basic/head-square', eyes: 'blocky-basic/eyes-happy', mouth: 'blocky-basic/mouth-smile',
        body: 'blocky-basic/body-shirt', legs: 'blocky-basic/legs-shorts', accessory: 'blocky-basic/acc-cap',
      },
      colors: { skin: '#c68a5a', shirt: '#43a047', pants: '#5d4037', hat: '#ff9800' },
    },
  ];
}
