import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const requireApi=createRequire(new URL('../artifacts/api-server/package.json',import.meta.url));
const {transform}=requireApi('esbuild');
const source=await readFile(new URL('../artifacts/api-server/src/lib/rubrics.ts',import.meta.url),'utf8');
const {code}=await transform(source,{loader:'ts',format:'cjs'});const module={exports:{}};new Function('module','exports',code)(module,module.exports);
const {rubrics,weightedScore,assessmentReliability,scoreBands}=module.exports;
test('every practice mode has six bounded weights adding to one',()=>{
  assert.deepEqual(rubrics.map(r=>r.id),['general','interview','presentation','storytelling','debate','conversation']);
  for(const rubric of rubrics){assert.equal(Object.keys(rubric.weights).length,6);assert.ok(Math.abs(Object.values(rubric.weights).reduce((a,b)=>a+b,0)-1)<1e-9);}
});
test('mode weighting emphasizes debate relevance and storytelling structure',()=>{
  const scores={grammar:0,vocabulary:0,fluency:0,structure:100,relevance:100,confidence:0};
  assert.equal(weightedScore(scores,'general'),35);
  assert.equal(weightedScore(scores,'debate'),50);
  assert.equal(weightedScore(scores,'storytelling'),50);
});
test('server evidence coverage never promises precision for short samples',()=>{
  assert.equal(assessmentReliability('I like learning.').level,'limited');
  assert.equal(assessmentReliability(Array(50).fill('word').join(' ')).level,'moderate');
  assert.equal(assessmentReliability(Array(100).fill('word').join(' ')).level,'strong');
});
test('versioned calibration fixtures have ordered score bands and short samples marked insufficient',async()=>{
  const fixtures=JSON.parse(await readFile(new URL('./fixtures/grading-samples.json',import.meta.url),'utf8'));
  assert.ok(fixtures.length>=4);assert.equal(scoreBands[0].minimum,0);
  for(const fixture of fixtures){assert.ok(fixture.expectedOverall[0]<=fixture.expectedOverall[1]);assert.ok(fixture.expectedOverall[1]<=100);}
  assert.equal(assessmentReliability(fixtures.find(f=>f.id==='insufficient').transcript).level,'limited');
});
