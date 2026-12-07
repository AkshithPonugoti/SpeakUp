import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
async function load(file, modules = {}) {
 const { code } = await requireApi('esbuild').transform(await readFile(new URL(file, import.meta.url), 'utf8'), { loader:'ts', format:'cjs' });
 const module = { exports:{} }; new Function('module','exports','require','process',code)(module,module.exports,name => modules[name] ?? requireApi(name),process); return module.exports;
}
test('SMTP is explicitly enabled and rejects incomplete or unsafe configuration', async () => {
 const { getEmailConfig } = await load('../artifacts/api-server/src/lib/email-config.ts');
 assert.deepEqual(getEmailConfig({ NODE_ENV:'development' }), { mode:'preview' });
 assert.deepEqual(getEmailConfig({ NODE_ENV:'production' }), { mode:'disabled' });
 assert.throws(() => getEmailConfig({ EMAIL_DELIVERY:'smtp' }));
 const env={ EMAIL_DELIVERY:'smtp',SMTP_HOST:'smtp.example.com',SMTP_PORT:'587',SMTP_USER:'speaker',SMTP_PASSWORD:'secret',SMTP_FROM:'coach@example.com',APP_ORIGIN:'https://coach.example.com' };
 assert.equal(getEmailConfig(env).mode,'smtp');
 for (const patch of [{ SMTP_PORT:'25' },{ SMTP_FROM:'bad\r\nBcc: x@example.com' },{ APP_ORIGIN:'http://coach.example.com' },{ SMTP_PASSWORD:'' },{ EMAIL_DELIVERY:'surprise' }]) assert.throws(() => getEmailConfig({...env,...patch}));
});
test('retention defaults preserve every recording and only selects expired audio', async () => {
 const { parseRetentionDays, expiredRecordings } = await load('../artifacts/api-server/src/lib/retention-policy.ts');
 assert.equal(parseRetentionDays(0),0);assert.equal(parseRetentionDays(30),30);assert.equal(parseRetentionDays(90),90);
 for (const invalid of [-1,1,31,'30',null,undefined]) assert.throws(() => parseRetentionDays(invalid));
 const now=new Date('2026-10-09T00:00:00Z');
 const rows=[{id:1,audioUrl:'/uploads/old.webm',createdAt:new Date('2026-08-01')},{id:2,audioUrl:null,createdAt:new Date('2026-08-01')},{id:3,audioUrl:'/uploads/new.webm',createdAt:new Date('2026-10-01')}];
 assert.deepEqual(expiredRecordings(rows,0,now),[]);assert.deepEqual(expiredRecordings(rows,30,now).map(x=>x.id),[1]);assert.deepEqual(expiredRecordings(rows,90,now),[]);
});

test('account operations are private, owner-scoped, validate retention, and confirm cleanup', async () => {
 const express=requireApi('express');
 const columns={userId:'userId',retentionDays:'retentionDays',id:'id',email:'email',firstName:'firstName',lastName:'lastName',createdAt:'createdAt',topic:'topic',audioUrl:'audioUrl'};
 const predicates=[];const exports=[];const cleanups=[];
 const db = {
  select() { return { from(table) { return { where(predicate) {
   predicates.push(predicate);
   return { for:async()=>[{id:'owner',email:'owner@example.com'}], then(resolve){ resolve(table==='settings' ? [{retentionDays:0}] : []); } };
  } }; } }; },
  transaction:async run=>run(db),
  execute:async query=>{ exports.push(query); return {rows:[]}; },
  insert() { return { values(value) { return { onConflictDoUpdate:async()=>{assert.equal(value.userId,'owner');} }; } }; }
 };

 const sql=(strings,...values)=>({strings:[...strings],values});sql.identifier=value=>value;
 const router=(await load('../artifacts/api-server/src/routes/account-operations.ts',{'@workspace/db':{db,accountStoragePreferencesTable:'settings',practiceSessionsTable:columns,usersTable:columns},'drizzle-orm':{eq:(column,value)=>({column,value}),sql},'../lib/retention-policy':await load('../artifacts/api-server/src/lib/retention-policy.ts'),'../lib/retention':{cleanupUserRecordings:async id=>{cleanups.push(id);return {removed:1,cleanupPending:false};}}})).default;
 async function serve(user,run){const app=express();app.use(express.json());app.use((req,_res,next)=>{req.isAuthenticated=()=>!!user;req.user=user?{id:user}:null;next();});app.use('/api',router);const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));try{await run('http://127.0.0.1:'+server.address().port);}finally{await new Promise(resolve=>server.close(resolve));}}
 await serve(null,async base=>{for(const endpoint of ['retention','export'])assert.equal((await fetch(base+'/api/account/'+endpoint)).status,401);});
 await serve('owner',async base=>{
  const post=(endpoint,body,method='POST',headers={})=>fetch(base+'/api/account/'+endpoint,{method,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const settings=await fetch(base+'/api/account/retention');assert.equal(settings.headers.get('cache-control'),'private, no-store');assert.equal((await settings.json()).retentionDays,0);
  assert.equal((await post('retention/preview',{retentionDays:31})).status,400);
  assert.equal((await post('retention',{retentionDays:30},'PATCH')).status,400);
  assert.equal((await post('retention/cleanup',{})).status,400);
  assert.equal((await post('retention/cleanup',{confirmed:true},'POST',{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await post('retention/cleanup',{confirmed:true})).status,200);assert.deepEqual(cleanups,['owner']);
  assert.equal((await post('retention',{retentionDays:0},'PATCH')).status,200);
  const exported=await fetch(base+'/api/account/export');assert.equal(exported.status,200);assert.equal(exported.headers.get('cache-control'),'private, no-store');assert.match(exported.headers.get('content-disposition'),/attachment/);
  assert.equal((await exported.json()).account.id,'owner');
 });
 assert.ok(predicates.every(predicate=>predicate.value==='owner'));assert.ok(exports.every(query=>query.values.includes('owner')));
 assert.ok(exports.slice(0,-1).every(query=>query.strings.join('').includes("- 'input_path'")));
});

test('retention cleanup is idempotent, retains reports, and leaves failed unlinks for retry', async () => {
 const reportTable={id:'id',userId:'userId'},settingsTable={userId:'userId'},userTable={id:'id'};
 const reports=[{id:1,userId:'owner',audioUrl:'/uploads/old.webm',createdAt:new Date('2020-01-01')},{id:2,userId:'owner',audioUrl:'/uploads/locked.webm',createdAt:new Date('2020-01-01')}];
 const updates=[];let failed=false;
 const db = {
  select() { return { from(table) { return { where() {
   const result=table===userTable?[{id:'owner'}]:table===settingsTable?[{retentionDays:30}]:reports;
   return {for:()=>Promise.resolve(result),then:resolve=>resolve(result)};
  } }; } }; },
  transaction:run=>run(db),
  update() { return { set(value) { return { where(condition) {
   updates.push(condition); reports.find(row=>row.id===condition[0].value).audioUrl=value.audioUrl; return Promise.resolve();
  } }; } }; }
 };

 const retention=await load('../artifacts/api-server/src/lib/retention.ts',{'@workspace/db':{db,accountStoragePreferencesTable:settingsTable,practiceSessionsTable:reportTable,usersTable:userTable},'drizzle-orm':{eq:(column,value)=>({column,value}),and:(...conditions)=>conditions},'node:fs/promises':{unlink:async file=>{if(file.includes('locked')&&!failed){failed=true;throw Object.assign(new Error('locked'),{code:'EACCES'});}}},'./session-maintenance':{getRecordingPath:url=>url},'./retention-policy':await load('../artifacts/api-server/src/lib/retention-policy.ts')});
 assert.deepEqual(await retention.cleanupUserRecordings('owner'),{removed:1,cleanupPending:true});
 assert.equal(reports.length,2);assert.equal(reports[0].audioUrl,null);assert.notEqual(reports[1].audioUrl,null);
 assert.deepEqual(await retention.cleanupUserRecordings('owner'),{removed:1,cleanupPending:false});
 assert.deepEqual(await retention.cleanupUserRecordings('owner'),{removed:0,cleanupPending:false});
 assert.ok(updates.every(condition=>condition[1].value==='owner'));
});
