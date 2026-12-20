import {siteChange,effective,siteFor,applyMode} from './modes.mjs';

export async function describeTab(tab,mode) {
  const [{result}={}]=await chrome.scripting.executeScript({
    target:{tabId:tab.id},func:()=>{
      const visible=e=>e.getClientRects().length;
      const title=document.title.slice(0,180);
      const body=document.body.innerText.replace(/[ \t]+/g,' ').trim();
      const labels=Array.from(document.querySelectorAll('img[alt],button[aria-label],a[aria-label]'))
        .filter(visible).map(e=>e.alt||e.getAttribute('aria-label')).join(' · ').slice(0,260);
      let text=[title,body,labels].join('\n');
      const sampled=text.length>3200;
      const fullText=sampled?text:undefined;
      if (sampled) {
        const headings=Array.from(document.querySelectorAll('h1,h2,h3,[role=heading]'))
          .filter(visible).map(e=>e.innerText).join(' · ').slice(0,470);
        const excerpts=[body.slice(0,880)];
        for (const ratio of [0.3,0.5,0.7]) {
          const start=Math.floor(body.length*ratio);
          excerpts.push(body.slice(start,start+245));
        }
        text=[title,headings,...excerpts,labels,body.slice(-580)].join('\n[…]\n');
      }
      return {href:location.href,password:!!document.querySelector('input[type=password]'),text,sampled,fullText};
    }
  });
  if (!result) throw Error('Nu pot citi pagina. Reîncarcă fila și încearcă din nou.');
  const [current]=await chrome.tabs.query({active:true,windowId:tab.windowId});
  if (current?.id!==tab.id || (current.url && current.url!==result.href)) throw Error('Fila s-a schimbat.');
  let screenshot;
  if (!result.password) {
    try {
      const jpeg=await Promise.race([
        chrome.tabs.captureVisibleTab(tab.windowId,{format:'jpeg',quality:60}),
        new Promise(resolve=>setTimeout(()=>resolve(''),3500))
      ]);
      const encoded=jpeg.split(',')[1];
      if (encoded && encoded.length<=3000000) screenshot=encoded;
    } catch { /* Without activeTab, the full accessible text still works. */ }
  }
  const [after]=await chrome.tabs.query({active:true,windowId:tab.windowId});
  if (after?.id!==tab.id || (after.url && after.url!==result.href)) throw Error('Fila s-a schimbat.');
  const key='overview-'+crypto.randomUUID();
  // One-use handoff in browser memory. No screenshot or text is saved to disk.
  const payload={page_text:result.text,screenshot,sampled:result.sampled,fullText:result.fullText,
    mode:mode.filter?(mode.skip?'skip':'mark'):'off'};
  try {await chrome.storage.session.set({[key]:payload});}
  catch (err) {
    if (!payload.fullText) throw err;
    delete payload.fullText;
    await chrome.storage.session.set({[key]:payload});
  }
  try {
    await chrome.tabs.create({url:chrome.runtime.getURL('overview.html#'+key),active:true});
  } catch (err) {
    await chrome.storage.session.remove(key);
    throw err;
  }
}

export async function command(name,tab,fromPage=false) {
  if (!tab?.id) throw Error('Fila nu este disponibilă.');
  const site=siteFor(tab.url);
  if (!['abbr','filter','describe'].includes(name)) throw Error('Comandă necunoscută.');
  const saved=await chrome.storage.local.get([site,'always']);
  const state=effective(saved[site],saved.always);
  if (fromPage && !state.ctrl) throw Error('Comanda este dezactivată.');
  if (name==='describe') return describeTab(tab,state);
  state[name]=!state[name];
  const changed=siteChange(saved[site],saved.always,state);
  const scripts=await chrome.scripting.getRegisteredContentScripts();
  const installed=scripts.some(s=>s.matches.includes(site));
  if (installed && (changed.abbr || changed.filter || changed.ctrl)) {
    await chrome.storage.local.set({[site]:changed});
  } else await applyMode(site,changed,tab.id,saved.always);
}

