/**
 * Returns the text of the whole page, without menus and footers, and the text the user selected.
 * This function runs inside the page, so it cannot use anything defined outside it.
 *
 * @returns {{url: string, selection: string, text: string}} paragraphs are separated by blank lines
 */
export const readPageText = () => {
  const SKIPPED =
    'nav, footer, aside, button, select, textarea, script, style, noscript, template, svg, ' +
    '[role=navigation], [role=dialog], [aria-hidden=true]';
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

  const isSkipped = (element) =>
    element.matches(SKIPPED) ||
    (element.matches('header') && !element.querySelector('h1')) ||
    getComputedStyle(element).display === 'none' || // innerText would still return its text
    isMenu(element);

  const collect = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.data.replace(/\s+/g, ' ');
    if (node.nodeType !== Node.ELEMENT_NODE || isSkipped(node)) return '';
    if (node.localName === 'br') return '\n';
    const mayHoldSkipped = node.querySelector(`${SKIPPED}, header, ul, ol`);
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
    return main && main.innerText.trim().length >= MIN_MAIN_LENGTH ? main : document.body;
  };

  return {
    url: location.href,
    selection: tidy(getSelection().toString()),
    text: document.body ? tidy(collect(findMain())) : '',
  };
};
