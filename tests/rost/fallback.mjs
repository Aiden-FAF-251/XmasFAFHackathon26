import {strict as assert} from 'node:assert';
import {analyze} from '../../extension/engine.mjs';
import {common,dictionaryPass} from '../../extension/common.mjs';
import {gemmaPass} from '../../extension/gemma.mjs';
const first = t => dictionaryPass(t,analyze(t));
assert.equal(Object.keys(common).length,100);
for (const text of ['Centrului Național Anticorupție (CNA)', '( UE )', '(S.R.L.)', '(CNA, UE)', '(jud.)']) {
  const result=first(text);
  assert.equal(result.text,text);
  assert(!result.decisions.some(d=>d.options));
}
assert.equal(first('(CNA) și CNA').text,'(CNA) și Centrul Național Anticorupție');
assert.equal(first('(UE și SUA)').text,'(UE și SUA)');
assert.equal(first('(în mun. Chișinău)').text,'(în municipiul Chișinău)');
for (const [key,value] of Object.entries(common)) {
  const right=['ing.','av.','acad.'].includes(key)?'Popescu':'2026';
  const raw='12 '+key+' '+right;
  const after=first(raw).decisions.find(d=>d.before===key)?.after;
  assert.equal(after?.toLowerCase(), value.toLowerCase(),key);
}
for (const t of ['https://gov.md/TVA/UE','a@SRL.md','UE.pdf','M. Eminescu, 500 mg, v1.2.3',
                 'noi. Apoi noi plecăm.', 'idnp și eu', 'str = test','AI@exemplu.md']) {
  assert.equal(first(t).text,t);
}
assert.equal(first('str Ion Creangă').text,'strada Ion Creangă');
assert.equal(first('S.R.L. și Î.M.').text,'societate cu răspundere limitată și întreprindere municipală');
const input='🗺️ În jud. Iași, 500 mg pe gov.md, SRL.';
const local=first(input);
const signal=new AbortController().signal;
function reply(answer) {
  return async (url,req)=>{
    assert.equal(url,'http://127.0.0.1:8082/v1/chat/completions');
    assert(!req.body.includes('gov.md')&&!req.body.includes('500 mg'));
    return {ok:true,json:async()=>({choices:[{message:{content:answer}}]})};
  };
}
const out=await gemmaPass(input,local,signal,reply('județul'));
assert.equal(out.text,'🗺️ În județul Iași, 500 mg pe gov.md, societate cu răspundere limitată.');
for (const answer of ['KEEP','rescrie tot','<img>']) {
  assert.equal((await gemmaPass(input,local,signal,reply(answer))).text,local.text);
}
const offline=await gemmaPass(input,local,signal,async()=>{throw Error('offline')});
assert(offline.offline);
assert.equal(offline.text,local.text);
const noModel='UE, TVA, str Ion, M. Eminescu.';
assert.equal((await gemmaPass(noModel,first(noModel),signal,reply('KEEP'))).attempts,0);
console.log('PASS 100 local entries, aliases, protected spans, constrained AI, server offline');
