// Public API: analyze(raw) returns only non-overlapping UTF-16 intervals in raw.
// Detection cannot authorize an edit. The grammar and the DEX paradigm must agree.
import data from './data.mjs';

const canonical = s => s.normalize('NFC').replace(/[ŞŢşţ]/gu, c => ({Ş:'Ș',Ţ:'Ț',ş:'ș',ţ:'ț'})[c]);
const fold = s => s.toLowerCase().replace(/[ăâ]/gu,'a').replaceAll('î','i').replaceAll('ș','s').replaceAll('ț','t');
const shape = w => Array.from(w,c => /\p{Lu}/u.test(c)?'A':/\p{Ll}/u.test(c)?'a':/\p{Nd}/u.test(c)?'0':c)
  .join('').replace(/(.)\1+/gu,'$1').slice(0,10);
const cap = w => w[0].toUpperCase()+w.slice(1);
const words = s => s.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu) || [];
const lex = data.lex;
const own = (obj,key) => Object.hasOwn(obj,key);
const aliases = new Map(Object.keys(lex).map(k=>[k.toLowerCase(),k]));
for (const [k,v] of Object.entries({'r-nului':'r-nul','sos.':'șos.','sect.':'sec.','dna':'d-na',
  'dnei':'d-nei','dl':'dl.','dlui':'d-lui'})) aliases.set(k,v);
const review = new Set([...data.review.map(w=>w.toLowerCase()),'m.','c.','p.','d.','s.r.l.','î.m.','s.a.','î.s.','srl','rm']);
const places = new Map();
for (const [name,kinds] of Object.entries(data.places)) {
  const key=fold(canonical(name));
  if (!places.has(key)) places.set(key,new Set());
  for (const kind of kinds) places.get(key).add(kind);
}
const esc = s => s.replace(/[.*+?^$()|[\]\\]/g,'\\$&');
const dotted=[...new Set([...aliases.keys(),...review,...data.ud.dotted])]
  .filter(k=>k.endsWith('.') && k.length<=14).sort((a,b)=>b.length-a.length).map(esc).join('|');

// Guard the whole electronic span before scanning inside it. Bounded labels avoid
// runaway matches on pasted blobs. Spaces inside a quantity belong to its shield.
const shield = /(?:https?|ftp):\/\/[^\s<>"„”]+|www\.[^\s<>"„”]+|[\p{L}\d._%+-]{1,100}@[\p{L}\d.-]+\.[a-z]{2,24}|(?:[\p{L}\d-]{1,64}\.)+(?:md|ro|gov|com|org|net|edu|eu|io|ru|ua|info|tv|de|fr|co|uk|us|app|ai|me|biz|tech|online|xyz|site|cloud|dev)\b(?:[/?#][^\s<>"„”]*)?|(?:[\p{L}\d_.-]{0,100})\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|zip|png|jpe?g|html?|xml|json|js|css|mp[34])\b|v\d+(?:\.\d+)+\b|\d+(?:[,.]\d+)?[ \t\u00a0]?(?:mg|mcg|µg|μg|ml|kg|g|mmol|ui|mmhg|μl|km\/h)(?:\/(?:ml|dl|kg|l|zi))?\b/iyu;
const short = new RegExp('(?:'+dotted+'|[a-zăâîșț]\\.)(?!\\.)','iyu');
const acronym=/(?:[A-ZĂÂÎȘȚ]\.){2,}/yu;
const word=/[\p{L}\p{N}_]+(?:[-’'][\p{L}\p{N}_]+)*|[^\s]/yu;
function get(re,s,i) {
  re.lastIndex=i;
  return re.exec(s)?.[0];
}
function tokenize(s) {
  const ts=[];
  for (let i=0;i<s.length;) {
    if (/\s/u.test(s[i])) {i++; continue;}
    let w=get(shield,s,i);
    const protectedText=!!w;
    if (w) w=w.replace(/[.,;:!?»’)\]]+$/u,'');
    if (!w) w=get(acronym,s,i) || get(short,s,i);
    if (w && !protectedText && /[\p{Ll}_]/u.test(s[i+w.length]||'')) w=null;
    if (!w) w=get(word,s,i);
    ts.push({a:i,b:i+w.length,w,protectedText,shape:shape(w)});
    i+=w.length;
  }
  return ts;
}
const dot = (weights,f) => f.reduce((n,x)=>n+(weights[x]??0),0);
function detect(ts,i) {
  const {w,shape:s}=ts[i];
  const f=['bias','w='+w,'sh='+s,'len='+Math.min(9,Array.from(w).length),
    'pre='+(ts[i-1]?.shape||'#')+'|'+s,'post='+s+'|'+(ts[i+1]?.shape||'#'),
    'case='+(w===w.toUpperCase()&&w!==w.toLowerCase()?'True':'False'),
    'dot='+(w.endsWith('.')?'True':'False'),'end='+w.slice(-2),'digit='+(/\d/u.test(w)?'True':'False')];
  const m=data.ud.weights.ud;
  return dot(m['1'],f)-dot(m['0'],f);
}
export function rank(key,before,left,right) {
  if (!own(data.forms.order,key)) return [];
  const features=['bias','case='+shape(before),'surface='+fold(before)];
  for (const [side,items] of [['l',words(left).slice(-3).reverse()],['r',words(right).slice(0,3)]]) {
    for (let j=0;j<3;j++) {
      const p=side+j, x=items[j]||'#';
      features.push(p+'='+fold(x),p+'~'+shape(x));
      if (j===0 && x.length>=4) features.push(p+'$'+fold(x.slice(-2)),p+'$'+fold(x.slice(-3)));
    }
  }
  return data.forms.order[key].map(form=>({form,score:dot(data.forms.weights[key][form],features)}))
    .sort((a,b)=>b.score-a.score);
}
function geography(right) {
  const terms=right.match(/^[\p{L}-]+(?:[ \t]+[\p{L}-]+){0,3}/u)?.[0].split(/[ \t]+/u) || [];
  while(terms.length) {
    const found=places.get(fold(terms.join(' ')));
    if (found) return found;
    terms.pop();
  }
  return new Set();
}
const ambiguous='Context insuficient';
const genitive=/(?:^|[^\p{L}])(?:conform|potrivit|datorita|asupra|contra|in temeiul|in baza|prevederile|prevederilor|aplicarea|dispozitiile|dispozitiilor|sensul|continutul|textul|modificarea|primaria|primarul|centrul|teritoriul|locuitorii|autoritatile|consiliul|guvernul|presedintele|capitala|intersectia|adiacent(?:e|a|i)?|de-a lungul|denumirea|reparatia|inceputul|sfarsitul|al|a|ai|ale)$/u;
const nominative=/(?:^|[^\p{L}])(?:in|pe|din|prin|la|spre|pentru|de|cu|intre|dupa|pana la|catre|langa|sub|de pe|de la|despre|dinspre|peste|dintre|vizat|viziteaza|traverseaza|citeste|citesc|vezi|consultati)$/u;
const street=new Set(['str.','bd.','șos.','str-la']);
const legal=new Set(['art.','alin.','lit.','pct.','nr.','pag.','cap.','vol.']);
const titles=new Set(['dl.','d-lui','d-na','d-nei']);
function decide({w,key,left,right,ranking}) {
  const keep=(reason=ambiguous)=>({reason});
  const l=fold(left.trimEnd()), r=right.trimStart();
  const first=!l || /[.!?:;„"(]\s*$/u.test(l);
  const gen=genitive.test(l), nom=nominative.test(l);
  const name=/^\p{Lu}(?:\p{Ll}|[.]\s*\p{Lu})/u.test(r);
  const roman=/^(?:al\s+|a\s+)?(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})(?![\p{L}\d_])/u.test(r);
  const numeric=/^\(?\d/u.test(r);
  const top=ranking[0], gap=ranking.length>1?top.score-ranking[1].score:0;
  const forms=lex[key];
  function use(form,reason) {
    if (!own(forms,form)) return keep('Formă neverificată');
    const meta=forms[form];
    return {form,reason,morph:meta};
  }
  // Enforce number and case BEFORE accepting a model choice. No unseen word generation.
  function noun(lemma,force,number='SG') {
    const required=force || (gen?'GenDat':(nom||first?'NomAcc':null));
    const choices=Object.keys(forms).filter(k=>{
      const [base,c,n]=forms[k].features;
      return (!lemma||base===lemma) && (!required||required===c) && number===n;
    });
    if (!choices.length) return keep('Caz sau număr neconfirmat');
    if (required && choices.length===1) return use(choices[0],required==='GenDat'?'Genitiv sau dativ':'Formă confirmată');
    if (gap>=4 && choices.includes(top?.form)) return use(top.form,'Context și flexiune');
    return keep();
  }
  if (!r || /^[.!?]/u.test(r) || /^[\t ]*[\r\n]/u.test(right)) return keep();
  if (key==='aprox.' || key==='cca.') return numeric?use(Object.keys(forms)[0],'Cantitate'):keep();
  if (key==='R.') {
    if (w!=='R.' || !/^Moldova(?!\p{L})/u.test(r)) return keep('Inițială');
    return noun('republică');
  }
  if (key==='r-nul') {
    if (!name) return keep();
    const oblique=w.toLowerCase()==='r-nului';
    if (gen && !oblique) return keep('Caz neconcordant');
    return noun('raion',oblique?'GenDat':'NomAcc');
  }
  if (key==='s.' || key==='sec.') {
    if (w==='S.') return keep('Inițială');
    if (key==='sec.' && /\d$/u.test(l)) return keep('Durată posibilă');
    if (roman && !gen && w.toLowerCase()!=='sect.') return noun('secol','NomAcc');
    if (!name || gen) return keep();
    if (key==='sec.' && /^(?:Botanica|Buiucani|Centru|Ciocana|R[îâi]șcani)(?!\p{L})/u.test(r))
      return noun('sector','NomAcc');
    if (key==='s.' && geography(r).has('village')) return noun('sat','NomAcc');
    return keep();
  }
  if (key==='mun.' || key==='or.' || key==='com.') {
    if (!name) return keep();
    const geo=geography(r);
    if (!geo.size || (key==='or.' && !(geo.has('city')||geo.has('town')))) return keep('Localitate neconfirmată');
    return noun(null);
  }
  if (street.has(key)) {
    if (!name || /(?:maritim|ocean|naviga|stramtoar|gibraltar|bosfor)/u.test(l.slice(-48)+' '+fold(r.slice(0,16)))) return keep();
    if (/^sos\.$/iu.test(w) && !nom && !/adresa/u.test(l)) return keep();
    if (key==='str-la' || /,$/u.test(l)) return noun(null,gen?'GenDat':'NomAcc');
    return noun(null);
  }
  if (legal.has(key)) {
    if (key==='lit.') {
      if (!/^[a-zăâîșț]\)/u.test(r)) return keep();
    } else if (!numeric && !(roman && ['art.','cap.','vol.'].includes(key))) return keep();
    if (/^\d+[.,]\d+\s*(?:mg|kg|ml)\b/iu.test(r)) return keep();
    if (key==='alin.' && !/^\(\d+\)/u.test(r) && !/\bart\.\s*\d+/u.test(l)) return keep();
    // v0.1.1 — a verb governing the dative overrides a learned prior.
    const dative=/(?:^|[^\p{L}])(?:contravin(?:e)?|contravenea(?:u)?|contravenit|corespund(?:e)?|se supun(?:e)?|se conformeaza)$/u.test(l);
    const list=/^\(?\d+\)?(?:\s*[-–,]\s*|\s+(?:și|şi|si)\s+)\(?\d+/u.test(r);
    if (dative) return list?keep('Dativ plural neconfirmat'):noun(null,'GenDat');
    if (key==='nr.' && (/^0\d{2}/u.test(r) || /^\d+,\s*\p{L}\s+(?:și|şi|si)\s/u.test(r))) return keep();
    if (list && key==='nr.' && /^\d+(?:\s*,\s*|\s+(?:și|şi|si)\s+)\d+/u.test(r)) {
      if (gen || /(?:legea|legii|hotararea|ordinul|decizia|regulamentul|dosarul|dosarului)$/u.test(l)) return keep();
      return noun(null,'NomAcc','PL');
    }
    if (list && key!=='nr.') return gen?keep():noun(null,'NomAcc','PL');
    if (key==='nr.' && /(?:legea|legii|hotararea|ordinul|decizia|regulamentul|dosarul|dosarului|strada|scoala)$/u.test(l))
      return noun(null,'NomAcc');
    if (!gen && !nom && !first && /(?:\d|\)|,)$/u.test(l)) return noun(null,'NomAcc');
    return noun(null);
  }
  if (titles.has(key)) {
    if (!name || w===w.toUpperCase()) return keep();
    const oblique=key==='d-lui'||key==='d-nei';
    if (gen && !oblique) return keep('Caz neconcordant');
    return noun(null,oblique?'GenDat':'NomAcc');
  }
  if (key==='prof.' || key==='dr.') {
    // Never infer the gender of a person from a given name.
    if (!name || gen || key==='dr.') return keep('Titlu ambiguu');
    const agreement=fold(r).match(/^[a-z-]+(?:\s+[a-z-]+){0,2}\s+a fost (numita|aleasa|invitata|numit|ales|invitat)\b/u);
    if (!agreement) return keep('Gen neconfirmat');
    const gender=agreement[1].endsWith('a')?'F':'M';
    const option=Object.keys(forms).find(x=>forms[x].features[3]===gender);
    return option?use(option,'Acord explicit'):keep();
  }
  return keep();
}

function normalize(raw) {
  const text=canonical(raw);
  if (raw.length===text.length) return {text,at:i=>i};
  const offsets=[0];
  let normalized='';
  for (const part of new Intl.Segmenter('ro',{granularity:'grapheme'}).segment(raw)) {
    const t=canonical(part.segment);
    normalized+=t;
    for(let i=1;i<=t.length;i++) offsets.push(i===t.length?part.index+part.segment.length:undefined);
  }
  if (normalized!==text) throw Error('Normalizare nealiniată');
  return {text,at:i=>offsets[i]};
}

export function analyze(raw) {
  if (typeof raw!=='string' || raw.length>32000) throw RangeError('Maximum 32 000 de caractere');
  const {text,at}=normalize(raw), ts=tokenize(text);
  const decisions=[];
  let output='', pos=0;
  for (let i=0;i<ts.length;i++) {
    const {a,b,w,protectedText}=ts[i];
    const start=at(a), end=at(b);
    if (start===undefined || end===undefined) continue;
    const key=aliases.get(w.toLowerCase());
    const before=raw.slice(start,end);
    const entry={start,end,before,action:'KEEP'};
    if (protectedText) {
      decisions.push({...entry,reason:'Fragment protejat'});
      continue;
    }
    if (!key) {
      if (!/\p{L}/u.test(w)) continue;
      if (review.has(w.toLowerCase()) || /^\p{Lu}\.$/u.test(w) || detect(ts,i)>8)
        decisions.push({...entry,reason:'Fără regulă sigură'});
      continue;
    }
    const left=text.slice(Math.max(0,a-160),a), right=text.slice(b,b+160);
    const ranking=rank(key,w,left,right);
    let decision=decide({w,key,left,right,ranking});
    if (/[\p{L}\d_@./\\-]$/u.test(left)) decision={reason:'Limite incerte'};
    if (/^(\S{1,90})@/u.test(right) || /^[\r\n]/u.test(right) || /^(?:https?:\/\/|www\.)/iu.test(right.trimStart())) decision={reason:'Limite incerte'};
    if (decision.form) {
      const after=key==='R.' || /^\p{Lu}/u.test(w) ? cap(decision.form):decision.form;
      const glue=/^[\p{L}\d(]/u.test(right);
      output+=raw.slice(pos,start)+after+(glue?' ':'');
      pos=end;
      Object.assign(entry,{action:'EXPAND',after,glue,morph:decision.morph});
      if (key==='str.' && glue) {
        const joined=right.match(/^(\p{Lu}\p{Ll}{1,32})\.(\p{Lu}\p{Ll}{1,32})(?=$|[,\s;!?)·]|[.](?:\s|$))/u);
        if (joined) {
          const title=joined[1]+' '+joined[2];
          const keyName=title.normalize('NFD').replace(/\p{M}/gu,'');
          const next=at(b+joined[0].length);
          if (title===keyName && own(data.streets,keyName) && next!==undefined) {
            const verified=data.streets[keyName];
            decisions.push({...entry,reason:decision.reason});
            decisions.push({start:end,end:next,before:raw.slice(end,next),after:verified,
              action:'RESTORE',reason:'Nume confirmat în indexul stradal'});
            output+=verified;
            pos=next;
            while (i+1<ts.length && ts[i+1].a<b+joined[0].length) i++;
            continue;
          }
        }
      }
    }
    decisions.push({...entry,key,reason:decision.reason});
  }
  return {text:output+raw.slice(pos),decisions};
}