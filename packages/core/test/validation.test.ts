import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ModuleManifestSchema,
  SafePathSchema,
  validateConfiguration,
  type ModuleBundle,
} from "@evolving/sdk";
import { bundleChecksum, LocalStorage, validateBundle } from "../src/index.js";
import { example } from "../../../tests/helpers.js";

test("all seven admin reference modules pass source validation and declarative tests", async () => {
  for (const slug of [
    "contact-manager",
    "hero",
    "rich-text",
    "cta",
    "card-grid",
    "faq",
    "announcement",
  ]) {
    const report = validateBundle(await example(slug));
    assert.equal(
      report.valid,
      true,
      `${slug}: ${JSON.stringify(report.issues)}`,
    );
    assert.equal(report.execution, "DECLARATIVE");
    assert.ok(report.tests.length >= 2);
    assert.ok(report.tests.every((t) => t.passed));
  }
});
test("paths reject traversal, hidden files, Windows paths and nulls", () => {
  for (const path of [
    "../secret",
    "/tmp/file",
    "a/../file",
    "a//b",
    "C:\\private",
    "a\\b",
    "a\0b",
    ".env",
    "a/.git/config",
  ])
    assert.equal(SafePathSchema.safeParse(path).success, false, path);
  assert.equal(SafePathSchema.safeParse("components/view.json").success, true);
});
test("schema validates nested data, URI schemes, email, enum and unknown fields", () => {
  const schema = {
    type: "object" as const,
    required: ["email", "url", "status"],
    properties: {
      email: { type: "string" as const, format: "email" as const },
      url: { type: "string" as const, format: "uri" as const },
      status: { type: "string" as const, enum: ["new", "read"] },
    },
  };
  assert.deepEqual(
    validateConfiguration(schema, {
      email: "visitor@example.test",
      url: "https://example.test",
      status: "new",
    }),
    [],
  );
  assert.ok(
    validateConfiguration(schema, {
      email: "wrong",
      url: "javascript:alert(1)",
      status: "owner",
      hidden: true,
    }).length >= 4,
  );
});
test("bundle integrity is order independent and detects any source change", async () => {
  const bundle = await example("hero"),
    reversed = {
      files: Object.fromEntries(Object.entries(bundle.files).reverse()),
    };
  assert.equal(bundleChecksum(bundle), bundleChecksum(reversed));
  reversed.files["README.md"] += "tamper";
  assert.notEqual(bundleChecksum(bundle), bundleChecksum(reversed));
});
test("source validation blocks leaked credentials, forbidden files, unsafe links, missing entrypoints and oversized content", async () => {
  const base = await example("hero");
  const cases: ModuleBundle[] = [
    { files: { ...base.files, "secret.key": "private" } },
    {
      files: {
        ...base.files,
        "credentials.json": '{"password":"very-private-password-value"}',
      },
    },
    { files: { ...base.files, "leak.md": "-----BEGIN PRIVATE KEY-----" } },
    { files: { ...base.files, "huge.md": "x".repeat(131073) } },
    {
      files: {
        ...base.files,
        "admin/page.json":
          '{"kind":"Button","props":{"href":"javascript:alert(1)"},"children":[]}',
      },
    },
    {
      files: {
        ...base.files,
        "manifest.json": JSON.stringify({
          ...JSON.parse(base.files["manifest.json"]),
          entrypoints: { admin: "missing.json" },
        }),
      },
    },
  ];
  for (const bundle of cases) assert.equal(validateBundle(bundle).valid, false);
});
test("executable frontend and arbitrary test source are blocked and never executed", async () => {
  const base = await example("hero"),
    manifest = JSON.parse(base.files["manifest.json"]);
  manifest.entrypoints.admin = "admin/view.tsx";
  manifest.tests.push("tests/host.test.ts");
  base.files["components/view.tsx"] =
    'throw new Error("This source must never execute"); export default function View(){ return null; }';
  base.files["tests/host.test.ts"] =
    'throw new Error("No execution permitted");';
  base.files["manifest.json"] = JSON.stringify(manifest);
  const report = validateBundle(base);
  assert.equal(report.valid, false);
  assert.equal(report.execution, "BLOCKED");
  assert.ok(report.warnings.some((warning) => warning.includes("refused")));
});
test("manifest rejects unknown properties and unsupported SQL migrations", async () => {
  const bundle = await example("hero"),
    manifest = JSON.parse(bundle.files["manifest.json"]);
  assert.equal(
    ModuleManifestSchema.safeParse({ ...manifest, unsafe: true }).success,
    false,
  );
  manifest.migrations = ["migrations/001.sql"];
  bundle.files["manifest.json"] = JSON.stringify(manifest);
  bundle.files["migrations/001.sql"] = "DROP TABLE anything;";
  assert.equal(validateBundle(bundle).valid, false);
});
test("local storage preserves immutable data and refuses symlink roots and descendants", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "evolving-storage-"));
  try {
    const storage = new LocalStorage(join(temporary, "safe"));
    await storage.putImmutable("registry/test.json", "original");
    await storage.putImmutable("registry/test.json", "original");
    await assert.rejects(
      storage.putImmutable("registry/test.json", "changed"),
      /immutable/,
    );
    assert.equal(await storage.read("registry/test.json"), "original");
    await assert.rejects(storage.read("../outside"));
    await mkdir(join(temporary, "outside"));
    await symlink(
      join(temporary, "outside"),
      join(temporary, "safe", "linked"),
    );
    await assert.rejects(
      storage.putImmutable("linked/secret.json", "blocked"),
      /Symlinks/,
    );
    await symlink(join(temporary, "outside"), join(temporary, "linked-root"));
    await assert.rejects(
      new LocalStorage(join(temporary, "linked-root")).putImmutable(
        "file.json",
        "blocked",
      ),
      /symlink/,
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("concurrent immutable writes never replace a winning writer's content", async () => {
  const directory = await mkdtemp(join(tmpdir(), "evolving-concurrent-"));
  try {
    const storage = new LocalStorage(directory);
    const results = await Promise.allSettled([
      storage.putImmutable("registry/object.json", "one"),
      storage.putImmutable("registry/object.json", "two"),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      results.filter((result) => result.status === "rejected").length,
      1,
    );
    assert.ok(
      ["one", "two"].includes(await storage.read("registry/object.json")),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("failed materialization exposes no partial revision and can be retried", async () => {
  const directory = await mkdtemp(join(tmpdir(), "evolving-staging-"));
  class FailingStorage extends LocalStorage {
    writes = 0;
    override async putImmutable(key: string, content: string) {
      if (++this.writes === 2) throw new Error("Storage interrupted");
      return super.putImmutable(key, content);
    }
  }
  try {
    const storage = new FailingStorage(directory),
      bundle = { files: { "one.json": "{}", "two.json": "{}" } };
    await assert.rejects(
      storage.materialize("projects/test/revision", bundle),
      /interrupted/,
    );
    await assert.rejects(storage.read("projects/test/revision/one.json"));
    await storage.materialize("projects/test/revision", bundle);
    assert.equal(await storage.read("projects/test/revision/one.json"), "{}");
    assert.equal(await storage.read("projects/test/revision/two.json"), "{}");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
