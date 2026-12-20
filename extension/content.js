/**
 * Returns the text and pictures of the whole page, without menus and footers, and the text the user selected.
 * This function runs inside the page, so it cannot use anything defined outside it.
 *
 * @returns {{url: string, title: string, selection: string, text: string, blocks: Array<
 *   {type: 'text', text: string} |
 *   {type: 'image', id: number, top: number, height: number, label: string, hasMore: boolean}>}} paragraphs are
 *   separated by blank lines; blocks are in page order; a tall picture becomes several slices, and hasMore says
 *   that another one follows
 */
export const readPageText = () => {
  const SKIPPED =
    'nav, footer, aside, button, select, textarea, script, style, noscript, template, ' +
    '[role=navigation], [role=dialog], [role=alertdialog], [aria-hidden=true], ' +
    '[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], ' +
    '[id*="gdpr" i], [class*="gdpr" i], [id*="cmplz" i], [class*="cmplz" i], ' +
    '[id*="cky" i], [class*="cky" i], [id*="onetrust" i], [class*="onetrust" i]';
  // Text inside these cannot be read from the page, so the model looks at them instead.
  const PICTURES = 'img, svg, canvas, video, iframe, embed, object';
  const MIN_PICTURE_WIDTH = 100; // smaller ones are icons
  const MIN_PICTURE_HEIGHT = 60;
  const MAX_SLICES = 8;
  const MARK = '\uE000'; // stands around the number of a picture while the text is collected
  const MIN_MAIN_LENGTH = 200; // a shorter "main" area is not where the content is
  const MENU_LINK_LENGTH = 25; // links in menus are short; headlines are longer

  /** A list made only of short links, such as a site menu. */
  const isMenu = (element) => {
    if (!element.matches('ul, ol')) return false;
    const links = [...element.querySelectorAll('a')].map((link) => link.textContent.trim());
    const linkLength = links.join('').length;
    const textLength = element.textContent.replace(/\s+/g, '').length;
    return links.length > 2 && linkLength >= textLength * 0.9 && linkLength / links.length < MENU_LINK_LENGTH;
  };

  // Kept between calls, so a picture keeps its id while the page is being read.
  globalThis.foundPictures ??= [];
  const found = globalThis.foundPictures;
  const slices = [];

  /** Remembers a picture and returns the marks that keep its place in the text. */
  const markPicture = (element) => {
    const { width, height } = element.getBoundingClientRect();
    if (width < MIN_PICTURE_WIDTH || height < MIN_PICTURE_HEIGHT) return '';
    if (getComputedStyle(element).visibility !== 'visible') return '';
    if (!found.includes(element)) found.push(element);
    const label = (element.getAttribute('alt') || element.getAttribute('aria-label') || '').slice(0, 200);
    const fits = height <= innerHeight * 0.9;
    const sliceHeight = fits ? height : innerHeight * 0.7;
    const step = sliceHeight * 0.9; // the overlap keeps lines of text that a slice would cut
    let marks = '';
    for (let top = 0, count = 0; count < MAX_SLICES; top += step, count += 1) {
      marks += `\n${MARK}${slices.length}${MARK}\n`;
      slices.push({ type: 'image', id: found.indexOf(element), top, height: sliceHeight, label, hasMore: false });
      if (top + sliceHeight >= height) break;
      slices.at(-1).hasMore = true;
    }
    return marks;
  };

  const isSkipped = (element) =>
    element.matches(SKIPPED) ||
    (element.matches('header') && !element.querySelector('h1')) ||
    getComputedStyle(element).display === 'none' || // innerText would still return its text
    isMenu(element);

  const collect = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const isVisible = !node.parentElement || getComputedStyle(node.parentElement).visibility === 'visible';
      return isVisible ? node.data.replace(/\s+/g, ' ') : '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE || isSkipped(node)) return '';
    if (node.matches(PICTURES)) return markPicture(node);
    if (node.localName === 'br') return '\n';
    const mayHoldSkipped = node.querySelector(`${SKIPPED}, ${PICTURES}, header, ul, ol`);
    const text = mayHoldSkipped ? [...node.childNodes].map(collect).join('') : (node.innerText ?? '');
    return getComputedStyle(node).display.startsWith('inline') ? text : `\n${text}\n`;
  };

  /** Every line becomes a paragraph, so a heading is not read as part of the next sentence. */
  const tidy = (text) =>
    text
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => /[\p{L}\p{N}]/u.test(line)) // drops lines such as "_____"
      .join('\n\n');

  const findMain = () => {
    const articles = document.querySelectorAll('article');
    const main = document.querySelector('main, [role=main]') ?? (articles.length === 1 ? articles[0] : null);
    const bodyLen = document.body?.innerText?.trim().length || 0;
    const mainLen = main?.innerText?.trim().length || 0;
    return main && mainLen >= MIN_MAIN_LENGTH && mainLen >= bodyLen * 0.45 ? main : document.body;
  };

  const toBlocks = (text) => {
    const blocks = [];
    for (const line of text.split('\n\n').filter(Boolean)) {
      const slice = slices[line.match(/^\uE000(\d+)\uE000$/)?.[1]];
      if (slice) blocks.push(slice);
      else if (blocks.at(-1)?.type === 'text') blocks.at(-1).text += `\n\n${line}`;
      else blocks.push({ type: 'text', text: line });
    }
    return blocks;
  };

  const blocks = document.body ? toBlocks(tidy(collect(findMain()))) : [];
  const mainText = blocks.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n\n');
  const visibleText = document.body ? tidy(document.body.innerText || '') : '';
  const metaDescription =
    document.querySelector('meta[name="description"], meta[property="og:description"]')?.content?.trim().slice(0, 400) || '';
  const headings = document.body
    ? [...document.querySelectorAll('h1, h2, h3')]
        .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible')
        .map((el) => el.innerText.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .slice(0, 25)
    : [];
  const imageAlts = document.body
    ? [...document.querySelectorAll('img[alt], figcaption')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => (el.tagName === 'IMG' ? el.alt : el.innerText).replace(/\s+/g, ' ').trim())
        .filter((t) => t.length >= 4)
        .slice(0, 15)
    : [];
  return {
    url: location.href,
    title: document.title.slice(0, 200),
    metaDescription,
    headings,
    imageAlts,
    selection: tidy(getSelection().toString()),
    text: mainText || visibleText,
    visibleText,
    hasPassword: !!document.querySelector('input[type="password"]'),
    blocks,
  };
};
