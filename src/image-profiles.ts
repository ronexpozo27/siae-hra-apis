import type { Pool, PoolClient } from 'pg';
import type { Candidate, MockProfile } from './mock-profiles';

export const modalities = {
  tac: 'organamnist', eco: 'breastmnist', rx: 'pneumoniamnist', rm: 'figshare-brain-mri',
} as const;
export type Modality = keyof typeof modalities;
type ImageResult = MockProfile & { modality: Modality };
type Row = Candidate & { version: number; modality: Modality | ''; deleted: boolean; origin: string };

export function isModality(value: unknown): value is Modality {
  return typeof value === 'string' && Object.hasOwn(modalities, value);
}

export function readModalities(value: unknown): Modality[] | undefined {
  if (Array.isArray(value) && value.length && value.length <= 4
    && value.every(isModality) && new Set(value).size === value.length) return value;
}

export async function withImageSubject<T>(pool: Pool, key: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['siae_hra_apis.mock_profiles:img:' + key]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function queryImages(pool: Pool, key: string, requested: Modality[]): Promise<ImageResult[]> {
  return withImageSubject(pool, key, async client => {
    const rows = await client.query<Row>(`
      SELECT modality, available, payload AS data, version, origin, deleted_at IS NOT NULL AS deleted
      FROM siae_hra_apis.mock_profiles
      WHERE service = 'img' AND subject_key = $1 AND (modality = '' OR modality = ANY($2::text[]))
      FOR UPDATE
    `, [key, requested]);
    const profiles = new Map(rows.rows.map(row => [row.modality, row]));
    const legacy = profiles.get('');
    const results: ImageResult[] = [];
    for (const modality of requested) {
      let row = profiles.get(modality);
      // Las bajas antiguas eran de todo el sujeto; una ficha explícita del tipo tiene prioridad.
      if (!row && legacy && !legacy.available && (legacy.deleted || legacy.origin !== 'automatic')) row = legacy;
      if (!row || (row.available && !row.deleted && !Object.hasOwn(row.data, 'image'))) {
        const { rows: [template] } = await client.query<{ payload: Extract<Candidate, { available: true }>['data'] }>(
          "SELECT payload FROM siae_hra_apis.image_study_templates WHERE payload #>> '{image,dataset}' = $1 ORDER BY random() LIMIT 1",
          [modalities[modality]],
        );
        if (!template) throw new Error('No hay plantillas para la modalidad.');
        if (row?.available) {
          const data = { ...template.payload, ...row.data };
          await client.query(`
            UPDATE siae_hra_apis.mock_profiles SET payload = $3, version = version + 1
            WHERE service = 'img' AND subject_key = $1 AND modality = $2
          `, [key, modality, data]);
          row = { ...row, data, version: row.version + 1 };
        } else {
          await client.query(`
            INSERT INTO siae_hra_apis.mock_profiles(service, subject_key, modality, available, payload, origin)
            VALUES ('img', $1, $2, true, $3, 'automatic')
          `, [key, modality, template.payload]);
          row = { modality, available: true, data: template.payload, version: 1, deleted: false, origin: 'automatic' };
        }
      }
      const { available, data, version } = row;
      results.push(available ? { modality, simulated: true, available, data, version }
        : { modality, simulated: true, available, data, version });
    }
    return results;
  });
}
