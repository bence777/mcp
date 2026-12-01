import { createHash, randomUUID } from "node:crypto";
import semver from "semver";
import { Prisma, type Database } from "@evolving/database";
import {
  BackendSchema,
  CORE_VERSION,
  ModuleManifestSchema,
  ViewNodeSchema,
  validateConfiguration,
  type JsonObject,
  type ModuleBundle,
  type ModuleManifest,
} from "@evolving/sdk";
import { AppError, assertValid, requireValue } from "./errors.js";
import {
  bundleChecksum,
  canonicalBundle,
  type StorageAdapter,
} from "./storage.js";
import {
  getManifest,
  isDeclarativeAdminManifest,
  parseJson,
  requireValidBundle,
  validateBundle,
} from "./validator.js";

type Tx = Prisma.TransactionClient;
const PRIVATE_PREFIX = "private-project-";
function privatePrefix(projectId: string) {
  return PRIVATE_PREFIX + createHash("sha256").update(projectId).digest("hex").slice(0, 32) + "-";
}
function isPrivate(slug: string) {
  return slug.startsWith(PRIVATE_PREFIX);
}
function assertModuleVisibility(slug: string, projectId?: string) {
  if (isPrivate(slug) && (!projectId || !slug.startsWith(privatePrefix(projectId))))
    throw new AppError(404, "NOT_FOUND", "Module not found");
}
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const installationInclude = {
  moduleVersion: { include: { module: true } },
  overrides: true,
  revisions: { orderBy: { createdAt: "desc" as const } },
};
export interface RecordQuery {
  page: number;
  limit: number;
  q: string;
  filters: Record<string, string>;
}
export class Platform {
  constructor(
    readonly db: Database,
    readonly storage: StorageAdapter,
    private readonly transactionClient = false,
  ) {}
  async audit(
    tx: Tx,
    action: string,
    entityId: string,
    projectId?: string,
    details: unknown = {},
  ) {
    await tx.auditLog.create({
      data: { action, entityId, projectId, details: json(details) },
    });
  }
  private async transaction<T>(
    key: string,
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    if (this.transactionClient) return fn(this.db as Tx);
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`;
        return fn(tx);
      },
      { timeout: 20000 },
    );
  }
  async project(id: string, tx: Tx = this.db) {
    return requireValue(
      await tx.project.findUnique({ where: { id } }),
      "Project not found",
    );
  }
  async projects() {
    return this.db.project.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { installations: true, pages: true } } },
    });
  }
  async saveProject(
    input: { name: string; slug: string; description?: string },
    id?: string,
  ) {
    return this.transaction(`project:${id ?? input.slug}`, async (tx) => {
      if (id) await this.project(id, tx);
      const project = id
        ? await tx.project.update({ where: { id }, data: input })
        : await tx.project.create({ data: input });
      await this.audit(
        tx,
        id ? "project.updated" : "project.created",
        project.id,
        project.id,
      );
      return project;
    });
  }
  async overview() {
    const [projects, modules, installations, activity, versions] =
      await Promise.all([
        this.db.project.count(),
        this.db.module.count({ where: { NOT: { slug: { startsWith: PRIVATE_PREFIX } } } }),
        this.db.moduleInstallation.count(),
        this.db.auditLog.findMany({ take: 12, orderBy: { createdAt: "desc" } }),
        this.db.moduleVersion.findMany({
          where: { module: { NOT: { slug: { startsWith: PRIVATE_PREFIX } } } },
          take: 5,
          orderBy: { createdAt: "desc" },
          include: { module: true },
        }),
      ]);
    return { projects, modules, installations, activity, versions };
  }
  async search(query: {
    q: string;
    type?: string;
    core?: string;
    limit: number;
    offset: number;
  }) {
    const words = query.q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 30) ?? [];
    const terms = words
      .map((word) => `'${word.replaceAll("'", "")}'`)
      .join(" | ");
    const results = await this.db.$queryRaw<
      (Record<string, unknown> & { slug: string; score: number })[]
    >(Prisma.sql`
      WITH registry AS (
        SELECT m.*, to_tsvector('simple', m."name" || ' ' || m."description" || ' ' || m."documentation" || ' ' || array_to_string(m."tags", ' ') || ' ' || array_to_string(m."capabilities", ' ')) AS document,
        (SELECT COUNT(*)::int FROM "ModuleInstallation" i JOIN "ModuleVersion" v ON i."moduleVersionId" = v.id WHERE v."moduleId" = m.id) AS "installationCount"
        FROM "Module" m WHERE m.slug NOT LIKE 'private-project-%'
      )
      SELECT id, name, slug, description, type, status, tags, capabilities, "createdAt", "installationCount",
        CASE WHEN ${terms} = '' THEN 0::real ELSE ts_rank_cd(document, to_tsquery('simple', ${terms})) END
        + CASE WHEN ${query.q} <> '' AND lower(name) LIKE lower(${"%" + query.q + "%"}) THEN 1 ELSE 0 END
        + LEAST("installationCount", 100) * 0.001 AS score
      FROM registry WHERE (${query.type ?? ""} = '' OR type::text = ${query.type ?? ""})
      AND (${terms} = '' OR document @@ to_tsquery('simple', ${terms}) OR lower(name) LIKE lower(${"%" + query.q + "%"}))
      ORDER BY score DESC, "createdAt" DESC LIMIT ${query.limit} OFFSET ${query.offset}
    `);
    if (!query.core) return results;
    const compatible: typeof results = [];
    for (const result of results) {
      const versions = await this.versions(result.slug);
      if (
        versions.some((version) => {
          const parsed = ModuleManifestSchema.safeParse(version.manifest);
          return (
            parsed.success &&
            isDeclarativeAdminManifest(version.manifest) &&
            semver.satisfies(query.core!, parsed.data.compatibility.core)
          );
        })
      )
        compatible.push(result);
    }
    return compatible;
  }
  async module(slug: string, tx: Tx = this.db, projectId?: string) {
    assertModuleVisibility(slug, projectId);
    return requireValue(
      await tx.module.findUnique({
        where: { slug },
        include: {
          versions: {
            include: { _count: { select: { installations: true } } },
          },
        },
      }),
      "Module not found",
    );
  }
  async versions(slug: string) {
    return (await this.module(slug)).versions.sort((a, b) =>
      semver.rcompare(a.version, b.version),
    );
  }
  async version(slug: string, version: string, tx: Tx = this.db, projectId?: string) {
    const module = await this.module(slug, tx, projectId);
    return requireValue(
      module.versions.find((item) => item.version === version),
      "Module version not found",
    );
  }
  async download(slug: string, version: string) {
    const record = await this.version(slug, version);
    return { checksum: record.checksum, ...(await this.readVersion(record)) };
  }
  private async readVersion(version: { sourcePath: string; checksum: string }) {
    try {
      const bundle = JSON.parse(
        await this.storage.read(version.sourcePath),
      ) as ModuleBundle;
      if (bundleChecksum(bundle) !== version.checksum)
        throw new Error("Checksum mismatch");
      return bundle;
    } catch {
      throw new AppError(
        409,
        "INTEGRITY_ERROR",
        "Module source is missing, corrupt, or has a checksum mismatch",
      );
    }
  }
  async validateDependencies(manifest: ModuleManifest, tx: Tx = this.db) {
    const issues: string[] = [];
    for (const [slug, range] of Object.entries(manifest.dependencies)) {
      const module = await tx.module.findUnique({
        where: { slug },
        include: { versions: true },
      });
      if (
        !module?.versions.some(
          (version) =>
            version.status === "PUBLISHED" &&
            isDeclarativeAdminManifest(version.manifest) &&
            semver.satisfies(version.version, range),
        )
      )
        issues.push(`No published dependency matches ${slug}@${range}`);
    }
    assertValid(issues, "Unresolved dependencies");
  }
  async register(bundle: ModuleBundle, privateProjectId?: string) {
    const report = requireValidBundle(bundle),
      manifest = getManifest(bundle);
    assertModuleVisibility(manifest.slug, privateProjectId);
    if (privateProjectId && !isPrivate(manifest.slug))
      throw new AppError(400, "INVALID_MODULE", "Private module namespace required");
    await this.validateDependencies(manifest);
    const sourcePath = `registry/${manifest.slug}/${manifest.version}/${report.checksum}.json`;
    return this.transaction(`registry:${manifest.slug}`, async (tx) => {
      const existing = await tx.moduleVersion.findFirst({
        where: { version: manifest.version, module: { slug: manifest.slug } },
      });
      if (existing) {
        if (existing.checksum !== report.checksum)
          throw new AppError(
            409,
            "IMMUTABLE_VERSION",
            "This version already exists; increment the version",
          );
        return existing;
      }
      await this.storage.putImmutable(sourcePath, canonicalBundle(bundle));
      const module = await tx.module.upsert({
        where: { slug: manifest.slug },
        update: {},
        create: {
          name: manifest.name,
          slug: manifest.slug,
          description: manifest.description,
          type: manifest.type,
          tags: manifest.tags,
          capabilities: manifest.capabilities,
          documentation: bundle.files["README.md"],
        },
      });
      const version = await tx.moduleVersion.create({
        data: {
          moduleId: module.id,
          version: manifest.version,
          manifest: json(manifest),
          sourcePath,
          checksum: report.checksum,
          validationStatus: "STATIC_VALIDATED",
          validationReport: json(report),
        },
      });
      await this.audit(tx, "module.registered", version.id, undefined, {
        slug: manifest.slug,
        version: manifest.version,
        checksum: report.checksum,
      });
      return version;
    });
  }
  async validateVersion(slug: string, version: string) {
    const record = await this.version(slug, version);
    const report = validateBundle(await this.readVersion(record));
    await this.db.moduleVersion.update({
      where: { id: record.id },
      data: { validationReport: json(report) },
    });
    return report;
  }
  async publish(
    slug: string,
    version: string,
    input: { approved: true; checksum: string; developerReviewed?: false },
  ) {
    return this.transaction(`registry:${slug}`, async (tx) => {
      const record = await this.version(slug, version, tx);
      if (input.checksum !== record.checksum)
        throw new AppError(
          409,
          "CHECKSUM_MISMATCH",
          "Approve the exact version checksum",
        );
      if (record.status === "DEPRECATED")
        throw new AppError(
          409,
          "DEPRECATED",
          "A deprecated version cannot be republished",
        );
      const bundle = await this.readVersion(record),
        manifest = getManifest(bundle);
      requireValidBundle(bundle);
      await this.validateDependencies(manifest, tx);
      const published = await tx.moduleVersion.update({
        where: { id: record.id },
        data: {
          status: "PUBLISHED",
          publishedAt: record.publishedAt ?? new Date(),
          validationStatus: "STATIC_VALIDATED",
        },
      });
      await tx.module.update({
        where: { id: record.moduleId },
        data: {
          status: "PUBLISHED",
          name: manifest.name,
          description: manifest.description,
          type: manifest.type,
          tags: manifest.tags,
          capabilities: manifest.capabilities,
          documentation: bundle.files["README.md"],
        },
      });
      await this.audit(tx, "module.published", record.id, undefined, {
        slug,
        version,
        checksum: record.checksum,
      });
      return published;
    });
  }
  async deprecate(slug: string, version: string, reason: string) {
    return this.transaction(`registry:${slug}`, async (tx) => {
      const record = await this.version(slug, version, tx);
      const updated = await tx.moduleVersion.update({
        where: { id: record.id },
        data: { status: "DEPRECATED" },
      });
      if (
        !(await tx.moduleVersion.count({
          where: { moduleId: record.moduleId, status: "PUBLISHED" },
        }))
      )
        await tx.module.update({
          where: { id: record.moduleId },
          data: { status: "DEPRECATED" },
        });
      await this.audit(tx, "module.deprecated", record.id, undefined, {
        reason,
      });
      return updated;
    });
  }
  async installations(projectId: string, tx: Tx = this.db) {
    await this.project(projectId, tx);
    return tx.moduleInstallation.findMany({
      where: { projectId },
      include: installationInclude,
      orderBy: { installedAt: "desc" },
    });
  }
  async installation(projectId: string, id: string, tx: Tx = this.db) {
    return requireValue(
      await tx.moduleInstallation.findFirst({
        where: { id, projectId },
        include: installationInclude,
      }),
      "Installation not found in this project",
    );
  }
  async checkInstallDependencies(
    projectId: string,
    manifest: ModuleManifest,
    tx: Tx,
  ) {
    if (!semver.satisfies(CORE_VERSION, manifest.compatibility.core))
      throw new AppError(422, "INCOMPATIBLE", "Incompatible core version");
    const installed = await this.installations(projectId, tx);
    assertValid(
      Object.entries(manifest.dependencies)
        .filter(
          ([slug, range]) =>
            !installed.some(
              (i) =>
                i.enabled &&
                isDeclarativeAdminManifest(i.moduleVersion.manifest) &&
                i.moduleVersion.module.slug === slug &&
                semver.satisfies(i.moduleVersion.version, range),
            ),
        )
        .map(([slug, range]) => `Install and enable ${slug}@${range} first`),
      "Missing project dependencies",
    );
  }
  private async materialize(
    projectId: string,
    installationId: string,
    bundle: ModuleBundle,
  ) {
    const path = `projects/${projectId}/modules/${installationId}/${bundleChecksum(bundle)}`;
    await this.storage.materialize(path, bundle);
    return path;
  }
  async deployPrivate(projectId: string, bundle: ModuleBundle, configuration: JsonObject = {}) {
    const manifest = getManifest(bundle);
    assertModuleVisibility(manifest.slug, projectId);
    const slug = isPrivate(manifest.slug) ? manifest.slug : privatePrefix(projectId) + manifest.slug;
    if (slug.length > 100) throw new AppError(422, "INVALID_MODULE", "Use a shorter module slug (at most 51 characters)");
    const privateBundle = { files: { ...bundle.files, "manifest.json": JSON.stringify({ ...manifest, slug }) } };
    requireValidBundle(privateBundle);
    return this.transaction(`project:${projectId}`, async (tx) => {
      await this.project(projectId, tx);
      const scoped = new Platform(tx as unknown as Database, this.storage, true);
      await scoped.register(privateBundle, projectId);
      const existing = (await scoped.installations(projectId)).find((item) => item.moduleVersion.module.slug === slug);
      if (existing) {
        if (Object.keys(configuration).length) throw new AppError(422, "INVALID_CONFIGURATION", "Use customize_module to change existing configuration");
        return scoped.update(projectId, existing.id, manifest.version);
      }
      return scoped.install(projectId, { slug, version: manifest.version, configuration });
    });
  }
  async install(
    projectId: string,
    input: { slug: string; version: string; configuration: JsonObject },
  ) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      await this.project(projectId, tx);
      const version = await this.version(input.slug, input.version, tx, projectId);
      if (version.status !== "PUBLISHED" && !(isPrivate(input.slug) && version.status === "DRAFT"))
        throw new AppError(
          422,
          "NOT_PUBLISHED",
          "Only published versions can be installed",
        );
      const bundle = await this.readVersion(version),
        manifest = getManifest(bundle);
      requireValidBundle(bundle);
      const existing = (await this.installations(projectId, tx)).find(
        (i) => i.moduleVersion.module.slug === input.slug,
      );
      if (existing) {
        if (existing.moduleVersionId !== version.id)
          throw new AppError(
            409,
            "ALREADY_INSTALLED",
            "Use update to change an installed version",
          );
        return existing;
      }
      await this.checkInstallDependencies(projectId, manifest, tx);
      const configuration = {
        ...manifest.defaultConfiguration,
        ...input.configuration,
      };
      assertValid(
        validateConfiguration(manifest.configurationSchema, configuration),
        "Invalid module configuration",
      );
      const id = randomUUID(),
        materializedPath = await this.materialize(projectId, id, bundle);
      const installation = await tx.moduleInstallation.create({
        data: {
          id,
          projectId,
          moduleSlug: input.slug,
          moduleVersionId: version.id,
          configuration: json(configuration),
          materializedPath,
        },
        include: installationInclude,
      });
      await this.audit(tx, "module.installed", id, projectId, {
        slug: input.slug,
        version: input.version,
      });
      return installation;
    });
  }
  async files(projectId: string, id: string) {
    const installation = await this.installation(projectId, id),
      original = await this.readVersion(installation.moduleVersion);
    const files = { ...original.files };
    for (const override of installation.overrides)
      files[override.filePath] = override.content;
    return {
      checksum: installation.moduleVersion.checksum,
      original: original.files,
      files,
      overrides: installation.overrides.map((o) => ({
        filePath: o.filePath,
        original: original.files[o.filePath] ?? "",
        modified: o.content,
      })),
    };
  }
  private async checkDependents(
    projectId: string,
    slug: string,
    tx: Tx,
    nextVersion?: string,
  ) {
    const dependents = (await this.installations(projectId, tx)).filter((i) => {
      if (!i.enabled || i.moduleVersion.module.slug === slug) return false;
      const parsed = ModuleManifestSchema.safeParse(i.moduleVersion.manifest);
      if (!parsed.success) return false;
      const range = parsed.data.dependencies[slug];
      return range && (!nextVersion || !semver.satisfies(nextVersion, range));
    });
    if (dependents.length)
      throw new AppError(
        409,
        "REQUIRED_DEPENDENCY",
        "Other enabled modules depend on this version",
        dependents.map((i) => i.moduleVersion.module.slug),
      );
  }
  async changeInstallation(
    projectId: string,
    id: string,
    input: { enabled?: boolean; configuration?: JsonObject },
  ) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      const installation = await this.installation(projectId, id, tx),
        manifest = ModuleManifestSchema.parse(
          installation.moduleVersion.manifest,
        );
      if (input.enabled === false)
        await this.checkDependents(projectId, manifest.slug, tx);
      if (input.enabled === true)
        await this.checkInstallDependencies(projectId, manifest, tx);
      if (input.configuration)
        assertValid(
          validateConfiguration(
            manifest.configurationSchema,
            input.configuration,
          ),
          "Invalid configuration",
        );
      const updated = await tx.moduleInstallation.update({
        where: { id },
        data: {
          enabled: input.enabled,
          ...(input.configuration
            ? { configuration: json(input.configuration) }
            : {}),
        },
        include: installationInclude,
      });
      await this.audit(tx, "installation.configured", id, projectId, {
        enabled: updated.enabled,
      });
      return updated;
    });
  }
  async uninstall(projectId: string, id: string) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      const installation = await this.installation(projectId, id, tx);
      await this.checkDependents(
        projectId,
        installation.moduleVersion.module.slug,
        tx,
      );
      if (await tx.pageComponent.count({ where: { installationId: id } }))
        throw new AppError(
          409,
          "MODULE_IN_USE",
          "Remove this module's page components before uninstalling",
        );
      await tx.moduleInstallation.delete({ where: { id } });
      await this.audit(tx, "module.uninstalled", id, projectId, {
        slug: installation.moduleVersion.module.slug,
        recordsRetained: true,
      });
      return { uninstalled: true, recordsRetained: true };
    });
  }
  async override(
    projectId: string,
    id: string,
    filePath: string,
    content?: string,
  ) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      const installation = await this.installation(projectId, id, tx),
        bundle = await this.readVersion(installation.moduleVersion);
      const manifest = getManifest(bundle);
      const editable = [
        ...Object.entries(manifest.entrypoints)
          .filter(([kind]) => kind !== "backend")
          .map(([, path]) => path),
        ...manifest.adminPages.map((page) => page.component),
      ];
      if (!editable.includes(filePath) || !filePath.endsWith(".json"))
        throw new AppError(
          422,
          "OVERRIDE_BLOCKED",
          "Only declarative view entrypoints can be overridden; schemas, code and manifests require a new version",
        );
      const files = { ...bundle.files };
      for (const override of installation.overrides)
        if (override.filePath !== filePath)
          files[override.filePath] = override.content;
      if (content !== undefined) {
        ViewNodeSchema.parse(parseJson(content, filePath));
        files[filePath] = content;
      }
      requireValidBundle({ files });
      const materializedPath = await this.materialize(projectId, id, { files });
      if (content === undefined)
        await tx.moduleOverride.deleteMany({
          where: { installationId: id, filePath },
        });
      else
        await tx.moduleOverride.upsert({
          where: { installationId_filePath: { installationId: id, filePath } },
          create: { installationId: id, filePath, content },
          update: { content },
        });
      await tx.moduleInstallation.update({
        where: { id },
        data: { materializedPath },
      });
      await this.audit(
        tx,
        content === undefined ? "override.reset" : "override.created",
        id,
        projectId,
        { filePath },
      );
      return { filePath, reset: content === undefined, materializedPath };
    });
  }
  async update(
    projectId: string,
    id: string,
    versionNumber?: string,
    rollback = false,
  ) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      const installation = await this.installation(projectId, id, tx);
      const previous = installation.revisions[0];
      const target = rollback
        ? requireValue(previous, "No rollback history").moduleVersionId
        : (
            await this.version(
              installation.moduleVersion.module.slug,
              requireValue(versionNumber),
              tx,
              projectId,
            )
          ).id;
      const version = requireValue(
        await tx.moduleVersion.findUnique({ where: { id: target } }),
      );
      if (target === installation.moduleVersionId) return installation;
      if (!rollback && version.status !== "PUBLISHED" && !(isPrivate(installation.moduleVersion.module.slug) && version.status === "DRAFT"))
        throw new AppError(
          422,
          "NOT_PUBLISHED",
          "Update target must be published",
        );
      const original = await this.readVersion(installation.moduleVersion),
        next = await this.readVersion(version),
        manifest = getManifest(next);
      await this.checkInstallDependencies(projectId, manifest, tx);
      await this.checkDependents(projectId, manifest.slug, tx, version.version);
      const conflicts = installation.overrides
        .filter((o) => original.files[o.filePath] !== next.files[o.filePath])
        .map((o) => o.filePath);
      if (conflicts.length)
        throw new AppError(
          409,
          "OVERRIDE_CONFLICT",
          "Upstream changes conflict with local overrides; inspect and reset affected overrides before retrying",
          conflicts,
        );
      const configuration = rollback
        ? json(previous.configuration)
        : {
            ...manifest.defaultConfiguration,
            ...(installation.configuration as JsonObject),
          };
      assertValid(
        validateConfiguration(manifest.configurationSchema, configuration),
        "Configuration incompatible with target version",
      );
      for (const component of await tx.pageComponent.findMany({
        where: { installationId: id },
      }))
        assertValid(
          validateConfiguration(manifest.configurationSchema, {
            ...(configuration as JsonObject),
            ...(component.configuration as JsonObject),
          }),
          "Page component configuration incompatible with target",
        );
      const backendPath = manifest.entrypoints.backend;
      const backend = backendPath?.endsWith(".json")
        ? BackendSchema.parse(parseJson(next.files[backendPath], backendPath))
        : undefined;
      let recordCursor: string | undefined;
      for (;;) {
        const records = await tx.moduleRecord.findMany({
          where: { projectId, moduleSlug: manifest.slug },
          take: 200,
          orderBy: { id: "asc" },
          ...(recordCursor ? { cursor: { id: recordCursor }, skip: 1 } : {}),
        });
        if (!records.length) break;
        for (const record of records) {
          const schema = backend?.collections[record.collection]?.schema;
          if (!schema || validateConfiguration(schema, record.data).length)
            throw new AppError(
              409,
              "DATA_MIGRATION_REQUIRED",
              "Existing records are incompatible with the target schema. A reviewed data migration is required before changing versions.",
              { collection: record.collection, recordId: record.id },
            );
        }
        recordCursor = records[records.length - 1].id;
      }
      for (const o of installation.overrides)
        next.files[o.filePath] = o.content;
      requireValidBundle(next);
      const materializedPath = await this.materialize(projectId, id, next);
      await tx.installationRevision.create({
        data: {
          installationId: id,
          moduleVersionId: installation.moduleVersionId,
          configuration: json(installation.configuration),
        },
      });
      const updated = await tx.moduleInstallation.update({
        where: { id },
        data: {
          moduleVersionId: target,
          configuration: json(configuration),
          materializedPath,
        },
        include: installationInclude,
      });
      await this.audit(
        tx,
        rollback ? "module.rolled_back" : "module.updated",
        id,
        projectId,
        { from: installation.moduleVersion.version, to: version.version },
      );
      return updated;
    });
  }
  async navigation(projectId: string) {
    return (await this.installations(projectId))
      .filter(
        (i) =>
          i.enabled && isDeclarativeAdminManifest(i.moduleVersion.manifest),
      )
      .flatMap((i) =>
        ModuleManifestSchema.parse(i.moduleVersion.manifest).adminPages.map(
          (page) => ({
            ...page,
            installationId: i.id,
            moduleSlug: i.moduleVersion.module.slug,
            checksum: i.moduleVersion.checksum,
          }),
        ),
      );
  }
  async view(projectId: string, id: string, path?: string) {
    const installation = await this.installation(projectId, id);
    if (!installation.enabled)
      throw new AppError(409, "DISABLED", "Module is disabled");
    const files = await this.files(projectId, id),
      manifest = ModuleManifestSchema.parse(
        installation.moduleVersion.manifest,
      );
    const selected = path ?? manifest.entrypoints.admin;
    if (
      !selected ||
      ![
        manifest.entrypoints.admin,
        ...manifest.adminPages.map((page) => page.component),
      ].includes(selected)
    )
      throw new AppError(
        404,
        "VIEW_NOT_FOUND",
        "View is not declared by this module",
      );
    if (!selected.endsWith(".json"))
      throw new AppError(
        422,
        "EXECUTION_BLOCKED",
        "Only declarative admin JSON can run",
      );
    return {
      kind: "declarative" as const,
      view: ViewNodeSchema.parse(parseJson(files.files[selected], selected)),
      configuration: installation.configuration,
    };
  }
  async collection(
    projectId: string,
    slug: string,
    collection: string,
    write = false,
  ) {
    const installation = (await this.installations(projectId)).find(
      (i) => i.enabled && i.moduleVersion.module.slug === slug,
    );
    if (!installation)
      throw new AppError(
        404,
        "NOT_INSTALLED",
        "Module is not enabled in this project",
      );
    const bundle = await this.readVersion(installation.moduleVersion),
      manifest = getManifest(bundle),
      backendPath = manifest.entrypoints.backend;
    if (!backendPath?.endsWith(".json"))
      throw new AppError(
        422,
        "BACKEND_CODE_BLOCKED",
        "Only declarative backend collections can run in the core",
      );
    const declaration = requireValue(
      BackendSchema.parse(parseJson(bundle.files[backendPath], backendPath))
        .collections[collection],
      "Collection not found",
    );
    const permission = write ? "data:write" : "data:read";
    if (!manifest.permissions.includes(permission))
      throw new AppError(
        403,
        "PERMISSION_DENIED",
        "Operation is not permitted by the declarative collection",
      );
    return declaration;
  }
  async records(
    projectId: string,
    slug: string,
    collection: string,
    query: RecordQuery,
  ) {
    const declaration = await this.collection(projectId, slug, collection);
    for (const key of Object.keys(query.filters))
      if (!Object.hasOwn(declaration.schema.properties ?? {}, key))
        throw new AppError(400, "INVALID_FILTER", `Unknown field ${key}`);
    const where: Prisma.ModuleRecordWhereInput = {
      projectId,
      moduleSlug: slug,
      collection,
      AND: Object.entries(query.filters).map(([key, value]) => ({
        data: { path: [key], equals: value },
      })),
      ...(query.q && declaration.searchable.length
        ? {
            OR: declaration.searchable.map((key) => ({
              data: {
                path: [key],
                string_contains: query.q,
                mode: "insensitive" as const,
              },
            })),
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.db.moduleRecord.findMany({
        where,
        take: query.limit,
        skip: (query.page - 1) * query.limit,
        orderBy: { createdAt: "desc" },
      }),
      this.db.moduleRecord.count({ where }),
    ]);
    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
      schema: declaration.schema,
    };
  }
  async saveRecord(
    projectId: string,
    slug: string,
    collection: string,
    data: JsonObject,
    id?: string,
    idempotencyKey?: string,
  ) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      const declaration = await this.collection(
        projectId,
        slug,
        collection,
        true,
      );
      const receiptId = idempotencyKey
        ? createHash("sha256")
            .update(`${projectId}/${slug}/${collection}/${idempotencyKey}`)
            .digest("hex")
        : undefined;
      const fingerprint = JSON.stringify(
        Object.fromEntries(
          Object.entries(data).sort(([a], [b]) => a.localeCompare(b)),
        ),
      );
      if (receiptId) {
        const receipt = await tx.mutationReceipt.findUnique({
          where: { id: receiptId },
        });
        if (receipt) {
          if (receipt.fingerprint !== fingerprint)
            throw new AppError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Key already used with different data",
            );
          return receipt.result;
        }
      }
      const effective = data;
      assertValid(
        validateConfiguration(declaration.schema, effective),
        "Invalid record",
      );
      if (id)
        requireValue(
          await tx.moduleRecord.findFirst({
            where: { id, projectId, moduleSlug: slug, collection },
          }),
          "Record not found in this project",
        );
      const record = id
        ? await tx.moduleRecord.update({
            where: { id },
            data: { data: json(effective) },
          })
        : await tx.moduleRecord.create({
            data: {
              projectId,
              moduleSlug: slug,
              collection,
              data: json(effective),
            },
          });
      await this.audit(
        tx,
        id ? "record.updated" : "record.created",
        record.id,
        projectId,
        { moduleSlug: slug, collection },
      );
      if (receiptId)
        await tx.mutationReceipt.create({
          data: { id: receiptId, fingerprint, result: json(record) },
        });
      return record;
    });
  }
  async deleteRecord(
    projectId: string,
    slug: string,
    collection: string,
    id: string,
  ) {
    return this.transaction(`project:${projectId}`, async (tx) => {
      await this.collection(projectId, slug, collection, true);
      requireValue(
        await tx.moduleRecord.findFirst({
          where: { id, projectId, moduleSlug: slug, collection },
        }),
      );
      await tx.moduleRecord.delete({ where: { id } });
      await this.audit(tx, "record.deleted", id, projectId, {
        moduleSlug: slug,
        collection,
      });
      return { deleted: true };
    });
  }
  async auditLogs(projectId: string | undefined, limit = 100) {
    return this.db.auditLog.findMany({
      where: projectId ? { projectId } : {},
      take: limit,
      orderBy: { createdAt: "desc" },
    });
  }
}
