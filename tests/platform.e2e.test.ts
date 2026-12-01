import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { moduleTools } from "@evolving/sdk";
import { Platform, bundleChecksum } from "@evolving/core";
import { hashPassword } from "../apps/api/src/security.js";
import { example, testEnvironment } from "./helpers.js";

test(
  "admin-only remote MCP platform and tenant security",
  { timeout: 120000 },
  async (t) => {
    let sourceWrites = 0;
    const env = await testEnvironment({
      dataAdapters: {
        bookings: {
          read: async ({ projectId }) => [
            { revenue: projectId.length, secret: "must not leave the server" },
          ],
          operations: {
            "mark-reviewed": {
              inputSchema: {
                type: "object",
                properties: { reference: { type: "string", minLength: 1 } },
                required: ["reference"],
                additionalProperties: false,
              },
              execute: async ({ projectId, idempotencyKey }) => {
                assert.equal(projectId, p1);
                assert.ok(idempotencyKey);
                sourceWrites++;
                return { done: true };
              },
            },
          },
        },
      },
    });
    t.after(env.cleanup);
    const origin = "http://127.0.0.1:3000",
      publicUrl = "http://127.0.0.1:4002",
      resource = `${publicUrl}/mcp`;
    const password = "ecms isolated test password";
    const owner = await env.db.adminUser.create({
      data: {
        email: "owner@example.test",
        passwordHash: await hashPassword(password),
        registryPublisher: true,
      },
    });
    const outsider = await env.db.adminUser.create({
      data: {
        email: "outsider@example.test",
        passwordHash: await hashPassword(password),
      },
    });
    async function login(email: string) {
      const result = await env.app.inject({
        method: "POST",
        url: "/auth/login",
        headers: { origin },
        payload: { email, password },
      });
      assert.equal(result.statusCode, 200, result.body);
      return {
        cookie: String(result.headers["set-cookie"]).split(";")[0],
        csrf: result.json().csrfToken as string,
      };
    }
    const session = await login(owner.email),
      otherSession = await login(outsider.email);
    async function request<T = Record<string, unknown>>(
      method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
      url: string,
      payload?: unknown,
      status = 200,
      actor = session,
    ) {
      const result = await env.app.inject({
        method,
        url,
        headers: { origin, cookie: actor.cookie, "x-csrf-token": actor.csrf },
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
      assert.equal(
        result.statusCode,
        status,
        `${method} ${url}: ${result.body}`,
      );
      return result.json() as T;
    }
    const p1 = (
      await request<{ id: string }>(
        "POST",
        "/projects",
        { name: "Tenant One", slug: "tenant-one" },
        201,
      )
    ).id;
    const p2 = (
      await request<{ id: string }>(
        "POST",
        "/projects",
        { name: "Tenant Two", slug: "tenant-two" },
        201,
        otherSession,
      )
    ).id;
    let access = "",
      refresh = "",
      grantId = "",
      oauthClientId = "";
    const scopes =
      "project:read modules:read modules:write data:read data:write audit:read";
    async function authorize(actor = session, projectId = p1, scope = scopes) {
      const registered = await request<{ client_id: string }>(
        "POST",
        "/oauth/register",
        {
          client_name: "Standard MCP test client",
          redirect_uris: ["https://client.example.test/callback"],
          token_endpoint_auth_method: "none",
        },
        201,
        actor,
      );
      const verifier = "v".repeat(64),
        challenge = createHash("sha256").update(verifier).digest("base64url");
      const auth = await env.app.inject({
        method: "GET",
        url: `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: registered.client_id, redirect_uri: "https://client.example.test/callback", resource, code_challenge: challenge, code_challenge_method: "S256", state: "state-bound-to-client", scope })}`,
      });
      assert.equal(auth.statusCode, 302, auth.body);
      const pending = new URL(String(auth.headers.location)).searchParams.get(
        "request",
      )!;
      await request("GET", `/oauth/requests/${pending}`, undefined, 200, actor);
      const consent = await request<{ redirect: string }>(
        "POST",
        "/oauth/consent",
        {
          requestId: pending,
          projectId,
          scopes: scope.split(" "),
          allow: true,
        },
        200,
        actor,
      );
      const callback = new URL(consent.redirect);
      assert.equal(callback.searchParams.get("state"), "state-bound-to-client");
      assert.equal(callback.searchParams.get("iss"), publicUrl);
      const tokenBody = {
        grant_type: "authorization_code",
        client_id: registered.client_id,
        resource,
        code: callback.searchParams.get("code"),
        redirect_uri: "https://client.example.test/callback",
        code_verifier: verifier,
      };
      await request(
        "POST",
        "/oauth/token",
        { ...tokenBody, code_verifier: "wrong".repeat(16) },
        400,
        actor,
      );
      const tokens = await request<{
        access_token: string;
        refresh_token: string;
      }>("POST", "/oauth/token", tokenBody, 200, actor);
      await request("POST", "/oauth/token", tokenBody, 400, actor);
      return { ...tokens, clientId: registered.client_id };
    }
    await t.test(
      "admin authentication, CSRF, project RBAC and hostile origins",
      async () => {
        assert.equal(
          (await env.app.inject({ method: "GET", url: "/projects" }))
            .statusCode,
          401,
        );
        assert.equal(
          (
            await env.app.inject({
              method: "POST",
              url: "/projects",
              headers: { origin, cookie: session.cookie },
              payload: { name: "Denied", slug: "denied" },
            })
          ).statusCode,
          403,
        );
        await request("GET", `/projects/${p2}`, undefined, 403);
        const projects = await request<{ id: string }[]>("GET", "/projects");
        assert.deepEqual(
          projects.map((p) => p.id),
          [p1],
        );
        assert.equal(
          (
            await env.app.inject({
              method: "GET",
              url: "/projects",
              headers: { host: "hostile.example" },
            })
          ).statusCode,
          403,
        );
        assert.equal(
          (
            await env.app.inject({
              method: "GET",
              url: "/projects",
              headers: { origin: "https://hostile.example" },
            })
          ).statusCode,
          403,
        );
        await request(
          "POST",
          "/registry/register",
          await example("announcement"),
          403,
          otherSession,
        );
        const cookie = (
          await env.app.inject({
            method: "POST",
            url: "/auth/login",
            headers: { origin },
            payload: { email: owner.email, password },
          })
        ).headers["set-cookie"];
        assert.match(String(cookie), /HttpOnly/);
      },
    );
    await t.test(
      "OAuth metadata, resource binding, PKCE, exact redirects and single-use code",
      async () => {
        const protectedResource = (
          await env.app.inject({
            method: "GET",
            url: "/.well-known/oauth-protected-resource/mcp",
          })
        ).json();
        assert.equal(protectedResource.resource, resource);
        const metadata = (
          await env.app.inject({
            method: "GET",
            url: "/.well-known/oauth-authorization-server",
          })
        ).json();
        assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
        const denied = await env.app.inject({
          method: "POST",
          url: "/mcp",
          payload: {},
        });
        assert.equal(denied.statusCode, 401);
        assert.match(
          String(denied.headers["www-authenticate"]),
          /resource_metadata/,
        );
        await request(
          "POST",
          "/oauth/register",
          { redirect_uris: ["https://client.example.test/callback#fragment"] },
          400,
        );
        const tokens = await authorize();
        access = tokens.access_token;
        refresh = tokens.refresh_token;
        oauthClientId = tokens.clientId;
        const grant = await env.db.oAuthGrant.findFirstOrThrow({
          where: { userId: owner.id, clientId: tokens.clientId },
        });
        grantId = grant.id;
        const stored = await env.db.oAuthToken.findMany({ where: { grantId } });
        assert.ok(
          stored.every((token) => token.id !== access && token.id !== refresh),
        );
        await request(
          "POST",
          "/oauth/token",
          {
            grant_type: "refresh_token",
            client_id: oauthClientId,
            resource: "https://wrong.example/mcp",
            refresh_token: refresh,
          },
          400,
        );
        const raw = await env.app.inject({
          method: "POST",
          url: "/oauth/token",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: `grant_type=refresh_token&client_id=${oauthClientId}&resource=${encodeURIComponent(resource)}&refresh_token=${refresh}`,
        });
        assert.equal(raw.statusCode, 200);
        access = raw.json().access_token;
        refresh = raw.json().refresh_token;
      },
    );
    await env.app.listen({ host: "127.0.0.1", port: 4002 });
    const client = new Client({
      name: "evolving-standard-sdk-test",
      version: "1.0.0",
    });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${access}` } },
      }),
    );
    t.after(() => client.close());
    async function tool<T = Record<string, unknown>>(
      name: string,
      input: Record<string, unknown> = {},
      errorCode?: string,
    ) {
      const result = await client.callTool({ name, arguments: input });
      const structured = result.structuredContent as {
        data: T;
        error?: { code: string };
      };
      if (errorCode) {
        assert.equal(result.isError, true, JSON.stringify(result));
        assert.equal(structured.error?.code, errorCode);
      } else assert.ok(!result.isError, JSON.stringify(result));
      return structured.data;
    }
    await t.test(
      "standard remote transport, discovery, output schemas and no website tools",
      async () => {
        const tools = await client.listTools();
        assert.equal(tools.tools.length, moduleTools.length);
        assert.ok(
          tools.tools.every(
            (tool) =>
              tool.inputSchema.additionalProperties === false &&
              tool.outputSchema,
          ),
        );
        assert.ok(
          !tools.tools.some((tool) =>
            /page|website|sql|permission/.test(tool.name),
          ),
        );
        assert.equal(
          tools.tools.find((t) => t.name === "delete_module_record")
            ?.annotations?.destructiveHint,
          true,
        );
        const context = await tool<{ project: { id: string } }>(
          "get_project_context",
        );
        assert.equal(context.project.id, p1);
        const invalid = await client.callTool({
          name: "get_project_context",
          arguments: { projectId: p2 },
        });
        assert.equal(invalid.isError, true);
        assert.equal(
          (
            await fetch(resource, {
              method: "GET",
              headers: { Authorization: `Bearer ${access}` },
            })
          ).status,
          405,
        );
      },
    );
    let draftId = "",
      installId = "",
      recordId = "",
      publicationId = "";
    async function approve(id: string) {
      await request("POST", `/projects/${p1}/approvals/${id}/decision`, {
        allow: true,
      });
    }
    await t.test(
      "reuse-first search, draft isolation, validation, preview and human publication",
      async () => {
        assert.deepEqual(await tool("list_installed_modules"), []);
        assert.deepEqual(
          await tool("search_modules", { query: "announcement" }),
          [],
        );
        const bundle = await example("announcement");
        const validated = await tool<{ valid: boolean }>(
          "validate_module",
          bundle as unknown as Record<string, unknown>,
        );
        assert.equal(validated.valid, true);
        const drafted = await tool<{ draftId: string; checksum: string }>(
          "generate_module_draft",
          bundle as unknown as Record<string, unknown>,
        );
        draftId = drafted.draftId;
        await request(
          "GET",
          `/projects/${p1}/drafts/${draftId}`,
          undefined,
          403,
          otherSession,
        );
        assert.deepEqual(
          await tool("search_modules", { query: "announcement" }),
          [],
        );
        const preview = await tool<{ adminPages: unknown[] }>(
          "preview_module",
          { draftId },
        );
        assert.equal(preview.adminPages.length, 1);
        const publication = await tool<{ approvalId: string }>(
          "prepare_module_publication",
          { draftId },
        );
        publicationId = publication.approvalId;
        await tool(
          "publish_module",
          { approvalId: publicationId },
          "APPROVAL_REQUIRED",
        );
        const spoof = await client.callTool({
          name: "publish_module",
          arguments: { approvalId: publicationId, approved: true },
        });
        assert.equal(spoof.isError, true);
        await approve(publicationId);
        await tool("publish_module", { approvalId: publicationId });
        await tool("publish_module", { approvalId: publicationId });
        const found = await tool<{ slug: string }[]>("search_modules", {
          query: "announcement",
        });
        assert.equal(found[0].slug, "announcement");
        await tool("get_module_details", { slug: "announcement" });
        const changed = structuredClone(bundle);
        changed.files["README.md"] += "Changed";
        await assert.rejects(
          env.platform.register(changed),
          /increment the version/,
        );
      },
    );
    await t.test(
      "approved transactional installation, idempotency, admin navigation and local customization",
      async () => {
        const prepared = await tool<{ approvalId: string }>(
          "prepare_module_installation",
          { slug: "announcement", version: "2.0.0" },
        );
        await tool(
          "install_module",
          { approvalId: prepared.approvalId },
          "APPROVAL_REQUIRED",
        );
        await approve(prepared.approvalId);
        const installed = await tool<{ id: string; adminUrls: string[] }>(
          "install_module",
          { approvalId: prepared.approvalId },
        );
        installId = installed.id;
        assert.ok(installed.adminUrls[0].startsWith("/modules/"));
        const repeat = await tool<{ id: string }>("install_module", {
          approvalId: prepared.approvalId,
        });
        assert.equal(repeat.id, installId);
        await tool("customize_module", {
          installationId: installId,
          configuration: { message: "Internal tenant one notice" },
        });
        await tool("customize_module", {
          installationId: installId,
          filePath: "admin/page.json",
          content: JSON.stringify({
            kind: "Heading",
            props: { text: "Tenant one only" },
            children: [],
          }),
        });
        const view = await request<{ view: { props: { text: string } } }>(
          "GET",
          `/projects/${p1}/installations/${installId}/view`,
        );
        assert.equal(view.view.props.text, "Tenant one only");
        await request(
          "GET",
          `/projects/${p2}/installations/${installId}`,
          undefined,
          404,
          otherSession,
        );
        const original = await env.platform.download("announcement", "2.0.0");
        assert.equal(
          bundleChecksum(original),
          (await env.platform.version("announcement", "2.0.0")).checksum,
        );
      },
    );
    await t.test(
      "the same published module is reusable from an independent tenant connection",
      async () => {
        const otherTokens = await authorize(otherSession, p2);
        const otherClient = new Client({
          name: "independent-provider",
          version: "1",
        });
        try {
          await otherClient.connect(
            new StreamableHTTPClientTransport(new URL(resource), {
              requestInit: {
                headers: {
                  Authorization: `Bearer ${otherTokens.access_token}`,
                },
              },
            }),
          );
          const parallel = await Promise.all([
            client.callTool({ name: "get_project_context", arguments: {} }),
            otherClient.callTool({
              name: "get_project_context",
              arguments: {},
            }),
          ]);
          assert.equal(
            (
              parallel[0].structuredContent as {
                data: { project: { id: string } };
              }
            ).data.project.id,
            p1,
          );
          assert.equal(
            (
              parallel[1].structuredContent as {
                data: { project: { id: string } };
              }
            ).data.project.id,
            p2,
          );
          const search = await otherClient.callTool({
            name: "search_modules",
            arguments: { query: "announcement" },
          });
          assert.equal(search.isError, undefined);
          await request(
            "POST",
            `/projects/${p2}/installations`,
            { slug: "announcement", version: "2.0.0" },
            201,
            otherSession,
          );
          const installation = (await env.platform.installations(p2))[0];
          assert.notEqual(
            installation.configuration,
            "Internal tenant one notice",
          );
          assert.deepEqual(installation.overrides, []);
          const inaccessible = await otherClient.callTool({
            name: "get_installation_status",
            arguments: { installationId: installId },
          });
          assert.equal(inaccessible.isError, true);
          const draft = await otherClient.callTool({
            name: "preview_module",
            arguments: { draftId },
          });
          assert.equal(draft.isError, true);
          const approval = await otherClient.callTool({
            name: "publish_module",
            arguments: { approvalId: publicationId },
          });
          assert.equal(approval.isError, true);
        } finally {
          await otherClient.close();
        }
      },
    );
    await t.test(
      "website capabilities, executable source, public writes and SQL are denied server-side",
      async () => {
        const base = await example("announcement");
        for (const patch of [
          { type: "COMPONENT" },
          { entrypoints: { component: "admin/page.json" } },
          { permissions: ["public:submit"] },
          { migrations: ["migration.sql"] },
          { entrypoints: { admin: "admin/view.tsx" } },
        ]) {
          const bundle = structuredClone(base);
          bundle.files["manifest.json"] = JSON.stringify({
            ...JSON.parse(bundle.files["manifest.json"]),
            ...patch,
          });
          bundle.files["admin/view.tsx"] =
            'throw new Error("must never execute")';
          const result = await tool<{ valid: boolean }>(
            "validate_module",
            bundle as unknown as Record<string, unknown>,
          );
          assert.equal(result.valid, false);
        }
        for (const url of [
          `/projects/${p1}/pages`,
          "/runtime/tenant-one",
          `/public/projects/${p1}/data/contact-manager/contacts`,
        ])
          await request("POST", url, {}, 404);
        const schema = await example("contact-manager");
        const backend = JSON.parse(schema.files["backend/collections.json"]);
        backend.collections.contacts.publicCreate = true;
        schema.files["backend/collections.json"] = JSON.stringify(backend);
        assert.equal(
          (
            await tool<{ valid: boolean }>(
              "validate_module",
              schema as unknown as Record<string, unknown>,
            )
          ).valid,
          false,
        );
        const leaked = structuredClone(base);
        leaked.files["secret.md"] = "-----BEGIN PRIVATE KEY-----";
        await tool(
          "generate_module_draft",
          leaked as unknown as Record<string, unknown>,
          "INVALID_MODULE",
        );
      },
    );
    await t.test(
      "internal CRUD validation, safe idempotency and human-approved record deletion",
      async () => {
        const bundle = await example("contact-manager"),
          version = await env.platform.register(bundle);
        await env.platform.publish("contact-manager", "2.0.0", {
          approved: true,
          checksum: version.checksum,
          developerReviewed: false,
        });
        await request(
          "POST",
          `/projects/${p1}/installations`,
          { slug: "contact-manager", version: "2.0.0" },
          201,
        );
        const data = {
            fullName: "Example Contact",
            email: "contact@example.test",
            message: "Internal administration record",
            status: "new",
          },
          idempotencyKey = randomUUID();
        const created = await tool<{ id: string }>("create_module_record", {
          slug: "contact-manager",
          collection: "contacts",
          data,
          idempotencyKey,
        });
        recordId = created.id;
        const repeat = await tool<{ id: string }>("create_module_record", {
          slug: "contact-manager",
          collection: "contacts",
          data,
          idempotencyKey,
        });
        assert.equal(repeat.id, recordId);
        await tool(
          "create_module_record",
          {
            slug: "contact-manager",
            collection: "contacts",
            data: { ...data, status: "read" },
            idempotencyKey,
          },
          "IDEMPOTENCY_CONFLICT",
        );
        await tool(
          "update_module_record",
          {
            slug: "contact-manager",
            collection: "contacts",
            recordId,
            data: { ...data, status: "invalid" },
          },
          "VALIDATION_FAILED",
        );
        await tool("update_module_record", {
          slug: "contact-manager",
          collection: "contacts",
          recordId,
          data: { ...data, status: "read" },
        });
        const prepared = await tool<{ approvalId: string }>(
          "prepare_record_deletion",
          { slug: "contact-manager", collection: "contacts", recordId },
        );
        await tool(
          "delete_module_record",
          { approvalId: prepared.approvalId },
          "APPROVAL_REQUIRED",
        );
        await approve(prepared.approvalId);
        await tool("delete_module_record", { approvalId: prepared.approvalId });
        await tool("delete_module_record", { approvalId: prepared.approvalId });
        assert.equal(
          (
            await tool<{ total: number }>("get_module_data", {
              slug: "contact-manager",
              collection: "contacts",
            })
          ).total,
          0,
        );
      },
    );
    await t.test(
      "developer data allowlist, tenant context and field projection",
      async () => {
        await tool(
          "get_data_source_schema",
          { source: "bookings" },
          "SOURCE_DENIED",
        );
        await env.db.projectDataSource.create({
          data: {
            projectId: p1,
            key: "bookings",
            name: "Approved bookings",
            schema: {
              type: "object",
              properties: {
                revenue: { type: "number" },
                secret: { type: "string" },
              },
              required: ["revenue", "secret"],
              additionalProperties: false,
            },
            allowedFields: ["revenue"],
          },
        });
        const sources = await tool<{ key: string }[]>(
          "list_available_data_sources",
        );
        assert.equal(sources[0].key, "bookings");
        const source = await tool<{ items: Record<string, unknown>[] }>(
          "get_data_source_data",
          { source: "bookings" },
        );
        assert.equal(source.items[0].revenue, p1.length);
        assert.ok(!("secret" in source.items[0]));
        const schema = await tool<{
          schema: { properties: Record<string, unknown> };
        }>("get_data_source_schema", { source: "bookings" });
        assert.deepEqual(Object.keys(schema.schema.properties), ["revenue"]);
      },
    );
    await t.test(
      "source writes require an explicit developer operation, validated input and human approval",
      async () => {
        await tool(
          "prepare_data_source_operation",
          {
            source: "bookings",
            operation: "mark-reviewed",
            data: { reference: "fixture" },
          },
          "SOURCE_OPERATION_DENIED",
        );
        await env.db.projectDataSource.update({
          where: { projectId_key: { projectId: p1, key: "bookings" } },
          data: { allowedOperations: ["read", "mark-reviewed"] },
        });
        await tool(
          "prepare_data_source_operation",
          {
            source: "bookings",
            operation: "mark-reviewed",
            data: { sql: "DELETE everything" },
          },
          "INVALID_INPUT",
        );
        const operation = await tool<{ approvalId: string }>(
          "prepare_data_source_operation",
          {
            source: "bookings",
            operation: "mark-reviewed",
            data: { reference: "fixture" },
          },
        );
        await tool(
          "execute_data_source_operation",
          { approvalId: operation.approvalId },
          "APPROVAL_REQUIRED",
        );
        assert.equal(sourceWrites, 0);
        await approve(operation.approvalId);
        await tool("execute_data_source_operation", {
          approvalId: operation.approvalId,
        });
        await tool("execute_data_source_operation", {
          approvalId: operation.approvalId,
        });
        assert.equal(sourceWrites, 1);
        const view = await request<{
          items: { data: Record<string, unknown> }[];
        }>("GET", `/projects/${p1}/data-sources/bookings`);
        assert.ok(!("secret" in view.items[0].data));
      },
    );
    await t.test(
      "updates preserve data, conflicts and failed storage leave no partial installation",
      async () => {
        const bundle = await example("announcement"),
          manifest = JSON.parse(bundle.files["manifest.json"]);
        manifest.version = "2.1.0";
        bundle.files["manifest.json"] = JSON.stringify(manifest);
        bundle.files["admin/page.json"] = JSON.stringify({
          kind: "Text",
          props: { text: "Upstream changed" },
          children: [],
        });
        const version = await env.platform.register(bundle);
        await env.platform.publish("announcement", "2.1.0", {
          approved: true,
          checksum: version.checksum,
          developerReviewed: false,
        });
        let prepared = await tool<{ approvalId: string }>(
          "prepare_module_change",
          { action: "update", installationId: installId, version: "2.1.0" },
        );
        await approve(prepared.approvalId);
        await tool(
          "update_module",
          { approvalId: prepared.approvalId },
          "OVERRIDE_CONFLICT",
        );
        assert.equal(
          (await env.platform.installation(p1, installId)).moduleVersion
            .version,
          "2.0.0",
        );
        await request(
          "DELETE",
          `/projects/${p1}/installations/${installId}/overrides`,
          { filePath: "admin/page.json" },
        );
        prepared = await tool<{ approvalId: string }>("prepare_module_change", {
          action: "update",
          installationId: installId,
          version: "2.1.0",
        });
        await approve(prepared.approvalId);
        await tool("update_module", { approvalId: prepared.approvalId });
        prepared = await tool<{ approvalId: string }>("prepare_module_change", {
          action: "rollback",
          installationId: installId,
        });
        await approve(prepared.approvalId);
        await tool("rollback_module", { approvalId: prepared.approvalId });
        assert.equal(
          (await env.platform.installation(p1, installId)).moduleVersion
            .version,
          "2.0.0",
        );
        const failing = new Platform(env.db, {
          read: env.storage.read.bind(env.storage),
          putImmutable: env.storage.putImmutable.bind(env.storage),
          materialize: async () => {
            throw new Error("Simulated disk failure");
          },
        });
        await assert.rejects(
          failing.install(p2, {
            slug: "contact-manager",
            version: "2.0.0",
            configuration: {},
          }),
          /disk failure/,
        );
        assert.ok(
          !(await env.platform.installations(p2)).some(
            (i) => i.moduleSlug === "contact-manager",
          ),
        );
        const record = await env.platform.version("contact-manager", "2.0.0"),
          path = join(env.storageRoot, record.sourcePath),
          original = await readFile(path, "utf8");
        await writeFile(path, original + "tampered");
        await assert.rejects(
          env.platform.install(p2, {
            slug: "contact-manager",
            version: "2.0.0",
            configuration: {},
          }),
          /checksum/,
        );
        await writeFile(path, original);
      },
    );
    await t.test(
      "data-incompatible updates are refused and approved uninstallation preserves internal records",
      async () => {
        await tool("create_module_record", {
          slug: "contact-manager",
          collection: "contacts",
          data: {
            fullName: "Retained Contact",
            email: "retained@example.test",
            message: "Internal retained record",
            status: "new",
          },
          idempotencyKey: randomUUID(),
        });
        const installed = (await env.platform.installations(p1)).find(
          (i) => i.moduleSlug === "contact-manager",
        )!;
        const bundle = await example("contact-manager"),
          manifest = JSON.parse(bundle.files["manifest.json"]);
        manifest.version = "2.1.0";
        bundle.files["manifest.json"] = JSON.stringify(manifest);
        const backend = JSON.parse(bundle.files["backend/collections.json"]);
        backend.collections.contacts.schema.properties.phone = {
          type: "string",
          minLength: 1,
        };
        backend.collections.contacts.schema.required.push("phone");
        bundle.files["backend/collections.json"] = JSON.stringify(backend);
        const tests = JSON.parse(bundle.files["tests/validation.json"]);
        for (const test of tests)
          if (test.target === "collection" && test.valid)
            test.input.phone = "placeholder";
        bundle.files["tests/validation.json"] = JSON.stringify(tests);
        const version = await env.platform.register(bundle);
        await env.platform.publish("contact-manager", "2.1.0", {
          approved: true,
          checksum: version.checksum,
          developerReviewed: false,
        });
        await assert.rejects(
          env.platform.update(p1, installed.id, "2.1.0"),
          /Existing records are incompatible/,
        );
        assert.equal(
          (await env.platform.installation(p1, installed.id)).moduleVersion
            .version,
          "2.0.0",
        );
        const prepared = await tool<{ approvalId: string }>(
          "prepare_module_change",
          { action: "uninstall", installationId: installed.id },
        );
        await approve(prepared.approvalId);
        await tool("uninstall_module", { approvalId: prepared.approvalId });
        await tool("uninstall_module", { approvalId: prepared.approvalId });
        await request(
          "POST",
          `/projects/${p1}/installations`,
          { slug: "contact-manager", version: "2.0.0" },
          201,
        );
        assert.equal(
          (
            await tool<{ total: number }>("get_module_data", {
              slug: "contact-manager",
              collection: "contacts",
            })
          ).total,
          1,
        );
      },
    );
    await t.test(
      "audit does not contain record data or tokens; pagination and bounds are validated",
      async () => {
        const logs = await tool<{ action: string }[]>("get_audit_history", {
          limit: 200,
        });
        assert.ok(logs.some((log) => log.action === "mcp.succeeded"));
        assert.ok(logs.some((log) => log.action === "approval.executed"));
        const serialized = JSON.stringify(logs);
        assert.ok(!serialized.includes(access));
        assert.ok(!serialized.includes("contact@example.test"));
        await request(
          "POST",
          "/registry/register",
          { files: { "huge.md": "x".repeat(2100000) } },
          413,
        );
        const invalid = await client.callTool({
          name: "get_module_data",
          arguments: {
            slug: "contact-manager",
            collection: "contacts",
            limit: 1000000,
          },
        });
        assert.equal(invalid.isError, true);
      },
    );
    await t.test(
      "grant scopes, current roles, expiration, revocation and OAuth refresh replay",
      async () => {
        const readOnly = await authorize(
          session,
          p1,
          "project:read modules:read data:read",
        );
        const call = (token: string, name: string) =>
          fetch(resource, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name, arguments: {} },
            }),
          });
        assert.equal(
          (await call(readOnly.access_token, "generate_module_draft")).status,
          403,
        );
        await env.db.projectMembership.update({
          where: { userId_projectId: { userId: owner.id, projectId: p1 } },
          data: { role: "VIEWER" },
        });
        assert.equal((await call(access, "generate_module_draft")).status, 403);
        await env.db.projectMembership.update({
          where: { userId_projectId: { userId: owner.id, projectId: p1 } },
          data: { role: "OWNER" },
        });
        await request("PATCH", `/projects/${p1}/connections/${grantId}`, {
          scopes: ["project:read", "modules:read", "data:read"],
        });
        assert.equal((await call(access, "generate_module_draft")).status, 403);
        await request(
          "PATCH",
          `/projects/${p1}/connections/${grantId}`,
          { scopes: scopes.split(" ") },
          403,
        );
        await request("PATCH", `/projects/${p1}/connections/${grantId}`, {
          revoke: true,
        });
        assert.equal((await call(access, "get_project_context")).status, 401);
        const rotate = await authorize(),
          body = {
            grant_type: "refresh_token",
            client_id: rotate.clientId,
            resource,
            refresh_token: rotate.refresh_token,
          };
        const next = await request<{ access_token: string }>(
          "POST",
          "/oauth/token",
          body,
        );
        await request("POST", "/oauth/token", body, 400);
        assert.equal(
          (await call(next.access_token, "get_project_context")).status,
          401,
        );
        await env.db.oAuthGrant.updateMany({
          where: { clientId: readOnly.clientId },
          data: { expiresAt: new Date(0) },
        });
        assert.equal(
          (await call(readOnly.access_token, "get_project_context")).status,
          401,
        );
      },
    );
    await t.test("OAuth registration is rate limited", async () => {
      let limited = false;
      for (let i = 0; i < 12; i++) {
        const response = await env.app.inject({
          method: "POST",
          url: "/oauth/register",
          payload: {
            client_name: "Rate-limit fixture",
            redirect_uris: ["https://client.example.test/callback"],
          },
        });
        if (response.statusCode === 429) {
          limited = true;
          break;
        }
        assert.equal(response.statusCode, 201);
      }
      assert.equal(limited, true);
    });
  },
);

test("rate limits and admin sessions are shared across API instances", async (t) => {
  const env = await testEnvironment();
  t.after(env.cleanup);
  const { createApp } = await import("../apps/api/src/app.js");
  const second = await createApp({
    db: env.db,
    storage: env.storage,
    disconnect: false,
    publicUrl: "http://127.0.0.1:4002",
    adminOrigin: "http://127.0.0.1:3000",
  });
  await second.ready();
  t.after(() => second.close());
  const password = "isolated serverless password";
  await env.db.adminUser.create({
    data: {
      email: "serverless@example.test",
      passwordHash: await hashPassword(password),
    },
  });
  const login = await env.app.inject({
    method: "POST",
    url: "/auth/login",
    headers: { origin: "http://127.0.0.1:3000" },
    payload: { email: "serverless@example.test", password },
  });
  assert.equal(login.statusCode, 200);
  const session = await second.inject({
    method: "GET",
    url: "/auth/session",
    headers: { cookie: String(login.headers["set-cookie"]).split(";")[0] },
  });
  assert.equal(session.statusCode, 200);
  const replies = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      (i % 2 ? env.app : second).inject({
        method: "POST",
        url: "/auth/login",
        headers: { origin: "http://127.0.0.1:3000" },
        payload: { email: "missing@example.test", password },
      }),
    ),
  );
  assert.equal(replies.filter((reply) => reply.statusCode === 429).length, 1);
  assert.equal(replies.filter((reply) => reply.statusCode === 401).length, 9);
  // Expiry is reusable without process restart; no timer or instance-local cache.
  await env.db.rateLimitBucket.updateMany({ data: { expiresAt: new Date(0) } });
  const reset = await second.inject({
    method: "POST",
    url: "/auth/login",
    headers: { origin: "http://127.0.0.1:3000" },
    payload: { email: "serverless@example.test", password },
  });
  assert.equal(reset.statusCode, 200);
});

test("Supabase identities, one-time owner initialization and project membership UI API", async (t) => {
  const ownerEmail = "owner@example.test",
    ownerIdentity = { id: randomUUID(), email: ownerEmail },
    clientIdentity = { id: randomUUID(), email: "client@example.test" };
  const identities = new Map<string, { id: string; email: string }>([
    [ownerIdentity.id, ownerIdentity],
    [clientIdentity.id, clientIdentity],
  ]);
  const provider = {
    async signIn(email: string, password: string) {
      const identity = [...identities.values()].find(
        (user) => user.email === email,
      );
      if (!identity || password !== "verified upstream password")
        throw Object.assign(new Error("Invalid account or password"), {
          statusCode: 401,
        });
      return identity;
    },
    async completePassword(
      accessToken: string,
      refreshToken: string,
      password: string,
    ) {
      assert.equal(accessToken, "verified-invite-token");
      assert.equal(refreshToken, "verified-refresh-token");
      assert.ok(password.length >= 14);
      return clientIdentity;
    },
    async resetPassword(email: string, redirectTo: string) {
      assert.equal(email, "unknown@example.test");
      assert.equal(redirectTo, "http://127.0.0.1:3000/auth/confirm");
    },
    async user(id: string) {
      return identities.get(id) ?? null;
    },
  };
  const env = await testEnvironment({
    identityProvider: provider,
    bootstrapAdminEmail: ownerEmail,
  });
  t.after(env.cleanup);
  const headers = { origin: "http://127.0.0.1:3000" };
  async function login(email: string) {
    const reply = await env.app.inject({
      method: "POST",
      url: "/auth/login",
      headers,
      payload: { email, password: "verified upstream password" },
    });
    assert.equal(reply.statusCode, 200, reply.body);
    return {
      cookie: String(reply.headers["set-cookie"]).split(";")[0],
      "x-csrf-token": reply.json().csrfToken as string,
      ...headers,
    };
  }
  // Link a pre-existing CMS identity without replacing membership IDs or data.
  const legacy = await env.db.adminUser.create({
    data: {
      email: ownerEmail,
      passwordHash: await hashPassword("legacy local password"),
    },
  });
  const owner = await login(ownerEmail),
    client = await login(clientIdentity.email);
  const linked = await env.db.adminUser.findUniqueOrThrow({
    where: { email: ownerEmail },
  });
  assert.equal(linked.id, legacy.id);
  assert.equal(linked.supabaseUserId, ownerIdentity.id);
  assert.equal(linked.registryPublisher, true);
  assert.equal(
    (
      await env.db.adminUser.findUniqueOrThrow({
        where: { email: clientIdentity.email },
      })
    ).registryPublisher,
    false,
  );
  assert.equal(
    (await env.app.inject({ method: "GET", url: "/projects", headers: client }))
      .body,
    "[]",
  );
  const created = await env.app.inject({
    method: "POST",
    url: "/projects",
    headers: owner,
    payload: { name: "Private client project", slug: "private-client-project" },
  });
  assert.equal(created.statusCode, 201, created.body);
  const pid = created.json().id as string;
  const path = `/projects/${pid}/members`;
  const denied = await env.app.inject({
    method: "POST",
    url: path,
    headers: client,
    payload: { email: clientIdentity.email, role: "OWNER" },
  });
  assert.equal(denied.statusCode, 403);
  const granted = await env.app.inject({
    method: "POST",
    url: path,
    headers: owner,
    payload: { email: clientIdentity.email, role: "EDITOR" },
  });
  assert.equal(granted.statusCode, 200, granted.body);
  assert.equal(
    (
      await env.app.inject({
        method: "GET",
        url: `/projects/${pid}`,
        headers: client,
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (await env.app.inject({ method: "GET", url: path, headers: client }))
      .statusCode,
    403,
  );
  const ownerRemoval = await env.app.inject({
    method: "POST",
    url: path,
    headers: owner,
    payload: { email: ownerEmail, role: "VIEWER" },
  });
  assert.equal(ownerRemoval.statusCode, 409);
  const changed = await env.app.inject({
    method: "POST",
    url: path,
    headers: owner,
    payload: { email: clientIdentity.email, role: "ADMIN" },
  });
  assert.equal(changed.statusCode, 200);
  const escalation = await env.app.inject({
    method: "POST",
    url: path,
    headers: client,
    payload: { email: clientIdentity.email, role: "OWNER" },
  });
  assert.equal(escalation.statusCode, 403);
  const removed = await env.app.inject({
    method: "DELETE",
    url: `${path}/${granted.json().id}`,
    headers: owner,
  });
  assert.equal(removed.statusCode, 200);
  assert.equal(
    (
      await env.app.inject({
        method: "GET",
        url: `/projects/${pid}`,
        headers: client,
      })
    ).statusCode,
    403,
  );
  const wrongOrigin = await env.app.inject({
    method: "POST",
    url: "/auth/password",
    headers: { origin: "https://evil.example.test" },
    payload: {
      accessToken: "verified-invite-token",
      refreshToken: "verified-refresh-token",
      password: "new password for account",
    },
  });
  assert.equal(wrongOrigin.statusCode, 403);
  const completed = await env.app.inject({
    method: "POST",
    url: "/auth/password",
    headers,
    payload: {
      accessToken: "verified-invite-token",
      refreshToken: "verified-refresh-token",
      password: "new password for account",
    },
  });
  assert.equal(completed.statusCode, 200, completed.body);
  assert.ok(completed.headers["set-cookie"]);
  assert.equal(completed.json().accessToken, undefined);
  const reset = await env.app.inject({
    method: "POST",
    url: "/auth/reset-password",
    headers,
    payload: { email: "unknown@example.test" },
  });
  assert.equal(reset.statusCode, 200);
  assert.match(reset.json().message, /If this account exists/);
  // Removing publisher status does not cause bootstrap to re-grant it on next login.
  await env.db.adminUser.update({
    where: { id: linked.id },
    data: { registryPublisher: false },
  });
  await login(ownerEmail);
  assert.equal(
    (await env.db.adminUser.findUniqueOrThrow({ where: { id: linked.id } }))
      .registryPublisher,
    false,
  );
  // Upstream deletion/recreation with the same email cannot inherit the previous identity.
  identities.delete(ownerIdentity.id);
  assert.equal(
    (
      await env.app.inject({
        method: "GET",
        url: "/auth/session",
        headers: owner,
      })
    ).statusCode,
    401,
  );
  const replacement = { ...ownerIdentity, id: randomUUID() };
  identities.set(replacement.id, replacement);
  const attempted = await env.app.inject({
    method: "POST",
    url: "/auth/login",
    headers,
    payload: { email: ownerEmail, password: "verified upstream password" },
  });
  assert.equal(attempted.statusCode, 401);
  assert.equal(
    await env.db.mutationReceipt.count({
      where: { id: "auth:bootstrap-owner" },
    }),
    1,
  );
});

test("SQL Editor installer creates an empty CMS, preserves records on replay, and is Prisma-compatible", async (t) => {
  const { default: pg } = await import("pg");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { repositoryRoot } = await import("@evolving/database");
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const schema = `ecms_test_${randomUUID().replaceAll("-", "")}`;
  assert.match(schema, /^ecms_test_[a-f0-9]{32}$/);
  t.after(async () => {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const source = await readFile(
    join(repositoryRoot, "deploy/supabase-install.sql"),
    "utf8",
  );
  const sql = source.replace(
    "SET LOCAL search_path = public;",
    `SET LOCAL search_path = "${schema}";`,
  );
  await admin.query(sql);
  const name = "preserved installer fixture";
  await admin.query(
    `INSERT INTO "${schema}"."Project" (id,name,slug,"updatedAt") VALUES ($1,$2,$3,now())`,
    [randomUUID(), name, "preserved-installer"],
  );
  await admin.query(sql);
  const result = await admin.query(`SELECT name FROM "${schema}"."Project"`);
  assert.equal(result.rows[0].name, name);
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schema);
  const deployed = await promisify(execFile)(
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
  assert.match(deployed.stdout, /No pending migrations/);
});


test("private deployment retains records and is inaccessible through the shared registry or another project", async (t) => {
  const env = await testEnvironment();
  t.after(env.cleanup);
  const platform = new Platform(env.db, env.storage);
  const a = await platform.saveProject({ name: "Private A", slug: "private-a" });
  const b = await platform.saveProject({ name: "Private B", slug: "private-b" });
  const bundle = await example("contact-manager");
  const installation = await platform.deployPrivate(a.id, bundle);
  const slug = installation.moduleVersion.module.slug;
  assert.ok(slug.startsWith("private-project-"));
  assert.equal((await platform.navigation(a.id)).length, 1);
  assert.equal((await platform.navigation(b.id)).length, 0);
  assert.equal((await platform.search({ q: "", limit: 100, offset: 0 })).some(m => m.slug === slug), false);
  await assert.rejects(() => platform.module(slug));
  await assert.rejects(() => platform.install(b.id, { slug, version: installation.moduleVersion.version, configuration: {} }));
  await assert.rejects(() => platform.publish(slug, installation.moduleVersion.version, { approved: true, checksum: installation.moduleVersion.checksum }));
  await platform.saveRecord(a.id, slug, "contacts", { fullName: "Test", email: "test@example.test", message: "Sample record", status: "new" });
  const again = await platform.deployPrivate(a.id, bundle);
  assert.equal(again.id, installation.id);
  const updatedBundle = { files: { ...bundle.files, "manifest.json": JSON.stringify({ ...JSON.parse(bundle.files["manifest.json"]), version: "2.0.1" }) } };
  const updated = await platform.deployPrivate(a.id, updatedBundle);
  assert.equal(updated.id, installation.id);
  assert.equal(updated.moduleVersion.version, "2.0.1");
  assert.equal((await platform.records(a.id, slug, "contacts", { page: 1, limit: 10, q: "", filters: {} })).total, 1);
  const rolledBack = await platform.update(a.id, installation.id, undefined, true);
  assert.equal(rolledBack.moduleVersion.version, installation.moduleVersion.version);
});
