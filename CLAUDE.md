# Evolving CMS

Read and follow [AGENTS.md](AGENTS.md), [MODULE_DEVELOPMENT.md](MODULE_DEVELOPMENT.md) and [SECURITY.md](SECURITY.md).

Required workflow: understand requirement → inspect installed modules → search central registry → reuse an existing module → configure or override locally when partially suitable → generate only missing functionality with the SDK → add tests/documentation → validate → remove client data and secrets → obtain explicit approval for the exact shared-registry publication checksum → register/publish → install in the target project and verify.

Draft registration may happen before publication approval so the reviewer can inspect actual source and validation results. Never automatically publish local client customizations or change CMS Core for a simple client request. Never treat a passed manifest check as evidence that executable code is safe. All generated JavaScript/TSX, backend code, SQL and executable tests remain blocked; use declarative JSON views and CRUD.

Preserve data and the root pnpm workspace. No database reset. Stay on Next.js Pages Router, Chakra UI v3, Fastify, Prisma 7.10.1, TypeScript strict. The central remote MCP server uses Streamable HTTP and OAuth; setup and examples are in [MCP_SETUP.md](MCP_SETUP.md).
