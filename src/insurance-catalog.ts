import { randomInt } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Candidate } from './mock-profiles';

const columns = 'code, name, kind, description, coverage, source_url AS "sourceUrl"';
type Plan = { code: string; name: string; kind: string; description: string; coverage: string; sourceUrl: string };
const uninsured: Candidate = { available: true, data: { insurer: 'Sin seguro', uninsured: true } };

export async function insuranceCatalog(pool: Pool): Promise<Plan[]> {
  return (await pool.query<Plan>('SELECT ' + columns + ' FROM siae_hra_apis.insurance_catalog WHERE active ORDER BY code')).rows;
}

export async function insuranceByCode(pool: Pool, code: unknown): Promise<Candidate | undefined> {
  if (code === 'SEG-011') return uninsured;
  if (typeof code !== 'string') return;
  const { rows: [plan] } = await pool.query<Plan>(
    'SELECT ' + columns + ' FROM siae_hra_apis.insurance_catalog WHERE active AND code = $1', [code],
  );
  if (plan) return { available: true, data: { insurer: plan.name, plan } };
}

export async function generateInsurance(client: PoolClient): Promise<Candidate> {
  const { rows: [plan] } = await client.query<Plan>(`
    SELECT ${columns}
    FROM (
      SELECT *, sum(weight) OVER (ORDER BY code) AS boundary
      FROM siae_hra_apis.insurance_catalog
    ) AS weighted
    WHERE boundary >= $1 ORDER BY code LIMIT 1
  `, [randomInt(1, 101)]);
  if (!plan) throw new Error('Distribución de seguros incompleta.');
  return plan.code === 'SEG-011' ? uninsured : { available: true, data: { insurer: plan.name, plan } };
}
