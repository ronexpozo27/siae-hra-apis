import { createHash } from 'node:crypto';
import type { Pool, QueryResultRow } from 'pg';

export type RequestStatus = 'pendiente' | 'atendida' | 'cancelada';

export function validRequestStatus(value: unknown): value is RequestStatus {
  return value === 'pendiente' || value === 'atendida' || value === 'cancelada';
}

export function requestHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function idempotencyHash(value: string | undefined): string | undefined {
  if (value && /^[!-~]{1,128}$/.test(value) && !value.includes(',')) return requestHash(value);
}

// La lectura posterior ve la fila ganadora incluso si otra conexión la insertó.
export async function insertOrFind<Row extends QueryResultRow>(
  pool: Pool,
  insert: string,
  values: unknown[],
  select: string,
  fingerprint: string,
): Promise<{ record: Row | undefined; created: boolean }> {
  const { rows: [created] } = await pool.query<Row>(insert, values);
  if (created) return { record: created, created: true };
  const { rows: [record] } = await pool.query<Row>(select, [fingerprint]);
  return { record, created: false };
}
