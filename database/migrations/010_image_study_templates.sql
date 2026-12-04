CREATE TABLE IF NOT EXISTS siae_hra_apis.image_study_templates (
  code text PRIMARY KEY CHECK (code ~ '^IMG-SIM-(00[1-9]|0[1-6][0-9]|07[0-5])$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);

INSERT INTO siae_hra_apis.image_study_templates (code, payload)
SELECT code, jsonb_build_object(
  'reports', jsonb_build_array(jsonb_build_object(
    'date', DATE '2025-06-30' - (offset_number + n),
    'study', modality,
    'report', 'Ejemplo académico sin interpretación diagnóstica'
  )),
  'image', jsonb_build_object(
    'code', code, 'dataset', dataset, 'asset', dataset || '-' || lpad(n::text, 3, '0') || '.png'
  )
)
FROM (VALUES
  ('organamnist', 0, 'Tomografía simulada'),
  ('breastmnist', 25, 'Ecografía simulada'),
  ('pneumoniamnist', 50, 'Radiografía simulada')
) AS datasets(dataset, offset_number, modality)
CROSS JOIN generate_series(1, 25) AS images(n)
CROSS JOIN LATERAL (SELECT 'IMG-SIM-' || lpad((offset_number + n)::text, 3, '0') AS code) AS codes
ON CONFLICT (code) DO NOTHING;
