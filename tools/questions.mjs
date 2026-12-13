// Checks a question bank before it is imported, and converts text to JSON.
//   node tools/questions.mjs check questions.txt      what would import, what would not, and why
//   node tools/questions.mjs json questions.txt > questions.json
//   node tools/questions.mjs missing questions.json    the questions still without an explanation
// Explanations that are missing are written once, here, before import, and marked
// "explanationSource": "generated" until checked, then "verified". Nothing is generated during a session.
import { readFile } from 'node:fs/promises';
import { readBank, exportBank } from '../public/audio-bank.js';

const [command,file]=process.argv.slice(2);
if(!['check','json','missing'].includes(command)||!file){console.error('Usage: node tools/questions.mjs check|json|missing <file>');process.exit(2);}
const {items,problems,warnings}=readBank(await readFile(file,'utf8'));
if(command==='json'){process.stdout.write(exportBank(items)+'\n');if(problems.length)console.error(`${problems.length} question(s) left out; run check to see why.`);process.exit(0);}
if(command==='missing'){for(const item of items.filter(item=>!item.explanation))console.log(`${item.id}\t${item.question}`);process.exit(0);}
const count=(list,test)=>list.filter(test).length;
console.log(`${items.length} questions read, ${problems.length} could not be.`);
console.log(`  for audio: ${count(items,item=>item.audio)}   need a picture or too long: ${count(items,item=>!item.audio)}`);
console.log(`  choose-several: ${count(items,item=>item.answer.length>1)}   no explanation: ${count(items,item=>!item.explanation)}   generated, not yet verified: ${count(items,item=>item.explanationSource==='generated')}`);
const byDomain=new Map();for(const item of items)byDomain.set(item.domain||'(no domain)',(byDomain.get(item.domain||'(no domain)')||0)+1);
for(const [domain,n] of [...byDomain].sort())console.log(`  ${String(n).padStart(4)}  ${domain}`);
for(const item of items.filter(item=>!item.audio))console.log(`left out of audio: ${item.id} (${item.audioNotes.join(', ')}) ${item.question.slice(0,60)}`);
for(const problem of problems)console.log(`cannot import #${problem.index+1} ${problem.label?`"${problem.label}"`:''}: ${problem.errors.join(' ')}`);
process.exit(problems.length?1:0);
