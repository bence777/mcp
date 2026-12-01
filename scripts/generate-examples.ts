import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  defineModule,
  type ConfigurationSchema,
  type ViewNode,
} from "@evolving/sdk";
const node = (
  kind: ViewNode["kind"],
  props: ViewNode["props"] = {},
  children: ViewNode[] = [],
): ViewNode => ({ kind, props, children });
const text = (defaultValue: string, minLength = 1): ConfigurationSchema => ({
  type: "string",
  minLength,
  maxLength: 3000,
  default: defaultValue,
});
const object = (
  properties: Record<string, ConfigurationSchema>,
  required: string[] = Object.keys(properties),
): ConfigurationSchema => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
async function save(
  slug: string,
  name: string,
  description: string,
  schema: ConfigurationSchema,
  defaults: Record<string, unknown>,
  view: ViewNode,
  options: {
    backend?: unknown;
    admin?: ViewNode;
    tests?: unknown[];
    type?: "FEATURE" | "ADMIN";
    tags?: string[];
  } = {},
) {
  const manifest = defineModule({
    schemaVersion: 1,
    name,
    slug,
    description,
    version: "2.0.0",
    type: options.type ?? "ADMIN",
    tags: options.tags ?? ["admin"],
    capabilities: [description],
    compatibility: { core: "^1.0.0" },
    entrypoints: {
      admin: "admin/page.json",
      ...(options.backend ? { backend: "backend/collections.json" } : {}),
    },
    permissions: options.backend ? ["data:read", "data:write"] : [],
    adminPages: [
      { title: name, path: "workspace", component: "admin/page.json" },
    ],
    configurationSchema: schema,
    defaultConfiguration: defaults as Record<string, string>,
    tests: ["tests/validation.json"],
  });
  const files: Record<string, unknown> = {
    "manifest.json": manifest,
    "admin/page.json": options.admin ?? view,
    "tests/validation.json": [
      {
        name: "Default configuration is valid",
        target: "configuration",
        input: defaults,
        valid: true,
      },
      {
        name: "Unknown configuration is rejected",
        target: "configuration",
        input: { unknown: true },
        valid: false,
      },
      ...(options.tests ?? []),
    ],
  };
  if (options.backend) files["backend/collections.json"] = options.backend;
  if (options.admin) files["admin/page.json"] = options.admin;
  const directory = resolve("modules/examples", slug);
  for (const [path, data] of Object.entries(files)) {
    await mkdir(resolve(directory, path, ".."), { recursive: true });
    await writeFile(
      resolve(directory, path),
      JSON.stringify(data, null, 2) + "\n",
    );
  }
  await writeFile(
    resolve(directory, "README.md"),
    `# ${name}\n\n${description}\n\nCreated with @evolving/sdk defineModule; no core changes. Manifest schemaVersion 1.\n\n## Configuration\n\nSee manifest.json configurationSchema and defaultConfiguration. Project configuration and declarative overrides stay local.\n\n## Lifecycle\n\nRegister using pnpm module:register modules/examples/${slug}. Validate the returned checksum. Publishing requires explicit human approval. Install via the registry or MCP. Local JSON view overrides affect only the selected installation.\n\n## Tests\n\nTests in tests/validation.json are declarative input validation cases. They run without executing module JavaScript.\n${options.backend ? "\n## Data\n\nThe contacts collection is scoped by project and module. Only authenticated administration operations are allowed. The dynamic inbox supports search, status filtering, edits and deletion. Uninstall retains records for subsequent reinstall; no SQL is run.\n" : ""}`,
  );
}
const contactSchema = object(
  {
    fullName: text(""),
    email: { type: "string", format: "email", maxLength: 254 },
    message: { type: "string", minLength: 5, maxLength: 5000 },
    status: { type: "string", enum: ["new", "read", "resolved"] },
    note: { type: "string", maxLength: 3000 },
  },
  ["fullName", "email", "message", "status"],
);
await save(
  "contact-manager",
  "Contact Manager",
  "Internal contact management with isolated records, search and status management.",
  object({
    title: text("Let's talk"),
    description: text("Have a project in mind? Send us a message."),
    successMessage: text("Thanks. Your message has been received."),
  }),
  {
    title: "Let's talk",
    description: "Have a project in mind? Send us a message.",
    successMessage: "Thanks. Your message has been received.",
  },
  node("Card", {}, [
    node("Heading", { configKey: "title" }),
    node("Text", { configKey: "description" }),
    node("Form", { collection: "contacts", label: "Send message" }, [
      node("Input", { name: "fullName", label: "Full name", required: true }),
      node("Input", {
        name: "email",
        label: "Email",
        inputType: "email",
        required: true,
      }),
      node("Input", {
        name: "message",
        label: "Message",
        inputType: "textarea",
        required: true,
      }),
    ]),
  ]),
  {
    type: "FEATURE",
    tags: ["contact", "form", "crm", "inbox"],
    backend: {
      collections: {
        contacts: {
          schema: contactSchema,
          searchable: ["fullName", "email", "message"],
        },
      },
    },
    admin: node("Stack", {}, [
      node("Heading", { text: "Contact inbox" }),
      node("Text", {
        text: "Manage internal contacts for this project.",
      }),
      node("Stat", { title: "Total submissions", collection: "contacts" }),
      node("Table", {
        collection: "contacts",
        columns: ["fullName", "email", "message", "status"],
      }),
    ]),
    tests: [
      {
        name: "Valid contact accepted",
        target: "collection",
        collection: "contacts",
        input: {
          fullName: "Example Visitor",
          email: "visitor@example.test",
          message: "A local test message",
          status: "new",
        },
        valid: true,
      },
      {
        name: "Invalid email rejected",
        target: "collection",
        collection: "contacts",
        input: {
          fullName: "Visitor",
          email: "invalid",
          message: "Test message",
          status: "new",
        },
        valid: false,
      },
      {
        name: "Invalid status rejected",
        target: "collection",
        collection: "contacts",
        input: {
          fullName: "Visitor",
          email: "visitor@example.test",
          message: "Test message",
          status: "admin",
        },
        valid: false,
      },
    ],
  },
);
await save(
  "hero",
  "Admin introduction",
  "An internal dashboard introduction with heading and supporting copy.",
  object({
    title: text("Your administration workspace."),
    description: text("Internal tools, ready to evolve."),
  }),
  {
    title: "Your administration workspace.",
    description: "Internal tools, ready to evolve.",
  },
  node("Stack", {}, [
    node("Heading", { configKey: "title" }),
    node("Text", { configKey: "description" }),
  ]),
);
await save(
  "rich-text",
  "Rich text",
  "Safe formatted text with paragraphs, headings and emphasis; raw HTML is never executed.",
  object({ text: text("Write your story here.") }),
  { text: "Write your story here." },
  node("Text", { configKey: "text" }),
);
await save(
  "cta",
  "Admin quick link",
  "A configurable internal quick link for administrators.",
  object({
    title: text("Ready to get started?"),
    label: text("Open modules"),
    href: { type: "string", format: "uri", default: "/installed" },
  }),
  {
    title: "Ready to get started?",
    label: "Open modules",
    href: "/installed",
  },
  node("Card", {}, [
    node("Heading", { configKey: "title" }),
    node("Button", { configKey: "label", href: "/installed" }),
  ]),
);
const items = {
  type: "array" as const,
  maxItems: 30,
  items: object({ title: text(""), text: text("") }),
};
await save(
  "card-grid",
  "Card grid",
  "A responsive collection of internal dashboard cards.",
  object({ items }),
  {
    items: [
      { title: "Modular by design", text: "Add what your project needs." },
    ],
  },
  node("Grid", { configKey: "items" }),
);
await save(
  "faq",
  "FAQ",
  "Frequently asked questions and answers.",
  object({ title: text("Frequently asked questions"), items }),
  {
    title: "Frequently asked questions",
    items: [
      {
        title: "How does it work?",
        text: "Install reusable modules and configure them for your project.",
      },
    ],
  },
  node("Stack", {}, [
    node("Heading", { configKey: "title" }),
    node("Grid", { configKey: "items" }),
  ]),
);
await save(
  "announcement",
  "Announcement",
  "A simple reusable notice authored with the public SDK.",
  object({ message: text("Welcome to your admin workspace.") }),
  { message: "Welcome to your admin workspace." },
  node("Card", {}, [node("Text", { configKey: "message" })]),
  { tags: ["notice", "announcement", "sdk-example"] },
);
console.log("Generated seven SDK-based example modules.");
