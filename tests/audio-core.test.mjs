import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUtterance, interpret, isEcho, createSession, questionScript, answerScript } from '../public/audio-core.js';

const answer=text=>{const result=parseUtterance(text);return result.kind==='answer'?result.choices.map(index=>'ABCDEFGH'[index]).join(''):result.kind==='command'?`!${result.command}`:'?';};

test('single letters are understood however the recogniser spells them',()=>{
 for(const [heard,expected] of [['A','A'],['a.','A'],['B','B'],['bee','B'],['Be.','B'],['C','C'],['see','C'],['sea','C'],['D','D'],['dee','D'],['the','D'],['hey','A'],['eh','A'],['for','D'],['two','B'],['to','B'],['3','C'],['number four','D'],['option B','B'],['letter c','C'],['Alpha','A'],['bravo.','B'],['Charlie','C'],['delta','D'],['the answer is C','C'],["I think it's B",'B'],["I'll go with delta",'D'],['my final answer is a','A'],['B as in bravo','?'],['the second one','B'],['third','C']])
  assert.equal(answer(heard),expected,`"${heard}"`);
});

test('several answers can be given together for choose-two questions',()=>{
 assert.equal(answer('A and C'),'AC');
 assert.equal(answer('bravo delta'),'BD');
 assert.equal(answer('C, A'),'AC');
 assert.equal(answer('one and four'),'AD');
 assert.equal(answer('B and B'),'B','the same letter twice is one answer');
});

test('a correction keeps only what came after it',()=>{
 assert.equal(answer('B no wait C'),'C');
 assert.equal(answer('A, actually D'),'D');
 assert.equal(answer('sorry'),'?');
});

test('chatter and noise are unclear, never a guess',()=>{
 for(const heard of ["it's a good question",'hello there','the dog barked','','   ','turn the music down','what time is it'])assert.equal(answer(heard),'?',`"${heard}"`);
});

test('every voice command is recognised in its common phrasings',()=>{
 const cases={repeat:['repeat','say that again','again please','come again','what','read the question again'],skip:['skip','next','pass','skip this one','next question'],explain:['explain','why','explain that','explanation please'],pause:['pause','stop','hold on','wait'],resume:['resume','continue','keep going',"I'm back"],unknown:["I don't know",'i dont know','no idea','not sure','I give up'],end:['end session','stop the session','end the session',"I'm done",'quit studying']};
 for(const [command,phrases] of Object.entries(cases))for(const phrase of phrases)assert.equal(answer(phrase),`!${command}`,`"${phrase}"`);
 assert.equal(answer("I don't know why"),'!unknown','not knowing outranks asking why');
});

test('the first recogniser guess that means something is the one used',()=>{
 assert.deepEqual(interpret(['the dog','bravo']),{kind:'answer',choices:[1]});
 assert.equal(interpret(['mumble','grumble']).kind,'unclear');
});

test('our own voice coming back through the microphone is recognised as an echo',()=>{
 const spoken='Question 1. Which port does SMTP use? A: 21. B: 25. C: 110. D: 143.';
 assert.ok(isEcho('which port does smtp use',spoken));
 assert.ok(!isEcho('B',spoken),'a short answer is never mistaken for an echo');
 assert.ok(!isEcho('I think it is twenty five',spoken));
});

const Q1={id:'q1',question:'Which port does SMTP use?',options:[{text:'21'},{text:'25'},{text:'110'},{text:'143'}],answer:['B'],explanation:'SMTP sends mail on port 25.'};
const Q2={id:'q2',question:'Which two are private IPv4 ranges? Choose two.',options:[{text:'10.0.0.0/8'},{text:'8.8.8.0/24'},{text:'192.168.0.0/16'},{text:'1.1.1.0/24'}],answer:['A','C'],explanation:'RFC 1918 reserves 10/8, 172.16/12 and 192.168/16.'};
const Q3={id:'q3',question:'Which tool tests a cable run end to end?',options:[{text:'Cable tester'},{text:'Multimeter'},{text:'Loopback plug'},{text:'Toner'}],answer:['A'],explanation:'A cable tester checks each pair.'};

// Plays the host: carries out effects, answering each listen with the next scripted line.
function host(session,lines){
 const log=[],records=[];let finished=null,guard=0;
 let pending=session.dispatch({type:'start'});
 while(pending.length&&guard++<500){
  const effects=pending;pending=[];
  for(const effect of effects){
   log.push(effect.type==='speak'?`say:${effect.text}`:effect.type==='cue'?`cue:${effect.sound}`:effect.type==='listen'?`listen:${effect.mode}`:effect.type);
   if(effect.type==='record')records.push(effect.attempt);
   if(effect.type==='finished')finished=effect.summary;
   if(effect.type==='speak')pending=session.dispatch({type:'spoken',ticket:effect.ticket});
   if(effect.type==='wait')pending=session.dispatch({type:'waited',ticket:effect.ticket});
   if(effect.type==='listen'){
    const line=lines.shift();
    if(line===undefined)pending=session.dispatch({type:'heard',ticket:effect.ticket,texts:['end session']});
    else if(line===null)pending=session.dispatch({type:'silence',ticket:effect.ticket});
    else if(typeof line==='object')pending=session.dispatch({ticket:effect.ticket,...line});
    else pending=session.dispatch({type:'heard',ticket:effect.ticket,texts:[line]});
   }
  }
 }
 return{log,records,finished,snap:session.snapshot()};
}

test('a correct answer chimes, an after-answer pause passes, and the next question follows',()=>{
 const {log,records}=host(createSession({items:[Q1,Q3],sessionId:'s'}),['B',null,'A',null]);
 assert.deepEqual(records.map(record=>[record.question,record.result]),[['q1','correct'],['q3','correct']]);
 const firstQuestion=log.findIndex(line=>line.startsWith('say:Question 1.'));
 assert.deepEqual(log.slice(firstQuestion+1,firstQuestion+6),['cue:listen','listen:answer','record','cue:correct','cue:listen']);
 assert.equal(records[0].id,'s-1');assert.equal(records[1].id,'s-2');
});

test('a wrong answer gives the right one with its explanation, and the question comes back later',()=>{
 const {log,records}=host(createSession({items:[Q1,Q3],sessionId:'s'}),['C',null,'A',null,'B',null]);
 assert.ok(log.includes('cue:wrong'));
 assert.ok(log.some(line=>line==='say:Not quite. The answer is B: 25. SMTP sends mail on port 25.'));
 assert.deepEqual(records.map(record=>`${record.question}:${record.result}`),['q1:wrong','q3:correct','q1:correct']);
 assert.deepEqual(records[0].chosen,['C']);
});

test('mumbling is never marked wrong; after three tries the question is set aside',()=>{
 const {records,log}=host(createSession({items:[Q1],sessionId:'s',options:{maxRequeues:0}}),['the dog','lawnmower','hmm what time',undefined]);
 assert.equal(records.filter(record=>record.result==='wrong').length,0);
 assert.ok(log.some(line=>line.startsWith('say:Sorry, I did not catch that. Say A, B, C, or D, or say repeat.')));
 assert.ok(log.some(line=>line.includes('Let us come back to that one.')));
});

test('a letter that is not an option is asked about rather than graded',()=>{
 const {records,log}=host(createSession({items:[Q1]}),['foxtrot','B',null]);
 assert.ok(log.includes('say:There is no option F. Say A, B, C, or D.'));
 assert.deepEqual(records.map(record=>record.result),['correct']);
});

test('choose-two questions need both answers, in any order',()=>{
 const half=host(createSession({items:[Q2]}),['A','C and A',null]);
 assert.ok(half.log.includes('say:A. And the other one?'),'half an answer is kept and the rest asked for');
 assert.deepEqual(half.records.map(record=>record.result),['correct']);
 const split=host(createSession({items:[Q2]}),['C','A',null]);
 assert.deepEqual(split.records.map(record=>`${record.result}:${record.chosen}`),['correct:A,C'],'"C", then "A", makes C and A');
 const same=host(createSession({items:[Q2]}),['C','see','A',null]);
 assert.ok(same.log.some(line=>line.includes('I have C so far. Say the other one.')));
 assert.deepEqual(same.records.map(record=>record.result),['correct']);
 const pick3={id:'p3',question:'Which three send or receive email? Choose three.',options:[{text:'SMTP'},{text:'IMAP'},{text:'POP3'},{text:'DHCP'},{text:'SSH'}],answer:['A','B','C']};
 const three=host(createSession({items:[pick3]}),['A and B','C and D','A, B and C',null]);
 assert.ok(three.log.some(line=>line.includes('That makes more than three.')));
 assert.deepEqual(three.records.map(record=>record.result),['correct'],'too many letters starts over instead of grading');
 const wrong=host(createSession({items:[Q2],options:{maxRequeues:0}}),['A and B',null]);
 assert.deepEqual(wrong.records.map(record=>record.result),['wrong']);
 assert.ok(wrong.log.some(line=>line.includes('The answers are A: 10.0.0.0/8; and C: 192.168.0.0/16.')));
});

test('repeat, skip, explain, and I don\'t know do what they say',()=>{
 const {log,records}=host(createSession({items:[Q1,Q3,Q2],options:{maxRequeues:0}}),['repeat','B','explain',null,'skip',"I don't know",null]);
 assert.ok(log.some(line=>line.startsWith('say:Again. Which port')));
 assert.ok(log.includes('say:SMTP sends mail on port 25.'),'explain after answering reads the explanation');
 assert.deepEqual(records.map(record=>`${record.question}:${record.result}`),['q1:correct','q3:skipped','q2:unknown']);
 assert.equal(records[0].repeats,1);
 assert.ok(log.some(line=>line.startsWith('say:Skipped. Question 3.')));
});

test('silence prompts, then reads the options, then pauses; resume asks the question again',()=>{
 const {log,snap}=host(createSession({items:[Q1]}),[null,null,null,'B','resume','B',null]);
 const said=log.filter(line=>line.startsWith('say:'));
 assert.ok(said.some(line=>line.startsWith('say:Your answer?')));
 assert.ok(said.some(line=>line.startsWith('say:The options are.')));
 assert.ok(said.some(line=>line.startsWith('say:No answer heard')));
 assert.ok(log.includes('listen:paused'));
 assert.ok(said.some(line=>line.startsWith('say:Resuming. Again. Which port')),'an answer said while paused is ignored');
 assert.equal(snap.stats.correct,1);
});

test('pause by voice and by button, end by voice with a summary',()=>{
 const session=createSession({items:[Q1,Q3]});
 const [speak]=session.dispatch({type:'start'});
 const listening=session.dispatch({type:'spoken',ticket:speak.ticket}).find(effect=>effect.type==='listen');
 const paused=session.dispatch({type:'heard',ticket:listening.ticket,texts:['pause']});
 assert.deepEqual(paused.map(effect=>effect.type),['stop','speak']);
 assert.equal(session.snapshot().phase,'paused');
 const resumed=session.dispatch({type:'toggle'});
 assert.match(resumed.at(-1).text,/^Resuming\. Again\./);
 const ended=session.dispatch({type:'end'});
 assert.equal(ended.at(-1).text,'Session over. See you next time.');
 assert.deepEqual(session.dispatch({type:'spoken',ticket:ended.at(-1).ticket}),[{type:'finished',summary:{asked:1,correct:0,wrong:0,unknown:0,skipped:0,flagged:0}}]);
});

test('a reply to something already cut off never moves the session',()=>{
 const session=createSession({items:[Q1,Q3]});
 const [speak]=session.dispatch({type:'start'});
 session.dispatch({type:'pause'});
 assert.deepEqual(session.dispatch({type:'spoken',ticket:speak.ticket}),[],'the question that was interrupted finishing late is ignored');
 assert.deepEqual(session.dispatch({type:'heard',ticket:speak.ticket,texts:['B']}),[]);
 assert.equal(session.snapshot().stats.correct,0);
});

test('a phone call stops everything; afterwards the question starts again',()=>{
 const session=createSession({items:[Q1]});
 const [speak]=session.dispatch({type:'start'});
 const listen=session.dispatch({type:'spoken',ticket:speak.ticket}).at(-1);
 assert.deepEqual(session.dispatch({type:'interrupted'}),[{type:'stop'}]);
 assert.deepEqual(session.dispatch({type:'heard',ticket:listen.ticket,texts:['B']}),[]);
 const back=session.dispatch({type:'interruptionEnded',resume:true});
 assert.match(back.at(-1).text,/^Resuming\. Again\. Which port/);
 const quiet=createSession({items:[Q1]});quiet.dispatch({type:'start'});quiet.dispatch({type:'interrupted'});
 assert.equal(quiet.dispatch({type:'interruptionEnded',resume:false}).at(-1).mode,'paused','without permission to resume it listens for resume');
 assert.equal(quiet.snapshot().phase,'paused');
 const held=createSession({items:[Q1]});held.dispatch({type:'start'});held.dispatch({type:'pause'});held.dispatch({type:'interrupted'});
 assert.ok(!held.dispatch({type:'interruptionEnded',resume:true}).some(effect=>effect.type==='speak'),'a session paused by hand stays paused after the page comes back');
 assert.equal(held.snapshot().phase,'paused');
});

test('without a microphone the session carries on as passive review',()=>{
 const {log,records,snap}=host(createSession({items:[Q1],options:{maxRequeues:0,rounds:1}}),[{type:'listenError',error:'denied'}]);
 assert.ok(log.some(line=>line.startsWith('say:The microphone is not available')));
 assert.ok(log.includes('wait'));
 assert.ok(log.some(line=>line.startsWith('say:The answer is B: 25.')));
 assert.equal(snap.mode,'passive');
 assert.deepEqual(records.map(record=>record.result),['passive']);
});

test('recognition errors retry, then pause instead of looping forever',()=>{
 const err={type:'listenError',error:'other'};
 const {log,snap}=host(createSession({items:[Q1]}),[err,err,err]);
 assert.equal(log.filter(line=>line==='wait').length,2);
 assert.ok(log.some(line=>line.startsWith('say:Speech recognition is not working')));
 assert.equal(snap.phase,'paused');
});

test('passive review reads, waits, and answers without listening',()=>{
 const {log,records}=host(createSession({items:[Q1,Q3],mode:'passive',options:{thinkMs:10,rounds:1}}),[]);
 assert.ok(!log.some(line=>line.startsWith('listen')));
 assert.deepEqual(records.map(record=>record.result),['passive','passive']);
 assert.ok(log.at(-2).startsWith('say:Session over.'));
});

test('when the questions run out it goes round again, missed ones first',()=>{
 const {log,records}=host(createSession({items:[Q1,Q3],options:{maxRequeues:0}}),['A',null,'A',null,'B',null]);
 assert.ok(log.some(line=>line.includes('Going round again, missed ones first. Question 3. Which port')));
 assert.deepEqual(records.map(record=>`${record.question}:${record.result}`),['q1:wrong','q3:correct','q1:correct']);
});

test('the scripts read naturally',()=>{
 assert.equal(questionScript(Q1,4),'Question 4. Which port does SMTP use? A: 21. B: 25. C: 110. D: 143.');
 assert.equal(questionScript({...Q2,question:'Which are private ranges?'},1).includes('Choose two.'),true);
 assert.equal(answerScript(Q1),'The answer is B: 25.');
});


test('two-letter answers survive the ways recognisers write them',()=>{
 for(const [heard,expected] of [['C and D','CD'],['CD','CD'],['cd','CD'],['c d','CD'],['C&D','CD'],['c n d','CD'],['see in d','CD'],['see and the','CD'],['be and the','BD'],['a and for','AD'],['see Andy','CD'],['Cindy','CD'],['candy','CD'],['AC','AC'],['bd','BD'],['charlie delta','CD'],['three and four','CD']])
  assert.equal(answer(heard),expected,`"${heard}"`);
 for(const heard of ['bad','cab','bed','ace','and','in'])assert.equal(answer(heard),'?',`"${heard}" is a word, not letters`);
 assert.equal(answer('the'),'D');assert.equal(answer('be'),'B');
});

test('an answer made of words the question just said is still an answer, not an echo',()=>{
 const item={id:'e',question:'Which protocols send or receive email? Choose two.',options:[{text:'SMTP'},{text:'DHCP'},{text:'IMAP and POP3'},{text:'SSH'}],answer:['A','C']};
 const spoken=questionScript(item,1);
 assert.ok(!isEcho('a and c',spoken));assert.ok(!isEcho('c and d',spoken));
 assert.ok(isEcho('imap and pop3',spoken),'a stretch of the question read back is still ignored');
 const {records}=host(createSession({items:[item]}),['a and c',null]);
 assert.deepEqual(records.map(record=>record.result),['correct']);
});

test('the listener is told how many answers to wait for, and two-answer questions say how to answer',()=>{
 const session=createSession({items:[Q2]});
 const asked=session.dispatch({type:'start'});
 assert.match(asked.find(effect=>effect.type==='speak').text,/Say them together, like A and C\./);
 const listening=session.dispatch({type:'spoken',ticket:asked.at(-1).ticket});
 assert.equal(listening.find(effect=>effect.type==='listen').need,2);
});
