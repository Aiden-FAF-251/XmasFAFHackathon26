import {describeTab} from './commands.mjs';
import {effective,siteChange,applyAlways,modes,processText,applyMode,siteFor} from './modes.mjs';
let currentMode=modes(false);
import {gemmaPass} from './gemma.mjs';
let active;
let typing;
const el=id=>document.getElementById(id);
const input=el('text');
const message=el('message');
const out=el('out');
const extension=!!globalThis.chrome?.scripting?.executeScript;
const example='Conform art. 96, adresa este în mun. Chișinău, str.Ion.Creanga, nr. 5.\nÎn R. Moldova, în s. Florești, în sec. XIX.\nM. Eminescu · 500 mg · gov.md';
function reset() {
  clearTimeout(typing);
  active?.abort();
  el('result').hidden=true;
  el('details').open=false;
  out.replaceChildren();
  el('list').replaceChildren();
  message.textContent='';
}
async function run(focus=true) {
  reset();
  if (!input.value.trim()) {
    message.textContent='Introdu un text pentru analiză.';
    input.focus();
    return;
  }
  try {
    const text=input.value;
    const local=processText(text,{...currentMode,abbr:true});
    const controller=new AbortController();
    active=controller;
    display(local,focus);
    if (!extension || !el('use-ai').checked || !local.decisions.some(d=>d.options)) return;
    message.textContent='Rezultatul local este gata. Gemma verifică abrevierile incerte…';
    const updated=await gemmaPass(text,local,controller.signal);
    if (controller.signal.aborted || input.value!==text) return;
    display(updated,false);
    message.textContent=updated.offline?'Gemma indisponibilă. Rezultatul local a fost păstrat.':
      'Gemma 4 · '+updated.accepted+' din '+updated.attempts+' extinse.'+
      (updated.remaining?' Restul au fost păstrate.':'');
  } catch(error) {
    if (error.name==='AbortError') return;
    if (!el('result').hidden) {message.textContent='Rezultatul local a fost păstrat.';return;}
    message.textContent='Analiza nu a reușit. Încearcă un fragment mai scurt.';
  }
}
function display(result,focus) {
    out.replaceChildren();
    el('list').replaceChildren();
    const edits=result.decisions.filter(d=>d.action!=='KEEP');
    let pos=0;
    for (const edit of edits) {
      const mark=document.createElement('mark');
      mark.textContent=edit.after;
      out.append(input.value.slice(pos,edit.start),mark,edit.glue?' ':'');
      pos=edit.end;
    }
    out.append(input.value.slice(pos));
    if (out.textContent!==result.text) throw Error('Aliniere');
    el('details').hidden=!result.decisions.length;
    el('summary').textContent='Modificări '+edits.length+' · Fragmente păstrate '+(result.decisions.length-edits.length);
    const visible=result.decisions.slice(0,100);
    for (const d of visible) {
      const li=document.createElement('li');
      const explanation=document.createElement('small');
      li.textContent=d.action==='FILTER'?'Cuvânt filtrat':d.before+(d.after?' → '+d.after:'');
      explanation.textContent=d.reason;
      if (d.morph?.features[1]) {
        const [,c,n]=d.morph.features;
        const g=d.morph.genders.map(k=>({N:'neutru',F:'feminin',M:'masculin'})[k]).join(' / ');
        explanation.textContent+=' · '+g+' · '+(n==='SG'?'singular':'plural')+' · '+(c==='GenDat'?'genitiv-dativ':'nominativ-acuzativ');
      }
      li.append(explanation);
      el('list').append(li);
    }
    if (result.decisions.length>visible.length) el('summary').textContent+=' (primele 100)';
    el('result').hidden=false;
    message.textContent=edits.length?'':'Textul a fost păstrat integral.';
    if (focus) out.focus();
}
input.addEventListener('input',()=>{
  reset();
  if (extension && input.value.trim()) typing=setTimeout(()=>run(false),550);
});
input.addEventListener('keydown',e=>{
  if ((e.ctrlKey||e.metaKey)&&e.key==='Enter') run();
});
el('run').addEventListener('click',()=>run());
el('sample').addEventListener('click',()=>{ input.value=example; run(); });
el('clear').addEventListener('click',()=>{ input.value=''; reset(); input.focus(); });
el('copy').addEventListener('click',async()=>{
  try {
    await navigator.clipboard.writeText(out.textContent);
    message.textContent='Text copiat.';
  } catch {
    out.focus();
    const range=document.createRange();
    range.selectNodeContents(out);
    const sel=getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    message.textContent='Text selectat. Apasă Ctrl+C pentru a-l copia.';
  }
});
// Serialized by chrome.scripting, so keep this function self-contained.
function selectedText() {
  const selection=window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return '';
  const skip='input,textarea,select,code,pre,[contenteditable]:not([contenteditable="false"])';
  const range=selection.getRangeAt(0);
  const root=range.commonAncestorContainer;
  if ((root.parentElement?.closest(skip)) || root.closest?.(skip)) return '';
  if (root.querySelectorAll) {
    for (const node of root.querySelectorAll(skip)) if (range.intersectsNode(node)) return '';
  }
  return selection.toString().slice(0,32001);
}
async function setupLive(tab) {
  el('live-panel').hidden=false;
  const hint=el('live-hint');
  hint.textContent='Disponibil pe pagini web obișnuite. Poți lipi textul mai jos.';
  if (tab?.id && /^(https?|file):/.test(tab.url||'')) el('describe').disabled=false;
  el('describe').onclick=async()=>{
    el('describe').disabled=true;
    hint.textContent='Pregătesc descrierea…';
    try {
      await describeTab(tab,currentMode);
      hint.textContent='Descrierea s-a deschis într-o filă nouă.';
    } catch (err) {hint.textContent=err.message;}
    finally {el('describe').disabled=false;}
  };
  if (!chrome.permissions || !chrome.scripting.registerContentScripts) return;
  let site, value, always={};
  const keys={};
  const globalInputs=['abbr','filter'].map(key=>el('always-'+key));
  function reflect() {
    for (const key of ['abbr','filter']) el('always-'+key).checked=!!always[key];
    if (site) show(effective(value,always));
  }
  always=(await chrome.storage.local.get('always')).always||{};
  reflect();
  for (const key of ['abbr','filter']) el('always-'+key).onchange=async event=>{
    const next={...always,[key]:event.target.checked};
    for (const field of globalInputs) field.disabled=true;
    try {
      await applyAlways(next);
      always=next;
      reflect();
    } catch (err) {reflect();hint.textContent=err.message;}
    finally {for (const field of globalInputs) field.disabled=false;}
  };
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area!=='local' || !(changes.always || changes[site])) return;
    if (changes.always) always=changes.always.newValue||{};
    if (changes[site]) value=changes[site].newValue;
    reflect();
    if (input.value.trim()) run(false);
  });
  try {
    const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>location.href});
    site=siteFor(result);
  } catch {
    if ((tab?.url||'').startsWith('file:')) {
      hint.textContent='Pentru fișiere locale, activează „Permite accesul la URL-urile de fișiere” în edge://extensions → Rost → Detalii.';
    }
    return;
  }
  el('describe').disabled=false;
  try {
    for (const cmd of await chrome.commands.getAll()) keys[cmd.name]=cmd.shortcut||'—';
  } catch {}
  function show(mode) {
    currentMode=mode;
    el('live').setAttribute('aria-pressed',String(mode.abbr));
    el('filter').setAttribute('aria-pressed',String(mode.filter));
    el('ctrl').checked=mode.ctrl;
    el('filter-mode').value=mode.skip?'skip':'mark';
    for (const [key,letter] of [['abbr','Z'],['filter','X'],['describe','C']]) {
      el('key-'+key).textContent=mode.ctrl?'Ctrl+'+letter:keys[key]||'—';
    }
    const active=[mode.abbr?'abrevieri':'',mode.filter?'filtru':''].filter(Boolean);
    const hostLabel=site==='file:///*'?'Fișier local':new URL(site).hostname;
    hint.textContent=hostLabel+' · '+(active.join(' + ')||'Moduri oprite')+'. Descriere rapidă cu text și captură. Poți cere și analiza tuturor fragmentelor.';
  }
  value=(await chrome.storage.local.get(site))[site];
  reflect();
  for (const id of ['live','filter','describe','ctrl','filter-mode']) el(id).disabled=false;
  async function toggle(key) {
    const next={...currentMode,[key]:!currentMode[key]};
    if (key==='skip' && !next.filter) next.filter=true;
    const changed=siteChange(value,always,next);
    try {
      await applyMode(site,changed,tab.id,always);
      if (key==='skip') {
        always={...always,skip:next.skip};
        await chrome.storage.local.set({always});
      }
      value=changed;
      reflect();
    }
    catch (err) {show(currentMode);hint.textContent=err.message;}
  }
  el('live').onclick=()=>toggle('abbr');
  el('filter').onclick=()=>toggle('filter');
  el('ctrl').onchange=()=>toggle('ctrl');
  el('filter-mode').onchange=()=>toggle('skip');

}

async function init() {
  if (!extension) {
    document.body.classList.add('standalone');
    el('hint').textContent='Introdu un fragment în română. Textul rămâne pe acest dispozitiv.';
    input.value=example;
    run(false);
    return;
  }
  el('ai-row').hidden=false;
  const diagnostic=el('diagnostic');
  function storageError() {
    diagnostic.hidden=false;
    diagnostic.textContent='Rost nu poate accesa setările. Repornește browserul. Poți introduce text manual.';
  }
  if (chrome.runtime?.id) {
    void (async()=>{
      try {
        if ((await chrome.runtime.sendMessage({type:'rost-health'}))?.ready) return;
      } catch {}
      if (diagnostic.hidden) {
        diagnostic.hidden=false;
        diagnostic.textContent='Serviciul de fundal nu răspunde. Reîncarcă Rost pentru comenzile rapide și Gemma pe pagină.';
      }
    })();
  }
  if (chrome.storage?.local) {
    try {
      const settings=await chrome.storage.local.get('gemma');
      el('use-ai').checked=settings.gemma!==false;
    } catch {el('use-ai').checked=false; storageError();}
  } else if (chrome.runtime?.id) storageError();
  el('use-ai').addEventListener('change',async()=>{
    try {await chrome.storage?.local?.set({gemma:el('use-ai').checked});}
    catch {storageError();}
    if (input.value.trim()) run(false);
  });
  try {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    try {await setupLive(tab);} catch {storageError();}
    const [{result}]=await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      func:selectedText
    });
    if (!input.value && result) {
      if (result.length>32000) message.textContent='Selectează maximum 32 000 de caractere.';
      else { input.value=result; run(false); }
    }
  } catch {
    message.textContent='';
  }
}
await init();
