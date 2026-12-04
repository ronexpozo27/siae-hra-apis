ALTER TABLE siae_hra_apis.image_study_templates
  DROP CONSTRAINT image_study_templates_code_check,
  ADD CONSTRAINT image_study_templates_code_check CHECK (
    code ~ '^(IMG-SIM-(00[1-9]|0[1-6][0-9]|07[0-5])|RM-SIM-(00[1-9]|01[0-9]|02[0-5]))$'
  );

INSERT INTO siae_hra_apis.image_study_templates (code, payload)
SELECT code, jsonb_build_object(
  'reports', jsonb_build_array(jsonb_build_object(
    'date', DATE '2025-06-30' - n,
    'study', 'Resonancia magnética simulada',
    'report', 'Ejemplo académico sin interpretación diagnóstica'
  )),
  'image', jsonb_build_object(
    'code', code,
    'dataset', 'figshare-brain-mri',
    'asset', 'rm-sim-' || lpad(n::text, 3, '0') || '.png'
  )
)
FROM generate_series(1, 25) AS images(n)
CROSS JOIN LATERAL (SELECT 'RM-SIM-' || lpad(n::text, 3, '0') AS code) AS codes
ON CONFLICT (code) DO NOTHING;
