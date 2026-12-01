import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { repositoryRoot } from "@evolving/database";
import { example, testEnvironment } from "./helpers.js";
import { hashPassword, Security } from "../apps/api/src/security.js";
import { Operations } from "../apps/api/src/operations.js";
const environment = await testEnvironment({
  publicUrl: "http://127.0.0.1:3001",
  adminOrigin: "http://127.0.0.1:3001",
});
const user = await environment.db.adminUser.create({
  data: {
    email: "browser@example.test",
    passwordHash: await hashPassword("ecms browser fixture password"),
    registryPublisher: true,
  },
});
await environment.db.adminUser.create({
  data: {
    email: "client@example.test",
    passwordHash: await hashPassword("isolated browser client password"),
  },
});
const project = await environment.platform.saveProject({
  name: "Browser QA",
  slug: "browser-qa",
});
await environment.db.projectMembership.create({
  data: { userId: user.id, projectId: project.id, role: "OWNER" },
});
for (const slug of ["contact-manager", "announcement"]) {
  const version = await environment.platform.register(await example(slug));
  await environment.platform.publish(slug, "2.0.0", {
    approved: true,
    checksum: version.checksum,
    developerReviewed: false,
  });
}
await environment.platform.install(project.id, {
  slug: "contact-manager",
  version: "2.0.0",
  configuration: {},
});
await environment.platform.saveRecord(
  project.id,
  "contact-manager",
  "contacts",
  {
    fullName: "Example Contact",
    email: "browser.contact@example.test",
    message: "Internal fixture contact",
    status: "new",
  },
);
const operations = new Operations(
  environment.platform,
  new Security(environment.db, {
    publicUrl: "http://127.0.0.1:3001",
    adminOrigin: "http://127.0.0.1:3001",
  }),
);
await operations.prepareInstall(
  {
    userId: user.id,
    publisher: true,
    projectId: project.id,
    scopes: ["modules:write"],
  },
  { slug: "announcement", version: "2.0.0", configuration: {} },
);
await environment.app.listen({ host: "127.0.0.1", port: 4001 });
const next = spawn(
  "pnpm",
  ["dev", "--hostname", "127.0.0.1", "--port", "3001"],
  {
    cwd: resolve(repositoryRoot, "apps/admin"),
    stdio: "inherit",
    env: {
      ...process.env,
      ECMS_NEXT_DIST_DIR: ".next-browser",
      API_URL: "http://127.0.0.1:3001",
      NEXT_PUBLIC_API_URL: "",
      AUTH_PROVIDER: "local",
      PUBLIC_API_URL: "http://127.0.0.1:3001",
      ADMIN_ORIGIN: "http://127.0.0.1:3001",
      DATABASE_URL: environment.databaseUrl,
      DIRECT_URL: environment.databaseUrl,
      STORAGE_PROVIDER: "local",
      STORAGE_ROOT: environment.storageRoot,
    },
  },
);
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  next.kill("SIGTERM");
  environment.app.server.closeAllConnections();
  await environment.cleanup();
  process.exit(0);
}
process.on("SIGINT", () => void close());
process.on("SIGTERM", () => void close());
next.on("exit", (code) => {
  if (!closing) {
    process.exitCode = code ?? 1;
    void close();
  }
});
