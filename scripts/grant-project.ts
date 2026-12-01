import { z } from "zod";
import { prisma } from "@evolving/database";
const email = z.email().parse(process.argv[2]).toLowerCase(),
  projectId = z.uuid().parse(process.argv[3]),
  role = z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER"]).parse(process.argv[4]);
try {
  await prisma.$transaction(async (tx) => {
    const user = await tx.adminUser.findUniqueOrThrow({ where: { email } });
    await tx.project.findUniqueOrThrow({ where: { id: projectId } });
    await tx.projectMembership.upsert({
      where: { userId_projectId: { userId: user.id, projectId } },
      create: { userId: user.id, projectId, role },
      update: { role },
    });
    await tx.auditLog.create({
      data: {
        projectId,
        action: "membership.operator_granted",
        entityId: user.id,
        details: { role, actor: "local-operator" },
      },
    });
    console.log(`Granted ${role} on ${projectId} to ${email}`);
  });
} finally {
  await prisma.$disconnect();
}
