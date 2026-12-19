/**
 * Lists the visible text and images of this part of the page, in reading order.
 * This function runs inside the page, so it cannot use anything defined outside it.
 *
 * @param {{isFirst: boolean, isAtEnd: boolean, bottom: number}} options isFirst forgets what was read
 *   before; bottom is the lower edge of the scrolling area
 * @returns {Array<{type: 'text', text: string} | {type: 'image', rect: object, label: string}>}
 *   label is what the page's author says the image shows, often ''
 */
export const readVisibleBlocks = ({ isFirst, isAtEnd, bottom }) => {
  const IGNORED = new Set(['script', 'style', 'noscript', 'template', 'select', 'textarea', 'title']);
  // Text inside these cannot be read from the page, so the model looks at them instead.
  const IMAGES = new Set(['img', 'svg', 'canvas', 'video', 'iframe', 'embed', 'object']);
  const MIN_IMAGE_WIDTH = 100; // smaller ones are icons
  const MIN_IMAGE_HEIGHT = 60;
  const TALL = 0.8; // of the screen; taller blocks may never fit on it whole

  // Remembers what was read, so the overlap between two parts is not read twice.
  if (isFirst || !globalThis.alreadyRead) globalThis.alreadyRead = new WeakSet();
  const alreadyRead = globalThis.alreadyRead;
  const blocks = [];
  let textNodes = []; // the paragraph being collected
  let text = '';

  const intersect = (a, b) => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });

  /** Returns the visible area of something to read now, or null if it is hidden, done or comes later. */
  const claim = (key, rect, clip) => {
    const visible = intersect(rect, clip);
    if (visible.right - visible.left <= 1 || visible.bottom - visible.top <= 1) return null;
    if (alreadyRead.has(key)) return null;
    const isCutOff = rect.bottom > bottom + 1 && clip.bottom >= bottom - 1;
    const isTall = rect.bottom - rect.top > innerHeight * TALL;
    if (isCutOff && !isTall && !isAtEnd) return null; // the next part shows it whole
    alreadyRead.add(key);
    return visible;
  };

  const finishParagraph = (clip) => {
    if (textNodes.length === 0) return; // keeps a list number until the item's text arrives
    const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
    const paragraph = lines.filter(Boolean).join('\n');
    if (paragraph) {
      const range = document.createRange();
      range.setStart(textNodes[0], 0);
      range.setEndAfter(textNodes.at(-1));
      if (claim(textNodes[0], range.getBoundingClientRect(), clip)) {
        blocks.push({ type: 'text', text: paragraph });
      }
    }
    textNodes = [];
    text = '';
  };

  const addImage = (element, clip) => {
    const rect = element.getBoundingClientRect();
    const area = intersect(rect, clip);
    if (area.right - area.left < MIN_IMAGE_WIDTH || area.bottom - area.top < MIN_IMAGE_HEIGHT) return;
    finishParagraph(clip);
    const visible = claim(element, rect, clip);
    const label = (element.getAttribute('alt') || element.getAttribute('aria-label') || '').slice(0, 200);
    if (visible) blocks.push({ type: 'image', rect: visible, label });
  };

  /** Browsers draw list numbers without putting them in the text, but laws refer to them. */
  const listNumber = (item, style) => {
    const list = item.parentElement;
    if (list?.localName !== 'ol' || style.listStyleType !== 'decimal') return '';
    const items = [...list.children].filter(({ localName }) => localName === 'li');
    return `${item.value || list.start + items.indexOf(item)}. `;
  };

  const visitText = (node) => {
    const isVisible = getComputedStyle(node.parentElement ?? node.parentNode.host).visibility === 'visible';
    if (!isVisible) return;
    if (node.data.trim()) textNodes.push(node);
    text += node.data.replace(/\s+/g, ' ');
  };

  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };

  const visitElement = (element, clip) => {
    const name = element.localName;
    if (IGNORED.has(name) || element.getAttribute('aria-hidden') === 'true') return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || Number(style.opacity) === 0) return;
    const baseClip = style.position === 'fixed' ? viewport : clip;
    if (IMAGES.has(name)) {
      if (style.visibility === 'visible') addImage(element, baseClip);
      return;
    }
    if (name === 'br') {
      text += '\n';
      return;
    }
    const isInline = /^(inline|contents|ruby)/.test(style.display);
    const isBoxed = /^inline-/.test(style.display); // such as a button: has no space around its text
    const isRoot = element === document.documentElement || element === document.body;
    const clipsContent = (!isInline || isBoxed) && !isRoot && style.overflow !== 'visible';
    const innerClip = clipsContent ? intersect(baseClip, element.getBoundingClientRect()) : baseClip;
    if (!isInline) finishParagraph(baseClip);
    if (isBoxed) text += ' ';
    if (name === 'li') text += listNumber(element, style);
    if (element.shadowRoot) {
      finishParagraph(innerClip);
      for (const child of element.shadowRoot.childNodes) visit(child, innerClip);
      finishParagraph(innerClip);
    } else {
      const children = name === 'slot' ? element.assignedNodes() : [];
      for (const child of children.length > 0 ? children : element.childNodes) visit(child, innerClip);
    }
    if (isBoxed) text += ' ';
    if (!isInline) finishParagraph(innerClip);
    if (name === 'li') text = '';
  };

  const visit = (node, clip) => {
    if (node.nodeType === Node.TEXT_NODE) visitText(node);
    else if (node.nodeType === Node.ELEMENT_NODE) visitElement(node, clip);
  };

  if (!document.body) return [];
  visit(document.body, viewport);
  return blocks;
};
