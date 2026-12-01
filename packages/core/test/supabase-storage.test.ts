import { test } from "node:test";
import assert from "node:assert/strict";
import { SupabaseStorage, canonicalBundle } from "../src/storage.js";

test("private immutable storage survives retries, conflicts and separate instances", async () => {
  const objects = new Map<string, string>();
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("apikey"), "sb_secret_test");
    assert.equal(headers.get("authorization"), null);
    assert.equal(init?.redirect, "error");
    const key = url.pathname.replace("/authenticated/", "/");
    if (init?.method === "POST") {
      assert.equal(headers.get("x-upsert"), "false");
      if (objects.has(key))
        return Response.json(
          { statusCode: "409", error: "Duplicate" },
          { status: 400 },
        );
      objects.set(key, String(init.body));
      return Response.json({ Key: key });
    }
    return objects.has(key)
      ? new Response(objects.get(key))
      : new Response(null, { status: 404 });
  };
  const first = new SupabaseStorage(
    "https://test.supabase.co",
    "sb_secret_test",
    "ecms-modules",
    request,
  );
  const second = new SupabaseStorage(
    "https://test.supabase.co",
    "sb_secret_test",
    "ecms-modules",
    request,
  );
  await Promise.all([
    first.putImmutable("registry/a.json", "content"),
    second.putImmutable("registry/a.json", "content"),
  ]);
  assert.equal(await second.read("registry/a.json"), "content");
  await assert.rejects(second.putImmutable("registry/a.json", "changed"), {
    code: "IMMUTABLE",
  });
  const bundle = { files: { "README.md": "test", "view.json": "{}" } };
  await first.materialize("projects/revision", bundle);
  assert.equal(
    await second.read("projects/revision/bundle.snapshot.json"),
    canonicalBundle(bundle),
  );
  assert.equal(objects.size, 2);
  await assert.rejects(first.read("../outside"));
  await assert.rejects(first.read("missing.json"), {
    code: "STORAGE_UNAVAILABLE",
  });
});

test("storage outages never masquerade as an existing object or a successful write", async () => {
  for (const status of [401, 403, 429, 500]) {
    const storage = new SupabaseStorage(
      "https://test.supabase.co",
      "sb_secret_test",
      "ecms-modules",
      async () => new Response(null, { status }),
    );
    await assert.rejects(storage.putImmutable("a.json", "{}"), {
      code: "STORAGE_UNAVAILABLE",
    });
  }
  assert.throws(
    () => new SupabaseStorage("http://test.supabase.co", "key", "ecms-modules"),
  );
});
