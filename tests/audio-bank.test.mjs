import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readBank, parseText, normalizeQuestion, domainName, questionId, exportBank } from '../public/audio-bank.js';

test('practice-exam text imports with answers, explanations, and domains',()=>{
 const {items,problems}=readBank(`1. Which port does SMTP use?
A. 21
B. 25
C. 110
D. 143
Answer: B
Explanation: SMTP relays mail on port 25.
Port 110 is POP3.
Domain: 2.0 Networking
Core: 220-1201

Q2: Which two are private ranges? Choose two.
A) 10.0.0.0/8
B) 8.8.8.0/24
C) 192.168.0.0/16
D) 1.1.1.0/24
Correct answers: A, C

Question 3: Refer to the exhibit. Which connector is shown?
a. RJ45 *
b. RJ11
c. LC`);
 assert.deepEqual(problems,[]);
 assert.equal(items.length,3);
 const [smtp,ranges,exhibit]=items;
 assert.equal(smtp.question,'Which port does SMTP use?');
 assert.deepEqual(smtp.options.map(option=>option.text),['21','25','110','143']);
 assert.deepEqual(smtp.answer,['B']);
 assert.equal(smtp.explanation,'SMTP relays mail on port 25. Port 110 is POP3.');
 assert.equal(smtp.domain,'2.0 Networking');assert.equal(smtp.core,'1201');
 assert.equal(smtp.audio,true);
 assert.deepEqual(ranges.answer,['A','C']);
 assert.deepEqual(exhibit.answer,['A'],'an option marked with * is the answer');
 assert.equal(exhibit.visual,true);assert.equal(exhibit.audio,false,'questions that need a picture stay out of audio sessions');
});

test('a question split over lines, and an option that wraps, are joined',()=>{
 const [block]=parseText('12. A user reports that\nthe laptop will not charge.\nWhat should be checked first?\nA. The AC adapter\nand its cable\nB. The CMOS battery\nAnswer: A');
 assert.equal(block.question,'A user reports that the laptop will not charge. What should be checked first?');
 assert.deepEqual(block.options,['The AC adapter and its cable','The CMOS battery']);
});

test('mistakes are reported per question and do not stop the rest importing',()=>{
 const {items,problems}=readBank([
  {question:'No answer here',options:['a','b']},
  {question:'Answer out of range',options:['a','b'],answer:'D'},
  {question:'Choose two of these.',options:['a','b','c'],answer:'A'},
  {question:'Fine',options:['a','b'],answer:'B'},
  {question:'Fine',options:['a','b'],answer:'A'}
 ]);
 assert.equal(items.length,1);
 assert.deepEqual(problems.map(problem=>problem.index),[0,1,2,4]);
 assert.match(problems[2].errors[0],/choose 2 but 1 answer is marked/);
 assert.match(problems[3].errors[0],/repeats question 4/);
});

test('JSON accepts several shapes of options and answers',()=>{
 const {items,problems}=readBank(JSON.stringify({questions:[
  {question:'Map options',options:{A:'one',B:'two',C:'three'},answer:['c']},
  {question:'Answer by text',choices:['red','green'],answerText:'green'},
  {question:'Spoken override',options:[{text:'192.168.0.0/16',spoken:'one ninety two dot one sixty eight'},{text:'x'}],answer:'A',spoken:'Say it like this'}
 ]}));
 assert.deepEqual(problems,[]);
 assert.deepEqual(items.map(item=>item.answer),[['C'],['B'],['A']]);
 assert.equal(items[2].options[0].spoken,'one ninety two dot one sixty eight');
 assert.equal(items[2].spoken,'Say it like this');
});

test('the same text always gets the same id, so re-importing keeps its history',()=>{
 assert.equal(questionId('Which port does  SMTP use?'),questionId('which port does smtp use?'));
 assert.notEqual(questionId('Which port does SMTP use?'),questionId('Which port does POP3 use?'));
 const {item}=normalizeQuestion({question:'Which port does SMTP use?',options:['21','25'],answer:'B'});
 assert.equal(item.id,questionId('Which port does SMTP use?'));
});

test('domains are named canonically whatever form they arrive in',()=>{
 assert.equal(domainName('2','1201').domain,'2.0 Networking');
 assert.equal(domainName('2.3','1102').domain,'2.0 Security');
 assert.equal(domainName('Security').domain,'2.0 Security');
 assert.equal(domainName('Operational Procedures').domain,'4.0 Operational Procedures');
 const {item}=normalizeQuestion({question:'x?',options:['a','b'],answer:'A',domain:'Mobile Devices'});
 assert.equal(item.core,'1','the core is inferred from the domain when it is missing');
});

test('long or visual questions are flagged with the reason',()=>{
 const {item}=normalizeQuestion({question:'Drag and drop each port onto its protocol.',options:['a','b'],answer:'A'});
 assert.deepEqual(item.audioNotes,['needs a picture']);
 const many=normalizeQuestion({question:'Which?',options:['1','2','3','4','5','6','7'],answer:'A'}).item;
 assert.deepEqual(many.audioNotes,['too many options to hear']);
 assert.equal(normalizeQuestion({question:'Which?',options:['1','2'],answer:'A',audio:false}).item.audio,false);
});

test('the sample bank is valid and an export re-imports to the same questions',async()=>{
 const sample=JSON.parse(await readFile(new URL('../public/audio-sample.json',import.meta.url),'utf8'));
 const {items,problems}=readBank(sample);
 assert.deepEqual(problems,[]);
 assert.equal(items.length,13);
 assert.equal(items.filter(item=>item.audio).length,12);
 assert.ok(items.every(item=>item.explanation),'every sample has an explanation');
 assert.deepEqual(readBank(exportBank(items)).items,items);
});
