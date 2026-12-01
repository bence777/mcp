import { constants } from "node:fs";
import {
  mkdir,
  lstat,
  open,
  rename,
  rm,
  realpath,
  link,
} from "node:fs/promises";
import { resolve, dirname, join, relative } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  SafePathSchema,
  ModuleBundleSchema,
  type ModuleBundle,
} from "@evolving/sdk";
import { AppError } from "./errors.js";

export function canonicalBundle(bundle: ModuleBundle) {
  return JSON.stringify({
    files: Object.fromEntries(
      Object.entries(bundle.files).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      ),
    ),
  });
}
export const checksum = (data: string) =>
  createHash("sha256").update(data).digest("hex");
export const bundleChecksum = (bundle: ModuleBundle) =>
  checksum(canonicalBundle(bundle));

export interface StorageAdapter {
  putImmutable(key: string, content: string): Promise<void>;
  read(key: string): Promise<string>;
  materialize(key: string, bundle: ModuleBundle): Promise<void>;
}
export class LocalStorage implements StorageAdapter {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  private async path(key: string, create = false) {
    SafePathSchema.parse(key);
    if (create) await mkdir(this.root, { recursive: true, mode: 0o700 });
    const rootStat = await lstat(this.root);
    if (rootStat.isSymbolicLink())
      throw new AppError(
        422,
        "UNSAFE_PATH",
        "Storage root cannot be a symlink",
      );
    const base = await realpath(this.root);
    const target = join(base, key);
    if (relative(base, target).startsWith(".."))
      throw new AppError(422, "UNSAFE_PATH", "Path escapes storage");
    const parts = key.split("/");
    let cursor = base;
    for (let i = 0; i < parts.length; i++) {
      cursor = join(cursor, parts[i]);
      const stat = await lstat(cursor).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (stat?.isSymbolicLink())
        throw new AppError(
          422,
          "UNSAFE_PATH",
          "Symlinks are forbidden in storage",
        );
      if (!stat && create && i < parts.length - 1)
        await mkdir(cursor, { mode: 0o700 }).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error;
          },
        );
    }
    return target;
  }
  async putImmutable(key: string, content: string) {
    const target = await this.path(key, true);
    const temporary = join(dirname(target), `stage-${randomUUID()}`);
    const handle = await open(
      temporary,
      constants.O_CREAT |
        constants.O_EXCL |
        constants.O_WRONLY |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await handle.writeFile(content, "utf8");
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, target).catch(
        async (error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
          if ((await this.read(key)) !== content)
            throw new AppError(409, "IMMUTABLE", "Storage object is immutable");
        },
      );
    } finally {
      await rm(temporary, { force: true });
    }
  }
  async read(key: string) {
    const handle = await open(
      await this.path(key),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      return await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
  }
  async materialize(key: string, input: ModuleBundle) {
    const bundle = ModuleBundleSchema.parse(input);
    const directory = await this.path(key, true);
    const existing = await this.read(`${key}/bundle.snapshot.json`).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      },
    );
    if (existing !== undefined) {
      if (existing !== canonicalBundle(bundle))
        throw new AppError(
          409,
          "IMMUTABLE",
          "Materialized revision is immutable",
        );
      return;
    }
    // Write into a sibling staging directory, then atomically expose the completed revision.
    const stageKey = `${key.split("/").slice(0, -1).join("/")}/stage-${randomUUID()}`;
    try {
      for (const [file, content] of Object.entries(bundle.files))
        await this.putImmutable(`${stageKey}/${file}`, content);
      await this.putImmutable(
        `${stageKey}/bundle.snapshot.json`,
        canonicalBundle(bundle),
      );
      const stageDirectory = dirname(
        await this.path(`${stageKey}/bundle.snapshot.json`),
      );
      await rename(stageDirectory, directory);
    } finally {
      await rm(dirname(await this.path(`${stageKey}/bundle.snapshot.json`)), {
        recursive: true,
        force: true,
      });
    }
  }
}

/** Server-only private Supabase bucket. No public/signed URLs or upserts. */
export class SupabaseStorage implements StorageAdapter {
  private readonly origin: string;
  constructor(
    url: string,
    private readonly key: string,
    private readonly bucket: string,
    private readonly request: typeof fetch = fetch,
  ) {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    )
      throw new Error("SUPABASE_URL must be an HTTPS origin");
    if (!key || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(bucket))
      throw new Error(
        "Supabase storage credentials/bucket are missing or invalid",
      );
    this.origin = parsed.origin;
  }
  private async object(key: string, method: "GET" | "POST", content?: string) {
    SafePathSchema.parse(key);
    return this.request(
      `${this.origin}/storage/v1/object/${method === "GET" ? "authenticated/" : ""}${this.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`,
      {
        method,
        headers: {
          apikey: this.key,
          ...(this.key.startsWith("sb_secret_")
            ? {}
            : { Authorization: `Bearer ${this.key}` }),
          ...(method === "POST"
            ? { "Content-Type": "application/json", "x-upsert": "false" }
            : {}),
        },
        ...(content === undefined ? {} : { body: content }),
        signal: AbortSignal.timeout(15000),
        cache: "no-store",
        redirect: "error",
      },
    );
  }
  async read(key: string) {
    const response = await this.object(key, "GET");
    if (!response.ok)
      throw new AppError(
        503,
        "STORAGE_UNAVAILABLE",
        "Private storage read failed",
      );
    return response.text();
  }
  async putImmutable(key: string, content: string) {
    const response = await this.object(key, "POST", content);
    if (response.ok) return;
    const error = (await response.json().catch(() => ({}))) as {
      statusCode?: string;
      error?: string;
    };
    if (
      response.status === 409 ||
      (response.status === 400 &&
        (error.statusCode === "409" || error.error === "Duplicate"))
    ) {
      if ((await this.read(key)) === content) return;
      throw new AppError(409, "IMMUTABLE", "Storage object is immutable");
    }
    throw new AppError(
      503,
      "STORAGE_UNAVAILABLE",
      "Private storage write failed",
    );
  }
  async materialize(key: string, input: ModuleBundle) {
    // One atomic object is the complete revision. Nothing executes or reads loose files.
    await this.putImmutable(
      `${key}/bundle.snapshot.json`,
      canonicalBundle(ModuleBundleSchema.parse(input)),
    );
  }
}

export function configuredStorage(localRoot: string): StorageAdapter {
  const provider =
    process.env.STORAGE_PROVIDER ??
    (process.env.NODE_ENV === "production" ? "supabase" : "local");
  if (provider === "supabase")
    return new SupabaseStorage(
      process.env.SUPABASE_URL ?? "",
      process.env.SUPABASE_SECRET_KEY ?? "",
      process.env.SUPABASE_STORAGE_BUCKET ?? "ecms-modules",
    );
  if (provider !== "local" || process.env.VERCEL)
    throw new Error("Vercel requires STORAGE_PROVIDER=supabase");
  return new LocalStorage(localRoot);
}
