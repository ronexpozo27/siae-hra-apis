ALTER TABLE siae_hra_apis.mock_profiles
  ADD COLUMN origin text NOT NULL DEFAULT 'unknown'
    CHECK (origin IN ('unknown', 'automatic', 'manual'));

-- Antes de 003 no existían las altas manuales. Las altas posteriores sin
-- metadatos de procedencia son ambiguas, incluso cuando su versión es 1.
UPDATE siae_hra_apis.mock_profiles
SET origin = 'automatic'
WHERE service = 'hc' AND NOT available AND version = 1 AND deleted_at IS NULL
  AND created_at < (
    SELECT applied_at FROM public.schema_migrations WHERE filename = '003_profile_records.sql'
  );
