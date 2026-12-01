import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma, repositoryRoot } from "@evolving/database";
import { configuredStorage, Platform } from "@evolving/core";
import { readModuleDirectory } from "./module-files.js";
const platform = new Platform(
  prisma,
  configuredStorage(
    resolve(repositoryRoot, process.env.STORAGE_ROOT ?? "storage"),
  ),
);
try {
  for (const name of await readdir(
    resolve(repositoryRoot, "modules/examples"),
  )) {
    const version = await platform.register(
      await readModuleDirectory(
        resolve(repositoryRoot, "modules/examples", name),
      ),
    );
    console.log(
      `${name}@${version.version}: ${version.status} — ${version.checksum}`,
    );
  }
  console.log(
    "Reference drafts registered. Review a checksum and explicitly publish through the authenticated Registry UI before installing.",
  );
} finally {
  await prisma.$disconnect();
}
