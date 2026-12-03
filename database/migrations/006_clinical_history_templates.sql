CREATE TABLE IF NOT EXISTS siae_hra_apis.clinical_history_templates (
  code text PRIMARY KEY CHECK (code ~ '^HC-SIM-(00[1-9]|0[1-9][0-9]|100)$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);

INSERT INTO siae_hra_apis.clinical_history_templates (code, payload)
SELECT code, jsonb_build_object(
  'attentions', (
    SELECT jsonb_agg(jsonb_build_object(
      'date', DATE '2025-06-30' - (n * 3 + step * 94),
      'type', (ARRAY['Control simulado', 'Evaluación simulada', 'Seguimiento simulado'])[(n + step) % 3 + 1]
    ) ORDER BY step)
    FROM generate_series(0, 2) AS steps(step)
  ),
  'summary', jsonb_build_object(
    'code', code,
    'bloodGroup', (ARRAY['O', 'A', 'B', 'AB'])[(n - 1) % 4 + 1],
    'rh', CASE WHEN (n - 1) / 4 % 4 = 0 THEN '-' ELSE '+' END,
    'allergies', CASE n % 4
      WHEN 0 THEN '[]'::jsonb
      WHEN 1 THEN jsonb_build_array('Polen (simulado)')
      WHEN 2 THEN jsonb_build_array('Látex (simulado)')
      ELSE jsonb_build_array('Ácaros (simulado)') END,
    'reviewCount', 3 + n % 15,
    'medications', CASE WHEN n % 5 = 0 THEN '[]'::jsonb ELSE jsonb_build_array(
      jsonb_build_object('date', DATE '2025-06-30' - (n * 3 + 2), 'name',
        (ARRAY['Producto ficticio A', 'Producto ficticio B', 'Producto ficticio C'])[(n - 1) % 3 + 1])
    ) END,
    'background', (ARRAY[
      'Sin antecedentes registrados en la simulación',
      'Antecedente ficticio de rinitis estacional',
      'Antecedente ficticio de fractura antigua',
      'Antecedente ficticio de cirugía previa',
      'Antecedente ficticio de dermatitis'
    ])[(n - 1) % 5 + 1]
  )
)
FROM generate_series(1, 100) AS templates(n)
CROSS JOIN LATERAL (SELECT 'HC-SIM-' || lpad(n::text, 3, '0') AS code) AS codes
ON CONFLICT (code) DO NOTHING;
