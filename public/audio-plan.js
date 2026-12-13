// Which questions to ask, and in what order. Memory works the way it does for cards in the drill:
// the same half-lives, the same forgot / hard / got, the same red-to-blue cooling. A question answered
// right cools and comes round less often; a miss turns it red and it comes round soon.
import { review, retention, tier, TIER_NAMES, DUE } from './marks.js';
import { CORES } from './audio-bank.js';

export const MODES={
 all:'All questions',
 weakest:'Weakest',
 missed:'Missed',
 domain:'One category',
 random:'Random',
 passive:'Listen only'
};
// A correct answer that needed the question again is a hard recall, not an easy one.
const grade=attempt=>attempt.result==='correct'?(attempt.repeats>0?'hard':'got'):attempt.result==='wrong'||attempt.result==='unknown'?'forgot':null;

// Folds every attempt ever made into where each question stands now. Attempts are an append-only log,
// so two phones, a replayed offline queue, or the same attempt arriving twice all come out the same.
export function progressFrom(attempts){
 const byQuestion=new Map(),seen=new Set();
 for(const attempt of [...attempts].sort((a,b)=>a.at-b.at||String(a.id).localeCompare(String(b.id)))){
  if(!attempt?.question||seen.has(attempt.id))continue;seen.add(attempt.id);
  const p=byQuestion.get(attempt.question)||{recalls:0,lapses:0,reviewed:attempt.at,created:attempt.at,graded:0,correct:0,wrong:0,unknown:0,skipped:0,heard:0,streak:0,flagged:false,last:null,lastAt:0};
  const result=grade(attempt);
  if(result){
   Object.assign(p,review(p,result,attempt.at));
   p.graded++;p.last=attempt.result;p.lastAt=attempt.at;
   if(attempt.result==='correct'){p.correct++;p.streak++;}else{p[attempt.result]++;p.streak=0;}
   // "I don't know" marks a question for review; two right in a row clears it.
   if(attempt.result==='unknown')p.flagged=true;else if(p.streak>=2)p.flagged=false;
  }
  else if(attempt.result==='skipped')p.skipped++;
  else if(attempt.result==='passive')p.heard++;
  byQuestion.set(attempt.question,p);
 }
 return byQuestion;
}
// 0 is unknown or forgotten, 1 is as fresh as it gets. Never seen is 0.
export const mastery=(p,now=Date.now())=>p&&p.graded?retention(p,now):0;
export function heatOf(p,now=Date.now()){if(!p||!p.graded)return'new';const level=tier(p,now);return level<TIER_NAMES.length?TIER_NAMES[level]:'cool';}
// How much a question needs asking. Weighted, never absolute, so a session is not the same list every time.
export function need(p,now=Date.now()){
 if(!p||!p.graded)return 0.9;
 let weight=Math.max(0.04,1-retention(p,now));
 if(p.flagged)weight+=1;
 if(p.last==='wrong'||p.last==='unknown')weight+=0.6;
 weight+=Math.min(0.5,p.lapses*0.1);
 return weight;
}
const shuffle=(list,random)=>{const copy=list.slice();for(let index=copy.length-1;index>0;index--){const pick=Math.floor(random()*(index+1));[copy[index],copy[pick]]=[copy[pick],copy[index]];}return copy;};
// Weighted random order (Efraimidis–Spirakis): heavier questions tend to come first without always coming first.
const weightedOrder=(list,weigh,random)=>list.map(item=>({item,key:random()**(1/Math.max(1e-6,weigh(item)))})).sort((a,b)=>b.key-a.key).map(entry=>entry.item);

// Returns the questions for a session, best first. The session itself goes round again when they run out.
export function buildPlan({items=[],attempts=[],progress=progressFrom(attempts),mode='all',domain='',now=Date.now(),random=Math.random,limit=0}={}){
 let pool=items.filter(item=>item.audio!==false&&!item.visual);
 if(mode==='domain'&&domain)pool=pool.filter(item=>item.domain===domain||item.core===domain);
 const p=item=>progress.get(item.id);
 let ordered;
 switch(mode){
  case 'random':ordered=shuffle(pool,random);break;
  case 'weakest':
   ordered=pool.filter(item=>p(item)?.graded).sort((a,b)=>mastery(p(a),now)-mastery(p(b),now)||(p(b).lapses-p(a).lapses));
   ordered=ordered.filter((item,index)=>index<10||mastery(p(item),now)<DUE).slice(0,25);
   break;
  case 'missed':ordered=weightedOrder(pool.filter(item=>p(item)&&(p(item).flagged||p(item).last==='wrong'||p(item).last==='unknown')),item=>need(p(item),now),random);break;
  default:ordered=weightedOrder(pool,item=>need(p(item),now),random);
 }
 return limit?ordered.slice(0,limit):ordered;
}
// Only what the voice loop needs. It is small enough to hand to the phone in one go.
export const sessionItem=item=>({id:item.id,question:item.question,...(item.spoken?{spoken:item.spoken}:{}),options:item.options,answer:item.answer,explanation:item.explanation||''});

// Mastery by exam category, for the summary on the Audio page.
export function domainMastery(items,progress,now=Date.now()){
 const rows=new Map();
 for(const item of items){
  const key=item.domain||'Uncategorised';
  const row=rows.get(key)||{domain:key,core:item.core,total:0,audio:0,seen:0,flagged:0,mastery:0,due:0};
  const q=progress.get(item.id);
  row.total++;if(item.audio&&!item.visual)row.audio++;
  if(q?.graded){row.seen++;row.mastery+=mastery(q,now);if(retention(q,now)<DUE)row.due++;}
  if(q?.flagged)row.flagged++;
  rows.set(key,row);
 }
 // A category's mastery counts unseen questions as zero: you have not shown you know them yet.
 // Core 1's domains, then Core 2's, each in exam order.
 const part=core=>CORES[core]==='core1'||core==='1'?1:CORES[core]==='core2'||core==='2'?2:3;
 return [...rows.values()].map(row=>({...row,part:part(row.core),mastery:row.total?row.mastery/row.total:0})).sort((a,b)=>a.part-b.part||a.domain.localeCompare(b.domain,undefined,{numeric:true}));
}
export function overall(items,progress,now=Date.now()){
 const rows=domainMastery(items,progress,now),total=rows.reduce((sum,row)=>sum+row.total,0);
 return{total,audio:rows.reduce((sum,row)=>sum+row.audio,0),seen:rows.reduce((sum,row)=>sum+row.seen,0),flagged:rows.reduce((sum,row)=>sum+row.flagged,0),
  mastery:total?rows.reduce((sum,row)=>sum+row.mastery*row.total,0)/total:0};
}
