import { mkdir, readdir, lstat, copyFile, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireApi = createRequire(path.join(root,'artifacts/api-server/package.json'));
const backupRoot = path.join(root,'backups');
const configuredStorageRoot = process.env.STORAGE_ROOT?.trim();
if (configuredStorageRoot && !path.isAbsolute(configuredStorageRoot)) throw new Error('STORAGE_ROOT must be an absolute path.');
const storageRoot = configuredStorageRoot || path.join(root,'artifacts/api-server');
const audioRoot = path.join(storageRoot,'uploads');
const privateRoot = path.join(storageRoot,'private-analysis-inputs');
function pgEnv(connection) {
  const url = new URL(connection);
  if (!['postgres:','postgresql:'].includes(url.protocol)) throw new Error('Use a PostgreSQL connection string.');
  return { ...process.env, PGHOST:url.hostname, PGPORT:url.port || '5432', PGUSER:decodeURIComponent(url.username), PGPASSWORD:decodeURIComponent(url.password), PGDATABASE:decodeURIComponent(url.pathname.slice(1)), ...(url.searchParams.has('sslmode') ? { PGSSLMODE:url.searchParams.get('sslmode') } : {}) };
}
async function command(executable, args, env = process.env) {
  await new Promise((resolve,reject) => {
    const child = spawn(executable,args,{ env,stdio:'ignore',windowsHide:true });
    child.on('error',() => reject(new Error(`${executable} is unavailable. Install PostgreSQL client tools and add them to PATH.`)));
    child.on('exit',code => code === 0 ? resolve() : reject(new Error(`${executable} failed. Check the target, credentials, and permissions; sensitive command output is suppressed.`)));
  });
}
async function restrict(directory) {
  await mkdir(directory,{ recursive:true,mode:0o700 });
  if (process.platform === 'win32') {
    if (!process.env.USERNAME) throw new Error('Cannot determine the Windows owner for private backup permissions.');
    const owner = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
    await command('icacls',[directory,'/inheritance:r','/grant:r',`${owner}:(OI)(CI)F`]);
  }
}
async function copyPrivate(source,target) {
  let info; try { info = await lstat(source); } catch (error) { if(error.code==='ENOENT') return; throw error; }
  if (info.isSymbolicLink()) throw new Error('Backup refuses symlinked recording paths.');
  if (info.isDirectory()) { await mkdir(target,{recursive:true,mode:0o700}); for (const name of await readdir(source)) await copyPrivate(path.join(source,name),path.join(target,name)); }
  else if (info.isFile()) { await copyFile(source,target); if(process.platform!=='win32') { const { chmod } = await import('node:fs/promises'); await chmod(target,0o600); } }
}
async function counts(connection) {
  const { Client } = requireApi('pg'); const client=new Client({connectionString:connection}); await client.connect();
  try { return (await client.query('select (select count(*) from users)::int as users, (select count(*) from practice_sessions)::int as reports')).rows[0]; } finally { await client.end(); }
}
async function main() {
  const [mode,arg,...flags]=process.argv.slice(2);
  if (mode === 'backup') {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
    const directory=path.join(backupRoot,'speakup-'+new Date().toISOString().replace(/[:.]/g,'-'));
    await restrict(directory);
    try {
      const before=await counts(process.env.DATABASE_URL);
      await command('pg_dump',['--format=custom','--no-owner','--no-acl','--file',path.join(directory,'database.dump')],pgEnv(process.env.DATABASE_URL));
      if (process.platform !== 'win32') await chmod(path.join(directory,'database.dump'),0o600);
      await copyPrivate(audioRoot,path.join(directory,'uploads'));
      await copyPrivate(privateRoot,path.join(directory,'private-analysis-inputs'));
      await writeFile(path.join(directory,'manifest.json'),JSON.stringify({ formatVersion:1,createdAt:new Date().toISOString(),counts:before,filesCopied:true,consistency:'Stop the server while creating a backup for a consistent database/audio snapshot.' },null,2),{mode:0o600});
      const entries=[];
      for (const name of (await readdir(backupRoot)).filter(name=>/^speakup-\d{4}-/.test(name)).sort()) {
        const candidate=path.join(backupRoot,name);
        if ((await lstat(candidate)).isSymbolicLink()) continue;
        try { const complete=JSON.parse(await readFile(path.join(candidate,'manifest.json'),'utf8')); if(complete.formatVersion===1 && complete.filesCopied===true) entries.push(name); }
        catch { /* Incomplete backups are retained for inspection. */ }
      }
      for (const name of entries.slice(0,Math.max(0,entries.length-5))) {
        const target=path.resolve(backupRoot,name);
        if (path.dirname(target)!==backupRoot || (await lstat(target)).isSymbolicLink()) throw new Error('Unsafe backup retention path.');
        await rm(target,{recursive:true,force:true});
      }
      console.log(`Backup saved privately: ${directory}. Latest five backups retained. Restore verification has not run.`);
    } catch(error) { console.error('Backup did not complete; incomplete output is retained for inspection.'); throw error; }
  } else if (mode === 'restore') {
    const directory=path.resolve(arg || '');
    if (path.dirname(directory)!==backupRoot || (await lstat(directory)).isSymbolicLink()) throw new Error('Choose an existing backup directly inside the project backups folder.');
    const manifest=JSON.parse(await readFile(path.join(directory,'manifest.json'),'utf8'));
    if(manifest.formatVersion!==1) throw new Error('Unsupported backup format.');
    const connection=process.env.RESTORE_DATABASE_URL;
    if(!connection) throw new Error('Set RESTORE_DATABASE_URL for a separate empty database ending in _restore_test.');
    const target=pgEnv(connection),source=process.env.DATABASE_URL ? pgEnv(process.env.DATABASE_URL) : null;
    if(!target.PGDATABASE.endsWith('_restore_test') || (source && target.PGHOST===source.PGHOST && target.PGPORT===source.PGPORT && target.PGDATABASE===source.PGDATABASE)) throw new Error('Restore target must be a separate database ending in _restore_test.');
    if(!flags.includes('--confirm-restore')) { console.log('Restore dry run passed. No changes made. Add --confirm-restore to restore into the empty test database.'); return; }
    const { Client }=requireApi('pg');const client=new Client({connectionString:connection});await client.connect();
    try { if((await client.query("select count(*)::int as count from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")).rows[0].count) throw new Error('Restore target is not empty.'); } finally { await client.end(); }
    await command('pg_restore',['--exit-on-error','--single-transaction','--no-owner','--no-acl','--dbname',target.PGDATABASE,path.join(directory,'database.dump')],target);
    const restored=await counts(connection);
    if(restored.users!==manifest.counts.users || restored.reports!==manifest.counts.reports) throw new Error('Restore counts differ from the backup. Do not promote this restore.');
    const restoredFiles=path.join(backupRoot,'restore-files-'+Date.now());await restrict(restoredFiles);
    await copyPrivate(path.join(directory,'uploads'),path.join(restoredFiles,'uploads'));
    await copyPrivate(path.join(directory,'private-analysis-inputs'),path.join(restoredFiles,'private-analysis-inputs'));
    console.log(`Restored into separate test database; account/report counts match. Audio copied to ${restoredFiles}. Test private playback before promoting manually.`);
  } else { throw new Error('Usage: node --env-file=.env scripts/backup.mjs backup | restore backups/<name> [--confirm-restore]'); }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
