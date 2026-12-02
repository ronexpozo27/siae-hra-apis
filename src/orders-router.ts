import type { Router } from 'express';
import type { Pool } from 'pg';
import { objectBody } from './clinical-profiles';
import { handleMockError, mockError, protectedMockRouter, validateMockId } from './mock-http';
import { validSubjectKey } from './mock-profiles';
import { idempotencyHash, insertOrFind, validRequestStatus, type RequestStatus } from './mock-requests';

const destinations = ['lab', 'img', 'pharmacy', 'blood'] as const;
type Destination = typeof destinations[number];
type OrderRow = { id: string; subjectKey: string; destination: Destination; status: RequestStatus; deleted_at: Date | null };

const table = 'siae_hra_apis.orders';
const fields = 'id, subject_key AS "subjectKey", destination, status';
const activeById = 'WHERE id = $1 AND deleted_at IS NULL';

export function ordersRouter(pool: Pool, token: string | undefined): Router {
  const router = protectedMockRouter(token);
  router.param('id', validateMockId);

  router.post('/', async (request, response) => {
    const fingerprint = idempotencyHash(request.get('Idempotency-Key'));
    if (!fingerprint) return mockError(response, 400, 'Idempotency-Key inválida o ausente.');

    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).length !== 2 || !validSubjectKey(body.subjectKey)
      || !destinations.some(destination => destination === body.destination)) {
      return mockError(response, 400, 'Orden simulada inválida.');
    }

    const { record, created } = await insertOrFind<OrderRow>(pool, `
      INSERT INTO ${table} (subject_key, destination, idempotency_key)
      VALUES ($1, $2, $3)
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING ${fields}, deleted_at
    `, [body.subjectKey, body.destination, fingerprint], `
      SELECT ${fields}, deleted_at FROM ${table} WHERE idempotency_key = $1
    `, fingerprint);

    if (!record) return mockError(response, 503, 'Servicio no disponible.');
    if (record.subjectKey !== body.subjectKey || record.destination !== body.destination) {
      return mockError(response, 409, 'La clave ya corresponde a otra orden.');
    }
    if (record.deleted_at) return mockError(response, 409, 'La orden fue eliminada.');
    response.status(created ? 201 : 200).json({
      simulated: true, id: record.id, destination: record.destination, status: record.status,
    });
  });

  router.get('/:id', async (request, response) => {
    const { rows: [record] } = await pool.query(`SELECT ${fields} FROM ${table} ${activeById}`, [request.params.id]);
    if (!record) return mockError(response, 404, 'Orden no encontrada.');
    response.json({ simulated: true, ...record });
  });

  router.patch('/:id', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).length !== 1 || !validRequestStatus(body.status)) {
      return mockError(response, 400, 'Estado de orden inválido.');
    }
    const { rows: [record] } = await pool.query(`
      UPDATE ${table} SET status = $2, updated_at = now() ${activeById} RETURNING ${fields}
    `, [request.params.id, body.status]);
    if (!record) return mockError(response, 404, 'Orden no encontrada.');
    response.json({ simulated: true, ...record });
  });

  router.delete('/:id', async (request, response) => {
    const { rows: [record] } = await pool.query(`
      UPDATE ${table} SET status = 'cancelada', deleted_at = now(), updated_at = now()
      ${activeById} RETURNING ${fields}
    `, [request.params.id]);
    if (!record) return mockError(response, 404, 'Orden no encontrada.');
    response.json({ simulated: true, ...record });
  });

  router.use(handleMockError);
  return router;
}
