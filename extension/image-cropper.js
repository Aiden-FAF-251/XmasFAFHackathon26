const MAX_SIDE = 1600; // text stays legible, and slower computers have less to process
const MAX_TRIM = 0.1; // of the height, which is how much the slices of a tall picture overlap

/** A blank row has the same colour from left to right, so no text crosses it. */
const isBlankRow = (pixels, width, y) => {
  const start = y * width;
  for (let x = 1; x < width; x += 1) {
    if (pixels[start + x] !== pixels[start]) return false;
  }
  return true;
};

/**
 * Finds the rows to keep, so that no line of text is cut in half: the model misreads such lines. The
 * line is whole in the slice before or after. Photos have no blank rows and stay as they are.
 * @returns {{top: number, bottom: number}}
 */
export const findWholeLines = (pixels, width, height, { isCutAbove, isCutBelow }) => {
  const limit = Math.floor(height * MAX_TRIM);
  let top = 0;
  let bottom = height;
  if (isCutAbove) {
    while (top < limit && !isBlankRow(pixels, width, top)) top += 1;
    if (top === limit) top = 0;
  }
  if (isCutBelow) {
    while (bottom > height - limit && !isBlankRow(pixels, width, bottom - 1)) bottom -= 1;
    if (bottom === height - limit) bottom = height;
  }
  return { top, bottom };
};

/** @returns {OffscreenCanvas} the same canvas if there is nothing to trim */
const trimCutLines = (canvas, context, rect) => {
  if (!rect.isCutAbove && !rect.isCutBelow) return canvas;
  const { width, height } = canvas;
  const pixels = new Uint32Array(context.getImageData(0, 0, width, height).data.buffer); // one number per pixel
  const { top, bottom } = findWholeLines(pixels, width, height, rect);
  if (bottom - top === height) return canvas;
  const trimmed = new OffscreenCanvas(width, bottom - top);
  trimmed.getContext('2d').drawImage(canvas, 0, -top);
  return trimmed;
};

/**
 * Cuts multiple images out of a single screenshot, decoding it once and shrinking large crops.
 * @param {string} screenshotUrl
 * @param {Array<{left: number, top: number, right: number, bottom: number, isCutAbove?: boolean,
 *   isCutBelow?: boolean}>} rects in page pixels; isCut... means the picture goes on there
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
      const whole = trimCutLines(canvas, context, rect);
      results.push(await toDataUrl(await whole.convertToBlob({ type: 'image/png' })));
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
