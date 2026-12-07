import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const requireDb = createRequire(
  new URL("../lib/db/package.json", import.meta.url),
);
const { Pool } = requireDb("pg");
const migrationsDirectory = new URL("./migrations/", import.meta.url);
const migrationPattern = /^\d{4}-\d{2}-\d{2}-.+\.sql$/;
const advisoryLockId = 782092;

export function migrationChecksum(sql) {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

export async function discoverMigrations(directory = migrationsDirectory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && migrationPattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  return Promise.all(
    files.map(async (file) => {
      const location =
        directory instanceof URL ? new URL(file, directory) : join(directory, file);
      const sql = await readFile(location, "utf8");
      return { file, sql, checksum: migrationChecksum(sql) };
    }),
  );
}

async function readRootEnvironment() {
  try {
    return parseEnv(
      await readFile(new URL("../.env", import.meta.url), "utf8"),
    );
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

async function coreSchemaState(client) {
  const result = await client.query(`
    SELECT
      to_regclass('public.users') IS NOT NULL AS users,
      to_regclass('public.practice_sessions') IS NOT NULL AS reports
  `);
  return result.rows[0];
}

async function accountReportCounts(client) {
  const result = await client.query(`
    SELECT
      (SELECT count(*)::text FROM users) AS users,
      (SELECT count(*)::text FROM practice_sessions) AS reports
  `);
  return result.rows[0];
}

async function publicRelations(client) {
  const result = await client.query(`
    SELECT class.relname
    FROM pg_class AS class
    JOIN pg_namespace AS namespace ON namespace.oid = class.relnamespace
    WHERE namespace.nspname = 'public'
      AND class.relkind IN ('r', 'p', 'S', 'v', 'm', 'f')
    ORDER BY class.relname
  `);
  return result.rows.map((row) => row.relname);
}

async function runDrizzleBootstrap(connectionString) {
  const drizzleEntry = requireDb.resolve("drizzle-kit");
  const drizzleBin = resolve(dirname(drizzleEntry), "bin.cjs");
  const databaseDirectory = fileURLToPath(new URL("../lib/db/", import.meta.url));
  const configPath = resolve(databaseDirectory, "drizzle.config.ts");

  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      process.execPath,
      [drizzleBin, "push", "--config", configPath],
      {
        cwd: databaseDirectory,
        env: { ...process.env, DATABASE_URL: connectionString },
        stdio: "inherit",
      },
    );
    child.once("error", rejectRun);
    child.once("exit", (code, signal) => {
      if (code === 0) resolveRun();
      else
        rejectRun(
          new Error(
            `Drizzle schema bootstrap failed${signal ? ` with signal ${signal}` : ` with exit code ${code}`}.`,
          ),
        );
    });
  });
}

async function readAppliedMigrations(client) {
  const exists = await client.query(
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists",
  );
  if (!exists.rows[0].exists) return new Map();
  const result = await client.query(
    "SELECT filename, checksum FROM schema_migrations ORDER BY filename",
  );
  return new Map(result.rows.map((row) => [row.filename, row.checksum]));
}

export function pendingMigrations(migrations, applied) {
  for (const migration of migrations) {
    const recordedChecksum = applied.get(migration.file);
    if (applied.has(migration.file) && recordedChecksum !== migration.checksum) {
      throw new Error(
        `Checksum mismatch for applied migration ${migration.file}. Refusing to continue.`,
      );
    }
  }
  return migrations.filter((migration) => !applied.has(migration.file));
}

function reportPending(pending) {
  if (pending.length) {
    console.log(
      `Pending additive migrations (${pending.length}): ${pending.map(({ file }) => file).join(", ")}`,
    );
  } else {
    console.log("Pending additive migrations (0): database is up to date.");
  }
}

export async function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes("--check");
  const initialize = argv.includes("--initialize");
  const unknown = argv.filter(
    (argument) => argument !== "--check" && argument !== "--initialize",
  );
  if (unknown.length) {
    throw new Error(`Unknown migration option: ${unknown.join(", ")}`);
  }

  const fileEnvironment = await readRootEnvironment();
  const connectionString =
    process.env.DATABASE_URL || fileEnvironment.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is required. Existing data will not be replaced.",
    );
  }

  const migrations = await discoverMigrations();
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 8000 });
  let client;
  let lockHeld = false;
  let transactionStarted = false;

  try {
    client = await pool.connect();
    await client.query("SELECT 1");
    console.log("SQL database connected.");

    let coreSchema = await coreSchemaState(client);
    if (!coreSchema.users || !coreSchema.reports) {
      const applied = await readAppliedMigrations(client);
      const pending = pendingMigrations(migrations, applied);
      if (checkOnly) {
        console.log("Current Drizzle schema is not initialized.");
        reportPending(pending);
        process.exitCode = 1;
        return;
      }
      if (!initialize) {
        throw new Error(
          "Current Drizzle schema is missing. Initialize an empty database before applying additive migrations.",
        );
      }

      await client.query("SELECT pg_advisory_lock($1::bigint)", [
        advisoryLockId,
      ]);
      lockHeld = true;
      coreSchema = await coreSchemaState(client);
      if (!coreSchema.users || !coreSchema.reports) {
        const relations = await publicRelations(client);
        if (relations.length) {
          throw new Error(
            `Refusing Drizzle bootstrap because the public schema is not empty (${relations.join(", ")}).`,
          );
        }
        console.log("Empty database detected; initializing the current Drizzle schema.");
        await runDrizzleBootstrap(connectionString);
        coreSchema = await coreSchemaState(client);
        if (!coreSchema.users || !coreSchema.reports) {
          throw new Error("Drizzle schema bootstrap did not create the core tables.");
        }
      }
    }

    if (checkOnly) {
      const before = await accountReportCounts(client);
      const applied = await readAppliedMigrations(client);
      const pending = pendingMigrations(migrations, applied);
      console.log("Existing account/report counts:", before);
      reportPending(pending);
      return;
    }

    if (!lockHeld) {
      await client.query("SELECT pg_advisory_lock($1::bigint)", [
        advisoryLockId,
      ]);
      lockHeld = true;
    }
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    transactionStarted = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const applied = await readAppliedMigrations(client);
    const pending = pendingMigrations(migrations, applied);
    const before = await accountReportCounts(client);
    console.log("Existing account/report counts:", before);

    for (const migration of pending) {
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)",
        [migration.file, migration.checksum],
      );
    }

    const after = await accountReportCounts(client);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      throw new Error("Migration changed original account/report counts.");
    }
    await client.query("COMMIT");
    transactionStarted = false;
    console.log(
      `Additive migrations applied (${pending.length}): ${pending.map(({ file }) => file).join(", ") || "none"}`,
    );
    console.log("Original accounts/reports preserved:", after);
  } catch (error) {
    if (client && transactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error(
      "SQL migration/connection failed. No replacement database was created.",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  } finally {
    if (client && lockHeld) {
      await client
        .query("SELECT pg_advisory_unlock($1::bigint)", [advisoryLockId])
        .catch(() => {});
    }
    client?.release();
    await pool.end();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
