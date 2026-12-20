// Spotlight-style floating Quick-Ask bar injected on demand via Alt+Shift+Q.
// Runs in an isolated closed Shadow DOM so host page CSS/JS cannot interfere or snoop.
(() => {
  const HOST_ID = 'cititor-ro-quick-ask-host';
  const existing = document.getElementById(HOST_ID);
  if (existing) {
    existing.dispatchEvent(new CustomEvent('cititor-ro-close'));
    return;
  }
  if (!document.body) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    :host { color-scheme: light dark; }
    .backdrop {
      position: fixed; inset: 0; pointer-events: auto;
      background: rgba(8, 12, 20, 0.32); backdrop-filter: blur(2px);
      display: flex; align-items: flex-start; justify-content: center;
      padding: 64px 16px 16px; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    .panel {
      width: min(640px, 100%); background: #101923; color: #f1f5f9;
      border: 1px solid #2b3c4f; border-radius: 14px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45); overflow: hidden;
    }
    @media (prefers-color-scheme: light) {
      .panel { background: #ffffff; color: #0f172a; border-color: #cbd5e1; }
      .input { color: #0f172a; }
      .answer { background: #f8fafc; border-top-color: #e2e8f0; color: #0f172a; }
      .icon-btn { color: #334155; }
      .icon-btn:hover { background: #f1f5f9; }
      .hint { color: #64748b; border-top-color: #e2e8f0; }
    }
    .bar {
      display: flex; align-items: center; gap: 8px; padding: 10px 12px;
    }
    .icon-btn {
      width: 38px; height: 38px; border-radius: 10px; border: 1px solid transparent;
      background: transparent; color: #cbd5e1; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .icon-btn:hover { background: #1c2a3a; color: #ffffff; }
    .icon-btn:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    .icon-btn.recording {
      background: #dc2626; color: #ffffff; border-color: #f87171;
      animation: pulse 1.1s infinite;
    }
    .icon-btn.send { background: #0f766e; color: #ffffff; }
    .icon-btn.send:hover { background: #115e59; }
    .icon-btn:disabled { opacity: 0.45; cursor: default; }
    @keyframes pulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.55); }
      50% { box-shadow: 0 0 0 8px rgba(220, 38, 38, 0); }
    }
    .input {
      flex: 1; min-width: 0; border: none; outline: none; background: transparent;
      color: #f8fafc; font-size: 15px; line-height: 1.4; padding: 6px 4px;
    }
    .input::placeholder { color: #7c8ea3; }
    .hint {
      display: flex; justify-content: space-between; align-items: center; gap: 8px;
      padding: 6px 14px; font-size: 12px; color: #94a3b8;
      border-top: 1px solid #1e2d3d;
    }
    .status { font-weight: 500; color: #38bdf8; }
    .answer {
      padding: 12px 14px; font-size: 14px; line-height: 1.55; max-height: 45vh;
      overflow-y: auto; border-top: 1px solid #1e2d3d; background: #0c131b;
      white-space: pre-wrap;
    }
    .answer[hidden] { display: none; }
    .meta { margin-top: 8px; font-size: 11.5px; color: #94a3b8; display: flex; justify-content: space-between; align-items: center; }
    .stop-btn {
      background: transparent; border: 1px solid #334155; color: inherit;
      border-radius: 6px; padding: 2px 8px; font-size: 11.5px; cursor: pointer;
    }
    .stop-btn:hover { border-color: #38bdf8; }
  `;

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Cititor RO — Întreabă rapid despre pagină');

  const bar = document.createElement('div');
  bar.className = 'bar';

  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.className = 'icon-btn';
  micBtn.setAttribute('aria-label', 'Întreabă cu vocea (Space)');
  micBtn.title = 'Întreabă cu vocea (Space)';
  micBtn.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="9" y="2" width="6" height="12" rx="3"></rect>' +
    '<path d="M5 10a7 7 0 0 0 14 0"></path>' +
    '<line x1="12" y1="17" x2="12" y2="21"></line>' +
    '<line x1="8" y1="21" x2="16" y2="21"></line>' +
    '</svg>';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input';
  input.placeholder = 'Întreabă despre pagină… (Space = voce, Enter = trimite)';
  input.setAttribute('aria-label', 'Întrebare despre pagină');

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'icon-btn send';
  sendBtn.setAttribute('aria-label', 'Trimite întrebarea');
  sendBtn.title = 'Trimite (Enter)';
  sendBtn.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.setAttribute('aria-label', 'Închide (Esc)');
  closeBtn.title = 'Închide (Esc)';
  closeBtn.textContent = '×';
  closeBtn.style.fontSize = '22px';

  bar.append(micBtn, input, sendBtn, closeBtn);

  const hintBar = document.createElement('div');
  hintBar.className = 'hint';
  const statusEl = document.createElement('span');
  statusEl.className = 'status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-atomic', 'true');
  const keysEl = document.createElement('span');
  keysEl.textContent = 'Space: voce · Enter: trimite · Esc: închide';
  hintBar.append(statusEl, keysEl);

  const answerBox = document.createElement('div');
  answerBox.className = 'answer';
  answerBox.hidden = true;
  const answerText = document.createElement('div');
  const metaRow = document.createElement('div');
  metaRow.className = 'meta';
  const metaText = document.createElement('span');
  const stopAudioBtn = document.createElement('button');
  stopAudioBtn.type = 'button';
  stopAudioBtn.className = 'stop-btn';
  stopAudioBtn.textContent = 'Oprește vocea';
  metaRow.append(metaText, stopAudioBtn);
  answerBox.append(answerText, metaRow);

  panel.append(bar, hintBar, answerBox);
  backdrop.append(panel);
  shadow.append(style, backdrop);
  document.body.append(host);

  let isRecording = false;
  let isBusy = false;

  const setRecording = (active) => {
    isRecording = active;
    micBtn.classList.toggle('recording', active);
    micBtn.setAttribute('aria-pressed', String(active));
    statusEl.textContent = active ? 'Ascult… apasă Space din nou când termini.' : '';
  };

  const setBusy = (busy, msg = '') => {
    isBusy = busy;
    sendBtn.disabled = busy;
    input.disabled = busy;
    if (msg) statusEl.textContent = msg;
  };

  const showResult = (res) => {
    if (!res || !res.ok) {
      statusEl.textContent = res?.error || 'Nu am putut obține răspunsul. Verifică serverul local.';
      return;
    }
    if (res.question) input.value = res.question;
    answerText.textContent = res.answer || '';
    const sec = res.latency_ms ? `${(res.latency_ms / 1000).toFixed(1)} s` : '';
    metaText.textContent = [res.model, sec].filter(Boolean).join(' · ');
    answerBox.hidden = false;
    statusEl.textContent = '';
  };

  const submitQuestion = async () => {
    const question = input.value.trim();
    if (!question || isBusy || isRecording) return;
    setBusy(true, 'Caut răspunsul…');
    answerBox.hidden = true;
    try {
      const res = await chrome.runtime.sendMessage({ quickAsk: 'quick-ask-submit', question });
      showResult(res);
    } catch {
      statusEl.textContent = 'Eroare de comunicare cu Cititor RO.';
    } finally {
      setBusy(false);
      input.focus();
    }
  };

  const toggleVoice = async () => {
    if (isBusy) return;
    if (!isRecording) {
      statusEl.textContent = 'Pornesc microfonul…';
      try {
        const res = await chrome.runtime.sendMessage({ quickAsk: 'quick-ask-voice-start' });
        if (res?.needsPermission) {
          statusEl.textContent = 'Permite microfonul în fila deschisă, apoi apasă din nou.';
          return;
        }
        if (!res?.ok) {
          statusEl.textContent = res?.error || 'Microfonul nu este disponibil.';
          return;
        }
        setRecording(true);
      } catch {
        statusEl.textContent = 'Nu am putut porni microfonul.';
      }
    } else {
      setRecording(false);
      setBusy(true, 'Transcriu și caut răspunsul…');
      answerBox.hidden = true;
      try {
        const res = await chrome.runtime.sendMessage({ quickAsk: 'quick-ask-voice-stop' });
        showResult(res);
      } catch {
        statusEl.textContent = 'Nu am putut transcrie întrebarea.';
      } finally {
        setBusy(false);
        input.focus();
      }
    }
  };

  const cleanup = () => {
    if (isRecording) {
      chrome.runtime.sendMessage({ quickAsk: 'quick-ask-voice-cancel' }).catch(() => {});
    }
    window.removeEventListener('keydown', onKeyDown, true);
    host.remove();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cleanup();
      return;
    }
    if (event.code === 'Space' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const isEmptyInput = input.value.trim() === '';
      if (isRecording || isEmptyInput || shadow.activeElement === micBtn) {
        event.preventDefault();
        event.stopPropagation();
        toggleVoice();
      }
    }
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitQuestion();
    }
  });

  micBtn.addEventListener('click', toggleVoice);
  sendBtn.addEventListener('click', submitQuestion);
  closeBtn.addEventListener('click', cleanup);
  stopAudioBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ quickAsk: 'quick-ask-stop-audio' }).catch(() => {});
  });
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) cleanup();
  });
  host.addEventListener('cititor-ro-close', cleanup);
  window.addEventListener('keydown', onKeyDown, true);

  input.focus();
})();
