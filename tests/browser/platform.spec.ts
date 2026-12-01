import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill("browser@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("ecms browser fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Workspace overview", exact: true }),
  ).toBeVisible();
}
test("authenticated admin sections and dynamic module navigation load without runtime errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page);
  for (const [path, title] of [
    ["/", "Workspace overview"],
    ["/projects", "Projects"],
    ["/registry", "Module registry"],
    ["/installed", "Installed modules"],
    ["/ai-integration", "AI integrations"],
    ["/settings", "Settings"],
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Services connected", { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("link", { name: "Contact Manager", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Pages", exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("internal module records can be searched and edited from the installed admin view", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("link", { name: "Contact Manager", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Contact inbox", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Example Contact", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("status", { exact: true }).selectOption("read");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "read", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Search records", { exact: true })
    .fill("Example Contact");
  await expect(
    page.getByRole("cell", { name: "Example Contact", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/admin-contact-inbox.png",
    fullPage: true,
  });
});
test("AI integration shows the remote URL and authenticates a human operation review", async ({
  page,
}) => {
  await login(page);
  await page.goto("/ai-integration");
  await expect(page.getByLabel("MCP server URL")).toHaveValue(
    "http://127.0.0.1:3001/mcp",
  );
  await page
    .getByRole("button", { name: "Review exact operation", exact: true })
    .click();
  await page
    .getByLabel("I approve this exact operation.", { exact: true })
    .check();
  await page
    .getByRole("button", { name: "Approve operation", exact: true })
    .click();
  await expect(page.getByText("APPROVED", { exact: true })).toBeVisible();
});
test("browser OAuth consent creates a scoped connection which can be revoked", async ({
  page,
  request,
}) => {
  await login(page);
  const registered = await request.post(
    "http://127.0.0.1:3001/oauth/register",
    {
      data: {
        client_name: "Browser remote connector",
        redirect_uris: ["https://client.example.test/callback"],
        token_endpoint_auth_method: "none",
      },
    },
  );
  expect(registered.status()).toBe(201);
  const client = await registered.json(),
    challenge = createHash("sha256").update("v".repeat(64)).digest("base64url");
  const authorize = await request.get(
    `http://127.0.0.1:3001/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "https://client.example.test/callback", resource: "http://127.0.0.1:3001/mcp", scope: "project:read modules:read", code_challenge: challenge, code_challenge_method: "S256", state: "browser-state" })}`,
    { maxRedirects: 0 },
  );
  expect(authorize.status()).toBe(302);
  await page.route("https://client.example.test/callback**", (route) =>
    route.fulfill({
      contentType: "text/plain",
      body: "OAuth callback received",
    }),
  );
  await page.goto(authorize.headers().location);
  await expect(
    page.getByRole("heading", { name: "Connect an AI client", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Authorize connection", exact: true })
    .click();
  await page.waitForURL("https://client.example.test/callback**");
  expect(new URL(page.url()).searchParams.get("code")).toBeTruthy();
  const tokens = await request.post("/oauth/token", {
    form: {
      grant_type: "authorization_code",
      client_id: client.client_id,
      resource: "http://127.0.0.1:3001/mcp",
      redirect_uri: "https://client.example.test/callback",
      code: new URL(page.url()).searchParams.get("code")!,
      code_verifier: "v".repeat(64),
    },
  });
  expect(tokens.status()).toBe(200);
  const { access_token } = await tokens.json();
  const headers = {
    Authorization: `Bearer ${access_token}`,
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-11-25",
  };
  const initialized = await request.post("/mcp", {
    headers,
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "browser-bridge-test", version: "1.0.0" },
      },
    },
  });
  expect(initialized.status()).toBe(200);
  expect((await initialized.json()).result.serverInfo.name).toBe(
    "evolving-cms",
  );
  const tools = await request.post("/mcp", {
    headers,
    data: { jsonrpc: "2.0", id: 2, method: "tools/list" },
  });
  expect(tools.status()).toBe(200);
  expect((await tools.json()).result.tools.length).toBeGreaterThan(0);
  const metadata = await request.get(
    "/.well-known/oauth-protected-resource/mcp",
  );
  expect((await metadata.json()).resource).toBe("http://127.0.0.1:3001/mcp");

  await page.goto("/ai-integration");
  await expect(
    page.getByRole("heading", {
      name: "Browser remote connector",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Revoke access", exact: true })
    .click();
  await expect(
    page.getByText("revoked / expired", { exact: true }),
  ).toBeVisible();
});
test("removed website builder routes and public runtime are unavailable", async ({
  page,
}) => {
  await login(page);
  const site = await page.goto("/site/browser-qa/contact");
  expect(site?.status()).toBe(404);
  const builder = await page.goto("/pages");
  expect(builder?.status()).toBe(404);
});
test("sign out revokes the browser session", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Admin sign in", exact: true }),
  ).toBeVisible();
});

test("project owner can assign and remove client access without a terminal", async ({
  page,
}) => {
  await login(page);
  await page.goto("/projects");
  await page
    .getByRole("link", { name: "Details", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Project access", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Member email", { exact: true })
    .fill("client@example.test");
  await page.getByLabel("Project role", { exact: true }).selectOption("EDITOR");
  await page
    .getByRole("button", { name: "Save project access", exact: true })
    .click();
  await expect(
    page.getByText("client@example.test · EDITOR", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Remove client@example.test", exact: true })
    .click();
  await expect(
    page.getByText("client@example.test · EDITOR", { exact: true }),
  ).toHaveCount(0);
});

test("invitation page clears token fragments and requires matching passwords", async ({
  page,
}) => {
  await page.goto(
    "/auth/confirm#access_token=test-invitation-token&refresh_token=test-refresh-token&type=invite",
  );
  await expect(
    page.getByRole("heading", { name: "Set your password", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await expect(page).toHaveURL("http://127.0.0.1:3001/auth/confirm");
  await page
    .getByLabel("New password", { exact: true })
    .fill("long new password one");
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill("long new password two");
  await page
    .getByRole("button", { name: "Save password and sign in", exact: true })
    .click();
  await expect(
    page.getByText("Passwords do not match", { exact: true }),
  ).toBeVisible();
});
