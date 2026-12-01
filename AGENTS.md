# Evolving CMS – agent workflow

Reuse before generate. Use the Evolving CMS MCP tools when available; otherwise call the documented local Fastify API.

1. Understand the user's requirement and identify the server-authorized target project. AI integration is remote MCP only; never modify a public website.
2. List installed modules (`list_installed_modules`).
3. Search the central registry (`search_modules`) before generating functionality.
4. Reuse a suitable published module.
5. If partially suitable, configure it or create a project-local declarative view override.
6. Develop a new reusable module only if there is no suitable alternative.
7. Follow `MODULE_DEVELOPMENT.md` and the exported `@evolving/sdk` schemas. Do not change CMS Core for ordinary client features.
8. Include meaningful declarative tests and documentation.
9. Validate source, declarations, compatibility, dependencies, integrity and tests.
10. Remove all client-specific data and secrets before registration/publication.
11. Obtain explicit authenticated human approval through the admin for publication to the shared registry, identifying the exact version and checksum. Validation success or an AI-supplied boolean is not publication approval.
12. Register the reusable source as a draft and publish only with that approval. Draft registration may precede approval so the reviewer can inspect a concrete result.
13. Install in the intended project and verify the resulting navigation, component and data behavior.

Local configuration and overrides must never be automatically copied back to the central registry. Published source is immutable: increment SemVer for changes. Never execute downloaded shell, JavaScript tests, backend code, SQL migrations or package scripts. JSON declarations are the safe MVP execution path. Generated frontend code is also blocked in the admin-only architecture; `module:build` refuses execution. Use JSON admin declarations and internal collections.

Preserve all existing data. Add versioned Prisma migrations; never reset or drop the user's database. Automated integration/browser fixtures may create and remove only their own `ecms_test_<uuid>` schemas and temporary storage; scripted approval inside these isolated fixtures does not publish to the user's registry.

Use the root pnpm workspace. Stay with Next.js Pages Router, Chakra UI v3, Fastify, Prisma 7.10.1 and strict TypeScript. No Tailwind/shadcn, paid AI APIs or external embedding service. Read the nested `apps/admin/AGENTS.md` before frontend edits.

Validate changes with the relevant checks. Before a completed platform handoff run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm test:browser`, and `pnpm build`. PostgreSQL and browser tests require local network access. Keep verification limits explicit.
