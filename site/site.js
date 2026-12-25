import {count,load,passages,score} from './detector.ts';
import measured from './measured.json';

const $=id=>document.getElementById(id),TESTS=measured.tests;

/* ---------- The crowd ---------- */
let crowd=[],pool=[],spots=[],R=3;
const S={text:'',about:'',sample:'',pick:0,kind:'any',prior:50,guess:false,edit:false,shown:4};
let parts=[];
const nearest=(v,k=100)=>pool.map(r=>[Math.abs(r.v-v),r]).sort((a,b)=>a[0]-b[0]).slice(0,k).map(x=>x[1]);
const chance=(ai,p=S.prior/100)=>{const a=(ai+.5)*p,h=(100-ai+.5)*(1-p);return a/(a+h)};
const side=c=>c>=.95?'ai':c<=.05?'person':'grey';
/* The ends of the scale are squeezed a little, so the crowd fits without piling up at the edges. */
const LO=-13,HI=13,squeeze=v=>v/(1+Math.abs(v)/9),END=squeeze(HI),X=v=>(squeeze(Math.min(HI,Math.max(LO,v)))+END)/(2*END);
/* How many of the 100 nearest are AI, at any point on the scale. The pool is sorted, so the window slides. */
function countAt(v){let lo=0,hi=pool.length;while(lo<hi){const m=lo+hi>>1;pool[m].v<v?lo=m+1:hi=m}let a=lo-1,b=lo,ai=0;for(let k=0;k<100;k++){const L=a>=0?v-pool[a].v:1e9,Q=b<pool.length?pool[b].v-v:1e9;ai+=L<=Q?pool[a--].ai:pool[b++].ai}return ai}
function zone(){let a=null,b=null;for(let v=LO;v<=HI;v+=.05)if(side(chance(countAt(v)))==='grey'){a??=v;b=v}return a===null?null:[a,b]}

const cv=$('dots'),cx=cv.getContext('2d');
function layout(){
  const w=cv.clientWidth,h=cv.clientHeight,d=Math.min(devicePixelRatio||1,2);cv.width=w*d;cv.height=h*d;cx.setTransform(d,0,0,d,0,0);
  const room=h-64;
  for(R=3.6;R>1;R-=.15){
    const cw=2*R+.6,cols=Math.floor(w/cw),bins=Array.from({length:cols},()=>[]);
    for(const r of pool)bins[Math.min(cols-1,Math.floor(X(r.v)*cols))].push(r);
    if(Math.max(...bins.map(b=>b.length))*cw<=room){spots=[];bins.forEach((b,i)=>{
      /* a fixed shuffle, so neither colour always sits on top */
      b.sort((p,q)=>p.mixer-q.mixer);
      b.forEach((r,j)=>spots.push({r,x:(i+.5)*(w/cols),y:h/2+18+(j-(b.length-1)/2)*cw}))});break}
  }
}
function draw(){
  const w=cv.clientWidth,h=cv.clientHeight,z=zone();cx.clearRect(0,0,w,h);
  if(z){cx.fillStyle=getComputedStyle($('zoneInk')).color;const a=X(z[0])*w,b=X(z[1])*w;cx.fillRect(a,0,b-a,h);const c=Math.min(w-190,Math.max(190,(a+b)/2));$('zoneName').style.left=(w<560?w/2:c)+'px'}
  $('zoneName').hidden=!z;
  const p=parts.filter(x=>x.ok)[S.pick],near=p&&!S.edit?new Set(nearest(p.v)):null;
  for(const s of spots){cx.globalAlpha=!near||near.has(s.r)?1:.34;cx.fillStyle=s.r.ai?'#1fb1c7':'#e5533d';cx.beginPath();cx.arc(s.x,s.y,R,0,7);cx.fill()}
  cx.globalAlpha=1;
}
function pins(){
  const box=$('pins'),ok=parts.filter(p=>p.ok),w=cv.clientWidth;
  while(box.children.length>ok.length)box.lastChild.remove();
  while(box.children.length<ok.length){const b=document.createElement('button');b.type='button';const i=box.children.length;b.textContent=i+1;b.onclick=()=>choose(i);box.append(b)}
  /* keep pins 40px apart, in order of score */
  const o=ok.map((p,i)=>({i,x:X(p.v)*w-18})).sort((a,b)=>a.x-b.x);
  o.forEach((p,k)=>{if(k)p.x=Math.max(p.x,o[k-1].x+40)});
  for(let k=o.length-1;k>=0;k--)o[k].x=Math.min(o[k].x,k===o.length-1?w-36:o[k+1].x-40);
  for(const p of o)p.off=Math.abs(p.x+18-X(ok[p.i].v)*w)>7;
  const tight=o.length*40>w;box.style.height=tight?'0':'';
  for(const p of o){const b=box.children[p.i];b.hidden=tight;b.classList.toggle('off',p.off);b.style.transform=`translate(${Math.max(0,p.x)}px,8px)`;b.setAttribute('aria-pressed',p.i===S.pick);b.setAttribute('aria-label',`Passage ${p.i+1}, ${words(ok[p.i])}`)}
}
const words=p=>({ai:'reads like AI',person:'reads like people',grey:'grey zone'})[side(chance(p.count))];

/* ---------- Your text ---------- */
const mix=(p,k)=>{const f=[229,83,61],t=[31,177,199];return`rgb(${f.map((x,i)=>Math.round(x+(t[i]-x)*p)).join(' ')} / ${k})`};
/* On a phone the answer opens under the passage you tapped. */
const slim=matchMedia('(max-width:860px)'),column=$('panel').parentNode;
function place(){const b=$('read').querySelectorAll('button[data-n]')[S.pick];slim.matches&&b?b.after($('panel')):column.append($('panel'))}
slim.addEventListener('change',place);
function reader(){
  column.append($('panel'));
  const box=$('read');box.replaceChildren();let i=0;
  for(const p of parts){
    if(!p.ok){const d=document.createElement('p');d.className='rest';d.textContent=p.text.trim();d.title='Too short, or one long sentence, so not checked';box.append(d);continue}
    const n=i++,b=document.createElement('button'),t=document.createElement('b'),s=document.createElement('span');
    b.type='button';b.dataset.n=n;t.textContent=n+1;s.textContent=p.text.trim();b.append(t,s);{const c=p.count/100,g=side(chance(p.count))==='grey';b.style.background=mix(g?.5+(c-.5)*.3:c,g?.26:.24)}b.setAttribute('aria-pressed',n===S.pick);b.onclick=()=>choose(n);box.append(b);
  }
}
function panel(){
  const ok=parts.filter(p=>p.ok),p=ok[S.pick];if(!p)return;
  const c=chance(p.count),w=side(c),near=nearest(p.v),pct=Math.round(c*100),q=pct<1?'under 1':pct>99?'over 99':pct;
  $('verdict').textContent={grey:`Passage ${S.pick+1} is in the grey zone`,ai:`Passage ${S.pick+1} reads like AI`,person:`Passage ${S.pick+1} reads like a person`}[w];
  const[a,b]=$('hundred').children;a.style.width=100-p.count+'%';b.style.width=p.count+'%';
  $('nPeople').textContent=`${100-p.count} by people`;$('nAi').textContent=`${p.count} by AI`;
  $('say').textContent=`Of the 100 texts that score closest, ${p.count===0?'none was':p.count===1?'1 was':p.count+' were'} written by AI. `+(S.prior===50?'':`With your starting guess of ${S.prior} in 100, that makes the chance of AI ${q} in 100. `)+{grey:side(chance(p.count,.5))==='grey'?'People and AI both write like this, so the score can’t tell you which it was.':'The text leans one way and your starting guess leans the other, so the answer stays open.',ai:'That is a strong sign, not proof. A few people write here too.',person:'AI can still write like this. In our tests about 1 in 200 AI passages did.'}[w];
  list(near);
}
let mark={right:0,all:0};
function list(near){
  const readable=near.filter(r=>r.text),ppl=readable.filter(r=>!r.ai),ais=readable.filter(r=>r.ai),half=S.shown/2;
  const nP=Math.min(ppl.length,Math.max(half,S.shown-ais.length)),nA=Math.min(ais.length,S.shown-nP);
  const L=[...ppl.slice(0,nP),...ais.slice(0,nA)].sort((a,b)=>a.mixer-b.mixer);
  $('near').replaceChildren(...L.map(r=>{
    const li=document.createElement('li'),t=document.createElement('p'),d=document.createElement('div');t.textContent=r.text;
    const reveal=g=>{li.className=r.ai?'a':'p';const i=document.createElement('span'),b=document.createElement('b'),s=document.createElement('span');i.className='dot';b.textContent=(g===undefined?'':g===r.ai?'Right. ':'No. ')+(r.ai?r.by:'A person');s.textContent=r.kind+'. '+(r.src||'');d.replaceChildren(i,b,s)};
    if(S.guess){for(const[n,v]of[['A person',0],['AI',1]]){const b=document.createElement('button');b.type='button';b.textContent=n;b.onclick=()=>{mark.all++;mark.right+=v===r.ai;$('tally').textContent=`${mark.right} right out of ${mark.all}`;reveal(v)};d.append(b)}}else reveal();
    li.append(t,d);return li}));
  $('tally').hidden=!S.guess;$('more').hidden=nP>=ppl.length&&nA>=ais.length;
  const gone=near.length-readable.length;$('hiddenNote').textContent=gone?`${gone} of the 100 can’t be shown, because their licences don’t allow it. All ${gone} were written by people.`:'';
}
function choose(i){const tap=$('read').querySelectorAll('button[data-n]')[i],top=tap?.getBoundingClientRect().top;S.pick=i;S.shown=4;mark={right:0,all:0};$('tally').textContent='Who wrote each one?';for(const[n,b]of[...$('read').querySelectorAll('button[data-n]')].entries())b.setAttribute('aria-pressed',n===i);draw();pins();panel();place();if(tap&&document.activeElement===tap)scrollBy({top:tap.getBoundingClientRect().top-top,behavior:'instant'})}
function check(text){
  parts=passages(text);for(const p of parts)if(p.ok){p.v=score(p.text);p.count=countAt(p.v)}
  return parts.some(p=>p.ok);
}
function show(){
  $('editor').hidden=!S.edit;$('reader').hidden=S.edit;$('panel').hidden=S.edit;$('about').textContent=S.about;
  for(const b of $('samples').children)b.setAttribute('aria-pressed',S.edit?b.id==='own':b.id==='s-'+S.sample||(b.id==='own'&&!S.sample));
  if(S.edit)parts=[];else{check(S.text);reader()}
  if(S.edit){draw();pins()}else choose(Math.min(S.pick,Math.max(0,parts.filter(p=>p.ok).length-1)));
}
function setPool(){pool=S.kind==='any'?crowd:crowd.filter(r=>r.pool===S.kind);layout()}
const priorText=()=>{$('priorText').textContent=`Before reading it: ${S.prior} in 100 texts like this are AI`};

/* ---------- Controls ---------- */
$('kind').onchange=e=>{S.kind=e.target.value;setPool();show()};
$('prior').oninput=e=>{S.prior=+e.target.value;priorText();draw();pins();if(!S.edit){reader();panel();place()}};
$('hide').onclick=()=>{S.guess=!S.guess;$('hide').setAttribute('aria-pressed',S.guess);$('hide').textContent=S.guess?'Show the authors':'Hide the authors and guess';mark={right:0,all:0};$('tally').textContent='Who wrote each one?';panel()};
$('more').onclick=()=>{S.shown+=4;panel()};
$('go').onclick=()=>{
  const t=$('draft').value,n=count(t),say=m=>{$('problem').textContent=m};
  if(n<100)return say(n?`Add ${100-n} more ${100-n===1?'word':'words'}. Under 100 there is too little to go on.`:'Paste some writing first.');
  const common=(t.toLowerCase().match(/\b(the|of|and|to|a|in|is|it|that|was|for|i)\b/g)||[]).length/n;
  if(common<.1)return say('This doesn’t look like English prose. The detector only knows English.');
  if(!check(t))return say('This needs full stops. The detector reads whole sentences, 100 words at a time.');
  say('');Object.assign(S,{text:t,sample:'',about:'Your text. It has not left this page.',edit:false,pick:0});show();
};
const pop=$('pop');
const at=e=>{const b=cv.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top;let best=null,d=(R+9)**2;for(const s of spots){const q=(s.x-x)**2+(s.y-y)**2;if(q<d){d=q;best=s}}return best};
let last=null;
function peek(s){
  if(s===last)return;last=s;pop.hidden=!s;if(!s)return;
  const h=document.createElement('b'),p=document.createElement('p');h.textContent=(s.r.ai?s.r.by:'A person')+'. '+s.r.kind;h.style.color=`var(--${s.r.ai?'ai':'person'}-ink)`;
  p.textContent=s.r.text?s.r.text.split(' ').slice(0,45).join(' ')+' …':'Text not shown. Its licence doesn’t allow it.';pop.replaceChildren(h,p);
  const w=cv.clientWidth,pw=pop.offsetWidth;pop.style.left=Math.min(w-pw,Math.max(0,s.x-pw/2))+'px';pop.style.top=s.y+R+10+'px';
}
cv.addEventListener('pointermove',e=>{if(e.pointerType==='mouse')peek(at(e))});
cv.addEventListener('pointerleave',()=>peek(null));
cv.addEventListener('click',e=>peek(at(e)));
addEventListener('keydown',e=>{if(e.key==='Escape')peek(null)});

/* ---------- The test ---------- */
const row=r=>{const c=[r.human,r.grey,r.ai];return`<div class="row"><div><span>${r.name}</span><span>${r.n.toLocaleString('en')}</span></div><p role="img" aria-label="${c.map((x,i)=>Math.round(x)+'% '+['reads like people','grey','reads like AI'][i]).join(', ')}">${c.map(x=>`<i data-w="${x}">${x>=9?Math.round(x)+'%':''}</i>`).join('')}</p></div>`};
const[H,A]=TESTS.all;
$('big').innerHTML=[[H.ai.toFixed(1)+'%',`of passages by people landed on the AI side, and none by non-native writers`],[Math.round(A.ai)+'%','of passages by AI landed there, most of them written in 2023'],['0 of 12','passages written by Claude Opus 5.6 in December 2026 landed there']].map(([a,b])=>`<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
$('rows').innerHTML=[['Written by people',TESTS.people],['Written by AI',TESTS.ai],['Written by a person, then edited by AI',TESTS.mixed]].map(([h,r])=>`<div><h3>${h}</h3>${r.map(row).join('')}</div>`).join('');

for(const i of document.querySelectorAll('[data-w]'))i.style.width=i.dataset.w+'%';

/* ---------- Start ---------- */
const file=async u=>{const r=await fetch(u);if(!r.ok)throw Error(u);return r};
try{
  const[c,m,s]=await Promise.all([file('crowd.json').then(r=>r.json()),file('model.txt').then(r=>r.text()),file('samples.json').then(r=>r.json())]);
  load(m);
  crowd=c.sort((a,b)=>a.v-b.v);let seed=7;for(const r of crowd){seed=seed*16807%2147483647;r.mixer=seed}
  $('samples').innerHTML='<button type="button" id="own">Paste your own</button>';
  const own=()=>{S.edit=true;show();$('draft').focus({preventScroll:true});$('editor').scrollIntoView({block:'start'})};
  $('own').onclick=()=>{S.edit=true;show();$('draft').focus({preventScroll:true})};
  for(const b of document.querySelectorAll('[data-own]'))b.onclick=own;
  for(const x of s){const b=document.createElement('button');b.type='button';b.id='s-'+x.id;b.textContent=x.name;b.onclick=()=>{Object.assign(S,{text:x.text,about:x.about+'.',sample:x.id,edit:false,pick:0});show()};$('samples').append(b)}
  Object.assign(S,{text:s[0].text,about:s[0].about+'.',sample:s[0].id});
  setPool();$('wait').hidden=true;show();
  let was=cv.clientWidth;const ro=new ResizeObserver(()=>{if(cv.clientWidth!==was){was=cv.clientWidth;peek(null);layout();draw();pins()}});ro.observe(cv);
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change',draw);
}catch(e){$('wait').textContent='The crowd did not load. Reload the page to try again.';console.error(e)}
