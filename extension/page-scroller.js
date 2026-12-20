/**
 * Runs inside the web page, so it must not use anything from outside its own body.
 * @param {{shouldAdvance: boolean}} options whether to scroll on first
 * @returns {Promise<{hasMoved: boolean, isAtEnd: boolean, isDrawn: boolean, bottom: number,
 *   viewportWidth: number, url: string, title: string, language: string}>} bottom is the lower edge of
 *   the scrolling area; isDrawn is false if a screenshot would show an old picture
 */
export const preparePage = async ({ shouldAdvance }) => {
  const STEP = 0.85; // of a screen; the overlap keeps lines cut by the edge or a fixed header
  const MIN_SCROLL = 0.1; // less scrollable height than this is not where the content is
  const SCROLL_SETTLE_MS = 300;
  const IMAGE_WAIT_MS = 1_500;
  const DRAW_WAIT_MS = 500;
  const MIN_ROMANIAN_SHARE = 0.015; // of all characters; Romanian text has about 3.5% of ă and ț
  // Many people type without diacritics, so common words count too. Words that other languages
  // share, such as "si", "este" and "care", are left out. Romanian text has 3% to 6% of these.
  const ROMANIAN_WORD = /^(?:și|şi|din|pentru|sunt|sînt|sint|sau|prin)$/i;
  const MIN_ROMANIAN_WORDS = 0.01;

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
    // Browsers apply the body's overflow to the whole page unless the html element sets its own.
    const htmlOverflow = getComputedStyle(document.documentElement).overflowY;
    const pageOverflow =
      htmlOverflow === 'visible' && document.body ? getComputedStyle(document.body).overflowY : htmlOverflow;
    const isRootLocked = pageOverflow === 'hidden' || pageOverflow === 'clip';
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

  /** Browsers stop drawing a window that is covered, and its screenshot then shows an old picture. */
  const waitUntilDrawn = () => {
    const drawn = new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))); // the second follows a drawn frame
    });
    return Promise.race([drawn, sleep(DRAW_WAIT_MS).then(() => false)]);
  };

  /** Some Romanian sites, such as legis.md, say they are in English, so the text decides first. */
  const findLanguage = () => {
    const text = document.body?.innerText ?? '';
    const romanianLetters = text.match(/[ățţ]/gi)?.length ?? 0;
    if (romanianLetters > text.length * MIN_ROMANIAN_SHARE) return 'ro';
    const words = text.match(/\p{L}+/gu) ?? [];
    const romanianWords = words.filter((word) => ROMANIAN_WORD.test(word)).length;
    if (romanianWords > words.length * MIN_ROMANIAN_WORDS) return 'ro';
    // The page controls this value and it reaches the prompt, so accept nothing but a language tag.
    return document.documentElement.lang?.match(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i)?.[0] ?? '';
  };

  const scroller = findScroller();
  let hasMoved = false;
  if (shouldAdvance) {
    const before = scroller.scrollTop;
    scroller.scrollBy({ top: scroller.clientHeight * STEP, behavior: 'instant' });
    await sleep(SCROLL_SETTLE_MS);
    hasMoved = scroller.scrollTop - before > 1;
  }
  const willCapture = hasMoved || !shouldAdvance;
  if (willCapture) await waitForVisibleImages();
  const isDrawn = willCapture ? await waitUntilDrawn() : false;
  const isRoot = scroller === document.scrollingElement || scroller === document.documentElement;
  return {
    hasMoved,
    isDrawn,
    isAtEnd: hiddenHeight(scroller) - scroller.scrollTop <= 2,
    bottom: isRoot ? innerHeight : Math.min(scroller.getBoundingClientRect().bottom, innerHeight),
    viewportWidth: innerWidth,
    url: location.href,
    title: document.title.slice(0, 200),
    language: findLanguage(),
  };
};
