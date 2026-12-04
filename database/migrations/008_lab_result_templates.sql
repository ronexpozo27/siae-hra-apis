CREATE TABLE IF NOT EXISTS siae_hra_apis.lab_result_templates (
  code text PRIMARY KEY CHECK (code ~ '^LAB-SIM-(00[1-9]|0[1-9][0-9]|100)$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);

INSERT INTO siae_hra_apis.lab_result_templates (code, payload)
SELECT code, jsonb_build_object(
  'results', jsonb_build_array(jsonb_build_object('date', exam_date,
    'exam', 'Panel simulado de laboratorio', 'result', 'Resultado ficticio A', 'status', 'disponible')),
  'panel', jsonb_build_object('code', code, 'date', exam_date, 'groups', (
    SELECT jsonb_agg(jsonb_build_object('name', name, 'rows', rows) ORDER BY position)
    FROM (
      SELECT position, name, jsonb_agg(jsonb_build_object('exam', exam, 'result', result, 'unit', unit) ORDER BY item) AS rows
      FROM (VALUES
        (1, 'Hemograma', 1, 'Hemoglobina', (12.0 + n % 47 * 0.1)::text, 'g/dL'),
        (1, 'Hemograma', 2, 'Hematocrito', (36.0 + n % 47 * 0.3)::text, '%'),
        (1, 'Hemograma', 3, 'Leucocitos', (4200 + n * 53)::text, 'células/µL'),
        (1, 'Hemograma', 4, 'Plaquetas', (155000 + n * 2370)::text, 'células/µL'),
        (2, 'Bioquímica', 1, 'Glucosa', (72 + n * 7 % 48)::text, 'mg/dL'),
        (2, 'Bioquímica', 2, 'Urea', (17 + n * 3 % 30)::text, 'mg/dL'),
        (2, 'Bioquímica', 3, 'Creatinina', (0.62 + n % 61 * 0.01)::text, 'mg/dL'),
        (3, 'Perfil lipídico', 1, 'Colesterol total', (hdl + ldl + triglycerides / 5)::text, 'mg/dL'),
        (3, 'Perfil lipídico', 2, 'HDL', hdl::text, 'mg/dL'),
        (3, 'Perfil lipídico', 3, 'LDL', ldl::text, 'mg/dL'),
        (3, 'Perfil lipídico', 4, 'Triglicéridos', triglycerides::text, 'mg/dL'),
        (4, 'Coagulación', 1, 'Tiempo de protrombina', (10.8 + n % 38 * 0.1)::text, 's'),
        (4, 'Coagulación', 2, 'INR', round((10.8 + n % 38 * 0.1) / 12.5, 2)::text, 'adimensional'),
        (5, 'Examen de orina', 1, 'Color', (ARRAY['Amarillo claro', 'Amarillo', 'Ámbar'])[n % 3 + 1], ''),
        (5, 'Examen de orina', 2, 'Aspecto', (ARRAY['Transparente', 'Ligeramente turbio'])[n % 2 + 1], ''),
        (5, 'Examen de orina', 3, 'pH', (5.0 + n % 31 * 0.1)::text, 'adimensional'),
        (5, 'Examen de orina', 4, 'Proteínas', CASE WHEN n % 7 = 0 THEN 'Trazas' ELSE 'Negativo' END, ''),
        (5, 'Examen de orina', 5, 'Glucosa', CASE WHEN n % 11 = 0 THEN 'Trazas' ELSE 'Negativo' END, '')
      ) AS measures(position, name, item, exam, result, unit)
      GROUP BY position, name
    ) AS groups
  ))
)
FROM generate_series(1, 100) AS templates(n)
CROSS JOIN LATERAL (SELECT 'LAB-SIM-' || lpad(n::text, 3, '0') AS code,
  DATE '2025-06-30' - n * 2 AS exam_date, 38 + n % 34 AS hdl, 70 + n * 3 % 83 AS ldl,
  65 + n * 8 % 126 AS triglycerides) AS attributes
ON CONFLICT (code) DO NOTHING;

-- Antes de 003 no existían altas manuales. No se reclasifican las ausencias ambiguas.
UPDATE siae_hra_apis.mock_profiles
SET origin = 'automatic'
WHERE service = 'lab' AND NOT available AND version = 1 AND deleted_at IS NULL AND origin = 'unknown'
  AND created_at < (
    SELECT applied_at FROM public.schema_migrations WHERE filename = '003_profile_records.sql'
  );
