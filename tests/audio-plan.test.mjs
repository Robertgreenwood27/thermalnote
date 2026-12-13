import test from 'node:test';
import assert from 'node:assert/strict';
import { progressFrom, mastery, heatOf, buildPlan, domainMastery, overall, need } from '../public/audio-plan.js';
import { DAY } from '../public/marks.js';

const T=Date.UTC(2026,11,1);
const item=(id,domain='2.0 Networking',extra={})=>({id,core:'1201',domain,question:id,options:[{text:'a'},{text:'b'}],answer:['A'],explanation:'',audio:true,visual:false,...extra});
let n=0;const at=(question,result,time,extra={})=>({id:`a${++n}`,question,result,at:time,repeats:0,...extra});
// A repeatable stream of numbers, so the weighted orders can be checked.
const seeded=(seed=7)=>()=>((seed=Math.imul(seed^(seed>>>15),2246822519)+0x9e3779b9>>>0)/2**32);

test('right answers cool a question exactly as recalls cool a card; a miss makes it red again',()=>{
 const progress=progressFrom([at('q','correct',T),at('q','correct',T+DAY),at('q','wrong',T+3*DAY)]);
 const p=progress.get('q');
 assert.equal(p.recalls,0);assert.equal(p.lapses,1);assert.equal(p.correct,2);assert.equal(p.wrong,1);assert.equal(p.last,'wrong');
 assert.equal(heatOf(p,T+3*DAY),'red');
 const good=progressFrom([at('g','correct',T),at('g','correct',T+DAY),at('g','correct',T+3*DAY)]).get('g');
 assert.equal(good.recalls,3);
 assert.ok(mastery(good,T+3*DAY+3600e3)>0.9);
 assert.ok(mastery(good,T+30*DAY)<mastery(good,T+4*DAY),'mastery fades with time, and the question comes back');
});

test('a correct answer after hearing the question again counts as hard',()=>{
 const p=progressFrom([at('q','correct',T),at('q','correct',T+DAY,{repeats:2})]).get('q');
 assert.equal(p.recalls,1,'hard keeps the recall count rather than raising it');
});

test("skips, passive listening, and the same attempt twice change nothing",()=>{
 const once=at('q','correct',T);
 const p=progressFrom([once,{...once},at('q','skipped',T+1),at('q','passive',T+2)]).get('q');
 assert.equal(p.graded,1);assert.equal(p.recalls,1);assert.equal(p.skipped,1);assert.equal(p.heard,1);
});

test("\"I don't know\" flags a question until it is answered right twice running",()=>{
 const log=[at('q','unknown',T)];
 assert.equal(progressFrom(log).get('q').flagged,true);
 log.push(at('q','correct',T+DAY));assert.equal(progressFrom(log).get('q').flagged,true);
 log.push(at('q','correct',T+2*DAY));assert.equal(progressFrom(log).get('q').flagged,false);
});

test('missed and flagged questions come first far more often than mastered ones',()=>{
 const items=[item('mastered'),item('missed'),item('new')];
 const attempts=[at('mastered','correct',T-10*DAY),at('mastered','correct',T-9*DAY),at('mastered','correct',T-6*DAY),at('mastered','correct',T-1*DAY),at('missed','wrong',T-DAY)];
 const progress=progressFrom(attempts),random=seeded(),first={};
 for(let run=0;run<400;run++){const [lead]=buildPlan({items,progress,now:T,random});first[lead.id]=(first[lead.id]||0)+1;}
 assert.ok(first.missed>first.new&&first.new>(first.mastered||0),JSON.stringify(first));
 assert.ok(need(progress.get('missed'),T)>need(progress.get('mastered'),T));
});

test('each study mode picks the right questions',()=>{
 const items=[item('n1'),item('n2','3.0 Hardware'),item('w1'),item('w2','3.0 Hardware'),item('ok'),item('pic','3.0 Hardware',{visual:true,audio:false})];
 const attempts=[at('w1','wrong',T-DAY),at('w2','unknown',T-DAY),at('w2','correct',T-DAY/2),at('ok','correct',T-2*DAY),at('ok','correct',T-DAY)];
 const progress=progressFrom(attempts),random=seeded(3);
 const ids=list=>list.map(entry=>entry.id).sort();
 assert.deepEqual(ids(buildPlan({items,progress,now:T,random})),['n1','n2','ok','w1','w2'],'pictures are never in an audio session');
 assert.deepEqual(ids(buildPlan({items,progress,mode:'missed',now:T,random})),['w1','w2'],'wrong last time, or still flagged');
 assert.deepEqual(ids(buildPlan({items,progress,mode:'domain',domain:'3.0 Hardware',now:T,random})),['n2','w2']);
 const weakest=buildPlan({items,progress,mode:'weakest',now:T,random}).map(entry=>entry.id);
 assert.equal(weakest[0],'w1');assert.ok(!weakest.includes('n1'),'weakest is about what you have tried');
 assert.equal(buildPlan({items,progress,mode:'random',now:T,random,limit:2}).length,2);
});

test('category mastery counts unseen questions as not yet known',()=>{
 const items=[item('a'),item('b'),item('c','3.0 Hardware',{visual:true,audio:false})];
 const progress=progressFrom([at('a','correct',T-DAY),at('a','correct',T-DAY/2),at('a','unknown',T-DAY/4)]);
 const rows=domainMastery(items,progress,T);
 assert.deepEqual(rows.map(row=>[row.domain,row.total,row.audio,row.seen,row.flagged]),[['2.0 Networking',2,2,1,1],['3.0 Hardware',1,0,0,0]]);
 assert.ok(rows[0].mastery<0.5);
 assert.equal(overall(items,progress,T).total,3);
});
