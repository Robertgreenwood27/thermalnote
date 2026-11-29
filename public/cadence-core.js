// Cadence: the reading of a cycle log. Pure functions with no page in sight, so every rule here is tested
// on its own (tests/cadence.test.mjs).
//
// The ground rule is that nothing is assumed. There is no 28-day cycle, no "day 14", and no phase guessed
// from a calendar. A cycle is measured from one observed period to the next, a pattern is reported only once
// there are enough days on both sides of a comparison, and a phase is named only when something logged
// (bleeding, a temperature shift, fertile signs) supports it, together with how strong that support is.

// ---- what can be logged ---------------------------------------------------
export const FLOWS=[['none','None',0],['spotting','Spotting',1],['light','Light',2],['medium','Medium',3],['heavy','Heavy',4],['xheavy','Very heavy',5]];
export const flowLevel=flow=>FLOWS.find(([id])=>id===flow)?.[2]??0;
export const SYMPTOMS=[['cramps','Cramps'],['bloating','Bloating'],['fatigue','Fatigue'],['headache','Headache'],['breasts','Tender breasts'],['acne','Acne'],['cravings','Cravings'],['nausea','Nausea'],['backache','Back pain'],['constipation','Constipation'],['diarrhea','Diarrhea'],['brainfog','Brain fog'],['hotflash','Hot flashes'],['dizzy','Dizzy'],['hair','Hair shedding'],['insomnia','Trouble sleeping']];
export const PAIN_PLACES=[['pelvis','Pelvis'],['left','Left side'],['right','Right side'],['back','Lower back'],['legs','Legs'],['bowel','Bowel movements'],['bladder','Peeing'],['sex','During sex'],['head','Head']];
export const MOODS=[['calm','Calm','😌'],['happy','Happy','🙂'],['motivated','Motivated','✨'],['anxious','Anxious','😟'],['irritable','Irritable','😤'],['low','Low','😔'],['teary','Teary','😢'],['sensitive','Sensitive','🥺'],['overwhelmed','Overwhelmed','🫠']];
export const LOW_MOODS=new Set(['anxious','irritable','low','teary','overwhelmed']);
export const MOVES=[['rest','Rest day'],['walk','Walk'],['yoga','Yoga'],['stretch','Stretch'],['strength','Strength'],['cardio','Cardio'],['pilates','Pilates'],['sport','Sport']];
export const FOODS=[['balanced','Balanced meals'],['protein','High protein'],['veg','Lots of veg'],['water','Plenty of water'],['sugar','Sweets'],['carbs','Refined carbs'],['dairy','Dairy'],['gluten','Gluten'],['caffeine','Caffeine'],['alcohol','Alcohol'],['takeout','Takeout / fried'],['skipped','Skipped a meal'],['late','Ate late']];
export const CARE=[['ibuprofen','Ibuprofen'],['naproxen','Naproxen'],['acetaminophen','Acetaminophen'],['heat','Heat pad'],['bath','Warm bath'],['magnesium','Magnesium'],['inositol','Inositol'],['metformin','Metformin'],['spiro','Spironolactone'],['pill','Birth control'],['progesterone','Progesterone'],['vitd','Vitamin D'],['omega','Omega-3']];
export const MUCUS=[['dry','Dry'],['sticky','Sticky'],['creamy','Creamy'],['watery','Watery'],['eggwhite','Egg white']];
export const LH=[['neg','Negative'],['pos','Positive']];
export const SCALES={energy:['Drained','Low','OK','Good','Great'],sleep:['Awful','Poor','OK','Good','Great'],stress:['Calm','Mild','Some','High','Very high']};
const PAINKILLERS=new Set(['ibuprofen','naproxen','acetaminophen']);
const CATALOGUES={symptoms:SYMPTOMS,where:PAIN_PLACES,mood:MOODS,move:MOVES,food:FOODS,care:CARE};
// Tags she adds herself are stored as "c:" plus their own words, so they need no catalogue to be read back.
export const customId=label=>'c:'+label.trim().replace(/\s+/g,' ').slice(0,40);
export function tagLabel(group,id){if(typeof id==='string'&&id.startsWith('c:'))return id.slice(2);if(id==='pain')return 'Pain 4+';return (CATALOGUES[group]||[]).find(([key])=>key===id)?.[1]||id;}
export const SETTINGS_DATE='1970-01-01';

// ---- dates ----------------------------------------------------------------
// A Cadence day runs 4am to 4am, the same as a Lift day, so a 1am entry belongs to the evening before it.
const DAY_START=4;
export function dayKey(at=new Date()){const shifted=new Date(at.getTime()-DAY_START*3600*1000);return `${shifted.getFullYear()}-${String(shifted.getMonth()+1).padStart(2,'0')}-${String(shifted.getDate()).padStart(2,'0')}`;}
// Whole days as integers, counted in UTC so no daylight-saving change ever makes a day 23 or 25 hours long.
export const dayNumber=key=>Date.UTC(+key.slice(0,4),+key.slice(5,7)-1,+key.slice(8,10))/864e5;
export const keyOf=number=>new Date(number*864e5).toISOString().slice(0,10);
export const addDays=(key,days)=>keyOf(dayNumber(key)+days);
export const daysBetween=(a,b)=>dayNumber(b)-dayNumber(a);

// ---- a day ----------------------------------------------------------------
const list=value=>Array.isArray(value)?value.filter(item=>typeof item==='string'):[];
const level=value=>Number.isInteger(value)&&value>=1&&value<=5?value:null;
export function normalize(data={}){
  const day={};
  if(FLOWS.some(([id])=>id===data.flow))day.flow=data.flow;
  if(data.clots===true)day.clots=true;
  if(Number.isInteger(data.pain)&&data.pain>=0&&data.pain<=10)day.pain=data.pain;
  for(const key of ['where','symptoms','mood','move','food','care']){const tags=list(data[key]);if(tags.length)day[key]=[...new Set(tags)];}
  for(const key of ['energy','sleep','stress']){const value=level(data[key]);if(value)day[key]=value;}
  if(MUCUS.some(([id])=>id===data.cm))day.cm=data.cm;
  if(LH.some(([id])=>id===data.lh))day.lh=data.lh;
  if(typeof data.temp==='string'&&data.temp.trim())day.temp=data.temp.trim().slice(0,8);
  if(typeof data.note==='string'&&data.note.trim())day.note=data.note.slice(0,4000);
  return day;
}
export const isLogged=data=>Object.keys(normalize(data)).length>0;
export const bleeding=data=>flowLevel(data?.flow);
// A body temperature, wherever it was typed: anything over 45 can only be Fahrenheit.
export function temperature(data){const value=parseFloat(String(data?.temp??'').replace(',','.'));if(!Number.isFinite(value))return null;if(value>=93&&value<=104)return{value,unit:'F'};if(value>=34&&value<=40)return{value,unit:'C'};return null;}

// ---- periods ---------------------------------------------------------------
// Bleeding is grouped into episodes, allowing two quiet days inside one, because PCOS bleeding often stops and
// starts. An episode counts as a period when it has a medium or heavier day, or at least two light days.
// Anything less is spotting: worth keeping, and worth showing a doctor, but it does not start a cycle.
// A period starts on its first light-or-heavier day, so spotting in the days before is counted as
// spotting before the period rather than moving the start earlier.
const GAP=2;
export function episodes(days){
  const bleed=[...days].filter(([,data])=>bleeding(data)>=1).sort(([a],[b])=>a.localeCompare(b));
  const groups=[];
  for(const [date,data] of bleed){
    const last=groups.at(-1);
    if(last&&daysBetween(last.end,date)<=GAP+1){last.end=date;last.days.push([date,bleeding(data)]);}
    else groups.push({start:date,end:date,days:[[date,bleeding(data)]]});
  }
  return groups.map(group=>{
    const real=group.days.filter(([,amount])=>amount>=2),isPeriod=group.days.some(([,amount])=>amount>=3)||real.length>=2;
    if(!isPeriod)return{kind:'spotting',start:group.start,end:group.end,days:group.days.length};
    const start=real[0][0],spottingBefore=group.days.filter(([date])=>date<start).length;
    return{kind:'period',start,end:group.end,length:daysBetween(start,group.end)+1,heaviest:Math.max(...group.days.map(([,amount])=>amount)),spottingBefore};
  });
}
export const periods=days=>episodes(days).filter(item=>item.kind==='period');

// ---- cycles ----------------------------------------------------------------
// A cycle runs from one period's first day to the day before the next. The one still under way is kept apart,
// because its length is not known yet and counting it would make every average look shorter than it is.
export function cycles(days,today=dayKey()){
  const found=periods(days),out=[];
  for(let index=0;index<found.length;index++){
    const period=found[index],next=found[index+1];
    const end=next?addDays(next.start,-1):today;
    out.push({start:period.start,end,length:daysBetween(period.start,end)+1,period,ongoing:!next});
  }
  return out;
}
const sorted=values=>[...values].sort((a,b)=>a-b);
function quantile(values,q){const s=sorted(values);if(!s.length)return null;const at=(s.length-1)*q,low=Math.floor(at),high=Math.ceil(at);return s[low]+(s[high]-s[low])*(at-low);}
export const median=values=>quantile(values,.5);
export function lengthStats(lengths){
  if(!lengths.length)return{n:0};
  const s=sorted(lengths),range=s.at(-1)-s[0];
  // How steady, said in words, only once there are three cycles to say it about.
  const steadiness=s.length<3?null:range<=7?'fairly steady':range<=20?'variable':'highly variable';
  return{n:s.length,min:s[0],max:s.at(-1),median:median(s),p25:quantile(s,.25),p75:quantile(s,.75),range,steadiness};
}

// ---- where she is now ------------------------------------------------------
// The only forecast offered is a count of her own past: of the cycles that had lasted this long, how many had
// ended within the next two weeks. It is shown only with enough of them to count, and never as a date.
export function now(days,today=dayKey()){
  const all=cycles(days,today),current=all.at(-1),done=all.filter(cycle=>!cycle.ongoing).map(cycle=>cycle.length);
  const stats=lengthStats(done);
  if(!current)return{cycleDay:null,stats,phase:phase(days,null,today,all)};
  const cycleDay=daysBetween(current.start,today)+1;
  const result={start:current.start,cycleDay,stats,completed:done.length,phase:phase(days,current,today,all)};
  if(done.length>=3){
    result.endedBy=done.filter(length=>length<cycleDay).length;
    const reached=done.filter(length=>length>=cycleDay);
    if(reached.length>=3)result.soon={of:reached.length,within:reached.filter(length=>length<cycleDay+14).length,days:14};
    result.longerThanAll=cycleDay>stats.max;
  }
  // Three months without a period is the point at which clinicians generally want to hear about it.
  result.longGap=cycleDay>90&&bleeding(days.get(today))<2;
  return result;
}

// ---- phase, only where the evidence is ---------------------------------------
// A sustained rise in waking temperature is the one sign that ovulation has already happened: three readings
// in a row above the highest of the six before them, the last at least 0.2 °C (0.3 °F) higher. LH tests are
// a weaker sign with PCOS, since LH can run high without ovulating, so they never confirm anything alone.
export function temperatureShift(days,from,to){
  const readings=[];
  for(let n=dayNumber(from);n<=dayNumber(to);n++){const t=temperature(days.get(keyOf(n)));if(t)readings.push({date:keyOf(n),...t});}
  for(let index=6;index+2<readings.length;index++){
    const before=readings.slice(index-6,index),unit=readings[index].unit;
    if(before.some(item=>item.unit!==unit))continue;
    const cover=Math.max(...before.map(item=>item.value)),rise=unit==='F'?0.3:0.2;
    const three=readings.slice(index,index+3);
    if(three.every(item=>item.unit===unit&&item.value>cover)&&three[2].value>=cover+rise-1e-9)return{shift:readings[index].date,ovulation:addDays(readings[index].date,-1),cover,unit};
  }
  return null;
}
export function fertileSigns(days,from,to){
  const signs=[];
  for(let n=dayNumber(from);n<=dayNumber(to);n++){const date=keyOf(n),data=days.get(date);if(!data)continue;if(data.cm==='eggwhite')signs.push({date,sign:'egg-white mucus'});if(data.lh==='pos')signs.push({date,sign:'positive LH test'});}
  return signs;
}
// Her own luteal lengths, from past cycles where a temperature shift was found: shift day to the next period.
export function lutealLengths(days,all){
  const out=[];
  for(const cycle of all){if(cycle.ongoing)continue;const shift=temperatureShift(days,cycle.start,cycle.end);if(shift)out.push(daysBetween(shift.shift,cycle.end)+1);}
  return out;
}
export function phase(days,current,today=dayKey(),all=[]){
  const todayFlow=bleeding(days.get(today));
  if(current&&todayFlow>=2&&today<=addDays(current.period.end,0))return{name:'Period',confidence:'observed',why:'You logged bleeding today.'};
  const from=current?current.start:addDays(today,-45);
  const shift=temperatureShift(days,from,today);
  if(shift){
    const since=daysBetween(shift.shift,today)+1,own=lutealLengths(days,all);
    const low=own.length>=2?Math.min(...own):10,high=own.length>=2?Math.max(...own):16;
    return{name:'Luteal (after ovulation)',confidence:'likely',since,ovulation:shift.ovulation,
      why:`Your temperature rose and stayed up from ${shift.shift}, which usually means ovulation happened a day or so before.`,
      window:{from:addDays(shift.shift,low-1),to:addDays(shift.shift,high-1),basis:own.length>=2?`your own ${own.length} past cycles`:'the usual 10–16 days after ovulation'}};
  }
  const signs=fertileSigns(days,addDays(today,-5),today).filter(item=>!current||item.date>=current.start);
  if(signs.length){
    const kinds=[...new Set(signs.map(item=>item.sign))];
    return{name:'Fertile signs',confidence:'possible',why:`You logged ${kinds.join(' and ')} in the last few days. That can come before ovulation, but with PCOS it can also appear without it, sometimes more than once a cycle.`,hint:'A waking temperature each morning is what can confirm it afterwards.'};
  }
  if(!current)return{name:'Not clear yet',confidence:'none',why:'Log a period to start measuring cycles.'};
  return{name:'Not clear yet',confidence:'none',why:'Nothing logged this cycle points to a phase yet. With irregular cycles the calendar alone can’t tell, so Cadence doesn’t guess.'};
}

// ---- patterns around a period -----------------------------------------------
// Every logged day is placed relative to the nearest period start, so cycles of any length line up.
function tagsOf(data){
  const tags=[...(data.symptoms||[]).map(id=>['symptoms',id]),...(data.mood||[]).map(id=>['mood',id])];
  if((data.pain??0)>=4)tags.push(['pain','pain']);
  return tags;
}
export function periodWindows(days){
  const found=periods(days),role=new Map();
  for(const [index,period] of found.entries()){
    for(let n=dayNumber(period.start);n<=dayNumber(period.end);n++)role.set(keyOf(n),{kind:'period',cycle:index});
    for(let back=1;back<=7;back++){const date=addDays(period.start,-back);if(!role.has(date))role.set(date,{kind:'before',cycle:index});}
  }
  return role;
}
export function timing(days){
  const role=periodWindows(days),groups={before:[],period:[],other:[]};
  for(const [date,data] of days){if(date===SETTINGS_DATE||!isLogged(data))continue;const r=role.get(date);groups[r?r.kind:'other'].push({date,data,cycle:r?.cycle});}
  const counts=new Map();
  for(const [kind,entries] of Object.entries(groups))for(const entry of entries)for(const [group,id] of tagsOf(entry.data)){
    const key=group+':'+id;if(!counts.has(key))counts.set(key,{group,id,before:0,period:0,other:0,cycles:{before:new Set(),period:new Set()}});
    const c=counts.get(key);c[kind]++;if(kind!=='other')c.cycles[kind].add(entry.cycle);
  }
  const findings=[];
  for(const c of counts.values())for(const kind of ['before','period']){
    const n=groups[kind].length,m=groups.other.length;if(n<5||m<5)continue;
    const rate=c[kind]/n,base=c.other/m;
    if(rate>=0.4&&rate-base>=0.25&&(base===0||rate/base>=1.6)&&c.cycles[kind].size>=2)
      findings.push({group:c.group,id:c.id,label:tagLabel(c.group,c.id),when:kind,rate,base,n,m,cycles:c.cycles[kind].size});
  }
  return{findings:findings.sort((a,b)=>(b.rate-b.base)-(a.rate-a.base)),days:{before:groups.before.length,period:groups.period.length,other:groups.other.length}};
}
// The same comparison as a picture: for each of her most frequent tags, how often it was logged on each day
// from ten before a period starts to seven after, across every period with logged days around it.
export function aroundStart(days,rows=6,before=10,after=7){
  const found=periods(days),offsets=[];for(let o=-before;o<=after;o++)offsets.push(o);
  const logged=offsets.map(()=>0),hits=new Map(),total=new Map();let used=0;
  for(const period of found){
    let any=false;
    for(const [i,o] of offsets.entries()){
      const data=days.get(addDays(period.start,o));if(!data||!isLogged(data))continue;any=true;logged[i]++;
      for(const [group,id] of tagsOf(data)){const key=group+':'+id;if(!hits.has(key))hits.set(key,offsets.map(()=>0));hits.get(key)[i]++;total.set(key,(total.get(key)||0)+1);}
    }
    if(any)used++;
  }
  const top=[...total].sort((a,b)=>b[1]-a[1]).slice(0,rows).map(([key])=>{const [group,id]=key.split(/:(.*)/s);return{group,id,label:tagLabel(group,id),rates:hits.get(key).map((h,i)=>logged[i]?h/logged[i]:null)};});
  return{offsets,logged,rows:top,periods:used};
}

// ---- pain -------------------------------------------------------------------
// Pain that tracks the period, and pain that does not. Pain away from the period, pain with bowel movements,
// peeing, or sex are the details an endometriosis specialist asks about, so they are counted plainly.
export function pain(days,today=dayKey(),span=90){
  const role=periodWindows(days),from=addDays(today,-span+1);
  const out={span,periodDays:0,periodPain:[],otherPainDays:0,severeDays:0,places:{},painkillerDays:0,logged:0,worst:0};
  for(const [date,data] of days){
    if(date===SETTINGS_DATE||date<from||date>today||!isLogged(data))continue;out.logged++;
    const r=role.get(date),p=data.pain??0;
    if(r?.kind==='period'){out.periodDays++;if(data.pain!=null)out.periodPain.push(p);}
    else if(p>=4&&r?.kind!=='before')out.otherPainDays++;
    if(p>=7)out.severeDays++;out.worst=Math.max(out.worst,p);
    for(const place of data.where||[])out.places[place]=(out.places[place]||0)+1;
    if((data.care||[]).some(id=>PAINKILLERS.has(id)))out.painkillerDays++;
  }
  out.periodAverage=out.periodPain.length?out.periodPain.reduce((a,b)=>a+b,0)/out.periodPain.length:null;
  return out;
}

// ---- how the rest of life relates ----------------------------------------------
// Each factor is compared on the days with it and the days without it, both the same day and the next.
// Bleeding days are left out of every comparison, so the period itself cannot pose as a food or a workout.
// A difference is reported only with at least five days on each side and a difference large against the
// day-to-day spread; and it is described as what it is, something that tends to go together.
const OUTCOMES=[
  {id:'energy',label:'energy',read:d=>d.energy??null,kind:'mean',better:'higher',unit:'/5',min:0.5},
  {id:'pain',label:'pain',read:d=>d.pain??null,kind:'mean',better:'lower',unit:'/10',min:1},
  {id:'lowmood',label:'a low mood',read:d=>d.mood?.length?(d.mood.some(id=>LOW_MOODS.has(id))?1:0):null,kind:'rate',better:'lower',min:0.2},
  {id:'bloating',label:'bloating',read:d=>isLogged(d)?((d.symptoms||[]).includes('bloating')?1:0):null,kind:'rate',better:'lower',min:0.2}
];
export function factorsOf(data,exercised){
  const out=new Set();
  if((data.move||[]).some(id=>id!=='rest')||exercised)out.add('exercise');
  for(const id of data.food||[])out.add('food:'+id);
  if(data.sleep&&data.sleep<=2)out.add('poorsleep');
  if(data.stress&&data.stress>=4)out.add('stress');
  return out;
}
function meanSd(values){const mean=values.reduce((a,b)=>a+b,0)/values.length;const sd=Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,values.length-1));return{mean,sd};}
// `exercisedOn(date)` asks Lift whether that day has training logged. A logged day with no movement tapped
// and nothing in Lift counts as a day without.
export function relations(days,exercisedOn=()=>undefined){
  const dated=[...days].filter(([date,data])=>date!==SETTINGS_DATE&&isLogged(data)).sort(([a],[b])=>a.localeCompare(b));
  const byDate=new Map(dated),factorDays=new Map();
  for(const [date,data] of dated){const lifted=exercisedOn(date);factorDays.set(date,factorsOf(data,lifted===true));}
  const factors=new Set();for(const set of factorDays.values())for(const f of set)factors.add(f);
  const findings=[];
  for(const factor of factors)for(const lag of [0,1])for(const outcome of OUTCOMES){
    if(lag===1&&!factor.startsWith('food:')&&factor!=='exercise')continue;
    const yes=[],no=[];
    for(const [date] of dated){
      const target=addDays(date,lag),data=byDate.get(target);if(!data||bleeding(data)>=2)continue;
      const value=outcome.read(data);if(value==null)continue;
      const has=factorDays.get(date).has(factor);
      (has?yes:no).push(value);
    }
    if(yes.length<5||no.length<5)continue;
    const a=meanSd(yes),b=meanSd(no),diff=a.mean-b.mean;
    const spread=Math.sqrt((a.sd**2+b.sd**2)/2)||(outcome.kind==='rate'?0.5:1);
    const effect=Math.abs(diff)/spread;
    if(Math.abs(diff)<outcome.min||effect<0.5)continue;
    const good=outcome.better==='higher'?diff>0:diff<0;
    findings.push({factor,outcome:outcome.id,lag,with:a.mean,without:b.mean,n:yes.length,m:no.length,effect,good,
      strength:yes.length>=10&&no.length>=10&&effect>=0.8?'consistent':'early',text:describe(factor,outcome,lag,a.mean,b.mean,yes.length,no.length)});
  }
  // One finding per factor and outcome: the clearer of same-day and next-day.
  const best=new Map();for(const f of findings){const key=f.factor+'|'+f.outcome;if(!best.has(key)||best.get(key).effect<f.effect)best.set(key,f);}
  return [...best.values()].sort((a,b)=>b.effect-a.effect);
}
// Sleep is logged about the night before, so "poor sleep" is read against the same day.
function lead(factor,lag){
  if(factor==='exercise')return lag?'The day after you moved':'On days you moved';
  if(factor==='poorsleep')return 'After a poor night’s sleep';
  if(factor==='stress')return 'On high-stress days';
  const name=tagLabel('food',factor.slice(5)).toLowerCase();
  return lag?`The day after ${name}`:`On days with ${name}`;
}
function describe(factor,outcome,lag,a,b,n,m){
  const value=x=>outcome.kind==='rate'?`${Math.round(x*100)}% of days`:`${(Math.round(x*10)/10).toFixed(1)}${outcome.unit}`;
  const subject=outcome.kind==='rate'?`you logged ${outcome.label} on ${value(a)}`:`your ${outcome.label} averaged ${value(a)}`;
  return `${lead(factor,lag)}, ${subject}, compared with ${value(b)} otherwise (${n} days vs ${m}).`;
}

// ---- logging coverage --------------------------------------------------------
export function coverage(days,today=dayKey(),span=30){let logged=0;for(let i=0;i<span;i++)if(isLogged(days.get(addDays(today,-i))||{}))logged++;return{logged,span};}

// ---- for a doctor --------------------------------------------------------------
// Plain text, the way Lift's Copy day works: everything a gynecologist asks in the first five minutes.
const long=key=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(dayNumber(key)*864e5));
export function doctorSummary(days,today=dayKey(),{name}={}){
  const all=cycles(days,today),done=all.filter(c=>!c.ongoing),stats=lengthStats(done.map(c=>c.length)),current=now(days,today);
  const eps=episodes(days),periodList=eps.filter(e=>e.kind==='period'),spots=eps.filter(e=>e.kind==='spotting');
  const p=pain(days,today,180),logged=[...days.keys()].filter(d=>d!==SETTINGS_DATE&&isLogged(days.get(d))).sort();
  const lines=[`CYCLE SUMMARY${name?` — ${name}`:''}`,`Prepared ${long(today)} from a daily log (${logged.length} days logged${logged.length?`, ${long(logged[0])} to ${long(logged.at(-1))}`:''}).`,''];
  lines.push('CYCLES');
  if(current.cycleDay)lines.push(`Last period started ${long(current.start)} — today is cycle day ${current.cycleDay}.`);else lines.push('No period logged yet.');
  if(stats.n){lines.push(`Completed cycles: ${stats.n}. Lengths: ${done.map(c=>c.length).join(', ')} days.`);lines.push(`Median ${Math.round(stats.median)} days, range ${stats.min}–${stats.max}${stats.steadiness?` (${stats.steadiness})`:''}.`);}
  if(periodList.length){const lengths=periodList.map(e=>e.length);lines.push(`Bleeding lasted ${Math.min(...lengths)}–${Math.max(...lengths)} days (median ${Math.round(median(lengths))}).`);}
  const heavy=[...days].filter(([d,v])=>d!==SETTINGS_DATE&&bleeding(v)>=4).length,clots=[...days].filter(([d,v])=>d!==SETTINGS_DATE&&v.clots).length;
  if(heavy||clots)lines.push(`Heavy or very heavy days: ${heavy}. Days with clots: ${clots}.`);
  if(spots.length)lines.push(`Spotting or bleeding between periods: ${spots.length} episode${spots.length===1?'':'s'} (${spots.map(s=>long(s.start)).slice(-6).join(', ')}).`);
  const preSpot=periodList.filter(e=>e.spottingBefore>=2).length;if(preSpot)lines.push(`Spotting for 2+ days before a period: ${preSpot} of ${periodList.length} periods.`);
  const shifts=done.filter(c=>temperatureShift(days,c.start,c.end)).length,withTemps=done.filter(c=>{let n=0;for(let d=dayNumber(c.start);d<=dayNumber(c.end);d++)if(temperature(days.get(keyOf(d))))n++;return n>=10;}).length;
  if(withTemps)lines.push(`Temperature charted in ${withTemps} cycle${withTemps===1?'':'s'}; a sustained post-ovulation rise was seen in ${shifts}.`);
  lines.push('','PAIN (last 180 days)');
  if(p.periodAverage!=null)lines.push(`Average pain on period days: ${p.periodAverage.toFixed(1)}/10. Worst logged: ${p.worst}/10.`);
  lines.push(`Days with pain 4/10 or more outside the period and the week before it: ${p.otherPainDays}.`);
  lines.push(`Days with pain 7/10 or more: ${p.severeDays}. Days a painkiller was taken: ${p.painkillerDays}.`);
  const places=Object.entries(p.places).sort((a,b)=>b[1]-a[1]);if(places.length)lines.push(`Where: ${places.map(([id,n])=>`${tagLabel('where',id).toLowerCase()} (${n} days)`).join(', ')}.`);
  const timingFound=timing(days).findings;
  if(timingFound.length){lines.push('','PATTERNS');for(const f of timingFound.slice(0,6))lines.push(`${f.label}: ${Math.round(f.rate*100)}% of ${f.when==='before'?'the 7 days before a period':'period days'} vs ${Math.round(f.base*100)}% of other days.`);}
  const symptomCounts=new Map(),careCounts=new Map();
  for(const [d,v] of days){if(d===SETTINGS_DATE||d<addDays(today,-179))continue;for(const id of v.symptoms||[])symptomCounts.set(id,(symptomCounts.get(id)||0)+1);for(const id of v.care||[])careCounts.set(id,(careCounts.get(id)||0)+1);}
  if(symptomCounts.size)lines.push('','MOST LOGGED SYMPTOMS (last 180 days)',[...symptomCounts].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([id,n])=>`${tagLabel('symptoms',id)} ${n}`).join(', '));
  if(careCounts.size)lines.push('','MEDICATION AND CARE LOGGED (days, last 180)',[...careCounts].sort((a,b)=>b[1]-a[1]).map(([id,n])=>`${tagLabel('care',id)} ${n}`).join(', '));
  lines.push('','Self-reported log. Patterns are associations in the log, not diagnoses.');
  return lines.join('\n');
}
