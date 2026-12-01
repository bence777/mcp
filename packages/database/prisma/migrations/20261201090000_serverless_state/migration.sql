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
