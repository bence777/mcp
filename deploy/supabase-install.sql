-- Generated from the repository's versioned Prisma migrations.
-- Run in Supabase SQL Editor on the intended CMS database. No rows are reset or deleted.
-- Existing Prisma history/checksums are verified; incompatible partial installations fail atomically.
BEGIN;
SET LOCAL search_path = public;
SELECT pg_advisory_xact_lock(hashtext('ecms:sql-editor-install'));
DO $ecms_preflight$ BEGIN
  IF to_regclass('_prisma_migrations') IS NULL AND
     (to_regclass('"Project"') IS NOT NULL OR to_regclass('"AdminUser"') IS NOT NULL) THEN
    RAISE EXCEPTION 'CMS tables exist without Prisma migration history. Inspect/baseline this database before installing; no data was changed.';
  END IF;
END $ecms_preflight$;
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);

-- 20261130144328_init_registry
DO $ecms_apply$
DECLARE previous RECORD;
BEGIN
  SELECT * INTO previous FROM "_prisma_migrations"
  WHERE migration_name = '20261130144328_init_registry' AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    IF previous.finished_at IS NULL OR previous.checksum <> '5e55d2f15c630d271ff181922d15027037b491ce33e78d5d6972c56506ecd881' THEN
      RAISE EXCEPTION 'Incomplete or changed migration: 20261130144328_init_registry. Inspect before proceeding.';
    END IF;
  ELSE
    EXECUTE $migration_5e55d2f15c630d27$
-- CreateEnum
CREATE TYPE "ModuleType" AS ENUM ('COMPONENT', 'FEATURE', 'INTEGRATION', 'ADMIN');

-- CreateEnum
CREATE TYPE "ModuleStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'DEPRECATED');

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Module" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "type" "ModuleType" NOT NULL,
    "status" "ModuleStatus" NOT NULL DEFAULT 'DRAFT',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Module_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModuleVersion" (
    "id" TEXT NOT NULL,
    "moduleId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "sourcePath" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModuleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModuleInstallation" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "moduleVersionId" TEXT NOT NULL,
    "configuration" JSONB NOT NULL DEFAULT '{}',
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModuleInstallation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModuleOverride" (
    "id" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModuleOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Project_slug_key" ON "Project"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Module_slug_key" ON "Module"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "ModuleVersion_moduleId_version_key" ON "ModuleVersion"("moduleId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ModuleInstallation_projectId_moduleVersionId_key" ON "ModuleInstallation"("projectId", "moduleVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "ModuleOverride_installationId_filePath_key" ON "ModuleOverride"("installationId", "filePath");

-- AddForeignKey
ALTER TABLE "ModuleVersion" ADD CONSTRAINT "ModuleVersion_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "Module"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModuleInstallation" ADD CONSTRAINT "ModuleInstallation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModuleInstallation" ADD CONSTRAINT "ModuleInstallation_moduleVersionId_fkey" FOREIGN KEY ("moduleVersionId") REFERENCES "ModuleVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModuleOverride" ADD CONSTRAINT "ModuleOverride_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "ModuleInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

$migration_5e55d2f15c630d27$;
    INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
    VALUES (gen_random_uuid()::text, '5e55d2f15c630d271ff181922d15027037b491ce33e78d5d6972c56506ecd881', clock_timestamp(), '20261130144328_init_registry', 1);
  END IF;
END $ecms_apply$;

-- 20261130160000_platform_mvp
DO $ecms_apply$
DECLARE previous RECORD;
BEGIN
  SELECT * INTO previous FROM "_prisma_migrations"
  WHERE migration_name = '20261130160000_platform_mvp' AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    IF previous.finished_at IS NULL OR previous.checksum <> '03b76e8d2d403577c840f73a1b5e5769f536eeb5668696745c6a83f7b57f1d31' THEN
      RAISE EXCEPTION 'Incomplete or changed migration: 20261130160000_platform_mvp. Inspect before proceeding.';
    END IF;
  ELSE
    EXECUTE $migration_03b76e8d2d403577$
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

$migration_03b76e8d2d403577$;
    INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
    VALUES (gen_random_uuid()::text, '03b76e8d2d403577c840f73a1b5e5769f536eeb5668696745c6a83f7b57f1d31', clock_timestamp(), '20261130160000_platform_mvp', 1);
  END IF;
END $ecms_apply$;

-- 20261130200000_admin_remote_mcp
DO $ecms_apply$
DECLARE previous RECORD;
BEGIN
  SELECT * INTO previous FROM "_prisma_migrations"
  WHERE migration_name = '20261130200000_admin_remote_mcp' AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    IF previous.finished_at IS NULL OR previous.checksum <> '17d4ba730c12dee10a2018890a84072f0cc35c0c85b148e4a6070df3ecdeb068' THEN
      RAISE EXCEPTION 'Incomplete or changed migration: 20261130200000_admin_remote_mcp. Inspect before proceeding.';
    END IF;
  ELSE
    EXECUTE $migration_17d4ba730c12dee1$
-- Additive admin-only remote MCP identity, authorization and review tables.
CREATE TABLE "AdminUser" ("id" TEXT NOT NULL, "email" TEXT NOT NULL, "passwordHash" TEXT NOT NULL, "registryPublisher" BOOLEAN NOT NULL DEFAULT false, "disabled" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id"));
CREATE TABLE "ProjectMembership" ("id" TEXT NOT NULL, "userId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "role" TEXT NOT NULL DEFAULT 'VIEWER', CONSTRAINT "ProjectMembership_pkey" PRIMARY KEY ("id"));
CREATE TABLE "AdminSession" ("id" TEXT NOT NULL, "userId" TEXT NOT NULL, "csrfToken" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id"));
CREATE TABLE "OAuthClient" ("id" TEXT NOT NULL, "name" TEXT NOT NULL, "redirectUris" TEXT[], "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "OAuthClient_pkey" PRIMARY KEY ("id"));
CREATE TABLE "OAuthRequest" ("id" TEXT NOT NULL, "clientId" TEXT NOT NULL, "redirectUri" TEXT NOT NULL, "resource" TEXT NOT NULL, "challenge" TEXT NOT NULL, "state" TEXT, "scopes" TEXT[], "expiresAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "OAuthRequest_pkey" PRIMARY KEY ("id"));
CREATE TABLE "OAuthCode" ("id" TEXT NOT NULL, "grantId" TEXT NOT NULL, "redirectUri" TEXT NOT NULL, "challenge" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "OAuthCode_pkey" PRIMARY KEY ("id"));
CREATE TABLE "OAuthGrant" ("id" TEXT NOT NULL, "userId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "clientId" TEXT NOT NULL, "scopes" TEXT[], "revokedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "OAuthGrant_pkey" PRIMARY KEY ("id"));
CREATE TABLE "OAuthToken" ("id" TEXT NOT NULL, "grantId" TEXT NOT NULL, "kind" TEXT NOT NULL, "usedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "OAuthToken_pkey" PRIMARY KEY ("id"));
CREATE TABLE "ModuleDraft" ("id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "userId" TEXT NOT NULL, "slug" TEXT NOT NULL, "version" TEXT NOT NULL, "checksum" TEXT NOT NULL, "bundle" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ModuleDraft_pkey" PRIMARY KEY ("id"));
CREATE TABLE "OperationApproval" ("id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "userId" TEXT NOT NULL, "grantId" TEXT, "action" TEXT NOT NULL, "payload" JSONB NOT NULL, "fingerprint" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PENDING', "approvedBy" TEXT, "expiresAt" TIMESTAMP(3) NOT NULL, "result" JSONB, "errorCode" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "OperationApproval_pkey" PRIMARY KEY ("id"));
CREATE TABLE "ProjectDataSource" ("id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "key" TEXT NOT NULL, "name" TEXT NOT NULL, "schema" JSONB NOT NULL, "allowedOperations" TEXT[] DEFAULT ARRAY['read']::TEXT[], "allowedFields" TEXT[], "enabled" BOOLEAN NOT NULL DEFAULT true, CONSTRAINT "ProjectDataSource_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser" ("email");
CREATE UNIQUE INDEX "ProjectMembership_userId_projectId_key" ON "ProjectMembership" ("userId", "projectId");
CREATE INDEX "ProjectMembership_projectId_idx" ON "ProjectMembership" ("projectId");
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession" ("expiresAt");
CREATE INDEX "OAuthGrant_projectId_userId_idx" ON "OAuthGrant" ("projectId", "userId");
CREATE INDEX "OAuthToken_grantId_idx" ON "OAuthToken" ("grantId");
CREATE INDEX "OAuthToken_expiresAt_idx" ON "OAuthToken" ("expiresAt");
CREATE UNIQUE INDEX "ModuleDraft_projectId_checksum_key" ON "ModuleDraft" ("projectId", "checksum");
CREATE INDEX "OperationApproval_projectId_status_idx" ON "OperationApproval" ("projectId", "status");
CREATE UNIQUE INDEX "ProjectDataSource_projectId_key_key" ON "ProjectDataSource" ("projectId", "key");
ALTER TABLE "ProjectMembership" ADD CONSTRAINT "ProjectMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectMembership" ADD CONSTRAINT "ProjectMembership_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdminSession" ADD CONSTRAINT "AdminSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OAuthRequest" ADD CONSTRAINT "OAuthRequest_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "OAuthClient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OAuthCode" ADD CONSTRAINT "OAuthCode_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "OAuthGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OAuthGrant" ADD CONSTRAINT "OAuthGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OAuthGrant" ADD CONSTRAINT "OAuthGrant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OAuthGrant" ADD CONSTRAINT "OAuthGrant_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "OAuthClient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OAuthToken" ADD CONSTRAINT "OAuthToken_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "OAuthGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ModuleDraft" ADD CONSTRAINT "ModuleDraft_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ModuleDraft" ADD CONSTRAINT "ModuleDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OperationApproval" ADD CONSTRAINT "OperationApproval_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OperationApproval" ADD CONSTRAINT "OperationApproval_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectDataSource" ADD CONSTRAINT "ProjectDataSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "MutationReceipt" ("id" TEXT NOT NULL, "fingerprint" TEXT NOT NULL, "result" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "MutationReceipt_pkey" PRIMARY KEY ("id"));

$migration_17d4ba730c12dee1$;
    INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
    VALUES (gen_random_uuid()::text, '17d4ba730c12dee10a2018890a84072f0cc35c0c85b148e4a6070df3ecdeb068', clock_timestamp(), '20261130200000_admin_remote_mcp', 1);
  END IF;
END $ecms_apply$;

-- 20261201090000_serverless_state
DO $ecms_apply$
DECLARE previous RECORD;
BEGIN
  SELECT * INTO previous FROM "_prisma_migrations"
  WHERE migration_name = '20261201090000_serverless_state' AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    IF previous.finished_at IS NULL OR previous.checksum <> '9f2a47f95aa536d8c843fcc417bf34c386fab8b0c1ca9de9a3c014c28c7ceb45' THEN
      RAISE EXCEPTION 'Incomplete or changed migration: 20261201090000_serverless_state. Inspect before proceeding.';
    END IF;
  ELSE
    EXECUTE $migration_9f2a47f95aa536d8$
CREATE TABLE "RateLimitBucket" (
  "id" TEXT PRIMARY KEY,
  "count" INTEGER NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "RateLimitBucket_expiresAt_idx" ON "RateLimitBucket"("expiresAt");

-- CMS tables are server-only. No Data API policies; table owners retain Prisma access.
DO $$
DECLARE tab text; role_name text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['Project','Module','ModuleVersion','ModuleInstallation','ModuleOverride','InstallationRevision','Page','PageComponent','ModuleRecord','AuditLog','AdminUser','ProjectMembership','AdminSession','OAuthClient','OAuthRequest','OAuthCode','OAuthGrant','OAuthToken','ModuleDraft','OperationApproval','ProjectDataSource','MutationReceipt','RateLimitBucket'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', tab);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', tab, role_name);
      END IF;
    END LOOP;
  END LOOP;
END $$;

$migration_9f2a47f95aa536d8$;
    INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
    VALUES (gen_random_uuid()::text, '9f2a47f95aa536d8c843fcc417bf34c386fab8b0c1ca9de9a3c014c28c7ceb45', clock_timestamp(), '20261201090000_serverless_state', 1);
  END IF;
END $ecms_apply$;

-- 20261201120000_supabase_auth
DO $ecms_apply$
DECLARE previous RECORD;
BEGIN
  SELECT * INTO previous FROM "_prisma_migrations"
  WHERE migration_name = '20261201120000_supabase_auth' AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    IF previous.finished_at IS NULL OR previous.checksum <> '7113280188c98f968f19ef59bf6c5ef0398aebc2634cfe0a86718631ce65c7f4' THEN
      RAISE EXCEPTION 'Incomplete or changed migration: 20261201120000_supabase_auth. Inspect before proceeding.';
    END IF;
  ELSE
    EXECUTE $migration_7113280188c98f96$
-- Additive and idempotent: can be applied in SQL Editor before application deployment.
ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "supabaseUserId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "AdminUser_supabaseUserId_key" ON "AdminUser"("supabaseUserId");

$migration_7113280188c98f96$;
    INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
    VALUES (gen_random_uuid()::text, '7113280188c98f968f19ef59bf6c5ef0398aebc2634cfe0a86718631ce65c7f4', clock_timestamp(), '20261201120000_supabase_auth', 1);
  END IF;
END $ecms_apply$;

ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "_prisma_migrations" FROM PUBLIC;
DO $ecms_privileges$ DECLARE role_name TEXT; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "_prisma_migrations" FROM %I', role_name);
    END IF;
  END LOOP;
END $ecms_privileges$;
COMMIT;
