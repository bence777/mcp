import { config } from "dotenv";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "../generated/prisma/client.js";
import { Pool } from "pg";
import { attachDatabasePool } from "@vercel/functions";
import { PrismaPg } from "@prisma/adapter-pg";

// Avoid bundler asset URLs: environment files must never be embedded in a function.
export const repositoryRoot = process.env.VERCEL
  ? process.cwd()
  : resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
if (!process.env.VERCEL) {
  config({ path: resolve(repositoryRoot, ".env"), quiet: true });
  config({
    path: resolve(repositoryRoot, "packages/database/.env"),
    quiet: true,
  });
}

export function createDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString)
    throw new Error("DATABASE_URL is missing; see .env.example");
  const url = new URL(connectionString);
  const schema = url.searchParams.get("schema") ?? "public";
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(schema))
    throw new Error("Invalid PostgreSQL schema name");
  if (process.env.VERCEL && schema !== "public")
    throw new Error("Vercel transaction pooling requires the public schema");
  const max = Number(process.env.DATABASE_POOL_MAX ?? 3);
  if (!Number.isInteger(max) || max < 1 || max > 20)
    throw new Error("DATABASE_POOL_MAX must be between 1 and 20");
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
    // Supavisor transaction mode must not depend on session settings.
    ...(schema === "public" ? {} : { options: `-c search_path=${schema}` }),
  });
  // Fluid Compute can suspend before Node timers fire: release idle clients first.
  if (process.env.VERCEL) attachDatabasePool(pool);
  const adapter = new PrismaPg(pool, { schema, disposeExternalPool: true });
  return new PrismaClient({ adapter });
}
const databaseGlobal = globalThis as typeof globalThis & {
  ecmsDatabase?: ReturnType<typeof createDatabase>;
};
export const prisma = (databaseGlobal.ecmsDatabase ??= createDatabase());
export type Database = ReturnType<typeof createDatabase>;
export { Prisma } from "../generated/prisma/client.js";
