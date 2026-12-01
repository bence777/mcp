import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { moduleTools } from "@evolving/sdk";
let text =
  "# MCP eszközkatalógus\n\nA katalógus a publikus SDK-szerződésből generált. Minden inputséma strict. Nincs projectId: a projekt az OAuth grantból származik. Siker: `{data: ...}`; hiba: `isError: true` és `{error:{code,message,details?}}`. A tool-output JSON Schema a tools/list discoveryben és az adminsessionnel védett GET /mcp-tools végponton olvasható. A jogosultsági annotation nem helyettesíti a szerverellenőrzést.\n\n";
for (const tool of moduleTools)
  text += `## ${tool.name}\n\n${tool.description}\n\nSzükséges scope: \`${tool.scope}\`. Read-only: ${tool.annotations.readOnlyHint}; destructive: ${tool.annotations.destructiveHint}; idempotent hint: ${tool.annotations.idempotentHint}.\n\nInput JSON Schema:\n\n\`\`\`json\n${JSON.stringify(z.toJSONSchema(tool.schema, { io: "input", unrepresentable: "any" }), null, 2)}\n\`\`\`\n\n`;
await writeFile("docs/MCP_TOOLS.md", text);
