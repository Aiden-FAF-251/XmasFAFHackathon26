/** Removes the marks that models put around words and lines, because our voice says "asterisk" aloud. */
export const withoutMarkdown = (text) =>
  text
    .replace(/\*\*|`/g, '')
    .replace(/^[ \t]*(?:#{1,6}|[*-])[ \t]+/gm, '');
