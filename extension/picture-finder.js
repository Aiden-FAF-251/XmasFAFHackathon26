// These functions run inside the page, so they cannot use anything defined outside their own body.
// readPageText in content.js keeps the pictures it found in globalThis.foundPictures.

/**
 * Scrolls one slice of a picture to the middle of the screen. hidePicture puts everything back.
 * @param {{id: number, top: number, height: number}} picture from readPageText
 */
export const showPicture = ({ id, top, height }) => {
  const element = globalThis.foundPictures?.[id];
  if (!element?.isConnected) return;
  const positions = [];
  // From the inside out, because the picture may be in an area of the page that scrolls by itself.
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    positions.push([parent, parent.scrollLeft, parent.scrollTop]);
    const isPage = parent === document.scrollingElement;
    const area = isPage ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : parent.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    parent.scrollBy({
      left: rect.left + rect.width / 2 - (area.left + area.width / 2),
      top: rect.top + top + height / 2 - (area.top + area.height / 2),
      behavior: 'instant',
    });
  }
  globalThis.putPageBack = () => {
    for (const [parent, left, y] of positions) parent.scrollTo({ left, top: y, behavior: 'instant' });
  };
};

/**
 * @param {{id: number, top: number, height: number}} picture
 * @returns {{left: number, top: number, right: number, bottom: number} | null} where the slice is on
 *   the screen; null if it cannot be seen
 */
export const measurePicture = ({ id, top, height }) => {
  const element = globalThis.foundPictures?.[id];
  if (!element?.isConnected) return null;
  const intersect = (a, b) => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });
  const rect = element.getBoundingClientRect();
  const slice = { left: rect.left, top: rect.top + top, right: rect.right, bottom: rect.top + top + height };
  let visible = intersect(intersect(slice, rect), { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const isPage = parent === document.body || parent === document.documentElement;
    if (isPage || getComputedStyle(parent).overflow === 'visible') continue;
    visible = intersect(visible, parent.getBoundingClientRect()); // the rest is hidden by this area
  }
  return visible.right - visible.left > 1 && visible.bottom - visible.top > 1 ? visible : null;
};

export const hidePicture = () => {
  globalThis.putPageBack?.();
  globalThis.putPageBack = null;
};
