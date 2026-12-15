// Audio Driller's brain: what was said, what it means, and what happens next.
// No imports and no DOM, on purpose: every decision the session makes is here, and Node tests all of it.

export const LETTERS='ABCDEFGH';
export const DEFAULTS={listenMs:7000,pausedListenMs:30000,afterMs:2200,thinkMs:6000,maxUnclear:3,maxSilence:3,maxErrors:3,requeueGap:4,maxRequeues:2,rounds:Infinity};

// ---------- Understanding an utterance ----------
// Deterministic and strict. Every word has to be an answer, a command, or harmless filler,
// so "it's a good question" is unclear rather than a guess of A. Unclear never counts against you.
const NATO={alpha:0,alfa:0,bravo:1,charlie:2,delta:3,echo:4,foxtrot:5,golf:6,hotel:7};
const NUMBERS={one:0,two:1,three:2,four:3,five:4,six:5,seven:6,eight:7,first:0,second:1,third:2,fourth:3,fifth:4,sixth:5,'1':0,'2':1,'3':2,'4':3,'5':4,'6':5,'7':6,'8':7,'1st':0,'2nd':1,'3rd':2,'4th':3};
// What recognisers hear when someone says a single letter. Safe inside a phrase.
const SOUNDS={a:0,b:1,c:2,d:3,e:4,f:5,g:6,h:7,bee:1,be:1,see:2,sea:2,si:2,cee:2,dee:3,de:3,ee:4,ef:5,eff:5,gee:6,aitch:7,ay:0};
// Only trusted when they are the whole utterance: on their own they are almost always a letter or number misheard.
const ALONE={eh:0,hey:0,hay:0,the:3,to:1,too:1,for:3,fore:3,won:0,tree:2,free:2,bea:1,'b.':1,why:null};
const FILLER=new Set(['i','think','its','it','is','the','answer','answers','option','options','letter','letters','number','my','final','and','or','um','uh','umm','er','maybe','choice','choices','say','guess','go','with','ill','pick','select','choose','im','going','probably','definitely','that','one','ones','both','plus','also','then','please','okay','ok','so','well','hmm','for','to']);
// Joining words a recogniser writes for "and" when it sits between two letters: "C in D", "C n D".
const JOINS=new Set(['and','n','in','an','en','plus']);
// Two or three letters heard as one word, "CD" or "ACE", are a list. Real words made of those letters are not.
const WORDS=new Set(['ad','ah','eh','he','be','ha','bad','bed','cab','dab','fad','fed','had','hag','bag','beg','gab','age','ace','add','egg','bee','fee','gee','dee','see','cee','ef']);
const RUNS={andy:['and','d'],candy:['c','and','d'],cindy:['c','d'],sandy:['c','and','d'],bandy:['b','and','d'],handy:['h','and','d']};
const fused=word=>word.length>=2&&word.length<=3&&/^[a-h]+$/.test(word)&&!WORDS.has(word)&&new Set(word).size===word.length;
const CORRECTION=new Set(['no','wait','actually','sorry','scratch','change','instead','oops']);
const COMMANDS=[
 ['end',/\b(?:end|stop|finish|quit|exit|close)\s+(?:the\s+|this\s+)?(?:session|studying|study|drill|drilling|quiz|practice)\b|^(?:i'?m done|im done|that'?s enough|goodbye|good bye|end it|end session|done for (?:now|today))$/],
 ['unknown',/\b(?:i\s+(?:do\s*n'?o?t|dont|don't|do not)\s+know|no idea|not sure|dunno|don'?t know|give up|reveal(?: it| the answer)?|tell me(?: the answer)?|i have no clue|no clue|pass on this one)\b/],
 ['pause',/^(?:pause|pause it|pause session|pause the session|stop|wait|hold on|hold|hang on|one (?:sec|second|moment)|take a break|break)$/],
 ['resume',/\b(?:resume|continue|go on|keep going|unpause|carry on|i'?m back|im back|let'?s go|go ahead|ready|start again|start)\b/],
 ['repeat',/\b(?:repeat|again|say (?:that|it) again|come again|pardon|one more time|read (?:it|that|the question) again|repeat (?:the )?question|what was (?:that|the question))\b|^(?:what|huh|sorry what|what\?)$/],
 ['skip',/\b(?:skip|next|pass|move on|next question|skip it|skip this)\b/],
 ['explain',/\b(?:explain|explanation|why|how come|tell me why)\b/]
];
export function normalize(text){
 return String(text||'').toLowerCase().replace(/[’`]/g,"'").replace(/(\d)(st|nd|rd|th)\b/g,'$1$2').replace(/[^a-z0-9' ]+/g,' ').replace(/\s+/g,' ').trim();
}
// Returns {kind:'command',command} | {kind:'answer',choices:[indexes]} | {kind:'unclear',heard}.
export function parseUtterance(text){
 const heard=normalize(text);
 if(!heard)return{kind:'unclear',heard};
 for(const [command,pattern] of COMMANDS)if(pattern.test(heard))return{kind:'command',command};
 let words=heard.replace(/'/g,'').split(' ');
 // "B, no wait, C" means C: everything before the last correction is dropped.
 let cut=-1;words.forEach((word,index)=>{if(CORRECTION.has(word))cut=index;});
 if(cut>=0)words=words.slice(cut+1).filter(word=>!CORRECTION.has(word));
 words=words.flatMap(word=>RUNS[word]||(fused(word)&&words.length<=3?word.split(''):[word]));
 if(!words.length)return{kind:'unclear',heard};
 if(words.length===1&&ALONE[words[0]]!==undefined&&ALONE[words[0]]!==null)return{kind:'answer',choices:[ALONE[words[0]]]};
 const choices=[];let unknown=0;
 for(let index=0;index<words.length;index++){
  const word=words[index],prev=words[index-1];
  // "number one" and "option one" are answers; a bare "one" after "that" is filler ("that one").
  if(word in NATO){choices.push(NATO[word]);continue;}
  // "number one" is an answer; the "one" in "that one" or "the second one" is not.
  if(word in NUMBERS&&!(word==='one'&&prev&&(/^(?:that|this|the)$/.test(prev)||prev in NUMBERS||prev in NATO||prev in SOUNDS))){choices.push(NUMBERS[word]);continue;}
  if(word in SOUNDS){choices.push(SOUNDS[word]);continue;}
  // After "C and", a word that is usually a misheard letter is that letter: "see and the" is C and D.
  if(choices.length&&JOINS.has(prev)&&ALONE[word]!=null){choices.push(ALONE[word]);continue;}
  if(FILLER.has(word)||(choices.length&&JOINS.has(word)))continue;
  unknown++;
 }
 if(unknown||!choices.length)return{kind:'unclear',heard};
 return{kind:'answer',choices:[...new Set(choices)].sort((a,b)=>a-b)};
}
// Recognisers offer a few guesses. The first one that means something wins.
export function interpret(texts){
 const list=(Array.isArray(texts)?texts:[texts]).filter(Boolean);
 for(const text of list){const result=parseUtterance(text);if(result.kind!=='unclear')return result;}
 return{kind:'unclear',heard:normalize(list[0]||'')};
}
// A belt to go with the braces of never listening while speaking: a transcript made only of words
// the page itself just said is our own voice coming back (speakers, not earbuds), and is ignored rather than answered.
export function isEcho(heard,spoken){
 const words=normalize(heard).split(' ').filter(Boolean);
 if(words.length<3)return false;
 // A real answer or command is never an echo: "C and D" uses only words the question just said, and it is still an answer.
 if(parseUtterance(heard).kind!=='unclear')return false;
 const said=new Set(normalize(spoken).split(' '));
 return words.every(word=>said.has(word));
}

// ---------- Saying things ----------
export function speakable(text){
 return String(text||'').replace(/<[^>]+>/g,' ').replace(/[*_#`]+/g,'').replace(/\be\.g\.\s*/gi,'for example, ').replace(/\bi\.e\.\s*/gi,'that is, ').replace(/\bvs\.?\s/gi,'versus ').replace(/\s*\n+\s*/g,'. ').replace(/\s+/g,' ').replace(/\.\s*\./g,'.').trim();
}
const end=text=>/[.?!:]$/.test(text)?text:`${text}.`;
const numberWord=n=>['zero','one','two','three','four','five','six','seven','eight'][n]||String(n);
const spokenLetters=indexes=>{const letters=indexes.map(index=>LETTERS[index]);return letters.length<2?letters.join(''):`${letters.slice(0,-1).join(', ')} and ${letters.at(-1)}`;};
export const letterList=count=>{const letters=LETTERS.slice(0,count).split('');return letters.length<2?letters.join(''):`${letters.slice(0,-1).join(', ')}, or ${letters.at(-1)}`;};
export function questionScript(item,number,{repeat=false}={}){
 const select=item.answer.length;
 const parts=[repeat?'Again.':`Question ${number}.`,end(speakable(item.spoken||item.question))];
 if(select>1&&!/\b(choose|select|pick)\b/i.test(item.question))parts.push(`Choose ${numberWord(select)}.`);
 if(select>1&&!repeat)parts.push(`Say them together, like ${select===2?'A and C':'A, C and D'}.`);
 parts.push(optionsScript(item));
 return parts.join(' ');
}
export const optionsScript=item=>item.options.map((option,index)=>`${LETTERS[index]}: ${end(speakable(option.spoken||option.text))}`).join(' ');
export function answerScript(item){
 const parts=item.answer.map(letter=>{const option=item.options[LETTERS.indexOf(letter)];return `${letter}: ${speakable(option?.spoken||option?.text||'')}`;});
 return item.answer.length>1?`The answers are ${parts.slice(0,-1).join('; ')}; and ${parts.at(-1)}.`:`The answer is ${end(parts[0])}`;
}
export const explanationScript=item=>item.explanation?end(speakable(item.explanation)):'There is no explanation stored for this one yet.';
export function summaryScript(stats){
 const graded=stats.correct+stats.wrong+stats.unknown;
 if(!graded)return'Session over. See you next time.';
 const review=stats.flagged?` ${stats.flagged===1?'One question is':`${numberWord(stats.flagged)} questions are`} marked for review.`:'';
 return `Session over. ${stats.correct} of ${graded} correct.${review}`;
}

// ---------- The session ----------
// A plain state machine. dispatch(event) returns effects for the host to carry out in order:
//   speak {text,ticket}  -> host replies {type:'spoken',ticket}
//   listen {ms,ticket,mode} -> {type:'heard',ticket,texts:[…]} | {type:'silence',ticket} | {type:'listenError',ticket,error}
//   wait {ms,ticket}     -> {type:'waited',ticket}
//   cue {sound}          fire and wait for it to finish, no reply
//   stop                 cut off whatever is speaking or listening now
//   record {attempt}     store it
//   finished {summary}   the session is over
// Only the newest ticket is honoured, so a late reply from something that was cut off can never move the session.
export function createSession({items=[],mode='voice',sessionId='session',options={},startNumber=1}={}){
 const config={...DEFAULTS,...options};
 const queue=items.filter(item=>item&&Array.isArray(item.options)&&item.options.length>=2&&Array.isArray(item.answer)&&item.answer.length);
 const pool=queue.slice();
 const results=new Map(),requeued=new Map();
 const s={phase:'idle',mode:mode==='passive'?'passive':'voice',current:null,number:startNumber-1,ticket:0,lastSpoken:'',lastHeard:'',message:'',answered:false,attempt:null,resumeTo:null,errors:0,micBroken:false,seq:0,round:1,
  stats:{asked:0,correct:0,wrong:0,unknown:0,skipped:0,flagged:0}};
 const ticket=()=>++s.ticket;
 const speak=(text,extra=[])=>{s.lastSpoken=text;return[...extra,{type:'speak',text,ticket:ticket()}];};
 const listen=(ms,listenMode='answer')=>[{type:'cue',sound:listenMode==='paused'?'none':'listen'},{type:'listen',ms,mode:listenMode,need:listenMode==='answer'&&s.current?s.current.answer.length:1,ticket:ticket()}].filter(effect=>effect.sound!=='none');
 const optionCount=()=>s.current?s.current.options.length:0;
 const record=(result,extra={})=>{
  const item=s.current,at=Date.now();
  const attempt={id:`${sessionId}-${++s.seq}`,question:item.id,result,mode:s.mode,session:sessionId,at,repeats:s.attempt.repeats,ms:Math.max(0,at-s.attempt.started),...extra};
  if(result==='correct')s.stats.correct++;else if(result==='wrong')s.stats.wrong++;else if(result==='unknown'){s.stats.unknown++;s.stats.flagged++;}else if(result==='skipped')s.stats.skipped++;
  if(result!=='skipped'&&result!=='passive')results.set(item.id,result);
  return{type:'record',attempt};
 };
 // A missed question comes back a few questions later in the same session, like a forgotten card in the drill.
 const requeue=()=>{const item=s.current,count=requeued.get(item.id)||0;if(count>=config.maxRequeues)return;requeued.set(item.id,count+1);queue.splice(Math.min(config.requeueGap,queue.length),0,item);};
 function ask({repeat=false}={}){
  s.phase='asking';
  return speak(questionScript(s.current,s.number,{repeat}));
 }
 // `effects` run first (a record, a stop); `lead` is said just before the question, in the same breath.
 function next(effects=[],lead=''){
  if(!queue.length){
   if(!pool.length||s.round>=config.rounds)return finish(effects,lead);
   s.round++;
   // Round again, the ones missed this session first.
   const rank=item=>({wrong:0,unknown:0}[results.get(item.id)]??(results.has(item.id)?2:1));
   queue.push(...pool.slice().sort((a,b)=>rank(a)-rank(b)));
   requeued.clear();
   lead=`${lead} That is every question in this session. Going round again, missed ones first.`.trim();
  }
  s.current=queue.shift();s.number++;s.stats.asked++;s.answered=false;s.errors=0;
  s.attempt={repeats:0,unclear:0,silence:0,partial:[],started:Date.now()};
  s.lastHeard='';s.message='';s.phase='asking';
  return[...effects,...speak(`${lead?lead+' ':''}${questionScript(s.current,s.number)}`)];
 }
 function finish(effects=[],lead=''){
  s.phase='ending';
  return[...effects,...speak(`${lead?lead+' ':''}${summaryScript(s.stats)}`)];
 }
 function reveal(result){
  s.answered=true;
  const effects=[];
  if(result)effects.push(record(result));
  if(result==='unknown')requeue();
  s.phase='feedback';
  return[...effects,...speak(`${answerScript(s.current)} ${explanationScript(s.current)}`)];
 }
 function pause(say=true){
  if(s.phase==='paused'||s.phase==='ended'||s.phase==='ending')return[];
  s.resumeTo=s.answered?'next':'ask';
  s.phase='paused';
  const effects=[{type:'stop'}];
  if(say)effects.push(...speak('Paused. Say resume when you are ready.'));
  else if(!s.micBroken&&s.mode==='voice')effects.push(...listen(config.pausedListenMs,'paused'));
  return effects;
 }
 function resume(){
  if(s.phase!=='paused'&&s.phase!=='interrupted')return[];
  s.errors=0;
  const effects=[{type:'stop'}];
  if(s.resumeTo==='next'||!s.current)return next(effects,'Resuming.');
  s.attempt.silence=0;s.attempt.unclear=0;
  s.phase='asking';
  return[...effects,...speak(`Resuming. ${questionScript(s.current,s.number,{repeat:true})}`)];
 }
 function stopSession(){
  if(s.phase==='ended'||s.phase==='ending')return[];
  return[{type:'stop'},...finish()];
 }
 function afterAnswer(){
  // A short window after feedback to say "explain" or "repeat" before moving on.
  if(s.mode==='voice'&&config.afterMs>0&&!s.micBroken){s.phase='after';return listen(config.afterMs,'after');}
  return next();
 }
 function onHeard(texts){
  const list=(Array.isArray(texts)?texts:[texts]).filter(text=>typeof text==='string');
  if(list.length&&list.every(text=>isEcho(text,s.lastSpoken)))return listen(s.phase==='paused'?config.pausedListenMs:config.listenMs,s.phase==='paused'?'paused':s.phase==='after'?'after':'answer');
  s.lastHeard=list[0]||'';
  const meaning=interpret(list);
  s.errors=0;
  if(meaning.kind==='command'&&meaning.command==='end')return stopSession();
  if(s.phase==='paused'){
   if(meaning.kind==='command'&&(meaning.command==='resume'||meaning.command==='repeat'||meaning.command==='skip'))return resume();
   return listen(config.pausedListenMs,'paused');
  }
  if(meaning.kind==='command'&&meaning.command==='pause')return pause();
  if(s.phase==='after'){
   if(meaning.kind==='command'&&meaning.command==='explain'){s.phase='feedback';return speak(explanationScript(s.current));}
   if(meaning.kind==='command'&&meaning.command==='repeat'){s.phase='feedback';return speak(`${answerScript(s.current)} ${explanationScript(s.current)}`);}
   return next();
  }
  // Listening for an answer.
  if(meaning.kind==='command'){
   switch(meaning.command){
    case 'repeat':s.attempt.repeats++;s.attempt.partial=[];return ask({repeat:true});
    case 'skip':s.answered=true;return next([record('skipped')],'Skipped.');
    case 'unknown':case 'explain':return reveal('unknown');
    case 'resume':return listen(config.listenMs);
   }
  }
  if(meaning.kind==='answer'){
   const count=optionCount(),need=s.current.answer.length;let chosen=meaning.choices;
   if(chosen.some(index=>index>=count))return unclear(`There is no option ${LETTERS[Math.max(...chosen)]}. Say ${letterList(count)}.`);
   if(need===1&&chosen.length>1)return unclear('Just one answer, please.');
   // Part of a multi-answer reply ("C", then "D") is kept, and the rest is asked for, rather than thrown away.
   if(need>1&&chosen.length<need){
    const before=s.attempt.partial,merged=[...new Set([...before,...chosen])].sort((a,b)=>a-b);
    if(merged.length>need){s.attempt.partial=[];return unclear(`That makes more than ${numberWord(need)}. Say all ${numberWord(need)} answers together, like ${letterList(need).replace(', or',' and')}.`);}
    if(merged.length<need){
     if(merged.length===before.length)return unclear(`I have ${spokenLetters(merged)} so far. Say the ${need-merged.length===1?'other one':`other ${numberWord(need-merged.length)}`}.`);
     s.attempt.partial=merged;s.phase='reprompt';
     return speak(`${spokenLetters(merged)}. And the ${need-merged.length===1?'other one':`other ${numberWord(need-merged.length)}`}?`);
    }
    chosen=merged;
   }
   if(need>1&&chosen.length!==need){s.attempt.partial=[];return unclear(`This one needs ${numberWord(need)} answers. Say all ${numberWord(need)} together, like ${letterList(need).replace(', or',' and')}.`);}
   const letters=chosen.map(index=>LETTERS[index]);
   const correct=letters.length===need&&letters.every(letter=>s.current.answer.includes(letter));
   s.answered=true;
   const effect=record(correct?'correct':'wrong',{chosen:letters,heard:s.lastHeard});
   if(correct){s.phase='feedback';return[effect,{type:'cue',sound:'correct'},...afterAnswer()];}
   requeue();
   s.phase='feedback';
   return[effect,{type:'cue',sound:'wrong'},...speak(`Not quite. ${answerScript(s.current)} ${explanationScript(s.current)}`)];
  }
  return unclear(`Sorry, I did not catch that. Say ${letterList(optionCount())}, or say repeat.`);
 }
 function unclear(message){
  s.attempt.unclear++;
  s.message=message;
  if(s.attempt.unclear>=config.maxUnclear){
   // Never graded as wrong: it simply comes back later.
   s.answered=true;requeue();
   return next([],'Let us come back to that one.');
  }
  s.phase='reprompt';
  return speak(message,[{type:'cue',sound:'unclear'}]);
 }
 function onSilence(){
  if(s.phase==='paused')return listen(config.pausedListenMs,'paused');
  if(s.phase==='after')return next();
  s.attempt.silence++;
  if(s.attempt.silence>=config.maxSilence){
   s.resumeTo='ask';s.phase='paused';
   return[...speak('No answer heard, so I have paused. Say resume when you are ready.')];
  }
  s.phase='reprompt';
  if(s.attempt.silence===1)return speak(`Your answer? Say ${letterList(optionCount())}, or repeat.`);
  return speak(`The options are. ${optionsScript(s.current)}`);
 }
 function onListenError(error){
  if(error==='denied'){
   s.micBroken=true;s.mode='passive';
   if(s.phase==='paused')return speak('The microphone is not available, so I will read the answers out instead. Tap resume to continue.');
   s.phase='asking';
   return speak('The microphone is not available, so I will read the answers out instead.');
  }
  s.errors++;
  if(s.errors>=config.maxErrors){
   s.micBroken=s.phase!=='paused';
   s.resumeTo=s.answered?'next':'ask';s.phase='paused';
   return speak('Speech recognition is not working right now, so I have paused. Tap resume to try again.');
  }
  s.phase=s.phase==='paused'?'paused':'retry';
  return[{type:'wait',ms:800*s.errors,ticket:ticket()}];
 }
 function dispatch(event){
  if(!event||typeof event!=='object')return[];
  const {type}=event;
  if('ticket' in event&&event.ticket!==s.ticket)return[];
  if(s.phase==='ended'&&type!=='snapshot')return[];
  switch(type){
   case 'start':
    if(s.phase!=='idle')return[];
    if(!queue.length){s.phase='ending';return speak('There are no questions ready for this session.');}
    return next();
   case 'spoken':
    if(s.phase==='ending'){s.phase='ended';return[{type:'finished',summary:{...s.stats}}];}
    if(s.phase==='paused')return s.micBroken||s.mode!=='voice'?[]:listen(config.pausedListenMs,'paused');
    if(s.phase==='feedback'){return afterAnswer();}
    if(s.phase==='asking'&&s.mode==='passive'){s.phase='thinking';return[{type:'wait',ms:config.thinkMs,ticket:ticket()}];}
    if(s.phase==='asking'||s.phase==='reprompt'){s.phase='listening';return listen(config.listenMs);}
    return[];
   case 'waited':
    if(s.phase==='thinking')return reveal(s.mode==='passive'?'passive':null);
    if(s.phase==='retry'){s.phase='listening';return listen(config.listenMs);}
    if(s.phase==='paused')return listen(config.pausedListenMs,'paused');
    return[];
   case 'heard':return['listening','after','paused'].includes(s.phase)?onHeard(event.texts??event.text):[];
   case 'silence':return['listening','after','paused'].includes(s.phase)?onSilence():[];
   case 'listenError':return onListenError(event.error);
   // The buttons on the page.
   case 'pause':return pause(event.say!==false);
   case 'resume':if(s.phase==='paused'&&s.micBroken&&event.retryMic){s.micBroken=false;if(s.mode==='passive'&&event.voice)s.mode='voice';}return resume();
   case 'toggle':return s.phase==='paused'||s.phase==='interrupted'?dispatch({type:'resume',retryMic:true}):pause(event.say!==false);
   case 'skip':
    if(!s.current||['paused','interrupted','ending'].includes(s.phase))return[];
    if(!s.answered){s.answered=true;return next([{type:'stop'},record('skipped')],'Skipped.');}
    return[{type:'stop'},...next()];
   case 'repeat':
    if(!s.current||['paused','interrupted','ending'].includes(s.phase))return[];
    if(s.answered){s.phase='feedback';return[{type:'stop'},...speak(`${answerScript(s.current)} ${explanationScript(s.current)}`)];}
    s.attempt.repeats++;return[{type:'stop'},...ask({repeat:true})];
   case 'end':return stopSession();
   // A phone call, or the page hidden: stop dead, then pick the question up again from the top.
   case 'interrupted':
    if(['idle','ending','ended','interrupted'].includes(s.phase))return[];
    s.pausedBefore=s.phase==='paused';
    if(!s.pausedBefore)s.resumeTo=s.answered?'next':'ask';
    s.phase='interrupted';return[{type:'stop'}];
   case 'interruptionEnded':
    if(s.phase!=='interrupted')return[];
    // Paused by hand before the interruption: it stays paused, listening for "resume" again.
    if(event.resume&&!s.pausedBefore)return resume();
    s.phase='paused';
    return s.micBroken||s.mode!=='voice'?[]:listen(config.pausedListenMs,'paused');
   case 'micDenied':return onListenError('denied');
  }
  return[];
 }
 function snapshot(){
  const item=s.current;
  return{phase:s.phase,mode:s.mode,number:s.number,ticket:s.ticket,remaining:queue.length,lastHeard:s.lastHeard,message:s.message,micBroken:s.micBroken,stats:{...s.stats},
   current:item?{id:item.id,question:item.question,options:item.options.map(option=>option.text),select:item.answer.length,answered:s.answered,answer:s.answered?item.answer.slice():null}:null};
 }
 return{dispatch,snapshot};
}
