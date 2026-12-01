import { resolve } from "node:path";
import { prisma, repositoryRoot } from "@evolving/database";
import { configuredStorage, Platform } from "@evolving/core";
import { readModuleDirectory } from "./module-files.js";
const directory = process.argv[2];
if (!directory)
  throw new Error(
    "Usage: pnpm module:register <local-module-directory>. This trusted operator command creates only a draft; publication requires authenticated human review.",
  );
try {
  const platform = new Platform(
    prisma,
    configuredStorage(
      resolve(repositoryRoot, process.env.STORAGE_ROOT ?? "storage"),
    ),
  );
  console.log(
    JSON.stringify(
      await platform.register(await readModuleDirectory(directory)),
      null,
      2,
    ),
  );
} finally {
  await prisma.$disconnect();
}
