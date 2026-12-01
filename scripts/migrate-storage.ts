import { readdir, lstat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { repositoryRoot } from "@evolving/database";
import { LocalStorage, SupabaseStorage } from "@evolving/core";

// Trusted operator command: copy only; never deletes local files or overwrites remote objects.
const root = resolve(repositoryRoot, process.env.STORAGE_ROOT ?? "storage");
const source = new LocalStorage(root);
const target = new SupabaseStorage(
  process.env.SUPABASE_URL ?? "",
  process.env.SUPABASE_SECRET_KEY ?? "",
  process.env.SUPABASE_STORAGE_BUCKET ?? "ecms-modules",
);
let count = 0;
async function copy(directory = "") {
  const path = join(root, directory);
  if ((await lstat(path)).isSymbolicLink())
    throw new Error("Symlink in source storage");
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const key = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error("Symlink in source storage");
    if (entry.isDirectory()) await copy(key);
    else if (entry.isFile() && entry.name !== ".gitkeep") {
      const content = await source.read(key);
      await target.putImmutable(key, content);
      if ((await target.read(key)) !== content)
        throw new Error("Storage verification failed");
      count++;
    }
  }
}
await copy();
console.log(`Copied and verified ${count} objects; local source preserved.`);
