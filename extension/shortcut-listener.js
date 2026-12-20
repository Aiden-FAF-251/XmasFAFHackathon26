// Lightweight in-page shortcut listener so Alt+Q (Quick-Ask) and Alt+R (Quick-Read)
// open the floating Spotlight bars immediately after reload without manual shortcut setup.
window.addEventListener(
  'keydown',
  (event) => {
    if (event.repeat || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.code === 'KeyQ') {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ quickAsk: 'quick-ask-open' }).catch(() => {});
    } else if (event.code === 'KeyR') {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ quickRead: 'quick-read-open' }).catch(() => {});
    }
  },
  true,
);
