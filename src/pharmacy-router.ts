import type { Router } from 'express';
import type { Pool } from 'pg';
import { objectBody } from './clinical-profiles';
import { handleMockError, mockError, protectedMockRouter, validateMockId } from './mock-http';
import { validSubjectKey } from './mock-profiles';
import { idempotencyHash, insertOrFind, requestHash, validRequestStatus, type RequestStatus } from './mock-requests';

const labelFields = ['section', 'room', 'bed', 'medication'] as const;
type PharmacyFields = Record<typeof labelFields[number], string> & { quantity: number };
type PharmacyRow = PharmacyFields & { id: string; subjectKey: string; status: RequestStatus };

const table = 'siae_hra_apis.pharmacy_requests';
const fields = 'id, subject_key AS "subjectKey", section, room, bed, medication, quantity, status';
const activeById = 'WHERE id = $1 AND deleted_at IS NULL';

function parseFields(body: Record<string, unknown>): Partial<PharmacyFields> | undefined {
  const fields: Partial<PharmacyFields> = {};
  for (const label of labelFields) {
    if (!(label in body)) continue;
    const input = body[label];
    if (typeof input !== 'string') return;
    const value = input.trim();
    if (!value || value.length > 100 || /[\p{Cc}]/u.test(value)) return;
    fields[label] = value;
  }

  if ('quantity' in body) {
    const quantity = body.quantity;
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647) return;
    fields.quantity = quantity;
  }
  return fields;
}

export function pharmacyRouter(pool: Pool, token: string | undefined): Router {
  const router = protectedMockRouter(token);
  router.param('id', validateMockId);

  router.post('/', async (request, response) => {
    const fingerprint = idempotencyHash(request.get('Idempotency-Key'));
    if (!fingerprint) return mockError(response, 400, 'Idempotency-Key inválida o ausente.');

    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).length !== 6 || !validSubjectKey(body.subjectKey)) {
      return mockError(response, 400, 'Solicitud simulada inválida.');
    }
    const input = parseFields(body);
    if (!input || Object.keys(input).length !== 5) {
      return mockError(response, 400, 'Ubicación, medicamento o cantidad inválidos.');
    }

    const hash = requestHash(JSON.stringify([body.subjectKey, input]));
    const { record, created } = await insertOrFind<PharmacyRow & { request_hash: string; deleted_at: Date | null }>(
      pool, `
        INSERT INTO ${table} (subject_key, section, room, bed, medication, quantity, idempotency_key, request_hash)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING ${fields}, request_hash, deleted_at
      `, [body.subjectKey, input.section, input.room, input.bed, input.medication, input.quantity, fingerprint, hash], `
        SELECT ${fields}, request_hash, deleted_at FROM ${table} WHERE idempotency_key = $1
      `, fingerprint,
    );

    if (!record) return mockError(response, 503, 'Servicio no disponible.');
    const { request_hash, deleted_at, ...result } = record;
    if (request_hash !== hash) return mockError(response, 409, 'La clave ya corresponde a otra solicitud.');
    if (deleted_at) return mockError(response, 409, 'La solicitud fue eliminada.');
    response.status(created ? 201 : 200).json({ simulated: true, ...result });
  });

  router.post('/query', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).length !== 1 || !validSubjectKey(body.subjectKey)) {
      return mockError(response, 400, 'subjectKey inválido.');
    }
    const { rows } = await pool.query<PharmacyRow>(`
      SELECT ${fields} FROM ${table} WHERE subject_key = $1 AND deleted_at IS NULL ORDER BY created_at, id
    `, [body.subjectKey]);
    response.json({ simulated: true, records: rows.map(record => ({ simulated: true, ...record })) });
  });

  router.get('/:id', async (request, response) => {
    const { rows: [record] } = await pool.query<PharmacyRow>(`SELECT ${fields} FROM ${table} ${activeById}`, [request.params.id]);
    if (!record) return mockError(response, 404, 'Solicitud no encontrada.');
    response.json({ simulated: true, ...record });
  });

  router.patch('/:id', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).length === 0
      || Object.keys(body).some(key => !['section', 'room', 'bed', 'medication', 'quantity', 'status'].includes(key))
      || ('status' in body && !validRequestStatus(body.status))) {
      return mockError(response, 400, 'Cambios inválidos.');
    }
    const input = parseFields(body);
    if (!input) return mockError(response, 400, 'Ubicación, medicamento o cantidad inválidos.');

    const { rows: [record] } = await pool.query<PharmacyRow>(`
      UPDATE ${table} SET section = coalesce($2, section), room = coalesce($3, room),
        bed = coalesce($4, bed), medication = coalesce($5, medication),
        quantity = coalesce($6, quantity), status = coalesce($7, status), updated_at = now()
      ${activeById} RETURNING ${fields}
    `, [request.params.id, input.section, input.room, input.bed, input.medication, input.quantity, body.status]);
    if (!record) return mockError(response, 404, 'Solicitud no encontrada.');
    response.json({ simulated: true, ...record });
  });

  router.delete('/:id', async (request, response) => {
    const { rows: [record] } = await pool.query<PharmacyRow>(`
      UPDATE ${table} SET status = 'cancelada', deleted_at = now(), updated_at = now()
      ${activeById} RETURNING ${fields}
    `, [request.params.id]);
    if (!record) return mockError(response, 404, 'Solicitud no encontrada.');
    response.json({ simulated: true, ...record });
  });

  router.use(handleMockError);
  return router;
}
