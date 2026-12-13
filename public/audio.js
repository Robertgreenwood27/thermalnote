// Audio Driller: the page around the voice loop. Loads the bank and the answer log, picks a session,
// and hands it to whichever engine can run it: the iPhone app's native audio (works locked), or the
// browser's own speech (screen on). The loop itself is audio-core.js in both cases.
import { $, api, toast, backup, escapeHTML } from './core.js';
import { createSession, interpret, LETTERS } from './audio-core.js';
import { readBank, exportBank } from './audio-bank.js';
import { MODES, buildPlan, progressFrom, domainMastery, overall, heatOf, sessionItem, mastery } from './audio-plan.js';

const state={questions:[],attempts:[],loaded:false,mode:'all',domain:'',driver:null,snapshot:null,pending:new Map(),syncing:false,syncFailed:false,onUnauthorized:null};
const SETTINGS_KEY='thermalnote-audio';
const settings=(()=>{try{return{rate:1,afterMs:2200,...JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}')};}catch{return{rate:1,afterMs:2200};}})();
const saveSettings=()=>{try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch{/* Not remembered, still used. */}};
const el=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!=null)node.textContent=text;return node;};
const pct=value=>`${Math.round(value*100)}%`;
const sessionId=()=>`${Date.now().toString(36)}${Math.random().toString(36).slice(2,6)}`;

// ---------- Engines ----------
const native=()=>window.Capacitor?.isNativePlatform?.()&&window.Capacitor.Plugins?.AudioDriller;
const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
export function engineName(){return native()?'native':Recognition?'web':'speak-only';}

// The browser's own voice. Good for trying everything out with the screen on; it stops when the phone locks.
class WebVoice{
 constructor(){this.ctx=null;this.recognition=null;this.speaking=null;this.voice=null;}
 unlock(){
  // Audio has to be started by a tap on iOS. Start does it once for the whole session.
  try{this.ctx||=new (window.AudioContext||window.webkitAudioContext)();this.ctx.resume();}catch{/* Cues are a nicety. */}
  const voices=speechSynthesis.getVoices().filter(voice=>/^en[-_]US/i.test(voice.lang));
  this.voice=voices.find(voice=>/premium|enhanced|natural/i.test(voice.name))||voices.find(voice=>/samantha|google us english|aria|jenny/i.test(voice.name))||voices[0]||null;
  speechSynthesis.cancel();
 }
 cue(sound){
  // Short tones made on the spot: rising for right, falling for wrong, a tick for "your turn".
  const tones={listen:[[880,0,.07]],correct:[[660,0,.12],[990,.11,.22]],wrong:[[330,0,.18],[247,.16,.3]],unclear:[[520,0,.07],[520,.12,.07]]}[sound];
  if(!tones||!this.ctx)return Promise.resolve();
  const now=this.ctx.currentTime;let end=0;
  for(const [frequency,start,length] of tones){
   const osc=this.ctx.createOscillator(),gain=this.ctx.createGain();osc.type='sine';osc.frequency.value=frequency;
   gain.gain.setValueAtTime(0,now+start);gain.gain.linearRampToValueAtTime(.22,now+start+.015);gain.gain.exponentialRampToValueAtTime(.001,now+start+length);
   osc.connect(gain).connect(this.ctx.destination);osc.start(now+start);osc.stop(now+start+length+.02);end=Math.max(end,start+length);
  }
  return new Promise(resolve=>setTimeout(resolve,end*1000+60));
 }
 speak(text){
  this.stop();
  // Sentence by sentence: some browsers cut a long utterance off part way, and a stalled one is easy to spot.
  // Only at a full stop followed by a space, so 192.168.0.1 and 802.11 stay whole.
  const parts=String(text).split(/(?<=[.?!])\s+/).map(part=>part.trim()).filter(Boolean);
  return new Promise(resolve=>{
   let index=0,done=false,guard;const token={cancel:()=>finish(false)};this.speaking=token;
   const finish=ok=>{if(done)return;done=true;clearTimeout(guard);if(this.speaking===token)this.speaking=null;resolve(ok);};
   const say=()=>{
    if(done)return;if(index>=parts.length)return finish(true);
    const utterance=new SpeechSynthesisUtterance(parts[index++]);utterance.rate=settings.rate;utterance.lang='en-US';if(this.voice)utterance.voice=this.voice;
    clearTimeout(guard);guard=setTimeout(say,(utterance.text.length/12/settings.rate+4)*1000);
    utterance.onend=say;utterance.onerror=event=>event.error==='interrupted'||event.error==='canceled'?finish(false):say();
    speechSynthesis.speak(utterance);
   };
   say();
  });
 }
 listen(ms){
  this.stop();
  if(!Recognition)return Promise.resolve({type:'listenError',error:'unavailable'});
  return new Promise(resolve=>{
   const recognition=new Recognition();this.recognition=recognition;
   recognition.lang='en-US';recognition.interimResults=true;recognition.maxAlternatives=5;recognition.continuous=false;
   let done=false,heard=false,stable,latest=[];
   const finish=result=>{if(done)return;done=true;clearTimeout(timer);clearTimeout(stable);if(this.recognition===recognition)this.recognition=null;try{recognition.abort();}catch{}resolve(result);};
   const timer=setTimeout(()=>finish(latest.length?{type:'heard',texts:latest}:{type:'silence'}),ms);
   recognition.onspeechstart=()=>{heard=true;};
   recognition.onresult=event=>{
    const result=event.results[event.results.length-1];
    latest=[...result].map(alternative=>alternative.transcript);
    if(result.isFinal)return finish({type:'heard',texts:latest});
    // Safari can sit on a finished word for seconds. A guess that already means something, unchanged for a moment, is taken.
    clearTimeout(stable);if(interpret(latest).kind!=='unclear')stable=setTimeout(()=>finish({type:'heard',texts:latest}),650);
   };
   recognition.onerror=event=>{
    if(event.error==='no-speech')finish({type:'silence'});
    else if(event.error==='not-allowed'||event.error==='service-not-allowed')finish({type:'listenError',error:'denied'});
    else if(event.error==='aborted')finish(latest.length?{type:'heard',texts:latest}:{type:'silence'});
    else finish({type:'listenError',error:event.error||'other'});
   };
   recognition.onend=()=>finish(latest.length?{type:'heard',texts:latest}:heard?{type:'heard',texts:['']}:{type:'silence'});
   try{recognition.start();}catch{finish({type:'listenError',error:'busy'});}
  });
 }
 stop(){this.speaking?.cancel();speechSynthesis.cancel();if(this.recognition){const recognition=this.recognition;this.recognition=null;try{recognition.abort();}catch{}}}
}

// Runs a session against the browser voice: carries out effects in order and feeds replies back.
class WebDriver{
 constructor({items,mode,onUpdate,onRecord,onFinished}){
  this.voice=new WebVoice();this.id=sessionId();this.generation=0;this.hooks={onUpdate,onRecord,onFinished};
  this.session=createSession({items,mode,sessionId:this.id,options:{afterMs:settings.afterMs,thinkMs:6000}});
  this.listening=null;
 }
 start(){this.voice.unlock();this.feed({type:'start'});}
 command(type){this.feed({type});}
 // A tapped option counts as the answer heard, but only while the session is actually waiting for one.
 tap(index){if(this.listening!=null){const ticket=this.listening;this.voice.stop();this.feed({type:'heard',ticket,texts:[LETTERS[index]]});}}
 feed(event){
  const effects=this.session.dispatch(event),generation=++this.generation;
  this.hooks.onUpdate(this.session.snapshot());
  this.run(effects,generation);
 }
 async run(effects,generation){
  for(const effect of effects){
   // Something newer (a pause, an earbud press) has taken over: the rest of this list is stale.
   if(generation!==this.generation)return;
   switch(effect.type){
    case 'stop':this.voice.stop();this.listening=null;break;
    case 'cue':await this.voice.cue(effect.sound);break;
    case 'record':this.hooks.onRecord(effect.attempt);break;
    case 'finished':this.release();this.hooks.onFinished(effect.summary);break;
    case 'speak':{await this.voice.speak(effect.text);this.feed({type:'spoken',ticket:effect.ticket});break;}
    case 'wait':{await new Promise(resolve=>setTimeout(resolve,effect.ms));this.feed({type:'waited',ticket:effect.ticket});break;}
    case 'listen':{
     this.listening=effect.ticket;
     const result=await this.voice.listen(effect.ms);
     if(this.listening===effect.ticket)this.listening=null;
     this.feed({...result,ticket:effect.ticket});break;
    }
   }
  }
 }
 release(){this.voice.stop();releaseWake();}
}

// The iPhone app: the whole loop runs natively, in its own JavaScriptCore copy of audio-core.js, so
// locking the phone does not stop it. This page only starts it, mirrors its state, and saves its answers.
class NativeDriver{
 constructor({items,mode,onUpdate,onRecord,onFinished}){this.plugin=native();this.args={items,mode};this.hooks={onUpdate,onRecord,onFinished};this.handles=[];}
 async attach(){
  const plugin=this.plugin;
  this.handles=await Promise.all([
   plugin.addListener('state',snapshot=>this.hooks.onUpdate(snapshot)),
   plugin.addListener('attempt',()=>drainNative()),
   plugin.addListener('finished',summary=>{this.release();drainNative();this.hooks.onFinished(summary);})
  ]);
 }
 async start(){
  const plugin=this.plugin;
  await this.attach();
  const core=await (await fetch('/audio-core.js',{cache:'no-cache'})).text();
  await plugin.start({core,items:this.args.items,mode:this.args.mode,sessionId:sessionId(),rate:settings.rate,options:{afterMs:settings.afterMs,thinkMs:6000}});
 }
 command(type){this.plugin.command({type});}
 tap(index){this.plugin.command({type:'tap',index});}
 release(){for(const handle of this.handles)handle.remove?.();this.handles=[];}
}

// ---------- Answers: saved locally first, then to the server ----------
async function recordAttempt(attempt){
 state.attempts.push(attempt);state.pending.set(attempt.id,attempt);
 try{await backup('attempts','put',attempt);}catch{/* The server copy is the one that counts. */}
 renderHome();syncSoon();
}
let syncTimer;
function syncSoon(){clearTimeout(syncTimer);syncTimer=setTimeout(sync,1500);}
async function sync(){
 if(state.syncing||!state.pending.size)return renderSync();
 state.syncing=true;renderSync();
 const batch=[...state.pending.values()];
 try{
  const {saved}=await api('/api/attempts',{method:'POST',body:JSON.stringify({attempts:batch})});
  // Anything the server refused would be refused again; it is dropped rather than retried forever.
  for(const attempt of batch){state.pending.delete(attempt.id);backup('attempts','delete',attempt.id).catch(()=>{});}
  state.syncFailed=false;
  if(saved.length<batch.length)console.warn('Some answers were not accepted');
 }catch(error){state.syncFailed=true;if(error.status===401)state.onUnauthorized?.();else setTimeout(sync,15000);}
 finally{state.syncing=false;renderSync();}
}
// Answers the phone took while locked wait in the app until the page is awake to send them.
async function drainNative(){
 const plugin=native();if(!plugin)return;
 try{
  const {attempts=[]}=await plugin.pending();
  const known=new Set(state.attempts.map(attempt=>attempt.id));
  for(const attempt of attempts)if(!known.has(attempt.id)){state.attempts.push(attempt);state.pending.set(attempt.id,attempt);}
  if(attempts.length){renderHome();await sync();if(!state.pending.size)await plugin.ack({ids:attempts.map(attempt=>attempt.id)});}
 }catch(error){console.warn('Could not collect answers from the app',error);}
}
function renderSync(){const label=$('a-sync');if(!label)return;label.textContent=state.syncing?'Saving…':state.pending.size?`${state.pending.size} to save`:'Saved';label.classList.toggle('error',state.syncFailed&&!!state.pending.size);}

// ---------- Screen on, in a pocket ----------
let wake=null;
async function holdWake(){try{wake=await navigator.wakeLock?.request('screen');}catch{wake=null;}}
function releaseWake(){wake?.release?.().catch(()=>{});wake=null;hidePocket();}
function showPocket(){$('a-pocket').hidden=false;holdWake();}
function hidePocket(){$('a-pocket').hidden=true;}
// The black screen ignores touches; holding it for a second brings the page back.
function initPocket(){
 let timer;const shade=$('a-pocket');
 shade.addEventListener('pointerdown',()=>{shade.classList.add('holding');timer=setTimeout(()=>{shade.classList.remove('holding');hidePocket();},900);});
 for(const type of ['pointerup','pointercancel','pointerleave'])shade.addEventListener(type,()=>{shade.classList.remove('holding');clearTimeout(timer);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.driver instanceof WebDriver)holdWake();});
}

// ---------- The page ----------
function planFor(mode=state.mode){
 return buildPlan({items:state.questions,attempts:state.attempts,mode:mode==='passive'?'all':mode,domain:state.domain}).map(sessionItem);
}
const sessionHooks=()=>({
 onUpdate:snapshot=>{state.snapshot=snapshot;renderLive();},
 onRecord:recordAttempt,
 onFinished:summary=>{state.driver=null;state.snapshot=null;renderLive();renderHome();if(summary)toast(`Session over: ${summary.correct} right, ${summary.wrong+summary.unknown} to review.`);}
});
async function start(){
 if(state.driver)return;
 const mode=state.mode,items=planFor(mode);
 if(!items.length){toast(mode==='missed'?'Nothing missed yet. Try All questions.':mode==='weakest'?'Answer a few questions first, then Weakest has something to work on.':'There are no audio-ready questions yet. Add some under Questions.');return;}
 const Driver=native()?NativeDriver:WebDriver;
 if(Driver===WebDriver&&!Recognition&&mode!=='passive'){toast('This browser cannot listen, so this session reads the answers out instead.');}
 state.driver=new Driver({items,mode:mode==='passive'||(Driver===WebDriver&&!Recognition)?'passive':'voice',...sessionHooks()});
 renderLive();
 try{
  await state.driver.start();
  if(state.driver instanceof WebDriver)holdWake();
 }catch(error){state.driver=null;renderLive();toast(error.message||'The session could not start.');}
}
const PHASES={idle:'Starting',asking:'Reading the question',reprompt:'Speaking',listening:'Listening — say your answer',feedback:'Answer',after:'Say explain or repeat, or wait',thinking:'Think of your answer',paused:'Paused — say resume',interrupted:'Interrupted',retry:'Trying the microphone again',ending:'Finishing',ended:'Finished'};
function renderLive(){
 const live=$('a-live'),home=$('a-home'),snap=state.snapshot,running=!!state.driver;
 live.hidden=!running;home.hidden=running;$('a-controls').hidden=!running;
 if(!running)return;
 $('a-phase').textContent=snap?PHASES[snap.phase]||snap.phase:'Starting';
 $('a-phase').dataset.phase=snap?.phase||'idle';
 const stats=snap?.stats;
 $('a-progress').textContent=snap?`Question ${snap.number} · ${stats.correct} right · ${stats.wrong+stats.unknown} missed${snap.mode==='passive'?' · listen only':''}`:'';
 const current=snap?.current;
 $('a-question').textContent=current?.question||'';
 const list=$('a-options');list.replaceChildren();
 (current?.options||[]).forEach((text,index)=>{
  const item=el('li');const button=el('button','a-option');button.type='button';button.dataset.index=index;
  const letter=LETTERS[index];
  button.append(el('b',null,letter),el('span',null,text));
  if(current.answer)button.dataset.state=current.answer.includes(letter)?'right':'';
  item.append(button);list.append(item);
 });
 $('a-heard').textContent=snap?.lastHeard?`Heard “${snap.lastHeard}”`:snap?.message||'';
 $('a-pause').textContent=snap?.phase==='paused'||snap?.phase==='interrupted'?'Resume':'Pause';
}
function renderHome(){
 if(!$('a-home'))return;
 const progress=progressFrom(state.attempts),now=Date.now();
 const total=overall(state.questions,progress,now);
 $('a-mastery').textContent=pct(total.mastery);
 $('a-counts').textContent=`${total.total} question${total.total===1?'':'s'} · ${total.audio} for audio · ${total.seen} tried${total.flagged?` · ${total.flagged} marked for review`:''}`;
 const engine=engineName();
 $('a-engine').textContent=engine==='native'?'iPhone app audio: keeps going with the screen locked.':engine==='web'?'Browser audio: keep the screen on (Pocket screen helps). The iPhone app keeps going when locked.':'This browser can speak but not listen: sessions read the answers out.';
 for(const button of document.querySelectorAll('[data-amode]'))button.setAttribute('aria-pressed',String(button.dataset.amode===state.mode));
 const rows=domainMastery(state.questions,progress,now);
 const select=$('a-domain');select.hidden=state.mode!=='domain';
 if(select.options.length!==rows.length){select.replaceChildren(...rows.map(row=>{const option=el('option',null,row.domain);option.value=row.domain;return option;}));}
 if(!state.domain||!rows.some(row=>row.domain===state.domain))state.domain=rows[0]?.domain||'';
 select.value=state.domain;
 const count=planFor().length;
 $('a-start').textContent=count?`Start · ${count} question${count===1?'':'s'}`:'Start';
 const box=$('a-domains');box.replaceChildren();
 for(const row of rows){
  const line=el('div','a-domain');
  const head=el('div','a-domain-head');head.append(el('span',null,row.domain),el('strong',null,pct(row.mastery)));
  const bar=el('div','a-bar');const fill=el('i');fill.style.width=pct(row.mastery);fill.dataset.heat=row.mastery>=.85?'cool':row.mastery>=.6?'blue':row.mastery>=.35?'gold':row.seen?'orange':'red';bar.append(fill);
  line.append(head,bar,el('small',null,`${row.part<3?`Core ${row.part} · `:''}${row.seen} of ${row.total} tried${row.audio<row.total?` · ${row.total-row.audio} need a picture`:''}${row.flagged?` · ${row.flagged} marked`:''}${row.due?` · ${row.due} due`:''}`));
  box.append(line);
 }
 renderWeak(progress,now);
 renderSync();
}
// The few questions most in need, so a weak spot has a name.
function renderWeak(progress,now){
 const list=$('a-weak');list.replaceChildren();
 const weak=state.questions.filter(item=>progress.get(item.id)?.graded).sort((a,b)=>mastery(progress.get(a.id),now)-mastery(progress.get(b.id),now)).slice(0,5);
 $('a-weak-head').hidden=!weak.length;
 for(const item of weak){const p=progress.get(item.id);const row=el('li','a-weak');row.dataset.heat=heatOf(p,now);row.append(el('span',null,item.question),el('small',null,`${p.correct} right · ${p.wrong+p.unknown} missed${p.flagged?' · marked':''}`));list.append(row);}
}

// ---------- Importing ----------
function report(result,dry){
 const box=$('a-report');box.replaceChildren();
 const {items,problems,warnings}=result;
 const audio=items.filter(item=>item.audio).length;
 box.append(el('p',null,`${dry?'Ready to import':'Imported'} ${items.length} question${items.length===1?'':'s'} (${audio} for audio${items.length-audio?`, ${items.length-audio} need a picture or are too long to hear`:''}).${problems.length?` ${problems.length} could not be read.`:''}`));
 const missing=warnings.filter(warning=>warning.warnings.some(text=>/explanation/.test(text))).length;
 if(missing)box.append(el('p','muted',`${missing} have no explanation yet. Wrong answers will still give the right one.`));
 for(const problem of problems.slice(0,30)){const line=el('p','error');line.textContent=`#${problem.index+1}${problem.label?` “${problem.label}”`:''}: ${problem.errors.join(' ')}`;box.append(line);}
}
async function importText(dry){
 const text=$('a-import').value.trim();
 if(!text){toast('Paste questions, or choose a file.');return;}
 const local=readBank(text);
 if(dry){report(local,true);return;}
 if(!local.items.length){report(local,true);return;}
 try{
  const result=await api('/api/questions',{method:'POST',body:JSON.stringify({text})});
  report(result,false);
  await loadAudio(true);
 }catch(error){if(error.status===401)state.onUnauthorized?.();else toast(error.message);}
}
async function loadSample(){
 try{
  const sample=await (await fetch('/audio-sample.json',{cache:'no-cache'})).text();
  const result=await api('/api/questions',{method:'POST',body:JSON.stringify({text:sample})});
  report(result,false);await loadAudio(true);
 }catch(error){toast(error.message);}
}
function exportQuestions(){
 const blob=new Blob([exportBank(state.questions)],{type:'application/json'});
 const link=el('a');link.href=URL.createObjectURL(blob);link.download='audio-questions.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
}

// ---------- Voice check ----------
async function voiceCheck(){
 const out=$('a-check-out');
 if(native()){
  out.textContent='Speaking, then listening…';
  try{const result=await native().test({text:'Voice check. After the tone, say a letter, like bravo.',rate:settings.rate});out.textContent=checkText(result.texts||[],result);}
  catch(error){out.textContent=error.message;}
  return;
 }
 const voice=new WebVoice();voice.unlock();
 out.textContent='Speaking…';
 await voice.speak('Voice check. After the tone, say a letter, like bravo.');
 await voice.cue('listen');
 out.textContent='Listening…';
 const result=await voice.listen(6000);
 out.textContent=result.type==='heard'?checkText(result.texts):result.type==='silence'?'Heard nothing. Check the microphone, then try again.':`The microphone did not work (${result.error}). ${result.error==='denied'?'Allow microphone access for this site in Settings.':''}`;
}
function checkText(texts,extra={}){
 const meaning=interpret(texts);
 const what=meaning.kind==='answer'?`answer ${meaning.choices.map(index=>LETTERS[index]).join(' and ')}`:meaning.kind==='command'?`the command “${meaning.command}”`:'nothing it understands';
 return `Heard “${texts[0]||''}”${texts.length>1?` (or ${texts.slice(1,3).map(text=>`“${text}”`).join(', ')})`:''}, which means ${what}.${extra.engine?` Engine: ${extra.engine}.`:''}`;
}

// ---------- Wiring ----------
export function initAudio({onUnauthorized}={}){
 state.onUnauthorized=onUnauthorized;
 document.addEventListener('click',event=>{
  const pick=event.target.closest('[data-amode]');if(pick){state.mode=pick.dataset.amode;renderHome();return;}
  const option=event.target.closest('.a-option');if(option&&state.driver){state.driver.tap(Number(option.dataset.index));}
 });
 $('a-domain').addEventListener('change',event=>{state.domain=event.target.value;renderHome();});
 $('a-start').addEventListener('click',start);
 $('a-pause').addEventListener('click',()=>state.driver?.command('toggle'));
 $('a-repeat').addEventListener('click',()=>state.driver?.command('repeat'));
 $('a-skip').addEventListener('click',()=>state.driver?.command('skip'));
 $('a-end').addEventListener('click',()=>state.driver?.command('end'));
 $('a-pocket-open').addEventListener('click',showPocket);
 $('a-preview').addEventListener('click',()=>importText(true));
 $('a-import-go').addEventListener('click',()=>importText(false));
 $('a-sample').addEventListener('click',loadSample);
 $('a-export').addEventListener('click',exportQuestions);
 $('a-file').addEventListener('change',async event=>{const file=event.target.files[0];if(!file)return;$('a-import').value=await file.text();importText(true);event.target.value='';});
 $('a-rate').value=settings.rate;$('a-rate-out').textContent=`${settings.rate}×`;
 $('a-rate').addEventListener('input',event=>{settings.rate=Number(event.target.value);$('a-rate-out').textContent=`${settings.rate}×`;saveSettings();});
 $('a-after').checked=settings.afterMs>0;
 $('a-after').addEventListener('change',event=>{settings.afterMs=event.target.checked?2200:0;saveSettings();});
 $('a-check').addEventListener('click',voiceCheck);
 initPocket();
 // Coming back to the app is when answers taken with the phone locked get saved.
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){drainNative();sync();}});
 window.addEventListener('online',sync);
}
export async function loadAudio(force=false){
 if(state.loaded&&!force){renderHome();renderLive();return;}
 const data=await api('/api/audio');
 state.questions=data.questions;
 const known=new Set(data.attempts.map(attempt=>attempt.id));
 // Answers that never reached the server (offline, or the tab closed) are replayed from the browser.
 try{for(const attempt of await backup('attempts','getAll'))if(!known.has(attempt.id))state.pending.set(attempt.id,attempt);}catch{/* No local copy. */}
 state.attempts=[...data.attempts,...state.pending.values()];
 state.loaded=true;
 renderHome();renderLive();
 sync();drainNative();
 // The app keeps running a session it started even while this page was asleep; show it again.
 const plugin=native();
 if(plugin&&!state.driver){
  try{const {running,snapshot}=await plugin.current();if(running){state.driver=new NativeDriver({items:[],mode:'voice',...sessionHooks()});await state.driver.attach();state.snapshot=snapshot;renderLive();}}
  catch{/* An app build without current() just starts fresh. */}
 }
}
export const audioRunning=()=>!!state.driver;
// For the browser smoke test: lets it play a whole session without a microphone.
if(new URLSearchParams(location.search).has('audio-test'))window.__audio={state,WebVoice,interpret};
