import { GlobalWorkerOptions, getDocument } from './vendor/pdfjs/pdf.min.mjs';

const vendorUrl = (file) => new URL(`./vendor/pdfjs/${file}`, import.meta.url).href;
GlobalWorkerOptions.workerSrc = vendorUrl('pdf.worker.min.mjs');

const PARAGRAPH_GAP = 1.7; // line heights from one line to the next; normal text has about 1.2
const HEADING_SIZE = 1.15; // a line this much larger or smaller than the last is a new paragraph
const MAX_CHAPTER_DEPTH = 3;
const PAGE_NUMBER = /^[-–—\s]*\d{1,4}[-–—\s]*$/u;
// Starts with a capital, because "articolul 5" in the middle of a sentence is only a mention.
const NUMBER = '\\s+(?:[IVXLCDM]+|\\d+)(?![\\p{L}\\d])';
const CHAPTER = new RegExp(`^(?:Titlul|TITLUL|Capitolul|CAPITOLUL|Secțiunea|SECȚIUNEA|Secţiunea|SECŢIUNEA)${NUMBER}`, 'u');
const ARTICLE = new RegExp(`^(?:Articolul|ARTICOLUL|Art\\.)${NUMBER}`, 'u');

/** PDF files hold loose pieces of text, so this puts them together into lines. */
const toLines = (items) => {
  const lines = [];
  let line = null;
  for (const { str, hasEOL, transform, height } of items) {
    if (str) {
      line ??= { text: '', y: transform[5], height: 0 };
      line.text += str;
      line.height = Math.max(line.height, height);
    }
    if (hasEOL && line) {
      lines.push(line);
      line = null;
    }
  }
  if (line) lines.push(line);
  return lines
    .map((each) => ({ ...each, text: each.text.replace(/\s+/gu, ' ').trim() }))
    .filter(({ text }) => text);
};

const startsParagraph = (line, previous) => {
  const gap = previous.y - line.y; // y grows upwards; a negative gap means a new column
  const size = line.height / previous.height;
  return (
    gap < 0 ||
    gap > previous.height * PARAGRAPH_GAP ||
    size > HEADING_SIZE ||
    size < 1 / HEADING_SIZE ||
    CHAPTER.test(line.text) ||
    ARTICLE.test(line.text)
  );
};

/**
 * Turns the text pieces of one PDF page into paragraphs separated by blank lines.
 * @param {Array<{str: string, hasEOL: boolean, transform: number[], height: number}>} items
 */
export const toPageText = (items) => {
  const lines = toLines(items);
  // The page number would otherwise be read in the middle of a sentence.
  if (lines.length > 1 && PAGE_NUMBER.test(lines.at(-1).text)) lines.pop();
  if (lines.length > 1 && PAGE_NUMBER.test(lines[0].text)) lines.shift();
  let text = '';
  lines.forEach((line, index) => {
    if (index === 0) text = line.text;
    else if (startsParagraph(line, lines[index - 1])) text += `\n\n${line.text}`;
    else if (/\p{L}-$/u.test(text)) text += line.text; // a word cut at the end of the line
    else text += ` ${line.text}`;
  });
  return text;
};

/**
 * Finds headings for files without a table of contents: chapters if there are any, else articles.
 * @param {string[]} pageTexts
 * @returns {Array<{title: string, pageNumber: number}>}
 */
export const findHeadings = (pageTexts) => {
  const find = (pattern) =>
    pageTexts.flatMap((text, index) =>
      text
        .split('\n\n')
        .filter((paragraph) => pattern.test(paragraph))
        .map((paragraph) => ({ title: paragraph.slice(0, 80), pageNumber: index + 1 })),
    );
  const chapters = find(CHAPTER);
  return chapters.length > 0 ? chapters : find(ARTICLE);
};

/** One open PDF file. Page numbers start at 1. */
export class PdfFile {
  #document;
  #texts = new Map(); // page number → its text, so no page is taken apart twice

  constructor(pdfDocument) {
    this.#document = pdfDocument;
  }

  get pageCount() {
    return this.#document.numPages;
  }

  /** @returns {Promise<string>} '' for a page that is only a picture */
  readText(pageNumber) {
    if (!this.#texts.has(pageNumber)) this.#texts.set(pageNumber, this.#extractText(pageNumber));
    return this.#texts.get(pageNumber);
  }

  async #extractText(pageNumber) {
    const page = await this.#document.getPage(pageNumber);
    const { items } = await page.getTextContent();
    return toPageText(items.filter((item) => 'str' in item));
  }

  async readAllTexts() {
    const texts = [];
    for (let number = 1; number <= this.pageCount; number += 1) texts.push(await this.readText(number));
    return texts;
  }

  /** @returns {Promise<HTMLCanvasElement>} a picture of the page that is `width` pixels wide */
  async draw(pageNumber, width) {
    const page = await this.#document.getPage(pageNumber);
    const scale = width / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale: scale * devicePixelRatio }); // sharp on dense screens
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas;
  }

  /** The file's own table of contents, or its headings. */
  async findChapters() {
    const outline = (await this.#document.getOutline()) ?? [];
    const chapters = await this.#readOutline(outline, 1);
    return chapters.length > 0 ? chapters : findHeadings(await this.readAllTexts());
  }

  async #readOutline(entries, depth) {
    const chapters = [];
    for (const { title, dest, items } of entries) {
      const pageNumber = await this.#findPage(dest);
      if (pageNumber) chapters.push({ title: title.replace(/\s+/gu, ' ').trim(), pageNumber });
      if (depth < MAX_CHAPTER_DEPTH) chapters.push(...(await this.#readOutline(items, depth + 1)));
    }
    return chapters;
  }

  /** @returns {Promise<number>} 0 if the entry leads nowhere, such as a link to a website */
  async #findPage(dest) {
    try {
      const target = typeof dest === 'string' ? await this.#document.getDestination(dest) : dest;
      if (!target) return 0;
      const isIndex = typeof target[0] === 'number';
      return (isIndex ? target[0] : await this.#document.getPageIndex(target[0])) + 1;
    } catch (error) {
      console.warn('Chapter without a page:', error);
      return 0;
    }
  }

  close() {
    return this.#document.loadingTask.destroy();
  }
}

/** @param {ArrayBuffer} data @returns {Promise<PdfFile>} */
export const openPdf = async (data) => {
  const task = getDocument({ data, standardFontDataUrl: vendorUrl('standard_fonts/') });
  return new PdfFile(await task.promise);
};
