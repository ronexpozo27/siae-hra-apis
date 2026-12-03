-- Renombrar la categoría en el catálogo para futuras asignaciones.
UPDATE siae_hra_apis.lab_result_templates
SET payload = jsonb_set(payload, '{panel,groups,0,name}', '"Hematología"'::jsonb)
WHERE payload #>> '{panel,groups,0,name}' = 'Hemograma';

-- Una fila previa a las altas manuales tiene procedencia automática demostrable.
UPDATE siae_hra_apis.mock_profiles
SET origin = 'automatic'
WHERE service = 'lab' AND available AND NOT (payload ? 'panel')
  AND origin = 'unknown' AND version = 1 AND deleted_at IS NULL
  AND created_at < (
    SELECT applied_at FROM public.schema_migrations WHERE filename = '003_profile_records.sql'
  );

-- Seleccionar una plantilla de forma independiente para cada perfil comprobado.
DO $$
DECLARE
  legacy_key text;
BEGIN
  IF (SELECT count(*) FROM siae_hra_apis.lab_result_templates) <> 100 THEN
    RAISE EXCEPTION 'El catálogo LAB debe contener 100 plantillas';
  END IF;

  FOR legacy_key IN
    SELECT subject_key FROM siae_hra_apis.mock_profiles
    WHERE service = 'lab' AND available AND NOT (payload ? 'panel')
      AND origin = 'automatic' AND version = 1 AND deleted_at IS NULL
    FOR UPDATE
  LOOP
    UPDATE siae_hra_apis.mock_profiles
    SET payload = (SELECT payload FROM siae_hra_apis.lab_result_templates ORDER BY random() LIMIT 1),
        version = version + 1
    WHERE service = 'lab' AND subject_key = legacy_key;
  END LOOP;
END;
$$;
