// 100 curated additions. Spelling variants do not inflate this count.
export const common = {
  "UE": "Uniunea Europeană",
  "SUA": "Statele Unite ale Americii",
  "NATO": "Organizația Tratatului Atlanticului de Nord",
  "ONU": "Organizația Națiunilor Unite",
  "OSCE": "Organizația pentru Securitate și Cooperare în Europa",
  "OMS": "Organizația Mondială a Sănătății",
  "FMI": "Fondul Monetar Internațional",
  "BERD": "Banca Europeană pentru Reconstrucție și Dezvoltare",
  "BEI": "Banca Europeană de Investiții",
  "CEDO": "Curtea Europeană a Drepturilor Omului",
  "RM": "Republica Moldova",
  "UTA": "unitatea teritorială autonomă",
  "ANRE": "Agenția Națională pentru Reglementare în Energetică",
  "ANSA": "Agenția Națională pentru Siguranța Alimentelor",
  "ANSP": "Agenția Națională pentru Sănătate Publică",
  "ANOFM": "Agenția Națională pentru Ocuparea Forței de Muncă",
  "ASP": "Agenția Servicii Publice",
  "AGE": "Agenția de Guvernare Electronică",
  "APP": "Agenția Proprietății Publice",
  "BNM": "Banca Națională a Moldovei",
  "CEC": "Comisia Electorală Centrală",
  "CNA": "Centrul Național Anticorupție",
  "CSM": "Consiliul Superior al Magistraturii",
  "CSJ": "Curtea Supremă de Justiție",
  "SIS": "Serviciul de Informații și Securitate",
  "IGP": "Inspectoratul General al Poliției",
  "IGSU": "Inspectoratul General pentru Situații de Urgență",
  "MAI": "Ministerul Afacerilor Interne",
  "MAE": "Ministerul Afacerilor Externe",
  "MEC": "Ministerul Educației și Cercetării",
  "CNAS": "Casa Națională de Asigurări Sociale",
  "CNAM": "Compania Națională de Asigurări în Medicină",
  "SFS": "Serviciul Fiscal de Stat",
  "CFM": "Calea Ferată din Moldova",
  "USM": "Universitatea de Stat din Moldova",
  "UTM": "Universitatea Tehnică a Moldovei",
  "USMF": "Universitatea de Stat de Medicină și Farmacie",
  "ASEM": "Academia de Studii Economice din Moldova",
  "PCCOCS": "Procuratura pentru Combaterea Criminalității Organizate și Cauze Speciale",
  "PSRM": "Partidul Socialiștilor din Republica Moldova",
  "SRL": "societate cu răspundere limitată",
  "SA": "societate pe acțiuni",
  "ÎS": "întreprindere de stat",
  "ÎM": "întreprindere municipală",
  "ÎI": "întreprindere individuală",
  "ONG": "organizație neguvernamentală",
  "IMM": "întreprinderi mici și mijlocii",
  "IDNP": "număr de identificare de stat al persoanei fizice",
  "IDNO": "număr de identificare de stat al persoanei juridice",
  "IBAN": "număr internațional de cont bancar",
  "TVA": "taxa pe valoarea adăugată",
  "PIB": "produsul intern brut",
  "MDL": "lei moldovenești",
  "EUR": "euro",
  "USD": "dolari americani",
  "RON": "lei românești",
  "TV": "televiziune",
  "IT": "tehnologia informației",
  "AI": "inteligență artificială",
  "SMS": "mesaj text",
  "GPS": "sistem de poziționare globală",
  "PDF": "format de document portabil",
  "HG": "hotărârea Guvernului",
  "MO": "Monitorul Oficial",
  "Dvs.": "dumneavoastră",
  "PAS": "Partidul Acțiune și Solidaritate",
  "etc.": "et cetera",
  "ș.a.": "și altele",
  "ș.a.m.d.": "și așa mai departe",
  "n.r.": "nota redacției",
  "d.p.d.v.": "din punct de vedere",
  "de ex.": "de exemplu",
  "cf.": "conform",
  "ex.": "exemplu",
  "tel.": "telefon",
  "mob.": "mobil",
  "bl.": "blocul",
  "ap.": "apartamentul",
  "et.": "etajul",
  "sc.": "scara",
  "fig.": "figura",
  "tab.": "tabelul",
  "buc.": "bucăți",
  "mil.": "milioane",
  "mld.": "miliarde",
  "max.": "maximum",
  "univ.": "universitar",
  "ing.": "inginer",
  "av.": "avocat",
  "acad.": "academician",
  "ian.": "ianuarie",
  "febr.": "februarie",
  "apr.": "aprilie",
  "iun.": "iunie",
  "iul.": "iulie",
  "aug.": "august",
  "sept.": "septembrie",
  "oct.": "octombrie",
  "noi.": "noiembrie",
  "dec.": "decembrie"
};

const aliases100 = new Map();
const addSpelling = (form,key) => aliases100.set(form,key);
for (const key of Object.keys(common)) {
  addSpelling(key,key);
  if (/^[A-ZÎ]{2,5}$/u.test(key)) addSpelling([...key].join('.')+'.',key);
  if (key.includes('ș')) addSpelling(key.replaceAll('ș','ş'),key);
  if (key.includes('.')) addSpelling(key[0].toUpperCase()+key.slice(1),key);
}
addSpelling('dvs.','Dvs.');
addSpelling('nov.','noi.');
addSpelling('str','str.');
addSpelling('Str','str.');
addSpelling('mun','mun.');
addSpelling('Mun','mun.');
const later = {
  'jud.':['județul','județului'], 'int.':['interior','internațional'],
  'min.':['minute','minimum','ministrul'], 'pr.':['preotul','principal'],
  'p.':['pagina','punctul','pentru'], 'm.':['metri','milioane'],
  'dr.':['doctor','dreapta'], 'or.':['orașul','orașului'],
  's.':['satul','secolul'], 'sec.':['secunde','sectorul','secolul'],
  'sc.':['scara','școala'], 'ed.':['editura','ediția'],
  'prof.':['profesorul','profesoara'], 'col.':['colonel','coloana'],
  'loc.':['localitatea','locuitori'], 'supl.':['supliment','suplimentar']
};
for (const key of Object.keys(later)) {
  addSpelling(key,key);
  if (key.length>2) addSpelling(key[0].toUpperCase()+key.slice(1),key);
}
const forms100 = [...aliases100.keys()].sort((a,b)=>b.length-a.length)
  .map(s=>s.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('|');
const lookup100 = new RegExp('(?<![\\p{L}\\p{N}_@./\\\\-])(?:'+forms100+')(?![\\p{L}\\p{N}_@/\\\\-])','gu');
const months = new Set('ian. febr. apr. iun. iul. aug. sept. oct. noi. dec.'.split(' '));
const money = new Set(['USD','RON','EUR','MDL']);

function localForm(key,raw,left,right) {
  const next=right.trimStart();
  if (key==='str.' || key==='mun.') {
    if (!/^\p{Lu}/u.test(next) && (left.trim() || next)) return;
    const genitive=/(?:primăria|primăriei|centrul|numele|denumirea|intersecția|capătul)\s*$/iu.test(left);
    return key==='str.' ? (genitive?'străzii':'strada') : (genitive?'municipiului':'municipiul');
  }
  if (!Object.hasOwn(common,key)) return;
  if (months.has(key) && !/(?:^|\s)\d{1,2}\s*$/u.test(left) && !/^\d{4}\b/u.test(next)) return;
  if (['bl.','ap.','et.','sc.','fig.','tab.','HG','MO'].includes(key) && !/^(?:nr\.\s*)?[\dIVX]+|^[A-Z]\b/u.test(next)) return;
  if (['mil.','mld.','buc.'].includes(key) && !/\d\s*$/u.test(left)) return;
  if (['max.','mob.','tel.'].includes(key) && !/^[:+]?\s*\+?\d/u.test(next)) return;
  if (['ing.','av.','acad.'].includes(key) && !/^\p{Lu}/u.test(next)) return;
  if (money.has(key)) {
    const n=left.match(/(?:^|\s)(\d+)\s*$/u)?.[1];
    if (n==='1') return {MDL:'leu moldovenesc',USD:'dolar american',RON:'leu românesc',EUR:'euro'}[key];
    if (n && Number(n)>=20 && (Number(n)%100===0 || Number(n)%100>=20)) return 'de '+common[key];
  }
  if (/(?:^|\s)(?:al|a|ale|ai|din cadrul|membru al|președintele|guvernul|parlamentul|aderarea la nivelul)\s*$/iu.test(left)) {
    if (key==='UE') return 'Uniunii Europene';
    if (key==='RM') return 'Republicii Moldova';
  }
  return common[key];
}

export function renderDecisions(text,decisions) {
  let pos=0, result='';
  for (const d of decisions) {
    if (d.start<pos || d.before!==text.slice(d.start,d.end)) throw Error('Invalid interval');
    result+=text.slice(pos,d.start)+(d.after??d.before)+(d.glue?' ':'');
    pos=d.end;
  }
  return {text:result+text.slice(pos),decisions};
}

export function dictionaryPass(text,base) {
  // A parenthesized short label usually repeats the preceding full name.
  // Keep the label itself, but still process prose such as "(vezi art. 3)".
  const labels=text.matchAll(/\(\s*\p{L}[\p{L}\d.-]*(?:(?:\s*[,;/]\s*|\s+(?:și|şi|si)\s+)\p{L}[\p{L}\d.-]*)*\s*\)/gu);
  let label=labels.next().value;
  const original=base.decisions;
  const decisions=[];
  let i=0;
  for (const match of text.matchAll(lookup100)) {
    const before=match[0], start=match.index, end=start+before.length;
    while (label && label.index+label[0].length<=start) label=labels.next().value;
    if (label && label.index<start && end<label.index+label[0].length) continue;
    while (original[i]?.end<=start) decisions.push(original[i++]);
    const old=original[i];
    if (old?.start<start) continue;
    let j=i;
    while (original[j]?.start<end) j++;
    const overlap=original.slice(i,j);
    if (overlap.some(d=>d.end>end || d.action!=='KEEP' || d.reason==='Fragment protejat' ||
          (d.start===start && ['Limite incerte','Inițială'].includes(d.reason)))) continue;
    const left=text.slice(Math.max(0,start-110),start), right=text.slice(end,end+110);
    if (/^[^\s]*@/u.test(right) || /^\.[\p{L}\d]/u.test(right)) continue;
    const key=aliases100.get(before);
    let after=localForm(key,before,left,right);
    let candidates=later[key];
    if (key==='jud.' || key==='or.') {
      // A standalone list coordinated with a bare acronym has no genitive governor.
      if (/^\s*[A-ZĂÂÎȘȚ]{2,6}\s+(?:și|şi|si)\s*$/u.test(left)) candidates=candidates.slice(0,1);
      if (/(?:^|[^\p{L}])(?:în|in|din|spre|prin|la|pentru|pe)\s*$/iu.test(left)) candidates=candidates.slice(0,1);
      if (/(?:^|[^\p{L}])(?:al|ale|ai|centrul|primăria|primarul|consiliul)\s*$/iu.test(left)) candidates=candidates.slice(1);
    }
    if (!after && !candidates) continue;
    i=j;
    const entry={start,end,before,key};
    if (after) {
      if (/^\p{Lu}\p{Ll}/u.test(before)) after=after[0].toUpperCase()+after.slice(1);
      decisions.push({...entry,action:'EXPAND',after,reason:'Dicționar local'});
    } else {
      const safe=key!=='prof.' && !/^[\r\n]/u.test(right) && (left.trim() || right.trim());
      decisions.push({...entry,action:'KEEP',reason:overlap[0]?.reason??'Sens incert',options:safe?candidates:undefined});
    }
  }
  decisions.push(...original.slice(i));
  return renderDecisions(text,decisions);
}
