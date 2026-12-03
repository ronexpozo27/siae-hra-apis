import { resolve } from 'node:path';
import type { Router } from 'express';
import type { Pool } from 'pg';
import { generateClinicalProfile, objectBody, parseProfile } from './clinical-profiles';
import { handleMockError, mockError as error, protectedMockRouter, validateMockId } from './mock-http';
import { getOrCreateMockProfile, validSubjectKey, type MockService } from './mock-profiles';
import { profileRecords } from './profile-records';

export function clinicalRouter(pool: Pool, service: MockService, token: string | undefined): Router {
  const router = protectedMockRouter(token);
  const records = profileRecords(pool, service);
  router.param('id', validateMockId);

  if (service === 'img') router.get('/assets/:name', (request, response, next) => {
    const name = request.params.name;
    if (!/^(organamnist|breastmnist|pneumoniamnist|rm-sim)-(00[1-9]|01[0-9]|02[0-5])\.png$/.test(name)) {
      return error(response, 404, 'Imagen de referencia no encontrada.');
    }
    response.set('Cache-Control', 'private, no-store');
    response.sendFile(name, { root: resolve(__dirname, '../data/images'), cacheControl: false }, failure => {
      if (failure && !response.headersSent) return error(response, 404, 'Imagen de referencia no encontrada.');
      if (failure) next(failure);
    });
  });

  router.post('/query', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).length !== 1 || !validSubjectKey(body.subjectKey)) {
      return error(response, 400, 'subjectKey inválido.');
    }
    const profile = await getOrCreateMockProfile(pool, service, body.subjectKey, client => generateClinicalProfile(service, client));
    response.json(profile);
  });

  router.get('/records', async (_request, response) => {
    response.json({ simulated: true, records: await records.list() });
  });

  router.post('/records', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || !validSubjectKey(body.subjectKey)
      || Object.keys(body).some(key => !['subjectKey', 'available', 'data'].includes(key))) {
      return error(response, 400, 'Registro inválido.');
    }
    const profile = parseProfile(service, body);
    if (!profile) return error(response, 400, 'Datos simulados inválidos.');
    const record = await records.create(body.subjectKey, profile);
    if (!record) return error(response, 409, 'El perfil ya existe.');
    response.status(201).json({ simulated: true, ...record });
  });

  router.get('/records/:id', async (request, response) => {
    const record = await records.find(request.params.id);
    if (!record) return error(response, 404, 'Registro no encontrado.');
    response.json({ simulated: true, ...record });
  });

  router.patch('/records/:id', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).some(key => !['available', 'data'].includes(key))) {
      return error(response, 400, 'Registro inválido.');
    }
    const profile = parseProfile(service, body);
    if (!profile) return error(response, 400, 'Datos simulados inválidos.');
    const record = await records.update(request.params.id, profile);
    if (!record) return error(response, 404, 'Registro no encontrado.');
    response.json({ simulated: true, ...record });
  });

  router.delete('/records/:id', async (request, response) => {
    const record = await records.remove(request.params.id);
    if (!record) return error(response, 404, 'Registro no encontrado.');
    response.json({ simulated: true, ...record });
  });

  router.use(handleMockError);
  return router;
}
