CREATE TABLE siae_hra_apis.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_key text NOT NULL CHECK (subject_key ~ '^[0-9a-f]{64}$'),
  destination text NOT NULL CHECK (destination IN ('lab', 'img')),
  idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pendiente' CHECK (status = 'pendiente'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Adaptar los perfiles genéricos disponibles creados antes de las rutas de dominio.
UPDATE siae_hra_apis.mock_profiles
SET payload = CASE service
    WHEN 'lab' THEN '{"results":[{"date":"2025-01-01","exam":"Hemograma simulado","result":"Resultado ficticio A","status":"disponible"}]}'::jsonb
    WHEN 'img' THEN '{"reports":[{"date":"2025-01-01","study":"Radiografía simulada","report":"Informe ficticio A"}]}'::jsonb
  END,
  version = version + 1
WHERE available AND service IN ('lab', 'img') AND payload ? 'reference'
  AND NOT (payload ? 'results' OR payload ? 'reports');
