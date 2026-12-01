-- Additive and idempotent: can be applied in SQL Editor before application deployment.
ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "supabaseUserId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "AdminUser_supabaseUserId_key" ON "AdminUser"("supabaseUserId");
