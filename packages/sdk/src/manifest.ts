import { z } from "zod";

export const CORE_VERSION = "1.0.0";
export const PortSchema = z.coerce.number().int().min(1).max(65535);
export const SlugSchema = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const VersionSchema = z
  .string()
  .max(40)
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/);
export const SafePathSchema = z
  .string()
  .min(1)
  .max(240)
  .refine(
    (value) =>
      !value.includes("\\") &&
      !value.includes("\0") &&
      !value.includes(":") &&
      value
        .split("/")
        .every(
          (part) =>
            /^[a-zA-Z0-9_@.-]+$/.test(part) &&
            part !== "." &&
            part !== ".." &&
            !part.startsWith("."),
        ),
    "Use a relative path without hidden files or traversal",
  );
export const JsonObjectSchema = z.record(z.string().max(100), z.json());
export type JsonObject = z.infer<typeof JsonObjectSchema>;

// A bounded, JSON Schema compatible subset. No $ref, custom expressions or remote schemas.
export interface ConfigurationSchema {
  type: "object" | "string" | "number" | "integer" | "boolean" | "array";
  title?: string;
  description?: string;
  properties?: Record<string, ConfigurationSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: ConfigurationSchema;
  enum?: (string | number | boolean)[];
  default?: z.infer<ReturnType<typeof z.json>>;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  format?: "email" | "uri";
}
export const ConfigurationSchemaSchema: z.ZodType<ConfigurationSchema> = z.lazy(
  () =>
    z.strictObject({
      type: z.enum([
        "object",
        "string",
        "number",
        "integer",
        "boolean",
        "array",
      ]),
      title: z.string().max(100).optional(),
      description: z.string().max(1000).optional(),
      properties: z
        .record(
          z
            .string()
            .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
            .max(60),
          ConfigurationSchemaSchema,
        )
        .optional(),
      required: z.array(z.string().max(60)).max(50).optional(),
      additionalProperties: z.literal(false).optional(),
      items: ConfigurationSchemaSchema.optional(),
      enum: z
        .array(
          z.union([z.string().max(1000), z.number().finite(), z.boolean()]),
        )
        .max(100)
        .optional(),
      default: z.json().optional(),
      minLength: z.number().int().min(0).optional(),
      maxLength: z.number().int().min(0).max(100000).optional(),
      minimum: z.number().finite().optional(),
      maximum: z.number().finite().optional(),
      maxItems: z.number().int().min(0).max(1000).optional(),
      format: z.enum(["email", "uri"]).optional(),
    }),
);

export const ModuleManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  name: z.string().trim().min(1).max(100),
  slug: SlugSchema,
  version: VersionSchema,
  description: z.string().min(1).max(3000),
  type: z.enum(["FEATURE", "ADMIN", "INTEGRATION"]),
  tags: z.array(z.string().min(1).max(60)).max(30).default([]),
  capabilities: z.array(z.string().min(1).max(100)).max(30).default([]),
  dependencies: z.record(SlugSchema, z.string().max(100)).default({}),
  compatibility: z
    .strictObject({ core: z.string().max(100).default("^1.0.0") })
    .default({ core: "^1.0.0" }),
  permissions: z
    .array(z.enum(["data:read", "data:write"]))
    .max(3)
    .default([]),
  entrypoints: z
    .strictObject({
      admin: SafePathSchema.optional(),
      backend: SafePathSchema.optional(),
    })
    .default({}),
  adminPages: z
    .array(
      z.strictObject({
        title: z.string().min(1).max(100),
        path: SlugSchema,
        component: SafePathSchema,
      }),
    )
    .max(20)
    .default([]),
  configurationSchema: ConfigurationSchemaSchema.default({
    type: "object",
    properties: {},
    additionalProperties: false,
  }),
  defaultConfiguration: JsonObjectSchema.default({}),
  migrations: z.array(SafePathSchema).max(20).default([]),
  tests: z.array(SafePathSchema).max(20).default([]),
});
export type ModuleManifest = z.infer<typeof ModuleManifestSchema>;
export const defineModule = (input: z.input<typeof ModuleManifestSchema>) =>
  ModuleManifestSchema.parse(input);
export const validateManifest = (input: unknown) =>
  ModuleManifestSchema.safeParse(input);

const NodePropertiesSchema = z.strictObject({
  text: z.string().max(10000).optional(),
  title: z.string().max(300).optional(),
  label: z.string().max(100).optional(),
  name: z
    .string()
    .max(60)
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
    .optional(),
  value: z.union([z.string().max(10000), z.number().finite()]).optional(),
  href: z
    .string()
    .max(2000)
    .refine(
      (value) => /^(https?:\/\/|\/(?!\/)|mailto:|#)/.test(value),
      "Unsafe link",
    )
    .optional(),
  inputType: z.enum(["text", "email", "textarea", "number"]).optional(),
  required: z.boolean().optional(),
  options: z.array(z.string().max(100)).max(50).optional(),
  columns: z.array(z.string().max(60)).max(20).optional(),
  collection: SlugSchema.optional(),
  dataSource: SlugSchema.optional(),
  aggregation: z.enum(["count", "sum"]).optional(),
  valueField: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
    .max(60)
    .optional(),
  items: z
    .array(
      z.record(
        z.string().max(60),
        z.union([z.string().max(3000), z.number().finite()]),
      ),
    )
    .max(100)
    .optional(),
  configKey: z.string().max(60).optional(),
});
export interface ViewNode {
  kind:
    | "Heading"
    | "Text"
    | "Card"
    | "Stack"
    | "Grid"
    | "Table"
    | "Form"
    | "Input"
    | "Select"
    | "Button"
    | "Stat"
    | "Chart"
    | "EmptyState";
  props: z.infer<typeof NodePropertiesSchema>;
  children: ViewNode[];
}
export const ViewNodeSchema: z.ZodType<ViewNode> = z.lazy(() =>
  z.strictObject({
    kind: z.enum([
      "Heading",
      "Text",
      "Card",
      "Stack",
      "Grid",
      "Table",
      "Form",
      "Input",
      "Select",
      "Button",
      "Stat",
      "Chart",
      "EmptyState",
    ]),
    props: NodePropertiesSchema.default({}),
    children: z.array(ViewNodeSchema).max(50).default([]),
  }),
);
export const BackendSchema = z.strictObject({
  collections: z
    .record(
      SlugSchema,
      z.strictObject({
        schema: ConfigurationSchemaSchema,
        searchable: z.array(z.string().max(60)).max(20).default([]),
      }),
    )
    .refine(
      (value) => Object.keys(value).length <= 20,
      "Maximum 20 collections",
    ),
});
export type BackendDeclaration = z.infer<typeof BackendSchema>;
export const ModuleTestSchema = z.strictObject({
  name: z.string().min(1).max(200),
  target: z.enum(["configuration", "collection"]),
  collection: SlugSchema.optional(),
  input: JsonObjectSchema,
  valid: z.boolean(),
});
export const TestSuiteSchema = z.array(ModuleTestSchema).min(1).max(100);
export const ModuleBundleSchema = z.strictObject({
  files: z
    .record(SafePathSchema, z.string().max(131072))
    .refine((files) => Object.keys(files).length <= 100, "Maximum 100 files"),
});
export type ModuleBundle = z.infer<typeof ModuleBundleSchema>;
export const ProjectInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  slug: SlugSchema,
  description: z.string().max(3000).optional(),
});
/** Validate the documented schema subset without executing generated JavaScript. */
export function validateConfiguration(
  schema: ConfigurationSchema,
  input: unknown,
  path = "$",
  depth = 0,
): string[] {
  if (depth > 16) return [`${path}: maximum nesting exceeded`];
  const issues: string[] = [];
  if (schema.enum && !schema.enum.includes(input as string))
    issues.push(`${path}: expected one of ${schema.enum.join(", ")}`);
  if (schema.type === "object") {
    if (!input || typeof input !== "object" || Array.isArray(input))
      return [`${path}: expected object`];
    const data = input as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (data[key] === undefined) issues.push(`${path}.${key}: required`);
    for (const [key, value] of Object.entries(data)) {
      const property = Object.hasOwn(schema.properties ?? {}, key)
        ? schema.properties?.[key]
        : undefined;
      if (!property) issues.push(`${path}.${key}: unknown property`);
      else
        issues.push(
          ...validateConfiguration(
            property,
            value,
            `${path}.${key}`,
            depth + 1,
          ),
        );
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(input)) return [`${path}: expected array`];
    if (input.length > (schema.maxItems ?? 100))
      issues.push(`${path}: too many items`);
    if (schema.items)
      input.forEach((value, i) =>
        issues.push(
          ...validateConfiguration(
            schema.items!,
            value,
            `${path}[${i}]`,
            depth + 1,
          ),
        ),
      );
  } else if (schema.type === "string") {
    if (typeof input !== "string") return [`${path}: expected string`];
    if (
      input.length < (schema.minLength ?? 0) ||
      input.length > (schema.maxLength ?? 10000)
    )
      issues.push(`${path}: invalid length`);
    if (schema.format === "email" && !z.email().safeParse(input).success)
      issues.push(`${path}: invalid email`);
    if (
      schema.format === "uri" &&
      !/^(https?:\/\/|\/(?!\/)|mailto:|#)/.test(input)
    )
      issues.push(`${path}: unsafe URI`);
  } else if (schema.type === "number" || schema.type === "integer") {
    if (
      typeof input !== "number" ||
      !Number.isFinite(input) ||
      (schema.type === "integer" && !Number.isInteger(input))
    )
      return [`${path}: expected ${schema.type}`];
    if (
      input < (schema.minimum ?? -Infinity) ||
      input > (schema.maximum ?? Infinity)
    )
      issues.push(`${path}: out of range`);
  } else if (typeof input !== "boolean")
    issues.push(`${path}: expected boolean`);
  return issues;
}
