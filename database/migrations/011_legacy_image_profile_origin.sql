-- Antes de 004 no exist?an las altas de Im?genes mediante CRUD.
UPDATE siae_hra_apis.mock_profiles
SET origin = 'automatic'
WHERE service = 'img' AND origin = 'unknown' AND version = 1 AND deleted_at IS NULL
  AND (NOT available OR NOT (payload ? 'image'))
  AND created_at < (
    SELECT applied_at FROM public.schema_migrations WHERE filename = '004_diagnostic_orders.sql'
  );
