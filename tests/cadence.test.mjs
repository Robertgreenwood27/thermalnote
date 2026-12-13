import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { addDays, aroundStart, cycles, dayKey, daysBetween, doctorSummary, episodes, lengthStats, normalize, now, pain, periods, phase, relations, temperatureShift, timing } from '../public/cadence-core.js';
import { createApp, passwordHash } from '../server.mjs';

// A log built the way she would build it: a period lasting `len` days from each start, plus whatever else.
function log(starts,{len=5,extra={}}={}){
 const days=new Map();
 for(const start of starts)for(let i=0;i<len;i++)days.set(addDays(start,i),{flow:i===0||i===len-1?'light':i<3?'heavy':'medium'});
 for(const [date,data] of Object.entries(extra))days.set(date,{...days.get(date),...data});
 return days;
}

test('dates count whole days across daylight saving changes',()=>{
 assert.equal(daysBetween('2026-03-07','2026-03-09'),2);
 assert.equal(addDays('2026-10-31',2),'2026-11-02');
 assert.equal(dayKey(new Date(2026,10,29,2,30)),'2026-11-28','1:30am-ish still belongs to the night before');
 assert.equal(dayKey(new Date(2026,10,29,5)),'2026-11-29');
});

test('a period needs a medium day or two light days; spotting alone never starts a cycle',()=>{
 const days=new Map([['2026-01-01',{flow:'spotting'}],['2026-01-02',{flow:'spotting'}],['2026-01-10',{flow:'light'}],
  ['2026-02-01',{flow:'spotting'}],['2026-02-02',{flow:'light'}],['2026-02-03',{flow:'medium'}],['2026-02-05',{flow:'light'}],['2026-02-06',{flow:'spotting'}]]);
 const found=episodes(days);
 assert.deepEqual(found.map(e=>e.kind),['spotting','spotting','period']);
 const [period]=periods(days);
 assert.equal(period.start,'2026-02-02','spotting before the first real day does not move the start');
 assert.equal(period.spottingBefore,1);
 assert.equal(period.end,'2026-02-06','a quiet day inside bleeding does not split it');
 assert.equal(period.length,5);
 // Three quiet days do split it.
 const split=new Map([['2026-03-01',{flow:'medium'}],['2026-03-05',{flow:'medium'}]]);
 assert.equal(periods(split).length,2);
});

test('cycles are measured between observed periods, and the unfinished one is kept out of the averages',()=>{
 const days=log(['2026-01-01','2026-02-12','2026-04-20','2026-05-25']);
 const all=cycles(days,'2026-07-01');
 assert.deepEqual(all.map(c=>c.length),[42,67,35,38]);
 assert.equal(all.at(-1).ongoing,true);
 const stats=lengthStats(all.filter(c=>!c.ongoing).map(c=>c.length));
 assert.equal(stats.n,3);assert.equal(stats.median,42);assert.equal(stats.min,35);assert.equal(stats.max,67);assert.equal(stats.steadiness,'highly variable');
 assert.equal(lengthStats([30,31]).steadiness,null,'two cycles are not enough to call anything steady');
});

test('where she is now is counted from her own past cycles, never a standard length',()=>{
 const days=log(['2026-01-01','2026-02-05','2026-03-20','2026-04-25','2026-06-20','2026-07-30']);
 // Past lengths: 35, 43, 36, 56, 40.
 const state=now(days,addDays('2026-07-30',39)); // cycle day 40
 assert.equal(state.cycleDay,40);
 assert.equal(state.completed,5);
 assert.equal(state.endedBy,2,'two past cycles (35 and 36 days) had ended before day 40');
 assert.deepEqual(state.soon,{of:3,within:2,days:14},'of the three that reached day 40, two ended within two weeks');
 assert.equal(state.longGap,false);
 assert.equal(now(days,addDays('2026-07-30',95)).longGap,true);
 const fresh=now(log(['2026-07-01']),'2026-07-20');
 assert.equal(fresh.cycleDay,20);assert.equal(fresh.soon,undefined,'no forecast without enough history');
 assert.equal(now(new Map(),'2026-07-20').cycleDay,null);
});

test('a phase is named only on evidence: bleeding, a sustained temperature rise, or fertile signs',()=>{
 const days=log(['2026-05-01']);
 const today='2026-05-30',temps=[97.2,97.3,97.1,97.2,97.3,97.2,97.2,97.7,97.8,97.9];
 assert.equal(phase(days,cycles(days,today).at(-1),today).confidence,'none','cycle day alone says nothing');
 temps.forEach((t,i)=>days.set(addDays('2026-05-15',i),{temp:String(t)}));
 const shift=temperatureShift(days,'2026-05-01',today);
 assert.equal(shift.shift,'2026-05-22');assert.equal(shift.ovulation,'2026-05-21');assert.equal(shift.unit,'F');
 const p=phase(days,cycles(days,today).at(-1),today);
 assert.equal(p.name,'Luteal (after ovulation)');assert.equal(p.confidence,'likely');assert.equal(p.window.from,'2026-05-31');
 // Too small a rise is not a shift.
 const flat=log(['2026-05-01']);[97.2,97.3,97.1,97.2,97.3,97.2,97.2,97.4,97.4,97.4].forEach((t,i)=>flat.set(addDays('2026-05-15',i),{temp:String(t)}));
 assert.equal(temperatureShift(flat,'2026-05-01',today),null);
 // A positive LH test is only "possible", and says why.
 const lh=log(['2026-05-01']);lh.set('2026-05-28',{lh:'pos'});
 const signs=phase(lh,cycles(lh,today).at(-1),today);
 assert.equal(signs.confidence,'possible');assert.match(signs.why,/PCOS/);
 // Bleeding today is observed.
 assert.equal(phase(days,cycles(days,'2026-05-02').at(-1),'2026-05-02').confidence,'observed');
});

test('symptoms that cluster before periods are found, and one-off coincidences are not',()=>{
 const starts=['2026-01-01','2026-02-10','2026-03-25'];const days=log(starts);
 for(let n=0;n<110;n++){const date=addDays('2025-12-20',n);if(!days.has(date))days.set(date,{energy:3});}
 for(const s of starts)for(let b=1;b<=5;b++)days.set(addDays(s,-b),{energy:3,symptoms:['bloating','acne']});
 days.set('2026-02-20',{energy:3,symptoms:['headache']});
 const {findings}=timing(days);
 const before=findings.filter(f=>f.when==='before').map(f=>f.id);
 assert.ok(before.includes('bloating'));assert.ok(before.includes('acne'));
 assert.ok(!findings.some(f=>f.id==='headache'));
 const grid=aroundStart(days);
 const bloat=grid.rows.find(r=>r.id==='bloating');
 assert.equal(bloat.rates[grid.offsets.indexOf(-1)],1);
 assert.equal(bloat.rates[grid.offsets.indexOf(3)],0);
});

test('lifestyle comparisons need days on both sides and leave bleeding days out',()=>{
 const days=new Map();
 for(let n=0;n<30;n++){const date=addDays('2026-06-01',n),moved=n%2===0;days.set(date,{move:moved?['walk']:[],energy:moved?4:2,...(n<4?{flow:'heavy',energy:1}:{})});}
 const found=relations(days);
 const energy=found.find(f=>f.factor==='exercise'&&f.outcome==='energy'&&f.lag===0);
 assert.ok(energy);assert.equal(energy.with,4);assert.equal(energy.without,2);assert.equal(energy.good,true);
 assert.match(energy.text,/On days you moved, your energy averaged 4\.0/);
 assert.equal(energy.n+energy.m,26,'bleeding days are not compared');
 const few=new Map([...days].slice(0,8));
 assert.equal(relations(few).length,0,'a handful of days is not a pattern');
 // Lift counts as movement.
 const lift=new Map();for(let n=0;n<20;n++)lift.set(addDays('2026-06-01',n),{energy:n%2?2:4});
 assert.ok(relations(lift,date=>daysBetween('2026-06-01',date)%2===0).some(f=>f.factor==='exercise'));
});

test('pain away from the period is counted apart from period pain',()=>{
 const days=log(['2026-06-01'],{extra:{'2026-06-01':{pain:7},'2026-06-02':{pain:5},'2026-06-15':{pain:6,where:['bowel']},'2026-06-16':{pain:2}}});
 const p=pain(days,'2026-06-30');
 assert.equal(p.otherPainDays,1);assert.equal(p.periodAverage,6);assert.equal(p.severeDays,1);assert.equal(p.places.bowel,1);
});

test('the doctor summary lists cycles, bleeding, and pain in plain text',()=>{
 const days=log(['2026-01-01','2026-02-12','2026-04-20','2026-05-25'],{extra:{'2026-03-10':{flow:'spotting'},'2026-01-02':{pain:8,clots:true,care:['ibuprofen']}}});
 const text=doctorSummary(days,'2026-06-10');
 assert.match(text,/Completed cycles: 3\. Lengths: 42, 67, 35 days\./);
 assert.match(text,/cycle day 17/);
 assert.match(text,/between periods: 1 episode/);
 assert.match(text,/Days with clots: 1/);
 assert.match(text,/Ibuprofen 1/);
});

test('a day keeps only what can be logged',()=>{
 assert.deepEqual(normalize({flow:'heavy',pain:11,energy:3,symptoms:['cramps','cramps',4],bogus:1,note:'  '}),{flow:'heavy',energy:3,symptoms:['cramps']});
});

test('cycle days are private to each profile and version-checked',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'thermalnote-cadence-'));
 const a=randomUUID(),b=randomUUID();
 const {server}=await createApp({env:{APP_USERNAME:'robert',APP_PASSWORD_HASH:passwordHash(a),APP_EXTRA_USERS:`Cat:${passwordHash(b)}`},dataDirectory:dir});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 const call=(cookie,url,method='GET',data)=>fetch(origin+url,{method,headers:{origin,'content-type':'application/json',cookie},body:data===undefined?undefined:JSON.stringify(data)});
 const login=async(username,password)=>(await call('',`/api/login`,'POST',{username,password})).headers.get('set-cookie').split(';')[0];
 try{
  assert.equal((await call('','/api/cycle')).status,401);
  const cat=await login('cat',b),robert=await login('robert',a);
  const saved=await(await call(cat,'/api/cycle/2026-11-29','PUT',{data:{flow:'medium',pain:4},version:0})).json();
  assert.equal(saved.version,1);
  assert.equal((await call(cat,'/api/cycle/2026-11-29','PUT',{data:{flow:'heavy'},version:0})).status,409,'a stale save is refused');
  assert.equal((await call(cat,'/api/cycle/2026-11-29','PUT',{data:{flow:'heavy'},version:1})).status,200);
  assert.equal((await call(cat,'/api/cycle/not-a-day','PUT',{data:{},version:0})).status,400);
  assert.deepEqual(await(await call(robert,'/api/cycle')).json(),[],'nobody else sees her days');
  const [day]=await(await call(cat,'/api/cycle')).json();
  assert.equal(day.date,'2026-11-29');assert.deepEqual(day.data,{flow:'heavy'});assert.equal(day.version,2);
  assert.equal((await fetch(origin+'/api/cycle/2026-11-30',{method:'PUT',headers:{origin:'https://evil.example','content-type':'application/json',cookie:cat},body:'{"data":{},"version":0}'})).status,403);
 }finally{server.close();await rm(dir,{recursive:true,force:true});}
});
