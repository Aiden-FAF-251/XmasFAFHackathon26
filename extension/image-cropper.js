const MAX_SIDE = 1600; // text stays legible, and slower computers have less to process

/**
 * Cuts one image out of a screenshot, shrinking it if it is very large.
 * @param {string} screenshotUrl
 * @param {{left: number, top: number, right: number, bottom: number}} rect in page pixels
 * @param {number} viewportWidth in page pixels; a screenshot often has more pixels than the page
 * @returns {Promise<string>} data URL
 */
export const cropImage = async (screenshotUrl, rect, viewportWidth) => {
  const bitmap = await createImageBitmap(await (await fetch(screenshotUrl)).blob());
  const density = bitmap.width / viewportWidth;
  const width = (rect.right - rect.left) * density;
  const height = (rect.bottom - rect.top) * density;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    bitmap,
    rect.left * density, rect.top * density, width, height,
    0, 0, canvas.width, canvas.height,
  );
  bitmap.close();
  return toDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
};

const toDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
