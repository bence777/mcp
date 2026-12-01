import { lstat, readdir, readFile } from "node:fs/promises";
import { resolve, relative, join } from "node:path";
import {
  ModuleBundleSchema,
  SafePathSchema,
  type ModuleBundle,
} from "@evolving/sdk";
export async function readModuleDirectory(
  directory: string,
): Promise<ModuleBundle> {
  const root = resolve(directory),
    files: Record<string, string> = {};
  async function visit(path: string) {
    const stat = await lstat(path);
    if (stat.isSymbolicLink())
      throw new Error(`Symlink refused: ${relative(root, path)}`);
    if (stat.isDirectory()) {
      for (const entry of await readdir(path)) {
        SafePathSchema.parse(entry);
        await visit(join(path, entry));
      }
    } else if (stat.isFile()) {
      const key = relative(root, path);
      SafePathSchema.parse(key);
      if (stat.size > 131072) throw new Error(`File too large: ${key}`);
      files[key] = await readFile(path, "utf8");
      if (Object.keys(files).length > 100) throw new Error("Maximum 100 files");
    } else throw new Error("Only regular files are allowed");
  }
  await visit(root);
  return ModuleBundleSchema.parse({ files });
}
