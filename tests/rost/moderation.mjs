import assert from 'node:assert/strict';
const {processText}=await import('../../extension/modes.mjs');
const groups={
 ro:'pulă pula pulii pulile pulău pulele pizdă pizdele pizdii muie muistă muiștilor fut fuți futut futai futu-ți fut-o căcat căcatul căcați curvă curve curvelor târfelor pișat pizdo coaie plm mă-ta-n-pizdă',
 ru:'хуй хуя хуем хуёвый хуйня хуйню нехуй нахуй похуй охуеть охуел охуевший ахуенно пизда пиздец пиздос пиздеть пиздишь пизданул пиздёж блять блядь бля блядина ёбаный ебаная ебать ебало еблан заебал заебали заебись отъебись долбоёб долбоебы сука суки сукин мудак мудаки говно говна дерьмо жопу шлюха уёбок пидор пидорас гандон дрочить',
 latin:'blyat bliat nahui nahuy pohui pizdets pizdec suka syka xuy hui ebati zaebal fuck fucked fucking fucker shit bullshit asshole bitch motherfucker dickhead',
 disguised:'ПИЗДЕЕЕЦ бляяяять х.у.й х*й х_у_й xуй хyй пиздa п1здец п**да п!зда бл@ть еб@ть сук@ п​изда p.u.l.a p*u*l*a p.u.la pu_lă p#la p**a m u i e'.split(' ').slice(0,-4).concat(['m u i e','х у й','p u l ă','f*ck','sh1t','f.u.c.k','pizd@','pizdă!','х-у-й','бл***ь'])
};
const safe='страх страхуй подстрахуй застрахуй психуй хулиган кухня хижина хлеб учеба учебник мебель ноябрь рубля корабля бляха бляшка оскорбление команда мандат мандарин употреблять семена сук сукно страховка суккулент собака собаки хлебало Chișinău computere facultate facultății document municipiu populație popular pulație calculat cutie curat curent scurt curs succes cum pisică pisicărie pișcot cacao cacaotier piatră sport sportiv pulover puls premiu pui fui căci casă masa hartă cocor UE CNA PLM2024 exemplu.ro https://ex.md/хуй muie@example.org fuck.pdf 500mg class assignment assistant Scunthorpe analysis cockpit dickens shitake shell button grape'.split(' ');
const filter=(s,mode={})=>processText(s,{filter:true,abbr:true,...mode});
const flagged=s=>filter(s).decisions.some(d=>d.action==='FILTER');
let n=0,k=0;
for(const [name,list] of Object.entries(groups)){
  const samples=typeof list==='string'?list.split(' '):list;
  const misses=samples.filter(w=>!flagged(w));
  console.log(name,samples.length-misses.length,'/',samples.length,'missed',misses.join(' '));
  n+=samples.length;k+=samples.length-misses.length;
}
const fp=safe.filter(flagged);
console.log('total',k,'/',n,'false positives',fp.length,'/',safe.length,fp);
const extra='долбоёбами мудаками гандонов пиздоболом хуесосам еблану ебаного хуёвых пидорами охуенному пиздатыми пиздюков обосрался выебали доебались muistuLui labagiilor găozarilor p!zdă мyдaк'.split(' ');
console.log('extra variants',extra.filter(flagged).length,'/',extra.length,'missed',extra.filter(w=>!flagged(w)).join(' '));
const checkVariants=['хУйНёЙ','долбоёбов','гандонами','долбоебский','заебалась','пиздосом','пиздоболов','сукиной','ёбаному','охуевшими','отъебался','разъебали','съебались','б.л.я.д.ь','fuuuuuck','p1zdă','căcăciosului','mu1st','f.u.t.u.t','labagiule','b!tch','п-и-з-д-е-ц','p1zdec','нах*й'];
const control=['Fără curent electric','am nevoie de ajutor','studiile facultății','un curs de limba română','Eu aș vrea cacao','the assignment','glass house','cocktail party','free shipping','red button','assistant professor','бляшка на ремне','Мандат депутата','корабли в порту','страхуй машину','потреблять продукты','подстрахуй меня','сукно для стола','психуй сколько хочешь','вот учебник','два рубля','команда работает','Кухня на заказ','три мандарина'];
console.log('additional checks',checkVariants.filter(flagged).length,'/',checkVariants.length,'missed',checkVariants.filter(w=>!flagged(w)).join(' '),'FP',control.filter(flagged).length,'/',control.length,control.filter(flagged));
if(!process.argv.includes('--report')){
  assert.equal(extra.filter(flagged).length,extra.length);
  assert.deepEqual(control.filter(flagged),[]);
  assert.equal(checkVariants.filter(flagged).length,checkVariants.length);
  for (const sample of ['A.S. Popescu','aș vrea','The learning curve is steep','Aujourd’hui','PLM systems','Pula, Croatia']) assert.equal(flagged(sample),false,sample);
  assert.equal(filter('m u i e p**a х у й х-у-й ёб', {abbr:false}).text,Array(5).fill('[cenzurat]').join(' '));
  assert.equal(k,n);assert.deepEqual(fp,[]);
  assert.equal(filter('🙂 Pe str. Ion, сука și p.u.l.a! (CNA)').text,'🙂 Pe strada Ion, [cenzurat] și [cenzurat]! (CNA)');
  assert.equal(filter('блять!',{skip:true}).text,'!');
  assert.equal(filter('хуя',{filter:false}).text,'хуя');
}
