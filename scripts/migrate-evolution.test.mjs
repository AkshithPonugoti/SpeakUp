import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  discoverMigrations,
  migrationChecksum,
  pendingMigrations,
} from "./migrate-evolution.mjs";

test("migration discovery includes every dated SQL file in lexical order", async () => {
  const directory = await mkdtemp(join(tmpdir(), "speakup-migrations-"));
  try {
    await Promise.all([
      writeFile(join(directory, "2027-01-02-second.sql"), "SELECT 2;\n"),
      writeFile(join(directory, "2025-12-31-first.sql"), "SELECT 1;\n"),
      writeFile(join(directory, "2026-10-09-middle.sql"), "SELECT 3;\n"),
      writeFile(join(directory, "undated.sql"), "SELECT 4;\n"),
      writeFile(join(directory, "2026-10-09-not-sql.txt"), "ignored\n"),
    ]);

    const migrations = await discoverMigrations(directory);
    assert.deepEqual(
      migrations.map(({ file }) => file),
      [
        "2025-12-31-first.sql",
        "2026-10-09-middle.sql",
        "2027-01-02-second.sql",
      ],
    );
    assert.match(migrations[0].checksum, /^[a-f0-9]{64}$/);
    assert.equal(migrations[0].checksum, migrationChecksum("SELECT 1;\n"));
    assert.notEqual(
      migrationChecksum("SELECT 1;\n"),
      migrationChecksum("SELECT 1;"),
    );
    assert.deepEqual(
      pendingMigrations(
        migrations,
        new Map([[migrations[0].file, migrations[0].checksum]]),
      ).map(({ file }) => file),
      migrations.slice(1).map(({ file }) => file),
    );
    assert.throws(
      () =>
        pendingMigrations(
          migrations,
          new Map([[migrations[0].file, "0".repeat(64)]]),
        ),
      /Checksum mismatch/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
