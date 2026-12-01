import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SupabaseIdentityProvider } from "../../../apps/api/src/supabase-auth.js";

const user = () => ({
  id: randomUUID(),
  email: "user@example.test",
  aud: "authenticated",
  email_confirmed_at: new Date().toISOString(),
  app_metadata: {},
  user_metadata: { role: "OWNER", registryPublisher: true },
  created_at: new Date().toISOString(),
});
const token = (u: ReturnType<typeof user>) => ({
  access_token: "opaque-upstream-token",
  refresh_token: "opaque-refresh-token",
  token_type: "bearer",
  expires_in: 3600,
  user: u,
});

test("Supabase SDK identity bridge uses isolated server clients and verifies confirmed identities", async () => {
  const u = user();
  const calls: string[] = [];
  const request: typeof fetch = async (input, init) => {
    calls.push(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("apikey"), "sb_secret_test");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.email, u.email);
      assert.equal(body.password, "provided password");
      return Response.json(token(u));
    }
    return Response.json({ user: u });
  };
  const provider = new SupabaseIdentityProvider(
    "https://test.supabase.co",
    "sb_secret_test",
    request,
  );
  assert.deepEqual(await provider.signIn(u.email, "provided password"), {
    id: u.id,
    email: u.email,
  });
  assert.deepEqual(await provider.user(u.id), { id: u.id, email: u.email });
  assert.ok(calls.some((url) => url.includes("/token?grant_type=password")));
  assert.ok(calls.some((url) => url.endsWith(`/admin/users/${u.id}`)));
});

test("unconfirmed, banned, anonymous and MFA accounts fail closed", async () => {
  for (const patch of [
    { email_confirmed_at: undefined },
    { banned_until: "2999-01-01T00:00:00Z" },
    { is_anonymous: true },
    { deleted_at: new Date().toISOString() },
    {
      factors: [{ id: randomUUID(), status: "verified", factor_type: "totp" }],
    },
  ]) {
    const u = { ...user(), ...patch };
    const provider = new SupabaseIdentityProvider(
      "https://test.supabase.co",
      "sb_secret_test",
      async () => Response.json(token(u as ReturnType<typeof user>)),
    );
    await assert.rejects(provider.signIn(u.email, "provided password"), {
      code: "LOGIN_FAILED",
    });
  }
});

test("upstream password errors, deletion and outages are safely distinguished", async () => {
  for (const [status, code, expected] of [
    [400, "invalid_credentials", "LOGIN_FAILED"],
    [429, "over_request_rate_limit", "LOGIN_RATE_LIMITED"],
    [503, "unexpected_failure", "IDENTITY_UNAVAILABLE"],
  ] as const) {
    const provider = new SupabaseIdentityProvider(
      "https://test.supabase.co",
      "sb_secret_test",
      async () =>
        Response.json(
          { code, message: "private upstream details" },
          { status },
        ),
    );
    await assert.rejects(
      provider.signIn("user@example.test", "provided password"),
      {
        code: expected,
      },
    );
  }
  const deleted = new SupabaseIdentityProvider(
    "https://test.supabase.co",
    "sb_secret_test",
    async () =>
      Response.json(
        { code: "user_not_found", message: "User not found" },
        { status: 404 },
      ),
  );
  assert.equal(await deleted.user(randomUUID()), null);
});

test("invitation/password completion uses verified user API and reset email redirects to the CMS", async () => {
  const u = user();
  const jwt = `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ sub: u.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.${Buffer.from("test-signature").toString("base64url")}`;
  let passwordUpdated = false,
    resetRequested = false;
  const provider = new SupabaseIdentityProvider(
    "https://test.supabase.co",
    "sb_secret_test",
    async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth/v1/user" && init?.method === "PUT") {
        assert.equal(
          new Headers(init.headers).get("authorization"),
          `Bearer ${jwt}`,
        );
        assert.equal(
          JSON.parse(String(init.body)).password,
          "new long password for account",
        );
        passwordUpdated = true;
      } else if (url.pathname === "/auth/v1/recover") {
        assert.equal(
          url.searchParams.get("redirect_to"),
          "https://cms.example.test/auth/confirm",
        );
        assert.equal(JSON.parse(String(init?.body)).email, u.email);
        resetRequested = true;
        return Response.json({});
      }
      return Response.json({ user: u });
    },
  );
  assert.deepEqual(
    await provider.completePassword(
      jwt,
      "refresh-token",
      "new long password for account",
    ),
    { id: u.id, email: u.email },
  );
  assert.equal(passwordUpdated, true);
  await provider.resetPassword(
    u.email,
    "https://cms.example.test/auth/confirm",
  );
  assert.equal(resetRequested, true);
});
