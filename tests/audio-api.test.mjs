import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { createApp, passwordHash, cleanAttempt } from '../server.mjs';
const robertPass=randomUUID(),catPass=randomUUID();

test('questions import, answers log once each, and nobody sees anyone else’s',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'thermalnote-audio-'));
 const env={APP_USERNAME:'robert',APP_PASSWORD_HASH:passwordHash(robertPass),APP_EXTRA_USERS:`Cat:${passwordHash(catPass)}`};
 const {server}=await createApp({env,dataDirectory:dir});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 const call=(cookie,url,method='GET',data)=>fetch(origin+url,{method,headers:{origin,'content-type':'application/json',cookie},body:data===undefined?undefined:JSON.stringify(data)});
 const signIn=async(username,password)=>(await call('','/api/login','POST',{username,password})).headers.get('set-cookie').split(';')[0];
 try{
  assert.equal((await call('','/api/audio')).status,401);
  const robert=await signIn('robert',robertPass),cat=await signIn('cat',catPass);
  const text='1. Which port does SMTP use?\nA. 21\nB. 25\nAnswer: B\nExplanation: Port 25.\n\n2. Broken question\nA. only one\nAnswer: A';
  const preview=await (await call(robert,'/api/questions','POST',{text,dryRun:true})).json();
  assert.equal(preview.imported,0);assert.equal(preview.items.length,1);assert.equal(preview.problems.length,1);
  assert.deepEqual((await (await call(robert,'/api/audio')).json()).questions,[],'a preview stores nothing');
  const imported=await (await call(robert,'/api/questions','POST',{text})).json();
  assert.equal(imported.imported,1);
  const id=imported.items[0].id;
  // Importing it again with a better explanation updates it in place.
  await call(robert,'/api/questions','POST',{text:text.replace('Port 25.','SMTP relays on 25.')});
  let bank=await (await call(robert,'/api/audio')).json();
  assert.equal(bank.questions.length,1);assert.equal(bank.questions[0].explanation,'SMTP relays on 25.');
  const attempt={id:'s1-1',question:id,result:'correct',at:Date.now(),repeats:0,ms:1500,mode:'voice',session:'s1',chosen:['B'],heard:'bravo',extra:'dropped'};
  const saved=await (await call(robert,'/api/attempts','POST',{attempts:[attempt,attempt,{id:'bad id!',question:id,result:'correct',at:1}]})).json();
  assert.equal(saved.rejected,1);
  await call(robert,'/api/attempts','POST',{attempts:[attempt]});
  bank=await (await call(robert,'/api/audio')).json();
  assert.equal(bank.attempts.length,1,'the same answer sent again is stored once');
  assert.equal(bank.attempts[0].extra,undefined);assert.equal(bank.attempts[0].heard,'bravo');
  assert.deepEqual(await (await call(cat,'/api/audio')).json(),{questions:[],attempts:[]});
  assert.equal((await call(cat,`/api/questions/${id}`,'DELETE',{})).status,200);
  assert.equal((await (await call(robert,'/api/audio')).json()).questions.length,1,'deleting by id only reaches your own bank');
  assert.equal((await call(robert,`/api/questions/${id}`,'DELETE',{})).status,200);
  bank=await (await call(robert,'/api/audio')).json();
  assert.equal(bank.questions.length,0);assert.equal(bank.attempts.length,1,'history outlives the question');
  assert.equal((await fetch(origin+'/audio-core.js')).status,200);
  assert.match((await fetch(origin+'/audio-sample.json')).headers.get('content-type'),/json/);
 }finally{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
});

test('attempts are cut down to what they may carry',()=>{
 assert.equal(cleanAttempt({id:'a',question:'q',result:'maybe',at:1}),null);
 assert.equal(cleanAttempt({id:'a',question:'q',result:'correct',at:-1}),null);
 assert.deepEqual(cleanAttempt({id:'a',question:'q',result:'wrong',at:5,chosen:['C','Z'],repeats:-3}),{id:'a',question:'q',result:'wrong',at:5,repeats:0,ms:0,chosen:['C']});
});
