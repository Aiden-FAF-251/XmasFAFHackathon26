// Sleek floating Spotlight-style Quick-Read bar toggled on demand via Alt+W.
// Loaded as a dormant content script (zero DOM until Alt+W is pressed) so it never needs activeTab.
(() => {
  const HOST_ID = 'cititor-ro-quick-read-host';

  const extractPageForRead = () => {
    const selection = (window.getSelection()?.toString() || '').replace(/\s+/g, ' ').trim();
    const bodyClone = document.body?.cloneNode(true);
    if (bodyClone) {
      for (const el of bodyClone.querySelectorAll('nav, footer, aside, script, style, noscript, template, [role="navigation"], [aria-hidden="true"], #cititor-ro-quick-read-host, #cititor-ro-quick-ask-host')) {
        el.remove();
      }
    }
    const cleanBody = (bodyClone?.innerText || document.body?.innerText || '').trim();
    const mainEl = document.querySelector('main, [role="main"]');
    const mainRaw = (mainEl?.innerText || '').trim();
    const raw = mainRaw.length >= 400 && mainRaw.length >= cleanBody.length * 0.5 ? mainRaw : cleanBody;
    const text = raw
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => /[\p{L}\p{N}]/u.test(line))
      .join('\n\n')
      .slice(0, 500_000);
    return {
      url: location.href,
      title: (document.title || '').slice(0, 200),
      selection,
      text: selection || text,
    };
  };

  const toggleQuickRead = () => {
    const existing = document.getElementById(HOST_ID);
    if (existing) {
      existing.dispatchEvent(new CustomEvent('cititor-ro-close'));
      return;
    }
    if (!document.body) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial;position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:2147483647;width:min(640px,calc(100vw - 32px));pointer-events:auto;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    :host { color-scheme: dark; }
    .shell {
      padding: 4px; border-radius: 22px;
      background: #0d0f13; border: 1px solid rgba(255, 255, 255, 0.08);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    .panel {
      background: #14171c; color: #f3f4f6;
      border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 18px;
      overflow: hidden;
    }
    .text-row {
      padding: 14px 18px 8px;
      display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
    }
    .sentence {
      flex: 1; min-width: 0; font-size: 15px; line-height: 1.48; color: #f3f4f6;
      max-height: 92px; overflow-y: auto;
    }
    .sentence.muted { color: #8b93a1; }
    .counter {
      font-size: 12px; font-weight: 600; color: #94a3b8;
      white-space: nowrap; padding-top: 2px;
    }
    .toolbar {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; padding: 6px 12px 10px 14px;
    }
    .controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .icon-btn {
      width: 34px; height: 34px; border-radius: 999px; border: none;
      background: transparent; color: #cbd5e1; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      transition: background 0.15s, color 0.15s;
    }
    .icon-btn:hover { background: rgba(255, 255, 255, 0.09); color: #ffffff; }
    .icon-btn:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    .icon-btn:disabled { opacity: 0.35; cursor: default; }
    .play-btn {
      width: 36px; height: 36px; border-radius: 999px; border: none;
      background: #10b981; color: #051410; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      transition: transform 0.12s, background 0.15s;
    }
    .play-btn:hover { background: #34d399; transform: scale(1.04); }
    .play-btn:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    .pill {
      height: 30px; padding: 0 10px; border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.12); background: #1c2129;
      color: #cbd5e1; font-size: 12px; font-weight: 600; cursor: pointer;
      transition: background 0.15s, border-color 0.15s, color 0.15s;
    }
    .pill:hover { background: #262d38; color: #ffffff; }
    .pill[aria-pressed="true"] {
      background: rgba(245, 158, 11, 0.18); border-color: #f59e0b; color: #fbbf24;
    }
    .status {
      font-size: 12px; color: #38bdf8; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis; max-width: 170px;
    }
    .right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .stop-circle {
      width: 34px; height: 34px; border-radius: 999px; border: none;
      background: #22262e; color: #ef4444; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      transition: background 0.15s;
    }
    .stop-circle:hover { background: #2d323d; }
    .stop-circle:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    .stop-sq {
      width: 11px; height: 11px; border-radius: 2.5px; background: #ef4444; display: block;
    }
  `;

  const shell = document.createElement('div');
  shell.className = 'shell';
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'Cititor RO — Citire rapidă');

  const textRow = document.createElement('div');
  textRow.className = 'text-row';
  const sentenceEl = document.createElement('div');
  sentenceEl.className = 'sentence muted';
  sentenceEl.textContent = 'Pregătesc citirea paginii…';
  const counterEl = document.createElement('span');
  counterEl.className = 'counter';
  counterEl.textContent = '0 / 0';
  textRow.append(sentenceEl, counterEl);

  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';

  const controls = document.createElement('div');
  controls.className = 'controls';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'icon-btn';
  prevBtn.setAttribute('aria-label', 'Propoziția precedentă (←)');
  prevBtn.title = 'Anterior (←)';
  prevBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<rect x="5" y="5" width="2.5" height="14" rx="1"></rect><polygon points="19,5 9,12 19,19"></polygon></svg>';

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'play-btn';
  playBtn.setAttribute('aria-label', 'Citește / Pauză (Space)');
  playBtn.title = 'Citește / Pauză (Space)';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'icon-btn';
  nextBtn.setAttribute('aria-label', 'Propoziția următoare (→)');
  nextBtn.title = 'Următor (→)';
  nextBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<polygon points="5,5 15,12 5,19"></polygon><rect x="16.5" y="5" width="2.5" height="14" rx="1"></rect></svg>';

  const SPEEDS = [0.75, 1, 1.25, 1.5];
  let speedIdx = 1;
  const speedBtn = document.createElement('button');
  speedBtn.type = 'button';
  speedBtn.className = 'pill';
  speedBtn.textContent = '1x';
  speedBtn.title = 'Schimbă viteza';

  controls.append(prevBtn, playBtn, nextBtn, speedBtn);

  const right = document.createElement('div');
  right.className = 'right';
  const statusEl = document.createElement('span');
  statusEl.className = 'status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-atomic', 'true');

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'stop-circle';
  stopBtn.setAttribute('aria-label', 'Oprește și închide (Esc)');
  stopBtn.title = 'Oprește și închide (Esc)';
  const stopSq = document.createElement('span');
  stopSq.className = 'stop-sq';
  stopSq.setAttribute('aria-hidden', 'true');
  stopBtn.append(stopSq);

  right.append(statusEl, stopBtn);
  toolbar.append(controls, right);
  panel.append(textRow, toolbar);
  shell.append(panel);
  shadow.append(style, shell);
  document.body.append(host);

  const PLAY_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="7,4 20,12 7,20"></polygon></svg>';
  const PAUSE_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4.5" height="16" rx="1"></rect><rect x="13.5" y="4" width="4.5" height="16" rx="1"></rect></svg>';

  let isActive = false;

  const renderPlayIcon = (playing) => {
    isActive = playing;
    playBtn.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
    playBtn.setAttribute('aria-label', playing ? 'Pauză (Space)' : 'Citește (Space)');
  };
  renderPlayIcon(false);

  const applyState = (state) => {
    if (!state) return;
    const active = ['preparing', 'loading', 'playing'].includes(state.status);
    renderPlayIcon(active);
    const hasText = state.total > 0;
    prevBtn.disabled = !hasText;
    nextBtn.disabled = !hasText;
    counterEl.textContent = hasText ? `${state.index + 1} / ${state.total}` : '0 / 0';
    if (state.chunk) {
      sentenceEl.classList.remove('muted');
      sentenceEl.textContent = state.chunk.normalized || state.chunk.original;
    }
    if (state.status === 'preparing') statusEl.textContent = 'Pregătesc…';
    else if (state.status === 'loading') statusEl.textContent = 'Încarc vocea…';
    else if (state.status === 'ended') statusEl.textContent = 'Sfârșit';
    else if (state.status === 'error') statusEl.textContent = 'Server local oprit';
    else statusEl.textContent = '';
  };

  let loadedUrl = location.href;

  const sendAction = (payload) => {
    if (!chrome.runtime?.id) {
      statusEl.textContent = 'Reîncărcat — apasă Alt+W';
      return Promise.resolve();
    }
    return chrome.runtime.sendMessage(payload).then((res) => {
      if (res?.state) applyState(res.state);
      else if (res?.error) {
        sentenceEl.textContent = res.error;
        statusEl.textContent = '';
      }
    }).catch(() => {
      statusEl.textContent = 'Conexiune pierdută — apasă Alt+W';
    });
  };

  const togglePlayPause = () => {
    if (isActive) {
      sendAction({ quickRead: 'quick-read-pause' });
      return;
    }
    const pageData = extractPageForRead();
    if (location.href !== loadedUrl) {
      loadedUrl = location.href;
      sentenceEl.classList.add('muted');
      sentenceEl.textContent = 'Pregătesc citirea paginii…';
      sendAction({ quickRead: 'quick-read-start', page: pageData });
      return;
    }
    sendAction({ quickRead: 'quick-read-play', page: pageData });
  };

  const onMessage = (message) => {
    if (message?.quickReadState) applyState(message.quickReadState);
  };
  chrome.runtime.onMessage.addListener(onMessage);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      sendAction({ quickRead: 'quick-read-sync' });
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const cleanup = () => {
    if (chrome.runtime?.id) {
      chrome.runtime.sendMessage({ quickRead: 'quick-read-stop' }).catch(() => {});
      chrome.runtime.onMessage.removeListener(onMessage);
    }
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('keydown', onKeyDown, true);
    host.remove();
  };

  const onKeyDown = (event) => {
    const tag = (event.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || event.target?.isContentEditable) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cleanup();
    } else if (event.code === 'Space' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      togglePlayPause();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      sendAction({ quickRead: 'quick-read-prev' });
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      sendAction({ quickRead: 'quick-read-next' });
    }
  };

  playBtn.addEventListener('click', togglePlayPause);
  prevBtn.addEventListener('click', () => sendAction({ quickRead: 'quick-read-prev' }));
  nextBtn.addEventListener('click', () => sendAction({ quickRead: 'quick-read-next' }));
  speedBtn.addEventListener('click', () => {
    speedIdx = (speedIdx + 1) % SPEEDS.length;
    const speed = SPEEDS[speedIdx];
    speedBtn.textContent = `${speed}x`;
    sendAction({ quickRead: 'quick-read-speed', speed });
  });
  stopBtn.addEventListener('click', cleanup);
  host.addEventListener('cititor-ro-close', cleanup);
  window.addEventListener('keydown', onKeyDown, true);

  // Immediately start reading the current page (or selected text) without needing activeTab.
  const pageData = extractPageForRead();
  sendAction({ quickRead: 'quick-read-start', page: pageData });
  };

  // Open/toggle immediately when injected on demand via Alt+W (chrome.commands / executeScript).
  toggleQuickRead();
})();
