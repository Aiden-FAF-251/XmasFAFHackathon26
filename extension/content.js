/**
 * Extracts the main article text and in-article pictures of a web page, skipping navigation,
 * sidebars, buttons, image captions, and edge/floating chrome.
 * This function runs inside the page via chrome.scripting.executeScript, so it must stay
 * 100% self-contained with no external imports.
 *
 * @param {{articleOnly?: boolean}} [options] when true (default), scores DOM containers and
 *   layout geometry to keep only the main article (title + body) and skip UI/caption/sidebar noise
 * @returns {{url: string, title: string, selection: string, text: string,
 *   items: Array<
 *     {id: number, type: 'text', tag: string, text: string} |
 *     {id: number, type: 'image', imageId: number, top: number, height: number, label: string, hasMore: boolean}
 *   >,
 *   blocks: Array<
 *     {type: 'text', text: string} |
 *     {type: 'image', id: number, top: number, height: number, label: string, hasMore: boolean}
 *   >}}
 */
export const readPageText = ({ articleOnly = true } = {}) => {
  // Never put <form> here: ASP.NET WebForms portals (.gov.md) wrap the whole page in <form>.
  const BASE_SKIPPED =
    'nav, footer, aside, button, input, select, textarea, dialog, script, style, noscript, template, ' +
    '[role=navigation], [role=dialog], [role=alertdialog], [role=banner], [role=contentinfo], ' +
    '[role=complementary], [role=search], [role=menu], [role=menubar], [role=toolbar], ' +
    '[role=tablist], [role=button], [aria-hidden=true]';
  const CAPTION_SKIPPED = 'figcaption, [itemprop=caption], [role=note]';
  const SKIPPED = articleOnly ? `${BASE_SKIPPED}, ${CAPTION_SKIPPED}` : BASE_SKIPPED;

  // Text inside these cannot be read from the DOM, so the local Vision model describes them.
  const PICTURES = 'img, svg, canvas, video, iframe, embed, object';
  const MIN_PICTURE_WIDTH = 100; // smaller ones are icons
  const MIN_PICTURE_HEIGHT = 60;
  const MAX_SLICES = 8;
  const MIN_MAIN_LENGTH = 120;
  const MENU_LINK_LENGTH = 28; // links in nav menus are short; real headlines are longer

  // Class/id/aria-label patterns that strongly indicate non-article boilerplate or captions.
  const CAPTION_PATTERN =
    /(^|[-_\s])(caption|figcaption|wp-caption|photo-credit|image-credit|img-credit|photo-caption|image-caption|sursa-foto|source-photo|media-credit)([-_\s]|$)/i;
  const NOISE_PATTERN =
    /(^|[-_\s])(sidebar|side-bar|side-col|left-col|right-col|rail|related|recommend|recomand|citeste-si|read-more|more-news|alte-stiri|popular|trending|most-read|comment|comments|comentarii|disqus|share|sharing|social|breadcrumb|breadcrumbs|cookie|consent|gdpr|newsletter|subscribe|abonare|promo|sponsor|advert|ads|ad-box|ad-slot|banner|widget|popup|modal|overlay|toast|toolbar|author-bio|author-box|tag-list|tags|meta-bar|pagination|pager|paywall|navbar|topbar|header-nav|footer-nav)([-_\s]|$)/i;
  const POSITIVE_PATTERN =
    /(^|[-_\s])(article|story|post-content|post-body|entry-content|entry-body|article-content|article-body|main-content|news-body|news-content|law-text|document-body|content-body|page-content|markdown-body)([-_\s]|$)/i;
  const PICTURE_NOISE_PATTERN =
    /(^|[-_\s])(avatar|logo|icon|badge|emoji|banner|advert|sponsor|share|social)([-_\s]|$)/i;

  // Explicit photo credits (never match general prose like "Credit: dobânda este 8%").
  const PHOTO_CAPTION_RE =
    /^(foto|photo|imagine|imagini|sursa\s+foto|credit\s+foto|photo\s+credit|image\s+credit|captur[ăa]\s+de\s+ecran)\s*:/i;
  const SHORT_ATTRIBUTION_RE = /^(sursa|credit|video)\s*:/i;
  // Unambiguous UI/promo phrases vs single-word button labels (which must stay very short).
  const EXPLICIT_UI_PHRASE_RE =
    /^(distribuie\s+pe|copiaz[ăa]\s+link|aboneaz[ăa]-te|accept[ăa]\s+toate|set[ăa]ri\s+cookie|las[ăa]\s+un\s+comentariu|cite[șs]te\s+[șs]i|cite[șs]te\s+mai\s+mult|vezi\s+[șs]i|urm[ăa]re[șs]te-ne|[îi]napoi\s+sus|publicitate|reclam[ăa])\b/i;
  const SHORT_UI_LABEL_RE =
    /^(distribuie|share|trimite|tip[ăa]re[șs]te|print|subscribe|autentificare|conectare|[îi]nregistrare|accept[ăa]|respinge|comenteaz[ăa]|meniu|caut[ăa]|search)(\s+\S+){0,2}$/i;

  const elementMeta = (element) => {
    const className = typeof element.className === 'string' ? element.className : '';
    const id = element.id || '';
    const aria = element.getAttribute?.('aria-label') || '';
    return `${className} ${id} ${aria}`.trim();
  };

  const safeStyle = (element) => {
    try {
      return getComputedStyle(element);
    } catch {
      return { display: 'block', visibility: 'visible', position: 'static', opacity: '1', listStyleType: 'decimal' };
    }
  };

  const safeRect = (element) => {
    try {
      return element.getBoundingClientRect();
    } catch {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
  };

  const isHidden = (element) => {
    const style = safeStyle(element);
    return style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0;
  };

  const isFixedOrSticky = (element) => {
    if (!articleOnly || element === document.body || element === document.documentElement) return false;
    const pos = safeStyle(element).position;
    return pos === 'fixed' || pos === 'sticky';
  };

  const isBoilerplateByName = (element) => {
    if (!articleOnly) return false;
    const tag = element.localName;
    if (tag === 'body' || tag === 'html') return false;
    const meta = elementMeta(element);
    if (!meta) return false;
    if (CAPTION_PATTERN.test(meta)) return true;
    // Never discard an explicit article/story wrapper solely due to a secondary keyword in its class list.
    if (NOISE_PATTERN.test(meta) && !POSITIVE_PATTERN.test(meta)) return true;
    return false;
  };

  /** Skips small search/newsletter/comment forms, while keeping full-page ASP.NET <form> wrappers. */
  const isSmallInteractiveForm = (element) => {
    if (element.localName !== 'form') return false;
    if (element.querySelector?.('article, main, [role=main], h1')) return false;
    const textLen = (element.textContent || '').replace(/\s+/g, '').length;
    if (textLen >= 450) return false;
    return Boolean(element.querySelector?.('input, button, select, textarea'));
  };

  const getTextMetrics = (element) => {
    const raw = (element.textContent || '').replace(/\s+/g, ' ').trim();
    const totalChars = raw.replace(/\s+/g, '').length;
    const links = [...(element.querySelectorAll?.('a') || [])];
    const linkChars = links.reduce((sum, a) => sum + (a.textContent || '').replace(/\s+/g, '').length, 0);
    const linkDensity = totalChars > 0 ? Math.min(linkChars / totalChars, 1) : 0;
    return { raw, totalChars, linkCount: links.length, linkChars, linkDensity };
  };

  /** Lists or link-card boxes made mostly of short links (menus, related news, tag bars). */
  const isLinkHeavyBlock = (element) => {
    const tag = element.localName;
    if (tag !== 'ul' && tag !== 'ol' && tag !== 'div' && tag !== 'section') return false;
    const { totalChars, linkCount, linkChars, linkDensity } = getTextMetrics(element);
    if (totalChars === 0 || linkCount === 0) return false;

    if (tag === 'ul' || tag === 'ol') {
      if (linkCount > 2 && linkDensity >= 0.85 && linkChars / linkCount < MENU_LINK_LENGTH) return true;
      if (articleOnly && linkCount >= 3 && linkDensity >= 0.72 && linkChars / linkCount < 85) return true;
      return false;
    }

    if (!articleOnly) return false;
    // Related-article grids or tag strips wrapped in <div>/<section> (don't reject real containers with <p>).
    const paragraphs = [...(element.querySelectorAll?.('p') || [])].filter(
      (p) => (p.textContent || '').trim().length >= 80,
    );
    if (paragraphs.length >= 2) return false;
    if (linkCount >= 3 && linkDensity >= 0.68 && linkChars / linkCount < 90) return true;
    if (totalChars < 120 && linkDensity >= 0.88 && !/[.!?]\s+\p{L}/u.test(element.textContent || '')) return true;
    return false;
  };

  const isNarrowEdgeColumn = (element, rootRect) => {
    if (!articleOnly || !rootRect || rootRect.width < 520) return false;
    const tag = element.localName;
    if (tag !== 'div' && tag !== 'section') return false;
    const rect = safeRect(element);
    if (rect.width <= 0 || rect.height <= 0) return false;
    const isNarrow = rect.width < 260 && rect.width < rootRect.width * 0.36;
    if (!isNarrow) return false;
    const nearLeft = rect.left <= rootRect.left + 40;
    const nearRight = rect.right >= rootRect.right - 40;
    if (!nearLeft && !nearRight) return false;
    // Keep if it contains substantial multi-sentence prose with low link density.
    const { totalChars, linkDensity } = getTextMetrics(element);
    return totalChars < 350 || linkDensity > 0.35;
  };

  const isSkipped = (element, rootRect = null) =>
    Boolean(element.matches?.(SKIPPED)) ||
    isSmallInteractiveForm(element) ||
    (element.localName === 'header' && !element.querySelector?.('h1')) ||
    isHidden(element) ||
    isFixedOrSticky(element) ||
    isBoilerplateByName(element) ||
    isLinkHeavyBlock(element) ||
    isNarrowEdgeColumn(element, rootRect);

  const isNoiseLine = (line) => {
    if (!/[\p{L}\p{N}]/u.test(line)) return true; // drops lines such as "_____"
    if (!articleOnly) return false;
    if (line.length < 180 && PHOTO_CAPTION_RE.test(line)) return true;
    if (line.length < 60 && SHORT_ATTRIBUTION_RE.test(line) && !/[.!?]$/.test(line)) return true;
    if (line.length < 95 && EXPLICIT_UI_PHRASE_RE.test(line)) return true;
    // Single/few-word button labels only — never delete real sentences like "Trimite cererea la primărie."
    if (line.length <= 36 && !/[.!?]$/.test(line) && SHORT_UI_LABEL_RE.test(line)) return true;
    return false;
  };

  /**
   * Scores candidate containers to find the true main article body (Readability-style + geometry).
   * Fast-exits on tiny nodes before calling getComputedStyle/getBoundingClientRect to avoid reflow stalls.
   */
  const evaluateCandidate = (element) => {
    if (!element) return null;
    // Cheap text-length pre-check avoids expensive layout queries on hundreds of small <div>s.
    const rawLen = (element.textContent || '').length;
    if (rawLen < MIN_MAIN_LENGTH) return null;
    if (element.matches?.(SKIPPED) || isSmallInteractiveForm(element) || isBoilerplateByName(element)) return null;
    if (isHidden(element) || isFixedOrSticky(element)) return null;

    const meta = elementMeta(element);
    const { raw, totalChars, linkDensity } = getTextMetrics(element);
    if (totalChars < MIN_MAIN_LENGTH) return null;

    // Count prose inside paragraphs and list items while skipping nested boilerplate blocks.
    let proseChars = 0;
    let punctuation = 0;
    const blocks = element.querySelectorAll?.('p, li, blockquote, td') || [];
    for (const block of blocks) {
      if (block.closest?.(SKIPPED)) continue;
      const text = (block.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length < 25) continue;
      proseChars += text.length;
      punctuation += (text.match(/[,.;:!?]/g) || []).length;
    }
    const effectiveProse = proseChars > 0 ? proseChars : Math.floor(totalChars * 0.6);

    let score = Math.min(effectiveProse, 8000) / 15 + Math.min(punctuation, 120) * 3;
    if (element.localName === 'article') score += 45;
    if (element.localName === 'main' || element.getAttribute?.('role') === 'main') score += 30;
    if (POSITIVE_PATTERN.test(meta)) score += 40;
    if (NOISE_PATTERN.test(meta)) score -= 90;
    if (element.querySelector?.('h1')) score += 20;

    // Reward wide, central columns and penalize narrow edge strips on desktop viewports.
    const vw = typeof innerWidth === 'number' && innerWidth > 0 ? innerWidth : 0;
    const rect = safeRect(element);
    if (vw >= 700 && rect.width > 0) {
      const widthRatio = rect.width / vw;
      if (widthRatio >= 0.35 && widthRatio <= 0.92) score += 20;
      else if (widthRatio < 0.28) score -= 45;
    }

    score *= Math.max(0.05, 1 - linkDensity * 1.15);

    if (element === document.body) score *= 0.55;
    else if (element.querySelector?.('nav, aside, footer')) score *= 0.85;

    if (!Number.isFinite(score) || raw.length === 0) return null;
    return { element, score, effectiveProse, linkDensity, width: rect.width };
  };

  /**
   * If a multi-column wrapper (e.g. Bootstrap .row containing .col-md-8 article + .col-md-4 sidebar)
   * outscored its own main column, narrow down to the tighter inner child that holds most of the prose.
   */
  const tightenContainer = (winner, evaluated) => {
    let current = winner;
    for (let depth = 0; depth < 4; depth += 1) {
      let tighter = null;
      for (const item of evaluated) {
        if (item.element === current.element) continue;
        // Check if item.element is a descendant of current.element.
        let parent = item.element.parentElement;
        let isDescendant = false;
        while (parent) {
          if (parent === current.element) {
            isDescendant = true;
            break;
          }
          parent = parent.parentElement;
        }
        if (!isDescendant) continue;
        const keepsMostProse = item.effectiveProse >= current.effectiveProse * 0.65;
        const noticeablyNarrower = current.width > 0 && item.width > 0 && item.width <= current.width * 0.82;
        const cleanerLinks = item.linkDensity <= current.linkDensity + 0.05;
        if (keepsMostProse && noticeablyNarrower && cleanerLinks) {
          if (!tighter || item.score > tighter.score) tighter = item;
        }
      }
      if (!tighter) break;
      current = tighter;
    }
    return current;
  };

  const findMain = () => {
    if (!document.body) return null;
    if (!articleOnly) {
      const articles = document.querySelectorAll('article');
      const main = document.querySelector('main, [role=main]') ?? (articles.length === 1 ? articles[0] : null);
      return main && (main.innerText || main.textContent || '').trim().length >= 200 ? main : document.body;
    }

    const candidates = [
      document.body,
      ...(document.querySelectorAll('article, main, [role=main], section, div') || []),
    ];
    const evaluated = [];
    let best = null;
    for (const candidate of candidates) {
      const result = evaluateCandidate(candidate);
      if (!result) continue;
      evaluated.push(result);
      if (!best || result.score > best.score) best = result;
    }
    if (!best || best.score <= 15) return document.body;
    return tightenContainer(best, evaluated).element;
  };

  /**
   * News sites often place <h1> in a <header> sibling above the article body container.
   * If our chosen article container lacks the headline, recover the page's primary visible <h1>.
   */
  const findMissingHeadline = (root) => {
    if (!articleOnly || !root || root === document.body) return '';
    if (root.querySelector?.('h1')) return '';
    const headings = [...(document.querySelectorAll('h1') || [])];
    for (const h1 of headings) {
      if (h1.closest?.('nav, footer, aside, [role=navigation], [role=complementary]')) continue;
      if (isHidden(h1) || isFixedOrSticky(h1)) continue;
      const text = (h1.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length >= 6 && !isNoiseLine(text)) return text;
    }
    return '';
  };

  /** Browsers draw <ol> numbers visually without putting them in text nodes, but laws refer to them. */
  const listNumber = (item, style) => {
    const list = item.parentElement;
    if (list?.localName !== 'ol' || style.listStyleType === 'none') return '';
    const items = [...(list.childNodes || [])].filter((child) => child.nodeType === 1 && child.localName === 'li');
    const idx = items.indexOf(item);
    if (idx < 0) return '';
    const start = Number(list.start) || 1;
    const value = Number(item.value) || start + idx;
    return `${value}. `;
  };

  // Kept between calls, so a picture keeps its id while the page is being read.
  globalThis.foundPictures ??= [];
  const found = globalThis.foundPictures;
  const items = [];

  const pushTextItem = (tag, rawText) => {
    const cleaned = rawText
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => !isNoiseLine(line))
      .join(' ');
    if (!cleaned) return;
    items.push({ id: items.length, type: 'text', tag, text: cleaned });
  };

  const addPicture = (element) => {
    const { width, height } = safeRect(element);
    if (width < MIN_PICTURE_WIDTH || height < MIN_PICTURE_HEIGHT) return;
    if (safeStyle(element).visibility !== 'visible') return;
    if (articleOnly && PICTURE_NOISE_PATTERN.test(elementMeta(element))) return;
    if (!found.includes(element)) found.push(element);
    const imageId = found.indexOf(element);
    const label = (element.getAttribute?.('alt') || element.getAttribute?.('aria-label') || '').slice(0, 200);
    const vh = typeof innerHeight === 'number' && innerHeight > 0 ? innerHeight : 900;
    const fits = height <= vh * 0.9;
    const sliceHeight = fits ? height : vh * 0.7;
    const step = sliceHeight * 0.9; // overlap keeps lines of text that a slice boundary would cut
    for (let top = 0, count = 0; count < MAX_SLICES; top += step, count += 1) {
      const hasMore = top + sliceHeight < height && count + 1 < MAX_SLICES;
      items.push({
        id: items.length,
        type: 'image',
        imageId,
        top,
        height: sliceHeight,
        label,
        hasMore,
      });
      if (!hasMore) break;
    }
  };

  const BLOCK_TAGS = new Set([
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote', 'pre', 'dt', 'dd', 'tr',
  ]);

  let pendingText = '';
  let pendingTag = 'p';

  const flushPending = () => {
    if (!pendingText.trim()) {
      pendingText = '';
      return;
    }
    pushTextItem(pendingTag, pendingText);
    pendingText = '';
    pendingTag = 'p';
  };

  const walk = (node, rootRect, inheritedTag) => {
    if (node.nodeType === 3) {
      const parent = node.parentElement;
      const isVisible = !parent || safeStyle(parent).visibility === 'visible';
      if (isVisible) {
        if (!pendingText.trim()) pendingTag = inheritedTag;
        pendingText += (node.data || '').replace(/\s+/g, ' ');
      }
      return;
    }
    if (node.nodeType !== 1) return;
    if (node !== root && isSkipped(node, rootRect)) return;
    if (node.matches?.(PICTURES)) {
      flushPending();
      addPicture(node);
      return;
    }
    if (node.localName === 'br') {
      flushPending();
      return;
    }
    const style = safeStyle(node);
    const display = style.display || 'block';
    const isBlock = !display.startsWith('inline') || BLOCK_TAGS.has(node.localName);
    const nextTag = BLOCK_TAGS.has(node.localName) ? node.localName : inheritedTag;
    if (isBlock) flushPending();
    if (node.localName === 'li') {
      const prefix = listNumber(node, style);
      if (prefix) {
        pendingTag = 'li';
        pendingText += prefix;
      }
    }
    for (const child of node.childNodes || []) walk(child, rootRect, nextTag);
    if (isBlock) flushPending();
  };

  const tidy = (text) =>
    text
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => /[\p{L}\p{N}]/u.test(line))
      .join('\n\n');

  const root = findMain();
  if (root) {
    const headline = findMissingHeadline(root);
    if (headline) pushTextItem('h1', headline);
    walk(root, safeRect(root), 'p');
    flushPending();
  }

  // Merge consecutive text items into PagePlayer-compatible blocks so /api/prepare stays batched.
  const blocks = [];
  for (const item of items) {
    if (item.type === 'image') {
      blocks.push({
        type: 'image',
        id: item.imageId,
        top: item.top,
        height: item.height,
        label: item.label,
        hasMore: item.hasMore,
      });
    } else if (blocks.at(-1)?.type === 'text') {
      blocks.at(-1).text += `\n\n${item.text}`;
    } else {
      blocks.push({ type: 'text', text: item.text });
    }
  }

  const selectionText = typeof getSelection === 'function' ? getSelection().toString() : '';
  return {
    url: location.href,
    title: (document.title || '').slice(0, 200),
    selection: tidy(selectionText),
    text: blocks.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n\n'),
    items,
    blocks,
  };
};
