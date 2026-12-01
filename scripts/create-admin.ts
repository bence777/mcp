import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { prisma } from "@evolving/database";
import { hashPassword } from "../apps/api/src/security.js";
const email = process.argv[2]?.toLowerCase();
const projectId = process.argv[3];
if (!email || !email.includes("@"))
  throw new Error(
    "Usage: pnpm admin:create <email> [existing-project-uuid] [--publisher]. Password is read from ECMS_ADMIN_PASSWORD or stdin, never an argument.",
  );
let password = process.env.ECMS_ADMIN_PASSWORD;
if (!password) {
  if (stdin.isTTY)
    throw new Error(
      "Set ECMS_ADMIN_PASSWORD for this one command using your secret manager, or pipe the password through stdin. Interactive echo is refused.",
    );
  const input = createInterface({ input: stdin, output: stdout });
  password = await input.question("");
  input.close();
}
if (password.length < 14 || password.length > 1024)
  throw new Error("Use a password of 14–1024 characters");
try {
  await prisma.$transaction(async (tx) => {
    if (projectId && !projectId.startsWith("--"))
      await tx.project.findUniqueOrThrow({ where: { id: projectId } });
    const user = await tx.adminUser.create({
      data: {
        email,
        passwordHash: await hashPassword(password),
        registryPublisher: process.argv.includes("--publisher"),
      },
    });
    if (projectId && !projectId.startsWith("--"))
      await tx.projectMembership.create({
        data: { userId: user.id, projectId, role: "OWNER" },
      });
    console.log(
      `Created admin ${user.email}; existing project access is granted only when explicitly specified.`,
    );
  });
} finally {
  await prisma.$disconnect();
}
