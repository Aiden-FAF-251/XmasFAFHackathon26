/**
 * The address that tells pages apart. Web apps change it without loading a new document. Plain
 * fragments are left out: many pages update them while scrolling.
 */
export const withoutFragment = (url) => url.replace(/#(?![/!]).*$/u, '');
