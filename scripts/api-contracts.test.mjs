import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi=createRequire(new URL('../artifacts/api-server/package.json',import.meta.url));
const requireZod=createRequire(new URL('../lib/api-zod/package.json',import.meta.url));
async function schemas(){const {code}=await requireApi('esbuild').transform(await readFile(new URL('../lib/api-zod/src/generated/api.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'});const module={exports:{}};new Function('module','exports','require',code)(module,module.exports,requireZod);return module.exports;}
test('generated session contracts preserve optional original transcription provenance',async()=>{
 const {GetSessionResponse}=await schemas();
 const fields=['transcriptSegments','transcriptionProvider','transcriptionSource','timingQuality'];
 for(const field of fields)assert.ok(GetSessionResponse.shape[field],`Missing optional ${field}`);
 const contract=GetSessionResponse.pick(Object.fromEntries(fields.map(field=>[field,true])));
 assert.deepEqual(contract.parse({}),{});
 const timed={transcriptSegments:[{start:0,end:2,text:'Original speech'}],transcriptionProvider:'openai',transcriptionSource:'audio',timingQuality:'provider'};
 assert.deepEqual(contract.parse(timed),timed);
 assert.deepEqual(contract.parse(Object.fromEntries(fields.map(field=>[field,null]))),Object.fromEntries(fields.map(field=>[field,null])));
 assert.equal(contract.safeParse({...timed,transcriptSegments:[{start:-1,end:2,text:'bad'}]}).success,false);
 assert.equal(contract.safeParse({...timed,timingQuality:'invented'}).success,false);
 assert.ok(GetSessionResponse.shape.practiceMode);assert.ok(GetSessionResponse.shape.rubricVersion);
 assert.ok(GetSessionResponse.shape.feedback.shape.scoreEvidence);assert.ok(GetSessionResponse.shape.feedback.shape.grammarCorrections);
});
test('analysis contracts cap paid prompt and recording inputs',async()=>{
 const {AnalyzeSessionBody}=await schemas();
 const valid={topic:'A topic',category:'General',difficulty:'medium',duration:30,transcript:'A useful response.'};
 assert.equal(AnalyzeSessionBody.safeParse(valid).success,true);
 for(const change of [{topic:'x'.repeat(501)},{category:'x'.repeat(101)},{difficulty:'extreme'},{duration:1801},{transcript:'x'.repeat(50001)},{wordCount:10001},{sentenceCount:5001}]) {
  assert.equal(AnalyzeSessionBody.safeParse({...valid,...change}).success,false);
 }
});
test('generated recording metric contracts are optional for history and bounded for new input',async()=>{
 const {AnalyzeSessionBody,GetSessionResponse}=await schemas();
 assert.ok(GetSessionResponse.shape.deliveryMetrics);
 assert.ok(GetSessionResponse.shape.visualPresenceMetrics);
 assert.deepEqual(GetSessionResponse.pick({deliveryMetrics:true,visualPresenceMetrics:true}).parse({}),{});
 const deliveryMetrics={audioDuration:30,speakingSeconds:24,pauseCount:2,longestPause:1.2,pitch:{method:'yin-frame-v1',sourceSampleRate:48000,sampleCount:200,analyzedSeconds:10,medianHz:180,lowHz:150,highHz:220,rangeHz:70,variationSemitones:2.4},vocalStability:{method:'adjacent-voiced-frames-v1',sampleCount:100,estimatedJitterPercent:1.2,estimatedShimmerPercent:3.4}};
 const visualPresenceMetrics={method:'mediapipe-face-landmarker-v1',sampleCount:200,faceSampleCount:180,gazeSampleCount:170,stabilitySampleCount:179,analyzedDurationSeconds:20,facePresencePercent:90,estimatedCameraGazePercent:70,estimatedFramingPercent:85,estimatedHeadStabilityPercent:82};
 const valid={topic:'A topic',category:'General',difficulty:'medium',duration:30,audio:'YWJj',deliveryMetrics,visualPresenceMetrics};
 assert.equal(AnalyzeSessionBody.safeParse(valid).success,true);
 const calibrated={...deliveryMetrics,pauseDetection:{method:'ambient-rms-p90-2s-v1',thresholdRms:0.021}};
 assert.deepEqual(AnalyzeSessionBody.parse({...valid,deliveryMetrics:calibrated}).deliveryMetrics.pauseDetection,calibrated.pauseDetection);
 assert.equal(AnalyzeSessionBody.safeParse({...valid,deliveryMetrics:{...deliveryMetrics,pauseDetection:{method:'fixed-rms-v1',thresholdRms:0.015}}}).success,true);
 for(const change of [
  {deliveryMetrics:{...deliveryMetrics,pauseDetection:{method:'ambient-rms-p90-2s-v1',thresholdRms:0.007}}},
  {deliveryMetrics:{...deliveryMetrics,pauseDetection:{method:'ambient-rms-p90-2s-v1',thresholdRms:0.0105}}},
  {deliveryMetrics:{...deliveryMetrics,pauseDetection:{method:'ambient-rms-p90-2s-v1',thresholdRms:0.051}}},
  {deliveryMetrics:{...deliveryMetrics,pauseDetection:{method:'fixed-rms-v1',thresholdRms:0.014}}},
  {deliveryMetrics:{...deliveryMetrics,pitch:{...deliveryMetrics.pitch,sampleCount:1201}}},
  {deliveryMetrics:{...deliveryMetrics,vocalStability:{...deliveryMetrics.vocalStability,estimatedJitterPercent:101}}},
  {visualPresenceMetrics:{...visualPresenceMetrics,method:'remote-video-v1'}},
  {visualPresenceMetrics:{...visualPresenceMetrics,sampleCount:18001}},
  {visualPresenceMetrics:{...visualPresenceMetrics,estimatedCameraGazePercent:-1}},
 ])assert.equal(AnalyzeSessionBody.safeParse({...valid,...change}).success,false);
});
