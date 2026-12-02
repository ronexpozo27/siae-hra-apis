CREATE TABLE siae_hra_apis.mock_profiles (
  service text NOT NULL CHECK (service IN ('hc', 'insurance', 'lab', 'img')),
  subject_key text NOT NULL CHECK (subject_key ~ '^[0-9a-f]{64}$'),
  available boolean NOT NULL,
  payload jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (service, subject_key),
  CHECK (
    (available AND payload IS NOT NULL AND jsonb_typeof(payload) = 'object')
    OR (NOT available AND payload IS NULL)
  )
);
