ALTER TABLE siae_hra_apis.orders
  DROP CONSTRAINT orders_destination_check,
  DROP CONSTRAINT orders_status_check,
  ADD CONSTRAINT orders_destination_check CHECK (destination IN ('lab', 'img', 'pharmacy', 'blood')),
  ADD CONSTRAINT orders_status_check CHECK (status IN ('pendiente', 'atendida', 'cancelada')),
  ADD COLUMN deleted_at timestamptz;

CREATE TABLE siae_hra_apis.pharmacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_key text NOT NULL CHECK (subject_key ~ '^[0-9a-f]{64}$'),
  section text NOT NULL CHECK (char_length(btrim(section)) BETWEEN 1 AND 100),
  room text NOT NULL CHECK (char_length(btrim(room)) BETWEEN 1 AND 100),
  bed text NOT NULL CHECK (char_length(btrim(bed)) BETWEEN 1 AND 100),
  medication text NOT NULL CHECK (char_length(btrim(medication)) BETWEEN 1 AND 100),
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'atendida', 'cancelada')),
  idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key ~ '^[0-9a-f]{64}$'),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX pharmacy_requests_subject_active_idx
  ON siae_hra_apis.pharmacy_requests (subject_key, created_at, id)
  WHERE deleted_at IS NULL;
