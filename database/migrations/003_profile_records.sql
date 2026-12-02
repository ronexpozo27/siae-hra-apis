ALTER TABLE siae_hra_apis.mock_profiles
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT mock_profiles_id_unique UNIQUE (id);

-- Adaptar los perfiles genéricos disponibles creados antes de las rutas de dominio.
UPDATE siae_hra_apis.mock_profiles
SET payload = CASE service
    WHEN 'hc' THEN '{"attentions":[{"date":"2025-01-01","type":"Control simulado"}]}'::jsonb
    WHEN 'insurance' THEN '{"insurer":"Otra"}'::jsonb
  END,
  version = version + 1
WHERE available AND service IN ('hc', 'insurance')
  AND payload ? 'reference'
  AND NOT (payload ? 'attentions' OR payload ? 'insurer');
