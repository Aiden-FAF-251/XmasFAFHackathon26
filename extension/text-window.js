import { Target, handleRequests } from './protocol.js';

// The text is shown here and not on the web page, because a page could read what is added to it.
handleRequests(Target.TEXT_WINDOW, {
  showText: ({ text, language }) => {
    const paragraph = document.getElementById('text');
    paragraph.lang = language;
    paragraph.textContent = text;
  },
});

document.addEventListener('keydown', ({ key }) => {
  if (key === 'Escape') window.close();
});
