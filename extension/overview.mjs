import {reduceDocument} from './backend-client.js';
import {announceSpeaking,onOtherPageSpeaking} from './one-voice.js';
import {processText} from './modes.mjs';
const byId=id=>document.getElementById(id);
const voice=byId('voice'), state=byId('state'), retry=byId('retry');
let data, active, fullMode=false, turn=0;
const full=byId('full');
const question='Descrie pagina în cel mult patru propoziții scurte. Include scopul, informațiile importante, restricțiile și acțiunile disponibile. Imaginea arată doar zona vizibilă.';
onOtherPageSpeaking(()=>voice.pause());
voice.addEventListener('play',announceSpeaking);
byId('close').onclick=()=>window.close();
async function post(path,body,seconds) {
  const start=Date.now();
  const controller=active=new AbortController();
  const elapsed=byId('elapsed');
  const tick=()=>elapsed.textContent=Math.floor((Date.now()-start)/1000)+' s / '+seconds+' s';
  tick();
  const clock=setInterval(tick,1000);
  const timeout=setTimeout(()=>controller.abort(),seconds*1000);
  try {
    const res=await fetch('http://127.0.0.1:8000/api/'+path,{
      method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    if (!res.ok) throw Error('API '+res.status);
    return await (path==='ask'||path==='prepare'?res.json():res.blob());
  } finally {
    clearTimeout(timeout);
    clearInterval(clock);
    if(active===controller){elapsed.textContent='';active=null;}
  }
}
async function run() {
  const current=++turn;
  active?.abort();
  retry.hidden=true;
  full.hidden=fullMode || !data.fullText;
  voice.pause();
  if(voice.src) {URL.revokeObjectURL(voice.src);voice.removeAttribute('src');voice.hidden=true;}
  state.textContent='Gemma pregătește descrierea…';
  try {
    const text=fullMode ? await reduceDocument(data.fullText,question,
      (page_text,question)=>post('ask',{page_text,question,mode:data.mode},60),
      message=>{state.textContent=message;}) : data.page_text;
    state.textContent='Pregătesc descrierea…';
    const response=await post('ask',{
      page_text:text, mode:data.mode, question,
      image_base64:data.screenshot?'data:image/jpeg;base64,'+data.screenshot:undefined
    },60);
    if(current!==turn) return;
    const displayAnswer=processText(response.answer,{
      abbr:false,filter:data.mode!=='off',skip:data.mode==='skip'
    }).text;
    if (!displayAnswer?.trim()) throw Error('empty');
    byId('description').textContent=displayAnswer;
    if (fullMode) byId('source').textContent='Rezumat din toate fragmentele paginii.';
    state.textContent='Pregătesc vocea locală…';
    let spokenAnswer=displayAnswer;
    try {
      const prepared=await post('prepare',{text:displayAnswer,filter_bad_words:data.mode!=='off'},15);
      const normalized=(prepared?.chunks||[]).map(c=>c.normalized).filter(Boolean).join(' ');
      if (normalized) spokenAnswer=normalized;
    } catch {
      spokenAnswer=processText(displayAnswer,{abbr:true,filter:data.mode!=='off',skip:data.mode==='skip'}).text||displayAnswer;
    }
    if(current!==turn) return;
    try {
      voice.src=URL.createObjectURL(await post('speak',{text:spokenAnswer.slice(0,5000)},20));
      voice.hidden=false;
      state.textContent='Descriere pregătită.';
      try {await voice.play();}
      catch {state.textContent='Apasă Redare pentru a asculta.';voice.focus();}
    } catch {if(current!==turn)return;state.textContent='Vocea Piper nu este disponibilă. Descrierea este afișată mai jos.';}
  } catch (e) {
    if(current!==turn)return;
    state.textContent=e.name==='AbortError'?'Gemma nu a răspuns în 60 de secunde. Încearcă din nou.':
      'Nu pot genera descrierea. Verifică serverul local de pe portul 8000 și Gemma 4.';
    retry.hidden=false;
  }
}
retry.onclick=run;
full.onclick=()=>{fullMode=true;run();};
window.addEventListener('pagehide',()=>{active?.abort();if(voice.src) URL.revokeObjectURL(voice.src);});
async function load() {
  const key=location.hash.slice(1);
  if (!/^overview-[\da-f-]{36}$/.test(key)) return;
  const item=(await chrome.storage.session.get(key))[key];
  await chrome.storage.session.remove(key);
  return item;
}
let timer;
try {
  const item=await Promise.race([load(),new Promise((_,reject)=>{timer=setTimeout(reject,5000);})]);
  if (!item) {
    state.textContent='Descrierea a expirat. Revino la pagină și apasă din nou Descrie.';
  } else {
    const {sampled,...payload}=item;
    data=payload;
    const preview=processText(payload.page_text.slice(0,600),{
      abbr:false,filter:payload.mode!=='off',skip:payload.mode==='skip'
    }).text;
    if (preview.trim()) byId('description').textContent='Fragment din pagină · '+preview;
    byId('source').textContent=(sampled?'Selecție din pagina lungă':'Textul paginii')+
      (data.screenshot?' și imaginea zonei vizibile.':' fără captură de ecran.');
    void run();
  }
} catch {state.textContent='Nu pot accesa datele paginii. Reîncarcă Rost și încearcă din nou.';}
finally {clearTimeout(timer);}
