import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createRequire } from 'node:module';
const requireDb = createRequire(new URL('../lib/db/package.json', import.meta.url));
const { Pool } = requireDb('pg');
const env = parseEnv(await readFile(new URL('../.env', import.meta.url), 'utf8').catch(() => ''));
const pool = new Pool({ connectionString: process.env.DATABASE_URL || env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  const before = await client.query('SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM practice_sessions)::int AS reports');
  await client.query(await readFile(new URL('./migrations/2026-10-08-learning-platform.sql', import.meta.url), 'utf8'));
  const after = await client.query('SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM practice_sessions)::int AS reports');
  if (JSON.stringify(before.rows) !== JSON.stringify(after.rows)) throw new Error('Upgrade changed existing account/report counts.');
  await client.query('COMMIT');
  console.log('Additive learning upgrade applied; account/report counts preserved:', after.rows[0]);
} catch (error) { await client.query('ROLLBACK'); console.error('Upgrade failed:', error.message); process.exitCode = 1; }
finally { client.release(); await pool.end(); }
