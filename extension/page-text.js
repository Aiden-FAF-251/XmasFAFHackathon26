/**
 * Lists the visible main-article text and images of this part of the page, in reading order.
 * Skips navigation, sidebars, buttons, image captions, and fixed/sticky overlays.
 * This function runs inside the page, so it cannot use anything defined outside it.
 *
 * @param {{isFirst: boolean, isAtEnd: boolean, bottom: number, articleOnly?: boolean}} options
 *   isFirst forgets what was read before; bottom is the lower edge of the scrolling area
 * @returns {Array<{type: 'text', text: string} | {type: 'image', rect: object, label: string}>}
 *   label is what the page's author says the image shows, often ''
 */
export const readVisibleBlocks = ({ isFirst, isAtEnd, bottom, articleOnly = true }) => {
  // Never ignore <form> blindly: ASP.NET portals (.gov.md) wrap the whole document in <form>.
  const BASE_IGNORED = new Set([
    'script', 'style', 'noscript', 'template', 'select', 'textarea', 'title',
    'nav', 'footer', 'aside', 'button', 'input', 'dialog',
  ]);
  if (articleOnly) BASE_IGNORED.add('figcaption');

  const IGNORED_ROLES = new Set([
    'navigation', 'dialog', 'alertdialog', 'banner', 'contentinfo', 'complementary',
    'search', 'menu', 'menubar', 'toolbar', 'tablist', 'button', 'note',
  ]);
  // Text inside these cannot be read from the page, so the model looks at them instead.
  const IMAGES = new Set(['img', 'svg', 'canvas', 'video', 'iframe', 'embed', 'object']);
  const MIN_IMAGE_WIDTH = 100; // smaller ones are icons
  const MIN_IMAGE_HEIGHT = 60;
  const TALL = 0.8; // of the screen; taller blocks may never fit on it whole

  const CAPTION_PATTERN =
    /(^|[-_\s])(caption|figcaption|wp-caption|photo-credit|image-credit|photo-caption|image-caption|sursa-foto)([-_\s]|$)/i;
  const NOISE_PATTERN =
    /(^|[-_\s])(sidebar|side-bar|side-col|left-col|right-col|rail|related|recommend|recomand|citeste-si|read-more|more-news|alte-stiri|popular|trending|comment|comments|comentarii|share|sharing|social|breadcrumb|cookie|consent|gdpr|newsletter|subscribe|promo|sponsor|advert|ads|banner|widget|popup|modal|overlay|toast|toolbar|author-bio|tag-list|tags|pagination|paywall|navbar|topbar)([-_\s]|$)/i;
  const POSITIVE_PATTERN =
    /(^|[-_\s])(article|story|post-content|post-body|entry-content|article-content|article-body|main-content|news-body|law-text|document-body|content-body)([-_\s]|$)/i;
  const PHOTO_CAPTION_RE =
    /^(foto|photo|imagine|imagini|sursa\s+foto|credit\s+foto|photo\s+credit|image\s+credit|captur[ăa]\s+de\s+ecran)\s*:/i;
  const SHORT_ATTRIBUTION_RE = /^(sursa|credit|video)\s*:/i;
  const EXPLICIT_UI_PHRASE_RE =
    /^(distribuie\s+pe|copiaz[ăa]\s+link|aboneaz[ăa]-te|accept[ăa]\s+toate|set[ăa]ri\s+cookie|las[ăa]\s+un\s+comentariu|cite[șs]te\s+[șs]i|cite[șs]te\s+mai\s+mult|vezi\s+[șs]i|urm[ăa]re[șs]te-ne|[îi]napoi\s+sus|publicitate|reclam[ăa])\b/i;
  const SHORT_UI_LABEL_RE =
    /^(distribuie|share|trimite|tip[ăa]re[șs]te|print|subscribe|autentificare|conectare|[îi]nregistrare|accept[ăa]|respinge|comenteaz[ăa]|meniu|caut[ăa]|search)(\s+\S+){0,2}$/i;

  // Remembers what was read, so the overlap between two parts is not read twice.
  if (isFirst || !globalThis.alreadyRead) globalThis.alreadyRead = new WeakSet();
  const alreadyRead = globalThis.alreadyRead;
  const blocks = [];
  let textNodes = []; // the paragraph being collected
  let text = '';

  const elementMeta = (element) => {
    const className = typeof element.className === 'string' ? element.className : '';
    return `${className} ${element.id || ''} ${element.getAttribute?.('aria-label') || ''}`.trim();
  };

  const isSmallInteractiveForm = (element) => {
    if (element.localName !== 'form') return false;
    if (element.querySelector?.('article, main, [role=main], h1')) return false;
    const textLen = (element.textContent || '').replace(/\s+/g, '').length;
    return textLen < 450 && Boolean(element.querySelector?.('input, button, select, textarea'));
  };

  const isBoilerplate = (element) => {
    if (!articleOnly || element === document.body || element === document.documentElement) return false;
    if (isSmallInteractiveForm(element)) return true;
    const role = (element.getAttribute?.('role') || '').toLowerCase();
    if (IGNORED_ROLES.has(role) || element.getAttribute?.('itemprop') === 'caption') return true;
    if (element.localName === 'header' && !element.querySelector?.('h1')) return true;
    const meta = elementMeta(element);
    if (!meta) return false;
    if (CAPTION_PATTERN.test(meta)) return true;
    return NOISE_PATTERN.test(meta) && !POSITIVE_PATTERN.test(meta);
  };

  const isLinkHeavyList = (element) => {
    if (!articleOnly) return false;
    const tag = element.localName;
    if (tag !== 'ul' && tag !== 'ol') return false;
    const links = [...(element.querySelectorAll?.('a') || [])];
    if (links.length < 3) return false;
    const linkChars = links.reduce((sum, a) => sum + (a.textContent || '').replace(/\s+/g, '').length, 0);
    const totalChars = (element.textContent || '').replace(/\s+/g, '').length;
    return totalChars > 0 && linkChars / totalChars >= 0.72 && linkChars / links.length < 85;
  };

  const isNoiseLine = (line) => {
    if (!articleOnly) return false;
    if (line.length < 180 && PHOTO_CAPTION_RE.test(line)) return true;
    if (line.length < 60 && SHORT_ATTRIBUTION_RE.test(line) && !/[.!?]$/.test(line)) return true;
    if (line.length < 95 && EXPLICIT_UI_PHRASE_RE.test(line)) return true;
    if (line.length <= 36 && !/[.!?]$/.test(line) && SHORT_UI_LABEL_RE.test(line)) return true;
    return false;
  };

  const findArticleRoot = () => {
    if (!articleOnly || !document.body) return document.body;
    const candidates = [
      document.body,
      ...(document.querySelectorAll('article, main, [role=main], section, div') || []),
    ];
    const evaluated = [];
    let best = null;
    for (const el of candidates) {
      if ((el.textContent || '').length < 120) continue;
      if (BASE_IGNORED.has(el.localName) || isBoilerplate(el)) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.position === 'fixed' || style.position === 'sticky') continue;
      const raw = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const totalChars = raw.replace(/\s+/g, '').length;
      if (totalChars < 120) continue;
      const links = [...(el.querySelectorAll?.('a') || [])];
      const linkChars = links.reduce((s, a) => s + (a.textContent || '').replace(/\s+/g, '').length, 0);
      const linkDensity = Math.min(linkChars / totalChars, 1);
      const paragraphs = [...(el.querySelectorAll?.('p, li, blockquote') || [])];
      let prose = 0;
      for (const p of paragraphs) {
        const len = (p.textContent || '').trim().length;
        if (len >= 25) prose += len;
      }
      const effectiveProse = prose || Math.floor(totalChars * 0.6);
      let score = Math.min(effectiveProse, 8000) / 15;
      if (el.localName === 'article') score += 45;
      if (el.localName === 'main' || el.getAttribute?.('role') === 'main') score += 30;
      if (POSITIVE_PATTERN.test(elementMeta(el))) score += 40;
      if (el.querySelector?.('h1')) score += 20;
      score *= Math.max(0.05, 1 - linkDensity * 1.15);
      if (el === document.body) score *= 0.55;
      const item = { el, score, effectiveProse, linkDensity, width: el.getBoundingClientRect().width };
      evaluated.push(item);
      if (!best || score > best.score) best = item;
    }
    if (!best || best.score <= 15) return document.body;

    // Narrow from multi-column wrappers (like Bootstrap .row) down to the main article column.
    let current = best;
    for (let depth = 0; depth < 4; depth += 1) {
      let tighter = null;
      for (const item of evaluated) {
        if (item.el === current.el || !current.el.contains?.(item.el)) continue;
        const keepsProse = item.effectiveProse >= current.effectiveProse * 0.65;
        const narrower = current.width > 0 && item.width > 0 && item.width <= current.width * 0.82;
        if (keepsProse && narrower && item.linkDensity <= current.linkDensity + 0.05) {
          if (!tighter || item.score > tighter.score) tighter = item;
        }
      }
      if (!tighter) break;
      current = tighter;
    }
    return current.el;
  };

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
    const lines = text
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => Boolean(line) && !isNoiseLine(line));
    const paragraph = lines.join('\n');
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
    if (BASE_IGNORED.has(name) || element.getAttribute('aria-hidden') === 'true') return;
    if (isBoilerplate(element) || isLinkHeavyList(element)) return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || Number(style.opacity) === 0) return;
    if (articleOnly && (style.position === 'fixed' || style.position === 'sticky')) return;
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
  const root = findArticleRoot();
  // If the page's primary <h1> sits above the article body container, read it first when visible.
  if (articleOnly && root && root !== document.body && !root.querySelector?.('h1')) {
    const h1 = [...(document.querySelectorAll('h1') || [])].find(
      (el) => !el.closest?.('nav, footer, aside') && getComputedStyle(el).display !== 'none',
    );
    if (h1) visit(h1, viewport);
  }
  visit(root || document.body, viewport);
  return blocks;
};
