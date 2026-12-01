import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";
import { createDatabase, repositoryRoot } from "@evolving/database";
import { LocalStorage, Platform } from "@evolving/core";
import { createApp } from "../apps/api/src/app.js";
import { readModuleDirectory } from "../scripts/module-files.js";
export const example = (slug: string) =>
  readModuleDirectory(join(repositoryRoot, "modules/examples", slug));
export async function testEnvironment(
  options: {
    identityProvider?:
      import("../apps/api/src/supabase-auth.js").IdentityProvider | null;
    bootstrapAdminEmail?: string;
    publicUrl?: string;
    adminOrigin?: string;
    dataAdapters?: Record<
      string,
      import("../apps/api/src/operations.js").DataAdapter
    >;
  } = {},
) {
  if (!process.env.DATABASE_URL)
    throw new Error("DATABASE_URL is required for PostgreSQL E2E tests");
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const schema = `ecms_test_${randomUUID().replaceAll("-", "")}`;
  if (!/^ecms_test_[a-f0-9]{32}$/.test(schema))
    throw new Error("Invalid isolated test schema");
  const storageRoot = await mkdtemp(join(tmpdir(), "evolving-test-"));
  const url = new URL(connectionString);
  url.searchParams.set("schema", schema);
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const db = createDatabase(url.toString());
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  const cleanup = async () => {
    await app?.close();
    await db.$disconnect();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
    await rm(storageRoot, { recursive: true, force: true });
  };
  try {
    await promisify(execFile)(
      "pnpm",
      ["--filter", "@evolving/database", "exec", "prisma", "migrate", "deploy"],
      {
        cwd: repositoryRoot,
        env: {
          ...process.env,
          DATABASE_URL: url.toString(),
          DIRECT_URL: url.toString(),
        },
        timeout: 45000,
      },
    );
    const storage = new LocalStorage(storageRoot),
      platform = new Platform(db, storage);
    app = await createApp({
      db,
      storage,
      identityProvider: null,
      disconnect: false,
      publicUrl: "http://127.0.0.1:4002",
      adminOrigin: "http://127.0.0.1:3000",
      ...options,
    });
    await app.ready();
    return {
      db,
      app,
      storage,
      storageRoot,
      platform,
      cleanup,
      databaseUrl: url.toString(),
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
