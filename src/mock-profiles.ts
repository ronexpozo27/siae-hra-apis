import { randomInt, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

export type MockService = 'hc' | 'insurance' | 'lab' | 'img';
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type Payload = { [key: string]: JsonValue };
export type Candidate = { available: true; data: Payload } | { available: false; data: null };
type ProfileRow = Candidate & { version: number };
export type MockProfile = ProfileRow & { simulated: true };
type StoredProfile = ProfileRow & { recoverable: boolean };

function publicProfile({ available, data, version }: StoredProfile): MockProfile {
  return available ? { simulated: true, available, data, version }
    : { simulated: true, available, data, version };
}

export function validSubjectKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

function generateCandidate(): Candidate {
  if (randomInt(2) === 0) return { available: false, data: null };
  return { available: true, data: { reference: randomUUID() } };
}

export async function getOrCreateMockProfile(
  pool: Pool,
  service: MockService,
  subjectKey: string,
  generate: (client: PoolClient) => Candidate | Promise<Candidate> = generateCandidate,
): Promise<MockProfile> {
  if (!validSubjectKey(subjectKey)) {
    throw new TypeError('Se requiere un subjectKey HMAC-SHA256 en hexadecimal.');
  }

  const key = [service, subjectKey];
  const select = `
    SELECT available, payload AS data, version,
      ((service IN ('hc', 'lab', 'img') AND NOT available
        OR service = 'img' AND available AND version = 1 AND NOT (payload ? 'image')) AND origin = 'automatic' AND deleted_at IS NULL) AS recoverable
    FROM siae_hra_apis.mock_profiles
    WHERE service = $1 AND subject_key = $2
  `;
  const existing = (await pool.query<StoredProfile>(select, key)).rows[0];
  if (existing && !existing.recoverable) return publicProfile(existing);

  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // Serializar solo las altas de la misma clave y volver a leer tras obtener el bloqueo.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `siae_hra_apis.mock_profiles:${service}:${subjectKey}`,
    ]);
    let profile = (await client.query<StoredProfile>(select + ' FOR UPDATE', key)).rows[0];
    if (profile?.recoverable) {
      const candidate = await generate(client);
      if (candidate.available) {
        await client.query(`
          UPDATE siae_hra_apis.mock_profiles
          SET available = true, payload = $3, version = version + 1
          WHERE service = $1 AND subject_key = $2
        `, [...key, candidate.data]);
        profile = { ...candidate, version: profile.version + 1, recoverable: false };
      }
    }
    if (!profile) {
      const candidate = await generate(client);
      await client.query(`
        INSERT INTO siae_hra_apis.mock_profiles (service, subject_key, available, payload, origin)
        VALUES ($1, $2, $3, $4, 'automatic')
        ON CONFLICT (service, subject_key) DO NOTHING
      `, [...key, candidate.available, candidate.data]);
      profile = (await client.query<StoredProfile>(select, key)).rows[0];
      if (!profile) throw new Error('No se pudo recuperar el perfil simulado persistido.');
    }

    await client.query('COMMIT');
    return publicProfile(profile);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
