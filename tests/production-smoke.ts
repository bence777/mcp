import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { repositoryRoot } from "@evolving/database";
import { hashPassword } from "../apps/api/src/security.js";
import { testEnvironment } from "./helpers.js";

// Run after a same-origin production build. Uses only its own schema/storage.
const origin = "https://cms.example.test";
const env = await testEnvironment({ publicUrl: origin, adminOrigin: origin });
let child: ReturnType<typeof spawn> | undefined;
try {
  const password = "isolated production smoke password";
  const user = await env.db.adminUser.create({
    data: {
      email: "smoke@example.test",
      passwordHash: await hashPassword(password),
    },
  });
  const project = await env.platform.saveProject({
    name: "Production smoke",
    slug: "production-smoke",
  });
  await env.db.projectMembership.create({
    data: { userId: user.id, projectId: project.id, role: "OWNER" },
  });
  child = spawn(
    "pnpm",
    ["start", "--hostname", "127.0.0.1", "--port", "3002"],
    {
      cwd: resolve(repositoryRoot, "apps/admin"),
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_ENV: "production",
        AUTH_PROVIDER: "local",
        ECMS_NEXT_DIST_DIR: process.env.ECMS_NEXT_DIST_DIR ?? ".next-build",
        PUBLIC_API_URL: origin,
        ADMIN_ORIGIN: origin,
        DATABASE_URL: env.databaseUrl,
        DIRECT_URL: env.databaseUrl,
        STORAGE_PROVIDER: "local",
        STORAGE_ROOT: env.storageRoot,
      },
    },
  );
  const call = (path: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const headers = new Headers(init?.headers);
      headers.set("Host", "cms.example.test");
      const request = httpRequest(
        `http://127.0.0.1:3002${path}`,
        {
          method: init?.method ?? "GET",
          headers: Object.fromEntries(headers),
          signal: AbortSignal.timeout(10000),
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          response.on("error", reject);
          response.on("end", () => {
            const resultHeaders = new Headers();
            for (const [name, value] of Object.entries(response.headers))
              for (const item of Array.isArray(value)
                ? value
                : value === undefined
                  ? []
                  : [value])
                resultHeaders.append(name, item);
            resolve(
              new Response(Buffer.concat(chunks), {
                status: response.statusCode,
                headers: resultHeaders,
              }),
            );
          });
        },
      );
      request.on("error", reject);
      request.end(init?.body === undefined ? undefined : String(init.body));
    });
  const deadline = Date.now() + 30000;
  while (true) {
    try {
      const health = await call("/api/cms/health");
      if (health.ok) break;
      throw new Error(
        `Production health: ${health.status} ${await health.text()}`,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Production health:")
      )
        throw error;
    }
    if (Date.now() > deadline || child.exitCode !== null)
      throw new Error("Production server failed to start");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const denied = await call("/mcp", { method: "POST" });
  assert.equal(denied.status, 401);
  assert.ok(
    denied.headers.get("www-authenticate")?.includes(`${origin}/.well-known/`),
  );
  const metadata = await call("/.well-known/oauth-protected-resource/mcp");
  assert.equal((await metadata.json()).resource, `${origin}/mcp`);
  const login = await call("/api/cms/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!;
  assert.ok(cookie.startsWith("__Host-ecms_session="));
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"])
    assert.ok(cookie.includes(flag));
  const { csrfToken } = await login.json();
  const auth = {
    Cookie: cookie.split(";")[0],
    Origin: origin,
    "X-CSRF-Token": csrfToken,
    "Content-Type": "application/json",
  };
  const registered = await call("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Production smoke",
      redirect_uris: ["https://client.example.test/callback"],
    }),
  });
  assert.equal(registered.status, 201);
  const { client_id } = await registered.json();
  const verifier = "v".repeat(64);
  const authorize = await call(
    `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: "https://client.example.test/callback", resource: `${origin}/mcp`, scope: "project:read modules:read", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })}`,
  );
  assert.equal(authorize.status, 302);
  const requestId = new URL(
    authorize.headers.get("location")!,
  ).searchParams.get("request");
  const consent = await call("/api/cms/oauth/consent", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      requestId,
      projectId: project.id,
      scopes: ["project:read", "modules:read"],
      allow: true,
    }),
  });
  assert.equal(consent.status, 200);
  const code = new URL((await consent.json()).redirect).searchParams.get(
    "code",
  )!;
  const tokens = await call("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      resource: `${origin}/mcp`,
      code,
      redirect_uri: "https://client.example.test/callback",
      code_verifier: verifier,
    }),
  });
  assert.equal(tokens.status, 200);
  const { access_token } = await tokens.json();
  const headers = {
    Authorization: `Bearer ${access_token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-11-25",
  };
  const initialized = await call("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "production-smoke", version: "1.0.0" },
      },
    }),
  });
  assert.equal(initialized.status, 200);
  assert.equal(
    (await initialized.json()).result.serverInfo.name,
    "evolving-cms",
  );
  const tools = await call("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  assert.equal(tools.status, 200);
  assert.equal((await tools.json()).result.tools.length, 31);
  console.log(
    "Production smoke passed: health, secure session, OAuth discovery/PKCE/consent/token, MCP initialize/tools/list.",
  );
} finally {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
  await env.cleanup();
}
