-- Run once in Supabase SQL Editor on the intended dedicated CMS project.
-- No Auth users, public URLs, client policies, or automated publication.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('ecms-modules', 'ecms-modules', false, 2097152)
ON CONFLICT (id) DO NOTHING;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'ecms-modules' AND public) THEN
    RAISE EXCEPTION 'ecms-modules must be private; inspect existing bucket before proceeding';
  END IF;
END $$;
-- No policies granting anon/authenticated access to this bucket should exist.
-- Server secret key is used only by the CMS backend.
