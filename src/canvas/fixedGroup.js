/**
 * A Fabric group that is exactly w x h, with its children placed by
 * top-left page coordinates inside it, even when some stick out (a bubble's
 * tail). Fabric 7's FixedLayout keeps the size but centres the box on the
 * children's bounds, so the children are shifted back afterwards.
 */
import * as fabric from 'fabric';

/**
 * @param {fabric.FabricObject[]} children positioned in the box (0, 0)-(w, h)
 * @param {number} w
 * @param {number} h
 * @param {object} [options] extra Group options
 */
export function fixedGroup(children, w, h, options = {}) {
  const group = new fabric.Group(children, {
    layoutManager: new fabric.LayoutManager(new fabric.FixedLayout()),
    width: w,
    height: h,
    subTargetCheck: false,
    interactive: false,
    ...options,
  });
  setChildrenFixed(group, w, h);
  return group;
}

/** Shift children so the group's box starts at the group's own (0, 0). */
function setChildrenFixed(group, w, h) {
  const dx = group.left;
  const dy = group.top;
  if (dx || dy) {
    for (const child of group.getObjects()) {
      child.set({ left: child.left + dx, top: child.top + dy });
      child.setCoords();
    }
  }
  group.set({ left: 0, top: 0, width: w, height: h });
  group.setCoords();
}
