/**
 * Runs inside the web page, so it must not use anything from outside its own body.
 * @param {{shouldAdvance: boolean}} options whether to scroll on first
 * @returns {Promise<{hasMoved: boolean, url: string, language: string}>}
 */
export const preparePage = async ({ shouldAdvance }) => {
  const STEP = 0.85; // of a screen; the overlap keeps lines cut by the edge or a fixed header
  const MIN_SCROLL = 0.1; // less scrollable height than this is not where the content is
  const SCROLL_SETTLE_MS = 300;
  const REPAINT_MS = 100;
  const IMAGE_WAIT_MS = 1_500;

  const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const hiddenHeight = (element) => element.scrollHeight - element.clientHeight;

  const visibleArea = (element) => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    const height = Math.min(bottom, innerHeight) - Math.max(top, 0);
    const width = Math.min(right, innerWidth) - Math.max(left, 0);
    return Math.max(height, 0) * Math.max(width, 0);
  };

  /** Usually the document; in app-like pages, the largest inner area that scrolls. */
  const findScroller = () => {
    const root = document.scrollingElement ?? document.documentElement;
    const rootOverflow = getComputedStyle(root).overflowY;
    const isRootLocked = rootOverflow === 'hidden' || rootOverflow === 'clip';
    if (!isRootLocked && hiddenHeight(root) > innerHeight * MIN_SCROLL) return root;
    let best = root;
    let bestArea = innerWidth * innerHeight * 0.25;
    for (const element of document.querySelectorAll('body, body *')) {
      if (hiddenHeight(element) <= element.clientHeight * MIN_SCROLL) continue;
      if (!/auto|scroll|overlay/.test(getComputedStyle(element).overflowY)) continue;
      const area = visibleArea(element);
      if (area > bestArea) [best, bestArea] = [element, area];
    }
    return best;
  };

  const waitForVisibleImages = () => {
    const loading = [...document.images].filter((image) => !image.complete && visibleArea(image) > 0);
    const loaded = loading.map(
      (image) =>
        new Promise((resolve) => {
          image.addEventListener('load', resolve, { once: true });
          image.addEventListener('error', resolve, { once: true });
        }),
    );
    return Promise.race([Promise.all(loaded), sleep(IMAGE_WAIT_MS)]);
  };

  let hasMoved = false;
  if (shouldAdvance) {
    const scroller = findScroller();
    const before = scroller.scrollTop;
    scroller.scrollBy({ top: scroller.clientHeight * STEP, behavior: 'instant' });
    await sleep(SCROLL_SETTLE_MS);
    hasMoved = scroller.scrollTop - before > 1;
  }
  // Hide our own text box (see text-box.js), or the model would read its last answer.
  const textBox = document.getElementById('spoken-page-reader-text');
  const willCapture = hasMoved || !shouldAdvance;
  if (textBox && willCapture) {
    textBox.remove();
    await sleep(REPAINT_MS);
  }
  await waitForVisibleImages();
  // The page controls this value and it reaches the prompt, so accept nothing but a language tag.
  const [language] = document.documentElement.lang?.match(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i) ?? [''];
  return { hasMoved, url: location.href, language };
};
