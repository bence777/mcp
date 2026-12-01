import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { createServer } from "node:net";
import { PortSchema } from "@evolving/sdk";
import { prisma, repositoryRoot } from "@evolving/database";
const children: ChildProcess[] = [];
function run(command: string, args: string[], cwd = repositoryRoot) {
  return new Promise<number>((resolvePromise) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.on("error", (error) => {
      console.error(error.message);
      resolvePromise(1);
    });
    child.on("exit", (code) => resolvePromise(code ?? 1));
  });
}
async function ensurePortAvailable(port: number) {
  await new Promise<void>((done, reject) => {
    const probe = createServer();
    probe.once("error", () =>
      reject(
        new Error(
          `Port ${port} is already in use. Stop the existing service before pnpm dev.`,
        ),
      ),
    );
    probe.listen(port, "127.0.0.1", () =>
      probe.close((error) => (error ? reject(error) : done())),
    );
  });
}
try {
  await ensurePortAvailable(PortSchema.parse(process.env.API_PORT ?? 4000));
  await ensurePortAvailable(3000);
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    if (await run("docker", ["compose", "up", "-d", "postgres"]))
      throw new Error(
        "Start Docker Desktop and run docker compose up -d postgres",
      );
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        await prisma.$queryRaw`SELECT 1`;
        ready = true;
        break;
      } catch {
        await new Promise((done) => setTimeout(done, 1000));
      }
    }
    if (!ready) throw new Error("PostgreSQL did not become ready");
  }
  await prisma.$disconnect();
  if (
    (await run("pnpm", ["db:generate"])) ||
    (await run("pnpm", ["db:migrate"]))
  )
    throw new Error("Database setup failed");
  for (const [command, args, cwd] of [
    [
      process.execPath,
      ["--import", "tsx", "--watch", "apps/api/src/server.ts"],
      repositoryRoot,
    ],
    [
      "pnpm",
      ["dev", "--hostname", "127.0.0.1", "--port", "3000"],
      resolve(repositoryRoot, "apps/admin"),
    ],
  ] as const) {
    const child = spawn(command, [...args], { cwd, stdio: "inherit" });
    children.push(child);
    child.on("exit", (code) => {
      if (code && !process.exitCode) {
        process.exitCode = code;
        for (const peer of children) if (peer !== child) peer.kill("SIGTERM");
      }
    });
  }
  const stop = () => {
    for (const child of children) child.kill("SIGTERM");
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop);
} catch (error) {
  console.error((error as Error).message);
  await prisma.$disconnect();
  process.exitCode = 1;
}
