// Cadence: a few taps a day, and a careful reading of them over months.
// Logging lives on Today; Calendar and Cycles show the record; Insights says only what the record supports.
import { $, api, toast, backup, now } from './core.js';
import { FLOWS, SYMPTOMS, PAIN_PLACES, MOODS, MOVES, FOODS, CARE, MUCUS, LH, SCALES, SETTINGS_DATE, customId, tagLabel, dayKey, addDays, daysBetween, dayNumber, keyOf, isLogged, bleeding, temperature, cycles, lengthStats, now as whereNow, temperatureShift, fertileSigns, timing, aroundStart, pain, relations, coverage, doctorSummary, median, episodes } from './cadence-core.js';
import { liftSummaries } from './workout.js';

const SVG='http://www.w3.org/2000/svg';
const el=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!=null)node.textContent=text;return node;};
const shape=(tag,attrs={})=>{const node=document.createElementNS(SVG,tag);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);return node;};
const MANY=new Set(['where','symptoms','mood','move','food','care']),NUMERIC=new Set(['pain','energy','sleep','stress']);
const CUSTOM=['symptoms','food','care'];
const state={days:new Map(),settings:null,loaded:false,viewing:null,tab:'today',month:null,lift:()=>null,unauthorized:null};
const queues=new Map();

// ---- dates in words ------------------------------------------------------------
const asUTC=key=>new Date(dayNumber(key)*864e5);
const fmt=(key,options)=>new Intl.DateTimeFormat(undefined,{timeZone:'UTC',...options}).format(asUTC(key));
const short=key=>fmt(key,{month:'short',day:'numeric'});
const longDay=key=>fmt(key,{weekday:'long',month:'long',day:'numeric'});
const plural=(n,word,many=word+'s')=>`${n} ${n===1?word:many}`;
const pct=x=>`${Math.round(x*100)}%`;

// ---- the store -------------------------------------------------------------------
function settingsDoc(){return state.settings||(state.settings={date:SETTINGS_DATE,data:{},version:0,updated_at:now()});}
function docFor(date){if(date===SETTINGS_DATE)return settingsDoc();if(!state.days.has(date))state.days.set(date,{date,data:{},version:0,updated_at:now()});return state.days.get(date);}
const docAt=date=>date===SETTINGS_DATE?state.settings:state.days.get(date);
// The reading functions take plain day data keyed by date.
const record=()=>new Map([...state.days].map(([date,doc])=>[date,doc.data]));
const custom=group=>settingsDoc().data.custom?.[group]||[];

function queue(date){if(!queues.has(date))queues.set(date,{generation:0,saved:0,busy:null,timer:null,maxTimer:null,error:null,retry:0});return queues.get(date);}
function markDirty(date){const doc=docFor(date),item=queue(date);item.generation++;item.error=item.error?.status===409?item.error:null;doc.updated_at=now();backup('cycle','put',JSON.parse(JSON.stringify(doc))).catch(()=>{});schedule(date);renderStatus();}
function schedule(date){const item=queue(date);clearTimeout(item.timer);item.timer=setTimeout(()=>persist(date),450);if(!item.maxTimer)item.maxTimer=setTimeout(()=>persist(date),1600);}
async function persist(date){
  const doc=docAt(date);if(!doc)return;const item=queue(date);clearTimeout(item.timer);clearTimeout(item.maxTimer);item.timer=item.maxTimer=null;
  if(item.busy)return item.busy;if(item.saved===item.generation||item.error?.status===409)return;
  const generation=item.generation,payload={data:doc.data,version:doc.version};
  item.busy=(async()=>{renderStatus();try{const saved=await api(`/api/cycle/${date}`,{method:'PUT',body:JSON.stringify(payload)});doc.version=saved.version;item.saved=generation;item.error=null;item.retry=0;if(item.generation===generation)await backup('cycle','delete',date).catch(()=>{});}
    catch(error){item.error=error;if(![401,409].includes(error.status)&&item.retry<4){item.retry++;item.timer=setTimeout(()=>persist(date),Math.min(30000,1500*2**item.retry));}}
    finally{item.busy=null;renderStatus();if(!item.error&&item.generation>generation)persist(date);}})();
  return item.busy;
}
export async function flushCadence(){await Promise.all([...queues.keys()].map(date=>persist(date)));return [...queues.values()].every(item=>item.saved===item.generation);}
function renderStatus(){
  const failed=[...queues.values()].find(item=>item.error),pending=[...queues.values()].some(item=>item.saved<item.generation||item.busy),status=$('c-status');
  status.dataset.state=failed?'error':pending?'saving':'saved';
  status.textContent=failed?(failed.error.status===401?'Sign in again':failed.error.status===409?'Changed elsewhere':'Save failed'):pending?'Saving…':'Saved';
  if(failed?.error.status===401)state.unauthorized?.();
}

// ---- icons -----------------------------------------------------------------------------
// A drop that fills with the amount: empty ring for none, a scatter of dots for spotting.
function dropIcon(amount){
  const icon=shape('svg',{viewBox:'0 0 24 24',width:'28',height:'28','aria-hidden':'true'});
  if(amount===0){icon.append(shape('circle',{cx:12,cy:13,r:7,fill:'none',stroke:'currentColor','stroke-width':1.6,'stroke-dasharray':'2.5 2.5'}));return icon;}
  if(amount===1){for(const [x,y,r] of [[9,10,1.9],[15,12,1.6],[11,16,2.2]])icon.append(shape('circle',{cx:x,cy:y,r,fill:'currentColor'}));return icon;}
  const path='M12 2.8C12 2.8 5.2 10.6 5.2 15.1a6.8 6.8 0 0 0 13.6 0C18.8 10.6 12 2.8 12 2.8z';
  const id=`c-drop-${amount}`,clip=shape('clipPath',{id}),top=22-(amount-1)/4*17;
  clip.append(shape('rect',{x:0,y:top,width:24,height:24}));
  icon.append(shape('defs'),shape('path',{d:path,fill:'none',stroke:'currentColor','stroke-width':1.6}),shape('path',{d:path,fill:'currentColor','clip-path':`url(#${id})`}));
  icon.firstChild.append(clip);return icon;
}
const TAB_ICONS={
  today:'M12 3.5C12 3.5 6 10 6 14.2a6 6 0 0 0 12 0C18 10 12 3.5 12 3.5z',
  calendar:'M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 4v4M15.5 4v4',
  cycles:'M4 7h11M4 12h16M4 17h8',
  insights:'M5 19V11M10 19V6M15 19v-5M20 19V9'
};
function tabIcon(name){const icon=shape('svg',{viewBox:'0 0 24 24',width:'22',height:'22','aria-hidden':'true'});icon.append(shape('path',{d:TAB_ICONS[name],fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round'}));return icon;}

// ---- Today: built once, then only repainted, so a tap never loses a half-typed note ------------
const PAIN_WORDS=['No pain','Mild','Mild','Mild','Moderate','Moderate','Moderate','Severe','Severe','Very severe','Worst imaginable'];
function chip(group,id,label,extra){const button=el('button','c-chip');button.type='button';button.dataset.k=group;button.dataset.v=id;if(extra){const lead=el('span','c-emoji',extra);lead.setAttribute('aria-hidden','true');button.append(lead);}button.append(label);if(id.startsWith('c:'))button.dataset.custom='';return button;}
function section(title,id,note){const box=el('section','c-section');box.id=id;const head=el('div','c-head');head.append(el('h2','',title));if(note){const small=el('small','c-head-note',note);head.append(small);}box.append(head);return box;}
function chipGroup(group,items,{emoji=false,add=false}={}){
  const wrap=el('div','c-chips');wrap.dataset.group=group;
  for(const item of items)wrap.append(chip(group,item[0],item[1],emoji?item[2]:null));
  if(add){for(const id of custom(group))wrap.append(chip(group,id,tagLabel(group,id)));const plus=el('button','c-chip c-add','+ Add');plus.type='button';plus.dataset.add=group;wrap.append(plus);}
  return wrap;
}
function scaleRow(key,words){
  const row=el('div','c-scale');row.setAttribute('role','group');row.setAttribute('aria-label',key);
  const name=el('span','c-scale-name',key[0].toUpperCase()+key.slice(1));row.append(name);
  const steps=el('div','c-steps');
  words.forEach((word,index)=>{const button=el('button','c-step',word);button.type='button';button.dataset.k=key;button.dataset.v=String(index+1);steps.append(button);});
  row.append(steps);return row;
}
function buildToday(){
  const body=$('c-log');body.replaceChildren();
  const flow=section('Bleeding','c-sec-flow');const flows=el('div','c-flows');
  for(const [id,label,amount] of FLOWS){const button=el('button','c-flow');button.type='button';button.dataset.k='flow';button.dataset.v=id;button.dataset.amount=amount;button.append(dropIcon(amount),el('span','',label));flows.append(button);}
  const clots=el('div','c-chips c-under');clots.id='c-clots';clots.append(chip('clots','1','Clots'));
  flow.append(flows,clots);
  const painBox=section('Pain','c-sec-pain');const scale=el('div','c-pain');
  for(let n=0;n<=10;n++){const button=el('button','c-pain-n',String(n));button.type='button';button.dataset.k='pain';button.dataset.v=String(n);button.dataset.level=String(n);button.setAttribute('aria-label',`Pain ${n} of 10, ${PAIN_WORDS[n].toLowerCase()}`);scale.append(button);}
  const word=el('p','c-pain-word');word.id='c-pain-word';
  const where=el('div','c-under');where.id='c-where';where.append(el('p','c-sub','Where'),chipGroup('where',PAIN_PLACES));
  painBox.append(scale,word,where);
  const symptoms=section('Symptoms','c-sec-symptoms');symptoms.append(chipGroup('symptoms',SYMPTOMS,{add:true}));
  const mood=section('Mood','c-sec-mood');mood.append(chipGroup('mood',MOODS,{emoji:true}));
  const feel=section('How you feel','c-sec-feel');for(const key of ['energy','sleep','stress'])feel.append(scaleRow(key,SCALES[key]));
  const move=section('Movement','c-sec-move');const lift=el('p','c-lift');lift.id='c-lift';move.append(lift,chipGroup('move',MOVES));
  const food=section('Food & drink','c-sec-food');food.append(chipGroup('food',FOODS,{add:true}));
  const care=section('Medication & care','c-sec-care');care.append(chipGroup('care',CARE,{add:true}));
  // Ovulation signs are optional and folded away until wanted; the fold remembers.
  const signs=el('details','c-section c-fold');signs.id='c-sec-signs';
  const summary=el('summary','c-head');summary.append(el('h2','','Ovulation signs'),el('small','c-head-note','optional · helps Cadence see phases'));
  const temp=el('div','c-temp');const label=el('label','c-sub','Waking temperature');label.htmlFor='c-temp-in';
  const input=el('input','c-temp-in');input.id='c-temp-in';input.inputMode='decimal';input.autocomplete='off';input.placeholder='97.6 or 36.4';
  const unit=el('small','c-temp-note','Before getting up, same time each day. °F or °C, either works.');
  temp.append(label,input,unit);
  signs.append(summary,el('p','c-sub','Cervical mucus'),chipGroup('cm',MUCUS),el('p','c-sub','Ovulation (LH) test'),chipGroup('lh',LH),temp);
  try{signs.open=localStorage.getItem('cadence-signs')==='open';}catch{}
  signs.addEventListener('toggle',()=>{try{localStorage.setItem('cadence-signs',signs.open?'open':'closed');}catch{}});
  const noteBox=section('Note','c-sec-note');const note=el('textarea','c-note');note.id='c-note';note.rows=3;note.placeholder='Anything else about today';noteBox.append(note);
  body.append(flow,painBox,symptoms,mood,feel,move,food,care,signs,noteBox);
}
function refreshCustom(group){const wrap=document.querySelector(`#c-log .c-chips[data-group="${group}"]`);if(!wrap)return;const fresh=chipGroup(group,{symptoms:SYMPTOMS,food:FOODS,care:CARE}[group],{add:true});wrap.replaceWith(fresh);}

function paintToday(){
  const date=state.viewing,data=docFor(date).data,today=dayKey();
  $('c-date').textContent=date===today?'Today':longDay(date);
  $('c-subdate').textContent=date===today?longDay(date):'Back to today';
  $('c-next').disabled=date>=today;
  for(const button of document.querySelectorAll('#c-log [data-k]')){
    const {k,v}=button.dataset,value=data[k];
    const on=MANY.has(k)?(value||[]).includes(v):k==='clots'?!!data.clots:NUMERIC.has(k)?value===Number(v):value===v;
    button.setAttribute('aria-pressed',String(on));
  }
  // Painting a scale up to the chosen step reads at a glance as "how much".
  for(const key of ['energy','sleep','stress'])for(const step of document.querySelectorAll(`#c-log .c-step[data-k="${key}"]`))step.classList.toggle('lit',!!data[key]&&Number(step.dataset.v)<=data[key]);
  for(const n of document.querySelectorAll('#c-log .c-pain-n'))n.classList.toggle('lit',data.pain!=null&&Number(n.dataset.v)<=data.pain&&data.pain>0);
  $('c-pain-word').textContent=data.pain!=null?`${data.pain}/10 · ${PAIN_WORDS[data.pain]}`:'Tap a number, 0 for none';
  $('c-where').hidden=!(data.pain>0);
  $('c-clots').hidden=bleeding(data)<2;
  const note=$('c-note');if(document.activeElement!==note)note.value=data.note||'';
  const temp=$('c-temp-in');if(document.activeElement!==temp)temp.value=data.temp||'';
  const lifted=state.lift(date);$('c-lift').hidden=!lifted?.exercised;if(lifted?.exercised)$('c-lift').textContent=`From Lift: ${lifted.text}`;
  paintHero();
}
function toggle(k,v){
  const doc=docFor(state.viewing),data=doc.data;
  if(MANY.has(k)){const set=new Set(data[k]||[]);if(set.has(v))set.delete(v);else set.add(v);if(set.size)data[k]=[...set];else delete data[k];}
  else if(k==='clots'){if(data.clots)delete data.clots;else data.clots=true;}
  else{const value=NUMERIC.has(k)?Number(v):v;if(data[k]===value)delete data[k];else data[k]=value;}
  if(k==='pain'&&!(data.pain>0))delete data.where;
  if(k==='flow'&&bleeding(data)<2)delete data.clots;
  // Choosing "rest" and a workout on the same day is a contradiction; the latest tap wins.
  if(k==='move'&&data.move){if(v==='rest'&&data.move.includes('rest'))data.move=['rest'];else if(v!=='rest')data.move=data.move.filter(id=>id!=='rest');}
  markDirty(state.viewing);paintToday();
  try{navigator.vibrate?.(8);}catch{}
}
function addCustom(button){
  const group=button.dataset.add,input=el('input','c-add-in');input.placeholder='Name it';input.maxLength=40;input.setAttribute('aria-label','New tag');
  button.replaceWith(input);input.focus();
  let finished=false;
  const done=save=>{
    if(finished)return;finished=true;
    const label=input.value.trim();input.replaceWith(button);
    if(!save||!label)return;
    const id=customId(label),settings=settingsDoc();settings.data.custom||={};const list=settings.data.custom[group]||=[];
    const builtin={symptoms:SYMPTOMS,food:FOODS,care:CARE}[group].find(([,name])=>name.toLowerCase()===label.toLowerCase());
    const chosen=builtin?builtin[0]:id;
    if(!builtin&&!list.includes(id)){list.push(id);markDirty(SETTINGS_DATE);refreshCustom(group);}
    const data=docFor(state.viewing).data;if(!(data[group]||[]).includes(chosen))toggle(group,chosen);else paintToday();
  };
  input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();done(true);}if(event.key==='Escape')done(false);});
  input.addEventListener('blur',()=>done(true),{once:true});
}
function removeCustom(button){
  const {k,v}=button.dataset;if(!confirm(`Remove “${tagLabel(k,v)}” from the list? Days already logged keep it.`))return;
  const list=settingsDoc().data.custom?.[k];if(!list)return;settingsDoc().data.custom[k]=list.filter(id=>id!==v);markDirty(SETTINGS_DATE);refreshCustom(k);paintToday();
}

// ---- the summary at the top of Today -----------------------------------------------------
const CONFIDENCE={observed:'Seen',likely:'Likely',possible:'Possible',none:'No signs yet'};
function paintHero(){
  const hero=$('c-hero');hero.replaceChildren();
  const days=record(),at=state.viewing,here=whereNow(days,at);
  if(!here.cycleDay){
    hero.append(el('p','c-hero-kicker','Welcome to Cadence'),el('p','c-hero-big c-hero-start','Start with your period'));
    hero.append(el('p','c-hero-line','Tap how much you’re bleeding on any day it happens. If you remember past periods, add them from the calendar and Cadence starts measuring your cycles straight away.'));
    const go=el('button','c-link','Add past periods →');go.type='button';go.addEventListener('click',()=>{showTab('calendar');$('c-past-start').focus();});hero.append(go);return;
  }
  const top=el('div','c-hero-top');
  const big=el('p','c-hero-big');big.append(el('span','c-hero-label','Cycle day'),String(here.cycleDay));
  const ph=el('button','c-phase');ph.type='button';ph.dataset.confidence=here.phase.confidence;ph.append(el('strong','',here.phase.name),el('small','',CONFIDENCE[here.phase.confidence]));
  ph.addEventListener('click',()=>showTab('insights'));
  top.append(big,ph);hero.append(top);
  hero.append(el('p','c-hero-line',`Period started ${short(here.start)}${at===dayKey()?'':` · as of ${short(at)}`}.`));
  const s=here.stats;
  if(s.n>=2)hero.append(el('p','c-hero-line',`Your past ${s.n} cycles ran ${s.min}–${s.max} days, median ${Math.round(s.median)}.`));
  else if(s.n===1)hero.append(el('p','c-hero-line','One full cycle logged so far. Comparisons start after a few more.'));
  if(here.soon)hero.append(el('p','c-hero-line',`Of ${plural(here.soon.of,'past cycle')} that reached day ${here.cycleDay}, ${here.soon.within} had a period within two weeks.`));
  else if(here.longerThanAll)hero.append(el('p','c-hero-line','This is already longer than any cycle you’ve logged.'));
  if(here.longGap)hero.append(el('p','c-hero-line c-gentle','It’s been more than 90 days since your last period. That’s worth mentioning to your doctor, without alarm: with PCOS a long gap is common, and it’s something they’ll want to know.'));
}

// ---- Calendar -----------------------------------------------------------------------------
function ovulationDays(days){const out=new Set();for(const cycle of cycles(days)){const shift=temperatureShift(days,cycle.start,cycle.end);if(shift)out.add(shift.ovulation);}return out;}
function renderCalendar(){
  const today=dayKey(),days=record();state.month||=today.slice(0,7);
  const [y,m]=state.month.split('-').map(Number),first=`${state.month}-01`,count=new Date(Date.UTC(y,m,0)).getUTCDate(),lead=asUTC(first).getUTCDay();
  $('c-month').textContent=fmt(first,{month:'long',year:'numeric'});
  $('c-month-next').disabled=state.month>=today.slice(0,7);
  const grid=$('c-cal');grid.replaceChildren();
  for(const name of ['S','M','T','W','T','F','S'])grid.append(el('span','c-cal-wd',name));
  for(let i=0;i<lead;i++)grid.append(el('span','c-cal-blank'));
  const ov=ovulationDays(days),starts=new Set(episodes(days).filter(e=>e.kind==='period').map(e=>e.start));
  for(let d=1;d<=count;d++){
    const date=`${state.month}-${String(d).padStart(2,'0')}`,data=days.get(date)||{},cell=el('button','c-cal-day');cell.type='button';cell.dataset.date=date;
    cell.dataset.flow=String(bleeding(data));if(date===today)cell.classList.add('today');if(date>today)cell.disabled=true;
    if(starts.has(date))cell.classList.add('start');if(ov.has(date))cell.classList.add('ov');
    cell.append(el('span','c-cal-n',String(d)));
    const dots=el('span','c-cal-dots');
    if((data.pain??0)>=4)dots.append(el('i','dot pain'));
    if(data.cm==='eggwhite'||data.lh==='pos')dots.append(el('i','dot sign'));
    if(isLogged(data)&&!bleeding(data)&&!dots.childElementCount)dots.append(el('i','dot logged'));
    cell.append(dots);
    const said=[longDay(date)];if(bleeding(data))said.push(`${FLOWS.find(([id])=>id===data.flow)[1]} bleeding`);if(data.pain!=null)said.push(`pain ${data.pain}`);if(ov.has(date))said.push('likely ovulation');cell.setAttribute('aria-label',said.join(', '));
    grid.append(cell);
  }
  $('c-past-start').max=today;
}
function addPastPeriod(){
  const start=$('c-past-start').value,length=Number($('c-past-len').value),today=dayKey();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||start>today){toast('Pick the day it started.');return;}
  let added=0;
  for(let i=0;i<length;i++){const date=addDays(start,i);if(date>today)break;const data=docFor(date).data;if(data.flow&&data.flow!=='none')continue;data.flow=i>=length-1&&length>2?'light':'medium';markDirty(date);added++;}
  state.month=start.slice(0,7);renderCalendar();
  toast(added?`Added ${plural(added,'day')} from ${short(start)}. Tap any day to adjust it.`:'Those days already had bleeding logged.');
}

// ---- Cycles --------------------------------------------------------------------------------
const BLEED=[0,0.35,0.55,0.72,0.88,1];
function stat(label,value,note){const box=el('div','c-stat');box.append(el('span','c-stat-label',label),el('strong','c-stat-value'+(/[a-z]{4}/.test(value)?' words':''),value));if(note)box.append(el('small','c-stat-note',note));return box;}
function renderCycles(){
  const days=record(),today=dayKey(),all=cycles(days,today),done=all.filter(c=>!c.ongoing),s=lengthStats(done.map(c=>c.length));
  const pane=$('c-cycles-body');pane.replaceChildren();
  if(!all.length){pane.append(el('p','c-empty','No periods logged yet. Log bleeding on Today, or add past periods from the calendar, and each cycle appears here as a row you can compare.'));return;}
  const stats=el('div','c-stats');
  const lengths=all.map(c=>c.period.length);
  stats.append(stat('Cycles',String(s.n||0),s.n?'complete':'none complete yet'),stat('Median',s.n?`${Math.round(s.median)} d`:'—',s.n>=2?`range ${s.min}–${s.max}`:''),stat('Bleeding',`${Math.round(median(lengths))} d`,'median'),stat('Pattern',s.steadiness||'—',s.steadiness?'':'needs 3 cycles'));
  pane.append(stats);
  if(s.n>=3)pane.append(el('p','c-note-line',`Half your cycles fell between ${Math.round(s.p25)} and ${Math.round(s.p75)} days. Cadence uses only these, never a textbook 28.`));
  const legend=el('div','c-legend');
  for(const [cls,name] of [['bleed','Bleeding'],['pain','Pain 4+'],['sign','Fertile sign'],['ov','Temperature rise']]){const item=el('span','c-legend-item');item.append(el('i','sw '+cls),name);legend.append(item);}
  pane.append(legend);
  const longest=Math.max(35,...all.map(c=>c.length)),list=el('div','c-ribbons');pane.append(list);
  const width=Math.max(240,list.clientWidth||pane.clientWidth||320);
  for(const cycle of [...all].reverse())list.append(ribbon(days,cycle,longest,width,today));
  pane.append(el('p','c-note-line','Each row is one cycle, all lined up on the day bleeding started. Tap a row to read any day.'));
}
function ribbon(days,cycle,longest,width,today){
  const row=el('div','c-ribbon'),head=el('div','c-ribbon-head');
  head.append(el('span','',`${short(cycle.start)}${cycle.ongoing?'':` – ${short(cycle.end)}`}`),el('strong','',cycle.ongoing?`day ${cycle.length} · now`:`${cycle.length} days`));
  const cell=width/longest,height=34,chart=shape('svg',{viewBox:`0 0 ${width} ${height}`,width:'100%',height:String(height),role:'img'});
  const shift=temperatureShift(days,cycle.start,cycle.end),signs=new Set(fertileSigns(days,cycle.start,cycle.end).map(s=>s.date));
  chart.setAttribute('aria-label',`Cycle from ${short(cycle.start)}, ${cycle.length} days${shift?', with a temperature rise':''}`);
  const gap=cell>=4?1.5:cell>=2.5?0.75:0;
  for(let i=0;i<cycle.length;i++){
    const date=addDays(cycle.start,i),data=days.get(date)||{},x=i*cell,amount=bleeding(data);
    const bar=shape('rect',{x,y:11,width:Math.max(0.6,cell-gap),height:13,rx:Math.min(2,cell/3)});
    if(amount){bar.setAttribute('class','bleed');bar.setAttribute('fill-opacity',String(BLEED[amount]));}else bar.setAttribute('class',isLogged(data)?'logged':'blank');
    chart.append(bar);
    if((data.pain??0)>=4)chart.append(shape('rect',{class:'pain',x,y:27,width:Math.max(0.6,cell-gap),height:3.5,rx:1}));
    if(signs.has(date))chart.append(shape('circle',{class:'sign',cx:x+cell/2,cy:5,r:Math.max(1.6,Math.min(3,cell/2))}));
  }
  if(shift){const x=daysBetween(cycle.start,shift.ovulation)*cell+cell/2;chart.append(shape('rect',{class:'ov',x:x-1,y:8,width:2,height:19,rx:1}));}
  if(cycle.ongoing&&cycle.end===today){const x=cycle.length*cell;chart.append(shape('rect',{class:'now',x:Math.min(width-2,x),y:9,width:2,height:17,rx:1}));}
  const caption=el('p','c-ribbon-caption','');
  const read=event=>{const box=chart.getBoundingClientRect(),i=Math.floor((event.clientX-box.left)/box.width*width/cell);if(i<0||i>=cycle.length)return;caption.textContent=describeDay(days,addDays(cycle.start,i),i+1);};
  chart.addEventListener('pointerdown',read);chart.addEventListener('pointermove',event=>{if(event.buttons||event.pointerType==='mouse')read(event);});
  row.append(head,chart,caption);return row;
}
function describeDay(days,date,n){
  const data=days.get(date)||{},parts=[`Day ${n} · ${short(date)}`];
  if(bleeding(data))parts.push(`${FLOWS.find(([id])=>id===data.flow)[1].toLowerCase()} bleeding`);
  if(data.pain!=null)parts.push(`pain ${data.pain}/10`);
  for(const id of (data.symptoms||[]).slice(0,3))parts.push(tagLabel('symptoms',id).toLowerCase());
  if(data.cm==='eggwhite')parts.push('egg-white mucus');if(data.lh==='pos')parts.push('positive LH');
  const t=temperature(data);if(t)parts.push(`${t.value}°${t.unit}`);
  if(!isLogged(data))parts.push('nothing logged');
  return parts.join(' · ');
}

// ---- Insights ------------------------------------------------------------------------------
function card(title,id){const box=el('section','c-card');if(id)box.id=id;box.append(el('h2','c-card-title',title));return box;}
function renderInsights(){
  const days=record(),today=dayKey(),body=$('c-insights-body');body.replaceChildren();
  const here=whereNow(days,today);
  // Right now.
  const nowCard=card('Right now');
  const phaseLine=el('div','c-phase-row');const badge=el('span','c-badge',CONFIDENCE[here.phase.confidence]);badge.dataset.confidence=here.phase.confidence;
  phaseLine.append(el('strong','',here.phase.name),badge);nowCard.append(phaseLine,el('p','',here.phase.why));
  if(here.phase.window)nowCard.append(el('p','',`If that holds, a period would usually start between ${short(here.phase.window.from)} and ${short(here.phase.window.to)}, going by ${here.phase.window.basis}.`));
  if(here.phase.hint)nowCard.append(el('p','c-muted',here.phase.hint));
  if(here.cycleDay){
    nowCard.append(el('p','',`Cycle day ${here.cycleDay}, counting from ${short(here.start)}.`));
    if(here.completed>=3)nowCard.append(el('p','',`${here.endedBy} of your ${here.completed} past cycles had ended by this day.${here.soon?` Of the ${here.soon.of} that lasted this long, ${here.soon.within} ended within the next two weeks.`:''}`));
    else nowCard.append(el('p','c-muted',`Comparisons with your own past cycles begin after three complete ones (${here.completed} so far).`));
  }
  if(here.longGap)nowCard.append(el('p','c-gentle','More than 90 days without a period is worth a call to your doctor. Not an emergency, but something they’ll want to know.'));
  body.append(nowCard);

  // Around a period.
  const around=card('Around your period'),grid=aroundStart(days),found=timing(days);
  if(grid.periods<2||!grid.rows.length)around.append(el('p','c-muted','Once two periods have logged days around them, this shows which symptoms and moods gather before and during them, lined up on day 1 however long each cycle was.'));
  else around.append(heatGrid(grid));
  for(const f of found.findings.slice(0,5)){
    const line=el('p','c-finding');line.append(el('strong','',f.label),` shows up on ${pct(f.rate)} of ${f.when==='before'?'the 7 days before a period':'period days'}, against ${pct(f.base)} of other days (across ${plural(f.cycles,'cycle')}).`);around.append(line);
  }
  if(grid.periods>=2&&!found.findings.length)around.append(el('p','c-muted','No symptom stands out around your periods yet with enough logged days to say so.'));
  body.append(around);

  // Pain.
  const p=pain(days,today,90),painCard=card('Pain, last 90 days');
  if(p.logged<7)painCard.append(el('p','c-muted','A week or two of logging pain, including the zeros, gives this something to work with.'));
  else{
    if(p.periodAverage!=null)painCard.append(el('p','',`On period days your pain averaged ${p.periodAverage.toFixed(1)}/10. The worst you logged was ${p.worst}/10.`));
    painCard.append(el('p','',p.otherPainDays?`${plural(p.otherPainDays,'day')} with pain 4/10 or more away from your period and the week before it.`:'No days of pain 4/10 or more away from your period and the week before it.'));
    if(p.severeDays)painCard.append(el('p','',`${plural(p.severeDays,'day')} at 7/10 or more. Painkillers on ${plural(p.painkillerDays,'day')}.`));
    const flagged=['bowel','bladder','sex'].filter(id=>p.places[id]).map(id=>`${tagLabel('where',id).toLowerCase()} (${plural(p.places[id],'day')})`);
    if(flagged.length)painCard.append(el('p','c-gentle',`Pain with ${flagged.join(', ')}. Alongside painful periods and pain between them, these are details an endometriosis specialist asks about, so they’re in the doctor summary below.`));
  }
  body.append(painCard);

  // What goes together.
  const rel=card('What goes together'),links=relations(days,date=>state.lift(date)?.exercised===true);
  if(!links.length)rel.append(el('p','c-muted','Tap movement, food, sleep, and stress on most days. Once something has at least five days with it and five without, Cadence compares your energy, pain, mood, and bloating across them.'));
  for(const f of links.slice(0,6)){const line=el('p','c-finding');const tag=el('span','c-badge',f.strength==='consistent'?'Consistent':'Early hint');tag.dataset.strength=f.strength;line.append(tag,' ',f.text);rel.append(line);}
  if(links.length)rel.append(el('p','c-muted','These go together in your log; they don’t prove one causes the other. Bleeding days are left out so the period itself can’t skew them. Training logged in Lift counts as movement.'));
  body.append(rel);

  // Coverage.
  const cov=coverage(days,today,30),log=card('Your log');
  log.append(el('p','',`You logged ${cov.logged} of the last ${cov.span} days.${cov.logged<15?' The more ordinary days are logged, including quiet ones, the sooner the comparisons above can say anything.':''}`));
  body.append(log);

  // For a doctor.
  const doc=card('For a doctor'),text=doctorSummary(days,today);
  doc.append(el('p','c-muted','A plain-text summary of your cycles, bleeding, and pain, ready to paste into a patient portal or show at an appointment.'));
  const actions=el('div','c-actions');const copy=el('button','primary','Copy summary');copy.type='button';
  copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(text);toast('Summary copied.');}catch{toast('Copying isn’t available here. Use the preview below.');}});
  actions.append(copy);
  if(navigator.share){const share=el('button','secondary','Share…');share.type='button';share.addEventListener('click',()=>navigator.share({title:'Cycle summary',text}).catch(()=>{}));actions.append(share);}
  const preview=el('details','c-preview');preview.append(el('summary','','Preview'),el('pre','',text));
  doc.append(actions,preview);body.append(doc);
  body.append(el('p','c-disclaimer','Cadence describes your own log. It can’t diagnose, and it never assumes a standard cycle. Bring anything that worries you to a doctor.'));
}
function heatGrid(grid){
  const wrap=el('div','c-heat'),table=el('div','c-heat-grid');table.style.setProperty('--cols',String(grid.offsets.length));
  const caption=el('p','c-heat-caption','Tap a square to read it.');
  table.append(el('span','c-heat-corner'));
  for(const o of grid.offsets){const head=el('span','c-heat-col',o===0?'1':o===-10||o===-5||o===5?(o>0?`+${o}`:`−${-o}`):'');if(o===0)head.classList.add('start');table.append(head);}
  for(const row of grid.rows){
    table.append(el('span','c-heat-row',row.label));
    row.rates.forEach((rate,i)=>{
      const o=grid.offsets[i],cell=el('button','c-heat-cell');cell.type='button';if(o===0)cell.classList.add('start');
      if(rate==null)cell.classList.add('none');else cell.style.setProperty('--a',String(0.1+0.9*rate));
      const when=o<0?`${-o} day${o===-1?'':'s'} before a period`:o===0?'the first day of a period':`day ${o+1} of a period`;
      const said=rate==null?`${row.label}, ${when}: no days logged`:`${row.label}, ${when}: ${Math.round(rate*grid.logged[i])} of ${grid.logged[i]} logged days (${pct(rate)})`;
      cell.setAttribute('aria-label',said);cell.addEventListener('click',()=>caption.textContent=said);
      table.append(cell);
    });
  }
  const scale=el('div','c-heat-scale');scale.append(el('span','','never'),el('i','c-heat-gradient'),el('span','','every time'));
  wrap.append(table,caption,scale);return wrap;
}

// ---- moving around --------------------------------------------------------------------------
const TABS=['today','calendar','cycles','insights'];
function showTab(name){
  state.tab=TABS.includes(name)?name:'today';try{localStorage.setItem('cadence-tab',state.tab);}catch{}
  for(const tab of TABS)$(`c-${tab}`).hidden=tab!==state.tab;
  for(const button of document.querySelectorAll('[data-ctab]'))button.setAttribute('aria-current',String(button.dataset.ctab===state.tab));
  render();
}
function render(){
  if(!state.loaded)return;
  if(state.tab==='today')paintToday();else if(state.tab==='calendar')renderCalendar();else if(state.tab==='cycles')renderCycles();else renderInsights();
  const scroller=$(`c-${state.tab}`).querySelector('.w-scroll');if(scroller&&state.lastTab!==state.tab)scroller.scrollTop=0;state.lastTab=state.tab;
}
function go(date){state.viewing=date;showTab('today');}

export function initCadence({onUnauthorized}={}){
  state.unauthorized=onUnauthorized;state.viewing=dayKey();
  try{state.tab=TABS.includes(localStorage.getItem('cadence-tab'))?localStorage.getItem('cadence-tab'):'today';}catch{}
  const nav=$('c-tabs');
  for(const [name,label] of [['today','Today'],['calendar','Calendar'],['cycles','Cycles'],['insights','Insights']]){const button=el('button','c-tab');button.type='button';button.dataset.ctab=name;button.append(tabIcon(name),el('span','',label));nav.append(button);}
  nav.addEventListener('click',event=>{const button=event.target.closest('[data-ctab]');if(button)showTab(button.dataset.ctab);});
  buildToday();
  const log=$('c-log');
  log.addEventListener('click',event=>{
    const add=event.target.closest('[data-add]');if(add){addCustom(add);return;}
    const button=event.target.closest('[data-k]');if(button)toggle(button.dataset.k,button.dataset.v);
  });
  log.addEventListener('contextmenu',event=>{const button=event.target.closest('[data-custom]');if(button){event.preventDefault();removeCustom(button);}});
  $('c-note').addEventListener('input',event=>{const data=docFor(state.viewing).data;if(event.target.value.trim())data.note=event.target.value;else delete data.note;markDirty(state.viewing);});
  $('c-temp-in').addEventListener('input',event=>{const data=docFor(state.viewing).data,value=event.target.value.trim();if(value)data.temp=value.slice(0,8);else delete data.temp;markDirty(state.viewing);});
  $('c-temp-in').addEventListener('change',event=>{if(event.target.value.trim()&&!temperature({temp:event.target.value}))toast('That doesn’t look like a body temperature. Use °F (97.6) or °C (36.4).');});
  $('c-prev').addEventListener('click',()=>{state.viewing=addDays(state.viewing,-1);paintToday();});
  $('c-next').addEventListener('click',()=>{if(state.viewing<dayKey()){state.viewing=addDays(state.viewing,1);paintToday();}});
  $('c-date').addEventListener('click',()=>{state.viewing=dayKey();paintToday();});
  $('c-month-prev').addEventListener('click',()=>{const [y,m]=state.month.split('-').map(Number);state.month=keyOf(Date.UTC(y,m-2,1)/864e5).slice(0,7);renderCalendar();});
  $('c-month-next').addEventListener('click',()=>{const [y,m]=state.month.split('-').map(Number);const next=keyOf(Date.UTC(y,m,1)/864e5).slice(0,7);if(next<=dayKey().slice(0,7)){state.month=next;renderCalendar();}});
  $('c-cal').addEventListener('click',event=>{const cell=event.target.closest('[data-date]');if(cell&&!cell.disabled)go(cell.dataset.date);});
  $('c-past-add').addEventListener('click',addPastPeriod);
  $('c-status').addEventListener('click',()=>flushCadence());
  let resizeTimer;addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('mode-cadence').hidden&&state.tab==='cycles')renderCycles();},150);});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flushCadence();else if(state.loaded&&!$('mode-cadence').hidden){if(state.viewing<dayKey()&&!isLogged(docFor(state.viewing).data))state.viewing=dayKey();render();}});
  addEventListener('online',()=>{for(const [date,item] of queues)if(item.error&&![401,409].includes(item.error.status)){item.error=null;item.retry=0;persist(date);}});
}
export async function loadCadence(){
  if(!state.loaded){
    const rows=await api('/api/cycle');
    for(const row of rows){const doc={date:row.date,data:row.data||{},version:row.version,updated_at:row.updated_at};if(row.date===SETTINGS_DATE)state.settings=doc;else state.days.set(row.date,doc);}
    const recovered=await backup('cycle','getAll').catch(()=>[]);
    for(const draft of recovered){
      const cloud=docAt(draft.date);
      if(cloud&&JSON.stringify(cloud.data)===JSON.stringify(draft.data)){await backup('cycle','delete',draft.date).catch(()=>{});continue;}
      if(cloud&&cloud.version!==draft.version)continue; // The server moved on; keep its copy.
      if(draft.date===SETTINGS_DATE)state.settings=draft;else state.days.set(draft.date,draft);
      queue(draft.date).generation=1;schedule(draft.date);
    }
    state.loaded=true;
    for(const group of CUSTOM)refreshCustom(group);
  }
  try{state.lift=await liftSummaries();}catch{state.lift=()=>null;}
  if(state.viewing<dayKey()&&!isLogged(docFor(state.viewing).data))state.viewing=dayKey();
  showTab(state.tab);
}
