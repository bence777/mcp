import { createHash } from "node:crypto";
import { Prisma, type Database } from "@evolving/database";
import {
  AppError,
  Platform,
  getManifest,
  parseJson,
  validateBundle,
  requireValidBundle,
  isDeclarativeAdminManifest,
} from "@evolving/core";
import {
  ConfigurationSchemaSchema,
  JsonObjectSchema,
  ModuleBundleSchema,
  ViewNodeSchema,
  validateConfiguration,
  type JsonObject,
  type ModuleBundle,
  type ConfigurationSchema,
} from "@evolving/sdk";
import { Security, type AuthContext } from "./security.js";
import { moduleGuide } from "./module-guide.js";
const json = (v: unknown) =>
  JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
const fingerprint = (value: unknown) =>
  createHash("sha256").update(canonical(value)).digest("hex");
export interface DataAdapter {
  read(context: { projectId: string; limit: number }): Promise<JsonObject[]>;
  operations?: Record<
    string,
    {
      inputSchema: ConfigurationSchema;
      execute(context: {
        projectId: string;
        data: JsonObject;
        idempotencyKey: string;
      }): Promise<JsonObject>;
    }
  >;
}
export class Operations {
  constructor(
    readonly platform: Platform,
    readonly security: Security,
    readonly adapters: Record<string, DataAdapter> = {},
  ) {}
  get db() {
    return this.platform.db;
  }
  project(auth: AuthContext) {
    if (!auth.projectId)
      throw new AppError(
        403,
        "PROJECT_REQUIRED",
        "Project context must be server-authorized",
      );
    return auth.projectId;
  }
  async validate(bundle: ModuleBundle) {
    const report = validateBundle(bundle);
    if (report.valid) {
      try {
        await this.platform.validateDependencies(getManifest(bundle));
      } catch (error) {
        report.valid = false;
        report.issues.push((error as Error).message);
      }
    }
    return report;
  }
  async draft(auth: AuthContext, id: string) {
    const draft = await this.db.moduleDraft.findFirst({
      where: { id, projectId: this.project(auth) },
    });
    if (!draft)
      throw new AppError(404, "NOT_FOUND", "Draft not found in this project");
    return draft;
  }
  async prepare(auth: AuthContext, action: string, payload: JsonObject) {
    const projectId = this.project(auth);
    const fp = fingerprint({ projectId, action, payload });
    const existing = await this.db.operationApproval.findFirst({
      where: {
        projectId,
        userId: auth.userId,
        grantId: auth.grantId ?? null,
        action,
        fingerprint: fp,
        status: { in: ["PENDING", "APPROVED"] },
        expiresAt: { gt: new Date() },
      },
    });
    const approval =
      existing ??
      (await this.db.operationApproval.create({
        data: {
          projectId,
          userId: auth.userId,
          grantId: auth.grantId,
          action,
          payload: json(payload),
          fingerprint: fp,
          expiresAt: new Date(Date.now() + 3600000),
        },
      }));
    await this.security.audit(auth, "approval.requested", approval.id, {
      operation: action,
    });
    return {
      approvalId: approval.id,
      action,
      payload,
      status: approval.status,
      expiresAt: approval.expiresAt.toISOString(),
      reviewUrl: `${this.security.adminOrigin}/ai-integration?approval=${approval.id}`,
    };
  }
  async prepareInstall(
    auth: AuthContext,
    input: { slug: string; version: string; configuration: JsonObject },
  ) {
    const downloaded = await this.platform.download(input.slug, input.version);
    requireValidBundle({ files: downloaded.files });
    const manifest = getManifest(downloaded);
    const version = await this.platform.version(input.slug, input.version);
    if (version.status !== "PUBLISHED")
      throw new AppError(
        422,
        "NOT_PUBLISHED",
        "Only published modules can be installed",
      );
    await this.platform.validateDependencies(manifest);
    const configuration = {
      ...manifest.defaultConfiguration,
      ...input.configuration,
    };
    const issues = validateConfiguration(
      manifest.configurationSchema,
      configuration,
    );
    if (issues.length)
      throw new AppError(
        422,
        "INVALID_CONFIGURATION",
        "Configuration validation failed",
        issues,
      );
    await this.platform.checkInstallDependencies(
      this.project(auth),
      manifest,
      this.db,
    );
    return this.prepare(auth, "install", {
      ...input,
      configuration,
      checksum: version.checksum,
    });
  }
  async prepareChange(
    auth: AuthContext,
    action: string,
    installationId: string,
    version?: string,
  ) {
    const current = await this.platform.installation(
      this.project(auth),
      installationId,
    );
    if (action === "update" && !version)
      throw new AppError(
        400,
        "VERSION_REQUIRED",
        "An exact update version is required",
      );
    const target =
      action === "update"
        ? await this.platform.version(
            current.moduleVersion.module.slug,
            version!,
          )
        : action === "rollback"
          ? await this.db.moduleVersion.findUnique({
              where: { id: current.revisions[0]?.moduleVersionId ?? "" },
            })
          : current.moduleVersion;
    if (!target) throw new AppError(404, "NOT_FOUND", "No rollback history");
    if (action !== "uninstall") {
      if (action === "update" && target.status !== "PUBLISHED")
        throw new AppError(
          422,
          "NOT_PUBLISHED",
          "Update target must be published",
        );
      const downloaded = await this.platform.download(
        current.moduleVersion.module.slug,
        target.version,
      );
      requireValidBundle({ files: downloaded.files });
    }
    return this.prepare(auth, action, {
      installationId,
      slug: current.moduleVersion.module.slug,
      currentVersion: current.moduleVersion.version,
      ...(version ? { version } : {}),
      targetVersion: target.version,
      checksum: target.checksum,
      state: fingerprint(current),
    });
  }

  async approve(auth: AuthContext, id: string, allow: boolean) {
    const projectId = this.project(auth);
    await this.security.membership(auth.userId, projectId, undefined, true);
    const item = await this.db.operationApproval.findFirst({
      where: { id, projectId },
    });
    if (!item) throw new AppError(404, "NOT_FOUND", "Approval not found");
    if (item.action === "publish" && !auth.publisher)
      throw new AppError(
        403,
        "PUBLISHER_REQUIRED",
        "Shared registry publication requires a registry publisher",
      );
    const result = await this.db.operationApproval.updateMany({
      where: {
        id,
        projectId,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
      data: { status: allow ? "APPROVED" : "DENIED", approvedBy: auth.userId },
    });
    if (result.count !== 1)
      throw new AppError(
        409,
        "APPROVAL_EXPIRED",
        "Request expired or was already decided",
      );
    await this.security.audit(
      auth,
      allow ? "approval.approved" : "approval.denied",
      id,
      { operation: item.action },
    );
    return { approved: allow };
  }
  async execute(auth: AuthContext, action: string, id: string) {
    const projectId = this.project(auth);
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`project:${projectId}`}))::text`;
        const item = await tx.operationApproval.findFirst({
          where: {
            id,
            projectId,
            userId: auth.userId,
            grantId: auth.grantId ?? null,
            action,
          },
        });
        if (!item)
          throw new AppError(
            403,
            "APPROVAL_REQUIRED",
            "Approval does not belong to this operation and connection",
          );
        if (item.status === "EXECUTED") return item.result;
        if (
          item.status !== "APPROVED" ||
          item.expiresAt <= new Date() ||
          !item.approvedBy
        )
          throw new AppError(
            403,
            "APPROVAL_REQUIRED",
            "A current approval from an authenticated human is required",
          );
        const approver = await tx.adminUser.findUnique({
          where: { id: item.approvedBy },
        });
        const membership = await tx.projectMembership.findUnique({
          where: { userId_projectId: { userId: item.approvedBy, projectId } },
        });
        if (
          !approver ||
          approver.disabled ||
          !membership ||
          !["OWNER", "ADMIN"].includes(membership.role) ||
          (action === "publish" && !approver.registryPublisher)
        )
          throw new AppError(
            403,
            "APPROVAL_REVOKED",
            "The approving user's permissions are no longer valid",
          );
        const payload = JsonObjectSchema.parse(item.payload);
        if (fingerprint({ projectId, action, payload }) !== item.fingerprint)
          throw new AppError(
            409,
            "APPROVAL_INTEGRITY",
            "Approval payload changed",
          );
        const platform = new Platform(
          tx as unknown as Database,
          this.platform.storage,
          true,
        );
        let result: unknown;
        if (action === "install") {
          const version = await platform.version(
            String(payload.slug),
            String(payload.version),
          );
          if (version.checksum !== payload.checksum)
            throw new AppError(
              409,
              "STALE_APPROVAL",
              "Module checksum changed",
            );
          const installed = await platform.install(projectId, {
            slug: String(payload.slug),
            version: String(payload.version),
            configuration: JsonObjectSchema.parse(payload.configuration),
          });
          result = {
            ...installed,
            adminUrls: (await platform.navigation(projectId))
              .filter((n) => n.installationId === installed.id)
              .map(
                (n) =>
                  `/modules/${installed.id}?path=${encodeURIComponent(n.component)}`,
              ),
          };
        } else if (["uninstall", "update", "rollback"].includes(action)) {
          const installationId = String(payload.installationId);
          const current = await platform.installation(
            projectId,
            installationId,
          );
          if (fingerprint(current) !== payload.state)
            throw new AppError(
              409,
              "STALE_APPROVAL",
              "Installation changed; prepare and approve a new request",
            );
          result =
            action === "uninstall"
              ? await platform.uninstall(projectId, installationId)
              : await platform.update(
                  projectId,
                  installationId,
                  payload.version as string | undefined,
                  action === "rollback",
                );
        } else if (action === "delete_record") {
          const current = await tx.moduleRecord.findFirst({
            where: {
              id: String(payload.recordId),
              projectId,
              moduleSlug: String(payload.slug),
              collection: String(payload.collection),
            },
          });
          if (!current || fingerprint(current) !== payload.state)
            throw new AppError(
              409,
              "STALE_APPROVAL",
              "Record changed; prepare another request",
            );
          result = await platform.deleteRecord(
            projectId,
            String(payload.slug),
            String(payload.collection),
            String(payload.recordId),
          );
        } else if (action === "publish") {
          const draft = await tx.moduleDraft.findFirst({
            where: {
              id: String(payload.draftId),
              projectId,
              checksum: String(payload.checksum),
            },
          });
          if (!draft)
            throw new AppError(404, "NOT_FOUND", "Exact draft not found");
          const bundle = ModuleBundleSchema.parse(draft.bundle);
          const report = requireValidBundle(bundle);
          if (report.checksum !== payload.checksum)
            throw new AppError(
              409,
              "CHECKSUM_MISMATCH",
              "Draft checksum changed",
            );
          await platform.register(bundle);
          result = await platform.publish(draft.slug, draft.version, {
            approved: true,
            checksum: draft.checksum,
            developerReviewed: false,
          });
        } else if (action === "source_operation") {
          const source = await tx.projectDataSource.findFirst({
            where: { projectId, key: String(payload.source), enabled: true },
          });
          const operation =
            this.adapters[String(payload.source)]?.operations?.[
              String(payload.operation)
            ];
          if (
            !source ||
            !operation ||
            !source.allowedOperations.includes(String(payload.operation)) ||
            fingerprint(operation.inputSchema) !== payload.schemaFingerprint
          )
            throw new AppError(
              403,
              "SOURCE_OPERATION_DENIED",
              "Approved developer operation is no longer available",
            );
          const data = JsonObjectSchema.parse(payload.data),
            issues = validateConfiguration(operation.inputSchema, data);
          if (issues.length)
            throw new AppError(
              422,
              "INVALID_INPUT",
              "Operation input is invalid",
              issues,
            );
          // Trusted adapters MUST honor this durable idempotency key at the target.
          // An external service cannot participate in the CMS database transaction.
          await operation.execute({ projectId, data, idempotencyKey: item.id });
          result = {
            completed: true,
            source: source.key,
            operation: String(payload.operation),
          };
        } else
          throw new AppError(
            400,
            "UNKNOWN_OPERATION",
            "Unsupported approval operation",
          );
        await tx.operationApproval.update({
          where: { id },
          data: { status: "EXECUTED", result: json(result) },
        });
        await tx.auditLog.create({
          data: {
            projectId,
            action: "approval.executed",
            entityId: id,
            details: {
              userId: auth.userId,
              grantId: auth.grantId ?? null,
              operation: action,
              approvedBy: item.approvedBy,
            },
          },
        });
        return result;
      },
      { timeout: 30000 },
    );
  }
  async source(auth: AuthContext, key: string) {
    const source = await this.db.projectDataSource.findFirst({
      where: { projectId: this.project(auth), key, enabled: true },
    });
    if (!source || !this.adapters[key])
      throw new AppError(
        403,
        "SOURCE_DENIED",
        "Data source is not enabled for this project",
      );
    const schema = ConfigurationSchemaSchema.parse(source.schema);
    if (schema.type !== "object")
      throw new AppError(
        422,
        "SOURCE_SCHEMA_MISMATCH",
        "Data source schema must be an object",
      );
    return {
      ...source,
      schema: {
        ...schema,
        properties: Object.fromEntries(
          Object.entries(schema.properties ?? {}).filter(([k]) =>
            source.allowedFields.includes(k),
          ),
        ),
        required: (schema.required ?? []).filter((k) =>
          source.allowedFields.includes(k),
        ),
      },
    };
  }
  async dispatch(
    name: string,
    input: Record<string, unknown>,
    auth: AuthContext,
  ): Promise<unknown> {
    const p = this.project(auth),
      platform = this.platform;
    switch (name) {
      case "get_project_context":
        return {
          project: await platform.project(p),
          permissions: auth.scopes,
          boundary: "admin-only",
          workflow: [
            "list_installed_modules",
            "search_modules",
            "reuse or configure",
            "generate_module_draft only if needed",
            "validate and preview",
            "get_module_development_guide before authoring a new bundle",
            "deploy_project_module for private draft, or install_registry_module for shared version",
            "human review only for shared publication, record deletion or external writes",
          ],
        };
      case "get_module_development_guide":
        return moduleGuide;
      case "deploy_project_module": {
        const draft = await this.draft(auth, String(input.draftId));
        const installed = await platform.deployPrivate(p, ModuleBundleSchema.parse(draft.bundle), JsonObjectSchema.parse(input.configuration));
        await this.security.audit(auth, "module.private_deployed", installed.id, { draftId: draft.id });
        return { ...installed, slug: installed.moduleVersion.module.slug, adminUrls: (await platform.navigation(p)).filter(n => n.installationId === installed.id).map(n => `/modules/${installed.id}?path=${encodeURIComponent(n.component)}`) };
      }
      case "install_registry_module": {
        const installed = await platform.install(p, { slug: String(input.slug), version: String(input.version), configuration: JsonObjectSchema.parse(input.configuration) });
        await this.security.audit(auth, "module.direct_installed", installed.id, {});
        return { ...installed, adminUrls: (await platform.navigation(p)).filter(n => n.installationId === installed.id).map(n => `/modules/${installed.id}?path=${encodeURIComponent(n.component)}`) };
      }
      case "change_project_module_version": {
        const id = String(input.installationId);
        if (!input.version && input.action === "update") throw new AppError(400, "VERSION_REQUIRED", "An exact update version is required");
        const updated = await platform.update(p, id, input.version as string | undefined, input.action === "rollback");
        await this.security.audit(auth, "module.direct_version_change", id, {});
        return updated;
      }
      case "get_admin_structure":
        return { navigation: await platform.navigation(p) };
      case "list_available_data_sources": {
        const sources = await this.db.projectDataSource.findMany({
          where: { projectId: p, enabled: true },
        });
        return sources
          .filter((s) => this.adapters[s.key])
          .map((s) => ({
            key: s.key,
            name: s.name,
            fields: s.allowedFields,
            operations: s.allowedOperations.filter(
              (op) =>
                op === "read" ||
                Object.hasOwn(this.adapters[s.key].operations ?? {}, op),
            ),
          }));
      }
      case "get_data_source_schema": {
        const s = await this.source(auth, String(input.source));
        return {
          key: s.key,
          schema: s.schema,
          operations: s.allowedOperations.filter(
            (op) =>
              op === "read" ||
              Object.hasOwn(this.adapters[s.key].operations ?? {}, op),
          ),
          operationSchemas: Object.fromEntries(
            Object.entries(this.adapters[s.key].operations ?? {})
              .filter(([name]) => s.allowedOperations.includes(name))
              .map(([name, operation]) => [name, operation.inputSchema]),
          ),
        };
      }
      case "get_approval_status": {
        const approval = await this.db.operationApproval.findFirst({
          where: {
            id: String(input.approvalId),
            projectId: p,
            userId: auth.userId,
            grantId: auth.grantId ?? null,
          },
          select: { id: true, status: true, action: true, expiresAt: true },
        });
        if (!approval)
          throw new AppError(
            404,
            "NOT_FOUND",
            "Approval not found for this connection",
          );
        return approval;
      }
      case "prepare_data_source_operation": {
        const source = await this.source(auth, String(input.source));
        const operation =
          this.adapters[source.key].operations?.[String(input.operation)];
        if (
          !operation ||
          !source.allowedOperations.includes(String(input.operation))
        )
          throw new AppError(
            403,
            "SOURCE_OPERATION_DENIED",
            "Developer has not enabled this operation",
          );
        const data = JsonObjectSchema.parse(input.data),
          issues = validateConfiguration(operation.inputSchema, data);
        if (issues.length)
          throw new AppError(
            422,
            "INVALID_INPUT",
            "Operation input is invalid",
            issues,
          );
        return this.prepare(auth, "source_operation", {
          source: source.key,
          operation: String(input.operation),
          data,
          schemaFingerprint: fingerprint(operation.inputSchema),
        });
      }
      case "execute_data_source_operation":
        return this.execute(auth, "source_operation", String(input.approvalId));
      case "get_data_source_data": {
        const s = await this.source(auth, String(input.source));
        if (!s.allowedOperations.includes("read"))
          throw new AppError(403, "SOURCE_DENIED", "Read is not permitted");
        const records = (
          await this.adapters[s.key].read({
            projectId: p,
            limit: Number(input.limit),
          })
        )
          .slice(0, Number(input.limit))
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([k]) => s.allowedFields.includes(k)),
            ),
          );
        if (records.some((row) => validateConfiguration(s.schema, row).length))
          throw new AppError(
            422,
            "SOURCE_SCHEMA_MISMATCH",
            "Developer source returned invalid data",
          );
        return { items: records };
      }
      case "search_modules": {
        const modules = await platform.search({
          q: String(input.query),
          limit: 100,
          offset: 0,
        });
        const results = [];
        for (const m of modules) {
          const versions = (await platform.versions(m.slug)).filter(
            (v) =>
              v.status === "PUBLISHED" &&
              isDeclarativeAdminManifest(v.manifest),
          );
          if (versions.length)
            results.push({
              ...m,
              versions: versions.map((v) => ({
                version: v.version,
                checksum: v.checksum,
              })),
            });
        }
        return results;
      }
      case "get_module_details": {
        const module = await platform.module(String(input.slug));
        const versions = module.versions.filter(
          (v) =>
            v.status === "PUBLISHED" && isDeclarativeAdminManifest(v.manifest),
        );
        if (!versions.length)
          throw new AppError(
            404,
            "NOT_FOUND",
            "No published admin-compatible module found",
          );
        return {
          slug: module.slug,
          name: module.name,
          documentation: module.documentation,
          versions: versions.map((v) => ({
            version: v.version,
            checksum: v.checksum,
            manifest: v.manifest,
            status: v.status,
          })),
        };
      }
      case "list_installed_modules":
        return platform.installations(p);
      case "validate_module":
        return this.validate(ModuleBundleSchema.parse(input));
      case "generate_module_draft": {
        const bundle = ModuleBundleSchema.parse(input),
          report = await this.validate(bundle);
        if (!report.valid)
          throw new AppError(
            422,
            "INVALID_MODULE",
            "Module validation failed",
            report,
          );
        const manifest = getManifest(bundle);
        const draft = await this.db.moduleDraft.upsert({
          where: {
            projectId_checksum: { projectId: p, checksum: report.checksum },
          },
          update: {},
          create: {
            projectId: p,
            userId: auth.userId,
            slug: manifest.slug,
            version: manifest.version,
            checksum: report.checksum,
            bundle: json(bundle),
          },
        });
        return {
          draftId: draft.id,
          slug: draft.slug,
          version: draft.version,
          checksum: draft.checksum,
          validation: report,
          status: "DRAFT",
        };
      }
      case "preview_module": {
        const draft = await this.draft(auth, String(input.draftId));
        const bundle = ModuleBundleSchema.parse(draft.bundle);
        requireValidBundle(bundle);
        const manifest = getManifest(bundle);
        return {
          draftId: draft.id,
          checksum: draft.checksum,
          configuration: manifest.defaultConfiguration,
          adminPages: manifest.adminPages.map((page) => ({
            ...page,
            view: ViewNodeSchema.parse(
              parseJson(bundle.files[page.component], page.component),
            ),
          })),
        };
      }
      case "prepare_module_publication": {
        const d = await this.draft(auth, String(input.draftId));
        return this.prepare(auth, "publish", {
          draftId: d.id,
          slug: d.slug,
          version: d.version,
          checksum: d.checksum,
        });
      }
      case "prepare_module_installation":
        return this.prepareInstall(
          auth,
          input as unknown as {
            slug: string;
            version: string;
            configuration: JsonObject;
          },
        );
      case "prepare_module_change":
        return this.prepareChange(
          auth,
          String(input.action),
          String(input.installationId),
          input.version as string | undefined,
        );
      case "prepare_record_deletion": {
        const current = await this.db.moduleRecord.findFirst({
          where: {
            id: String(input.recordId),
            projectId: p,
            moduleSlug: String(input.slug),
            collection: String(input.collection),
          },
        });
        if (!current)
          throw new AppError(
            404,
            "NOT_FOUND",
            "Record not found in this project",
          );
        return this.prepare(auth, "delete_record", {
          ...JsonObjectSchema.parse(input),
          state: fingerprint(current),
        });
      }
      case "install_module":
      case "uninstall_module":
      case "update_module":
      case "rollback_module":
      case "publish_module":
      case "delete_module_record":
        return this.execute(
          auth,
          (
            {
              install_module: "install",
              uninstall_module: "uninstall",
              update_module: "update",
              rollback_module: "rollback",
              publish_module: "publish",
              delete_module_record: "delete_record",
            } as Record<string, string>
          )[name],
          String(input.approvalId),
        );
      case "customize_module": {
        if (
          input.configuration !== undefined &&
          input.filePath === undefined &&
          input.content === undefined
        )
          return platform.changeInstallation(p, String(input.installationId), {
            configuration: JsonObjectSchema.parse(input.configuration),
          });
        if (
          input.configuration === undefined &&
          typeof input.filePath === "string" &&
          typeof input.content === "string"
        )
          return platform.override(
            p,
            String(input.installationId),
            input.filePath,
            input.content,
          );
        throw new AppError(
          400,
          "INVALID_INPUT",
          "Provide configuration OR filePath and content",
        );
      }
      case "get_module_configuration":
      case "get_installation_status":
        return platform.installation(p, String(input.installationId));
      case "get_module_data":
        return platform.records(
          p,
          String(input.slug),
          String(input.collection),
          {
            page: Number(input.page),
            limit: Number(input.limit),
            q: String(input.query),
            filters: {},
          },
        );
      case "create_module_record":
        return platform.saveRecord(
          p,
          String(input.slug),
          String(input.collection),
          JsonObjectSchema.parse(input.data),
          undefined,
          String(input.idempotencyKey),
        );
      case "update_module_record":
        return platform.saveRecord(
          p,
          String(input.slug),
          String(input.collection),
          JsonObjectSchema.parse(input.data),
          String(input.recordId),
        );
      case "get_audit_history":
        return platform.auditLogs(p, Number(input.limit));
      default:
        throw new AppError(404, "TOOL_NOT_FOUND", "Unknown admin MCP tool");
    }
  }
}
