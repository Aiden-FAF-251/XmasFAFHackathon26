import {strict as assert} from 'node:assert';
import {analyze} from '../../extension/engine.mjs';
const cases=[
  ['Contravine art. 9','Contravine articolului 9'],
  ['Corespunde alin. (3)','Corespunde alineatului (3)'],
  ['Nu contravin art. 2 și 3','Nu contravin art. 2 și 3'],
  ['în mun. Chișinău','în municipiul Chișinău'],
  ['Primăria mun. Chișinău','Primăria municipiului Chișinău'],
  ['În s. Florești','În satul Florești'],
  ['În s. XIX','În secolul XIX'],
  ['în sec. al XIX-lea','în secolul al XIX-lea'],
  ['în sec. Botanica','în sectorul Botanica'],
  ['R. Moldova','Republica Moldova'],
  ['Guvernul R. Moldova','Guvernul Republicii Moldova'],
  ['Pe str. M. Eminescu, nr. 5.','Pe strada M. Eminescu, numărul 5.'],
  ['str.Ion.Creanga.','strada Ion Creangă.'],
  ['str.Ion.Necunoscut','strada Ion.Necunoscut'],
  ['în r-nul Cahul','în raionul Cahul'],
  ['în centrul r-nului Cahul','în centrul raionului Cahul'],
  ['Conform art.96.','Conform articolului 96.'],
  ['conform art. 96 alin. (2) lit. b)','conform articolului 96 alineatul (2) litera b)'],
  ['Art. 4 și 5','Articolele 4 și 5'],
  ['nr. 5, 6 și 7','numerele 5, 6 și 7'],
  ['În baza art. 23','În baza articolului 23'],
  ['Pe şos. Hînceşti','Pe șoseaua Hînceşti'],
  ['Dna Popescu','Doamna Popescu'],
  ['Dnei Moraru','Doamnei Moraru'],
  ['Prof. Ana a fost numită.','Profesoara Ana a fost numită.'],
  ['Prof. Ion a fost numit.','Profesorul Ion a fost numit.'],
  ['În or. Orhei','În orașul Orhei'],
  ['aprox.10%', 'aproximativ 10%'],
  ['🗺️ I\u0302n mun.Chis\u0326inău','🗺️ I\u0302n municipiul Chis\u0326inău'],
  ['Adresa: str. Ion Creangă, bd. Dacia','Adresa: strada Ion Creangă, bulevardul Dacia'],
];
for (const x of [
  '500 mg, 1,2 mg/ml, 20 ml, 15 kg','v2.0, v1.2.3, 100.000.','https://exemplu.md/art.3; www.gov.md/str.Ion.Creanga.',
  'a@art.3.com str.Ion@domeniu.md', 'art.3.pdf, str.Ion.Creanga.docx','M. Eminescu și R. Popescu.',
  'M. Ionescu, S. Florești, A. B. C.', 's. Necunoscut', 'S.R.L. și Î.M.', 'prof. Ion Lupu',
  'dr. Maria', 'Discuția a fost despre art. modernă.', 'În 30 sec. XX proiecte.',
  '30 sec.', 'm. 7', 'SUA, DNA Popescu', 'în s. Chișinău','în com. Necunoscut',
  'nr. 022 222 333', 'nr.\n5', 'Conform art. 4 și 5', 'în str. Gibraltar',
  'Iași și Chişinău, fără prescurtări.', '😃'.repeat(600), 'a'.repeat(30000), ''
]) cases.push([x,x]);
for (const [text,expected] of cases) {
  const result=analyze(text);
  assert.equal(result.text,expected,text.slice(0,90));
  let previous=0, replay='';
  for (const d of result.decisions) {
    assert.ok(d.start>=previous && d.end>d.start);
    assert.equal(text.slice(d.start,d.end),d.before);
    replay+=text.slice(previous,d.start)+(d.after??d.before)+(d.glue?' ':'');
    previous=d.end;
  }
  assert.equal(replay+text.slice(previous),expected);
}
const check=(s)=>analyze(s).decisions.find(x=>x.morph).morph;
assert.deepEqual(check('art. 3').genders,['N']);
assert.equal(check('art. 3').features[3],'M');
assert.equal(check('art. 3 și 4').features[3],'F');
assert.deepEqual(check('sec. XXI').genders.sort(),['M','N']);
assert.throws(()=>analyze('x'.repeat(32001)),RangeError);
console.log('PASS',cases.length,'input/output cases, boundaries, agreement and length limit');