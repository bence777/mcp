import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrations = resolve(root, "packages/database/prisma/migrations");
const names = (await readdir(migrations))
  .filter((name) => /^\d{14}_[a-z0-9_]+$/.test(name))
  .sort();
const sections = [
  String.raw`-- Generated from the repository's versioned Prisma migrations.
-- Run in Supabase SQL Editor on the intended CMS database. No rows are reset or deleted.
-- Existing Prisma history/checksums are verified; incompatible partial installations fail atomically.
BEGIN;
SET LOCAL search_path = public;
SELECT pg_advisory_xact_lock(hashtext('ecms:sql-editor-install'));
DO $ecms_preflight$ BEGIN
  IF to_regclass('_prisma_migrations') IS NULL AND
     (to_regclass('"Project"') IS NOT NULL OR to_regclass('"AdminUser"') IS NOT NULL) THEN
    RAISE EXCEPTION 'CMS tables exist without Prisma migration history. Inspect/baseline this database before installing; no data was changed.';
  END IF;
END $ecms_preflight$;
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);`,
];
for (const name of names) {
  const sql = await readFile(
    resolve(migrations, name, "migration.sql"),
    "utf8",
  );
  const checksum = createHash("sha256").update(sql).digest("hex");
  const tag = `$migration_${checksum.slice(0, 16)}$`;
  if (sql.includes(tag)) throw new Error("SQL quote collision");
  sections.push(`-- ${name}\nDO $ecms_apply$\nDECLARE previous RECORD;\nBEGIN
  SELECT * INTO previous FROM "_prisma_migrations"
  WHERE migration_name = '${name}' AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    IF previous.finished_at IS NULL OR previous.checksum <> '${checksum}' THEN
      RAISE EXCEPTION 'Incomplete or changed migration: ${name}. Inspect before proceeding.';
    END IF;
  ELSE
    EXECUTE ${tag}\n${sql}\n${tag};
    INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
    VALUES (gen_random_uuid()::text, '${checksum}', clock_timestamp(), '${name}', 1);
  END IF;
END $ecms_apply$;`);
}
sections.push(`ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "_prisma_migrations" FROM PUBLIC;
DO $ecms_privileges$ DECLARE role_name TEXT; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "_prisma_migrations" FROM %I', role_name);
    END IF;
  END LOOP;
END $ecms_privileges$;
COMMIT;`);
await writeFile(
  resolve(root, "deploy/supabase-install.sql"),
  sections.join("\n\n") + "\n",
);
console.log(`Generated SQL Editor installer from ${names.length} migrations.`);
