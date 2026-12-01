import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { Database } from "@evolving/database";
import { AppError } from "@evolving/core";
import type { IdentityProvider, VerifiedIdentity } from "./supabase-auth.js";
import { MCP_SCOPES, type McpScope } from "@evolving/sdk";
const scrypt = promisify(scryptCallback);
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const future = (seconds: number) => new Date(Date.now() + seconds * 1000);
export async function hashPassword(password: string) {
  const salt = secret();
  const hash = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${hash.toString("hex")}`;
}
async function verifyPassword(password: string, encoded: string) {
  const [, salt, hash] = encoded.split(":");
  const actual = (await scrypt(password, salt ?? "invalid-user", 64)) as Buffer;
  const expected = Buffer.from(hash ?? "00".repeat(64), "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}
export function roleScopes(role: string): McpScope[] {
  if (role === "OWNER" || role === "ADMIN") return [...MCP_SCOPES];
  if (role === "EDITOR")
    return [
      "project:read",
      "modules:read",
      "data:read",
      "data:write",
      "audit:read",
    ];
  if (role === "VIEWER") return ["project:read", "modules:read", "data:read"];
  return [];
}
export interface AuthContext {
  userId: string;
  publisher: boolean;
  projectId?: string;
  grantId?: string;
  scopes: string[];
  csrf?: string;
  sessionId?: string;
}
declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}
export function serviceOrigin(value: string) {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" &&
      !(
        local &&
        url.protocol === "http:" &&
        process.env.NODE_ENV !== "production"
      )) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Service URLs must be HTTPS origins (loopback HTTP is allowed only outside production)",
    );
  return url.origin;
}
export class Security {
  readonly identityProvider?: IdentityProvider;
  private readonly bootstrapAdminEmail?: string;
  readonly publicUrl: string;
  readonly adminOrigin: string;
  readonly resource: string;
  readonly cookieName: string;
  constructor(
    readonly db: Database,
    config: {
      publicUrl?: string;
      adminOrigin?: string;
      identityProvider?: IdentityProvider;
      bootstrapAdminEmail?: string;
    } = {},
  ) {
    this.identityProvider = config.identityProvider;
    const bootstrap =
      config.bootstrapAdminEmail ?? process.env.CMS_BOOTSTRAP_ADMIN_EMAIL;
    this.bootstrapAdminEmail = bootstrap
      ? z.email().parse(bootstrap.trim().toLowerCase())
      : undefined;
    this.publicUrl = serviceOrigin(
      config.publicUrl ?? process.env.PUBLIC_API_URL ?? "http://127.0.0.1:4000",
    );
    this.adminOrigin = serviceOrigin(
      config.adminOrigin ?? process.env.ADMIN_ORIGIN ?? "http://127.0.0.1:3000",
    );
    this.resource = `${this.publicUrl}/mcp`;
    this.cookieName = this.publicUrl.startsWith("https:")
      ? "__Host-ecms_session"
      : "ecms_session";
  }
  private async createSession(
    user: { id: string; email: string; registryPublisher: boolean },
    reply: FastifyReply,
  ) {
    const token = secret(),
      csrf = secret();
    await this.db.adminSession.create({
      data: {
        id: digest(token),
        userId: user.id,
        csrfToken: csrf,
        expiresAt: future(28800),
      },
    });
    reply.header(
      "Set-Cookie",
      `${this.cookieName}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=28800${this.publicUrl.startsWith("https:") ? "; Secure" : ""}`,
    );
    return {
      user: {
        id: user.id,
        email: user.email,
        registryPublisher: user.registryPublisher,
      },
      csrfToken: csrf,
    };
  }
  async activeIdentity(user: { supabaseUserId: string | null; email: string }) {
    if (!this.identityProvider) return !user.supabaseUserId;
    if (!user.supabaseUserId) return false;
    const current = await this.identityProvider.user(user.supabaseUserId);
    return current?.id === user.supabaseUserId && current.email === user.email;
  }
  private async provisionIdentity(identity: VerifiedIdentity) {
    return this.db.$transaction(
      async (tx) => {
        // Serialize email linking and one-time owner initialization across serverless instances.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"auth:provision"}))::text`;
        const existing =
          (await tx.adminUser.findUnique({
            where: { supabaseUserId: identity.id },
          })) ??
          (await tx.adminUser.findUnique({ where: { email: identity.email } }));
        if (
          existing?.disabled ||
          (existing?.supabaseUserId && existing.supabaseUserId !== identity.id)
        )
          throw new AppError(
            401,
            "LOGIN_FAILED",
            "Invalid account or password",
          );
        let user = existing
          ? await tx.adminUser.update({
              where: { id: existing.id },
              data: { supabaseUserId: identity.id, email: identity.email },
            })
          : await tx.adminUser.create({
              data: {
                email: identity.email,
                supabaseUserId: identity.id,
                passwordHash: "external-auth-only",
              },
            });
        const receiptId = "auth:bootstrap-owner";
        if (
          identity.email === this.bootstrapAdminEmail &&
          !(await tx.mutationReceipt.findUnique({ where: { id: receiptId } }))
        ) {
          user = await tx.adminUser.update({
            where: { id: user.id },
            data: { registryPublisher: true },
          });
          await tx.mutationReceipt.create({
            data: {
              id: receiptId,
              fingerprint: identity.id,
              result: { userId: user.id },
            },
          });
          await tx.auditLog.create({
            data: {
              action: "auth.owner_bootstrapped",
              entityId: user.id,
              details: { userId: user.id },
            },
          });
        }
        if (!existing || !existing.supabaseUserId)
          await tx.auditLog.create({
            data: {
              action: "auth.supabase_linked",
              entityId: user.id,
              details: { userId: user.id },
            },
          });
        return user;
      },
      { maxWait: 10000, timeout: 10000 },
    );
  }
  async membership(
    userId: string,
    projectId: string,
    scope?: string,
    manager = false,
  ) {
    const member = await this.db.projectMembership.findUnique({
      where: { userId_projectId: { userId, projectId } },
    });
    if (
      !member ||
      (scope &&
        scope !== "manage" &&
        !roleScopes(member.role).includes(scope as McpScope)) ||
      (manager && !["OWNER", "ADMIN"].includes(member.role))
    )
      throw new AppError(
        403,
        "PROJECT_ACCESS_DENIED",
        "Project access or operation is not permitted",
      );
    return member;
  }
  async session(request: FastifyRequest): Promise<AuthContext> {
    const cookie = request.headers.cookie
      ?.split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(`${this.cookieName}=`))
      ?.slice(this.cookieName.length + 1);
    if (!cookie)
      throw new AppError(401, "AUTH_REQUIRED", "Sign in to your admin account");
    const session = await this.db.adminSession.findUnique({
      where: { id: digest(cookie) },
    });
    const user =
      session &&
      (await this.db.adminUser.findUnique({ where: { id: session.userId } }));
    if (
      !session ||
      session.expiresAt <= new Date() ||
      !user ||
      user.disabled ||
      !(await this.activeIdentity(user))
    )
      throw new AppError(
        401,
        "SESSION_EXPIRED",
        "Admin session expired or was revoked",
      );
    return {
      userId: user.id,
      publisher: user.registryPublisher,
      scopes: [],
      csrf: session.csrfToken,
      sessionId: session.id,
    };
  }
  async bearer(request: FastifyRequest): Promise<AuthContext> {
    const bearer = request.headers.authorization?.match(
      /^Bearer ([A-Za-z0-9_-]{43})$/,
    )?.[1];
    if (!bearer)
      throw new AppError(
        401,
        "INVALID_TOKEN",
        "A valid OAuth access token is required",
      );
    const token = await this.db.oAuthToken.findUnique({
      where: { id: digest(bearer) },
    });
    const grant =
      token &&
      (await this.db.oAuthGrant.findUnique({ where: { id: token.grantId } }));
    const user =
      grant &&
      (await this.db.adminUser.findUnique({ where: { id: grant.userId } }));
    if (
      !token ||
      token.kind !== "access" ||
      token.expiresAt <= new Date() ||
      !grant ||
      grant.revokedAt ||
      grant.expiresAt <= new Date() ||
      !user ||
      user.disabled
    )
      throw new AppError(
        401,
        "INVALID_TOKEN",
        "OAuth access expired or was revoked",
      );
    if (!(await this.activeIdentity(user)))
      throw new AppError(
        401,
        "INVALID_TOKEN",
        "Identity was disabled or revoked",
      );
    const member = await this.membership(user.id, grant.projectId);
    return {
      userId: user.id,
      publisher: false,
      projectId: grant.projectId,
      grantId: grant.id,
      scopes: grant.scopes.filter((s) =>
        roleScopes(member.role).includes(s as McpScope),
      ),
    };
  }
  csrf(request: FastifyRequest, auth: AuthContext) {
    if (
      request.headers.origin !== this.adminOrigin ||
      !auth.csrf ||
      request.headers["x-csrf-token"] !== auth.csrf
    )
      throw new AppError(
        403,
        "CSRF_DENIED",
        "A same-origin admin session and CSRF token are required",
      );
  }
  async audit(
    auth: AuthContext,
    action: string,
    entityId: string,
    details: Record<string, string> = {},
  ) {
    await this.db.auditLog.create({
      data: {
        projectId: auth.projectId,
        action,
        entityId,
        details: {
          userId: auth.userId,
          ...(auth.grantId ? { grantId: auth.grantId } : {}),
          ...details,
        },
      },
    });
  }
  async routes(app: FastifyInstance) {
    app.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string" },
      (_req, body, done) => {
        const params = new URLSearchParams(body as string);
        if ([...params.keys()].some((k) => params.getAll(k).length !== 1))
          return done(
            new AppError(
              400,
              "INVALID_REQUEST",
              "Duplicate form parameters are not allowed",
            ),
          );
        done(null, Object.fromEntries(params));
      },
    );
    const routeLimit = (max: number) => ({
      config: { rateLimit: { max, timeWindow: "1 minute" } },
    });
    app.post("/auth/login", routeLimit(10), async (req, reply) => {
      if (req.headers.origin !== this.adminOrigin)
        throw new AppError(403, "ORIGIN_DENIED", "Use the admin sign-in page");
      const input = z
        .strictObject({
          email: z.email().max(254),
          password: z.string().min(1).max(1024),
        })
        .parse(req.body);
      const email = input.email.toLowerCase();
      let user;
      if (this.identityProvider) {
        user = await this.provisionIdentity(
          await this.identityProvider.signIn(email, input.password),
        );
      } else {
        user = await this.db.adminUser.findUnique({ where: { email } });
        const valid = await verifyPassword(
          input.password,
          user?.passwordHash ?? "",
        );
        if (!user || user.disabled || user.supabaseUserId || !valid)
          throw new AppError(
            401,
            "LOGIN_FAILED",
            "Invalid account or password",
          );
      }
      return this.createSession(user, reply);
    });
    app.post("/auth/password", routeLimit(10), async (req, reply) => {
      if (req.headers.origin !== this.adminOrigin)
        throw new AppError(403, "ORIGIN_DENIED", "Use the admin password page");
      if (!this.identityProvider?.completePassword)
        throw new AppError(
          400,
          "AUTH_UNAVAILABLE",
          "Supabase Auth is not enabled",
        );
      const input = z
        .strictObject({
          accessToken: z.string().min(1).max(16384),
          refreshToken: z.string().min(1).max(4096),
          password: z.string().min(14).max(1024),
        })
        .parse(req.body);
      const identity = await this.identityProvider.completePassword(
        input.accessToken,
        input.refreshToken,
        input.password,
      );
      return this.createSession(await this.provisionIdentity(identity), reply);
    });
    app.post("/auth/reset-password", routeLimit(5), async (req) => {
      if (req.headers.origin !== this.adminOrigin)
        throw new AppError(403, "ORIGIN_DENIED", "Use the admin sign-in page");
      if (!this.identityProvider?.resetPassword)
        throw new AppError(
          400,
          "AUTH_UNAVAILABLE",
          "Password resets are managed by your administrator",
        );
      const { email } = z
        .strictObject({ email: z.email().max(254) })
        .parse(req.body);
      await this.identityProvider.resetPassword(
        email.toLowerCase(),
        `${this.adminOrigin}/auth/confirm`,
      );
      return {
        message:
          "If this account exists, a password reset email will arrive shortly.",
      };
    });
    app.get("/auth/session", async (req) => {
      const auth = await this.session(req);
      const user = await this.db.adminUser.findUniqueOrThrow({
        where: { id: auth.userId },
        select: { id: true, email: true, registryPublisher: true },
      });
      return { user, csrfToken: auth.csrf };
    });
    app.post("/auth/logout", async (req, reply) => {
      const auth = await this.session(req);
      this.csrf(req, auth);
      await this.db.adminSession.deleteMany({ where: { id: auth.sessionId } });
      reply.header(
        "Set-Cookie",
        `${this.cookieName}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${this.publicUrl.startsWith("https:") ? "; Secure" : ""}`,
      );
      return { signedOut: true };
    });
    const metadata = {
      issuer: this.publicUrl,
      authorization_endpoint: `${this.publicUrl}/oauth/authorize`,
      token_endpoint: `${this.publicUrl}/oauth/token`,
      registration_endpoint: `${this.publicUrl}/oauth/register`,
      revocation_endpoint: `${this.publicUrl}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: MCP_SCOPES,
      authorization_response_iss_parameter_supported: true,
    };
    app.get("/.well-known/oauth-authorization-server", async () => metadata);
    const resourceMetadata = async () => ({
      resource: this.resource,
      authorization_servers: [this.publicUrl],
      scopes_supported: MCP_SCOPES,
      bearer_methods_supported: ["header"],
      resource_name: "Evolving CMS admin",
    });
    app.get("/.well-known/oauth-protected-resource", resourceMetadata);
    app.get("/.well-known/oauth-protected-resource/mcp", resourceMetadata);
    app.post("/oauth/register", routeLimit(10), async (req, reply) => {
      // RFC 7591: ignore unrecognized client metadata; validate supported fields.
      // Keep public-client authentication, exact redirect checks and PKCE unchanged.
      const input = z
        .object({
          client_name: z.string().min(1).max(100).default("Remote MCP client"),
          redirect_uris: z.array(z.url().max(2000)).min(1).max(10),
          token_endpoint_auth_method: z.literal("none").default("none"),
          grant_types: z
            .array(z.enum(["authorization_code", "refresh_token"]))
            .default(["authorization_code", "refresh_token"]),
          response_types: z.array(z.literal("code")).default(["code"]),
        })
        .parse(req.body);
      for (const uri of input.redirect_uris) {
        const url = new URL(uri);
        if (
          (url.protocol !== "https:" &&
            !(
              url.protocol === "http:" &&
              ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
            )) ||
          url.hash ||
          url.username ||
          url.password
        )
          throw new AppError(
            400,
            "invalid_redirect_uri",
            "Use an exact HTTPS callback or loopback HTTP callback without fragments or credentials",
          );
      }
      const client = await this.db.oAuthClient.create({
        data: { name: input.client_name, redirectUris: input.redirect_uris },
      });
      return reply.code(201).send({
        ...input,
        client_id: client.id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
      });
    });
    app.get("/oauth/authorize", routeLimit(30), async (req, reply) => {
      const input = z
        .strictObject({
          response_type: z.literal("code"),
          client_id: z.uuid(),
          redirect_uri: z.url().max(2000),
          resource: z.literal(this.resource),
          code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          code_challenge_method: z.literal("S256"),
          state: z.string().max(1000).optional(),
          scope: z
            .string()
            .max(1000)
            .default("project:read modules:read data:read"),
        })
        .parse(req.query);
      const client = await this.db.oAuthClient.findUnique({
        where: { id: input.client_id },
      });
      if (!client?.redirectUris.includes(input.redirect_uri))
        throw new AppError(
          400,
          "invalid_request",
          "Client or exact redirect URI is invalid",
        );
      const scopes = [...new Set(input.scope.split(" ").filter(Boolean))];
      if (
        !scopes.length ||
        scopes.some((s) => !MCP_SCOPES.includes(s as McpScope))
      )
        throw new AppError(400, "invalid_scope", "Unsupported scope");
      const pending = await this.db.oAuthRequest.create({
        data: {
          clientId: client.id,
          redirectUri: input.redirect_uri,
          resource: this.resource,
          challenge: input.code_challenge,
          state: input.state,
          scopes,
          expiresAt: future(600),
        },
      });
      return reply.redirect(
        `${this.adminOrigin}/oauth/consent?request=${pending.id}`,
      );
    });
    app.get("/oauth/requests/:id", async (req) => {
      const auth = await this.session(req);
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const pending = await this.db.oAuthRequest.findUnique({ where: { id } });
      if (!pending || pending.expiresAt <= new Date())
        throw new AppError(
          404,
          "REQUEST_EXPIRED",
          "Authorization request expired",
        );
      const client = await this.db.oAuthClient.findUniqueOrThrow({
        where: { id: pending.clientId },
      });
      const memberships = await this.db.projectMembership.findMany({
        where: { userId: auth.userId },
      });
      const projects = await this.db.project.findMany({
        where: { id: { in: memberships.map((m) => m.projectId) } },
        select: { id: true, name: true },
      });
      return {
        id,
        clientName: client.name,
        redirectUri: pending.redirectUri,
        scopes: pending.scopes,
        projects: projects.map((p) => ({
          ...p,
          scopes: roleScopes(
            memberships.find((m) => m.projectId === p.id)!.role,
          ),
        })),
      };
    });
    app.post("/oauth/consent", async (req) => {
      const auth = await this.session(req);
      this.csrf(req, auth);
      const input = z
        .strictObject({
          requestId: z.uuid(),
          projectId: z.uuid().optional(),
          scopes: z.array(z.enum(MCP_SCOPES)).default([]),
          allow: z.boolean(),
        })
        .parse(req.body);
      const member =
        input.allow && input.projectId
          ? await this.membership(auth.userId, input.projectId)
          : null;
      if (input.allow && (!input.projectId || !member || !input.scopes.length))
        throw new AppError(
          400,
          "invalid_scope",
          "Select a project and at least one permitted scope",
        );
      const code = secret();
      const redirect = await this.db.$transaction(async (tx) => {
        const pending = await tx.oAuthRequest.findUnique({
          where: { id: input.requestId },
        });
        if (!pending || pending.expiresAt <= new Date())
          throw new AppError(
            400,
            "REQUEST_EXPIRED",
            "Authorization request expired or was already used",
          );
        if (
          input.allow &&
          input.scopes.some(
            (s) =>
              !pending.scopes.includes(s) ||
              !roleScopes(member!.role).includes(s),
          )
        )
          throw new AppError(
            403,
            "SCOPE_DENIED",
            "Requested scopes exceed this user's permissions",
          );
        const consumed = await tx.oAuthRequest.deleteMany({
          where: { id: pending.id },
        });
        if (consumed.count !== 1)
          throw new AppError(
            409,
            "REQUEST_USED",
            "Authorization request was already used",
          );
        const url = new URL(pending.redirectUri);
        url.searchParams.set("iss", this.publicUrl);
        if (pending.state !== null)
          url.searchParams.set("state", pending.state);
        if (!input.allow) url.searchParams.set("error", "access_denied");
        else {
          const grant = await tx.oAuthGrant.create({
            data: {
              userId: auth.userId,
              projectId: input.projectId!,
              clientId: pending.clientId,
              scopes: input.scopes,
              expiresAt: future(2592000),
            },
          });
          await tx.oAuthCode.create({
            data: {
              id: digest(code),
              grantId: grant.id,
              redirectUri: pending.redirectUri,
              challenge: pending.challenge,
              expiresAt: future(120),
            },
          });
          await tx.auditLog.create({
            data: {
              projectId: input.projectId,
              action: "oauth.authorized",
              entityId: grant.id,
              details: {
                userId: auth.userId,
                clientId: pending.clientId,
                scopes: input.scopes,
              },
            },
          });
          url.searchParams.set("code", code);
        }
        return url.toString();
      });
      return { redirect };
    });
    app.post("/oauth/token", routeLimit(60), async (req, reply) => {
      reply.header("Cache-Control", "no-store").header("Pragma", "no-cache");
      const input = z
        .strictObject({
          grant_type: z.enum(["authorization_code", "refresh_token"]),
          client_id: z.uuid(),
          resource: z.literal(this.resource),
          code: z.string().max(200).optional(),
          redirect_uri: z.string().max(2000).optional(),
          code_verifier: z
            .string()
            .regex(/^[A-Za-z0-9._~-]{43,128}$/)
            .optional(),
          refresh_token: z.string().max(200).optional(),
        })
        .parse(req.body);
      const result = await this.db.$transaction(async (tx) => {
        const code =
          input.grant_type === "authorization_code" && input.code
            ? await tx.oAuthCode.findUnique({
                where: { id: digest(input.code) },
              })
            : null;
        const refresh =
          input.grant_type === "refresh_token" && input.refresh_token
            ? await tx.oAuthToken.findUnique({
                where: { id: digest(input.refresh_token) },
              })
            : null;
        const grantId = code?.grantId ?? refresh?.grantId;
        const grant = grantId
          ? await tx.oAuthGrant.findUnique({ where: { id: grantId } })
          : null;
        if (
          !grant ||
          grant.clientId !== input.client_id ||
          grant.revokedAt ||
          grant.expiresAt <= new Date()
        )
          return null;
        const user = await tx.adminUser.findUnique({
          where: { id: grant.userId },
        });
        const membership = await tx.projectMembership.findUnique({
          where: {
            userId_projectId: {
              userId: grant.userId,
              projectId: grant.projectId,
            },
          },
        });
        if (
          !user ||
          user.disabled ||
          !membership ||
          !(await this.activeIdentity(user))
        )
          return null;
        if (code) {
          const challenge = input.code_verifier
            ? createHash("sha256")
                .update(input.code_verifier)
                .digest("base64url")
            : "";
          if (
            code.expiresAt <= new Date() ||
            code.redirectUri !== input.redirect_uri ||
            challenge !== code.challenge
          )
            return null;
          if (
            (await tx.oAuthCode.deleteMany({ where: { id: code.id } }))
              .count !== 1
          )
            return null;
        } else if (refresh) {
          if (refresh.kind !== "refresh" || refresh.expiresAt <= new Date())
            return null;
          const used = await tx.oAuthToken.updateMany({
            where: { id: refresh.id, usedAt: null },
            data: { usedAt: new Date() },
          });
          if (used.count !== 1) {
            await tx.oAuthGrant.update({
              where: { id: grant.id },
              data: { revokedAt: new Date() },
            });
            return null;
          }
        } else return null;
        const access = secret(),
          nextRefresh = secret();
        await tx.oAuthToken.createMany({
          data: [
            {
              id: digest(access),
              grantId: grant.id,
              kind: "access",
              expiresAt: future(3600),
            },
            {
              id: digest(nextRefresh),
              grantId: grant.id,
              kind: "refresh",
              expiresAt: grant.expiresAt,
            },
          ],
        });
        return {
          access_token: access,
          refresh_token: nextRefresh,
          token_type: "Bearer",
          expires_in: 3600,
          scope: grant.scopes
            .filter((s) => roleScopes(membership.role).includes(s as McpScope))
            .join(" "),
        };
      });
      if (!result)
        return reply.code(400).send({
          error: "invalid_grant",
          error_description:
            "Authorization code or refresh token is invalid, expired or reused",
        });
      return result;
    });
    app.post("/oauth/revoke", routeLimit(60), async (req) => {
      const input = z
        .strictObject({
          token: z.string().max(200),
          client_id: z.uuid(),
          token_type_hint: z.enum(["access_token", "refresh_token"]).optional(),
        })
        .parse(req.body);
      const token = await this.db.oAuthToken.findUnique({
        where: { id: digest(input.token) },
      });
      if (token)
        await this.db.oAuthGrant.updateMany({
          where: {
            id: token.grantId,
            clientId: input.client_id,
            revokedAt: null,
          },
          data: { revokedAt: new Date() },
        });
      return {};
    });
  }
}
