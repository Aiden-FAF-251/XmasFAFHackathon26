// Lightweight in-page shortcut listener:
// - Alt+Q opens Quick-Ask (via chrome.commands / service worker)
// - Alt+W toggles Quick-Read directly in-page (no activeTab/executeScript needed, no Edge/AMD conflict)
window.addEventListener(
  'keydown',
  (event) => {
    if (event.repeat || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.code === 'KeyQ') {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ quickAsk: 'quick-ask-open' }).catch(() => {});
    } else if (event.code === 'KeyW') {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ quickRead: 'quick-read-open' }).catch(() => {});
    }
  },
  true,
);
