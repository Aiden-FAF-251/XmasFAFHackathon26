(() => {
  if (globalThis.rostLive || !document.body) return;
  let useGemma=true;
  function localRows(rows,mode) {
    return rows.map(raw=>{
      const result=processText(raw,mode);
      let delta=0;
      const offsets={}, marks=[];
      for (const d of result.decisions) {
        if (d.options) offsets[d.start]=delta;
        if (d.after!=null) {
          if (d.after) marks.push([d.start+delta,d.after.length]);
          delta+=d.after.length-d.before.length+(d.glue?1:0);
        }
      }
      return {text:result.text, pending:useGemma && Object.keys(offsets).length>0,offsets,marks};
    });
  }
  const site=location.protocol+'//'+location.hostname+'/*';
  const skip='script,style,noscript,template,input,textarea,select,button,code,pre,kbd,samp,svg,math,canvas,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[hidden],[inert],[aria-hidden="true"],[translate="no"],.notranslate';
  let ctrl=false, activeMode;
  function announce(text) {
    const label=document.createElement('div');
    label.className='notranslate';
    label.setAttribute('role','status');
    label.setAttribute('aria-atomic','true');
    label.style.cssText='position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);pointer-events:none';
    document.body.append(label);
    requestAnimationFrame(()=>{label.textContent=text;});
    setTimeout(()=>label.remove(),3000);
  }
  function shortcut(event) {
    if (!ctrl || !event.isTrusted || event.defaultPrevented || event.repeat ||
        !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing ||
        !window.getSelection()?.isCollapsed || document.designMode==='on') return;
    if (event.composedPath().some(n=>n.isContentEditable || n.matches?.('input,textarea,select,[role="textbox"],[role="combobox"],[role="application"]'))) return;
    const name=({KeyZ:'abbr',KeyX:'filter',KeyC:'describe'})[event.code];
    if (!name) return;
    event.preventDefault();
    void chrome.runtime.sendMessage({type:'rost-command',name}).then(r=>{if (r?.error) announce(r.error);}).catch(()=>announce('Deschide Rost pentru a folosi această funcție.'));
  }
  const originals=new Map();
  // Custom highlights preserve the site's text nodes, selection and event handlers.
  const highlightName='rost-expanded-text';
  const highlights=new Highlight();
  const sheet=new CSSStyleSheet();
  sheet.replaceSync(`
    ::highlight(rost-expanded-text) {
      background-color:#ffe279;
      color:#152e29;
      text-decoration:underline solid #006453;
      text-shadow:none;
    }
    @media (forced-colors:active) {
      ::highlight(rost-expanded-text) {background-color:Highlight;color:HighlightText}
    }
  `);
  document.adoptedStyleSheets.push(sheet);
  CSS.highlights.set(highlightName,highlights);
  function unmark(entry) {
    for (const range of entry.ranges) highlights.delete(range);
    entry.ranges=[];
  }
  function paint(node,entry) {
    unmark(entry);
    if (node.data!==entry.rendered) node.data=entry.rendered;
    for (const [start,length] of entry.marks) {
      const range=document.createRange();
      range.setStart(node,start);
      range.setEnd(node,start+length);
      highlights.add(range);
      entry.ranges.push(range);
    }
  }
  const queue=new Set(), aiQueue=[];
  let enabled=true, busy=false, thinking=false, epoch=0, budget=8;
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()));
  // Some articles link or bold just the acronym, leaving parentheses in adjacent nodes.
  function inlineLabel(node) {
    if (!/^\s*\(?\s*[\p{L}][\p{L}\d.-]*\s*\)?\s*$/u.test(node.data)) return false;
    let part=node;
    while (!part.previousSibling && !part.nextSibling && part.parentElement?.matches('a,b,strong,em,i,span,abbr,mark')) {
      part=part.parentElement;
    }
    const left=part.previousSibling?.nodeValue??'';
    const right=part.nextSibling?.nodeValue??'';
    return /^\s*\(\s*[\p{L}][\p{L}\d.-]*\s*\)\s*$/u.test(
      (/\(\s*$/u.test(left)?'(':'')+node.data+(/^\s*\)/u.test(right)?')':''));
  }
  function eligible(node) {
    return node.isConnected && node.parentElement && !node.parentElement.closest(skip) &&
      !node.parentElement.isContentEditable && node.length<=32000 && /\p{L}/u.test(node.data);
  }
  function add(root) {
    if (root.nodeType===Node.TEXT_NODE) queue.add(root);
    else if (root.nodeType===Node.ELEMENT_NODE && !root.closest(skip)) {
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for (let n=walker.nextNode();n;n=walker.nextNode()) queue.add(n);
    }
  }
  function restore(node,entry) {
    unmark(entry);
    if (node.data===entry.rendered) node.data=entry.raw;
    originals.delete(node);
  }
  function valid(node,entry) {
    return enabled && originals.get(node)===entry && node.data===entry.rendered && eligible(node);
  }
  async function ai() {
    if (thinking) return;
    thinking=true;
    try {
      while (!document.hidden && enabled && budget>0 && aiQueue.length) {
        const [node,entry,index=0]=aiQueue.shift();
        if (!valid(node,entry)) continue;
        let next=index;
        while (budget>0 && valid(node,entry)) {
          if (document.hidden) {aiQueue.unshift([node,entry,next]);break;}
          budget--;
          const result=await chrome.runtime.sendMessage({type:'rost-ai',raw:entry.raw,index:next++});
          if (!valid(node,entry)) break;
          if (!result || result.offline) {budget=0;break;}
          if (result.after) {
            // Map original offsets to the locally expanded text without reprocessing edits.
            const pos=result.start+entry.shift+entry.offsets[result.start];
            entry.rendered=entry.rendered.slice(0,pos)+result.after+entry.rendered.slice(pos+result.end-result.start);
            const delta=result.after.length-(result.end-result.start);
            for (const mark of entry.marks) if (mark[0]>pos) mark[0]+=delta;
            entry.marks.push([pos,result.after.length]);
            entry.shift+=delta;
            paint(node,entry);
          }
          if (!result.more) break;
        }
      }
    } catch { budget=0; }
    finally { thinking=false; }
  }
  async function flush() {
    if (busy) return;
    busy=true;
    try {
      while (enabled && queue.size) {
        await frame();
        const batch=[], rows=[], version=epoch;
        let visited=0;
        for (const node of queue) {
          if (++visited>120 || batch.length>=30) break;
          queue.delete(node);
          const old=originals.get(node);
          if (old && old.rendered===node.data && node.isConnected && node.parentElement && !node.parentElement.closest(skip)) continue;
          if (old) restore(node,old);
          if (!eligible(node)) continue;
          if (inlineLabel(node) && !(activeMode.filter && offensive(node.data.trim().replace(/[()]/g,'')))) continue;
          batch.push(node);
          rows.push(node.data);
        }
        if (!rows.length || !enabled) continue;
        const results=localRows(rows,modes(activeMode));
        if (version!==epoch || !enabled) continue;
        if (!results) {stop();return;}
        batch.forEach((node,i)=>{
          if (node.data!==rows[i] || !eligible(node)) return;
          const {text,pending,offsets,marks}=results[i];
          if (text===node.data && !pending) return;
          const entry={raw:rows[i],rendered:text,shift:0,offsets,marks,ranges:[]};
          originals.set(node,entry);
          paint(node,entry);
          if (pending && budget>0) aiQueue.push([node,entry]);
        });
        void ai();
      }
    } catch { stop(); }
    finally { busy=false; }
  }
  const observer=new MutationObserver(changes=>{
    for (const c of changes) {
      if (c.type==='childList') {
        for (const n of c.addedNodes) add(n);
        for (const n of c.removedNodes) {
          const release=t=>{if (!t.isConnected && originals.has(t)) restore(t,originals.get(t));};
          release(n);
          const walker=document.createTreeWalker(n,NodeFilter.SHOW_TEXT);
          for (let t=walker.nextNode();t;t=walker.nextNode()) release(t);
        }
      } else add(c.target);
    }
    void flush();
  });
  function clear() {
    epoch++;
    observer.disconnect();
    queue.clear();
    aiQueue.length=0;
    for (const [node,entry] of originals) restore(node,entry);
  }
  function stop() {
    enabled=false;
    clear();
    if (CSS.highlights.get(highlightName)===highlights) CSS.highlights.delete(highlightName);
    document.adoptedStyleSheets=document.adoptedStyleSheets.filter(s=>s!==sheet);
    chrome.storage.onChanged.removeListener(settings);
    document.removeEventListener('visibilitychange',ai);
    document.removeEventListener('keydown',shortcut);
    delete globalThis.rostLive;
  }
  function start() {
    if (!enabled || !activeMode || !(activeMode===true || activeMode.abbr || activeMode.filter)) return;
    observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['contenteditable','hidden','inert','aria-hidden','translate','role']});
    add(document.body);
    void flush();
  }
  const stored={};
  function syncMode() {
    useGemma=stored.gemma!==false;
    activeMode=effective(stored[site],stored.always);
    ctrl=activeMode.ctrl;
    if (!ctrl && !activeMode.abbr && !activeMode.filter && !stored.always?.abbr && !stored.always?.filter) {
      stop();
      return;
    }
    clear();
    budget=8;
    start();
  }
  function settings(changes,area) {
    if (area!=='local' || !(changes[site] || changes.gemma || changes.always)) return;
    for (const key of [site,'gemma','always']) if (changes[key]) stored[key]=changes[key].newValue;
    if (!activeMode) return;
    syncMode();
    if (document.hasFocus() && !changes.gemma) announce(
      (activeMode.abbr?'Abrevieri activate. ':'Abrevieri oprite. ')+
      (activeMode.filter?'Filtru activat.':'Filtru oprit.'));
  }
  globalThis.rostLive=true;
  chrome.storage.onChanged.addListener(settings);
  document.addEventListener('visibilitychange',ai);
  document.addEventListener('keydown',shortcut);
  (async()=>{
    const initial=await chrome.storage.local.get([site,'gemma','always']);
    for (const key of [site,'gemma','always']) if (!(key in stored)) stored[key]=initial[key];
    if (enabled) syncMode();
  })().catch(()=>{stop();announce('Rost nu poate accesa setările. Repornește browserul.');});
})();
