// Lightweight in-page shortcut listener so Alt+Q opens the Quick-Ask Spotlight bar
// immediately after reload without needing manual browser shortcut binding.
window.addEventListener(
  'keydown',
  (event) => {
    if (event.repeat) return;
    const isAltQ = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyQ';
    if (!isAltQ) return;
    event.preventDefault();
    event.stopPropagation();
    chrome.runtime.sendMessage({ quickAsk: 'quick-ask-open' }).catch(() => {});
  },
  true,
);
