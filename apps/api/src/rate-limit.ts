import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";
import type { Database } from "@evolving/database";

// Only the Vercel ingress may supply this header; never trust arbitrary X-Forwarded-For.
export function rateLimitIdentity(req: FastifyRequest) {
  if (!process.env.VERCEL) return req.ip;
  const value = req.headers["x-vercel-forwarded-for"];
  if (typeof value !== "string" || !isIP(value.trim()))
    throw Object.assign(new Error("Trusted ingress IP is missing"), {
      statusCode: 503,
    });
  return value.trim();
}

export function postgresRateLimitStore(db: Database) {
  return class PostgresRateLimitStore {
    constructor(
      private readonly options: { timeWindow?: number } = {},
      private readonly namespace = "global",
    ) {}
    child(input: unknown) {
      // The plugin passes merged limiter settings, despite its RouteOptions type.
      const options = input as {
        timeWindow?: number;
        routeInfo?: { method?: string | string[]; url?: string };
      };
      return new PostgresRateLimitStore(
        options,
        JSON.stringify([options.routeInfo?.method, options.routeInfo?.url]),
      );
    }
    incr(
      key: string,
      callback: (
        error: Error | null,
        result?: { current: number; ttl: number },
      ) => void,
    ) {
      const id = createHash("sha256")
        .update(`${this.namespace}:${key}`)
        .digest("hex");
      const window = this.options.timeWindow ?? 60000;
      // A single atomic upsert uses database time. Expiry is reset only after the window ends.
      void db.$queryRaw<{ current: number; ttl: number }[]>`
        INSERT INTO "RateLimitBucket" ("id", "count", "expiresAt")
        VALUES (${id}, 1, clock_timestamp() + ${window} * interval '1 millisecond')
        ON CONFLICT ("id") DO UPDATE SET
          "count" = CASE WHEN "RateLimitBucket"."expiresAt" <= clock_timestamp() THEN 1 ELSE LEAST("RateLimitBucket"."count", 1000000000) + 1 END,
          "expiresAt" = CASE WHEN "RateLimitBucket"."expiresAt" <= clock_timestamp() THEN clock_timestamp() + ${window} * interval '1 millisecond' ELSE "RateLimitBucket"."expiresAt" END
        RETURNING "count" AS current, GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("expiresAt" - clock_timestamp())) * 1000))::int AS ttl
      `.then(
        (rows) => callback(null, rows[0]),
        (error) => callback(error),
      );
    }
  };
}
