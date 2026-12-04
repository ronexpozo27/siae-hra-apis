import type { Pool } from 'pg';
import { withImageSubject, type Modality } from './image-profiles';
import type { Candidate, MockService } from './mock-profiles';

type RecordRow = Candidate & { id: string; subjectKey: string; version: number; modality?: string };
const table = 'siae_hra_apis.mock_profiles';
const fields = 'id, subject_key AS "subjectKey", available, payload AS data, version';

export function profileRecords(pool: Pool, service: MockService) {
  const recordFields = service === 'img' ? fields + ', modality' : fields;
  return {
    async list() {
      const { rows } = await pool.query<RecordRow>(`
        SELECT ${recordFields} FROM ${table}
        WHERE service = $1 AND deleted_at IS NULL ORDER BY created_at, id
      `, [service]);
      return rows.map(row => ({ simulated: true, ...row }));
    },
    async find(id: string) {
      const { rows } = await pool.query<RecordRow>(`
        SELECT ${recordFields} FROM ${table} WHERE service = $1 AND id = $2 AND deleted_at IS NULL
      `, [service, id]);
      return rows[0];
    },
    async create(subjectKey: string, profile: Candidate, modality: Modality | '' = '') {
      const write = async (db: Pick<Pool, 'query'>) => (await db.query<RecordRow>(`
        INSERT INTO ${table} AS current (service, subject_key, available, payload, origin, modality)
        VALUES ($1, $2, $3, $4, 'manual', $5)
        ON CONFLICT (service, subject_key, modality) DO UPDATE SET
          available = EXCLUDED.available, payload = EXCLUDED.payload,
          version = current.version + 1, deleted_at = NULL, origin = 'manual'
        WHERE current.deleted_at IS NOT NULL
          OR (NOT current.available AND EXCLUDED.available)
        RETURNING ${recordFields}
      `, [service, subjectKey, profile.available, profile.data, modality])).rows[0];
      return service === 'img' ? withImageSubject(pool, subjectKey, write) : write(pool);
    },
    async update(id: string, profile: Candidate) {
      const { rows } = await pool.query<RecordRow>(`
        UPDATE ${table} SET available = $3,
          payload = CASE WHEN service = 'hc' AND $3 AND payload ? 'summary'
            THEN jsonb_set(payload || $4::jsonb, '{summary,reviewCount}',
              to_jsonb(greatest((payload #>> '{summary,reviewCount}')::int, jsonb_array_length($4::jsonb -> 'attentions'))))
            WHEN service = 'lab' AND $3 AND payload ? 'panel' THEN payload || $4::jsonb
            WHEN service = 'img' AND $3 AND payload ? 'image' THEN payload || $4::jsonb
            ELSE $4::jsonb END,
          version = version + 1, origin = 'manual'
        WHERE service = $1 AND id = $2 AND deleted_at IS NULL
        RETURNING ${recordFields}
      `, [service, id, profile.available, profile.data]);
      return rows[0];
    },
    async remove(id: string) {
      const { rows } = await pool.query<RecordRow>(`
        UPDATE ${table} SET available = false, payload = NULL, version = version + 1, deleted_at = now(), origin = 'manual'
        WHERE service = $1 AND id = $2 AND deleted_at IS NULL
        RETURNING ${recordFields}
      `, [service, id]);
      return rows[0];
    },
  };
}
