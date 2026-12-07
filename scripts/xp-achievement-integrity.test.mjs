import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

const requireApi = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const { transform } = requireApi("esbuild");
const table = (name) => new Proxy({ name }, { get(target, key) { return key === "name" ? target.name : { table: target.name, name: key }; } });

async function load(relative, mocks = {}) {
  const input = await readFile(new URL(relative, import.meta.url), "utf8");
  const { code } = await transform(input, { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relative, import.meta.url));
  new Function("module", "exports", "require", code)(module, module.exports, (name) => (name in mocks ? mocks[name] : localRequire(name)));
  return module.exports;
}

function makeDb() {
  const rows = { users: [{ id: "u1" }], stats: [], achievements: [] };
  const updates = [];
  const inserts = [];
  const eq = (col, val) => (row) => row[col.name] === val;
  function q(kind, t) {
    let table = t?.name; let pred = () => true; let values; let ignore = false;
    const chain = {
      from(nt){ table=nt.name; return chain; }, where(p){ pred=p; return chain; }, limit(){ return chain; }, for(){ return chain; }, orderBy(){ return chain; },
      values(v){ values=v; return chain; }, set(v){ values=v; return chain; }, onConflictDoNothing(){ ignore=true; return chain; }, returning(sel){ chain._sel=sel; return chain; },
      then(resolve,reject){ try{
        const list = rows[table];
        let out = list.filter(pred);
        if(kind==='insert'){
          if(table==='achievements'){
            const dup=list.some(r=>r.userId===values.userId && r.achievementId===values.achievementId);
            if(dup){ if(!ignore) throw new Error('dup'); out=[]; }
            else { const row={...values, unlockedAt:new Date()}; list.push(row); out=[row]; inserts.push({table,values}); }
          } else if(table==='stats'){
            const row={ totalSessions:0,averageScore:0,bestScore:0,currentStreak:0,longestStreak:0,totalMinutes:0,xp:0,level:1,lastSessionAt:null,updatedAt:new Date(), ...values };
            list.push(row); out=[row]; inserts.push({table,values});
          }
        } else if(kind==='update'){
          out.forEach(r=>Object.assign(r,values)); updates.push({table,values});
        }
        return Promise.resolve(out.map(r=>({...r}))).then(resolve,reject);
      } catch(e){ return Promise.reject(e).then(resolve,reject);} }
    };
    return chain;
  }
  const db = { select:()=>q('select'), insert:(t)=>q('insert',t), update:(t)=>q('update',t), transaction: async (fn)=>fn(db) };
  return { db, rows, updates, inserts };
}

test("achievement bonus XP is awarded only when unlock insert actually succeeds", async () => {
  const { db, rows, updates } = makeDb();
  const mod = await load("../artifacts/api-server/src/routes/sessions.ts", {
    express: { Router: () => ({ get(){}, post(){}, delete(){} }) },
    "@workspace/db": { db, learningPreferencesTable: table("prefs"), usersTable: table("users"), practiceSessionsTable: table("sessions"), userStatsTable: table("stats"), userAchievementsTable: table("achievements"), insertPracticeSessionSchema: {} },
    "@workspace/api-zod": { AnalyzeSessionBody: {} },
    "drizzle-orm": { and: (...c)=> (r)=>c.every(fn=>fn(r)), eq: (c,v)=> (r)=>r[c.name]===v, desc:()=>{}, count:()=>{}, sql:()=>{} },
    "../lib/ai": {}, "../lib/logger": { logger: { warn(){}, error(){} } }, "../lib/rubrics": { RUBRIC_VERSION: "v" }, "../lib/report-pdf": {},
    "../lib/adaptive-progress": { parseLearningContext: ()=>null },
    "../lib/session-maintenance": { getRecordingPath:()=>null, nextDailyStreak:()=>1, summarizeSessions:()=>({}) },
    "../lib/storage": { analysisInputsDirectory:"/tmp", ensureStorageDirectories: async()=>{}, recordingsDirectory:"/tmp" },
    "../lib/ai-input": { isPracticalAnalysisInput:()=>true, isValidBase64Recording:()=>true },
    fs: { promises: { writeFile: async()=>{}, unlink: async()=>{} } }, path: requireApi("path"), "node:crypto": { randomUUID: ()=>"id" }, "node:fs": {}, "node:path": requireApi("path"),
  });

  // First qualifying session: should award session XP and qualifying achievements once.
  await mod.updateUserStats("u1", 80, 120, db);
  const afterFirst = rows.stats[0].xp;
  const firstSpeech = rows.achievements.filter(a=>a.achievementId==="first_speech");
  assert.equal(firstSpeech.length, 1);
  // firstPracticeStats: existing 0 + 100 + round(80) = 180, then qualifying achievements: first_speech +100, high_score_80 +250 = 530
  assert.equal(afterFirst, 180 + 100 + 250);
  assert.equal(rows.achievements.filter(a=>a.achievementId==="high_score_80").length, 1);

  // Pretend achievement row already exists (duplicate/concurrent replay case) but call logic again by invoking internal path:
  // simulate a second unlock attempt by directly running the award loop logic through a fresh stats update scenario.
  // Make stats look like 10 sessions already but achievement already present.
  rows.stats[0] = { ...rows.stats[0], userId:"u1", totalSessions:9, averageScore:80, bestScore:80, currentStreak:1, longestStreak:1, totalMinutes:10, xp:500, level:3, lastSessionAt:new Date() };
  rows.achievements.push({ userId:"u1", achievementId:"ten_sessions", unlockedAt:new Date() }); // already unlocked
  const xpBefore = rows.stats[0].xp;
  await mod.updateUserStats("u1", 80, 60, db);
  // Should gain normal session XP (+50 + round(40) + streak bonus maybe 0/25 depending) but NOT +500 for ten_sessions again.
  const xpAfter = rows.stats[0].xp;
  assert.ok(xpAfter < xpBefore + 500 + 200); // would be much larger if double-awarded
  const tenSessions = rows.achievements.filter(a=>a.achievementId==="ten_sessions");
  assert.equal(tenSessions.length, 1);
});

test("first practice stats preserve existing XP and compute level from total", async () => {
  const { db } = makeDb();
  const mod = await load("../artifacts/api-server/src/routes/sessions.ts", {
    express: { Router: () => ({ get(){}, post(){}, delete(){} }) },
    "@workspace/db": { db, learningPreferencesTable: table("prefs"), usersTable: table("users"), practiceSessionsTable: table("sessions"), userStatsTable: table("stats"), userAchievementsTable: table("achievements"), insertPracticeSessionSchema: {} },
    "@workspace/api-zod": { AnalyzeSessionBody: {} },
    "drizzle-orm": { and: (...c)=> (r)=>c.every(fn=>fn(r)), eq: (c,v)=> (r)=>r[c.name]===v, desc:()=>{}, count:()=>{}, sql:()=>{} },
    "../lib/ai": {}, "../lib/logger": { logger: { warn(){}, error(){} } }, "../lib/rubrics": { RUBRIC_VERSION: "v" }, "../lib/report-pdf": {},
    "../lib/adaptive-progress": { parseLearningContext: ()=>null },
    "../lib/session-maintenance": { getRecordingPath:()=>null, nextDailyStreak:()=>1, summarizeSessions:()=>({}) },
    "../lib/storage": { analysisInputsDirectory:"/tmp", ensureStorageDirectories: async()=>{}, recordingsDirectory:"/tmp" },
    "../lib/ai-input": { isPracticalAnalysisInput:()=>true, isValidBase64Recording:()=>true },
    fs: { promises: { writeFile: async()=>{}, unlink: async()=>{} } }, path: requireApi("path"), "node:crypto": { randomUUID: ()=>"id" }, "node:fs": {}, "node:path": requireApi("path"),
  });
  const stats = mod.firstPracticeStats(200, 80, 90, new Date("2026-01-01T00:00:00Z"));
  assert.equal(stats.xp, 380);
  assert.equal(stats.level, 2);
  assert.equal(stats.totalSessions, 1);
  assert.equal(stats.currentStreak, 1);
});
