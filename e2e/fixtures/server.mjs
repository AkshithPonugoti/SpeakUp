import http from 'node:http';

const port = 4174;
const users = new Map([
  ['u1', { id: 'u1', email: 'alice@example.com', firstName: 'Alice', lastName: null, profileImageUrl: null }],
  ['u2', { id: 'u2', email: 'bob@example.com', firstName: 'Bob', lastName: null, profileImageUrl: null }],
]);
const password = 'password12345';
const sessions = new Map(); // sid -> userId
let nextSessionId = 0;
let nextAnalysisJob = 0;
const analysisJobs = new Map();

function cookieSid(req) {
  const raw = req.headers.cookie || '';
  const m = raw.match(/(?:^|;\s*)speakup\.sid=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function authUser(req) {
  const sid = cookieSid(req);
  const uid = sid ? sessions.get(sid) : null;
  return uid ? users.get(uid) : null;
}
function send(res, status, body, headers={}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(payload);
}
function notAuth(res){ send(res,401,{error:'Unauthorized'}); }
async function readBody(req){ const chunks=[]; for await (const c of req) chunks.push(c); const raw=Buffer.concat(chunks).toString('utf8'); try { return raw?JSON.parse(raw):{}; } catch { return {}; } }

const report = (id, opts={}) => ({
  id,
  userId: opts.userId || 'u1',
  topic: opts.topic || 'My talk',
  category: 'general',
  difficulty: 'medium',
  practiceMode: 'general',
  duration: 12,
  wordCount: 30,
  sentenceCount: 2,
  createdAt: new Date('2026-01-01T00:00:00Z').toISOString(),
  audioUrl: opts.audioUrl ?? null,
  transcript: opts.transcript ?? 'Hello world. This is a test.',
  scores: { grammar: 70, vocabulary: 72, fluency: 68, structure: 71, relevance: 74, confidence: 69, overall: 71 },
  feedback: opts.feedback ?? {
    summary: 'Good effort.',
    strengths: ['Clear start'],
    weaknesses: ['Add detail'],
    improvements: ['Give an example'],
    grammarErrors: [],
    repeatedWords: [],
    fillerWords: [],
    advancedVocabSuggestions: [],
    missingConclusion: false,
    speakingLevel: 'B1',
    practiceRecommendation: 'Practice once more.',
    scoreEvidence: [
      { skill: 'grammar', quote: 'Hello world.', reason: 'Clear sentence.', suggestion: 'Keep sentences direct.' },
      { skill: 'vocabulary', quote: '', reason: 'Limited range.', suggestion: 'Use one stronger word.' },
      { skill: 'fluency', quote: 'Hello world.', reason: 'Flows.', suggestion: 'Pause less.' },
      { skill: 'structure', quote: 'This is a test.', reason: 'Has structure.', suggestion: 'Add ending.' },
      { skill: 'relevance', quote: 'Hello world.', reason: 'On topic.', suggestion: 'Stay focused.' },
      { skill: 'confidence', quote: '', reason: 'Text only.', suggestion: 'State claim clearly.' },
    ],
    grammarCorrections: [],
    improvedSpeech: 'Hello world. This is a clear test.',
    rewriteChanges: ['Made wording direct.'],
  },
  transcriptionSource: opts.transcriptionSource ?? 'whisper',
  transcriptionProvider: opts.transcriptionProvider ?? 'openai',
  timingQuality: opts.timingQuality ?? 'unavailable',
  transcriptSegments: opts.transcriptSegments ?? [],
  rubricVersion: opts.rubricVersion ?? 'v1',
  deliveryMetrics: null,
  visualPresenceMetrics: null,
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  const method = req.method || 'GET';
  const user = authUser(req);

  if (method === 'GET' && p === '/api/healthz') return send(res,200,{ok:true});
  if (method === 'GET' && p === '/api/auth/user') return send(res,200,{user: user || null});

  if (method === 'POST' && p === '/api/auth/login') {
    const body = await readBody(req);
    if ((body.email === 'alice@example.com' || body.email === 'bob@example.com') && body.password === password) {
      const uid = body.email.startsWith('alice') ? 'u1' : 'u2';
      const sid = 'sid' + (++nextSessionId);
      sessions.set(sid, uid);
      return send(res,200,{user: users.get(uid)}, {'set-cookie': `speakup.sid=${sid}; Path=/; HttpOnly; SameSite=Lax`});
    }
    return send(res,401,{error:'Email or password is incorrect.'});
  }
  if (method === 'GET' && p === '/api/logout') {
    const sid = cookieSid(req); if (sid) sessions.delete(sid);
    res.writeHead(302,{location:'/login','set-cookie':'speakup.sid=; Path=/; Max-Age=0'}); return res.end();
  }

  const isPublic = (p === '/api/healthz' || p === '/api/auth/user' || p === '/api/auth/login' || p === '/api/logout');
  if (p.startsWith('/api/') && !user && !isPublic) return notAuth(res);

  if (method === 'GET' && p === '/api/dashboard') return send(res,200,{ totalSessions:1, averageScore:71, bestScore:71, currentStreak:1, longestStreak:1, totalMinutes:1, weeklySessionCount:1, weakestSkill:'fluency', strongestSkill:'relevance', recentSessions:[{id:101, topic:'My talk', createdAt:new Date('2026-01-01T00:00:00Z').toISOString(), scores:{overall:71}}], xp:100, level:1 });
  if (method === 'GET' && p === '/api/rubrics') return send(res,200,{ modes:[{id:'general',title:'General',description:'',criteria:'',weights:{grammar:1,vocabulary:1,fluency:1,structure:1,relevance:1,confidence:1}}], limitations:['AI feedback can be imperfect.'], bands:[{minimum:0,label:'Developing',description:''},{minimum:70,label:'Strong',description:''}], version:'v1' });
  if (method === 'GET' && p === '/api/learning') return send(res,200,{ plan:null, context:null, adaptive:[], progress:[], weeklyGoal:3, weeklyCompleted:1, completions:{} });
  if (method === 'GET' && p === '/api/dashboard/progress') return send(res,200,[]);

  if (method === 'POST' && p === '/api/analysis-jobs') {
    const body = await readBody(req);
    if (body.topic === 'FORCE_UPLOAD_FAIL') return send(res,500,{error:'Upload failed. Please try again.'});
    if (!body.topic) return send(res,400,{error:'invalid'});
    for (const j of analysisJobs.values()) {
      if (j.userId===user.id && j.clientRequestId && j.clientRequestId===body.clientRequestId) {
        return send(res,409,{error:'Request ID already used by another analysis request.'});
      }
    }
    const id = 'job-' + (++nextAnalysisJob);
    const mode = body.topic === 'FORCE_JOB_FAIL' ? 'fail' : body.topic === 'FORCE_SLOW' ? 'slow' : 'ok';
    const job = { id, userId:user.id, clientRequestId: body.clientRequestId, status:'queued', stage:'queued', sessionId:null, error:null, mode };
    analysisJobs.set(id, job);
    setTimeout(()=>{ if(job.status==='queued'){ job.status='running'; job.stage='transcribing'; } }, 150);
    setTimeout(()=>{ if(job.status==='running' && job.mode==='fail'){ job.status='failed'; job.stage='failed'; job.error='Analysis failed. Please try again.'; } else if(job.status==='running' && job.mode==='ok'){ job.status='succeeded'; job.stage='done'; job.sessionId=101; } }, 500);
    setTimeout(()=>{ if(job.status==='running' && job.mode==='slow'){ job.status='succeeded'; job.stage='done'; job.sessionId=101; } }, 2500);
    return send(res,202,{id});
  }

  const jobEvents = p.match(/^\/api\/analysis-jobs\/([^/]+)\/events$/);
  if (method === 'GET' && jobEvents) {
    const job = analysisJobs.get(jobEvents[1]);
    if (!job || job.userId !== user.id) return send(res,404,{error:'Analysis job not found'});
    res.writeHead(200, { 'content-type':'text/event-stream', 'cache-control':'no-store', connection:'keep-alive' });
    const sendEvent = () => { res.write(`data: ${JSON.stringify({id:job.id,status:job.status,stage:job.stage,sessionId:job.sessionId,error:job.error})}\n\n`); };
    sendEvent();
    if (job.status==='succeeded' || job.status==='failed') return res.end();
    const timer = setInterval(()=>{ sendEvent(); if(job.status==='succeeded'||job.status==='failed'){ clearInterval(timer); res.end(); } }, 200);
    req.on('close', ()=>clearInterval(timer));
    return;
  }
  const jobGet = p.match(/^\/api\/analysis-jobs\/([^/]+)$/);
  if (method === 'GET' && jobGet) {
    const job = analysisJobs.get(jobGet[1]);
    if (!job || job.userId !== user.id) return send(res,404,{error:'Analysis job not found'});
    return send(res,200,{id:job.id,status:job.status,stage:job.stage,sessionId:job.sessionId,error:job.error});
  }

  const sessionPdf = p.match(/^\/api\/sessions\/(\d+)\/report\.pdf$/);
  if (method === 'GET' && sessionPdf) {
    const id = Number(sessionPdf[1]);
    if (id !== 101 && id !== 102 && id !== 103) return send(res,404,{error:'Not found'});
    const body = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% SpeakUp report\n%%EOF\n');
    res.writeHead(200,{ 'content-type':'application/pdf', 'content-length': String(body.length), 'content-disposition':`attachment; filename="speakup-report-${id}.pdf"` });
    return res.end(body);
  }
  const sessionGet = p.match(/^\/api\/sessions\/(\d+)$/);
  if (method === 'GET' && sessionGet) {
    const id = Number(sessionGet[1]);
    if (id === 101) return send(res,200, report(101,{userId:user.id}));
    if (id === 102) return send(res,200, report(102,{userId:user.id, transcript:'First sentence. First sentence.', feedback:{...report(1,{userId:user.id}).feedback, scoreEvidence:[{skill:'grammar', quote:'First sentence.', reason:'Repeated', suggestion:'Vary it.'}, {skill:'vocabulary',quote:'',reason:'ok',suggestion:'ok'},{skill:'fluency',quote:'First sentence.',reason:'ok',suggestion:'ok'},{skill:'structure',quote:'First sentence.',reason:'ok',suggestion:'ok'},{skill:'relevance',quote:'First sentence.',reason:'ok',suggestion:'ok'},{skill:'confidence',quote:'',reason:'ok',suggestion:'ok'}]}}));
    if (id === 103) return send(res,200, report(103,{userId:user.id, transcript:'', audioUrl:null, feedback:{ summary:'Legacy report.', strengths:[], weaknesses:[], improvements:[], grammarErrors:[], repeatedWords:[], fillerWords:[], advancedVocabSuggestions:[], missingConclusion:false, speakingLevel:'B1', practiceRecommendation:'Keep practicing.', scoreEvidence:[], grammarCorrections:[] }, rubricVersion:null }));
    return send(res,404,{error:'Not found'});
  }
  if (method === 'GET' && p === '/api/sessions') return send(res,200,{ sessions:[report(101,{userId:user.id})], total:1, page:1, limit:20 });
  if (method === 'POST' && p === '/api/account/export') return send(res,200,{ok:true});

  return send(res,404,{error:'Not found'});
});

server.listen(port, '127.0.0.1', () => console.log('fixture server on '+port));
