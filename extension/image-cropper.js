const MAX_SIDE = 1600; // text stays legible, and slower computers have less to process

/**
 * Cuts multiple images out of a single screenshot, decoding it once and shrinking large crops.
 * @param {string} screenshotUrl
 * @param {Array<{left: number, top: number, right: number, bottom: number}>} rects in page pixels
 * @param {number} viewportWidth in page pixels; a screenshot often has more pixels than the page
 * @returns {Promise<string[]>} data URLs ('' for empty/out-of-bounds crops)
 */
export const cropImages = async (screenshotUrl, rects, viewportWidth) => {
  if (!screenshotUrl || rects.length === 0 || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return rects.map(() => '');
  }
  const bitmap = await createImageBitmap(await (await fetch(screenshotUrl)).blob());
  try {
    if (bitmap.width === 0 || bitmap.height === 0) return rects.map(() => '');
    const density = bitmap.width / viewportWidth;
    const clampX = (x) => Math.max(0, Math.min(x, bitmap.width));
    const clampY = (y) => Math.max(0, Math.min(y, bitmap.height));
    const results = [];
    for (const rect of rects) {
      const sx = clampX(rect.left * density);
      const sy = clampY(rect.top * density);
      const sw = clampX(rect.right * density) - sx;
      const sh = clampY(rect.bottom * density) - sy;
      if (sw < 1 || sh < 1) {
        results.push('');
        continue;
      }
      const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
      const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(sw * scale)), Math.max(1, Math.ceil(sh * scale)));
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      results.push(await toDataUrl(await canvas.convertToBlob({ type: 'image/png' })));
    }
    return results;
  } finally {
    bitmap.close();
  }
};

/**
 * Cuts one image out of a screenshot, shrinking it if it is very large.
 * @param {string} screenshotUrl
 * @param {{left: number, top: number, right: number, bottom: number}} rect in page pixels
 * @param {number} viewportWidth in page pixels; a screenshot often has more pixels than the page
 * @returns {Promise<string>} data URL
 */
export const cropImage = async (screenshotUrl, rect, viewportWidth) =>
  (await cropImages(screenshotUrl, [rect], viewportWidth))[0];

const toDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
