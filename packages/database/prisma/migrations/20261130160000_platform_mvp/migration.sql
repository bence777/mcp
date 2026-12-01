-- Additive migration: existing projects, versions, installations and overrides are retained.
ALTER TABLE "Module" ADD COLUMN "capabilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "documentation" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ModuleVersion" ADD COLUMN "status" "ModuleStatus" NOT NULL DEFAULT 'DRAFT', ADD COLUMN "validationStatus" TEXT NOT NULL DEFAULT 'PENDING', ADD COLUMN "validationReport" JSONB, ADD COLUMN "publishedAt" TIMESTAMP(3);
ALTER TABLE "ModuleInstallation" ADD COLUMN "moduleSlug" TEXT, ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "materializedPath" TEXT;
CREATE UNIQUE INDEX "ModuleInstallation_projectId_moduleSlug_key" ON "ModuleInstallation"("projectId", "moduleSlug");
CREATE TABLE "InstallationRevision" (
 "id" TEXT NOT NULL, "installationId" TEXT NOT NULL, "moduleVersionId" TEXT NOT NULL,
 "configuration" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "InstallationRevision_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "InstallationRevision_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "ModuleInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "Page" (
 "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "title" TEXT NOT NULL, "path" TEXT NOT NULL,
 "seoTitle" TEXT NOT NULL DEFAULT '', "seoDescription" TEXT NOT NULL DEFAULT '', "published" JSONB, "publishedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "Page_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "Page_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Page_projectId_path_key" ON "Page"("projectId", "path");
CREATE TABLE "PageComponent" (
 "id" TEXT NOT NULL, "pageId" TEXT NOT NULL, "installationId" TEXT NOT NULL, "position" INTEGER NOT NULL, "configuration" JSONB NOT NULL DEFAULT '{}',
 CONSTRAINT "PageComponent_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "PageComponent_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "PageComponent_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "ModuleInstallation"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PageComponent_pageId_position_idx" ON "PageComponent"("pageId", "position");
CREATE TABLE "ModuleRecord" (
 "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "moduleSlug" TEXT NOT NULL, "collection" TEXT NOT NULL, "data" JSONB NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "ModuleRecord_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "ModuleRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ModuleRecord_projectId_moduleSlug_collection_createdAt_idx" ON "ModuleRecord"("projectId", "moduleSlug", "collection", "createdAt");
CREATE TABLE "AuditLog" (
 "id" TEXT NOT NULL, "projectId" TEXT, "action" TEXT NOT NULL, "entityId" TEXT NOT NULL, "details" JSONB NOT NULL DEFAULT '{}', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditLog_projectId_createdAt_idx" ON "AuditLog"("projectId", "createdAt");
-- PostgreSQL native, local lexical search; no embeddings or external service.
CREATE INDEX "Module_search_idx" ON "Module" USING GIN (
 to_tsvector('simple', "name" || ' ' || "description" || ' ' || "documentation")
);
