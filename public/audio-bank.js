// The question bank: one shape for every question, whatever it was imported from.
// Shared by the page (import preview), the server (it re-validates everything it stores), and tools/questions.mjs.
// No DOM and no imports, so Node can run it as is.
export const LETTERS='ABCDEFGH';
export const MAX_OPTIONS=8;
// CompTIA A+ exam domains. The 1101/1102 and 1201/1202 series share their domain names.
export const DOMAINS={
 core1:{1:'Mobile Devices',2:'Networking',3:'Hardware',4:'Virtualization and Cloud Computing',5:'Hardware and Network Troubleshooting'},
 core2:{1:'Operating Systems',2:'Security',3:'Software Troubleshooting',4:'Operational Procedures'}
};
export const CORES={'1101':'core1','1201':'core1','1102':'core2','1202':'core2'};
const familyOf=core=>CORES[core]||(core==='1'||/core\s*1/i.test(core)?'core1':core==='2'||/core\s*2/i.test(core)?'core2':'');
// Hearing a question is not seeing it. Anything that leans on a picture, a layout, or dragging things around is left out of audio sessions.
const VISUAL=/\b(?:exhibit|refer to the (?:image|diagram|graphic|picture|figure|screenshot|output|table)|shown (?:below|above|here|in the (?:image|diagram|figure))|the following (?:image|diagram|figure|graphic|picture|screenshot)|(?:see|in) the (?:image|diagram|figure|graphic|picture|screenshot)|drag and drop|drag the|place the following in order|match each|label the)\b/i;
const FNV=text=>{let hash=0x811c9dc5;for(let index=0;index<text.length;index++){hash^=text.charCodeAt(index);hash=Math.imul(hash,0x01000193)>>>0;}return hash.toString(36);};
const clean=value=>typeof value==='string'?value.replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim():'';
const truthy=value=>value===true||/^(?:y|yes|true|1|visual)$/i.test(String(value??'').trim());
// The same question imported twice gets the same id, so its history is kept rather than duplicated.
export const questionId=text=>`q-${FNV(clean(text).toLowerCase().replace(/\s+/g,' '))}`;

export function domainName(value,core=''){
 const text=clean(String(value??''));
 if(!text)return{domain:'',core};
 const family=familyOf(core);
 const number=text.match(/^(\d)(?:\.\d+)*\b/);
 if(number){
  const digit=Number(number[1]);
  const named=text.replace(/^[\d.]+\s*[-–:]?\s*/,'');
  const families=family?[family]:Object.keys(DOMAINS);
  for(const key of families){const name=DOMAINS[key][digit];if(name&&(!named||name.toLowerCase()===named.toLowerCase()||families.length===1))return{domain:`${digit}.0 ${name}`,core:core||'',family:key};}
 }
 for(const [key,table] of Object.entries(DOMAINS))for(const [digit,name] of Object.entries(table))if(name.toLowerCase()===text.toLowerCase().replace(/^[\d.]+\s*/,'')&&(!family||family===key))return{domain:`${digit}.0 ${name}`,core,family:key};
 return{domain:text,core};
}

// Takes whatever a question was written as and returns the stored shape, plus what is wrong with it.
export function normalizeQuestion(raw,index=0){
 const errors=[],warnings=[];
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return{errors:[`Question ${index+1} is not a question.`],warnings};
 const question=clean(raw.question??raw.q??raw.prompt??raw.text);
 if(!question)errors.push('It has no question text.');
 let options=raw.options??raw.choices??raw.answers;
 if(options&&!Array.isArray(options)&&typeof options==='object')options=Object.keys(options).sort().map(key=>options[key]);
 options=(Array.isArray(options)?options:[]).map(option=>typeof option==='string'?{text:clean(option)}:{text:clean(option?.text),...(clean(option?.spoken)?{spoken:clean(option.spoken)}:{})}).filter(option=>option.text);
 if(options.length<2)errors.push('It needs at least two options.');
 if(options.length>MAX_OPTIONS)errors.push(`It has ${options.length} options; at most ${MAX_OPTIONS} are supported.`);
 let answer=raw.answer??raw.correct??raw.answers_correct??raw.key;
 if(typeof answer==='string')answer=answer.toUpperCase().match(/\b[A-H]\b|(?<![A-Z])[A-H](?![A-Z])/g)||[];
 else if(Array.isArray(answer))answer=answer.map(value=>String(value).trim().toUpperCase());
 else answer=[];
 if(!answer.length&&raw.answerText){const texts=[].concat(raw.answerText).map(value=>clean(value).toLowerCase());answer=options.map((option,at)=>texts.includes(option.text.toLowerCase())?LETTERS[at]:null).filter(Boolean);}
 answer=[...new Set(answer)].filter(letter=>/^[A-H]$/.test(letter)).sort();
 if(!answer.length)errors.push('It has no correct answer.');
 else if(answer.some(letter=>LETTERS.indexOf(letter)>=options.length))errors.push(`Its answer ${answer.join(', ')} is not one of its ${options.length} options.`);
 if(answer.length&&answer.length>=options.length&&options.length)errors.push('Every option is marked correct.');
 const choose=question.match(/\b(?:choose|select|pick)\s+(two|three|four|2|3|4)\b/i);
 if(choose){const need={two:2,three:3,four:4}[choose[1].toLowerCase()]||Number(choose[1]);if(answer.length&&need!==answer.length)errors.push(`The question says choose ${need} but ${answer.length} answer${answer.length===1?' is':'s are'} marked.`);}
 let core=clean(String(raw.core??raw.exam??'')).replace(/^220-/,'');
 const placed=domainName(raw.domain??raw.category??raw.objective??'',core);
 if(!core&&placed.family)core=placed.family==='core1'?'1':'2';
 const explanation=clean(raw.explanation??raw.why??raw.rationale);
 const visual=truthy(raw.visual)||truthy(raw.image)||VISUAL.test(question)||options.some(option=>VISUAL.test(option.text));
 const audioNotes=[];
 if(visual)audioNotes.push('needs a picture');
 if(question.length>700)audioNotes.push('question too long to hold in your head');
 if(options.some(option=>option.text.length>220))audioNotes.push('an option is too long to hear');
 if(options.length>6)audioNotes.push('too many options to hear');
 if(raw.audio===false)audioNotes.push('turned off');
 if(!explanation)warnings.push('It has no explanation yet.');
 const id=clean(String(raw.id??''))||questionId(question);
 if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(id))errors.push(`Its id "${id}" can only use letters, digits, and . _ : -`);
 const item={id,core,domain:placed.domain,topic:clean(raw.topic),question,options,answer,explanation,
  explanationSource:explanation?(['provided','generated','verified'].includes(raw.explanationSource)?raw.explanationSource:'provided'):'',
  visual,audio:!audioNotes.length,audioNotes};
 const spoken=clean(raw.spoken);if(spoken)item.spoken=spoken;
 const source=clean(raw.source);if(source)item.source=source;
 if(Array.isArray(raw.tags))item.tags=raw.tags.map(clean).filter(Boolean).slice(0,20);
 return{item:errors.length?null:item,errors,warnings};
}

// Plain text, the way practice exams are usually written:
//   12. Which port does SMTP use?
//   A. 21
//   B. 25
//   Answer: B
//   Explanation: SMTP relays mail on 25.
//   Domain: 2.0 Networking
// Questions start with "12." / "Q12:" / "Question 12:" or follow a line of ---. An option ending in * or (correct) marks the answer too.
const START=/^(?:q(?:uestion)?\s*#?\s*\d*\s*[:.)-]|\d{1,4}\s*[.)])\s*/i;
const OPTION=/^\(?([A-Ha-h])\s*[.):]\s+(.*)$/;
const FIELD=/^(answer|answers|correct answers?|key|explanation|rationale|why|domain|category|objective|core|exam|topic|visual|image|id|source|spoken|audio)\s*[:=-]\s*(.*)$/i;
export function parseText(text){
 const blocks=[];let current=null,field=null;
 const begin=first=>{current={question:first||'',options:[],fields:{}};field='question';blocks.push(current);};
 for(const line of String(text||'').replace(/\r/g,'').split('\n')){
  const trimmed=line.trim();
  if(/^-{3,}$/.test(trimmed)){current=null;field=null;continue;}
  if(!trimmed){if(field==='explanation')current.fields.explanation+='\n';continue;}
  // A numbered line starts a new question once the one before it has its options or its answer.
  const start=trimmed.match(START);
  if(start&&(!current||current.options.length||current.fields.answer!==undefined)){begin(trimmed.slice(start[0].length));continue;}
  if(!current){begin(trimmed.replace(START,''));continue;}
  const option=trimmed.match(OPTION);
  const named=trimmed.match(FIELD);
  if(named){
   const key=named[1].toLowerCase().replace(/^correct answers?$|^answers$|^key$/,'answer').replace(/^rationale$|^why$/,'explanation').replace(/^category$|^objective$/,'domain').replace(/^exam$/,'core').replace(/^image$/,'visual');
   current.fields[key]=named[2];field=key;continue;
  }
  if(option&&(field==='question'||field==='option')&&LETTERS.indexOf(option[1].toUpperCase())===current.options.length){
   let body=option[2].trim();
   if(/\s*(?:\*|\(correct\)|✓|✔)\s*$/i.test(body)){body=body.replace(/\s*(?:\*|\(correct\)|✓|✔)\s*$/i,'');current.marked=[...(current.marked||[]),option[1].toUpperCase()];}
   current.options.push(body);field='option';continue;
  }
  if(field==='question'){current.question+=(current.question?' ':'')+trimmed;continue;}
  if(field==='option'){current.options[current.options.length-1]+=` ${trimmed}`;continue;}
  if(field==='explanation'){current.fields.explanation=`${current.fields.explanation}${/\n$/.test(current.fields.explanation)?'':' '}${trimmed}`;continue;}
  if(field&&field!=='answer'){current.fields[field]+=` ${trimmed}`;continue;}
 }
 return blocks.map(block=>({question:block.question,options:block.options,answer:block.fields.answer??(block.marked||[]).join(','),...Object.fromEntries(Object.entries(block.fields).filter(([key])=>key!=='answer'&&key!=='question').map(([key,value])=>[key,key==='visual'?truthy(value):key==='audio'?!/^(?:no|false|off|0)$/i.test(value.trim()):value]))}));
}

// JSON (an array, or {questions:[…]}) or plain text, whichever it is.
export function readBank(input){
 const text=typeof input==='string'?input.trim():'';
 let raws;
 if(typeof input!=='string')raws=Array.isArray(input)?input:input?.questions;
 else if(/^[[{]/.test(text)){try{const parsed=JSON.parse(text);raws=Array.isArray(parsed)?parsed:parsed.questions;}catch(error){return{items:[],problems:[{index:-1,errors:[`That JSON could not be read: ${error.message}`]}],warnings:[]};}}
 else raws=parseText(text);
 if(!Array.isArray(raws))return{items:[],problems:[{index:-1,errors:['Expected a list of questions.']}],warnings:[]};
 const items=[],problems=[],warnings=[],seen=new Map();
 raws.forEach((raw,index)=>{
  const result=normalizeQuestion(raw,index);
  const label=String(raw?.question??raw?.q??'').slice(0,70);
  if(result.item&&seen.has(result.item.id))result.errors.push(`It repeats question ${seen.get(result.item.id)+1}.`);
  if(result.errors.length)problems.push({index,label,errors:result.errors});
  else{seen.set(result.item.id,index);items.push(result.item);}
  if(result.warnings.length)warnings.push({index,label,warnings:result.warnings});
 });
 return{items,problems,warnings};
}
// What stored questions look like when they go back out: the same JSON that imports them.
export const exportBank=items=>JSON.stringify({questions:items.map(({audio,audioNotes,...rest})=>rest)},null,1);
