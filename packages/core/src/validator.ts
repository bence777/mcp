import { extname } from "node:path";
import semver from "semver";
import {
  BackendSchema,
  CORE_VERSION,
  ModuleBundleSchema,
  ModuleManifestSchema,
  TestSuiteSchema,
  ViewNodeSchema,
  validateConfiguration,
  type ModuleBundle,
  type ModuleManifest,
  type ConfigurationSchema,
} from "@evolving/sdk";
import { bundleChecksum } from "./storage.js";
import { AppError } from "./errors.js";

export interface ValidationReport {
  valid: boolean;
  checksum: string;
  issues: string[];
  warnings: string[];
  execution: "DECLARATIVE" | "BLOCKED";
  tests: { name: string; passed: boolean; issues: string[] }[];
}
const forbidden =
  /(?:^|\/)(?:node_modules|\.git|\.env|credentials|id_rsa|id_ed25519)(?:[./]|$)|\.(?:pem|key|p12|pfx|exe|dll|so|dylib|zip|tar|gz)$/i;
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/,
  /(?:postgres(?:ql)?|mysql):\/\/[^\s:]+:[^\s@]+@/i,
  /(?:api[_-]?key|secret|password|token)\s*[=:]\s*["'][A-Za-z0-9_+/=-]{12,}["']/i,
];
function checkDepth(input: unknown, max = 16, depth = 0): boolean {
  if (depth > max) return false;
  return (
    !input ||
    typeof input !== "object" ||
    Object.values(input).every((child) => checkDepth(child, max, depth + 1))
  );
}
export function parseJson(content: string, file: string): unknown {
  try {
    const data: unknown = JSON.parse(content);
    if (!checkDepth(data, 24)) throw new Error("Maximum JSON depth exceeded");
    if (/"(?:__proto__|prototype|constructor)"\s*:/.test(content))
      throw new Error("Reserved property name");
    return data;
  } catch (error) {
    throw new AppError(
      422,
      "INVALID_JSON",
      `Invalid JSON in ${file}: ${(error as Error).message}`,
    );
  }
}
export function isDeclarativeAdminManifest(input: unknown): boolean {
  const parsed = ModuleManifestSchema.safeParse(input);
  return (
    parsed.success &&
    parsed.data.adminPages.length > 0 &&
    !parsed.data.migrations.length &&
    Object.values(parsed.data.entrypoints).every((path) =>
      path.endsWith(".json"),
    ) &&
    parsed.data.adminPages.every((page) => page.component.endsWith(".json"))
  );
}
export function getManifest(bundle: ModuleBundle): ModuleManifest {
  return ModuleManifestSchema.parse(
    parseJson(bundle.files["manifest.json"] ?? "", "manifest.json"),
  );
}
export function validateBundle(input: unknown): ValidationReport {
  const issues: string[] = [],
    warnings: string[] = [];
  const tests: ValidationReport["tests"] = [];
  const parsed = ModuleBundleSchema.safeParse(input);
  if (!parsed.success)
    return {
      valid: false,
      checksum: "",
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      ),
      warnings,
      execution: "BLOCKED",
      tests,
    };
  const bundle = parsed.data;
  let manifest: ModuleManifest;
  try {
    manifest = getManifest(bundle);
  } catch (error) {
    return {
      valid: false,
      checksum: bundleChecksum(bundle),
      issues: [(error as Error).message],
      warnings,
      execution: "BLOCKED",
      tests,
    };
  }
  const digest = bundleChecksum(bundle);
  const code =
    Object.values(manifest.entrypoints).some(
      (path) => path && !path.endsWith(".json"),
    ) || manifest.adminPages.some((page) => !page.component.endsWith(".json"));
  const execution = code ? "BLOCKED" : "DECLARATIVE";
  if (code)
    issues.push("Executable modules are blocked; use declarative admin JSON");
  if (!manifest.adminPages.length)
    issues.push("At least one admin page is required");
  if (Buffer.byteLength(JSON.stringify(bundle)) > 2 * 1024 * 1024)
    issues.push("Bundle exceeds 2 MiB");
  for (const [file, content] of Object.entries(bundle.files)) {
    if (forbidden.test(file) || ![".json", ".md"].includes(extname(file)))
      issues.push(`Forbidden file: ${file}`);
    if (Buffer.byteLength(content) > 131072)
      issues.push(`File exceeds 128 KiB: ${file}`);
    if (content.includes("\0")) issues.push(`Binary content: ${file}`);
    if (secretPatterns.some((pattern) => pattern.test(content)))
      issues.push(`Possible secret in ${file}; remove it before registration`);
    if (file === "bundle.snapshot.json")
      issues.push("Reserved file name: bundle.snapshot.json");
  }
  if (!semver.valid(manifest.version)) issues.push("Invalid SemVer version");
  if (
    !semver.validRange(manifest.compatibility.core) ||
    !semver.satisfies(CORE_VERSION, manifest.compatibility.core)
  )
    issues.push(`Incompatible with core ${CORE_VERSION}`);
  for (const [slug, range] of Object.entries(manifest.dependencies)) {
    if (!semver.validRange(range))
      issues.push(`Invalid dependency range: ${slug}`);
    if (slug === manifest.slug) issues.push("Self dependencies are forbidden");
  }
  if (!bundle.files["README.md"]?.trim()) issues.push("README.md is required");
  const entrypoints = [
    ...Object.entries(manifest.entrypoints).map(([kind, path]) => ({
      kind,
      path,
    })),
    ...manifest.adminPages.map((page) => ({
      kind: "admin",
      path: page.component,
    })),
  ];
  for (const { kind, path } of entrypoints) {
    if (!path || !Object.hasOwn(bundle.files, path)) {
      issues.push(`Missing ${kind} entrypoint: ${path}`);
      continue;
    }
    if (path.endsWith(".json")) {
      try {
        const data = parseJson(bundle.files[path], path);
        if (kind === "backend") {
          const backend = BackendSchema.parse(data);
          for (const [name, collection] of Object.entries(
            backend.collections,
          )) {
            if (collection.schema.type !== "object")
              issues.push(`${name}: record schema must be object`);
            for (const key of collection.searchable)
              if (!Object.hasOwn(collection.schema.properties ?? {}, key))
                issues.push(`${name}: unknown searchable field ${key}`);
          }
        } else ViewNodeSchema.parse(data);
      } catch (error) {
        issues.push(`${path}: ${(error as Error).message}`);
      }
    } else
      warnings.push(
        `${path}: execution requires explicit local developer review and a frontend rebuild; backend code is blocked`,
      );
  }
  if (manifest.configurationSchema.type !== "object")
    issues.push("Configuration schema must be object");
  issues.push(
    ...validateConfiguration(
      manifest.configurationSchema,
      manifest.defaultConfiguration,
    ),
  );
  if (manifest.migrations.length)
    issues.push(
      "Automatic SQL migrations are not supported; use declarative collections",
    );
  if (
    new Set(manifest.adminPages.map((page) => page.path)).size !==
    manifest.adminPages.length
  )
    issues.push("Duplicate admin page paths");
  for (const file of manifest.tests) {
    if (!Object.hasOwn(bundle.files, file)) {
      issues.push(`Missing test: ${file}`);
      continue;
    }
    if (!file.endsWith(".json")) {
      warnings.push(`Untrusted code test refused: ${file}`);
      continue;
    }
    try {
      const suite = TestSuiteSchema.parse(parseJson(bundle.files[file], file));
      for (const test of suite) {
        let schema: ConfigurationSchema | undefined =
          manifest.configurationSchema;
        if (test.target === "collection") {
          const backendPath = manifest.entrypoints.backend;
          schema = backendPath?.endsWith(".json")
            ? BackendSchema.parse(
                parseJson(bundle.files[backendPath], backendPath),
              ).collections[test.collection ?? ""]?.schema
            : undefined;
        }
        const errors = schema
          ? validateConfiguration(schema, test.input)
          : ["Unknown collection"];
        const passed = !!schema && (errors.length === 0) === test.valid;
        tests.push({
          name: test.name,
          passed,
          issues: passed
            ? []
            : errors.length
              ? errors
              : ["Expected invalid input"],
        });
      }
    } catch (error) {
      issues.push(`Invalid test suite ${file}: ${(error as Error).message}`);
    }
  }
  if (!tests.length) issues.push("At least one declarative test is required");
  if (tests.some((test) => !test.passed)) issues.push("Module tests failed");
  warnings.push(
    "Static validation and secret scanning do not establish code safety. Permissions are enforced only for declarative data operations.",
  );
  return {
    valid: !issues.length,
    checksum: digest,
    issues,
    warnings,
    execution,
    tests,
  };
}
export function requireValidBundle(bundle: ModuleBundle) {
  const report = validateBundle(bundle);
  if (!report.valid)
    throw new AppError(
      422,
      "INVALID_MODULE",
      "Module validation failed",
      report,
    );
  return report;
}
