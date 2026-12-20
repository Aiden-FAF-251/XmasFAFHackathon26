// Spotlight-style floating Quick-Ask bar injected on demand via Alt+Shift+Q.
// Sleek 2-row prompt box (input on top, model badge + mic + waveform-send + stop on bottom)
// inside an isolated closed Shadow DOM so host page CSS/JS cannot interfere or snoop.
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
    :host { color-scheme: dark light; }
    .backdrop {
      position: fixed; inset: 0; pointer-events: auto;
      background: rgba(5, 7, 11, 0.36); backdrop-filter: blur(3px);
      display: flex; align-items: flex-start; justify-content: center;
      padding: 68px 16px 16px;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    .shell {
      width: min(640px, 100%); padding: 4px; border-radius: 22px;
      background: #0d0f13; border: 1px solid rgba(255, 255, 255, 0.08);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
    }
    .panel {
      background: #14171c; color: #f3f4f6;
      border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 18px;
      overflow: hidden;
    }
    .input-row { padding: 14px 18px 6px; }
    .input {
      width: 100%; box-sizing: border-box; border: none; outline: none;
      background: transparent; color: #f3f4f6; font-size: 16px; line-height: 1.45;
      font-family: inherit;
    }
    .input::placeholder { color: #8b93a1; }
    .toolbar {
      display: flex; align-items: center; justify-content: space-between;
      gap: 10px; padding: 8px 12px 10px 16px;
    }
    .left-meta {
      display: flex; align-items: center; gap: 8px; min-width: 0;
      font-size: 13px; color: #9ca3af;
    }
    .brand {
      display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #d1d5db;
    }
    .spark { color: #38bdf8; font-size: 15px; line-height: 1; }
    .status {
      color: #38bdf8; font-size: 12.5px; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis;
    }
    .actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .icon-btn {
      width: 34px; height: 34px; border-radius: 999px; border: none;
      background: transparent; color: #9ca3af; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      transition: background 0.15s, color 0.15s, transform 0.1s;
    }
    .icon-btn:hover { background: rgba(255, 255, 255, 0.08); color: #ffffff; }
    .icon-btn:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    .icon-btn:disabled { opacity: 0.45; cursor: default; }
    .mic-btn.recording {
      background: rgba(239, 68, 68, 0.2); color: #f87171;
      animation: pulse 1.1s infinite;
    }
    .primary-btn {
      width: 36px; height: 36px; border-radius: 999px; border: none;
      background: #f8fafc; color: #0f172a; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      transition: transform 0.12s, background 0.15s;
    }
    .primary-btn:hover { background: #ffffff; transform: scale(1.04); }
    .primary-btn:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
    .primary-btn:disabled { opacity: 0.45; cursor: default; transform: none; }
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
    @keyframes pulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
      50% { box-shadow: 0 0 0 8px rgba(239, 68, 68, 0); }
    }
    .answer {
      padding: 12px 18px 14px; font-size: 14px; line-height: 1.55; max-height: 44vh;
      overflow-y: auto; border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: #101318; color: #e5e7eb; white-space: pre-wrap;
    }
    .answer[hidden] { display: none; }
    .meta {
      margin-top: 8px; font-size: 11.5px; color: #8b93a1;
      display: flex; justify-content: space-between; align-items: center;
    }
  `;

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';

  const shell = document.createElement('div');
  shell.className = 'shell';

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Cititor RO — Întreabă rapid despre pagină');

  const inputRow = document.createElement('div');
  inputRow.className = 'input-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'input';
  input.placeholder = 'Întreabă orice despre pagină… (Space = voce, Enter = trimite)';
  input.setAttribute('aria-label', 'Întrebare despre pagină');
  inputRow.append(input);

  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';

  const leftMeta = document.createElement('div');
  leftMeta.className = 'left-meta';
  const brand = document.createElement('span');
  brand.className = 'brand';
  const spark = document.createElement('span');
  spark.className = 'spark';
  spark.setAttribute('aria-hidden', 'true');
  spark.textContent = '✦';
  const brandText = document.createElement('span');
  brandText.textContent = 'Cititor RO · Local';
  brand.append(spark, brandText);

  const statusEl = document.createElement('span');
  statusEl.className = 'status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-atomic', 'true');
  leftMeta.append(brand, statusEl);

  const actions = document.createElement('div');
  actions.className = 'actions';

  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.className = 'icon-btn mic-btn';
  micBtn.setAttribute('aria-label', 'Întreabă cu vocea (Space)');
  micBtn.title = 'Voce (Space)';
  micBtn.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="9" y="2" width="6" height="12" rx="3"></rect>' +
    '<path d="M5 10a7 7 0 0 0 14 0"></path>' +
    '<line x1="12" y1="17" x2="12" y2="21"></line>' +
    '<line x1="8" y1="21" x2="16" y2="21"></line></svg>';

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'primary-btn';
  sendBtn.setAttribute('aria-label', 'Trimite întrebarea (Enter)');
  sendBtn.title = 'Trimite (Enter)';
  sendBtn.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<line x1="6" y1="10" x2="6" y2="14"></line>' +
    '<line x1="10" y1="6" x2="10" y2="18"></line>' +
    '<line x1="14" y1="9" x2="14" y2="15"></line>' +
    '<path d="M18 5l.8 1.8L20.6 7.6l-1.8.8L18 10.2l-.8-1.8-1.8-.8 1.8-.8z" fill="currentColor" stroke="none"></path></svg>';

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'stop-circle';
  stopBtn.setAttribute('aria-label', 'Oprește vocea sau închide (Esc)');
  stopBtn.title = 'Oprește vocea / Închide (Esc)';
  const stopSq = document.createElement('span');
  stopSq.className = 'stop-sq';
  stopSq.setAttribute('aria-hidden', 'true');
  stopBtn.append(stopSq);

  actions.append(micBtn, sendBtn, stopBtn);
  toolbar.append(leftMeta, actions);

  const answerBox = document.createElement('div');
  answerBox.className = 'answer';
  answerBox.hidden = true;
  const answerText = document.createElement('div');
  const metaRow = document.createElement('div');
  metaRow.className = 'meta';
  const metaText = document.createElement('span');
  const hintText = document.createElement('span');
  hintText.textContent = 'Space: voce · Esc: închide';
  metaRow.append(metaText, hintText);
  answerBox.append(answerText, metaRow);

  panel.append(inputRow, toolbar, answerBox);
  shell.append(panel);
  backdrop.append(shell);
  shadow.append(style, backdrop);
  document.body.append(host);

  let isRecording = false;
  let isBusy = false;
  let isSpeaking = false;

  const setRecording = (active) => {
    isRecording = active;
    micBtn.classList.toggle('recording', active);
    micBtn.setAttribute('aria-pressed', String(active));
    statusEl.textContent = active ? 'Ascult… (Space = gata)' : '';
  };

  const setBusy = (busy, msg = '') => {
    isBusy = busy;
    sendBtn.disabled = busy;
    input.disabled = busy;
    if (msg) statusEl.textContent = msg;
  };

  const showResult = (res) => {
    if (!res || !res.ok) {
      statusEl.textContent = res?.error || 'Verifică serverul local.';
      return;
    }
    if (res.question) input.value = res.question;
    answerText.textContent = res.answer || '';
    const sec = res.latency_ms ? `${(res.latency_ms / 1000).toFixed(1)} s` : '';
    metaText.textContent = [res.model, sec].filter(Boolean).join(' · ');
    answerBox.hidden = false;
    statusEl.textContent = '';
    isSpeaking = true;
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
          statusEl.textContent = 'Permite microfonul în fila deschisă.';
          return;
        }
        if (!res?.ok) {
          statusEl.textContent = res?.error || 'Microfon indisponibil.';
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

  const onStopClick = () => {
    if (isRecording) {
      setRecording(false);
      chrome.runtime.sendMessage({ quickAsk: 'quick-ask-voice-cancel' }).catch(() => {});
      return;
    }
    if (isSpeaking) {
      isSpeaking = false;
      chrome.runtime.sendMessage({ quickAsk: 'quick-ask-stop-audio' }).catch(() => {});
      statusEl.textContent = 'Voce oprită.';
      return;
    }
    cleanup();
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
  sendBtn.addEventListener('click', () => {
    if (input.value.trim()) submitQuestion();
    else toggleVoice();
  });
  stopBtn.addEventListener('click', onStopClick);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) cleanup();
  });
  host.addEventListener('cititor-ro-close', cleanup);
  window.addEventListener('keydown', onKeyDown, true);

  input.focus();
})();
