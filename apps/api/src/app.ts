import Fastify, {
  type FastifyInstance,
  type HTTPMethods,
  type FastifyRequest,
} from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { resolve } from "node:path";
import { prisma, repositoryRoot, type Database } from "@evolving/database";
import {
  AppError,
  configuredStorage,
  Platform,
  parseJson,
  type StorageAdapter,
} from "@evolving/core";
import {
  moduleTools,
  JsonObjectSchema,
  ModuleBundleSchema,
  ProjectInputSchema,
  SafePathSchema,
  SlugSchema,
  VersionSchema,
} from "@evolving/sdk";
import { createRemoteMcpServer } from "../../mcp/src/index.js";
import {
  configuredIdentityProvider,
  type IdentityProvider,
} from "./supabase-auth.js";
import { Security, roleScopes, type AuthContext } from "./security.js";
import { postgresRateLimitStore, rateLimitIdentity } from "./rate-limit.js";
import { Operations, type DataAdapter } from "./operations.js";

export async function createApp(
  options: {
    db?: Database;
    identityProvider?: IdentityProvider | null;
    bootstrapAdminEmail?: string;
    storage?: StorageAdapter;
    logger?: boolean;
    disconnect?: boolean;
    publicUrl?: string;
    adminOrigin?: string;
    dataAdapters?: Record<string, DataAdapter>;
  } = {},
) {
  const db = options.db ?? prisma;
  const storage =
    options.storage ??
    configuredStorage(
      resolve(repositoryRoot, process.env.STORAGE_ROOT ?? "storage"),
    );
  const platform = new Platform(db, storage),
    security = new Security(db, {
      ...options,
      identityProvider:
        options.identityProvider === null
          ? undefined
          : (options.identityProvider ?? configuredIdentityProvider()),
    }),
    operations = new Operations(platform, security, options.dataAdapters);
  const app = Fastify({
    logger: options.logger
      ? {
          redact: [
            "req.headers.authorization",
            "req.headers.cookie",
            "res.headers.set-cookie",
          ],
          serializers: {
            req: (req: FastifyRequest) => ({
              method: req.method,
              url: req.url.split("?")[0],
              id: req.id,
            }),
          },
        }
      : false,
    bodyLimit: 2 * 1024 * 1024,
    requestTimeout: 30000,
    trustProxy: false,
  });
  const origins = new Set([security.adminOrigin, security.publicUrl]);
  await app.register(cors, {
    origin: [...origins],
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "PUT", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-CSRF-Token",
      "MCP-Protocol-Version",
      "Mcp-Session-Id",
      "Accept",
      "Last-Event-ID",
    ],
    exposedHeaders: [
      "WWW-Authenticate",
      "Mcp-Session-Id",
      "MCP-Protocol-Version",
    ],
  });
  await app.register(rateLimit, {
    max: 600,
    timeWindow: "1 minute",
    skipOnError: false,
    store: postgresRateLimitStore(db),
    keyGenerator: rateLimitIdentity,
  });
  const allowedHosts = new Set([
    new URL(security.publicUrl).host,
    ...(process.env.NODE_ENV !== "production"
      ? [
          "localhost",
          "127.0.0.1",
          "localhost:80",
          "127.0.0.1:80",
          "localhost:4000",
          "127.0.0.1:4000",
        ]
      : []),
  ]);
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer");
    if (security.publicUrl.startsWith("https:"))
      reply.header("Strict-Transport-Security", "max-age=31536000");
    // Host validation prevents DNS rebinding; public URLs are operator configuration.
    if (!allowedHosts.has(req.headers.host ?? ""))
      throw new AppError(
        403,
        "HOST_DENIED",
        "Host is not configured for this service",
      );
    if (req.headers.origin && !origins.has(req.headers.origin))
      throw new AppError(403, "ORIGIN_DENIED", "Browser origin is not allowed");
    // OAuth authorization is intentionally a cross-site top-level GET redirect.
    // Only this entry point is exempt; consent and all cookie-authenticated
    // API mutations retain origin and CSRF checks.
    const oauthNavigation =
      req.method === "GET" &&
      req.url.split("?")[0] === "/oauth/authorize" &&
      req.headers["sec-fetch-mode"] === "navigate" &&
      req.headers["sec-fetch-dest"] === "document";
    if (!oauthNavigation && !req.headers.origin && req.headers["sec-fetch-site"] === "cross-site")
      throw new AppError(
        403,
        "ORIGIN_DENIED",
        "Cross-site browser access is blocked",
      );
  });
  app.addHook("preValidation", async (req) => {
    if (req.body !== undefined) parseJson(JSON.stringify(req.body), "request");
  });
  app.addHook("preHandler", async (req, reply) => {
    const path = req.url.split("?")[0];
    if (
      req.method === "OPTIONS" ||
      path === "/health" ||
      path.startsWith("/.well-known/") ||
      path.startsWith("/auth/") ||
      path.startsWith("/oauth/")
    )
      return;
    if (path === "/mcp") {
      try {
        req.auth = await security.bearer(req);
      } catch (error) {
        reply.header(
          "WWW-Authenticate",
          `Bearer resource_metadata="${security.publicUrl}/.well-known/oauth-protected-resource/mcp", error="invalid_token"`,
        );
        throw error;
      }
    } else {
      req.auth = await security.session(req);
      if (!["GET", "HEAD"].includes(req.method)) security.csrf(req, req.auth);
    }
  });
  app.setErrorHandler((error, req, reply) => {
    if (
      [
        "/oauth/token",
        "/oauth/authorize",
        "/oauth/register",
        "/oauth/revoke",
      ].includes(req.url.split("?")[0])
    ) {
      const status =
        error instanceof AppError
          ? error.status
          : error instanceof z.ZodError
            ? 400
            : ((error as { statusCode?: number }).statusCode ?? 500);
      const standard =
        status === 429
          ? "temporarily_unavailable"
          : status >= 500
            ? "server_error"
            : error instanceof AppError &&
                /^[a-z]+(?:_[a-z]+)+$/.test(error.code)
              ? error.code
              : "invalid_request";
      if (status >= 500) req.log.error({ err: error }, "OAuth request failed");
      return reply.code(status).send({
        error: standard,
        error_description:
          status >= 500
            ? "Authorization service unavailable"
            : error instanceof AppError
              ? error.message
              : "OAuth request parameters are invalid or rate limited",
      });
    }
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        error: {
          code: "INVALID_INPUT",
          message: "Request validation failed",
          details: error.issues,
        },
        requestId: req.id,
      });
    const err = error as Error & {
      code?: string;
      statusCode?: number;
      details?: unknown;
    };
    const status =
      error instanceof AppError
        ? error.status
        : err.code === "P2002"
          ? 409
          : err.code === "P2003"
            ? 409
            : (err.statusCode ?? 500);
    if (status >= 500) req.log.error({ err }, "Request failed");
    return reply.code(status).send({
      error: {
        code:
          error instanceof AppError
            ? error.code
            : status === 500
              ? "INTERNAL_ERROR"
              : (err.code ?? "REQUEST_ERROR"),
        message:
          status >= 500
            ? "Internal server error; inspect the server log"
            : err.message,
        ...(error instanceof AppError && err.details
          ? { details: err.details }
          : {}),
      },
      requestId: req.id,
    });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({
      error: { code: "NOT_FOUND", message: "Admin API route not found" },
    }),
  );
  await security.routes(app);
  const empty = z.strictObject({}),
    pid = z.strictObject({ projectId: z.uuid() }),
    iid = pid.extend({ id: z.uuid() }),
    slug = z.strictObject({ slug: SlugSchema }),
    ver = slug.extend({ version: VersionSchema });
  const paths: Record<string, unknown> = {};
  function route<P extends z.ZodType, B extends z.ZodType, Q extends z.ZodType>(
    method: HTTPMethods,
    url: string,
    schemas: { params: P; body: B; query: Q },
    scope: string | null,
    handler: (input: {
      params: z.output<P>;
      body: z.output<B>;
      query: z.output<Q>;
      auth: AuthContext;
    }) => Promise<unknown>,
    publisher = false,
    status = 200,
  ) {
    const path = url.replace(/:([A-Za-z]+)/g, "{$1}");
    const paramsJson = z.toJSONSchema(schemas.params, {
      io: "input",
      unrepresentable: "any",
    }) as { properties?: Record<string, unknown> };
    const queryJson = z.toJSONSchema(schemas.query, {
      io: "input",
      unrepresentable: "any",
    }) as { properties?: Record<string, unknown>; required?: string[] };
    paths[path] = {
      ...((paths[path] as object) ?? {}),
      [method.toLowerCase()]: {
        summary: `${method} ${url}`,
        security: [{ adminSession: [] }],
        "x-required-scope": scope,
        parameters: [
          ...Object.entries(paramsJson.properties ?? {}).map(
            ([name, schema]) => ({ name, in: "path", required: true, schema }),
          ),
          ...Object.entries(queryJson.properties ?? {}).map(
            ([name, schema]) => ({
              name,
              in: "query",
              required: queryJson.required?.includes(name) ?? false,
              schema,
            }),
          ),
        ],
        ...(["POST", "PUT", "PATCH", "DELETE"].includes(method)
          ? {
              requestBody: {
                content: {
                  "application/json": {
                    schema: z.toJSONSchema(schemas.body, {
                      io: "input",
                      unrepresentable: "any",
                    }),
                  },
                },
              },
            }
          : {}),
        responses: {
          [status]: { description: "Success" },
          "400": { description: "Invalid input" },
          "401": { description: "Authentication required" },
          "403": { description: "Permission denied" },
          "409": { description: "State conflict" },
          "422": { description: "Validation failed" },
          "429": { description: "Rate limited" },
        },
      },
    };

    app.route({
      method,
      url,
      handler: async (req, reply) => {
        const params = schemas.params.parse(req.params ?? {}),
          body = schemas.body.parse(req.body ?? {}),
          query = schemas.query.parse(req.query ?? {}),
          auth = req.auth!;
        if (publisher && !auth.publisher)
          throw new AppError(
            403,
            "PUBLISHER_REQUIRED",
            "Shared registry writes require a registry publisher",
          );
        const projectId = (params as { projectId?: string }).projectId;
        if (projectId) {
          const member = await security.membership(
            auth.userId,
            projectId,
            scope ?? undefined,
            scope === "manage",
          );
          auth.projectId = projectId;
          auth.scopes = roleScopes(member.role);
        }
        const result = await handler({ params, body, query, auth });
        if (!["GET", "HEAD"].includes(method))
          await security.audit(
            auth,
            "admin.request",
            req.routeOptions.url ?? url,
            { method, outcome: "success" },
          );
        return reply.code(status).send(result);
      },
    });
  }
  const schemas = <P extends z.ZodType>(params: P) => ({
    params,
    body: empty,
    query: empty,
  });
  app.get("/health", async () => {
    await db.$queryRaw`SELECT 1`;
    return {
      status: "ok",
      service: "evolving-cms-api",
      database: "connected",
      coreVersion: "1.0.0",
    };
  });
  route("GET", "/projects", schemas(empty), null, async ({ auth }) => {
    const members = await db.projectMembership.findMany({
      where: { userId: auth.userId },
    });
    return db.project.findMany({
      where: { id: { in: members.map((m) => m.projectId) } },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { installations: true, pages: true } } },
    });
  });
  route(
    "POST",
    "/projects",
    { ...schemas(empty), body: ProjectInputSchema },
    null,
    async ({ body, auth }) =>
      db.$transaction(async (tx) => {
        const project = await tx.project.create({ data: body });
        await tx.projectMembership.create({
          data: { userId: auth.userId, projectId: project.id, role: "OWNER" },
        });
        return project;
      }),
    false,
    201,
  );
  route(
    "GET",
    "/projects/:projectId",
    schemas(pid),
    "project:read",
    ({ params }) => platform.project(params.projectId),
  );
  route(
    "GET",
    "/projects/:projectId/members",
    schemas(pid),
    "manage",
    async ({ params, auth }) => {
      const membership = await security.membership(
        auth.userId,
        params.projectId,
      );
      const members = await db.projectMembership.findMany({
        where: { projectId: params.projectId },
        select: {
          id: true,
          role: true,
          user: { select: { id: true, email: true, disabled: true } },
        },
        orderBy: { id: "asc" },
      });
      return { role: membership.role, members };
    },
  );
  route(
    "POST",
    "/projects/:projectId/members",
    {
      ...schemas(pid),
      body: z.strictObject({
        email: z.email().max(254),
        role: z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER"]),
      }),
    },
    "manage",
    async ({ params, body, auth }) => {
      return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`members:${params.projectId}`}))::text`;
        const actor = await tx.projectMembership.findUniqueOrThrow({
          where: {
            userId_projectId: {
              userId: auth.userId,
              projectId: params.projectId,
            },
          },
        });
        if (!["OWNER", "ADMIN"].includes(actor.role))
          throw new AppError(
            403,
            "PROJECT_ACCESS_DENIED",
            "Project manager access is required",
          );
        const user = await tx.adminUser.findUnique({
          where: { email: body.email.toLowerCase() },
        });
        if (!user || user.disabled)
          throw new AppError(
            422,
            "MEMBER_UNAVAILABLE",
            "Ask this user to sign in once before assigning project access",
          );
        const existing = await tx.projectMembership.findUnique({
          where: {
            userId_projectId: { userId: user.id, projectId: params.projectId },
          },
        });
        if (
          actor.role !== "OWNER" &&
          (["OWNER", "ADMIN"].includes(body.role) ||
            (existing && ["OWNER", "ADMIN"].includes(existing.role)))
        )
          throw new AppError(
            403,
            "OWNER_REQUIRED",
            "Only a project owner may manage owner or admin access",
          );
        if (
          existing?.role === "OWNER" &&
          body.role !== "OWNER" &&
          (await tx.projectMembership.count({
            where: { projectId: params.projectId, role: "OWNER" },
          })) <= 1
        )
          throw new AppError(
            409,
            "LAST_OWNER",
            "A project must retain at least one owner",
          );
        const member = await tx.projectMembership.upsert({
          where: {
            userId_projectId: { userId: user.id, projectId: params.projectId },
          },
          create: {
            userId: user.id,
            projectId: params.projectId,
            role: body.role,
          },
          update: { role: body.role },
        });
        await tx.auditLog.create({
          data: {
            projectId: params.projectId,
            action: "membership.assigned",
            entityId: user.id,
            details: { userId: auth.userId, role: body.role },
          },
        });
        return { id: member.id, role: member.role, email: user.email };
      });
    },
  );
  route(
    "DELETE",
    "/projects/:projectId/members/:id",
    schemas(iid),
    "manage",
    async ({ params, auth }) => {
      return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`members:${params.projectId}`}))::text`;
        const actor = await tx.projectMembership.findUniqueOrThrow({
          where: {
            userId_projectId: {
              userId: auth.userId,
              projectId: params.projectId,
            },
          },
        });
        const member = await tx.projectMembership.findFirst({
          where: { id: params.id, projectId: params.projectId },
        });
        if (!member)
          throw new AppError(404, "NOT_FOUND", "Membership not found");
        if (
          !["OWNER", "ADMIN"].includes(actor.role) ||
          (actor.role !== "OWNER" && ["OWNER", "ADMIN"].includes(member.role))
        )
          throw new AppError(
            403,
            "OWNER_REQUIRED",
            "This membership cannot be changed by your role",
          );
        if (
          member.role === "OWNER" &&
          (await tx.projectMembership.count({
            where: { projectId: params.projectId, role: "OWNER" },
          })) <= 1
        )
          throw new AppError(
            409,
            "LAST_OWNER",
            "A project must retain at least one owner",
          );
        await tx.projectMembership.delete({ where: { id: member.id } });
        await tx.oAuthGrant.updateMany({
          where: {
            userId: member.userId,
            projectId: params.projectId,
            revokedAt: null,
          },
          data: { revokedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            projectId: params.projectId,
            action: "membership.removed",
            entityId: member.userId,
            details: { userId: auth.userId },
          },
        });
        return { removed: true };
      });
    },
  );
  route(
    "PATCH",
    "/projects/:projectId",
    { ...schemas(pid), body: ProjectInputSchema },
    "manage",
    ({ params, body }) => platform.saveProject(body, params.projectId),
  );
  route("GET", "/overview", schemas(empty), null, async ({ auth }) => {
    const members = await db.projectMembership.findMany({
        where: { userId: auth.userId },
      }),
      projectIds = members.map((m) => m.projectId);
    return {
      projects: projectIds.length,
      modules: await db.module.count({ where: { status: "PUBLISHED" } }),
      installations: await db.moduleInstallation.count({
        where: { projectId: { in: projectIds } },
      }),
      activity: await db.auditLog.findMany({
        where: {
          projectId: {
            in: members
              .filter((m) => roleScopes(m.role).includes("audit:read"))
              .map((m) => m.projectId),
          },
        },
        take: 12,
        orderBy: { createdAt: "desc" },
      }),
      versions: await db.moduleVersion.findMany({
        where: { status: "PUBLISHED" },
        include: { module: true },
        take: 5,
        orderBy: { createdAt: "desc" },
      }),
    };
  });
  route(
    "GET",
    "/registry",
    {
      ...schemas(empty),
      query: z.strictObject({
        q: z.string().max(300).default(""),
        type: z.enum(["ADMIN", "FEATURE", "INTEGRATION"]).optional(),
        core: VersionSchema.optional(),
        limit: z.coerce.number().int().min(1).max(100).default(30),
        offset: z.coerce.number().int().min(0).max(10000).default(0),
      }),
    },
    null,
    async ({ query, auth }) => {
      const results = await platform.search(query);
      return auth.publisher
        ? results
        : results.filter((m) => m.status === "PUBLISHED");
    },
  );
  route(
    "POST",
    "/registry/register",
    { ...schemas(empty), body: ModuleBundleSchema },
    null,
    ({ body }) => platform.register(body),
    true,
    201,
  );
  route(
    "POST",
    "/validation",
    { ...schemas(empty), body: ModuleBundleSchema },
    null,
    ({ body }) => operations.validate(body),
  );
  const visibleModule = async (moduleSlug: string, auth: AuthContext) => {
    const module = await platform.module(moduleSlug);
    if (auth.publisher) return module;
    const versions = module.versions.filter((v) => v.status === "PUBLISHED");
    if (!versions.length)
      throw new AppError(404, "NOT_FOUND", "Published module not found");
    return { ...module, versions };
  };
  route("GET", "/registry/:slug", schemas(slug), null, ({ params, auth }) =>
    visibleModule(params.slug, auth),
  );
  route(
    "GET",
    "/registry/:slug/versions",
    schemas(slug),
    null,
    async ({ params, auth }) =>
      (await visibleModule(params.slug, auth)).versions,
  );
  const visibleVersion = async (s: string, v: string, auth: AuthContext) => {
    const module = await visibleModule(s, auth);
    const version = module.versions.find((x) => x.version === v);
    if (!version)
      throw new AppError(404, "NOT_FOUND", "Module version not found");
    return version;
  };
  route(
    "GET",
    "/registry/:slug/versions/:version",
    schemas(ver),
    null,
    ({ params, auth }) => visibleVersion(params.slug, params.version, auth),
  );
  route(
    "GET",
    "/registry/:slug/versions/:version/download",
    schemas(ver),
    null,
    async ({ params, auth }) => {
      await visibleVersion(params.slug, params.version, auth);
      return platform.download(params.slug, params.version);
    },
  );
  for (const action of ["validate", "tests"])
    route(
      "POST",
      `/registry/:slug/versions/:version/${action}`,
      schemas(ver),
      null,
      ({ params }) => platform.validateVersion(params.slug, params.version),
      true,
    );
  route(
    "POST",
    "/registry/:slug/versions/:version/publish",
    {
      ...schemas(ver),
      body: z.strictObject({
        approved: z.literal(true),
        checksum: z.string().regex(/^[a-f0-9]{64}$/),
        developerReviewed: z.literal(false).default(false),
      }),
    },
    null,
    ({ params, body }) => platform.publish(params.slug, params.version, body),
    true,
  );
  route(
    "POST",
    "/registry/:slug/versions/:version/deprecate",
    {
      ...schemas(ver),
      body: z.strictObject({ reason: z.string().min(1).max(1000) }),
    },
    null,
    ({ params, body }) =>
      platform.deprecate(params.slug, params.version, body.reason),
    true,
  );
  route(
    "GET",
    "/projects/:projectId/installations",
    schemas(pid),
    "modules:read",
    ({ params }) => platform.installations(params.projectId),
  );
  route(
    "POST",
    "/projects/:projectId/installations",
    {
      ...schemas(pid),
      body: z.strictObject({
        slug: SlugSchema,
        version: VersionSchema,
        configuration: JsonObjectSchema.default({}),
      }),
    },
    "modules:write",
    ({ params, body }) => platform.install(params.projectId, body),
    false,
    201,
  );
  route(
    "GET",
    "/projects/:projectId/installations/:id",
    schemas(iid),
    "modules:read",
    ({ params }) => platform.installation(params.projectId, params.id),
  );
  route(
    "GET",
    "/projects/:projectId/installations/:id/versions",
    schemas(iid),
    "modules:read",
    async ({ params }) => {
      const current = await platform.installation(params.projectId, params.id);
      const slug = current.moduleVersion.module.slug;
      const module = await platform.module(slug, db, params.projectId);
      return module.versions.filter(v => v.status === "PUBLISHED" || (slug.startsWith("private-project-") && v.status === "DRAFT"));
    },
  );
  route(
    "PATCH",
    "/projects/:projectId/installations/:id",
    {
      ...schemas(iid),
      body: z.strictObject({
        enabled: z.boolean().optional(),
        configuration: JsonObjectSchema.optional(),
      }),
    },
    "modules:write",
    ({ params, body }) =>
      platform.changeInstallation(params.projectId, params.id, body),
  );
  route(
    "DELETE",
    "/projects/:projectId/installations/:id",
    schemas(iid),
    "modules:write",
    ({ params }) => platform.uninstall(params.projectId, params.id),
  );
  route(
    "POST",
    "/projects/:projectId/installations/:id/update",
    { ...schemas(iid), body: z.strictObject({ version: VersionSchema }) },
    "modules:write",
    ({ params, body }) =>
      platform.update(params.projectId, params.id, body.version),
  );
  route(
    "POST",
    "/projects/:projectId/installations/:id/rollback",
    schemas(iid),
    "modules:write",
    ({ params }) =>
      platform.update(params.projectId, params.id, undefined, true),
  );
  route(
    "GET",
    "/projects/:projectId/installations/:id/files",
    schemas(iid),
    "modules:read",
    ({ params }) => platform.files(params.projectId, params.id),
  );
  route(
    "PUT",
    "/projects/:projectId/installations/:id/overrides",
    {
      ...schemas(iid),
      body: z.strictObject({
        filePath: SafePathSchema,
        content: z.string().max(131072),
      }),
    },
    "modules:write",
    ({ params, body }) =>
      platform.override(
        params.projectId,
        params.id,
        body.filePath,
        body.content,
      ),
  );
  route(
    "DELETE",
    "/projects/:projectId/installations/:id/overrides",
    { ...schemas(iid), body: z.strictObject({ filePath: SafePathSchema }) },
    "modules:write",
    ({ params, body }) =>
      platform.override(params.projectId, params.id, body.filePath),
  );
  route(
    "GET",
    "/projects/:projectId/admin-navigation",
    schemas(pid),
    "project:read",
    ({ params }) => platform.navigation(params.projectId),
  );
  route(
    "GET",
    "/projects/:projectId/installations/:id/view",
    {
      ...schemas(iid),
      query: z.strictObject({ path: SafePathSchema.optional() }),
    },
    "modules:read",
    ({ params, query }) =>
      platform.view(params.projectId, params.id, query.path),
  );
  const collection = pid.extend({ slug: SlugSchema, collection: SlugSchema }),
    record = collection.extend({ id: z.uuid() });
  route(
    "GET",
    "/projects/:projectId/data/:slug/:collection",
    {
      ...schemas(collection),
      query: z.strictObject({
        page: z.coerce.number().int().min(1).max(10000).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(30),
        q: z.string().max(300).default(""),
        filters: z.string().max(3000).default("{}"),
      }),
    },
    "data:read",
    ({ params, query }) =>
      platform.records(params.projectId, params.slug, params.collection, {
        ...query,
        filters: z
          .record(z.string().max(60), z.string().max(300))
          .parse(parseJson(query.filters, "filters")),
      }),
  );
  route(
    "POST",
    "/projects/:projectId/data/:slug/:collection",
    {
      ...schemas(collection),
      body: z.strictObject({ data: JsonObjectSchema }),
    },
    "data:write",
    ({ params, body }) =>
      platform.saveRecord(
        params.projectId,
        params.slug,
        params.collection,
        body.data,
      ),
    false,
    201,
  );
  route(
    "PATCH",
    "/projects/:projectId/data/:slug/:collection/:id",
    { ...schemas(record), body: z.strictObject({ data: JsonObjectSchema }) },
    "data:write",
    ({ params, body }) =>
      platform.saveRecord(
        params.projectId,
        params.slug,
        params.collection,
        body.data,
        params.id,
      ),
  );
  route(
    "DELETE",
    "/projects/:projectId/data/:slug/:collection/:id",
    schemas(record),
    "data:write",
    ({ params }) =>
      platform.deleteRecord(
        params.projectId,
        params.slug,
        params.collection,
        params.id,
      ),
  );
  route(
    "GET",
    "/projects/:projectId/data-sources/:source",
    {
      ...schemas(pid.extend({ source: SlugSchema })),
      query: z.strictObject({
        limit: z.coerce.number().int().min(1).max(100).default(100),
      }),
    },
    "data:read",
    async ({ params, query, auth }) => {
      const source = await operations.source(auth, params.source);
      const result = (await operations.dispatch(
        "get_data_source_data",
        { source: params.source, limit: query.limit },
        auth,
      )) as { items: Record<string, unknown>[] };
      return {
        items: result.items.map((data, i) => ({
          id: `source-${i}`,
          data,
          createdAt: null,
        })),
        total: result.items.length,
        limit: query.limit,
        page: 1,
        schema: source.schema,
        truncated: result.items.length === query.limit,
      };
    },
  );
  route(
    "GET",
    "/projects/:projectId/connections",
    schemas(pid),
    "manage",
    async ({ params }) => {
      const grants = await db.oAuthGrant.findMany({
        where: { projectId: params.projectId },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      const clients = await db.oAuthClient.findMany({
        where: { id: { in: grants.map((g) => g.clientId) } },
      });
      return grants.map((g) => ({
        ...g,
        clientName: clients.find((c) => c.id === g.clientId)?.name,
      }));
    },
  );
  route(
    "PATCH",
    "/projects/:projectId/connections/:id",
    {
      ...schemas(iid),
      body: z.strictObject({
        scopes: z.array(z.string()).optional(),
        revoke: z.boolean().optional(),
      }),
    },
    "manage",
    async ({ params, body, auth }) => {
      const grant = await db.oAuthGrant.findFirst({
        where: { id: params.id, projectId: params.projectId },
      });
      if (!grant)
        throw new AppError(
          404,
          "NOT_FOUND",
          "Connection not found in this project",
        );
      if (body.scopes?.some((s) => !grant.scopes.includes(s)))
        throw new AppError(
          403,
          "SCOPE_ESCALATION",
          "Existing grants can only be narrowed; reconnect to request more permissions",
        );
      await db.oAuthGrant.update({
        where: { id: grant.id },
        data: {
          ...(body.scopes ? { scopes: body.scopes } : {}),
          ...(body.revoke ? { revokedAt: new Date() } : {}),
        },
      });
      await security.audit(
        auth,
        body.revoke ? "oauth.revoked" : "oauth.scopes_reduced",
        grant.id,
      );
      return { updated: true };
    },
  );
  route(
    "GET",
    "/projects/:projectId/approvals",
    schemas(pid),
    "manage",
    ({ params }) =>
      db.operationApproval.findMany({
        where: { projectId: params.projectId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
  );
  route(
    "POST",
    "/projects/:projectId/approvals/:id/decision",
    { ...schemas(iid), body: z.strictObject({ allow: z.boolean() }) },
    "manage",
    ({ params, body, auth }) => operations.approve(auth, params.id, body.allow),
  );
  route(
    "GET",
    "/projects/:projectId/drafts/:id",
    schemas(iid),
    "modules:read",
    ({ params, auth }) => operations.draft(auth, params.id),
  );
  route(
    "GET",
    "/audit-logs",
    {
      ...schemas(empty),
      query: z.strictObject({
        projectId: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      }),
    },
    null,
    async ({ auth, query }) => {
      const members = await db.projectMembership.findMany({
        where: { userId: auth.userId },
      });
      if (query.projectId)
        await security.membership(auth.userId, query.projectId, "audit:read");
      return db.auditLog.findMany({
        where: {
          projectId: {
            in: query.projectId
              ? [query.projectId]
              : members
                  .filter((m) => roleScopes(m.role).includes("audit:read"))
                  .map((m) => m.projectId),
          },
        },
        take: query.limit,
        orderBy: { createdAt: "desc" },
      });
    },
  );
  route("GET", "/system", schemas(empty), null, async () => ({
    coreVersion: "1.0.0",
    manifestVersion: 1,
    boundary: "admin-only",
    search: "PostgreSQL full-text (lexical)",
    storage:
      process.env.STORAGE_PROVIDER === "supabase"
        ? "private Supabase immutable bundles"
        : "immutable local bundles",
    transport: "Streamable HTTP",
    mcpUrl: security.resource,
    authentication: `${security.identityProvider ? "Supabase Auth" : "Local admin"} + HttpOnly CMS session; MCP OAuth + PKCE S256`,
    api: security.publicUrl,
    codeExecution: "Declarative JSON only; generated code and SQL blocked",
    database: "PostgreSQL / Prisma 7.10.1",
  }));
  route("GET", "/development-guide", schemas(empty), null, async () => ({
    workflow: [
      "get_project_context",
      "list_installed_modules",
      "search_modules",
      "reuse/configure",
      "generate_module_draft only if necessary",
      "validate_module",
      "preview_module",
      "human registry review",
      "prepare_module_installation",
      "human approval in admin",
      "install_module",
    ],
    documents: ["MODULE_DEVELOPMENT.md", "SECURITY.md", "MCP_SETUP.md"],
    boundary: "admin-only",
    execution:
      "JSON declarations; no generated JavaScript, SQL, shell or model APIs",
    limits: { files: 100, fileBytes: 131072, bundleBytes: 2097152 },
  }));
  route("GET", "/mcp-tools", schemas(empty), null, async () =>
    moduleTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      requiredScope: tool.scope,
      annotations: tool.annotations,
      inputSchema: z.toJSONSchema(tool.schema, {
        io: "input",
        unrepresentable: "any",
      }),
      outputSchema: z.toJSONSchema(tool.outputSchema),
    })),
  );
  app.route({
    method: ["POST", "GET", "DELETE"],
    url: "/mcp",
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    handler: async (req, reply) => {
      if (req.method !== "POST")
        return reply
          .code(405)
          .header("Allow", "POST")
          .send({
            error: {
              code: "METHOD_NOT_ALLOWED",
              message:
                "Stateless Streamable HTTP accepts POST; no standalone SSE stream or session deletion",
            },
          });
      const auth = req.auth!;
      // Scope errors are challenged at the HTTP layer as well as enforced per tool.
      const call = req.body as { method?: string; params?: { name?: string } };
      const requested =
        call?.method === "tools/call"
          ? moduleTools.find((t) => t.name === call.params?.name)
          : undefined;
      if (requested && !auth.scopes.includes(requested.scope)) {
        await security.audit(auth, "mcp.denied", requested.name, {
          code: "INSUFFICIENT_SCOPE",
        });
        return reply
          .code(403)
          .header(
            "WWW-Authenticate",
            `Bearer error="insufficient_scope", scope="${requested.scope}", resource_metadata="${security.publicUrl}/.well-known/oauth-protected-resource/mcp"`,
          )
          .send({
            error: {
              code: "INSUFFICIENT_SCOPE",
              message: "Connection does not have the required scope",
            },
          });
      }
      const { server, transport } = createRemoteMcpServer(
        async (name, input, scope) => {
          // Re-read revocation and membership at execution time, not just discovery.
          const current = await security.bearer(req);
          if (!current.scopes.includes(scope))
            throw new AppError(
              403,
              "INSUFFICIENT_SCOPE",
              "Connection does not have the required scope",
            );
          try {
            const result = await operations.dispatch(name, input, current);
            await security.audit(current, "mcp.succeeded", name);
            return result;
          } catch (error) {
            await security.audit(current, "mcp.failed", name, {
              code: (error as AppError).code ?? "INTERNAL_ERROR",
            });
            throw error;
          }
        },
      );
      await server.connect(transport);
      for (const [name, value] of Object.entries(reply.getHeaders()))
        if (value !== undefined) reply.raw.setHeader(name, value);
      reply.hijack();
      try {
        await transport.handleRequest(req.raw, reply.raw, req.body);
      } finally {
        await server.close();
      }
    },
  });
  route("GET", "/openapi.json", schemas(empty), null, async () => ({
    openapi: "3.1.0",
    info: { title: "Evolving CMS admin API", version: "2.0.0" },
    servers: [
      { url: `${security.publicUrl}${process.env.VERCEL ? "/api/cms" : ""}` },
    ],
    components: {
      securitySchemes: {
        adminSession: {
          type: "apiKey",
          in: "cookie",
          name: security.cookieName,
        },
      },
    },
    paths,
  }));
  if (options.disconnect !== false)
    app.addHook("onClose", async () => {
      await db.$disconnect();
    });
  return app;
}
export type Api = FastifyInstance;
