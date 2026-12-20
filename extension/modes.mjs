import {terms} from './terms.mjs';
import {analyze} from './engine.mjs';
import {dictionaryPass,renderDecisions} from './common.mjs';

export function modes(value) {
  return {abbr:value===true || !!value?.abbr, filter:!!value?.filter,
    ctrl:!!value?.ctrl, skip:!!value?.skip};
}

// Normalize only for lookup. All reported offsets refer to the original UTF-16 text.
const latinKeys={'0':'o','1':'i','3':'e','4':'a','5':'s','@':'a','$':'s','!':'i',
  'а':'a','с':'c','е':'e','і':'i','о':'o','р':'p','х':'x','у':'y','к':'k','м':'m','т':'t'};
const cyrKeys={'0':'о','1':'и','3':'з','4':'ч','6':'б','@':'а','!':'и',
  a:'а',c:'с',e:'е',i:'и',o:'о',p:'р',x:'х',y:'у',k:'к',m:'м',t:'т',b:'в',u:'у','і':'и'};
const maskedWord=/^(?:(?:на|по|не|ни|до)?[хx][*#]+[йи]|бл[@*#]+(?:дь|ть|ь|я)|п[*#]+зд(?:а|ец|у|ы)|п[*#]{2}да|су[*#]а|с[*#]ка|[её][*#]ать|p[*#]la|p[*#]{2}a|piz[*#]a|p[*#]zda|m[*#]ie|f[*#]{1,2}ck|f[*#]{2}k|sh[*#]t|b[*#]tch)$/u;
function offensive(word) {
  const lower=word.toLowerCase();
  if (maskedWord.test(lower) || lower==='ass' || lower==='ёб' || lower==='еб') return true;
  const clean=lower.normalize('NFD').replace(/[\p{M}\p{Cf}.*#_ \t-]/gu,'');
  if (/[2789]/.test(clean)) return false;
  const lookup=map=>terms.has(clean.replace(/./gu,c=>map[c]??c).replace(/(.)\1+/gu,'$1'));
  return (/[а-яі]/u.test(clean) && lookup(cyrKeys)) || (/[a-z]/.test(clean) && lookup(latinKeys));
}

function* flaggedWords(text) {
  // Try whole obfuscated words first, then the pieces in compounds such as fut-o.
  const pattern=/(?<![\p{L}\p{M}\d_])(?:\p{L}(?:[ \t]\p{L}){2,12}(?![\p{L}\p{M}\d_*#-])|[еёЕЁ][бБ]|\p{L}[\p{L}\p{M}\p{Cf}\d@*$#_!.-]{1,63}[\p{L}\p{M}\d@*$])(?![\p{L}\p{M}\d_])/gu;
  for (const m of text.matchAll(pattern)) {
    const key=m[0].toLowerCase();
    if (key==='hui' && /aujourd['’]$/i.test(text.slice(Math.max(0,m.index-8),m.index))) continue;
    if (key==='curve' && /(?:^|\s)(?:learning|growth|bell|yield|cost|the|a|supply|demand|linii|forme|suprafețe) $/i.test(text.slice(Math.max(0,m.index-13),m.index))) continue;
    if (key==='plm' && /^ (?:systems?|software|solutions?)\b/i.test(text.slice(m.index+3,m.index+16))) continue;
    if (key==='pula' && /^,? (?:Croatia|Croația|Hrvatska)\b/i.test(text.slice(m.index+4,m.index+18))) continue;
    if (offensive(m[0])) { yield m; continue; }
    for (const part of m[0].matchAll(/[\p{L}\p{M}\p{Cf}\d@*$#_!]{3,}/gu)) {
      if (part[0]!==m[0] && offensive(part[0])) {
        part.index+=m.index;
        yield part;
      }
    }
  }
}

export function processText(raw,mode) {
  const base=analyze(raw);
  const result=mode.abbr?dictionaryPass(raw,base):{text:raw,decisions:base.decisions.filter(d=>d.reason==='Fragment protejat')};
  if (!mode.filter) return result;
  const decisions=[];
  let i=0;
  // Run on the original text so that a disguised word like p.u.l.a takes
  // precedence over interpreting its first letter as an abbreviation.
  for (const match of flaggedWords(raw)) {
    const start=match.index,end=start+match[0].length;
    while (result.decisions[i]?.end<=start) decisions.push(result.decisions[i++]);
    let j=i;
    while (result.decisions[j]?.start<end) j++;
    if (result.decisions.slice(i,j).some(d=>d.reason==='Fragment protejat'||d.start<start||d.end>end)) continue;
    i=j;
    decisions.push({action:'FILTER',start,end,before:match[0],after:mode.skip?'':'[cenzurat]',reason:'Filtru local RO/RU/EN'});
  }
  decisions.push(...result.decisions.slice(i));
  return renderDecisions(raw,decisions);
}

export function siteFor(url) {
  const u=new URL(url);
  if (u.protocol==='file:') return 'file:///*';
  if (!['http:','https:'].includes(u.protocol)) throw Error('Deschide o pagină web obișnuită.');
  return u.protocol+'//'+u.hostname+'/*';
}

const allWeb=['http://*/*','https://*/*'];
export function effective(value,always={}) {
  const mode=modes(value);
  if (always.skip!==undefined) mode.skip=always.skip;
  for (const key of ['abbr','filter']) {
    if (always[key]) mode[key]=!value?.paused?.[key];
  }
  return mode;
}

export function siteChange(value,always,next) {
  const saved={...next,paused:{...value?.paused}};
  for (const key of ['abbr','filter']) {
    if (always?.[key]) {
      saved[key]=modes(value)[key];
      saved.paused[key]=!next[key];
    } else delete saved.paused[key];
  }
  return saved;
}

async function injectOpen(matches,tabId) {
  const tabs=await chrome.tabs.query({url:matches});
  const ids=new Set(tabs.filter(t=>!t.discarded).map(t=>t.id));
  if (tabId!=null) ids.add(tabId);
  await Promise.allSettled([...ids].map(id=>chrome.scripting.executeScript({target:{tabId:id},files:['live.js']})));
}

export async function applyAlways(always) {
  const id='rost-always';
  const on=always.abbr || always.filter;
  if (on && !await chrome.permissions.request({origins:allWeb})) {
    throw Error('Permite accesul la site-uri pentru a activa modul automat.');
  }
  const scripts=await chrome.scripting.getRegisteredContentScripts();
  const registered=scripts.some(s=>s.id===id);
  if (on && !registered) {
    await chrome.scripting.registerContentScripts([{id,matches:allWeb,js:['live.js'],runAt:'document_idle',persistAcrossSessions:true}]);
  }
  await chrome.storage.local.set({always,filterBadWords:!!always.filter});
  if (on) {
    if (!registered) await injectOpen(allWeb);
  } else if (registered) {
    await chrome.scripting.unregisterContentScripts({ids:[id]});
    if (!scripts.some(s=>s.id!==id && s.id.startsWith('rost-'))) {
      await chrome.permissions.remove({origins:allWeb});
    }
  }
}

export async function applyMode(site,mode,tabId,always={}) {
  const isFile=site==='file:///*';
  const id='rost-'+Array.from(new TextEncoder().encode(site),n=>n.toString(16).padStart(2,'0')).join('');
  const globalOn=always.abbr || always.filter;
  const on=mode.abbr || mode.filter || mode.ctrl;
  if (on && isFile) {
    const allowed=await chrome.extension.isAllowedFileSchemeAccess?.();
    if (allowed===false) throw Error('Activează „Permite accesul la URL-urile de fișiere” în edge://extensions → Rost → Detalii.');
  } else if (on && !globalOn && !await chrome.permissions.request({origins:[site]})) {
    throw Error('Permisiune refuzată. Folosește butonul din Rost.');
  }
  const registered=(await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length;
  if (on && !registered) await chrome.scripting.registerContentScripts([{id,matches:[site],js:['live.js'],runAt:'document_idle',persistAcrossSessions:true}]);
  if (on || globalOn) await chrome.storage.local.set({[site]:mode});
  else await chrome.storage.local.remove(site);
  if (on) await injectOpen([site],tabId);
  else if (registered) {
    await chrome.scripting.unregisterContentScripts({ids:[id]});
    if (!isFile && !globalOn && !['http://127.0.0.1/*','http://localhost/*'].includes(site)) await chrome.permissions.remove({origins:[site]});
  }
}
